/* LOL 战绩 App — 移动端核心逻辑
   数据来自本地生成的 data/*.js，全部 <script> 注入，不依赖 fetch，
   所以在 file:// 和 WebView 里都能跑（没有 CORS 问题）。 */

var $ = function(s){ return document.querySelector(s); };
var CE = function(t, c){ var e = document.createElement(t); if (c) e.className = c; return e; };
function esc(s){ return String(s == null ? '' : s).replace(/[&<>"]/g, function(c){
  return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]; }); }

/* ---------------- 状态 ---------------- */
var ST = { acct:'', mode:'', champ:'', from:'', to:'', tab:'list', page:0, PAGE:40 };

/* ---------------- 排序 ----------------
   排序列只允许「二次处理算出来的数据」（八项指标、综合分、派生聚合），
   原始字段（伤害/经济/补刀这类）不单列，避免又退回看原始表。 */
var SORT = {
  list:    { k:'date',  d:-1 },
  champ:   { k:'n',     d:-1 },
  classic: { k:'date',  d:-1 },
  heroall: { k:'sc',    d:-1 }
};
var SORT_OPT = {
  list: [
    ['date','日期'], ['score','综合分'],
    ['zhuan','伤转'], ['dpm','分均伤害'], ['dmgp','伤害占比'], ['kp','参团率'],
    ['death','阵亡占比'], ['tank','有效承伤'], ['cc','控制保护'], ['turret','推塔压力']
  ],
  champ: [
    ['n','场次'], ['wr','胜率'], ['score','平均评分'], ['kda','KDA'],
    ['dmg','场均伤害'], ['cs','场均补刀']
  ],
  classic: [
    ['date','日期'], ['score','综合分'], ['dmgp','伤害占比'], ['zhuan','伤转'],
    ['k','击杀'], ['kcoef','K头系数'], ['dead','死亡耗时占比'], ['tshare','对塔伤害占比'],
    ['mins','时长'], ['allkill','全场击杀']
  ],
  heroall: [
    ['sc','平均评分'], ['n','场次'], ['wr','胜率'], ['w','账号'], ['c','英雄']
  ]
};

function sortBar(kind){
  var o = SORT[kind], list = SORT_OPT[kind], cur = '';
  var opts = list.map(function(x){
    if (x[0] === o.k) cur = x[1];
    return '<option value="' + x[0] + '"' + (x[0] === o.k ? ' selected' : '') + '>' + x[1] + '</option>';
  }).join('');
  return '<div class="sbar" data-kind="' + kind + '">'
    + '<select data-sk>' + opts + '</select>'
    + '<button data-sd>' + (o.d < 0 ? '↓ 高→低' : '↑ 低→高') + '</button>'
    + '<span class="cur">按「' + cur + '」' + (o.d < 0 ? '降序' : '升序') + '</span></div>';
}

function bindSort(kind, total){
  var box = document.querySelector('#sortwrap .sbar[data-kind="' + kind + '"]');
  if (!box) return;
  box.querySelector('[data-sk]').onchange = function(ev){ SORT[kind].k = ev.target.value; render(); };
  box.querySelector('[data-sd]').onclick = function(){ SORT[kind].d *= -1; render(); };
  /* 整体赋值而不是累加：render() 会重复进入，累加会变成「· 108 条 · 108 条」 */
  if (total != null) {
    var o = SORT[kind], lbl = '';
    SORT_OPT[kind].forEach(function(x){ if (x[0] === o.k) lbl = x[1]; });
    box.querySelector('.cur').textContent = '按「' + lbl + '」' + (o.d < 0 ? '降序' : '升序') + ' · ' + total + ' 条';
  }
}

/* 缺值一律沉底，不因为个别对局没数据把整批顺序打乱 */
function applySort(kind, arr, getter){
  var o = SORT[kind], f = getter(o.k);
  return arr.slice().sort(function(a,b){
    var va = f(a), vb = f(b);
    if (va == null && vb == null) return 0;
    if (va == null) return 1;
    if (vb == null) return -1;
    if (typeof va === 'string') return va.localeCompare(vb, 'zh') * o.d;
    return (va - vb) * o.d;
  });
}
var DATA = [];          // 当前账号的对局
var ME = '';            // 当前账号 puuid
var ACCT = null;        // 当前账号对象
var ROLES = (window.ROLES || {});
var ASSETS = (window.ASSETS || {champ:{},item:{},spell:{}});
var POOL = (window.POOL || null);

function icon(kind, id){
  var g = ASSETS[kind] || {};
  var o = g[String(id)];
  return o && o.ic ? o.ic : '';
}
function itemName(id){ var o = (ASSETS.item||{})[String(id)]; return o ? o.n : ('#'+id); }
function champName(id){ var o = (ASSETS.champ||{})[String(id)]; return o ? o.n : ''; }
function dur(s){ return Math.floor(s/60) + ':' + ('0' + (s%60)).slice(-2); }
function dstr(ms){ var d = new Date(ms); return (d.getMonth()+1) + '月' + d.getDate() + '日'; }
function ymd(ms){ var d = new Date(ms);
  return d.getFullYear() + '-' + ('0'+(d.getMonth()+1)).slice(-2) + '-' + ('0'+d.getDate()).slice(-2); }

/* ---------------- 账号加载 ---------------- */
function loadAcct(id, cb){
  if (window.ACCT_DATA && window.ACCT_DATA[id]) { cb(window.ACCT_DATA[id]); return; }
  // 远端有就用远端那一个包（URL 带内容哈希，哈希没变浏览器直接用缓存）；
  // 远端连不上 / 包 404 时回落内置的 data/a_*.js，保证离线可看。
  var remote = (window.SYNC && SYNC.using) ? SYNC.pkg(id) : '';
  var local = 'data/a_' + id + '.js';
  function pull(src, next){
    var s = document.createElement('script');
    var done = false;
    function fin(ok){ if (done) return; done = true; next(ok); }
    s.onload = function(){ fin(true); };
    s.onerror = function(){ fin(false); };
    s.src = src;
    document.head.appendChild(s);
  }
  if (remote) {
    pull(remote, function(ok){
      if (ok && (window.ACCT_DATA || {})[id]) { cb(window.ACCT_DATA[id]); return; }
      pull(local, function(ok2){ cb(ok2 ? ((window.ACCT_DATA || {})[id] || []) : null); });
    });
  } else {
    pull(local, function(ok){ cb(ok ? ((window.ACCT_DATA || {})[id] || []) : null); });
  }
}

/* ---------------- 过滤 ---------------- */
function myRow(g){ for (var i=0;i<g.participants.length;i++) if (g.participants[i].puuid === ME) return g.participants[i]; return null; }

function filtered(){
  var f = ST.from ? new Date(ST.from + 'T00:00:00').getTime() : 0;
  var t = ST.to ? new Date(ST.to + 'T23:59:59').getTime() : 0;
  return DATA.filter(function(g){
    if (ST.mode && String(g.queue_id) !== ST.mode) return false;
    if (f && g.game_creation < f) return false;
    if (t && g.game_creation > t) return false;
    if (ST.champ) { var r = myRow(g); if (!r || String(r.champId) !== ST.champ) return false; }
    return true;
  });
}

/* ---------------- KPI ---------------- */
function kpis(games){
  if (!games.length) return '';
  var w = 0, k = 0, d = 0, a = 0, dmg = 0, durS = 0;
  games.forEach(function(g){
    var r = myRow(g); if (!r) return;
    if (r.win) w++;
    k += r.k; d += r.d; a += r.a; dmg += r.dmg; durS += g.game_duration;
  });
  var n = games.length;
  var kda = d ? (k + a) / d : (k + a);
  var cells = [
    [n + ' 局', '场次'],
    [(w / n * 100).toFixed(1) + '%', '胜率'],
    [kda.toFixed(2), 'KDA'],
    [Math.round(dmg / n).toLocaleString(), '场均伤害'],
    [Math.round(durS / 3600) + ' 小时', '总时长'],
    [Math.round(durS / n / 60) + ' 分', '场均时长']
  ];
  var h = '';
  cells.forEach(function(c){
    h += '<div class="kpi"><b>' + esc(c[0]) + '</b><span>' + c[1] + '</span></div>';
  });
  return h;
}

