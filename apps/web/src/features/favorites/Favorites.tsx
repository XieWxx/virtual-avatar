import {useEffect,useRef,useState} from 'react';
import type {FavoriteCharacterCard,User} from '@guanwo/domain';
import {discover} from '../characters/service';
import './favorites.css';

type Props={user:User;online:boolean;version:number;favoriteIds:string[];onFavorite:(id:string)=>Promise<void>;onView:(id:string)=>void;onDiscover:()=>void;onRelationships:()=>void;onWorkbench:()=>void;onLogout:()=>void};
export default function Favorites({user,online,version,favoriteIds,onFavorite,onView,onDiscover,onRelationships,onWorkbench,onLogout}:Props){
  const [items,setItems]=useState<FavoriteCharacterCard[]>([]);
  const [nextOffset,setNextOffset]=useState<number|null>(null);
  const [unavailableCount,setUnavailableCount]=useState(0);
  const [loading,setLoading]=useState(online);
  const [moreLoading,setMoreLoading]=useState(false);
  const [loaded,setLoaded]=useState(false);
  const [error,setError]=useState('');
  const [moreError,setMoreError]=useState('');
  const [busy,setBusy]=useState('');
  const [notice,setNotice]=useState('');
  const [refresh,setRefresh]=useState(0);
  const emptyRef=useRef<HTMLButtonElement>(null);
  const moreRef=useRef<HTMLButtonElement>(null);
  const viewRefs=useRef(new Map<string,HTMLButtonElement>());
  const localVersion=useRef<number|null>(null);
  const sequence=useRef(0);
  useEffect(()=>{setItems([]);setLoaded(false);setNextOffset(null);setUnavailableCount(0);setError('')},[user.id]);
  useEffect(()=>{if(localVersion.current===version){localVersion.current=null;return}if(!online){setLoading(false);return}let active=true;const n=++sequence.current;setLoading(true);setError('');setMoreError('');discover.favoritesPage(24,0).then(page=>{if(active&&n===sequence.current){setItems(page.items);setNextOffset(page.nextOffset);setUnavailableCount(page.unavailableCount);setLoaded(true)}}).catch(e=>{if(active&&n===sequence.current)setError(e?.message??'收藏加载失败，请重试')}).finally(()=>{if(active&&n===sequence.current)setLoading(false)});return()=>{active=false}},[user.id,online,refresh,version]);
  async function loadMore(){if(nextOffset===null||moreLoading||!online)return;setMoreLoading(true);setMoreError('');try{const page=await discover.favoritesPage(24,nextOffset);setItems(current=>{const seen=new Set(current.map(x=>x.id));return [...current,...page.items.filter(x=>!seen.has(x.id))]});setNextOffset(page.nextOffset);setUnavailableCount(page.unavailableCount)}catch(e:any){setMoreError(e?.message??'加载更多失败，请重试')}finally{setMoreLoading(false)}}
  async function remove(id:string){if(busy||!online)return;const idx=items.findIndex(x=>x.id===id);setBusy(id);setError('');localVersion.current=version+1;try{await onFavorite(id);const remaining=items.filter(x=>x.id!==id);setItems(remaining);setNextOffset(offset=>offset===null?null:Math.max(0,offset-1));window.setTimeout(()=>{if(remaining.length)viewRefs.current.get(remaining[Math.min(idx,remaining.length-1)].id)?.focus();else if(nextOffset!==null)moreRef.current?.focus();else emptyRef.current?.focus()},0);setNotice('已取消收藏')}catch(e:any){localVersion.current=null;setError(e?.message??'取消收藏失败，请重试')}finally{setBusy('')}}
  async function clearUnavailable(){if(busy||!online)return;setBusy('clear');setError('');try{const result=await discover.clearUnavailableFavorites();setUnavailableCount(count=>Math.max(0,count-result.removedCount));setNotice(`已清理 ${result.removedCount} 条不可见记录`)}catch(e:any){setError(e?.message??'清理失败，请重试')}finally{setBusy('')}}
  return <main className="favorites-page"><div className="favorites-shell"><header className="discover-topbar"><span className="discover-brand">管我一下</span><div className="discover-top-actions"><button type="button" className="discover-text-button" onClick={onWorkbench}>创作者入口</button><button type="button" className="discover-text-button" onClick={onLogout}>退出登录</button></div></header><nav className="user-nav" aria-label="使用者主导航"><button type="button" onClick={onDiscover}>发现</button><button type="button" aria-current="page">我的收藏</button><button type="button" onClick={onRelationships}>我的关系</button></nav><section className="favorites-heading"><p className="discover-eyebrow">留住喜欢的相遇</p><h1>我的收藏</h1><p>这里收着你喜欢的角色。</p></section>
  {!online&&<div className="favorites-message" role="status">当前离线，收藏变更暂时无法同步。连接网络后可重试。</div>}
  {error&&<div className="favorites-message" role="alert">{error}<button onClick={()=>setRefresh(x=>x+1)}>重试</button></div>}
  {notice&&<p role="status" className="favorites-notice">{notice}</p>}
  {unavailableCount>0&&<div className="favorites-message"><p>有 {unavailableCount} 位已收藏角色暂时无法查看，可能已被下架或转为草稿。</p><button disabled={!online||!!busy} onClick={clearUnavailable}>清理不可见记录</button></div>}
  {loading&&!loaded&&<div className="discover-skeletons" role="status" aria-label="正在整理你的收藏…"><div/><div/><div/></div>}
  {loaded&&items.length===0&&nextOffset===null&&online&&!error&&<div className="favorites-message favorites-empty"><h2>还没有收藏的角色</h2><p>去发现一些愿意慢慢认识的人。</p><button type="button" ref={emptyRef} onClick={onDiscover}>去发现</button></div>}
  {items.length>0&&<div className="favorites-grid">{items.map((card,index)=><article className="discover-card" key={card.id}><div className={`discover-card-art favorites-card-art art-${index%4}`} aria-hidden="true"><span className="favorites-window"/><span className="favorites-lamp"/></div><div className="discover-card-body"><p className="discover-card-context">{card.worldName} · {card.scenarioName}</p><h2>{card.name}</h2><p className="discover-card-description">{card.description}</p>{card.sampleLine&&<p className="discover-card-line">“{card.sampleLine}”</p>}<p className="favorites-date">收藏于 {new Intl.DateTimeFormat('zh-CN',{year:'numeric',month:'long',day:'numeric'}).format(new Date(card.favoritedAt))}</p><div className="discover-card-actions"><button type="button" ref={node=>{if(node)viewRefs.current.set(card.id,node);else viewRefs.current.delete(card.id)}} className="discover-view" onClick={()=>onView(card.id)}>查看角色</button><button type="button" className="favorites-remove" aria-pressed="true" aria-label={`取消收藏${card.name}`} disabled={!online||busy===card.id} onClick={()=>remove(card.id)}>{busy===card.id?'处理中…':'取消收藏'}</button></div></div></article>)}</div>}
  {moreError&&<div className="favorites-message" role="alert">{moreError}<button type="button" disabled={!online||moreLoading} onClick={loadMore}>重试加载更多</button></div>}
  {loaded&&nextOffset!==null&&<button type="button" ref={moreRef} className="discover-more" disabled={moreLoading||!online} onClick={loadMore}>{moreLoading?'加载中…':'加载更多'}</button>}{loaded&&items.length>0&&nextOffset===null&&<p className="favorites-end">已经看到全部收藏</p>}
  <nav className="user-nav user-nav-bottom" aria-label="移动端使用者主导航"><button type="button" onClick={onDiscover}>发现</button><button type="button" aria-current="page">我的收藏</button><button type="button" onClick={onRelationships}>我的关系</button></nav></div></main>
}
