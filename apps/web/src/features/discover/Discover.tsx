import {useEffect,useState} from 'react';
import type {PublicCharacterCard,User} from '@guanwo/domain';
import {discover} from '../characters/service';
import './discover.css';

type Props={user:User|null;active:boolean;online:boolean;error:any;onClearError:()=>void;onLogin:()=>void;onView:(id:string)=>void;onFavoriteGuest:(id:string)=>void;onWorkbench:()=>void;onLogout:()=>void};

export default function Discover({user,active,online,error,onClearError,onLogin,onView,onFavoriteGuest,onWorkbench,onLogout}:Props){
  const[query,setQuery]=useState('');
  const[search,setSearch]=useState('');
  const[items,setItems]=useState<PublicCharacterCard[]>([]);
  const[nextOffset,setNextOffset]=useState<number|null>(null);
  const[loading,setLoading]=useState(true);
  const[moreLoading,setMoreLoading]=useState(false);
  const[loadError,setLoadError]=useState('');
  const[favorites,setFavorites]=useState<string[]>([]);
  const[favoriteError,setFavoriteError]=useState('');
  const[busyFavorite,setBusyFavorite]=useState('');
  const[refresh,setRefresh]=useState(0);
  useEffect(()=>{const timer=window.setTimeout(()=>setSearch(query.trim()),250);return()=>window.clearTimeout(timer)},[query]);
  useEffect(()=>{
    let active=true;
    if(!online){setLoading(false);return}
    setLoading(true);setLoadError('');setItems([]);setNextOffset(null);
    discover.list(search).then(page=>{if(active){setItems(page.items);setNextOffset(page.nextOffset)}}).catch(e=>{if(active)setLoadError(e?.message??'暂时无法加载角色')}).finally(()=>{if(active)setLoading(false)});
    return()=>{active=false};
  },[search,refresh,online]);
  useEffect(()=>{
    let active=true;
    if(!user){setFavorites([]);return}
    discover.favorites().then(ids=>{if(active)setFavorites(ids)}).catch(()=>{if(active)setFavoriteError('收藏状态暂时无法加载，请刷新重试')});
    return()=>{active=false};
  },[user,active]);
  async function loadMore(){if(nextOffset===null||moreLoading)return;setMoreLoading(true);setLoadError('');try{const page=await discover.list(search,nextOffset);setItems(current=>[...current,...page.items]);setNextOffset(page.nextOffset)}catch(e:any){setLoadError(e?.message??'更多角色加载失败')}finally{setMoreLoading(false)}}
  async function toggleFavorite(id:string){
    if(!user){onFavoriteGuest(id);return}
    if(busyFavorite)return;
    setBusyFavorite(id);setFavoriteError('');
    const saved=favorites.includes(id);
    try{if(saved)await discover.unfavorite(id);else await discover.favorite(id);setFavorites(current=>saved?current.filter(x=>x!==id):[...current,id])}
    catch(e:any){setFavoriteError(e?.message??'收藏操作失败，请重试')}
    finally{setBusyFavorite('')}
  }
  return <main className="discover-page">
    <div className="discover-shell">
      <header className="discover-topbar"><span className="discover-brand">管我一下</span><div className="discover-top-actions"><button type="button" className="discover-text-button" onClick={onWorkbench}>创作者入口</button>{user?<button type="button" className="discover-text-button" onClick={onLogout}>退出登录</button>:<button type="button" className="discover-text-button" onClick={onLogin}>登录</button>}</div></header>
      <section className="discover-hero" aria-labelledby="discover-title"><div className="discover-lamp" aria-hidden="true"/><p className="discover-eyebrow">发现 · 一段新的相遇</p><h1 id="discover-title">今晚，想遇见谁？</h1><p className="discover-intro">从真实发布的角色里，找到愿意慢慢认识的人。</p></section>
      <form className="discover-search" role="search" onSubmit={e=>{e.preventDefault();setSearch(query.trim())}}><label htmlFor="discover-query">搜索角色、世界或故事</label><div className="discover-search-row"><span aria-hidden="true">⌕</span><input id="discover-query" type="search" value={query} onChange={e=>setQuery(e.target.value)} placeholder="搜索角色、世界或故事"/><button type="submit">搜索</button></div></form>
      <nav className="discover-types" aria-label="资产类型"><span className="discover-type active" aria-current="page">角色</span><span className="discover-type pending">世界 · 筹备中</span><span className="discover-type pending">故事 · 筹备中</span><span className="discover-type pending">群像 · 筹备中</span></nav>
      <div className="discover-filter-note"><strong>氛围筛选</strong><span>当前角色尚未标注氛围，暂无可筛选项。</span></div>
      {!online&&<div className="discover-message" role="status"><strong>当前离线</strong><p>连接网络后可重新加载角色；收藏和建立关系需要网络。</p></div>}
      {error&&<div className="discover-message" role="alert"><strong>{error.message??'暂时无法打开角色'}</strong><button type="button" onClick={onClearError}>知道了</button></div>}
      {favoriteError&&<div className="discover-message" role="alert"><strong>{favoriteError}</strong><button type="button" onClick={()=>{setFavoriteError('');if(user)discover.favorites().then(setFavorites).catch(()=>setFavoriteError('收藏状态暂时无法加载'))}}>重试</button></div>}
      <div className="discover-list-heading"><h2>角色相遇</h2><span>{loading?'正在寻找…':`${items.length} 位角色${nextOffset!==null?'，还有更多':''}`}</span></div>
      {loading?<div className="discover-skeletons" role="status" aria-label="正在加载角色"><div/><div/><div/></div>
      :loadError&&items.length===0?<div className="discover-message" role="alert"><strong>角色加载失败</strong><p>{loadError}</p><button type="button" onClick={()=>setRefresh(x=>x+1)}>重试加载</button></div>
      :!online&&items.length===0?null
      :items.length===0?<div className="discover-message" role="status"><strong>{search?'没有找到符合条件的角色':'还没有公开角色'}</strong><p>{search?'试试更短的名字，或清空搜索词。':'发布后的角色会出现在这里。'}</p>{search&&<button type="button" onClick={()=>{setQuery('');setSearch('')}}>清空搜索</button>}</div>
      :<><div className="discover-masonry">{items.map((card,index)=><article className="discover-card" key={card.id}><div className={`discover-card-art art-${index%4}`} aria-hidden="true"><span className="discover-art-orb"/></div><div className="discover-card-body"><p className="discover-card-context">{card.worldName} · {card.scenarioName}</p><h3>{card.name}</h3><p className="discover-card-description">{card.description}</p>{card.sampleLine&&<p className="discover-card-line">“{card.sampleLine}”</p>}<p className="discover-creator">公开角色</p><div className="discover-card-actions"><button type="button" className="discover-view" onClick={()=>onView(card.id)}>查看角色</button><button type="button" className="discover-favorite" disabled={busyFavorite===card.id} aria-pressed={favorites.includes(card.id)} aria-label={`${favorites.includes(card.id)?'取消收藏':'收藏'}${card.name}`} onClick={()=>toggleFavorite(card.id)}>{favorites.includes(card.id)?'♥':'♡'}</button></div></div></article>)}</div>{loadError&&<div className="discover-message" role="alert">{loadError}</div>}{nextOffset!==null&&<button type="button" className="discover-more" disabled={moreLoading||!online} onClick={loadMore}>{moreLoading?'加载中…':'查看更多角色'}</button>}</>}
    </div>
  </main>
}
