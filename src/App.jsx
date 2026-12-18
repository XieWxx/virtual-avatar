import React from 'react'
import { Routes, Route, Navigate } from 'react-router-dom'
import Landing from './pages/Landing'
import { Home, Chat } from './pages/Main'
import { Workshop, Mine, Admin } from './pages/More'
import { AppFeedbackProvider } from './components/AppFeedbackContext'
import { AuthProvider } from './components/AuthDialog'
import DetailPage from './pages/DetailPage'
import MineBondDetail from './pages/MineBondDetail'
import MineAchievementDetail from './pages/MineAchievementDetail'
import MarketPage from './pages/MarketPage'
import RankingsPage from './pages/RankingsPage'
import {
  bootstrapFromApi,
  subscribeMcpEvents,
  checkBackendHealth,
  SESSION_CHANGED_EVENT,
} from './utils/apiClient'
import { syncPersonasFromApi } from './utils/customPersonas'
import { syncAllAssetsFromApi } from './utils/assets'
import { syncAllBondsFromApi } from './utils/userBonds'
import { syncAchievementsFromApi } from './utils/userAchievements'
import { syncWorldClockFromApi } from './utils/worldClock'
import { syncAgentStatusFromApi } from './utils/shortCode'

export default function App() {
  // 全量联调：应用挂载及账号切换时拉取后端数据并订阅实时事件。
  // 全部 Promise 均带 catch，后端不可达时通过全局反馈条提示并回退 localStorage，绝不白屏。
  React.useEffect(() => {
    let cancelled = false
    let eventController = null
    let bootSeq = 0

    const safe = (promise) =>
      Promise.resolve(promise).catch(() => {})

    const connectEvents = () => {
      try {
        eventController?.close()
      } catch {
        // ignore
      }
      try {
        eventController = subscribeMcpEvents()
      } catch {
        // ignore
      }
    }

    const bootstrap = async () => {
      const seq = ++bootSeq
      const health = await checkBackendHealth().catch(() => ({ ok: false }))
      if (cancelled || seq !== bootSeq) return
      if (!health?.ok) return
      connectEvents()
      await safe(bootstrapFromApi())
      if (cancelled || seq !== bootSeq) return
      await Promise.all([
        safe(syncPersonasFromApi()),
        safe(syncAllAssetsFromApi()),
        safe(syncAllBondsFromApi()),
        safe(syncAchievementsFromApi()),
        safe(syncWorldClockFromApi()),
        safe(syncAgentStatusFromApi()),
      ])
    }

    bootstrap()

    const onSessionChanged = () => {
      if (cancelled) return
      bootstrap()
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
    <AppFeedbackProvider><AuthProvider>
    <Routes>
      <Route path="/" element={<Landing />} />
      <Route path="/app" element={<Home />} />
      <Route path="/app/market" element={<MarketPage />} />
      <Route path="/app/rankings" element={<RankingsPage />} />
      <Route path="/app/char/:id" element={<DetailPage />} />
      <Route path="/app/chat/:id" element={<Chat />} />
      <Route path="/app/workshop" element={<Workshop />} />
      <Route path="/app/square" element={<Navigate to="/app?tab=square" replace />} />
      <Route path="/app/mine" element={<Mine />} />
      <Route path="/app/mine/bond/:id" element={<MineBondDetail />} />
      <Route path="/app/mine/achievement/:id" element={<MineAchievementDetail />} />
      <Route path="/app/holo" element={<Navigate to="/app" replace />} />
      <Route path="/admin" element={<Admin />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
    </AuthProvider></AppFeedbackProvider>
  )
}
