import {useState} from 'react';
import type {User,CharacterTemplate,AttributeDefinition,RuleDefinition} from '@guanwo/domain';
import {Alert,AttributeBar,Button,Card,Collapsible,ConfirmDialog,ErrorRecoveryBanner,Field,StepIndicator,STEP_NAMES} from '../../components/ui';
import {characters} from '../characters/service';
import {workshop} from './service';

const events=[['user_greeted','打招呼'],['user_helped','帮助角色'],['user_shared_secret','分享秘密'],['user_apologized','道歉'],['user_insulted','冒犯角色'],['user_ignored','忽视角色'],['user_praised','赞美角色'],['story_progressed','推进剧情'],['user_set_boundary','设置边界'],['user_thanked','表达感谢']];
type Location={step:number;field:string;index?:number};
type Issue=Location&{message:string};
function locationOf(error:unknown):Location|null{
  const details=(error as {details?:unknown})?.details;
  if(!details||typeof details!=='object')return null;
  const {step,field,index}=details as Record<string,unknown>;
  return typeof step==='number'&&step>=1&&step<=4&&typeof field==='string'?{step,field,index:typeof index==='number'?index:undefined}:null;
}
function targetId({field,index}:Location){
  if(field==='name'||field==='description')return field;
  if(field.startsWith('world.'))return `world-${field.split('.')[1]}`;
  if(field.startsWith('scenario.'))return `scenario-${field.split('.')[1]}`;
  if(field.startsWith('persona.'))return field.split('.')[1];
  if(field.startsWith('attributes')){
    const base=`attribute-${index??0}-`;
    if(field.includes('stages'))return `${base}stage-${Number(field.match(/stages\.(\d+)/)?.[1]??0)}-${field.endsWith('description')?'description':'max'}`;
    return base+(field.split('.')[1]||'name');
  }
  if(field.startsWith('rules')){
    const suffix=field.split('.')[1];
    if(suffix==='deltas')return document.querySelector<HTMLElement>(`[id^="rule-${index??0}-delta-"]`)?.id??`rule-${index??0}-event`;
    return `rule-${index??0}-${suffix==='priority'?'priority':suffix==='minAttribute'?'min':suffix==='cooldownSeconds'?'cooldown':'event'}`;
  }
  return 'rule-0-event';
}
function validate(draft:CharacterTemplate):Issue[]{
  const issues:Issue[]=[];
  const add=(step:number,field:string,message:string,index?:number)=>issues.push({step,field,message,index});
  for(const [field,value,label] of [['name',draft.name,'角色名称'],['description',draft.description,'角色简介']] as const)if(!value?.trim())add(1,field,`${label}不能为空`);
  for(const [field,value,label] of [['world.name',draft.world?.name,'世界名称'],['world.description',draft.world?.description,'世界说明'],['scenario.name',draft.scenario?.name,'剧情名称'],['scenario.summary',draft.scenario?.summary,'剧情简介']] as const)if(!value?.trim())add(2,field,`${label}不能为空`);
  if(draft.attributes.length<3||draft.attributes.length>5)add(4,'attributes','核心属性须为 3～5 个');
  draft.attributes.forEach((a,i)=>{
    if(!a.name.trim())add(4,'attributes.name','属性名称不能为空',i);
    if(!/^[a-z][a-z0-9_]*$/.test(a.key)||draft.attributes.some((other,j)=>j!==i&&other.key===a.key))add(4,'attributes.key','属性 key 须唯一，且仅包含小写字母、数字与下划线并以字母开头',i);
    if(!Number.isFinite(a.min)||!Number.isFinite(a.max)||a.min>=a.max)add(4,'attributes.max','属性范围须满足最小值小于最大值',i);
    if(!Number.isFinite(a.initial)||a.initial<a.min||a.initial>a.max)add(4,'attributes.initial','初始值须在属性范围内',i);
    let previous=a.min;
    a.stages.forEach((stage,j)=>{if(!Number.isFinite(stage.max)||stage.max<=previous||stage.max>a.max)add(4,`attributes.stages.${j}.max`,'阶段上限须递增且不超过属性最大值',i);if(!stage.description.trim())add(4,`attributes.stages.${j}.description`,'阶段说明不能为空',i);previous=stage.max});
    if(!a.stages.length||a.stages.at(-1)?.max!==a.max)add(4,'attributes.stages','最后一个阶段须覆盖属性最大值',i);
  });
  if(draft.rules.length<3||draft.rules.length>30)add(4,'rules','规则须为 3～30 条');
  const unique=new Set(draft.rules.map(r=>r.event));
  if(unique.size<3||unique.size>5)add(4,'rules','规则须覆盖 3～5 种不同标准事件');
  draft.rules.forEach((r,i)=>{
    if(!events.some(([id])=>id===r.event))add(4,'rules.event','请选择标准事件',i);
    if(r.priority!==undefined&&(!Number.isInteger(r.priority)||r.priority<3||r.priority>6))add(4,'rules.priority','优先级须为 3～6',i);
    if(r.cooldownSeconds!==undefined&&(!Number.isInteger(r.cooldownSeconds)||r.cooldownSeconds<0||r.cooldownSeconds>31536000))add(4,'rules.cooldownSeconds','冷却秒数须为 0～31536000 的整数',i);
    for(const [key,value] of Object.entries(r.deltas))if(!draft.attributes.some(a=>a.key===key)||!Number.isFinite(value)||Math.abs(value)>100)add(4,'rules.deltas','变化量须在 -100～100 且使用现有属性',i);
    if(r.minAttribute&&(!draft.attributes.some(a=>a.key===r.minAttribute?.key)||!Number.isFinite(r.minAttribute.value)))add(4,'rules.minAttribute','属性阈值无效',i);
  });
  return issues;
}
export default function Wizard({user,initial,onBack,onSaved,onPublished}:{user:User;initial:CharacterTemplate;onBack:()=>void;onSaved:(c:CharacterTemplate)=>void;onPublished:(c:CharacterTemplate)=>void}){
  const[draft,setDraft]=useState<CharacterTemplate>(()=>workshop.load(user.id,initial.id)??initial);
  const[step,setStep]=useState(0),[savedId,setSavedId]=useState(initial.ownerId?initial.id:''),[dirty,setDirty]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState<any>(null),[notice,setNotice]=useState(''),[event,setEvent]=useState('user_greeted'),[simulation,setSimulation]=useState<any>(null),[issues,setIssues]=useState<Issue[]>([]),[confirmPublish,setConfirmPublish]=useState(false);
  const uniqueCount=new Set(draft.rules.map(r=>r.event)).size;
  function change(p:Partial<CharacterTemplate>){const next={...draft,...p};setDraft(next);setDirty(true);setIssues([]);workshop.cache(user.id,next)}
  function locate(location:Location){
    setStep(location.step-1);
    setTimeout(()=>{
      const input=document.getElementById(targetId(location));
      if(!input)return;
      let parent=input.closest('details');
      while(parent){parent.open=true;parent=parent.parentElement?.closest('details')??null}
      input.scrollIntoView?.({block:'center'});input.focus();
    },0);
  }
  function check(scope:'step'|'all'){
    const found=validate(draft).filter(issue=>scope==='all'||issue.step===step+1);
    setIssues(found);
    if(found.length){locate(found[0]);return false}return true;
  }
  async function save(){setBusy(true);setError(null);try{const c=savedId?await characters.update(savedId,draft):await characters.create(draft);setDraft(c);setSavedId(c.id);setDirty(false);workshop.clear(user.id,draft.id);onSaved(c);setNotice('已保存到服务端');return c}catch(e){setError(e);return null}finally{setBusy(false)}}
  async function publish(){const c=await save();if(!c)return;try{setBusy(true);onPublished(await characters.publish(c.id));setConfirmPublish(false)}catch(e){setError(e);setConfirmPublish(false);setStep(5)}finally{setBusy(false)}}
  async function simulate(){if(!savedId){setError({message:'请先保存草稿',recoveryHint:'模拟器需要服务端角色 ID'});return}setBusy(true);setError(null);try{setSimulation(await workshop.simulate(savedId,event))}catch(e){setError(e)}finally{setBusy(false)}}
  function updateAttribute(i:number,p:Partial<AttributeDefinition>){const oldKey=draft.attributes[i].key;change({attributes:draft.attributes.map((a,j)=>{if(i!==j)return a;const next={...a,...p};if(p.max!==undefined&&a.stages.length){next.stages=a.stages.map((stage,k)=>k===a.stages.length-1?{...stage,max:p.max!}:stage)}return next}),...(p.key!==undefined?{rules:draft.rules.map(r=>({...r,deltas:Object.fromEntries(Object.entries(r.deltas).map(([key,value])=>[key===oldKey?p.key!:key,value])),minAttribute:r.minAttribute?.key===oldKey?{...r.minAttribute,key:p.key!}:r.minAttribute}))}:{})})}
  function updateRule(i:number,p:Partial<RuleDefinition>){change({rules:draft.rules.map((r,j)=>i===j?{...r,...p}:r)})}
  const serverLocation=locationOf(error);
  return <div className="stack"><div className="row between"><h1>创建角色</h1><Button variant="ghost" compact onClick={onBack}>返回工作台</Button></div><StepIndicator step={step} onStep={setStep}/><p className="muted" role="status">{dirty?'本地未同步草稿 · 请保存到服务端':savedId?'已保存到服务端':'模板尚未保存'}{notice&&` · ${notice}`}</p>
    {error&&<ErrorRecoveryBanner message={error.message??'操作失败'} hint={error.recoveryHint} action="重试保存" onAction={save} secondaryAction={serverLocation?'定位并修改':undefined} onSecondaryAction={serverLocation?()=>locate(serverLocation):undefined}/>}
    {issues.length>0&&<div role="alert" className="alert"><strong>请修复以下校验问题</strong>{issues.map((issue,i)=><Button key={`${issue.field}-${issue.index}-${i}`} variant="ghost" onClick={()=>locate(issue)}>{issue.message} · 定位并修改</Button>)}</div>}
    <Card><div className="stack"><h2>{STEP_NAMES[step]}</h2>
      {step===0&&<><Field id="name" label="角色名称" hint="最多 100 字" value={draft.name} onChange={(e:any)=>change({name:e.target.value})}/><Field id="description" label="角色简介" as="textarea" value={draft.description} onChange={(e:any)=>change({description:e.target.value})}/></>}
      {step===1&&<><Field id="world-name" label="世界名称" value={draft.world.name} onChange={(e:any)=>change({world:{...draft.world,name:e.target.value}})}/><Field id="world-description" label="世界说明" as="textarea" value={draft.world.description} onChange={(e:any)=>change({world:{...draft.world,description:e.target.value}})}/><Field id="scenario-name" label="剧情名称" value={draft.scenario.name} onChange={(e:any)=>change({scenario:{...draft.scenario,name:e.target.value}})}/><Field id="scenario-summary" label="剧情简介" as="textarea" value={draft.scenario.summary} onChange={(e:any)=>change({scenario:{...draft.scenario,summary:e.target.value}})}/></>}
      {step===2&&<>{([['identity','身份'],['personality','性格与动机'],['userAddress','对用户称呼'],['sampleLine','代表台词']] as const).map(([key,label])=><Field key={key} id={key} label={label} value={draft.persona?.[key]??''} onChange={(e:any)=>change({persona:{...draft.persona,[key]:e.target.value}})}/>)}</>}
      {step===3&&<><p className="muted">配置 3～5 个核心属性；事件和增量由服务端规则引擎执行。</p>{draft.attributes.map((a,i)=><Collapsible key={i} title={`${a.name} · ${a.initial}/${a.max}`}><Field id={`attribute-${i}-key`} label="属性 key" value={a.key} onChange={(e:any)=>updateAttribute(i,{key:e.target.value})}/><Field id={`attribute-${i}-name`} label="属性名称" value={a.name} onChange={(e:any)=>updateAttribute(i,{name:e.target.value})}/><Field id={`attribute-${i}-initial`} label="初始值" type="number" value={a.initial} onChange={(e:any)=>updateAttribute(i,{initial:Number(e.target.value)})}/><Collapsible title="高级属性：范围、可见性与阶段"><div className="row"><Field id={`attribute-${i}-min`} label="最小值" type="number" value={a.min} onChange={(e:any)=>updateAttribute(i,{min:Number(e.target.value)})}/><Field id={`attribute-${i}-max`} label="最大值" type="number" value={a.max} onChange={(e:any)=>updateAttribute(i,{max:Number(e.target.value)})}/></div><label><input type="checkbox" checked={a.visible} onChange={e=>updateAttribute(i,{visible:e.target.checked})}/> 对使用者可见</label>{a.stages.map((stage,j)=><div key={j} className="stack"><Field id={`attribute-${i}-stage-${j}-max`} label={`阶段 ${j+1} 上限`} type="number" value={stage.max} onChange={(e:any)=>updateAttribute(i,{stages:a.stages.map((s,k)=>k===j?{...s,max:Number(e.target.value)}:s)})}/><Field id={`attribute-${i}-stage-${j}-description`} label={`阶段 ${j+1} 说明`} value={stage.description} onChange={(e:any)=>updateAttribute(i,{stages:a.stages.map((s,k)=>k===j?{...s,description:e.target.value}:s)})}/></div>)}</Collapsible></Collapsible>)}{draft.attributes.length<5&&<Button variant="secondary" onClick={()=>change({attributes:[...draft.attributes,{key:`custom_${Date.now()}`,name:'新属性',min:0,max:100,initial:20,visible:true,stages:[{max:100,description:'初始阶段'}]}]})}>添加属性</Button>}{draft.attributes.length>3&&<Button variant="ghost" onClick={()=>change({attributes:draft.attributes.slice(0,-1)})}>移除最后一个属性</Button>}
      <h3>标准事件与受限规则</h3><p role="status"><strong>已覆盖 {uniqueCount} / 3～5 种不同标准事件</strong></p>{(uniqueCount<3||uniqueCount>5)&&<Alert message="规则须覆盖 3～5 种不同标准事件" hint="新增规则时可选择尚未使用的标准事件。"/>}
      {draft.rules.map((r,i)=><Collapsible key={r.id} title={`${events.find(x=>x[0]===r.event)?.[1]??r.event} · ${r.id}`}><Field as="select" id={`rule-${i}-event`} label="标准事件" value={r.event} onChange={(e:any)=>updateRule(i,{event:e.target.value})}>{events.map(([v,l])=><option key={v} value={v}>{l}</option>)}</Field>{draft.attributes.map(a=><Field key={a.key} id={`rule-${i}-delta-${a.key}`} label={`${a.name}变化量`} type="number" value={r.deltas[a.key]??0} onChange={(e:any)=>updateRule(i,{deltas:{...r.deltas,[a.key]:Number(e.target.value)}})}/>)}<Collapsible title="高级规则：冷却、单次、优先级与条件"><Field id={`rule-${i}-cooldown`} label="冷却秒数" type="number" value={r.cooldownSeconds??0} onChange={(e:any)=>updateRule(i,{cooldownSeconds:Number(e.target.value)})}/><Field id={`rule-${i}-priority`} label="优先级（3～6）" type="number" min={3} max={6} value={r.priority??3} onChange={(e:any)=>updateRule(i,{priority:Number(e.target.value)})}/><label><input type="checkbox" checked={!!r.once} onChange={e=>updateRule(i,{once:e.target.checked})}/> 仅触发一次</label><Field id={`rule-${i}-min`} label="属性阈值（留空表示无条件）" type="number" value={r.minAttribute?.value??''} onChange={(e:any)=>updateRule(i,{minAttribute:e.target.value?{key:draft.attributes[0].key,value:Number(e.target.value)}:undefined})}/></Collapsible></Collapsible>)}<Button variant="secondary" disabled={draft.rules.length>=30} onClick={()=>{const unused=events.find(([id])=>!draft.rules.some(r=>r.event===id));change({rules:[...draft.rules,{id:`rule_${Date.now()}`,event:unused?.[0]??draft.rules[0]?.event??events[0][0],deltas:{[draft.attributes[0].key]:1}}]})}}>添加规则</Button>{draft.rules.length>3&&<Button variant="ghost" onClick={()=>change({rules:draft.rules.slice(0,-1)})}>移除最后一条规则</Button>}</>}
      {step===4&&<><Alert tone="info" message="状态模拟不会修改真实实例" hint="预览使用服务端规则引擎；若刚修改了规则，请先保存草稿。"/><Field as="select" id="simulate-event" label="模拟标准事件" value={event} onChange={(e:any)=>setEvent(e.target.value)}>{events.map(([v,l])=><option key={v} value={v}>{l}</option>)}</Field><Button loading={busy} onClick={simulate}>模拟一次互动</Button>{simulation&&<><p>{simulation.summary??'模拟完成'}</p>{draft.attributes.map(a=><AttributeBar key={a.key} attribute={a} value={simulation.state?.values?.[a.key]??a.initial} change={simulation.changes?.filter((c:any)=>c.key===a.key).map((c:any)=>`${c.before} → ${c.after}`).join('；')}/>)}<p>可能触发成就：{simulation.state?.achievements?.map((id:string)=>draft.achievements.find(a=>a.id===id)?.name??id).join('、')||'无'}</p><Collapsible title="规则详情与事件载荷"><pre style={{overflowX:'auto'}}>{JSON.stringify({event,result:simulation},null,2)}</pre></Collapsible></>}</>}
      {step===5&&<><p>发布范围：公开角色定义；每位用户的运行状态与存档保持私有。</p><p>当前版本：{draft.version} · 属性 {draft.attributes.length} 项 · 规则 {draft.rules.length} 条</p><ul><li>基础信息与世界剧情</li><li>角色人设与属性</li><li>标准事件规则与预览</li></ul><Button loading={busy} onClick={()=>{if(check('all'))setConfirmPublish(true)}}>发布角色</Button></>}
    </div></Card><div className="wizard-actions"><Button variant="ghost" disabled={step===0} onClick={()=>setStep(step-1)}>上一步</Button><Button variant="secondary" loading={busy} onClick={save}>保存草稿</Button>{step<5&&<Button onClick={()=>{if(check('step'))setStep(step+1)}}>下一步</Button>}</div>
    {confirmPublish&&<ConfirmDialog title="确认发布角色？" description="发布后，公开角色定义将可供读取；已发布版本不可直接编辑。请确认内容无误。" confirmLabel="确认发布" loading={busy} onCancel={()=>setConfirmPublish(false)} onConfirm={publish}/>}
  </div>
}