/* ---------------- 对局列表 ---------------- */
function gameCard(g){
  var r = myRow(g); if (!r) return '';
  var win = r.win;
  var hl = '<h4>';
  var ds = win ? '' : ' class="de"';
  var team = g.participants.filter(function(p){ return p.team === r.team; });
  var ics = '';
  team.forEach(function(p){
    var ic = icon('champ', p.champId);
    if (ic) ics += '<img src="' + ic + '" style="width:16px;height:16px;border-radius:3px;opacity:' + (p.win?1:0.5) + '">';
  });
  var kills = '<b' + ds + '>' + (win ? '胜' : '负') + '</b>';
  var ch = icon('champ', r.champId);
  return '<div class="g ' + (win?'w':'l') + '" data-gid="' + g.game_id + '">'
    + (ch ? '<img class="cp" src="' + ch + '">' : '<div class="cp"></div>')
    + '<div class="mid">'
      + '<div class="l1"><b>' + esc(r.champ) + '</b>'
        + '<span class="kda" style="color:' + (win?'var(--win)':'var(--lose)') + '">' + r.k + '/' + r.d + '/' + r.a + '</span>'
        + '<em>' + g.participants.length + '人 · ' + dur(g.game_duration) + '</em></div>'
      + '<div class="l2"><span>' + esc(g.mode_zh || g.game_mode) + '</span>'
        + '<span>' + r.cs + ' 刀</span><span>' + Math.round(r.dmg/1000) + 'k 伤害</span></div>'
      + metricLine(g)
    + '</div>'
    + '<div class="rt">' + kills + '<span>' + dstr(g.game_creation) + '</span></div>'
    + '</div>';
}

function renderList(games){
  var box = $('#view');
  if (!games.length) { box.innerHTML = '<div class="empty">这个筛选条件下没有对局</div>'; return; }

  /* 每局先算好八项指标与综合分，排序直接读缓存，不在比较函数里反复算 */
  games.forEach(function(g){
    var m = gameMetrics(g);
    g._m = m; g._sc = m ? m.score : null;
  });
  var GET = {
    date:   function(g){ return g.game_creation; },
    score:  function(g){ return g._sc; },
    zhuan:  function(g){ return g._m ? g._m.zhuan : null; },
    dpm:    function(g){ return g._m ? g._m.dpm : null; },
    dmgp:   function(g){ return g._m ? g._m.dmgp : null; },
    kp:     function(g){ return g._m ? g._m.kp : null; },
    death:  function(g){ return g._m ? g._m.death : null; },
    tank:   function(g){ return g._m ? g._m.tank : null; },
    cc:     function(g){ return g._m ? g._m.cc : null; },
    turret: function(g){ return g._m ? g._m.turret : null; }
  };
  games = applySort('list', games, function(k){ return GET[k] || GET.date; });
  window.__games = games;   // 滚动加载的 fallback 用的是这个，必须是排好序的那份

  ST.page = 1;
  box.innerHTML = '<div id="glist"></div><div id="more" class="hint" style="text-align:center"></div>';
  appendPage(games);
  bindSort('list', games.length);
  var sentinel = $('#more');
  if (window.IntersectionObserver) {
    var io = new IntersectionObserver(function(es){
      if (es[0].isIntersecting) appendPage(games);
    }, {rootMargin: '300px'});
    io.observe(sentinel);
    window.__io = io;
  }
  $('#glist').onclick = function(e){
    var el = e.target.closest ? e.target.closest('.g') : null;
    if (!el) return;
    var gid = Number(el.getAttribute('data-gid'));
    var g = DATA.filter(function(x){ return Number(x.game_id) === gid; })[0];
    if (g) openDetail(g);
  };
}

function appendPage(games){
  var start = (ST.page - 1) * ST.PAGE;
  if (start >= games.length) return;
  var slice = games.slice(start, start + ST.PAGE);
  var h = '';
  slice.forEach(function(g){ h += gameCard(g); });
  $('#glist').insertAdjacentHTML('beforeend', h);
  ST.page++;
  var left = games.length - ST.page * ST.PAGE;
  $('#more').textContent = left > 0 ? ('上滑加载更多 · 还有 ' + left + ' 局') : ('共 ' + games.length + ' 局');
}

window.addEventListener('scroll', function(){
  if (ST.tab !== 'list') return;
  if (window.__io) return;
  var d = document.documentElement;
  if (d.scrollTop + window.innerHeight > d.scrollHeight - 400) {
    var games = window.__games || [];
    if (ST.page * ST.PAGE < games.length) appendPage(games);
  }
});
/* ---------------- 单局详情（全屏 sheet）---------------- */
var PD_N = 0;   // 本局的详情面板计数器（每次 openDetail 重置）

function openDetail(g){
  var me = myRow(g);
  $('#sheetTitle').textContent = (me ? me.champ : '') + ' · ' + (me && me.win ? '胜利' : '失败');
  $('#sheetTitle').style.color = me && me.win ? 'var(--win)' : 'var(--lose)';
  $('#sheetMeta').textContent = ymd(g.game_creation) + ' ' + dur(g.game_duration) + ' · ' + (g.mode_zh || g.game_mode)
    + ' · 点任意玩家展开他的详细数据';
  var teams = [100, 200];
  var h = '';   // 不再在顶部重复一份「我的」指标卡：自己那行默认展开，和桌面版一致
  PD_N = 0;
  teams.forEach(function(t){
    var ps = g.participants.filter(function(p){ return p.team === t; });
    if (!ps.length) return;
    var win = ps[0].win;
    var kills = ps.reduce(function(s,p){ return s + p.k; }, 0);
    h += '<div class="tmh ' + (win?'win':'lose') + '"><b>' + (t===100?'蓝方':'红方') + ' ' + (win?'胜':'负') + '</b>'
      + '<span>击杀 ' + kills + ' · 经济 ' + Math.round(ps.reduce(function(s,p){return s+p.gold;},0)/1000) + 'k</span></div>';
    ps.forEach(function(p){
      var cp = icon('champ', p.champId);
      var isMe = p.puuid === ME;
      var idx = PD_N++;
      var its = '';
      (p.items || []).forEach(function(it){
        if (!it) return;
        var ic = icon('item', it);
        if (ic) its += '<img src="' + ic + '" title="' + esc(itemName(it)) + '">';
      });
      var sps = '';
      (p.spells || []).forEach(function(s){
        var ic = icon('spell', s);
        if (ic) sps += '<img src="' + ic + '" style="width:19px;height:19px;border-radius:3px">';
      });
      h += '<div class="prow' + (isMe?' me':'') + (isMe?' open':'') + '" onclick="togglePd(' + idx + ')">'
        + (cp ? '<img class="cp" src="' + cp + '">' : '')
        + '<div class="nm">' + esc(p.name || '?') + (p.tag ? ' <i>#' + esc(p.tag) + '</i>' : '')
          + '<div style="font-size:11px;color:var(--dim)">' + esc(p.champ) + ' · ' + p.cs + '刀</div></div>'
        + '<div class="its">' + its + sps + '</div>'
        + '<div class="kd" style="color:' + (p.win?'var(--win)':'var(--lose)') + '">' + p.k + '/' + p.d + '/' + p.a + '</div>'
        + '</div>'
        + playerDetail(g, p, idx, isMe);
    });
  });
  $('#sheetBody').innerHTML = h;
  $('#sheet').classList.add('on');
  $('#sheetBody').scrollTop = 0;
  if (window.AndroidBridge) try { window.AndroidBridge.sheet('1'); } catch(e){}
}

/* 点击阵容行：展开/收起这名玩家（十个人都一样，不再是只看自己） */
function togglePd(i){
  var el = document.getElementById('pdet_' + i);
  if (!el) return;
  var on = el.style.display !== 'none';
  el.style.display = on ? 'none' : 'block';
  var row = el.previousElementSibling;
  if (row) { if (on) row.classList.remove('open'); else row.classList.add('open'); }
}

