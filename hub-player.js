/* 歌動画の★（好きな曲）と「歌動画ではない」の読み書き（2026-12-23）。画面は持たない。ミニプレイヤーの本体は mini-player.js（以前はこのファイルにあった）。
   曲 = data/nijisanji-songs.js（scrape/15）。整理データ part=gallery の songFav {動画ID: true|false}・songOff {動画ID: true}。
     songFav に無い曲は、データ側の defaultFav（最初から★の曲）に入っていれば★。 */
(function () {
  var DATA = window.NIJISANJI_SONGS, C = window.NijiCuration;
  if (!DATA) return;
  var cur = null, listeners = [];
  var defs = {}; (DATA.defaultFav || []).forEach(function (id) { defs[id] = 1; });

  function data() { return (cur && cur.data) || {}; }
  function isFav(id) { var f = data().songFav || {}; return id in f ? !!f[id] : !!defs[id]; }
  function isOff(id) { return !!(data().songOff || {})[id]; }
  function change(fn) {
    if (!C) return Promise.reject(new Error("保存の部品が読めない"));
    return C.update("gallery", fn, cur || undefined).then(function (r) { cur = { data: r.data, rev: r.rev }; notify(); return r; });
  }
  function toggleFav(id) { var v = !isFav(id); return change(function (d) { d.songFav = d.songFav || {}; d.songFav[id] = v; }); }
  function toggleOff(id) { var v = !isOff(id); return change(function (d) { d.songOff = d.songOff || {}; if (v) d.songOff[id] = true; else delete d.songOff[id]; }); }
  function notify() { listeners.forEach(function (f) { f(); }); }
  var ready = (C ? C.load("gallery") : Promise.resolve({ data: {}, rev: "" })).then(function (r) { cur = r; }).catch(function () { cur = null; });

  window.HubPlayer = { ready: ready, isFav: isFav, isOff: isOff, toggleFav: toggleFav, toggleOff: toggleOff, onChange: function (f) { listeners.push(f); } };
})();
