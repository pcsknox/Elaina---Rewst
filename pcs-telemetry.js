/*
 * pcs-telemetry.js  (PCS app event logger, v0.1 - proof of concept)
 *
 * Loaded as an External JS library. It does nothing until a page's Page Script calls:
 *
 *   PCSLog.init({
 *     app: 'technician-portal',
 *     user: USER,                       // Rewst USER object (name, email)
 *     send: (events) => rewst.runWorkflow('app-event-logger-log-batch', { events })
 *   });
 *
 * Logs: page_view, click (buttons/links/[data-track]), select_change (which control + chosen option).
 * Never logs typed text. Never throws. Safe to call init() more than once per page.
 */
(function () {
  'use strict';
  if (window.PCSLog) return;

  var MAX_QUEUE = 200;
  var FLUSH_MS = 15000;
  var state = null;

  function dayET(d) {
    try {
      return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(d); // YYYY-MM-DD
    } catch (e) { return d.toISOString().slice(0, 10); }
  }

  function uuid() {
    try { return crypto.randomUUID(); } catch (e) {
      return 'e' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
    }
  }

  function clip(s, n) {
    s = (s == null ? '' : String(s)).replace(/\s+/g, ' ').trim();
    return s.length > n ? s.slice(0, n - 1) + '…' : s;
  }

  // tiles/links often hold a name plus badges and tags; the first line is the name
  function firstLine(s) {
    var parts = String(s || '').split(/\r?\n/);
    for (var i = 0; i < parts.length; i++) { if (parts[i].trim()) return parts[i]; }
    return '';
  }

  function push(type, target, label, meta) {
    if (!state) return;
    var now = new Date();
    state.queue.push({
      id: uuid(),
      ts: now.toISOString(),
      day: dayET(now),
      app: state.app,
      page: state.page(),
      user: state.userName,
      email: state.userEmail,
      type: type,
      target: clip(target, 80),
      label: clip(label, 80),
      meta: meta || {}
    });
    if (state.queue.length > MAX_QUEUE) state.queue.splice(0, state.queue.length - MAX_QUEUE);
  }

  function flush() {
    if (!state || state.sending || !state.queue.length) return;
    var batch = state.queue.splice(0, state.queue.length);
    state.sending = true;
    var done = function (ok) {
      state.sending = false;
      if (!ok && state) {
        // one retry round: put the batch back (bounded by MAX_QUEUE), drop on second failure
        if (!state.retried) { state.retried = true; state.queue = batch.concat(state.queue).slice(-MAX_QUEUE); }
        else { state.retried = false; }
      } else { state.retried = false; }
    };
    try {
      var p = state.send(batch);
      if (p && typeof p.then === 'function') {
        p.then(function (r) { done(!(r && r.error)); }, function () { done(false); });
      } else { done(true); }
    } catch (e) { done(false); }
  }

  function describe(el) {
    var id = el.id || '';
    var tracked = el.getAttribute && el.getAttribute('data-track');
    var tag = (el.tagName || '').toLowerCase();
    // a <select>'s innerText is every option glued together, so label it by name/id instead
    var label = (el.getAttribute && (el.getAttribute('data-track-label') || el.getAttribute('aria-label'))) ||
      (tag === 'select' ? (el.name || el.id || 'select') : firstLine(el.innerText) || el.value || el.title || '');
    var target = tracked || id || (tag + (el.className && typeof el.className === 'string' ? '.' + el.className.split(/\s+/)[0] : ''));
    return { target: target, label: label, tag: tag, href: tag === 'a' ? el.getAttribute('href') : null };
  }

  function onClick(ev) {
    try {
      var el = ev.target && ev.target.closest ? ev.target.closest('button, a, [role="button"], [data-track], summary, label[for]') : null;
      if (!el) return;
      var d = describe(el);
      var meta = {};
      // keep the link but never the client org: /organizations/<id>/ becomes /organizations/*/ ; drop query strings
      if (d.href) meta.href = clip(String(d.href).split('?')[0].replace(/\/organizations\/[0-9a-f-]+/i, '/organizations/*'), 120);
      push('click', d.target, d.label, meta);
    } catch (e) { /* never break the page */ }
  }

  function onChange(ev) {
    try {
      var el = ev.target;
      if (!el || el.tagName !== 'SELECT') return; // selects only: never text inputs
      var d = describe(el);
      var opt = el.options && el.options[el.selectedIndex];
      push('select_change', d.target, d.label, { option: clip(opt ? opt.text : '', 80) });
    } catch (e) { /* ignore */ }
  }

  function init(opts) {
    try {
      if (state) { if (opts && opts.page) state.page = opts.page; return; }
      opts = opts || {};
      // builder preview sessions are not real usage: the preview document title is "App runtime preview"
      if (/^App runtime preview/i.test(document.title || '')) return;
      var u = opts.user || {};
      state = {
        app: opts.app || 'unknown-app',
        userName: u.name || u.email || 'unknown',
        userEmail: u.email || '',
        send: opts.send,
        page: typeof opts.page === 'function' ? opts.page : function () { return opts.pagePath || '/'; }, // 'location' is blocked in the app sandbox, so pass pagePath from the Page Script
        queue: [],
        sending: false,
        retried: false
      };
      if (typeof state.send !== 'function') { state = null; return; }
      document.addEventListener('click', onClick, true);
      document.addEventListener('change', onChange, true);
      setInterval(flush, FLUSH_MS);
      document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') flush(); });
      window.addEventListener('pagehide', flush);
      push('page_view', state.page(), document.title || '', {});
      flush(); // send the first page_view right away so a proof run shows data quickly
    } catch (e) { /* ignore */ }
  }

  window.PCSLog = {
    init: init,
    flush: flush,
    track: function (type, target, label, meta) { push(type || 'custom', target, label, meta); },
    _state: function () { return state; }
  };
})();
