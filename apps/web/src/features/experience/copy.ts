import type {AttributeDefinition} from '@guanwo/domain';
export const stageNames:Record<string,string>={stranger:'刚认识',acquaintance:'开始熟悉',friend:'已成朋友',close:'亲密信任'};
export const eventNames:Record<string,string>={user_greeted:'打个招呼',user_helped:'伸出援手',user_shared_secret:'分享心事',user_apologized:'认真道歉',user_insulted:'说了伤人的话',user_ignored:'暂时冷落',user_praised:'真诚赞美',story_progressed:'一起推进故事',user_set_boundary:'说出相处边界',user_thanked:'表达感谢'};
const forbidden=/属性 key|幂等键|idempotencyKey|优先级|冷却秒数|JSON-RPC|事件版本|规则版本|存档版本|MCP Token|POST \/mcp|dry-run|ruleId|stranger|acquaintance|friend|close|user_greeted|user_helped|user_shared_secret|user_apologized|user_insulted|user_ignored|user_praised|story_progressed|user_set_boundary|user_thanked/gi;
export function friendly(value:unknown){if(typeof value!=='string')return '';let text=value;for(const [raw,name] of Object.entries({...stageNames,...eventNames}))text=text.replaceAll(raw,name);return text.replace(forbidden,'相关内容').replaceAll('属性','关系状态').replaceAll('事件','互动').replaceAll('规则','回应方式').replaceAll('存档','关系进度').replaceAll('MCP','连接 AI');}
export function feedback(name:string,result:any,attributes:AttributeDefinition[]=[]){
 if(result?.duplicate)return '这次互动已经记录过，关系没有重复变化';
 const source=Array.isArray(result?.visibleChanges)?result.visibleChanges:Array.isArray(result?.changes)?result.changes:[];
 const changes=source.filter((c:any)=>Number(c.after)!==Number(c.before)&&attributes.find(a=>a.key===c.key)?.visible===true);
 const lines=changes.map((c:any)=>{const up=Number(c.after)>Number(c.before);const attribute=attributes.find(a=>a.key===c.key && a.visible===true)!;const key=String(c.key).toLowerCase();if(/^(trust|信任)$/.test(key))return up?`${name}更信任你了`:`${name}暂时没那么信任你`;if(/^(comfort|safety|security|安全)$/.test(key))return up?`${name}对你放下了一点防备`:`${name}需要更多安全感`;if(/^(affection|好感)$/.test(key))return up?`${name}更愿意靠近你`:`${name}想保持一点距离`;if(/^(energy|精力)$/.test(key))return up?`${name}更有精神了`:`${name}有些疲惫`;return `${name}的${friendly(attribute.name.trim() || '状态')}${up?'有所提升':'有些变化'}`});
 return lines.length?lines.join('，'):result?.rejected?'这次互动没有生效，请换一种方式试试':'这次相处很平稳，关系暂时没有变化';
}
