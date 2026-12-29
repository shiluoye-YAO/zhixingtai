/* 知行台 · 设置中心：外观 / 提醒 / 数据 / 关于 */
const ViewSettings = {
  seg(act, cur, opts) {
    return `<div class="seg">${opts.map(o =>
      `<button class="seg-i ${cur === o.v ? 'on' : ''}" data-act="${act}" data-v="${o.v}">${o.t}</button>`).join('')}</div>`;
  },
  sw(key, on, label, sub) {
    return `<div class="set-row">
      <div class="set-l"><b>${label}</b>${sub ? `<span>${sub}</span>` : ''}</div>
      <button class="switch ${on ? 'on' : ''}" data-act="set.toggle" data-key="${key}" aria-pressed="${on ? 'true' : 'false'}"><i></i></button>
    </div>`;
  },
  lastBackupText() {
    const t = Number((DB.state.settings || {}).lastBackup || 0);
    const disk = window.ZXT_LAST_BACKUP ? ' · 本机磁盘已自动存一份（保留 14 天）' : '';
    if (!t) return '还没备份过' + disk;
    const d = Math.floor((Date.now() - t) / 86400000);
    if (d <= 0) return '今天备份过' + disk;
    return d + ' 天前备份过' + disk;
  },

  render() {
    const s = DB.state.settings || {};
    const errCount = (window.ZxtErrorLog ? window.ZxtErrorLog.list().length : 0);
    const kb = (() => {
      const n = JSON.stringify(DB.state).length;
      return n > 1024 * 1024 ? (n / 1024 / 1024).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';
    })();
    const snaps = (() => {
      try { return (typeof Snapshot !== 'undefined' && Snapshot.list) ? Snapshot.list() : []; } catch (_) { return []; }
    })();
    const trashN = (DB.state.trash || []).length;
    const storageBytes = (() => {
      let n = 0;
      try {
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i) || '';
          if (k.indexOf('zxt') !== 0) continue;
          n += (k.length + String(localStorage.getItem(k) || '').length) * 2;
        }
      } catch (_) { }
      if (!n) n = JSON.stringify(DB.state).length * 2;
      return n;
    })();
    const quotaBytes = 5 * 1024 * 1024;
    const storagePct = Math.max(1, Math.min(100, Math.round(storageBytes / quotaBytes * 1000) / 10));
    const fmtBytes = (n) => n >= 1024 * 1024 ? (n / 1024 / 1024).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';
    const storageTone = storagePct >= 85 ? 'bad' : (storagePct >= 60 ? 'warn' : 'ok');
    const lastBackup = Number((DB.state.settings || {}).lastBackup || 0);
    const backupFresh = !!lastBackup && (Date.now() - lastBackup) < 2 * 86400000;
    const voices = (() => {
      try { return window.speechSynthesis ? window.speechSynthesis.getVoices() : []; } catch (_) { return []; }
    })();
    const hooks = (DB.state.pluginHooks || []);
    const activeHooks = hooks.filter(h => h && h.enabled && h.url).length;
    const cloud = s.cloud || {};
    const cstats = (typeof CloudSync !== 'undefined' && CloudSync.stats) ? CloudSync.stats() : { tasks: 0, events: 0, notes: 0, habits: 0, focus: 0, countdowns: 0, total: 0 };
    const ago = (ts) => {
      const t = Number(ts || 0); if (!t) return '还没有';
      const d = Date.now() - t;
      if (d < 60000) return '刚刚';
      if (d < 3600000) return Math.floor(d / 60000) + ' 分钟前';
      if (d < 86400000) return Math.floor(d / 3600000) + ' 小时前';
      if (d < 30 * 86400000) return Math.floor(d / 86400000) + ' 天前';
      return new Date(t).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    };
    const cloudStale = !!cloud.lastSync && (Date.now() - cloud.lastSync) > 7 * 86400000;
    const cloudTone = cloud.lastLevel === 'warn' ? 'warn' : (cloud.lastOk === false ? 'bad' : (cloudStale ? 'stale' : (cloud.lastSync ? 'ok' : '')));
    const cloudTag = cloud.lastLevel === 'warn' ? '需处理' : (cloud.lastOk === false ? '上次失败' : (cloudStale ? '该同步了' : (cloud.lastSync ? '已同步' : (cloud.url ? '待同步' : '未配置'))));
    const cloudHist = (cloud.history || []).slice(0, 3).map(h => {
      const isTest = h.test === true || h.kind === 'test' || /^连接测试/.test(String(h.text || ''));
      return `<div class="sync-history-row ${h.level || (h.ok ? 'ok' : 'bad')}"><i></i><em class="sync-kind ${isTest ? 'test' : 'sync'}">${isTest ? '测试' : '同步'}</em><span>${U.esc(h.text)}</span><time>${ago(h.at)}</time></div>`;
    }).join('');
    return `
    <div class="grid g2 settings-grid">
      <div class="card card-pad">
        <div class="card-head"><h3>外观</h3><span class="spacer"></span><button class="btn btn-sm" data-act="set.lookReset">恢复默认</button><span class="hint">改完立刻生效</span></div>

        <div class="set-blk look-blk">
          <div class="set-l"><b>界面风格</b><span>四套底子，配色和字号都能再单独调</span></div>
          <div class="look-grid" role="group" aria-label="界面风格">
            ${[
              ['paper', '纸月', '柔光纸面'],
              ['glass', '玻璃', '通透层次'],
              ['ink', '墨色', '高对比'],
              ['plain', '纯净', '纯色平面']
            ].map(([k, t, d]) =>
              `<button class="look-card ${(s.look || 'paper') === k ? 'on' : ''}" data-act="set.look" data-v="${k}" aria-pressed="${(s.look || 'paper') === k ? 'true' : 'false'}">
                <span class="look-prev look-${k}" aria-hidden="true"><i class="lp-side"></i><i class="lp-hero"></i><i class="lp-row a"></i><i class="lp-row b"></i></span>
                <b>${t}</b><small>${d}</small>
              </button>`).join('')}
          </div>
        </div>

        <div class="set-blk">
          <div class="set-l"><b>主题</b><span>白天用浅色，晚上用深色不刺眼</span></div>
          ${this.seg('set.theme', s.themeMode || 'light', [{ v: 'light', t: '浅色' }, { v: 'dark', t: '深色' }, { v: 'auto', t: '跟随系统' }])}
        </div>

        <div class="set-blk">
          <div class="set-l"><b>字号</b><span>看着累就调大一号</span></div>
          ${this.seg('set.fs', s.fontSize || 'normal', [{ v: 'normal', t: '标准' }, { v: 'large', t: '大' }, { v: 'xl', t: '特大' }])}
        </div>

        <div class="set-blk">
          <div class="set-l"><b>行间距</b><span>紧凑模式一屏能看更多</span></div>
          ${this.seg('set.density', s.density || 'cozy', [{ v: 'cozy', t: '舒适' }, { v: 'compact', t: '紧凑' }])}
        </div>

        <div class="set-blk">
          <div class="set-l"><b>强调色</b><span>按钮、进度条、高亮都跟着变</span></div>
          <div class="accent-row">
            ${[['violet', '#5145e5'], ['blue', '#2563eb'], ['green', '#0f9d76'], ['orange', '#df7308'], ['pink', '#d6437a'], ['teal', '#0d8f9c']].map(([k, c]) =>
              `<button class="accent-dot ${(s.accent || 'violet') === k ? 'on' : ''}" data-act="set.accent" data-v="${k}" style="background:${c}" title="${{ violet: '紫罗兰', blue: '湖蓝', green: '松绿', orange: '暖橙', pink: '胭脂', teal: '青碧' }[k]}"></button>`).join('')}
          </div>
        </div>

        ${this.sw('textureOn', s.textureOn !== false, '背景装饰', '纸面网点、首屏网格和色光；喜欢极简就关掉')}
        ${this.sw('motionOn', s.motionOn !== false, '界面动效', '换页、卡片入场和悬停的轻微动效；晕动或老电脑可以关')}

        ${this.sw('countdownShow', s.countdownShow !== false, '今日页显示倒数日', '考试、答辩、生日还有多少天')}
        ${this.sw('lunarOn', s.lunarOn !== false, '日历显示农历', '月历每格和今日页会带上农历日期，方便看生日和传统节日')}
        ${window.ZXT_DESKTOP ? this.sw('localOcr', s.localOcr !== false, '图片先用本机识别', '截图、课表、通知先在电脑上免费抠文字，再交给模型整理；不花视觉额度，准确率略低于直接看图，不对劲可以关掉') : ''}
        ${this.sw('autoIngest', s.autoIngest !== false, '投喂后自动加入', '文件读出来没有撞车就直接入库，不再逐条确认；读到冲突或失败时仍会让你先看，入库后也能撤销')}
    ${this.sw('autoShiftClash', s.autoShiftClash === true, '撞车自动错开', '投喂时和已有日程撞了，先在当天找空档；全部能错开就直接入库，错不开仍会弹预览。关着更稳，开着更省事')}
        <div class="set-row">
          <div class="set-l"><b>专注计时器位置</b><span>拖到顺手的地方会记住；点这里回到右上角</span></div>
          <button class="btn btn-sm" data-act="set.focusReset">回到右上角</button>
        </div>
        <div class="set-blk">
          <div class="set-l"><b>所在城市</b><span>用来看今天的天气、提醒带伞；不填默认福州</span></div>
          <input type="text" id="cityInput" value="${U.esc(s.city || '福州')}" placeholder="福州" style="width:110px">
        </div>
        ${window.ZXT_DESKTOP ? `
        <div class="set-row">
          <div class="set-l"><b>开机自动启动</b><span>登录 Windows 后自动打开并缩到托盘，提醒不漏</span></div>
          <button class="switch ${window.ZXT_AUTOSTART ? 'on' : ''}" data-act="set.autostart" aria-pressed="${window.ZXT_AUTOSTART ? 'true' : 'false'}"><i></i></button>
        </div>
        <div class="set-row">
          <div class="set-l"><b>窗口置顶</b><span>让知行台一直压在其他窗口上面，查安排不用来回切</span></div>
          <button class="switch ${window.ZXT_TOPMOST ? 'on' : ''}" data-act="set.topmost" aria-pressed="${window.ZXT_TOPMOST ? 'true' : 'false'}"><i></i></button>
        </div>` : ''}
      </div>

      <div class="card card-pad">
        <div class="card-head"><h3>提醒</h3><span class="spacer"></span><button class="btn btn-sm" data-act="set.testRemind" title="听一声、看一次弹窗，确认提醒通道是通的">试一下</button><span class="hint">关掉软件就不提醒</span></div>

        ${this.sw('remindOn', s.remindOn !== false, '日程提醒', '到点弹窗 + 提示音')}
        ${this.sw('remindSpeak', s.remindSpeak === true, '提醒读出来', '到点除了弹窗和提示音，再用语音读一遍标题和时间')}
        <div class="set-blk">
          <div class="set-l"><b>提前多久提醒</b><span>重要的事早点知道</span></div>
          ${this.seg('set.lead', String(s.remindLead == null ? 10 : s.remindLead), [{ v: '0', t: '准点' }, { v: '5', t: '5 分钟' }, { v: '10', t: '10 分钟' }, { v: '30', t: '30 分钟' }])}
        </div>
        ${this.sw('focusSound', s.focusSound !== false, '提示音', '关掉就只弹窗不响')}
        ${this.sw('quietOn', s.quietOn !== false, '夜间免打扰', '免打扰时段里不弹提醒、不响铃，免得半夜被吓一跳')}
            <div class="set-row">
              <div class="set-l"><b>免打扰时段</b><span>默认 22:00 到次日 08:00；可以按自己的作息改，跨午夜也认得</span></div>
              <div class="row" style="gap:6px;align-items:center">
                <input type="time" id="quietStart" value="${U.esc(s.quietStart || '22:00')}" aria-label="免打扰开始时间">
                <span class="small muted">到</span>
                <input type="time" id="quietEnd" value="${U.esc(s.quietEnd || '08:00')}" aria-label="免打扰结束时间">
              </div>
            </div>
            ${this.sw('voiceAuto', s.voiceAuto !== false, '语音说完自动执行', '点底部麦克风在软件里录音，转成文字后自动提交；没配语音时会退回 Windows 听写')}
            <div class="set-row"><div class="set-l"><b>录音怎么结束</b><span>按住说话松手就结束；也可以轻点一下保持录音，再点一下、按回车或按 Ctrl+Alt+V 结束；最长 60 秒</span></div></div>
        <div class="set-blk">
          <div class="set-l"><b>朗读语速</b><span>今日页「🔊 朗读」用的速度，按自己听着舒服来</span></div>
          ${this.seg('set.speakRate', String(s.speakRate || 1), [{ v: '0.8', t: '慢' }, { v: '1', t: '正常' }, { v: '1.2', t: '快' }, { v: '1.5', t: '很快' }])}
        </div>
        <div class="set-blk">
          <div class="set-l"><b>朗读音量</b><span>系统语音的音量；晚上怕吵可以调轻一点</span></div>
          ${this.seg('set.speakVolume', String(s.speakVolume || 80), [{ v: '50', t: '轻' }, { v: '80', t: '正常' }, { v: '100', t: '响' }])}
        </div>
        <div class="set-row">
          <div class="set-l"><b>朗读声音</b><span>系统里装的中文语音都能选；改了可以点「试听」</span></div>
          <div class="row" style="gap:6px;align-items:center">
            <select id="speakVoice" style="max-width:170px" aria-label="朗读声音">
              <option value="">系统默认</option>
              ${voices.map(v => `<option value="${U.esc(v.name)}"${(s.speakVoice || '') === v.name ? ' selected' : ''}>${U.esc(v.name)} · ${U.esc(v.lang)}</option>`).join('')}
            </select>
            <button class="btn btn-sm" data-act="set.speakTest">试听</button>
          </div>
        </div>
        ${this.sw('sitOn', s.sitOn !== false, '久坐提醒', '一直在电脑前时，到点提醒你起来走两下（人不在不打扰）')}
        ${this.sw('workHoursOn', s.workHoursOn === true, '只在工作时段提醒', '开启后，久坐和休息提醒只在你设定的日子与时段内出现；下班后和周末不打扰')}
        <div class="set-blk">
          <div class="set-l"><b>工作时段</b><span>用来界定“该工作”和“该休息”的边界，跨午夜也支持</span></div>
          <div class="row work-time">
            <input type="time" id="workStart" value="${U.esc(s.workStart || '08:00')}" aria-label="工作开始时间">
            <span class="small muted">到</span>
            <input type="time" id="workEnd" value="${U.esc(s.workEnd || '22:00')}" aria-label="工作结束时间">
          </div>
        </div>
        <div class="set-blk">
          <div class="set-l"><b>工作日</b><span>只在这些天触发工作时段内的久坐提醒</span></div>
          <div class="work-days" role="group" aria-label="工作日">
            ${['日', '一', '二', '三', '四', '五', '六'].map((w, i) => {
              const on = (Array.isArray(s.workDays) ? s.workDays : [0, 1, 2, 3, 4, 5, 6]).map(Number).indexOf(i) >= 0;
              return `<button class="work-day ${on ? 'on' : ''}" data-workday="${i}" aria-pressed="${on ? 'true' : 'false'}">${w}</button>`;
            }).join('')}
          </div>
        </div>
        ${this.sw('reviewTaskOn', s.reviewTaskOn === true, '间隔回顾（可选）', '只有你自己想要才打开：打勾后 1 / 3 / 7 天各提醒一次回顾，平时不影响')}
        <div class="set-blk">
          <div class="set-l"><b>坐多久提醒一次</b><span>默认一小时，接水、看远处 20 秒都算休息</span></div>
          ${this.seg('set.sit', String(s.sitMin || 60), [{ v: '40', t: '40 分钟' }, { v: '60', t: '1 小时' }, { v: '90', t: '90 分钟' }])}
        </div>
        <div class="set-blk">
          <div class="set-l"><b>一次专注多长</b><span>番茄钟默认时长</span></div>
          ${this.seg('set.focus', String(s.focusMin || 25), [{ v: '15', t: '15' }, { v: '25', t: '25' }, { v: '45', t: '45' }, { v: '50', t: '50' }])}
        </div>
        <div class="set-blk">
          <div class="set-l"><b>每天专注目标</b><span>时间台账里会显示今天完成了多少</span></div>
          ${this.seg('set.focusGoal', String(s.focusGoal || 120), [{ v: '60', t: '1 小时' }, { v: '120', t: '2 小时' }, { v: '180', t: '3 小时' }, { v: '240', t: '4 小时' }])}
        </div>
        <div class="set-blk">
          <div class="set-l"><b>晚上几点提醒打卡</b><span>过了这个点还没打卡，会轻声提一句</span></div>
          ${this.seg('set.nudge', String(s.nudgeHour == null ? 21 : s.nudgeHour), [{ v: '19', t: '19:00' }, { v: '21', t: '21:00' }, { v: '22', t: '22:00' }, { v: '0', t: '不提醒' }])}
        </div>
        <div class="set-blk">
          <div class="set-l"><b>每周投入目标</b><span>任务、作业、项目都算，只为心里有个数</span></div>
          ${this.seg('set.weekGoal', String(s.weekGoal || 0), [{ v: '0', t: '不设' }, { v: '10', t: '10h' }, { v: '15', t: '15h' }, { v: '20', t: '20h' }, { v: '30', t: '30h' }])}
        </div>
      </div>

      <div class="card card-pad">
        <div class="card-head"><h3>每天的两句话 <span class="hint">早上告诉你今天怎么过，晚上提醒你收个尾</span></h3></div>
        ${this.sw('briefOn', s.briefOn !== false, '早上简报', '一句话说清今天几件事、第一件是什么')}
        ${this.sw('briefSpeak', s.briefSpeak === true, '简报顺便读出来', '早上到点后自动用语音读一遍今日安排；不想听就关掉')}
        <div class="set-blk">
          <div class="set-l"><b>简报时间</b><span>开机晚了也不会漏，30 分钟内补发一次</span></div>
          ${this.seg('set.briefAt', s.briefAt || '07:30', [{ v: '07:00', t: '07:00' }, { v: '07:30', t: '07:30' }, { v: '08:00', t: '08:00' }, { v: '09:00', t: '09:00' }])}
        </div>
        ${this.sw('reviewOn', s.reviewOn !== false, '晚间复盘提醒', '到点提醒你看一眼「收工复盘」，顺手写成笔记')}
        ${this.sw('reviewSpeak', s.reviewSpeak === true, '复盘顺便读出来', '到点后用语音把今天完成了多少、明天第一件是什么读一遍')}
        <div class="set-blk">
          <div class="set-l"><b>复盘时间</b><span>别太晚，睡前留十分钟就够</span></div>
          ${this.seg('set.reviewAt', s.reviewAt || '21:30', [{ v: '20:30', t: '20:30' }, { v: '21:00', t: '21:00' }, { v: '21:30', t: '21:30' }, { v: '22:00', t: '22:00' }])}
        </div>
      </div>

      <div class="card card-pad">
        <div class="card-head"><h3>插件中心 <span class="hint">把动作推到飞书、钉钉、微信或任意 Webhook</span></h3><span class="spacer"></span><span class="tag">${hooks.length ? activeHooks + '/' + hooks.length + ' 已启用' : '未配置'}</span></div>
        <p class="set-desc">完成任务、新建日程、习惯打卡、专注结束时，自动往你常用的机器人发一条消息。插件只从本机出发，不经过知行台服务器，也不会执行第三方脚本；密钥只存在本机数据里。</p>
        <div class="set-btns">
          <button class="btn btn-primary" data-act="plugins.open">打开插件中心</button>
          <button class="btn" data-act="plugins.testAll" title="给所有已启用且有地址的插件各发一条测试">全部测一下</button>
        </div>
        <div class="set-meta">${hooks.length ? hooks.slice(0, 3).map(h => U.esc(h.name || '插件')).join(' · ') + (hooks.length > 3 ? ' 等 ' + hooks.length + ' 个' : '') : '内置飞书、钉钉、企业微信、Bark、Server 酱、Telegram、Discord、Slack、ntfy 和通用 Webhook'}</div>
      </div>

      <div class="card card-pad">
        <div class="card-head"><h3>自动化 <span class="hint">把「发生了什么」接到「接着做什么」</span></h3><span class="spacer"></span><span class="tag">${(DB.state.automations || []).filter(r => r && r.enabled).length} 条运行中</span></div>
        <p class="set-desc">完成任务自动建复盘、逾期自动顺延、每天固定时间生成清单，或者把结果推到 Webhook。规则只在本机执行，不会上传数据，也不会运行第三方脚本。</p>
        <div class="set-btns">
          <button class="btn btn-primary" data-act="automation.open">打开自动化</button>
          <button class="btn" data-act="automation.overdue" title="立刻检查一次逾期任务，触发「任务逾期」规则">检查逾期</button>
        </div>
        <div class="set-meta">${(DB.state.automations || []).length ? (DB.state.automations || []).slice(0, 2).map(r => U.esc(r.name || '规则')).join(' · ') + ((DB.state.automations || []).length > 2 ? ' 等 ' + DB.state.automations.length + ' 条' : '') : '还没有规则：可以从「完成任务 → 建一条复盘任务」开始'}</div>
      </div>

      <div class="card card-pad">
        <div class="card-head"><h3>日历同步 <span class="hint">CalDAV 双向同步</span></h3><span class="spacer"></span><span class="tag">${(DB.state.settings.caldav && DB.state.settings.caldav.lastSync) ? '已连接' : '未配置'}</span></div>
        <p class="set-desc">和手机、Mac、Nextcloud、坚果云、iCloud 的日历双向同步：远程新建的会拉进来，本地新建的会推上去，删除也会同步。密码只存在本机加密文件里，不经过知行台服务器。</p>
        <div class="set-btns">
          <button class="btn btn-primary" data-act="caldav.open">配置日历同步</button>
          <button class="btn" data-act="caldav.sync" title="按已保存的设置立刻同步一次">立即同步</button>
        </div>
        <div class="set-meta">${(DB.state.settings.caldav && DB.state.settings.caldav.lastSync) ? '上次：' + new Date(DB.state.settings.caldav.lastSync).toLocaleString('zh-CN', { hour12: false }) + ' · ' + U.esc(DB.state.settings.caldav.lastResult || '') : '支持 iCloud、Google、Nextcloud、坚果云、Radicale 等标准 CalDAV'}</div>
      </div>

      <div class="card card-pad">
        <div class="card-head"><h3>跨设备同步 <span class="hint">WebDAV · 端到端加密</span></h3><span class="spacer"></span><span class="tag ${cloudTone}">${cloudTag}</span></div>
        <p class="set-desc">把任务、日程、事项、习惯、专注记录和倒数日加密后放进自己的 WebDAV，手机端填同一个地址、账号和口令就能合并。内容在离开这台电脑前就加密，服务商看不到明文。</p>
        <div class="sync-summary">
          <div><span>上次同步</span><b>${cloud.lastSync ? ago(cloud.lastSync) : '还没有'}</b></div>
          <div><span>自动同步</span><b>${cloud.autoMin ? '每 ' + cloud.autoMin + ' 分钟' : '关闭'}</b></div>
          <div><span>同步范围</span><b>${cstats.total} 条</b></div>
        </div>
        <div class="sync-scope"><i class="sync-dot ${cloud.lastSync ? 'on' : ''}"></i>任务 ${cstats.tasks} · 日程 ${cstats.events} · 事项 ${cstats.notes} · 习惯 ${cstats.habits} · 专注 ${cstats.focus} · 倒数 ${cstats.countdowns}${(typeof CloudSync !== 'undefined' && CloudSync.phrase && CloudSync.phrase()) ? ' · 已加密' : ''}</div>
        ${cloudHist ? `<div class="sync-history compact">${cloudHist}</div>` : ''}
        <div class="set-btns">
          <button class="btn btn-primary" data-act="cloud.open">配置跨设备同步</button>
          <button class="btn" data-act="cloud.sync" title="按已保存的设置立刻双向合并一次">立即同步</button>
        </div>
        <div class="set-meta">${cloud.lastSync ? '上次：' + new Date(cloud.lastSync).toLocaleString('zh-CN', { hour12: false }) + ' · ' + U.esc(cloud.lastSyncResult || cloud.lastResult || '') + (cloudStale ? ' · 已超过 7 天没同步，建议现在同步一次' : '') : '支持坚果云、Nextcloud、Synology 和任意标准 WebDAV'}</div>
      </div>

      <div class="card card-pad data-card">
        <div class="card-head"><h3>数据</h3><span class="spacer"></span><span class="hint">现在 ${kb}</span></div>
        <p class="set-desc">数据都存在这台电脑上（本机存储），没有中转服务器；只有你主动用一句话输入、估时、投喂这类 AI 功能时，相关文字和图片会直接发给你在「模型」页选中的服务商（豆包、DeepSeek、通义、Kimi、智谱等，或你自己的本地模型），不用 AI 就完全不出本机。换电脑、重装系统前先导出备份。要把备份放网盘，用「加密导出」生成带密码的 .zxt。</p>
        <div class="data-group">
          <div class="data-group-h">备份与迁移</div>
          <div class="set-btns">
            <button class="btn btn-primary" data-act="data.export">导出备份</button>
            <button class="btn" data-act="data.export.full" title="状态 + 附件原始文件打成一个 .zxpack，换电脑也不丢附件">完整备份（含附件）</button>
            <button class="btn" data-act="data.mobile" title="把桌面数据带到 Android / iPhone">迁移到手机</button>
            <button class="btn" data-act="data.export.enc" title="用密码加密成 .zxt，放网盘也不怕别人打开">加密导出</button>
            <button class="btn" data-act="data.import" title="支持 .json / .zxt / .zxpack（完整备份包会连附件一起恢复）">导入备份</button>
            <button class="btn" data-act="data.merge" title="把另一份 JSON / .zxt / .zxpack 备份里的内容加进来，不覆盖现在的东西">合并导入</button>
            <button class="btn" data-act="data.ics">导出日程到系统日历</button>
            <button class="btn" data-act="data.csv" title="导出日程、任务、事项为 CSV，Excel / WPS 可直接打开">导出表格（CSV）</button>
            <button class="btn" data-act="data.health" title="只出报告不改数据：逾期堆积、没设截止、估时偏差、重复录入、躺太久没动">清单体检</button>
            <button class="btn" data-act="data.attach" title="任务附件存在本机浏览器存储里，这里能看占用、清掉没挂任务的">附件与空间</button>
            <button class="btn" data-act="data.errlog" title="页面报错时会自动记在这里，出问题先看它">运行日志${errCount ? `（${errCount} 条错误）` : '（无错误）'}</button>
            ${errCount ? '<button class="btn" data-act="data.errlog.clear" title="清空后不影响任何数据">清空日志</button>' : ''}
          </div>
        </div>
        <div class="data-group">
          <div class="data-group-h">AI 与数据携带</div>
          <div class="set-btns">
            <button class="btn" data-act="set.copy">复制全部数据</button>
            <button class="btn" data-act="data.aitools" title="把今天打包成 AI 能读的上下文，或复制一份工具清单给支持函数调用的模型">AI 工具接入</button>
            ${window.ZXT_PHONE_URL ? `<button class="btn" data-act="data.phone" title="手机和电脑连同一个 Wi-Fi，扫码把照片、视频、PDF、Word 直接传进来">手机传文件</button>` : ''}
          </div>
        </div>
        <div class="data-group">
          <div class="data-group-h">检查与修复</div>
          <div class="set-btns">
            <button class="btn" data-act="data.dedup">检查重复日程</button>
            <button class="btn" data-act="data.check">数据体检</button>
            <button class="btn" data-act="data.report" title="生成一份不含 Key 和正文的诊断报告，反馈问题或换电脑时用">诊断报告</button>
            <button class="btn" data-act="selftest.run" title="只测本地解析和时间换算，不改数据">运行自检</button>
            ${window.ZXT_DESKTOP ? `<button class="btn" data-act="data.restore.disk" title="每次改动都会镜像到数据目录的 state.json；浏览器数据被清时用它找回">从磁盘镜像恢复</button>` : ''}
          </div>
        </div>
        <div class="data-group">
          <div class="data-group-h">历史与工具</div>
          <div class="set-btns">
            <button class="btn" data-act="data.tpl" title="管理你存下来的任务和日程模板">我的模板</button>
            <button class="btn" data-act="snap.open">历史快照</button>
            <button class="btn" data-act="trash.open" title="误删的日程、任务、事项、账目可以从这里找回来">最近删除${(DB.state.trash || []).length ? '（' + DB.state.trash.length + '）' : ''}</button>
            <button class="btn" data-act="data.notices" title="翻看最近弹过的提醒，错过的也能补回来">提醒历史</button>
            ${window.ZXT_DESKTOP ? `<button class="btn" data-act="desk.data">打开数据文件夹</button>` : ''}
            ${window.ZXT_DESKTOP ? `<button class="btn" data-act="desk.backups">磁盘备份（每天一份）</button>` : ''}
            ${window.ZXT_DESKTOP ? `<button class="btn" data-act="desk.logs" title="程序出错时会自动记一份，反馈问题时把这里的内容发出来最有用">运行日志</button>` : ''}
          </div>
        </div>
        <div class="set-row">
          <div class="set-l"><b>额外备份文件夹</b><span>${window.ZXT_SYNC_DIR ? U.esc(window.ZXT_SYNC_DIR) : '可选：选一个 OneDrive / 坚果云同步目录，每天多存一份，换电脑也能拿回来'}</span></div>
          <div class="row" style="gap:6px">
            <button class="btn btn-sm" data-act="backup.folder">${window.ZXT_SYNC_DIR ? '换一个' : '选择文件夹'}</button>
            ${window.ZXT_SYNC_DIR ? `<button class="btn btn-sm" data-act="backup.folderClear">清除</button>` : ''}
          </div>
        </div>
        <div class="set-meta">${this.lastBackupText()}${(DB.state.settings || {}).backupSnooze ? ' · 已推迟提醒' : ''}</div>
        <div class="data-guard" aria-label="数据保护状态">
          <div class="dg-head"><b>数据保护</b><span class="dg-tag ${storageTone}">${storageTone === 'bad' ? '空间偏满' : (storageTone === 'warn' ? '注意空间' : '本机存储充足')}</span></div>
          <div class="dg-bar ${storageTone}" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${storagePct}" aria-label="本机存储占用"><i style="width:${storagePct}%"></i></div>
          <div class="dg-meta"><span>已用 ${fmtBytes(storageBytes)} / 约 5 MB</span><span>占用 ${storagePct}%</span></div>
          <div class="dg-grid">
            <button type="button" class="dg-item ok" data-act="data.check" title="运行数据体检，检查重复、缺失和异常时间"><i></i><b>本机数据</b><span>${cstats.total} 条 · 点此体检</span></button>
            <button type="button" class="dg-item ${snaps.length ? 'ok' : 'warn'}" data-act="snap.open" title="查看历史快照，可一键恢复"><i></i><b>历史快照</b><span>${snaps.length ? snaps.length + ' 份 · 最近 ' + ago(snaps[0].t) : '还没有快照'}</span></button>
            <button type="button" class="dg-item ${backupFresh ? 'ok' : (window.ZXT_SYNC_DIR ? 'warn' : '')}" data-act="backup.folder" title="选择 OneDrive / 坚果云同步目录作为额外备份"><i></i><b>额外备份</b><span>${window.ZXT_SYNC_DIR ? (lastBackup ? ago(lastBackup) + '备份过' : '等待首次备份') : '未选择备份文件夹'}</span></button>
          </div>
        </div>
        <div class="set-danger">
          <div>
            <b>清空全部数据</b>
            <span>日程、任务、账目、习惯、档案全部删除，不可恢复</span>
          </div>
          <button class="btn btn-danger btn-sm" data-act="data.clear">清空</button>
        </div>
      </div>

      ${window.ZXT_DESKTOP && typeof UpdateUI !== 'undefined' ? UpdateUI.html() : ''}

      <div class="card card-pad about-card">
        <div class="card-head"><h3>关于</h3><span class="spacer"></span><span class="tag">${((document.querySelector('.ver') || {}).textContent || 'v1.23').replace(' · 桌面版', '')}</span></div>
        <div class="about-rows">
          <div class="about-row"><span>软件</span><b>知行台 · 你的行程与任务管家</b></div>
          <div class="about-row"><span>形态</span><b>Windows 桌面软件（本机运行，不是网页）</b></div>
          <div class="about-row"><span>模型</span><b>豆包免费额度 → 星火 2.6 免费额度 → 其它额度 → 付费</b></div>
          <div class="about-row"><span>自动快照</span><b>启动后每 6 小时留一份，最多 7 份，可一键回到之前</b></div>
          <div class="about-row"><span>全局热键</span><b>Ctrl+Alt+Z 叫出/收回 · Ctrl+Alt+N 随手记 · Ctrl+Alt+T 新建任务 · Ctrl+Alt+F 投喂文件 · Ctrl+Alt+X 框选截屏 · Ctrl+Alt+C 读剪贴板 · Ctrl+Alt+R 休息 · Ctrl+Alt+V 语音说一句</b></div>
          <div class="about-row"><span>快捷键</span><b><button class="link-btn" data-act="help.keys">看全部（Ctrl+/）</button></b></div>
        </div>
        <div class="set-btns" style="margin-top:12px">
          <button class="btn" data-act="goto.profile">个人档案</button>
          <button class="btn" data-act="goto.model">模型与额度</button>
          <button class="btn" data-act="help.start">5 分钟上手</button>
          <button class="btn" data-act="help.open">使用帮助</button>
          ${window.ZXT_DESKTOP ? `<button class="btn" data-act="desk.setup" title="重新安装/修复程序，日程数据会保留">修复 / 卸载</button>` : ''}
          ${window.ZXT_DESKTOP ? `<button class="btn" data-act="desk.app">打开程序文件夹</button>` : ''}
        </div>
      </div>
    </div>`;
  },

  /* 融合 Kaisho / Open Sunsama 的「把工具交给 AI」思路：
     桌面版内置真正的本地 MCP 服务：工具、资源、提示词都能被外部客户端调用，
     同时给只支持命令启动的客户端留了 stdio 桥接。 */
  openAiTools() {
    const iso = U.todayISO();
    const events = DB.eventsOn(iso).slice().sort((a, b) => String(a.ev.start).localeCompare(String(b.ev.start)));
    const tasks = DB.state.tasks.filter(t => t.status !== 'done').slice().sort((a, b) => String(a.due || '9999').localeCompare(String(b.due || '9999')));
    const notes = DB.state.notes.filter(n => !n.done).slice(0, 20);
    const habits = DB.state.habits || [];
    const money = (DB.state.money || []).filter(m => String(m.date || '').slice(0, 10) === iso);
    const md = [
      `# 知行台 · ${U.fmtCN(iso)}`,
      '',
      '## 今天的日程',
      ...(events.length ? events.map(x => `- ${x.ev.start}–${x.ev.end} ${x.ev.title}${x.ev.place ? '（' + x.ev.place + '）' : ''}`) : ['- 今天还没有日程']),
      '',
      '## 未完成任务',
      ...(tasks.length ? tasks.map(t => `- [ ] ${t.title}｜${t.course || '通用'}｜预计 ${U.fmtDur(t.est)}｜${t.due ? '截止 ' + t.due + (t.dueTime ? ' ' + t.dueTime : '') : '未设截止'}｜${t.priority === 0 ? '高优先' : t.priority === 2 ? '低优先' : '中优先'}`) : ['- 没有未完成任务']),
      '',
      '## 没做完的事项',
      ...(notes.length ? notes.map(n => `- ${n.title}${n.due ? '（' + n.due + '）' : ''}`) : ['- 没有']),
      '',
      '## 习惯',
      ...(habits.length ? habits.map(h => `- ${DB.isChecked(h.id, iso) ? '✓' : '○'} ${h.name}${h.remind ? '（' + h.remind + ' 提醒）' : ''}`) : ['- 还没有习惯']),
      '',
      '## 今天记账',
      ...(money.length ? money.map(m => `- ${m.category || m.type || '支出'} ¥${Number(m.amount || 0).toFixed(2)}${m.note ? ' ' + m.note : ''}`) : ['- 今天还没有记账']),
      '',
      '> 这份上下文由知行台本地生成，只包含上面这些内容，不含 API Key 和账号凭证。'
    ].join('\n');
    const spec = JSON.stringify({
      name: 'zhixingtai',
      description: '知行台本地日程与任务助手。先读上下文，再用这些工具名组织回复；知行台不会自动执行外部调用。',
      tools: [
        { name: 'get_today', description: '读取今天的日程、到期任务和习惯。', input_schema: { type: 'object', properties: {} } },
        { name: 'list_tasks', description: '列出未完成任务，可按状态或课程过滤。', input_schema: { type: 'object', properties: { status: { type: 'string', enum: ['todo', 'doing', 'done'] }, course: { type: 'string' } } } },
        { name: 'create_task', description: '建议新建一个任务；用户确认后再在知行台里录入。', input_schema: { type: 'object', properties: { title: { type: 'string' }, est: { type: 'number' }, due: { type: 'string' }, course: { type: 'string' }, priority: { type: 'number', enum: [0, 1, 2] } }, required: ['title'] } },
        { name: 'add_event', description: '建议新增一条日程；用户确认后再录入。', input_schema: { type: 'object', properties: { title: { type: 'string' }, date: { type: 'string' }, start: { type: 'string' }, end: { type: 'string' }, place: { type: 'string' } }, required: ['title', 'date', 'start', 'end'] } },
        { name: 'plan_day', description: '根据当前任务和空档，给出一天的排期建议。', input_schema: { type: 'object', properties: { date: { type: 'string' }, max_minutes: { type: 'number' } } } },
        { name: 'update_task', description: '建议修改已有任务；用户确认后再改。', input_schema: { type: 'object', properties: { id: { type: 'string' }, title: { type: 'string' }, due: { type: 'string' }, est: { type: 'number' }, priority: { type: 'number', enum: [0, 1, 2] } }, required: ['id'] } },
        { name: 'complete_task', description: '建议把一个任务标记完成；用户确认后再勾。', input_schema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] } },
        { name: 'add_note', description: '建议记一条事项；用户确认后再录入。', input_schema: { type: 'object', properties: { title: { type: 'string' }, content: { type: 'string' }, due: { type: 'string' } }, required: ['title'] } },
        { name: 'list_notes', description: '列出还没做完的事项。', input_schema: { type: 'object', properties: { limit: { type: 'number' } } } },
        { name: 'list_habits', description: '读取习惯和今天是否打卡。', input_schema: { type: 'object', properties: {} } },
        { name: 'check_habit', description: '建议给某个习惯打卡；用户确认后再打。', input_schema: { type: 'object', properties: { id: { type: 'string' }, date: { type: 'string' } }, required: ['id'] } },
        { name: 'add_money', description: '建议记一笔收支；用户确认后再录入。', input_schema: { type: 'object', properties: { amount: { type: 'number' }, type: { type: 'string', enum: ['out', 'in'] }, category: { type: 'string' }, note: { type: 'string' } }, required: ['amount', 'type'] } },
        { name: 'week_overview', description: '汇总未来 7 天的日程、截止任务和空档。', input_schema: { type: 'object', properties: {} } }
      ]
    }, null, 2);
    /* v5.84：同一套 ZxtApi 也开放成本地 REST（外壳 /api/*），这里算出给用户复制的地址（令牌和 MCP 同一个） */
    let restAddr = '';
    try { const ru = new URL(window.ZXT_MCP_URL || ''); restAddr = ru.origin + '/api?t=' + (ru.searchParams.get('t') || ''); } catch (_) { }
    U.modal({
      title: 'AI 工具接入',
      wide: true,
      body: `<p class="small muted" style="line-height:1.8;margin:0 0 10px">普通聊天客户端用上面这份上下文和工具清单就够了；支持 Streamable HTTP 的 MCP 客户端（Cherry Studio、MCP Inspector 等）可以直接连下面的本地地址，列工具、读今天、建任务、改删日程、习惯和倒数日增删改、批量操作都会落到知行台里。Claude Desktop 这类只支持命令启动的客户端，用「复制 stdio 配置」。工具清单只是说明书，MCP 地址才是真正可调用的接口。</p>
        ${window.ZXT_MCP_URL ? `<div class="mcp-box">
          <div class="mcp-head"><b>本地 MCP 服务</b><span id="mcpStat" class="mcp-stat">仅本机 · 需要令牌</span></div>
          <code id="mcpUrl" class="mcp-url">${U.esc(window.ZXT_MCP_URL)}</code>
          <div class="mcp-acts">
            <button class="btn btn-sm" id="aitCopyMcp">复制 MCP 地址</button>
            <button class="btn btn-sm" id="aitCopyMcpJson">复制客户端配置</button>
            ${window.ZXT_MCP_STDIO ? '<button class="btn btn-sm" id="aitCopyStdio" title="Claude Desktop 这类只支持命令启动的客户端用这个">复制 stdio 配置</button>' : ''}
            <button class="btn btn-sm" id="aitTestMcp">测一下</button>
            <button class="btn btn-sm" id="aitRotateToken" title="换掉当前令牌：旧地址和旧令牌立刻失效，已经接好的 AI 客户端 / 脚本要重新复制新地址">换一个令牌</button>
          </div>
          <p class="mcp-note">只监听 127.0.0.1，令牌存在本机数据目录（随时能点「换一个令牌」，旧的立刻失效）；关掉知行台服务就断开。调用会直接读写本地数据，不会上传到第三方。已提供 32 个工具（和 35 个 REST 接口同一套能力）、7 个资源、5 个提示词。写接口限流：每秒 40 次、短时可连发 120 次。</p>
          <label class="mcp-ro"><input type="checkbox" id="mcpReadOnly"> <span>只读模式：AI 只能看，不能改</span><em>默认关</em></label>
          <div class="mcp-audit" id="mcpAudit">最近调用：读取中…</div>
          ${restAddr ? `<div class="mcp-rest">
            <div class="mcp-head"><b>本地 REST API</b><span class="mcp-stat">给脚本 / 快捷指令 / Python 用</span></div>
            <code id="restUrl" class="mcp-url">${U.esc(restAddr)}</code>
            <div class="mcp-acts">
              <button class="btn btn-sm" id="aitCopyRest">复制 REST 地址</button>
              <button class="btn btn-sm" id="aitCopyRestDoc">复制接口速查</button>
            </div>
            <p class="mcp-note">和 MCP 共用令牌，同样只监听 127.0.0.1、同样受只读模式约束。写接口限流：每秒最多 40 次、短时可连发 120 次（超了返回 429 + Retry-After: 1），读接口不限。接口清单看 GET /api，OpenAPI 3 描述在 GET /api/openapi.json（可导入 Postman / Apifox）。</p>
          </div>` : ''}
        </div>` : '<p class="small muted" style="margin-top:10px">MCP 服务只在桌面版里提供。</p>'}
        <div class="ai-tool-grid">
          <label class="field"><span>今日上下文（可直接复制）</span><textarea id="aitCtx" rows="9" readonly>${U.esc(md)}</textarea></label>
          <label class="field"><span>工具清单（JSON）</span><textarea id="aitSpec" rows="9" readonly>${U.esc(spec)}</textarea></label>
        </div>`,
      footer: `<button class="btn" data-modal-close>关闭</button><button class="btn" id="aitCopyCtx">复制上下文</button><button class="btn" id="aitCopySpec">复制工具清单</button><button class="btn btn-primary" id="aitSave">存成 Markdown</button>`,
      onMount(el) {
        const copy = async (which) => {
          const ok = await U.copyText(which === 'ctx' ? md : spec);
          U.toast(ok ? (which === 'ctx' ? '今日上下文已复制' : '工具清单已复制') : '复制失败，可以手动选中文本复制', ok ? 'ok' : 'err');
        };
        U.$('#aitCopyCtx', el).onclick = () => copy('ctx');
        U.$('#aitCopySpec', el).onclick = () => copy('spec');
        const mcp = window.ZXT_MCP_URL || '';
        if (mcp) {
          const toolName = { get_today: '读今天', list_tasks: '列任务', create_task: '建任务', add_event: '加日程', plan_day: '排一天', update_task: '改任务', complete_task: '完成任务', add_note: '记事项', list_notes: '列事项', list_habits: '列习惯', check_habit: '打卡', add_money: '记一笔', week_overview: '周概览' };
          const loadAudit = async () => {
            const box = U.$('#mcpAudit', el);
            if (!box || !window.ZXT_MCP_AUDIT) return;
            try {
              const r = await fetch(window.ZXT_MCP_AUDIT);
              const j = await r.json();
              const rows = (j && j.items ? j.items : []).slice(-3).reverse();
              if (!rows.length) { box.textContent = '最近调用：还没有外部调用。连上后，AI 每次读写都会记在这里。'; return; }
              box.innerHTML = '最近调用：' + rows.map(x => {
                const d = new Date(Number(x.t) || 0);
                const hm = isNaN(d) ? '' : String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
                const label = toolName[x.tool] || (String(x.tool || '').indexOf('rest.') === 0 ? 'REST·' + String(x.tool).slice(5) : x.tool) || '未知工具';
                return `<b title="${U.esc(x.tool || '')}">${U.esc(label)}</b> ${U.esc(hm)} · ${x.ok ? '成功' : '失败'}`;
              }).join('　｜　');
            } catch (_) { box.textContent = '最近调用：读取失败，不影响 MCP 使用。'; }
          };
          loadAudit();
          const ro = U.$('#mcpReadOnly', el);
          if (ro && window.ZXT_MCP_CONFIG) {
            fetch(window.ZXT_MCP_CONFIG).then(r => r.json()).then(j => { ro.checked = !!(j && j.readOnly); }).catch(() => {});
            ro.onchange = async () => {
              const want = ro.checked;
              ro.disabled = true;
              try {
                const r = await fetch(window.ZXT_MCP_CONFIG + '&ro=' + (want ? 1 : 0), { method: 'POST' });
                const j = await r.json();
                ro.checked = !!(j && j.readOnly);
                U.toast(j && j.readOnly ? '已开启只读模式：AI 只能看，不能改' : '已关闭只读模式：AI 可以改数据', 'ok');
              } catch (e) {
                ro.checked = !want;
                U.toast('切换失败：' + (e && e.message ? e.message : e), 'err');
              } finally { ro.disabled = false; }
            };
          }
          const bRotate = U.$('#aitRotateToken', el);
          if (bRotate) bRotate.onclick = async () => {
            const okSure = await U.confirmBox('换一个新的令牌？', '换完以后旧地址和旧令牌立刻失效，已经接好的 AI 客户端、脚本要重新复制新地址。你自己的数据不受影响。', { okText: '换一个', danger: true });
            if (!okSure) return;
            if (!window.ZxtDesk || !window.ZxtDesk.rotateMcpToken) { U.toast('只有桌面版能换令牌', 'warn'); return; }
            const prevLabel = bRotate.textContent;
            bRotate.disabled = true;
            bRotate.textContent = '换着…';
            window.ZxtDesk.rotateMcpToken((res) => {
              bRotate.disabled = false;
              bRotate.textContent = prevLabel;
              if (!res || !res.ok) { U.toast('换令牌失败：' + ((res && res.error) || '未知原因'), 'err'); return; }
              try { App.closeAllModals(); } catch (_) { }
              ViewSettings.openAiTools();
              U.toast('令牌已换新：旧的已失效，新地址已经填好', 'ok');
            });
          };
          U.$('#aitCopyMcp', el).onclick = async () => {
            const ok = await U.copyText(mcp);
            U.toast(ok ? 'MCP 地址已复制' : '复制失败，可以手动选中地址', ok ? 'ok' : 'err');
          };
          U.$('#aitCopyMcpJson', el).onclick = async () => {
            const conf = JSON.stringify({ mcpServers: { zhixingtai: { url: mcp, transport: 'http' } } }, null, 2);
            const ok = await U.copyText(conf);
            U.toast(ok ? '客户端配置已复制，粘到 MCP 设置里' : '复制失败，可以手动复制', ok ? 'ok' : 'err');
          };
          /* v5.84：本地 REST 地址与接口速查（令牌同 MCP） */
          const restAddr2 = (() => { try { const ru = new URL(mcp); return { base: ru.origin + '/api', tok: ru.searchParams.get('t') || '' }; } catch (_) { return null; } })();
          if (restAddr2) {
            const rBase = restAddr2.base, rTok = restAddr2.tok;
            const restDoc = [
              '知行台 · 本地 REST API 速查（只监听 127.0.0.1）',
              '基址：' + rBase + '　令牌：每条地址后加 ?t=' + rTok + '，或请求头 Authorization: Bearer <令牌>',
              '成功直接返回数据 JSON；失败返回 {"ok":false,"error":"原因"}，HTTP 400 / 404 / 405 等',
              '写接口限流：每秒最多 40 次、短时可连发 120 次，超了 429 + Retry-After: 1（读接口不限）',
              '令牌换新：设置 → AI 工具接入 →「换一个令牌」，旧地址立刻失效（zxt 读 mcp-url.txt 自动跟着换）',
              '',
              'GET    /today                         今天的日程 / 任务 / 事项 / 习惯 / 记账',
              'GET    /tasks?status=todo&course=&due_before=&limit=50   列任务（status=todo|doing|done|all）',
              'POST   /tasks                         建任务 {"title":"写实验报告","due":"2026-12-31","est":90,"priority":1}',
              'GET    /tasks/{id}                    看一条任务',
              'PATCH  /tasks/{id}                    改任务 {"due":"2027-01-02","priority":0,"steps":["查资料","写正文"],"desc":"…","links":["https://…"]}',
              'POST   /tasks/{id}/complete           完成任务（重复任务自动生成下一条）',
              'GET    /events?from=&to=              按日期段列日程（默认今天起 7 天，最多 61 天）',
              'POST   /events                        加日程 {"title":"组会","date":"2026-12-30","start":"14:00","end":"16:00"}',
              'PATCH  /events/{id}                   改日程 {"start":"15:00","place":"3 教"}',
              'GET    /notes?include_done=false&limit=50   列事项',
              'POST   /notes                         记事项 {"title":"问问老师","content":"…"}',
              'GET    /habits                        列习惯（今天是否打卡、连续天数）',
              'POST   /habits                        建习惯 {"name":"早起","icon":"🌅","target":7,"remind":"07:00"}',
              'PATCH  /habits/{id}                   改习惯 {"target":5}　　DELETE /habits/{id} 删习惯',
              'POST   /habits/{id}/check             打卡 {"date":"2026-12-29"}',
              'POST   /money                         记一笔 {"amount":12.5,"type":"out","category":"餐饮"}',
              'GET    /week                          周概览（未来 7 天）',
              'GET    /stats?days=30                 统计',
              'GET    /search?q=作业&scope=all&limit=30   搜索（scope=all|task|note|event）',
              'GET    /plan?horizon=1                排期建议（只算不写）',
              'GET    /api                           接口清单　　GET /api/openapi.json　OpenAPI 3 描述',
              '',
              'DELETE /tasks/{id}                    删任务（进回收站）　　DELETE /events/{id}    删日程',
              'PATCH  /notes/{id}                    改事项 {"done":true} 或 {"title":"…","pinned":true,"tags":["考试"]}　　DELETE /notes/{id} 删事项',
              'POST   /habits/{id}/uncheck           取消打卡 {"date":"2026-12-29"}',
              'GET    /money?month=2026-12             月度收支（默认本月，含分类汇总和明细）',
              'GET    /countdowns                    倒数日（含下一次日期和剩余天数）',
              'POST   /countdowns                    建倒数日 {"title":"期末","date":"2027-01-10","yearly":false}',
              'PATCH  /countdowns/{id}               改倒数日 {"date":"2027-01-12"}　　DELETE /countdowns/{id} 删倒数日',
              'POST   /batch                         批量 {"resource":"tasks","op":"complete","ids":["tk_1","tk_2"]}（resource=tasks|events|notes|habits|countdowns，op=complete|delete|update）',
              '',
              'curl 例子（cmd.exe 里跑）：',
              'curl.exe "' + rBase + '/today?t=' + rTok + '"',
              'curl.exe -X POST "' + rBase + '/tasks?t=' + rTok + '" -H "Content-Type: application/json" -d "{\\"title\\":\\"写实验报告\\",\\"due\\":\\"2026-12-31\\"}"',
              'PowerShell 例子：$h=@{Authorization="Bearer ' + rTok + '"}; Invoke-RestMethod "' + rBase + '/today" -Headers $h'
            ].join('\n');
            const bRest = U.$('#aitCopyRest', el);
            if (bRest) bRest.onclick = async () => {
              const ok = await U.copyText(rBase + '?t=' + rTok);
              U.toast(ok ? 'REST 地址已复制（按接口速查把 /api 换成 /api/today 这类路径）' : '复制失败，可以手动选中地址', ok ? 'ok' : 'err');
            };
            const bRestDoc = U.$('#aitCopyRestDoc', el);
            if (bRestDoc) bRestDoc.onclick = async () => {
              const ok = await U.copyText(restDoc);
              U.toast(ok ? '接口速查已复制' : '复制失败，可以手动复制', ok ? 'ok' : 'err');
            };
          }
          const stdio = U.$('#aitCopyStdio', el);
          if (stdio) stdio.onclick = async () => {
            const stdioPath = String(window.ZXT_MCP_STDIO || '');
            const conf = /\.js$/i.test(stdioPath)
              ? JSON.stringify({ mcpServers: { zhixingtai: { command: 'node', args: [stdioPath] } } }, null, 2)
              : JSON.stringify({ mcpServers: { zhixingtai: { command: 'powershell.exe', args: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', stdioPath] } } }, null, 2);
            const ok = await U.copyText(conf);
            U.toast(ok ? 'stdio 配置已复制，粘到 Claude Desktop 的 mcpServers 里' : '复制失败，可以手动复制', ok ? 'ok' : 'err');
          };
          U.$('#aitTestMcp', el).onclick = async () => {
            const stat = U.$('#mcpStat', el);
            if (stat) stat.textContent = '正在测…';
            try {
              const r = await fetch(mcp, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) });
              const j = await r.json();
              const n = j && j.result && j.result.tools ? j.result.tools.length : 0;
              if (stat) stat.textContent = n ? ('通了 · ' + n + ' 个工具') : '服务有响应，但没读到工具';
              U.toast(n ? ('MCP 正常，' + n + ' 个工具可用') : 'MCP 有响应，但没有工具', n ? 'ok' : 'warn');
              loadAudit();
            } catch (e) {
              if (stat) stat.textContent = '连接失败';
              U.toast('MCP 连接失败：' + (e && e.message ? e.message : e), 'err');
            }
          };
        }
        U.$('#aitSave', el).onclick = () => {
          const name = `知行台-今日上下文-${iso}.md`;
          if (window.ZxtDesk && window.ZxtDesk.saveText) window.ZxtDesk.saveText(name, md, p => U.toast(p ? '已存到数据目录/exports' : '保存失败', p ? 'ok' : 'err'));
          else U.download(name, md, 'text/markdown');
        };
      }
    });
  },

  openPhone() {
    const url = window.ZXT_PHONE_URL;
    if (!url) {
      U.modal({
        title: '手机传文件',
        body: '<p class="small muted" style="line-height:1.9;margin:0">这个功能只在桌面版可用：电脑会开一个局域网小服务，手机扫码就能传。网页版没有本机文件入口。</p>',
        footer: '<button class="btn btn-primary" data-modal-close>知道了</button>'
      });
      return;
    }
    let host = '';
    try { host = new URL(url).host; } catch (_) { host = url; }
    U.modal({
      title: '手机传文件',
      body: `<p class="small muted" style="line-height:1.8;margin:0 0 12px">手机和电脑连同一个 Wi-Fi，用相机或微信扫下面的码。传上来的照片、视频、PDF、Word、Excel、PPT、压缩包会自动进入「投喂」预览，确认后再入库。</p>
        <div class="phone-box">
          <div id="phoneQr" class="phone-qr"><span class="small muted">正在生成二维码…</span></div>
          <div class="phone-info">
            <b>手机浏览器打开</b>
            <div class="phone-url" id="phoneUrl">${U.esc(url)}</div>
            <p class="small muted">地址只对这次启动有效，关掉知行台就失效；文件只走局域网，不经过云端。</p>
            <div class="phone-actions"><button class="btn btn-sm" id="phoneCopy">复制地址</button><button class="btn btn-sm" id="phoneOpen">在电脑上预览</button></div>
          </div>
        </div>
        <div class="phone-note">
          <b>打不开时看这里</b>
          <span>1. Windows 防火墙第一次弹窗时点「允许访问」；<br>2. 手机别连访客 Wi-Fi，访客网络通常会把设备隔开；<br>3. 电脑换了 Wi-Fi 或 IP 变了，关掉这个窗口重新打开，地址会更新。</span>
        </div>`,
      footer: `<button class="btn" data-modal-close>关闭</button>`,
      onMount(el) {
        const box = U.$('#phoneQr', el);
        if (box && window.QRCode) {
          box.innerHTML = '';
          try {
            new QRCode(box, { text: url, width: 176, height: 176, colorDark: '#1b1630', colorLight: '#ffffff', correctLevel: QRCode.CorrectLevel.M });
          } catch (_) { box.textContent = '二维码生成失败，可以直接复制地址'; }
        } else if (box) {
          box.innerHTML = '<span class="small muted">二维码组件没加载，直接复制地址即可</span>';
        }
        const cp = U.$('#phoneCopy', el);
        if (cp) cp.onclick = async () => {
          const ok = await U.copyText(url);
          U.toast(ok ? '手机传文件地址已复制' : '复制失败，可以手动选中地址', ok ? 'ok' : 'err');
        };
        const op = U.$('#phoneOpen', el);
        if (op) op.onclick = () => window.open(url, '_blank');
      }
    });
  },

  openTemplates() {
    const self = this;
    const build = () => {
      const tasks = DB.templateList('tasks');
      const events = DB.templateList('events');
      const row = (type, x) => `<div class="mini-item">
        <span class="dot ${type === 'tasks' ? 'mid' : 'lo'}"></span>
        <div class="txt"><b>${U.esc(x.name || x.title || '未命名')}</b><span>${type === 'tasks'
          ? U.esc((x.course || '通用') + ' · 约 ' + U.fmtDur(x.est || 60) + ((x.steps || []).length ? ' · ' + x.steps.length + ' 步' : '') + (x.desc ? ' · 带要求' : ''))
          : U.esc((x.type || '安排') + ' · ' + U.fmtDur(x.min || 60) + (x.place ? ' · ' + x.place : ''))}</span></div>
        <button class="icon-btn" data-tpl-del="${type}:${x.id}" title="删掉这个模板" aria-label="删掉这个模板">✕</button>
      </div>`;
      return `<div class="small muted" style="margin:-2px 0 8px">模板只存标题、时长、步骤和要求，不占日程；新建时点一下就会填进去。</div>
        <b class="small">任务模板 ${tasks.length}</b>
        ${tasks.length ? tasks.map(x => row('tasks', x)).join('') : '<div class="empty" style="padding:12px">还没有任务模板。新建任务时点「存成模板」就会出现在这里。</div>'}
        <b class="small" style="display:block;margin-top:14px">日程模板 ${events.length}</b>
        ${events.length ? events.map(x => row('events', x)).join('') : '<div class="empty" style="padding:12px">还没有日程模板。新建日程时点「存成模板」就会出现在这里。</div>'}`;
    };
    U.modal({
      title: '我的模板',
      wide: true,
      body: build(),
      footer: `<button class="btn btn-primary" data-modal-close>关掉</button>`,
      onMount(el, close) {
        el.querySelectorAll('[data-tpl-del]').forEach(b => {
          b.onclick = () => {
            const [type, id] = b.dataset.tplDel.split(':');
            DB.deleteTemplate(type, id);
            close();
            setTimeout(() => self.openTemplates(), 40);
          };
        });
      }
    });
  },
  openNotices() {
    const self = this;
    const build = () => {
      const list = (DB.state.notices || []).slice(0, 40);
      if (!list.length) return '<div class="empty" style="padding:22px">还没有提醒记录。日程、任务、习惯弹过之后，这里会留一条，错过也能翻回来。</div>';
      return `<div class="small muted" style="margin:-2px 0 8px">最近 ${list.length} 条，只存在本机；点标题可以直接去对应页面。</div>` +
        list.map(n => {
          const when = new Date(Number(n.at) || Date.now());
          const day = U.isoDate(when);
          const hm = U.pad2(when.getHours()) + ':' + U.pad2(when.getMinutes());
          return `<div class="mini-item link" data-ntc-view="${(() => {
            const t = String(n.title || '');
            if (/打卡|习惯/.test(t)) return 'habit';
            if (/任务|该做/.test(t)) return 'study';
            if (/事项|别忘了/.test(t)) return 'notes';
            if (/日程|开始|出门|会议/.test(t)) return 'calendar';
            return 'today';
          })()}">
            <span class="dot ${day === U.todayISO() ? 'mid' : 'lo'}"></span>
            <div class="txt"><b>${U.esc(n.title || '提醒')}</b><span>${U.esc(n.body || '')}</span>
              <em class="small muted" style="font-style:normal">${U.fmtShort(day)} ${hm}</em></div>
          </div>`;
        }).join('');
    };
    U.modal({
      title: '提醒历史',
      wide: true,
      body: build(),
      footer: `<button class="btn btn-danger" id="ntcClear">清空历史</button><button class="btn btn-primary" data-modal-close>关掉</button>`,
      onMount(el, close) {
        el.querySelectorAll('[data-ntc-view]').forEach(x => {
          x.onclick = () => {
            close();
            try { App.goto(x.dataset.ntcView); } catch (_) { }
          };
        });
        const b = el.querySelector('#ntcClear');
        if (b) b.onclick = async () => {
          if (await U.confirmBox('清空提醒历史', '只清空这份记录，不影响日程、任务和提醒设置。', { danger: true, okText: '清空' })) {
            DB.clearNotices();
            close();
            setTimeout(() => self.openNotices(), 40);
          }
        };
      }
    });
  },

  mount() {
    const c = U.$('#cityInput');
    if (c) c.onchange = () => {
      const v = c.value.trim().slice(0, 20) || '福州';
      DB.state.settings.city = v;
      DB.commit();
      if (typeof Weather !== 'undefined') Weather.refresh();
      U.toast('城市已改成 ' + v, 'ok');
    };
    const qs = U.$('#quietStart'), qe = U.$('#quietEnd');
    const saveQuiet = () => {
      DB.state.settings.quietStart = (qs && qs.value) || '22:00';
      DB.state.settings.quietEnd = (qe && qe.value) || '08:00';
      DB.commit();
      U.toast(`免打扰：${DB.state.settings.quietStart} – ${DB.state.settings.quietEnd}`, 'ok');
    };
    if (qs) qs.onchange = saveQuiet;
    if (qe) qe.onchange = saveQuiet;
    const ws = U.$('#workStart'), we = U.$('#workEnd');
    const saveWork = () => {
      const a = (ws && ws.value) || '08:00';
      const b = (we && we.value) || '22:00';
      if (U.toMin(a) === U.toMin(b)) { U.toast('开始和结束不能一样', 'warn'); return; }
      DB.state.settings.workStart = a;
      DB.state.settings.workEnd = b;
      DB.commit();
      U.toast(`工作时段：${a} – ${b}`, 'ok');
    };
    if (ws) ws.onchange = saveWork;
    if (we) we.onchange = saveWork;
    U.$$('.work-day').forEach(btn => {
      btn.onclick = () => {
        const s = DB.state.settings;
        let days = Array.isArray(s.workDays) ? s.workDays.map(Number) : [0, 1, 2, 3, 4, 5, 6];
        const d = Number(btn.dataset.workday);
        days = days.indexOf(d) >= 0 ? days.filter(x => x !== d) : days.concat(d).sort((a, b) => a - b);
        s.workDays = days;
        DB.commit();
        btn.classList.toggle('on', days.indexOf(d) >= 0);
        btn.setAttribute('aria-pressed', days.indexOf(d) >= 0 ? 'true' : 'false');
      };
    });
    const sv = U.$('#speakVoice');
    if (sv) {
      const fillVoices = () => {
        const list = (() => { try { return window.speechSynthesis ? window.speechSynthesis.getVoices() : []; } catch (_) { return []; } })();
        if (!list.length) return;
        const cur = DB.state.settings.speakVoice || '';
        sv.innerHTML = '<option value="">系统默认</option>' + list.map(v =>
          `<option value="${U.esc(v.name)}"${cur === v.name ? ' selected' : ''}>${U.esc(v.name)} · ${U.esc(v.lang)}</option>`).join('');
        if (cur && list.some(v => v.name === cur)) sv.value = cur;
      };
      fillVoices();
      try {
        if (window.speechSynthesis) {
          window.speechSynthesis.onvoiceschanged = fillVoices;
          setTimeout(fillVoices, 350);
        }
      } catch (_) { }
      sv.onchange = () => {
        DB.state.settings.speakVoice = sv.value;
        DB.commit();
        U.toast(sv.value ? '朗读声音已换成 ' + sv.value : '朗读声音已改回系统默认', 'ok');
      };
    }
  }
};