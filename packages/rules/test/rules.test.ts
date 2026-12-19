import {describe,it,expect} from 'vitest';import {companionTemplate,initialState,evaluate,computeVisibleStateChange} from '../src/index.js';import type {CharacterTemplate} from '@guanwo/domain';
const template={...companionTemplate(),id:'x',ownerId:'u',status:'draft',version:1,createdAt:'',updatedAt:''} as CharacterTemplate;
describe('纯规则引擎',()=>{it('相同输入得到相同输出，且不改变原状态',()=>{const state=initialState(template),at='2026-01-01T00:00:00.000Z';const a=evaluate(template,state,'user_helped',[],at),b=evaluate(template,state,'user_helped',[],at);expect(a).toEqual(b);expect(state.values.trust).toBe(20)});it('clamp 和单次规则生效',()=>{const state=initialState(template);state.values.trust=99;const a=evaluate(template,state,'user_helped',[],'2026-01-01T00:00:00.000Z');expect(a.state.values.trust).toBe(100);const b=evaluate(template,a.state,'user_shared_secret',[],'2026-01-01T00:00:01.000Z');expect(()=>evaluate(template,b.state,'user_shared_secret',[],'2026-01-01T00:00:02.000Z')).toThrow()});it('用户边界禁止命中规则',()=>{expect(()=>evaluate(template,initialState(template),'user_insulted',['user_insulted'],'2026-01-01T00:00:00.000Z')).toThrow()})});
it('合并多条规则的裁剪后净变化，保留零变化并隐藏私有属性及展示阶段变化',()=>{
  const t: CharacterTemplate=structuredClone(template);
  t.attributes[0]!.initial=95;
  t.attributes[1]!.visible=false;
  t.rules=[
    {id:'first',event:'user_greeted',deltas:{trust:10,affection:8},nextStage:'friend'},
    {id:'second',event:'user_greeted',deltas:{trust:-3,affection:5}},
  ];
  const before=initialState(t);
  const result=evaluate(t,before,'user_greeted',[],'2026-01-01T00:00:00.000Z');
  expect(result.stageBefore).toBe('stranger');expect(result.stageAfter).toBe('friend');
  expect(result.visibleChanges.map((a)=>a.key)).toEqual(['trust','energy','comfort']);
  expect(result.visibleChanges[0]).toEqual({key:'trust',name:'信任',before:95,after:97,delta:2,min:0,max:100,stageDescription:'十分信任你'});
  expect(result.visibleChanges[1]?.delta).toBe(0);
  expect(computeVisibleStateChange(t,before,result.state)).toEqual({stageBefore:result.stageBefore,stageAfter:result.stageAfter,visibleChanges:result.visibleChanges});
});
