/**
 * Inflowave Heatmaps — client-side tracking script (E3)
 *
 * Tracks clicks, scroll depth, mouse movement (optional), rage clicks,
 * and page exit. Buffers events in memory and flushes every 2s or 50 events.
 *
 * Configuration (set BEFORE loading this script). Two forms:
 *   // Recommended — a single opaque pixel id (like a Meta Pixel id):
 *   window._iwpx = 'pixel-id-here';
 *
 *   // Legacy — full config object (still supported):
 *   window._hmConfig = {
 *     apiUrl:         'https://api.inflowave.io/api/heatmaps',  // optional
 *     projectId:      'pixel-id-here',                          // required
 *     agencyClientId: 123,                                      // optional (resolved server-side from the pixel id)
 *     trackMovement:  true,                                     // optional, default TRUE (set false to opt out)
 *   };
 */
(function () {
  'use strict';

  // ── Config ───────────────────────────────────────────────────────────────
  // The pixel is identified by a single opaque id (window._iwpx). The tenant is
  // resolved server-side from that id, so the snippet never carries the agency
  // id. window._hmConfig is the legacy shape and still works.
  var cfg = window._hmConfig || {};
  var PROJECT_ID       = cfg.projectId || window._iwpx || null;
  var AGENCY_CLIENT_ID = cfg.agencyClientId || null;  // optional; server resolves from PROJECT_ID

  // ── Guard ────────────────────────────────────────────────────────────────
  if (!PROJECT_ID && !AGENCY_CLIENT_ID) return;

  // Default ingestion base is the clean dedicated pixel domain (like Meta's
  // connect.facebook.net) — no internal api/heatmaps names on customer sites.
  // Legacy installs that set apiUrl keep using it.
  var BASE             = (cfg.apiUrl || 'https://t.inflowave.io').replace(/\/$/, '');

  // Respect prefers-reduced-motion: disable mousemove tracking if user prefers reduced motion
  var _prefersReducedMotion = (
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
  // Movement (mouse-move) heatmaps are ON by default, like Hotjar / MS Clarity —
  // otherwise the Movement tab is always empty (nobody sets trackMovement). Set
  // trackMovement:false in the config to opt out. Still sampled (MOVEMENT_SAMPLE)
  // and suppressed under prefers-reduced-motion.
  var TRACK_MOVEMENT   = cfg.trackMovement !== false && !_prefersReducedMotion;

  var EVENTS_URL       = BASE + '/events';
  var SESSION_INIT_URL = BASE + '/sessions/init';
  // Conversions go to the pixel domain even for a legacy install whose apiUrl
  // is the gateway path: only /events, /sessions/init and /replay are public
  // there, and the pixel domain reaches this same service directly.
  var CONVERSION_URL   = (BASE.indexOf('/api/heatmaps') !== -1 ? 'https://t.inflowave.io' : BASE) + '/conversions';
  var FLUSH_INTERVAL   = 1000;  // ms — short so even brief preview visits flush ≥1 batch
  var FLUSH_BATCH      = 50;    // flush when buffer reaches this many events
  var MAX_BATCH        = 100;   // max events per POST request
  var MOVEMENT_SAMPLE  = 100;   // ms between mousemove samples
  var PAGE_URL         = window.location.href;

  // ── UUID v4 ──────────────────────────────────────────────────────────────
  function _uuid() {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) {
      return crypto.randomUUID();
    }
    var buf = new Uint8Array(16);
    crypto.getRandomValues(buf);
    buf[6] = (buf[6] & 0x0f) | 0x40; // version 4
    buf[8] = (buf[8] & 0x3f) | 0x80; // variant 1
    var hex = '';
    for (var i = 0; i < 16; i++) hex += ('0' + buf[i].toString(16)).slice(-2);
    return (
      hex.slice(0, 8) + '-' + hex.slice(8, 12) + '-' +
      hex.slice(12, 16) + '-' + hex.slice(16, 20) + '-' + hex.slice(20)
    );
  }

  // ── Session / visitor IDs ─────────────────────────────────────────────────
  var sessionId = sessionStorage.getItem('_hm_sid');
  if (!sessionId) {
    sessionId = _uuid();
    try { sessionStorage.setItem('_hm_sid', sessionId); } catch (e) { /* quota */ }
  }

  var visitorId = localStorage.getItem('_hm_vid');
  if (!visitorId) {
    visitorId = _uuid();
    try { localStorage.setItem('_hm_vid', visitorId); } catch (e) { /* quota */ }
  }

  // ── Public API (window._hm) ───────────────────────────────────────────────
  // Lets first-party surfaces (Inflowave form/booking embeds, and the
  // customer's own code) read the anonymous visitor id so it can be bound to a
  // lead server-side (see forms _schedule_pixel_identify). Binding to a lead is
  // ALWAYS done server-side from a trusted moment (form submit / booking) — the
  // pixel never claims a lead identity itself, so there's no client spoof path.
  var _traits = {};
  window._hm = window._hm || {};
  window._hm.getVisitorId = function () { return visitorId; };
  window._hm.identify = function (traits) {
    // Stash traits for embeds to forward with the identifying action. This does
    // NOT bind on its own — the trusted server-side moment performs the bind.
    if (traits && typeof traits === 'object') {
      for (var k in traits) { if (Object.prototype.hasOwnProperty.call(traits, k)) _traits[k] = traits[k]; }
    }
    return visitorId;
  };
  window._hm.getTraits = function () { return _traits; };

  // ── State ─────────────────────────────────────────────────────────────────
  var _buffer       = [];
  var _sessionStart = Date.now();
  var _maxScrollY   = 0;
  var _stopped      = false;

  function _elapsed() {
    return Date.now() - _sessionStart;
  }

  // ── CSS selector helper ───────────────────────────────────────────────────
  // Returns a short, stable selector: id > class+tag > tag, max depth 3
  function getSelector(el) {
    if (!el || !el.tagName) return '';
    try {
      var parts  = [];
      var node   = el;
      var depth  = 0;

      while (node && node.tagName && depth < 3) {
        var tag = node.tagName.toLowerCase();
        if (node.id) {
          parts.unshift('#' + node.id);
          break; // id is unique — stop climbing
        }
        var cls = '';
        if (node.className && typeof node.className === 'string') {
          var first = node.className.trim().split(/\s+/)[0];
          if (first) cls = '.' + first;
        }
        parts.unshift(tag + cls);
        node = node.parentElement;
        depth++;
      }

      return parts.join(' > ').slice(0, 200);
    } catch (e) {
      return '';
    }
  }

  // ── Viewport dimensions (captured per event — viewport can change on resize) ──
  function _viewportWidth() {
    return (
      (document.documentElement && document.documentElement.clientWidth) ||
      window.innerWidth ||
      0
    );
  }
  function _viewportHeight() {
    return (
      (document.documentElement && document.documentElement.clientHeight) ||
      window.innerHeight ||
      0
    );
  }

  // ── Event builder helpers ─────────────────────────────────────────────────
  function _evt(type, overrides) {
    var base = {
      event_type:       type,
      x:                null,
      y:                null,
      scroll_y:         null,
      element_selector: null,
      element_text:     null,
      timestamp_ms:     _elapsed(),
      viewport_width:   _viewportWidth(),
      viewport_height:  _viewportHeight(),
      metadata:         {},
    };
    for (var k in overrides) {
      if (Object.prototype.hasOwnProperty.call(overrides, k)) {
        base[k] = overrides[k];
      }
    }
    return base;
  }

  // ── Buffer + flush ────────────────────────────────────────────────────────
  function _push(evt) {
    if (_stopped) return;
    _buffer.push(evt);
    if (_buffer.length >= FLUSH_BATCH) _flush(false);
  }

  function _flush(isFinal) {
    if (!_buffer.length) return;

    // Drain buffer in MAX_BATCH-sized chunks
    while (_buffer.length > 0) {
      var chunk   = _buffer.splice(0, MAX_BATCH);
      var payload = JSON.stringify({
        session_id: sessionId,
        visitor_id: visitorId,
        page_url:   PAGE_URL,
        events:     chunk,
      });

      if (isFinal && typeof navigator.sendBeacon === 'function') {
        try {
          navigator.sendBeacon(EVENTS_URL, new Blob([payload], { type: 'application/json' }));
        } catch (e) { /* silent */ }
        // For final flush use sendBeacon for all chunks; can't retry on unload
        continue;
      }

      _sendXhr(payload, false);
    }
  }

  function _sendXhr(payload, isRetry) {
    try {
      var xhr = new XMLHttpRequest();
      xhr.open('POST', EVENTS_URL, true);
      xhr.setRequestHeader('Content-Type', 'application/json');
      xhr.timeout = 5000;
      xhr.onerror = function () {
        if (!isRetry) {
          setTimeout(function () { _sendXhr(payload, true); }, 5000);
        }
        // Drop silently after one retry — NEVER block the page
      };
      xhr.send(payload);
    } catch (e) { /* silent */ }
  }

  // ── Rage click detection ──────────────────────────────────────────────────
  // Track per-selector click timestamps. When 3+ clicks within 1000ms on same
  // selector: emit rage_click and suppress the individual click events for that burst.
  var _rageMap     = {};   // selector -> [timestamp, ...]
  var _ragePending = {};   // selector -> [buffered click events] during accumulation

  function _checkRageClick(selector, clickEvt) {
    var now      = Date.now();
    var times    = _rageMap[selector] || [];
    var pending  = _ragePending[selector] || [];

    // Prune timestamps older than 1000ms
    times   = times.filter(function (t) { return now - t < 1000; });
    pending = pending.filter(function (e) { return now - (e._absTime || 0) < 1000; });

    times.push(now);
    clickEvt._absTime = now;
    pending.push(clickEvt);

    _rageMap[selector]    = times;
    _ragePending[selector] = pending;

    if (times.length >= 3) {
      // Rage click detected — emit rage_click, suppress individual click events
      // Remove the pending individual clicks from the buffer
      _buffer = _buffer.filter(function (e) {
        return pending.indexOf(e) === -1;
      });

      _push(_evt('rage_click', {
        x:                clickEvt.x,
        y:                clickEvt.y,
        element_selector: selector,
        metadata:         { click_count: times.length },
      }));

      // Reset accumulation for this selector
      delete _rageMap[selector];
      delete _ragePending[selector];
      return true; // rage click was emitted
    }

    return false; // normal click, emit as-is
  }

  // A "dead click" is a click on something that isn't actionable (no link,
  // button, input, handler, or pointer affordance up the ancestor chain) — a
  // frustration signal (user expected something to happen, nothing did).
  var _INTERACTIVE_TAGS = { A: 1, BUTTON: 1, INPUT: 1, SELECT: 1, TEXTAREA: 1, LABEL: 1, SUMMARY: 1, OPTION: 1, VIDEO: 1, AUDIO: 1 };
  function _isInteractive(el) {
    var hops = 0;
    while (el && el.nodeType === 1 && hops < 6) {
      if (_INTERACTIVE_TAGS[el.tagName]) return true;
      var role = el.getAttribute && el.getAttribute('role');
      if (role && /^(button|link|checkbox|radio|tab|menuitem|switch|option)$/.test(role)) return true;
      if (el.hasAttribute && (el.hasAttribute('onclick') || el.hasAttribute('href'))) return true;
      if (el.getAttribute && el.getAttribute('contenteditable') === 'true') return true;
      try { if (el.tabIndex >= 0 && el.tagName !== 'BODY') return true; } catch (e) { /* noop */ }
      try {
        var cur = getComputedStyle(el).cursor;
        if (cur === 'pointer') return true;
      } catch (e2) { /* noop */ }
      el = el.parentElement;
      hops++;
    }
    return false;
  }

  // ── Click tracking ────────────────────────────────────────────────────────
  function _onClick(e) {
    if (_stopped) return;
    var target   = e.target || {};
    var selector = getSelector(target);
    var text     = ((target.innerText || target.textContent || '').trim()).slice(0, 100);

    var clickEvt = _evt('click', {
      x:                e.clientX,
      y:                e.clientY,
      element_selector: selector,
      element_text:     text || null,
    });

    // Push the click first; rage detection may remove it from the buffer
    _push(clickEvt);

    // Rage click check — may suppress clickEvt and emit rage_click instead
    _checkRageClick(selector, clickEvt);

    // Dead-click detection (frustration signal). Independent of rage.
    try {
      if (!_isInteractive(target)) {
        _push(_evt('dead_click', {
          x:                e.clientX,
          y:                e.clientY,
          element_selector: selector,
        }));
      }
    } catch (e3) { /* never break click handling */ }
  }

  document.addEventListener('click', _onClick, { passive: true });

  // ── JavaScript error capture ──────────────────────────────────────────────
  // Log page errors the visitor hit (message + source only — no stack values /
  // PII). Rate-limited so a throwing render loop can't flood the buffer.
  var _errCount = 0;
  function _reportError(message, source, lineno) {
    if (_stopped || _errCount >= 20) return;
    _errCount++;
    try {
      _push(_evt('js_error', {
        metadata: {
          message: String(message || 'Error').slice(0, 300),
          source:  String(source || '').slice(0, 300),
          line:    lineno || null,
        },
      }));
    } catch (e) { /* noop */ }
  }
  window.addEventListener('error', function (ev) {
    _reportError(ev && ev.message, ev && ev.filename, ev && ev.lineno);
  });
  window.addEventListener('unhandledrejection', function (ev) {
    var r = ev && ev.reason;
    _reportError((r && (r.message || r)) || 'Unhandled promise rejection', '', null);
  });

  // ── Scroll tracking (debounced 500 ms) ────────────────────────────────────
  var _scrollTimer = null;

  function _onScroll() {
    if (_stopped) return;
    var sy = window.scrollY || window.pageYOffset || 0;
    if (sy > _maxScrollY) _maxScrollY = sy;

    clearTimeout(_scrollTimer);
    _scrollTimer = setTimeout(function () {
      _push(_evt('scroll', { scroll_y: sy }));
    }, 500);
  }

  window.addEventListener('scroll', _onScroll, { passive: true });

  // ── Mouse movement (sampled every 100 ms, only when enabled) ──────────────
  var _lastMoveSample = 0;

  function _onMouseMove(e) {
    if (_stopped) return;
    var now = Date.now();
    if (now - _lastMoveSample < MOVEMENT_SAMPLE) return;
    _lastMoveSample = now;
    _push(_evt('mousemove', { x: e.clientX, y: e.clientY }));
  }

  if (TRACK_MOVEMENT) {
    document.addEventListener('mousemove', _onMouseMove, { passive: true });
  }

  // ── Page exit ─────────────────────────────────────────────────────────────
  var _exitFired = false;

  function _onExit() {
    if (_exitFired) return;
    _exitFired = true;

    var scrollPct = 0;
    try {
      var docH = Math.max(
        document.body ? document.body.scrollHeight : 0,
        document.documentElement.scrollHeight
      );
      var viewH = window.innerHeight;
      scrollPct = docH > viewH
        ? Math.min(Math.round((_maxScrollY / (docH - viewH)) * 100), 100)
        : 100;
    } catch (e) { /* silent */ }

    _push(_evt('page_exit', {
      scroll_y: _maxScrollY,
      metadata: {
        scroll_depth_percent: scrollPct,
        duration_ms:          _elapsed(),
      },
    }));

    _flush(true);
  }

  // visibilitychange -> hidden is the ONLY terminal signal browsers actually
  // guarantee. beforeunload and pagehide below are best-effort: mobile Safari
  // and Chrome routinely discard a backgrounded tab without firing either, and
  // that is where page_exit was being lost. Measured on agency 5936, whose
  // traffic is 21.8% mobile: ONE page_exit across 1,567 events.
  //
  // page_exit is not a nice-to-have. scroll_depth_percent reaches the session
  // ONLY on this event, so no exit means no scroll depth at all — which is why
  // that agency's "Avg scroll depth" read 0% against 315 recorded scroll
  // events. The metric was never wrong; it was never fed.
  //
  // The previous note here said firing the one-shot _onExit on hide "would stop
  // all later final flushes". That is true only because the flag was never
  // cleared. Clearing it when the page comes BACK keeps both properties: every
  // hide emits an exit, and a visitor who returns and reads on still gets a
  // later, longer one.
  //
  // Repeat exits are safe for the consumer: _maxScrollY and _elapsed() are both
  // monotonic, so a later exit is always the better reading and last-wins and
  // max-wins agree.
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') {
      _onExit();
    } else {
      _exitFired = false;
    }
  });
  // pagehide fires reliably when an iframe is removed from the DOM or the page
  // enters the bfcache — beforeunload does NOT fire on iframe teardown in most
  // browsers, which is exactly the builder-preview case that lost every event.
  window.addEventListener('pagehide', function () { _onExit(); });
  window.addEventListener('beforeunload', function () { _onExit(); });

  // ── Periodic flush ────────────────────────────────────────────────────────
  var _flushInterval = setInterval(function () { _flush(false); }, FLUSH_INTERVAL);

  // ── Session init (fire-and-forget) ────────────────────────────────────────
  (function () {
    try {
      // Read UTM params from sessionStorage (set by tracking_injector or landing page)
      var utmRaw = sessionStorage.getItem('utm_params');
      var utmParams = utmRaw ? JSON.parse(utmRaw) : {};

      // Read fbclid from _fbc cookie (set by tracking_injector.py) or URL
      var fbclid = null;
      var fbcMatch = document.cookie.match(/(^|;)\s*_fbc=([^;]*)/);
      if (fbcMatch) {
        // _fbc format: fb.1.timestamp.fbclid — extract last segment
        var parts = fbcMatch[2].split('.');
        fbclid = parts.length >= 4 ? parts[3] : fbcMatch[2];
      }
      // Fallback: read from URL query string
      if (!fbclid) {
        var urlMatch = location.search.match(/[?&]fbclid=([^&]*)/);
        if (urlMatch) fbclid = decodeURIComponent(urlMatch[1]);
      }

      // Read ifw_click — the per-click id minted by the tracked-link redirect
      // (inflowave_links_backend), which knows WHICH LEAD clicked. This is the
      // bridge that turns an anonymous pixel visitor into a known lead: the
      // redirect appends ?ifw_click=<uuid> to the destination AND sets a
      // first-party 90-day JS-readable cookie, so we can pick it up from either.
      // URL wins (this exact tap); cookie is the fallback for return visits and
      // for landing pages that strip query params.
      var ifwClick = null;
      var ifwUrlMatch = location.search.match(/[?&]ifw_click=([^&]*)/);
      if (ifwUrlMatch) ifwClick = decodeURIComponent(ifwUrlMatch[1]);
      if (!ifwClick) {
        var ifwCookie = document.cookie.match(/(^|;)\s*ifw_click=([^;]*)/);
        if (ifwCookie && ifwCookie[2]) ifwClick = decodeURIComponent(ifwCookie[2]);
      }

      // Also capture UTM from URL if not in sessionStorage
      if (!utmParams.utm_source) {
        var sp = new URLSearchParams(location.search);
        ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'].forEach(function (k) {
          var v = sp.get(k);
          if (v) utmParams[k] = v;
        });
      }

      var initPayload = JSON.stringify({
        id:               sessionId,
        agency_client_id: AGENCY_CLIENT_ID,
        project_id:       PROJECT_ID,
        visitor_id:       visitorId,
        page_url:         PAGE_URL,
        referrer:         document.referrer || null,
        user_agent:       navigator.userAgent,
        screen_width:     screen.width,
        screen_height:    screen.height,
        utm_source:       utmParams.utm_source || null,
        utm_medium:       utmParams.utm_medium || null,
        utm_campaign:     utmParams.utm_campaign || null,
        utm_content:      utmParams.utm_content || null,
        utm_term:         utmParams.utm_term || null,
        fbclid:           fbclid || null,
        ifw_click:        ifwClick || null,
      });
      var xhr = new XMLHttpRequest();
      xhr.open('POST', SESSION_INIT_URL, true);
      xhr.setRequestHeader('Content-Type', 'application/json');
      xhr.timeout = 5000;
      // When the project has the replay add-on enabled, the server answers
      // {replay:true}. Only then do we load the (heavier) rrweb recorder — sites
      // without the extra never download it, so the base pixel stays light.
      //
      // DO NOT DELETE. This handler is the ONLY thing that starts session
      // replay. It was lost on 2026-07-31 when this file was redeployed from a
      // branch that predated the replay work, and replay capture silently died
      // for every real visitor for four days (only crawlers, replaying their own
      // cached copy of this script, kept producing recordings). There is a
      // regression test in tests/test_tracking_assets.py guarding it.
      xhr.onload = function () {
        try {
          if (xhr.status < 200 || xhr.status >= 300) return;
          var resp = JSON.parse(xhr.responseText || '{}');
          if (!resp || resp.replay !== true || window.__iwReplayStarted) return;
          window._iwReplay = {
            base:      BASE,
            projectId: PROJECT_ID,
            sessionId: sessionId,
            visitorId: visitorId
          };
          var rs = document.createElement('script');
          rs.src = BASE + '/replay.js';
          rs.async = true;
          (document.head || document.documentElement).appendChild(rs);
        } catch (e) { /* replay is best-effort; never break tracking */ }
      };
      xhr.send(initPayload);
    } catch (e) { /* silent */ }
  })();

  // ── Conversions ─────────────────────────────────────────────────────────
  // A page says this visitor converted: a checkout, a sign-up, an opt-in. The
  // server credits the video they watched and counts an order id once, so a
  // reload of the thank-you page is not a second sale.
  //
  // Three ways to fire one, so it works on any site:
  //   window._hm.conversion('purchase', { value: 99, currency: 'usd', order_id: 'A1' })
  //   window._iwConversion = { type: 'purchase', value: 99, order_id: 'A1' }  (set before this script)
  //   <meta name="inflowave:conversion" content="purchase" data-value="99" data-currency="usd" data-order-id="A1">
  var _CONV_TYPES = { purchase: 1, optin: 1, signup: 1, booking: 1, custom: 1 };
  function _conversion(type, opts) {
    try {
      type = String(type || 'purchase').toLowerCase();
      if (!_CONV_TYPES[type]) return false;
      opts = opts || {};
      var value = opts.value != null && opts.value !== '' ? Number(opts.value) : null;
      if (value != null && !(value >= 0)) value = null;
      var body = JSON.stringify({
        project_id: PROJECT_ID,
        session_id: sessionId,
        visitor_id: visitorId,
        type:       type,
        value:      value,
        currency:   opts.currency ? String(opts.currency).slice(0, 8) : null,
        order_id:   opts.order_id != null ? String(opts.order_id).slice(0, 200) : null,
        page_url:   window.location.href
      });
      // text/plain + keepalive: no CORS preflight, and it still lands if the
      // thank-you page redirects straight on.
      if (typeof fetch === 'function') {
        fetch(CONVERSION_URL, { method: 'POST', body: body, keepalive: true, mode: 'cors',
                                headers: { 'Content-Type': 'text/plain' } }).catch(function () {});
      } else if (navigator.sendBeacon) {
        navigator.sendBeacon(CONVERSION_URL, body);
      }
      return true;
    } catch (e) { return false; }
  }

  // Declared on the page: a queued object or a meta tag on a thank-you page.
  (function () {
    try {
      var q = window._iwConversion;
      if (q && typeof q === 'object') _conversion(q.type, q);
      var m = document.querySelector('meta[name="inflowave:conversion"]');
      if (m) {
        _conversion(m.getAttribute('content'), {
          value:    m.getAttribute('data-value'),
          currency: m.getAttribute('data-currency'),
          order_id: m.getAttribute('data-order-id')
        });
      }
    } catch (e) { /* never break the page */ }
  })();

  // ── Public API ────────────────────────────────────────────────────────────
  window._hm = {
    /**
     * Report a conversion for this visitor: 'purchase' | 'optin' | 'signup' |
     * 'booking' | 'custom', with optional { value, currency, order_id }.
     */
    conversion: _conversion,

    /**
     * Immediately flush any buffered events to the server.
     */
    flush: function () { _flush(false); },

    /**
     * Pause event collection without removing listeners.
     */
    pause: function () { _stopped = true; },

    /**
     * Resume event collection after a pause.
     */
    resume: function () { _stopped = false; },

    /**
     * Stop all tracking and remove event listeners.
     * Remaining buffered events are flushed before stopping.
     */
    stop: function () {
      if (_stopped) return;
      _flush(false);
      _stopped = true;
      clearInterval(_flushInterval);
      document.removeEventListener('click', _onClick);
      window.removeEventListener('scroll', _onScroll);
      if (TRACK_MOVEMENT) {
        document.removeEventListener('mousemove', _onMouseMove);
      }
    },
  };

})();
