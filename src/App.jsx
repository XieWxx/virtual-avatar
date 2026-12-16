import React from 'react'
import { Routes, Route, Navigate } from 'react-router-dom'
import Landing from './pages/Landing'
import { Home, Chat } from './pages/Main'
import { Workshop, Mine, Admin, HoloPack } from './pages/More'
import FooterPage from './footer/FooterPage'
import DetailPage from './pages/DetailPage'
import MineBondDetail from './pages/MineBondDetail'
import MineAchievementDetail from './pages/MineAchievementDetail'
import {
  bootstrapFromApi,
  subscribeMcpEvents,
  checkBackendHealth,
  SESSION_CHANGED_EVENT,
} from './utils/apiClient'
import { syncPersonasFromApi } from './utils/customPersonas'
import { syncAllBondsFromApi } from './utils/userBonds'
import { syncAchievementsFromApi } from './utils/userAchievements'
import { syncWorldClockFromApi } from './utils/worldClock'
import { syncAgentStatusFromApi } from './utils/shortCode'

export default function App() {
  // 全量联调：应用挂载及账号切换时拉取后端数据并订阅实时事件。
  // 全部 Promise 均带 catch，后端不可达时静默回退 localStorage，绝不白屏。
  React.useEffect(() => {
    let cancelled = false
    let eventController = null

    const safe = (promise, label) =>
      Promise.resolve(promise)
        .catch(err => {
          if (!cancelled) {
            console.warn(`[guanwo] ${label} 同步失败，已回退本地模式：`, err?.message || err)
          }
        })

    const bootstrap = async () => {
      await safe(checkBackendHealth(), '健康检查')
      if (cancelled) return
      await safe(bootstrapFromApi(), '冷启动引导')
      if (cancelled) return
      await Promise.all([
        safe(syncPersonasFromApi(), '角色列表'),
        safe(syncAllBondsFromApi(), '羁绊档案'),
        safe(syncAchievementsFromApi(), '成就图鉴'),
        safe(syncWorldClockFromApi(), '世界时钟'),
        safe(syncAgentStatusFromApi(), 'MCP 接入状态'),
      ])
    }

    const connectEvents = () => {
      try {
        eventController?.close()
      } catch {
        // ignore
      }
      try {
        eventController = subscribeMcpEvents()
      } catch (err) {
        console.warn('[guanwo] 实时事件订阅失败：', err?.message || err)
      }
    }

    bootstrap()
    connectEvents()

    const onSessionChanged = () => {
      if (cancelled) return
      bootstrap()
      connectEvents()
    }
    window.addEventListener(SESSION_CHANGED_EVENT, onSessionChanged)

    return () => {
      cancelled = true
      window.removeEventListener(SESSION_CHANGED_EVENT, onSessionChanged)
      try {
        eventController?.close()
      } catch {
        // ignore
      }
    }
  }, [])

  return (
    <Routes>
      <Route path="/" element={<Landing />} />
      <Route path="/app" element={<Home />} />
      <Route path="/app/char/:id" element={<DetailPage />} />
      <Route path="/app/chat/:id" element={<Chat />} />
      <Route path="/app/workshop" element={<Workshop />} />
      <Route path="/app/square" element={<Navigate to="/app?tab=square" replace />} />
      <Route path="/app/mine" element={<Mine />} />
      <Route path="/app/mine/bond/:id" element={<MineBondDetail />} />
      <Route path="/app/mine/achievement/:id" element={<MineAchievementDetail />} />
      <Route path="/app/holo" element={<HoloPack />} />
      <Route path="/admin" element={<Admin />} />
      <Route path="/footer-demo" element={<FooterPage />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}
