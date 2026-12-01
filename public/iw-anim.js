(function(){
  "use strict";
  var root = document.documentElement;
  // Runs ASAP (script is in <head>, non-deferred) so the class lands BEFORE
  // first paint — this is what ENABLES the hide, so there's no flash of hidden
  // content and, if this script never runs, nothing is ever hidden.
  root.classList.add("iw-anim-on");
  var reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function init(){
  // Reveal on scroll (+ optional stagger via data-iw-delay in ms).
  var reveals = document.querySelectorAll(".iw-reveal,.iw-fade-in,.iw-fade-up,.iw-fade-left,.iw-fade-right,.iw-zoom,.iw-fade-down,.iw-zoom-out,.iw-flip-up,.iw-blur-in,.iw-bounce-in");
  var revealAll = function(){ for (var i=0;i<reveals.length;i++) reveals[i].classList.add("iw-in"); };
  if (reduce) {
    revealAll();
  } else if ("IntersectionObserver" in window) {
    var io = new IntersectionObserver(function(entries){
      entries.forEach(function(e){
        if (e.isIntersecting){
          var d = parseInt(e.target.getAttribute("data-iw-delay")||"0",10)||0;
          if (d) e.target.style.transitionDelay = d + "ms";
          e.target.classList.add("iw-in");
          io.unobserve(e.target);
        }
      });
    }, { threshold: 0.08, rootMargin: "0px 0px -6% 0px" });
    reveals.forEach(function(el){ io.observe(el); });
    // FAILSAFE: whatever the observer does, never leave content hidden.
    setTimeout(revealAll, 2600);
  } else {
    revealAll();
  }
  // Count-up numbers: data-iw-to (target), optional data-iw-prefix/suffix.
  function countUp(el){
    var to = parseFloat(el.getAttribute("data-iw-to"));
    var pre = el.getAttribute("data-iw-prefix")||"", suf = el.getAttribute("data-iw-suffix")||"", grp = false;
    if (isNaN(to)){
      // No data-iw-to (the builder's "count up" switch only adds the class):
      // read the number out of the element's own text, keep the text around it.
      var m = /^([^0-9-]*)(-?[0-9][0-9,]*(?:[.][0-9]+)?)([^]*)$/.exec(el.textContent||"");
      if (!m) return;
      pre = m[1]; suf = m[3]; grp = m[2].indexOf(",") > -1;
      to = parseFloat(m[2].replace(/,/g,""));
      if (isNaN(to)) return;
    }
    var dec = (String(to).split(".")[1]||"").length;
    function fmt(n){
      var t = n.toFixed(dec);
      return pre + (grp ? Number(t).toLocaleString("en-US",{minimumFractionDigits:dec,maximumFractionDigits:dec}) : t) + suf;
    }
    if (reduce){ el.textContent = fmt(to); return; }
    // data-iw-count-dur = seconds (1/2/3/5 from the builder), default 1.6.
    var secs = parseFloat(el.getAttribute("data-iw-count-dur"));
    var start = null, dur = (secs > 0 ? Math.min(secs, 10) : 1.6) * 1000;
    function step(ts){
      if (!start) start = ts;
      var p = Math.min((ts - start)/dur, 1);
      var eased = 1 - Math.pow(1 - p, 3);
      el.textContent = fmt(to*eased);
      if (p < 1) requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  }
  var counters = document.querySelectorAll(".iw-count");
  if ("IntersectionObserver" in window && counters.length){
    var cio = new IntersectionObserver(function(entries){
      entries.forEach(function(e){ if (e.isIntersecting){ countUp(e.target); cio.unobserve(e.target); } });
    }, { threshold: 0.5 });
    counters.forEach(function(el){ cio.observe(el); });
  } else { counters.forEach(countUp); }
  // Countdown (set_block_opt). A clock is information, not motion, so it runs
  // under reduced motion too. Every failure path leaves the initial 00 cells.
  function pad(n){ return (n < 10 ? "0" : "") + n; }
  function startCountdown(root){
    var mode = root.getAttribute("data-iw-countdown-mode") || "date";
    var expire = root.getAttribute("data-iw-countdown-expire") || "show_zero";
    var url = root.getAttribute("data-iw-countdown-url") || "";
    var cells = {};
    ["d","h","m","s"].forEach(function(k){ cells[k] = root.querySelector('[data-iw-cd="' + k + '"]'); });
    var endAt = NaN, now = Date.now();
    if (mode === "evergreen"){
      var mins = parseInt(root.getAttribute("data-iw-countdown-minutes"), 10);
      if (!(mins > 0)) return;
      var days = parseInt(root.getAttribute("data-iw-countdown-reset-days"), 10) || 0;
      var key = "iwcd-" + (root.getAttribute("data-iw-id") || "x");
      var begun = NaN;
      try { begun = parseInt(localStorage.getItem(key), 10); } catch (_) {}
      var fresh = !(begun > 0);
      // Restart after N days (0 = never), but never cut a running timer short.
      if (!fresh && days > 0 && now >= begun + days * 864e5 && now >= begun + mins * 60000) fresh = true;
      if (fresh){ begun = now; try { localStorage.setItem(key, String(begun)); } catch (_) {} }
      endAt = begun + mins * 60000;
    } else {
      endAt = Date.parse(root.getAttribute("data-iw-countdown-end") || "");
    }
    if (isNaN(endAt)) return;
    var timer = null;
    function put(k, n){ if (cells[k]) cells[k].textContent = pad(n); }
    function tick(){
      var left = Math.floor((endAt - Date.now()) / 1000);
      if (left <= 0){
        if (timer) clearInterval(timer);
        put("d",0); put("h",0); put("m",0); put("s",0);
        if (expire === "hide") root.style.display = "none";
        else if (expire === "redirect" && (/^https:[/][/]/.test(url) || /^[/](?![/])/.test(url))){
          // Never bounce a visitor back onto the page they are already on.
          if (url.charAt(0) !== "/" || url.split(/[?#]/)[0] !== location.pathname) location.assign(url);
        }
        return;
      }
      put("d", Math.floor(left / 86400)); put("h", Math.floor(left % 86400 / 3600));
      put("m", Math.floor(left % 3600 / 60)); put("s", left % 60);
    }
    tick();
    if (endAt > Date.now()) timer = setInterval(tick, 1000);
  }
  document.querySelectorAll("[data-iw-countdown]").forEach(startCountdown);
  // ---- Batch 3: button actions, popups, cookie consent ----------------------
  // These are interaction, not motion, so they run under reduced motion too
  // (only the smooth scroll is dropped there).
  var openPop = null, lastFocus = null;
  function popKey(p){ return "iwpop-" + (p.getAttribute("data-iw-id") || "x"); }
  function byIwId(id){
    try { return document.querySelector('[data-iw-id="' + (window.CSS && CSS.escape ? CSS.escape(id) : id) + '"]'); } catch (_) { return null; }
  }
  function closePopup(p){
    p = p || openPop; if (!p) return;
    p.classList.remove("iw-open"); p.setAttribute("aria-hidden", "true");
    root.classList.remove("iw-popup-lock");
    if (p.hasAttribute("data-iw-popup-once")){ try { localStorage.setItem(popKey(p), "1"); } catch (_) {} }
    if (openPop === p) openPop = null;
    if (lastFocus && lastFocus.focus){ try { lastFocus.focus({ preventScroll: true }); } catch (_) {} }
  }
  function openPopup(p, auto){
    if (!p || openPop === p) return;
    if (auto){
      // A timer/exit/scroll never stacks on top of another popup, and a
      // "show once" popup the visitor already closed stays closed.
      if (openPop) return;
      if (p.hasAttribute("data-iw-popup-once")){ try { if (localStorage.getItem(popKey(p))) return; } catch (_) {} }
    }
    if (openPop) closePopup(openPop);
    lastFocus = document.activeElement;
    p.classList.add("iw-open"); p.setAttribute("aria-hidden", "false");
    root.classList.add("iw-popup-lock");
    openPop = p;
    var box = p.querySelector(".iw-popup__box") || p;
    if (!box.hasAttribute("tabindex")) box.setAttribute("tabindex", "-1");
    try { box.focus({ preventScroll: true }); } catch (_) {}
  }
  document.addEventListener("click", function(ev){
    var t = ev.target && ev.target.closest ? ev.target.closest("[data-iw-action]") : null;
    if (t){
      var a = t.getAttribute("data-iw-action") || "";
      if (a === "close_popup"){ ev.preventDefault(); closePopup(t.closest("[data-iw-popup]")); return; }
      var m = /^(scroll|popup):(.+)$/.exec(a);
      if (m){
        var target = byIwId(m[2]);
        if (!target) return;
        ev.preventDefault();
        if (m[1] === "popup") openPopup(target, false);
        else {
          if (openPop) closePopup(openPop);
          target.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
        }
        return;
      }
    }
    // A click on the dimmed backdrop (the popup root itself) closes it.
    if (openPop && ev.target === openPop) closePopup(openPop);
  });
  document.addEventListener("keydown", function(ev){ if (ev.key === "Escape" && openPop) closePopup(openPop); });
  document.querySelectorAll("[data-iw-popup]").forEach(function(p){
    var trig = p.getAttribute("data-iw-popup-trigger") || "manual";
    if (trig === "delay"){
      var secs = parseInt(p.getAttribute("data-iw-popup-delay"), 10) || 5;
      setTimeout(function(){ openPopup(p, true); }, Math.min(Math.max(secs, 1), 120) * 1000);
    } else if (trig === "exit"){
      // Desktop only: a touch screen has no "pointer leaves the window".
      if (window.matchMedia && window.matchMedia("(hover: hover)").matches){
        var armed = true;
        document.addEventListener("mouseout", function(ev){
          if (armed && !ev.relatedTarget && ev.clientY <= 0){ armed = false; openPopup(p, true); }
        });
      }
    } else if (trig === "scroll"){
      var pct = parseInt(p.getAttribute("data-iw-popup-scroll"), 10) || 50, fired = false;
      window.addEventListener("scroll", function(){
        if (fired) return;
        var h = document.documentElement.scrollHeight - window.innerHeight;
        if (h > 0 && (window.pageYOffset / h) * 100 >= pct){ fired = true; openPopup(p, true); }
      }, { passive: true });
    }
  });
  // Cookie consent. Tracking code the site set to wait is published as
  // <script type="text/plain" data-iw-consent-gated> and re-created as a real
  // script here once the visitor accepts (in order, not async).
  function releaseGated(){
    document.querySelectorAll("script[data-iw-consent-gated]").forEach(function(old){
      var s = document.createElement("script");
      for (var i = 0; i < old.attributes.length; i++){
        var at = old.attributes[i];
        if (at.name !== "type" && at.name !== "data-iw-consent-gated" && at.name !== "data-iw-type") s.setAttribute(at.name, at.value);
      }
      var ty = old.getAttribute("data-iw-type"); if (ty) s.type = ty;
      s.async = false;
      s.text = old.text;
      old.parentNode.replaceChild(s, old);
    });
  }
  var consent = null;
  try { consent = localStorage.getItem("iw-consent"); } catch (_) {}
  window.iwConsent = consent;
  // INF-679: a banner marked data-iw-cookie-block dims the page and makes the
  // rest of it inert (no clicks, no keyboard focus, no scrolling) until the
  // visitor picks. Everything is undone the moment they choose.
  var cookieBars = document.querySelectorAll("[data-iw-cookie]");
  var cookieBackdrop = null, cookieInert = [];
  function cookieLock(on){
    var bar = null;
    cookieBars.forEach(function(x){ if (!bar && x.hasAttribute("data-iw-cookie-block") && x.classList.contains("iw-show")) bar = x; });
    if (on && bar){
      if (cookieBackdrop) return;
      cookieBackdrop = document.createElement("div");
      cookieBackdrop.className = "iw-cookie-backdrop";
      document.body.appendChild(cookieBackdrop);
      document.documentElement.classList.add("iw-cookie-lock");
      Array.prototype.forEach.call(document.body.children, function(c){
        if (c === bar || c === cookieBackdrop || c.contains(bar) || c.hasAttribute("inert") || /^(SCRIPT|STYLE|LINK)$/.test(c.tagName)) return;
        c.setAttribute("inert", ""); cookieInert.push(c);
      });
      bar.setAttribute("role", "dialog"); bar.setAttribute("aria-modal", "true");
      var first = bar.querySelector("[data-iw-consent]"); if (first) try { first.focus(); } catch (_) {}
    } else if (!on && cookieBackdrop){
      cookieBackdrop.remove(); cookieBackdrop = null;
      document.documentElement.classList.remove("iw-cookie-lock");
      cookieInert.forEach(function(c){ c.removeAttribute("inert"); }); cookieInert = [];
      cookieBars.forEach(function(x){ x.removeAttribute("aria-modal"); });
    }
  }
  function cookieShow(){
    cookieBars.forEach(function(x){ x.classList.add("iw-show"); });
    cookieLock(true);
  }
  cookieBars.forEach(function(bar){
    bar.addEventListener("click", function(ev){
      var b = ev.target && ev.target.closest ? ev.target.closest("[data-iw-consent]") : null;
      if (!b) return;
      var v = b.getAttribute("data-iw-consent") === "accept" ? "accepted" : "declined";
      try { localStorage.setItem("iw-consent", v); } catch (_) {}
      window.iwConsent = v;
      cookieBars.forEach(function(x){ x.classList.remove("iw-show"); });
      cookieLock(false);
      try { document.dispatchEvent(new CustomEvent("iw:consent", { detail: { value: v } })); } catch (_) {}
      if (v === "accepted") releaseGated();
    });
  });
  if (!consent && cookieBars.length) cookieShow();
  // "Cookie settings": the baked link, or any link the customer writes to
  // #cookie-settings, opens the banner again so the visitor can change their mind.
  if (cookieBars.length) document.addEventListener("click", function(ev){
    var a = ev.target && ev.target.closest ? ev.target.closest('[data-iw-cookie-reopen-copy],a[href="#cookie-settings"]') : null;
    if (!a) return;
    ev.preventDefault();
    cookieShow();
  });
  if (consent === "accepted") releaseGated();
  // Background video is decoration: under reduced motion it stays a still frame.
  if (reduce) document.querySelectorAll("video[data-iw-bgvideo]").forEach(function(v){
    v.removeAttribute("autoplay"); try { v.pause(); } catch (_) {}
  });
  if (reduce) return; // pointer-driven effects off under reduced motion
  // 3D tilt on hover.
  document.querySelectorAll(".iw-tilt").forEach(function(card){
    var max = parseFloat(card.getAttribute("data-iw-tilt")||"8");
    card.addEventListener("mousemove", function(ev){
      var r = card.getBoundingClientRect();
      var px = (ev.clientX - r.left)/r.width - 0.5, py = (ev.clientY - r.top)/r.height - 0.5;
      card.style.transform = "perspective(800px) rotateX(" + (-py*max).toFixed(2) + "deg) rotateY(" + (px*max).toFixed(2) + "deg)";
    });
    card.addEventListener("mouseleave", function(){ card.style.transform = ""; });
  });
  // Cursor spotlight.
  document.querySelectorAll(".iw-spotlight").forEach(function(el){
    el.addEventListener("mousemove", function(ev){
      var r = el.getBoundingClientRect();
      el.style.setProperty("--iw-x", (ev.clientX - r.left) + "px");
      el.style.setProperty("--iw-y", (ev.clientY - r.top) + "px");
    });
  });
  // Carousel autoplay (set_block_opt): data-iw-autoplay = seconds. The block is
  // radio-driven CSS, so "next slide" is just checking the next radio. Off under
  // reduced motion (we returned above), paused while the tab is hidden, and
  // paused on hover/focus when data-iw-pause-hover is set.
  document.querySelectorAll("[data-iw-autoplay]").forEach(function(sec){
    var secs = parseInt(sec.getAttribute("data-iw-autoplay"), 10);
    var slides = sec.querySelector("[data-iw-slides]");
    if (!(secs > 0) || !slides) return;
    var radios = [].filter.call(sec.querySelectorAll('input[type="radio"]'), function(r){ return r.parentNode === slides.parentNode; });
    if (radios.length < 2) return;
    var paused = false, skip = false;
    if (sec.hasAttribute("data-iw-pause-hover")){
      sec.addEventListener("mouseenter", function(){ paused = true; });
      sec.addEventListener("mouseleave", function(){ paused = false; });
      sec.addEventListener("focusin", function(){ paused = true; });
      sec.addEventListener("focusout", function(){ paused = false; });
    }
    // A visitor who just clicked an arrow gets a full interval before it moves.
    radios.forEach(function(r){ r.addEventListener("change", function(){ skip = true; }); });
    setInterval(function(){
      if (paused || document.hidden) return;
      if (skip){ skip = false; return; }
      var cur = 0;
      radios.forEach(function(r, i){ if (r.checked) cur = i; });
      radios[(cur + 1) % radios.length].checked = true;
    }, secs * 1000);
  });
  // Scroll parallax: data-iw-speed (e.g. 0.2 = moves slower than scroll).
  var parallax = document.querySelectorAll(".iw-parallax");
  if (parallax.length){
    var ticking = false;
    function onScroll(){
      if (ticking) return; ticking = true;
      requestAnimationFrame(function(){
        var y = window.pageYOffset;
        parallax.forEach(function(el){
          var s = parseFloat(el.getAttribute("data-iw-speed")||"0.2");
          el.style.transform = "translate3d(0," + (y*s).toFixed(1) + "px,0)";
        });
        ticking = false;
      });
    }
    window.addEventListener("scroll", onScroll, { passive: true });
  }
  } // end init()

  // The class-add above already ran (head, pre-paint). Run the DOM wiring once
  // the body exists.
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();