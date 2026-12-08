/* Streamio TV client: talks to the Stremio API and addons directly, driven by a TV remote. */
(function () {
  'use strict';

  var API = 'https://api.strem.io/api/';
  var LINK = 'https://link.stremio.com/api/v2/';
  var CINEMETA = 'https://v3-cinemeta.strem.io';
  // Anime catalogs and details (Kitsu). Stream addons such as Torrentio accept its "kitsu:" ids.
  var KITSU = 'https://anime-kitsu.strem.fun';
  var ANIME_GENRES = ['Action', 'Adventure', 'Comedy', 'Fantasy', 'Romance', 'Sci-Fi', 'Mystery', 'Sports', 'Slice of Life', 'Supernatural', 'Psychological', 'Horror'];
  var IMG = 'https://images.metahub.space/';
  var GENRES = ['Action', 'Comedy', 'Drama', 'Thriller', 'Sci-Fi', 'Animation', 'Crime', 'Horror', 'Romance', 'Adventure'];
  var ROW_LIMIT = 20;

  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  var store = {
    get: function (k, d) { try { var v = localStorage.getItem('st.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set: function (k, v) { try { localStorage.setItem('st.' + k, JSON.stringify(v)); } catch (e) { } },
    del: function (k) { try { localStorage.removeItem('st.' + k); } catch (e) { } }
  };

  var state = {
    auth: store.get('auth', null),
    user: store.get('user', null),
    addons: store.get('addons', null),
    library: [],
    server: (function () {
      // A half-typed address saved earlier (for example "http://192") falls back to the default.
      var s = store.get('server', '');
      return /^https?:\/\/(\d+\.\d+\.\d+\.\d+|[a-z0-9-]+(\.[a-z0-9-]+)+|localhost)(:\d+)?$/.test(s) ? s : (window.STREAMIO_DEFAULT_SERVER || '');
    })(),
    progress: store.get('progress', {}),
    ep: store.get('ep', {}), // how far each episode or movie was watched, by video id
    src: store.get('src', {}), // the stream last used for each title, so Play can start it directly
    mylist: store.get('mylist', []), // titles added with the My List button (kept on this device)
    libHide: store.get('libhide', {}), // Stremio library titles taken off My List here
    cwHide: store.get('cwhide', {}), // titles removed from Continue Watching, by time of removal
    tab: 'home'
  };

  // ---------- network ----------
  // Inside the Vega app. There, Stremio's link service rejects requests from a locally loaded page,
  // and the web view cannot reach plain-http addresses on the home network, so those requests
  // (and all video playback) go through the native shell.
  var NATIVE = !!window.ReactNativeWebView;
  function post(msg) { window.ReactNativeWebView.postMessage(JSON.stringify(msg)); }
  var nativeSeq = 0, nativeWait = {};
  window.__nativeReply = function (id, ok, text) {
    var w = nativeWait[id]; if (!w) return; delete nativeWait[id];
    if (!ok) return w.reject(new Error(text || 'Request failed'));
    if (w.raw) return w.resolve(text);
    try { w.resolve(JSON.parse(text)); } catch (e) { w.reject(new Error('Unexpected response')); }
  };
  function bridgeJSON(url, opts, timeout, raw) {
    return new Promise(function (resolve, reject) {
      var id = ++nativeSeq; nativeWait[id] = { resolve: resolve, reject: reject, raw: raw };
      post({ t: 'fetch', id: id, url: url, method: (opts && opts.method) || 'GET', body: opts && opts.body });
      setTimeout(function () { if (nativeWait[id]) { delete nativeWait[id]; reject(new Error('Timed out')); } }, timeout || 15000);
    });
  }

  function getJSON(url, opts, timeout) {
    if (NATIVE && (/^http:\/\//.test(url) || url.indexOf(LINK) === 0)) return bridgeJSON(url, opts, timeout);
    return new Promise(function (resolve, reject) {
      var done = false;
      var timer = setTimeout(function () { if (!done) { done = true; reject(new Error('Timed out')); } }, timeout || 15000);
      fetch(url, opts).then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      }).then(function (j) { if (!done) { done = true; clearTimeout(timer); resolve(j); } },
        function (e) { if (!done) { done = true; clearTimeout(timer); reject(e); } });
    });
  }
  function api(method, body) {
    return getJSON(API + method, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      .then(function (j) { if (j.error) throw new Error(j.error.message || 'Stremio API error'); return j.result; });
  }

  function linkJSON(path, method) { return getJSON(LINK + path, { method: method }); }

  // ---------- finding the PC's streaming server ----------
  // The router can give the PC a new address (it moved from .44 to .48 once), which silently broke
  // every stream. When the saved address stops answering, look for the server on the same network.
  var serverCheck = null, serverCheckAt = 0, serverUp = null; // serverUp: false once a search found nothing
  function isStremioServer(srv, timeout) {
    return getJSON(srv + '/settings', null, timeout || 3000).then(function (j) { return !!(j && (j.values || j.options)); }, function () { return false; });
  }
  function scanForServer(cur) {
    var m = /^https?:\/\/(\d+\.\d+\.\d+)\.(\d+)(:\d+)?/.exec(cur || ''), net = m ? m[1] : '192.168.1', port = m && m[3] ? m[3] : ':11470';
    var last = m ? +m[2] : 0, hosts = [];
    // Nearby addresses first: a router usually hands out the next free one.
    for (var d = 1; d < 254; d++) { [last + d, last - d].forEach(function (h) { if (h >= 1 && h <= 254 && hosts.indexOf(h) < 0) hosts.push(h); }); }
    var found = null, i = 0;
    function batch() {
      if (found || i >= hosts.length) return Promise.resolve(found);
      var part = hosts.slice(i, i += 32);
      return Promise.all(part.map(function (h) {
        var srv = 'http://' + net + '.' + h + port;
        return isStremioServer(srv, 2500).then(function (ok) { if (ok && !found) found = srv; });
      })).then(batch);
    }
    return batch();
  }
  // Resolves to a working server address (or the saved one if none is found). Rechecked at most once a minute.
  function ensureServer() {
    if (!state.server) return Promise.resolve('');
    if (serverCheck && Date.now() - serverCheckAt < 120000) return serverCheck;
    serverCheckAt = Date.now();
    var cur = state.server.replace(/\/+$/, '');
    serverCheck = isStremioServer(cur).then(function (ok) {
      if (ok) { serverUp = true; return cur; }
      report('STREAMIO_SERVER ' + cur + ' not answering, searching the network');
      return scanForServer(cur).then(function (srv) {
        if (!srv) { serverUp = false; report('STREAMIO_SERVER none found'); return cur; } // asked again in two minutes
        state.server = srv; store.set('server', srv); serverUp = true;
        report('STREAMIO_SERVER found ' + srv);
        if (typeof toast === 'function') toast('Found the streaming server at ' + srv);
        return srv;
      });
    });
    return serverCheck;
  }

  // ---------- addons ----------
  function usableAddons() {
    return (state.addons || []).filter(function (a) {
      return a.manifest && /\/manifest\.json$/.test(a.transportUrl) && a.transportUrl.indexOf('127.0.0.1') < 0;
    });
  }
  function base(a) { return a.transportUrl.replace(/\/manifest\.json$/, ''); }
  function matches(list, v) { return !list || !list.length || list.indexOf(v) >= 0; }
  function prefixOk(list, id) {
    if (!list || !list.length) return true;
    for (var i = 0; i < list.length; i++) if (id.indexOf(list[i]) === 0) return true;
    return false;
  }
  function supports(a, resource, type, id) {
    var m = a.manifest, rs = m.resources || [];
    for (var i = 0; i < rs.length; i++) {
      var r = rs[i];
      if (typeof r === 'string') { if (r === resource) return matches(m.types, type) && prefixOk(m.idPrefixes, id); }
      else if (r.name === resource) return matches(r.types || m.types, type) && prefixOk(r.idPrefixes || m.idPrefixes, id);
    }
    return false;
  }
  function loadAddons() {
    return api('addonCollectionGet', { type: 'AddonCollectionGet', authKey: state.auth, update: true }).then(function (r) {
      state.addons = r.addons || [];
      store.set('addons', state.addons);
    });
  }
  function loadLibrary() {
    if (!state.auth) { state.library = []; return Promise.resolve(); }
    return api('datastoreGet', { authKey: state.auth, collection: 'libraryItem', ids: [], all: true }).then(function (items) {
      state.library = (items || []).filter(function (i) { return !i.removed; });
    });
  }

  // ---------- items ----------
  function landscape(it) {
    if (it.id && it.id.indexOf('tt') === 0) return IMG + 'background/small/' + it.id + '/img';
    return it.background || it.poster || '';
  }
  function norm(m) {
    return { id: m.id || m._id, type: m.type, name: m.name, poster: m.poster, background: m.background,
      description: m.description, releaseInfo: m.releaseInfo, imdbRating: m.imdbRating, genres: m.genres, runtime: m.runtime, logo: m.logo };
  }
  function catalogAll(baseUrl, type, id, extra) {
    var url = baseUrl + '/catalog/' + type + '/' + id + (extra ? '/' + extra : '') + '.json';
    return getJSON(url).then(function (j) { return (j.metas || []).map(norm); });
  }
  function catalog(baseUrl, type, id, extra) {
    return catalogAll(baseUrl, type, id, extra).then(function (a) { return a.slice(0, ROW_LIMIT); });
  }
  // For "See all": returns a function that loads the catalog from a given position.
  function pager(baseUrl, type, id, extra) {
    return function (skip) { return catalogAll(baseUrl, type, id, [extra, skip ? 'skip=' + skip : ''].filter(Boolean).join('&')); };
  }
  function listPager(items) { return function (skip) { return skip ? [] : items; }; }
  function continueWatching() {
    var map = {};
    state.library.forEach(function (i) {
      var s = i.state || {};
      if (s.timeOffset > 0 && s.duration > 0 && !i.temp) {
        map[i._id] = { id: i._id, type: i.type, name: i.name, poster: i.poster, videoId: s.video_id,
          t: s.timeOffset / 1000, d: s.duration / 1000, ts: Date.parse(s.lastWatched || i._mtime) || 0 };
      }
    });
    Object.keys(state.progress).forEach(function (id) {
      var p = state.progress[id];
      if (!map[id] || p.ts > map[id].ts) map[id] = p;
    });
    return Object.keys(map).map(function (k) { return map[k]; })
      .filter(function (p) { return p.d > 0 && p.t / p.d < 0.95 && !(state.cwHide[p.id] >= p.ts); })
      .sort(function (a, b) { return b.ts - a.ts; }).slice(0, ROW_LIMIT)
      .map(function (p) { var it = norm(p); it.id = p.id; it.progress = p.t / p.d; return it; });
  }
  // Movie, show or anime. Kitsu/MAL/AniList ids are anime; so is anything added from the Anime tab.
  function catOf(it) {
    if (it.cat) return it.cat;
    return /^(kitsu|mal|anilist|anidb):/.test(it.id || '') ? 'anime' : it.type === 'movie' ? 'movie' : 'series';
  }
  // My List: titles added on this device, then the Stremio account's library (minus ones removed here).
  function myList() {
    var seen = {}, out = [];
    state.mylist.slice().sort(function (a, b) { return b.ts - a.ts; }).forEach(function (x) {
      seen[x.id] = 1; var it = norm(x); it.id = x.id; it.cat = x.cat; out.push(it);
    });
    state.library.filter(function (i) { return !i.temp && !state.libHide[i._id] && !seen[i._id]; })
      .sort(function (a, b) { return (Date.parse(b._mtime) || 0) - (Date.parse(a._mtime) || 0); })
      .forEach(function (i) { var it = norm(i); it.id = i._id; out.push(it); });
    return out;
  }
  function inMyList(id) { return myList().some(function (x) { return x.id === id; }); }
  var pageDirty = false; // a list changed on a title page: redraw the page underneath when going back
  function toggleMyList(m, cat) {
    if (inMyList(m.id)) {
      state.mylist = state.mylist.filter(function (x) { return x.id !== m.id; });
      if (state.library.some(function (l) { return l._id === m.id; })) state.libHide[m.id] = Date.now();
      toast('Removed from My List');
    } else {
      var it = norm(m); it.id = m.id; it.cat = cat || catOf(m); it.ts = Date.now();
      it.description = String(it.description || '').slice(0, 400); // keeps the saved list small
      state.mylist.push(it); delete state.libHide[m.id];
      toast('Added to My List');
    }
    store.set('mylist', state.mylist); store.set('libhide', state.libHide);
    pageDirty = true;
  }
  function removeFromContinue(id) {
    state.cwHide[id] = Date.now(); delete state.progress[id];
    prune(state.cwHide, 300); store.set('cwhide', state.cwHide); store.set('progress', state.progress);
    pageDirty = true;
    toast('Removed from Continue Watching');
  }

  // ---------- focus engine (remote control) ----------
  var layers = [{ el: $('app'), last: null }];
  var focused = null;

  function scope() { return layers[layers.length - 1]; }
  function visible(el) { return el.offsetParent !== null; }
  function focus(el) {
    if (!el) return;
    if (focused) focused.classList.remove('focus');
    focused = el;
    scope().last = el;
    el.classList.add('focus');
    var onTab = el.classList.contains('tab');
    $('app').classList.toggle('navopen', onTab);
    if (!onTab && layers.length === 1 && $('main').contains(el)) mainLast = el;
    if (el._onFocus) el._onFocus();
    if (onTab || el._noScroll) return; // the menu and the Home rows position themselves
    if (el.scrollIntoView) el.scrollIntoView({ block: 'center', inline: 'center' });
  }
  var mainLast = null; // where to return when leaving the menu with Right
  function focusFirst(root, sel) {
    var list = (root || scope().el).querySelectorAll(sel || '.f');
    for (var i = 0; i < list.length; i++) if (visible(list[i])) { focus(list[i]); return true; }
    return false;
  }
  function move(dir) {
    var sc = scope().el;
    if (!focused || !sc.contains(focused) || !visible(focused)) { focusFirst(); return; }
    // The menu rail: Up and Down stay in it, Right goes back to the page.
    if (focused.classList.contains('tab')) {
      var tabs = Array.prototype.slice.call(document.querySelectorAll('.tab')), ti = tabs.indexOf(focused);
      if (dir === 'up' && ti > 0) focus(tabs[ti - 1]);
      else if (dir === 'down' && ti < tabs.length - 1) focus(tabs[ti + 1]);
      else if (dir === 'right') { if (mainLast && $('main').contains(mainLast) && visible(mainLast)) focus(mainLast); else focusFirst($('main')); }
      return;
    }
    var c = focused.getBoundingClientRect(), W = window.innerWidth;
    var all = sc.querySelectorAll('.f'), best = null, bestScore = Infinity;
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      if (el === focused || !visible(el) || el.classList.contains('tab')) continue; // the menu is entered on purpose only
      var r = el.getBoundingClientRect(), score;
      if (dir === 'left' || dir === 'right') {
        var overlap = Math.min(c.bottom, r.bottom) - Math.max(c.top, r.top);
        if (overlap < 0.3 * Math.min(c.height, r.height)) continue;
        if (dir === 'right' ? r.left < c.right - 2 : r.right > c.left + 2) continue;
        score = dir === 'right' ? r.left - c.right : c.left - r.right;
      } else {
        if (dir === 'down' ? r.top < c.bottom - 2 : r.bottom > c.top + 2) continue;
        if (r.right <= 0 || r.left >= W) continue;
        var dy = dir === 'down' ? r.top - c.bottom : c.top - r.bottom;
        var dx = Math.max(0, Math.max(r.left - c.right, c.left - r.right));
        var mid = Math.abs((r.left + r.right) / 2 - (c.left + c.right) / 2);
        score = dy * 4 + dx * 2 + mid * 0.05;
      }
      if (score < bestScore) { bestScore = score; best = el; }
    }
    if (best) return focus(best);
    if (dir === 'left' && focused._left) return focused._left();
    // Nothing further left on a page: open the menu, like Back does.
    if (dir === 'left' && layers.length === 1) focus(document.querySelector('.tab.active') || document.querySelector('.tab'));
  }
  function pushLayer(el) {
    el.classList.remove('hidden');
    layers.push({ el: el, last: null });
    $('app').classList.remove('navopen');
    if (focused) focused.classList.remove('focus');
    focused = null;
  }
  function popLayer() {
    if (layers.length < 2) return;
    var top = layers.pop();
    top.el.classList.add('hidden');
    if (top.onClose) top.onClose();
    if (layers.length === 1 && pageDirty) { pageDirty = false; var keepTab = state.tab; setTimeout(function () { if (layers.length === 1 && state.tab === keepTab) show(keepTab); }, 0); }
    if (focused) focused.classList.remove('focus');
    focused = null;
    var l = scope().last;
    if (l && document.body.contains(l) && visible(l)) focus(l); else focusFirst();
    if (!focused) $('app').classList.remove('navopen');
  }

  var toastTimer;
  function toast(msg) {
    var t = $('toast'); t.textContent = msg; t.classList.remove('hidden');
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.classList.add('hidden'); }, 4000);
  }

  // ---------- cards and rows ----------
  function cardEl(it, cls) {
    var d = document.createElement('div');
    d.className = 'card f' + (cls ? ' ' + cls : '');
    d._item = it;
    var img = landscape(it);
    d.innerHTML = (img ? '<img loading="lazy" alt="" src="' + esc(img) + '">' : '') +
      '<div class="t">' + esc(it.name) + '</div>' +
      (it.progress ? '<div class="prog"><i style="width:' + Math.round(it.progress * 100) + '%"></i></div>' : '');
    var im = d.querySelector('img');
    if (im) im.onerror = function () {
      // Some titles have no wide artwork: fall back to the poster, then to the title alone.
      if (it.poster && im.src !== it.poster) { im.src = it.poster; im.style.objectPosition = 'center 20%'; } else im.style.display = 'none';
    };
    return d;
  }
  // A row of cards. On the Home, Shows and Movies pages (ctx set) the row slides into place when focused.
  function rowEl(title, loader, more) {
    var row = document.createElement('div');
    row.className = 'row';
    row.innerHTML = '<h2>' + esc(title) + '</h2><div class="track"><div class="card skel"></div><div class="card skel"></div><div class="card skel"></div><div class="card skel"></div><div class="card skel"></div></div>';
    row._load = function () {
      if (row._started) return; row._started = true;
      Promise.resolve().then(loader).then(function (items) {
        var track = row.querySelector('.track');
        track.innerHTML = '';
        if (!items || !items.length) { row.classList.add('hidden'); if (row._ctx) row._ctx.relayout(); return; }
        items.forEach(function (it) { track.appendChild(cardEl(it)); });
        if (more && items.length >= 5) {
          var all = document.createElement('div'); all.className = 'card more f';
          all.innerHTML = '<div>See all<br><span>›</span></div>';
          all._act = function () { openCategory(title, more); };
          track.appendChild(all);
        }
        if (row._ctx) Array.prototype.forEach.call(track.children, function (c) { c._noScroll = true; c._onFocus = function () { row._ctx.focusCard(row, c); }; });
      }, function () { row.classList.add('hidden'); if (row._ctx) row._ctx.relayout(); });
    };
    return row;
  }
  function catRow(title, baseUrl, type, id, extra) {
    return rowEl(title, function () { return catalog(baseUrl, type, id, extra); }, pager(baseUrl, type, id, extra));
  }
  // One category on its own page, loading more as you move down.
  function openCategory(title, more) {
    var el = $('category'), skip = 0, busy = false, done = false, seen = {};
    el.innerHTML = '<div class="body"><div class="page-title">' + esc(title) + '</div><div class="grid"></div><div class="sub" id="cat-st">Loading…</div></div>';
    var grid = el.querySelector('.grid'), st = el.querySelector('#cat-st');
    pushLayer(el);
    function near() { if (Array.prototype.indexOf.call(grid.children, focused) >= grid.children.length - 10) load(); }
    function load() {
      if (busy || done) return; busy = true;
      Promise.resolve(more(skip)).then(function (items) {
        busy = false; items = items || [];
        var added = 0;
        items.forEach(function (it) {
          if (seen[it.id]) return; seen[it.id] = 1; added++;
          var c = cardEl(it); c._onFocus = near; grid.appendChild(c);
        });
        skip += items.length;
        if (!added) done = true;
        st.textContent = grid.children.length ? '' : 'Nothing here.';
        if (scope().el === el && !focused) focusFirst(el);
      }, function () { busy = false; done = true; st.textContent = grid.children.length ? '' : 'Could not load this category.'; });
    }
    load();
  }

  // ---------- billboard pages (Home, Shows, Movies) ----------
  // The top of the screen shows the featured title with Play / More Info. Moving down into the rows,
  // the top shows the focused title instead, and the focused row slides up under it.
  var ROW_H = 14.2, CARD_W = 18.8; // rem, must match .row and .card in styles.css
  function heroImg(it) { return it.id && it.id.indexOf('tt') === 0 ? IMG + 'background/medium/' + it.id + '/img' : (it.background || it.poster || ''); }
  function browsePage(main, featured, rows) {
    main.innerHTML = '';
    main.classList.remove('browse');
    var bb = document.createElement('div'); bb.className = 'bb';
    bb.innerHTML = '<img class="bb-img out" alt=""><div class="bb-info"><img class="bb-logo hidden" alt=""><h1 class="bb-name"></h1>' +
      '<div class="bb-meta"></div><p class="desc"></p><div class="btns"><div class="btn primary f" data-act="play"><span class="ic">▶</span>Play</div>' +
      '<div class="btn f" data-act="info"><span class="ic">ⓘ</span>More Info</div></div></div>';
    var list = document.createElement('div'); list.className = 'rows';
    main.appendChild(bb); main.appendChild(list);
    var img = bb.querySelector('.bb-img'), logo = bb.querySelector('.bb-logo'), name = bb.querySelector('.bb-name');
    var shown = null, timer = null, feat = null;
    img.onload = function () { img.classList.remove('out'); };
    img.onerror = function () { img.classList.add('out'); };
    // The title text shows until the logo has loaded, so a slow logo never sits over the wrong title.
    logo.onerror = function () { logo.classList.add('hidden'); name.classList.remove('hidden'); };
    logo.onload = function () { if (logo.getAttribute('src')) { logo.classList.remove('hidden'); name.classList.add('hidden'); } };
    function show(it) {
      if (!it || shown === it.id) return; shown = it.id;
      var src = heroImg(it);
      if (img.getAttribute('src') !== src) { img.classList.add('out'); if (src) img.src = src; }
      var tt = it.id.indexOf('tt') === 0, lg = tt ? IMG + 'logo/medium/' + it.id + '/img' : it.logo;
      name.textContent = it.name || ''; name.classList.remove('hidden'); logo.classList.add('hidden');
      if (lg) logo.src = lg; else logo.removeAttribute('src');
      bb.querySelector('.bb-meta').innerHTML = metaLine(it);
      bb.querySelector('.desc').textContent = it.description || '';
    }
    var btns = bb.querySelectorAll('.btn');
    Array.prototype.forEach.call(btns, function (b) {
      b._noScroll = true;
      b._onFocus = function () {
        clearTimeout(timer); main.classList.remove('browse'); list.style.transform = ''; show(feat);
        rows.forEach(function (r) { r.classList.remove('past'); });
      };
    });
    btns[0]._act = function () { if (feat) openDetail(feat, true); };
    btns[1]._act = function () { if (feat) openDetail(feat); };
    var visibleRows = function () { return rows.filter(function (r) { return !r.classList.contains('hidden'); }); };
    var ctx = {
      focusCard: function (row, card) {
        var vr = visibleRows(), i = vr.indexOf(row), idx = Array.prototype.indexOf.call(row.querySelector('.track').children, card);
        main.classList.add('browse');
        vr.forEach(function (r, k) { r.classList.toggle('past', k < i); }); // rows above slide away under the billboard
        // Hero layout puts the rows at 39rem; browsing puts the focused row at 27rem.
        list.style.transform = 'translateY(' + (-12 - i * ROW_H) + 'rem)';
        row.querySelector('.track').style.transform = 'translateX(' + (-Math.max(0, idx) * CARD_W) + 'rem)';
        for (var k = i; k < Math.min(vr.length, i + 4); k++) vr[k]._load();
        clearTimeout(timer);
        if (card._item) timer = setTimeout(function () { show(card._item); }, 220); // not on every key press while scrolling fast
      },
      relayout: function () { if (focused && focused._onFocus && list.contains(focused)) focused._onFocus(); }
    };
    rows.forEach(function (r, i) {
      r._ctx = ctx; list.appendChild(r);
      if (i < 3) r._load();
    });
    Promise.resolve(featured).then(function (items) {
      feat = items && items.length ? items[Math.floor(Math.random() * Math.min(6, items.length))] : null;
      if (!feat) return;
      if (!main.classList.contains('browse')) show(feat);
      if (layers.length === 1 && main.contains(bb) && (!focused || focused.classList.contains("tab"))) focus(btns[0]);
    }, function () {
      bb.querySelector('.bb-info').innerHTML = '<div class="empty" style="margin:4rem 0">Could not reach Stremio. Check the internet connection.</div>';
    });
    return ctx;
  }
  function metaLine(it) {
    var parts = [];
    if (it.imdbRating) parts.push('<span class="rate">★ ' + esc(it.imdbRating) + '</span>');
    if (it.releaseInfo) parts.push('<span>' + esc(it.releaseInfo) + '</span>');
    if (it.runtime) parts.push('<span>' + esc(it.runtime) + '</span>');
    if (it.type) parts.push('<span>' + (catOf(it) === 'anime' ? (it.type === 'movie' ? 'Anime movie' : 'Anime') : it.type === 'series' ? 'Series' : it.type === 'movie' ? 'Movie' : esc(it.type)) + '</span>');
    if (it.genres && it.genres.length) parts.push('<span>' + esc(it.genres.slice(0, 3).join(' · ')) + '</span>');
    return '<div class="meta-line">' + parts.join('') + '</div>';
  }
  function genreRows(type, label) {
    return GENRES.map(function (g) {
      return catRow(g + ' ' + label, CINEMETA, type, 'top', 'genre=' + encodeURIComponent(g));
    });
  }
  function addonRows() {
    var rows = [];
    usableAddons().forEach(function (a) {
      if (base(a) === CINEMETA) return;
      (a.manifest.catalogs || []).forEach(function (c) {
        var required = (c.extra || []).some(function (e) { return e.isRequired; }) || (c.extraRequired && c.extraRequired.length);
        if (required || rows.length >= 8 || (c.type !== 'movie' && c.type !== 'series')) return;
        rows.push(catRow((c.name || a.manifest.name) + (c.name ? ' · ' + a.manifest.name : ''), base(a), c.type, c.id));
      });
    });
    return rows;
  }
  function renderHome(main) {
    var top = catalog(CINEMETA, 'movie', 'top');
    var topSeries = catalog(CINEMETA, 'series', 'top');
    var rows = [];
    var cw = continueWatching(), ml = myList();
    if (cw.length) rows.push(rowEl('Continue Watching', function () { return cw; }, listPager(cw)));
    rows.push(rowEl('Popular Movies', function () { return top; }, pager(CINEMETA, 'movie', 'top')));
    rows.push(rowEl('Popular Shows', function () { return topSeries; }, pager(CINEMETA, 'series', 'top')));
    rows.push(catRow('Trending Anime', KITSU, 'anime', 'kitsu-anime-trending'));
    if (ml.length) rows.push(rowEl('My List', function () { return ml.slice(0, ROW_LIMIT); }, listPager(ml)));
    rows = rows.concat(addonRows());
    rows.push(catRow('Top Rated Movies', CINEMETA, 'movie', 'imdbRating'));
    rows.push(catRow('Top Rated Shows', CINEMETA, 'series', 'imdbRating'));
    rows.push(catRow('Action Movies', CINEMETA, 'movie', 'top', 'genre=Action'));
    rows.push(catRow('Comedy Shows', CINEMETA, 'series', 'top', 'genre=Comedy'));
    rows.push(catRow('Sci-Fi Movies', CINEMETA, 'movie', 'top', 'genre=Sci-Fi'));
    rows.push(catRow('Drama Shows', CINEMETA, 'series', 'top', 'genre=Drama'));
    // Featured: a popular movie or show, alternating.
    browsePage(main, Math.random() < 0.5 ? top : topSeries, rows);
  }
  function renderType(main, type, label) {
    var pop = catalog(CINEMETA, type, 'top');
    var rows = [rowEl('Popular ' + label, function () { return pop; }, pager(CINEMETA, type, 'top')),
      catRow('Top Rated ' + label, CINEMETA, type, 'imdbRating')].concat(genreRows(type, label));
    browsePage(main, pop, rows);
  }
  function renderAnime(main) {
    var trending = catalog(KITSU, 'anime', 'kitsu-anime-trending');
    // Kitsu has no movie-only list: collect the movies among the most popular titles.
    var movies = function () {
      return Promise.all([0, 20, 40, 60, 80].map(function (skip) {
        return catalogAll(KITSU, 'anime', 'kitsu-anime-popular', skip ? 'skip=' + skip : '').catch(function () { return []; });
      })).then(function (r) { return [].concat.apply([], r).filter(function (x) { return x.type === 'movie'; }); });
    };
    var rows = [rowEl('Trending Anime', function () { return trending; }, null),
      catRow('Top Airing', KITSU, 'anime', 'kitsu-anime-airing'),
      catRow('Most Popular Anime', KITSU, 'anime', 'kitsu-anime-popular'),
      rowEl('Anime Movies', movies, null),
      catRow('Highest Rated Anime', KITSU, 'anime', 'kitsu-anime-rating')].concat(ANIME_GENRES.map(function (g) {
        return catRow(g + ' Anime', KITSU, 'anime', 'kitsu-anime-popular', 'genre=' + encodeURIComponent(g));
      }));
    browsePage(main, trending, rows);
  }
  // My List in three rows: Movies, Shows, Anime.
  function renderMyList(main) {
    var items = myList();
    if (!items.length) {
      var t = document.createElement('div'); t.className = 'page-title'; t.textContent = 'My List'; main.appendChild(t);
      var e = document.createElement('div'); e.className = 'empty';
      e.textContent = 'Nothing here yet. Open a movie, show or anime and press "My List" to add it.';
      main.appendChild(e); return;
    }
    var rows = [['movie', 'Movies'], ['series', 'Shows'], ['anime', 'Anime']].map(function (c) {
      var list = items.filter(function (x) { return catOf(x) === c[0]; });
      return list.length ? rowEl(c[1] + ' (' + list.length + ')', function () { return list.slice(0, ROW_LIMIT); }, listPager(list)) : null;
    }).filter(Boolean);
    browsePage(main, Promise.resolve(items), rows);
  }

  var KEYS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  function keyboardEl(extra, onKey) {
    var kb = document.createElement('div'); kb.className = 'kb';
    (KEYS + (extra || '')).split('').forEach(function (ch) {
      var k = document.createElement('div'); k.className = 'key f'; k.textContent = ch;
      k._act = function () { onKey(ch); }; kb.appendChild(k);
    });
    [['Space', ' '], ['Delete', 'DEL'], ['Clear', 'CLR']].forEach(function (p) {
      var k = document.createElement('div'); k.className = 'key w f'; k.textContent = p[0];
      k._act = function () { onKey(p[1]); }; kb.appendChild(k);
    });
    return kb;
  }
  function applyKey(text, ch) { return ch === 'DEL' ? text.slice(0, -1) : ch === 'CLR' ? '' : text + ch; }

  var typed = null; // set while a text field accepts typing from a physical keyboard
  function renderSearch(main) {
    var q = '', timer, seq = 0;
    var wrap = document.createElement('div'); wrap.className = 'search';
    wrap.innerHTML = '<div class="left"><input class="field f" id="q-in" type="text" placeholder="Search movies and shows" autocomplete="off" spellcheck="false">' +
      '<div class="sub">Press OK on the box above to use the TV keyboard. If that keyboard shows a microphone, you can say the title.</div></div><div class="right"><div class="grid"></div></div>';
    var field = wrap.querySelector('.field'), grid = wrap.querySelector('.grid');
    field._act = function () { field.focus(); };
    field.addEventListener('input', function () { q = field.value; clearTimeout(timer); timer = setTimeout(run, 600); });
    function run() {
      var mine = ++seq;
      if (q.trim().length < 2) { grid.innerHTML = '<div class="empty">Type at least two letters.</div>'; return; }
      var ext = 'search=' + encodeURIComponent(q.trim());
      Promise.all([catalog(CINEMETA, 'movie', 'top', ext).catch(function () { return []; }),
        catalog(CINEMETA, 'series', 'top', ext).catch(function () { return []; })]).then(function (r) {
        if (mine !== seq) return;
        var items = [], a = r[0], b = r[1];
        for (var i = 0; i < Math.max(a.length, b.length); i++) { if (a[i]) items.push(a[i]); if (b[i]) items.push(b[i]); }
        grid.innerHTML = items.length ? '' : '<div class="empty">Nothing found.</div>';
        items.slice(0, 30).forEach(function (it) { grid.appendChild(cardEl(it)); });
      });
    }
    function onKey(ch) {
      q = applyKey(q, ch); field.value = q;
      clearTimeout(timer); timer = setTimeout(run, 500);
    }
    wrap.querySelector('.left').appendChild(keyboardEl('', onKey));
    typed = onKey;
    main.appendChild(wrap); run();
  }

  function diagnostics() {
    var v = document.createElement('video');
    function can(t) { return v.canPlayType(t) || 'no'; }
    var m = (navigator.userAgent.match(/Chrom(e|ium)\/([\d.]+)/) || [])[2] || 'unknown';
    return ['Screen: ' + window.innerWidth + ' x ' + window.innerHeight + ' @' + (window.devicePixelRatio || 1) + 'x',
      'Browser engine: Chromium ' + m,
      'WebAssembly: ' + (typeof WebAssembly === 'object' ? 'yes' : 'no') + '   Media Source: ' + (window.MediaSource ? 'yes' : 'no'),
      'Device memory: ' + (navigator.deviceMemory || 'unknown') + ' GB',
      'MP4 H.264+AAC: ' + can('video/mp4; codecs="avc1.640028, mp4a.40.2"'),
      'MP4 HEVC: ' + can('video/mp4; codecs="hvc1.1.6.L120.90"'),
      'MKV: ' + can('video/x-matroska; codecs="avc1.640028"') + '   WebM VP9: ' + can('video/webm; codecs="vp9"'),
      'AC-3: ' + can('audio/mp4; codecs="ac-3"') + '   E-AC-3: ' + can('audio/mp4; codecs="ec-3"')].join('\n');
  }
  function renderSettings(main) {
    var s = document.createElement('div'); s.className = 'set';
    var addons = usableAddons().map(function (a) { return a.manifest.name; }).join(', ') || 'none loaded';
    s.innerHTML = '<h2>Account</h2><p>' + (state.auth ? 'Signed in' + (state.user ? ' as ' + esc(state.user) : '') + '.' : 'Not signed in. Sign in to load your addons, library and Continue Watching.') + '</p>' +
      '<div class="btns">' + (state.auth ? '<div class="btn f" id="s-out">Sign out</div><div class="btn f" id="s-sync">Refresh addons</div>' : '<div class="btn primary f" id="s-in">Sign in with a code</div>') + '</div>' +
      '<h2>Addons</h2><p>' + esc(addons) + '</p>' +
      '<h2>Streaming server (for torrent streams)</h2><p>' + (state.server ? esc(state.server) : 'Not set. Direct and debrid streams work without it. Torrent streams need a Stremio streaming server on your home network, for example http://192.168.1.20:11470') + '</p>' +
      '<div class="btns"><div class="btn f" id="s-srv">Set server address</div>' + (state.server ? '<div class="btn f" id="s-test">Test server</div>' : '') + '</div>' +
      '<h2>Device</h2><pre>' + esc(diagnostics()) + '</pre>';
    main.appendChild(s);
    function on(id, fn) { var b = s.querySelector('#' + id); if (b) b._act = fn; }
    on('s-in', startLogin);
    on('s-out', function () {
      state.auth = null; state.user = null; state.library = []; store.del('auth'); store.del('user');
      loadAddons().catch(function () { }).then(function () { show('settings'); });
    });
    on('s-sync', function () {
      Promise.all([loadAddons(), loadLibrary()]).then(function () { toast('Addons and library refreshed'); show('settings'); }, function (e) { toast('Refresh failed: ' + e.message); });
    });
    on('s-srv', function () {
      textEntry('Streaming server address', state.server || 'HTTP://', '.:/-', function (v) {
        v = v.trim().toLowerCase().replace(/\/+$/, '');
        state.server = v === 'http://' ? '' : v; store.set('server', state.server); show('settings');
      });
    });
    on('s-test', function () {
      getJSON(state.server + '/settings', null, 6000).then(function () { toast('Streaming server is reachable'); }, function (e) { toast('Could not reach the server: ' + e.message); });
    });
  }

  function show(tab) {
    state.tab = tab; typed = null;
    var main = $('main'); main.innerHTML = ''; main.scrollTop = 0; main.classList.remove('browse'); mainLast = null;
    var tabs = document.querySelectorAll('.tab'), cur = null;
    for (var i = 0; i < tabs.length; i++) {
      var on = tabs[i].getAttribute('data-tab') === tab;
      tabs[i].classList.toggle('active', on); if (on) cur = tabs[i];
    }
    $('who').textContent = state.auth ? (state.user || 'Signed in') : 'Guest';
    if (tab === 'home') renderHome(main);
    else if (tab === 'movies') renderType(main, 'movie', 'Movies');
    else if (tab === 'series') renderType(main, 'series', 'Shows');
    else if (tab === 'anime') renderAnime(main);
    else if (tab === 'mylist') renderMyList(main);
    else if (tab === 'search') renderSearch(main);
    else renderSettings(main);
    if (layers.length === 1) {
      focus(cur);
      // Pages without a billboard: go straight into the page (the billboard pages do it once loaded).
      if (tab === 'settings' || tab === 'search' || (tab === 'mylist' && !myList().length)) focusFirst(main);
    }
  }

  // ---------- text entry and sign-in ----------
  function textEntry(title, initial, extraKeys, done) {
    var el = $('entry'), text = initial || '';
    el.innerHTML = '<div class="box"><h3>' + esc(title) + '</h3><div class="field"></div><div class="kbslot"></div><div class="btns" style="margin-top:1rem"><div class="btn primary f" id="e-ok">Save</div><div class="btn f" id="e-no">Cancel</div></div></div>';
    var field = el.querySelector('.field');
    function onKey(ch) { text = applyKey(text, ch); field.textContent = text; }
    field.textContent = text;
    el.querySelector('.kbslot').appendChild(keyboardEl(extraKeys, onKey));
    el.querySelector('#e-ok')._act = function () { popLayer(); done(text); };
    el.querySelector('#e-no')._act = popLayer;
    var prevTyped = typed; typed = onKey;
    pushLayer(el); scope().onClose = function () { typed = prevTyped; };
    focusFirst();
  }
  function startLogin() {
    var el = $('login'), poll, alive = true;
    el.innerHTML = '<div class="box"><h3>Sign in to Stremio</h3><div class="sub">Getting a code…</div><div class="btns"><div class="btn f" id="l-no">Cancel</div></div></div>';
    el.querySelector('#l-no')._act = popLayer;
    pushLayer(el); scope().onClose = function () { alive = false; clearInterval(poll); };
    focusFirst();
    linkJSON('create?type=Create', 'POST').then(function (j) {
      if (!alive) return;
      var r = j.result || j;
      el.querySelector('.sub').innerHTML = 'On your phone or computer, open <b>' + esc(r.link) + '</b><br>and sign in with your Stremio account. This screen updates by itself.<div class="code">' + esc(r.code) + '</div>';
      var tries = 0;
      poll = setInterval(function () {
        if (++tries > 100) { clearInterval(poll); el.querySelector('.sub').textContent = 'The code expired. Go back and try again.'; return; }
        linkJSON('read?type=Read&code=' + encodeURIComponent(r.code), 'GET').then(function (x) {
          var key = x.result && x.result.authKey;
          if (!key || !alive) return;
          clearInterval(poll);
          state.auth = key; store.set('auth', key);
          api('getUser', { type: 'GetUser', authKey: key }).then(function (u) { state.user = u && u.email; store.set('user', state.user); }, function () { })
            .then(function () { return Promise.all([loadAddons(), loadLibrary()]); })
            .then(function () { popLayer(); toast('Signed in'); show('home'); },
              function (e) { popLayer(); toast('Signed in, but loading addons failed: ' + e.message); show('home'); });
        }, function () { });
      }, 3000);
    }, function (e) { if (alive) el.querySelector('.sub').textContent = 'Could not get a sign-in code: ' + e.message; });
  }

  // ---------- detail ----------
  function fetchMeta(type, id) {
    var list = usableAddons().filter(function (a) { return supports(a, 'meta', type, id); });
    if (id.indexOf('tt') === 0 && !list.some(function (a) { return base(a) === CINEMETA; })) list.unshift({ transportUrl: CINEMETA + '/manifest.json' });
    if (/^kitsu:/.test(id) && !list.some(function (a) { return base(a) === KITSU; })) list.unshift({ transportUrl: KITSU + '/manifest.json' });
    var i = 0;
    function next() {
      if (i >= list.length) return Promise.reject(new Error('No addon has details for this title'));
      return getJSON(base(list[i++]) + '/meta/' + type + '/' + encodeURIComponent(id) + '.json').then(function (j) {
        if (!j.meta) throw new Error('empty'); return j.meta;
      }).catch(next);
    }
    return next();
  }
  function openDetail(it, autoplay) {
    var el = $('detail');
    el.innerHTML = '<div class="body"><div class="info"><h1 class="bb-name">' + esc(it.name) + '</h1><p class="desc">Loading…</p></div></div>';
    pushLayer(el);
    fetchMeta(it.type, it.id).then(function (m) {
      if (scope().el !== el) return;
      renderDetail(el, m, autoplay);
    }, function (e) {
      if (scope().el !== el) return;
      el.querySelector('.desc').textContent = 'Could not load details: ' + e.message;
    });
  }
  // Title page: backdrop, logo, details and buttons; for a series, seasons on the left and episodes on the right.
  function renderDetail(el, m, autoplay) {
    var isTT = m.id.indexOf('tt') === 0;
    var bg = isTT ? IMG + 'background/medium/' + m.id + '/img' : (m.background || m.poster || '');
    var videos = (m.videos || []).filter(function (v) { return v.season != null && v.episode != null; })
      .sort(function (a, b) { return a.season - b.season || a.episode - b.episode; });
    var isSeries = videos.length > 0;
    var cast = m.cast && m.cast.length ? '<p class="cast"><b>Cast:</b> ' + esc(m.cast.slice(0, 4).join(', ')) + '</p>' : '';
    el.innerHTML = (bg ? '<img class="bg" alt="" src="' + esc(bg) + '">' : '') + '<div class="shade"></div><div class="body"><div class="info">' +
      (m.logo || isTT ? '<img class="bb-logo" alt="" src="' + esc(isTT ? IMG + 'logo/medium/' + m.id + '/img' : m.logo) + '">' : '') +
      '<h1 class="bb-name' + (m.logo || isTT ? ' hidden' : '') + '">' + esc(m.name) + '</h1>' + metaLine(m) +
      '<p class="desc">' + esc(m.description || '') + '</p>' + cast +
      '<div class="btns"><div class="btn primary f" id="d-play"></div>' +
      (isSeries ? '<div class="btn f" id="d-eps"><span class="ic">☰</span>Episodes</div>' : '') +
      '<div class="btn f" id="d-src"><span class="ic">⇅</span>Streams</div><div class="btn f" id="d-mylist"></div>' +
      (continueWatching().some(function (c) { return c.id === m.id; }) ? '<div class="btn f" id="d-cw"><span class="ic">✕</span>Remove from Continue Watching</div>' : '') + '</div></div>' +
      (isSeries ? '<div class="eps-wrap"><div class="seasons"><h3>Seasons</h3></div><div class="eplist"><h3>Episodes</h3><div id="d-list"></div></div></div>' : '') + '</div>';
    var logo = el.querySelector('.bb-logo');
    if (logo) logo.onerror = function () { logo.classList.add('hidden'); el.querySelector('.bb-name').classList.remove('hidden'); };
    var bgi = el.querySelector('.bg'); if (bgi) bgi.onerror = function () { bgi.style.display = 'none'; };
    var playBtn = el.querySelector('#d-play');

    // What Play starts: the episode being watched, or the next one if it was finished.
    function target() {
      if (!isSeries) return null;
      var p = state.progress[m.id], vid = p && p.videoId;
      if (!vid) { var lib = state.library.filter(function (l) { return l._id === m.id; })[0]; vid = lib && lib.state && lib.state.video_id; }
      var v = videos.filter(function (x) { return x.id === vid; })[0];
      if (v && watchedPct(v.id) >= 0.95) v = nextVideo(m, v) || v;
      return v || videos.filter(function (x) { return x.season > 0; })[0] || videos[0];
    }
    function drawPlay() {
      var v = target(), started = v ? watchedPct(v.id) > 0.02 && watchedPct(v.id) < 0.95 : startAt(m, m.id) > 0;
      playBtn.innerHTML = '<span class="ic">▶</span>' + (started ? 'Resume' : 'Play') + (v ? ' S' + v.season + ':E' + v.episode : '');
    }
    drawPlay();
    playBtn._act = function () { quickPlay(m, target()); };
    el.querySelector('#d-src')._act = function () { openStreams(m, target()); };
    var listBtn = el.querySelector('#d-mylist');
    function drawList() { listBtn.innerHTML = inMyList(m.id) ? '<span class="ic">✓</span>In My List' : '<span class="ic">＋</span>My List'; }
    drawList();
    listBtn._act = function () { toggleMyList(m); drawList(); };
    var cwBtn = el.querySelector('#d-cw');
    if (cwBtn) cwBtn._act = function () { removeFromContinue(m.id); focus(playBtn); cwBtn.parentNode.removeChild(cwBtn); };

    detailRefresh = null;
    if (isSeries) {
      var seasons = [];
      videos.forEach(function (v) { if (seasons.indexOf(v.season) < 0) seasons.push(v.season); });
      seasons.sort(function (a, b) { return (a === 0) - (b === 0) || a - b; });
      var current = target().season;
      var sBox = el.querySelector('.seasons'), list = el.querySelector('#d-list');
      var sEls = seasons.map(function (s) {
        var c = document.createElement('div'); c.className = 'season f' + (s === current ? ' on' : '');
        c.textContent = s === 0 ? 'Specials' : 'Season ' + s;
        // Moving through the seasons shows their episodes; OK goes into the list.
        c._onFocus = function () { if (current !== s) { current = s; drawEps(); } };
        c._act = function () { focusFirst(list); };
        sBox.appendChild(c);
        return c;
      });
      var drawEps = function (keepId) {
        sEls.forEach(function (c, i) { c.classList.toggle('on', seasons[i] === current); });
        list.innerHTML = '';
        var L = layers.filter(function (l) { return l.el === el; })[0];
        videos.filter(function (v) { return v.season === current; }).forEach(function (v) {
          var p = watchedPct(v.id), c = document.createElement('div'); c.className = 'epi f';
          c.innerHTML = '<div class="th">' + (v.thumbnail ? '<img loading="lazy" alt="" src="' + esc(v.thumbnail) + '">' : '') +
            '<div class="num">' + v.episode + '</div>' + (p > 0.02 ? '<div class="prog"><i style="width:' + Math.round(p * 100) + '%"></i></div>' : '') + '</div>' +
            '<div class="tx"><div class="et">' + esc(v.name || v.title || 'Episode ' + v.episode) +
            (v.released ? '<small>' + esc(String(v.released).slice(0, 10)) + '</small>' : '') + '</div>' +
            '<div class="eo">' + esc(v.overview || v.description || '') + '</div>' + (p >= 0.95 ? '<div class="done">✓ Watched</div>' : '') + '</div>';
          c._v = v;
          var im = c.querySelector('img'); if (im) im.onerror = function () { im.style.visibility = 'hidden'; };
          c._act = function () { openStreams(m, v); };
          c._left = function () { focus(sBox.querySelector('.season.on') || sEls[0]); };
          list.appendChild(c);
          if (keepId === v.id && L) { L.last = c; if (scope() === L) focus(c); }
        });
      };
      // After watching: redraw progress, keep the focused episode.
      detailRefresh = function () {
        var L = layers.filter(function (l) { return l.el === el; })[0];
        drawPlay(); drawEps(L && L.last && L.last._v ? L.last._v.id : null);
      };
      drawEps();
      el.querySelector('#d-eps')._act = function () {
        var t = target(); if (current !== t.season) { current = t.season; drawEps(); }
        var all = list.querySelectorAll('.epi');
        for (var i = 0; i < all.length; i++) if (all[i]._v.id === t.id) return focus(all[i]);
        focusFirst(list);
      };
    } else {
      detailRefresh = function () { drawPlay(); };
    }
    focus(playBtn);
    if (autoplay) playBtn._act();
  }

  // ---------- playing without the stream list ----------
  // Play uses the same addon and kind of stream as last time for this title (same torrent for the same
  // episode, otherwise the same release group or resolution). With nothing remembered, the list opens.
  function rememberSrc(meta, videoId, s, addonUrl) {
    if (!s || !addonUrl) return;
    state.src[meta.id] = { addon: addonUrl, videoId: videoId, hash: s.infoHash || '', idx: typeof s.fileIdx === 'number' ? s.fileIdx : null,
      url: s.url || '', group: (s.behaviorHints && s.behaviorHints.bingeGroup) || '', res: resOf(s), ts: Date.now() };
    prune(state.src, 200); store.set('src', state.src);
  }
  function isLastUsed(meta, videoId, s) {
    var r = state.src[meta.id];
    return !!r && r.videoId === videoId && ((r.hash && s.infoHash === r.hash && (r.idx == null || s.fileIdx == null || s.fileIdx === r.idx)) || (r.url && s.url === r.url));
  }
  function pickLike(list, r, same) {
    function f(fn) { return list.filter(fn)[0]; }
    return (same && r.hash && f(function (s) { return s.infoHash === r.hash && (r.idx == null || s.fileIdx == null || s.fileIdx === r.idx); })) ||
      (same && r.url && f(function (s) { return s.url === r.url; })) ||
      (r.group && f(function (s) { return s.behaviorHints && s.behaviorHints.bingeGroup === r.group; })) ||
      f(function (s) { return resOf(s) === r.res; }) || null;
  }
  function quickPlay(meta, v) {
    var r = state.src[meta.id], a = r && usableAddons().filter(function (x) { return x.transportUrl === r.addon; })[0];
    if (!a) return openStreams(meta, v);
    var videoId = v ? v.id : meta.id;
    var find = fetchStreams(a, meta.type, videoId).then(function (streams) { return pickLike(streams.filter(streamPlayable), r, r.videoId === videoId); });
    openPlayer(find, meta, v, { addonUrl: r.addon });
  }

  // ---------- streams ----------
  function epLabel(v) { return 'S' + v.season + ' E' + v.episode + (v.name || v.title ? ' · ' + (v.name || v.title) : ''); }
  function watchedPct(videoId) { var p = state.ep[videoId]; return p && p.d > 0 ? Math.min(1, p.t / p.d) : 0; }
  function resOf(s) {
    // The addon's own label (for example "Torrentio 1080p") wins over words in the file name.
    var own = resIn((s.name || '').toLowerCase());
    return own || resIn(((s.title || '') + ' ' + (s.description || '')).toLowerCase()) || 'Other';
  }
  function resIn(t) {
    if (/2160p|\b4k\b|\buhd\b/.test(t)) return '4K';
    if (/1080p|\bfhd\b/.test(t)) return '1080p';
    if (/720p/.test(t)) return '720p';
    if (/480p|576p|360p|\bsd\b/.test(t)) return 'SD';
    return '';
  }
  function streamPlayable(s) { return !!s.url || (!!s.infoHash && !!state.server); }
  function fetchStreams(a, type, videoId) {
    return getJSON(base(a) + '/stream/' + type + '/' + encodeURIComponent(videoId) + '.json', null, 20000)
      .then(function (j) { return j.streams || []; }, function () { return []; });
  }

  // Left: what you are about to watch. Right: every stream the addons offer, with a resolution filter.
  function openStreams(meta, v) {
    var videoId = v ? v.id : meta.id, el = $('streams'), all = [], pct = watchedPct(videoId);
    var img = (v && v.thumbnail) || landscape(meta);
    el.innerHTML = '<div class="st-left">' + (img ? '<img alt="" src="' + esc(img) + '">' : '') +
      '<h2>' + esc(meta.name) + '</h2>' + (v ? '<div class="st-ep">' + esc(epLabel(v)) + '</div>' : metaLine(meta)) +
      (pct > 0.02 ? '<div class="st-prog"><div class="prog"><i style="width:' + Math.round(pct * 100) + '%"></i></div><span>' +
        (pct >= 0.95 ? 'Watched' : 'Watched ' + Math.round(pct * 100) + '%. Playback continues where you stopped.') + '</span></div>' : '') +
      '<p class="st-desc">' + esc(v ? (v.overview || v.description || '') : (meta.description || '')) + '</p></div>' +
      '<div class="st-right"><h3>Choose a stream</h3><div class="chips" id="st-chips"></div><div id="st-list"></div><div class="sub" id="st-status"></div></div>';
    var im = el.querySelector('.st-left img'); if (im) im.onerror = function () { im.style.display = 'none'; };
    var chips = el.querySelector('#st-chips'), list = el.querySelector('#st-list'), status = el.querySelector('#st-status');
    pushLayer(el);
    function draw() {
      var fs = focused && focused._s, fc = focused && focused._chip, counts = { All: all.length }, refocus = null;
      all.forEach(function (x) { counts[x.res] = (counts[x.res] || 0) + 1; });
      var want = store.get('res', 'All'), cur = counts[want] ? want : 'All';
      chips.innerHTML = ''; list.innerHTML = '';
      ['All', '4K', '1080p', '720p', 'SD', 'Other'].forEach(function (r) {
        if (!counts[r]) return;
        var c = document.createElement('div'); c.className = 'chip f' + (r === cur ? ' on' : ''); c._chip = r;
        c.textContent = r + ' (' + counts[r] + ')';
        c._act = function () { store.set('res', r); draw(); };
        chips.appendChild(c); if (fc === r) refocus = c;
      });
      all.filter(function (x) { return cur === 'All' || x.res === cur; })
        .sort(function (a, b) { return b.last - a.last || b.playable - a.playable || a.n - b.n; }).forEach(function (x) {
          var s = x.s, d = document.createElement('div'); d.className = 'stream f' + (x.playable ? '' : ' off'); d._s = s;
          var kind = s.url ? '' : s.infoHash ? (state.server ? 'Torrent · ' : 'Torrent (needs a streaming server) · ') : 'Not playable here · ';
          d.innerHTML = '<div class="a">' + esc(kind + x.a.manifest.name) + (x.res !== 'Other' ? '<b>' + x.res + '</b>' : '') + (x.last ? '<em>Last used</em>' : '') + '</div><div class="n">' +
            esc(s.name || s.title || 'Stream') + '</div><div class="d">' + esc(s.name ? (s.title || s.description || '') : (s.description || '')) + '</div>';
          d._act = function () {
            if (!s.url && !s.infoHash) return toast('This stream opens in another app or website and cannot be played here.');
            if (!s.url && !state.server) return toast('Torrent streams need a streaming server. Set its address in Settings.');
            openPlayer(s, meta, v, { stream: s, addonUrl: x.a.transportUrl });
          };
          list.appendChild(d); if (fs === s) refocus = d;
        });
      if (scope().el !== el) return;
      if (refocus) focus(refocus);
      else if (!focused || !el.contains(focused)) { if (!focusFirst(el, '.stream')) focusFirst(el); }
    }
    ensureServer();
    var addons = usableAddons().filter(function (a) { return supports(a, 'stream', meta.type, videoId); });
    if (!addons.length) {
      status.textContent = state.auth ? 'None of your addons provide streams for this title.' : 'No stream addons are installed. Sign in from Settings to load the addons from your Stremio account.';
      return;
    }
    var pending = addons.length;
    status.textContent = 'Asking ' + pending + ' addon(s)…';
    addons.forEach(function (a) {
      fetchStreams(a, meta.type, videoId).then(function (streams) {
        if (!layers.some(function (l) { return l.el === el; })) return;
        streams.slice(0, 300).forEach(function (s) { all.push({ s: s, a: a, res: resOf(s), playable: streamPlayable(s) ? 1 : 0, last: isLastUsed(meta, videoId, s) ? 1 : 0, n: all.length }); });
        pending--;
        status.textContent = pending ? 'Waiting for ' + pending + ' more addon(s)…' : (all.length ? '' : 'No streams were found for this title.');
        draw();
      });
    });
  }

  // Turns an addon's stream into an address the player can open. Torrents go through the streaming server.
  function resolveStream(s) {
    var srv = state.server.replace(/\/+$/, '');
    if (s.url) return Promise.resolve({ url: s.url });
    if (!s.infoHash || !srv) return Promise.reject(new Error('This stream cannot be played here'));
    if (typeof s.fileIdx === 'number') return Promise.resolve({ url: srv + '/' + s.infoHash + '/' + s.fileIdx, torrent: { hash: s.infoHash, idx: s.fileIdx } });
    return getJSON(srv + '/' + s.infoHash + '/create', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ torrent: { infoHash: s.infoHash }, peerSearch: { sources: ['dht:' + s.infoHash].concat(s.sources || []), min: 40, max: 200 }, guessFileIdx: {} }) }, 30000)
      .then(function (r) {
        var idx = typeof r.guessedFileIdx === 'number' ? r.guessedFileIdx : 0;
        return { url: srv + '/' + s.infoHash + '/' + idx, torrent: { hash: s.infoHash, idx: idx } };
      }, function (e) { throw new Error('The streaming server could not start this torrent: ' + e.message); });
  }

  // The streaming server can re-package a file as HLS with AAC audio, for files whose audio
  // (Dolby AC-3 / E-AC-3, DTS) the stick's player cannot output.
  function hlsUrl(mediaUrl) {
    return state.server.replace(/\/+$/, '') + '/hlsv2/' + Math.random().toString(36).slice(2) + '/master.m3u8?mediaURL=' + encodeURIComponent(mediaUrl) +
      '&videoCodecs=h264&videoCodecs=h265&videoCodecs=hevc&audioCodecs=aac&audioCodecs=mp3&maxAudioChannels=2';
  }

  // The stick's player fetches every subtitle track of the server's own playlist at once, and the
  // server rejects simultaneous subtitle requests, which stalls playback. So the app hands the player
  // its own small playlist: the video plus the one chosen audio track, and draws subtitles itself.
  function hlsMaster(mediaUrl, info, audioId) {
    var audio = ((info && info.streams) || []).filter(function (x) { return x.track === 'audio'; });
    // The player only opens http and file addresses, so the native shell saves this text as a file.
    if (!NATIVE || !info) return hlsUrl(mediaUrl);
    var b = state.server.replace(/\/+$/, '') + '/hlsv2/' + Math.random().toString(36).slice(2) + '/';
    var q = '?mediaURL=' + encodeURIComponent(mediaUrl) + '&videoCodecs=h264&videoCodecs=h265&videoCodecs=hevc&audioCodecs=aac&audioCodecs=mp3&maxAudioChannels=2';
    var a = audio[audioId] || audio[0];
    var lines = ['#EXTM3U', '#EXT-X-VERSION:7', '#EXT-X-MEDIA:TYPE=VIDEO,GROUP-ID="video",NAME="Video",AUTOSELECT=YES,DEFAULT=YES'];
    if (a) lines.push('#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="Audio",AUTOSELECT=YES,DEFAULT=YES,URI="' + b + 'audio' + a.id + '.m3u8' + q + '"');
    lines.push('#EXT-X-STREAM-INF:BANDWIDTH=164000,VIDEO="video"' + (a ? ',AUDIO="audio"' : '') + ',NAME="Main"', b + 'video0.m3u8' + q, '');
    return lines.join('\n');
  }

  // What the stick's native player handled in tests (2026-11-14): MP4 and MKV with H.264 or HEVC
  // video and AAC audio play directly, but seeking only works in MP4. Dolby audio never starts.
  // Everything else goes through the streaming server's conversion (HLS, video untouched).
  // Files with more than one audio language also go through it, so the language can be chosen.
  var AUDIO_OK = ['aac', 'mp3', 'opus', 'vorbis', 'flac'];
  var VIDEO_OK = ['h264', 'hevc', 'h265', 'vp9', 'vp8', 'av1'];
  function pickPlayable(url, retried) {
    // Without the PC server (switched off) the file is played as it is.
    if (!state.server || serverUp === false || /^file:/.test(url)) return Promise.resolve({ url: url, converted: false, info: null });
    return getJSON(state.server.replace(/\/+$/, '') + '/hlsv2/probe?mediaURL=' + encodeURIComponent(url), null, 30000).then(function (info) {
      // Only MP4 is played directly: the stick's player cannot seek inside a directly played MKV.
      var ok = /mp4|mov/.test((info.format && info.format.name) || ''), codecs = [], audio = 0;
      (info.streams || []).forEach(function (s) {
        codecs.push(s.track + ':' + s.codec);
        if (s.track === 'audio') { audio++; if (AUDIO_OK.indexOf(s.codec) < 0) ok = false; }
        if (s.track === 'video' && VIDEO_OK.indexOf(s.codec) < 0) ok = false;
      });
      if (audio > 1) ok = false;
      if (!NATIVE) ok = true; // a desktop browser plays the file itself
      report('STREAMIO_PROBE ' + ((info.format && info.format.name) || '?') + ' ' + codecs.join(',') + ' -> ' + (ok ? 'direct' : 'converted'));
      return { url: url, converted: !ok, info: info };
    }, function (e) {
      report('STREAMIO_PROBE failed: ' + e.message);
      // A torrent with few peers can take longer than one try to deliver the file's header.
      if (!retried && /\/[0-9a-f]{40}\/\d+$/i.test(url) && pl.on) {
        if (pl.loading) setStatus('Waiting for the torrent to start downloading…', 2);
        return pickPlayable(url, true);
      }
      return { url: url, converted: false, info: null };
    });
  }

  // ---------- player ----------
  // The same controller drives two players: the web <video> (desktop browser) and the stick's
  // native player, which draws the overlay itself from the model built in uiModel().
  var video = $('video'), pl = { on: false }, plSeq = 0, plTest = null, statTimer = null, idleTimer = null, detailRefresh = null;
  var subOpt = store.get('subopt', { size: 100, pos: 6 });
  var LANGS = { eng: 'English', en: 'English', tam: 'Tamil', ta: 'Tamil', hin: 'Hindi', hi: 'Hindi', tel: 'Telugu', te: 'Telugu',
    mal: 'Malayalam', ml: 'Malayalam', kan: 'Kannada', kn: 'Kannada', ben: 'Bengali', mar: 'Marathi', pan: 'Punjabi', urd: 'Urdu',
    spa: 'Spanish', es: 'Spanish', fre: 'French', fra: 'French', fr: 'French', ger: 'German', deu: 'German', de: 'German',
    ita: 'Italian', it: 'Italian', por: 'Portuguese', pt: 'Portuguese', pob: 'Portuguese (Brazil)', rus: 'Russian', ru: 'Russian',
    jpn: 'Japanese', ja: 'Japanese', kor: 'Korean', ko: 'Korean', chi: 'Chinese', zho: 'Chinese', zh: 'Chinese', ara: 'Arabic', ar: 'Arabic',
    tur: 'Turkish', dut: 'Dutch', nld: 'Dutch', pol: 'Polish', swe: 'Swedish', nor: 'Norwegian', dan: 'Danish', fin: 'Finnish',
    gre: 'Greek', ell: 'Greek', heb: 'Hebrew', ind: 'Indonesian', tha: 'Thai', vie: 'Vietnamese', cze: 'Czech', ces: 'Czech',
    hun: 'Hungarian', rum: 'Romanian', ron: 'Romanian', ukr: 'Ukrainian', bul: 'Bulgarian', hrv: 'Croatian', srp: 'Serbian', may: 'Malay', msa: 'Malay' };
  function langName(c) { c = String(c || '').toLowerCase(); return LANGS[c] || (c && c !== 'und' ? c.toUpperCase() : 'Unknown'); }
  function fmt(t) {
    if (!isFinite(t) || t < 0) t = 0;
    var h = Math.floor(t / 3600), m = Math.floor(t % 3600 / 60), s = Math.floor(t % 60);
    return (h ? h + ':' + (m < 10 ? '0' : '') : '') + m + ':' + (s < 10 ? '0' : '') + s;
  }
  function curTime() { return NATIVE ? pl.nt || 0 : video.currentTime || 0; }
  function curDur() { return NATIVE ? pl.nd || 0 : video.duration || 0; }
  function alive(seq) { return pl.on && pl.seq === seq; }
  function plMsg(t) { var m = $('pl-msg'); m.textContent = t || ''; m.classList.toggle('hidden', !t); }

  function seriesVideos(meta) {
    var now = Date.now();
    return (meta.videos || []).filter(function (x) { return x.season != null && x.episode != null && (!x.released || !(Date.parse(x.released) > now)); })
      .sort(function (a, b) { return a.season - b.season || a.episode - b.episode; });
  }
  function nextVideo(meta, v) {
    if (!v) return null;
    var list = seriesVideos(meta).filter(function (x) { return x.season > 0 || v.season === 0; });
    for (var i = 0; i < list.length - 1; i++) if (list[i].id === v.id) return list[i + 1];
    return null;
  }

  function saveProgress(force) {
    var t = curTime(), d = curDur();
    if (!pl.on || pl.done || !pl.meta || !d || !isFinite(d)) return;
    var now = Date.now(); if (!force && now - pl.lastSave < 5000) return; pl.lastSave = now;
    state.progress[pl.meta.id] = { id: pl.meta.id, type: pl.meta.type, name: pl.meta.name, poster: pl.meta.poster,
      videoId: pl.videoId, t: t, d: d, ts: now };
    state.ep[pl.videoId] = { t: t, d: d, ts: now };
    prune(state.progress, 60); prune(state.ep, 600);
    store.set('progress', state.progress); store.set('ep', state.ep);
  }
  function prune(map, max) {
    var ids = Object.keys(map); if (ids.length <= max) return;
    ids.sort(function (a, b) { return map[a].ts - map[b].ts; });
    ids.slice(0, ids.length - max).forEach(function (k) { delete map[k]; });
  }
  function startAt(meta, videoId) {
    var p = state.ep[videoId];
    if (p) return p.t > 30 && p.t / p.d < 0.95 ? p.t : 0;
    // Nothing saved on this device: use the position from the Stremio account, if it is this video.
    var lib = state.library.filter(function (l) { return l._id === meta.id; })[0], s = lib && lib.state;
    if (s && s.video_id === videoId && s.timeOffset > 30000 && s.duration > 0 && s.timeOffset / s.duration < 0.95) return s.timeOffset / 1000;
    return 0;
  }

  // Loading screen: shows the stage reached and, for torrents, how much has arrived.
  var STAGES = 4;
  function setStatus(text, stage) {
    pl.status = text || '';
    if (stage) pl.stage = stage;
    $('pl-load-text').textContent = pl.status;
    $('pl-load-bar').style.width = Math.round((pl.stage || 1) / STAGES * 100) + '%';
    $('pl-load-stats').textContent = pl.stats || '';
    drawUi();
  }
  function showLoad(on) {
    pl.loading = on;
    $('pl-load').classList.toggle('hidden', !on);
    if (!on) return;
    var bg = pl.meta.id.indexOf('tt') === 0 ? IMG + 'background/medium/' + pl.meta.id + '/img' : (pl.meta.background || pl.meta.poster || '');
    var im = $('pl-load-bg'); im.style.display = bg ? '' : 'none'; if (bg && im.getAttribute('src') !== bg) im.src = bg;
    $('pl-load-title').textContent = pl.title; $('pl-load-sub').textContent = pl.sub;
  }
  function pollStats() {
    clearInterval(statTimer);
    statTimer = setInterval(function () {
      if (!pl.on) return clearInterval(statTimer);
      if (!pl.torrent || !(pl.loading || pl.status)) { if (pl.stats) { pl.stats = ''; drawUi(); } return; }
      getJSON(state.server.replace(/\/+$/, '') + '/' + pl.torrent.hash + '/' + pl.torrent.idx + '/stats.json', null, 4000).then(function (st) {
        if (!pl.on || !st) return;
        var parts = [];
        if (st.peers != null) parts.push(st.peers + ' peers');
        if (st.downloadSpeed != null) parts.push((st.downloadSpeed / 1048576).toFixed(1) + ' MB/s');
        if (st.downloaded != null) parts.push((st.downloaded / 1048576).toFixed(0) + ' MB received');
        pl.stats = parts.join(' · ');
        $('pl-load-stats').textContent = pl.stats;
        if (!pl.loading) drawUi();
      }, function () { });
    }, 2000);
  }

  // src is an address, or an addon's stream object. v is the episode (null for a movie).
  function openPlayer(src, meta, v, o) {
    o = o || {};
    var videoId = v ? v.id : meta.id, seq = ++plSeq;
    pl = { on: true, seq: seq, meta: meta, video: v, videoId: videoId, title: meta.name, sub: v ? epLabel(v) : '',
      stream: o.stream || null, addonUrl: o.addonUrl || '', start: startAt(meta, videoId), nt: 0, nd: 0, bf: -1, panel: null, prompt: '',
      cues: [], segs: {}, subSel: null, audioSel: 0, rate: 1, delay: 0, next: nextVideo(meta, v), lastSave: 0, stage: 1, status: '', stats: '',
      hid: 'sub' + Math.random().toString(36).slice(2) };
    pl.nt = pl.start;
    plMsg(''); $('pl-pos').style.width = '0'; $('pl-buf').style.width = '0'; $('pl-time').textContent = '0:00 / 0:00';
    $('pl-cue').classList.add('hidden');
    if (scope().el !== $('player')) { pushLayer($('player')); scope().onClose = closePlayer; }
    showLoad(true);
    var finding = !!(src && typeof src.then === 'function');
    setStatus(finding ? 'Finding your stream…' : typeof src === 'string' ? 'Checking the stream…' : 'Preparing the stream…', 1);
    if (NATIVE) { post({ t: 'subopt', opt: { delay: 0, size: subOpt.size, pos: subOpt.pos } }); post({ t: 'subs', cues: [], append: false }); }
    // Torrents need the PC server, so wait for it to be found. Other streams wait at most 3 s (the
    // server is still used, when reachable, for audio conversion and built-in subtitles).
    var needServer = !!(src && typeof src === 'object' && !src.then && !src.url) || finding;
    (needServer ? ensureServer() : Promise.race([ensureServer(), new Promise(function (ok) { setTimeout(ok, 3000); })])).then(function () {
      if (!alive(seq)) return;
      if (finding) return src.then(function (s) {
        if (!alive(seq)) return;
        if (!s) throw { noStream: true };
        pl.stream = s; return resolveStream(s);
      });
      return typeof src === 'string' ? { url: src } : resolveStream(src);
    }).then(function (r) {
      if (!r) return;
      rememberSrc(meta, videoId, pl.stream, pl.addonUrl);
      if (!alive(seq)) return;
      pl.url = r.url; pl.torrent = r.torrent || null; pollStats();
      setStatus('Checking the video format…', 2);
      return pickPlayable(r.url).then(function (p) {
        if (!alive(seq)) return;
        pl.info = p.info; pl.converted = p.converted;
        // Dual-language file: start with the audio language chosen last time.
        var wantAudio = store.get('audiolang', ''), tracks = audioTracks();
        for (var i = 1; wantAudio && i < tracks.length; i++) if (langName(tracks[i].language) === wantAudio) { pl.audioSel = i; break; }
        pl.playUrl = p.converted ? hlsMaster(p.url, p.info, pl.audioSel) : p.url;
        setStatus(p.converted ? 'Starting the player (converting audio)…' : 'Starting the player…', 3);
        startPlayback();
        var want = store.get('sublang', ''), emb = embSubs().filter(function (s) { return langName(s.language) === want; })[0];
        if (want && emb) pickEmb(emb, true);
      });
    }).catch(function (e) {
      if (!alive(seq)) return;
      // The remembered source has nothing for this episode: show the list instead.
      if (e && e.noStream) { popLayer(); openStreams(meta, v); toast('Choose a stream'); return; }
      plFail(e.message);
    });
  }
  // pl.playUrl is an address, or the text of a playlist made by hlsMaster().
  function nativePlay() {
    var u = pl.playUrl, m = { t: 'play', title: pl.title, start: pl.start };
    if (u.indexOf('#EXTM3U') === 0) m.master = u; else m.url = u;
    document.body.classList.add('native-playing');
    post(m);
  }
  function startPlayback() {
    pl.started = true;
    if (NATIVE) { nativePlay(); drawUi(); return; }
    video.src = pl.playUrl; video.load();
    var p = video.play(); if (p && p.catch) p.catch(function () { });
  }
  function plFail(text) {
    pl.failed = true; pl.status = ''; showLoad(false); plMsg(text + ' Press Back.');
  }
  function closePlayer() {
    saveProgress(true);
    clearInterval(statTimer); clearTimeout(idleTimer);
    if (NATIVE) { if (pl.started) post({ t: 'pcmd', cmd: 'halt' }); }
    else { video.pause(); video.removeAttribute('src'); video.load(); } // frees the decoder and memory
    pl = { on: false }; plSeq++;
    document.body.classList.remove('native-playing');
    showLoad(false); plMsg(''); $('pl-pausebox').classList.add('hidden');
    $('pl-panel').classList.add('hidden'); $('pl-prompt').classList.add('hidden'); $('pl-cue').classList.add('hidden');
    if (detailRefresh && layers.some(function (l) { return l.el === $('detail'); })) detailRefresh();
    if (state.tab === 'home' && layers.length === 1) show('home');
  }
  function onPlaying() {
    if (!pl.on) return;
    var first = pl.loading;
    showLoad(false); pl.status = ''; pl.playing = true; plMsg('');
    if (first) report('STREAMIO_STARTED audio=' + pl.audioSel + ' converted=' + pl.converted);
    drawUi();
  }
  function onTime(t, d) {
    if (!pl.on) return;
    if (NATIVE) { pl.nt = t; pl.nd = d; }
    // Some converted streams report a slightly short length and never signal the end.
    if (NATIVE && d > 60 && t > d + 3 && pl.started) { pl.started = false; post({ t: 'pcmd', cmd: 'halt' }); return onEnded(); }
    saveProgress(false);
    loadSegs(t);
    if (pl.next && !pl.promptOff && d > 300 && d - t < 40) {
      var txt = 'Next Episode in ' + Math.max(0, Math.ceil(d - t)) + ' s  ·  ' + epLabel(pl.next) + '  ·  OK to play now';
      if (pl.prompt !== txt) { pl.prompt = txt; drawUi(); }
    } else if (pl.prompt && d - t >= 40) { pl.prompt = ''; drawUi(); }
  }
  function onEnded() {
    if (!pl.on) return;
    var d = curDur() || (state.ep[pl.videoId] && state.ep[pl.videoId].d) || 1, meta = pl.meta, next = pl.next;
    state.ep[pl.videoId] = { t: d, d: d, ts: Date.now() };
    if (next) state.progress[meta.id] = { id: meta.id, type: meta.type, name: meta.name, poster: meta.poster, videoId: next.id, t: 0, d: d, ts: Date.now() };
    else delete state.progress[meta.id];
    store.set('progress', state.progress); store.set('ep', state.ep);
    pl.done = true; // the finished position is already saved
    if (next) playEpisode(next); else if (scope().el === $('player')) popLayer();
  }

  // Another episode of the same series: same addon and same kind of stream if possible, otherwise the stream list.
  function playEpisode(v) {
    var meta = pl.meta, prev = pl.stream, addonUrl = pl.addonUrl, seq;
    saveProgress(true);
    if (NATIVE && pl.started) post({ t: 'pcmd', cmd: 'halt' });
    if (!NATIVE) { video.pause(); video.removeAttribute('src'); video.load(); }
    clearInterval(statTimer);
    seq = ++plSeq;
    pl = { on: true, done: true, seq: seq, meta: meta, video: v, videoId: v.id, title: meta.name, sub: epLabel(v), bf: -1, panel: null, prompt: '', cues: [] };
    showLoad(true); setStatus('Finding a stream for ' + epLabel(v) + '…', 1);
    var a = usableAddons().filter(function (x) { return x.transportUrl === addonUrl; })[0];
    (a && prev ? fetchStreams(a, meta.type, v.id) : Promise.resolve([])).then(function (streams) {
      if (!alive(seq)) return;
      var ok = streams.filter(streamPlayable), group = prev && prev.behaviorHints && prev.behaviorHints.bingeGroup, res = prev ? resOf(prev) : '';
      var pick = (group && ok.filter(function (s) { return s.behaviorHints && s.behaviorHints.bingeGroup === group; })[0]) ||
        ok.filter(function (s) { return resOf(s) === res; })[0];
      if (pick) return openPlayer(pick, meta, v, { stream: pick, addonUrl: addonUrl });
      popLayer();
      if (scope().el === $('streams')) popLayer();
      openStreams(meta, v);
      toast('Choose a stream for ' + epLabel(v));
    });
  }

  // ----- subtitles -----
  function parseCues(text) {
    var out = [];
    function ts(h, m, s, ms) { return (+h || 0) * 3600 + (+m) * 60 + (+s) + (+ms) / 1000; }
    text.replace(/\r/g, '').split(/\n\n+/).forEach(function (b) {
      var m = /(?:(\d+):)?(\d\d):(\d\d)[.,](\d{3})\s*-->\s*(?:(\d+):)?(\d\d):(\d\d)[.,](\d{3})[^\n]*\n([\s\S]+)/.exec(b);
      if (!m) return;
      var t = m[9].replace(/<[^>]+>/g, '').replace(/\{[^}]*\}/g, '').split('\n').map(function (l) { return l.trim(); })
        .filter(Boolean).slice(0, 3).join('\n');
      if (t) out.push([ts(m[1], m[2], m[3], m[4]), ts(m[5], m[6], m[7], m[8]), t]);
    });
    return out;
  }
  function getText(url, timeout) {
    if (NATIVE && /^http:\/\//.test(url)) return bridgeJSON(url, null, timeout, true);
    return fetch(url).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.text(); });
  }
  function setCues(cues, append) {
    pl.cues = append ? pl.cues.concat(cues) : cues;
    if (NATIVE) post({ t: 'subs', cues: cues, append: !!append });
    if (!pl.cues.length) $('pl-cue').classList.add('hidden');
  }
  function embSubs() {
    return ((pl.info && pl.info.streams) || []).filter(function (s) { return s.track === 'subtitle' && !/pgs|dvd|dvb|xsub/.test(s.codec || ''); });
  }
  function subsOff() { pl.subSel = null; pl.segs = {}; setCues([]); store.del('sublang'); }
  function pickEmb(s, quiet) {
    pl.subSel = { key: 'e' + s.id, emb: s.id }; pl.segs = {}; pl.segTries = {}; setCues([]);
    store.set('sublang', langName(s.language));
    loadSegs(curTime());
    if (!quiet) toast('Subtitles: ' + langName(s.language));
  }
  // Built-in subtitles arrive from the streaming server in 10-second pieces; fetch the ones around the
  // current time, one at a time (the server rejects several subtitle requests at once).
  function loadSegs(t) {
    if (!pl.on || !pl.subSel || pl.subSel.emb == null || !state.server || !pl.url || pl.segBusy) return;
    var key = pl.subSel.key, first = Math.floor(t / 10) + 1, n = 0;
    for (var i = first; i < first + 4; i++) if (!pl.segs[i]) { n = i; break; }
    if (!n) return;
    pl.segs[n] = 1; pl.segBusy = true;
    var seq = pl.seq;
    getText(state.server.replace(/\/+$/, '') + '/hlsv2/' + pl.hid + '/subtitle' + pl.subSel.emb + '/segment' + n + '.vtt?mediaURL=' + encodeURIComponent(pl.url), 20000)
      .then(function (text) {
        if (!alive(seq)) return;
        pl.segBusy = false;
        if (pl.subSel && pl.subSel.key === key) {
          var c = parseCues(text); if (c.length) setCues(c, true);
          report('STREAMIO_SUB segment ' + n + ' cues=' + c.length + (c[0] ? ' first=' + c[0][2].slice(0, 30) : ''));
        }
        loadSegs(curTime());
      }, function (e) {
        if (!alive(seq)) return;
        // The server sometimes answers a subtitle piece with an error; ask again shortly, a few times per piece.
        pl.segTries = pl.segTries || {}; pl.segTries[n] = (pl.segTries[n] || 0) + 1;
        report('STREAMIO_SUB segment ' + n + ' failed (' + pl.segTries[n] + '): ' + e.message);
        if (pl.segTries[n] < 5) delete pl.segs[n];
        setTimeout(function () { if (alive(seq)) { pl.segBusy = false; loadSegs(curTime()); } }, 1500);
      });
  }
  function pickAddonSub(s) {
    var key = 'a' + s.url; pl.subSel = { key: key }; pl.segs = {}; setCues([]);
    store.set('sublang', langName(s.lang));
    var srv = state.server.replace(/\/+$/, '');
    getText(srv ? srv + '/subtitles.vtt?from=' + encodeURIComponent(s.url) : s.url, 20000).then(function (text) {
      if (!pl.on || !pl.subSel || pl.subSel.key !== key) return;
      var c = parseCues(text);
      if (!c.length) return toast('These subtitles are empty. Try another one.');
      setCues(c); report('STREAMIO_SUB loaded cues=' + c.length); toast('Subtitles: ' + langName(s.lang));
    }, function () { toast('Could not load these subtitles. Try another one.'); });
  }
  function loadAddonSubs() {
    if (pl.addonSubs || pl.subsLoading || pl.meta.id === 'test') return;
    pl.subsLoading = true;
    var seq = pl.seq, addons = usableAddons().filter(function (a) { return supports(a, 'subtitles', pl.meta.type, pl.videoId); });
    Promise.all(addons.map(function (a) {
      return getJSON(base(a) + '/subtitles/' + pl.meta.type + '/' + encodeURIComponent(pl.videoId) + '.json', null, 12000)
        .then(function (j) { return (j.subtitles || []).map(function (s) { return { url: s.url, lang: s.lang, addon: a.manifest.name }; }); }, function () { return []; });
    })).then(function (r) {
      if (!alive(seq)) return;
      pl.addonSubs = [].concat.apply([], r).filter(function (s) { return s.url; });
      if (pl.panel && pl.panel.kind === 'av') { avPanel(pl.panel.lang, pl.panel.c, pl.panel.cols[pl.panel.c].f); drawUi(); }
    });
  }
  function subSettings() {
    function step(label, fn) { return { label: label, act: function () { fn(); subOpt.size = Math.max(50, Math.min(200, subOpt.size)); subOpt.pos = Math.max(0, Math.min(80, subOpt.pos));
      store.set('subopt', subOpt); if (NATIVE) post({ t: 'subopt', opt: { delay: pl.delay, size: subOpt.size, pos: subOpt.pos } });
      var P = pl.panel; avPanel(P.lang, P.c, P.cols[P.c].f); } }; }
    return [step('Later  +0.5 s', function () { pl.delay += 0.5; }), step('Earlier  −0.5 s', function () { pl.delay -= 0.5; }),
      step('Bigger text', function () { subOpt.size += 10; }), step('Smaller text', function () { subOpt.size -= 10; }),
      step('Move up', function () { subOpt.pos += 2; }), step('Move down', function () { subOpt.pos -= 2; })];
  }
  // One menu for sound and subtitles, like Netflix: Audio | Subtitles | that language's choices | timing and size.
  var AV_AUDIO = 0, AV_LANG = 1, AV_PICK = 2, AV_OPT = 3;
  function avPanel(lang, c, f) {
    var groups = {}, order = [], cur = pl.subSel && pl.subSel.key, last = store.get('sublang', '');
    function add(l, item) { if (!groups[l]) { groups[l] = []; order.push(l); } groups[l].push(item); }
    function again() { avPanel(lang, AV_PICK, pl.panel.cols[AV_PICK].f); }
    embSubs().forEach(function (s) {
      add(langName(s.language), { label: s.title || langName(s.language), sub: 'Built into the video', on: cur === 'e' + s.id, act: function () { pickEmb(s); again(); } });
    });
    (pl.addonSubs || []).forEach(function (s) {
      add(langName(s.lang), { label: langName(s.lang), sub: s.addon, on: cur === 'a' + s.url, act: function () { pickAddonSub(s); again(); } });
    });
    function rank(l) { return l === last ? 0 : l === 'English' ? 1 : 2; }
    order.sort(function (a, b) { return rank(a) - rank(b) || (a < b ? -1 : 1); });
    if (lang == null || !groups[lang]) lang = null;
    var langs = [{ label: 'Off', on: !cur, act: function () { subsOff(); avPanel(null, AV_LANG, 0); } }].concat(order.map(function (l) {
      return { label: l, sub: groups[l].length + (groups[l].length > 1 ? ' choices' : ' choice'), on: groups[l].some(function (x) { return x.on; }),
        act: function () { avPanel(l, AV_PICK, 0); } };
    }));
    if (!pl.addonSubs) langs.push({ label: 'Looking for more…', sub: 'Subtitles from your addons' });
    var audio = audioTracks().map(function (t, i) {
      return { label: t.title || langName(t.language), sub: [langName(t.language), t.codec ? String(t.codec).toUpperCase() : '', t.channels ? t.channels + ' ch' : ''].filter(Boolean).join(' · '),
        on: i === pl.audioSel, act: function () { pl.panel = null; setAudio(i); } };
    });
    if (!audio.length) audio = [{ label: 'Original', sub: 'One audio track', on: true }];
    pl.panel = { kind: 'av', lang: lang, title: 'Audio & Subtitles', c: c || 0, cols: [
      { title: 'Audio', items: audio, f: Math.min(pl.audioSel || 0, audio.length - 1) },
      { title: 'Subtitles', items: langs, f: 0 },
      { title: lang ? lang : 'Pick a language', items: lang ? groups[lang] : [], f: 0 },
      { title: 'Delay ' + (pl.delay > 0 ? '+' : '') + pl.delay.toFixed(1) + ' s · size ' + subOpt.size + '%', items: subSettings(), f: 0 }] };
    var cols = pl.panel.cols;
    if (lang) cols[AV_LANG].f = Math.max(0, order.indexOf(lang) + 1);
    else if (cur) for (var i = 1; i < langs.length; i++) if (langs[i].on) { cols[AV_LANG].f = i; break; }
    var col = cols[pl.panel.c];
    if (!col.items.length) { pl.panel.c = AV_LANG; col = cols[AV_LANG]; }
    if (f != null && pl.panel.c === (c || 0)) col.f = Math.max(0, Math.min(col.items.length - 1, f));
  }

  // ----- audio, speed, episodes -----
  function audioTracks() {
    var probe = ((pl.info && pl.info.streams) || []).filter(function (s) { return s.track === 'audio'; });
    if (probe.length) return probe;
    return (pl.nativeAudio || []).map(function (t) { return { title: t.label, language: t.language }; });
  }
  function setAudio(i, quiet) {
    var tr = audioTracks()[i]; if (!tr) return;
    if (!NATIVE) { if (!quiet) toast('Choosing the audio language works on the TV only.'); return; }
    if (i === pl.audioSel) return;
    // The player is restarted at the same position with the other language.
    pl.audioSel = i; pl.start = curTime(); pl.converted = true; pl.panel = null; pl.bf = -1;
    pl.playUrl = hlsMaster(pl.url, pl.info, i);
    store.set('audiolang', i ? langName(tr.language) : '');
    pl.status = 'Switching to ' + (tr.title || langName(tr.language)) + '…';
    nativePlay();
    drawUi();
  }
  function speedPanel() {
    var rates = [0.5, 0.75, 1, 1.25, 1.5, 2];
    pl.panel = { kind: 'speed', title: 'Playback speed', c: 0, cols: [{ title: '', f: Math.max(0, rates.indexOf(pl.rate)), items: rates.map(function (r) {
      return { label: r + 'x', on: r === pl.rate, act: function () {
        pl.rate = r; if (NATIVE) post({ t: 'pcmd', cmd: 'rate', delta: r }); else video.playbackRate = r; speedPanel(); } };
    }) }] };
  }
  function episodesPanel(season, c) {
    var vids = seriesVideos(pl.meta), seasons = [];
    vids.forEach(function (x) { if (seasons.indexOf(x.season) < 0) seasons.push(x.season); });
    seasons.sort(function (a, b) { return (a === 0) - (b === 0) || a - b; });
    if (season == null) season = pl.video.season;
    var eps = vids.filter(function (x) { return x.season === season; });
    pl.panel = { kind: 'eps', title: 'Episodes', c: c == null ? 1 : c, cols: [
      { title: 'Season', f: Math.max(0, seasons.indexOf(season)), items: seasons.map(function (s) {
        return { label: s === 0 ? 'Specials' : 'Season ' + s, on: s === pl.video.season, act: function () { episodesPanel(s, 1); } }; }) },
      { title: season === 0 ? 'Specials' : 'Season ' + season, f: 0, items: eps.map(function (x) {
        var p = watchedPct(x.id);
        return { label: x.episode + '. ' + (x.name || x.title || 'Episode ' + x.episode), sub: p >= 0.95 ? 'Watched' : p > 0.02 ? 'Watched ' + Math.round(p * 100) + '%' : '',
          on: x.id === pl.videoId, act: function () { if (x.id !== pl.videoId) playEpisode(x); else pl.panel = null; } }; }) }] };
    var cur = eps.map(function (x) { return x.id; }).indexOf(pl.videoId);
    if (cur >= 0) pl.panel.cols[1].f = cur;
  }
  function plButtons() {
    var b = [];
    if (pl.video && pl.meta.videos) b.push({ id: 'eps', label: 'Episodes' });
    if (pl.next) b.push({ id: 'next', label: 'Next Episode' });
    b.push({ id: 'av', label: 'Audio & Subtitles' + (pl.subSel ? ' ●' : '') }, { id: 'speed', label: 'Speed (' + (pl.rate || 1) + 'x)' });
    return b;
  }
  function buttonAct(id) {
    if (id === 'av') { avPanel(null, AV_AUDIO, pl.audioSel); loadAddonSubs(); }
    else if (id === 'speed') speedPanel();
    else if (id === 'eps') episodesPanel();
    else if (id === 'next') playEpisode(pl.next);
  }

  // ----- drawing -----
  function uiModel() {
    function win(col) {
      var n = 6, s = Math.max(0, Math.min(col.f - 2, col.items.length - n));
      return { title: col.title, f: col.f - s, up: s > 0, down: s + n < col.items.length,
        items: col.items.slice(s, s + n).map(function (i) { return { label: i.label, sub: i.sub || '', on: !!i.on }; }) };
    }
    return { title: pl.title, sub: pl.sub, desc: (pl.video ? pl.video.overview || pl.video.description : pl.meta.description) || '',
      status: pl.loading ? '' : (pl.status || ''), stats: pl.stats || '',
      buttons: pl.started ? plButtons().map(function (b) { return b.label; }) : [], bf: pl.bf,
      panel: pl.panel ? { title: pl.panel.title, c: pl.panel.c, cols: pl.panel.cols.map(win) } : null, prompt: pl.prompt || '' };
  }
  function drawUi() {
    if (!pl.on) return;
    var m = uiModel();
    $('pl-title').textContent = m.title; $('pl-sub').textContent = m.sub;
    $('pl-btns').innerHTML = m.buttons.map(function (b, i) { return '<span class="pbtn' + (i === m.bf ? ' focus' : '') + '">' + esc(b) + '</span>'; }).join('');
    var p = $('pl-panel'); p.classList.toggle('hidden', !m.panel);
    if (m.panel) p.innerHTML = '<h3>' + esc(m.panel.title) + '</h3><div class="pcols">' + m.panel.cols.map(function (c, ci) {
      return '<div class="pcol"><div class="pct">' + esc(c.title) + '</div><div class="pmore">' + (c.up ? '▲' : '') + '</div>' + c.items.map(function (it, i) {
        return '<div class="pit' + (ci === m.panel.c && i === c.f ? ' focus' : '') + '"><div>' + (it.on ? '● ' : '') + esc(it.label) + '</div>' + (it.sub ? '<small>' + esc(it.sub) + '</small>' : '') + '</div>';
      }).join('') + '<div class="pmore">' + (c.down ? '▼' : '') + '</div></div>';
    }).join('') + '</div>';
    var pr = $('pl-prompt'); pr.textContent = m.prompt; pr.classList.toggle('hidden', !m.prompt);
    if (!NATIVE && !pl.loading && !pl.failed) plMsg(m.status ? m.status + (m.stats ? '\n' + m.stats : '') : '');
    if (NATIVE && pl.started) post({ t: 'pui', ui: m });
    wake();
  }
  function wake() {
    $('player').classList.remove('idle'); clearTimeout(idleTimer);
    idleTimer = setTimeout(function () { if (pl.on && !video.paused && pl.bf < 0 && !pl.panel && !pl.prompt) $('player').classList.add('idle'); }, 4000);
  }

  // ----- web <video> events (desktop browser) -----
  video.addEventListener('loadedmetadata', function () { if (pl.on && pl.start > 0) video.currentTime = pl.start; });
  var pauseTimer = null;
  video.addEventListener('playing', function () { $('pl-state').textContent = '❚❚'; clearTimeout(pauseTimer); $('pl-pausebox').classList.add('hidden'); onPlaying(); });
  video.addEventListener('pause', function () {
    $('pl-state').textContent = '▶'; wake();
    // Paused for a while: show what is being watched, like Netflix.
    clearTimeout(pauseTimer);
    pauseTimer = setTimeout(function () {
      if (!pl.on || !video.paused || pl.panel) return;
      var m = uiModel(); $('pl-ptitle').textContent = m.title; $('pl-psub').textContent = m.sub; $('pl-pdesc').textContent = m.desc;
      $('pl-pausebox').classList.remove('hidden');
    }, 5000);
  });
  video.addEventListener('waiting', function () { if (pl.on && !pl.loading) { pl.status = 'Buffering…'; drawUi(); } });
  video.addEventListener('timeupdate', function () {
    if (!pl.on || !video.duration) return;
    var t = video.currentTime, ct = t - pl.delay, cue = '';
    $('pl-pos').style.width = (t / video.duration * 100) + '%';
    $('pl-time').textContent = fmt(t) + ' / ' + fmt(video.duration); $('pl-left').textContent = fmt(video.duration - t);
    if (video.buffered.length) $('pl-buf').style.width = (video.buffered.end(video.buffered.length - 1) / video.duration * 100) + '%';
    for (var i = 0; i < pl.cues.length; i++) if (ct >= pl.cues[i][0] && ct < pl.cues[i][1]) { cue = pl.cues[i][2]; break; }
    var c = $('pl-cue'); c.textContent = cue; c.classList.toggle('hidden', !cue);
    c.style.fontSize = (2.2 * subOpt.size / 100) + 'rem'; c.style.bottom = subOpt.pos + '%';
    if (pl.status === 'Buffering…') { pl.status = ''; drawUi(); }
    onTime(t, video.duration);
  });
  video.addEventListener('ended', onEnded);
  video.addEventListener('error', function () {
    if (!pl.on) return;
    var c = video.error && video.error.code;
    report('STREAMIO_PLAYERR code=' + c + ' ' + ((video.error && video.error.message) || '') + ' url=' + String(video.currentSrc).split('?')[0].slice(-60));
    plFail(c === 4 || c === 3 ? 'This video format is not supported by this browser.' : 'The stream could not be loaded.');
  });

  // ----- events from the native player -----
  window.__player = function (evt, data) {
    if (evt === 'debug') return report('STREAMIO_NATIVE ' + data.m);
    if (plTest) return plTest(evt, data);
    if (!pl.on || !pl.started) return;
    if (evt === 'playing') onPlaying();
    else if (evt === 'waiting') { if (!pl.loading) { pl.status = 'Buffering…'; drawUi(); } }
    else if (evt === 'stuck') {
      // Loaded but not moving after 20 s. A direct file: its audio is probably one the stick cannot
      // output, so retry through the server's conversion. Already converted: the torrent is slow; wait.
      report('STREAMIO_STUCK converted=' + pl.converted);
      if (!pl.converted && state.server) {
        post({ t: 'pcmd', cmd: 'halt' });
        pl.converted = true; pl.start = curTime() || pl.start;
        setStatus('Converting audio for this device…', 3);
        (pl.info ? Promise.resolve({ info: pl.info }) : pickPlayable(pl.url)).then(function (p) {
          if (!pl.on || !pl.started) return;
          pl.info = pl.info || p.info;
          pl.playUrl = hlsMaster(pl.url, pl.info, pl.audioSel);
          nativePlay();
        });
      } else { pl.status = pl.torrent ? 'Still loading: the torrent is downloading slowly…' : 'Still loading…'; drawUi(); }
    } else if (evt === 'tracks') {
      pl.nativeAudio = data.audio || [];
      report('STREAMIO_TRACKS audio=' + pl.nativeAudio.map(function (t) { return (t.language || '?') + (t.enabled ? '*' : ''); }).join(','));
    } else if (evt === 'time' || evt === 'closed') {
      if (pl.status === 'Buffering…' && evt === 'time' && data.t > pl.nt) { pl.status = ''; drawUi(); }
      onTime(data.t, data.d);
      if (window.STREAMIO_TEST_PLAY) report('STREAMIO_PLAYING ' + evt + ' t=' + Number(data.t).toFixed(1) + ' d=' + Number(data.d).toFixed(1) + ' converted=' + pl.converted);
      if (evt === 'closed') { saveProgress(true); pl.started = false; if (scope().el === $('player')) popLayer(); }
    } else if (evt === 'ended') { pl.started = false; onEnded(); }
    else if (evt === 'error') {
      report('STREAMIO_PLAYERR native code=' + data.code + ' ' + data.message + ' converted=' + pl.converted);
      // A one-off failure (seen once right after installing): try the same stream once more.
      if (data.code > 0 && !pl.retried && !pl.playing) {
        pl.retried = true; setStatus('Trying again…', 3);
        setTimeout(function () { if (pl.on && pl.started) nativePlay(); }, 800);
        return;
      }
      // The shell could not save the app-made playlist: fall back to the server's own.
      if (data.message === 'playlist' && pl.playUrl.indexOf('#EXTM3U') === 0) { pl.playUrl = hlsUrl(pl.url); nativePlay(); return; }
      // A file that loads but never starts usually has audio the stick cannot output: retry converted.
      if (data.message === 'stuck' && state.server && !pl.converted) {
        pl.converted = true; pl.playUrl = hlsMaster(pl.url, pl.info, pl.audioSel);
        setStatus('Converting audio for this device…', 3);
        nativePlay();
        return;
      }
      pl.started = false;
      plFail(data.message === 'stuck'
        ? 'This file uses an audio or video format the stick cannot play directly. Keep the Stremio app open on your PC and check the streaming server address in Settings, then try again.'
        : 'This stream could not be played (error ' + data.code + '). Try another stream.');
    }
  };

  // ----- remote keys in the player -----
  function playerKey(k) {
    if (window.STREAMIO_TEST_PLAY) report('STREAMIO_KEY ' + k);
    if (!pl.on || pl.failed || !pl.started) { if (k === 'back') popLayer(); return; }
    function cmd(c, delta) {
      if (NATIVE) return post({ t: 'pcmd', cmd: c, delta: delta });
      if (c === 'toggle') c = video.paused ? 'play' : 'pause';
      if (c === 'play') { var p = video.play(); if (p && p.catch) p.catch(function () { }); }
      else if (c === 'pause') video.pause();
      else if (c === 'seek') video.currentTime = Math.max(0, Math.min((video.duration || 1) - 1, video.currentTime + delta));
    }
    if (k === 'playpause') { cmd('toggle'); return wake(); }
    if (k === 'play' || k === 'pause') { cmd(k); return wake(); }
    if (k === 'ff' || k === 'rew') { cmd('seek', k === 'ff' ? 30 : -30); return wake(); }
    if (pl.panel) {
      var P = pl.panel, col = P.cols[P.c];
      if (k === 'back') pl.panel = null;
      else if (k === 'up') col.f = Math.max(0, col.f - 1);
      else if (k === 'down') col.f = Math.min(col.items.length - 1, col.f + 1);
      else if (k === 'left' || k === 'right') {
        // Skip empty columns (for example the choices column before a language is picked).
        for (var n = P.c + (k === 'right' ? 1 : -1); n >= 0 && n < P.cols.length; n += (k === 'right' ? 1 : -1)) if (P.cols[n].items.length) { P.c = n; break; }
      }
      else if (k === 'ok') { var it = col.items[col.f]; if (it && it.act) it.act(); }
      return drawUi();
    }
    if (pl.bf >= 0) {
      var B = plButtons();
      if (k === 'back' || k === 'up') pl.bf = -1;
      else if (k === 'left') pl.bf = Math.max(0, pl.bf - 1);
      else if (k === 'right') pl.bf = Math.min(B.length - 1, pl.bf + 1);
      else if (k === 'ok') buttonAct(B[pl.bf].id);
      return drawUi();
    }
    if (k === 'back') {
      if (pl.prompt) { pl.prompt = ''; pl.promptOff = true; return drawUi(); }
      if (!NATIVE) return popLayer();
      post({ t: 'pcmd', cmd: 'stop' });
      setTimeout(function () { if (pl.on && pl.started && scope().el === $('player')) popLayer(); }, 2000);
    } else if (k === 'ok') { if (pl.prompt && pl.next) playEpisode(pl.next); else { cmd('toggle'); wake(); } }
    else if (k === 'left' || k === 'right') { cmd('seek', k === 'right' ? 10 : -10); wake(); }
    else if (k === 'down') { pl.bf = 0; drawUi(); }
    else { if (NATIVE) post({ t: 'pcmd', cmd: 'wake' }); wake(); }
  }

  // ---------- keys ----------
  function keyName(e) {
    var k = e.key, c = e.keyCode;
    if (k === 'ArrowLeft' || c === 37) return 'left';
    if (k === 'ArrowRight' || c === 39) return 'right';
    if (k === 'ArrowUp' || c === 38) return 'up';
    if (k === 'ArrowDown' || c === 40) return 'down';
    if (k === 'Enter' || c === 13) return 'ok';
    if (k === 'Escape' || k === 'GoBack' || k === 'BrowserBack' || c === 27 || c === 461 || c === 10009) return 'back';
    if (k === 'Backspace' || c === 8) return 'bksp';
    if (k === 'MediaPlayPause' || c === 179) return 'playpause';
    if (k === 'MediaPlay' || c === 415) return 'play';
    if (k === 'MediaPause' || c === 19) return 'pause';
    if (k === 'MediaFastForward' || c === 417) return 'ff';
    if (k === 'MediaRewind' || c === 412) return 'rew';
    return null;
  }
  function goBack() {
    if (layers.length > 1) { popLayer(); return true; }
    if (focused && !focused.classList.contains('tab')) { focus(document.querySelector('.tab.active')); return true; }
    if (state.tab !== 'home') { show('home'); return true; }
    return false;
  }
  function handle(k) {
    if (scope().el === $('player')) return playerKey(k);
    if (k === 'left' || k === 'right' || k === 'up' || k === 'down') return move(k);
    if (k === 'back') { if (!goBack() && window.ReactNativeWebView) window.ReactNativeWebView.postMessage('exit'); return; }
    if (k === 'ok' && focused) {
      if (focused._act) focused._act();
      else if (focused._item) openDetail(focused._item);
      else if (focused.classList.contains('tab')) show(focused.getAttribute('data-tab'));
    }
  }
  document.addEventListener('keydown', function (e) {
    var k = keyName(e), ae = document.activeElement;
    if (ae && ae.tagName === 'INPUT') {
      // The TV keyboard is typing into the search box. Up, Down, OK and Back leave it.
      if (k === 'ok' || k === 'back' || k === 'down' || k === 'up') { ae.blur(); e.preventDefault(); if (k === 'down') move('down'); }
      return;
    }
    if (typed && layers.length && (scope().el === $('entry') || (scope().el === $('app') && state.tab === 'search'))) {
      if (k === 'bksp') { typed('DEL'); e.preventDefault(); return; }
      if (!k && e.key && e.key.length === 1 && !e.ctrlKey && !e.metaKey) { typed(e.key === ' ' ? ' ' : e.key.toUpperCase()); e.preventDefault(); return; }
    }
    if (k === 'bksp') k = 'back';
    if (!k) return;
    e.preventDefault();
    handle(k);
  });
  // The native shell calls this for the remote's Back and media buttons.
  window.streamioKey = handle;
  document.addEventListener('visibilitychange', function () {
    if (document.hidden && scope().el === $('player')) { saveProgress(true); video.pause(); }
  });
  document.addEventListener('click', function (e) {
    var t = e.target;
    while (t && t !== document.body && !(t.classList && t.classList.contains('f'))) t = t.parentNode;
    if (t && t.classList && t.classList.contains('f')) { focus(t); handle('ok'); }
  });

  // Sends a line to the development PC (only when a test address is configured).
  function report(line) {
    console.log(line);
    if (!window.STREAMIO_TEST_MEDIA) return;
    // Reports go to the same PC as the streaming server, so they follow it when its address changes.
    var host = /^https?:\/\/[^/:]+/.exec(state.server || ''), url = window.STREAMIO_TEST_MEDIA.replace(/^https?:\/\/[^/:]+/, host ? host[0] : '$&') + 'log';
    if (NATIVE) post({ t: 'log', url: url, line: line });
    else fetch(url, { method: 'POST', body: line }).catch(function () { });
  }
  // Checks whether the web view itself can reach plain-http addresses on the home network.
  function probe(name, url) {
    var t0 = Date.now();
    fetch(url).then(function (r) { report('STREAMIO_NET ' + name + ' ok status=' + r.status + ' ms=' + (Date.now() - t0)); },
      function (e) { report('STREAMIO_NET ' + name + ' FAILED ' + e.message + ' ms=' + (Date.now() - t0)); });
  }

  // ---------- playback self-test (development aid) ----------
  // Plays each test file for a few seconds and reports what the device's web player can decode.
  function runPlaybackTest(done) {
    var files = window.STREAMIO_TEST_FILES || ['h264_aac.mp4', 'h264_aac.mkv', 'h264_ac3.mp4', 'h264_ac3.mkv', 'h264_eac3.mkv', 'hevc8_aac.mp4', 'hevc10_ac3.mkv'];
    // "hls:<file>" tests the streaming server's converted (HLS, AAC audio) version of a file.
    function testUrl(f) { return f.indexOf('hls:') === 0 ? hlsUrl(window.STREAMIO_TEST_MEDIA + f.slice(4)) : window.STREAMIO_TEST_MEDIA + f; }
    var i = 0, lines = [];
    if (NATIVE) {
      // Plays each file in the native player for 9 seconds and reports how far it got.
      var nativeNext = function () {
        if (i >= files.length) { plTest = null; report('STREAMIO_TEST_DONE'); return; }
        var f = files[i++], over = false;
        var stopTimer = setTimeout(function () { post({ t: 'pcmd', cmd: 'stop' }); }, 9000);
        var giveUp = setTimeout(function () { finish('NO RESPONSE'); }, 14000);
        function finish(res) {
          if (over) return; over = true; clearTimeout(stopTimer); clearTimeout(giveUp);
          report('STREAMIO_TEST native ' + f + ': ' + res); setTimeout(nativeNext, 1500);
        }
        plTest = function (evt, data) {
          if (evt === 'closed') finish((data.t > 3 ? 'PLAYS' : 'STUCK') + ' t=' + Number(data.t).toFixed(1) + ' d=' + Number(data.d).toFixed(1));
          else if (evt === 'error') finish('ERROR code=' + data.code + ' ' + data.message);
          else if (evt === 'ended') finish('ENDED');
        };
        post({ t: 'play', url: testUrl(f), title: 'Test: ' + f, start: 0 });
      };
      return nativeNext();
    }
    function next() {
      if (i >= files.length) { console.log('STREAMIO_TEST_DONE'); if (done) done(lines); return; }
      var f = files[i++], v = document.createElement('video'), finished = false;
      v.volume = 0.01;
      v.style.cssText = 'position:fixed;right:1rem;bottom:1rem;width:16rem;z-index:99';
      document.body.appendChild(v);
      function fin(res) {
        if (finished) return; finished = true; clearTimeout(timer);
        lines.push(f + ': ' + res); report('STREAMIO_TEST ' + f + ': ' + res);
        toast(f + ': ' + res);
        v.pause(); v.removeAttribute('src'); v.load(); document.body.removeChild(v);
        setTimeout(next, 600);
      }
      var timer = setTimeout(function () { fin('TIMEOUT readyState=' + v.readyState + ' t=' + v.currentTime.toFixed(1)); }, 15000);
      v.onerror = function () { fin('ERROR code=' + (v.error && v.error.code) + ' ' + ((v.error && v.error.message) || '')); };
      v.ontimeupdate = function () {
        if (v.currentTime > 2.5) fin('PLAYS ' + v.videoWidth + 'x' + v.videoHeight + ' videoBytes=' + (v.webkitVideoDecodedByteCount || 0) + ' audioBytes=' + (v.webkitAudioDecodedByteCount || 0));
      };
      v.src = testUrl(f);
      var p = v.play(); if (p && p.catch) p.catch(function (e) { fin('PLAY REJECTED ' + e.message); });
    }
    next();
  }

  // ---------- start ----------
  report('STREAMIO_DIAG ' + diagnostics().replace(/\n/g, ' | ') + ' | UA: ' + navigator.userAgent);
  // Development aid: play one address through the normal playback path at startup.
  if (window.STREAMIO_TEST_PLAY) setTimeout(function () {
    delete state.progress.test;
    delete state.ep.test;
    openPlayer(window.STREAMIO_TEST_PLAY, { id: 'test', type: 'movie', name: 'Test clip' }, null, {});
  }, 4000);
  if (window.STREAMIO_AUTOTEST && window.STREAMIO_TEST_MEDIA) {
    probe('testserver', window.STREAMIO_TEST_MEDIA + 'test.vtt');
    if (state.server) probe('streamserver', state.server + '/settings');
    probe('https', CINEMETA + '/manifest.json');
    setTimeout(runPlaybackTest, 4000);
  }
  // Development aid: lets a test script start playback of a chosen title and read the player state.
  if (window.STREAMIO_TEST_MEDIA) window.__streamio = { openPlayer: openPlayer, fetchMeta: fetchMeta, state: state, pl: function () { return pl; }, key: function (k) { handle(k); } };
  show('home');
  ensureServer();
  // Playback test hook: open index.html?play=<video url> to test a file directly on the device.
  var testUrl = /[?&]play=([^&]+)/.exec(location.search);
  if (testUrl) openPlayer(decodeURIComponent(testUrl[1]), { id: 'test', type: 'movie', name: 'Test clip' }, null, {});
  var boot = state.addons ? Promise.resolve() : loadAddons().catch(function () { });
  boot.then(function () {
    if (state.auth) return Promise.all([loadAddons().catch(function () { }), loadLibrary().catch(function () { })]);
  }).then(function () {
    // Redraw Home with the account's rows (Continue Watching, addons) unless the viewer has started browsing.
    var untouched = !focused || focused.classList.contains('tab') || (focused.classList.contains('btn') && !$('main').classList.contains('browse'));
    if (state.tab === 'home' && layers.length === 1 && untouched) show('home');
  });
  // Start screen: the logo for a moment while Home loads.
  setTimeout(function () { var i = $('intro'); i.classList.add('done'); setTimeout(function () { i.classList.add('hidden'); }, 650); }, 1900);
})();
