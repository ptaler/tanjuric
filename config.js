// Javna konfiguracija klijenta. Publishable ključ smije biti u pregledniku:
// pristup podacima štite RLS pravila u bazi (supabase/migrations).
window.TANJURIC_CONFIG = {
  supabaseUrl: 'https://winipyhywkgcdmekkfct.supabase.co',
  supabaseKey: 'sb_publishable_OkUMXB-LxSFyeYU237zwPQ_5i0_QLOW',
  // Google OAuth web client (isti kao u Supabaseu, Authentication > Providers > Google).
  // Za prijavu Googleovim gumbom na našoj domeni (google-signin.js). Prazno = staro preusmjeravanje.
  googleClientId: '369792162165-f6r3qq1do9d1kcd4vl8aj6kca01d0d12.apps.googleusercontent.com',
  // Stripe (Managed Payments): ID-jevi cijena su javni; plaćanje otvara Edge Function billing.
  // mode 'test' = Stripeov testni način (sandbox, testne kartice, bez naplate): pretplatu tada
  // vide samo administratori. Za pravi način: mode 'live', pravi ID-jevi cijena i sk_live_ ključ
  // u tajnama funkcije. prices: Tanjurić Premium, mjesečno 5 € i godišnje 45 €, PDV uključen
  // (tax behavior: inclusive). Iznosi za prikaz su u app.js (PLAN_LABEL). Plan bez ID-ja se ne nudi.
  stripe: {
    mode: 'live',
    prices: {
      month: 'price_1UmHF301AqmIOG8ggN5bXfZC',
      year: 'price_1UmHF301AqmIOG8g0gT2pd5F'
    }
  }
};
