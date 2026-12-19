import {expect,it} from 'vitest';import {feedback,friendly} from './copy';
it('derives natural feedback from real before and after values',()=>{expect(feedback('林晚',{changes:[{key:'trust',before:20,after:23},{key:'safety',before:10,after:11}]})).toContain('林晚更信任你了');expect(feedback('林晚',{changes:[{key:'safety',before:10,after:11}]})).toContain('放下了一点防备');expect(feedback('林晚',{duplicate:true})).toContain('没有重复变化')});
it('sanitizes technical server messages',()=>{expect(friendly('属性 key 与 ruleId 错误，事件 user_greeted')).not.toMatch(/属性 key|ruleId|user_greeted/)});
