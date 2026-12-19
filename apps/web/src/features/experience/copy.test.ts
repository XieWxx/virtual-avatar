import {expect,it} from 'vitest';
import {feedback,friendly} from './copy';

const neutral='这次相处很平稳，关系暂时没有变化';
const definition=(key:string,name:string,visible:boolean)=>({key,name,min:0,max:100,initial:0,visible,stages:[]});

it('derives natural feedback from real before and after values',()=>{
 const attributes=[definition('trust','信任',true),definition('safety','安全感',true)];
 expect(feedback('林晚',{changes:[{key:'trust',before:20,after:23},{key:'safety',before:10,after:11}]},attributes)).toContain('林晚更信任你了');
 expect(feedback('林晚',{changes:[{key:'safety',before:10,after:11}]},attributes)).toContain('放下了一点防备');
 expect(feedback('林晚',{duplicate:true})).toContain('没有重复变化');
});

it('filters built-in changes from both sources without visible definitions',()=>{
 for(const source of ['visibleChanges','changes']){
  const result={[source]:[{key:'trust',before:20,after:23}]};
  for(const attributes of [undefined,[]]){
   const copy=feedback('林晚',result,attributes);
   expect(copy).toBe(neutral);
   expect(copy).not.toContain('信任');
  }
 }
});

it('never reveals custom payload names or keys from either source without definitions',()=>{
 for(const source of ['visibleChanges','changes']){
  const result={[source]:[{key:'custom_mood',name:'secret_internal_key',before:0,after:5}]};
  for(const attributes of [undefined,[]]){
   const copy=feedback('林晚',result,attributes);
   expect(copy).toBe(neutral);
   expect(copy).not.toContain('secret_internal_key');
   expect(copy).not.toContain('custom_mood');
  }
 }
});

it('filters hidden definitions from both result sources',()=>{
 const hidden=[definition('custom_mood','隐藏值',false)];
 for(const source of ['visibleChanges','changes']){
  const result={[source]:[{key:'custom_mood',name:'secret_internal_key',before:0,after:5}]};
  expect(feedback('林晚',result,hidden)).toBe(neutral);
 }
 expect(feedback('林晚',{visibleChanges:[],changes:[{key:'custom_mood',before:0,after:5}]},[definition('custom_mood','心情',true)])).toBe(neutral);
});

it('uses only the visible definition name and falls back to 状态 for an empty name',()=>{
 for(const source of ['visibleChanges','changes']){
  const result={[source]:[{key:'custom_mood',name:'secret_internal_key',before:0,after:5}]};
  const named=feedback('林晚',result,[definition('custom_mood','安心',true)]);
  expect(named).toContain('安心');
  expect(named).not.toContain('secret_internal_key');
  expect(named).not.toContain('custom_mood');
  for(const emptyName of ['', '   ']){
   const unnamed=feedback('林晚',result,[definition('custom_mood',emptyName,true)]);
   expect(unnamed).toContain('状态');
   expect(unnamed).not.toContain('secret_internal_key');
   expect(unnamed).not.toContain('custom_mood');
  }
 }
});

it('sanitizes technical server messages',()=>{
 expect(friendly('属性 key 与 ruleId 错误，事件 user_greeted')).not.toMatch(/属性 key|ruleId|user_greeted/);
});
