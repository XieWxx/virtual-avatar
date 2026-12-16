import React from 'react'
import AppIcon from '../icons/AppIcon'
import {
  WORLD_CLOCK_EVENT,
  clearSimulatedTime,
  formatHHMM,
  getEffectiveNow,
  getNextSleepDate,
  getNextWakeDate,
  getTimeSettings,
  getWorldState,
  setSimulatedTimeAtClock,
  setSimulatedTime,
  setTimeImmersive,
} from '../utils/worldClock'

/**
 * 角色「世界时钟」控制条：
 * - 展示此刻状态胶囊（如「在实验室 · 有点忙」「睡着了 · 约 07:40 醒」）
 * - 「时间沉浸」开关（关闭 = 角色永远在线）
 * - 明显标注「原型演示」的时间模拟控件（跳到醒来时间 / 跳到睡前 / 设置模拟时间 / 恢复跟随本机）
 */
export default function WorldClockControls({ character, className = '' }) {
  const [settings, setSettings] = React.useState(() => getTimeSettings())
  const [tick, setTick] = React.useState(0)
  const [clockInput, setClockInput] = React.useState('')

  React.useEffect(() => {
    const sync = () => {
      setSettings(getTimeSettings())
      setTick(t => t + 1)
    }
    window.addEventListener(WORLD_CLOCK_EVENT, sync)
    window.addEventListener('storage', sync)
    const timer = setInterval(() => setTick(t => t + 1), 15000)
    return () => {
      window.removeEventListener(WORLD_CLOCK_EVENT, sync)
      window.removeEventListener('storage', sync)
      clearInterval(timer)
    }
  }, [])

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const now = React.useMemo(() => getEffectiveNow(), [tick, settings])
  const worldState = React.useMemo(
    () => getWorldState(character, now, { immersive: settings.immersive }),
    [character, now, settings.immersive]
  )

  const handleToggleImmersive = () => {
    setTimeImmersive(!settings.immersive)
  }

  const jumpToWake = () => {
    const wakeAt = getNextWakeDate(character, getEffectiveNow())
    setSimulatedTime(new Date(wakeAt.getTime() + 2 * 60 * 1000))
  }

  const jumpToSleep = () => {
    const sleepAt = getNextSleepDate(character, getEffectiveNow())
    setSimulatedTime(new Date(sleepAt.getTime() + 10 * 60 * 1000))
  }

  const applyClock = () => {
    if (!/^\d{1,2}:\d{2}$/.test(clockInput)) return
    setSimulatedTimeAtClock(clockInput)
  }

  const followDevice = () => {
    clearSimulatedTime()
  }

  return (
    <div className={`flex flex-wrap items-center gap-x-3 gap-y-2 text-[11px] ${className}`}>
      <span
        data-testid="world-state-capsule"
        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full font-bold ${
          worldState.awake ? 'bg-[#ece8fa] text-[#5747a8]' : 'bg-[#080909] text-white'
        }`}
      >
        <span className={`w-1.5 h-1.5 rounded-full ${worldState.awake ? 'bg-[#6a4bd0]' : 'bg-white/70'}`} />
        {worldState.label}
      </span>

      <label className="inline-flex items-center gap-1.5 font-semibold text-obsidian/65 cursor-pointer select-none">
        <input
          type="checkbox"
          data-testid="time-immersive-toggle"
          checked={settings.immersive}
          onChange={handleToggleImmersive}
          className="accent-plum"
        />
        时间沉浸
      </label>

      <span className="text-obsidian/40" data-testid="world-time-source">
        {!settings.immersive
          ? '已关闭 · 角色永远在线'
          : settings.sim
          ? `模拟时间 ${formatHHMM(now)} · 跟随本机 ${formatHHMM(new Date())}`
          : '跟随本机时间'}
      </span>

      <span className="inline-flex flex-wrap items-center gap-1.5 sm:ml-auto">
        <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200/70 font-bold text-[10px]">
          原型演示
        </span>
        <button type="button" onClick={jumpToWake} className="chip !py-1 !px-2.5 !text-[11px]" data-testid="jump-to-wake">
          跳到醒来时间
        </button>
        <button type="button" onClick={jumpToSleep} className="chip !py-1 !px-2.5 !text-[11px]" data-testid="jump-to-sleep">
          跳到睡前
        </button>
        <input
          type="time"
          value={clockInput}
          onChange={e => setClockInput(e.target.value)}
          aria-label="设置模拟时间"
          data-testid="sim-clock-input"
          className="rounded-full border border-black/[0.08] bg-surface px-2 py-1 text-[11px] text-obsidian outline-none focus:border-plum/50"
        />
        <button
          type="button"
          onClick={applyClock}
          disabled={!/^\d{1,2}:\d{2}$/.test(clockInput)}
          className="chip !py-1 !px-2.5 !text-[11px] disabled:opacity-40 disabled:cursor-not-allowed"
          data-testid="apply-sim-clock"
        >
          设为模拟时间
        </button>
        {settings.sim && (
          <button
            type="button"
            onClick={followDevice}
            className="chip !py-1 !px-2.5 !text-[11px]"
            data-testid="follow-device-time"
          >
            <AppIcon name="refresh" size={11} />
            跟随本机
          </button>
        )}
      </span>
    </div>
  )
}
