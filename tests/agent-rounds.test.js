/* 全权执行（callAgent）多轮工具调用 + JSON 修复重试 的回归测试：node tests/agent-rounds.test.js
   从 app/js/chat.js 里抽出 callAgent / agentCall / AGENT_ROUNDS 一段，用假的 LLM、Dock、U 跑。 */
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const src = fs.readFileSync(path.join(__dirname, '..', 'app', 'js', 'chat.js'), 'utf8');
const start = src.indexOf('const AGENT_ROUNDS = 3;');
const end = src.indexOf('const send = async (preset, opts = {}) => {');
assert.ok(start > 0 && end > start, '在 chat.js 里找不到 callAgent 代码块（是不是被改名了？）');
const block = src.slice(start, end);

const U = {
  parseJSONLoose: (txt) => {
    const s = String(txt || '').replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
    try { return JSON.parse(s); } catch (_) { }
    const m = /\{[\s\S]*\}/.exec(s);
    if (!m) return null;
    try { return JSON.parse(m[0]); } catch (_) { return null; }
  }
};
const tokenCount = (u) => Number((u && (u.total_tokens || ((u.input_tokens || 0) + (u.output_tokens || 0)))) || 0);

function build(LLM, Dock) {
  return new Function('LLM', 'Dock', 'U', 'agentSystemPrompt', 'tokenCount', block + '\nreturn { callAgent, AGENT_ROUNDS };')(
    LLM, Dock, U, () => 'SYS', tokenCount);
}

(async () => {
  let passed = 0;
  const ok = (c, m) => { assert.ok(c, m); passed++; };

  /* 1. 两轮：第一轮建任务，第二轮收尾 */
  {
    const calls = [];
    const replies = [
      '{"reply":"先建一个任务","actions":[{"type":"task","title":"复习高数"}]}',
      '{"reply":"已经把复习高数排到明天上午","actions":[]}'
    ];
    const LLM = { call: async (o) => { calls.push(JSON.parse(o.user)); return { text: replies[calls.length - 1], usage: { total_tokens: 30 }, provider: { name: '假模型', lastMs: 12 } }; } };
    let acted = 0;
    const Dock = {
      contextPacket: () => ({ today: '2026-12-29', round: acted }),
      execute: (acts) => { acted++; return { items: [{ kind: 'task', text: '已新建任务「' + acts[0].title + '」' }], undoable: true }; }
    };
    const { callAgent } = build(LLM, Dock);
    const r = await callAgent('帮我复习高数', [{ role: 'user', content: '上一句' }]);
    ok(calls.length === 2, '应调两轮模型，实际 ' + calls.length);
    ok(calls[1].已执行 && calls[1].已执行[0].includes('复习高数'), '第 2 轮应把第 1 轮执行结果发回模型');
    ok(calls[1].指令 === '帮我复习高数', '第 2 轮仍要带原始指令');
    ok(calls[1].参考.round === 1, '第 2 轮的参考应是执行后的最新上下文');
    ok(r.text.includes('先建一个任务') && r.text.includes('已经把复习高数排到明天上午'), '两轮 reply 都要回显：' + r.text);
    ok(r.text.includes('已执行：') && r.text.includes('已新建任务「复习高数」'), '执行结果要回显');
    ok(r.text.includes('分 2 轮完成'), '两轮时标注轮数');
    ok(r.undo === true, '有真实改动时 undo 应为 true');
    ok(r.tk === 60, 'token 数应把两轮加总：' + r.tk);
    ok(acted === 1, '只应执行一次动作');
  }

  /* 2. 一轮做完（actions 为空）：不应再多问模型 */
  {
    let n = 0;
    const LLM = { call: async () => { n++; return { text: '{"reply":"今天还剩 2 件事","actions":[]}', usage: {}, provider: { name: 'm' } }; } };
    const Dock = { contextPacket: () => ({}), execute: () => { throw new Error('不该执行'); } };
    const { callAgent } = build(LLM, Dock);
    const r = await callAgent('今天还剩什么', []);
    ok(n === 1, 'actions 为空时只应调一次，实际 ' + n);
    ok(r.text === '今天还剩 2 件事', '纯问答回复原样返回：' + r.text);
    ok(r.undo === false, '没动作不应可撤销');
    ok(!r.text.includes('已执行'), '没动作不应出现已执行');
  }

  /* 3. 第一轮输出不是 JSON → 自动修复再问一次；修复后成功执行 */
  {
    const users = [];
    const LLM = {
      call: async (o) => {
        users.push(JSON.parse(o.user));
        if (users.length === 1) return { text: '好的，我这就帮你建一个背单词任务。', usage: {}, provider: { name: 'm' } };
        if (users.length === 2) return { text: '{"reply":"建好了","actions":[{"type":"task","title":"背单词"}]}', usage: {}, provider: { name: 'm' } };
        return { text: '{"reply":"已完成","actions":[]}', usage: {}, provider: { name: 'm' } };
      }
    };
    const Dock = { contextPacket: () => ({}), execute: () => ({ items: [{ kind: 'task', text: '已新建任务「背单词」' }], undoable: true }) };
    const { callAgent } = build(LLM, Dock);
    const r = await callAgent('建个背单词任务', []);
    ok(users.length === 3, '解析失败→修复(第2次)→执行后收尾(第3次)，实际调了 ' + users.length + ' 次');
    ok(users[1].上次输出不是合法JSON && /只.*JSON/i.test(users[1].要求 || ''), '修复请求要带上次输出并强调只给 JSON');
    ok(r.text.includes('建好了') && r.text.includes('已完成') && r.text.includes('已新建任务「背单词」'), '修复后应正常执行：' + r.text);
  }

  /* 4. 动作全是 warn（没生效）→ 不再进入下一轮 */
  {
    let n = 0;
    const LLM = { call: async () => { n++; return { text: '{"reply":"试试","actions":[{"type":"edit","target":"不存在"}]}', usage: {}, provider: { name: 'm' } }; } };
    const Dock = { contextPacket: () => ({}), execute: () => ({ items: [{ kind: 'warn', text: '没找到「不存在」' }], undoable: false }) };
    const { callAgent } = build(LLM, Dock);
    const r = await callAgent('改一下那个', []);
    ok(n === 1, '动作全是 warn 时不该继续追问模型，实际 ' + n);
    ok(r.text.includes('没找到「不存在」'), 'warn 信息要回显：' + r.text);
    ok(r.undo === false, '只有 warn 时不可撤销');
  }

  console.log('全权执行多轮测试全部通过（' + passed + ' 项断言）');
  process.exit(0);
})().catch(e => { console.error('测试失败：', e); process.exit(1); });