/* 任意一名玩家的单局面板：本局评分 + 八项指标 + 深度原始数据 */
function playerDetail(g, p, idx, opened){
  var ctx = teamCtx(g);
  var m = metricOf(g, p, ctx);
  var role = roleOf(p);
  var w = ROLE_W[role] || ROLE_W.out;
  var s = 0, ws = 0, pct = {};
  MKEYS.forEach(function(k){
    var pv = pctOf(role, k, m[k]);
    if (k === 'death') pv = 100 - pv;
    pct[k] = pv; s += pv * w[k]; ws += w[k];
  });
  var score = Math.max(0, Math.min(100, s / ws));
  var col = score >= 60 ? 'var(--win)' : (score < 40 ? 'var(--lose)' : '#58a6ff');
  var rn = role === 'front' ? '前排' : (role === 'sup' ? '辅助' : '输出');
  var h = '<div class="pdet" id="pdet_' + idx + '" style="display:' + (opened ? 'block' : 'none') + '">'
    + '<div class="pdh"><b style="color:' + col + '">' + score.toFixed(0) + '</b>'
    + '<span>本局综合分 · 按' + rn + '权重<br>百分位对比全库同定位玩家</span></div>';
  // 这一局的定位是怎么判出来的（三层：肉装件数 -> 承伤占比 -> 治疗护盾）
  var y = p.why || {};
  var meatN = y.m | 0, dsh = y.d || 0, hsh = y.h || 0, hval = y.v | 0;
  var mk = function(ok, t){
    return '<span style="color:' + (ok ? 'var(--win)' : 'var(--dim)') + '">' + t + '</span>';
  };
  h += '<div class="rolewhy"><div class="rw-t">定位判定：<b style="color:var(--fg)">' + rn + '</b></div>'
    + '<div class="rw-r">' + mk(meatN >= 3, '肉装 ' + meatN + ' 件') + '<i>≥3 件算坦克候选</i></div>'
    + '<div class="rw-r">' + mk(dsh >= 0.20, '承伤占比 ' + (dsh*100).toFixed(1) + '%') + '<i>≥20% 才真在前面挨打</i></div>'
    + '<div class="rw-r">' + mk(hsh >= 0.35 && hval >= 3000, '治疗+护盾 ' + (hsh*100).toFixed(1) + '% · ' + hval.toLocaleString()) + '<i>≥35% 且 ≥3000 算辅助</i></div>'
    + '</div>';
  METRICS.forEach(function(mt){
    var pv = pct[mt.k];
    var c = pv >= 60 ? 'var(--win)' : (pv < 40 ? 'var(--lose)' : '#58a6ff');
    h += '<div class="mrow"><span>' + mt.lb + '</span>'
      + '<span class="tk"><span class="fl" style="width:' + pv.toFixed(0) + '%;background:' + c + '"></span></span>'
      + '<span class="vv">' + mt.f(m[mt.k]) + mt.u + '</span>'
      + '<span class="pp">' + pv.toFixed(0) + '</span></div>';
  });
  var rows = [
    ['对英雄伤害', Math.round(p.dmg).toLocaleString()],
    ['承受伤害', Math.round(p.dtaken).toLocaleString()],
    ['自身减免', Math.round(p.mitig || 0).toLocaleString()],
    ['经济', Math.round(p.gold).toLocaleString()],
    ['补刀', p.cs],
    ['视野分', p.vision],
    ['控制时长', (p.ccOther || 0) + 's'],
    ['给队友回血', Math.round(p.healMate || 0).toLocaleString()],
    ['给队友套盾', Math.round(p.shieldMate || 0).toLocaleString()],
    ['对塔伤害', Math.round(p.dmgTurret || 0).toLocaleString()],
    ['死亡耗时', (p.timeDead || 0) + 's']
  ];
  if (p.dmgPhys || p.dmgMagic || p.dmgTrueD) {
    rows.push(['物理伤害', Math.round(p.dmgPhys || 0).toLocaleString()]);
    rows.push(['魔法伤害', Math.round(p.dmgMagic || 0).toLocaleString()]);
  }
  h += '<div class="pd2">';
  rows.forEach(function(r2){ h += '<div><span>' + r2[0] + '</span><span>' + r2[1] + '</span></div>'; });
  return h + '</div></div>';
}
function closeDetail(){
  $('#sheet').classList.remove('on');
  if (window.AndroidBridge) try { window.AndroidBridge.sheet('0'); } catch(e){}
}
/* 供 MainActivity 返回键调用（避免 evaluateJavascript 需要回调，那会踩 d8 的泛型 bridge bug） */
window.__closeSheet = closeDetail;

/* ---------------- 英雄页 ---------------- */
function renderChamp(games){
  if (HA_ON) { renderHeroAll(); return; }
  var m = {};
  games.forEach(function(g){
    var r = myRow(g); if (!r) return;
    var k = r.champId;
    var o = m[k] || (m[k] = { id:k, name:r.champ, n:0, w:0, k:0, d:0, a:0, cs:0, dmg:0, sc:0, scN:0 });
    o.n++; if (r.win) o.w++;
    o.k += r.k; o.d += r.d; o.a += r.a; o.cs += r.cs; o.dmg += r.dmg;
  });
  /* 平均评分单独走 scoreRows：口径与评分页完全一致（剔除重开/挂机局） */
  scoreRows(games).forEach(function(r){
    var o = m[r.p.champId]; if (!o) return;
    o.sc += r.score; o.scN++;
  });

  var arr = Object.keys(m).map(function(k){ return m[k]; });
  if (!arr.length) { $('#view').innerHTML = '<div class="empty">没有数据</div>'; return; }
  arr.forEach(function(o){
    o.wr = o.n ? o.w / o.n : 0;
    o.kda = (o.k + o.a) / Math.max(1, o.d);
    o.dmgAvg = o.dmg / o.n;
    o.csAvg = o.cs / o.n;
    o.avg = o.scN ? o.sc / o.scN : null;
  });
  var GET = {
    n: function(o){ return o.n; }, wr: function(o){ return o.wr; },
    score: function(o){ return o.avg; }, kda: function(o){ return o.kda; },
    dmg: function(o){ return o.dmgAvg; }, cs: function(o){ return o.csAvg; }
  };
  arr = applySort('champ', arr, function(k){ return GET[k] || GET.n; });

  var h = '<div class="tw"><table><thead><tr><th>英雄</th><th class="num">场次</th><th class="num">胜率</th>'
    + '<th class="num">评分</th><th class="num">KDA</th></tr></thead><tbody>';
  arr.forEach(function(o){
    var cp = icon('champ', o.id);
    var wr = o.wr * 100;
    var sc = o.avg == null ? '—' : o.avg.toFixed(1);
    var scCol = o.avg == null ? 'var(--dim)' : (o.avg >= 60 ? 'var(--win)' : (o.avg < 40 ? 'var(--lose)' : 'var(--fg)'));
    h += '<tr><td><div class="cell">' + (cp ? '<img class="cp" src="' + cp + '">' : '')
      + '<span>' + esc(o.name) + '</span></div></td>'
      + '<td class="num">' + o.n + '</td>'
      + '<td class="num" style="color:' + (wr>=50?'var(--win)':'var(--lose)') + '">' + wr.toFixed(0) + '%</td>'
      + '<td class="num" style="color:' + scCol + '">' + sc + '</td>'
      + '<td class="num">' + o.kda.toFixed(2) + '</td></tr>';
  });
  h += '</tbody></table></div><div class="hint">共 ' + arr.length + ' 个英雄。评分是该英雄计入评分的 '
    + '对局平均（剔除不足 5 分钟的重开/挂机局），和评分页同一口径。</div>';
  var hn = (window.HEROALL || []).length;
  h += '<div class="ha-wrap"><button class="ha-btn" id="haBtn">▸ 所有账号 × 每个英雄 的平均评分'
    + (hn ? '（' + hn + ' 组）' : '') + '</button></div>';
  $('#view').innerHTML = h;
  $('#haBtn').onclick = function(){ HA_ON = true; render(); };
  bindSort('champ', arr.length);
}

/* ---------------- 全账号 × 每英雄 平均评分 ----------------
   App 一次只加载一个账号的包，跨账号矩阵在前端算不出来，
   所以这坨由 build_mobile.py 预生成（window.HEROALL），口径和评分页同一套。 */
var HA_ON = false, HA_Q = '', HA_MIN = 3;

function haList(){
  var all = window.HEROALL || [];
  var q = HA_Q.trim();
  return all.filter(function(o){
    return o.n >= HA_MIN && (!q || (o.w + o.c).indexOf(q) >= 0);
  });
}

function haBody(){
  var GET = {
    sc: function(o){ return o.sc; }, n: function(o){ return o.n; },
    wr: function(o){ return o.wr; }, w: function(o){ return o.w; }, c: function(o){ return o.c; }
  };
  var rows = applySort('heroall', haList(), function(k){ return GET[k] || GET.sc; });
  var tb = '';
  rows.forEach(function(o){
    var wr = o.wr * 100;
    var scCol = o.sc >= 60 ? 'var(--win)' : (o.sc < 40 ? 'var(--lose)' : 'var(--fg)');
    tb += '<tr><td>' + esc(o.w) + '</td><td>' + esc(o.c) + '</td>'
      + '<td class="num">' + o.n + '</td>'
      + '<td class="num" style="color:' + (wr >= 50 ? 'var(--win)' : 'var(--lose)') + '">' + wr.toFixed(0) + '%</td>'
      + '<td class="num" style="color:' + scCol + '">' + o.sc.toFixed(1) + '</td></tr>';
  });
  $('#haTb').innerHTML = tb || '<tr><td colspan="5" class="empty">没有匹配的组合</td></tr>';
  bindSort('heroall', rows.length);
}

