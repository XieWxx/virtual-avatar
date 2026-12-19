import {useEffect,useRef,useState} from 'react';
import type {User,CharacterTemplate} from '@guanwo/domain';
import {getToken,clearLocalUser} from './features/api/client';
import {auth} from './features/auth/service';
import {characters,discover} from './features/characters/service';
import {Alert,Button,Card,EmptyState,Field,Toast,Badge} from './components/ui';
import Discover from './features/discover/Discover';
import CharacterDetail from './features/detail/CharacterDetail';
import Favorites from './features/favorites/Favorites';
import Relationships from './features/relationships/Relationships';
import Wizard from './features/workshop/Wizard';
import Runtime from './features/runtime/Runtime';

type Page='discover'|'favorites'|'relationships'|'detail'|'auth'|'workbench'|'wizard'|'runtime';
type Intent={kind:'favorite'|'favorites'|'relationship'|'relationships'|'workbench';id?:string};
const route=():Page=>window.location.pathname==='/favorites'?'favorites':window.location.pathname==='/relationships'?'relationships':/^\/relationships\/[^/]+\/?$/.test(window.location.pathname)?'runtime':/^\/characters\/[^/]+\/?$/.test(window.location.pathname)?'detail':'discover';
const pathId=(kind:'characters'|'relationships'='characters')=>{const raw=new RegExp(`^/${kind}/([^/]+)/?$`).exec(window.location.pathname)?.[1];if(!raw)return null;try{return decodeURIComponent(raw)}catch{return raw}};

