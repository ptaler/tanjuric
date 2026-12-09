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
  var link = document.getElementById('langLink');
  if (link) {
    var other = lang === 'hr' ? 'en' : 'hr';
    link.textContent = other === 'en' ? 'English' : 'Hrvatski';
    link.setAttribute('lang', other);
    link.href = '?lang=' + other;
  }
})();
