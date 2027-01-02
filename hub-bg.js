/* mobile-hub トップの背景: にじさんじのユニットの集合写真をランダムに1枚（2026-12-23 ユーザー指示）
   画像の一覧 = data/nijisanji-unit-photos.js（scrape/14）＋画像集の「ユニット」タブで追加したもの − 外したもの（整理データ part=gallery の unitAdded / hidden）。
   先にユニットを等しい確率で選び、その中から1枚（枚数の多いユニットに偏らせない）。前回と同じ画像は避ける。
   全員が見えるよう画像は切り取らない。背景は同じ画像をぼかして埋める。
   配置（2027-01-02 ユーザー指示で作り直し。layout()）: 固定の px で決めると、画面の低い PC・iPad で写真・説明・ミニプレイヤーが重なるため、ミニプレイヤーの実際の位置（#sd。sd-place イベント）から計算する。
     横1000px以上 = 右の列に 写真 → 説明 → プレイヤー の順。右端はプレイヤーと揃え、説明は写真の左端に揃える。プレイヤーの左が広く空くなら説明はその左に置いて写真を大きくする。
     それ未満 = 写真を横幅いっぱい（高さは画面の46%まで）、その下に説明とカード。700px 以上ではカードを2列にする。
   画像が1枚も読めないときは何もしない（元の見た目のまま）。画像は配信元から直接表示する（保存・再配布はしない） */
