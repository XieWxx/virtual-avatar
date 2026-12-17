import React from 'react'
import {
  buildMcpConfigJson,
  buildMcpOneLineCommand,
  buildSkillMarkdown,
  getLiveMcpInfo,
} from '../data'
import {
  AGENT_ACCESS_EVENT,
  copyPlainText,
  getShortCode,
  isAgentConnected,
  syncAgentStatusFromApi,
} from '../utils/shortCode'
import {
  apiRequest,
  captureSessionSnapshot,
  isSessionSnapshotActive,
  getCurrentUser,
  getSessionToken,
  isBackendOnline,
  LIVE_MCP_UPDATED_EVENT,
  SESSION_CHANGED_EVENT,
  writeLiveMcpInfo,
} from '../utils/apiClient'
import AppIcon from '../icons/AppIcon'
import { useAuth, useRequireAuth } from './AuthDialog'
import { notify } from './AppFeedbackContext'

const TABS = [
  { id: 'mcp', label: 'MCP JSON', copyLabel: '复制 MCP JSON' },
  { id: 'cmd', label: '一行命令', copyLabel: '复制一行命令' },
  { id: 'skill', label: 'Skill.md', copyLabel: '复制 Skill' },
]

const soft = { color: '#080909' }
const muted = { color: 'rgba(8,9,9,.55)' }

/**
 * 「在 Agent 里玩」首次接入引导：
 * ① 复制接入配置（MCP JSON + 一行命令 + Skill）→ ② 等待服务端检测 → ③ 解锁「复制短指令」。
 * 接入状态全局持久化（localStorage），未接入时点「复制短指令」会提示并引导先接入。
 */
