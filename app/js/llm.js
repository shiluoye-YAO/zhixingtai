/* ============ 多模型接入与额度路由 ============ */
const LLM = (() => {
  const TIERS = ['free', 'credit', 'paid'];
  const TIER_NAME = { free: '免费额度', credit: '已有额度', paid: '付费' };
  const TIER_HINT = {
    free: '平台免费额度或免费模型，优先级最高',
    credit: '账户里已有的余额 / 赠送额度 / 订阅配额',
    paid: '按量付费，只有前面都用不了才会走这里'
  };

  /* ---------- 本机转发：浏览器直连会被跨域拦住，统一甩给本地小代理 ---------- */
  /* 桌面版里页面本身就跑在 http://127.0.0.1:端口，转发是同源内置的，直接用它 */
  const PROXY_DEFAULT = (typeof location !== 'undefined' && location.protocol === 'http:' && location.port) ? location.origin : 'http://127.0.0.1:8787';
  const proxyOn = () => {
    const s = (DB.state && DB.state.settings) || {};
    return s.viaProxy !== false;
  };
  const proxyBase = () => {
    if (typeof window !== 'undefined' && window.ZXT_DESKTOP) {
      const m = /[?&]px=([^&]+)/.exec(location.search);
      if (m) { try { return decodeURIComponent(m[1]).replace(/\/+$/, ''); } catch (_) { } }
      return 'http://127.0.0.1:8787';
    }
    const s = (DB.state && DB.state.settings) || {};
    return String(s.proxyUrl || PROXY_DEFAULT).replace(/\/+$/, '');
  };
  /* https://a.com/v1/x -> http://127.0.0.1:8787/a.com/v1/x；本地服务保持原样 */
  const finalUrl = (url) => {
    if (!proxyOn()) return url;
    /* 桌面版：页面在固定虚拟域名上，转发走 exe 内置的本机端口（同机环回，不受跨域限制） */
    if (typeof window !== 'undefined' && window.ZXT_DESKTOP) {
      try {
        const u = new URL(url);
        /* Ollama / 本地自建服务不需要经过转发，直接连本机更快 */
        if (/^(127\.0\.0\.1|localhost|\[::1\])$/i.test(u.hostname)) return url;
        return proxyBase() + '/' + u.host + u.pathname + (u.search || '');
      } catch (_) { return url; }
    }
    try {
      const u = new URL(url);
      if (/^(127\.0\.0\.1|localhost|\[::1\])$/i.test(u.hostname)) return url;
      return proxyBase() + '/' + u.host + u.pathname + (u.search || '');
    } catch (e) { return url; }
  };
  /* 探测转发是否在跑，用于界面提示 */
  const probeProxy = async () => {
    const base = proxyBase();
    try {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 3000);
      const res = await fetch(base + '/health', { signal: ctl.signal });
      clearTimeout(timer);
      return { ok: res.ok, base };
    } catch (e) {
      return { ok: false, base, msg: '连不上本机转发（' + base + '）' };
    }
  };

  /* 内置预设：字段只是默认值，添加后可随意改 */
  const PRESETS = [
    {
      pid: 'ark', name: '豆包 · 火山方舟', kind: 'openai', baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
      model: 'doubao-seed-2-1-pro-260915', tier: 'free', priority: 1,
      note: '方舟赠送 50 万免费 token；已开「安心体验」，额度用完自动停、不会扣费。模型名也可填 ep- 开头的接入点 ID',
      extraBody: { thinking: { type: 'disabled' } },
      site: 'console.volcengine.com/ark'
    },
    {
      pid: 'spark', name: '星火 X2.6 · 讯飞星辰', kind: 'openai', baseUrl: 'https://maas-api.cn-huabei-1.xf-yun.com/v2',
      model: 'spark-x2.6', tier: 'free', priority: 2,
      note: 'Key 填 MaaS 平台生成的 API Key（形如 ak-xxxx）。这就是 10 亿 token 免费额度那条线路，模型名也可填 Spark-X2.6-4B（限时免费）',
      extraBody: { enable_thinking: false },
      site: 'maas.xfyun.cn'
    },
    {
      pid: 'spark_lite', name: '星火 · 老接口（lite 永久免费）', kind: 'openai', baseUrl: 'https://spark-api-open.xf-yun.com/v1',
      model: 'lite', tier: 'free', priority: 3,
      note: 'Key 填控制台的 APIPassword（形如 APIKey:APISecret）；lite 永久免费，也可改 generalv3.5 / 4.0Ultra',
      site: 'console.xfyun.cn'
    },
    {
      pid: 'zhipu', name: '智谱 GLM', kind: 'openai', baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
      model: 'glm-4-flash', tier: 'free', note: 'glm-4-flash 系列长期提供免费调用', site: 'open.bigmodel.cn'
    },
    {
      pid: 'siliconflow', name: '硅基流动', kind: 'openai', baseUrl: 'https://api.siliconflow.cn/v1',
      model: 'Qwen/Qwen3-8B', tier: 'free', note: '多个开源模型有免费额度', site: 'siliconflow.cn'
    },
    {
      pid: 'gemini', name: 'Google Gemini', kind: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      model: 'gemini-2.0-flash', tier: 'free', note: '有免费额度，需海外网络', site: 'aistudio.google.com'
    },
    {
      pid: 'ollama', name: '本地 Ollama', kind: 'openai', baseUrl: 'http://localhost:11434/v1',
      model: 'qwen2.5:7b', tier: 'free', note: '离线可用，不用 API Key', site: 'ollama.com'
    },
    {
      pid: 'deepseek', name: 'DeepSeek', kind: 'openai', baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat', tier: 'credit', note: '注册赠送额度，性价比高', site: 'platform.deepseek.com'
    },
    {
      pid: 'moonshot', name: 'Kimi 月之暗面', kind: 'openai', baseUrl: 'https://api.moonshot.cn/v1',
      model: 'moonshot-v1-8k', tier: 'credit', note: '长文本能力强', site: 'platform.moonshot.cn'
    },
    {
      pid: 'qwen', name: '阿里通义千问', kind: 'openai', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
      model: 'qwen-plus', tier: 'credit', note: '新用户有免费额度，走兼容模式', site: 'bailian.console.aliyun.com'
    },
    {
      pid: 'qianfan', name: '百度文心 · 千帆', kind: 'openai', baseUrl: 'https://qianfan.baidubce.com/v2',
      model: 'ernie-4.5-turbo-128k', tier: 'credit', priority: 4,
      note: 'Key 以 bce-v3/ 开头；模型名以千帆控制台为准，也可填 ernie-5.1 / deepseek-v3.2', site: 'console.bce.baidu.com/qianfan'
    },
    {
      pid: 'hunyuan', name: '腾讯混元', kind: 'openai', baseUrl: 'https://api.hunyuan.cloud.tencent.com/v1',
      model: 'hunyuan-turbos-latest', tier: 'credit', priority: 4,
      note: 'API Key 在混元控制台创建。新账号可能已迁移 TokenHub，Base URL 可改 https://tokenhub.tencentmaas.com/v1，模型填 hy3-preview', site: 'console.cloud.tencent.com/hunyuan'
    },
    {
      pid: 'minimax', name: 'MiniMax', kind: 'openai', baseUrl: 'https://api.minimax.cn/v1',
      model: 'MiniMax-M3', tier: 'credit', priority: 4,
      note: '国内用 api.minimax.cn/v1；模型名以开放平台模型广场为准，旧账号可能是 MiniMax-M1/M2', site: 'platform.minimaxi.com'
    },
    {
      pid: 'yi', name: '零一万物 Yi', kind: 'openai', baseUrl: 'https://api.lingyiwanwu.com/v1',
      model: 'yi-lightning', tier: 'credit', priority: 4,
      note: 'Yi-Lightning 延迟低、价格便宜，适合日常拆任务和估时', site: 'platform.lingyiwanwu.com'
    },
    {
      pid: 'stepfun', name: '阶跃星辰 Step', kind: 'openai', baseUrl: 'https://api.stepfun.com/v1',
      model: 'step-1-8k', tier: 'credit', priority: 5,
      note: '阶跃模型广场里可换成 step-2-16k 等更大模型', site: 'platform.stepfun.com'
    },
    {
      pid: 'baichuan', name: '百川智能', kind: 'openai', baseUrl: 'https://api.baichuan-ai.com/v1',
      model: 'Baichuan4', tier: 'credit', priority: 5,
      note: '百川开放平台按量计费，模型名以控制台为准', site: 'platform.baichuan-ai.com'
    },
    {
      pid: 'modelscope', name: '魔搭 ModelScope', kind: 'openai', baseUrl: 'https://api-inference.modelscope.cn/v1',
      model: 'Qwen/Qwen2.5-72B-Instruct', tier: 'free', priority: 4,
      note: '魔搭 API-Inference 有免费额度，模型名可换成 Qwen / DeepSeek 等社区模型', site: 'modelscope.cn'
    },
    {
      pid: 'ark_plus', name: '豆包 · 2.1-lite（省 token 备用）', kind: 'openai', baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
      model: 'doubao-seed-2-1-lite-260915', tier: 'credit', note: '同一个方舟 Key 就能用；lite 单价比 pro 便宜很多，适合大量小任务', site: 'console.volcengine.com/ark'
    },
    {
      pid: 'openai', name: 'OpenAI', kind: 'openai', baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4o-mini', tier: 'paid', note: '按 token 计费', site: 'platform.openai.com'
    },
    {
      pid: 'anthropic', name: 'Anthropic Claude', kind: 'anthropic', baseUrl: 'https://api.anthropic.com/v1',
      model: 'claude-3-5-haiku-latest', tier: 'paid', note: '浏览器直连需要开启对应 header（本程序已自动带上）', site: 'console.anthropic.com'
    },
    {
      pid: 'openrouter', name: 'OpenRouter（模型聚合）', kind: 'openai', baseUrl: 'https://openrouter.ai/api/v1',
      model: 'openai/gpt-4o-mini', tier: 'paid', priority: 6,
      note: '一个 Key 调几百个模型；模型名可换成带 :free 的免费型号，先试通再切付费',
      extraHeaders: { 'HTTP-Referer': 'https://zhixingtai.app', 'X-Title': 'Zhixingtai' },
      site: 'openrouter.ai'
    },
    {
      pid: 'groq', name: 'Groq（低延迟）', kind: 'openai', baseUrl: 'https://api.groq.com/openai/v1',
      model: 'llama-3.3-70b-versatile', tier: 'free', priority: 5,
      note: '有免费额度，速度快，适合拆分任务和短问答', site: 'console.groq.com'
    },
    {
      pid: 'mistral', name: 'Mistral', kind: 'openai', baseUrl: 'https://api.mistral.ai/v1',
      model: 'mistral-small-latest', tier: 'credit', priority: 6,
      note: '欧洲模型，兼容 OpenAI 格式；模型名可按控制台换成 large', site: 'console.mistral.ai'
    },
    {
      pid: 'xai', name: 'xAI Grok', kind: 'openai', baseUrl: 'https://api.x.ai/v1',
      model: 'grok-2-latest', tier: 'paid', priority: 7,
      note: 'xAI 官方兼容接口，按量计费', site: 'console.x.ai'
    },
    {
      pid: 'together', name: 'Together AI', kind: 'openai', baseUrl: 'https://api.together.xyz/v1',
      model: 'meta-llama/Llama-3.3-70B-Instruct-Turbo', tier: 'credit', priority: 6,
      note: '开源模型托管，注册通常有试用额度', site: 'api.together.ai'
    },
    {
      pid: 'fireworks', name: 'Fireworks AI', kind: 'openai', baseUrl: 'https://api.fireworks.ai/inference/v1',
      model: 'accounts/fireworks/models/llama-v3p3-70b-instruct', tier: 'credit', priority: 6,
      note: '开源模型推理服务，模型名按 Fireworks 模型库填写', site: 'fireworks.ai'
    },
    {
      pid: 'deepinfra', name: 'DeepInfra', kind: 'openai', baseUrl: 'https://api.deepinfra.com/v1/openai',
      model: 'meta-llama/Llama-3.3-70B-Instruct', tier: 'credit', priority: 6,
      note: '按量付费，兼容 OpenAI 接口', site: 'deepinfra.com'
    },
    {
      pid: 'perplexity', name: 'Perplexity', kind: 'openai', baseUrl: 'https://api.perplexity.ai',
      model: 'sonar', tier: 'paid', priority: 7,
      note: '带联网搜索的问答模型，适合查资料', site: 'perplexity.ai'
    },
    {
      pid: 'cerebras', name: 'Cerebras', kind: 'openai', baseUrl: 'https://api.cerebras.ai/v1',
      model: 'llama3.3-70b', tier: 'free', priority: 5,
      note: '有免费额度，推理速度很快', site: 'cloud.cerebras.ai'
    },
    {
      pid: 'nvidia', name: 'NVIDIA NIM', kind: 'openai', baseUrl: 'https://integrate.api.nvidia.com/v1',
      model: 'meta/llama-3.3-70b-instruct', tier: 'free', priority: 5,
      note: 'NVIDIA 托管的开源模型，注册后有试用额度', site: 'build.nvidia.com'
    },
    {
      pid: 'github', name: 'GitHub Models', kind: 'openai', baseUrl: 'https://models.inference.ai.azure.com',
      model: 'gpt-4o-mini', tier: 'free', priority: 4,
      note: '用 GitHub PAT 当 Key，适合有 GitHub 账号的人先白嫖额度', site: 'github.com/marketplace/models'
    },
    {
      pid: 'azure', name: 'Azure OpenAI', kind: 'azure', baseUrl: 'https://YOUR-RESOURCE.openai.azure.com/openai/deployments/YOUR-DEPLOYMENT',
      model: 'gpt-4o-mini', tier: 'paid', priority: 7, apiVersion: '2024-10-21',
      note: '把 YOUR-RESOURCE / YOUR-DEPLOYMENT 换成自己的资源名和部署名；Key 填 Azure 的 api-key', site: 'portal.azure.com'
    },
    {
      pid: 'lmstudio', name: 'LM Studio（本地）', kind: 'openai', baseUrl: 'http://localhost:1234/v1',
      model: 'local-model', tier: 'free', priority: 1, noKey: true,
      note: '先在 LM Studio 里启动本地服务器；不需要 Key，完全离线', site: 'lmstudio.ai'
    },
    {
      pid: 'vllm', name: 'vLLM（本地）', kind: 'openai', baseUrl: 'http://localhost:8000/v1',
      model: 'Qwen/Qwen2.5-7B-Instruct', tier: 'free', priority: 1, noKey: true,
      note: '自己用 vLLM 起的 OpenAI 兼容服务，端口按实际改', site: 'docs.vllm.ai'
    },
    {
      pid: 'localai', name: 'LocalAI（本地）', kind: 'openai', baseUrl: 'http://localhost:8080/v1',
      model: 'gpt-4o-mini', tier: 'free', priority: 1, noKey: true,
      note: 'LocalAI 默认 8080 端口；模型名换成你本地加载的模型', site: 'localai.io'
    },
    {
      pid: 'custom', name: '自定义 OpenAI 兼容', kind: 'openai', baseUrl: '',
      model: '', tier: 'credit', note: '任何兼容 /chat/completions 的服务，包括中转站', site: ''
    }
  ];

  /* 国内常用：一键加入，Key 留空、默认停用，填好再打开 */
  const DOMESTIC_PIDS = ['ark', 'spark', 'zhipu', 'siliconflow', 'deepseek', 'moonshot', 'qwen', 'qianfan', 'hunyuan', 'minimax', 'yi', 'stepfun', 'baichuan', 'modelscope'];
  const domesticPresets = () => DOMESTIC_PIDS.map(pid => PRESETS.find(x => x.pid === pid)).filter(Boolean);

  const newProvider = (preset) => Object.assign({
    id: U.uid('pv'), name: '新模型', kind: 'openai', baseUrl: '', model: '',
    keys: '', keyIdx: 0, tier: 'credit', priority: 3, enabled: true,
    remaining: '', unit: '次', dailyLimit: 0, timeout: 90, dayKey: '', dayUsed: 0, used: 0, cooldownUntil: 0, lastOk: 0, lastErr: '', note: '', site: ''
  }, preset ? {
    name: preset.name, kind: preset.kind, baseUrl: preset.baseUrl, model: preset.model,
    tier: preset.tier, priority: preset.priority || 3, note: preset.note, site: preset.site, presetId: preset.pid,
    extraBody: preset.extraBody || null, extraHeaders: preset.extraHeaders || null,
    apiVersion: preset.apiVersion || '', noKey: !!preset.noKey
  } : {});

  const keyList = p => String(p.keys || '').split(/[\n,，;；]+/).map(s => s.trim()).filter(Boolean);
  const keyOf = p => {
    const arr = keyList(p);
    if (!arr.length) return '';
    return arr[(p.keyIdx || 0) % arr.length];
  };

  /* ---------- 路由 ---------- */
  const dayKey = () => {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  };
  const usedToday = (p) => {
    const k = dayKey();
    if (p.dayKey === k) return Number(p.dayUsed) || 0;
    const d = new Date(); d.setHours(0, 0, 0, 0);
    const t0 = d.getTime();
    const n = (DB.state.logs || []).filter(l => l.name === p.name && Number(l.t) >= t0).length;
    p.dayKey = k;
    p.dayUsed = n;
    return n;
  };
  const bumpUsed = (p) => {
    const k = dayKey();
    if (p.dayKey !== k) { p.dayKey = k; p.dayUsed = 0; }
    p.dayUsed = (Number(p.dayUsed) || 0) + 1;
    try { if (typeof DB !== 'undefined' && DB.saveSoon) DB.saveSoon(); } catch (_) { }
  };

  const route = () => {
    const now = Date.now();
    let list = (DB.state.providers || []).filter(p => p.enabled);
    list = list.filter(p => !(p.cooldownUntil && p.cooldownUntil > now));
    list = list.filter(p => !(p.dailyLimit > 0 && usedToday(p) >= Number(p.dailyLimit)));
    list = list.filter(p => !(p.remaining !== '' && p.remaining != null && Number(p.remaining) <= 0));
    list = list.filter(p => {
      if (keyList(p).length) return true;
      // 本地服务 / 无需 key 的自建服务允许空 key
      return /localhost|127\.0\.0\.1/.test(p.baseUrl || '') || p.noKey === true;
    });
    const w = { free: 0, credit: 1, paid: 2 };
    return list.sort((a, b) => {
      const ta = w[a.tier] ?? 3, tb = w[b.tier] ?? 3;
      if (ta !== tb) return ta - tb;
      const pa = Number(a.priority) || 5, pb = Number(b.priority) || 5;
      if (pa !== pb) return pa - pb;
      const ra = a.remaining === '' || a.remaining == null ? Infinity : Number(a.remaining);
      const rb = b.remaining === '' || b.remaining == null ? Infinity : Number(b.remaining);
      return rb - ra;
    });
  };

  /* 计划中的调用顺序：只按层级和优先级排，不看是否已填 Key，用于界面展示 */
  const plannedOrder = () => {
    const w = { free: 0, credit: 1, paid: 2 };
    return (DB.state.providers || []).filter(p => p.enabled).sort((a, b) => {
      const ta = w[a.tier] ?? 3, tb = w[b.tier] ?? 3;
      if (ta !== tb) return ta - tb;
      const pa = Number(a.priority) || 5, pb = Number(b.priority) || 5;
      if (pa !== pb) return pa - pb;
      const ra = a.remaining === '' || a.remaining == null ? Infinity : Number(a.remaining);
      const rb = b.remaining === '' || b.remaining == null ? Infinity : Number(b.remaining);
      return rb - ra;
    });
  };

  const summary = () => {
    const all = DB.state.providers || [];
    const usable = route();
    const now = Date.now();
    return {
      total: all.length,
      enabled: all.filter(p => p.enabled).length,
      usable: usable.length,
      cooling: all.filter(p => p.enabled && p.cooldownUntil > now).length,
      byTier: {
        free: usable.filter(p => p.tier === 'free').length,
        credit: usable.filter(p => p.tier === 'credit').length,
        paid: usable.filter(p => p.tier === 'paid').length
      }
    };
  };

  /* ---------- 调用 ---------- */
  const estTokens = (s) => Math.ceil(String(s || '').length / 1.7);

  const buildMessages = (opts) => {
    const msgs = [];
    if (opts.system) msgs.push({ role: 'system', content: opts.system });
    if (opts.messages) msgs.push(...opts.messages);
    if (opts.user) msgs.push({ role: 'user', content: opts.user });
    return msgs;
  };

  const doFetch = async (url, init, timeout = 60000) => {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeout);
    try {
      const res = await fetch(url, Object.assign({}, init, { signal: ctl.signal }));
      const raw = await res.text();
      let data = null;
      try { data = JSON.parse(raw); } catch (_) { }
      return { ok: res.ok, status: res.status, data, raw };
    } finally { clearTimeout(timer); }
  };

  const errText = (r) => {
    if (r.data && r.data.error) {
      const e = r.data.error;
      if (typeof e === 'string') return e;
      return e.message || e.msg || JSON.stringify(e).slice(0, 200);
    }
    if (r.data && (r.data.message || r.data.msg)) return r.data.message || r.data.msg;
    return (r.raw || '').slice(0, 200) || ('HTTP ' + r.status);
  };

  /* 统一算聊天地址和鉴权头：Azure 用 api-key + deployment 路径，其余走 Bearer。
     自定义 extraHeaders 只允许普通文本，避免把 Host/Content-Length 这类头写坏。 */
  const chatUrl = (p) => {
    const base = String(p.baseUrl || '').replace(/\/+$/, '');
    if (p.kind === 'azure') {
      const ver = encodeURIComponent(p.apiVersion || '2024-10-21');
      if (/\/chat\/completions/i.test(base)) return base + (base.indexOf('?') >= 0 ? '&' : '?') + 'api-version=' + ver;
      return base + '/chat/completions?api-version=' + ver;
    }
    return base + '/chat/completions';
  };
  const chatHeaders = (p, key) => {
    const h = { 'Content-Type': 'application/json' };
    if (key) {
      if (p.kind === 'azure') h['api-key'] = key;
      else h.Authorization = 'Bearer ' + key;
    }
    if (p.extraHeaders && typeof p.extraHeaders === 'object') {
      Object.keys(p.extraHeaders).forEach(k => {
        const v = p.extraHeaders[k];
        if (/^[A-Za-z0-9-]{1,64}$/.test(k) && v != null && String(v) !== '') h[k] = String(v);
      });
    }
    return h;
  };

  const callOne = async (p, opts) => {
    const key = keyOf(p);
    const model = (p.model || '').trim();
    if (!model) throw new Error('未填写模型名');
    bumpUsed(p);
    const timeout = opts.timeout || (Number(p.timeout) || 90) * 1000;
    const t0 = performance.now();
    let text = '', usage = null, r;

    if (p.kind === 'anthropic') {
      const url = finalUrl((p.baseUrl || '').replace(/\/+$/, '') + '/messages');
      r = await doFetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': key,
          'anthropic-version': '2023-06-01',
          'anthropic-dangerous-direct-browser-access': 'true'
        },
        body: JSON.stringify({
          model, max_tokens: opts.maxTokens || 2000, temperature: opts.temperature ?? 0.7,
          system: opts.system || undefined,
          messages: buildMessages(opts).filter(m => m.role !== 'system').map(m => ({ role: m.role, content: m.content }))
        })
      }, timeout);
      if (!r.ok) throw new Error(errText(r));
      if (!r.data || typeof r.data !== 'object') throw new Error('接口没有返回 JSON（HTTP ' + r.status + '）');
      text = (r.data.content || []).map(c => c.text || '').join('').trim();
      usage = r.data.usage;

    } else if (p.kind === 'gemini') {
      const base = (p.baseUrl || '').replace(/\/+$/, '');
      const url = finalUrl(`${base}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`);
      const sys = opts.system ? { system_instruction: { parts: [{ text: opts.system }] } } : {};
      const contents = buildMessages(opts).filter(m => m.role !== 'system')
        .map(m => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] }));
      r = await doFetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(Object.assign({
          contents,
          generationConfig: Object.assign({
            temperature: opts.temperature ?? 0.7,
            maxOutputTokens: opts.maxTokens || 2000
          }, opts.json ? { responseMimeType: 'application/json' } : {})
        }, sys))
      }, timeout);
      if (!r.ok) throw new Error(errText(r));
      if (!r.data || typeof r.data !== 'object') throw new Error('接口没有返回 JSON（HTTP ' + r.status + '）');
      const cand = (r.data.candidates || [])[0];
      text = cand ? ((cand.content && cand.content.parts) || []).map(x => x.text || '').join('').trim() : '';
      usage = r.data.usageMetadata;

    } else {
      const url = finalUrl(chatUrl(p));
      const headers = chatHeaders(p, key);
      const body = {
        model,
        messages: buildMessages(opts),
        temperature: opts.temperature ?? 0.7,
        max_tokens: opts.maxTokens || 2000,
        stream: false
      };
      if (opts.json) body.response_format = { type: 'json_object' };
      if (p.extraBody && typeof p.extraBody === 'object') Object.assign(body, p.extraBody);
      r = await doFetch(url, { method: 'POST', headers, body: JSON.stringify(body) }, timeout);
      if (!r.ok && opts.json && /response_format|json_object|unsupported/i.test(errText(r))) {
        delete body.response_format;
        r = await doFetch(url, { method: 'POST', headers, body: JSON.stringify(body) }, timeout);
      }
      if (!r.ok) throw new Error(errText(r));
      if (!r.data || typeof r.data !== 'object') throw new Error('接口没有返回 JSON（HTTP ' + r.status + '）');
      const ch = (r.data.choices || [])[0];
      text = ch ? (ch.message ? ch.message.content : ch.text) || '' : '';
      text = String(text).trim();
      usage = r.data.usage;
    }

    if (!text) throw new Error('返回内容为空');
    return { text, usage, ms: Math.round(performance.now() - t0) };
  };

  /* 一个 Key 失效时自动换下一个；网络抖动、429、5xx 再给一次机会。
     多 Key 成功一次就轮换，避免所有请求都压在同一个 Key 上。 */
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  const keyIssue = (msg) => /401|403|429|unauthorized|invalid.*key|api[ _-]?key|quota|额度|rate limit|频繁/i.test(msg);
  const transient = (msg) => /timeout|abort|超时|temporar|429|5\d\d|Failed to fetch|NetworkError|ERR_|fetch/i.test(msg);

  const callOneSmart = async (p, opts, fn = callOne) => {
    const n = Math.max(1, keyList(p).length);
    const capped = () => Number(p.dailyLimit) > 0 && usedToday(p) >= Number(p.dailyLimit);
    let last = null;
    for (let i = 0; i < n; i++) {
      if (capped()) throw new Error('今日已达上限');
      try {
        const r = await fn(p, opts);
        if (n > 1) p.keyIdx = ((p.keyIdx || 0) + 1) % n;
        return r;
      } catch (e) {
        last = e;
        const msg = String(e.message || e);
        /* Key 失效 / 限流：还有备用 Key 就换一个再试 */
        if (keyIssue(msg) && n > 1 && i < n - 1) {
          p.keyIdx = ((p.keyIdx || 0) + 1) % n;
          continue;
        }
        /* 网络抖动或服务端 5xx：同一个 Key 退避后再试一次 */
        if (transient(msg) && !capped()) {
          await sleep(450 + i * 250);
          try {
            const r = await fn(p, opts);
            if (n > 1) p.keyIdx = ((p.keyIdx || 0) + 1) % n;
            return r;
          } catch (e2) { last = e2; }
        }
        break;
      }
    }
    throw last || new Error('调用失败');
  };

  /* ---------- 看图：把图片直接塞进多模态请求 ---------- */
  const VISION_RE = /doubao|gpt-4|gpt-5|gemini|qwen.*vl|vl-max|glm-4v|vision|claude|internvl|minicpm-v/i;
  const canSee = (p) => VISION_RE.test(((p && p.model) || '') + ' ' + ((p && p.name) || ''));

  /* images: [{dataUrl:'data:image/jpeg;base64,...'}] */
  const callOneVision = async (p, opts) => {
    const key = keyOf(p);
    const model = (p.model || '').trim();
    if (!model) throw new Error('未填写模型名');
    bumpUsed(p);
    const images = (opts.images || []).map(im => typeof im === 'string' ? { dataUrl: im } : im);
    const parts = images.map(im => {
      const m = /^data:([^;]+);base64,(.*)$/.exec(im.dataUrl || '');
      return m ? { mime: m[1], b64: m[2] } : null;
    }).filter(Boolean);
    if (!parts.length) throw new Error('没有可用的图片');
    const timeout = opts.timeout || Math.max(120, Number(p.timeout) || 120) * 1000;
    const t0 = performance.now();
    let text = '', usage = null, r;

    const sysText = opts.system || '';
    const userText = opts.user || '';

    if (p.kind === 'anthropic') {
      const url = finalUrl((p.baseUrl || '').replace(/\/+$/, '') + '/messages');
      const content = parts.map(x => ({ type: 'image', source: { type: 'base64', media_type: x.mime, data: x.b64 } }));
      content.push({ type: 'text', text: userText });
      r = await doFetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json', 'x-api-key': key,
          'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true'
        },
        body: JSON.stringify({ model, max_tokens: opts.maxTokens || 2000, temperature: opts.temperature ?? 0.2, system: sysText || undefined, messages: [{ role: 'user', content }] })
      }, timeout);
      if (!r.ok) throw new Error(errText(r));
      if (!r.data || typeof r.data !== 'object') throw new Error('接口没有返回 JSON（HTTP ' + r.status + '）');
      text = (r.data.content || []).map(c => c.text || '').join('').trim();
      usage = r.data.usage;

    } else if (p.kind === 'gemini') {
      const base = (p.baseUrl || '').replace(/\/+$/, '');
      const url = finalUrl(`${base}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`);
      const gparts = parts.map(x => ({ inline_data: { mime_type: x.mime, data: x.b64 } }));
      gparts.push({ text: userText });
      r = await doFetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(Object.assign({
          contents: [{ role: 'user', parts: gparts }],
          generationConfig: Object.assign({ temperature: opts.temperature ?? 0.2, maxOutputTokens: opts.maxTokens || 2000 }, opts.json ? { responseMimeType: 'application/json' } : {})
        }, sysText ? { system_instruction: { parts: [{ text: sysText }] } } : {}))
      }, timeout);
      if (!r.ok) throw new Error(errText(r));
      if (!r.data || typeof r.data !== 'object') throw new Error('接口没有返回 JSON（HTTP ' + r.status + '）');
      const cand = (r.data.candidates || [])[0];
      text = cand ? ((cand.content && cand.content.parts) || []).map(x => x.text || '').join('').trim() : '';
      usage = r.data.usageMetadata;

    } else {
      const url = finalUrl(chatUrl(p));
      const headers = chatHeaders(p, key);
      const content = [{ type: 'text', text: userText }];
      parts.forEach(x => content.push({ type: 'image_url', image_url: { url: 'data:' + x.mime + ';base64,' + x.b64 } }));
      const body = {
        model,
        messages: [].concat(sysText ? [{ role: 'system', content: sysText }] : [], [{ role: 'user', content }]),
        temperature: opts.temperature ?? 0.2,
        max_tokens: opts.maxTokens || 2000,
        stream: false
      };
      if (opts.json) body.response_format = { type: 'json_object' };
      if (p.extraBody && typeof p.extraBody === 'object') Object.assign(body, p.extraBody);
      r = await doFetch(url, { method: 'POST', headers, body: JSON.stringify(body) }, timeout);
      if (!r.ok && opts.json && /response_format|json_object|unsupported/i.test(errText(r))) {
        delete body.response_format;
        r = await doFetch(url, { method: 'POST', headers, body: JSON.stringify(body) }, timeout);
      }
      if (!r.ok) throw new Error(errText(r));
      if (!r.data || typeof r.data !== 'object') throw new Error('接口没有返回 JSON（HTTP ' + r.status + '）');
      const ch = (r.data.choices || [])[0];
      text = ch ? (ch.message ? ch.message.content : ch.text) || '' : '';
      text = String(text).trim();
    }
    if (!text) throw new Error('返回内容为空');
    if (!usage && r && r.data) usage = r.data.usage || r.data.usageMetadata || null;
    return { text, usage, ms: Math.round(performance.now() - t0) };
  };

  /* 按 免费 → 已有额度 → 付费 的顺序挑一个能看图的模型 */
  const callVision = async (opts = {}) => {
    const list = route().filter(canSee);
    if (!list.length) {
      const e = new Error('当前没有可用的看图模型');
      e.code = 'NO_VISION';
      throw e;
    }
    const attempts = [];
    for (const p of list) {
      try {
        const r = await callOneSmart(p, opts, callOneVision);
        p.lastOk = Date.now(); p.cooldownUntil = 0; p.lastErr = ''; p.lastMs = r.ms;
        p.used = (p.used || 0) + 1;
        const u = r.usage || {};
        const tk = Number(u.total_tokens || u.totalTokenCount ||
          ((Number(u.prompt_tokens) || Number(u.input_tokens) || 0) + (Number(u.completion_tokens) || Number(u.output_tokens) || 0))) || 0;
        if (p.remaining !== '' && p.remaining != null) {
          const total = tk || estTokens(opts.user || '') + (opts.images || []).length * 800;
          /* 「元」只是给自己看的估值，不在每次调用时自动扣，免得越用越像真扣钱 */
          if (p.unit === 'tokens') p.remaining = Math.max(0, Number(p.remaining) - total);
          else if (p.unit === '次') p.remaining = Math.max(0, Number(p.remaining) - 1);
        }
        DB.addLog({ t: Date.now(), name: p.name, model: p.model, tier: p.tier, ok: true, ms: r.ms, msg: '识图成功' + (tk ? ` · ${tk} tokens` : ''), purpose: opts.purpose || '文件解析' });
        DB.saveSoon();
        return { ok: true, text: r.text, provider: p, usage: r.usage };
      } catch (e) {
        coolDown(p, e);
        attempts.push({ provider: p.name, msg: String(e.message || e) });
        DB.addLog({ t: Date.now(), name: p.name, model: p.model, tier: p.tier, ok: false, ms: 0, msg: String(e.message || e).slice(0, 120), purpose: opts.purpose || '文件解析' });
      }
    }
    const e = new Error('看图失败：' + attempts.map(a => a.provider + '（' + a.msg + '）').join('；'));
    e.code = 'VISION_FAILED';
    throw e;
  };

  const coolDown = (p, err) => {
    const msg = String(err.message || err);
    let sec = 60;
    if (/401|403|unauthorized|invalid.*key|api key/i.test(msg)) sec = 1800;
    else if (/429|rate limit|quota|额度|频繁/i.test(msg)) sec = 300;
    else if (/404|model.*not.*found|不存在/i.test(msg)) sec = 900;
    else if (/abort|timeout|超时/i.test(msg)) sec = 30;
    else if (/Failed to fetch|NetworkError|ERR_|跨域|CORS/i.test(msg)) sec = 60;
    p.cooldownUntil = Date.now() + sec * 1000;
    p.lastErr = msg.slice(0, 160);
  };

  /**
   * 统一调用：按 免费 → 已有额度 → 付费 的顺序自动降级
   * @returns {Promise<{ok:boolean, text:string, provider:object, attempts:Array}>}
   */
  const call = async (opts = {}) => {
    const list = route();
    if (!list.length) {
      const e = new Error('没有可用的模型');
      e.code = 'NO_PROVIDER';
      throw e;
    }
    const attempts = [];
    for (const p of list) {
      try {
        const r = await callOneSmart(p, opts);
        p.lastOk = Date.now(); p.cooldownUntil = 0; p.lastErr = ''; p.lastMs = r.ms;
        p.used = (p.used || 0) + 1;
        const usage = r.usage || {};
        const tk = Number(usage.total_tokens || usage.totalTokenCount ||
          ((Number(usage.prompt_tokens) || Number(usage.input_tokens) || 0) + (Number(usage.completion_tokens) || Number(usage.output_tokens) || 0))) || 0;
        if (p.remaining !== '' && p.remaining != null) {
          const est = p.unit === 'tokens'
            ? (tk || estTokens(JSON.stringify(buildMessages(opts))) + estTokens(r.text))
            : 1;
          if (p.unit === 'tokens') p.remaining = Math.max(0, Number(p.remaining) - est);
          else if (p.unit === '次') p.remaining = Math.max(0, Number(p.remaining) - 1);
        }
        DB.addLog({ t: Date.now(), name: p.name, model: p.model, tier: p.tier, ok: true, ms: r.ms, msg: '成功' + (tk ? ` · ${tk} tokens` : ''), purpose: opts.purpose || '' });
        DB.saveSoon();
        return { ok: true, text: r.text, provider: p, usage: r.usage, attempts };
      } catch (e) {
        coolDown(p, e);
        attempts.push({ provider: p.name, tier: p.tier, msg: String(e.message || e) });
        DB.addLog({ t: Date.now(), name: p.name, model: p.model, tier: p.tier, ok: false, ms: 0, msg: String(e.message || e).slice(0, 120), purpose: opts.purpose || '' });
        console.warn('[LLM] 失败，切换到下一个：', p.name, e.message);
      }
    }
    DB.saveSoon();
    let tail = '';
    const netFail = attempts.some(a => /Failed to fetch|NetworkError|ERR_|TypeError|fetch/i.test(a.msg));
    if (netFail && proxyOn()) tail = '；提示：请用「启动知行台（含AI）」打开，它会同时开启本机转发（' + proxyBase() + '），浏览器直连模型接口会被跨域拦住';
    const e = new Error('所有模型都调用失败：' + attempts.map(a => a.provider + '（' + a.msg + '）').join('；') + tail);
    e.code = 'ALL_FAILED';
    e.attempts = attempts;
    throw e;
  };

  const test = async (p) => {
    const backup = { c: p.cooldownUntil, e: p.lastErr };
    p.cooldownUntil = 0;
    let ok = false;
    try {
      const r = await callOneSmart(p, { system: '你是测试助手。', user: '只回复两个字：可用', maxTokens: 20, temperature: 0 });
      p.lastOk = Date.now(); p.lastErr = ''; p.cooldownUntil = 0; p.lastMs = r.ms;
      ok = true;
      DB.saveSoon();
      return { ok: true, text: r.text.slice(0, 40), ms: r.ms };
    } catch (e) {
      p.lastErr = String(e.message || e).slice(0, 160);
      DB.saveSoon();
      return { ok: false, msg: String(e.message || e) };
    } finally {
      if (!ok) p.cooldownUntil = backup.c;
    }
  };

  const statusOf = (p) => {
    if (!p.enabled) return { k: 'off', t: '已停用' };
    if (p.cooldownUntil > Date.now()) return { k: 'warn', t: '冷却中 ' + Math.ceil((p.cooldownUntil - Date.now()) / 1000) + 's' };
    if (!keyList(p).length && !/localhost|127\.0\.0\.1/.test(p.baseUrl || '') && !p.noKey) return { k: 'off', t: '未填 Key' };
    if (p.dailyLimit > 0 && usedToday(p) >= Number(p.dailyLimit)) return { k: 'warn', t: '今日已达上限' };
    if (p.remaining !== '' && p.remaining != null && Number(p.remaining) <= 0) return { k: 'off', t: '额度已用尽' };
    if (p.lastErr) return { k: 'err', t: '上次失败' };
    return { k: 'ok', t: '可调用' };
  };

  /* 首次使用的默认接入顺序：豆包 → 星火，都留了空 Key 等你填 */
  const defaultProviders = () => ['ark', 'spark'].map(pid => {
    const pr = PRESETS.find(x => x.pid === pid);
    return newProvider(pr);
  });

  return { TIERS, TIER_NAME, TIER_HINT, PROXY_DEFAULT, proxyOn, proxyBase, finalUrl, probeProxy, PRESETS, DOMESTIC_PIDS, domesticPresets, defaultProviders, newProvider, keyList, keyOf, route, plannedOrder, summary, call, test, statusOf, usedToday, estTokens, callOne, callVision, canSee };
})();

