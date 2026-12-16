import React from 'react'
import { Link } from 'react-router-dom'
import { motion } from 'framer-motion'
import FooterPage from '../footer/FooterPage'
import HoloCard, { HOLO_CARDS } from '../components/HoloCard'
import '../components/HoloCard.css'
import { Ambient } from '../components'
import gaze from '../footer/gaze-frames.json'
import AppIcon from '../icons/AppIcon'
const FOOTER_GAZE = gaze

const fade = { hidden:{ opacity:0, y:24 }, show:{ opacity:1, y:0 } }

export default function Landing() {
  React.useEffect(() => {
    const prevBg = document.body.style.background
    const prevTitle = document.title
    document.body.style.background = '#f0eefa'
    document.title = '管我一下 · 关系型人设精选'
    return () => { document.body.style.background = prevBg; document.title = prevTitle }
  }, [])
  return (
    <div className="landing-soft">
      <header className="relative z-10 max-w-6xl mx-auto px-4 md:px-6 h-20 flex items-center justify-between">
        <div className="text-2xl font-black tracking-tight" style={{color:'#080909'}}>管我一下</div>
        <div className="flex items-center gap-3">
          <Link to="/app" className="hidden sm:block text-sm" style={{color:'rgba(8,9,9,.65)'}}>进入应用</Link>
          <Link to="/app" className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full text-sm font-bold text-white" style={{background:'#080909'}}>
            今晚选谁 <AppIcon name="right" size={16} />
          </Link>
        </div>
      </header>

      {/* Hero：柔紫 + 角色视频眼神跟随（复用 footer 原型资产） */}
      <section className="relative z-10 max-w-6xl mx-auto px-4 md:px-6 pt-8 md:pt-12">
        <div className="relative overflow-hidden rounded-[2rem]" style={{background:'#e9e6f7'}}>
          <div className="grid md:grid-cols-2 items-center min-h-[420px] md:min-h-[520px]">
            <div className="relative z-10 p-8 md:p-14">
              <motion.div initial="hidden" animate="show" transition={{staggerChildren:.1}}>
                <motion.div variants={fade} className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full text-xs mb-6" style={{background:'rgba(255,255,255,.7)',color:'#4a4370'}}>
                  <AppIcon name="collection" size={14} /> 关系型人设精选 · 试聊后再决定
                </motion.div>
                <motion.h1 variants={fade} className="text-5xl md:text-6xl font-black leading-tight tracking-tight" style={{color:'#080909',fontFamily:'Epilogue, PingFang SC, sans-serif'}}>
                  3 秒选对人，<br/>今晚聊个够
                </motion.h1>
                <motion.p variants={fade} className="mt-6 text-base leading-relaxed max-w-md" style={{color:'rgba(8,9,9,.6)'}}>
                  不看年龄身高，只看关系。他黏你、你管他、嘴硬心软、深夜陪聊——挑一个合心意的，先试聊两句，再决定要不要领走。
                </motion.p>
                <motion.div variants={fade} className="mt-8 flex flex-wrap gap-3">
                  <Link to="/app" className="inline-flex items-center gap-2 px-7 py-3.5 rounded-full text-sm font-bold text-white" style={{background:'#080909'}}>开始选人 <AppIcon name="right" size={17} /></Link>
                  <a href="#how" className="inline-flex items-center gap-2 px-7 py-3.5 rounded-full text-sm font-bold" style={{background:'rgba(255,255,255,.7)',color:'#080909'}}><AppIcon name="play" size={15} />看看怎么玩</a>
                </motion.div>
              </motion.div>
            </div>
            {/* 角色视频：本地 footer 原型资产，眼神跟随鼠标 */}
            <div className="relative h-64 md:h-full min-h-[320px] overflow-hidden">
              <video className="landing-gaze" muted playsInline preload="auto" src="/footer-scrub.mp4" aria-hidden="true" />
              <p className="absolute bottom-3 left-0 right-0 text-center text-xs" style={{color:'rgba(8,9,9,.45)'}}>试试移动鼠标，TA 会看着你</p>
            </div>
          </div>
        </div>
      </section>

      {/* 玩法四步 */}
      <section id="how" className="relative z-10 max-w-6xl mx-auto px-4 md:px-6 py-20">
        <Label>HOW IT WORKS</Label>
        <h2 className="text-3xl md:text-4xl font-black mt-2" style={{color:'#080909'}}>从选人到开聊，就这么简单</h2>
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4 mt-10">
          {[
            ['先看关系','六大关系分类，一眼看懂他在你面前什么样。'],
            ['试聊再定','卡片上直接聊两句，合不合拍聊过才知道。'],
            ['调成我的','人话开关一点就变，黏人、嘴硬、少说教随你挑。'],
            ['短码分享','6 位短码 + 海报，发朋友一句话就能安利。'],
          ].map(([t,d],i)=>(
            <div key={i} className="rounded-3xl p-6" style={{background:'#fff',border:'1px solid rgba(8,9,9,.06)'}}>
              <div className="text-xs mb-5" style={{color:'#8b84b8'}}>0{i+1}</div>
              <h3 className="font-bold text-lg mb-2" style={{color:'#080909'}}>{t}</h3>
              <p className="text-sm leading-relaxed" style={{color:'rgba(8,9,9,.55)'}}>{d}</p>
            </div>
          ))}
        </div>
      </section>

      {/* 全息典藏卡展示（与广场/拆卡统一视觉） */}
      <section className="relative z-10 max-w-6xl mx-auto px-4 md:px-6 py-16">
        <Label>THE COLLECTION</Label>
        <h2 className="text-3xl md:text-4xl font-black mt-2" style={{color:'#080909'}}>每一张，都是典藏</h2>
        <p className="mt-2 text-sm" style={{color:'rgba(8,9,9,.55)'}}>全息卡面、金属铭牌、3D 视差——和广场、拆卡页用的是同一套卡面语言。</p>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4 md:gap-6 mt-10">
          {HOLO_CARDS.slice(0,4).map(c=><HoloCard key={c.id} card={c} onClick={()=>window.location.href='/app?tab=square'} />)}
        </div>
        <div className="text-center mt-8">
          <Link to="/app/holo" className="inline-flex items-center gap-2 px-6 py-3 rounded-full text-sm font-bold text-white" style={{background:'#080909'}}>去拆一包惊喜 <AppIcon name="right" size={16} /></Link>
        </div>
      </section>

      {/* 稳定保障 */}
      <section className="relative z-10 max-w-6xl mx-auto px-4 md:px-6 py-16">
        <div className="rounded-[2rem] p-8 md:p-12 grid md:grid-cols-2 gap-10 items-center" style={{background:'#fff',border:'1px solid rgba(8,9,9,.06)'}}>
          <div>
            <Label>WHY 管我一下</Label>
            <h2 className="text-3xl md:text-4xl font-black mt-2 leading-tight" style={{color:'#080909'}}>不是冷冰冰的参数，<br/>是有反差感的人。</h2>
            <p className="mt-5 leading-relaxed text-sm" style={{color:'rgba(8,9,9,.6)'}}>来自真实用户的诉求：要活人感，不要客服腔；先看雷点再心动；记得住碎事，也要防 OOC、防代打。这些都默认内置，你只管选人、开聊。</p>
            <div className="mt-6 flex flex-wrap gap-2">
              {['防 OOC','防代打','长期记忆','聊崩急救','人话调校'].map(t=>(
                <span key={t} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs" style={{background:'#f0eefa',color:'#4a4370'}}><AppIcon name="selected" size={13} />{t}</span>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            {[['3秒','直出选人'],['6位','分享短码'],['9步','捏出专属'],['0元','全程免费']].map(([n,l])=>(
              <div key={l} className="rounded-2xl p-5 text-center" style={{background:'#f0eefa'}}>
                <div className="text-3xl font-black" style={{color:'#6a4bd0'}}>{n}</div>
                <div className="text-xs mt-1" style={{color:'rgba(8,9,9,.5)'}}>{l}</div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* CTA */}
      <section className="relative z-10 max-w-6xl mx-auto px-4 md:px-6 py-16 text-center">
        <h2 className="text-4xl md:text-5xl font-black" style={{color:'#080909'}}>今晚，想让谁陪你？</h2>
        <p className="mt-4 text-sm" style={{color:'rgba(8,9,9,.55)'}}>免费的，几分钟就能找到答案。</p>
        <Link to="/app" className="inline-flex items-center gap-2 px-10 py-4 mt-8 rounded-full text-base font-bold text-white" style={{background:'#080909'}}>进入「今晚选谁」 <AppIcon name="right" size={18} /></Link>
      </section>

      {/* 页脚：footer 原型原样保留 */}
      <FooterPage />

      <GazeScript />
    </div>
  )
}

function Label({children}) { return <span className="text-xs font-bold tracking-[0.2em]" style={{color:'#8b84b8'}}>{children}</span> }

// 落地页 Hero 视频复用 footer 的眼神跟随逻辑（对象式 gaze seek）。
function GazeScript() {
  React.useEffect(() => {
    const v = document.querySelector('.landing-gaze')
    if (!v) return
    let raf = 0, desired = 0, pointer = null, disposed = false
    const frames = FOOTER_GAZE
    const TAU = Math.PI*2, wrap = a => (a%TAU+TAU)%TAU
    const timeFor = angle => {
      const t=wrap(angle); let best=frames[0][1], bd=Infinity
      for(const [sa,time] of frames){const d0=Math.abs(t-sa);const d=Math.min(d0,TAU-d0);if(d<bd){bd=d;best=time;}}
      return best+1/240
    }
    const seek=()=>{raf=0;if(disposed||v.readyState<2||v.seeking)return;if(Math.abs(v.currentTime-desired)>1/48)v.currentTime=Math.min(desired,v.duration-1/24)}
    const sched=()=>{if(!raf)raf=requestAnimationFrame(seek)}
    const upd=()=>{
      if(!pointer)return
      const r=v.getBoundingClientRect(), s=Math.max(r.width/1920,r.height/1080)
      const ex=r.left+r.width/2+(948-960)*s, ey=r.top+r.height/2+(418-540)*s
      const dx=pointer.x-ex, dy=pointer.y-ey
      if(Math.hypot(dx,dy)>8){desired=timeFor(Math.atan2(dy,dx));sched()}
    }
    const move=e=>{pointer={x:e.clientX,y:e.clientY};upd()}
    const ready=()=>{v.pause();upd();sched()}
    v.addEventListener('seeked',sched); v.addEventListener('loadeddata',ready)
    window.addEventListener('pointermove',move,{passive:true}); window.addEventListener('resize',upd); window.addEventListener('scroll',upd,{passive:true})
    if(v.readyState>=2)ready()
    return ()=>{disposed=true;cancelAnimationFrame(raf);v.removeEventListener('seeked',sched);v.removeEventListener('loadeddata',ready);window.removeEventListener('pointermove',move);window.removeEventListener('resize',upd);window.removeEventListener('scroll',upd)}
  }, [])
  return null
}
