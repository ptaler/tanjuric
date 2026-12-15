<?php
// Router za lokalni PHP poslužitelj (php -S) dostupan na lokalnoj mreži:
// ne poslužuje skrivene mape i datoteke (.git, .claude, ...) ni mapu supabase/.
$path = rawurldecode(parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH) ?? '/');
if (preg_match('#(^|/)\.|^/supabase(/|$)#i', $path)) {
    http_response_code(404);
    header('Content-Type: text/plain; charset=utf-8');
    echo 'Not found';
    return true;
}
// čiste adrese kao na Vercelu (vercel.json rewrites; engleski <head> radi middleware.js samo na Vercelu)
$clean = ['/en' => 'index.html', '/uvjeti' => 'uvjeti.html', '/privatnost' => 'privatnost.html', '/povrat' => 'povrat.html',
          '/terms' => 'uvjeti.html', '/privacy' => 'privatnost.html', '/refunds' => 'povrat.html',
          '/admin' => 'admin.html', '/izvjestaj' => 'izvjestaj.html'];
if (isset($clean[$path])) {
    header('Content-Type: text/html; charset=utf-8');
    readfile(__DIR__ . '/../' . $clean[$path]);
    return true;
}
return false;
