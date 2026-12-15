// Vođeni vodiči: zatamni sučelje osim dijela koji treba kliknuti i uz njega prikaže kratku uputu.
// Korak prelazi dalje sam kad se ispuni njegov uvjet (done), pa svejedno je je li korisnik
// kliknuo gumb, pritisnuo Enter ili isto napravio drugim putem. Aplikacija nakon svake radnje
// iznova iscrtava HTML, zato se cilj koraka traži iznova u svakom okviru (requestAnimationFrame),
// a ne pamti kao element.
//
// TanjuricTour.start(tour), gdje je tour:
//   { id, title, steps: [korak, ...], abort(): bool, onFinish(), onStop() }
// a korak:
//   id         naziv koraka (za backTo)
//   target     selektor, element, niz elemenata ili funkcija koja vraća jedno od toga;
//              bez cilja uputa je na sredini zaslona, a sučelje je cijelo zatamnjeno
//   text       tekst upute (HTML iz naših prijevoda) ili funkcija koja ga vraća
//   skip()     korak se preskače kad vrati true (provjerava se pri ulasku u korak)
//   enter()    poziva se pri ulasku u korak (npr. zatvori donji panel)
//   done()     korak je gotov kad vrati true - vodič ide na sljedeći korak
//   next       gumb „Dalje”; canNext() ga omogućuje (uz njega done() i dalje vodi naprijed)
//   nextLabel  natpis gumba „Dalje”
//   back()     korisnik se vratio (npr. zatvorio obrazac): vodič ide na korak backTo
//              (id koraka ili funkcija koja ga vraća)
//   focus      selektor ili element koji dobiva fokus pri ulasku u korak, true za sam cilj,
//              ili funkcija koja vraća jedno od toga
(function () {
  'use strict';

  var tx = window.I18N.t;
  var PAD = 6;   // razmak između istaknutog elementa i ruba otvora
  var reduceMotion = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

  var cur = null;   // { tour, i, hist (prikazani koraci), scrolled, focused, raf, lastText }
  var dom = null;

  function el(tag, cls) { var e = document.createElement(tag); if (cls) e.className = cls; return e; }

  function build() {
    if (dom) return;
    var root = el('div', 'tour-root');
    var shades = [0, 1, 2, 3].map(function () { var s = el('div', 'tour-shade'); root.appendChild(s); return s; });
    var ring = el('div', 'tour-ring');
    var pop = el('div', 'tour-pop');
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-labelledby', 'tourTitle');
    pop.innerHTML =
      '<div class="tour-meta"><span class="tour-title" id="tourTitle"></span><span class="tour-count"></span></div>' +
      '<p class="tour-text" aria-live="polite"></p>' +
      '<div class="tour-actions">' +
      '<button type="button" class="btn-link grey" data-tour="stop">' + tx('Prekini vodič') + '</button>' +
      '<button type="button" class="btn btn-primary" data-tour="next" hidden></button></div>';
    root.appendChild(ring);
    root.appendChild(pop);
    document.body.appendChild(root);
    dom = { root: root, shades: shades, ring: ring, pop: pop,
      title: pop.querySelector('.tour-title'), count: pop.querySelector('.tour-count'),
      text: pop.querySelector('.tour-text'), next: pop.querySelector('[data-tour="next"]') };

    pop.addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-tour]'); if (!b) return;
      if (b.getAttribute('data-tour') === 'stop') stop('user');
      else if (cur) go(cur.i + 1);
    });
    // Klik na zatamnjeni dio ne radi ništa; uputa se kratko protrese da se vidi gdje je.
    shades.forEach(function (s) {
      s.addEventListener('click', function () {
        if (reduceMotion) return;
        pop.classList.remove('tour-nudge'); void pop.offsetWidth; pop.classList.add('tour-nudge');
      });
    });
  }

  function step() { return cur && cur.tour.steps[cur.i]; }
  function call(f, dflt) { try { return typeof f === 'function' ? f() : (f === undefined ? dflt : f); } catch (e) { console.error(e); return dflt; } }
  function indexOf(id) {
    for (var k = 0; k < cur.tour.steps.length; k++) if (cur.tour.steps[k].id === id) return k;
    return -1;
  }

  function visible(e) {
    if (!e || !e.getBoundingClientRect) return false;
    var r = e.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }
  function targets(s) {
    var t = call(s.target, null);
    if (typeof t === 'string') t = document.querySelector(t);
    if (!t) return [];
    if (!Array.isArray(t)) t = [t];
    return t.filter(function (e) { return e && visible(e); });
  }
  function unionRect(list) {
    var r = null;
    list.forEach(function (e) {
      var b = e.getBoundingClientRect();
      r = r ? { top: Math.min(r.top, b.top), left: Math.min(r.left, b.left), bottom: Math.max(r.bottom, b.bottom), right: Math.max(r.right, b.right) }
        : { top: b.top, left: b.left, bottom: b.bottom, right: b.right };
    });
    return r;
  }

  // Ulazak u korak i (preskače korake čiji je skip() true).
  function go(i) {
    if (!cur) return;
    var steps = cur.tour.steps;
    while (i < steps.length && call(steps[i].skip, false)) i++;
    if (i >= steps.length) { finish(); return; }
    cur.i = i; cur.scrolled = false; cur.focused = false; cur.lastText = null;
    cur.hist.push(i);
    var s = steps[i];
    call(s.enter);
    dom.title.textContent = cur.tour.title;
    dom.next.hidden = !s.next;
    dom.next.textContent = call(s.nextLabel, '') || tx('Dalje');
    renderText();
  }

  function renderText() {
    var s = step();
    var html = call(s.text, '');
    if (html !== cur.lastText) { dom.text.innerHTML = html; cur.lastText = html; }
    // Samo redni broj: koliko je koraka još preostalo ovisi o tome što korisnik napravi
    // (npr. na mobitelu je korak više, a već otvoren obrazac preskače korake).
    dom.count.textContent = tx('Korak {n}', { n: cur.hist.length });
  }

  function place(hole) {
    var vw = window.innerWidth, vh = window.innerHeight, sh = dom.shades;
    if (!hole) {
      sh[0].style.cssText = 'top:0;left:0;width:' + vw + 'px;height:' + vh + 'px';
      sh[1].style.cssText = sh[2].style.cssText = sh[3].style.cssText = 'display:none';
      dom.ring.style.display = 'none';
    } else {
      var t = Math.max(0, hole.top), l = Math.max(0, hole.left), b = Math.min(vh, hole.bottom), r = Math.min(vw, hole.right);
      if (b < t) b = t;
      if (r < l) r = l;
      sh[0].style.cssText = 'top:0;left:0;width:' + vw + 'px;height:' + t + 'px';
      sh[1].style.cssText = 'top:' + b + 'px;left:0;width:' + vw + 'px;height:' + (vh - b) + 'px';
      sh[2].style.cssText = 'top:' + t + 'px;left:0;width:' + l + 'px;height:' + (b - t) + 'px';
      sh[3].style.cssText = 'top:' + t + 'px;left:' + r + 'px;width:' + (vw - r) + 'px;height:' + (b - t) + 'px';
      dom.ring.style.cssText = 'display:block;top:' + hole.top + 'px;left:' + hole.left + 'px;width:' + (hole.right - hole.left) + 'px;height:' + (hole.bottom - hole.top) + 'px';
    }

    // Uputa: ispod otvora, iznad njega, lijevo ili desno od njega, a ako nigdje ne stane
    // (visok cilj na mobitelu), uz gornji ili donji rub zaslona, gdje je više mjesta.
    var pop = dom.pop, pw = pop.offsetWidth, ph = pop.offsetHeight, gap = 12, m = 12, top, left;
    if (!hole) {
      top = (vh - ph) / 2; left = (vw - pw) / 2;
    } else {
      var below = vh - hole.bottom - gap - m, above = hole.top - gap - m;
      var leftSp = hole.left - gap - m, rightSp = vw - hole.right - gap - m;
      left = (hole.left + hole.right) / 2 - pw / 2;
      if (below >= ph) top = hole.bottom + gap;
      else if (above >= ph) top = hole.top - gap - ph;
      else if (leftSp >= pw || rightSp >= pw) {
        top = Math.max(hole.top, m);
        left = leftSp >= pw ? hole.left - gap - pw : hole.right + gap;
      } else top = below >= above ? vh - ph - m : m;
    }
    left = Math.max(m, Math.min(left, vw - pw - m));
    top = Math.max(m, Math.min(top, vh - ph - m));
    pop.style.top = Math.round(top) + 'px';
    pop.style.left = Math.round(left) + 'px';
  }

  function tick() {
    if (!cur) return;
    cur.raf = requestAnimationFrame(tick);
    var tour = cur.tour, s = step();
    if (call(tour.abort, false)) { stop('abort'); return; }
    if (call(s.back, false)) {
      var to = Math.max(0, indexOf(call(s.backTo, '')));
      while (cur.hist.length && cur.hist[cur.hist.length - 1] >= to) cur.hist.pop();
      go(to);
      return;
    }
    if (call(s.done, false)) { go(cur.i + 1); return; }
    if (s.next) dom.next.disabled = !call(s.canNext, true);
    renderText();

    var list = targets(s), hole = null;
    if (list.length) {
      var r = unionRect(list);
      hole = { top: r.top - PAD, left: r.left - PAD, bottom: r.bottom + PAD, right: r.right + PAD };
      // Cilj preblizu rubu ili izvan zaslona: pomakni ga na sredinu. Ako cilj poslije naraste
      // (npr. otvori se dio za simptome), pomakni ga toliko da se vidi i novi dio.
      // Vodoravno: gumb u redu koji se pomiče postrance (npr. kartice na mobitelu) dovedi u vidno polje.
      var h = r.bottom - r.top, out = r.top < 48 || r.bottom > window.innerHeight - 48;
      var outX = r.left < 8 || r.right > document.documentElement.clientWidth - 8;
      var behavior = reduceMotion ? 'auto' : 'smooth';
      if (!cur.scrolled) {
        cur.scrolled = true; cur.h = h;
        if (out || outX) list[0].scrollIntoView({ block: out ? 'center' : 'nearest', inline: outX ? 'center' : 'nearest', behavior: behavior });
      } else if (Math.abs(h - cur.h) > 4) {
        cur.h = h;
        if (out) list[list.length - 1].scrollIntoView({ block: 'nearest', behavior: behavior });
      }
      if (!cur.focused) {
        cur.focused = true;
        var fs = typeof s.focus === 'function' ? call(s.focus, null) : s.focus;
        var f = fs === true ? list[0] : typeof fs === 'string' ? document.querySelector(fs) : fs || null;
        if (f) f.focus({ preventScroll: true });
        else if (s.next) dom.next.focus({ preventScroll: true });
      }
    } else if (!s.target && !cur.focused) {
      cur.focused = true;
      if (s.next) dom.next.focus({ preventScroll: true });
    }
    place(hole);
  }

  function start(tour) {
    stop('replaced');
    build();
    cur = { tour: tour, i: 0, hist: [] };
    document.body.classList.add('tour-on');
    dom.root.hidden = false;
    go(0);
    if (cur) cur.raf = requestAnimationFrame(tick);
  }

  function end() {
    if (!cur) return null;
    var t = cur.tour;
    cancelAnimationFrame(cur.raf);
    cur = null;
    dom.root.hidden = true;
    document.body.classList.remove('tour-on');
    return t;
  }
  function finish() { var t = end(); if (t) call(t.onFinish); }
  function stop(reason) { var t = end(); if (t && t.onStop) t.onStop(reason); }

  // Esc prekida vodič, osim kad ga je aplikacija već iskoristila (prijedlozi, donji panel).
  window.addEventListener('keydown', function (ev) {
    if (cur && ev.key === 'Escape' && !ev.defaultPrevented) { ev.preventDefault(); stop('user'); }
  });

  window.TanjuricTour = {
    start: start,
    stop: function () { stop('app'); },
    active: function () { return cur ? cur.tour.id : null; }
  };
})();