export default function AgentAccessCard({ character, compact = false }) {
  const requireAuth = useRequireAuth()
  const { user } = useAuth()
  const authenticated = Boolean(user || getSessionToken())
  const [connected, setConnected] = React.useState(() => isAgentConnected())
  const [tab, setTab] = React.useState('mcp')
  const [copiedTab, setCopiedTab] = React.useState('')
  const [copiedShort, setCopiedShort] = React.useState(false)
  const [hint, setHint] = React.useState('')
  const [online, setOnline] = React.useState(() => isBackendOnline())
  const [liveInfo, setLiveInfo] = React.useState(() => getLiveMcpInfo())

  React.useEffect(() => {
    const sync = () => {
      setConnected(isAgentConnected())
      setLiveInfo(getLiveMcpInfo())
    }
    window.addEventListener(AGENT_ACCESS_EVENT, sync)
    window.addEventListener(LIVE_MCP_UPDATED_EVENT, sync)
    window.addEventListener('storage', sync)
    return () => {
      window.removeEventListener(AGENT_ACCESS_EVENT, sync)
      window.removeEventListener(LIVE_MCP_UPDATED_EVENT, sync)
      window.removeEventListener('storage', sync)
    }
  }, [])

  // 挂载及账号切换时读取真实 MCP 凭证（/api/me/mcp）与接入状态（/api/mcp/status）
  React.useEffect(() => {
    let cancelled = false
    const load = async () => {
      const snap = captureSessionSnapshot()
      const isCurrent = () => !cancelled && isSessionSnapshotActive(snap)
      try {
        const [me, status] = await Promise.all([
          apiRequest('/api/me/mcp', { sessionSnapshot: snap }),
          apiRequest('/api/mcp/status', { sessionSnapshot: snap }),
        ])
        if (!isCurrent()) return
        if (me?.httpEndpoint) {
          const userKey = me.userKey || getCurrentUser(snap)?.mcpUserKey || ''
          // 写回全局缓存：详情页 / 我的页共用同一份实时凭证
          const merged = writeLiveMcpInfo({
            userKey,
            endpoint: me.endpoint,
            sseEndpoint: me.sseEndpoint,
            httpEndpoint: me.httpEndpoint,
            tokenMasked: me.tokenMasked,
            ...(me.tokenFullPreview ? { tokenFull: me.tokenFullPreview } : { tokenFullPreview: null }),
          }, snap)
          if (!isCurrent()) return
          setLiveInfo(prev => merged || { ...(prev || {}), userKey, endpoint: me.endpoint, sseEndpoint: me.sseEndpoint, httpEndpoint: me.httpEndpoint, tokenMasked: me.tokenMasked, tokenFull: me.tokenFullPreview || '', connected: Boolean(status?.connected), lastClientName: status?.lastClientName || '', lastTransport: status?.lastTransport || '' })
        }
        if (status) {
          setConnected(Boolean(status.connected))
        }
        setOnline(true)
      } catch {
        if (isCurrent()) setOnline(isBackendOnline())
      }
    }
    load()
    window.addEventListener(SESSION_CHANGED_EVENT, load)
    return () => {
      cancelled = true
      window.removeEventListener(SESSION_CHANGED_EVENT, load)
    }
  }, [])

  // 轮询兜底：SSE 断开时也能感知到真实接入
  React.useEffect(() => {
    const timer = setInterval(() => {
      syncAgentStatusFromApi()
    }, 10000)
    return () => clearInterval(timer)
  }, [])

  React.useEffect(() => {
    setHint('')
    setCopiedTab('')
    setCopiedShort(false)
    setTab('mcp')
  }, [character?.id])

  // 兜底读取，保证角色对象变化时短码同步刷新
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const shortCode = React.useMemo(() => getShortCode(character), [character?.id])
  const shortCommand = shortCode ? `管我一下 ${shortCode}` : ''

  const payloads = React.useMemo(
    () => ({
      mcp: buildMcpConfigJson(character),
      cmd: buildMcpOneLineCommand(character),
      skill: buildSkillMarkdown(character),
    }),
    // liveInfo 变化时重新生成（MCP 端点 / Token 由后端下发）
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [character, liveInfo]
  )

  const activeTab = TABS.find(t => t.id === tab) || TABS[0]
  const detectedConnected = online && connected

  const flashCopied = (id, ms = 1800) => {
    setCopiedTab(id)
    setTimeout(() => {
      setCopiedTab(prev => (prev === id ? '' : prev))
    }, ms)
  }

  const handleCopyPayload = async () => {
    if (!authenticated) {
      requireAuth({ actionLabel: '使用 MCP 接入与短码同步', resume: handleCopyPayload })
      return
    }
    let ok = false
    try {
      ok = await copyPlainText(payloads[tab])
    } catch {
      ok = false
    }
    if (!ok) {
      setHint('自动复制受限：请手动选中上方配置文本复制（部分浏览器需要 HTTPS 或剪贴板授权）。')
      notify({ kind: 'error', message: '复制接入配置失败，请手动复制上方内容。' })
      return
    }
    setHint('')
    flashCopied(tab)
    notify({ kind: 'success', message: '接入配置已复制。' })
  }

  const handleCopyShort = async () => {
    if (!authenticated) {
      requireAuth({ actionLabel: '使用 MCP 接入与短码同步', resume: handleCopyShort })
      return
    }
    if (!detectedConnected) {
      setHint(
        online
          ? '还不能复制短指令：请先完成第 ① 步复制接入配置，并在你的 Agent 客户端里启用它（服务端检测到真实接入后会自动解锁）。'
          : '还不能复制短指令：当前后端不可达，请稍后重试检测。'
      )
      return
    }
    let ok = false
    try {
      ok = await copyPlainText(shortCommand)
    } catch {
      ok = false
    }
    if (!ok) {
      setCopiedShort(false)
      setHint('自动复制受限：请手动选中短指令文本「管我一下 ' + shortCode + '」复制。')
      notify({ kind: 'error', message: '短指令复制失败，请手动复制。' })
      return
    }
    setCopiedShort(true)
    setHint('')
    setTimeout(() => setCopiedShort(false), 1800)
    notify({ kind: 'success', message: '6 位短码指令已复制。' })
  }

  React.useEffect(() => {
    if (connected) setHint('')
  }, [connected])

  const handleDetectConnection = async () => {
    if (!authenticated) {
      requireAuth({ actionLabel: '使用 MCP 接入与短码同步', resume: handleDetectConnection })
      return
    }
    if (!online) {
      setHint('当前平台服务离线，暂无法检测外部工具接入状态。')
      notify({ kind: 'error', message: '当前平台服务离线，暂无法检测外部工具接入状态。' })
      return
    }
    const res = await syncAgentStatusFromApi()
    setConnected(Boolean(res?.connected))
    setLiveInfo(getLiveMcpInfo())
    const message = res?.connected
      ? '已检测到外部 Agent 接入。'
      : '尚未检测到外部 Agent 接入，请确认客户端已启用配置并完成一次调用。'
    setHint(res?.connected ? '' : message)
    notify({ kind: res?.connected ? 'success' : 'info', message })
  }

  const pad = compact ? 'p-3.5' : 'p-4'
  const cardStyle = { background: '#fff', border: '1px solid rgba(8,9,9,.06)' }

  return (
    <section
      data-testid="agent-access-card"
      className={compact ? '' : 'rounded-3xl p-6 md:p-7'}
      style={compact ? undefined : cardStyle}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="inline-flex items-center gap-1.5 text-[11px] font-extrabold tracking-widest" style={{ color: '#6a4bd0' }}>
            <AppIcon name="link" size={14} /> 在 Agent 里玩 · 首次接入引导
          </div>
          <h2 className={`${compact ? 'text-base' : 'text-lg md:text-xl'} font-black mt-1`} style={soft}>
            三步接通 Agent，用一句短指令唤出{c_name(character)}
          </h2>
        </div>
        <span
          data-testid="agent-connection-badge"
          className={`inline-flex items-center gap-1 px-3 py-1 rounded-full text-[11px] font-bold ${
            detectedConnected
              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/70'
              : 'bg-amber-50 text-amber-700 border border-amber-200/70'
          }`}
        >
          <AppIcon name={detectedConnected ? 'selected' : 'loop'} size={12} />
          {detectedConnected
            ? `已接入${liveInfo?.lastClientName ? ` · ${liveInfo?.lastClientName}` : ''} ✓`
            : '等待检测中'}
        </span>
      </div>
      {!authenticated && (
        <p className="mt-3 rounded-xl px-3 py-2 text-[11px] font-semibold leading-relaxed" style={{ background: '#f6f4fc', color: '#5747a8' }}>
          登录后可获取个人专属 MCP 凭证、同步接入状态并复制 6 位短码指令
        </p>
      )}

      {/* 短指令 */}
      <div
        className="mt-4 rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-3"
        style={{ background: '#f6f4fc', border: '1px solid rgba(106,75,208,.14)' }}
      >
        <div className="min-w-0">
          <div className="text-[11px] font-bold" style={muted}>
            {c_name(character)} 的 6 位短指令（在已接入的 Agent 对话框里发送）
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-2 font-mono text-base font-black tracking-wider" style={soft}>
            <span>管我一下</span>
            <span
              data-testid="short-code-value"
              className="px-2 py-0.5 rounded-lg bg-white text-plum border border-plum/20"
            >
              {shortCode}
            </span>
          </div>
        </div>
        <button
          type="button"
          data-testid="copy-short-command"
          onClick={handleCopyShort}
          className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-bold transition hover:opacity-90"
          style={
            detectedConnected
              ? { background: '#080909', color: '#fff' }
              : { background: '#fff', color: 'rgba(8,9,9,.45)', border: '1px solid rgba(8,9,9,.1)' }
          }
        >
          <AppIcon name={copiedShort ? 'selected' : detectedConnected ? 'content' : 'lock'} size={13} />
          {copiedShort ? '已复制短指令' : detectedConnected ? '复制短指令' : '复制短指令（需先接入）'}
        </button>
      </div>

      {hint && (
        <div
          data-testid="short-command-hint"
          className="mt-2 rounded-xl px-3 py-2 text-[11px] font-semibold leading-relaxed"
          style={{ background: '#fff7ed', color: '#9a3412', border: '1px solid rgba(154,52,18,.15)' }}
        >
          {hint}
        </div>
      )}
      {copiedShort && detectedConnected && (
        <div className="mt-2 rounded-xl px-3 py-2 text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200/70">
          已复制「{shortCommand}」——粘贴到已接入的 Agent 对话框发送，就能让它载入{c_name(character)}。
        </div>
      )}

      <div className="mt-4 space-y-3">
        {/* ① 复制接入配置 */}
        <div className={`rounded-2xl ${pad}`} style={cardStyle}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center gap-2 text-[13px] font-black" style={soft}>
              <span className="w-5 h-5 rounded-full grid place-items-center text-[11px] font-black text-white" style={{ background: '#6a4bd0' }}>
                1
              </span>
              复制接入配置
              <span className="text-[11px] font-semibold" style={muted}>
                MCP JSON + 一行命令 + Skill
              </span>
            </div>
            <span className="text-[10px] font-mono" style={{ color: 'rgba(8,9,9,.4)' }}>
              Token: {liveInfo?.tokenMasked || '—'}
            </span>
            {liveInfo?.httpEndpoint && (
              <span className="block text-[10px] font-mono break-all" style={muted}>
                端点: {liveInfo.httpEndpoint}
              </span>
            )}
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            {TABS.map(t => {
              const active = tab === t.id
              return (
                <button
                  key={t.id}
                  type="button"
                  data-testid={`agent-tab-${t.id}`}
                  onClick={() => setTab(t.id)}
                  className="min-h-[44px] min-w-[44px] px-3 py-1.5 rounded-full text-[11px] font-bold transition"
                  style={
                    active
                      ? { background: '#080909', color: '#fff' }
                      : { background: '#f6f4fc', color: 'rgba(8,9,9,.6)', border: '1px solid rgba(8,9,9,.06)' }
                  }
                >
                  {t.label}
                </button>
              )
            })}
          </div>

          <pre
            data-testid="agent-payload-preview"
            className={`mt-2 rounded-xl p-3 text-[11px] leading-relaxed overflow-auto font-mono max-h-44 ${
              tab === 'cmd' ? 'whitespace-pre-wrap break-all' : 'whitespace-pre'
            }`}
            style={{ background: '#f6f4fc', color: '#080909', border: '1px solid rgba(8,9,9,.06)' }}
          >
            {payloads[tab]}
          </pre>

          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px]" style={muted}>
              {tab === 'mcp'
                ? '粘贴到你常用的、支持 MCP 的客户端配置里'
                : tab === 'cmd'
                ? '支持命令行的客户端或终端可直接运行'
                : '上传为 Skill / 粘贴给 IM Bot，短指令触发规则已写入'}
            </span>
            <button
              type="button"
              data-testid="copy-agent-payload"
              onClick={handleCopyPayload}
              className="min-h-[44px] min-w-[44px] px-3.5 py-2 rounded-full text-[11px] font-bold inline-flex items-center gap-1.5 text-white transition hover:opacity-90"
              style={{ background: copiedTab === tab ? '#6a4bd0' : '#080909' }}
            >
              <AppIcon name={copiedTab === tab ? 'selected' : 'content'} size={12} />
              {copiedTab === tab ? '已复制' : activeTab.copyLabel}
            </button>
          </div>
        </div>

        {/* ② 等待检测 */}
        <div className={`rounded-2xl ${pad}`} style={cardStyle}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center gap-2 text-[13px] font-black" style={soft}>
              <span className="w-5 h-5 rounded-full grid place-items-center text-[11px] font-black text-white" style={{ background: '#6a4bd0' }}>
                2
              </span>
              等待检测
            </div>
            <span
              data-testid="agent-detect-status"
              className={`inline-flex items-center gap-1.5 text-[11px] font-bold ${
                detectedConnected ? 'text-emerald-700' : 'text-amber-700'
              }`}
            >
              <AppIcon name={detectedConnected ? 'selected' : 'loop'} size={12} />
              {detectedConnected
                ? `已接入${liveInfo?.lastClientName ? ` · ${liveInfo?.lastClientName}` : ''} ✓`
                : '等待检测中…'}
            </span>
          </div>
          <p className="mt-2 text-[11px] leading-relaxed" style={muted}>
            {detectedConnected
              ? `外部 Agent 已接入本账号${
                  liveInfo?.lastClientName ? `（${liveInfo?.lastClientName}${liveInfo?.lastTransport ? ` · ${liveInfo?.lastTransport}` : ''}）` : ''
                }，可以在对话框里发送「管我一下 ${shortCode}」唤出${character?.name || '对应角色'}。`
              : online
                ? '把第 ① 步的配置粘贴进你的 Agent 客户端并启用。服务端检测到真实接入后，这里会自动变为「已接入 ✓」并解锁短指令复制。'
                : '当前平台服务离线，暂无法检测外部工具接入状态。'}
          </p>
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            {detectedConnected ? (
              <span className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200/70">
                <AppIcon name="selected" size={12} /> 已接入 ✓
              </span>
            ) : (
              <button
                type="button"
                data-testid="retry-agent-detection"
                onClick={handleDetectConnection}
                className="min-h-[44px] min-w-[44px] px-3.5 py-2 rounded-full text-[11px] font-bold inline-flex items-center gap-1.5 text-white transition hover:opacity-90"
                style={{ background: '#080909' }}
              >
                <AppIcon name="link" size={12} />
                重试检测
              </button>
            )}
          </div>
        </div>

        {/* ③ 解锁复制短指令 */}
        <div
          className={`rounded-2xl ${pad}`}
          style={{ background: detectedConnected ? '#fff' : '#faf9fd', border: '1px solid rgba(8,9,9,.06)' }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center gap-2 text-[13px] font-black" style={soft}>
              <span
                className="w-5 h-5 rounded-full grid place-items-center text-[11px] font-black text-white"
                style={{ background: detectedConnected ? '#6a4bd0' : 'rgba(8,9,9,.25)' }}
              >
                3
              </span>
              已接入后解锁「复制短指令」
            </div>
            <span className={`text-[11px] font-bold ${detectedConnected ? 'text-emerald-700' : 'text-obsidian/40'}`}>
              {detectedConnected ? '已解锁' : '未解锁'}
            </span>
          </div>
          <p className="mt-2 text-[11px] leading-relaxed" style={muted}>
            在已接入的 Agent 对话框里发送 <span className="font-mono font-bold text-plum">{shortCommand}</span>，Agent 会调用{' '}
            <code className="px-1 py-0.5 rounded bg-white text-plum font-mono text-[10px]">load_persona(code)</code>{' '}
            载入{character?.name || '对应角色'}并开始扮演。
          </p>
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleCopyShort}
              data-testid="copy-short-command-step3"
              className="inline-flex min-h-[44px] min-w-[44px] items-center gap-1.5 px-3.5 py-2 rounded-full text-[11px] font-bold transition hover:opacity-90"
              style={
                detectedConnected
                  ? { background: '#080909', color: '#fff' }
                  : { background: '#f0eefa', color: 'rgba(8,9,9,.45)', border: '1px solid rgba(8,9,9,.06)' }
              }
            >
              <AppIcon name={copiedShort ? 'selected' : detectedConnected ? 'content' : 'lock'} size={12} />
              {copiedShort ? '已复制短指令' : detectedConnected ? '复制短指令' : '未解锁 · 先完成 ① ②'}
            </button>
            {!detectedConnected && (
              <span className="text-[11px]" style={muted}>
                接入成功后这里会自动变为可复制
              </span>
            )}
          </div>
        </div>
      </div>
    </section>
  )
}

function c_name(character) {
  return character?.name || '角色'
}