function renderHeroAll(){
  $('#view').innerHTML = '<div class="ha-bar">'
    + '<button class="ha-back" id="haBack">‹ 返回英雄列表</button>'
    + '<input id="haQ" placeholder="搜账号或英雄" autocomplete="off">'
    + '<select id="haMin">' + [1,2,3,5,10].map(function(n){
        return '<option value="' + n + '"' + (HA_MIN === n ? ' selected' : '') + '>≥' + n + ' 局</option>';
      }).join('') + '</select></div>'
    + '<div class="tw"><table><thead><tr><th>账号</th><th>英雄</th>'
    + '<th class="num">场次</th><th class="num">胜率</th><th class="num">评分</th>'
    + '</tr></thead><tbody id="haTb"></tbody></table></div>'
    + '<div class="hint">只统计「计入评分」的对局（剔除不足 5 分钟的重开/挂机和 0 输出局），'
    + '评分口径与评分页一致。场次很低的组合参考价值有限，可用右上「≥N 局」过滤。</div>';
  var q = $('#haQ');
  q.value = HA_Q;
  q.oninput = function(ev){ HA_Q = ev.target.value; haBody(); };
  $('#haMin').onchange = function(ev){ HA_MIN = Number(ev.target.value); haBody(); };
  $('#haBack').onclick = function(){ HA_ON = false; render(); };
  haBody();
}

/* ---------------- 经典对局（8 类特殊局） ----------------
   和桌面版同一套判定、同一批阈值，只是百分位换成手机端的 101 锚点（pctOf）。
   所有类别一律剔除 8 分钟以下的对局（重开/速推不算）。 */
var CK_MIN_SEC = 480;
var CK_TYPES = [
  { k:'jail',  n:'坐牢局',     d:'伤害占比 ≥35% + 伤转 ≥1.3 + 输了' },
  { k:'carry', n:'爆c局',      d:'伤害占比 ≥35% + 伤转 ≥1.3 + 赢了' },
  { k:'khead', n:'K了不C局',   d:'击杀≥7且队内前2 + K头系数≥1.5 + 伤害占比<20%' },
  { k:'lucky', n:'锦鲤躺赢局', d:'赢了但综合分队内垫底(<50)且伤害/承伤/参团至少两项在下层' },
  { k:'bath',  n:'温泉指挥官', d:'死亡总耗时 ÷ 对局时长 ≥35%' },
  { k:'demo',  n:'拆迁办主任', d:'赢了且对塔伤害占全队 ≥50%' },
  { k:'long',  n:'史诗膀胱局', d:'时长 ≥25 分钟 或 全场总击杀 ≥130' },
  { k:'duo',   n:'双排羁绊榜', d:'两两同队 ≥10 场的胜率对比' }
];
var CK = 'all';

function ckScore(g, p, ctx){
  var m = metricOf(g, p, ctx);
  var role = roleOf(p);
  var w = ROLE_W[role] || ROLE_W.out;
  var pct = {}, s = 0, ws = 0;
  MKEYS.forEach(function(k){
    var pv = pctOf(role, k, m[k]);
    if (k === 'death') pv = 100 - pv;
    pct[k] = pv; s += pv * w[k]; ws += w[k];
  });
  return { score: Math.max(0, Math.min(100, s / ws)), m: m, pct: pct, role: role };
}

function ckJudge(g, me, ctx){
  var m = metricOf(g, me, ctx);
  var team = g.participants.filter(function(p){ return p.team === me.team; });
  var all = g.participants;
  var mins = Math.max(1, g.game_duration / 60);
  var hits = [];
  var dmgp = m.dmgp, zhuan = m.zhuan;

  /* 1/2 坐牢 / 爆c */
  if (dmgp >= 0.35 && zhuan >= 1.3) {
    hits.push({ k: me.win ? 'carry' : 'jail', why: [
      ['伤害占比', (dmgp*100).toFixed(1) + '%'],
      ['伤转', zhuan.toFixed(2)],
      ['结果', me.win ? '胜' : '负']
    ]});
  }

  /* 3 K了不C */
  var teamKill = team.reduce(function(s,p){ return s + p.k; }, 0);
  var teamDmg = team.reduce(function(s,p){ return s + p.dmg; }, 0);
  var kRank = team.filter(function(p){ return p.k > me.k; }).length + 1;
  var kCoef = (me.k / Math.max(1, teamKill)) / Math.max(1e-6, me.dmg / Math.max(1, teamDmg));
  if (me.k >= 7 && kRank <= 2 && kCoef >= 1.5 && dmgp < 0.20) {
    hits.push({ k:'khead', why: [
      ['击杀', me.k + '（队内第 ' + kRank + '）'],
      ['K头系数', kCoef.toFixed(2)],
      ['伤害占比', (dmgp*100).toFixed(1) + '%']
    ]});
  }

  /* 4 锦鲤躺赢：队内垫底（不是全场十人），综合分 <50，三项里至少两项下层 */
  if (me.win) {
    var my = null, worst = 999, worstId = null;
    var scored = team.map(function(p){
      var s = ckScore(g, p, ctx);
      if (p === me) my = s;
      if (s.score < worst) { worst = s.score; worstId = p.puuid; }
      return s;
    });
    var rankN = scored.filter(function(s){ return s.score < (my ? my.score : 0); }).length + 1;
    var lowN = my ? ((my.pct.dmgp < 40 ? 1 : 0) + (my.pct.tank < 40 ? 1 : 0) + (my.pct.kp < 40 ? 1 : 0)) : 0;
    if (my && my.score < 50 && worstId === me.puuid && lowN >= 2) {
      hits.push({ k:'lucky', why: [
        ['综合分', my.score.toFixed(0) + '（队内第 ' + rankN + '/' + team.length + '）'],
        ['伤害占比', (dmgp*100).toFixed(1) + '% · ' + my.pct.dmgp.toFixed(0) + ' 分位'],
        ['承伤', my.pct.tank.toFixed(0) + ' 分位'],
        ['参团', (m.kp*100).toFixed(1) + '% · ' + my.pct.kp.toFixed(0) + ' 分位']
      ]});
    }
  }

  /* 5 温泉指挥官 */
  var deadShare = (me.timeDead || 0) / Math.max(1, g.game_duration);
  if (deadShare >= 0.35) {
    var dd = me.timeDead || 0;
    hits.push({ k:'bath', why: [
      ['死亡耗时', Math.floor(dd/60) + '分' + (dd%60) + '秒'],
      ['对局时长', dur(g.game_duration)],
      ['占比', (deadShare*100).toFixed(1) + '%'],
      ['阵亡', me.d + ' 次']
    ]});
  }

  /* 6 拆迁办主任 */
  var teamTurret = team.reduce(function(s,p){ return s + (p.dmgTurret || 0); }, 0);
  var tShare = teamTurret ? (me.dmgTurret || 0) / teamTurret : 0;
  if (me.win && tShare >= 0.5 && (me.dmgTurret || 0) > 0) {
    hits.push({ k:'demo', why: [
      ['对塔伤害', Math.round(me.dmgTurret || 0).toLocaleString()],
      ['全队对塔', Math.round(teamTurret).toLocaleString()],
      ['占全队', (tShare*100).toFixed(1) + '%']
    ]});
  }

  /* 7 史诗膀胱局：时长 ≥25 分钟 或 全场总击杀 ≥130 */
  var allKill = all.reduce(function(s,p){ return s + p.k; }, 0);
  if (g.game_duration >= 1500 || allKill >= 130) {
    hits.push({ k:'long', why: [
      ['时长', dur(g.game_duration)],
      ['全场击杀', allKill + ' 个'],
      ['推塔', (me.turretTd || 0) + ' 座']
    ]});
  }

  /* 每条命中带一份数值快照，经典页按当前选中的指标排序时直接用，不用再回头猜 */
  if (hits.length) {
    var sc = ckScore(g, me, ctx);
    hits.forEach(function(h){
      h.x = {
        date: g.game_creation, score: sc.score, dmgp: dmgp, zhuan: zhuan,
        k: me.k, kcoef: kCoef, dead: deadShare, tshare: tShare,
        mins: g.game_duration / 60, allkill: allKill
      };
    });
  }
  return hits;
}

function ckCard(g, me, h){
  var chip = h.why.map(function(x){
    return '<span>' + esc(x[0]) + ' <b>' + esc(x[1]) + '</b></span>';
  }).join('');
  return '<div class="ck-row" data-gid="' + g.game_id + '">'
    + '<div class="top">'
      + '<b style="color:' + (me.win ? 'var(--win)' : 'var(--lose)') + '">' + (me.win ? '胜' : '负') + '</b>'
      + '<span>' + esc(me.champ || '?') + '</span>'
      + '<span style="color:var(--dim)">' + dstr(g.game_creation) + ' · ' + me.k + '/' + me.d + '/' + me.a + '</span>'
      + '<em>' + dur(g.game_duration) + '</em>'
    + '</div>'
    + '<div class="ck-why">' + chip + '</div></div>';
}

