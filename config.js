// Javna konfiguracija klijenta. Publishable ključ smije biti u pregledniku:
// pristup podacima štite RLS pravila u bazi (supabase/migrations).
window.TANJURIC_CONFIG = {
  supabaseUrl: 'https://winipyhywkgcdmekkfct.supabase.co',
  supabaseKey: 'sb_publishable_OkUMXB-LxSFyeYU237zwPQ_5i0_QLOW',
  // Google OAuth web client (isti kao u Supabaseu, Authentication > Providers > Google).
  // Za prijavu Googleovim gumbom na našoj domeni (google-signin.js). Prazno = staro preusmjeravanje.
  googleClientId: '369792162165-f6r3qq1do9d1kcd4vl8aj6kca01d0d12.apps.googleusercontent.com',
  // Paddle Billing: client-side token i ID-jevi cijena su javni (Paddle.js ih šalje iz preglednika).
  // env 'sandbox' = Paddleovo probno okruženje (testne kartice, bez naplate).
  // prices: Tanjurić Premium, mjesečno 5 € i godišnje 50 €, s uključenim PDV-om (porezni način 'location',
  // pa kupac u EU plaća točno taj iznos). Iznosi za prikaz su u app.js (PLAN_LABEL). Plan bez ID-ja se ne nudi.
  paddle: {
    env: 'sandbox',
    token: 'test_9182e0d6056bf9d95fdd1780dfa',
    prices: {
      month: 'pri_01m86pebkt6ve6trrhzvh8b2rs',
      year: 'pri_01m9atsa8t1rsedgnp1ymkj2z9'
    }
  }
};
