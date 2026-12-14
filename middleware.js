// Vercel Routing Middleware.
//
// 1. Na / postavi kolačić tanjuric_geo (hr / en) prema zemlji IP adrese. i18n.js ga koristi samo
//    za prijavljene korisnike bez vlastitog izbora jezika i za ponudu engleske stranice; / se
//    neprijavljenima (i tražilicama) uvijek prikazuje na hrvatskom.
// 2. Engleske adrese (/en, /terms, /privacy, /refunds) poslužuju istu datoteku kao hrvatske, ali
//    s engleskim <head>-om (lang, naslov, opis, canonical, og:*), da ih tražilice vide kao
//    zasebne engleske stranice. Tekst stranice prevodi i18n.js prema adresi.
//
// Bez ovisnosti (nema package.json): umjesto next() iz @vercel/functions vraća se odgovor
// sa zaglavljem x-middleware-next, što next() radi interno - zahtjev nastavlja na statičnu
// datoteku, a ostala zaglavlja (Set-Cookie) dodaju se odgovoru.

// Hrvatska, Slovenija, BiH, Srbija, Kosovo, Crna Gora, Sjeverna Makedonija
var HR_COUNTRIES = ['HR', 'SI', 'BA', 'RS', 'XK', 'ME', 'MK'];
var COOKIE = 'tanjuric_geo';
var SITE = 'https://www.tanjuric.com';

// Engleska adresa -> hrvatska izvorna stranica (fetch), datoteka (rezervni rewrite) i <head>.
var EN_PAGES = {
  '/en': {
    src: '/', file: '/index.html',
    title: 'Tanjurić – food, allergy and medication diary for children',
    description: 'A free diary for parents of children with food allergies: meals, reactions, medication and temperature in one place, with a report for your paediatrician.',
    ogDescription: 'Meals, reactions, medication and temperature in one place. Everything at hand at the doctor’s.',
    image: SITE + '/og-en.png',
    imageAlt: 'Tanjurić, a diary of meals, reactions, medication and temperature for children'
  },
  '/terms': {
    src: '/uvjeti', file: '/uvjeti.html',
    title: 'Terms of Service · Tanjurić',
    description: 'Terms of use of the Tanjurić app and the Tanjurić Premium subscription.'
  },
  '/privacy': {
    src: '/privatnost', file: '/privatnost.html',
    title: 'Privacy Policy · Tanjurić',
    description: 'What data Tanjurić processes, why, where it is stored and what your rights are.'
  },
  '/refunds': {
    src: '/povrat', file: '/povrat.html',
    title: 'Refund Policy · Tanjurić',
    description: 'Refund rules for the Tanjurić Premium subscription.'
  }
};

// Ista sigurnosna zaglavlja kao u vercel.json, za odgovore koje vraća middleware.
var SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'x-frame-options': 'DENY',
  'permissions-policy': 'geolocation=(), microphone=()'
};

export const config = {
  matcher: ['/', '/index.html', '/en', '/en/', '/terms', '/privacy', '/refunds']
};

function attr(s) {
  return String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}
function setMeta(html, prop, value) {
  var re = new RegExp('<meta property="' + prop.replace(/:/g, '\\:') + '" content="[^"]*">');
  return html.replace(re, '<meta property="' + prop + '" content="' + attr(value) + '">');
}

// Hrvatski HTML -> isti HTML s engleskim <head>-om za adresu path.
function englishHead(html, path, page) {
  var url = SITE + path;
  html = html
    .replace('<html lang="hr">', '<html lang="en">')
    .replace(/<title[^>]*>[^<]*<\/title>/, '<title>' + attr(page.title) + '</title>')
    .replace(/<meta name="description"[^>]*>/, '<meta name="description" content="' + attr(page.description) + '">')
    .replace(/<link rel="canonical" href="[^"]*">/, '<link rel="canonical" href="' + url + '">');
  html = setMeta(html, 'og:url', url);
  html = setMeta(html, 'og:title', page.title);
  html = setMeta(html, 'og:description', page.ogDescription || page.description);
  html = setMeta(html, 'og:locale', 'en_GB');
  html = setMeta(html, 'og:locale:alternate', 'hr_HR');
  if (page.image) html = setMeta(html, 'og:image', page.image);
  if (page.imageAlt) html = setMeta(html, 'og:image:alt', page.imageAlt);
  return html;
}

function geoNext(request) {
  var country = (request.headers.get('x-vercel-ip-country') || '').toUpperCase();
  var headers = { 'x-middleware-next': '1' };
  if (country) {
    var lang = HR_COUNTRIES.indexOf(country) >= 0 ? 'hr' : 'en';
    var cookies = request.headers.get('cookie') || '';
    var current = (cookies.match(/(?:^|;\s*)tanjuric_geo=([^;]*)/) || [])[1];
    if (current !== lang) {
      headers['set-cookie'] = COOKIE + '=' + lang + '; Path=/; Max-Age=2592000; SameSite=Lax; Secure';
    }
  }
  return new Response(null, { headers: headers });
}

export default async function middleware(request) {
  var url = new URL(request.url);
  if (url.pathname === '/en/') {
    url.pathname = '/en';
    return Response.redirect(url.toString(), 308);
  }
  var page = EN_PAGES[url.pathname];
  if (!page) return geoNext(request);

  try {
    var res = await fetch(new URL(page.src, url), { headers: { accept: 'text/html' } });
    var type = res.headers.get('content-type') || '';
    if (!res.ok || type.indexOf('text/html') < 0) throw new Error('source ' + res.status);
    var html = englishHead(await res.text(), url.pathname, page);
    var headers = Object.assign({
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'public, max-age=0, must-revalidate',
      'content-language': 'en'
    }, SECURITY_HEADERS);
    return new Response(html, { headers: headers });
  } catch (e) {
    // npr. zaštićeni pregled (preview): ista stranica bez engleskog <head>-a; i18n.js je i dalje prevodi
    return new Response(null, { headers: { 'x-middleware-rewrite': new URL(page.file, url).toString() } });
  }
}
