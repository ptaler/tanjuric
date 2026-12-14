// Pravne stranice imaju hrvatsku i englesku verziju u istom HTML-u (<article data-lang>).
// Prikazuje se ona na jeziku sučelja (i18n.js), a poveznica u zaglavlju prebacuje na drugu.
(function () {
  'use strict';
  var lang = (window.I18N && I18N.lang) || 'hr';
  var shown = null;
  document.querySelectorAll('article[data-lang]').forEach(function (a) {
    var on = a.getAttribute('data-lang') === lang;
    a.hidden = !on;
    if (on) shown = a;
  });
  if (!shown) return;
  document.documentElement.lang = lang;
  if (shown.dataset.title) document.title = shown.dataset.title;
  document.querySelectorAll('[data-l]').forEach(function (el) {
    el.hidden = el.getAttribute('data-l') !== lang;
  });
  // poveznice s data-page vode na stranicu na jeziku sučelja (/uvjeti ili /terms…)
  if (window.I18N && I18N.url) {
    document.querySelectorAll('[data-page]').forEach(function (el) {
      if (el.tagName === 'A') el.href = I18N.url(el.getAttribute('data-page'));
    });
  }
  // prebacivanje jezika: ista stranica na adresi drugog jezika (i18n.js pamti izbor)
  var link = document.getElementById('langLink');
  if (link) {
    var other = lang === 'hr' ? 'en' : 'hr';
    var page = document.body.getAttribute('data-page');
    link.textContent = other === 'en' ? 'English' : 'Hrvatski';
    link.setAttribute('lang', other);
    link.href = (page && window.I18N && I18N.url && I18N.url(page, other)) || '?lang=' + other;
  }
})();
