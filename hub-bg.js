/* mobile-hub トップの背景: にじさんじのユニットの集合写真をランダムに1枚（2026-12-23 ユーザー指示）
   画像の一覧 = data/nijisanji-unit-photos.js（scrape/14）＋画像集の「ユニット」タブで追加したもの − 外したもの（整理データ part=gallery の unitAdded / hidden）。
   先にユニットを等しい確率で選び、その中から1枚（枚数の多いユニットに偏らせない）。前回と同じ画像は避ける。
   全員が見えるよう画像は切り取らない: PC は右上（右下にミニプレイヤー mini-player.js）、スマホは画面の上に出し、余白は同じ画像をぼかして埋める。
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
    "#hub-bg img{position:absolute;object-fit:contain}",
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
    /* スマホ・縦長: 画像は上に固定、その下から中身が始まる（スクロールするとカードが画像の上に重なる） */
    "@media (max-width:999px){#hub-bg img{top:0;left:0;width:100%;height:min(56.25vw,46vh);object-position:top}.has-bg body{padding-top:calc(min(56.25vw,46vh) + 10px)}#hub-bg-cap{margin-bottom:14px}}",
    /* PC: カードは左、画像は右側いっぱい */
    "@media (min-width:1000px){#hub-bg img{left:540px;top:24px;width:calc(100% - 564px);height:calc(100% - 100px);object-position:right top}.sd-pad #hub-bg img{height:calc(100% - 330px);min-height:300px}.sd-pad.sd-min #hub-bg img{height:calc(100% - 172px)}.has-bg .grid{margin:0;width:480px}#hub-bg-cap{position:fixed;left:540px;bottom:24px;max-width:calc(100% - 920px)}}",
    /* 幅が狭い PC: 説明は写真とミニプレイヤーの間に1行で */
    "@media (min-width:1000px) and (max-width:1239px){#hub-bg-cap{left:auto;right:24px;max-width:calc(100% - 564px)}.sd-pad #hub-bg-cap{bottom:286px}.sd-pad #hub-bg img{height:calc(100% - 370px)}.sd-pad.sd-min #hub-bg-cap{bottom:142px}.sd-pad.sd-min #hub-bg img{height:calc(100% - 226px)}}"
  ].join("\n");
  document.head.appendChild(css);

  var bg = document.createElement("div"); bg.id = "hub-bg"; bg.setAttribute("aria-hidden", "true");
  var blur = document.createElement("i"), im = document.createElement("img"); im.referrerPolicy = "no-referrer"; im.alt = "";
  bg.appendChild(blur); bg.appendChild(im);
  var cap = document.createElement("div"); cap.id = "hub-bg-cap";
  var tx = document.createElement("div"), link = document.createElement("a"), wh = document.createElement("span"), next = document.createElement("button"); next.type = "button"; next.textContent = "🔀 別の写真";
  tx.className = "tx"; wh.className = "wh"; link.target = "_blank"; link.rel = "noopener"; tx.appendChild(link); tx.appendChild(wh); cap.appendChild(next); cap.appendChild(tx);
  document.body.insertBefore(bg, document.body.firstChild);
  document.body.insertBefore(cap, bg.nextSibling);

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
      document.documentElement.classList.add("has-bg"); next.disabled = false;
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