function renderClassic(games){
  var valid = games.filter(function(g){ return g.game_duration >= CK_MIN_SEC; });
  var dropped = games.length - valid.length;
  if (!window.__ckCache) window.__ckCache = {};

  valid.forEach(function(g){
    var me = myRow(g);
    g._ck = me ? ckJudge(g, me, teamCtx(g)) : [];
  });

  var counts = {};
  CK_TYPES.forEach(function(t){ counts[t.k] = 0; });
  valid.forEach(function(g){ g._ck.forEach(function(h){ counts[h.k] = (counts[h.k] || 0) + 1; }); });
  /* 双排榜统计的是"两两组合数"，不是每局命中数 */
  counts.duo = duoPairCount(games);

  var total = valid.filter(function(g){ return g._ck.length; }).length;
  var chips = '<button class="ck-chip' + (CK === 'all' ? ' on' : '') + '" data-ck="all">'
    + '全部特殊 <b>' + total + '</b></button>';
  CK_TYPES.forEach(function(t){
    chips += '<button class="ck-chip' + (CK === t.k ? ' on' : '') + '" data-ck="' + t.k + '">'
      + t.n + ' <b>' + (counts[t.k] || 0) + '</b></button>';
  });

  var cur = CK_TYPES.filter(function(t){ return t.k === CK; })[0];
  var tip = '<p class="ck-tip">'
    + (cur ? '<b style="color:var(--fg)">' + cur.n + '</b>：' + cur.d + '<br>' : '')
    + '已剔除不足 8 分钟的对局 ' + dropped + ' 局（重开/速推不算）。判定只用当前账号这局的数据；点任意一条可展开十人明细。</p>';

  var body = '';
  if (CK === 'duo') {
    body = duoBoard(games);
  } else {
    /* 把「局 × 命中的类」摊平成条目再排序：一局命中多类时每条单独参与排序 */
    var items = [];
    valid.forEach(function(g){
      var me = myRow(g); if (!me) return;
      var hits = CK === 'all' ? g._ck : g._ck.filter(function(h){ return h.k === CK; });
      hits.forEach(function(h){ if (h.x) items.push({ g:g, me:me, h:h }); });
    });
    var GET = {
      date:    function(it){ return it.h.x.date; },
      score:   function(it){ return it.h.x.score; },
      dmgp:    function(it){ return it.h.x.dmgp; },
      zhuan:   function(it){ return it.h.x.zhuan; },
      k:       function(it){ return it.h.x.k; },
      kcoef:   function(it){ return it.h.x.kcoef; },
      dead:    function(it){ return it.h.x.dead; },
      tshare:  function(it){ return it.h.x.tshare; },
      mins:    function(it){ return it.h.x.mins; },
      allkill: function(it){ return it.h.x.allkill; }
    };
    if (!items.length) {
      body = '<div class="empty">当前筛选下没有这一类对局</div>';
    } else {
      applySort('classic', items, function(k){ return GET[k] || GET.date; })
        .forEach(function(it){ body += ckCard(it.g, it.me, it.h); });
    }
  }

  $('#view').innerHTML = '<div class="ck-chips">' + chips + '</div>' + tip + body;
  bindSort('classic');
  $('#view').querySelectorAll('.ck-chip').forEach(function(el){
    el.onclick = function(){ CK = el.getAttribute('data-ck'); render(); };
  });
  $('#view').querySelectorAll('.ck-row').forEach(function(el){
    el.onclick = function(){
      var gid = Number(el.getAttribute('data-gid'));
      var g = DATA.filter(function(x){ return Number(x.game_id) === gid; })[0];
      if (g) openDetail(g);
    };
  });
}

function duoPairCount(games){
  var pair = {};
  games.forEach(function(g){
    if (g.game_duration < CK_MIN_SEC) return;
    var me = myRow(g); if (!me) return;
    var mates = g.participants.filter(function(p){
      return p.team === me.team && p.puuid && p.puuid !== me.puuid && p.name;
    });
    for (var i = 0; i < mates.length; i++) for (var j = i + 1; j < mates.length; j++) {
      var id = [mates[i].puuid, mates[j].puuid].sort().join('|');
      pair[id] = (pair[id] || 0) + 1;
    }
  });
  var n = 0;
  Object.keys(pair).forEach(function(k){ if (pair[k] >= 10) n++; });
  return n;
}

/* 双排羁绊榜：两两同队 ≥10 场的胜率，最强 CP vs 天克毒奶 */
function duoBoard(games){
  var pair = {};
  games.forEach(function(g){
    if (g.game_duration < CK_MIN_SEC) return;
    var me = myRow(g); if (!me) return;
    var mates = g.participants.filter(function(p){
      return p.team === me.team && p.puuid && p.puuid !== me.puuid && p.name;
    });
    for (var i = 0; i < mates.length; i++) for (var j = i + 1; j < mates.length; j++) {
      var a = mates[i], b = mates[j];
      var id = [a.puuid, b.puuid].sort().join('|');
      var o = pair[id] || (pair[id] = { n:0, w:0, a:a, b:b });
      o.n++; if (me.win) o.w++;
    }
  });
  var rows = Object.keys(pair).map(function(k){ return pair[k]; })
    .filter(function(o){ return o.n >= 10; });
  if (!rows.length) return '<div class="empty">当前筛选下没有同队 ≥10 场的双人组合</div>';
  var tn = 0, tw = 0;
  rows.forEach(function(o){ tn += o.n; tw += o.w; });
  var base = tw / Math.max(1, tn);
  rows.forEach(function(o){
    o.wr = o.w / o.n;
    o.lift = o.wr - base;
    var se = Math.sqrt(Math.max(1e-9, base * (1 - base) / o.n));
    o.z = (o.wr - base) / se;
  });
  function star(o){ return Math.abs(o.z) >= 2.58 ? '＊＊' : (Math.abs(o.z) >= 1.96 ? '＊' : ''); }
  function nm(p){ return esc(p.name || '?') + (p.tag ? '<span style="color:var(--dim)">#' + esc(p.tag) + '</span>' : ''); }
  function tbl(arr){
    if (!arr.length) return '<div class="hint">没有。</div>';
    var h = '<div class="tw"><table><thead><tr><th>组合</th><th class="num">同队</th>'
      + '<th class="num">胜率</th><th class="num">差值</th></tr></thead><tbody>';
    arr.forEach(function(o){
      h += '<tr><td>' + nm(o.a) + ' + ' + nm(o.b) + '</td>'
        + '<td class="num">' + o.n + '</td>'
        + '<td class="num" style="color:' + (o.wr >= base ? 'var(--win)' : 'var(--lose)') + '">'
        + (o.wr*100).toFixed(0) + '%</td>'
        + '<td class="num" style="color:' + (o.lift >= 0 ? 'var(--win)' : 'var(--lose)') + '">'
        + (o.lift >= 0 ? '+' : '') + (o.lift*100).toFixed(0) + ' ' + star(o) + '</td></tr>';
    });
    return h + '</tbody></table></div>';
  }
  var good = rows.filter(function(o){ return o.lift >= 0; })
    .sort(function(x,y){ return y.lift - x.lift; }).slice(0, 10);
  var bad = rows.filter(function(o){ return o.lift < 0; })
    .sort(function(x,y){ return x.lift - y.lift; }).slice(0, 10);
  return '<h3 class="sec">最强上分双人组</h3>' + tbl(good)
    + '<h3 class="sec">一排就输的天克毒奶组</h3>' + tbl(bad)
    + '<p class="ck-tip">基准是这批双人组合的加权平均胜率（' + (base*100).toFixed(1) + '%）。'
    + '＊ |z| ≥1.96（约 95% 置信），＊＊ ≥2.58（约 99%）。样本 10 局时差 20 个百分点才勉强显著，别把单次连胜当羁绊。</p>';
}

