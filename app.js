/* =========================================================
   双基地联动 · 对战计分台
   规则实现：机器人 50 / 基地 70，代偿 0.6（缓冲 0.3），复活 = 基地×0.4
   ========================================================= */
(function () {
  'use strict';

  const KEY = 'dbcg-score-v1';
  const R_MAX = 50, B_MAX = 70, REVIVE_FLOOR = 20;

  const STATUS = [
    { k: 'imprison',     n: '禁锢',       d: '跳过下一个完整回合' },
    { k: 'weaponFail',   n: '武器失灵',   d: '本回合进攻卡伤害减半' },
    { k: 'resourceLock', n: '资源封锁',   d: '不能回血/埋伏/情报/回收' },
    { k: 'overload',     n: '弹药超载',   d: '下一张进攻卡 +20' },
    { k: 'buffer',       n: '代偿缓冲',   d: '下次复活代偿 0.6→0.3' },
    { k: 'decoy',        n: '诱饵替身',   d: '替敌方下一次进攻卡挡伤' },
    { k: 'intel',        n: '情报调遣',   d: '手牌上限临时 10' }
  ];

  const PLAY_TYPES = [
    { k: 'attack',  n: '进攻卡', lim: 2 },
    { k: 'heal',    n: '回血卡', lim: 1 },
    { k: 'barrier', n: '临时屏障', lim: 1 },
    { k: 'intel',   n: '情报调遣', lim: 1 },
    { k: 'overload',n: '弹药超载', lim: 1 },
    { k: 'buffer',  n: '代偿缓冲', lim: 1 },
    { k: 'trap',    n: '路径陷阱', lim: 9 },
    { k: 'box',     n: '战场盲盒', lim: 9 },
    { k: 'other',   n: '其他诡计', lim: 9 }
  ];

  /* ---------------- state ---------------- */
  function newPlayer(name) {
    return {
      name, robot: R_MAX, base: B_MAX, shield: 0, wrecked: false,
      st: { imprison: false, weaponFail: false, resourceLock: false, overload: false, buffer: false, decoy: false, intel: false },
      ambush: [], immune: 2, rewind: 1,
      hand: [], discard: [], lastPlayed: [],
      played: { attack: 0, heal: 0, barrier: 0, intel: 0, overload: 0, buffer: 0, trap: 0, box: 0, other: 0 }
    };
  }
  function newState() {
    return {
      turn: 1, active: 'A', first: 'A', brutal: false, over: false,
      P: { A: newPlayer('玩家 A'), B: newPlayer('玩家 B') },
      log: [], sheet: [],
      stat: { dmg: 0, heal: 0, cards: [], rand: '' },
      rewoundTurns: []
    };
  }

  let S = migrate(load()) || newState();
  let history = [];            // 撤销栈
  let ui = { attacker: 'A', weapon: 30, healer: 'A', dice: null };

  // 旧存档兼容：补齐新增字段
  function migrate(s) {
    if (!s || !s.P) return null;
    ['A', 'B'].forEach(p => {
      const d = newPlayer('');
      Object.keys(d).forEach(k => { if (s.P[p][k] === undefined) s.P[p][k] = d[k]; });
    });
    return s;
  }

  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function pure() { const c = clone(S); delete c._cur; delete c._prev; return c; }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) {} }
  function load() { try { const r = localStorage.getItem(KEY); return r ? JSON.parse(r) : null; } catch (e) { return null; } }
  function snap() { history.push(clone(S)); if (history.length > 60) history.shift(); }
  const other = p => (p === 'A' ? 'B' : 'A');
  const nm = p => S.P[p].name || ('玩家 ' + p);

  /* ---------------- log ---------------- */
  function log(html, cls) {
    const t = new Date().toLocaleTimeString('zh-CN', { hour12: false });
    S.log.unshift({ t, html, cls: cls || '' });
    if (S.log.length > 400) S.log.pop();
  }

  function toast(msg, type) {
    const w = document.getElementById('toastWrap');
    const d = document.createElement('div');
    d.className = 'toast ' + (type || '');
    d.textContent = msg;
    w.appendChild(d);
    setTimeout(() => { d.style.opacity = '0'; d.style.transition = '.3s'; }, 1700);
    setTimeout(() => d.remove(), 2050);
  }

  /* =========================================================
     核心：伤害结算链
     ========================================================= */
  function dealDamage(target, amount, opt) {
    opt = opt || {};
    const P = S.P[target];
    const steps = [];
    let dmg = amount;

    // 1) 诱饵替身（仅进攻卡伤害）
    if (P.st.decoy && opt.isAttackCard) {
      P.st.decoy = false;
      steps.push(`诱饵替身承受全部 <em>${dmg}</em> 点并被击碎`);
      return { steps, toRobot: 0, toBase: 0, blocked: true };
    }

    // 2) 临时屏障（护盾不触发代偿）
    let toRobot = 0, toBase = 0, comp = 0, revive = null, wrecked = false;
    if (P.shield > 0 && !P.wrecked) {
      const absorb = Math.min(P.shield, dmg);
      P.shield -= absorb; dmg -= absorb;
      steps.push(`护盾吸收 <em>${absorb}</em>（剩余护盾 ${P.shield}）`);
    }

    if (dmg <= 0) return { steps, toRobot: 0, toBase: 0 };

    // 3) 机器人承伤 / 基地直伤
    if (!P.wrecked && P.robot > 0 && !opt.pierce) {
      const loss = Math.min(P.robot, dmg);
      P.robot -= loss; toRobot = loss;
      steps.push(`机器人承受 <em>${loss}</em> → 剩余 ${P.robot}`);
      if (dmg > loss) steps.push(`溢出 ${dmg - loss} 点不穿透，被吸收`);

      if (P.robot === 0) {
        // 4) 基地代偿
        const ratio = P.st.buffer ? 0.3 : 0.6;
        if (P.st.buffer) { P.st.buffer = false; steps.push('代偿缓冲生效：比例 0.6 → <em>0.3</em>'); }
        comp = Math.round(loss * ratio);
        P.base -= comp; toBase += comp;
        steps.push(`机器人瘫痪，基地代偿 ${loss} × ${ratio} = <em>${comp}</em> → 基地 ${Math.max(0, P.base)}`);

        if (P.base <= 0) {
          steps.push('基地归零');
        } else if (P.base < REVIVE_FLOOR) {
          P.wrecked = true; wrecked = true;
          steps.push(`基地 ${P.base} &lt; ${REVIVE_FLOOR}，<em>无法复活 · 永久瘫痪</em>`);
          if (S.brutal) steps.push('残酷模式：直接判负');
        } else {
          revive = Math.min(R_MAX, Math.round(P.base * 0.4));
          P.robot = revive;
          steps.push(`复活：${P.base} × 0.4 = <em>${revive}</em> 血重新上场`);
        }
      }
    } else {
      P.base -= dmg; toBase += dmg;
      steps.push(`${opt.pierce ? '穿透伤害' : '机器人已瘫痪'}，基地直接承受 <em>${dmg}</em> → ${Math.max(0, P.base)}`);
    }

    P.base = Math.min(B_MAX, P.base);
    P.robot = Math.max(0, Math.min(R_MAX, P.robot));
    return { steps, toRobot, toBase, wrecked };
  }

  function checkOver() {
    if (S.over) return;
    const a = S.P.A.base <= 0, b = S.P.B.base <= 0;
    const brutalA = S.brutal && S.P.A.wrecked, brutalB = S.brutal && S.P.B.wrecked;
    if ((a || brutalA) && (b || brutalB)) return showWinner('平局', '双方基地在同一次结算中同时归零');
    if (a || brutalA) return showWinner(nm('B') + ' 胜利', `${nm('A')} ${a ? '基地血量归零' : '残酷模式：基地 <20 且机器人阵亡'}`);
    if (b || brutalB) return showWinner(nm('A') + ' 胜利', `${nm('B')} ${b ? '基地血量归零' : '残酷模式：基地 <20 且机器人阵亡'}`);
  }
  function showWinner(title, sub) {
    S.over = true;
    document.getElementById('wtitle').textContent = title;
    document.getElementById('wsub').innerHTML = sub;
    document.getElementById('winnerBox').hidden = false;
    log(`<b>🏁 ${title}</b> — ${sub}`, 'big');
  }

  /* =========================================================
     机器人卡牌接入：收卡 → 手牌 → 一键结算
     ========================================================= */
  let uid = 1;
  const CD = () => window.CARD_DB || {};

  function handLimit(p) { return S.P[p].st.intel ? 10 : 8; }

  function receiveCard(p, id, action, src) {
    const c = CD()[id];
    if (!c) return toast('未知卡牌编号：' + id, 'err');
    if (p !== 'A' && p !== 'B') p = 'A';
    snap();
    if (action === 'discard') {
      S.P[p].discard.push(id);
      log(`🤖 ${src || '机器人'} 上报：<b>${nm(p)}</b> 弃置 ${c.ico} <em>${c.n}</em>`, 'sys');
      render(); return;
    }
    if (action === 'play') {
      S.P[p].hand.push({ u: uid++, id });
      render();
      playCard(p, S.P[p].hand[S.P[p].hand.length - 1].u, true);
      return;
    }
    S.P[p].hand.push({ u: uid++, id });
    const over = S.P[p].hand.length > handLimit(p);
    log(`🤖 ${src || '机器人'} 上报：<b>${nm(p)}</b> 获得 ${c.ico} <em>${c.n}</em>（手牌 ${S.P[p].hand.length}/${handLimit(p)}）${over ? ' ⚠ 已超手牌上限，回合结束需弃牌' : ''}`, 'sys');
    if (over) toast(`${nm(p)} 手牌超过上限 ${handLimit(p)} 张`, 'err');
    const el = document.querySelector(`[data-hand="${p}"]`);
    if (el) { el.classList.remove('got'); void el.offsetWidth; el.classList.add('got'); }
    render();
  }

  /* 打出一张手牌：按卡牌类型自动执行规则结算 */
  function playCard(p, u, fromRobot) {
    const P = S.P[p], i = P.hand.findIndex(x => x.u === u);
    if (i < 0) return;
    const id = P.hand[i].id, c = CD()[id];
    if (S.over) return toast('对局已结束', 'err');

    // 合法性检查
    const isReaction = (c.t === 'immune' || c.t === 'rewind');
    if (!isReaction && S.active !== p) {
      if (!confirm(`现在是 ${nm(S.active)} 的回合，确定让 ${nm(p)} 打出「${c.n}」吗？`)) return;
    }
    if (P.st.imprison && !isReaction) return toast('禁锢状态：本回合不能出牌', 'err');
    if (P.st.resourceLock && ['heal', 'trap', 'intel', 'recycle'].indexOf(c.t) >= 0)
      return toast(`资源封锁：本回合不能使用${c.n}`, 'err');

    snap();
    const foe = other(p);
    let consumed = true, countKey = 'other';

    switch (c.t) {
      case 'attack': {
        countKey = 'attack';
        let dmg = c.v;
        let tag = '';
        if (P.st.overload) { dmg += 20; P.st.overload = false; tag += ' ＋弹药超载'; }
        if (P.st.weaponFail) { dmg = Math.round(dmg / 2); tag += ' <s>武器失灵÷2</s>'; }
        const hasAmbush = S.P[foe].ambush.length > 0 && c.v >= 40;
        if (hasAmbush) {
          log(`<b>${nm(p)}</b> 使用 ${c.ico} <em>${c.n}</em>（高级路径）${tag}<br>　⚠ ${nm(foe)} 高级路径存在 ${S.P[foe].ambush.length} 张埋伏卡，请先点击埋伏槽结算埋伏效果`, 'big');
          P.played.attack++;
          P.discard.push(id); P.hand.splice(i, 1); P.lastPlayed.push(id);
          S.stat.cards.push(c.n);
          render(); return;
        }
        const r = dealDamage(foe, dmg, { isAttackCard: true });
        log(`<b>${nm(p)}</b> 使用 ${c.ico} <em>${c.n}</em>（${c.path}）${tag} → 对 ${nm(foe)} 造成 <em>${dmg}</em> 点<br>　${r.steps.join('<br>　')}`, 'dmg');
        S.stat.dmg += dmg; flash(foe);
        break;
      }
      case 'heal':
        countKey = 'heal';
        applyHeal(p, c.v, `${c.ico} ${c.n}`);
        break;
      case 'shield':
        countKey = 'barrier';
        P.shield = Math.min(30, P.shield + c.v);
        log(`<b>${nm(p)}</b> 打出 ${c.ico} <em>${c.n}</em>：机器人获得 ${c.v} 点护盾`, 'sys');
        break;
      case 'trap':
      case 'box': {
        if (c.t === 'box') {
          const amb = confirm(`「${c.n}」要埋伏到高级路径吗？\n\n确定 = 埋伏\n取消 = 立刻打出并掷 D10`);
          if (!amb) {
            countKey = 'box';
            log(`<b>${nm(p)}</b> 直接打出 ${c.ico} <em>${c.n}</em>，请掷 D10 判定`, 'big');
            rollDice(); break;
          }
        }
        countKey = c.t === 'trap' ? 'trap' : 'box';
        if (P.ambush.length >= 2) { P.ambush.shift(); log(`　埋伏超上限，弃掉最早放置的一张`); }
        P.ambush.push({ type: c.t === 'trap' ? 'trap' : 'box', fort: false });
        log(`<b>${nm(p)}</b> 在高级路径埋伏 ${c.ico} <em>${c.n}</em>`, 'sys');
        break;
      }
      case 'immune':
        if (P.immune <= 0) { toast('绝境免伤已用完', 'err'); return; }
        P.immune--;
        log(`<b>${nm(p)}</b> 使用 ${c.ico} <em>${c.n}</em>：无效化敌方下一张进攻卡全部伤害（剩余 ${P.immune} 次，不计出牌上限）`, 'big');
        consumed = true; countKey = null;
        break;
      case 'debuff': {
        const k = id === 'WF' ? 'weaponFail' : 'resourceLock';
        S.P[foe].st[k] = true;
        log(`<b>${nm(p)}</b> 对 ${nm(foe)} 使用 ${c.ico} <em>${c.n}</em>：${STATUS.find(s => s.k === k).d}`, 'sys');
        break;
      }
      case 'intel':
        countKey = 'intel'; P.st.intel = true;
        log(`<b>${nm(p)}</b> 使用 ${c.ico} <em>${c.n}</em>：额外抽 2 张，手牌上限临时 10`, 'sys');
        break;
      case 'recycle': {
        const pool = P.discard.filter(x => CD()[x] && CD()[x].recycle);
        if (!pool.length) { toast('弃牌区没有可回收的普通卡', 'err'); return; }
        const list = pool.map((x, n) => `${n + 1}. ${CD()[x].n}`).join('\n');
        const pick = prompt(`废料回收 —— 选择要取回的卡牌序号：\n${list}`, '1');
        const n = parseInt(pick, 10);
        if (!n || n < 1 || n > pool.length) { toast('已取消', 'err'); return; }
        const got = pool[n - 1];
        P.discard.splice(P.discard.indexOf(got), 1);
        P.hand.push({ u: uid++, id: got });
        log(`<b>${nm(p)}</b> 使用 ${c.ico} <em>${c.n}</em>：从弃牌区取回 ${CD()[got].ico} ${CD()[got].n}`, 'sys');
        break;
      }
      case 'overload':
        countKey = 'overload'; P.st.overload = true;
        log(`<b>${nm(p)}</b> 使用 ${c.ico} <em>${c.n}</em>：下一张进攻卡 +20`, 'sys');
        break;
      case 'fortify':
        if (!P.ambush.length) { toast('场上没有可加固的埋伏卡', 'err'); return; }
        P.ambush.forEach(a => a.fort = true);
        log(`<b>${nm(p)}</b> 使用 ${c.ico} <em>${c.n}</em>：${P.ambush.length} 张埋伏卡获得加固标记`, 'sys');
        break;
      case 'decoy':
        if (P.st.decoy) { toast('场上已有诱饵替身', 'err'); return; }
        P.st.decoy = true;
        log(`<b>${nm(p)}</b> 使用 ${c.ico} <em>${c.n}</em>：替身将承受敌方下一次进攻卡伤害`, 'sys');
        break;
      case 'copy': {
        const pool = (S.P[foe].lastPlayed || []).filter(x => CD()[x] && CD()[x].copy);
        if (!pool.length) { toast(`${nm(foe)} 上回合没有可复制的普通卡`, 'err'); return; }
        const list = pool.map((x, n) => `${n + 1}. ${CD()[x].n}`).join('\n');
        const pick = prompt(`卡牌复制 —— 复制 ${nm(foe)} 上回合打出的：\n${list}`, '1');
        const n = parseInt(pick, 10);
        if (!n || n < 1 || n > pool.length) { toast('已取消', 'err'); return; }
        const got = pool[n - 1];
        P.hand.push({ u: uid++, id: got });
        log(`<b>${nm(p)}</b> 使用 ${c.ico} <em>${c.n}</em>：复制 ${CD()[got].n} 并立刻可用`, 'sys');
        break;
      }
      case 'buffer':
        countKey = 'buffer'; P.st.buffer = true;
        log(`<b>${nm(p)}</b> 使用 ${c.ico} <em>${c.n}</em>：下次机器人复活时代偿比例降为 0.3`, 'big');
        break;
      case 'rewind':
        P.hand.splice(i, 1); P.discard.push(id);
        render(); useRewind(p); return;
    }

    P.hand.splice(i, 1);
    P.discard.push(id);
    P.lastPlayed.push(id);
    if (countKey) {
      P.played[countKey] = (P.played[countKey] || 0) + 1;
      S.stat.cards.push(c.n);
      const tp = PLAY_TYPES.find(x => x.k === countKey);
      const total = Object.values(P.played).reduce((a, b) => a + b, 0);
      if (tp && tp.lim < 9 && P.played[countKey] > tp.lim) toast(`${tp.n} 单回合上限 ${tp.lim} 张`, 'err');
      else if (total > 4) toast('单回合出牌总上限 4 张', 'err');
    }
    render(); checkOver();
  }

  function discardCard(p, u) {
    const P = S.P[p], i = P.hand.findIndex(x => x.u === u);
    if (i < 0) return;
    snap();
    const id = P.hand[i].id;
    P.hand.splice(i, 1); P.discard.push(id);
    log(`<b>${nm(p)}</b> 弃置 ${CD()[id].ico} ${CD()[id].n}`);
    render();
  }

  function renderHands() {
    ['A', 'B'].forEach(p => {
      const P = S.P[p], lim = handLimit(p);
      const nameEl = document.querySelector(`[data-handname="${p}"]`);
      if (!nameEl) return;
      nameEl.textContent = nm(p);
      const cnt = document.querySelector(`[data-handcnt="${p}"]`);
      cnt.textContent = `${P.hand.length} / ${lim}`;
      cnt.style.color = P.hand.length > lim ? '#ff8ba0' : '';
      document.querySelector(`[data-discard="${p}"]`).textContent = `弃牌 ${P.discard.length}`;
      const row = document.querySelector(`[data-hand="${p}"]`);
      row.innerHTML = P.hand.length ? P.hand.map(h => {
        const c = CD()[h.id]; if (!c) return '';
        return `<div class="gcard ${c.rare ? 'rare' : ''}" style="--cc:${c.c}" data-card="${p}-${h.u}" title="${c.desc}">
          <span class="gtop">${c.grp}${c.rare ? ' ★' : ''}</span>
          <span class="gico">${c.ico}</span>
          <span class="gname">${c.n}</span>
          ${c.v ? `<span class="gval">${c.t === 'attack' ? c.v + ' 伤害' : c.t === 'heal' ? '+' + c.v : c.t === 'shield' ? c.v + ' 护盾' : c.t === 'overload' ? '+' + c.v : c.v}</span>` : '<span class="gval">效果卡</span>'}
          <span class="gpath">${c.path}</span>
          <span class="gacts"><button class="gplay" data-play-card="${p}-${h.u}">打出</button><button class="gdrop" data-drop-card="${p}-${h.u}">弃</button></span>
        </div>`;
      }).join('') : `<div class="handempty">等待机器人送卡…<br><small>可点右上「模拟发卡」自行测试</small></div>`;
    });
  }

  /* =========================================================
     渲染
     ========================================================= */
  function render() {
    document.getElementById('turnNum').textContent = S.turn;
    document.getElementById('activeName').textContent = nm(S.active);
    document.getElementById('ckBrutal').checked = S.brutal;

    ['A', 'B'].forEach(p => {
      const P = S.P[p];
      document.querySelector(`[data-name="${p}"]`).value = P.name;
      document.querySelector(`[data-hp="${p}-robot"]`).textContent = P.robot;
      document.querySelector(`[data-hp="${p}-base"]`).textContent = P.base < 0 ? 0 : P.base;
      const rb = document.querySelector(`[data-bar="${p}-robot"]`);
      const bb = document.querySelector(`[data-bar="${p}-base"]`);
      rb.style.width = Math.max(0, P.robot / R_MAX * 100) + '%';
      bb.style.width = Math.max(0, P.base / B_MAX * 100) + '%';
      rb.classList.toggle('low', P.robot <= 15);
      bb.classList.toggle('low', P.base < REVIVE_FLOOR);
      document.querySelector(`[data-shieldbar="${p}"]`).style.width = (P.shield / R_MAX * 100) + '%';
      document.querySelector(`[data-shield="${p}"]`).textContent = P.shield;
      document.querySelector(`[data-dead="${p}"]`).hidden = !P.wrecked;
      document.querySelector(`[data-immune="${p}"]`).textContent = P.immune;
      document.querySelector(`[data-rewind="${p}"]`).textContent = P.rewind;
      document.querySelector(`[data-first="${p}"]`).classList.toggle('on', S.first === p);
      document.getElementById('panel-' + p).classList.toggle('acting', S.active === p);

      // chips
      const box = document.querySelector(`[data-chips="${p}"]`);
      box.innerHTML = STATUS.map(s =>
        `<span class="chip ${P.st[s.k] ? 'on' : ''}" data-k="${s.k}" data-p="${p}" title="${s.d}">${s.n}</span>`).join('');

      // ambush
      const amb = document.querySelector(`[data-ambush="${p}"]`);
      let h = '';
      for (let i = 0; i < 2; i++) {
        const a = P.ambush[i];
        h += a
          ? `<div class="slot filled ${a.fort ? 'fort' : ''}" data-amb="${p}-${i}">
               <span class="tt">${a.type === 'trap' ? '🕳 路径陷阱' : '🎁 战场盲盒'}${a.fort ? ' 🔩' : ''}</span>
               <span class="act">点击触发/移除</span></div>`
          : `<div class="slot empty">空槽位</div>`;
      }
      amb.innerHTML = h;
    });

    // 出牌计数
    const P = S.P[S.active];
    let total = 0;
    document.getElementById('playGrid').innerHTML = PLAY_TYPES.map(t => {
      const c = P.played[t.k] || 0; total += c;
      const full = t.lim < 9 && c >= t.lim;
      return `<div class="pcard ${full ? 'full' : ''}" data-play="${t.k}">
                <span class="n">${c}${t.lim < 9 ? '/' + t.lim : ''}</span>${t.n}</div>`;
    }).join('');
    const tt = document.getElementById('playedTotal');
    tt.textContent = total + ' / 4';
    tt.style.color = total > 4 ? '#ff8ba0' : '';

    // 攻击预览
    document.getElementById('dmgPreview').textContent = calcDmg();
    const def = other(ui.attacker);
    const hints = [];
    if (S.P[ui.attacker].st.imprison) hints.push('⚠ 攻击方处于禁锢，本回合不能攻击');
    if (S.P[def].ambush.length && ui.weapon >= 40) hints.push('⚠ 目标高级路径有埋伏，需先结算埋伏效果');
    if (S.P[def].st.decoy) hints.push('⚠ 目标场上有诱饵替身，将替其挡下本次进攻卡伤害');
    document.getElementById('atkHint').innerHTML = hints.join('<br>');

    renderHands(); renderLog(); renderSheet(); save();
    if (window.RobotLink) window.RobotLink.push({
      turn: S.turn, active: S.active, over: S.over,
      A: { robot: S.P.A.robot, base: S.P.A.base, shield: S.P.A.shield, hand: S.P.A.hand.length },
      B: { robot: S.P.B.robot, base: S.P.B.base, shield: S.P.B.shield, hand: S.P.B.hand.length }
    });
  }

  function calcDmg() {
    let d = ui.weapon;
    if (document.getElementById('ckOverload').checked) d += 20;
    if (document.getElementById('ckFail').checked) d = Math.round(d / 2);
    return d;
  }

  function renderLog() {
    document.getElementById('logView').innerHTML =
      S.log.map(l => `<div class="le ${l.cls}"><span class="t">${l.t}</span>${l.html}</div>`).join('')
      || '<div class="le sys">对局开始 —— 机器人 50 / 基地 70</div>';
  }
  function renderSheet() {
    document.getElementById('sheetBody').innerHTML = S.sheet.map(r =>
      `<tr><td>${r.turn}</td><td class="${r.p === 'A' ? 'pa' : 'pb'}">${r.name}</td>
       <td>${r.cards || '—'}</td><td>${r.dmg}</td><td>${r.heal}</td><td>${r.rand || '—'}</td>
       <td>${r.a}</td><td>${r.b}</td></tr>`).join('')
      || '<tr><td colspan="8" style="color:#8b98b8">尚无记录，结束回合后自动生成</td></tr>';
  }
  function flash(p) {
    const el = document.getElementById('panel-' + p);
    el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash');
  }

  /* =========================================================
     动作
     ========================================================= */
  function doAttack() {
    if (S.over) return toast('对局已结束', 'err');
    const atk = ui.attacker, def = other(atk);
    if (S.P[atk].st.imprison) return toast('禁锢状态下不能使用进攻卡', 'err');

    const dmg = calcDmg();
    const overload = document.getElementById('ckOverload').checked;
    const fail = document.getElementById('ckFail').checked;
    const pierce = document.getElementById('ckPierce').checked;
    snap();

    const path = ui.weapon >= 40 ? '高级路径' : '普通路径';
    let head = `<b>${nm(atk)}</b> 使用 ${ui.weapon === 30 ? '初级' : ui.weapon === 40 ? '中级' : '高级'}武器（${path}）`;
    if (overload) head += ' ＋弹药超载';
    if (fail) head += ' <s>武器失灵÷2</s>';
    head += ` → 对 ${nm(def)} 造成 <em>${dmg}</em> 点`;

    const r = dealDamage(def, dmg, { isAttackCard: true, pierce });
    log(head + '<br>　' + r.steps.join('<br>　'), 'dmg');

    S.P[atk].played.attack++;
    S.stat.dmg += dmg;
    S.stat.cards.push(ui.weapon === 30 ? '初级' : ui.weapon === 40 ? '中级' : '高级');
    if (overload) { S.P[atk].st.overload = false; document.getElementById('ckOverload').checked = false; }
    if (S.P[atk].played.attack > 2) toast('注意：本回合进攻卡已超过 2 张上限', 'err');

    flash(def); render(); checkOver();
  }

  function doHeal() {
    if (S.over) return toast('对局已结束', 'err');
    const p = ui.healer, P = S.P[p];
    if (P.st.imprison) return toast('禁锢状态下不能回血', 'err');
    if (P.st.resourceLock) return toast('资源封锁：本回合不能回血', 'err');
    const amt = Math.max(1, parseInt(document.getElementById('healAmt').value, 10) || 15);
    snap();
    applyHeal(p, amt, '回血卡');
    P.played.heal++;
    if (P.played.heal > 1) toast('注意：本回合回血卡已超过 1 张上限', 'err');
    render();
  }

  function applyHeal(p, amt, src) {
    const P = S.P[p];
    let txt;
    if (!P.wrecked && P.robot < R_MAX && P.robot > 0) {
      const g = Math.min(amt, R_MAX - P.robot); P.robot += g;
      txt = `机器人 +${g} → ${P.robot}`;
      if (amt > g) txt += `（超出上限的 ${amt - g} 点浪费）`;
    } else {
      const g = Math.min(amt, B_MAX - P.base); P.base += g;
      txt = `基地 +${g} → ${P.base}`;
    }
    S.stat.heal += amt;
    log(`<b>${nm(p)}</b> ${src} 恢复 ${amt} 点：${txt}`, 'heal');
  }

  function rollDice() {
    if (S.over) return;
    const v = 1 + Math.floor(Math.random() * 10);
    ui.dice = v;
    const label = v <= 6 ? '陷阱 · 禁锢对手下一回合' : v <= 9 ? '回血 · 自身恢复 15' : '攻击 · 对敌造成 30';
    const out = document.getElementById('diceOut');
    out.className = 'dice-out res';
    out.innerHTML = `🎲 <b>${v}</b> —— ${label}`;
    document.getElementById('btnApplyDice').disabled = false;
  }

  function applyDice() {
    if (ui.dice == null || S.over) return;
    const v = ui.dice, me = S.active, foe = other(me);
    snap();
    if (v <= 6) {
      S.P[foe].st.imprison = true;
      log(`<b>${nm(me)}</b> 盲盒 🎲${v} → 陷阱：${nm(foe)} 进入 <em>禁锢</em>`, 'sys');
      S.stat.rand = `盲盒${v}·禁锢`;
    } else if (v <= 9) {
      if (S.P[me].st.resourceLock) {
        log(`<b>${nm(me)}</b> 盲盒 🎲${v} → 回血，但受 <em>资源封锁</em> 影响无效`, 'sys');
      } else {
        applyHeal(me, 15, `盲盒 🎲${v}`);
      }
      S.stat.rand = `盲盒${v}·回血`;
    } else {
      const r = dealDamage(foe, 30, { isAttackCard: false });
      log(`<b>${nm(me)}</b> 盲盒 🎲${v} → 对 ${nm(foe)} 造成 <em>30</em> 点（不计进攻卡）<br>　${r.steps.join('<br>　')}`, 'dmg');
      S.stat.dmg += 30; S.stat.rand = `盲盒${v}·30伤`;
      flash(foe);
    }
    ui.dice = null;
    document.getElementById('btnApplyDice').disabled = true;
    document.getElementById('diceOut').className = 'dice-out';
    document.getElementById('diceOut').textContent = '1-6 陷阱 · 7-9 回血 · 10 攻击';
    render(); checkOver();
  }

  function endTurn(auto) {
    const me = S.active, foe = other(me), P = S.P[me];
    if (!auto) snap();

    // 记录纸（回溯造成的空过回合不记录）
    if (!auto) S.sheet.push({
      turn: S.turn, p: me, name: nm(me),
      cards: S.stat.cards.join('、'),
      dmg: S.stat.dmg, heal: S.stat.heal, rand: S.stat.rand,
      a: `${S.P.A.robot}/${S.P.A.base < 0 ? 0 : S.P.A.base}`,
      b: `${S.P.B.robot}/${S.P.B.base < 0 ? 0 : S.P.B.base}`
    });

    // 到期清理（当前玩家回合结束）
    const cleared = [];
    if (P.st.imprison)   { P.st.imprison = false; cleared.push('禁锢解除'); }
    if (P.st.weaponFail) { P.st.weaponFail = false; cleared.push('武器失灵结束'); }
    if (P.st.resourceLock){ P.st.resourceLock = false; cleared.push('资源封锁结束'); }
    if (P.st.overload)   { P.st.overload = false; cleared.push('未使用的弹药超载失效'); }
    if (P.st.intel)      { P.st.intel = false; cleared.push('手牌上限恢复 8'); }

    // 切换
    S.active = foe; S.turn++;
    const N = S.P[foe];
    const start = [];
    if (N.shield > 0) { start.push(`临时屏障 ${N.shield} 到期清零`); N.shield = 0; }
    if (N.st.decoy)   { N.st.decoy = false; start.push('诱饵替身到期消失'); }
    if (N.st.buffer)  { N.st.buffer = false; start.push('代偿缓冲未触发，失效'); }
    Object.keys(N.played).forEach(k => N.played[k] = 0);
    N.lastPlayed = [];
    if (P.hand.length > 8) log(`⚠ <b>${nm(me)}</b> 手牌 ${P.hand.length} 张超过上限 8，回合结束须弃至 8 张`, 'big');

    S.stat = { dmg: 0, heal: 0, cards: [], rand: '' };
    S._prev = S._cur ? clone(S._cur) : null;
    S._cur = pure();

    log(`— 回合 ${S.turn - 1} 结束${cleared.length ? '（' + cleared.join('，') + '）' : ''}，轮到 <b>${nm(foe)}</b>${start.length ? '（' + start.join('，') + '）' : ''} —`, 'sys');
    if (N.st.imprison) log(`⚠ <b>${nm(foe)}</b> 处于禁锢：跳过抽牌与出牌，回合结束后解除`, 'big');
    render();
  }

  function useRewind(p) {
    if (S.active !== p) return toast('回合回溯只能在自己回合开始时使用', 'err');
    if (S.P[p].rewind <= 0) return toast('回合回溯整局仅 1 次，已用完', 'err');
    if (!S._prev) return toast('没有可撤销的对手回合', 'err');
    const tgt = S._prev.turn;
    if (S.rewoundTurns.indexOf(tgt) >= 0) return toast('该回合已被回溯过，不能重复撤销', 'err');
    if (!confirm(`确认使用「回合回溯」撤销 ${nm(other(p))} 的第 ${tgt} 回合全部操作？`)) return;

    snap();
    const used = S.P[p].rewind - 1;
    const logs = S.log.slice(), sheet = S.sheet.slice(0, -1), rew = S.rewoundTurns.slice();
    S = clone(S._prev);
    S.log = logs; S.sheet = sheet; S.rewoundTurns = rew;
    S.rewoundTurns.push(tgt);
    S.P[p].rewind = used;
    log(`<b>${nm(p)}</b> 发动 <em>回合回溯</em>：${nm(other(p))} 第 ${tgt} 回合的全部操作被撤销`, 'big');
    endTurn(true);   // 对手回合视作空过，直接轮到自己
    toast('回溯完成', 'ok');
  }

  function useImmune(p) {
    if (S.P[p].immune <= 0) return toast('绝境免伤已用完（整局 2 次）', 'err');
    snap();
    S.P[p].immune--;
    log(`<b>${nm(p)}</b> 使用 <em>绝境免伤</em>：无效化下一张进攻卡的全部伤害（剩余 ${S.P[p].immune} 次）`, 'big');
    render();
  }

  function undo() {
    if (!history.length) return toast('没有可撤销的操作', 'err');
    S = history.pop();
    document.getElementById('winnerBox').hidden = true;
    toast('已撤销上一步', 'ok');
    render();
  }

  /* =========================================================
     事件绑定
     ========================================================= */
  document.addEventListener('click', e => {
    const t = e.target;

    // 血量微调
    const adj = t.closest('[data-adj]');
    if (adj) {
      const [p, which] = adj.dataset.adj.split('-');
      const raw = adj.dataset.adj.replace(`${p}-${which}-`, '');
      const delta = parseInt(raw, 10);
      snap();
      const P = S.P[p];
      if (which === 'robot') P.robot = Math.max(0, Math.min(R_MAX, P.robot + delta));
      else P.base = Math.min(B_MAX, P.base + delta);
      if (which === 'robot' && P.robot > 0) P.wrecked = false;
      log(`<b>${nm(p)}</b> 手动调整 ${which === 'robot' ? '机器人' : '基地'} ${delta > 0 ? '+' : ''}${delta} → ${which === 'robot' ? P.robot : P.base}`);
      render(); checkOver(); return;
    }

    // 护盾
    const sh = t.closest('[data-shieldset]');
    if (sh) {
      const [p, v] = sh.dataset.shieldset.split('-');
      snap();
      const P = S.P[p];
      if (v === '0') { P.shield = 0; log(`<b>${nm(p)}</b> 护盾清空`); }
      else {
        if (P.st.imprison) return toast('禁锢状态下不能使用临时屏障', 'err');
        P.shield = Math.min(30, P.shield + 30); P.played.barrier++;
        log(`<b>${nm(p)}</b> 打出 <em>临时屏障</em>：机器人获得 30 点护盾（持续到自己下回合开始前）`, 'sys');
        if (P.played.barrier > 1) toast('注意：临时屏障单回合限 1 张', 'err');
      }
      render(); return;
    }

    // 状态 chip
    const chip = t.closest('.chip');
    if (chip) {
      snap();
      const p = chip.dataset.p, k = chip.dataset.k, P = S.P[p];
      P.st[k] = !P.st[k];
      const s = STATUS.find(x => x.k === k);
      log(`<b>${nm(p)}</b> ${P.st[k] ? '获得' : '移除'} <em>${s.n}</em>${P.st[k] ? '（' + s.d + '）' : ''}`, 'sys');
      render(); return;
    }

    // 埋伏添加
    const add = t.closest('[data-addamb]');
    if (add) {
      const [p, kind] = add.dataset.addamb.split('-');
      const P = S.P[p];
      snap();
      if (kind === 'fort') {
        if (!P.ambush.length) return toast('场上没有可加固的埋伏卡', 'err');
        P.ambush.forEach(a => a.fort = true);
        log(`<b>${nm(p)}</b> 使用 <em>路径加固</em>：${P.ambush.length} 张埋伏卡获得加固标记`, 'sys');
      } else {
        if (P.st.imprison) return toast('禁锢状态下不能放置埋伏', 'err');
        if (P.st.resourceLock) return toast('资源封锁：本回合不能放置埋伏卡', 'err');
        if (P.ambush.length >= 2) { const g = P.ambush.shift(); log(`<b>${nm(p)}</b> 埋伏超过上限，弃掉最早放置的${g.type === 'trap' ? '路径陷阱' : '盲盒'}`); }
        P.ambush.push({ type: kind, fort: false });
        P.played[kind === 'trap' ? 'trap' : 'box']++;
        log(`<b>${nm(p)}</b> 在高级路径埋伏 <em>${kind === 'trap' ? '路径陷阱' : '战场盲盒'}</em>`, 'sys');
      }
      render(); return;
    }

    // 埋伏触发
    const slot = t.closest('[data-amb]');
    if (slot) {
      const [p, i] = slot.dataset.amb.split('-');
      const P = S.P[p], a = P.ambush[+i];
      if (!a) return;
      snap();
      const foe = other(p);
      if (a.type === 'trap') {
        S.P[foe].st.imprison = true;
        log(`<b>${nm(p)}</b> 的 <em>路径陷阱</em> 触发：取消本次攻击伤害，${nm(foe)} 进入禁锢`, 'big');
      } else {
        log(`<b>${nm(p)}</b> 的 <em>埋伏盲盒</em> 触发：请掷 D10 判定，随机效果中的“自身”指 ${nm(p)}`, 'big');
      }
      if (a.fort) { a.fort = false; log('　路径加固生效：该埋伏卡保留在场，移除加固标记'); }
      else P.ambush.splice(+i, 1);
      render(); return;
    }

    // 出牌计数
    const pc = t.closest('[data-play]');
    if (pc) {
      const k = pc.dataset.play, P = S.P[S.active];
      snap();
      if (e.shiftKey || e.altKey) P.played[k] = Math.max(0, P.played[k] - 1);
      else {
        P.played[k]++;
        const tp = PLAY_TYPES.find(x => x.k === k);
        const total = Object.values(P.played).reduce((a, b) => a + b, 0);
        if (tp.lim < 9 && P.played[k] > tp.lim) toast(`${tp.n} 单回合上限 ${tp.lim} 张`, 'err');
        else if (total > 4) toast('单回合出牌总上限 4 张（绝境免伤除外）', 'err');
        S.stat.cards.push(tp.n);
        if (k === 'intel') { P.st.intel = true; log(`<b>${nm(S.active)}</b> 使用 <em>情报调遣</em>：额外抽 2 张，手牌上限临时 10`, 'sys'); }
        if (k === 'overload') { P.st.overload = true; log(`<b>${nm(S.active)}</b> 使用 <em>弹药超载</em>：下一张进攻卡 +20`, 'sys'); }
        if (k === 'buffer') { P.st.buffer = true; log(`<b>${nm(S.active)}</b> 使用 <em>代偿缓冲</em>：下次复活代偿比例 0.3`, 'sys'); }
      }
      render(); return;
    }

    // 手牌：打出 / 弃置
    const pcBtn = t.closest('[data-play-card]');
    if (pcBtn) { const [p, u] = pcBtn.dataset.playCard.split('-'); playCard(p, +u); return; }
    const dcBtn = t.closest('[data-drop-card]');
    if (dcBtn) { const [p, u] = dcBtn.dataset.dropCard.split('-'); discardCard(p, +u); return; }

    // 先手标记
    const ft = t.closest('[data-first]');
    if (ft) { snap(); S.first = ft.dataset.first; render(); return; }

    if (t.closest('[data-useimmune]')) { useImmune(t.closest('[data-useimmune]').dataset.useimmune); return; }
    if (t.closest('[data-userewind]')) { useRewind(t.closest('[data-userewind]').dataset.userewind); return; }

    // 分段选择
    const segBtn = t.closest('.seg button');
    if (segBtn) {
      const seg = segBtn.parentElement, key = seg.dataset.seg;
      [...seg.children].forEach(c => c.classList.remove('on'));
      segBtn.classList.add('on');
      if (key === 'attacker') {
        ui.attacker = segBtn.dataset.v;
        // 依据攻击方当前状态自动勾选增益/削弱
        document.getElementById('ckOverload').checked = S.P[ui.attacker].st.overload;
        document.getElementById('ckFail').checked = S.P[ui.attacker].st.weaponFail;
      }
      if (key === 'healer') ui.healer = segBtn.dataset.v;
      if (key === 'weapon') ui.weapon = +segBtn.dataset.v;
      render(); return;
    }

    // tabs
    const tab = t.closest('.tab');
    if (tab) {
      document.querySelectorAll('.tab').forEach(x => x.classList.remove('on'));
      tab.classList.add('on');
      const isLog = tab.dataset.tab === 'log';
      document.getElementById('logView').hidden = !isLog;
      document.getElementById('sheetView').hidden = isLog;
      return;
    }
  });

  document.getElementById('btnAttack').onclick = doAttack;
  document.getElementById('btnHeal').onclick = doHeal;
  document.getElementById('btnRoll').onclick = rollDice;
  document.getElementById('btnApplyDice').onclick = applyDice;
  document.getElementById('btnEndTurn').onclick = () => { if (!S.over) endTurn(false); };
  document.getElementById('btnUndo').onclick = undo;

  document.getElementById('btnBlocked').onclick = () => {
    snap();
    log(`<b>${nm(ui.attacker)}</b> 的攻击被 <em>埋伏 / 绝境免伤</em> 取消，进攻卡进入弃牌区`, 'big');
    S.P[ui.attacker].played.attack++;
    S.stat.cards.push('攻击(被取消)');
    render();
  };
  document.getElementById('btnDecoy').onclick = () => {
    const def = other(ui.attacker);
    snap();
    S.P[def].st.decoy = false;
    log(`<b>${nm(def)}</b> 的 <em>诱饵替身</em> 承受 ${calcDmg()} 点伤害并被击碎，机器人与基地不受伤`, 'big');
    S.P[ui.attacker].played.attack++;
    render();
  };

  ['ckOverload', 'ckFail'].forEach(id => {
    document.getElementById(id).onchange = () => { document.getElementById('dmgPreview').textContent = calcDmg(); };
  });
  document.getElementById('ckBrutal').onchange = e => { S.brutal = e.target.checked; save(); };

  document.querySelectorAll('.pname').forEach(inp => {
    inp.oninput = () => { S.P[inp.dataset.name].name = inp.value; save(); document.getElementById('activeName').textContent = nm(S.active); };
  });

  document.getElementById('btnRules').onclick = () => document.getElementById('rulesModal').hidden = false;
  document.getElementById('closeRules').onclick = () => document.getElementById('rulesModal').hidden = true;
  document.getElementById('rulesModal').onclick = e => { if (e.target.id === 'rulesModal') e.currentTarget.hidden = true; };

  document.getElementById('btnReset').onclick = () => {
    if (!confirm('确定开始新对局？当前血量、状态与记录都会清空。')) return;
    S = newState(); history = []; S._cur = pure(); S._prev = null;
    document.getElementById('winnerBox').hidden = true;
    render(); toast('新对局已开始', 'ok');
  };
  document.getElementById('wNew').onclick = () => document.getElementById('btnReset').click();
  document.getElementById('wClose').onclick = () => document.getElementById('winnerBox').hidden = true;

  document.getElementById('btnExport').onclick = () => {
    const head = ['回合', '玩家', '出牌', '造成伤害', '回血', '随机结果', 'A机器人/基地', 'B机器人/基地'];
    const rows = S.sheet.map(r => [r.turn, r.name, r.cards, r.dmg, r.heal, r.rand, r.a, r.b]);
    const csv = '\ufeff' + [head, ...rows].map(r => r.map(c => `"${String(c == null ? '' : c).replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = `对战记录_${new Date().toLocaleDateString('zh-CN').replace(/\//g, '-')}.csv`;
    a.click();
    toast('回合记录已导出', 'ok');
  };

  // 快捷键
  document.addEventListener('keydown', e => {
    if (/input|textarea/i.test(e.target.tagName)) return;
    if (e.key === 'Enter') doAttack();
    if (e.key === ' ') { e.preventDefault(); if (!S.over) endTurn(false); }
    if (e.key.toLowerCase() === 'r') rollDice();
    if (e.key.toLowerCase() === 'z' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); undo(); }
    if (e.key === '1' || e.key === '2' || e.key === '3') {
      const map = { '1': 30, '2': 40, '3': 50 };
      ui.weapon = map[e.key];
      const seg = document.querySelector('[data-seg="weapon"]');
      [...seg.children].forEach(c => c.classList.toggle('on', +c.dataset.v === ui.weapon));
      render();
    }
  });

  /* =========================================================
     机器人接入 UI
     ========================================================= */
  const L = () => window.RobotLink;

  function openLinkCfg() {
    const c = L().cfg;
    document.getElementById('cfgOn').checked = c.on;
    document.getElementById('cfgRoom').value = c.room;
    document.getElementById('cfgMqttOn').checked = c.mqtt.on;
    document.getElementById('cfgMqttUrl').value = c.mqtt.url;
    document.getElementById('cfgHttpOn').checked = c.http.on;
    document.getElementById('cfgHttpUrl').value = c.http.url;
    document.getElementById('cfgHttpItv').value = c.http.interval;
    refreshCfgSample();
    document.getElementById('idTable').innerHTML = Object.values(CD()).map(x =>
      `<div class="idrow"><code>${x.id}</code><span>${x.ico} ${x.n}</span><small>${x.grp}</small></div>`).join('');
    document.getElementById('linkModal').hidden = false;
  }
  function refreshCfgSample() {
    const room = document.getElementById('cfgRoom').value.trim() || L().cfg.room;
    document.getElementById('cfgTopic').textContent = `dbcg/${room}/card`;
    document.getElementById('cfgUrlSample').textContent = `${location.origin}${location.pathname}?room=${room}&player=A&card=W3`;
  }

  document.getElementById('btnLink').onclick = openLinkCfg;
  document.getElementById('btnLinkCfg').onclick = openLinkCfg;
  document.getElementById('closeLink').onclick = () => document.getElementById('linkModal').hidden = true;
  document.getElementById('linkModal').onclick = e => { if (e.target.id === 'linkModal') e.currentTarget.hidden = true; };
  document.getElementById('cfgRoom').oninput = refreshCfgSample;
  document.getElementById('cfgRoomNew').onclick = () => {
    document.getElementById('cfgRoom').value = 'rb' + Math.random().toString(36).slice(2, 7);
    refreshCfgSample();
  };
  document.getElementById('cfgSave').onclick = () => {
    const c = L().cfg;
    c.on = document.getElementById('cfgOn').checked;
    c.room = document.getElementById('cfgRoom').value.trim() || c.room;
    c.mqtt.on = document.getElementById('cfgMqttOn').checked;
    c.mqtt.url = document.getElementById('cfgMqttUrl').value.trim();
    c.http.on = document.getElementById('cfgHttpOn').checked;
    c.http.url = document.getElementById('cfgHttpUrl').value.trim();
    c.http.interval = +document.getElementById('cfgHttpItv').value || 2000;
    L().saveCfg();
    if (c.on) L().restart(); else L().stop();
    document.getElementById('linkModal').hidden = true;
    toast(c.on ? '正在连接机器人通道…' : '已断开机器人通道', 'ok');
  };
  document.getElementById('cfgStop').onclick = () => {
    L().stop(); document.getElementById('cfgOn').checked = false; toast('已断开', 'ok');
  };
  document.addEventListener('click', e => {
    const cp = e.target.closest('[data-copy]');
    if (!cp) return;
    const txt = document.getElementById(cp.dataset.copy).textContent;
    navigator.clipboard ? navigator.clipboard.writeText(txt).then(() => toast('已复制', 'ok'))
                        : toast(txt);
  });

  // 模拟发卡
  let simP = 'A';
  document.getElementById('btnSimulate').onclick = () => {
    document.getElementById('simGrid').innerHTML = Object.values(CD()).map(c =>
      `<button class="simcard" style="--cc:${c.c}" data-sim="${c.id}">
         <span>${c.ico}</span><b>${c.n}</b><small>${c.id}</small></button>`).join('');
    document.getElementById('simModal').hidden = false;
  };
  document.getElementById('closeSim').onclick = () => document.getElementById('simModal').hidden = true;
  document.getElementById('simModal').onclick = e => {
    if (e.target.id === 'simModal') { e.currentTarget.hidden = true; return; }
    const sp = e.target.closest('[data-seg="simP"] button');
    if (sp) {
      [...sp.parentElement.children].forEach(x => x.classList.remove('on'));
      sp.classList.add('on'); simP = sp.dataset.v; return;
    }
    const sc = e.target.closest('[data-sim]');
    if (sc) { receiveCard(simP, sc.dataset.sim, 'draw', '手动模拟'); toast(`已发给 ${nm(simP)}`, 'ok'); }
  };
  document.getElementById('simRandom').onclick = () => {
    const ids = Object.keys(CD());
    for (let i = 0; i < 3; i++) receiveCard(simP, ids[Math.floor(Math.random() * ids.length)], 'draw', '手动模拟');
    toast(`已随机发 3 张给 ${nm(simP)}`, 'ok');
  };

  /* 暴露给接入层 */
  window.Game = {
    receiveCard,
    playCard,
    sysLog(html) { log(html, 'sys'); render(); },
    toast,
    get state() { return S; }
  };

  if (!S._cur) S._cur = pure();
  render();
})();
