import assert from 'node:assert/strict'
import { BOND_DEFAULT_REACTIONS, BOND_TYPE_PRESETS, classifyBondEvent, getBondReaction, buildBondReactionSummary } from '../src/utils/bondRules.js'
import { BOND_EVENT_TYPES, computeSilentTurn, createInitialBondRecord, getEffectiveBondSchema } from '../server/services/bondEngine.js'

const schema = getEffectiveBondSchema({ id: 'verify-bond', typeLabel: '年下黏人', bondSchema: [{ key: 'intimacy', initialValue: 50 }], groupCast: [{ name: '甲' }, { name: '乙' }] })
const character = { typeLabel: '年下黏人', bondSchema: schema, bondReactions: {}, groupCast: [{ name: '甲' }, { name: '乙' }] }
const current = { metrics: { intimacy: 50 }, memberMetrics: { 甲: { intimacy: 50 }, 乙: { intimacy: 50 } }, moodTag: '' }

assert.equal(classifyBondEvent('滚啊'), 'insult')
assert.equal(classifyBondEvent('死机了，滚啊'), 'insult')
assert.equal(classifyBondEvent('滚啊，死机了'), 'insult')
assert.equal(classifyBondEvent('死机了'), 'routine')
assert.equal(classifyBondEvent('赶不上死线'), 'routine')
assert.equal(classifyBondEvent('我们今天聊天吗'), 'routine')
assert.equal(classifyBondEvent('死机了，赶不上死线'), 'routine')
assert.deepEqual(getBondReaction(character, 'insult').deltas, BOND_TYPE_PRESETS['年下黏人'].insult.deltas)
assert.deepEqual(getBondReaction({ typeLabel: '病娇/受虐向', bondReactions: {} }, 'insult').deltas, BOND_TYPE_PRESETS['病娇/受虐向'].insult.deltas)
assert.deepEqual(getBondReaction({ bondReactions: { insult: {} } }, 'insult').deltas, BOND_DEFAULT_REACTIONS.insult.deltas)

for (const text of ['滚啊', '我们今天聊天吗', '死机/死线']) {
  const result = computeSilentTurn({ character, schema, current, userText: text, memberName: '甲' })
  const localLike = getBondReaction(character, classifyBondEvent(text), text).deltas
  assert.deepEqual(result.deltas, localLike, `双通道事件 ${text} 的增量应一致`)
}
const insult = computeSilentTurn({ character, schema, current, userText: '滚啊', memberName: '甲' })
assert.equal(insult.eventType, 'insult')
assert.ok(insult.deltas.intimacy < 0)
assert.equal(insult.nextMemberMetrics.甲.intimacy, 46)
assert.equal(insult.nextMemberMetrics.乙.intimacy, 50)
const routine = computeSilentTurn({ character, schema, current, userText: '我们今天聊天吗', memberName: '甲' })
assert.deepEqual(routine.deltas, {})
assert.deepEqual(routine.nextMetrics, { intimacy: 50, love: 0, hate: 0, trust: 0, jealousy: 0, possessiveness: 0, control: 0, obedience: 0, desire: 0, marriage: 0 })

const initial = createInitialBondRecord(character, 'u_verify')
assert.equal(Object.keys(initial.metrics).length, 10)
assert.equal(Object.keys(initial.memberMetrics.甲).length, 10)
assert.equal(Object.keys(initial.memberMetrics.乙).length, 10)
assert.ok(buildBondReactionSummary(character).includes('被骂'))
assert.deepEqual(BOND_EVENT_TYPES, (await import('../src/utils/bondRules.js')).BOND_EVENT_RULES)
const keywordCharacter = { typeLabel: '年下黏人', bondReactions: { keywords: { 全名: { deltas: { hate: 4 }, note: '被叫全名会刺痛' } } } }
const keywordTurn = computeSilentTurn({ character: keywordCharacter, schema, current, userText: '你这个死机了，滚啊，沈砚！全名叫我？' })
assert.equal(keywordTurn.eventType, 'insult')
assert.equal(keywordTurn.deltas.hate, 4)
assert.equal(keywordTurn.moodTag, '刺痛退让 · 心口发冷')

console.log('bond rules verification: shared rules, mixed phrases, keywords, and settlement verified')
