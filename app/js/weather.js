/* ============ 天气：只为了提醒带伞、多穿一件 ============ */
const Weather = (() => {
  const KEY = 'zxt_weather_v1';
  const GEO = 'zxt_geo_v1';
  const TTL = 30 * 60 * 1000;
  const CODE = {
    0: ['☀️', '晴'], 1: ['🌤️', '晴间多云'], 2: ['⛅', '多云'], 3: ['☁️', '阴'],
    45: ['🌫️', '雾'], 48: ['🌫️', '雾凇'],
    51: ['🌦️', '小毛雨'], 53: ['🌦️', '毛毛雨'], 55: ['🌧️', '密毛雨'],
    56: ['🌧️', '冻毛雨'], 57: ['🌧️', '冻毛雨'],
    61: ['🌦️', '小雨'], 63: ['🌧️', '中雨'], 65: ['🌧️', '大雨'],
    66: ['🌧️', '冻雨'], 67: ['🌧️', '冻雨'],
    71: ['🌨️', '小雪'], 73: ['🌨️', '中雪'], 75: ['❄️', '大雪'], 77: ['🌨️', '米雪'],
    80: ['🌦️', '阵雨'], 81: ['🌧️', '强阵雨'], 82: ['⛈️', '暴雨'],
    85: ['🌨️', '阵雪'], 86: ['❄️', '强阵雪'],
    95: ['⛈️', '雷阵雨'], 96: ['⛈️', '雷雨冰雹'], 99: ['⛈️', '强雷雨冰雹']
  };
  let cache = null;
  let loading = false;

  const read = (k) => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (_) { return null; } };
  const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) { } };
  const base = () => (typeof LLM !== 'undefined' && LLM.proxyBase) ? LLM.proxyBase() : 'http://127.0.0.1:8787';

  const getJSON = async (url) => {
    const isDesk = !!window.ZXT_DESKTOP;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 12000);
    try {
      /* 先直连：open-meteo 允许跨域，桌面版里也最快 */
      try {
        const r = await fetch(url, { signal: ctl.signal, headers: { Accept: 'application/json' } });
        if (r.ok) return await r.json();
      } catch (_) { }
      if (isDesk) {
        const r2 = await fetch(base() + '/fetch?url=' + encodeURIComponent(url), { signal: ctl.signal, headers: { Accept: 'application/json' } });
        if (r2.ok) return await r2.json();
      }
      throw new Error('天气接口没响应');
    } finally { clearTimeout(timer); }
  };

  const geoOf = async (city) => {
    const c = read(GEO) || {};
    const hit = c[city];
    if (hit && Date.now() - hit.t < 30 * 86400000) return hit;
    const j = await getJSON('https://geocoding-api.open-meteo.com/v1/search?name=' + encodeURIComponent(city) + '&count=1&language=zh&format=json');
    const r = (j.results || [])[0];
    if (!r) throw new Error('没找到这个城市');
    const out = { t: Date.now(), lat: r.latitude, lon: r.longitude, name: r.name || city };
    c[city] = out; write(GEO, c);
    return out;
  };

  const fetchNow = async () => {
    const city = ((DB.state.settings || {}).city || '福州').trim() || '福州';
    const g = await geoOf(city);
    const url = 'https://api.open-meteo.com/v1/forecast?latitude=' + g.lat + '&longitude=' + g.lon +
      '&current=temperature_2m,weather_code&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max' +
      '&timezone=Asia%2FShanghai&forecast_days=3';
    const j = await getJSON(url);
    const cur = (j.current || {});
    const d = (j.daily || {});
    const days = (d.time || []).map((t, i) => ({
      date: t,
      code: Number((d.weather_code || [])[i]),
      max: Math.round(Number((d.temperature_2m_max || [])[i])),
      min: Math.round(Number((d.temperature_2m_min || [])[i])),
      rain: Number((d.precipitation_probability_max || [])[i]) || 0
    })).filter(x => isFinite(x.max) && isFinite(x.min));
    const out = {
      at: Date.now(),
      city: g.name,
      temp: Math.round(Number(cur.temperature_2m)),
      code: Number(cur.weather_code),
      max: Math.round(Number((d.temperature_2m_max || [])[0])),
      min: Math.round(Number((d.temperature_2m_min || [])[0])),
      rain: Number((d.precipitation_probability_max || [])[0]) || 0,
      days
    };
    if (!isFinite(out.temp)) throw new Error('天气数据不完整');
    cache = out; write(KEY, out);
    return out;
  };

  const wearOf = (temp) => temp <= 3 ? '羽绒服' : temp <= 10 ? '厚外套' : temp <= 16 ? '外套' : temp <= 22 ? '薄外套' : temp <= 28 ? '长袖/短袖' : '短袖 + 防晒';

  const render = () => {
    const el = document.getElementById('wxChip');
    if (!el) return;
    const w = cache;
    if (!w) { el.innerHTML = ''; return; }
    const [ico, txt] = CODE[w.code] || ['🌡️', '天气'];
    const wear = wearOf(w.temp);
    const diff = (w.max - w.min) >= 8 ? ' · 早晚温差大' : '';
    const rain = w.rain >= 40 ? ` · 降水 ${w.rain}% 记得带伞` : (w.rain >= 20 ? ` · 降水 ${w.rain}%` : '');
    el.innerHTML = `<span>${ico} ${U.esc(w.city)} ${w.temp}° ${txt}</span><em>${w.min}~${w.max}° · ${wear}${rain}${diff}</em>`;
    el.title = `${w.city}今天 ${w.min}~${w.max}°，现在 ${w.temp}°，建议${wear}${rain ? '，可能下雨' : ''}${diff ? '，早晚温差大' : ''}。点一下看未来三天`;
    el.onclick = () => { openDetail(); };
  };

  const ensure = async (force) => {
    cache = cache || read(KEY);
    if (!force && cache && Date.now() - Number(cache.at || 0) < TTL) { render(); return; }
    if (loading) return;
    loading = true;
    try { await fetchNow(); render(); }
    catch (_) { render(); }
    finally { loading = false; }
  };

  const openDetail = async () => {
    let w = cache || read(KEY);
    if (!w) {
      try { w = await fetchNow(); } catch (_) { U.toast('天气暂时取不到', 'warn'); return; }
    }
    const days = Array.isArray(w.days) && w.days.length ? w.days : [{ date: U.todayISO(), code: w.code, max: w.max, min: w.min, rain: w.rain }];
    const names = ['今天', '明天', '后天'];
    const rows = days.slice(0, 3).map((d, i) => {
      const [ico, txt] = CODE[d.code] || ['🌡️', '天气'];
      const wear = wearOf(Math.round((Number(d.max) + Number(d.min)) / 2));
      const rain = d.rain >= 40 ? ` · 降水 ${d.rain}% 带伞` : d.rain >= 20 ? ` · 降水 ${d.rain}%` : '';
      return `<div style="display:flex;align-items:center;gap:12px;padding:11px 0;border-bottom:1px solid var(--line)">
        <div style="width:46px"><b style="font-size:13px">${names[i]}</b><div class="small muted">${U.fmtShort(d.date)}</div></div>
        <div style="font-size:22px;width:34px;text-align:center">${ico}</div>
        <div style="flex:1"><b>${txt}</b><div class="small muted">${wear}${rain}</div></div>
        <div style="text-align:right"><b style="font-size:17px">${d.max}°</b><div class="small muted">${d.min}°</div></div>
      </div>`;
    }).join('');
    U.modal({
      title: '天气 · ' + (w.city || '本地'),
      body: `<div class="small muted" style="margin:-4px 0 6px">现在 ${w.temp}°，${(CODE[w.code] || ['', '天气'])[1]}。未来三天按这个安排穿衣和带伞。</div>${rows}
        <p class="small muted" style="margin:10px 0 0">点右上角 × 关掉；数据来自 open-meteo，半小时更新一次。</p>`,
      footer: `<button class="btn" id="wxAgain">刷新</button><button class="btn btn-primary" data-modal-close>关掉</button>`,
      onMount(el, close) {
        const b = el.querySelector('#wxAgain');
        if (b) b.onclick = async () => {
          close();
          await refresh();
          setTimeout(() => openDetail(), 280);
        };
      }
    });
  };

  const refresh = async () => {
    const el = document.getElementById('wxChip');
    if (el) el.innerHTML = '<span>🌡️ 正在看天气…</span>';
    try { await fetchNow(); render(); U.toast('天气已更新', 'ok'); }
    catch (e) { render(); U.toast('天气暂时取不到（没网或被拦了）', 'warn'); }
  };

  return { ensure, refresh, render, openDetail };
})();