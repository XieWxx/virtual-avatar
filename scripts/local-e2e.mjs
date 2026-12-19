import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = process.cwd();
const tmp = mkdtempSync(join(tmpdir(), 'guanwo-e2e-'));
const api = 'http://127.0.0.1:3001';
const web = 'http://127.0.0.1:5173';
const children = [];
async function requireFreePort(port) {
  await new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', (error) => reject(new Error(`127.0.0.1:${port} 端口不可用，停止本地端到端验证`, { cause: error })));
    server.listen(port, '127.0.0.1', () => server.close(resolve));
  });
}
function start(cwd, args, env = {}) {
  const child = spawn('pnpm', args, { cwd, env: { ...process.env, ...env }, detached: true, stdio: 'ignore' });
  children.push(child);
  return child;
}
async function ready(url, child) {
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null || child.signalCode !== null) throw new Error(`本次启动的服务已退出: ${url}`);
    try { const r = await fetch(url); if (r.ok) return; } catch {}
    await new Promise(r => setTimeout(r, 100));
  }
  throw new Error(`服务未就绪: ${url}`);
}
async function call(base, method, path, body, token) {
  const r = await fetch(base + path, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(token ? { authorization: `Bearer ${token}` } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const data = await r.json();
  return { status: r.status, data };
}
async function mcp(base, token, method, name, args) {
  const body = { jsonrpc: '2.0', id: 1, method, ...(name ? { params: { name, arguments: args ?? {} } } : {}) };
  return call(base, 'POST', '/mcp', body, token);
}
function ok(r, status = 200) { assert.equal(r.status, status, JSON.stringify(r.data)); return r.data; }
function childAlive(child) {
  if (child.exitCode !== null || child.signalCode !== null) return false;
  try { process.kill(child.pid, 0); return true; }
  catch (error) { if (error.code === 'ESRCH') return false; if (error.code === 'EPERM') return true; throw error; }
}
function groupAlive(child) {
  if (!child.pid) return false;
  try { process.kill(-child.pid, 0); return true; }
  catch (error) { if (error.code === 'ESRCH') return false; if (error.code === 'EPERM') return childAlive(child); throw error; }
}
async function waitForGroups(timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (children.some(groupAlive)) {
    if (Date.now() >= deadline) return false;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  return true;
}
function signalChild(child, signal) {
  try { process.kill(child.pid, signal); }
  catch (error) {
    if (error.code === 'ESRCH') return;
    if (error.code === 'EPERM' && childAlive(child)) throw new Error(`无法终止服务进程 ${child.pid}：权限不足`, { cause: error });
    if (error.code !== 'EPERM') throw error;
  }
}
function signalGroups(signal) {
  for (const child of children) {
    if (!groupAlive(child)) continue;
    try { process.kill(-child.pid, signal); }
    catch (error) {
      if (error.code === 'ESRCH') continue;
      if (error.code === 'EPERM') signalChild(child, signal);
      else throw error;
    }
  }
}
try {
  await Promise.all([requireFreePort(3001), requireFreePort(5173)]);
  const apiChild = start(join(root, 'apps/api'), ['start'], { PORT: '3001', DATABASE_PATH: join(tmp, 'test.sqlite') });
  const webChild = start(join(root, 'apps/web'), ['exec', 'vite', '--host', '127.0.0.1', '--port', '5173', '--strictPort']);
  await ready(api + '/health', apiChild); await ready(web + '/', webChild);
  const suffix = Date.now();
  for (const who of ['a', 'b']) ok(await call(api, 'POST', '/api/v1/auth/register', { email: `${who}-${suffix}@test.local`, password: 'password123' }));
  const a = ok(await call(api, 'POST', '/api/v1/auth/login', { email: `a-${suffix}@test.local`, password: 'password123' })).token;
  const b = ok(await call(api, 'POST', '/api/v1/auth/login', { email: `b-${suffix}@test.local`, password: 'password123' })).token;
  const preset = ok(await call(api, 'GET', '/api/v1/characters/preset'));
  assert.equal(preset.attributes.length, 4); assert.equal(preset.rules.length, 5);
  const draft = ok(await call(api, 'POST', '/api/v1/characters', { name: '全链路实测角色' }, a));
  const id = draft.id;
  const persona = { identity: '书店店员', personality: '温柔谨慎', userAddress: '朋友', sampleLine: '一起读书吧' };
  ok(await call(api, 'PATCH', `/api/v1/characters/${id}`, { persona }, a));
  ok(await call(api, 'PATCH', `/api/v1/characters/${id}`, { world: { name: '雨巷', description: '雨中的小城' }, scenario: { name: '初遇', summary: '在书店相遇' } }, a));
  ok(await call(api, 'PATCH', `/api/v1/characters/${id}`, { attributes: preset.attributes, rules: preset.rules }, a));
  assert.equal(ok(await call(api, 'GET', `/api/v1/characters/${id}`, undefined, a)).status, 'draft');
  const privateDraft = ok(await call(api, 'POST', '/api/v1/characters', { name: 'A 的私有草稿' }, a));
  assert.equal(ok(await call(api, 'POST', `/api/v1/characters/${id}/publish`, {}, a)).status, 'published');
  const issued = ok(await call(api, 'POST', '/api/v1/auth/mcp-tokens', { label: '本地实测' }, a));
  const tokenList = ok(await call(api, 'GET', '/api/v1/auth/mcp-tokens', undefined, a));
  assert.equal(tokenList.length, 1); assert.equal(tokenList[0].prefix, issued.meta.prefix); assert.ok(!JSON.stringify(tokenList).includes(issued.token));
  assert.equal(ok(await mcp(api, issued.token, 'initialize')).result.protocolVersion, '2025-03-26');
  assert.equal(ok(await mcp(api, issued.token, 'tools/list')).result.tools.length, 7);
  assert.ok(ok(await mcp(api, issued.token, 'tools/call', 'list_characters')).result.structuredContent.some(x => x.id === id));
  assert.equal(ok(await mcp(api, issued.token, 'tools/call', 'load_character', { characterId: id })).result.structuredContent.id, id);
  assert.equal(ok(await mcp(api, issued.token, 'tools/call', 'load_user_state', { characterId: id })).result.structuredContent.state.values.trust, 20);
  const event = { characterId: id, event: 'user_helped', source: 'local-e2e', idempotencyKey: 'local-e2e-1', eventVersion: 1 };
  const good = ok(await mcp(api, issued.token, 'tools/call', 'record_event', event)).result.structuredContent;
  assert.equal(good.state.values.trust, 28); assert.ok(good.summary.includes('已生效'));
  const bad = ok(await mcp(api, issued.token, 'tools/call', 'record_event', { ...event, event: 'not_standard', idempotencyKey: 'local-e2e-bad' })).result;
  assert.equal(bad.isError, true); assert.equal(JSON.parse(bad.content[0].text).code, 'RULE_REJECTED'); assert.ok(JSON.parse(bad.content[0].text).recoveryHint);
  const duplicate = ok(await mcp(api, issued.token, 'tools/call', 'record_event', event)).result.structuredContent;
  assert.equal(duplicate.duplicate, true);
  assert.equal(ok(await mcp(api, issued.token, 'tools/call', 'load_user_state', { characterId: id })).result.structuredContent.state.values.trust, 28);
  const slot = ok(await mcp(api, issued.token, 'tools/call', 'create_save_slot', { characterId: id, name: '实测节点' })).result.structuredContent;
  assert.equal(slot.kind, 'manual');
  ok(await mcp(api, issued.token, 'tools/call', 'record_event', { ...event, event: 'user_apologized', idempotencyKey: 'local-e2e-2' }));
  assert.equal(ok(await mcp(api, issued.token, 'tools/call', 'load_user_state', { characterId: id })).result.structuredContent.state.values.trust, 31);
  const denied = ok(await mcp(api, issued.token, 'tools/call', 'restore_save_slot', { characterId: id, saveId: slot.id })).result;
  assert.equal(denied.isError, true); assert.equal(JSON.parse(denied.content[0].text).code, 'CONFIRM_REQUIRED');
  const restored = ok(await mcp(api, issued.token, 'tools/call', 'restore_save_slot', { characterId: id, saveId: slot.id, confirm: true })).result.structuredContent;
  assert.equal(restored.state.values.trust, 28); assert.equal(restored.backup.kind, 'auto'); assert.equal(restored.backup.name, '恢复前自动备份');
  const logs = ok(await call(api, 'GET', `/api/v1/characters/${id}/logs`, undefined, a));
  assert.equal(logs[0].kind, 'restore'); assert.equal(logs[0].saveId, slot.id); assert.equal(logs[0].source, 'rest'); assert.equal(logs[0].ruleVersion, 1);
  assert.equal((await call(api, 'GET', `/api/v1/characters/${privateDraft.id}`, undefined, b)).status, 404);
  assert.equal((await call(api, 'GET', `/api/v1/characters/${id}/logs`, undefined, b)).status, 200);
  assert.deepEqual(ok(await call(api, 'GET', `/api/v1/characters/${id}/logs`, undefined, b)), []);
  assert.deepEqual(ok(await call(api, 'GET', `/api/v1/characters/${id}/saves`, undefined, b)), []);
  assert.equal(ok(await call(api, 'GET', `/api/v1/characters/${id}/state`, undefined, b)).state.values.trust, 20);
  const bPat = ok(await call(api, 'POST', '/api/v1/auth/mcp-tokens', { label: 'B' }, b)).token;
  assert.equal(ok(await mcp(api, bPat, 'tools/call', 'load_character', { characterId: privateDraft.id })).result.isError, true);
  assert.equal(ok(await mcp(api, bPat, 'tools/call', 'load_user_state', { characterId: id })).result.structuredContent.state.values.trust, 20);
  assert.deepEqual(ok(await mcp(api, bPat, 'tools/call', 'list_save_slots', { characterId: id })).result.structuredContent, []);
  assert.equal((await mcp(api, bPat, 'tools/call', 'restore_save_slot', { characterId: id, saveId: slot.id, confirm: true })).data.result.isError, true);
  const page = await fetch(web + '/'); assert.equal(page.status, 200); assert.ok((await page.text()).includes('root'));
  assert.equal((await fetch(web + '/api/v1/characters/preset')).status, 200);
  assert.equal(ok(await mcp(web, issued.token, 'initialize')).result.protocolVersion, '2025-03-26');
  console.log(JSON.stringify({ result: 'PASS', api, web, register: 2, preset: { attributes: 4, rules: 5 }, draftVersion: 4, published: true, patList: 'prefix only', mcpTools: 7, event: { trust: '20->28', duplicate: true, invalid: 'RULE_REJECTED' }, restore: { trust: '31->28', backup: 'auto', log: 'restore' }, isolation: 'private draft 404, own state and saves', web: '200, proxy API/MCP 200' }));
} finally {
  signalGroups('SIGTERM');
  if (!await waitForGroups(3000)) {
    signalGroups('SIGKILL');
    if (!await waitForGroups(3000)) throw new Error('本地端到端验证服务进程组未能退出，临时目录保留以避免竞态');
  }
  rmSync(tmp, { recursive: true, force: true });
}
