import { errors } from '../router.js'

const TEST_SECRET = '1x0000000000000000000000000000000AA'

export async function requireHumanVerification(ctx) {
  const token = String(ctx.body?.turnstileToken || '').trim()
  if (!token || token.length > 2048) throw errors.validation('请先完成人机验证')
  if (typeof ctx.config.turnstileVerifier === 'function') {
    if (!await ctx.config.turnstileVerifier(token)) throw errors.validation('人机验证失败，请重试')
    return
  }
  const secret = ctx.config.turnstileSecretKey || (ctx.config.isProduction ? '' : TEST_SECRET)
  if (!secret) throw errors.validation('人机验证尚未配置，请联系站点管理员')
  const body = new URLSearchParams({ secret, response: token })
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 5000)
  try {
    const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
      signal: controller.signal,
    })
    if (!response.ok || !(await response.json()).success) throw errors.validation('人机验证失败或已过期，请重试')
  } catch (error) {
    if (error?.status) throw error
    throw errors.validation('人机验证服务暂不可用，请稍后重试')
  } finally {
    clearTimeout(timer)
  }
}
