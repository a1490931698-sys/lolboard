/* LOL 战绩 App — 在线数据同步
 *
 * 数据全部用 <script src> 从托管地址加载。经典脚本跨源加载不受 CORS 约束，
 * 所以在 file:// 的 WebView 里也能直接读公网静态站点（GitHub Pages / OSS / COS），
 * 不需要任何原生下载逻辑，也不用给 App 打网络权限之外的东西。
 *
 * 防缓存策略（关键，12MB 一个包不能每次重下）：
 *   每个文件 URL 带自己的内容短哈希  data/a_xxx.js?h=93e90bfc60a3
 *   哈希不变 -> URL 不变 -> 浏览器直接用本地缓存（过期后最多一次 304，不重下正文）
 *   哈希变了 -> URL 变了 -> 立刻重新下载那一个文件
 *   清单本身走 version.js（脚本，带时间戳参数，每次都取最新的）
 *
 * 拿不到远端时一律回落 App 内置的那份数据，所以断网照常能看。
 */
(function () {
  var LSURL = 'lol.syncUrl';
  var loaded = {};   // src -> 'ok' | 'fail' | 'pending'
  var queue = {};    // src -> [cb]

  function addScript(src, cb) {
    if (loaded[src] === 'ok') { if (cb) cb(true); return; }
    if (loaded[src] === 'pending') { (queue[src] = queue[src] || []).push(cb); return; }
    loaded[src] = 'pending';
    queue[src] = cb ? [cb] : [];
    var s = document.createElement('script');
    var done = false;
    function fin(ok) {
      if (done) return;
      done = true;
      loaded[src] = ok ? 'ok' : 'fail';
      var q = queue[src] || [];
      queue[src] = [];
      for (var i = 0; i < q.length; i++) { try { q[i](ok); } catch (e) {} }
    }
    s.onload = function () { fin(true); };
    s.onerror = function () { fin(false); };
    s.src = src;
    document.head.appendChild(s);
  }

  function norm(u) {
    u = String(u || '').trim();
    if (!u) return '';
    if (!/^https?:\/\//i.test(u)) return '';   // 只认 http(s)，别的协议一律当没配
    if (u.slice(-1) !== '/') u += '/';
    return u;
  }

  var S = window.SYNC = {
    url: '',        // 规范化后的远端根（末尾带 /）
    ver: null,      // 远端清单 { v, t, f:{rel:hash} }
    using: false,   // 当前是否真在用远端数据
    state: '',      // 给界面看的一句话
    busy: false
  };

  S.getUrl = function () {
    var v = '';
    try { v = localStorage.getItem(LSURL) || ''; } catch (e) { v = ''; }
    // window.LOL_SYNC_URL 是给「发布时写死一个默认地址」和本地调试留的口子
    if (!v) v = window.LOL_SYNC_URL || '';
    return v;
  };
  S.setUrl = function (u) {
    try {
      if (u) localStorage.setItem(LSURL, u); else localStorage.removeItem(LSURL);
    } catch (e) {}
  };

  function say(t) {
    S.state = t;
    if (typeof S.onstate === 'function') { try { S.onstate(t); } catch (e) {} }
  }
  S.say = say;

  /* 探测远端清单。cb(using) —— using 表示远端版本和内置版本不一样 */
  S.probe = function (cb) {
    var u = norm(S.getUrl());
    if (!u) { S.url = ''; S.ver = null; S.using = false; say('未配置'); if (cb) cb(false); return; }
    S.busy = true;
    say('检查更新…');
    window.REMOTE_VERSION = null;
    addScript(u + 'version.js?t=' + Date.now(), function (ok) {
      S.busy = false;
      var rv = window.REMOTE_VERSION;
      if (!ok || !rv || !rv.v) {
        S.url = u; S.ver = null; S.using = false;
        say('连不上，用内置数据');
        if (cb) cb(false);
        return;
      }
      S.url = u;
      S.ver = rv;
      // 远端清单里的 d 是数据截止（最后一局的时间），比内置那份新，覆盖掉
      if (rv.d) window.DATA_LATEST = rv.d;
      var rvv = String(rv.v || ''), lb = String(window.BUILD || '');
      // 远端比内置新才切过去；远端更旧（比如重装机后旧缓存）就继续用内置那份
      S.using = !!rvv && (!lb || rvv > lb);
      say(S.using ? ('更新到 ' + fmtVer(rv.t))
        : (rvv === lb ? '已是最新' : '内置数据较新'));
      if (cb) cb(S.using);
    });
  };

  function fmtVer(t) {
    if (!t) return '';
    // 20261211-162329 -> 12月11日 16:23
    var m = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})/.exec(String(t));
    if (!m) return String(t);
    return (+m[2]) + '月' + (+m[3]) + '日 ' + m[4] + ':' + m[5];
  }
  S.fmtVer = fmtVer;

  /* 某个数据包的 URL；没在用远端就返回内置相对路径 */
  S.pkg = function (puuid) {
    var rel = 'data/a_' + puuid + '.js';
    var e = ((S.ver || {}).f || {})[rel];   // 清单里每项是 {s:字节数, h:哈希}，别把对象当字符串拼进 URL
    if (S.using) return S.url + rel + '?h=' + ((e && e.h) || '0');
    return rel;
  };

  /* 把远端那套「全局数据」注入进来：accounts / roles / pool / assets */
  S.loadGlobals = function (cb) {
    if (!S.using) { if (cb) cb(); return; }
    var f = (S.ver || {}).f || {};
    var names = ['accounts.js', 'roles.js', 'pool.js', 'assets.js'];
    var i = 0;
    (function step() {
      if (i >= names.length) { if (cb) cb(); return; }
      var n = names[i++];
      var e = f[n];
      addScript(S.url + n + '?h=' + ((e && e.h) || '0'), function () { step(); });
    })();
  };

  /* 启动：读配置 -> 探测 -> 需要就载入远端全局数据 */
  S.init = function (cb) {
    S.probe(function (using) {
      if (!using) { if (cb) cb(); return; }
      S.loadGlobals(function () { if (cb) cb(); });
    });
  };
})();
