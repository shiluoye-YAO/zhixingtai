/* 流式调用（SSE）的回归测试：node tests/llm-stream.test.js
   不依赖浏览器：把 app/js/llm.js 整个拿进来，用假的 fetch 和假的 DB 跑。
   覆盖：SSE 正常逐段回调（含一行被拆成两块到达）、流式不支持时退回整段请求、
        对面无视 stream 直接回 JSON、出一半断流时不换模型也不重试。 */
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const src = fs.readFileSync(path.join(__dirname, '..', 'app', 'js', 'llm.js'), 'utf8');

function makeEnv(fetchImpl) {
  const DB = {
    state: { providers: [], settings: {}, logs: [] },
    addLog(l) { DB.state.logs.push(l); },
    saveSoon() { }
  };
  const U = { uid: (p) => p + '_1' };
  global.fetch = fetchImpl;
  const LLM = new Function('DB', 'U', src + '\nreturn LLM;')(DB, U);
  return { LLM, DB };
}

function mkProvider(o) {
  return Object.assign({
    id: 't1', name: '测试模型', kind: 'openai', baseUrl: 'https://api.test/v1', model: 'm1',
    keys: 'sk-test', enabled: true, tier: 'free', priority: 1, cooldownUntil: 0, dailyLimit: 0,
    remaining: '', unit: '次', timeout: 30
  }, o || {});
}

/* 一个按块吐字节的 SSE 响应；parts 里的 Error 表示流到一半断掉 */
function sseResponse(parts) {
  const enc = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      for (const p of parts) {
        if (p instanceof Error) { controller.error(p); return; }
        controller.enqueue(enc.encode(p));
        await new Promise(r => setTimeout(r, 1));
      }
      controller.close();
    }
  });
  return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream; charset=utf-8' } });
}

function jsonResponse(obj, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json' } });
}

