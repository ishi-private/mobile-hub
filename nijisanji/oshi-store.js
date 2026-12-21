/**
 * にじさんじ推しの読み書き（nijisanji/ の index.html（推し表示）・edit.html（編集）で共有）。2026-12-18
 *
 * 保存先の優先順:
 *   1. クラウド（アニメお気に入り同期と同じ Cloudflare Worker の /nijisanji-oshi。PCとスマホで共有）
 *   2. この端末の localStorage（クラウドが使えないとき・読めないとき）
 *   3. 既定値（DEFAULTS。ユーザー指定の推し）
 * 書き込みは常に localStorage にも残し、クラウドへの保存に失敗してもこの端末では消えないようにする。
 *
 * 名簿は window.NIJISANJI_ROSTER（../data/nijisanji-roster.js。scrape/03 が生成）。
 *   ユニットは「名前」、ライバーは公式サイトの slug で識別する。
 */
(function () {
  var SYNC_URL = "https://anime-favorites-sync.kazitayoshiki.workers.dev/nijisanji-oshi";
  var LS_KEY = "nijisanji-oshi";
  var DEFAULTS = {
    units: ["Speciale", "Idios", "SMC組", "黒夢町", "RRR", "ぷぎゃりて", "Y4T4"],
    livers: ["toko-inui", "furen-e-lustario", "mikoto-rindou", "ritsuki-sakura"]
  };

  function valid(s) {
    return s && Array.isArray(s.units) && Array.isArray(s.livers);
  }
  function readLocal() {
    try { var s = JSON.parse(localStorage.getItem(LS_KEY) || "null"); return valid(s) ? s : null; } catch (e) { return null; }
  }
  function writeLocal(s) {
    try { localStorage.setItem(LS_KEY, JSON.stringify(s)); } catch (e) { /* 容量・プライベートモード等は無視 */ }
  }
  function withTimeout(p, ms) {
    return Promise.race([p, new Promise(function (_, rej) { setTimeout(function () { rej(new Error("timeout")); }, ms); })]);
  }

  // 既定値に後から足した推しを、保存済みの端末・クラウドにも1回だけ足す（後で外したら再び足さない。2026-12-21〜）
  var MIGRATIONS = [{ key: "2026-12-21-rindou-sakura", livers: ["mikoto-rindou", "ritsuki-sakura"] }];
  var MIG_KEY = "nijisanji-oshi-migrations";
  function migrate(r) {
    if (r.source === "default") return r;  // 既定値ならもう入っている
    var done; try { done = JSON.parse(localStorage.getItem(MIG_KEY) || "{}"); } catch (e) { done = {}; }
    var changed = false;
    MIGRATIONS.forEach(function (m) {
      if (done[m.key]) return;
      (m.livers || []).forEach(function (sl) { if (r.livers.indexOf(sl) < 0) { r.livers.push(sl); changed = true; } });
      (m.units || []).forEach(function (u) { if (r.units.indexOf(u) < 0) { r.units.push(u); changed = true; } });
      done[m.key] = 1;
    });
    try { localStorage.setItem(MIG_KEY, JSON.stringify(done)); } catch (e) { /* 無視 */ }
    if (changed) save({ units: r.units, livers: r.livers });  // 端末とクラウドに書き戻す（クラウドに繋がらなければ端末だけ）
    return r;
  }

  /** @returns Promise<{units, livers, updatedAt, source: "cloud"|"local"|"default", cloudOk: boolean}> */
  function load() { return loadRaw().then(migrate); }
  function loadRaw() {
    return withTimeout(fetch(SYNC_URL, { cache: "no-store" }), 6000).then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    }).then(function (s) {
      if (valid(s)) { writeLocal(s); return { units: s.units, livers: s.livers, updatedAt: s.updatedAt || "", source: "cloud", cloudOk: true }; }
      var l = readLocal();  // クラウドは使えるがまだ空
      return l ? { units: l.units, livers: l.livers, updatedAt: l.updatedAt || "", source: "local", cloudOk: true }
               : { units: DEFAULTS.units.slice(), livers: DEFAULTS.livers.slice(), updatedAt: "", source: "default", cloudOk: true };
    }).catch(function () {
      var l = readLocal();
      return l ? { units: l.units, livers: l.livers, updatedAt: l.updatedAt || "", source: "local", cloudOk: false }
               : { units: DEFAULTS.units.slice(), livers: DEFAULTS.livers.slice(), updatedAt: "", source: "default", cloudOk: false };
    });
  }

  /** @returns Promise<{where: "cloud"|"local", updatedAt, error?}> */
  function save(state) {
    var s = { units: state.units.slice(), livers: state.livers.slice(), updatedAt: new Date().toISOString() };
    writeLocal(s);
    return withTimeout(fetch(SYNC_URL, {
      method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ units: s.units, livers: s.livers })
    }), 8000).then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    }).then(function (res) {
      if (res.updatedAt) { s.updatedAt = res.updatedAt; writeLocal(s); }
      return { where: "cloud", updatedAt: s.updatedAt };
    }).catch(function (e) {
      return { where: "local", updatedAt: s.updatedAt, error: String(e && e.message || e) };
    });
  }

  // ── 名簿の引き方 ──
  var R = null, liverBySlug = {}, liverByName = {}, unitByName = {}, officialUnitBySlug = {};
  function roster() {
    if (R) return R;
    R = window.NIJISANJI_ROSTER || { livers: [], units: [], officialUnits: [], details: {} };
    R.livers.forEach(function (l) {
      liverBySlug[l.slug] = l;
      liverByName[l.name] = l;
      if (l.enName) liverByName[l.enName] = l;
    });
    (R.units || []).forEach(function (u) { if (!unitByName[u.name]) unitByName[u.name] = u; });
    (R.officialUnits || []).forEach(function (u) { officialUnitBySlug[u.slug] = u; });
    return R;
  }

  /** 公式画像URLを縮小指定つきにする（配信元 microCMS は ?w= で縮小できる） */
  function img(url, w) {
    if (!url) return "";
    return url + (url.indexOf("?") >= 0 ? "&" : "?") + "w=" + w;
  }
  var WIKI = "https://wikiwiki.jp/nijisanji/";
  function wikiUrl(page) { return page ? WIKI + page.split("/").map(encodeURIComponent).join("/") : ""; }

  /** 名簿データ（../data/nijisanji-roster.js）を1日単位のキャッシュ切り替えつきで読み込む */
  function loadRoster(cb) {
    if (window.NIJISANJI_ROSTER) { cb(); return; }
    var d = new Date(), v = d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate();
    var s = document.createElement("script");
    s.src = "../data/nijisanji-roster.js?v=" + v;
    s.onload = s.onerror = function () { cb(); };
    document.head.appendChild(s);
  }

  window.OshiStore = {
    SYNC_URL: SYNC_URL, loadRoster: loadRoster, DEFAULTS: DEFAULTS, load: load, save: save, roster: roster, img: img, wikiUrl: wikiUrl,
    liver: function (slug) { roster(); return liverBySlug[slug] || null; },
    liverByName: function (name) { roster(); return liverByName[String(name).replace(/^\(|\)$/g, "")] || null; },
    unit: function (name) { roster(); return unitByName[name] || null; },
    officialUnit: function (slug) { roster(); return officialUnitBySlug[slug] || null; },
    detail: function (slug) { roster(); return (R.details || {})[slug] || {}; }
  };
})();
