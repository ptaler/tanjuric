(function () {
  'use strict';

  // Prijava Googleovim gumbom (Google Identity Services) umjesto preusmjeravanja preko Supabasea.
  //
  // Kod preusmjeravanja (signInWithOAuth) Google na izboru računa piše domenu Supabase projekta
  // („to continue to <projekt>.supabase.co”). Ovdje se Google otvara na stranici aplikacije, vrati
  // ID token, a Supabase s njim prijavi korisnika (signInWithIdToken), pa Google pokazuje našu domenu.
  //
  // Google Cloud Console > Credentials > OAuth client (isti web client kao u Supabaseu):
  // pod „Authorized JavaScript origins” moraju biti produkcijska domena i, za razvoj,
  // http://localhost i http://localhost:8080. Bez toga Googleov gumb javlja grešku origin_mismatch.
  //
  // Ako se Googleova skripta ne učita ili nema client ID-ja, stranica ostaje na starom
  // preusmjeravanju (mount vraća false i originalni gumbi ostaju).

  var SRC = 'https://accounts.google.com/gsi/client';
  var loading = null, ready = null;

  function loadGsi(locale) {
    if (window.google && google.accounts && google.accounts.id) return Promise.resolve();
    if (loading) return loading;
    loading = new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = SRC + (locale ? '?hl=' + encodeURIComponent(locale) : ''); s.async = true;
      s.onload = function () { window.google && google.accounts && google.accounts.id ? resolve() : reject(new Error('gsi')); };
      s.onerror = function () { loading = null; reject(new Error('gsi')); };
      document.head.appendChild(s);
    });
    return loading;
  }

  function hex(bytes) { return Array.prototype.map.call(bytes, function (b) { return ('0' + b.toString(16)).slice(-2); }).join(''); }

  // Nonce štiti od ponovne upotrebe tuđeg tokena: Google u token upiše njegov SHA-256,
  // a Supabase provjeri da odgovara izvornom nonceu koji mu šaljemo.
  function makeNonce() {
    var raw = new Uint8Array(16); crypto.getRandomValues(raw);
    var nonce = hex(raw);
    return crypto.subtle.digest('SHA-256', new TextEncoder().encode(nonce)).then(function (buf) {
      return { raw: nonce, hashed: hex(new Uint8Array(buf)) };
    });
  }

  // opts: { sb, clientId, locale ('hr' | 'en'), onStart(), onError(message) }
  function init(opts) {
    if (ready) return ready;
    if (!opts.sb || !opts.clientId || !window.crypto || !crypto.subtle) return Promise.resolve(false);
    ready = Promise.all([loadGsi(opts.locale), makeNonce()]).then(function (res) {
      var nonce = res[1];
      google.accounts.id.initialize({
        client_id: opts.clientId,
        nonce: nonce.hashed,
        ux_mode: 'popup',
        auto_select: false,
        cancel_on_tap_outside: true,
        use_fedcm_for_prompt: true,
        callback: function (resp) {
          if (!resp || !resp.credential) return;
          if (opts.onStart) opts.onStart();
          opts.sb.auth.signInWithIdToken({ provider: 'google', token: resp.credential, nonce: nonce.raw }).then(function (r) {
            if (r.error && opts.onError) opts.onError(r.error.message);
          }, function (err) {
            if (opts.onError) opts.onError(err && err.message ? err.message : String(err));
          });
        }
      });
      return true;
    }).catch(function (err) {
      console.warn('Google prijava: koristi se preusmjeravanje.', err && err.message);
      ready = null;
      return false;
    });
    return ready;
  }

  // Iza svakog gumba iz `buttons` iscrta Googleov gumb i sakrije originalni.
  // style: { theme, text, shape, locale }
  function renderButtons(buttons, style) {
    buttons.forEach(function (btn) {
      var slot = btn.nextElementSibling && btn.nextElementSibling.classList.contains('gsi-slot') ? btn.nextElementSibling : null;
      if (!slot) {
        slot = document.createElement('div');
        slot.className = 'gsi-slot';
        btn.insertAdjacentElement('afterend', slot);
      }
      // Googleov gumb je širok najviše 400 px; skriveni spremnik nema širinu, pa tada 320.
      var w = Math.max(200, Math.min(400, Math.floor(slot.clientWidth || btn.clientWidth || 320)));
      google.accounts.id.renderButton(slot, {
        type: 'standard', size: 'large', width: w, logo_alignment: 'center',
        theme: style.theme || 'outline', text: style.text || 'signin_with',
        shape: style.shape || 'pill', locale: style.locale || 'hr'
      });
      btn.hidden = true;
    });
  }

  // Googleov mali prozor za izbor računa (One Tap / FedCM), npr. za gumb „Prijava” u izborniku.
  function prompt() { if (window.google && google.accounts && google.accounts.id) google.accounts.id.prompt(); }

  window.TanjuricGoogle = { init: init, renderButtons: renderButtons, prompt: prompt };
})();
