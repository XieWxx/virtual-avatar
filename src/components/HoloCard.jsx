import React, { useEffect, useId, useRef, useState } from 'react'
import AppIcon from '../icons/AppIcon'

// 卡池取自 prism-holo-pack（MIT）：11 张 SDF 角色图 + 配色，视觉语言与拆卡页统一。
// 补充了图形化卡背字段（反差双标签 + 三维数值条 + 称呼徽章 + 雷点标签）。
export const HOLO_CARDS = [
  {
    id:'mochi', tags:['开朗', '日常陪伴', '校园回忆', '主动关怀'], name:'Mochi', trait:'初生暖焰', rarity:'COMMON', image:'/holo-pack/assets/characters/mochi.png', emoji:'🔥', category:'他黏你', uses:2431, likes:892,
    identity:'年下小太阳学弟', callYou:'姐姐', surfaceShort:'礼貌安静学弟', innerShort:'贴身粘人小狗',
    stats:{ clingy: 90, tsundere: 36, sweet: 94 },
    quote:'“你别走，我就安安静静待在你旁边。”', taboo:'禁冷暴力 / 敷衍',
    frame:'linear-gradient(155deg,#e8d8ce,#cfb4a4 48%,#9e7e6e)', plaque:'linear-gradient(180deg,rgba(252,246,242,.94),rgba(238,225,216,.96))', edge:'#8c6d5e', ink:'#231712',
    win:'radial-gradient(85% 65% at 50% 26%,rgba(255,244,224,.9),rgba(255,179,138,.55) 44%,transparent 76%),radial-gradient(90% 70% at 50% 88%,#6e2b23,transparent 72%),linear-gradient(170deg,#ff9d76,#d95b49 56%,#4a1c1d)'
  },
  {
    id:'voxel', tags:['外冷内热', '现代都市', '互相守护', '生活感'], name:'Voxel', trait:'晶格构筑', rarity:'COMMON', image:'/holo-pack/assets/characters/voxel.png', emoji:'💚', category:'你管他', uses:1876, likes:731,
    identity:'高冷建筑系合伙人', callYou:'小朋友', surfaceShort:'冷面主理人', innerShort:'回家全听你的',
    stats:{ clingy: 54, tsundere: 24, sweet: 91 },
    quote:'“随你。你说什么，我都听。”', taboo:'熬夜不按时吃饭',
    frame:'linear-gradient(155deg,#d7e4dc,#a9c2b5 48%,#6f8c7e)', plaque:'linear-gradient(180deg,rgba(244,250,246,.94),rgba(223,236,228,.96))', edge:'#5c786a', ink:'#13221b',
    win:'radial-gradient(75% 60% at 50% 30%,rgba(150,255,214,.45),transparent 68%),linear-gradient(175deg,#1b7a64,#0d473b 62%,#06211c)'
  },
  {
    id:'sprout', tags:['温柔', '慢节奏', '擅长安慰', '春日公园'], name:'Sprout', trait:'晨露新芽', rarity:'COMMON', image:'/holo-pack/assets/characters/sprout.png', emoji:'🌱', category:'深夜陪聊', uses:1567, likes:640,
    identity:'治愈花房店主', callYou:'阿宁', surfaceShort:'佛系慢热店主', innerShort:'记住你每顿饭',
    stats:{ clingy: 48, tsundere: 15, sweet: 95 },
    quote:'“先喝口温水，今天不用那么懂事。”', taboo:'禁说教与强迫感',
    frame:'linear-gradient(155deg,#dcebd9,#b1cfa9 48%,#76996f)', plaque:'linear-gradient(180deg,rgba(245,251,243,.94),rgba(226,239,222,.96))', edge:'#63855d', ink:'#142416',
    win:'radial-gradient(80% 55% at 50% 22%,rgba(226,255,189,.78),rgba(114,214,134,.32) 52%,transparent 78%),linear-gradient(175deg,#5ec279,#267847 58%,#0f3b22)'
  },
  {
    id:'cloudy', tags:['傲娇', '欢喜冤家', '记得细节', '雨夜街角'], name:'Nimbus', trait:'高空流云', rarity:'COMMON', image:'/holo-pack/assets/characters/cloudy.png', emoji:'☁️', category:'嘴硬心软', uses:2103, likes:955,
    identity:'傲娇气象研究员', callYou:'喂 / 笨蛋', surfaceShort:'嘴硬别扭精', innerShort:'包里总多揣把伞',
    stats:{ clingy: 74, tsundere: 92, sweet: 86 },
    quote:'“谁等你了？我刚好路过这栋楼。”', taboo:'拿他跟别人比较',
    frame:'linear-gradient(155deg,#dde7f2,#b3c7de 48%,#7891ad)', plaque:'linear-gradient(180deg,rgba(245,249,254,.94),rgba(225,234,245,.96))', edge:'#647d99', ink:'#14202e',
    win:'radial-gradient(90% 60% at 50% 20%,rgba(255,255,255,.88),rgba(173,219,255,.42) 48%,transparent 78%),linear-gradient(175deg,#6bb5ff,#3778c2 58%,#18365e)'
  },
  {
    id:'blaze', tags:['坦率', '欢喜冤家', '热爱音乐', '直球表达'], name:'Ember', trait:'熔核炽羽', rarity:'RARE', image:'/holo-pack/assets/characters/blaze.png', emoji:'🔥', category:'强强拉扯', uses:3204, likes:1288,
    identity:'地下乐队拽哥主唱', callYou:'连名带姓', surfaceShort:'台上狂得要命', innerShort:'输给你甘之如饴',
    stats:{ clingy: 68, tsundere: 90, sweet: 87 },
    quote:'“你倒是敢。行，今晚我陪你玩到底。”', taboo:'突然认怂或假乖',
    frame:'linear-gradient(155deg,#59202b,#2e0f17 50%,#17070c)', plaque:'linear-gradient(180deg,rgba(40,14,21,.93),rgba(24,8,13,.96))', edge:'#1f080e', ink:'#fff0f2',
    win:'radial-gradient(70% 58% at 50% 54%,rgba(255,198,92,.88),rgba(235,68,62,.62) 45%,transparent 76%),linear-gradient(175deg,#5c1020,#2e0712 62%,#120308)'
  },
  {
    id:'ripple', tags:['克制', '耐心倾听', '深夜电台', '情绪稳定'], name:'Tide', trait:'深海潮汐', rarity:'RARE', image:'/holo-pack/assets/characters/ripple.png', emoji:'🌊', category:'深夜陪聊', uses:1890, likes:803,
    identity:'深夜电台主播', callYou:'小满', surfaceShort:'声线微凉克制', innerShort:'为你整晚留着灯',
    stats:{ clingy: 46, tsundere: 18, sweet: 94 },
    quote:'“这么晚还没睡？说吧，整晚都听你的。”', taboo:'说教式安慰',
    frame:'linear-gradient(155deg,#184459,#0c2533 50%,#06131c)', plaque:'linear-gradient(180deg,rgba(13,35,48,.93),rgba(7,20,29,.96))', edge:'#071722', ink:'#e8faff',
    win:'radial-gradient(80% 50% at 50% 18%,rgba(120,242,255,.68),rgba(26,150,196,.36) 48%,transparent 78%),linear-gradient(175deg,#0d5d7a,#072f45 58%,#03131f)'
  },
  {
    id:'amethyst', tags:['外冷内热', '认真沟通', '记得细节', '现代都市'], name:'Facet', trait:'紫晶折射', rarity:'RARE', image:'/holo-pack/assets/characters/amethyst.png', emoji:'💎', category:'嘴硬心软', uses:2340, likes:1001,
    identity:'独立珠宝设计师', callYou:'小祖宗', surfaceShort:'嘴毒挑剔大师', innerShort:'护短速度第一名',
    stats:{ clingy: 72, tsundere: 88, sweet: 90 },
    quote:'“手伸出来，这枚戒指尺寸改好三天了。”', taboo:'受委屈不吭声',
    frame:'linear-gradient(155deg,#372975,#1b1440 50%,#0e0a24)', plaque:'linear-gradient(180deg,rgba(27,20,58,.93),rgba(15,11,34,.96))', edge:'#110c2b', ink:'#f2efff',
    win:'radial-gradient(70% 60% at 50% 42%,rgba(168,130,255,.78),rgba(76,42,176,.48) 52%,transparent 80%),linear-gradient(175deg,#2d1b70,#170d42 62%,#09051f)'
  },
  {
    id:'saturn', tags:['理性', '默契搭档', '平等交流', '现代都市'], name:'Orbit', trait:'星环巡游', rarity:'HOLO', image:'/holo-pack/assets/characters/saturn.png', emoji:'🪐', category:'强强拉扯', uses:2789, likes:1102,
    identity:'金牌诉讼合伙人', callYou:'大名 / 宝贝', surfaceShort:'庭上寸土不让', innerShort:'夜里任你画圈定规矩',
    stats:{ clingy: 65, tsundere: 84, sweet: 88 },
    quote:'“赢了这么多人，偏偏每次栽在你手里。”', taboo:'撩完突然跑掉',
    frame:'linear-gradient(155deg,#2b3f8c,#152052 48%,#0b102e)', plaque:'linear-gradient(180deg,rgba(18,28,68,.93),rgba(10,16,42,.96))', edge:'#0c1336', ink:'#edf3ff',
    win:'radial-gradient(75% 58% at 50% 46%,rgba(88,148,255,.62),rgba(38,68,184,.35) 54%,transparent 82%),linear-gradient(170deg,#0b133b,#162b78 55%,#070b24)'
  },
  {
    id:'nebula', tags:['日常陪伴', '星空露营', '主动关怀', '过度黏人'], name:'Vortex', trait:'星云坍缩', rarity:'HOLO', image:'/holo-pack/assets/characters/nebula.png', emoji:'🌌', category:'他黏你', uses:1998, likes:870,
    identity:'黏人天文学博士', callYou:'引力中心', surfaceShort:'高智商冷感学霸', innerShort:'秒变求抱抱粘人精',
    stats:{ clingy: 96, tsundere: 30, sweet: 93 },
    quote:'“消息晚回八分钟了，要抱三分钟抵消。”', taboo:'已读不回超一小时',
    frame:'linear-gradient(155deg,#54206e,#260d38 50%,#12051c)', plaque:'linear-gradient(180deg,rgba(36,13,52,.93),rgba(19,6,29,.96))', edge:'#160624', ink:'#fcedff',
    win:'radial-gradient(70% 58% at 50% 46%,rgba(255,102,224,.75),rgba(118,34,196,.5) 48%,transparent 82%),linear-gradient(170deg,#24083d,#4d136e 52%,#11041f)'
  },
  {
    id:'helios', tags:['温柔', '细腻', '仪式感', '现代都市'], name:'Helios', trait:'曜金日冕', rarity:'ULTRA', image:'/holo-pack/assets/characters/helios.png', emoji:'☀️', category:'你管他', uses:3120, likes:1290,
    identity:'独立艺术策展人', callYou:'阿宁', surfaceShort:'清贵优雅姐姐', innerShort:'细节宠坏小大人',
    stats:{ clingy: 72, tsundere: 20, sweet: 97 },
    quote:'“天凉了，先拉着我衣角走吧。”', taboo:'受伤自己硬撑',
    frame:'linear-gradient(135deg,#fff0ba,#d9a136 28%,#fff7d6 50%,#bd821c 74%,#f5d67f)', plaque:'linear-gradient(180deg,rgba(255,249,232,.94),rgba(244,228,188,.97))', edge:'#8c5e14', ink:'#2e1c00',
    win:'radial-gradient(66% 56% at 50% 46%,rgba(255,248,196,.96),rgba(255,166,58,.72) 42%,rgba(194,58,48,.48) 74%,transparent 95%),linear-gradient(165deg,#6e2219,#b8531e 48%,#36100d)'
  },
  {
    id:'astral', tags:['慢热', '耐心倾听', '互相守护', '星空露营'], name:'Astral', trait:'秘藏星骸', rarity:'SECRET', image:'/holo-pack/assets/characters/astral.png', emoji:'✦', category:'深夜陪聊', uses:4102, likes:1801,
    identity:'限定典藏守夜人', callYou:'只喊你的名字', surfaceShort:'疏离清冷观测者', innerShort:'记住你每个小愿望',
    stats:{ clingy: 62, tsundere: 28, sweet: 99 },
    quote:'“夜还长，不管你在哪里，回头我在。”', taboo:'把委屈全咽下去',
    frame:'linear-gradient(135deg,#242033,#40325e 28%,#14121f 52%,#2d3c59 76%,#181526)', plaque:'linear-gradient(180deg,rgba(24,21,36,.94),rgba(14,12,23,.97))', edge:'#d4af5a', ink:'#fff5d6',
    win:'radial-gradient(68% 56% at 50% 46%,rgba(255,214,118,.56),rgba(168,78,235,.45) 46%,rgba(42,168,224,.26) 74%,transparent 92%),linear-gradient(165deg,#0d0b18,#22163d 52%,#090812)'
  },
]

