// 邮件发送适配器（Console Mock + SMTP/Resend HTTP 钩子）
//
// 未配置 RESEND_API_KEY / SMTP_HOST 时走 mock 模式：
// 日志打印验证码，并在非生产环境把验证码以 devCode 字段回传给接口（便于自动化验收）。

import { config as defaultConfig } from '../config.js'

function maskEmail(email) {
  const str = String(email || '')
  const [name, domain] = str.split('@')
  if (!domain) return str
  const head = name.slice(0, 2)
  return `${head}***@${domain}`
}

/** Console Mock：直接打印到控制台 */
function sendViaConsole({ email, code, purpose, config }) {
  const line = `[mailer:mock] to=${maskEmail(email)} purpose=${purpose} code=${code}`
  console.log(line)
  if (!config.isProduction) console.log(`[mailer:mock] raw -> ${email} / ${purpose} / ${code}`)
  return { delivered: false, transport: 'mock', devCode: config.isProduction ? undefined : code }
}

/** Resend HTTP 钩子：POST https://api.resend.com/emails */
async function sendViaResend({ email, code, purpose, config }) {
  const subjectMap = {
    register: '管我一下 · 注册验证码',
    login: '管我一下 · 登录验证码',
    reset_password: '管我一下 · 找回密码验证码',
  }
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${config.resendApiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: config.resendFrom,
      to: [email],
      subject: subjectMap[purpose] || '管我一下 · 验证码',
      text: `你的验证码是 ${code}，5 分钟内有效。如非本人操作请忽略本邮件。`,
    }),
  })
  if (!res.ok) {
    const detail = await res.text().catch(() => '')
    throw new Error(`Resend 发送失败：${res.status} ${detail.slice(0, 200)}`)
  }
  return { delivered: true, transport: 'resend' }
}

/** SMTP 钩子：仅在配置了 SMTP_HOST 时启用；用 node:net 原生套接字跑一条最小 SMTP 会话 */
async function sendViaSmtp({ email, code, purpose, config }) {
  const net = await import('node:net')
  const subjectMap = {
    register: '管我一下 · 注册验证码',
    login: '管我一下 · 登录验证码',
    reset_password: '管我一下 · 找回密码验证码',
  }
  const message = [
    `From: ${config.smtpFrom}`,
    `To: ${email}`,
    `Subject: ${subjectMap[purpose] || '管我一下 · 验证码'}`,
    '',
    `你的验证码是 ${code}，5 分钟内有效。`,
  ].join('\r\n')

  // 按顺序推进的 SMTP 会话步骤；每步等待服务器的应答行再进入下一步
  const script = [
    () => `EHLO ${config.smtpHost}`,
    () => 'AUTH LOGIN',
    () => Buffer.from(config.smtpUser).toString('base64'),
    () => Buffer.from(config.smtpPass).toString('base64'),
    () => `MAIL FROM:<${config.smtpFrom}>`,
    () => `RCPT TO:<${email}>`,
    () => 'DATA',
    () => null, // DATA 之后由下面特殊处理写入正文
  ]

  return new Promise((resolve, reject) => {
    const socket = net.connect({ host: config.smtpHost, port: config.smtpPort })
    let step = -1
    let buffer = ''
    let settled = false

    const finish = (err) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      try { socket.end() } catch { /* ignore */ }
      if (err) reject(err)
      else resolve({ delivered: true, transport: 'smtp' })
    }

    const timer = setTimeout(() => finish(new Error('SMTP 发送超时')), 10000)

    const advance = () => {
      step += 1
      if (step >= script.length) {
        finish(null)
        return
      }
      const line = script[step]()
      if (line === null) {
        socket.write(`${message}\r\n.\r\n`)
        return
      }
      socket.write(`${line}\r\n`)
    }

    socket.on('connect', () => { /* 等待 220 greeting */ })

    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8')
      let idx = buffer.indexOf('\r\n')
      while (idx >= 0) {
        const line = buffer.slice(0, idx)
        buffer = buffer.slice(idx + 2)
        const code = line.slice(0, 3)

        if (code === '220' || code === '250' || code === '235') {
          advance()
        } else if (code === '354') {
          // DATA 阶段：写入正文
          socket.write(`${message}\r\n.\r\n`)
        } else if (code === '221') {
          finish(null)
          return
        } else if (code === '535' || code === '550' || code === '553' || code === '500') {
          finish(new Error(`SMTP 发送失败：${line}`))
          return
        } else {
          // 其它多行应答（250-xxx）继续等待
        }
        idx = buffer.indexOf('\r\n')
      }
    })

    socket.on('error', (err) => finish(err))
    socket.on('close', () => finish(null))
  })
}

/**
 * 发送验证码。
 * @returns {Promise<{delivered:boolean, transport:string, devCode?:string}>}
 */
export async function sendCode({ email, code, purpose }, config = defaultConfig) {
  if (config.mailMode === 'resend' && config.resendApiKey) {
    return sendViaResend({ email, code, purpose, config })
  }
  if (config.mailMode === 'smtp' && config.smtpHost) {
    return sendViaSmtp({ email, code, purpose, config })
  }
  return sendViaConsole({ email, code, purpose, config })
}