export default function App(){
  const[user,setUser]=useState<User|null>(null);
  const[checking,setChecking]=useState(!!getToken());
  const[page,setPage]=useState<Page>(route);
  const[detailId,setDetailId]=useState<string|null>(pathId);
  const[returnTo,setReturnTo]=useState<'discover'|'favorites'|'relationships'>('discover');
  const[runtimeReturnTo,setRuntimeReturnTo]=useState<'detail'|'relationships'|'workbench'>('workbench');
  const[relationshipsVersion,setRelationshipsVersion]=useState(0);
  const relationshipSeq=useRef(0);
  const[favoriteIds,setFavoriteIds]=useState<string[]>([]);
  const[favoritesVersion,setFavoritesVersion]=useState(0);
  const[favoritesError,setFavoritesError]=useState('');
  const[favoritesLoading,setFavoritesLoading]=useState(false);
  const ownerRef=useRef<string|null>(null);
  const requestSeq=useRef(0);
  const pendingLoginFavorite=useRef<{owner:string;id:string}|null>(null);
  const[intent,setIntent]=useState<Intent|null>(null);
  const[selected,setSelected]=useState<CharacterTemplate|null>(null);
  const[list,setList]=useState<CharacterTemplate[]>([]);
  const[error,setError]=useState<any>(null);
  const[toast,setToast]=useState('');
  const[online,setOnline]=useState(navigator.onLine);
  const[sessionPendingOffline,setSessionPendingOffline]=useState(false);
  const previousOnline=useRef(online);
  useEffect(()=>{const onPop=()=>{const next=route();if(next==='discover'&&window.location.pathname!=='/')history.replaceState(null,'','/');const id=pathId();setDetailId(id);if((next==='favorites'||next==='relationships'||next==='runtime')&&!user&&!sessionPendingOffline){setIntent(next==='runtime'?{kind:'relationship',id:pathId('relationships')??undefined}:{kind:next as 'favorites'|'relationships'});setPage('auth')}else if(next==='runtime'){const characterId=pathId('relationships');if(characterId&&user)void loadRelationship(characterId,'relationships',false);else setPage(next)}else setPage(next)};window.addEventListener('popstate',onPop);return()=>window.removeEventListener('popstate',onPop)},[user,sessionPendingOffline]);
  useEffect(()=>{if(route()==='discover'&&window.location.pathname!=='/')history.replaceState(null,'','/')},[]);
  async function validateSession(){if(!getToken())return;setChecking(true);try{setUser(await auth.me());setSessionPendingOffline(false)}catch(error:any){if(error?.code==='UNAUTHORIZED'){clearLocalUser();setUser(null);setSessionPendingOffline(false)}else setSessionPendingOffline(true)}finally{setChecking(false)}}
  useEffect(()=>{if(!getToken()){setChecking(false);return}if(!navigator.onLine){setSessionPendingOffline(true);setChecking(false);return}void validateSession()},[]);
  useEffect(()=>{if(online&&!previousOnline.current&&sessionPendingOffline&&getToken())void validateSession();previousOnline.current=online},[online,sessionPendingOffline]);
  useEffect(()=>{if(user&&page==='runtime'&&!selected){const id=pathId('relationships');if(id)void loadRelationship(id,'relationships',false)}},[user?.id,page,selected]);
  useEffect(()=>{if(checking||sessionPendingOffline)return;if(!user){ownerRef.current=null;requestSeq.current++;setFavoriteIds([]);setFavoritesError('');relationshipSeq.current++;setSelected(null);setIntent(current=>current?.kind==='favorites'||current?.kind==='relationships'||current?.kind==='relationship'?current:null);if(route()==='favorites'||route()==='relationships'||route()==='runtime'){const next=route();setIntent(next==='runtime'?{kind:'relationship',id:pathId('relationships')??undefined}:{kind:next as 'favorites'|'relationships'});setPage('auth')}return}ownerRef.current=user.id;if(pendingLoginFavorite.current?.owner===user.id)return;const n=++requestSeq.current;setFavoriteIds([]);setFavoritesError('');setFavoritesLoading(true);discover.favorites().then(ids=>{if(ownerRef.current===user.id&&n===requestSeq.current)setFavoriteIds(ids)}).catch(e=>{if(ownerRef.current===user.id&&n===requestSeq.current)setFavoritesError(e?.message??'收藏状态暂时无法加载')}).finally(()=>{if(n===requestSeq.current)setFavoritesLoading(false)})},[user?.id,checking,sessionPendingOffline]);
  function retryFavorites(){if(!user)return;const owner=user.id,n=++requestSeq.current;setFavoritesError('');setFavoritesLoading(true);discover.favorites().then(ids=>{if(ownerRef.current===owner&&n===requestSeq.current)setFavoriteIds(ids)}).catch(e=>{if(ownerRef.current===owner&&n===requestSeq.current)setFavoritesError(e?.message??'收藏状态暂时无法加载')}).finally(()=>{if(n===requestSeq.current)setFavoritesLoading(false)})}
  async function toggleFavorite(id:string){if(!user)throw new Error('请先登录');const owner=user.id,saved=favoriteIds.includes(id);setFavoritesError('');try{if(saved)await discover.unfavorite(id);else await discover.favorite(id);if(ownerRef.current!==owner)return;requestSeq.current++;setFavoritesLoading(false);setFavoriteIds(current=>saved?current.filter(x=>x!==id):current.includes(id)?current:[...current,id]);setFavoritesVersion(x=>x+1)}catch(e:any){if(ownerRef.current===owner)setFavoritesError(e?.message??'收藏操作失败，请重试');throw e}}
  useEffect(()=>{const on=()=>setOnline(navigator.onLine);window.addEventListener('online',on);window.addEventListener('offline',on);return()=>{window.removeEventListener('online',on);window.removeEventListener('offline',on)}},[]);
  useEffect(()=>{if(user&&page==='workbench')characters.list().then(data=>{setList(data);setError(null)}).catch(setError)},[user,page]);
  function flash(message:string){setToast(message);window.setTimeout(()=>setToast(''),3000)}
  function requireLogin(next:Intent){if(next.id&&!detailId){history.pushState(null,'',`/characters/${encodeURIComponent(next.id)}`);setDetailId(next.id)}setIntent(next);setPage('auth')}
  function openDetail(id:string,from:'discover'|'favorites'|'relationships'='discover'){setReturnTo(from);setError(null);history.pushState(null,'',`/characters/${encodeURIComponent(id)}`);setDetailId(id);setPage('detail')}
  function openFavorites(){history.pushState(null,'','/favorites');setDetailId(null);if(!user&&!sessionPendingOffline){setIntent({kind:'favorites'});setPage('auth')}else setPage('favorites')}
  function openRelationships(){history.pushState(null,'','/relationships');setDetailId(null);if(!user&&!sessionPendingOffline){setIntent({kind:'relationships'});setPage('auth')}else setPage('relationships')}
  function backRelationships(){history.pushState(null,'','/relationships');setDetailId(null);setPage('relationships')}
  function backFavorites(){history.pushState(null,'','/favorites');setDetailId(null);setPage('favorites')}
  function backDiscover(){setError(null);history.replaceState(null,'','/');setDetailId(null);setPage('discover')}
  async function loadRelationship(id:string,from:'detail'|'relationships'|'workbench',push=true){
    const n=++relationshipSeq.current;setRuntimeReturnTo(from);setError(null);
    try{const character=await characters.get(id);if(n!==relationshipSeq.current)return;setSelected(character);if(push)history.pushState(null,'',`/relationships/${encodeURIComponent(id)}`);setPage('runtime')}catch(e){if(n===relationshipSeq.current){setError(e);setPage(from==='relationships'?'relationships':'detail')}}
  }
  async function enterRelationship(id:string){if(!user){requireLogin({kind:'relationship',id});return}await loadRelationship(id,'detail')}
  async function loggedIn(nextUser:User){
    const next=intent;setIntent(null);
    const favoriteId=next?.kind==='favorite'?next.id:undefined;
    pendingLoginFavorite.current=favoriteId?{owner:nextUser.id,id:favoriteId}:null;
    ownerRef.current=nextUser.id;requestSeq.current++;setFavoriteIds([]);setFavoritesError('');setUser(nextUser);relationshipSeq.current++;setSelected(null);
    if(favoriteId){
      const owner=nextUser.id;
      let added=false;
      try{await discover.favorite(favoriteId);added=true;flash('已加入收藏')}catch{flash('收藏失败，请重试')}
      if(ownerRef.current===owner){
        const n=++requestSeq.current;
        setFavoritesLoading(true);
        try{const ids=await discover.favorites();if(ownerRef.current===owner&&n===requestSeq.current)setFavoriteIds([...new Set([...ids,...(added?[favoriteId]:[])])])}
        catch(e:any){if(ownerRef.current===owner&&n===requestSeq.current){setFavoriteIds(current=>[...new Set([...current,...(added?[favoriteId]:[])])]);setFavoritesError(e?.message??'收藏状态暂时无法加载')}}
        finally{if(ownerRef.current===owner&&n===requestSeq.current)setFavoritesLoading(false)}
        if(added&&ownerRef.current===owner)setFavoritesVersion(x=>x+1);
      }
    }
    if(next?.kind==='relationship'&&next.id){const direct=route()==='runtime';await loadRelationship(next.id,direct?'relationships':'detail',!direct)}
    else if(next?.id){setDetailId(next.id);setPage('detail')}
    else setPage(next?.kind==='favorites'||route()==='favorites'?'favorites':next?.kind==='relationships'||route()==='relationships'?'relationships':next?.kind==='workbench'?'workbench':pathId()?'detail':'discover');
  }
  async function start(){try{setError(null);setSelected(await characters.preset());setPage('wizard')}catch(e){setError(e)}}
  async function logout(){relationshipSeq.current++;ownerRef.current=null;requestSeq.current++;setFavoriteIds([]);setFavoritesError('');setIntent(null);try{await auth.logout()}catch{}setUser(null);setSelected(null);setList([]);backDiscover()}
  if(checking)return <main className="shell"><p role="status">正在校验会话…</p></main>;
  return <>
    <div hidden={page!=='discover'}><Discover user={user} active={page==='discover'} online={online} error={error} onClearError={()=>setError(null)} onLogin={()=>{setIntent(null);setPage('auth')}} onView={id=>openDetail(id,'discover')} onFavoriteGuest={id=>requireLogin({kind:'favorite',id})} onWorkbench={()=>user?setPage('workbench'):requireLogin({kind:'workbench'})} onLogout={logout} onFavorites={openFavorites} onRelationships={openRelationships} favoriteIds={favoriteIds} favoritesError={favoritesError} onRetryFavorites={retryFavorites} onToggleFavorite={toggleFavorite}/></div>
    {page==='discover'?null:(page==='favorites'||page==='relationships'||page==='runtime')&&sessionPendingOffline&&!user?<main className="shell"><div className="stack form-width" role="status"><h1>{page==='favorites'?'我的收藏':'我的关系'}</h1><p>当前离线，恢复网络后会自动校验登录并加载你的{page==='favorites'?'收藏':'关系'}。</p><Button onClick={backDiscover}>返回发现</Button></div></main>:page==='favorites'&&user?<Favorites user={user} online={online} version={favoritesVersion} favoriteIds={favoriteIds} onFavorite={toggleFavorite} onView={id=>openDetail(id,'favorites')} onDiscover={backDiscover} onRelationships={openRelationships} onWorkbench={()=>setPage('workbench')} onLogout={logout}/>:page==='relationships'&&user?<Relationships user={user} online={online} version={relationshipsVersion} onDiscover={backDiscover} onFavorites={openFavorites} onEnter={id=>void loadRelationship(id,'relationships')} onView={id=>openDetail(id,'relationships')} onWorkbench={()=>setPage('workbench')} onLogout={logout}/>:page==='detail'&&detailId?<CharacterDetail id={detailId} user={user} onBack={returnTo==='favorites'?backFavorites:returnTo==='relationships'?backRelationships:backDiscover} returnTo={returnTo} favorite={favoriteIds.includes(detailId)} favoriteError={favoritesError} onToggleFavorite={()=>toggleFavorite(detailId)} onLogin={kind=>requireLogin({kind,id:detailId})} onRelationship={()=>enterRelationship(detailId)} actionError={error?.message}/>
    :<main className="shell">{page!=='runtime'&&<header className="topbar"><span className="brand">管我一下</span><div className="row"><Button compact variant="ghost" onClick={()=>{setIntent(null);backDiscover()}}>返回发现</Button>{user&&<Button compact variant="ghost" onClick={logout}>退出登录</Button>}</div></header>}
      {page==='auth'?<AuthScreen onLogin={loggedIn} intent={intent?.kind}/>
      :page==='workbench'&&user?<div className="stack"><h1>我的角色</h1>{error&&<Alert message={error.message??'加载失败'} hint={error.recoveryHint} action="重试" onAction={()=>characters.list().then(setList).catch(setError)}/>}{list.length===0?<EmptyState title="还没有角色" description="从轻剧情陪伴型模板开始创建角色。" action="创建角色" onAction={start}/>:<><Button onClick={start}>创建角色</Button>{list.map(c=><Card key={c.id}><div className="stack"><div className="row between"><h2 style={{margin:0}}>{c.name}</h2><Badge success={c.status==='published'}>{c.status==='published'?'已发布':'草稿'}</Badge></div><p>{c.description}</p><p className="meta">版本 {c.version} · 更新于 {new Date(c.updatedAt).toLocaleString('zh-CN')}</p><div className="row">{c.status==='draft'&&<Button variant="secondary" onClick={()=>{setSelected(c);setPage('wizard')}}>继续编辑</Button>}<Button variant="ghost" onClick={()=>{setSelected(c);setPage('runtime')}}>运行与验证</Button></div></div></Card>)}</>}</div>
      :page==='wizard'&&selected&&user?<Wizard user={user} initial={selected} onBack={()=>setPage('workbench')} onSaved={setSelected} onPublished={c=>{setSelected(c);setPage('runtime');flash('角色已发布')}}/>
      :page==='runtime'&&selected?<Runtime character={selected} onBack={()=>runtimeReturnTo==='relationships'?backRelationships():runtimeReturnTo==='detail'&&detailId?(history.pushState(null,'',`/characters/${encodeURIComponent(detailId)}`),setPage('detail')):(history.replaceState(null,'','/'),setPage('workbench'))} flash={flash} onMutated={()=>setRelationshipsVersion(x=>x+1)} online={online} backLabel={runtimeReturnTo==='relationships'?'返回我的关系':runtimeReturnTo==='detail'?'返回角色详情':'返回工作台'}/>:null}</main>}
    <Toast message={toast}/>
  </>
}