const rarityStyle = {
  COMMON: { color:'#dfe7f2', mark:'◆' },
  RARE: { color:'#9b8cff', mark:'◆◆' },
  HOLO: { color:'#5ce6ff', mark:'◆◆◆' },
  ULTRA: { color:'#ffd454', mark:'★★★' },
  SECRET: { color:'#ff7ae6', mark:'✦✦✦' },
}

export default function HoloCard({ card, onClick, flippable = true, backData }) {
  const ref = useRef(null)
  const titleId = useId()
  const facesId = useId()
  const [flipped, setFlipped] = useState(false)
  const frameRef = useRef(0)
  const pendingRef = useRef(null)
  const disabledRef = useRef(false)
  const rs = rarityStyle[card.rarity] || rarityStyle.COMMON

  const back = {
    identity: backData?.identity || card.identity || card.trait,
    callYou: backData?.callYou || card.callYou || '专属称呼',
    surfaceShort: backData?.surfaceShort || card.surfaceShort || '外冷克制',
    innerShort: backData?.innerShort || card.innerShort || '只对你偏爱',
    stats: backData?.stats || card.stats || { clingy: 75, tsundere: 45, sweet: 90 },
    quote: backData?.quote || card.quote || `“${card.trait}，今天也留给你。”`,
    taboo: backData?.taboo || card.taboo || '敷衍 / 冷暴力',
  }

  useEffect(() => {
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    disabledRef.current = reduced || !window.matchMedia?.('(pointer: fine)').matches
    const reset = () => { if (frameRef.current) cancelAnimationFrame(frameRef.current); frameRef.current = 0; pendingRef.current = null; if (ref.current) { ref.current.style.setProperty('--rx', '0deg'); ref.current.style.setProperty('--ry', '0deg'); ref.current.style.setProperty('--mx', '50%'); ref.current.style.setProperty('--my', '50%'); ref.current.classList.remove('is-tilting') } }
    const onVisibility = () => document.hidden && reset()
    document.addEventListener('visibilitychange', onVisibility)
    return () => { document.removeEventListener('visibilitychange', onVisibility); reset() }
  }, [])
  const onMove = (e) => {
    if (!ref.current || disabledRef.current) return
    const r = ref.current.getBoundingClientRect()
    const px = (e.clientX - r.left) / r.width
    const py = (e.clientY - r.top) / r.height
    pendingRef.current = { rx: `${(0.5-py)*10}deg`, ry: `${(px-0.5)*12}deg`, mx: `${px*100}%`, my: `${py*100}%` }
    if (!frameRef.current) frameRef.current = requestAnimationFrame(() => { const node = ref.current; const next = pendingRef.current; frameRef.current = 0; if (!node || !next) return; node.style.setProperty('--rx', next.rx); node.style.setProperty('--ry', next.ry); node.style.setProperty('--mx', next.mx); node.style.setProperty('--my', next.my); node.classList.add('is-tilting') })
  }
  const reset = () => { if (frameRef.current) cancelAnimationFrame(frameRef.current); frameRef.current = 0; pendingRef.current = null; const node = ref.current; if (!node) return; node.style.setProperty('--rx', '0deg'); node.style.setProperty('--ry', '0deg'); node.style.setProperty('--mx', '50%'); node.style.setProperty('--my', '50%'); node.classList.remove('is-tilting') }

  const handleCardClick = (e) => {
    if (e.target.closest('button, a, input, select, textarea')) return
    if (onClick) {
      onClick()
    } else if (flippable) {
      setFlipped(f => !f)
    }
  }

  const handleFlip = (e) => {
    e.stopPropagation()
    setFlipped(f => !f)
  }

  const meters = [
    ['黏人', back.stats.clingy],
    ['嘴硬', back.stats.tsundere],
    ['偏爱', back.stats.sweet],
  ]

  const isCardInteractive = Boolean(onClick || flippable)
  const handleCardKeyDown = (e) => {
    if (!isCardInteractive || e.target !== e.currentTarget) return
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      handleCardClick()
    }
  }

  return (
    <article
      className="hc-wrap"
      aria-labelledby={titleId}
    >
      {flippable && <button type="button" className="hc-flip-btn hc-flip-btn--outside" onClick={handleFlip} aria-label={`${card.name}：切换人设背面`} aria-pressed={flipped} aria-controls={facesId}><AppIcon name="refresh" size={11} /><span>{flipped ? '翻回' : '看人设'}</span></button>}
      <span className="sr-only" aria-live="polite">{flipped ? '已显示人设背面' : '已显示卡面正面'}</span>
      <div
        ref={ref}
        className="hc-card"
        role={isCardInteractive ? 'button' : undefined}
        tabIndex={isCardInteractive ? 0 : undefined}
        aria-label={isCardInteractive ? (onClick ? `打开 ${card.name} 角色详情` : `翻转查看 ${card.name} 人设卡`) : undefined}
        onClick={handleCardClick}
        onKeyDown={handleCardKeyDown}
        onPointerMove={onMove}
        onPointerLeave={reset}
        style={{
          '--frame':card.frame, '--plaque':card.plaque, '--edge':card.edge,
          '--ink':card.ink, '--win':card.win, '--aura':rs.color,
          '--flip-angle': flipped ? '180deg' : '0deg',
          '--portrait-shift-x': 'calc((var(--mx, 50%) - 50%) * .08)', '--portrait-shift-y': 'calc((var(--my, 50%) - 50%) * .06)',
        }}
      >
        {/* 卡面正面 */}
        <div id={facesId} className="hc-face hc-face--front" aria-hidden={flipped} inert={flipped || undefined} style={{ pointerEvents: flipped ? 'none' : 'auto' }}>
          <div className={card.isCustomCover ? 'hc-art hc-art--cover hc-art--portrait' : 'hc-art'}>
            <img className={card.isCustomCover ? 'hc-art-foreground' : ''} src={card.image} alt={card.name} draggable="false" />
            {card.isCustomCover && <span className="hc-art-depth" aria-hidden="true" />}
          </div>
          <div className="hc-holo" />
          <div className="hc-glare" />
          <div className="hc-plaque">
            <div className="hc-head"><b id={titleId}>{card.name}</b><span>{card.category}</span></div>
            <div className="hc-trait">{card.trait}</div>
            <div className="hc-foot">
              <span>{rs.mark} {card.rarity}</span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                <AppIcon name="good" size={10} /> {card.uses}
              </span>
            </div>
          </div>
        </div>

        {/* 卡面背面（可视化图鉴卡背：缩略图 + 反差双格 + 数值条 + 徽章 + 台词） */}
        <div
          className="hc-face hc-face--back"
          aria-hidden={!flipped}
          inert={!flipped || undefined}
          style={{ pointerEvents: flipped ? 'auto' : 'none' }}
          onClick={(e) => { if (!onClick) return; e.stopPropagation(); setFlipped(false); }}
        >
          <div className="hc-back-inner">
            <div className="hc-back-top">
              <div className="hc-back-id">
                <div className={card.isCustomCover ? 'hc-mini-avatar hc-mini-avatar--cover' : 'hc-mini-avatar'}>
                  <img src={card.image} alt={card.name} draggable="false" />
                </div>
                <div style={{ minWidth: 0 }}>
                  <div className="hc-back-title">
                    <span>{card.name}</span>
                    <span className="hc-call-pill">喊你:{back.callYou}</span>
                  </div>
                  <div className="hc-back-sub">{back.identity}</div>
                </div>
              </div>
            </div>

            {/* 人前 vs 私下 双格可视化对比 */}
            <div className="hc-contrast-row">
              <div className="hc-contrast-box">
                <div className="hc-contrast-k" style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
                  <AppIcon name="eye" size={9} /> 人前
                </div>
                <div className="hc-contrast-v">{back.surfaceShort}</div>
              </div>
              <div className="hc-contrast-box hc-contrast-box--hot">
                <div className="hc-contrast-k" style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
                  <AppIcon name="smail" size={9} /> 私下
                </div>
                <div className="hc-contrast-v">{back.innerShort}</div>
              </div>
            </div>

            {/* 三维人设数值条 */}
            <div className="hc-meters">
              {meters.map(([label, val]) => (
                <div key={label} className="hc-meter-row">
                  <span>{label}</span>
                  <div className="hc-meter-track">
                    <div className="hc-meter-fill" style={{ width: `${val}%` }} />
                  </div>
                  <span style={{ textAlign: 'right', opacity: 0.85 }}>{val}</span>
                </div>
              ))}
            </div>

            {/* 属性与红线胶囊 */}
            <div className="hc-tags-row">
              <span className="hc-tag-pill" style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                <AppIcon name="mark" size={9} /> {card.category}
              </span>
              <span className="hc-tag-pill hc-tag-pill--warn" style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                <AppIcon name="warn" size={9} /> {back.taboo}
              </span>
            </div>

            {/* 招牌台词气泡 */}
            <div className="hc-back-quote">{back.quote}</div>

            <div className="hc-back-foot">
              <span>{rs.mark} {card.rarity}</span>
              {onClick ? (
                <button
                  type="button"
                  className="hc-back-go"
                  onClick={(e) => {
                    e.stopPropagation()
                    onClick()
                  }}
                >
                  看完整人设 →
                </button>
              ) : (
                <span>点击翻回卡面</span>
              )}
            </div>
          </div>
        </div>
      </div>
    </article>
  )
}