/* ---------------- 队友页 ---------------- */
function renderAlly(games){
  var agg = {};
  games.forEach(function(g){
    var me = myRow(g); if (!me) return;
    var team = g.participants.filter(function(p){ return p.team === me.team && p.puuid !== ME; });
    team.forEach(function(p){
      if (!p.puuid) return;
      var o = agg[p.puuid] || (agg[p.puuid] = { name:p.name, tag:p.tag, n:0, w:0 });
      o.n++; if (me.win) o.w++;
      if (p.name) { o.name = p.name; o.tag = p.tag; }
    });
  });
  var arr = Object.keys(agg).map(function(k){ return agg[k]; })
    .filter(function(o){ return o.n >= 10; })
    .sort(function(x,y){ return y.n - x.n; });
  if (!arr.length) { $('#view').innerHTML = '<div class="empty">没有同队 ≥10 场的队友</div>'; return; }
  var h = '<div class="tw"><table><thead><tr><th>队友</th><th class="num">同队</th>'
    + '<th class="num">胜率</th></tr></thead><tbody>';
  arr.forEach(function(o){
    var wr = o.w / o.n * 100;
    h += '<tr><td>' + esc(o.name || '?') + (o.tag ? ' <span style="color:var(--dim)">#' + esc(o.tag) + '</span>' : '') + '</td>'
      + '<td class="num">' + o.n + '</td>'
      + '<td class="num" style="color:' + (wr>=50?'var(--win)':'var(--lose)') + '">' + wr.toFixed(0) + '%</td></tr>';
  });
  h += '</tbody></table></div><div class="hint">只列同队 ≥10 场的队友，共 ' + arr.length + ' 人。</div>';
  $('#view').innerHTML = h;
}
/* ---------------- 评分页 ---------------- */
var ROLE_W = {
  out:   { zhuan:.26, dpm:.16, dmgp:.14, kp:.16, death:.12, cc:.06, tank:.04, turret:.06 },
  front: { zhuan:.14, dpm:.10, dmgp:.10, kp:.18, death:.12, cc:.14, tank:.16, turret:.06 },
  sup:   { zhuan:.10, dpm:.08, dmgp:.08, kp:.22, death:.12, cc:.22, tank:.10, turret:.08 }
};
var MKEYS = ['zhuan','dpm','dmgp','kp','death','tank','cc','turret'];
var METRICS = [
  { k:'zhuan',  lb:'伤转',     f:function(v){return v.toFixed(2);}, u:'' },
  { k:'dpm',    lb:'分均伤害', f:function(v){return Math.round(v);}, u:'' },
  { k:'dmgp',   lb:'伤害占比', f:function(v){return (v*100).toFixed(1);}, u:'%' },
  { k:'kp',     lb:'参团率',   f:function(v){return (v*100).toFixed(1);}, u:'%' },
  { k:'death',  lb:'阵亡占比', f:function(v){return (v*100).toFixed(1);}, u:'%' },
  { k:'tank',   lb:'有效承伤', f:function(v){return Math.round(v);}, u:'/分' },
  { k:'cc',     lb:'控制保护', f:function(v){return v.toFixed(1);}, u:'/分' },
  { k:'turret', lb:'推塔压力', f:function(v){return Math.round(v);}, u:'/分' }
];

/* 只看英雄的粗判，现在只当兜底（老数据没有 r 字段时用） */
function roleGroup(en){
  var rs = (ROLES[en] || []).map(function(x){ return String(x).toLowerCase(); });
  if (!rs.length) return 'out';
  if (rs.indexOf('support') >= 0 && rs.length <= 2) return 'sup';
  if (rs.indexOf('tank') >= 0 || rs.indexOf('fighter') >= 0) return 'front';
  return 'out';
}
/* 真正的定位：生成阶段 roles3.py 按「装备初判 -> 承伤校准 -> 辅助看治疗」三层算好，
   写在 p.r 上（F 前排 / S 辅助 / O 输出），与桌面版完全同一份结论。 */
var RG = { F:'front', S:'sup', O:'out' };
function roleOf(p){
  if (p && p.r && RG[p.r]) return RG[p.r];
  return roleGroup(p ? p.champEn : '');
}
function teamCtx(g){
  var t = {};
  g.participants.forEach(function(p){
    var o = t[p.team] || (t[p.team] = {k:0,d:0,dmg:0});
    o.k += p.k; o.d += p.d; o.dmg += p.dmg;
  });
  return t;
}
function metricOf(g, p, ctx){
  var mins = Math.max(1, g.game_duration / 60);
  var t = ctx[p.team] || {k:1,d:1,dmg:1};
  return {
    zhuan: p.dmg / Math.max(1, p.goldSpent || p.gold || 1),
    dpm: p.dmg / mins,
    dmgp: p.dmg / Math.max(1, t.dmg),
    kp: (p.k + p.a) / Math.max(1, t.k),
    death: p.d / Math.max(1, t.d),
    tank: (p.dtaken + (p.mitig || 0)) / mins,
    cc: ((p.ccOther||0) + (p.healMate||0) + (p.shieldMate||0)) / mins,
    turret: (p.dmgTurret||0) / mins
  };
}
/* 对比池：生成阶段把全库同定位指标压成 0..100 分位的 101 个锚点，
   App 端只在这些锚点里二分，省掉 4.5 万条原始样本的体积。 */
function pctOf(role, key, v){
  if (!POOL) return 50;
  var arr = (POOL[role] || POOL.out || {})[key];
  if (!arr || !arr.length) return 50;
  var lo = 0, hi = arr.length - 1;
  if (v <= arr[0]) return 0;
  if (v >= arr[hi]) return 100;
  while (lo < hi - 1) {
    var mid = (lo + hi) >> 1;
    if (arr[mid] <= v) lo = mid; else hi = mid;
  }
  var span = arr[hi] - arr[lo];
  var frac = span > 0 ? (v - arr[lo]) / span : 0;
  return (lo + frac) / (arr.length - 1) * 100;
}

function scoreRows(games){
  var rows = [];
  games.forEach(function(g){
    var me = myRow(g); if (!me) return;
    if (g.game_duration < 300) return;
    if (!(me.dmg > 0) || !((me.goldSpent || me.gold) > 500)) return;
    var ctx = teamCtx(g);
    var m = metricOf(g, me, ctx);
    m.g = g; m.p = me; m.role = roleOf(me);
    m.mins = Math.max(1, g.game_duration / 60);
    rows.push(m);
  });
  rows.forEach(function(r){
    var s = 0, ws = 0, w = ROLE_W[r.role] || ROLE_W.out;
    r.pct = {};
    MKEYS.forEach(function(k){
      var pv = pctOf(r.role, k, r[k]);
      if (k === 'death') pv = 100 - pv;
      r.pct[k] = pv;
      s += pv * w[k]; ws += w[k];
    });
    r.score = Math.max(0, Math.min(100, s / ws));
  });
  return rows;
}

/* 列表里的迷你指标行：伤转 / 分均伤害 / 参团率 / 评分 */
function metricLine(g){
  var m = gameMetrics(g);
  if (!m) return '';
  var col = m.score >= 60 ? 'var(--win)' : (m.score < 40 ? 'var(--lose)' : 'var(--acc)');
  return '<div class="l3">'
    + '<span><i>伤转</i> ' + m.zhuan.toFixed(2) + '</span>'
    + '<span><i>分均</i> ' + Math.round(m.dpm) + '</span>'
    + '<span><i>参团</i> ' + (m.kp * 100).toFixed(0) + '%</span>'
    + '<span style="color:' + col + '"><i>评分</i> ' + m.score.toFixed(0) + '</span></div>';
}

/* 单局指标（详情层用）：和评分页同一套算法，只是限定在这一局 */
function gameMetrics(g){
  var me = myRow(g); if (!me) return null;
  if (g.game_duration < 300) return null;
  var ctx = teamCtx(g);
  var m = metricOf(g, me, ctx);
  m.role = roleOf(me);
  m.mins = Math.max(1, g.game_duration / 60);
  m.p = me;
  var w = ROLE_W[m.role] || ROLE_W.out;
  var s = 0, ws = 0;
  m.pct = {};
  MKEYS.forEach(function(k){
    var pv = pctOf(m.role, k, m[k]);
    if (k === 'death') pv = 100 - pv;
    m.pct[k] = pv;
    s += pv * w[k]; ws += w[k];
  });
  m.score = Math.max(0, Math.min(100, s / ws));
  return m;
}

/* 详情层顶部的指标卡 */
function metricBox(g){
  var m = gameMetrics(g);
  if (!m) return '<div class="hint">这局时长或数据不足，跳过评分</div>';
  var col = m.score >= 60 ? 'var(--win)' : (m.score < 40 ? 'var(--lose)' : '#58a6ff');
  var h = '<div class="mbox"><div class="sc"><b style="color:' + col + '">' + m.score.toFixed(0) + '</b>'
    + '<span><i>我的</i> 本局综合分 · 按' + (m.role === 'front' ? '前排' : (m.role === 'sup' ? '辅助' : '输出')) + '权重<br>百分位对比全库同定位玩家</span></div>';
  METRICS.forEach(function(mt){
    var pv = m.pct[mt.k];
    var c = pv >= 60 ? 'var(--win)' : (pv < 40 ? 'var(--lose)' : '#58a6ff');
    h += '<div class="mrow"><span>' + mt.lb + '</span>'
      + '<span class="tk"><span class="fl" style="width:' + pv.toFixed(0) + '%;background:' + c + '"></span></span>'
      + '<span class="vv">' + mt.f(m[mt.k]) + mt.u + '</span>'
      + '<span class="pp">' + pv.toFixed(0) + '</span></div>';
  });
  return h + '</div>';
}

