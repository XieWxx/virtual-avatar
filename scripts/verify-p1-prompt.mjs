import assert from 'node:assert/strict'
import { detectRuleConflicts, formatRulebooksPromptBlock, DEFAULT_GENERATION_HINTS } from '../src/utils/ruleConflict.js'
import { buildSillyTavernCardV2, buildStandaloneLorebookJson, formatLayeredMemoriesBlock, buildPortableExportPack, CATEGORY_LABELS } from '../src/utils/personaTools.js'
import { STAGE_TEMPLATES } from '../src/data/stageTemplates.js'

const objectBook = { name: '对象规则', rules: { meters: [{ key: 'bond', name: '羁绊', min: 0, max: 100, thresholds: [{ min: 0, max: 50, instruction: '保持克制' }, { min: 40, max: 60, instruction: '重叠段' }] }], compositeRules: [{ operator: 'OR', conditions: ['A', 'B'], action: '执行' }] } }
assert.doesNotThrow(() => detectRuleConflicts({ rulebooks: [objectBook] }))
assert.match(detectRuleConflicts({ rulebooks: [objectBook] }).warnings.join(), /区间重叠/)
assert.match(detectRuleConflicts({ rulebooks: [{ rules: { meters: [{ name: '错区间', min: 9, max: 2 }] } }] }).errors.join(), /min 大于 max/)
assert.match(detectRuleConflicts({ rulebooks: [{ rules: { compositeRules: [{ name: '缺项', operator: 'AND' }] } }] }).errors.join(), /缺少条件或指令/)
assert.equal(detectRuleConflicts({ scale: '纯爱清水', extra: '尊重隐私，强制控制欲', clingy: 90 }).errors.length, 2)
assert.equal(detectRuleConflicts({ rulebooks: [{ rules: { compositeRules: [{ conditions: ['x'], action: 'y' }, { condition: 'x', instruction: 'y' }] } }] }).errors.length, 0)
const prompt = formatRulebooksPromptBlock([objectBook, { title: '数组规则', rules: [{ name: '温度', min: 1, max: 5 }], combinations: [{ condition: '热', instruction: '降温' }] }])
assert.match(prompt, /保持克制/); assert.match(prompt, /组合规则（OR）/); assert.match(prompt, /temperature=0.75/); assert.equal(DEFAULT_GENERATION_HINTS.temperature, 0.75)

const lorebooks = [{ title: '后端书', entries: [{ title: '条目标题', keywords: ['雨'], sortOrder: 7, triggerCondition: { note: '触发注释' }, content: '内容' }] }]
const card = buildSillyTavernCardV2({ name: '小林', storyStarters: ['{{call}}好，{{user}}'], privateMemories: ['secret'], private_memories: ['secret2'] }, { userPersona: { name: '阿宁', callName: '队长' }, lorebooks })
assert.equal(card.data.alternate_greetings[0], '队长好，阿宁')
assert.deepEqual(card.data.character_book.entries[0], { name: '条目标题', keys: ['雨'], content: '内容', enabled: true, insertion_order: 7, priority: 10, comment: '触发注释', extensions: {} })
assert.equal(JSON.stringify(card).includes('secret'), false)
const leakedCandidate = buildSillyTavernCardV2({ name: '小林' }, { layeredMemories: [{ content: '绝密记忆', layer: 'core' }] })
assert.equal(JSON.stringify(leakedCandidate).includes('绝密记忆'), false)
assert.equal(Object.hasOwn(leakedCandidate.data.extensions.guanwo, 'layeredMemories'), false)
assert.equal(buildStandaloneLorebookJson(lorebooks[0]).entries[0].comment, '触发注释')
const memories = [{ category: 'general', content: '常驻', layer: 'core' }, { category: 'date', content: '旧事', expiresAt: '2020-01-01' }]
assert.equal(formatLayeredMemoriesBlock(memories, { today: '2026-01-01' }).expiredSkippedCount, 1)
assert.equal(formatLayeredMemoriesBlock(memories, { includeExpired: true, today: '2026-01-01' }).situationalCount, 1)
assert.match(formatLayeredMemoriesBlock(memories).text, /通用/)
assert.deepEqual(Object.keys(CATEGORY_LABELS).slice(0, 6), ['general', 'call', 'diet', 'promise', 'date', 'taboo'])
const pack = buildPortableExportPack({ name: '小林', privateMemories: ['secret'] }, { layeredMemories: memories, today: '2026-01-01' })
assert.equal(pack.memories.expiredSkippedCount, 1); assert.equal(JSON.stringify(pack).includes('secret'), false)
assert.match(pack.memories.text, /常驻/); assert.doesNotMatch(pack.memories.text, /旧事/)
assert.match(pack.systemPrompt, /常驻/); assert.doesNotMatch(pack.systemPrompt, /旧事/)
assert.equal(pack.sillyTavernV2.data.system_prompt.includes('常驻'), false)
const inclusivePack = buildPortableExportPack({ name: '小林', privateMemories: ['原始私人记忆'] }, { layeredMemories: memories, includeExpired: true, today: '2026-01-01' })
assert.match(inclusivePack.memories.text, /旧事/); assert.match(inclusivePack.systemPrompt, /旧事/)
assert.equal(JSON.stringify(inclusivePack.sillyTavernV2).includes('旧事'), false)
assert.equal(JSON.stringify(inclusivePack).includes('原始私人记忆'), false)
const required = ['id', 'title', 'worldview', 'subScene', 'props', 'languageRule', 'taboos', 'atmosphere', 'knownClues']
assert.equal(STAGE_TEMPLATES.length, 8)
for (const stage of STAGE_TEMPLATES) { for (const key of required) assert.ok(key in stage, `${stage.id} missing ${key}`); assert.ok(stage.knownClues.every(c => c.title && c.detail && c.triggerCondition)) }
console.log('P1 prompt verification passed')
