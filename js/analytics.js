// ─── Anonymous page-view counter (GoatCounter) ────────
// Same counter as the rest of the MakerLens family (see MakerLens Assets
// js/analytics.js and https://makerlens.kokoroou.com/assets/privacy.html#analytics).
// Sends ONE request per page load to GoatCounter's documented /count endpoint
// (https://www.goatcounter.com/help/pixel). No cookies, no localStorage,
// no fingerprinting. GoatCounter does not store IP addresses.
//
// Sent:       page path, referrer, and the traffic-source query params below.
// NEVER sent: file or folder names, game titles, map/event names, dialogue or
//             any other game data. Do not add any of those here (CLAUDE.md).
//
// Events: countEvent(name) (sent as 'ev-' + name: the page code comes first) counts one of the fixed names in EVENTS: how a game was opened and
// whether that worked, the engine family, which features were used and the switch to MakerLens
// Assets. Only the name is sent (never a file, map or event name, text or search words). Opening a
// game (the open-* and engine-* names in EACH) is counted every time, up to MAX_EACH per page load,
// so open-ok counts games opened; every other name at most ONCE per page load ("page loads where
// this happened"). It returns a Promise that resolves once the request has been answered (or after
// 400 ms), so a page that navigates right after can wait. A script error of this page counts as
// js-error (the name only, never the message: it can hold a file name).
//
// The Content-Security-Policy in index.html allows only this host in img-src.
var countEvent = function () { return Promise.resolve(); };
(function () {
  'use strict';
  var GC_ENDPOINT = 'https://makerlens.goatcounter.com/count';
  var PUBLIC_HOST = 'makerlens.kokoroou.com';
  // Every name goes out with the page code in front, so the counter tells the tools apart:
  // 'ev-' = MakerLens Events, 'as-' = MakerLens Assets (e.g. ev-open-ok, as-open-ok).
  var PAGE = 'ev-';
  var EVENTS = [
    // How a game was opened (the way, never what): folder picker, folder or file drop,
    // <input webkitdirectory>, a Game.rgss3a-style archive, data files picked one by one, game link, handed over from Assets.
    'open-picker', 'open-drop', 'open-input', 'open-archive', 'open-files', 'open-link', 'open-handoff',
    // How it ended. nomedia = the picked folder holds no game data (wrong folder picked); the other
    // fail kinds are Report.kind() (js/report.js), the word the error box shows the user.
    'open-ok', 'open-cancel', 'open-fail-nomedia', 'open-fail-permission', 'open-fail-read', 'open-fail-memory',
    'open-fail-network', 'open-fail-format', 'open-fail-other',
    // The folder picker is missing in this browser (Firefox, Safari, Android): the fallback runs.
    'picker-unsupported',
    // Engine family of an opened game (mvmz: MV or MZ, 2k: 2000 or 2003, not told apart).
    'engine-mv', 'engine-mz', 'engine-mvmz', 'engine-xp', 'engine-vx', 'engine-vxace', 'engine-2k', 'engine-2000', 'engine-2003', 'engine-other',
    // Features used.
    'graph-view', 'scene-preview', 'save-used', 'search-used',
    // The feedback card (js/feedback.js): only that it was shown, skipped or answered, never the rating or text.
    'feedback-shown', 'feedback-skipped', 'feedback-sent', 'switch-to-assets',
    // A script error in this page (not in a browser extension): that one happened, nothing more.
    'js-error'
  ];
  // Counted each time (opening a game), up to MAX_EACH per name and page load; the rest once.
  var EACH = /^(open|engine)-/, MAX_EACH = 30;
  var sent = {};
  // Query params GoatCounter reads as traffic source / campaign. Nothing else is sent.
  var SOURCE_PARAMS = ['utm_source', 'ref', 'src', 'source', 'utm_campaign', 'campaign'];

  // Only count the public site, not local copies or previews.
  if (location.hostname !== PUBLIC_HOST) return;
  // Respect Do Not Track / Global Privacy Control.
  if (navigator.doNotTrack === '1' || navigator.globalPrivacyControl) return;

  var here = new URLSearchParams(location.search), q = new URLSearchParams();
  SOURCE_PARAMS.forEach(function (k) { if (here.get(k)) q.set(k, here.get(k)); });

  var params = new URLSearchParams({
    p: location.pathname,
    r: document.referrer,
    rnd: Math.random().toString(36).slice(2)
  });
  if (q.toString()) params.set('q', '?' + q.toString());
  new Image().src = GC_ENDPOINT + '?' + params.toString();

  countEvent = function (name) {
    if (EVENTS.indexOf(name) < 0 || (sent[name] || 0) >= (EACH.test(name) ? MAX_EACH : 1)) return Promise.resolve();
    sent[name] = (sent[name] || 0) + 1;
    return new Promise(function (resolve) {
      var img = new Image();
      img.onload = img.onerror = function () { resolve(); };
      setTimeout(resolve, 400);
      img.src = GC_ENDPOINT + '?' + new URLSearchParams({
        p: PAGE + name, t: PAGE + name, e: 'true', rnd: Math.random().toString(36).slice(2)
      }).toString();
    });
  };

  // Script errors of this page only (an extension's errors come from another file or origin).
  if (typeof addEventListener === 'function') {
    var mine = function (file) { return !file || String(file).indexOf(location.origin) === 0; };
    addEventListener('error', function (e) { if (e && !(e.target && e.target.tagName) && mine(e.filename)) countEvent('js-error'); });
    addEventListener('unhandledrejection', function () { countEvent('js-error'); });
  }
}());
