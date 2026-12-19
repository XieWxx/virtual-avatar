import {useState} from 'react';
import type {User,CharacterTemplate,AttributeDefinition,RuleDefinition} from '@guanwo/domain';
import {Alert,AttributeBar,Button,Card,Collapsible,ConfirmDialog,ErrorRecoveryBanner,Field,RelationshipMixBar,StepIndicator,STEP_NAMES} from '../../components/ui';
import {characters} from '../characters/service';
import {workshop} from './service';
import {MasonryGallery,sceneCopy} from '../../components/scene/MasonryGallery';
import {feedback,friendly,eventNames} from '../experience/copy';

const events=[['user_greeted','打招呼'],['user_helped','帮助角色'],['user_shared_secret','分享秘密'],['user_apologized','道歉'],['user_insulted','冒犯角色'],['user_ignored','忽视角色'],['user_praised','赞美角色'],['story_progressed','推进剧情'],['user_set_boundary','设置边界'],['user_thanked','表达感谢']];
type Location={step:number;field:string;index?:number};
type Issue=Location&{message:string};
function locationOf(error:unknown):Location|null{
  const details=(error as {details?:unknown})?.details;
  if(!details||typeof details!=='object')return null;
  const {field,index}=details as Record<string,unknown>;
  if(typeof field!=='string')return null;
  const step=field==='name'||field==='description'?1:field.startsWith('persona')?2:field.startsWith('world')||field.startsWith('scenario')?3:field.startsWith('attributes')||field.startsWith('rules')||field.startsWith('achievements')?4:0;
  return step?{step,field,index:typeof index==='number'?index:undefined}:null;
}
function targetId({field,index}:Location,developer:boolean,draft:CharacterTemplate):{id:string;fallback:boolean}{
  const result=(id:string,fallback=false)=>({id,fallback});
  if(field==='name'||field==='description')return result(field);
  if(field==='world')return result('world-name');
  if(field==='scenario')return result('scenario-name');
  if(field==='persona')return result('identity');
  if(field.startsWith('world.'))return result(['name','description'].includes(field.split('.')[1])?`world-${field.split('.')[1]}`:'world-name',!['name','description'].includes(field.split('.')[1]));
  if(field.startsWith('scenario.'))return result(['name','summary'].includes(field.split('.')[1])?`scenario-${field.split('.')[1]}`:'scenario-name',!['name','summary'].includes(field.split('.')[1]));
  if(field.startsWith('persona.')){const part=field.split('.')[1];return result(['identity','personality','userAddress','sampleLine'].includes(part)?part:'identity',!['identity','personality','userAddress','sampleLine'].includes(part))}
  if(field.startsWith('attributes')){
    const valid=index===undefined||index>=0&&index<draft.attributes.length;
    const i=valid?index??0:0,base=`attribute-${i}-`,part=field.split('.')[1];
    if(!valid)return result(`${base}name`,true);
    if(part==='stages'){
      const stage=Number(field.match(/stages\.(\d+)/)?.[1]??0),suffix=field.endsWith('description')?'description':'max';
      return stage<draft.attributes[i].stages.length?result(`${base}stage-${stage}-${suffix}`):result(`${base}name`,true);
    }
    if(part==='key')return developer?result(`${base}key`):result(`${base}name`,true);
    if(part==='min')return developer?result(`${base}min`):result(`${base}name`,true);
    if(['name','initial','max'].includes(part))return result(`${base}${part}`);
    return result(`${base}name`,true);
  }
  if(field.startsWith('rules')){
    const valid=index===undefined||index>=0&&index<draft.rules.length;
    const i=valid?index??0:0,base=`rule-${i}-`,part=field.split('.')[1];
    if(!valid)return result(`${base}event`,true);
    if(part==='deltas'){
      const key=field.split('.')[2];
      if(key&&draft.attributes.some(attribute=>attribute.key===key))return result(`${base}delta-${key}`);
      return draft.attributes.length?result(`${base}delta-${draft.attributes[0].key}`,true):result(`${base}event`,true);
    }
    if(part==='id')return developer?result(`${base}id`):result(`${base}card`,true);
    if(part==='event')return result(`${base}event`);
    if(part==='priority'||part==='cooldownSeconds'||part==='minAttribute')return developer?result(`${base}${{priority:'priority',cooldownSeconds:'cooldown',minAttribute:'min'}[part]}`):result(`${base}event`,true);
    return result(`${base}event`,true);
  }
  if(field==='achievements'||field.startsWith('achievements.')){
    if(index===undefined||index<0||index>=draft.achievements.length)return result('achievements-section',true);
    const part=field.split('.')[1];
    if(part==='id')return developer?result(`achievement-${index}-id`):result(`achievement-${index}-name`,true);
    if(part==='name'||part==='description')return result(`achievement-${index}-${part}`);
    return result('achievements-section',true);
  }
  return result('attribute-0-name',true);
}
function validate(draft:CharacterTemplate):Issue[]{
  const issues:Issue[]=[];
  const add=(step:number,field:string,message:string,index?:number)=>issues.push({step,field,message,index});
  for(const [field,value,label] of [['name',draft.name,'角色名称'],['description',draft.description,'角色简介']] as const)if(!value?.trim())add(1,field,`${label}不能为空`);
  for(const [field,value,label] of [['world.name',draft.world?.name,'世界名称'],['world.description',draft.world?.description,'世界说明'],['scenario.name',draft.scenario?.name,'剧情名称'],['scenario.summary',draft.scenario?.summary,'剧情简介']] as const)if(!value?.trim())add(3,field,`${label}不能为空`);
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
  if(unique.size<3||unique.size>5)add(4,'rules','回应须覆盖 3～5 种不同互动方式');
  draft.rules.forEach((r,i)=>{
    if(!events.some(([id])=>id===r.event))add(4,'rules.event','请选择标准事件',i);
    if(r.priority!==undefined&&(!Number.isInteger(r.priority)||r.priority<3||r.priority>6))add(4,'rules.priority','优先级须为 3～6',i);
    if(r.cooldownSeconds!==undefined&&(!Number.isInteger(r.cooldownSeconds)||r.cooldownSeconds<0||r.cooldownSeconds>31536000))add(4,'rules.cooldownSeconds','冷却秒数须为 0～31536000 的整数',i);
    for(const [key,value] of Object.entries(r.deltas))if(!draft.attributes.some(a=>a.key===key)||!Number.isFinite(value)||Math.abs(value)>100)add(4,'rules.deltas','变化量须在 -100～100 且使用现有属性',i);
    if(r.minAttribute&&(!draft.attributes.some(a=>a.key===r.minAttribute?.key)||!Number.isFinite(r.minAttribute.value)))add(4,'rules.minAttribute','属性阈值无效',i);
  });
  return issues;
}
export default function Wizard({user,initial,developer=false,onBack,onSaved,onPublished}:{user:User;initial:CharacterTemplate;developer?:boolean;onBack:()=>void;onSaved:(c:CharacterTemplate)=>void;onPublished:(c:CharacterTemplate)=>void}){
  const[draft,setDraft]=useState<CharacterTemplate>(()=>workshop.load(user.id,initial.id)??initial);
  const[step,setStep]=useState(0),[savedId,setSavedId]=useState(initial.ownerId?initial.id:''),[dirty,setDirty]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState<any>(null),[notice,setNotice]=useState(''),[event,setEvent]=useState('user_greeted'),[simulation,setSimulation]=useState<any>(null),[issues,setIssues]=useState<Issue[]>([]),[confirmPublish,setConfirmPublish]=useState(false),[scene,setScene]=useState(0);
  const [fieldError,setFieldError]=useState('');
  const uniqueCount=new Set(draft.rules.map(r=>r.event)).size;
  function change(p:Partial<CharacterTemplate>){const next={...draft,...p};setDraft(next);setDirty(true);setIssues([]);workshop.cache(user.id,next)}
  function locate(location:Location){
    const target=targetId(location,developer,draft);
    setFieldError(target.id);setStep(location.step-1);
    if(target.fallback)setNotice('该项没有单独的编辑入口，已定位到对应内容，请检查此处及附近设置。');
    setTimeout(()=>{
      const input=document.getElementById(target.id);
      if(!input){document.querySelector<HTMLElement>('.wizard-layout input, .wizard-layout select, .wizard-layout button')?.focus();setNotice('未找到对应编辑项，已定位到本步骤的首个可编辑控件。');return;}
      let parent=input.closest('details');
      while(parent){parent.open=true;parent=parent.parentElement?.closest('details')??null}
      input.setAttribute('aria-invalid','true');input.scrollIntoView?.({block:'center'});input.focus();
    },0);
  }
  function check(scope:'step'|'all'){
    const found=validate(draft).filter(issue=>scope==='all'||issue.step===step+1);
    setIssues(found);
    if(found.length){locate(found[0]);return false}return true;
  }
  async function save(){setBusy(true);setError(null);try{const c=savedId?await characters.update(savedId,draft):await characters.create(draft);setDraft(c);setSavedId(c.id);setDirty(false);workshop.clear(user.id,draft.id);onSaved(c);setNotice('已保存');return c}catch(e){setError(e);const field=locationOf(e);if(field)locate(field);return null}finally{setBusy(false)}}
  async function publish(){const c=await save();if(!c)return;try{setBusy(true);onPublished(await characters.publish(c.id));setConfirmPublish(false)}catch(e){setError(e);setConfirmPublish(false);setStep(5)}finally{setBusy(false)}}
  async function simulate(){let id=savedId;if(!id||dirty){const saved=await save();if(!saved)return;id=saved.id}setBusy(true);setError(null);try{setSimulation(await workshop.simulate(id,event))}catch(e){setError(e)}finally{setBusy(false)}}
  function updateAttribute(i:number,p:Partial<AttributeDefinition>){const oldKey=draft.attributes[i].key;change({attributes:draft.attributes.map((a,j)=>{if(i!==j)return a;const next={...a,...p};if(p.max!==undefined&&a.stages.length){next.stages=a.stages.map((stage,k)=>k===a.stages.length-1?{...stage,max:p.max!}:stage)}return next}),...(p.key!==undefined?{rules:draft.rules.map(r=>({...r,deltas:Object.fromEntries(Object.entries(r.deltas).map(([key,value])=>[key===oldKey?p.key!:key,value])),minAttribute:r.minAttribute?.key===oldKey?{...r.minAttribute,key:p.key!}:r.minAttribute}))}:{})})}
  function updateRule(i:number,p:Partial<RuleDefinition>){change({rules:draft.rules.map((r,j)=>i===j?{...r,...p}:r)})}
  const serverLocation=locationOf(error);
  const displayIssue=(message:string)=>developer?message:friendly(message);
  const chooseScene=(index:number)=>{setScene(index);const copy=sceneCopy[index];change({name:copy.name,description:copy.description,world:{...draft.world,name:copy.world,description:copy.worldDescription},scenario:{...draft.scenario,name:copy.scenario,summary:copy.summary},persona:{...draft.persona,sampleLine:copy.line}})};
  const recommend=(id:string)=>{const values:Record<string,string>={identity:'一位愿意倾听的书店店员',personality:'温柔、好奇，会尊重对方的感受',userAddress:'你',sampleLine:'外面下雨了，先坐一会儿吧。'};change({persona:{...draft.persona,[id]:values[id]}})};
  return <div className="stack"><div className="row between"><h1>创建角色</h1><Button variant="ghost" compact onClick={onBack}>返回工作台</Button></div><StepIndicator step={step} onStep={setStep}/><p className="muted" role="status">{dirty?'有新的修改，记得保存':savedId?'已保存':'准备开始创作'}{notice&&` · ${notice}`}</p>
    {error&&<ErrorRecoveryBanner message={displayIssue(error.message??'操作失败')} hint={displayIssue(error.recoveryHint)} action="重试保存" onAction={save} secondaryAction={serverLocation?'定位并修改':undefined} onSecondaryAction={serverLocation?()=>locate(serverLocation):undefined}/>}
    {issues.length>0&&<div role="alert" className="alert"><strong>请修复以下校验问题</strong>{issues.map((issue,i)=><Button key={`${issue.field}-${issue.index}-${i}`} variant="ghost" onClick={()=>locate(issue)}>{displayIssue(issue.message)} · 定位并修改</Button>)}</div>}
    <div className="wizard-layout"><Card><div className="stack"><h2>{STEP_NAMES[step]}</h2>
      {step===0&&<><MasonryGallery selected={scene} onSelect={chooseScene}/><p className="muted">选一个你们相遇的氛围，内容可以继续改。</p><Field id="name" label="角色名称" hint="推荐：雨夜书店的林晚" value={draft.name} onChange={(e:any)=>change({name:e.target.value})}/><details><summary>这是什么 · 角色名称</summary><p>别人会用这个名字认识你的角色。</p></details><Field id="description" label="角色简介" as="textarea" value={draft.description} onChange={(e:any)=>change({description:e.target.value})}/><details><summary>这是什么 · 角色简介</summary><p>用一句话说清楚和这个角色相处的感觉。</p></details></>}
      {step===1&&<>{([['identity','身份'],['personality','性格与动机'],['userAddress','对你的称呼'],['sampleLine','代表台词']] as const).map(([key,label])=><div key={key} className="stack"><Field id={key} label={label} value={draft.persona?.[key]??''} onChange={(e:any)=>change({persona:{...draft.persona,[key]:e.target.value}})}/><div className="row"><Button variant="secondary" compact onClick={()=>recommend(key)}>使用推荐值</Button><Button variant="ghost" compact onClick={()=>recommend(key)}>示例：{key==='identity'?'书店店员':key==='userAddress'?'你':'温柔倾听'}</Button></div><details><summary>这是什么 · {label}</summary><p>这会帮助角色在互动时保持自己的表达方式。</p></details></div>)}</>}
      {step===2&&<><Field id="world-name" label="世界名称" value={draft.world.name} onChange={(e:any)=>change({world:{...draft.world,name:e.target.value}})}/><Field id="world-description" label="世界背景" as="textarea" value={draft.world.description} onChange={(e:any)=>change({world:{...draft.world,description:e.target.value}})}/><Field id="scenario-name" label="故事起点" value={draft.scenario.name} onChange={(e:any)=>change({scenario:{...draft.scenario,name:e.target.value}})}/><Field id="scenario-summary" label="情节简介" as="textarea" value={draft.scenario.summary} onChange={(e:any)=>change({scenario:{...draft.scenario,summary:e.target.value}})}/><div className="row">{[["world","世界名称"],["background","世界背景"],["start","故事起点"],["summary","情节简介"]].map(([key,label])=><Button key={key} variant="ghost" compact onClick={()=>{const c=sceneCopy[scene];if(key==="world")change({world:{...draft.world,name:c.world}});if(key==="background")change({world:{...draft.world,description:c.worldDescription}});if(key==="start")change({scenario:{...draft.scenario,name:c.scenario}});if(key==="summary")change({scenario:{...draft.scenario,summary:c.summary}})}}>示例：{label}</Button>)}</div><Button variant="secondary" onClick={()=>{const c=sceneCopy[scene];change({world:{...draft.world,name:c.world,description:c.worldDescription},scenario:{...draft.scenario,name:c.scenario,summary:c.summary}})}}>使用推荐值</Button><details><summary>这是什么 · 世界和故事</summary><p>它们告诉角色，你们在哪里相遇，故事从何开始。</p></details></>}
      {step===3&&<><p className="muted">选择 3～5 项关系状态，再决定角色如何回应不同互动。</p>{draft.attributes.map((a,i)=><Collapsible key={i} title={`${a.name} · ${a.initial}/${a.max}`}>{developer&&<Field id={`attribute-${i}-key`} label="属性 key" value={a.key} onChange={(e:any)=>updateAttribute(i,{key:e.target.value})}/>}<Field id={`attribute-${i}-name`} label="关系状态名称" value={a.name} onChange={(e:any)=>updateAttribute(i,{name:e.target.value})}/><Field id={`attribute-${i}-initial`} label="初始感受" type="number" value={a.initial} onChange={(e:any)=>updateAttribute(i,{initial:Number(e.target.value)})}/><Collapsible title="细调阶段感受"><div className="row">{developer&&<Field id={`attribute-${i}-min`} label="最小值" type="number" value={a.min} onChange={(e:any)=>updateAttribute(i,{min:Number(e.target.value)})}/>}<Field id={`attribute-${i}-max`} label="最大值" type="number" value={a.max} onChange={(e:any)=>updateAttribute(i,{max:Number(e.target.value)})}/></div><label><input type="checkbox" checked={a.visible} onChange={e=>updateAttribute(i,{visible:e.target.checked})}/> 对使用者可见</label>{a.stages.map((stage,j)=><div key={j} className="stack"><Field id={`attribute-${i}-stage-${j}-max`} label={`阶段 ${j+1} 上限`} type="number" value={stage.max} onChange={(e:any)=>updateAttribute(i,{stages:a.stages.map((s,k)=>k===j?{...s,max:Number(e.target.value)}:s)})}/><Field id={`attribute-${i}-stage-${j}-description`} label={`阶段 ${j+1} 说明`} value={stage.description} onChange={(e:any)=>updateAttribute(i,{stages:a.stages.map((s,k)=>k===j?{...s,description:e.target.value}:s)})}/></div>)}</Collapsible></Collapsible>)}{draft.attributes.length<5&&<Button variant="secondary" onClick={()=>change({attributes:[...draft.attributes,{key:`custom_${Date.now()}`,name:'新关系状态',min:0,max:100,initial:20,visible:true,stages:[{max:100,description:'初始阶段'}]}]})}>添加关系状态</Button>}{draft.attributes.length>3&&<Button variant="ghost" onClick={()=>change({attributes:draft.attributes.slice(0,-1)})}>移除最后一项关系状态</Button>}
      <h3>角色会怎么回应</h3><p role="status"><strong>已覆盖 {uniqueCount} / 3～5 种不同互动方式</strong></p>{(uniqueCount<3||uniqueCount>5)&&<Alert message="回应须覆盖 3～5 种不同互动方式" hint="添加回应时可选择尚未使用的互动方式。"/>}
      {draft.rules.map((r,i)=><div key={r.id} id={`rule-${i}-card`} tabIndex={-1}><Collapsible title={`${eventNames[r.event]??"互动"}${developer?` · ${r.id}`:""}`}><Field as="select" id={`rule-${i}-event`} label="互动方式" value={events.findIndex(([id])=>id===r.event)} onChange={(e:any)=>updateRule(i,{event:events[Number(e.target.value)][0]})}>{events.map(([v,l],index)=><option key={v} value={index}>{l}</option>)}</Field>{draft.attributes.map(a=>developer?<Field key={a.key} id={`rule-${i}-delta-${a.key}`} label={`${a.name}变化量`} type="number" value={r.deltas[a.key]??0} onChange={(e:any)=>updateRule(i,{deltas:{...r.deltas,[a.key]:Number(e.target.value)}})}/>:<Field key={a.key} as="select" id={`rule-${i}-delta-${a.key}`} label={`${a.name}回应强度`} value={Math.abs(r.deltas[a.key]??0)>=3?3:Math.abs(r.deltas[a.key]??0)>=2?2:1} onChange={(e:any)=>updateRule(i,{deltas:{...r.deltas,[a.key]:Number(e.target.value)*(Math.sign(r.deltas[a.key]??1)||1)}})}><option value={1}>轻轻回应</option><option value={2}>自然回应</option><option value={3}>明显回应</option></Field>)}{developer&&<Collapsible title="高级回应设置"><Field id={`rule-${i}-id`} label="规则 ID" value={r.id} onChange={(e:any)=>updateRule(i,{id:e.target.value})}/><Field id={`rule-${i}-cooldown`} label="冷却秒数" type="number" value={r.cooldownSeconds??0} onChange={(e:any)=>updateRule(i,{cooldownSeconds:Number(e.target.value)})}/><Field id={`rule-${i}-priority`} label="优先级（3～6）" type="number" min={3} max={6} value={r.priority??3} onChange={(e:any)=>updateRule(i,{priority:Number(e.target.value)})}/><label><input type="checkbox" checked={!!r.once} onChange={e=>updateRule(i,{once:e.target.checked})}/> 仅触发一次</label><Field id={`rule-${i}-min`} label="属性阈值（留空表示无条件）" type="number" value={r.minAttribute?.value??''} onChange={(e:any)=>updateRule(i,{minAttribute:e.target.value?{key:draft.attributes[0].key,value:Number(e.target.value)}:undefined})}/></Collapsible>}</Collapsible></div>)}<Button variant="secondary" disabled={draft.rules.length>=30} onClick={()=>{const unused=events.find(([id])=>!draft.rules.some(r=>r.event===id));change({rules:[...draft.rules,{id:`rule_${Date.now()}`,event:unused?.[0]??draft.rules[0]?.event??events[0][0],deltas:{[draft.attributes[0].key]:1}}]})}}>添加回应</Button>{draft.rules.length>3&&<Button variant="ghost" onClick={()=>change({rules:draft.rules.slice(0,-1)})}>移除最后一条回应</Button>}<details><summary id="achievements-section" tabIndex={-1}>特殊回忆（可选）</summary><div className="stack">{draft.achievements.map((achievement,i)=><div key={i} className="card stack">{developer&&<Field id={`achievement-${i}-id`} label="回忆 ID" value={achievement.id} onChange={(e:any)=>change({achievements:draft.achievements.map((a,j)=>j===i?{...a,id:e.target.value}:a)})}/>}<Field id={`achievement-${i}-name`} label={`回忆 ${i+1} 名称`} value={achievement.name} onChange={(e:any)=>change({achievements:draft.achievements.map((a,j)=>j===i?{...a,name:e.target.value}:a)})}/><Field id={`achievement-${i}-description`} label={`回忆 ${i+1} 描述`} as="textarea" value={achievement.description} onChange={(e:any)=>change({achievements:draft.achievements.map((a,j)=>j===i?{...a,description:e.target.value}:a)})}/><Button variant="ghost" onClick={()=>change({achievements:draft.achievements.filter((_,j)=>j!==i)})}>移除这条回忆</Button></div>)}<Button variant="secondary" disabled={draft.achievements.length>=20} onClick={()=>change({achievements:[...draft.achievements,{id:`memory_${Date.now()}`,name:"新的回忆",description:"记录一次值得记住的相处"}]})}>添加特殊回忆</Button></div></details></>}
      {step===4&&<><Alert tone="info" message="试一次互动不会改变真实关系" hint="选择互动方式，看看角色会如何回应。"/><Field as="select" id="simulate-event" label="互动方式" value={events.findIndex(([id])=>id===event)} onChange={(e:any)=>setEvent(events[Number(e.target.value)][0])}>{events.map(([v,l],index)=><option key={v} value={index}>{l}</option>)}</Field><Button variant="secondary" loading={busy} onClick={simulate}>试一次互动</Button><RelationshipMixBar attributes={draft.attributes} values={simulation?.state?.values??{}}/>{simulation&&<><p role="status">{feedback(draft.name,simulation,draft.attributes)}</p>{draft.attributes.map(a=><AttributeBar key={a.key} attribute={a} value={simulation.state?.values?.[a.key]??a.initial} change={simulation.changes?.filter((c:any)=>c.key===a.key).map((c:any)=>`${c.before} → ${c.after}`).join('；')}/>)}<p>可能获得的回忆：{simulation.state?.achievements?.map((id:string)=>draft.achievements.find(a=>a.id===id)?.name??id).join('、')||'无'}</p>{developer&&<Collapsible title="原始回应详情与载荷"><pre style={{overflowX:'auto'}}>{JSON.stringify({event,result:simulation},null,2)}</pre></Collapsible>}</>}</>}
      {step===5&&<><p>发布后，大家能看到角色设定；你们的关系进度只属于你。</p><p>已准备好 {draft.attributes.length} 项关系状态和 {draft.rules.length} 种回应。</p><ul><li>相遇氛围与故事</li><li>角色性格与关系状态</li><li>互动回应与预览</li></ul></>}
    </div></Card><aside className="wizard-preview card" aria-label="角色预览"><h2>{draft.name}</h2><p className="muted">{draft.description}</p><div className="scene-preview"><MasonryGallery selected={scene}/></div><p>“{draft.persona?.sampleLine}”</p></aside></div><div className="wizard-actions"><Button variant="ghost" disabled={step===0} onClick={()=>setStep(step-1)}>上一步</Button><Button variant="secondary" loading={busy} onClick={save}>保存草稿</Button>{step<5?<Button onClick={()=>{if(check('step'))setStep(step+1)}}>下一步</Button>:<Button loading={busy} onClick={()=>{if(check('all'))setConfirmPublish(true)}}>发布角色</Button>}</div>
    {confirmPublish&&<ConfirmDialog title="确认发布角色？" description="发布后，公开角色定义将可供读取；已发布版本不可直接编辑。请确认内容无误。" confirmLabel="确认发布" loading={busy} onCancel={()=>setConfirmPublish(false)} onConfirm={publish}/>}
  </div>
}
