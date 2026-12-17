import React from 'react'
import { clearByokConfig, loadByokConfig, saveByokConfig, testByokConnection } from '../utils/byokClient'

export default function ByokConfigCard({ onSaved, onCleared, onCopyPrompt, compact = false }) {
  const [form, setForm] = React.useState(loadByokConfig)
  const [show, setShow] = React.useState(false)
  const [status, setStatus] = React.useState('')
  const [statusKind, setStatusKind] = React.useState('info')
  const [busy, setBusy] = React.useState(false)

  const update = (key) => (e) => {
    setForm((v) => ({ ...v, [key]: e.target.value }))
  }

  const submit = async (e) => {
    e.preventDefault()
    setBusy(true)
    setStatusKind('info')
    setStatus('正在测试接口连通性…')
    try {
      await testByokConnection(form)
      const saved = saveByokConfig(form)
      setForm(saved)
      setStatusKind('success')
      setStatus('连接成功，配置已仅保存在当前浏览器本地。')
      onSaved?.(saved)
    } catch (err) {
      setStatusKind('error')
      setStatus(err?.message || '连接失败，请检查接口地址、Key 与模型标识')
    } finally {
      setBusy(false)
    }
  }

  const handleClear = () => {
    clearByokConfig()
    const empty = { baseUrl: '', apiKey: '', model: '' }
    setForm(empty)
    setStatusKind('info')
    setStatus('已清空本地模型配置。')
    onCleared?.()
  }

  return (
    <section
      className={`rounded-3xl bg-white border border-black/[.06] shadow-sm ${compact ? 'p-4' : 'p-5 md:p-6'}`}
      aria-label="本地模型接口配置"
    >
      <h2 className="text-lg font-black text-obsidian">配置你的模型接口（BYOK）</h2>
      <p className="text-sm text-obsidian/65 leading-relaxed mt-2">
        站内试聊使用你自带的模型接口与 API Key 实时对话。配置仅保存在当前浏览器本地，绝不会发送到管我一下服务器。
      </p>

      <form onSubmit={submit} className="mt-4 space-y-3">
        <label className="block text-sm font-bold text-obsidian">
          接口地址（OpenAI 兼容 Base URL）
          <input
            required
            type="url"
            value={form.baseUrl}
            onChange={update('baseUrl')}
            placeholder="https://你的模型接口域名/v1"
            className="mt-1 w-full min-h-[44px] rounded-xl border border-black/15 px-3 py-2 text-base font-normal"
          />
        </label>

        <label className="block text-sm font-bold text-obsidian">
          API Key（仅存本机）
          <div className="flex mt-1">
            <input
              required
              type={show ? 'text' : 'password'}
              autoComplete="off"
              value={form.apiKey}
              onChange={update('apiKey')}
              placeholder="输入你的 API Key"
              className="min-h-[44px] flex-1 rounded-l-xl border border-black/15 px-3 py-2 text-base font-normal"
            />
            <button
              type="button"
              className="ui-action rounded-r-xl border border-l-0 border-black/15 px-3 text-sm font-semibold text-obsidian/80 bg-[#f6f4fc]"
              onClick={() => setShow((v) => !v)}
              aria-pressed={show}
            >
              {show ? '隐藏' : '显示'}
            </button>
          </div>
        </label>

        <label className="block text-sm font-bold text-obsidian">
          模型名称（Model ID）
          <input
            required
            type="text"
            value={form.model}
            onChange={update('model')}
            placeholder="填写你的模型服务提供的模型名称"
            className="mt-1 w-full min-h-[44px] rounded-xl border border-black/15 px-3 py-2 text-base font-normal"
          />
        </label>

        <div className="flex flex-wrap gap-2 pt-1">
          <button
            type="submit"
            disabled={busy}
            className="ui-action min-h-[44px] rounded-xl bg-plum px-4 text-white font-bold disabled:opacity-50"
          >
            {busy ? '正在测试…' : '测试连通并保存'}
          </button>
          <button
            type="button"
            disabled={busy}
            className="ui-action min-h-[44px] rounded-xl border border-black/15 px-4 text-sm font-semibold text-obsidian/75"
            onClick={handleClear}
          >
            清空本地配置
          </button>
          {typeof onCopyPrompt === 'function' && (
            <button
              type="button"
              className="ui-action min-h-[44px] rounded-xl bg-[#ece8fa] px-4 text-sm font-bold text-[#5747a8]"
              onClick={onCopyPrompt}
            >
              复制设定去你常用的 AI 工具
            </button>
          )}
        </div>
      </form>

      {status && (
        <p
          role={statusKind === 'error' ? 'alert' : 'status'}
          className={`mt-3 text-sm leading-relaxed ${
            statusKind === 'error'
              ? 'text-[#a52c4b] font-semibold'
              : statusKind === 'success'
                ? 'text-[#276746] font-semibold'
                : 'text-obsidian/70'
          }`}
        >
          {status}
        </p>
      )}

      {typeof onCopyPrompt !== 'function' && (
        <p className="mt-3 text-xs text-obsidian/55">
          不想现在配置？也可以复制角色完整设定，粘贴到你常用的 AI 工具中直接开聊。
        </p>
      )}
    </section>
  )
}