function renderScore(games){
  var rows = scoreRows(games);
  if (!rows.length) { $('#view').innerHTML = '<div class="empty">这批筛选下没有可用对局</div>'; return; }
  var n = rows.length;
  var wins = rows.filter(function(r){ return r.p.win; }).length;
  var score = rows.reduce(function(s,r){ return s + r.score; }, 0) / n;
  var kda = rows.reduce(function(s,r){ return s + (r.p.k + r.p.a) / Math.max(1, r.p.d); }, 0) / n;
  var totalMin = rows.reduce(function(s,r){ return s + r.mins; }, 0);
  var carry = rows.filter(function(r){ return r.score >= 70; }).length;

  var h = '<div class="hero"><div class="top"><div class="big">' + score.toFixed(0)
    + '<small>综合分 / 100</small></div><div class="cap">按定位权重加权<br>分位对比全库同定位玩家</div></div>'
    + '<div class="srow shd"><span class="lb">指标</span><span></span>'
    + '<span class="rv">场均</span><span class="vv">分位</span></div>';
  METRICS.forEach(function(m){
    var mean = rows.reduce(function(s,r){ return s + r.pct[m.k]; }, 0) / n;
    var raw = rows.reduce(function(s,r){ return s + r[m.k]; }, 0) / n;
    var col = mean >= 60 ? 'var(--win)' : (mean < 40 ? 'var(--lose)' : '#58a6ff');
    h += '<div class="srow"><span class="lb">' + m.lb + '</span>'
      + '<span class="tk"><span class="fl" style="width:' + mean.toFixed(0) + '%;background:' + col + '"></span></span>'
      + '<span class="rv">' + m.f(raw) + m.u + '</span>'
      + '<span class="vv">' + mean.toFixed(0) + '</span></div>';
  });
  h += '</div>';

  var rmix = { out:0, front:0, sup:0 };
  rows.forEach(function(r){ rmix[r.role] = (rmix[r.role] || 0) + 1; });
  h += '<p class="ck-tip">定位构成（三层判定）：输出 ' + rmix.out + ' 局 · 前排 ' + rmix.front
    + ' 局 · 辅助 ' + rmix.sup + ' 局；综合分按每局自己的定位权重加权。</p>';

  h += '<div class="grid2">'
    + card('场次', n + ' 局', '剔除重开/挂机后')
    + card('胜率', (wins/n*100).toFixed(1) + '%', '这批筛选下')
    + card('平均 KDA', kda.toFixed(2), '')
    + card('总时长', Math.round(totalMin/60) + ' 小时', Math.round(totalMin) + ' 分钟')
    + card('高分场', carry + ' 局', (carry/n*100).toFixed(0) + '% 评分≥70')
    + card('综合分', score.toFixed(0), '同定位百分位加权')
    + '</div>';

  h += trendBlock(rows);
  $('#view').innerHTML = h;
}
function card(t, v, d){
  return '<div class="card"><h4>' + t + '</h4><b>' + esc(v) + '</b>' + (d ? '<p>' + d + '</p>' : '') + '</div>';
}

function trendBlock(rows){
  var b = {};
  rows.forEach(function(r){
    var d = new Date(r.g.game_creation);
    var k = d.getFullYear() + '-' + ('0' + (d.getMonth()+1)).slice(-2);
    var o = b[k] || (b[k] = {k:k, n:0, w:0, s:0});
    o.n++; if (r.p.win) o.w++; o.s += r.score;
  });
  var ms = Object.keys(b).sort().map(function(k){ return b[k]; }).filter(function(m){ return m.n >= 3; });
  if (ms.length < 3) return '';
  ms.forEach(function(m){ m.sc = m.s / m.n; m.wr = m.w / m.n; });

  var W = 320, H = 120, PL = 8, PR = 8, PT = 10, PB = 20;
  var iw = W - PL - PR, ih = H - PT - PB;
  var xs = function(i){ return PL + (ms.length === 1 ? iw/2 : i * iw / (ms.length - 1)); };
  var ys = function(v){ return PT + ih - (Math.max(0, Math.min(100, v)) / 100) * ih; };
  var yw = function(v){ return PT + ih - (Math.max(0, Math.min(1, v))) * ih; };
  var p1 = '', p2 = '';
  ms.forEach(function(m,i){
    var x = xs(i).toFixed(1);
    p1 += (i?'L':'M') + x + ' ' + ys(m.sc).toFixed(1);
    p2 += (i?'L':'M') + x + ' ' + yw(m.wr).toFixed(1);
  });
  var svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" style="width:100%;height:130px">'
    + '<line x1="' + PL + '" y1="' + ys(50).toFixed(1) + '" x2="' + (W-PR) + '" y2="' + ys(50).toFixed(1) + '" stroke="#1b2430"/>'
    + '<path d="' + p1 + '" fill="none" stroke="#58a6ff" stroke-width="2"/>'
    + '<path d="' + p2 + '" fill="none" stroke="#3fb950" stroke-width="1.5" stroke-dasharray="4 3"/>'
    + '</svg>';

  var tb = '<div class="tw" style="margin-top:8px"><table><thead><tr><th>月份</th>';
  tb += '<th class="num">局数</th><th class="num">胜率</th><th class="num">综合分</th></tr></thead><tbody>';
  ms.slice(-12).reverse().forEach(function(m){
    tb += '<tr><td>' + m.k + '</td><td class="num">' + m.n + '</td>'
      + '<td class="num">' + (m.wr*100).toFixed(0) + '%</td>'
      + '<td class="num" style="color:' + (m.sc>=60?'var(--win)':(m.sc<45?'var(--lose)':'inherit')) + '">'
      + m.sc.toFixed(0) + '</td></tr>';
  });
  tb += '</tbody></table></div>';

  return '<h3 class="sec">水平变化（按月）</h3>'
    + '<div id="trend"><div class="lg"><span style="color:#58a6ff">━━ 综合分</span>'
    + '<span style="color:#3fb950">┄┄ 胜率</span></div>' + svg + tb + '</div>';
}

/* ---------------- 渲染路由 ---------------- */
function render(){
  var games = filtered();
  window.__games = games;
  $('#kpis').innerHTML = kpis(games);
  // 「烘包时间」和「数据截止」是两回事：前者是几点生成的文件，后者是最后一局打到什么时候。
  $('#count').textContent = games.length + ' 局' +
    (window.DATA_LATEST ? ' · 数据截止 ' + window.DATA_LATEST : '');
  /* 排序条只挂在有「二次加工数据」的页；英雄页点开矩阵时换成 heroall 的选项 */
  if (ST.tab !== 'champ') HA_ON = false;
  var sk = (ST.tab === 'champ' && HA_ON) ? 'heroall' : ST.tab;
  var sw = $('#sortwrap');
  sw.innerHTML = (sk === 'list' || sk === 'champ' || sk === 'classic' || sk === 'heroall') ? sortBar(sk) : '';

  if (ST.tab === 'list') renderList(games);
  else if (ST.tab === 'champ') renderChamp(games);
  else if (ST.tab === 'ally') renderAlly(games);
  else if (ST.tab === 'classic') renderClassic(games);
  else renderScore(games);
  window.scrollTo(0, 0);
}

/* ---------------- 启动 ---------------- */
function fillAccts(keep){
  var sel = $('#acct');
  var list = window.ACCOUNTS || [];
  sel.innerHTML = '';
  if (!list.length) { $('#view').innerHTML = '<div class="empty">没有账号数据</div>'; return false; }
  list.forEach(function(a){
    var o = document.createElement('option');
    o.value = a.puuid; o.textContent = a.label + '（' + a.n + ' 局）';
    sel.appendChild(o);
  });
  var want = keep || ST.acct || list[0].puuid;
  var hit = list.filter(function(a){ return a.puuid === want; })[0] || list[0];
  sel.value = hit.puuid;
  sel.onchange = function(){
    ST.acct = sel.value; ST.page = 1; ST.champ = '';
    $('#champBtn').textContent = '英雄';
    $('#champBtn').classList.remove('on');
    pickAcct(sel.value);
  };
  return hit;
}

function boot(){
  var first = fillAccts('');
  if (!first) return;
  pickAcct(first.puuid, first);
  startSync();
}