function AuthScreen({onLogin,intent}:{onLogin:(u:User)=>void;intent?:Intent['kind']}){const[mode,setMode]=useState<'login'|'register'>('login'),[email,setEmail]=useState(''),[password,setPassword]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState<any>(null);async function submit(){setBusy(true);setError(null);try{if(mode==='register')await auth.register(email,password);await onLogin(await auth.login(email,password))}catch(e){setError(e)}finally{setBusy(false)}}return <div className="form-width stack"><h1>{mode==='login'?'登录':'注册账号'}</h1><p className="muted">{intent==='favorites'?'登录后查看我的收藏。':intent==='favorite'?'登录后会返回角色详情并完成收藏。':intent==='relationships'?'登录后查看我的关系。':intent==='relationship'?'登录后会返回角色详情并建立关系。':'登录后可收藏角色、建立关系或管理自己的创作。'}</p>{error&&<Alert message={error.message} hint={error.recoveryHint} action="重试" onAction={submit}/>}<form className="stack" onSubmit={e=>{e.preventDefault();submit()}}><Field id="email" label="邮箱" type="email" autoComplete="email" required value={email} onChange={(e:any)=>setEmail(e.target.value)}/><Field id="password" label="密码" password autoComplete={mode==='login'?'current-password':'new-password'} required minLength={8} hint="至少 8 位" value={password} onChange={(e:any)=>setPassword(e.target.value)}/><Button type="submit" loading={busy}>{mode==='login'?'登录':'注册并登录'}</Button></form><Button variant="ghost" onClick={()=>{setMode(mode==='login'?'register':'login');setError(null)}}>{mode==='login'?'还没有账号？注册':'已有账号？登录'}</Button></div>}
