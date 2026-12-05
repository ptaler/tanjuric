// Izvještaj za liječnika: izvjestaj.html#<token>.
// Liječnik ne treba račun. Stranica snimku izvještaja čita funkcijom public.doctor_report
// (supabase/migrations/20261205120000_doctor_links.sql); token je iza # pa ne odlazi
// poslužitelju stranice ni u Referer. Izvještaj je složen u aplikaciji na jeziku roditelja,
// pa se i tekst ove stranice prikazuje na tom jeziku.
(function () {
  'use strict';

  var CFG = window.TANJURIC_CONFIG || {};
  var TEXT = {
    hr: {
      loading: 'Učitavam izvještaj…',
      band: 'Izvještaj za liječnika',
      title: 'Tanjurić - izvještaj za liječnika',
      period: 'Razdoblje:',
      known: 'Poznate alergije:',
      made: 'Izvještaj je napravljen {date} i prikazuje zapise u tom trenutku. Poveznica vrijedi do {until}',   // hr datum završava točkom
      print: 'Ispiši',
      parent: 'Zapise je upisivao roditelj u aplikaciji Tanjurić. Tanjurić pomaže voditi evidenciju i ne zamjenjuje liječničku procjenu.',
      invalidH: 'Poveznica ne vrijedi',
      invalid: 'Poveznica je istekla ili ju je roditelj poništio. Zamoli roditelja da ti pošalje novu.',
      errorH: 'Izvještaj nije moguće učitati',
      error: 'Provjeri internetsku vezu i osvježi stranicu.',
      retry: 'Pokušaj ponovno',
      promoKicker: 'O Tanjuriću',
      promoH: 'Ovaj izvještaj napravljen je u Tanjuriću',
      promoHAlt: 'Tanjurić, dnevnik za djecu s alergijama',
      promoP: 'Tanjurić je dnevnik za roditelje djece s alergijama i osjetljivom prehranom. Obroke, reakcije, terapije i temperaturu upisuju na mobitelu kad se dogode, pa na pregled ne dolaze s bilješkama iz glave, nego s točnim zapisima.',
      promo1: 'Obroci s alergenima, a uz reakciju simptomi, jačina i koliko je prošlo od obroka',
      promo2: 'Terapije i temperatura na istoj vremenskoj crti kao i obroci',
      promo3: 'Izvještaj za odabrano razdoblje: ispis, CSV ili poveznica poput ove',
      promoCta: 'Upoznaj Tanjurić',
      promoNote: 'Imate pacijente kojima bi dnevnik pomogao? Preporučite im Tanjurić.',
      printPromo: 'Napravljeno u Tanjuriću, dnevniku prehrane, reakcija, terapija i temperature za djecu s alergijama: {url}'
    },
    en: {
      loading: 'Loading the report…',
      band: 'Report for the doctor',
      title: 'Tanjurić - report for the doctor',
      period: 'Period:',
      known: 'Known allergies:',
      made: 'This report was created on {date} and shows the records as they were then. The link is valid until {until}.',
      print: 'Print',
      parent: 'The records were entered by a parent in the Tanjurić app. Tanjurić helps keep records and doesn’t replace a medical assessment.',
      invalidH: 'This link isn’t valid',
      invalid: 'The link has expired or the parent cancelled it. Ask the parent to send you a new one.',
      errorH: 'The report couldn’t be loaded',
      error: 'Check your internet connection and reload the page.',
      retry: 'Try again',
      promoKicker: 'About Tanjurić',
      promoH: 'This report was made with Tanjurić',
      promoHAlt: 'Tanjurić, a diary for children with allergies',
      promoP: 'Tanjurić is a diary for parents of children with allergies and food sensitivities. They record meals, reactions, medicine and temperature on their phone as it happens, so they come to the appointment with accurate records instead of notes from memory.',
      promo1: 'Meals with allergens, and for each reaction the symptoms, severity and time since the meal',
      promo2: 'Medicine and temperature on the same timeline as meals',
      promo3: 'A report for any period: printed, as a CSV or as a link like this one',
      promoCta: 'Discover Tanjurić',
      promoNote: 'Do you have patients a diary would help? Recommend Tanjurić to them.',
      printPromo: 'Made with Tanjurić, a diary of meals, reactions, medicine and temperature for children with allergies: {url}'
    }
  };
  var MONTHS_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

  var lang = /^(hr|bs|sr|sh|cnr|sl|mk)\b/i.test(navigator.language || '') ? 'hr' : 'en';
  function t(key, vars) {
    var s = (TEXT[lang] || TEXT.hr)[key];
    return s.replace(/\{(\w+)\}/g, function (m, k) { return vars && k in vars ? vars[k] : m; });
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fmtDate(iso) {
    var d = new Date(iso);
    if (isNaN(d)) return '';
    return lang === 'hr'
      ? d.getDate() + '. ' + (d.getMonth() + 1) + '. ' + d.getFullYear() + '.'
      : d.getDate() + ' ' + MONTHS_EN[d.getMonth()] + ' ' + d.getFullYear();
  }
  function setLang(l) {
    lang = TEXT[l] ? l : lang;
    document.documentElement.lang = lang;
    document.title = t('title');
    document.getElementById('bandNote').textContent = t('band');
  }

  var main = document.getElementById('main');

  function showState(head, body, retry) {
    main.innerHTML = '<section class="card state" role="alert"><h1>' + esc(head) + '</h1><p>' + esc(body) + '</p>' +
      (retry ? '<button type="button" class="btn" id="retry">' + esc(t('retry')) + '</button>' : '') + '</section>' +
      (retry ? '' : promoHtml(true));
    var b = document.getElementById('retry'); if (b) b.addEventListener('click', load);
  }

  function render(res) {
    var r = res.report || {};
    setLang(r.lang);
    var head = Array.isArray(r.head) ? r.head : [];
    var rows = Array.isArray(r.rows) ? r.rows : [];
    var meta = '<p>' + esc(t('period')) + ' <strong>' + esc(r.period) + '</strong>' +
      (r.filters && r.filters.length ? ' · ' + esc(r.filters.join(' · ')) : '') + '</p>' +
      (r.known != null ? '<p>' + esc(t('known')) + ' <strong>' + esc(r.known) + '</strong></p>' : '');
    main.innerHTML =
      '<section class="card"><div class="head"><div>' +
        '<h1>' + esc(r.what) + ' - ' + esc(r.child) + '</h1>' +
        '<div class="meta">' + meta + '</div>' +
        (r.summary ? '<span class="summary">' + esc(r.summary) + '</span>' : '') +
      '</div><button type="button" class="btn no-print" id="printBtn">' +
        '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 9V3h10v6"/><rect x="3" y="9" width="18" height="8" rx="2"/><path d="M7 14h10v7H7z"/></svg>' +
        esc(t('print')) + '</button></div></section>' +
      '<p class="notice">' + esc(t('made', { date: fmtDate(res.created_at), until: fmtDate(res.expires_at) })) + '</p>' +
      '<section class="card table-card"><table><thead><tr>' +
        head.map(function (h) { return '<th scope="col">' + esc(h) + '</th>'; }).join('') +
      '</tr></thead><tbody>' +
        rows.map(function (row) {
          return '<tr>' + row.map(function (c, i) { return '<td data-label="' + esc(head[i] || '') + '">' + esc(c) + '</td>'; }).join('') + '</tr>';
        }).join('') +
      '</tbody></table></section>' +
      '<p class="note">' + esc(t('parent')) + '</p>' +
      promoHtml();
    document.getElementById('printBtn').addEventListener('click', function () { window.print(); });
  }

  // Predstavljanje aplikacije ispod izvještaja. Na papiru ostaje samo jedan redak s adresom.
  function promoHtml(alt) {
    var url = location.origin + '/';
    var host = location.host.replace(/^www\./, '');
    var check = '<svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12 5 5 9-10"/></svg>';
    return '<section class="promo no-print" aria-labelledby="promoH"><div class="promo-text">' +
        '<span class="promo-kicker">' + esc(t('promoKicker')) + '</span>' +
        '<h2 id="promoH">' + esc(t(alt ? 'promoHAlt' : 'promoH')) + '</h2>' +
        '<p>' + esc(t('promoP')) + '</p>' +
        '<ul>' + ['promo1', 'promo2', 'promo3'].map(function (k) { return '<li><i>' + check + '</i>' + esc(t(k)) + '</li>'; }).join('') + '</ul>' +
      '</div><div class="promo-cta">' +
        '<a class="promo-btn" href="' + esc(url) + '" target="_blank" rel="noopener">' + esc(t('promoCta')) +
          '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14"/><path d="m13 6 6 6-6 6"/></svg></a>' +
        '<a class="promo-host" href="' + esc(url) + '" target="_blank" rel="noopener">' + esc(host) + '</a>' +
        '<p>' + esc(t('promoNote')) + '</p>' +
      '</div></section>' +
      '<p class="print-only">' + esc(t('printPromo', { url: host })) + '</p>';
  }

  function load() {
    var token = (location.hash || '').replace(/^#/, '').trim().toLowerCase();
    setLang(lang);
    if (!/^[0-9a-f]{32}$/.test(token)) { showState(t('invalidH'), t('invalid')); return; }
    if (!CFG.supabaseUrl || !CFG.supabaseKey || !window.fetch) { showState(t('errorH'), t('error'), true); return; }
    main.innerHTML = '<section class="card state"><p>' + esc(t('loading')) + '</p></section>';
    fetch(CFG.supabaseUrl + '/rest/v1/rpc/doctor_report', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: CFG.supabaseKey },
      body: JSON.stringify({ p_token: token }),
      cache: 'no-store',
      referrerPolicy: 'no-referrer'
    }).then(function (resp) {
      if (!resp.ok) throw new Error('HTTP ' + resp.status);
      return resp.json();
    }).then(function (res) {
      if (!res || res.status !== 'ok') { showState(t('invalidH'), t('invalid')); return; }
      render(res);
    }).catch(function (err) {
      console.error(err);
      showState(t('errorH'), t('error'), true);
    });
  }

  window.addEventListener('hashchange', load);
  load();
})();
