// ==UserScript==
// @name         My Blocker（iPad 版・ウェブの広告除去）
// @namespace    mobile-hub
// @version      0.1.0
// @description  よくある広告枠・画面に張り付く広告・勝手に開く広告タブを、どのサイトでもまとめて消す
// @match        *://*/*
// @exclude-match *://*.youtube.com/*
// @exclude-match *://*.youtube-nocookie.com/*
// @exclude-match *://ishi-private.github.io/*
// @exclude-match *://accounts.google.com/*
// @exclude-match *://appleid.apple.com/*
// @exclude-match *://challenges.cloudflare.com/*
// @exclude-match *://*.paypal.com/*
// @exclude-match *://*.stripe.com/*
// @run-at       document-start
// @grant        none
// @updateURL    https://ishi-private.github.io/mobile-hub/tools/web-ad-remover.user.js
// @downloadURL  https://ishi-private.github.io/mobile-hub/tools/web-ad-remover.user.js
// ==/UserScript==

// iPad の Safari 用（無料アプリ「Userscripts」）。YouTube は別のスクリプト（yt-ad-speed.user.js）が受け持つ。
//  1. 広告枠を消す: 大手の広告網が使う決まった目印（id・class・iframe の配信元）だけを見る。「ad」を含むだけの曖昧な名前では消さない（本文を消さないため）
//  2. 画面に張り付く広告: 中身が広告の iframe だけの固定表示の箱を、外枠ごと消す
//  3. 勝手に開く広告タブ: 広告網の URL を開く window.open と、リンクでもボタンでもない所を押したときに別サイトを開く window.open を止める。
//     止めたときは画面下に知らせを出し、「開く」で開ける（間違って止めたときのため）
//  4. 画面全体を覆う透明なリンク（どこを押しても広告に飛ぶ）を外す
//  - サイトごとに止められる: アドレスの最後に #adoff を付けて開くとそのサイトでは動かない。#adon で戻る
//  - 通信はしない（何も送らない・外から一覧を読まない）。設定はそのサイトの localStorage だけ
//  - 広告の読み込み自体は止められない（ユーザースクリプトの限界）。通信ごと止めたいときは Safari のコンテンツブロッカーを使う
(function () {
  'use strict';
  if (window.__mbWebAd) return;
  window.__mbWebAd = true;

  var KEY = 'mb-web-ad-off', TOP = window === window.top;
  var off = false;
  try {
    if (/#adoff$/.test(location.hash)) localStorage.setItem(KEY, '1');
    if (/#adon$/.test(location.hash)) localStorage.removeItem(KEY);
    off = localStorage.getItem(KEY) === '1';
  } catch (_) {}
  if (off) return;

  // 広告の配信元（このドメインとその下）
  var HOSTS = ('doubleclick.net googlesyndication.com googleadservices.com adtrafficquality.google amazon-adsystem.com adnxs.com criteo.com criteo.net ' +
    'taboola.com outbrain.com rubiconproject.com pubmatic.com openx.net casalemedia.com smartadserver.com teads.tv mgid.com revcontent.com ' +
    'popin.cc i-mobile.co.jp nend.net fluct.jp adingo.jp gsspat.jp genieesspv.jp ad-stir.com microad.jp microad.net zucks.net gmossp-sp.jp ' +
    'impact-ad.jp socdm.com logly.co.jp adtdp.com ladsp.com gliacloud.com ' +
    'exoclick.com exosrv.com exdynsrv.com juicyads.com trafficjunky.net trafficstars.com tsyndicate.com ero-advertising.com ' +
    'popads.net popcash.net propellerads.com propeller-tracking.com rtmark.net onclickads.net adsterra.com highperformanceformat.com ' +
    'profitablecpmratenetwork.com acscdn.com adexchangerapid.com hilltopads.net clickadu.com bidgear.com wpadmngr.com').split(' ');
  function isAdHost(h) {
    h = (h || '').toLowerCase();
    return HOSTS.some(function (d) { return h === d || h.slice(-d.length - 1) === '.' + d; });
  }
  function urlOf(u) { try { return new URL(u, location.href); } catch (_) { return null; } }
  function isAdUrl(u) { u = urlOf(u); return !!u && /^https?:$/.test(u.protocol) && isAdHost(u.hostname); }
  // 同じサイトか（最後の2つ、co.jp などは3つで比べる）
  function site(h) { var p = h.split('.'), n = /^(co|ne|or|go|ac|com|net|org)$/.test(p[p.length - 2] || '') && p[p.length - 1].length === 2 ? 3 : 2; return p.slice(-n).join('.'); }
  function foreign(u) { u = urlOf(u); return !!u && /^https?:$/.test(u.protocol) && site(u.hostname) !== site(location.hostname); }

  // ── 1. 決まった目印の広告枠 ──
  var SEL = [
    'ins.adsbygoogle', 'ins[id^="gpt_unit_"]', '[id^="div-gpt-ad"]', '[id^="google_ads_iframe"]', 'amp-ad', 'amp-embed[type="taboola"]', 'amp-sticky-ad',
    '[id^="taboola-"]', '.trc_related_container', '.OUTBRAIN', '.ob-widget', '[id^="mgid_"]', '._popIn_recommend', '[id^="_popIn_recommend"]', '[id^="logly-lift"]',
    '#ap-outstream-hybrid-wrapper', '[data-gc-instream-floater-state]', '.gliaplayer-container', '#gn_interstitial_area', '[id^="geniee_overlay"]', '.adsbyexoclick',
    '[id^="criteo-"]', '[data-criteo-id]'
  ].concat(HOSTS.map(function (d) { return 'iframe[src*="//' + d + '/"],iframe[src*=".' + d + '/"]'; }));
  function addCss() {
    var root = document.head || document.documentElement;
    if (!root) return false;
    var st = document.createElement('style');
    st.id = 'mb-web-ad-css';
    st.textContent = SEL.map(function (s) { return s + '{display:none!important}'; }).join('\n');
    root.appendChild(st);
    return true;
  }
  if (!addCss()) new MutationObserver(function (_, ob) { if (addCss()) ob.disconnect(); }).observe(document, { childList: true });

  function hide(el) { el.style.setProperty('display', 'none', 'important'); el.setAttribute('data-mb-ad', '1'); }
  var ADS = 'ins.adsbygoogle,ins[id^="gpt_unit_"],[id^="div-gpt-ad"],[id^="google_ads_iframe"],[id^="geniee_overlay"],iframe';
  function isAdEl(el) { return el.tagName === 'IFRAME' ? isAdUrl(el.src) || /^google_ads_iframe/.test(el.id) : true; }

  // 広告だけが入った箱か（文字・画像・入力欄・動画・ほかの iframe が無い）。「広告」「PR」「×」などの札だけは無視する
  function onlyAd(box) {
    var t = (box.innerText || '').replace(/\s/g, '');
    if (t && !/^(広告|PR|AD|ADVERTISEMENT|スポンサー(ド)?(リンク)?|閉じる|×|✕|x|close)+$/i.test(t)) return false;
    return !Array.prototype.some.call(box.querySelectorAll('img,video,canvas,input,textarea,select,form,nav,iframe'), function (e) {
      if (e.closest('[data-mb-ad]') || (e.tagName === 'IFRAME' && isAdEl(e))) return false;
      var r = e.getBoundingClientRect();
      return r.width > 40 && r.height > 40;
    });
  }
  // ── 2. 張り付く広告は外枠ごと ──
  function sweepAds() {
    Array.prototype.forEach.call(document.querySelectorAll(ADS), function (el) {
      if (el.hasAttribute('data-mb-ad') || !isAdEl(el)) return;
      hide(el);
      for (var p = el.parentElement, n = 0; p && p !== document.body && p !== document.documentElement && n < 6; p = p.parentElement, n++) {
        var pos = getComputedStyle(p).position;
        if (pos !== 'fixed' && pos !== 'sticky') continue;
        if (onlyAd(p)) hide(p);
        break;
      }
    });
  }
  // ── 4. 画面全体を覆う透明なリンク ──
  function sweepCovers() {
    if (!TOP || !document.elementFromPoint) return;
    var w = innerWidth, h = innerHeight, seen = [];
    [[.5, .5], [.25, .3], [.75, .7]].forEach(function (q) {
      var e = document.elementFromPoint(w * q[0], h * q[1]);
      if (e && seen.indexOf(e) < 0) seen.push(e);
    });
    seen.forEach(function (e) {
      if (e === document.body || e === document.documentElement) return;
      var a = e.closest('a[href]'), ad = (a && foreign(a.href)) || (e.tagName === 'IFRAME' && isAdUrl(e.src));
      if (!ad) return;
      var box = a || e, r = box.getBoundingClientRect(), cs = getComputedStyle(box);
      if ((cs.position !== 'fixed' && cs.position !== 'absolute') || r.width < w * .85 || r.height < h * .85) return;
      if ((box.innerText || '').trim() || box.querySelector('img,video,svg,canvas')) return;  // 中身が見えるものは外さない
      hide(box);
    });
  }

  // ── 3. 勝手に開く広告タブ ──
  var press = { at: 0, ok: false, href: '' };
  ['pointerdown', 'mousedown', 'touchstart', 'click', 'keydown'].forEach(function (t) {
    window.addEventListener(t, function (e) {
      if (!e.isTrusted) return;
      var el = e.target && e.target.closest ? e.target : null;
      var a = el && el.closest('a[href]');
      // リンク・ボタン・入力欄など、押して何かが開いてもおかしくない所か
      var r = el && el.getBoundingClientRect(), small = !!r && r.width * r.height < innerWidth * innerHeight * .3;
      press = { at: Date.now(), href: a ? a.href : '', ok: !!(small && getComputedStyle(el).cursor === 'pointer') || !!(el && el.closest('a[href],button,input,select,label,summary,[role="button"],[role="link"],[role="menuitem"],[onclick]:not(body):not(html)')) };
    }, { capture: true, passive: true });
  });
  var nativeOpen = window.open;
  window.open = function (u) {
    var url = u == null ? '' : String(u);
    var bad = url && (isAdUrl(url) || (foreign(url) && !press.ok));
    if (!bad) return nativeOpen.apply(window, arguments);
    notice(url);
    return null;
  };
  // 広告網へ飛ばす透明リンクなどのクリック
  window.addEventListener('click', function (e) {
    var a = e.target && e.target.closest && e.target.closest('a[href]');
    if (!a || !isAdUrl(a.href) || (a.innerText || '').trim() || a.querySelector('img,svg,video')) return;
    e.preventDefault(); e.stopImmediatePropagation(); notice(a.href);
  }, true);
  // Google の全画面広告: 広告枠を消すとリンク先へ進めなくなるので、押したリンクへそのまま進む
  window.addEventListener('hashchange', function () {
    if (location.hash === '#google_vignette' && press.href && Date.now() - press.at < 5000) location.href = press.href;
  });

  var bar = null, barT = 0;
  function notice(url) {
    if (!TOP || !document.body) return;
    if (bar) bar.remove();
    var u = urlOf(url);
    bar = document.createElement('div');
    bar.style.cssText = 'all:initial;position:fixed;left:50%;bottom:18px;transform:translateX(-50%);z-index:2147483647;display:flex;gap:10px;align-items:center;max-width:90vw;box-sizing:border-box;padding:8px 12px;border-radius:10px;background:#14161c;color:#e8e8ea;font:13px/1.5 -apple-system,sans-serif;box-shadow:0 4px 18px rgba(0,0,0,.4)';
    var t = document.createElement('span');
    t.textContent = '別サイトが勝手に開くのを止めました（' + (u ? u.hostname : '') + '）';
    var b = document.createElement('button');
    b.type = 'button'; b.textContent = '開く';
    b.style.cssText = 'all:initial;cursor:pointer;color:#ffb36b;font:700 13px -apple-system,sans-serif;padding:6px;white-space:nowrap';
    b.addEventListener('click', function (e) { e.stopPropagation(); nativeOpen.call(window, url, '_blank', 'noopener'); bar.remove(); });
    bar.appendChild(t); bar.appendChild(b); document.body.appendChild(bar);
    clearTimeout(barT); barT = setTimeout(function () { if (bar) bar.remove(); }, 5000);
  }

  // ── 後から差し込まれる広告 ──
  var due = 0, last = 0;
  function sweep() { due = 0; last = Date.now(); try { sweepAds(); sweepCovers(); } catch (_) {} }
  function later() { if (!due) due = setTimeout(sweep, Math.max(60, 500 - (Date.now() - last))); }
  function begin() {
    sweep();
    new MutationObserver(later).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['src'] });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', begin); else begin();
  window.addEventListener('load', later);
})();
