/* 《扎啤牌库》核心逻辑
 *
 * 纯逻辑，不碰 DOM。浏览器里挂到 window.KAL，Node 测试里直接调用。
 * 抽卡的随机源可注入（rng 参数），这样测试能固定种子复现。
 */
(function (root) {
  'use strict';

  var D = root.KA;
  var Q = D.QUALITIES;
  var P = D.PERIODS;
  var CHAR_IDS = D.CHARS.map(function (c) { return c.id; });

  var SAVE_KEY = 'jina-cards-v1';
  var FREE_INTERVAL = 30;    // 秒，每 30 秒送 1 张券
  var FREE_CAP = 60;         // 离线累积上限（30 分钟攒满）
  var START_TICKETS = 20;

  /* 抽卡池：普通 / 高级。高级是花星尘买的，品质权重明显更好 */
  var POOLS = {
    normal:  { N: 80,  R: 10,  SR: 5,  SSR: 4.5, UR: 0.45, TOP: 0.05 },
    premium: { N: 50,  R: 25,  SR: 15, SSR: 8,   UR: 1.8,  TOP: 0.2 }
  };

  /* 时期对星尘的倍率 */
  var PERIOD_DUST = [1, 1.5, 2, 3, 5];

  /* 商店 */
  var SHOP = [
    { id: 'ticket1',  name: '抽卡券 ×1',      cost: 40,  gives: { tickets: 1 },  desc: '直接加到顶栏，抽卡时自动扣' },
    { id: 'ticket10', name: '抽卡券 ×10',     cost: 360, gives: { tickets: 10 }, desc: '比单买省 40 星尘' },
    { id: 'premium',  name: '高级卡包券 ×1',  cost: 300, gives: { premium: 1 },  desc: '买完去抽卡页点「高级卡包」用掉，品质更好' },
    { id: 'focus',    name: '指定角色券 ×1',  cost: 800, gives: { focus: 1 },    desc: '买完去抽卡页点「指定角色」选人，下一抽必出' }
  ];

  /* 抽卡次数里程碑 */
  var MILESTONES = [
    { draws: 10,   dust: 100 },
    { draws: 50,   dust: 500 },
    { draws: 100,  dust: 1000 },
    { draws: 300,  dust: 3000 },
    { draws: 1000, dust: 10000 }
  ];

  var CARD_REWARD_DUST = 100;    // 集齐一张卡的 5 个时期
  var CHAR_REWARD_DUST = 2000;   // 集齐一个角色的 30 张

  /* ---------------- 基础工具 ---------------- */

  function key(charId, q) { return charId + '|' + q; }

  function charById(id) {
    for (var i = 0; i < D.CHARS.length; i++) if (D.CHARS[i].id === id) return D.CHARS[i];
    return null;
  }

  /* 目录是 N→TOP 顺序，保证索引稳定 */
  function qualityIndex(q) {
    for (var i = 0; i < Q.length; i++) if (Q[i].id === q) return i;
    return -1;
  }

  function hasPeriod(mask, i) { return (mask >> i) & 1 ? true : false; }

  function countPeriods(mask) {
    var n = 0;
    for (var i = 0; i < P.length; i++) if (hasPeriod(mask, i)) n++;
    return n;
  }

  function periodName(i) { return P[i] ? P[i].name : ''; }

  /* ---------------- 状态 ---------------- */

  function newState(now) {
    var byQ = {};
    Q.forEach(function (q) { byQ[q.id] = 0; });
    return {
      v: 1,
      tickets: START_TICKETS,
      dust: 0,
      premium: 0,          // 高级卡包券
      owned: {},           // "charId|Q" -> 5 位掩码
      freeAt: now || 0,    // 上次结算免费券的时间（毫秒）
      claimedCard: {},     // 卡级奖励已领
      claimedChar: {},     // 角色级奖励已领
      claimedMile: {},     // 里程碑已领
      focusChar: null,     // 指定角色
      focusLeft: 0,        // 还有几次抽卡应用指定角色
      recent: [],          // 最近抽到的卡（UI 展示用，最多 12 条）
      dev: false,          // 开发者模式（彩蛋）：抽卡不消耗券
      devAt: 0,
      codes: {},           // 已兑换的兑换码
      stats: { draws: 0, byQ: byQ, dustEarned: 0, newCards: 0 }
    };
  }

  function storage() {
    try {
      if (typeof localStorage !== 'undefined' && localStorage) return localStorage;
    } catch (e) { /* 隐私模式等 */ }
    return null;
  }

  function load() {
    var s = storage();
    var now = Date.now();
    if (!s) return newState(now);
    try {
      var raw = s.getItem(SAVE_KEY);
      if (!raw) return newState(now);
      var st = JSON.parse(raw);
      return migrate(st, now);
    } catch (e) {
      return newState(now);
    }
  }

  /* 老存档补字段，避免升级后读档炸掉 */
  function migrate(st, now) {
    var base = newState(now);
    if (!st || typeof st !== 'object') return base;
    var out = {};
    Object.keys(base).forEach(function (k) {
      out[k] = st[k] === undefined ? base[k] : st[k];
    });
    out.stats = st.stats && typeof st.stats === 'object' ? st.stats : base.stats;
    if (!out.stats.byQ) out.stats.byQ = base.stats.byQ;
    Q.forEach(function (q) {
      if (typeof out.stats.byQ[q.id] !== 'number') out.stats.byQ[q.id] = 0;
    });
    ['owned', 'claimedCard', 'claimedChar', 'claimedMile', 'codes'].forEach(function (k) {
      if (!out[k] || typeof out[k] !== 'object') out[k] = {};
    });
    if (typeof out.dev !== 'boolean') out.dev = !!out.dev;
    if (typeof out.devAt !== 'number' || !isFinite(out.devAt)) out.devAt = 0;
    if (!Array.isArray(out.recent)) out.recent = [];
    out.recent = out.recent.filter(function (r) {
      return r && r.charId && r.q && typeof r.period === 'number';
    }).slice(-12);
    ['tickets', 'dust', 'premium', 'focusLeft'].forEach(function (k) {
      if (typeof out[k] !== 'number' || !isFinite(out[k])) out[k] = base[k];
    });
    ['draws', 'dustEarned', 'newCards'].forEach(function (k) {
      if (typeof out.stats[k] !== 'number') out.stats[k] = 0;
    });
    if (typeof out.freeAt !== 'number' || !isFinite(out.freeAt)) out.freeAt = now;
    // 丢掉指向已不存在角色/品质的键（例如后来删掉了某个角色）
    var valid = {};
    Object.keys(out.owned).forEach(function (k) {
      var parts = k.split('|');
      if (parts.length === 2 && charById(parts[0]) && qualityIndex(parts[1]) >= 0) {
        valid[k] = out.owned[k];
      }
    });
    out.owned = valid;
    return out;
  }

  function save(st) {
    var s = storage();
    if (!s) return false;
    try {
      s.setItem(SAVE_KEY, JSON.stringify(st));
      return true;
    } catch (e) {
      return false;
    }
  }

  /* ---------------- 免费券 ---------------- */

  /* 按真实时间累积免费券，返回新领的张数 */
  function tickFree(st, nowMs) {
    var now = nowMs || Date.now();
    // 注意用类型判断，不能用 !st.freeAt：时间戳 0 是合法值
    if (typeof st.freeAt !== 'number' || !isFinite(st.freeAt)) st.freeAt = now;
    var elapsed = (now - st.freeAt) / 1000;
    if (elapsed < 0) { st.freeAt = now; return 0; }   // 系统时间被改过
    var gain = Math.floor(elapsed / FREE_INTERVAL);
    if (gain <= 0) return 0;
    var room = FREE_CAP - st.tickets;
    if (room <= 0) {
      // 券已满，计时不累积（否则一花完就瞬间爆一堆）
      st.freeAt = now;
      return 0;
    }
    var add = Math.min(gain, room);
    st.tickets += add;
    st.freeAt += add * FREE_INTERVAL * 1000;
    if (st.tickets >= FREE_CAP) st.freeAt = now;
    return add;
  }

  /* 距下一张免费券还有多少秒 */
  function nextFreeIn(st, nowMs) {
    var now = nowMs || Date.now();
    if (st.tickets >= FREE_CAP) return -1;
    var since = typeof st.freeAt === 'number' && isFinite(st.freeAt) ? st.freeAt : now;
    var elapsed = (now - since) / 1000;
    return Math.max(0, FREE_INTERVAL - elapsed);
  }

  /* ---------------- 抽卡 ---------------- */

  /* 按权重抽品质。pool 是 {id: weight} */
  function rollQuality(rng, poolId) {
    var w = POOLS[poolId] || POOLS.normal;
    var total = 0;
    var i;
    for (i = 0; i < Q.length; i++) total += w[Q[i].id] || 0;
    var r = (rng || Math.random)() * total;
    var acc = 0;
    for (i = 0; i < Q.length; i++) {
      acc += w[Q[i].id] || 0;
      if (r < acc) return Q[i].id;
    }
    return Q[Q.length - 1].id;
  }

  function rollPeriod(rng) {
    var total = 0;
    var i;
    for (i = 0; i < P.length; i++) total += P[i].rate;
    var r = (rng || Math.random)() * total;
    var acc = 0;
    for (i = 0; i < P.length; i++) {
      acc += P[i].rate;
      if (r < acc) return P[i].i;
    }
    return P.length - 1;
  }

  function rollChar(rng) {
    var r = (rng || Math.random)();
    var idx = Math.floor(r * CHAR_IDS.length);
    if (idx >= CHAR_IDS.length) idx = CHAR_IDS.length - 1;
    return CHAR_IDS[idx];
  }

  function qualityDust(qid, period) {
    var q = q ? null : null;
    for (var i = 0; i < Q.length; i++) if (Q[i].id === qid) q = Q[i];
    if (!q) return 0;
    var mult = PERIOD_DUST[period] === undefined ? 1 : PERIOD_DUST[period];
    return Math.round(q.dust * mult);
  }

  /* 单次抽卡结果：不写状态，供 UI 先播动画再落库 */
  function rollOne(st, opts, rng) {
    var poolId = opts && opts.pool === 'premium' ? 'premium' : 'normal';
    var q = rollQuality(rng, poolId);
    var period = rollPeriod(rng);
    var charId;
    if (st.focusLeft > 0 && st.focusChar) charId = st.focusChar;
    else charId = rollChar(rng);
    var k = key(charId, q);
    var mask = st.owned[k] || 0;
    var isNew = !hasPeriod(mask, period);
    return {
      charId: charId,
      q: q,
      period: period,
      key: k,
      isNew: isNew,
      dust: isNew ? 0 : qualityDust(q, period)
    };
  }

  /* 抽 n 次并结算 */
  function draw(st, n, opts, rng) {
    var poolId = opts && opts.pool === 'premium' ? 'premium' : 'normal';
    var out = {
      cards: [],
      dust: 0,
      newCount: 0,
      pool: poolId,
      rewards: []
    };
    for (var i = 0; i < n; i++) {
      var c = rollOne(st, opts, rng);
      var mask = st.owned[c.key] || 0;
      if (c.isNew) {
        st.owned[c.key] = mask | (1 << c.period);
        out.newCount++;
        st.stats.newCards++;
      } else {
        st.dust += c.dust;
        st.stats.dustEarned += c.dust;
        out.dust += c.dust;
      }
      // 只有真的指定了角色才扣次数：否则买了券还没选人就去抽卡，次数会被白白吃掉
      if (st.focusLeft > 0 && st.focusChar) st.focusLeft--;
      st.stats.draws++;
      st.stats.byQ[c.q] = (st.stats.byQ[c.q] || 0) + 1;
      st.recent.push({ charId: c.charId, q: c.q, period: c.period, isNew: c.isNew });
      if (st.recent.length > 12) st.recent = st.recent.slice(-12);
      out.cards.push(c);
    }
    out.rewards = collectRewards(st);
    return out;
  }

  /* 消耗券抽卡。返回 null 表示券不够 */
  function drawWithCost(st, n, opts, rng) {
    var usePremium = opts && opts.pool === 'premium';
    var dev = !!st.dev;
    if (usePremium) {
      if (!dev && st.premium < 1) return { error: 'no-premium' };
      if (!dev) st.premium -= 1;
      var res = draw(st, 10, { pool: 'premium' }, rng);
      res.consumed = dev ? 0 : 'premium';
      res.dev = dev;
      return res;
    }
    var cost = n === 10 ? 9 : n;
    if (!dev && st.tickets < cost) {
      return { error: 'no-ticket', need: cost, have: st.tickets };
    }
    if (!dev) st.tickets -= cost;
    var r = draw(st, n, { pool: 'normal' }, rng);
    r.consumed = dev ? 0 : cost;
    r.dev = dev;
    return r;
  }

  /* ---------------- 图鉴与奖励 ---------------- */

  /* 只统计"目录里真实存在"的卡，避免删角色后旧存档留下脏数据 */
  function cardCount(st) {
    var n = 0;
    D.CHARS.forEach(function (c) {
      Q.forEach(function (q) {
        if ((st.owned[key(c.id, q.id)] || 0) !== 0) n++;
      });
    });
    return n;
  }

  function periodTotal(st) {
    var n = 0;
    D.CHARS.forEach(function (c) {
      Q.forEach(function (q) {
        n += countPeriods(st.owned[key(c.id, q.id)] || 0);
      });
    });
    return n;
  }

  /* 某个角色的收集情况 */
  function charProgress(st, charId) {
    var have = 0;
    var full = 0;   // 已集齐时期的卡数
    Q.forEach(function (q) {
      var mask = st.owned[key(charId, q.id)] || 0;
      var c = countPeriods(mask);
      have += c;
      if (c === P.length) full++;
    });
    return { have: have, need: Q.length * P.length, full: full, cards: Q.length };
  }

  /* 某张卡（角色+品质）的时期情况 */
  function cardProgress(st, charId, qid) {
    var mask = st.owned[key(charId, qid)] || 0;
    return { mask: mask, have: countPeriods(mask), need: P.length };
  }

  /* 扫描并发放所有达成但未领的奖励 */
  function collectRewards(st) {
    var got = [];
    var i;
    D.CHARS.forEach(function (c) {
      Q.forEach(function (q) {
        var k = key(c.id, q.id);
        if ((st.owned[k] || 0) === (1 << P.length) - 1 && !st.claimedCard[k]) {
          st.claimedCard[k] = 1;
          st.dust += CARD_REWARD_DUST;
          st.stats.dustEarned += CARD_REWARD_DUST;
          got.push({
            type: 'card',
            charId: c.id,
            q: q.id,
            title: '集齐「' + c.v[q.id].n + '」全时期',
            dust: CARD_REWARD_DUST
          });
        }
      });
      var pr = charProgress(st, c.id);
      if (pr.have === pr.need && !st.claimedChar[c.id]) {
        st.claimedChar[c.id] = 1;
        st.dust += CHAR_REWARD_DUST;
        st.stats.dustEarned += CHAR_REWARD_DUST;
        got.push({
          type: 'char',
          charId: c.id,
          title: '完成「' + c.name + '」全图鉴',
          dust: CHAR_REWARD_DUST
        });
      }
    });
    for (i = 0; i < MILESTONES.length; i++) {
      var m = MILESTONES[i];
      if (st.stats.draws >= m.draws && !st.claimedMile[String(m.draws)]) {
        st.claimedMile[String(m.draws)] = 1;
        st.dust += m.dust;
        st.stats.dustEarned += m.dust;
        got.push({ type: 'mile', draws: m.draws, title: '抽卡 ' + m.draws + ' 次', dust: m.dust });
      }
    }
    return got;
  }

  /* ---------------- 商店 ---------------- */

  function buy(st, itemId) {
    var item = null;
    for (var i = 0; i < SHOP.length; i++) if (SHOP[i].id === itemId) item = SHOP[i];
    if (!item) return { error: 'no-item' };
    if (st.dust < item.cost) return { error: 'no-dust', need: item.cost, have: st.dust };
    st.dust -= item.cost;
    var g = item.gives;
    if (g.tickets) st.tickets += g.tickets;
    if (g.premium) st.premium += g.premium;
    if (g.focus) {
      // 指定角色券：有选中的角色才生效，否则先存成一次机会
      st.focusLeft += 1;
    }
    return { ok: true, item: item };
  }

  /* 选一个指定角色（消耗一次 focusLeft） */
  function setFocus(st, charId) {
    if (st.focusLeft <= 0) return { error: 'no-focus' };
    if (!charById(charId)) return { error: 'bad-char' };
    st.focusChar = charId;
    return { ok: true, char: charById(charId) };
  }

  /* ---------------- 彩蛋 ---------------- */

  /* 兑换码：输对了直接开开发者模式 */
  var CODES = {
    '54ezzm88': { type: 'dev', label: '开发者模式' }
  };

  /* 开发者模式：抽卡不消耗券 */
  function enableDev(st) {
    st.dev = true;
    st.devAt = Date.now();
    return { ok: true };
  }

  function redeem(st, raw) {
    var code = String(raw == null ? '' : raw).trim().toLowerCase().replace(/\s+/g, '');
    if (!code) return { error: 'empty' };
    var item = CODES[code];
    if (!item) return { error: 'bad-code' };
    if (st.codes[code]) return { error: 'used' };
    st.codes[code] = 1;
    if (item.type === 'dev') {
      enableDev(st);
      return { ok: true, type: 'dev', label: item.label };
    }
    return { ok: true, type: 'unknown' };
  }

  /* 入口用：所有兑换码列表（测试用） */
  function codeList() {
    return Object.keys(CODES);
  }

  /* ---------------- 其它 ---------------- */

  function reset() {
    var s = storage();
    if (s) { try { s.removeItem(SAVE_KEY); } catch (e) { /* ignore */ } }
    return newState(Date.now());
  }

  root.KAL = {
    SAVE_KEY: SAVE_KEY,
    FREE_INTERVAL: FREE_INTERVAL,
    FREE_CAP: FREE_CAP,
    START_TICKETS: START_TICKETS,
    POOLS: POOLS,
    SHOP: SHOP,
    MILESTONES: MILESTONES,
    CARD_REWARD_DUST: CARD_REWARD_DUST,
    CHAR_REWARD_DUST: CHAR_REWARD_DUST,
    PERIOD_DUST: PERIOD_DUST,

    key: key,
    charById: charById,
    qualityIndex: qualityIndex,
    hasPeriod: hasPeriod,
    countPeriods: countPeriods,
    periodName: periodName,

    newState: newState,
    load: load,
    save: save,
    reset: reset,
    migrate: migrate,

    tickFree: tickFree,
    nextFreeIn: nextFreeIn,

    rollQuality: rollQuality,
    rollPeriod: rollPeriod,
    rollChar: rollChar,
    qualityDust: qualityDust,
    rollOne: rollOne,
    draw: draw,
    drawWithCost: drawWithCost,

    cardCount: cardCount,
    periodTotal: periodTotal,
    charProgress: charProgress,
    cardProgress: cardProgress,
    collectRewards: collectRewards,

    buy: buy,
    setFocus: setFocus,

    CODES: CODES,
    codeList: codeList,
    redeem: redeem,
    enableDev: enableDev
  };
})(typeof window !== 'undefined' ? window : globalThis);