(function () {
  var P = window.NIJISANJI_UNIT_PHOTOS, C = window.NijiCuration, LAST = "hub-bg-last";
  if (!P) return;
  var css = document.createElement("style");
  css.textContent = [
    "#hub-bg{display:none}",
    "html.has-bg{color-scheme:dark}",
    "html.has-bg body{background:#101018;color:#f4f4f8}",
    ".has-bg #hub-bg{display:block;position:fixed;inset:0;z-index:-1;overflow:hidden}",
    "#hub-bg i{position:absolute;inset:-40px;background:center/cover no-repeat;filter:blur(24px) brightness(.45)}",
    ".has-bg .card{background:rgba(22,22,32,.8);border-color:rgba(255,255,255,.16);-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px)}",
    ".has-bg .card.music{border-color:#e0655c}",
    ".has-bg .card.disabled{opacity:.7}",
    ".has-bg .card-desc{color:#c9c9d6}",
    ".has-bg .sub{color:#d2d2de}",
    ".has-bg h1,.has-bg .sub{text-shadow:0 1px 6px rgba(0,0,0,.8)}",
    ".has-bg .badge{background:#33333e;color:#ccc}",
    "#hub-bg-cap{display:none}",
    ".has-bg #hub-bg-cap{display:flex;gap:8px;align-items:center;font-size:.76rem;color:#e4e4ee;text-shadow:0 1px 4px #000}",
    "#hub-bg-cap .tx{min-width:0}#hub-bg-cap .tx>*{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
    "#hub-bg-cap a{color:inherit}#hub-bg-cap .wh{font-size:.72rem;color:#c9c9d6}#hub-bg-cap .wh a{margin-left:8px}",
    "#hub-bg-cap button{flex:none;font:inherit;color:#fff;background:rgba(20,20,30,.7);border:1px solid rgba(255,255,255,.3);border-radius:999px;padding:6px 12px;cursor:pointer}",
    /* 位置と大きさは layout() が決める。縦長の画面では写真もページと一緒に流れる */
    ".has-bg #hub-bg-img{display:block}#hub-bg-img{display:none;position:absolute;z-index:-1;object-fit:contain;border-radius:6px}",
    "@media (max-width:999px){#hub-bg-cap{margin-bottom:14px}}",
    "@media (min-width:700px) and (max-width:999px){.has-bg .grid{max-width:none;grid-template-columns:1fr 1fr}}",
    "@media (min-width:1000px){#hub-bg-img,#hub-bg-cap{position:fixed}.has-bg .grid{margin:0;width:480px}}"
  ].join("\n");
  document.head.appendChild(css);

  var bg = document.createElement("div"); bg.id = "hub-bg"; bg.setAttribute("aria-hidden", "true");
  var blur = document.createElement("i"), im = document.createElement("img"); im.referrerPolicy = "no-referrer"; im.alt = "";
  im.id = "hub-bg-img"; bg.appendChild(blur);
  var cap = document.createElement("div"); cap.id = "hub-bg-cap";
  var tx = document.createElement("div"), link = document.createElement("a"), wh = document.createElement("span"), next = document.createElement("button"); next.type = "button"; next.textContent = "🔀 別の写真";
  tx.className = "tx"; wh.className = "wh"; link.target = "_blank"; link.rel = "noopener"; tx.appendChild(link); tx.appendChild(wh); cap.appendChild(next); cap.appendChild(tx);
  document.body.insertBefore(bg, document.body.firstChild);
  document.body.insertBefore(cap, bg.nextSibling); document.body.insertBefore(im, cap);

  function layout() {
    if (!document.documentElement.classList.contains("has-bg") || !im.naturalWidth) return;
    var W = document.documentElement.clientWidth, H = innerHeight, ratio = im.naturalWidth / im.naturalHeight, w, h;
    function put(e, o) { ["left", "top", "width", "height", "maxWidth"].forEach(function (k) { e.style[k] = o && k in o ? Math.round(o[k]) + "px" : ""; }); }
    if (W < 1000) {
      h = Math.min(W / ratio, H * .46); w = h * ratio;
      put(im, { left: (W - w) / 2, top: 0, width: w, height: h }); put(cap); document.body.style.paddingTop = Math.round(h + 10) + "px"; return;
    }
    document.body.style.paddingTop = "";
    var sd = document.getElementById("sd"), b = sd && !sd.classList.contains("off") ? sd.getBoundingClientRect() : null, L = 520, top = 16, gap = 12, R = b ? b.right : W - 16, CAP = 38;
    var col = R - L, floor = b ? b.top - gap : H - 16;
    w = Math.min(col, (floor - top - CAP - gap) * ratio);                       // 写真 → 説明 → プレイヤー
    var side = b ? Math.min(col, (floor - top) * ratio) : 0;                     // 説明をプレイヤーの左に置くとき
    var beside = b && side - b.width - gap >= 300 && side > w + 1; if (beside) w = side;
    w = Math.max(w, 120); h = w / ratio;
    put(im, { left: R - w, top: top, width: w, height: h });
    var cw = beside ? w - b.width - gap : Math.max(w, b ? b.width : 320); put(cap, { left: beside ? R - w : R - cw, top: top + h + gap, maxWidth: cw });
  }
  ["resize", "sd-place"].forEach(function (t) { window.addEventListener(t, layout); });
  im.addEventListener("load", layout);

  var units = [];
  function build(d) {
    var hidden = d.hidden || {}, added = d.unitAdded || {}, names = Object.keys(P.units);
    Object.keys(added).forEach(function (n) { if (names.indexOf(n) < 0) names.push(n); });
    units = names.map(function (n) {
      return { name: n, list: (P.units[n] || []).concat(added[n] || []).filter(function (x) { return x && x.url && !hidden[x.url]; }) };
    }).filter(function (u) { return u.list.length; });
  }
  function rnd(a) { return a[Math.floor(Math.random() * a.length)]; }
  function pick() {
    var last = ""; try { last = localStorage.getItem(LAST) || ""; } catch (e) { /* 無視 */ }
    for (var i = 0; i < 8; i++) { var u = rnd(units), x = rnd(u.list); if (x.url !== last) break; }
    return { unit: u.name, photo: x };
  }
  function show(tries) {
    if (!units.length || tries <= 0) { next.disabled = false; return; }
    var p = pick(), probe = new Image(); probe.referrerPolicy = "no-referrer"; next.disabled = true;
    probe.onerror = function () { show(tries - 1); };
    probe.onload = function () {
      im.src = p.photo.url; blur.style.backgroundImage = 'url("' + p.photo.url.replace(/["\\]/g, "") + '")';
      // 1行目 = 元のイベント・配信（リンク）、2行目 = 時期と画像集（2026-12-23 ユーザー指示）
      var x = p.photo, vid = (x.url.match(/\/vi\/([\w-]{11})/) || [])[1], g = "nijisanji/gallery.html?tab=unit&q=" + encodeURIComponent(p.unit);
      link.href = x.link || (vid ? "https://www.youtube.com/watch?v=" + vid : g);
      link.textContent = p.unit + "｜" + (x.event || x.title || "追加した写真") + " ↗"; link.title = link.textContent;
      wh.textContent = x.when || ""; var ga = document.createElement("a"); ga.href = g; ga.textContent = "画像集"; if (!x.when) ga.style.margin = "0"; wh.appendChild(ga);
      document.documentElement.classList.add("has-bg"); layout(); next.disabled = false;
      try { localStorage.setItem(LAST, p.photo.url); } catch (e) { /* 無視 */ }
    };
    probe.src = p.photo.url;
  }
  next.addEventListener("click", function () { show(5); });
  // 外した画像を出さないよう、整理データを待ってから選ぶ（2.5秒で打ち切り）
  var wait = new Promise(function (ok) { setTimeout(function () { ok({}); }, 2500); });
  Promise.race([C ? C.load("gallery").then(function (r) { return r.data || {}; }) : wait, wait]).catch(function () { return {}; })
    .then(function (d) { build(d); show(5); });
})();
