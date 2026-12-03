/* 《扎啤牌库》界面层
 *
 * 负责所有 DOM 渲染、抽卡动画、音效、存档节流。
 * 游戏规则不在这里，全部调 window.KAL。
 */
(function () {
  'use strict';

  var KA = window.KA;
  var KAL = window.KAL;
  var Q = KA.QUALITIES;
  var P = KA.PERIODS;

  var st = KAL.load();
  var view = 'draw';

  /* ---------------- 小工具 ---------------- */

  function $(id) { return document.getElementById(id); }

  function esc(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  function fmt(n) {
    return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  var QMAP = {};
  Q.forEach(function (q) { QMAP[q.id] = q; });

  function qRank(qid) {
    for (var i = 0; i < Q.length; i++) if (Q[i].id === qid) return i;
    return 0;
  }

  /* 存档节流：连点时不至于每帧写 localStorage */
  var saveTimer = null;
  function saveSoon() {
    if (saveTimer) return;
    saveTimer = setTimeout(function () { saveTimer = null; KAL.save(st); }, 250);
  }
  function saveNow() { KAL.save(st); }

  /* ---------------- 音效（WebAudio 合成，无音频文件） ---------------- */

  var Audio = (function () {
    var ctx = null;
    var muted = false;
    try { muted = localStorage.getItem('jina-cards-mute') === '1'; } catch (e) { /* ignore */ }

    function ac() {
      if (!ctx) {
        var C = window.AudioContext || window.webkitAudioContext;
        if (!C) return null;
        try { ctx = new C(); } catch (e) { return null; }
      }
      if (ctx.state === 'suspended') { try { ctx.resume(); } catch (e) { /* ignore */ } }
      return ctx;
    }

    function blip(freq, dur, type, vol, at) {
      if (muted) return;
      var c = ac();
      if (!c) return;
      var t0 = c.currentTime + (at || 0);
      var osc = c.createOscillator();
      var g = c.createGain();
      osc.type = type || 'sine';
      osc.frequency.setValueAtTime(freq, t0);
      g.gain.setValueAtTime(0, t0);
      g.gain.linearRampToValueAtTime(vol === undefined ? 0.09 : vol, t0 + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0008, t0 + dur);
      osc.connect(g);
      g.connect(c.destination);
      osc.start(t0);
      osc.stop(t0 + dur + 0.02);
    }

    /* 音高滑上去的"啵"，稀有卡用 */
    function sweep(f0, f1, dur, vol) {
      if (muted) return;
      var c = ac();
      if (!c) return;
      var t0 = c.currentTime;
      var osc = c.createOscillator();
      var g = c.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f0, t0);
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, f1), t0 + dur);
      g.gain.setValueAtTime(0, t0);
      g.gain.linearRampToValueAtTime(vol === undefined ? 0.1 : vol, t0 + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0008, t0 + dur);
      osc.connect(g);
      g.connect(c.destination);
      osc.start(t0);
      osc.stop(t0 + dur + 0.02);
    }

    return {
      tap: function () { blip(680, 0.06, 'sine', 0.05); },
      pack: function () { sweep(220, 520, 0.22, 0.07); },
      flip: function () { blip(880, 0.08, 'triangle', 0.055); },
      rare: function () { sweep(520, 1180, 0.3, 0.085); },
      myth: function () {
        sweep(700, 1900, 0.5, 0.1);
        blip(1320, 0.6, 'sine', 0.055, 0.1);
        blip(1760, 0.5, 'sine', 0.045, 0.22);
      },
      gain: function () { blip(1046, 0.13, 'sine', 0.07); blip(1568, 0.16, 'sine', 0.05, 0.06); },
      isMuted: function () { return muted; },
      toggle: function () {
        muted = !muted;
        try { localStorage.setItem('jina-cards-mute', muted ? '1' : '0'); } catch (e) { /* ignore */ }
        return muted;
      }
    };
  })();

  /* ---------------- 卡片渲染 ---------------- */

  /* opt: { locked, period, hero } */
  function cardHTML(charId, qid, opt) {
    opt = opt || {};
    var c = KAL.charById(charId);
    var v = c.v[qid];
    var mask = st.owned[KAL.key(charId, qid)] || 0;
    var locked = opt.locked !== undefined ? opt.locked : mask === 0;

    var cls = 'card' + (locked ? ' locked' : '');
    var name = locked ? '？？？' : v.n;

    var art = '<span class="card-emo">' + v.e + '</span>' +
              '<span class="card-emo2">' + v.e2 + '</span>';
    if (qid === 'TOP') {
      art += '<span class="photo-wrap"><img class="card-photo" alt="" ' +
             'src="assets/top/' + charId + '.webp" ' +
             'onerror="if(!this.dataset.f){this.dataset.f=1;this.src=\'assets/top/' + charId + '.jpg\'}' +
             'else{this.parentNode.remove()}"><i></i></span>';
    }

    var dots = '';
    for (var i = 0; i < P.length; i++) {
      dots += '<i class="pdot' + (KAL.hasPeriod(mask, i) ? ' on' : '') + '"></i>';
    }

    var ribbon = opt.hero || opt.showQ
      ? '<span class="card-ribbon">' + qid + '</span>'
      : '';

    return '<div class="' + cls + '" data-q="' + qid + '" data-char="' + charId + '" data-qid="' + qid + '">' +
      '<div class="card-art">' + art + '</div>' +
      '<div class="card-periods">' + dots + '</div>' +
      ribbon +
      '<div class="card-name">' + esc(name) + '</div>' +
      '</div>';
  }

  /* ---------------- 顶栏 / 资源 ---------------- */

  var lastTicket = null;
  var lastDust = null;

  function renderRes() {
    var t = $('num-ticket');
    var d = $('num-dust');
    t.textContent = st.dev ? '∞' : fmt(st.tickets);
    d.textContent = fmt(st.dust);
    if (lastTicket !== null && st.tickets > lastTicket) bump('res-ticket');
    if (lastDust !== null && st.dust > lastDust) bump('res-dust');
    lastTicket = st.tickets;
    lastDust = st.dust;
    $('shop-dust').textContent = fmt(st.dust);

    var badge = $('dev-badge');
    if (badge) badge.hidden = !st.dev;
    var pill = $('res-ticket');
    if (pill) {
      pill.classList.toggle('dev', !!st.dev);
      pill.title = st.dev ? '开发者模式：抽卡不消耗券' : '抽卡券';
    }
  }

  function bump(id) {
    var el = $(id);
    el.classList.remove('bump');
    void el.offsetWidth;
    el.classList.add('bump');
  }

  /* ---------------- 抽卡页 ---------------- */

  var poolBuilt = false;

  function renderDraw() {
    if (!poolBuilt) {
      var picks = ['wangjunxiang', 'dashuai', 'jiming', 'liucheng', 'maomao'].filter(function (id) {
        return !!KAL.charById(id);
      });
      if (picks.length < 5) picks = KA.CHARS.slice(0, 5).map(function (c) { return c.id; });
      $('pool-art').innerHTML = picks.map(function (id) {
        var c = KAL.charById(id);
        return '<div class="mini">' + c.v.TOP.e + '</div>';
      }).join('');
      var desc = $('pool-desc');
      if (desc) desc.textContent = KA.CHARS.length + ' 位基娜群英 · ' + KA.STATS.total + ' 个历史时期';
      var tot = $('dex-total-total');
      if (tot) tot.textContent = '/ ' + KA.STATS.total + ' 时期';
      poolBuilt = true;
    }

    var have = KAL.periodTotal(st);
    var total = KA.STATS.total;
    var pct = (have / total) * 100;
    $('dex-percent').textContent = pct.toFixed(1) + '%';
    $('dex-bar').style.width = pct + '%';
    $('dex-count').textContent = have + ' / ' + total;

    $('btn-single').disabled = !st.dev && st.tickets < 1;
    $('btn-ten').disabled = !st.dev && st.tickets < 9;
    $('btn-single').querySelector('.btn-cost').textContent = st.dev ? '免费' : '🎫 1';
    $('btn-ten').querySelector('.btn-cost').textContent = st.dev
      ? '免费'
      : (st.tickets < 9 ? '🎫 9 · 还差 ' + (9 - st.tickets) : '🎫 9');

    if (!$('rate-rows').childElementCount) {
      $('rate-rows').innerHTML = Q.map(function (q) {
        return '<div class="rate-cell"><i class="qdot" style="background:' + q.glow + '"></i>' +
          '<span class="qname">' + q.label + '</span>' +
          '<span class="qrate">' + q.rate + '%</span></div>';
      }).join('');
    }

    renderFreeTimer();
    renderRecent();
    renderQualityProgress();
    renderUseRow();
  }

  /* 星尘兑换来的道具：直接在抽卡页用掉 */
  function renderUseRow() {
    var row = $('use-row');
    if (!row) return;
    var tip = $('focus-tip');
    var hasPremium = st.premium > 0 || st.dev;
    var hasFocus = st.focusLeft > 0;

    row.hidden = !(hasPremium || hasFocus);
    if (row.hidden) {
      if (tip) tip.hidden = true;
      return;
    }

    $('premium-num').textContent = st.dev ? '∞' : st.premium;
    $('focus-num').textContent = st.focusLeft;
    $('btn-premium').classList.toggle('ready', hasPremium);
    $('btn-focus').classList.toggle('ready', hasFocus);

    if (hasFocus && st.focusChar) {
      var c = KAL.charById(st.focusChar);
      tip.hidden = false;
      tip.innerHTML = '🎯 本命：<b>' + esc(c.name) + '</b> · 下一抽第一张必出' +
        '<button class="ft-cancel" id="ft-cancel">取消</button>';
      var cancel = $('ft-cancel');
      if (cancel) {
        cancel.addEventListener('click', function () {
          st.focusChar = null;
          st.focusLeft = 0;
          saveNow();
          renderAll();
          toast('已取消本命');
        });
      }
    } else if (tip) {
      tip.hidden = true;
    }
  }

  /* 选本命角色 */
  function openPickChar() {
    if (st.focusLeft <= 0) {
      toast('没有指定角色券，去商店用星尘兑换');
      return;
    }
    var items = KA.CHARS.map(function (c) {
      var ava = photoExists(c.id)
        ? '<img src="' + photoSrc(c.id) + '" alt="">'
        : c.v.TOP.e;
      return '<button class="pick-char" data-pick="' + c.id + '">' +
        '<span class="pick-ava">' + ava + '</span>' +
        '<span><span class="pick-name">' + esc(c.name) + '</span>' +
        '<span class="pick-role">' + esc(c.role) + '</span></span>' +
        '</button>';
    }).join('');
    openSheet(
      '<div class="pick-head">选择本命角色' +
      '<span>这次指定只作用于下一抽的第一张卡</span></div>' +
      '<div class="pick-grid">' + items + '</div>'
    );
  }

  /* 每个品质的收集进度（所有角色 × 5 个时期） */
  function renderQualityProgress() {
    var box = $('qprog-list');
    if (!box) return;
    box.innerHTML = Q.map(function (q) {
      var have = 0;
      KA.CHARS.forEach(function (c) {
        have += KAL.countPeriods(st.owned[KAL.key(c.id, q.id)] || 0);
      });
      var need = KA.CHARS.length * P.length;
      var pct = (have / need) * 100;
      return '<div class="qprog-row q-' + q.id + (have === need ? ' done' : '') + '">' +
        '<span class="qprog-tag">' + q.label + '</span>' +
        '<span class="qprog-bar"><i style="width:' + pct + '%"></i></span>' +
        '<span class="qprog-num">' + have + '/' + need + '</span>' +
      '</div>';
    }).join('');
  }

  function renderRecent() {
    var strip = $('recent-strip');
    var list = (st.recent || []).slice().reverse();
    if (!list.length) {
      strip.innerHTML = '<div class="recent-empty">还没有抽过卡</div>';
      $('recent-count').textContent = '';
      return;
    }
    $('recent-count').textContent = '共抽 ' + fmt(st.stats.draws) + ' 次';
    strip.innerHTML = list.map(function (r) {
      return '<div class="rc">' + cardHTML(r.charId, r.q, { locked: false, small: true }) + '</div>';
    }).join('');
  }

  function renderFreeTimer() {
    var el = $('free-timer');
    var cap = $('free-cap');
    cap.textContent = '免费券 ' + st.tickets + '/' + KAL.FREE_CAP;
    var left = KAL.nextFreeIn(st, Date.now());
    if (left < 0) {
      el.textContent = '免费券已满';
      el.style.color = '#ffd479';
    } else {
      el.textContent = '下一张免费券：' + Math.ceil(left) + 's';
      el.style.color = '';
    }
  }

  /* ---------------- 图鉴页 ---------------- */

  function renderDex() {
    var have = KAL.periodTotal(st);
    var total = KA.STATS.total;
    $('dex-total-num').textContent = fmt(have);
    var missing = total - have;
    $('dex-total-sub').textContent = missing === 0
      ? '全部集齐了，你是创世神本人'
      : '还有 ' + fmt(missing) + ' 个时期没见过';

    $('dex-grid').innerHTML = KA.CHARS.map(function (c) {
      var pr = KAL.charProgress(st, c.id);
      var pct = (pr.have / pr.need) * 100;
      var dots = pr.have;
      var chips = Q.map(function (q) {
        var p = KAL.cardProgress(st, c.id, q.id);
        return '<span class="dex-chip q-' + q.id + '"><i style="width:' +
          ((p.have / p.need) * 100) + '%;background:' + q.glow + '"></i></span>';
      }).join('');

      var avaInner;
      if (photoExists(c.id)) {
        avaInner = '<img src="' + photoSrc(c.id) + '" alt="" onerror="this.parentNode.textContent=\'' +
          c.v.TOP.e + '\'">';
      } else {
        avaInner = c.v.TOP.e;
      }

      return '<button class="dex-char' + (pr.have === pr.need ? ' done' : '') + '" data-char="' + c.id + '">' +
        '<div class="dex-char-top">' +
          '<div class="dex-ava">' + avaInner + '</div>' +
          '<div><div class="dex-name">' + esc(c.name) + '</div>' +
          '<div class="dex-role">' + esc(c.role) + '</div></div>' +
        '</div>' +
        '<div class="dex-char-bar"><i style="width:' + pct + '%"></i></div>' +
        '<div class="dex-chips">' + chips + '</div>' +
        '<div class="dex-sub" style="margin-top:6px;text-align:right">' + dots + '/' + pr.need + '</div>' +
        '</button>';
    }).join('');
  }

  /* TOP 卡照片是否存在：懒探测，只探一次 */
  var photoState = {};
  var photoPending = 0;
  function photoSrc(id) { return 'assets/top/' + id + '.webp'; }
  function photoExists(id) { return photoState[id] === true; }

  function probePhotos() {
    KA.CHARS.forEach(function (c) {
      if (photoState[c.id] !== undefined) return;
      photoPending++;
      var img = new Image();
      img.onload = function () { photoState[c.id] = true; photoDone(); };
      img.onerror = function () { photoState[c.id] = false; photoDone(); };
      img.src = photoSrc(c.id);
    });
  }

  /* 全部探完统一重绘一次，否则首次进图鉴时头像还是 emoji */
  function photoDone() {
    photoPending--;
    if (photoPending > 0) return;
    renderDex();
    if (view === 'draw') renderDraw();
  }

  /* ---------------- 商店页 ---------------- */

  function renderShop() {
    $('shop-dust').textContent = fmt(st.dust);
    $('shop-list').innerHTML = KAL.SHOP.map(function (item) {
      var afford = st.dust >= item.cost;
      var icons = { ticket1: '🎫', ticket10: '🎫', premium: '🎁', focus: '🎯' };
      var extra = '';
      if (item.id === 'premium') extra = ' · 持有 ' + st.premium;
      if (item.id === 'focus') extra = ' · 待用 ' + st.focusLeft;
      return '<div class="shop-item">' +
        '<div class="shop-ico">' + (icons[item.id] || '🎴') + '</div>' +
        '<div class="shop-info">' +
          '<div class="shop-name">' + esc(item.name) + extra + '</div>' +
          '<div class="shop-desc">' + esc(item.desc) + '</div>' +
        '</div>' +
        '<button class="shop-buy' + (afford ? ' ok' : '') + '" data-buy="' + item.id + '"' +
          (afford ? '' : ' disabled') + '>✨ ' + item.cost + '</button>' +
      '</div>';
    }).join('');
  }

  /* ---------------- 全量重绘 ---------------- */

  function renderAll() {
    renderRes();
    renderDraw();
    renderDex();
    renderShop();
  }

  /* ---------------- 抽屉 ---------------- */

  function openSheet(html) {
    $('sheet-body').innerHTML = html;
    $('sheet-mask').hidden = false;
  }
  function closeSheet() {
    $('sheet-mask').hidden = true;
  }

  function openChar(charId) {
    var c = KAL.charById(charId);
    var pr = KAL.charProgress(st, charId);

    var avaInner;
    if (photoExists(charId)) {
      avaInner = '<img src="' + photoSrc(charId) + '" alt="" onerror="this.parentNode.textContent=\'' +
        c.v.TOP.e + '\'">';
    } else {
      avaInner = c.v.TOP.e;
    }

    var blocks = Q.map(function (q) {
      var p = KAL.cardProgress(st, charId, q.id);
      var cards = P.map(function (pd) {
        var own = KAL.hasPeriod(p.mask, pd.i);
        return cardHTML(charId, q.id, { locked: !own, period: pd.i });
      }).join('');
      return '<div class="qblock">' +
        '<div class="qblock-head q-' + q.id + '">' +
          '<span class="qtag">' + q.label + '</span>' +
          '<span class="qblock-name">' + esc(c.v[q.id].n) + '</span>' +
          '<span class="qblock-prog">' + p.have + '/' + p.need + '</span>' +
        '</div>' +
        '<div class="qblock-cards">' + cards + '</div>' +
      '</div>';
    }).join('');

    openSheet(
      '<div class="dex-detail-head">' +
        '<div class="dex-detail-ava">' + avaInner + '</div>' +
        '<div><div class="dex-detail-name">' + esc(c.name) + '</div>' +
        '<div class="dex-detail-role">' + esc(c.role) + '</div>' +
        '<div class="dex-detail-trait">' + esc(c.trait) + '</div></div>' +
      '</div>' +
      '<div class="card-meta" style="margin-bottom:14px">收集进度 <b>' + pr.have + ' / ' + pr.need + '</b>' +
        (st.claimedChar[charId] ? ' · <b style="color:#ffd479">全图鉴奖励已领</b>' : '') + '</div>' +
      blocks
    );
  }

  function openCard(charId, qid, period) {
    var c = KAL.charById(charId);
    var v = c.v[qid];
    var p = KAL.cardProgress(st, charId, qid);
    var q = QMAP[qid];

    var periods = P.map(function (pd) {
      var own = KAL.hasPeriod(p.mask, pd.i);
      return '<div class="period-item' + (own ? ' own' : '') + '">' +
        '<span class="pi-mark">' + (own ? pd.mark : '🔒') + '</span>' +
        '<span class="pi-name">' + pd.name + '</span>' +
        '<span class="pi-state">' + (own ? '已收集' : '未收集 · ' + pd.rate + '%') + '</span>' +
      '</div>';
    }).join('');

    openSheet(
      '<div class="card-hero">' + cardHTML(charId, qid, { hero: true }) + '</div>' +
      '<div class="card-meta">' +
        '<div>角色：<b>' + esc(c.name) + '</b>（' + esc(c.role) + '）</div>' +
        '<div>品质：<b style="color:' + q.glow + '">' + q.label + ' · ' + q.name + '</b>（' + q.rate + '%）</div>' +
        '<div>时期：<b>' + p.have + ' / ' + p.need + '</b>' +
          (st.claimedCard[KAL.key(charId, qid)] ? ' · <b style="color:#ffd479">集齐奖励已领</b>' : '') + '</div>' +
      '</div>' +
      '<div class="card-flavor">「' + esc(v.n) + '」——' + esc(v.d) + '</div>' +
      '<div class="period-list">' + periods + '</div>'
    );
  }

  /* ---------------- 抽卡动画 ---------------- */

  var anim = { timers: [], running: false, skipped: false, pending: null, cards: [] };

  function clearTimers() {
    anim.timers.forEach(function (t) { clearTimeout(t); });
    anim.timers = [];
  }
  function later(fn, ms) {
    anim.timers.push(setTimeout(fn, ms));
  }

  function startDraw(n, pool) {
    if (anim.running) return;
    var usePremium = pool === 'premium';
    var res = KAL.drawWithCost(st, n, { pool: usePremium ? 'premium' : 'normal' }, Math.random);
    if (res.error) {
      if (res.error === 'no-ticket') toast('抽卡券不足，还差 ' + (res.need - res.have) + ' 张');
      else if (res.error === 'no-premium') toast('没有高级卡包券了，去商店用星尘兑换');
      return;
    }
    Audio.tap();
    saveNow();
    renderRes();
    renderDraw();
    renderDex();
    playDraw(res);
  }

  function playDraw(res) {
    anim.running = true;
    anim.skipped = false;
    anim.pending = res;

    var overlay = $('overlay');
    var pack = $('pack');
    var area = $('reveal-area');
    var sum = $('draw-summary');
    var skip = $('btn-skip');
    var next = $('btn-next');

    overlay.hidden = false;
    pack.hidden = false;
    pack.classList.remove('opening');
    area.innerHTML = '';
    area.className = 'reveal-area';
    sum.hidden = true;
    sum.innerHTML = '';
    skip.hidden = false;
    next.hidden = true;

    // 从低到高排，让好东西压轴
    var cards = res.cards.slice().sort(function (a, b) {
      var d = qRank(a.q) - qRank(b.q);
      return d !== 0 ? d : a.period - b.period;
    });
    anim.cards = cards;

    clearTimers();
    Audio.pack();

    later(function () {
      pack.classList.add('opening');
    }, 420);

    later(function () {
      pack.hidden = true;
      resetArea(cards, area);
      revealStep(cards, 0, area);
    }, 900);
  }

  /* 每翻一张才把一个卡槽插进 DOM，这样入场动画正好在出现时播 */
  function slotHTML(c) {
    var inner = cardHTML(c.charId, c.q, { locked: false, showQ: true });
    var tags = '';
    if (c.isNew) tags += '<span class="new-tag">NEW</span>';
    else tags += '<span class="dup-tag">+✨' + fmt(c.dust) + '</span>';
    return tags + inner;
  }

  function resetArea(cards, area) {
    area.className = 'reveal-area ' + (cards.length > 1 ? 'ten' : 'one');
    area.innerHTML = '';
  }

  function appendCard(cards, i, area, withPop) {
    var c = cards[i];
    if (!c) return null;
    var d = document.createElement('div');
    d.className = 'slot' + (withPop ? ' pop' : '') + (qRank(c.q) >= 3 ? ' mega' : '');
    d.dataset.i = String(i);
    d.innerHTML = slotHTML(c);
    area.appendChild(d);
    return d;
  }

  function revealStep(cards, i, area) {
    if (anim.skipped) return;
    if (i >= cards.length) return finishReveal();

    var c = cards[i];
    appendCard(cards, i, area, true);

    var r = qRank(c.q);
    if (r >= 5) {
      Audio.myth();
      later(function () { revealStep(cards, i + 1, area); }, 900);
      return;
    }
    if (r >= 3) {
      Audio.rare();
      later(function () { revealStep(cards, i + 1, area); }, 420);
      return;
    }
    Audio.flip();
    later(function () { revealStep(cards, i + 1, area); }, 130);
  }

  function finishReveal() {
    var res = anim.pending;
    if (!res) return;
    var area = $('reveal-area');

    // 跳过时把还没翻的补齐
    var cards = anim.cards || [];
    while (area.children.length < cards.length) {
      appendCard(cards, area.children.length, area, false);
    }

    var sum = $('draw-summary');
    var parts = [];
    parts.push('<div class="sum-line">新卡 <b>' + res.newCount + '</b> 张' +
      (res.dust > 0 ? '　重复换星尘 <b>+' + fmt(res.dust) + '</b>' : '') + '</div>');
    if (res.rewards && res.rewards.length) {
      res.rewards.forEach(function (r) {
        parts.push('<div class="sum-reward">🏆 ' + esc(r.title) + '　+✨' + fmt(r.dust) + '</div>');
      });
      Audio.gain();
    }
    sum.innerHTML = parts.join('');
    sum.hidden = false;

    $('btn-skip').hidden = true;
    $('btn-next').hidden = false;

    anim.running = false;
    saveNow();
    renderRes();
    renderDraw();
    renderDex();
    renderShop();
  }

  function closeDraw() {
    clearTimers();
    anim.running = false;
    anim.skipped = false;
    anim.pending = null;
    anim.cards = [];
    $('overlay').hidden = true;
    $('reveal-area').innerHTML = '';
  }

  /* ---------------- Toast ---------------- */

  function toast(msg) {
    var wrap = $('toast-wrap');
    var el = document.createElement('div');
    el.className = 'toast';
    el.textContent = msg;
    wrap.appendChild(el);
    setTimeout(function () {
      el.classList.add('out');
      setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 320);
    }, 1700);
  }

  /* ---------------- 彩蛋：开发者模式 ---------------- */

  /* 连点图鉴 5 下，再切到商店 */
  var dexTap = { n: 0, last: 0, armed: false };

  function countDexTap(v) {
    var now = Date.now();
    if (v === 'dex') {
      dexTap.n = (now - dexTap.last <= 1600) ? dexTap.n + 1 : 1;
      dexTap.last = now;
      if (dexTap.n >= 5) dexTap.armed = true;
      return;
    }
    if (v === 'shop' && dexTap.armed) {
      dexTap.armed = false;
      dexTap.n = 0;
      unlockDev();
    }
  }

  function flashDev() {
    var d = document.createElement('div');
    d.className = 'dev-flash';
    document.body.appendChild(d);
    setTimeout(function () { if (d.parentNode) d.parentNode.removeChild(d); }, 1300);
  }

  function unlockDev() {
    if (st.dev) { toast('开发者模式已经在运行了'); return; }
    KAL.enableDev(st);
    saveNow();
    renderAll();
    flashDev();
    Audio.myth();
    toast('开发者模式已解锁 · 抽卡不消耗券');
  }

  /* ---------------- 视图切换 ---------------- */

  function switchView(v) {
    if (view === v) return;
    view = v;
    ['draw', 'dex', 'shop'].forEach(function (k) {
      $('view-' + k).classList.toggle('active', k === v);
    });
    document.querySelectorAll('.tab').forEach(function (t) {
      t.classList.toggle('active', t.dataset.view === v);
    });
    $('main').scrollTop = 0;
    if (v === 'dex') renderDex();
    if (v === 'shop') renderShop();
    if (v === 'draw') renderDraw();
  }

  /* ---------------- 事件 ---------------- */

  function bind() {
    $('btn-single').addEventListener('click', function () { startDraw(1); });
    $('btn-ten').addEventListener('click', function () { startDraw(10, 'normal'); });

    var premiumBtn = $('btn-premium');
    if (premiumBtn) {
      premiumBtn.addEventListener('click', function () {
        if (anim.running) return;
        if (!st.dev && st.premium < 1) { toast('没有高级卡包券了，去商店用星尘兑换'); return; }
        startDraw(10, 'premium');
      });
    }
    var focusBtn = $('btn-focus');
    if (focusBtn) focusBtn.addEventListener('click', openPickChar);

    $('btn-skip').addEventListener('click', function () {
      anim.skipped = true;
      clearTimers();
      var cards = anim.cards || [];
      var area = $('reveal-area');
      resetArea(cards, area);
      for (var i = 0; i < cards.length; i++) appendCard(cards, i, area, false);
      finishReveal();
    });

    $('btn-next').addEventListener('click', closeDraw);
    $('overlay').addEventListener('click', function (e) {
      if (e.target === $('overlay') && !anim.running) closeDraw();
    });

    document.querySelectorAll('.tab').forEach(function (t) {
      t.addEventListener('click', function () {
        Audio.tap();
        countDexTap(t.dataset.view);
        switchView(t.dataset.view);
      });
    });

    /* 兑换码 */
    function submitRedeem() {
      var input = $('redeem-input');
      var msg = $('redeem-msg');
      if (!input || !msg) return;
      var r = KAL.redeem(st, input.value);
      msg.className = 'redeem-msg';
      if (r.error === 'empty') {
        msg.textContent = '请输入兑换码';
        msg.classList.add('bad');
        return;
      }
      if (r.error === 'bad-code') {
        msg.textContent = '兑换码无效';
        msg.classList.add('bad');
        Audio.flip();
        return;
      }
      if (r.error === 'used') {
        msg.textContent = '这个兑换码已经用过了';
        msg.classList.add('bad');
        return;
      }
      input.value = '';
      saveNow();
      renderAll();
      msg.textContent = '兑换成功 · ' + r.label;
      msg.classList.add('ok');
      flashDev();
      Audio.myth();
      toast('兑换成功 · ' + r.label);
    }

    var redeemBtn = $('redeem-btn');
    if (redeemBtn) redeemBtn.addEventListener('click', submitRedeem);
    var redeemInput = $('redeem-input');
    if (redeemInput) {
      redeemInput.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.keyCode === 13) submitRedeem();
      });
    }

    $('rates-toggle').addEventListener('click', function () {
      var body = $('rates-body');
      body.hidden = !body.hidden;
      this.textContent = body.hidden ? '概率与规则 ▾' : '概率与规则 ▴';
    });

    var muteBtn = $('btn-mute');
    if (muteBtn) {
      muteBtn.addEventListener('click', function () {
        var m = Audio.toggle();
        var ico = $('mute-ico');
        if (ico) ico.textContent = m ? '🔇' : '🔊';
        if (!m) Audio.tap();
      });
      var ico0 = $('mute-ico');
      if (ico0) ico0.textContent = Audio.isMuted() ? '🔇' : '🔊';
    }

    // 图鉴：点角色开详情
    $('dex-grid').addEventListener('click', function (e) {
      var t = e.target.closest('.dex-char');
      if (!t) return;
      Audio.tap();
      openChar(t.dataset.char);
    });

    // 抽屉里点具体卡片
    $('sheet-body').addEventListener('click', function (e) {
      // 选本命角色
      var pick = e.target.closest('[data-pick]');
      if (pick) {
        var pr = KAL.setFocus(st, pick.dataset.pick);
        if (pr.ok) {
          saveNow();
          renderAll();
          closeSheet();
          Audio.gain();
          toast('本命已设为 ' + pr.char.name + '，下一抽必出');
        } else {
          toast('没有指定角色券');
        }
        return;
      }
      var card = e.target.closest('.card');
      if (!card) return;
      Audio.tap();
      openCard(card.dataset.char, card.dataset.qid);
    });

    $('sheet-close').addEventListener('click', closeSheet);
    $('sheet-mask').addEventListener('click', function (e) {
      if (e.target === $('sheet-mask')) closeSheet();
    });

    // 商店
    $('shop-list').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-buy]');
      if (!btn) return;
      var id = btn.dataset.buy;
      var r = KAL.buy(st, id);
      if (r.error === 'no-dust') {
        toast('星尘不足，还差 ' + fmt(r.need - r.have));
        return;
      }
      Audio.gain();
      saveNow();
      renderRes();
      renderShop();
      renderDraw();

      // 买完直接引导到用得到的地方，别让人找
      if (id === 'focus') {
        switchView('draw');
        openPickChar();
      } else if (id === 'premium') {
        switchView('draw');
        toast('高级卡包券已到账，点「高级卡包」直接用掉');
      } else {
        toast('购买成功：' + r.item.name);
      }
    });

    $('btn-reset').addEventListener('click', function () {
      if (!window.confirm('清空存档重来？所有卡牌都会消失。')) return;
      st = KAL.reset();
      closeDraw();
      renderRes();
      renderDraw();
      renderDex();
      renderShop();
      toast('存档已清空');
    });

    document.addEventListener('visibilitychange', function () {
      if (document.hidden) {
        KAL.save(st);
      } else {
        var got = KAL.tickFree(st, Date.now());
        if (got) { saveSoon(); renderRes(); renderDraw(); }
      }
    });

    window.addEventListener('beforeunload', function () { KAL.save(st); });
  }

  /* ---------------- 主循环（每秒） ---------------- */

  function tick() {
    var got = KAL.tickFree(st, Date.now());
    if (got > 0) {
      saveSoon();
      renderRes();
      if (view === 'draw') renderDraw();
    } else if (view === 'draw') {
      renderFreeTimer();
    }
  }

  /* ---------------- 启动 ---------------- */

  function init() {
    KAL.tickFree(st, Date.now());
    renderRes();
    renderDraw();
    renderDex();
    renderShop();
    bind();
    probePhotos();
    setInterval(tick, 1000);
    // 首次进入的欢迎语
    if (st.stats.draws === 0) {
      setTimeout(function () { toast('欢迎来到扎啤牌库，先来十连试试手气'); }, 700);
    }
    if (st.premium > 0) {
      setTimeout(function () { toast('你有 ' + st.premium + ' 张高级卡包券，在「抽卡」里可以用'); }, 2200);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  /* 测试钩子 */
  window.__JINA3__ = {
    state: function () { return st; },
    draw: startDraw,
    view: switchView,
    openChar: openChar,
    openCard: openCard,
    renderAll: renderAll,
    toast: toast,
    audio: Audio,
    unlockDev: unlockDev,
    openPickChar: openPickChar,
    tapTab: countDexTap,
    redeem: function (code) { return KAL.redeem(st, code); },
    dexTap: dexTap
  };
})();
