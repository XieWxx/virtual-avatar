import React from 'react'
import { Link } from 'react-router-dom'
import BrandMark from '../components/BrandMark'
import HoloCard, { HOLO_CARDS } from '../components/HoloCard'
import '../components/HoloCard.css'

export default function Landing() {
  React.useEffect(() => { const t = document.title; document.title = '管我一下'; return () => { document.title = t } }, [])
  const card = HOLO_CARDS[0]
  return <div className="landing-page" style={{ background: '#f0eefa', color: '#080909', minHeight: '100vh' }}>
    <header style={{ height: 64, maxWidth: 1180, margin: '0 auto', padding: '0 24px', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}><Link to="/" aria-label="管我一下首页"><BrandMark /></Link><Link to="/app" className="ui-action" style={{ color: '#080909', textDecoration: 'none', fontWeight: 700 }}>进入应用</Link></header>
    <main>
      <section style={{ maxWidth: 1180, margin: '0 auto', padding: '72px 24px 92px', display: 'grid', gridTemplateColumns: '1.1fr .9fr', gap: 48, alignItems: 'center', background: 'radial-gradient(circle at 78% 30%, rgba(255,255,255,.75), transparent 36%)' }}>
        <div><h1 style={{ margin: 0, fontSize: 'clamp(36px, 4.5vw, 64px)', lineHeight: 1.1, fontWeight: 800, letterSpacing: '-.055em' }}>选一个合拍的人，<br />先聊再决定。</h1><p style={{ maxWidth: 560, margin: '24px 0 0', color: '#625d70', fontSize: 18, lineHeight: 1.7 }}>按关系挑角色，试聊后，把完整人设带到你常用的 AI 工具。</p><div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, marginTop: 32 }}><Link to="/app" className="ui-action" style={{ minHeight: 48, padding: '0 24px', borderRadius: 999, background: '#6a4bd0', color: '#fff', textDecoration: 'none', fontWeight: 800 }}>开始选人 →</Link><a href="#how" className="ui-action" style={{ padding: '0 20px', borderRadius: 999, background: '#fff', color: '#080909', textDecoration: 'none', fontWeight: 700 }}>看看怎么玩</a></div><p style={{ marginTop: 18, color: '#625d70', fontSize: 13 }}>站内试聊需配置自己的模型 Key。</p></div>
        <div style={{ position: 'relative', minHeight: 420, display: 'grid', placeItems: 'center' }}><div style={{ position: 'absolute', width: 210, height: 300, border: '1px solid rgba(106,75,208,.22)', borderRadius: 20, transform: 'rotate(-10deg) translate(-54px, 12px)' }} /><div style={{ position: 'absolute', width: 210, height: 300, border: '1px solid rgba(106,75,208,.18)', borderRadius: 20, transform: 'rotate(10deg) translate(54px, 12px)' }} /><div style={{ width: 280, position: 'relative', zIndex: 1 }}><HoloCard card={card} flippable={false} /></div></div>
      </section>
      <section id="how" style={{ maxWidth: 1180, margin: '0 auto', padding: '24px 24px 100px' }}><div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 16 }}>{['01 按关系选人', '02 试聊看合不合拍', '03 带走完整人设'].map((item, i) => <div key={item} style={{ background: '#fff', borderRadius: 20, padding: 24, boxShadow: '0 8px 24px rgb(40 28 70 / 8%)' }}><span style={{ color: '#6a4bd0', fontWeight: 800 }}>{item.slice(0, 2)}</span><h2 style={{ fontSize: 18, margin: '12px 0 0' }}>{item.slice(3)}</h2><p style={{ color: '#625d70', lineHeight: 1.6 }}>{['先从关系和相处方式开始挑选。', '用几句真实对话感受语气与边界。', '复制完整设定，带到支持的 AI 工具。'][i]}</p></div>)}</div><Link to="/app/workshop" className="ui-action" style={{ marginTop: 28, color: '#6a4bd0', fontWeight: 800 }}>创作我的角色 →</Link></section>
    </main>
    <footer style={{ borderTop: '1px solid #ded8eb', padding: '28px 24px', color: '#625d70', fontSize: 13 }}><div style={{ maxWidth: 1180, margin: '0 auto', display: 'flex', flexWrap: 'wrap', gap: 18, justifyContent: 'space-between' }}><span>管我一下 · 自带 Key，配置留在本机浏览器</span><span><Link to="/app">进入应用</Link> · <Link to="/app/workshop">创作工坊</Link></span></div></footer>
  </div>
}
