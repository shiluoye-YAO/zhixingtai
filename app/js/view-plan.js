/* ============ 自动排期 ============ */
const ViewPlan = {
  _ai: '',

  render() {
    const s = DB.state.settings;
    const today = U.todayISO();
    const meta = DB.state.planMeta;
    const evs = DB.autoEvents(today);
    const short = Engine.shortfall();
    const ar = Planner.avoidRules ? Planner.avoidRules() : { notes: [] };
    const noEst = DB.state.tasks.filter(t => t.status !== 'done' && !(Number(t.est) > 0));
    this._short = short;

    const byDate = {};
    evs.forEach(e => { (byDate[e.date] = byDate[e.date] || []).push(e); });
    const dates = Object.keys(byDate).sort();

    const dayBlocks = dates.map(d => {
      const list = byDate[d].slice().sort((a, b) => a.start.localeCompare(b.start));
      const mins = list.reduce((s2, e) => s2 + (U.toMin(e.end) - U.toMin(e.start)), 0);
      const fixed = DB.eventsOn(d).filter(x => !x.ev.auto).length;
      const dayCap = (U.weekday(d) === 0 || U.weekday(d) === 6) ? (Number(s.weekendMax) || s.dailyStudyMax) : s.dailyStudyMax;
      const pct = Math.min(100, Math.round(mins / (dayCap || 240) * 100));
      const rows = list.map(e => `<tr>
        <td class="time">${e.start}–${e.end}</td>
        <td>${U.esc(e.title)}</td>
        <td><span class="tag accent">${U.esc((e.auto && e.auto.course) || '通用')}</span></td>
        <td class="time">${U.fmtDur(U.toMin(e.end) - U.toMin(e.start))}</td>
      </tr>`).join('');
      return `<tbody>
        <tr class="day-head">
          <td colspan="4" style="background:var(--panel-2);padding:8px 10px;font-size:12.5px;border-radius:8px 8px 0 0">
            <b>${U.fmtCN(d)}</b>
            <span class="small muted">　已排 ${U.fmtDur(mins)} / 上限 ${U.fmtDur(dayCap)}　·　固定安排 ${fixed} 项</span>
            <span style="float:right;width:80px;display:inline-block;vertical-align:middle" class="progress"><i style="width:${pct}%"></i></span>
          </td>
        </tr>
        ${rows}
      </tbody>`;
    }).join('');

    const shortHtml = short.length ? `<div class="card card-pad" style="border-left:3px solid var(--warn)">
      <div class="card-head" style="margin-bottom:8px"><h3 style="color:var(--warn)">⚠ 有 ${short.length} 项任务在 ${s.planHorizon} 天内放不下</h3></div>
      <div class="small" style="line-height:1.9;color:var(--text-2)">
        ${short.slice(0, 6).map(x => `「${U.esc(x.task.title)}」还差 ${U.fmtDur(x.gap)}${x.task.due ? '（' + U.fmtShort(x.task.due) + ' 截止）' : ''}`).join('<br>')}
        ${short.length > 6 ? '<br>…' : ''}
        <div class="mt8 muted">可以把任务拆小、延长可用时段，或把截止日期往后放。</div>
        <div class="row mt8" style="gap:8px;flex-wrap:wrap">
          <button class="btn btn-sm" data-act="plan.extend" title="每天把结束时间往后推 1 小时，重新排">每天多给 1 小时</button>
          <button class="btn btn-sm" data-act="plan.toTomorrow" title="把放不下的任务整体顺延 3 天">截止往后顺延 3 天</button>
        </div>
      </div>
    </div>` : '';

    return `
    <div class="card card-pad" style="border-left:3px solid ${s.autoPlan ? 'var(--accent)' : 'var(--line)'}">
      <div class="row-between" style="flex-wrap:wrap;gap:14px">
        <div>
          <div class="row" style="gap:10px">
            <h3 style="font-size:16px">自动跟随调整</h3>
            <label class="switch" title="自动跟随调整"><input type="checkbox" data-act="plan.toggle" ${s.autoPlan ? 'checked' : ''}><i></i></label>
            <span class="tag ${s.autoPlan ? 'ok' : ''}">${s.autoPlan ? '已开启' : '已暂停'}</span>
          </div>
          <div class="small muted mt8" style="line-height:1.7">
            开启后：你每加一个任务、改一个截止、加一场会议，系统都会立刻重算整张日程表，把自动安排挪到最合适的位置。<br>
            ${meta ? `上次调整：${new Date(meta.at).toLocaleString('zh-CN', { hour12: false }).replace(/\//g, '-')}　共 ${meta.blocks} 段 · ${U.fmtDur(meta.totalMin)}${meta.conflicts ? '　· ' + meta.conflicts + ' 处冲突' : ''}` : '还没有排过。'}
          </div>
        </div>
        <div class="row" style="gap:8px">
          <button class="btn" data-act="plan.clear">清空自动安排</button>
          <button class="btn" data-act="plan.preview" title="先看一版排期，确认后再应用">预览排期</button>
          <button class="btn btn-primary" data-act="plan.now">立即重排</button>
        </div>
      </div>
    </div>

    <div class="card card-pad mt16" style="border-left:3px solid var(--warn);display:${noEst.length ? 'block' : 'none'}">
      <div class="card-head" style="margin-bottom:6px"><h3 style="color:var(--warn)">⚠ 还有 ${noEst.length} 个任务没填预计时长</h3></div>
      <div class="small" style="line-height:1.8;color:var(--text-2)">
        这些任务现在不会进入自动排期。补一个大概时长，或者让系统按你同类任务的历史平均先补上，之后随时能改。
        <div class="row mt8" style="gap:8px;flex-wrap:wrap">
          <button class="btn btn-sm btn-primary" data-act="plan.fillEst">按历史平均补齐</button>
          <button class="btn btn-sm" data-act="nav.goto" data-view="study">去任务页手动填</button>
        </div>
      </div>
    </div>

    <div class="grid g2 mt16" style="grid-template-columns:320px 1fr;align-items:start">
      <div style="display:flex;flex-direction:column;gap:16px">
      <div class="card card-pad">
        <div class="card-head"><h3>排期规则</h3><span class="hint">改了自动生效</span></div>
        <div class="field-row">
          <label class="field"><span>每天开始</span><input type="time" id="pStart" value="${s.dayStart}"></label>
          <label class="field"><span>每天结束</span><input type="time" id="pEnd" value="${s.dayEnd}"></label>
        </div>
        <div class="field-row">
          <label class="field"><span>周末开始</span><input type="time" id="pWStart" value="${s.weekendStart || s.dayStart}"></label>
          <label class="field"><span>周末结束</span><input type="time" id="pWEnd" value="${s.weekendEnd || s.dayEnd}"></label>
        </div>
        <div class="field-row">
          <label class="field"><span>工作日每日上限（分钟）</span><input type="number" id="pMax" step="15" value="${s.dailyStudyMax}"></label>
          <label class="field"><span>周末每日上限（分钟）</span><input type="number" id="pWMax" step="15" value="${s.weekendMax || s.dailyStudyMax}"></label>
        </div>
        <div class="field-row">
          <label class="field"><span>往后排几天</span><input type="number" id="pHorizon" step="1" min="1" max="60" value="${s.planHorizon}"></label>
        </div>
        <div class="field-row">
          <label class="field"><span>单块最长（分钟）</span><input type="number" id="pChunk" step="5" value="${s.maxChunk}"></label>
          <label class="field"><span>单块最短（分钟）</span><input type="number" id="pMin" step="5" value="${s.minChunk}"></label>
        </div>
        <div class="field-row">
          <label class="field"><span>块间休息（分钟）</span><input type="number" id="pBreak" step="5" value="${s.breakMin}"></label>
          <label class="field"><span>时长放大系数</span><input type="number" id="pBuf" step="0.1" min="1" max="2" value="${s.buffer}"></label>
          <label class="checkline" style="display:flex;gap:8px;align-items:flex-start;margin:2px 0 10px;font-size:12.5px;line-height:1.7;color:var(--text-2)">
            <input type="checkbox" id="pAutoCal" ${s.autoCalib ? 'checked' : ''} style="margin-top:3px">
            <span>按历史用时自动校准倍率（至少 2 个计时完成的任务；样本不够时仍用上面的系数）</span>
          </label>
        </div>
        <label class="check" style="margin-bottom:12px">
          <input type="checkbox" id="pWeekend" ${s.weekendStudy ? 'checked' : ''}><span>周末也安排</span></label>
            <label class="check" style="margin-bottom:6px">
            <input type="checkbox" id="pMeal" ${s.mealOn !== false ? 'checked' : ''}><span>留出饭点（时间可在下面改）</span></label>
        <label class="check" style="margin-bottom:6px">
          <input type="checkbox" id="pStep" ${s.stepPlan !== false ? 'checked' : ''}><span>任务有步骤时，按步骤分段排（先做第一步，再做下一步）</span></label>
        <div class="field-row" style="margin-bottom:0">
          <label class="field"><span>午饭开始</span><input type="time" id="pMealS" value="${s.mealStart || '11:40'}"></label>
          <label class="field"><span>午饭结束</span><input type="time" id="pMealE" value="${s.mealEnd || '12:40'}"></label>
        </div>
        <div class="field-row">
          <label class="field"><span>晚饭开始</span><input type="time" id="pDinnerS" value="${s.dinnerStart || '17:40'}"></label>
          <label class="field"><span>晚饭结束</span><input type="time" id="pDinnerE" value="${s.dinnerEnd || '18:40'}"></label>
        </div>
        <label class="check" style="margin:0 0 10px">
          <input type="checkbox" id="pRemind" ${s.remindOn ? 'checked' : ''}><span>日程到点提醒我（提示音 + 系统通知）</span></label>
        <label class="field" style="margin:0 0 12px"><span>提前几分钟提醒（0 ＝ 准点）</span>
          <input type="number" id="pLead" step="5" min="0" max="60" value="${s.remindLead}"></label>
        <div class="small muted" style="line-height:1.8;border-top:1px solid var(--line);padding-top:10px">
          排序规则：先排截止日期近的，再按优先级；同一层里时长大的任务先占整块。<br>
          已避开：日历里的课程会议 + 「我的档案」里填的固定占用时段。<br>
          ${ar.notes.length ? `档案里的「不喜欢」已生效：${ar.notes.join('；')}。` : '「我的档案 → 不喜欢」里写「周末留半天」或「连续不超过 2 小时」，也会直接用在自动排期里。'}
        </div>
      </div>
      ${this.sideStats()}
      </div>

      <div style="display:flex;flex-direction:column;gap:16px">
        ${shortHtml}
        ${evs.length ? `<div class="card card-pad">
          <div class="card-head"><h3>当前排期 <span class="hint">${evs.length} 段自动安排 · 共 ${U.fmtDur(evs.reduce((a, e) => a + (U.toMin(e.end) - U.toMin(e.start)), 0))}</span></h3>
            <span class="small muted">未来 ${s.planHorizon} 天</span></div>
          <div style="overflow:auto">
            <table class="plan-table" style="width:100%;border-collapse:collapse">
              <thead><tr><th>时间</th><th>安排内容</th><th>课程</th><th>时长</th></tr></thead>
              ${dayBlocks}
            </table>
          </div>
        </div>` : `<div class="card card-pad"><div class="empty">
            <b>还没有自动排出的自动安排</b>
            去「任务」页添加几个带预计时长的任务，系统会立刻把它们排进空档
          </div></div>`}

        <div class="card card-pad">
          <div class="card-head">
            <h3>让模型再给一版建议 <span class="hint">可选</span></h3>
            <button class="btn btn-sm" data-act="plan.ai">生成</button>
            ${this._ai ? `<button class="btn btn-sm btn-primary" data-act="plan.aiApply" title="把上面这版建议里带时间的条目直接写成日程">按这版排进日程</button>` : ''}
          </div>
          <div id="planAi" style="font-size:13px;line-height:1.85;color:var(--text-2);white-space:pre-wrap">${U.esc(this._ai || '会用你的档案、任务和已有安排，给出一份文字版周节奏参考，不会覆盖上面的自动排期。')}</div>
        </div>

        ${this.tplCard()}

        <div class="card card-pad">
          <div class="card-head">
            <h3>借道对话 <span class="hint">不填 API Key 也能用 AI</span></h3>
            <button class="btn btn-sm" data-act="plan.copyPrompt">复制给 AI</button>
          </div>
          <div class="small" style="color:var(--text-2);line-height:1.8">
            把你的任务、档案和空闲时间打包成一段话，复制后贴到豆包/任意对话窗口，让它按固定格式排出时间表；再把它的回复整段粘到下框，点「解析成日程」就能直接变成日程。
          </div>
          <textarea id="planPaste" rows="5" placeholder="把 AI 回复整段粘在这里，例如：&#10;12-11 09:00-10:00 背诵 Unit 5 单词&#10;12-11 10:10-11:10 二叉树习题" style="margin-top:10px;font-size:12.5px">${U.esc(this._paste || '')}</textarea>
          <div class="row mt8">
            <button class="btn btn-sm btn-primary" data-act="plan.parsePaste">解析成日程</button>
            <span class="small muted wrap">认 12-11 / 12月11日 / 周五 这类写法，时间要带 09:00-10:00；解析出的块按普通日程写入，不会被「清空自动安排」删掉</span>
          </div>
        </div>
      </div>
    </div>`;
  },

  /* 融合 tududi / Open Sunsama 的「先起草、再应用」：
     预览只调用纯排期算法，不写数据；用户点应用后才真正重排，并给一次撤销。 */
  preview() {
    let plan;
    try {
      plan = Planner.generatePlan({ settings: DB.state.settings });
    } catch (e) {
      U.toast('排期预览失败，请检查任务时长和可用时段', 'err');
      return;
    }
    const byDate = {};
    (plan.items || []).forEach(it => { (byDate[it.date] = byDate[it.date] || []).push(it); });
    const dates = Object.keys(byDate).sort();
    const dayHtml = dates.length ? dates.map(d => {
      const rows = byDate[d].sort((a, b) => String(a.start).localeCompare(String(b.start)));
      const mins = rows.reduce((n, x) => n + Math.max(0, U.toMin(x.end) - U.toMin(x.start)), 0);
      return `<div class="pp-day">
        <div class="pp-day-h"><b>${U.fmtCN(d)}</b><span>${rows.length} 段 · ${U.fmtDur(mins)}</span></div>
        <div class="pp-rows">${rows.map(x => `<div class="pp-row">
          <span class="pp-time">${U.esc(x.start)}–${U.esc(x.end)}</span>
          <span class="pp-title">${U.esc(x.title)}${x.course ? ` <em>${U.esc(x.course)}</em>` : ''}</span>
          <span class="pp-min">${U.fmtDur(U.toMin(x.end) - U.toMin(x.start))}</span>
        </div>`).join('')}</div>
      </div>`;
    }).join('') : `<div class="empty" style="padding:18px"><b>这版没有可排的块</b>先给任务填预计时长，或把可用时段放宽一点</div>`;
    const un = plan.unscheduled || [], cf = plan.conflicts || [];
    const warn = (un.length || cf.length) ? `<div class="pp-warn">
      ${un.length ? `<div><b>${un.length} 个任务放不下</b><span>${un.slice(0, 4).map(x => U.esc(x.title)).join('、')}${un.length > 4 ? ' 等' : ''}，可以拆小或放宽时段。</span></div>` : ''}
      ${cf.length ? `<div><b>${cf.length} 处可能撞车</b><span>应用后可以去日历里手动挪一下。</span></div>` : ''}
    </div>` : '';
    const current = DB.autoEvents(U.todayISO()).length;
    U.modal({
      title: '先看看这一版排期',
      wide: true,
      body: `<div class="pp-sum">
        <div><b>${plan.items.length}</b><span>将排入的段数</span></div>
        <div><b>${U.fmtDur(plan.totalMin || 0)}</b><span>总投入</span></div>
        <div><b>${un.length}</b><span>放不下</span></div>
        <div><b>${cf.length}</b><span>可能撞车</span></div>
      </div>
      <p class="small muted pp-note">这是预览，还没写进日历。当前已有 ${current} 段自动安排；点「应用这版」后才会替换，应用完可以撤销。</p>
      ${warn}
      <div class="pp-days">${dayHtml}</div>`,
      footer: `<button class="btn" data-modal-close>先不应用</button><button class="btn btn-primary" id="planApply">应用这版</button>`,
      onMount(el, close) {
        const btn = U.$('#planApply', el);
        if (btn) btn.onclick = () => {
          const before = DB.snapshot();
          close();
          const r = Engine.replan({ manual: true });
          App.render();
          if (!r) { U.toast('应用失败，请检查任务与时间设置', 'err'); return; }
          const msg = `已应用新排期：${r.plan.items.length} 段 · ${U.fmtDur(r.plan.totalMin || 0)}`;
          if (typeof Dock !== 'undefined' && Dock.notifyUndo) Dock.notifyUndo(before, msg, '排期');
          else U.toast(msg, 'ok');
        };
      }
    });
  },

  /* 每周固定安排：像课表一样先定死，再一键铺到日历 */
  tplCard() {
    const tpl = (DB.state.settings.weekTpl || []).slice().sort((a, b) => (a.day - b.day) || U.toMin(a.start) - U.toMin(b.start));
    const WD = ['一', '二', '三', '四', '五', '六', '日'];
    const rows = tpl.length ? tpl.map(t => `<div class="tpl-row">
        <span class="tpl-d">周${WD[(Number(t.day) || 1) - 1]}</span>
        <b>${U.esc(t.title)}</b>
        <span class="tpl-t">${U.esc(t.start)}–${U.esc(t.end)}</span>
        <button class="icon-btn" data-act="plan.tplDel" data-id="${t.id}" title="删掉这条" aria-label="删掉这条">✕</button>
      </div>`).join('')
      : `<div class="empty" style="padding:16px"><b>还没有固定安排</b>把每周必做的事（早读、健身、例会）定下来，一键就能铺进日历</div>`;
    return `<div class="card card-pad">
      <div class="card-head">
        <h3>每周固定安排 <span class="hint">定一次，每周照着排</span></h3>
        <button class="btn btn-sm" data-act="plan.tplAdd">＋ 加一条</button>
      </div>
      <div class="tpl-list">${rows}</div>
      ${tpl.length ? `<div class="row mt12" style="gap:8px">
        <button class="btn btn-sm btn-primary" data-act="plan.tplApply" data-weeks="1">铺到这一周</button>
        <button class="btn btn-sm" data-act="plan.tplApply" data-weeks="4">连铺 4 周</button>
        <span class="small muted">已有的同名同时段会跳过，不重复建</span>
      </div>` : ''}
    </div>`;
  },

  mount() {
    const ids = ['pStart', 'pEnd', 'pWStart', 'pWEnd', 'pMax', 'pWMax', 'pHorizon', 'pChunk', 'pMin', 'pBreak', 'pBuf', 'pAutoCal', 'pWeekend', 'pMeal', 'pStep', 'pMealS', 'pMealE', 'pDinnerS', 'pDinnerE', 'pRemind', 'pLead'];
    ids.forEach(id => {
      const el = U.$('#' + id);
      if (!el) return;
      el.onchange = () => {
        Object.assign(DB.state.settings, ViewPlan.readForm());
        DB.commit();
        Engine.replan({ manual: true, quiet: true });
        if (typeof Remind !== 'undefined') Remind.renderBtn();
        App.render();
        U.toast(/^p(Remind|Lead)$/.test(id) ? '提醒设置已保存' : '规则已更新，已重新排期', 'ok');
      };
    });
  },

  sideStats() {
    const s = DB.state.settings;
    const t = U.todayISO();
    const end = U.addDays(t, 6);
    let capacity = 0;
    const days = [];
    for (let i = 0; i < 7; i++) {
      const d = U.addDays(t, i);
      const wd = U.weekday(d);
      const off = !s.weekendStudy && (wd === 0 || wd === 6);
      const cap = off ? 0 : Planner.freeSlots(d, s).reduce((a, [x, y]) => a + (y - x), 0);
      const pl = DB.autoEvents(d).filter(e => e.date === d).reduce((a, e) => a + (U.toMin(e.end) - U.toMin(e.start)), 0);
      /* freeSlots 已经把自动块当占用扣掉了；总可用 = 剩余空档 + 已排自动块，
         否则「已排 / 空档」会把同一段时间算两遍，看起来永远排不下。 */
      capacity += cap + pl;
      days.push({ d, cap, pl, off });
    }
    const auto = DB.autoEvents(t).filter(e => e.date <= end);
    const planned = auto.reduce((a, e) => a + (U.toMin(e.end) - U.toMin(e.start)), 0);
    const open = DB.state.tasks.filter(x => x.status !== 'done');
    const need = open.reduce((a, x) => a + Math.max(0, (Number(x.est) || 0) - (Number(x.spent) || 0)), 0);
    const pct = capacity ? Math.min(100, Math.round(planned / capacity * 100)) : 0;
    return `<div class="card card-pad">
      <div class="card-head"><h3>未来 7 天</h3><span class="hint">空档 vs 任务</span></div>
      <div class="row-between small"><span class="muted">可支配空档</span><b>${U.fmtDur(capacity)}</b></div>
      <div class="row-between small mt8"><span class="muted">已排</span><b>${U.fmtDur(planned)}</b></div>
      <div class="progress mt8"><i style="width:${pct}%"></i></div>
      <div class="row-between small mt12" style="border-top:1px solid var(--line);padding-top:10px">
        <span class="muted">未完成任务</span><b>${open.length} 个 · ${U.fmtDur(need)}</b></div>
      <div class="small muted mt8" style="line-height:1.7">
        ${capacity >= need ? '空档够用，任务能全部排进去。' : `空档比任务少 ${U.fmtDur(need - capacity)}，需要延长时段或减少任务。`}
      </div>
      <div class="plan-week mt12">
        ${days.map(x => {
          const total = x.cap + x.pl;
          const pct2 = total ? Math.min(100, Math.round(x.pl / total * 100)) : 0;
          return `<div class="pw-row" title="${U.fmtCN(x.d)}：已排 ${U.fmtDur(x.pl)} / 总可用 ${U.fmtDur(total)}，还剩 ${U.fmtDur(x.cap)}">
            <span class="pw-d">${U.WD[U.weekday(x.d)]} <i>${x.d.slice(5).replace('-', '/')}</i></span>
            <span class="pw-bar"><i style="width:${pct2}%"></i></span>
            <span class="pw-n">${x.off ? '休息' : U.fmtDur(x.pl) + ' / ' + U.fmtDur(total)}</span>
          </div>`;
        }).join('')}
      </div>
    </div>`;
  },

  readForm() {
    const g = id => U.$('#' + id);
    const num = (id, d, lo, hi) => {
      const v = g(id) ? Number(g(id).value) : d;
      if (!isFinite(v)) return d;
      return Math.min(hi, Math.max(lo, v));
    };
    const chunk = num('pChunk', 60, 15, 240);
    const minChunk = Math.min(chunk, num('pMin', 25, 5, 120));
    const ds = g('pStart') ? g('pStart').value || '08:00' : '08:00';
    let de = g('pEnd') ? g('pEnd').value || '22:30' : '22:30';
    if (U.toMin(de) <= U.toMin(ds)) de = U.toTime(Math.min(23 * 60 + 59, U.toMin(ds) + 60));
    const ws = g('pWStart') ? g('pWStart').value || '09:00' : '09:00';
    let we = g('pWEnd') ? g('pWEnd').value || '22:30' : '22:30';
    if (U.toMin(we) <= U.toMin(ws)) we = U.toTime(Math.min(23 * 60 + 59, U.toMin(ws) + 60));
    const win = (a, b, da, db) => {
      let x = g(a) ? U.toMin(g(a).value) : U.toMin(da);
      let y = g(b) ? U.toMin(g(b).value) : U.toMin(db);
      if (x == null || !isFinite(x)) x = U.toMin(da);
      if (y == null || !isFinite(y)) y = U.toMin(db);
      x = Math.min(23 * 60 + 59, Math.max(0, x));
      y = Math.min(23 * 60 + 59, Math.max(0, y));
      if (y <= x) { y = Math.min(23 * 60 + 59, x + 60); if (y <= x) x = Math.max(0, y - 60); }
      return { s: U.toTime(x), e: U.toTime(y) };
    };
    const lunch = win('pMealS', 'pMealE', '11:40', '12:40');
    const dinner = win('pDinnerS', 'pDinnerE', '17:40', '18:40');
    return {
      dayStart: ds,
      dayEnd: de,
      dailyStudyMax: num('pMax', 240, 30, 960),
      weekendStart: ws,
      weekendEnd: we,
      weekendMax: num('pWMax', 240, 30, 960),
      planHorizon: Math.round(num('pHorizon', 14, 1, 60)),
      maxChunk: chunk,
      minChunk: minChunk,
      breakMin: Math.round(num('pBreak', 10, 0, 60)),
      buffer: num('pBuf', 1, 1, 2),
      autoCalib: g('pAutoCal') ? g('pAutoCal').checked : false,
      weekendStudy: g('pWeekend') ? g('pWeekend').checked : true,
      mealOn: g('pMeal') ? g('pMeal').checked : true,
      stepPlan: g('pStep') ? g('pStep').checked : true,
      mealStart: lunch.s, mealEnd: lunch.e,
      dinnerStart: dinner.s, dinnerEnd: dinner.e,
      remindOn: g('pRemind') ? g('pRemind').checked : true,
      remindLead: (() => {
        const v = g('pLead') ? Number(g('pLead').value) : 10;
        return isFinite(v) ? Math.min(60, Math.max(0, Math.round(v))) : 10;
      })()
    };
  },

  /* 把当前状态打包成一段可以直接粘给任意聊天窗口的提问 */
  buildPrompt() {
    const s = DB.state.settings, prof = DB.state.profile || {};
    const t = U.todayISO();
    const tasks = DB.state.tasks.filter(x => x.status !== 'done');
    const fixed = DB.eventsBetween(t, U.addDays(t, s.planHorizon)).filter(x => !x.ev.auto)
      .map(x => `  ${x.iso} ${x.ev.start}-${x.ev.end} ${x.ev.title}`).join('\n') || '  （没有固定安排）';
    const taskLines = tasks.map(x => `  ${x.title}｜课程：${x.course || '通用'}｜预计 ${x.est} 分钟${Number(x.spent) > 0 ? '（已用 ' + Math.round(x.spent) + ' 分钟，剩 ' + Math.max(0, Math.round(x.est - x.spent)) + ' 分钟）' : ''}｜截止 ${x.due || '未定'}｜优先级 ${x.priority === 0 ? '高' : x.priority === 2 ? '低' : '中'}`).join('\n') || '  （没有待办任务）';
    const cons = (prof.constraints || []).map(c => `  ${U.WD[c.day]} ${c.start}-${c.end} ${c.label}`).join('\n');
    return `请做一次时间排期。下面是全部约束和任务，请你把任务拆成不超过 ${s.maxChunk} 分钟、不少于 ${s.minChunk} 分钟的块，排进空闲时间，避开固定安排，块之间留 ${s.breakMin} 分钟休息，工作日每天不超过 ${s.dailyStudyMax} 分钟、周末每天不超过 ${s.weekendMax || s.dailyStudyMax} 分钟。截止日期近的、优先级高的先排。今天日期是 ${t}，只排未来 ${s.planHorizon} 天。

【我的情况】
称呼：${prof.name || '我'}
身份：${prof.role || '未填'}
目标：${prof.goal || '未填'}
作息：${prof.wake || '07:00'} 起，${prof.sleep || '23:30'} 睡
高效时段：${prof.energy || '未填'}
习惯：${prof.habits || '未填'}
不喜欢：${prof.avoid || '未填'}
其他：${prof.freeText || '无'}

【每天可用时段】工作日 ${s.dayStart}-${s.dayEnd}；周末 ${s.weekendStart || s.dayStart}-${s.weekendEnd || s.dayEnd}，${s.weekendStudy ? '周末也排' : '周末不排'}

【固定占用（不要排）】
${cons || '  （无）'}

【已确定的日程（不要重叠）】
${fixed}

【待排任务】
${taskLines}

【输出要求】
只输出下面这种格式的行，一行一个时间块，不要任何解释、不要标题、不要表格：
MM-DD HH:MM-HH:MM 任务标题

示例：
12-11 09:00-10:00 背诵 Unit 5 单词
12-11 10:10-11:10 完成二叉树习题`;
  },

  /* 解析回贴的时间表文本，转成日程 */
  parsePaste(text) {
    const today = U.todayISO();
    const year = new Date().getFullYear();
    const isoOf = (y, m, d) => {
      const dt = new Date(y, m - 1, d);
      if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return '';
      return U.isoDate(dt);
    };
    const out = [], res = { added: 0, skipped: 0, failed: 0, ids: [] };
    const TIME = /(\d{1,2})[:：](\d{2})\s*(?:-|–|—|~|至|到)\s*(\d{1,2})[:：](\d{2})/;
    String(text || '').split(/\r?\n/).forEach(raw => {
      const line = raw.replace(/^[\s\-*·•—#>]+/, '').trim();
      if (!line) return;
      const tm = line.match(TIME);
      if (!tm) return;
      let date = '';
      const full = line.match(/(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})/);
      const short = line.match(/(?:^|\s)(\d{1,2})[-/月](\d{1,2})日?/);
      if (full) {
        date = isoOf(Number(full[1]), Number(full[2]), Number(full[3]));
      } else if (short) {
        const mo = Number(short[1]), d = Number(short[2]);
        if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
          date = isoOf(year, mo, d);
          if (date && date < today) date = isoOf(year + 1, mo, d);
        }
      }
      if (!date) {
        const wm = line.match(/(?:周|星期)([一二三四五六日天])/);
        if (wm) {
          const map = { '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '日': 0, '天': 0 };
          const target = map[wm[1]];
          const add = (target - new Date().getDay() + 7) % 7;
          date = U.addDays(today, add);
        }
      }
      if (!date) { res.failed++; return; }
      const sh = Number(tm[1]), sm = Number(tm[2]), eh = Number(tm[3]), em = Number(tm[4]);
      if (sh > 23 || eh > 23 || sm > 59 || em > 59) { res.failed++; return; }
      const start = U.pad2(sh) + ':' + U.pad2(sm);
      const end = U.pad2(eh) + ':' + U.pad2(em);
      if (U.toMin(end) <= U.toMin(start)) { res.failed++; return; }
      let title = line.slice(line.indexOf(tm[0]) + tm[0].length).replace(/^[\s\-–—|,，、:：]+/, '').trim();
      if (!title) {
        /* 也接受「事项 09:00-10:00」这种把事项写在时间前面的格式 */
        title = line.replace(tm[0], ' ')
          .replace(/\d{4}\s*[-/年]\s*\d{1,2}\s*[-/月]\s*\d{1,2}\s*日?/g, ' ')
          .replace(/(?:^|\s)\d{1,2}\s*[-/月]\s*\d{1,2}\s*日?/g, ' ')
          .replace(/周[一二三四五六日天]/g, ' ')
          .replace(/^[\s\-–—|,，、:：]+|[\s\-–—|,，、:：]+$/g, '').trim();
      }
      if (!title) { res.failed++; return; }
      const dup = DB.state.events.some(e => e.date === date && e.start === start && e.title === title);
      if (dup) { res.skipped++; return; }
      out.push({ title: title.slice(0, 60), date, start, end, type: '安排', place: '', note: '来自 AI 排期', repeat: null });
    });
    out.forEach(ev => {
      const made = DB.addEvent(ev);
      if (made && made.id) { res.ids.push(made.id); res.added++; } else { res.failed++; }
    });
    return res;
  },

  /* 刚写进去的这些有没有跟别的安排撞上 */
  countClash(ids) {
    if (!ids || !ids.length) return 0;
    return ids.filter(id => {
      const ev = DB.state.events.find(e => e.id === id);
      if (!ev) return false;
      try { return DB.clashes(ev).length > 0; } catch (e) { return false; }
    }).length;
  },

  actions: {
    'plan.fillEst': () => {
      const open = DB.state.tasks.filter(t => t.status !== 'done' && !(Number(t.est) > 0));
      if (!open.length) return;
      const done = DB.state.tasks.filter(t => t.status === 'done' && Number(t.est) > 0);
      let filled = 0;
      open.forEach(t => {
        const same = t.course ? done.filter(x => x.course === t.course) : [];
        const pool = same.length ? same : [];
        const avg = pool.length
          ? pool.reduce((sum, x) => sum + Number(x.est), 0) / pool.length
          : 60;
        t.est = Math.min(480, Math.max(15, Math.round(avg / 5) * 5));
        filled++;
      });
      DB.commit();
      if (typeof Engine !== 'undefined') { try { Engine.replan({ quiet: true }); } catch (_) { } }
      App.render();
      U.toast(`已给 ${filled} 个任务补上预计时长（有同类历史的按平均，没有的按 60 分钟），可以随时改`, 'ok', 5200);
    },

    /* ---------- 每周固定安排 ---------- */
    'plan.tplAdd': () => {
      const WD = ['一', '二', '三', '四', '五', '六', '日'];
      U.modal({
        title: '加一条固定安排',
        body: `<label class="field"><span>做什么</span>
            <input type="text" id="tpTitle" placeholder="例如：早读 30 分钟 / 健身房" autofocus></label>
          <div class="field-row">
            <label class="field"><span>星期几</span>
              <select id="tpDay">${WD.map((w, i) => `<option value="${i + 1}">周${w}</option>`).join('')}</select></label>
            <label class="field"><span>类型</span>
              <select id="tpType">${['安排', '课程', '会议', '其他'].map(t => `<option${t === '安排' ? ' selected' : ''}>${t}</option>`).join('')}</select></label>
          </div>
          <div class="field-row">
            <label class="field"><span>开始</span><input type="time" id="tpStart" value="08:00"></label>
            <label class="field"><span>结束</span><input type="time" id="tpEnd" value="08:30"></label>
          </div>
          <p class="small muted" style="margin:0">固定安排只是模板，真正写进日历要点「铺到这一周」；自动排期会绕开它们。</p>`,
        footer: `<button class="btn" data-modal-close>取消</button>
          <button class="btn btn-primary" id="tpSave">加上</button>`,
        onMount(el, close) {
          U.$('#tpSave', el).onclick = () => {
            const title = U.$('#tpTitle', el).value.trim();
            if (!title) { U.toast('先写一句要做什么', 'warn'); return; }
            let st = U.$('#tpStart', el).value || '08:00';
            let en = U.$('#tpEnd', el).value || '08:30';
            if (U.toMin(en) <= U.toMin(st)) en = U.toTime(U.toMin(st) + 30);
            const list = DB.state.settings.weekTpl = DB.state.settings.weekTpl || [];
            list.push({ id: U.uid('tp'), day: Number(U.$('#tpDay', el).value) || 1, title: title.slice(0, 40), start: st, end: en, type: U.$('#tpType', el).value });
            DB.commit(); close(); App.render(); U.toast('加好了，点「铺到这一周」才会进日历', 'ok');
          };
        }
      });
    },
    'plan.tplDel': (el) => {
      const list = DB.state.settings.weekTpl || [];
      DB.state.settings.weekTpl = list.filter(x => x.id !== el.dataset.id);
      DB.commit(); App.render();
    },
    'plan.tplApply': (el) => {
      const weeks = Math.max(1, Math.min(12, Number(el.dataset.weeks) || 1));
      const tpl = DB.state.settings.weekTpl || [];
      if (!tpl.length) { U.toast('先加一条固定安排', 'warn'); return; }
      const today = U.todayISO();
      const monday = U.addDays(today, -((U.fromISO(today).getDay() + 6) % 7));
      let made = 0, skip = 0;
      for (let w = 0; w < weeks; w++) {
        tpl.forEach(t => {
          const d = U.addDays(monday, w * 7 + (Number(t.day) || 1) - 1);
          if (d < today) { skip++; return; }
          const dup = DB.state.events.some(e => e.date === d && e.start === t.start && (e.title || '') === (t.title || ''));
          if (dup) { skip++; return; }
          DB.addEvent({ title: t.title, date: d, start: t.start, end: t.end, type: t.type || '安排', place: '', note: '固定安排' });
          made++;
        });
      }
      if (typeof Engine !== 'undefined') Engine.replan({ quiet: true });
      App.render();
      U.toast(`铺了 ${made} 条${skip ? '，跳过 ' + skip + ' 条（已存在或已过去）' : ''}`, made ? 'ok' : 'warn');
    },
    'plan.toggle': (el) => {
      DB.state.settings.autoPlan = el.checked;
      DB.commit();
      if (el.checked) Engine.replan({ manual: true, quiet: true });
      App.render();
      U.toast(el.checked ? '已开启自动跟随，之后的改动会自动重排' : '已暂停自动调整，自动安排保持不变', el.checked ? 'ok' : '');
    },
    'plan.preview': () => ViewPlan.preview(),
    'plan.now': () => {
      const r = Engine.replan({ manual: true });
      App.render();
      U.toast(r ? `已重排：${r.plan.items.length} 段自动安排` : '重排失败，请检查任务与时间设置', r ? 'ok' : 'err');
    },
    'plan.extend': () => {
      const s = DB.state.settings;
      const end = U.toMin(s.dayEnd || '22:30');
      const next = Math.min(23 * 60 + 30, end + 60);
      if (next === end) { U.toast('已经排到 23:30 了，再晚也不太建议排了，试试把截止往后放', 'warn'); return; }
      s.dayEnd = U.toTime(next);
      DB.commit();
      const r = Engine.replan({ manual: true, quiet: true });
      App.render();
      U.toast('每天可用到 ' + s.dayEnd + '，' + (r ? '已重排 ' + r.plan.items.length + ' 段' : '重排没成功'), 'ok');
    },
    'plan.toTomorrow': async () => {
      const short = ViewPlan._short || [];
      if (!short.length) { U.toast('现在没有放不下的任务', 'ok'); return; }
      const ok = await U.confirmBox('截止往后顺延 3 天', '把放不下的 ' + short.length + ' 个任务的截止日期统一往后挪 3 天？（没有截止的会补一个）', { okText: '顺延' });
      if (!ok) return;
      const today = U.todayISO();
      short.forEach(x => {
        const base = x.task.due && x.task.due >= today ? x.task.due : today;
        DB.updateTask(x.task.id, { due: U.addDays(base, 3) });
      });
      Engine.replan({ manual: true, quiet: true });
      App.render();
      U.toast('已顺延 ' + short.length + ' 个任务，重新排过了', 'ok');
    },
    'plan.clear': async () => {
      if (!await U.confirmBox('清空自动安排', '会删除所有自动生成的「安排」日程（手动加的日程不受影响），确定吗？', { danger: true, okText: '清空' })) return;
      const n = Engine.clearAuto();
      App.render();
      U.toast(`已清空 ${n} 段自动安排`, 'ok');
    },
    'plan.copyPrompt': async () => {
      const txt = ViewPlan.buildPrompt();
      const ok = await U.copyText(txt);
      U.toast(ok ? '已复制，贴到豆包的对话里就行' : '复制失败，可以手动从下面框里选中复制', ok ? 'ok' : 'err');
      if (!ok) { const box = U.$('#planPaste'); if (box) { box.value = txt; ViewPlan._paste = txt; box.focus(); box.select(); } }
    },
    'plan.aiApply': async () => {
      const txt = ViewPlan._ai || '';
      if (!txt) { U.toast('先生成一版建议', 'warn'); return; }
      const r0 = ViewPlan.parsePaste(txt, true);
      if (!r0.added && !r0.skipped) {
        // 模型没按 .ics 风格写时间 → 让它重排成严格格式再来一次
        U.toast('这版不带明确时间，正在让它排成时间表…', '');
        try {
          const r = await LLM.call({
            system: '把下面的行程建议重写成一行一条：只输出「MM-DD HH:MM-HH:MM 事项」，不要序号、不要解释、不要空行，每条 20 字内。',
            user: txt, temperature: 0.2, maxTokens: 700, purpose: '排期落地'
          });
          const r2 = ViewPlan.parsePaste(r.text, true);
          if (!r2.added) { U.toast('还是没认出时间，换成「复制给 AI」那条路更稳', 'err'); return; }
          ViewPlan._paste = r.text;
          Engine.replan({ quiet: true });
          App.render();
          const cn2 = ViewPlan.countClash(r2.ids);
          U.toast(`已排进 ${r2.added} 条日程${r2.skipped ? '，跳过 ' + r2.skipped + ' 条重复' : ''}${cn2 ? '；其中 ' + cn2 + ' 条撞车了' : ''}`, cn2 ? 'warn' : 'ok');
        } catch (e) {
          U.toast('模型没能给出可解析的时间表，已保留文字建议', 'err');
        }
        return;
      }
      Engine.replan({ quiet: true });
      App.render();
      const cn = ViewPlan.countClash(r0.ids);
      U.toast(`已排进 ${r0.added} 条日程${r0.skipped ? '，跳过 ' + r0.skipped + ' 条重复' : ''}${cn ? '；其中 ' + cn + ' 条和已有安排撞了，去日历看看' : ''}`, cn ? 'warn' : 'ok');
    },
    'plan.parsePaste': () => {
      const box = U.$('#planPaste');
      const txt = box ? box.value : '';
      ViewPlan._paste = txt;
      const r = ViewPlan.parsePaste(txt);
      if (!r.added && !r.skipped) { U.toast('没认出可用的时间行，确认每行带「日期 + 09:00-10:00」', 'err'); return; }
      App.render();
      const tail = r.failed ? `，${r.failed} 行没认出` : '';
      U.toast(`已加入 ${r.added} 条日程${r.skipped ? `，跳过 ${r.skipped} 条重复` : ''}${tail}`, 'ok');
    },
    'plan.ai': async (el) => {
      const box = U.$('#planAi');
      el.disabled = true; el.innerHTML = '<span class="spin dark"></span>';
      const s = DB.state.settings;
      const prof = DB.state.profile || {};
      const payload = {
        date: U.fmtCN(U.todayISO()),
        profile: {
          身份: prof.role, 目标: prof.goal, 作息: `${prof.wake}-${prof.sleep}`,
          高效时段: prof.energy, 习惯: prof.habits, 不喜欢: prof.avoid, 补充说明: prof.freeText
        },
        /* 每周固定占用（课、实验、例会）也交给模型，别让它把任务排进这些时段 */
        fixedRules: (prof.constraints || []).map(c => `${U.WD[Number(c.day)] || '每周'} ${c.start}-${c.end} ${c.label || '固定占用'}`),
        dayWindow: `${s.dayStart || '07:00'}-${s.dayEnd || '23:00'}`,
        meal: s.mealOn === false ? '不避饭点' : `${s.mealStart || '11:40'}-${s.mealEnd || '12:40'} / ${s.dinnerStart || '17:40'}-${s.dinnerEnd || '18:40'}`,
        tasks: DB.state.tasks.filter(t => t.status !== 'done').map(t => `${t.title}｜${t.course}｜${t.est}分钟${Number(t.spent) > 0 ? '（已用 ' + Math.round(t.spent) + '，剩 ' + Math.max(0, Math.round(t.est - t.spent)) + '）' : ''}｜截止${t.due || '未定'}`),
        fixed: DB.eventsBetween(U.todayISO(), U.addDays(U.todayISO(), 7)).filter(x => !x.ev.auto).map(x => `${x.iso} ${x.ev.start}-${x.ev.end} ${x.ev.title}`)
      };
      try {
        const r = await LLM.call({
          system: '你是日程规划师。结合用户档案、任务、固定占用（fixedRules）、作息和已有安排，给出未来 7 天的节奏建议。要求：按天分块，每天 2-4 条「时间 事项（时长）」；不要排进 fixedRules 和饭点；优先把临近截止的任务往前放；指出 1 个最该注意的风险；总字数 400 字内；不要客套和总结。',
          user: JSON.stringify(payload), temperature: 0.6, maxTokens: 900, purpose: '周节奏'
        });
        ViewPlan._ai = r.text.trim();
        box.textContent = ViewPlan._ai;
        const hasBtn = [...document.querySelectorAll('button')].some(b => b.dataset.act === 'plan.aiApply');
        if (!hasBtn) App.render();
        U.toast('由 ' + r.provider.name + ' 生成，可直接「按这版排进日程」', 'ok');
      } catch (e) {
        ViewPlan._ai = '（模型不可用，下面是系统已经排好的方案）\n' + Planner.planSummaryText();
        box.textContent = ViewPlan._ai;
        U.toast(e.code === 'NO_PROVIDER' ? '未配置模型，已给出本地排期' : '模型调用失败，已给出本地排期', 'warn');
      } finally { el.disabled = false; el.textContent = '生成'; }
    }
  }
};