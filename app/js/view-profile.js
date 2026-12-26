/* ============ 我的档案 ============ */
const ViewProfile = {
  WD_OPTS: [[1, '周一'], [2, '周二'], [3, '周三'], [4, '周四'], [5, '周五'], [6, '周六'], [0, '周日']],

  render() {
    const p = DB.state.profile;
    const st = DB.stats();
    const autoN = DB.autoEvents(U.todayISO()).length;

    const consRows = (p.constraints || []).map((c, i) => `
      <div class="row" style="gap:6px;margin-bottom:7px">
        <select data-cons-day="${i}" style="width:82px;flex:0 0 82px" aria-label="固定安排的星期">
          ${this.WD_OPTS.map(([v, n]) => `<option value="${v}" ${Number(c.day) === v ? 'selected' : ''}>${n}</option>`).join('')}
        </select>
        <input type="time" data-cons-start="${i}" value="${U.esc(c.start || '14:00')}" style="flex:0 0 100px" aria-label="固定安排开始时间">
        <input type="time" data-cons-end="${i}" value="${U.esc(c.end || '16:00')}" style="flex:0 0 100px" aria-label="固定安排结束时间">
        <input type="text" data-cons-label="${i}" aria-label="固定安排内容" value="${U.esc(c.label || '')}" placeholder="什么事" style="flex:1;min-width:70px">
        <button class="icon-btn" data-act="profile.cons.del" data-i="${i}" title="删掉这条固定安排" aria-label="删掉这条固定安排">✕</button>
      </div>`).join('');

    return `
    <div class="card card-pad">
      <div class="card-head">
        <h3>关于我 <span class="hint">写得越具体，排出来的行程越贴你</span></h3>
        <span class="tag ok">改完自动保存</span>
      </div>
      <div class="grid g3" style="gap:12px">
        <label class="field" style="margin:0"><span>怎么称呼你</span>
          <input type="text" id="pfName" value="${U.esc(p.name || '')}" placeholder="例如：小林"></label>
        <label class="field" style="margin:0"><span>身份 / 阶段</span>
          <input type="text" id="pfRole" value="${U.esc(p.role || '')}" placeholder="例如：大三在读 · 准备考研"></label>
        <label class="field" style="margin:0"><span>这段时间的目标</span>
          <input type="text" id="pfGoal" value="${U.esc(p.goal || '')}" placeholder="例如：把绩点拉到 3.8"></label>
      </div>
      <div class="field-row mt12">
        <label class="field"><span>通常几点起 / 几点睡</span>
          <div class="row" style="gap:6px">
            <input type="time" id="pfWake" aria-label="起床时间" value="${U.esc(p.wake || '07:30')}">
            <input type="time" id="pfSleep" aria-label="睡觉时间" value="${U.esc(p.sleep || '23:30')}">
          </div></label>
        <label class="field"><span>什么时候效率最高</span>
          <input type="text" id="pfEnergy" value="${U.esc(p.energy || '')}" placeholder="例如：上午 9-11 点最清醒"></label>
      </div>
      <div class="field-row">
        <label class="field"><span>工作 / 作息习惯</span>
          <textarea id="pfHabits" rows="3" placeholder="例如：喜欢 45 分钟一段；大任务先写提纲">${U.esc(p.habits || '')}</textarea></label>
        <label class="field"><span>不喜欢 / 尽量避免</span>
          <textarea id="pfAvoid" rows="3" placeholder="例如：周末至少留半天休息；连续学习不超过 2 小时">${U.esc(p.avoid || '')}</textarea>
          <em class="small muted" style="display:block;margin-top:4px;font-style:normal">写「周六下午留半天」「晚上 10 点后不排」「每天 12:00-13:00 不排」或「连续不超过 2 小时」会自动进排期规则；认不出的写法不会乱猜。</em>
          <div class="row" style="gap:6px;flex-wrap:wrap;margin-top:6px">
            <button class="chip" data-act="profile.avoidAdd" data-text="每天 12:00-13:00 不排">+ 午间不排</button>
            <button class="chip" data-act="profile.avoidAdd" data-text="晚上 10 点后不排">+ 晚间收工</button>
            <button class="chip" data-act="profile.avoidAdd" data-text="周末至少留半天休息">+ 周末留白</button>
          </div></label>
      </div>
      <label class="field"><span>还有什么想让它知道的（自由写，想到什么写什么）</span>
        <textarea id="pfFree" rows="5" placeholder="例如：周三下午有实验课到 17 点；周四晚上社团例会；最近在准备六级；希望每天晚上留半小时运动…">${U.esc(p.freeText || '')}</textarea></label>
      <div class="row" style="gap:8px;flex-wrap:wrap">
        <button class="btn btn-sm" data-act="profile.sync">用作息同步排期时间</button>
        <button class="btn btn-sm" data-act="profile.summary">让模型读一遍我的资料</button>
        <button class="btn btn-sm" data-act="profile.extract">从一段文字里认我</button>
        <button class="btn btn-sm" data-act="profile.extractFile">从文件里认我</button>
        <div class="spacer"></div>
        <span class="small muted">共 ${st.totalTasks} 个任务 · ${DB.state.events.length} 条日程 · ${st.openNotes.length} 条未完成事项</span>
      </div>
    </div>

    <div class="grid g2 mt16" style="grid-template-columns:1.15fr 1fr;align-items:start">
      <div class="card card-pad">
        <div class="card-head">
          <h3>固定占用时段 <span class="hint">排期会自动绕开</span></h3>
          <button class="btn btn-sm" data-act="profile.cons.add">＋ 加一条</button>
        </div>
        ${consRows || `<div class="empty" style="padding:20px">没有固定占用。上课、实验、固定例会可以加在这里，排期就不会占到这些时间。</div>`}
        <div class="small muted mt12" style="line-height:1.8">
          这里填的是「每周固定发生」的事，比如周三 14:00–17:00 实验课。<br>
          只有当天的临时安排，直接加到「日程」页就行。
        </div>
      </div>

      <div class="card card-pad">
        <div class="card-head">
          <h3>它现在对你的理解</h3>
          ${p.aiSummary ? '<span class="tag accent">模型总结</span>' : ''}
        </div>
        <div style="font-size:13px;line-height:1.9;color:var(--text-2);white-space:pre-wrap;min-height:80px">${U.esc(p.aiSummary || this.localSummary())}</div>
      </div>
    </div>`;
  },

  localSummary() {
    const p = DB.state.profile;
    const parts = [];
    if (p.role) parts.push(`你是${p.role}。`);
    if (p.goal) parts.push(`当前目标：${p.goal}。`);
    parts.push(`作息大约 ${p.wake || '07:30'} 起、${p.sleep || '23:30'} 睡。`);
    if (p.energy) parts.push(`高效时段：${p.energy}。`);
    if (p.habits) parts.push(`习惯：${p.habits}。`);
    if (p.avoid) parts.push(`要避开：${p.avoid}。`);
    if ((p.constraints || []).length) {
      parts.push('固定占用：' + p.constraints.map(c => {
        const wd = this.WD_OPTS.find(x => x[0] === Number(c.day));
        return `${wd ? wd[1] : '周?'} ${c.start}-${c.end} ${c.label || ''}`.trim();
      }).join('；') + '。');
    }
    parts.push(`排期会按这些信息，把 ${DB.state.tasks.filter(t => t.status !== 'done').length} 个未完成任务填进空档。`);
    return parts.join('');
  },

  /* 从自我介绍、简历、聊天记录里提取档案；只填空着的字段，不覆盖已经写好的内容 */
  extract(prefill) {
    U.modal({
      title: '从一段文字里认我',
      body: `<p class="small muted" style="margin:0 0 10px">粘一段自我介绍、简历、开学通知或聊天记录都行；也可以直接读一份文件或截图。模型只提取它确定的信息，认不出的字段会留空，不会瞎编。</p>
        <label class="field"><span>把文字粘在这里</span>
          <textarea id="pfRaw" rows="9" placeholder="例如：我是大三计科学生，目标是考研上岸；一般 7 点起 23 点半睡；上午 9-11 点效率最高；周三下午有实验课；不喜欢连续学超过两小时…">${U.esc(prefill || '')}</textarea></label>
        <div class="row" style="gap:8px;align-items:center;margin-top:8px">
          <input type="file" id="pfFile" accept=".txt,.md,.markdown,.csv,.tsv,.json,.html,.htm,.xml,.yaml,.yml,.log,.srt,.vtt,.ics,.eml,.mhtml,.mht,.epub,.ofd,.xmind,.rtf,.doc,.docx,.docm,.xls,.xlsx,.xlsb,.xlsm,.ppt,.pptx,.pptm,.odt,.ods,.odp,.pdf,.pages,.numbers,.key,.zip,.rar,.7z,.tar,.gz,.tgz,.bz2,.xz,.jpg,.jpeg,.jfif,.png,.webp,.avif,.svg,.bmp,.gif,.heic,.heif,.tif,.tiff,.mp4,.mov,.m4v,.webm,.mp3,.wav,.m4a,.m4b,.aac,.flac,.ogg,.opus,.wma,.wps,.et,.dps" style="display:none">
          <button type="button" class="btn btn-sm" id="pfPick">读文件 / 截图</button>
          <span class="small muted" id="pfFileHint">简历、成绩单、课表、自我介绍截图都行</span>
        </div>
        <label class="row" style="gap:6px;align-items:center;margin-top:8px"><input type="checkbox" id="pfOverwrite" style="width:auto"> <span class="small">覆盖我已经写好的字段（默认只补空）</span></label>`,
      footer: `<button class="btn" data-modal-close>取消</button><button class="btn btn-primary" id="pfExtract">开始认</button>`,
      onMount(el, close) {
        const rawEl = U.$('#pfRaw', el);
        const fin = U.$('#pfFile', el);
        const hint = U.$('#pfFileHint', el);
        U.$('#pfPick', el).onclick = () => fin.click();
        fin.onchange = async () => {
          const f = fin.files && fin.files[0];
          if (!f) return;
          hint.textContent = '正在读 ' + f.name;
          try {
            const o = await Ingest._readOne(f, s => { hint.textContent = s + '…'; });
            let t = String(o.text || '').trim();
            /* 图片/视频识别不出字时，交给视觉模型看一眼，把里面和「我」有关的信息读出来 */
            if (!t && o.images && o.images.length && LLM.callVision) {
              hint.textContent = '让模型看一眼画面…';
              const r = await LLM.callVision({
                system: '你在帮用户建立个人档案。只提取和本人有关的事实：身份、学校/专业、目标、作息、课程表、固定安排、习惯、忌讳。没有就输出空字符串，不要编造。',
                user: '请把这张图里和「我是谁、我的安排」有关的信息读成一段中文文字，保留时间和课程名。',
                images: o.images.slice(0, 6).map(x => ({ dataUrl: x })), temperature: 0.2, maxTokens: 900, purpose: '档案看图'
              });
              t = String(r.text || '').trim();
            }
            if (!t) { hint.textContent = '这份文件里没读出文字'; return; }
            rawEl.value = (rawEl.value.trim() ? rawEl.value.trim() + '\n\n' : '') + t.slice(0, 12000);
            hint.textContent = `读到了 ${t.length} 字，确认后点「开始认」`;
          } catch (e) {
            hint.textContent = '读不了：' + String(e.message || e).slice(0, 60);
          }
        };
        const btn = U.$('#pfExtract', el);
        btn.onclick = async () => {
          const raw = U.$('#pfRaw', el).value.trim();
          if (raw.length < 8) { U.toast('再多粘一点，至少说清你是谁或想做什么', 'warn'); return; }
          btn.disabled = true; btn.innerHTML = '<span class="spin dark"></span> 正在读';
          try {
            const r = await LLM.call({
              system: '你是个人信息整理助手。从用户给的文字里提取档案，只输出一个 JSON 对象，不要解释、不要 Markdown。字段：name（称呼）、role（身份/阶段）、goal（当前目标）、wake（起床 HH:MM）、sleep（睡觉 HH:MM）、energy（高效时段）、habits（习惯）、avoid（要避开的事）、freeText（其他有用信息）。不确定的字段用空字符串，不要编造。',
              user: raw,
              json: true, temperature: 0.2, maxTokens: 600, purpose: '档案提取'
            });
            const o = U.parseJSONLoose(r.text) || {};
            const p = DB.state.profile;
            const overwrite = !!U.$('#pfOverwrite', el).checked;
            const set = (k, v) => {
              if (typeof v !== 'string') return;
              v = v.trim();
              if (!v) return;
              if (!overwrite && String(p[k] || '').trim()) return;
              p[k] = v;
            };
            set('name', o.name); set('role', o.role); set('goal', o.goal);
            set('energy', o.energy); set('habits', o.habits); set('avoid', o.avoid);
            if (o.wake && /^\d{1,2}:\d{2}$/.test(o.wake)) set('wake', U.toTime(U.toMin(o.wake)));
            if (o.sleep && /^\d{1,2}:\d{2}$/.test(o.sleep)) set('sleep', U.toTime(U.toMin(o.sleep)));
            if (o.freeText) {
              if (overwrite || !String(p.freeText || '').trim()) p.freeText = o.freeText.trim();
              else if (String(p.freeText).indexOf(o.freeText.trim()) < 0) p.freeText += '\n' + o.freeText.trim();
            }
            if (p.name) DB.state.settings.userName = p.name;
            p.updatedAt = Date.now();
            DB.commit(); Engine.schedule(); App.render(); close();
            U.toast('已经按这段文字补进档案', 'ok');
          } catch (e) {
            U.toast('没读出来：' + String(e.message || e).slice(0, 90), 'warn', 5000);
          } finally {
            btn.disabled = false; btn.textContent = '开始认';
          }
        };
      }
    });
  },

  mount() {
    const map = {
      pfName: 'name', pfRole: 'role', pfGoal: 'goal', pfWake: 'wake', pfSleep: 'sleep',
      pfEnergy: 'energy', pfHabits: 'habits', pfAvoid: 'avoid', pfFree: 'freeText'
    };
    Object.entries(map).forEach(([id, key]) => {
      const el = U.$('#' + id);
      if (!el) return;
      el.oninput = () => {
        DB.state.profile[key] = el.value;
        if (key === 'name') DB.state.settings.userName = el.value;
        DB.state.profile.updatedAt = Date.now();
        DB.saveSoon();
        if (key === 'name') return;
      };
      el.onchange = () => { Engine.schedule(); };
    });

    // 固定占用时段
    const bindCons = () => {
      U.$$('[data-cons-day]').forEach(el => {
        el.onchange = () => {
          const i = Number(el.dataset.consDay);
          DB.state.profile.constraints[i].day = Number(el.value);
          DB.commit(); Engine.schedule(); App.render();
          U.toast('已更新，正在重排', 'ok');
        };
      });
      ['start', 'end', 'label'].forEach(k => {
        U.$$(`[data-cons-${k}]`).forEach(el => {
          el.onchange = () => {
            const i = Number(el.dataset['cons' + k[0].toUpperCase() + k.slice(1)]);
            DB.state.profile.constraints[i][k] = el.value;
            DB.commit(); Engine.schedule(); App.render();
            U.toast('已更新，正在重排', 'ok');
          };
        });
      });
    };
    bindCons();
  },

  actions: {
    'profile.avoidAdd': (el) => {
      const t = String(el.dataset.text || '').trim();
      if (!t) return;
      const p = DB.state.profile;
      const cur = String(p.avoid || '');
      if (cur.indexOf(t) >= 0) { U.toast('这条已经在里面了', 'warn'); return; }
      p.avoid = cur.trim() ? cur.replace(/[；;]\s*$/, '') + '；' + t : t;
      p.updatedAt = Date.now();
      DB.commit();
      U.toast('已加入：' + t, 'ok');
      App.render();
      Engine.replan({ manual: true, quiet: true });
    },
    'profile.cons.add': () => {
      DB.state.profile.constraints.push({ id: U.uid('cs'), day: 3, start: '14:00', end: '16:00', label: '' });
      DB.commit(); App.render();
    },
    'profile.cons.del': (el) => {
      DB.state.profile.constraints.splice(Number(el.dataset.i), 1);
      DB.commit(); Engine.schedule(); App.render();
      U.toast('已移除，正在重排', 'ok');
    },
    'profile.extract': () => ViewProfile.extract(),
    'profile.extractFile': () => {
      const inp = document.createElement('input');
      inp.type = 'file';
      inp.accept = '.txt,.md,.markdown,.csv,.tsv,.json,.html,.htm,.xml,.yaml,.yml,.log,.srt,.vtt,.ics,.eml,.mhtml,.mht,.epub,.ofd,.xmind,.rtf,.doc,.docx,.docm,.xls,.xlsx,.xlsb,.xlsm,.ppt,.pptx,.pptm,.odt,.ods,.odp,.pdf,.pages,.numbers,.key,.zip,.rar,.7z,.tar,.gz,.tgz,.bz2,.xz,.jpg,.jpeg,.jfif,.png,.webp,.avif,.svg,.bmp,.gif,.heic,.heif,.tif,.tiff,.mp4,.mov,.m4v,.webm,.mp3,.wav,.m4a,.m4b,.aac,.flac,.ogg,.opus,.wma,.wps,.et,.dps';
      inp.style.display = 'none';
      document.body.appendChild(inp);
      inp.onchange = async () => {
        const f = (inp.files || [])[0];
        inp.remove();
        if (!f) return;
        U.toast('正在读这份资料…', 'ok');
        try {
          const r = await Ingest._readOne(f, () => {});
          const text = String(r.text || '').trim().slice(0, 12000);
          if (text.length < 8) throw new Error('这份资料里没读到能认的文字');
          ViewProfile.extract(text);
        } catch (e) {
          U.toast('读不了：' + String(e.message || e).slice(0, 100), 'warn', 6000);
        }
      };
      inp.click();
    },
    'profile.sync': () => {
      const p = DB.state.profile;
      if (p.wake) DB.state.settings.dayStart = p.wake;
      if (p.sleep) {
        const wakeM = U.toMin(p.wake || '07:30');
        let sleepM = U.toMin(p.sleep);
        /* 凌晨 1 点睡要按第二天算，不能把 dayEnd 设成 00:30 */
        if (sleepM < wakeM) sleepM += 1440;
        DB.state.settings.dayEnd = U.toTime(Math.min(1439, Math.max(wakeM + 60, sleepM - 30)));
      }
      /* 「高效时段」不只给模型看：能认出来的话，顺手设成排期的优先时段 */
      const energyWin = (() => {
        const tx = String(p.energy || '');
        if (!tx.trim()) return null;
        const NEG = /(下降|效率低|状态差|犯困|很累|不行|不适合|最差|低谷)/;
        const m = tx.match(/(\d{1,2})(?:[:：点时])?(\d{1,2})?\s*(?:-|~|—|到|至)\s*(\d{1,2})(?:[:：点时])?(\d{1,2})?/);
        let a = null, b = null;
        if (m) {
          let h1 = Number(m[1]), mi1 = Number(m[2] || 0), h2 = Number(m[3]), mi2 = Number(m[4] || 0);
          /* 只看这段时段附近的「下午/晚上」，避免同一句里后半句的「晚上」把上午的 9 点也加成 21 点 */
          const around = tx.slice(Math.max(0, m.index - 4), m.index + m[0].length + 4);
          const pm = /下午|晚上|傍晚|夜里/.test(around);
          if (!NEG.test(around)) {
            if (pm && h1 < 12) h1 += 12;
            if (pm && h2 < 12) h2 += 12;
            if (mi1 >= 0 && mi1 < 60 && mi2 >= 0 && mi2 < 60 && h1 >= 0 && h1 < 24 && h2 >= 0 && h2 < 24 && (h2 * 60 + mi2) > (h1 * 60 + mi1)) {
              a = U.pad2(h1) + ':' + U.pad2(mi1); b = U.pad2(h2) + ':' + U.pad2(mi2);
            }
          }
        }
        const negAll = NEG.test(tx);
        if (!a && !negAll && /上午|早上|清晨/.test(tx)) { a = '08:00'; b = '11:00'; }
        if (!a && !negAll && /中午/.test(tx)) { a = '12:00'; b = '14:00'; }
        if (!a && !negAll && /下午/.test(tx)) { a = '14:00'; b = '17:00'; }
        if (!a && !negAll && /晚上|傍晚|夜里/.test(tx)) { a = '19:00'; b = '22:00'; }
        return a && b ? [a, b] : null;
      })();
      if (energyWin) {
        DB.state.settings.peakOn = true;
        DB.state.settings.peakStart = energyWin[0];
        DB.state.settings.peakEnd = energyWin[1];
      }
      DB.commit();
      Engine.replan({ manual: true, quiet: true });
      App.render();
      U.toast(energyWin ? `排期时间已按作息调整，高效时段 ${energyWin[0]}–${energyWin[1]} 优先` : '排期时间已按作息调整', 'ok');
    },
    'profile.summary': async (el) => {
      const p = DB.state.profile;
      el.disabled = true; el.innerHTML = '<span class="spin dark"></span> 读资料中';
      try {
        const r = await LLM.call({
          system: '你是个人助理。根据用户提供的资料，用第二人称「你」写一段 180 字以内的画像总结：作息、目标、习惯、约束、以及最适合这个人的安排方式建议。不要客套，直接写内容。',
          user: JSON.stringify({
            称呼: p.name, 身份: p.role, 目标: p.goal, 作息: `${p.wake}-${p.sleep}`,
            高效时段: p.energy, 习惯: p.habits, 避免: p.avoid, 自由描述: p.freeText,
            固定占用: (p.constraints || []).map(c => `${c.day} ${c.start}-${c.end} ${c.label}`),
            任务示例: DB.state.tasks.filter(t => t.status !== 'done').slice(0, 8).map(t => t.title),
            事项示例: DB.state.notes.filter(n => !n.done).slice(0, 6).map(n => n.title)
          }),
          temperature: 0.6, maxTokens: 600, purpose: '档案总结'
        });
        p.aiSummary = r.text.trim();
        DB.commit(); App.render();
        U.toast('已更新对档案的理解', 'ok');
      } catch (e) {
        p.aiSummary = ViewProfile.localSummary();
        DB.commit(); App.render();
        U.toast(e.code === 'NO_PROVIDER' ? '未配置模型，先用本地规则总结' : '模型失败，先用本地规则总结', 'warn');
      }
    }
  }
};