import {useEffect,useState} from 'react';
import type {PublicCharacterDetail,User} from '@guanwo/domain';
import {discover} from '../characters/service';
import './detail.css';

type Props={id:string;user:User|null;onBack:()=>void;onLogin:(action:'favorite'|'relationship')=>void;onRelationship:()=>void;actionError?:string};
export default function CharacterDetail({id,user,onBack,onLogin,onRelationship,actionError}:Props){
  const[detail,setDetail]=useState<PublicCharacterDetail|null>(null);
  const[loading,setLoading]=useState(true);
  const[error,setError]=useState('');
  const[retry,setRetry]=useState(0);
  const[favorite,setFavorite]=useState(false);
  const[favoriteError,setFavoriteError]=useState('');
  const[busy,setBusy]=useState(false);
  useEffect(()=>{let active=true;setLoading(true);setError('');setDetail(null);discover.detail(id).then(data=>{if(active)setDetail(data)}).catch(e=>{if(active)setError(e?.message??'详情加载失败')}).finally(()=>{if(active)setLoading(false)});return()=>{active=false}},[id,retry]);
  useEffect(()=>{let active=true;setFavorite(false);setFavoriteError('');if(user)discover.favorites().then(ids=>{if(active)setFavorite(ids.includes(id))}).catch(()=>{if(active)setFavoriteError('收藏状态暂时无法加载')});return()=>{active=false}},[id,user]);
  async function toggleFavorite(){if(!user){onLogin('favorite');return}if(busy)return;setBusy(true);setFavoriteError('');try{if(favorite)await discover.unfavorite(id);else await discover.favorite(id);setFavorite(!favorite)}catch(e:any){setFavoriteError(e?.message??'收藏失败，请重试')}finally{setBusy(false)}}
  return <main className="detail-page"><div className="detail-shell"><header className="detail-top"><button type="button" onClick={onBack} aria-label="返回发现">‹ <span>发现</span></button><span>管我一下</span></header>
    {loading?<div className="detail-state" role="status">正在打开角色详情…</div>:error?<div className="detail-state" role="alert"><h1>{error.includes('不存在')||error.includes('尚未发布')?'暂时看不到这位角色':'详情加载失败'}</h1><p>{error}</p><button onClick={()=>setRetry(x=>x+1)}>重试</button><button onClick={onBack}>返回发现</button></div>:detail&&<>
      <div className="detail-art" aria-label="暂无角色封面，暖光场景占位"><div className="detail-lamp"/><div className="detail-art-copy"><span className="detail-kicker">公开角色 · 一段新的相遇</span><h1>{detail.name}</h1><p>{detail.description}</p></div></div>
      <div className="detail-content"><section aria-labelledby="opening"><h2 id="opening">初见</h2><p className="detail-quote">{detail.opening?`“${detail.opening}”`:'这位角色还没有设置开场白。'}</p></section>
      <div className="detail-columns"><section aria-labelledby="world"><span className="detail-kicker">世界</span><h2 id="world">{detail.world.name||'世界尚未命名'}</h2><p>{detail.world.description||'世界介绍尚未补充。'}</p></section><section aria-labelledby="story"><span className="detail-kicker">故事</span><h2 id="story">{detail.story.name||'故事尚未命名'}</h2><p>{detail.story.summary||'故事梗概尚未补充。'}</p></section></div>
      <section aria-labelledby="scene"><h2 id="scene">初始场景</h2><p>{detail.initialScene||'创作者尚未单独设置初始场景，可先阅读上方故事梗概。'}</p></section>
      <section aria-labelledby="relationship"><h2 id="relationship">与你的关系</h2><p>这里展示公开角色。建立关系后，你的进度与记忆仅属于你的账号。</p><p className="detail-muted">默认关系与边界尚无独立公开字段，建立关系后可在个人空间设置边界。</p></section>
      <section aria-labelledby="usage"><h2 id="usage">如何继续相处</h2><p>建立关系后，可在个人关系空间查看状态与连接 AI 的说明。</p><p className="detail-muted">已知普通移动 App 暂不支持自定义远程 MCP；ChatGPT Web 的远程 MCP 接入需使用公开 HTTPS 地址。</p></section>
      {actionError&&<p role="alert" className="detail-error">{actionError}</p>}
      {favoriteError&&<p role="alert" className="detail-error">{favoriteError} <button onClick={()=>setRetry(x=>x+1)}>重试</button></p>}
      <div className="detail-actions"><button className="detail-primary" onClick={()=>user?onRelationship():onLogin('relationship')}>建立关系</button><button className="detail-secondary" disabled={busy} aria-pressed={favorite} onClick={toggleFavorite}>{favorite?'取消收藏':'收藏'}</button></div></div>
    </>}
  </div></main>
}
