/* =========================================================
   卡牌库 —— 硬件机器人上报的卡牌 ID 与卡面定义一一对应
   机器人只需上报 id（如 "W3"），网页自动展开完整卡面与结算逻辑
   ========================================================= */
window.CARD_DB = {
  /* ---- 进攻卡：武器库 ---- */
  W1: { id:'W1', n:'初级武器', t:'attack', grp:'进攻卡', v:30, ico:'🔫', c:'#4ea8ff',
        path:'普通路径', lim:'进攻卡单回合 2 张', recycle:1, copy:1, rare:0,
        desc:'造成 30 点伤害。走普通进攻路径，不触发敌方埋伏卡。' },
  W2: { id:'W2', n:'中级武器', t:'attack', grp:'进攻卡', v:40, ico:'💥', c:'#4ea8ff',
        path:'高级路径', lim:'进攻卡单回合 2 张', recycle:1, copy:1, rare:0,
        desc:'造成 40 点伤害。必须走高级武器路径，会触发敌方埋伏卡。' },
  W3: { id:'W3', n:'高级武器', t:'attack', grp:'进攻卡', v:50, ico:'☄️', c:'#4ea8ff',
        path:'高级路径', lim:'进攻卡单回合 2 张', recycle:1, copy:1, rare:0,
        desc:'造成 50 点伤害。必须走高级武器路径，会触发敌方埋伏卡。' },

  /* ---- 续航卡 ---- */
  HL: { id:'HL', n:'回血卡', t:'heal', grp:'续航卡', v:15, ico:'💚', c:'#28d18a',
        path:'—', lim:'单回合 1 张', recycle:1, copy:1, rare:0,
        desc:'恢复 15 点血量。机器人未满血时优先治疗机器人，否则治疗基地。禁锢或资源封锁时不可用。' },

  /* ---- 控制卡 ---- */
  TR: { id:'TR', n:'路径陷阱', t:'trap', grp:'控制卡', v:0, ico:'🕳', c:'#c04dff',
        path:'高级路径埋伏', lim:'场上埋伏上限 2', recycle:1, copy:1, rare:0,
        desc:'暗置于高级武器路径。敌方使用中/高级武器时自动触发：取消该次攻击伤害，敌方进入禁锢。' },

  /* ---- 概率卡 ---- */
  BX: { id:'BX', n:'战场盲盒', t:'box', grp:'概率卡', v:0, ico:'🎁', c:'#ff8a3c',
        path:'可直接打出或埋伏', lim:'—', recycle:0, copy:0, rare:0,
        desc:'D10 判定：1-6 禁锢敌方；7-9 自身回血 15；10 造成 30 点伤害。不算进攻卡与回血卡。' },

  /* ---- 防御卡 ---- */
  SH: { id:'SH', n:'临时屏障', t:'shield', grp:'防御卡', v:30, ico:'🛡', c:'#5ad1ff',
        path:'—', lim:'单回合 1 张', recycle:1, copy:1, rare:0,
        desc:'机器人获得 30 点护盾，优先抵扣伤害且不触发基地代偿。持续到自己下回合开始前。' },
  IM: { id:'IM', n:'绝境免伤', t:'immune', grp:'防御卡', v:0, ico:'✨', c:'#ffd23c',
        path:'对手回合可用', lim:'整局 2 次', recycle:0, copy:0, rare:0,
        desc:'无效化敌方下一张进攻卡的全部伤害。不抵挡禁锢、封锁、失灵。不计入 4 张出牌上限。' },

  /* ---- 削弱干扰卡 ---- */
  WF: { id:'WF', n:'武器失灵', t:'debuff', grp:'干扰卡', v:0, ico:'🔧', c:'#ff8a3c',
        path:'—', lim:'—', recycle:1, copy:1, rare:0,
        desc:'敌方下一回合所有进攻卡伤害减半（先加超载再减半）。' },
  RL: { id:'RL', n:'资源封锁', t:'debuff', grp:'干扰卡', v:0, ico:'⛔', c:'#ff4d6a',
        path:'—', lim:'—', recycle:1, copy:1, rare:0,
        desc:'敌方下一回合不能回血、放埋伏、使用情报调遣与废料回收。不阻止攻击。' },

  /* ---- 过牌回收卡 ---- */
  IN: { id:'IN', n:'情报调遣', t:'intel', grp:'过牌卡', v:2, ico:'📡', c:'#9aa8ff',
        path:'—', lim:'单回合 1 张', recycle:1, copy:1, rare:0,
        desc:'本回合额外抽 2 张牌，手牌上限临时提升至 10。禁锢或资源封锁时不可用。' },
  RC: { id:'RC', n:'废料回收', t:'recycle', grp:'过牌卡', v:0, ico:'♻️', c:'#9aa8ff',
        path:'—', lim:'—', recycle:0, copy:1, rare:0,
        desc:'从自己弃牌区取回 1 张普通卡加入手牌。不可回收盲盒、绝境免伤、代偿缓冲、回合回溯。' },

  /* ---- 增幅诡计卡 ---- */
  OL: { id:'OL', n:'弹药超载', t:'overload', grp:'诡计卡', v:20, ico:'⚡', c:'#ffd23c',
        path:'—', lim:'单回合 1 次', recycle:1, copy:1, rare:0,
        desc:'本回合下一张进攻卡伤害 +20，最高可达 70。不对盲盒伤害生效。' },
  FT: { id:'FT', n:'路径加固', t:'fortify', grp:'诡计卡', v:0, ico:'🔩', c:'#ffd23c',
        path:'—', lim:'—', recycle:1, copy:1, rare:0,
        desc:'己方所有已埋伏卡获得加固标记，触发后不立刻进弃牌区，只移除标记。' },
  DC: { id:'DC', n:'诱饵替身', t:'decoy', grp:'诡计卡', v:0, ico:'🎭', c:'#28d18a',
        path:'—', lim:'场上最多 1 个', recycle:1, copy:1, rare:0,
        desc:'生成替身，敌方下一次进攻卡伤害全部打在替身上。持续到自己下回合开始前。' },
  CP: { id:'CP', n:'卡牌复制', t:'copy', grp:'诡计卡', v:0, ico:'📑', c:'#c04dff',
        path:'—', lim:'计入 4 张上限', recycle:0, copy:0, rare:0,
        desc:'复制敌方上回合打出的 1 张普通卡并立刻免费使用。不可复制盲盒/免伤/缓冲/回溯。' },

  /* ---- 稀有卡 ---- */
  BF: { id:'BF', n:'代偿缓冲', t:'buffer', grp:'稀有卡', v:0, ico:'🩹', c:'#5ad1ff',
        path:'—', lim:'单回合 1 张 · 每组 1 张', recycle:0, copy:0, rare:1,
        desc:'到自己下回合开始前，机器人首次复活时基地代偿比例由 0.6 降为 0.3。' },
  RW: { id:'RW', n:'回合回溯', t:'rewind', grp:'稀有卡', v:0, ico:'⏪', c:'#ff4d6a',
        path:'自己抽牌前使用', lim:'整局 1 次', recycle:0, copy:0, rare:1,
        desc:'撤销敌方上回合的全部操作。不可复制、不可回收、不可撤销更早回合。' }
};

/* 机器人上报别名：允许上报中文名、拼音或 RFID 编码 */
window.CARD_ALIAS = (function () {
  const m = {};
  Object.values(window.CARD_DB).forEach(c => {
    m[c.id.toLowerCase()] = c.id;
    m[c.n] = c.id;
  });
  Object.assign(m, {
    'atk1':'W1', 'atk2':'W2', 'atk3':'W3',
    'weapon1':'W1', 'weapon2':'W2', 'weapon3':'W3',
    'heal':'HL', 'trap':'TR', 'box':'BX', 'blindbox':'BX',
    'shield':'SH', 'immune':'IM', 'weaponfail':'WF', 'lock':'RL',
    'intel':'IN', 'recycle':'RC', 'overload':'OL', 'fortify':'FT',
    'decoy':'DC', 'copy':'CP', 'buffer':'BF', 'rewind':'RW'
  });
  return m;
})();

window.resolveCard = function (raw) {
  if (raw == null) return null;
  const k = String(raw).trim();
  return window.CARD_DB[k.toUpperCase()] ? k.toUpperCase()
       : (window.CARD_ALIAS[k.toLowerCase()] || window.CARD_ALIAS[k] || null);
};