/* ---------------- 在线同步 ---------------- */
function startSync(){
  if (!window.SYNC) return;
  SYNC.onstate = paintSync;
  paintSync(SYNC.getUrl() ? '待检查' : '未配置');
  SYNC.init(function(){
    paintSync(SYNC.state);
    if (!SYNC.using) return;
    // 远端那套全局数据已经注入，重读并重刷当前账号
    ROLES = window.ROLES || ROLES;
    ASSETS = window.ASSETS || ASSETS;
    POOL = window.POOL || POOL;
    var keep = ST.acct;
    // 远端那批包是权威数据，内置那份整批作废；只删 keep 一个不够——
    // 启动时内置包已经进过 ACCT_DATA，不整体清掉的话 loadAcct 会直接命中旧缓存。
    window.ACCT_DATA = {};
    var hit = fillAccts(keep);
    if (hit) pickAcct(hit.puuid, hit);
  });
}

function paintSync(t){
  var b = $('#syncBtn');
  if (!b) return;
  b.classList.toggle('on', !!(window.SYNC && SYNC.using));
  b.title = t || '';
  var el = $('#syncState');
  if (el) el.textContent = t || '';
}

function openSync(){
  var u = (window.SYNC && SYNC.getUrl()) || '';
  $('#syncUrl').value = u;
  $('#syncMsg').textContent = (window.SYNC && SYNC.state) || '';
  var v = (window.SYNC && SYNC.ver && SYNC.ver.v) || '';
  $('#syncVer').textContent = verLine();
  $('#syncer').classList.add('on');
}
function closeSync(){ $('#syncer').classList.remove('on'); }

/* 版本行：把「文件什么时候烘的」和「数据截止到哪一局」分开写，别让人以为
   17:25 那个点还有对局（实际上 17:25 只是打包时间，最后一局可能早几小时）。 */
function verLine(){
  var rv = (window.SYNC && SYNC.ver) || null;
  var s = rv && rv.v ? ('远端 ' + SYNC.fmtVer(rv.v) + ' · ') : '';
  s += '内置 ' + fmtBuild(window.BUILD || '?');
  var d = (rv && rv.d) || window.DATA_LATEST || '';
  if (d) s += '\n数据截止 ' + d;
  return s;
}
function fmtBuild(b){
  var m = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})/.exec(String(b));
  return m ? ((+m[2]) + '月' + (+m[3]) + '日 ' + m[4] + ':' + m[5]) : String(b);
}

function saveSync(){
  var u = ($('#syncUrl').value || '').trim();
  if (u && !/^https?:\/\//i.test(u)) { $('#syncMsg').textContent = '地址要以 http:// 或 https:// 开头'; return; }
  if (window.SYNC) SYNC.setUrl(u);
  $('#syncMsg').textContent = u ? '已保存，正在检查…' : '已清除，使用内置数据';
  $('#syncVer').textContent = verLine();
  if (!window.SYNC) return;
  SYNC.url = u;
  SYNC.probe(function(using){
    $('#syncMsg').textContent = SYNC.state;
    $('#syncVer').textContent = verLine();
    if (using) SYNC.loadGlobals(function(){ location.reload(); });
    else if (SYNC.ver) location.reload();
  });
}

function syncNow(){
  if (!window.SYNC || !SYNC.getUrl()) { $('#syncMsg').textContent = '先填一个数据地址'; return; }
  $('#syncMsg').textContent = '检查中…';
  SYNC.probe(function(){
    $('#syncMsg').textContent = SYNC.state;
    $('#syncVer').textContent = verLine();
    if (SYNC.using) SYNC.loadGlobals(function(){ location.reload(); });
  });
}

function pickAcct(puuid, obj){
  ST.acct = puuid;          // 一开始就记住当前账号，同步完成时才知道该重刷谁
  $('#view').innerHTML = '<div class="loading">读取中…</div>';
  loadAcct(puuid, function(games){
    if (!games) { $('#view').innerHTML = '<div class="empty">这个账号的数据文件缺失</div>'; return; }
    ME = puuid;
    DATA = games;
    var acc = obj || (window.ACCOUNTS || []).filter(function(a){ return a.puuid === puuid; })[0];
    ACCT = acc;
    buildModeChips(games);
    render();
  });
}

function buildModeChips(games){
  var cnt = {};
  games.forEach(function(g){
    var k = String(g.queue_id);
    cnt[k] = (cnt[k] || 0) + 1;
  });
  var arr = Object.keys(cnt).map(function(k){ return { k:k, n:cnt[k] }; })
    .sort(function(a,b){ return b.n - a.n; });
  var h = '<button class="chip' + (ST.mode === '' ? ' on' : '') + '" data-mode="">全部 ' + games.length + '</button>';
  arr.slice(0, 4).forEach(function(o){
    var nm = '';
    for (var i = 0; i < games.length; i++) {
      if (String(games[i].queue_id) === o.k) { nm = games[i].mode_zh || games[i].game_mode; break; }
    }
    h += '<button class="chip' + (ST.mode === o.k ? ' on' : '') + '" data-mode="' + o.k + '">'
      + esc(nm) + ' ' + o.n + '</button>';
  });
  $('#modes').innerHTML = h;
  $('#modes').onclick = function(e){
    var b = e.target.closest ? e.target.closest('.chip') : null;
    if (!b) return;
    ST.mode = b.getAttribute('data-mode');
    var all = $('#modes').querySelectorAll('.chip');
    for (var i = 0; i < all.length; i++) all[i].classList.toggle('on', all[i] === b);
    render();
  };
}

/* ---------------- 英雄筛选 ---------------- */
function champList(){
  var m = {}, tot = 0;
  DATA.forEach(function(g){
    var r = myRow(g); if (!r) return;
    var k = String(r.champId);
    var o = m[k] || (m[k] = { id:k, name:r.champ || champName(r.champId), n:0, w:0 });
    o.n++; if (r.win) o.w++; tot++;
  });
  return { arr: Object.keys(m).map(function(k){ return m[k]; }).sort(function(a,b){ return b.n - a.n; }), tot: tot };
}

function openPicker(){
  var d = champList();
  window.__pk = d.arr;
  var rects = '';
  var h = '<div class="pk' + (ST.champ ? '' : ' on') + '" data-cid="">'
    + '<div class="n">全部英雄</div><div class="m">' + d.tot + ' 局</div></div>';
  d.arr.forEach(function(o){
    var ic = icon('champ', o.id);
    h += '<div class="pk' + (ST.champ === o.id ? ' on' : '') + '" data-cid="' + o.id + '">'
      + (ic ? '<img src="' + ic + '">' : '')
      + '<div class="n">' + esc(o.name) + '</div>'
      + '<div class="m">' + o.n + ' 局 · ' + (o.w / o.n * 100).toFixed(0) + '%</div></div>';
  });
  $('#pkList').innerHTML = h;
  $('#pkSearch').value = '';
  $('#picker').classList.add('on');
  $('#pkList').scrollTop = 0;
}
function closePicker(){ $('#picker').classList.remove('on'); }

function setChamp(cid){
  ST.champ = cid || '';
  ST.page = 1;
  var b = $('#champBtn');
  if (ST.champ) {
    var nm = champName(ST.champ) || '';
    var r = null, nm2 = '';
    DATA.some(function(g){ var x = myRow(g); if (x && String(x.champId) === ST.champ) { nm2 = x.champ; return true; } return false; });
    b.textContent = (nm2 || nm) + ' ×';
    b.classList.add('on');
  } else {
    b.textContent = '英雄';
    b.classList.remove('on');
  }
  closePicker();
  render();
}

document.addEventListener('DOMContentLoaded', function(){
  boot();
  $('#champBtn').onclick = openPicker;
  $('#pkClose').onclick = closePicker;
  $('#pkList').onclick = function(e){
    var el = e.target.closest ? e.target.closest('.pk') : null;
    if (!el) return;
    setChamp(el.getAttribute('data-cid'));
  };
  $('#pkSearch').oninput = function(){
    var q = this.value.trim().toLowerCase();
    var rows = $('#pkList').querySelectorAll('.pk');
    for (var i = 0; i < rows.length; i++) {
      var nm = (rows[i].querySelector('.n').textContent || '').toLowerCase();
      rows[i].style.display = (!q || nm.indexOf(q) >= 0) ? '' : 'none';
    }
  };
  $('#tabs').onclick = function(e){
    var b = e.target.closest ? e.target.closest('button') : null;
    if (!b || !b.dataset.tab) return;
    ST.tab = b.dataset.tab;
    var all = $('#tabs').querySelectorAll('button');
    for (var i = 0; i < all.length; i++) all[i].classList.toggle('on', all[i] === b);
    render();
  };
  $('#sheetClose').onclick = closeDetail;
  $('#syncBtn').onclick = openSync;
  $('#syncClose').onclick = closeSync;
  $('#syncSave').onclick = saveSync;
  $('#syncNow').onclick = syncNow;
  document.addEventListener('keydown', function(e){ if (e.key === 'Escape') closeDetail(); });
});