(async () => {
  let passed = 0;
  const ok = (cond, msg) => { assert.ok(cond, msg); passed++; };

  /* 1. SSE 正常：三个增量，中间一行被拆到两块里到达 */
  {
    const calls = [];
    const env = makeEnv(async (url, init) => {
      calls.push({ url, init, body: JSON.parse(init.body) });
      return sseResponse([
        'data: {"choices":[{"delta":{"content":"你"}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"好，世',
        '界"}}]}\n\ndata: {"choices":[{"delta":{"content":"！"}}]}\n\n',
        ': keep-alive\n\n',
        'data: [DONE]\n\n'
      ]);
    });
    env.DB.state.providers.push(mkProvider());
    const deltas = [];
    const r = await env.LLM.callStream({ system: 'S', user: '问', temperature: 0.3, maxTokens: 100, purpose: 'AI 对话' }, (d, full) => deltas.push([d, full]));
    ok(r.text === '你好，世界！', '拼出来的全文要对：' + r.text);
    ok(r.streamed === true, '应标记为流式');
    ok(deltas.map(x => x[0]).join('') === r.text, '增量拼起来应等于全文');
    ok(deltas.length === 3, '应分 3 次回调（被拆行的那句算一次），实际 ' + deltas.length);
    ok(deltas[2][1] === '你好，世界！', '最后一次回调的全文应是完整回答');
    ok(deltas[0][0] === '你', '第一次增量应立刻拿到「你」');
    ok(calls.length === 1, '只应请求一次');
    ok(calls[0].body.stream === true, '请求体里 stream 必须是 true');
    ok(calls[0].init.headers.Accept === 'text/event-stream', '应带 Accept: text/event-stream');
    ok(/\/api\.test\/v1\/chat\/completions$/.test(calls[0].url), '地址应走本机转发：' + calls[0].url);
    ok(env.DB.state.providers[0].used === 1, '成功一次应记一次调用');
    ok(env.DB.state.logs.length === 1 && env.DB.state.logs[0].ok === true, '应写一条成功日志');
    ok(!!r.usage && r.usage.total_tokens > 0, 'SSE 没给 usage 时应补一个估算值');
  }

  /* 2. 流式请求被拒（400 不支持 stream）→ 自动退回整段请求 */
  {
    const bodies = [];
    const env = makeEnv(async (url, init) => {
      const body = JSON.parse(init.body);
      bodies.push(body);
      if (body.stream) return jsonResponse({ error: { message: 'stream is not supported for this model' } }, 400);
      return jsonResponse({ choices: [{ message: { content: '整段回答' } }], usage: { total_tokens: 12 } });
    });
    env.DB.state.providers.push(mkProvider());
    const deltas = [];
    const r = await env.LLM.callStream({ user: 'x' }, (d) => deltas.push(d));
    ok(r.text === '整段回答', '退回整段请求后应拿到回答：' + r.text);
    ok(bodies.length === 2 && bodies[0].stream === true && bodies[1].stream === false, '应先流式、失败后普通，实际 ' + bodies.length + ' 次');
    ok(deltas.join('') === '整段回答', '退回后应把全文一次回调给页面');
    ok(env.DB.state.providers[0].used === 1, '退回成功应记一次调用');
  }

  /* 3. 对面无视 stream 直接回 JSON（200 application/json） */
  {
    const env = makeEnv(async () => jsonResponse({ choices: [{ message: { content: '直接给的JSON' } }], usage: { total_tokens: 5 } }));
    env.DB.state.providers.push(mkProvider());
    const deltas = [];
    const r = await env.LLM.callStream({ user: 'x' }, (d) => deltas.push(d));
    ok(r.text === '直接给的JSON', '应读懂非 SSE 的 JSON 回复');
    ok(deltas.join('') === '直接给的JSON', '非 SSE 时应回调一次全文');
    ok(r.usage && r.usage.total_tokens === 5, '应保留对面给的 usage');
  }

  /* 4. 出一半断流：不换模型、不重试，报 STREAM_BROKEN 且保留已出的半段 */
  {
    let n = 0;
    const env = makeEnv(async () => {
      n++;
      return sseResponse(['data: {"choices":[{"delta":{"content":"前半段"}}]}\n\n', new Error('network error')]);
    });
    env.DB.state.providers.push(mkProvider({ priority: 1 }), mkProvider({ id: 't2', name: '备用模型', priority: 2 }));
    const deltas = [];
    let err = null;
    try { await env.LLM.callStream({ user: 'x' }, (d) => deltas.push(d)); } catch (e) { err = e; }
    ok(!!err && err.code === 'STREAM_BROKEN', '应报 STREAM_BROKEN，实际 ' + (err && (err.code || err.message)));
    ok(err.partial === '前半段', '应保留已出的半段');
    ok(deltas.join('') === '前半段', '页面只应收到已出的半段，不能重复');
    ok(n === 1, '断流后不应重试或换模型，实际请求 ' + n + ' 次');
    ok(env.DB.state.logs.length === 0, '断流不应记成功日志');
  }

  /* 5. 第一个模型连流式都连不上 → 换第二个模型照样能流式出字 */
  {
    const env = makeEnv(async (url, init) => {
      const body = JSON.parse(init.body);
      if (body.model === 'm1') return jsonResponse({ error: { message: '这是第一个模型 503 错误' } }, 503);
      return sseResponse(['data: {"choices":[{"delta":{"content":"备用"}}]}\n\n', 'data: {"choices":[{"delta":{"content":"成功"}}]}\n\ndata: [DONE]\n\n']);
    });
    env.DB.state.providers.push(mkProvider({ priority: 1 }), mkProvider({ id: 't2', name: '备用模型', model: 'm2', priority: 2 }));
    const deltas = [];
    const r = await env.LLM.callStream({ user: 'x' }, (d) => deltas.push(d));
    ok(r.text === '备用成功', '应换到第二个模型并流式出字：' + r.text);
    ok(r.provider.name === '备用模型', 'provider 应是第二个');
    ok(deltas.join('') === '备用成功', '增量应完整');
  }

  /* 6. Anthropic 流式事件格式 */
  {
    const env = makeEnv(async () => sseResponse([
      'event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":21}}}\n\n',
      'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"你好"}}\n\n',
      'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"呀"}}\n\n',
      'event: message_delta\ndata: {"type":"message_delta","usage":{"output_tokens":7}}\n\n'
    ]));
    env.DB.state.providers.push(mkProvider({ kind: 'anthropic', baseUrl: 'https://api.anthropic.com/v1' }));
    const deltas = [];
    const r = await env.LLM.callStream({ system: 'S', user: 'x' }, (d) => deltas.push(d));
    ok(r.text === '你好呀', 'Anthropic 流式拼出来应是「你好呀」');
    ok(deltas.join('') === '你好呀', 'Anthropic 增量');
    ok(r.usage && r.usage.input_tokens === 21 && r.usage.output_tokens === 7, 'Anthropic usage 应合并：' + JSON.stringify(r.usage));
  }

  /* 7. Gemini 流式（alt=sse） */
  {
    let seenUrl = '';
    const env = makeEnv(async (url) => {
      seenUrl = url;
      return sseResponse([
        'data: {"candidates":[{"content":{"parts":[{"text":"甲"}]}}]}\n\n',
        'data: {"candidates":[{"content":{"parts":[{"text":"乙"}]}}],"usageMetadata":{"totalTokenCount":9}}\n\n'
      ]);
    });
    env.DB.state.providers.push(mkProvider({ kind: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta' }));
    const deltas = [];
    const r = await env.LLM.callStream({ user: 'x' }, (d) => deltas.push(d));
    ok(r.text === '甲乙', 'Gemini 流式拼出来应是「甲乙」');
    ok(/alt=sse/.test(seenUrl) && /:streamGenerateContent/.test(seenUrl), 'Gemini 应走 streamGenerateContent?alt=sse：' + seenUrl);
    ok(deltas.length === 2, 'Gemini 应分两次回调');
  }

  console.log('流式调用测试全部通过（' + passed + ' 项断言）');
  process.exit(0);
})().catch(e => { console.error('测试失败：', e); process.exit(1); });