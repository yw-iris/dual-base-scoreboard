/* =========================================================
   机器人接入层 Robot Link
   支持三种上报通道，可同时开启：
   1) MQTT over WebSocket（推荐，ESP32 / 树莓派 / Arduino 均可直连）
   2) HTTP 轮询（机器人把状态写到任意可访问的 JSON 端点）
   3) URL / 手动注入（调试用）

   统一消息格式（JSON）：
     { "player":"A", "card":"W3", "action":"draw", "seq":12 }
   极简格式（纯文本）也支持：
     "A:W3"        →  A 玩家获得高级武器
     "B:HL:play"   →  B 玩家直接打出回血卡
   ========================================================= */
(function () {
  'use strict';

  const LKEY = 'dbcg-link-v1';
  const DEF = {
    on: false,
    room: '',
    mqtt: { on: true, url: 'wss://broker.emqx.io:8084/mqtt' },
    http: { on: false, url: '', interval: 2000 }
  };

  let cfg = loadCfg();
  if (!cfg.room) { cfg.room = 'rb' + Math.random().toString(36).slice(2, 7); saveCfg(); }

  let client = null, poller = null, seen = new Set(), lastSeq = -1;
  let status = 'off';   // off | connecting | on | error

  function loadCfg() {
    try {
      const r = JSON.parse(localStorage.getItem(LKEY));
      return r ? Object.assign({}, DEF, r, { mqtt: Object.assign({}, DEF.mqtt, r.mqtt), http: Object.assign({}, DEF.http, r.http) }) : Object.assign({}, DEF);
    } catch (e) { return Object.assign({}, DEF); }
  }
  function saveCfg() { try { localStorage.setItem(LKEY, JSON.stringify(cfg)); } catch (e) {} }

  const topicCard = () => `dbcg/${cfg.room}/card`;
  const topicState = () => `dbcg/${cfg.room}/state`;

  function setStatus(s, msg) {
    status = s;
    const dot = document.getElementById('linkDot');
    const txt = document.getElementById('linkTxt');
    if (!dot) return;
    dot.className = 'dot ' + s;
    txt.textContent = msg || ({ off: '未连接', connecting: '连接中…', on: '机器人已连接', error: '连接失败' })[s];
    const detail = document.getElementById('linkDetail');
    if (detail) detail.textContent = s === 'on' ? `房间 ${cfg.room} · 主题 ${topicCard()}` : '';
  }

  /* ---------------- 解析上报 ---------------- */
  function parse(raw) {
    let o = null;
    if (typeof raw === 'object' && raw) o = raw;
    else {
      const s = String(raw).trim();
      try { o = JSON.parse(s); }
      catch (e) {
        const p = s.split(/[:,|]/).map(x => x.trim()).filter(Boolean);
        if (!p.length) return null;
        o = p.length === 1 ? { card: p[0] } : { player: p[0], card: p[1], action: p[2] };
      }
    }
    if (Array.isArray(o)) return o.map(parseOne).filter(Boolean);
    const one = parseOne(o);
    return one ? [one] : null;
  }
  function parseOne(o) {
    if (!o || typeof o !== 'object') return null;
    const id = window.resolveCard(o.card || o.id || o.cardId || o.rfid || o.uid);
    if (!id) return null;
    let p = String(o.player || o.p || o.side || 'A').trim().toUpperCase();
    if (p !== 'A' && p !== 'B') p = /1|一|甲/.test(p) ? 'A' : /2|二|乙/.test(p) ? 'B' : 'A';
    const act = String(o.action || o.act || 'draw').toLowerCase();
    return { player: p, card: id, action: act === 'play' || act === 'use' ? 'play' : act === 'discard' ? 'discard' : 'draw',
             seq: o.seq != null ? o.seq : null, src: o.src || o.from || '机器人' };
  }

  function handle(raw) {
    const list = parse(raw);
    if (!list || !list.length) { console.warn('[link] 无法解析上报:', raw); return; }
    list.forEach(m => {
      if (m.seq != null) {
        const key = m.player + '#' + m.seq;
        if (seen.has(key)) return;
        seen.add(key);
        if (seen.size > 500) seen = new Set([...seen].slice(-200));
      }
      window.Game.receiveCard(m.player, m.card, m.action, m.src);
    });
  }

  /* ---------------- MQTT ---------------- */
  function loadMqttLib() {
    return new Promise((res, rej) => {
      if (window.mqtt) return res();
      const s = document.createElement('script');
      s.src = 'https://cdn.jsdelivr.net/npm/mqtt@5.10.1/dist/mqtt.min.js';
      s.onload = res;
      s.onerror = () => {
        const s2 = document.createElement('script');
        s2.src = 'https://unpkg.com/mqtt@5.10.1/dist/mqtt.min.js';
        s2.onload = res; s2.onerror = rej;
        document.head.appendChild(s2);
      };
      document.head.appendChild(s);
    });
  }

  async function startMqtt() {
    if (!cfg.mqtt.on || !cfg.mqtt.url) return;
    setStatus('connecting', '正在加载 MQTT…');
    try { await loadMqttLib(); } catch (e) { return setStatus('error', 'MQTT 库加载失败'); }
    setStatus('connecting');
    try {
      client = window.mqtt.connect(cfg.mqtt.url, {
        clientId: 'dbcg_web_' + Math.random().toString(16).slice(2, 8),
        clean: true, connectTimeout: 8000, reconnectPeriod: 4000, keepalive: 30
      });
      client.on('connect', () => {
        client.subscribe([topicCard(), topicCard() + '/+'], { qos: 0 });
        setStatus('on');
        window.Game.sysLog(`🤖 机器人通道已连接（MQTT · 房间 <em>${cfg.room}</em>）`);
      });
      client.on('message', (t, payload) => handle(payload.toString()));
      client.on('error', e => setStatus('error', 'MQTT 错误：' + (e && e.message || '')));
      client.on('close', () => { if (status === 'on') setStatus('connecting', '重连中…'); });
    } catch (e) { setStatus('error', String(e.message || e)); }
  }
  function stopMqtt() { if (client) { try { client.end(true); } catch (e) {} client = null; } }

  /* ---------------- HTTP 轮询 ---------------- */
  function startHttp() {
    if (!cfg.http.on || !cfg.http.url) return;
    stopHttp();
    const tick = async () => {
      try {
        const r = await fetch(cfg.http.url, { cache: 'no-store' });
        const txt = await r.text();
        let data; try { data = JSON.parse(txt); } catch (e) { data = txt; }
        const arr = Array.isArray(data) ? data : (data && data.cards) ? data.cards : [data];
        arr.forEach(item => {
          if (item && item.seq != null) { if (item.seq <= lastSeq) return; lastSeq = item.seq; }
          handle(item);
        });
        if (status !== 'on') setStatus('on', '机器人已连接（HTTP）');
      } catch (e) { setStatus('error', 'HTTP 轮询失败（检查 CORS / 混合内容）'); }
    };
    tick();
    poller = setInterval(tick, Math.max(500, cfg.http.interval | 0));
  }
  function stopHttp() { if (poller) { clearInterval(poller); poller = null; } }

  /* ---------------- 对外 ---------------- */
  const Link = {
    cfg,
    get status() { return status; },
    start() {
      cfg.on = true; saveCfg();
      startMqtt(); startHttp();
      if (!cfg.mqtt.on && !cfg.http.on) setStatus('off', '未启用任何通道');
    },
    stop() { cfg.on = false; saveCfg(); stopMqtt(); stopHttp(); setStatus('off'); },
    restart() { stopMqtt(); stopHttp(); if (cfg.on) Link.start(); },
    saveCfg,
    /* 回传状态给机器人：血量、回合、胜负 */
    push(obj) {
      if (client && status === 'on') { try { client.publish(topicState(), JSON.stringify(obj)); } catch (e) {} }
    },
    simulate(player, card, action) { handle({ player, card, action: action || 'draw', src: '手动模拟' }); }
  };
  window.RobotLink = Link;

  /* URL 参数注入：?card=W3&player=A */
  window.addEventListener('load', () => {
    const q = new URLSearchParams(location.search);
    if (q.get('room')) { cfg.room = q.get('room'); saveCfg(); }
    if (q.get('card')) handle({ player: q.get('player') || 'A', card: q.get('card'), action: q.get('action') || 'draw', src: 'URL' });
    if (cfg.on) Link.start(); else setStatus('off');
  });
  /* hash 变化注入：#card=W3&player=B */
  window.addEventListener('hashchange', () => {
    const h = new URLSearchParams(location.hash.replace(/^#/, ''));
    if (h.get('card')) handle({ player: h.get('player') || 'A', card: h.get('card'), action: h.get('action') || 'draw', src: 'URL' });
  });
})();
