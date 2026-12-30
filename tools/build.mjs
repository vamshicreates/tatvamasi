// Builds the whole site into dist/ from data/*.json. No dependencies.
//   node tools/build.mjs            published songs only
//   node tools/build.mjs --drafts   also shows songs with status "draft" or "review" (staging)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const OUT = path.join(ROOT, 'dist');
const read = f => JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8'));
const site = read('data/site.json'), cat = read('data/catalogue.json'), i18n = read('data/i18n.json');
const vercel = read('vercel.json');
const staging = process.env.VERCEL_ENV ? process.env.VERCEL_ENV !== 'production' : false;
const drafts = process.argv.includes('--drafts') || staging;
const LANGS = ['en', 'te'];

/* ───────── validation: a broken catalogue stops the deployment ───────── */
const errors = [], warnings = [];
const need = (ok, msg) => { if (!ok) errors.push(msg); };
const by = (list, k = 'id') => new Map(list.map(x => [x[k], x]));
const themes = by(cat.themes), concepts = by(cat.concepts), poets = by(cat.poets), moods = by(cat.moods);
for (const [list, name] of [[cat.themes, 'theme'], [cat.concepts, 'concept'], [cat.poets, 'poet'], [cat.moods, 'mood']])
  need(new Set(list.map(x => x.id)).size === list.length, `Duplicate ${name} id`);
for (const c of cat.concepts) need(themes.has(c.theme), `Concept ${c.id}: unknown theme ${c.theme}`);
for (const k of ['id', 'number', 'slug', 'youtubeId']) {
  const seen = new Set();
  for (const s of cat.songs) { need(!seen.has(s[k]), `Duplicate ${k}: ${s[k]}`); seen.add(s[k]); }
}
const ids = new Set(cat.songs.map(s => s.id));
for (const s of cat.songs) {
  const w = `Tatvam ${s.number} (${s.slug})`;
  need(/^[a-z0-9-]+$/.test(s.slug || ''), `${w}: slug must be lowercase letters, numbers and hyphens`);
  need(/^[\w-]{11}$/.test(s.youtubeId || ''), `${w}: YouTube id is not valid`);
  need(['draft', 'review', 'published'].includes(s.status), `${w}: status must be draft, review or published`);
  need(s.title?.en, `${w}: English title missing`);
  need(s.duration > 0, `${w}: duration (seconds) missing`);
  need(!isNaN(Date.parse(s.publishedAt)), `${w}: publishedAt missing`);
  need(themes.has(s.theme), `${w}: unknown theme ${s.theme}`);
  need(s.concepts?.length, `${w}: needs at least one concept`);
  for (const c of s.concepts || []) { need(concepts.has(c), `${w}: unknown concept ${c}`); need(!concepts.has(c) || concepts.get(c).theme === s.theme, `${w}: concept ${c} belongs to another theme`); }
  for (const m of s.moods || []) need(moods.has(m), `${w}: unknown mood ${m}`);
  need(!s.poet || poets.has(s.poet), `${w}: unknown poet ${s.poet}`);
  for (const r of s.related || []) need(ids.has(r), `${w}: related song ${r} does not exist`);
  need([1, 2, 3].includes(s.artwork?.frame) && s.artwork.zoom >= 1, `${w}: artwork frame (1 to 3) or zoom missing`);
  need(s.alt, `${w}: image description (alt) missing`);
  need(s.meaning?.en, `${w}: meaning missing`);
  if (!s.title?.te) warnings.push(`${w}: Telugu title missing, English will be shown`);
  if (!fs.existsSync(path.join(ROOT, `assets/og/${s.slug}.jpg`))) warnings.push(`${w}: no share preview image, using the default (run tools/og.py)`);
}
for (const [d, id] of Object.entries(cat.daily || {})) need(/^\d{4}-\d\d-\d\d$/.test(d) && ids.has(id), `daily: ${d} → ${id} is not valid`);
for (const [k, v] of Object.entries(i18n)) for (const l of LANGS) need(typeof v[l] === 'string', `Text "${k}" missing in ${l}`);
for (const r of vercel.redirects || []) { const m = r.destination.match(/^\/tatvam\/([^:/]+)$/); if (m) need(cat.songs.some(s => s.slug === m[1]), `Redirect goes to a missing song: ${r.destination}`); }
for (const f of ['art/lotus-panel.webp', 'art/flourish-gold.webp', 'art/lotus-maroon.webp', 'art/smita-signature.svg', 'wordmark.webp', 'wordmark-light.webp', 'og/default.jpg', ...cat.themes.map(t => `art/${t.icon}.webp`)])
  need(fs.existsSync(path.join(ROOT, 'assets', f)), `Missing file assets/${f}`);
if (errors.length) { console.error('Build stopped:\n - ' + errors.join('\n - ')); process.exit(1); }
warnings.forEach(w => console.warn('Note: ' + w));

/* ───────── derived data ───────── */
const songs = cat.songs.filter(s => drafts || s.status === 'published').sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt) || b.number - a.number);
const byNumber = [...songs].sort((a, b) => a.number - b.number);
const latest = songs[0];
const PICKS = 6;
const picks = [...songs.filter(s => s.featuredRank != null).sort((a, b) => a.featuredRank - b.featuredRank), ...songs.filter(s => s.featuredRank == null)].filter(s => s !== latest).slice(0, PICKS);
const inTheme = id => songs.filter(s => s.theme === id);
const inConcept = id => songs.filter(s => s.concepts.includes(id));
const liveConcepts = id => cat.concepts.filter(c => c.theme === id && inConcept(c.id).length);

/* ───────── helpers ───────── */
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const hash = f => crypto.createHash('sha1').update(fs.readFileSync(path.join(ROOT, f))).digest('hex').slice(0, 8);
const time = d => `${Math.floor(d / 60)}:${String(d % 60).padStart(2, '0')}`;
const iso = d => `PT${Math.floor(d / 60)}M${d % 60}S`;
const T = lang => (k, v = {}) => { if (!i18n[k]) throw new Error('Unknown text ' + k); return i18n[k][lang].replace(/\{(\w+)\}/g, (_, x) => v[x]); };
const url = (lang, p) => lang === 'en' ? p : (p === '/' ? '/te' : '/te' + p);
const abs = p => site.baseUrl + (p === '/' ? '/' : p);
const L = (o, lang) => o?.[lang] || o?.en || '';
const plural = (t, k, n) => t(`${k}_${n === 1 ? 'one' : 'other'}`, { n });
const icon = (n, c = '') => `<svg class="i ${c}" aria-hidden="true"><use href="#i-${n}"/></svg>`;
// text that may only exist in English: marks the language and says so on Telugu pages
const enText = (o, lang, tag = 'p', cls = '') => {
  if (lang === 'en' || o[lang]) return `<${tag}${cls ? ` class="${cls}"` : ''}>${esc(L(o, lang))}</${tag}>`;
  return `<${tag}${cls ? ` class="${cls}"` : ''} lang="en">${esc(o.en)}</${tag}>`;
};
const enBadge = (o, lang) => lang !== 'en' && !o?.[lang] ? `<span class="badge">${esc(T(lang)('english_only'))}</span>` : '';

const yt = (id, frame, size, webp) => `https://i.ytimg.com/${webp ? 'vi_webp' : 'vi'}/${id}/${size}${frame}.${webp ? 'webp' : 'jpg'}`;
const set = (id, f, webp) => [['mq', 320], ['hq', 480], ['sd', 640], ['maxres', 1280]].map(([s, w]) => `${yt(id, f || (s === 'maxres' ? 'default' : 'default'), s, webp)} ${w}w`).join(', ');
function still(id, a, alt, sizes, o = {}) {
  const z = a.zoom || 1, sz = sizes.split(',').map(p => p.trim().replace(/(\S+)$/, m => `calc(${m} * ${z})`)).join(', ');
  return `<picture><source type="image/webp" srcset="${set(id, a.frame, 1)}" sizes="${sz}"><img class="still" src="${yt(id, a.frame, 'sd')}" srcset="${set(id, a.frame)}" sizes="${sz}" width="1280" height="720" alt="${esc(alt)}" style="--z:${z};--x:${a.x ?? 50}%;--y:${a.y ?? 20}%" ${o.eager ? 'fetchpriority="high"' : 'loading="lazy" decoding="async"'}></picture>`;
}
const songStill = (s, sizes, o = {}) => still(s.youtubeId, s.artwork, o.alt ?? s.alt, sizes, o);
const title = (s, lang) => L(s.title, lang);
const second = (s, lang) => { const o = lang === 'en' ? 'te' : 'en'; return s.title[o] && s.title[o] !== title(s, lang) ? `<span class="alt-title" lang="${o}">${esc(s.title[o])}</span>` : ''; };
const songUrl = (s, lang) => url(lang, '/tatvam/' + s.slug);

function playThumb(s, lang, sizes, entry, o = {}) {
  const t = T(lang);
  return `<button class="thumb" type="button" data-play="${s.id}" data-entry="${entry}" aria-label="${esc(t('play_song', { t: title(s, lang), d: time(s.duration) }))}">${songStill(s, sizes, { alt: '', ...o })}<span class="pl">${icon('play')}</span><span class="dur" aria-hidden="true">${time(s.duration)}</span></button>`;
}
const heart = (s, lang) => `<button class="heart" type="button" data-save="${s.id}" aria-pressed="false" aria-label="${esc(T(lang)('save', { t: title(s, lang) }))}">${icon('heart')}</button>`;
// Listen page: the video's own YouTube thumbnail in the double gold frame, with its Tatvam tag
function thumbCard(s, lang, entry, h, sizes = '(max-width:620px) 92vw, (max-width:1000px) 46vw, 380px') {
  const t = T(lang), id = s.youtubeId;
  return `<li class="card" data-id="${s.id}"><button class="thumb" type="button" data-play="${s.id}" data-entry="${entry}" aria-label="${esc(t('play_song', { t: title(s, lang), d: time(s.duration) }))}"><picture><source type="image/webp" srcset="${set(id, '', 1)}" sizes="${sizes}"><img class="tn" src="${yt(id, 'default', 'sd')}" srcset="${set(id)}" sizes="${sizes}" width="1280" height="720" alt="" loading="lazy" decoding="async"></picture><span class="num" data-n="${esc(t('tatvam_n', { n: s.number }))}"></span><span class="dur" aria-hidden="true">${time(s.duration)}</span><span class="pl">${icon('play')}</span></button><div class="card-b"><p class="meta">${esc(L(themes.get(s.theme).title, lang))}</p><${h} class="st"><a href="${songUrl(s, lang)}">${esc(title(s, lang))}</a></${h}>${second(s, lang)}<p class="who">${esc(s.artists.join(', '))}<span class="dot"></span>${esc(t('chapter_n', { n: s.chapter }))}</p></div>${heart(s, lang)}</li>`;
}
function card(s, lang, entry, h = 'h3', sizes = '(max-width:620px) 92vw, (max-width:1000px) 46vw, 380px') {
  const t = T(lang);
  return `<li class="card" data-id="${s.id}">${playThumb(s, lang, sizes, entry)}<div class="card-b"><p class="meta">${esc(t('tatvam_n', { n: s.number }))}<span class="th"><span class="dot"></span>${esc(L(themes.get(s.theme).title, lang))}</span></p><${h} class="st"><a href="${songUrl(s, lang)}">${esc(title(s, lang))}</a></${h}>${second(s, lang)}<p class="who">${esc(s.artists.join(', '))}<span class="dot"></span>${esc(t('chapter_n', { n: s.chapter }))}</p></div>${heart(s, lang)}</li>`;
}
const row = (s, lang, entry) => `<li class="row" data-id="${s.id}">${playThumb(s, lang, '120px', entry)}<div><a class="row-t" href="${songUrl(s, lang)}">${esc(title(s, lang))}</a><p class="who">${esc(T(lang)('tatvam_n', { n: s.number }))}<span class="dot"></span>${time(s.duration)}<span class="dot"></span>${esc(s.artists.join(', '))}</p></div>${heart(s, lang)}</li>`;
const medal = (th, size = 112) => `<img src="/assets/art/${th.icon}.webp" width="${size}" height="${size}" alt="" loading="lazy" decoding="async">`;

/* ───────── page shell ───────── */
const V = { css: '', js: '', data: {} };
const NAV = [['journey', '/#about'], ['listen', '/listen'], ['explore', '/explore'], ['smita', '/#smita']];
const navHref = (lang, p) => p.startsWith('/#') ? url(lang, '/') + p.slice(1) : url(lang, p);

function shell({ lang, p, ttl, desc, body, og = 'default', ld, page, head = '', noindex, type = 'website' }) {
  const t = T(lang), other = lang === 'en' ? 'te' : 'en';
  const nav = NAV.map(([k, h]) => `<li><a href="${navHref(lang, h)}" data-nav="${k}"${page === k ? ' aria-current="page"' : ''}>${esc(t('nav_' + k))}</a></li>`).join('');
  const ogImg = fs.existsSync(path.join(ROOT, `assets/og/${og}.jpg`)) ? og : 'default';
  return `<!DOCTYPE html>
<html lang="${lang}" data-page="${page || ''}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(ttl)}</title>
<meta name="description" content="${esc(desc)}">
<meta name="theme-color" content="#FBF3E5">
${noindex || staging ? '<meta name="robots" content="noindex">' : `<link rel="canonical" href="${abs(url(lang, p))}">
${LANGS.map(l => `<link rel="alternate" hreflang="${l}" href="${abs(url(l, p))}">`).join('\n')}
<link rel="alternate" hreflang="x-default" href="${abs(url('en', p))}">`}
<meta property="og:site_name" content="Tatvamasi">
<meta property="og:type" content="${type}">
<meta property="og:title" content="${esc(ttl)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${abs(url(lang, p))}">
<meta property="og:locale" content="${lang === 'te' ? 'te_IN' : 'en_IN'}">
<meta property="og:image" content="${site.baseUrl}/assets/og/${ogImg}.jpg">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="/assets/art/medal-devotion.webp" type="image/webp">
<link rel="preconnect" href="https://i.ytimg.com">
<link rel="preload" href="/assets/fonts/cormorant-garamond-latin-600-normal.woff2" as="font" type="font/woff2" crossorigin>
<script>document.documentElement.classList.add('js')</script>
${head}<link rel="stylesheet" href="/assets/app/style.css?v=${V.css}">
${ld ? `<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, '\\u003c')}</script>` : ''}
</head>
<body>
<a class="skip" href="#main">${esc(t('skip'))}</a>
${SPRITE}
<header class="top" id="top">
  <div class="wrap top-in">
    <a class="brand" href="${url(lang, '/')}" data-home aria-label="${esc(t('home_label'))}"><img src="/assets/wordmark.webp" width="726" height="100" alt="Tatvamasi"></a>
    <button class="menu-b" type="button" id="menu-b" aria-expanded="false" aria-controls="menu">${icon('menu')}<span>${esc(t('menu'))}</span></button>
    <nav class="menu" id="menu" aria-label="${esc(t('nav_label'))}">
      <ul>${nav}</ul>
      <div class="menu-x"><a class="yt" href="${site.channelUrl}" target="_blank" rel="noopener" data-out="channel">YouTube</a><a class="lang" href="${url(other, p)}" hreflang="${other}" lang="${other}" data-lang="${other}">${esc(t('other_lang'))}</a></div>
    </nav>
  </div>
</header>
<main id="main" tabindex="-1">
${body}
</main>
<footer class="foot">
  <div class="wrap">
    <img class="foot-orn" src="/assets/art/flourish-gold.webp" width="560" height="171" alt="" loading="lazy" decoding="async">
    <ul class="foot-n">${nav.replace(/ data-nav="\w+"/g, '').replace(/ aria-current="page"/g, '')}<li><a href="${site.channelUrl}" target="_blank" rel="noopener" data-out="channel">YouTube</a></li></ul>
    <p>${esc(t('footer_1'))}<br>Built by <a href="https://swipeupproductions.com/" target="_blank" rel="noopener">Swipeup Productions</a></p>
  </div>
</footer>
<a class="to-top" id="to-top" href="#top" hidden>${icon('up')}<span>${esc(t('back_top'))}</span></a>
${DIALOGS(t)}
<script src="/assets/app/data-${lang}.js?v=${V.data[lang]}" defer></script>
<script src="/assets/app/app.js?v=${V.js}" defer></script>
</body>
</html>
`;
}
const SPRITE = `<svg width="0" height="0" style="position:absolute" aria-hidden="true"><symbol id="i-play" viewBox="0 0 24 24"><path d="M8 5.2v13.6L19 12z" fill="currentColor"/></symbol><symbol id="i-heart" viewBox="0 0 24 24"><path d="M12 20.3S3.8 15.4 3.8 9.4A4.5 4.5 0 0 1 12 6.9a4.5 4.5 0 0 1 8.2 2.5c0 6-8.2 10.9-8.2 10.9z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></symbol><symbol id="i-menu" viewBox="0 0 24 24"><path d="M4 8h16M4 16h16" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></symbol><symbol id="i-x" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></symbol><symbol id="i-up" viewBox="0 0 24 24"><path d="M12 19V6M6 11.5L12 5.500l6 6" stroke="currentColor" stroke-width="1.8" fill="none" stroke-linecap="round" stroke-linejoin="round"/></symbol><symbol id="i-share" viewBox="0 0 24 24"><path d="M12 15V4M8 7.500L12 3.700l4 3.800M5 12v7.500h14V12" stroke="currentColor" stroke-width="1.7" fill="none" stroke-linecap="round" stroke-linejoin="round"/></symbol><symbol id="i-search" viewBox="0 0 24 24"><path d="M10.500 17a6.500 6.500 0 1 0 0-13 6.500 6.500 0 0 0 0 13zM15.500 15.500L20 20" stroke="currentColor" stroke-width="1.8" fill="none" stroke-linecap="round"/></symbol></svg>`;
const DIALOGS = t => `<dialog class="dlg player" id="player" aria-labelledby="pl-title">
  <div class="dlg-top"><button type="button" class="x" data-close aria-label="${esc(t('close'))}">${icon('x')}</button></div>
  <p class="meta" id="pl-meta"></p>
  <h2 id="pl-title"></h2>
  <div class="frame" id="pl-frame"></div>
  <div class="pl-err" id="pl-err" role="alert" hidden><p id="pl-err-t"></p><button type="button" class="btn sm" id="pl-retry">${esc(t('retry'))}</button></div>
  <div class="pl-q" id="pl-q" hidden><button type="button" class="btn sm ghost" id="pl-prev">${esc(t('prev'))}</button><span id="pl-pos" aria-live="polite"></span><button type="button" class="btn sm ghost" id="pl-next">${esc(t('next'))}</button><button type="button" class="btn sm ghost" id="pl-stop">${esc(t('stop'))}</button></div>
  <div class="pl-acts"><a class="btn sm" id="pl-yt" target="_blank" rel="noopener" href="${site.channelUrl}">${esc(t('open_youtube'))}</a><a class="btn sm ghost" id="pl-read" href="/">${esc(t('read_meaning'))}</a><button type="button" class="btn sm ghost" id="pl-share">${icon('share')}${esc(t('share'))}</button></div>
</dialog>
<dialog class="dlg sheet" id="share" aria-labelledby="sh-h">
  <div class="dlg-top"><button type="button" class="x" data-close aria-label="${esc(t('close'))}">${icon('x')}</button></div>
  <h2 id="sh-h">${esc(t('share_h'))}</h2>
  <p class="sh-song" id="sh-song"></p>
  <label for="sh-url">${esc(t('link_label'))}</label>
  <input id="sh-url" type="text" readonly>
  <div class="sh-acts"><button type="button" class="btn sm" id="sh-copy">${esc(t('copy'))}</button><a class="btn sm ghost" id="sh-wa" target="_blank" rel="noopener" href="https://wa.me/">${esc(t('whatsapp'))}</a><button type="button" class="btn sm ghost" id="sh-dev" hidden>${esc(t('share_device'))}</button><button type="button" class="btn sm ghost" id="sh-card">${esc(t('make_card'))}</button></div>
  <p class="sh-msg" id="sh-msg" role="status"></p>
</dialog>
<dialog class="dlg sheet" id="maker" aria-labelledby="mk-h">
  <div class="dlg-top"><button type="button" class="x" data-close aria-label="${esc(t('close'))}">${icon('x')}</button></div>
  <h2 id="mk-h">${esc(t('card_h'))}</h2>
  <fieldset class="seg"><legend>${esc(t('card_size'))}</legend><label><input type="radio" name="mk" value="1350" checked><span>${esc(t('card_post'))}</span></label><label><input type="radio" name="mk" value="1920"><span>${esc(t('card_story'))}</span></label></fieldset>
  <canvas id="mk-c" width="1080" height="1350" role="img"></canvas>
  <div class="sh-acts"><button type="button" class="btn sm" id="mk-dl">${esc(t('download'))}</button><button type="button" class="btn sm ghost" id="mk-sh" hidden>${esc(t('share_image'))}</button></div>
  <p class="sh-msg" id="mk-msg" role="status"></p>
</dialog>
<div class="toast" id="toast" role="status" aria-live="polite"></div>`;

/* ───────── home ───────── */
function home(lang) {
  const t = T(lang), h = site.hero, n = songs.length;
  const hs = '(max-width:820px) 150vw, 90vw';
  const paths = cat.themes.map(th => `<li><a class="path" href="${url(lang, '/explore')}?theme=${th.id}" data-theme-link="${th.id}">${medal(th)}<span class="path-q">${esc(L(th.prompt, lang))}</span><span class="path-t">${esc(L(th.title, lang))}</span></a></li>`).join('');
  const body = `
<section class="hero" aria-labelledby="h1">
  <div class="hero-m"><picture><source type="image/webp" srcset="${set(h.youtubeId, h.frame, 1)}" sizes="${hs}"><img src="${yt(h.youtubeId, h.frame, 'maxres')}" srcset="${set(h.youtubeId, h.frame)}" sizes="${hs}" width="1280" height="720" alt="${esc(t('hero_alt'))}" fetchpriority="high"></picture></div>
  <div class="wrap hero-c">
    <h1 id="h1"><span class="vh">${esc(t('h1_name'))}: </span>${esc(t('h1_line'))}</h1>
    <p class="hero-1">${esc(t('hero_1'))}</p>
    <p class="hero-2">${esc(t('hero_2'))}</p>
    <div class="acts"><button type="button" class="btn gold" data-play="${latest.id}" data-entry="hero">${icon('play')}${esc(t('begin'))}</button><a class="btn line" href="#about">${esc(t('discover'))}</a></div>
    <p class="hero-n">${esc(t('released_so_far', { n }))}</p>
  </div>
</section>

<section class="sec journey" id="about" aria-labelledby="about-h">
  <div class="wrap two">
    <div class="rv">
      <img class="lotus" src="/assets/art/lotus-maroon.webp" width="300" height="158" alt="">
      <h2 id="about-h">${esc(t('journey_h'))}</h2>
      <p class="lead">${esc(t('journey_1'))}</p>
      <p>${esc(t('journey_2'))}</p>
    </div>
    <div class="film rv">
      <button class="thumb" type="button" data-film data-entry="film" aria-label="${esc(t('film_play', { d: time(site.filmDuration) }))}">${still(site.filmId, { frame: '', zoom: 1 }, '', '(max-width:900px) 92vw, 600px')}<span class="pl">${icon('play')}</span><span class="dur" aria-hidden="true">${time(site.filmDuration)}</span></button>
      <p class="film-l"><span>${esc(t('film_label'))}</span>${esc(t('film_title'))}</p>
    </div>
  </div>
</section>

<section class="sec latest dark" aria-labelledby="latest-h">
  <div class="wrap">
    <div class="feat">
      <div class="feat-m">${playThumb(latest, lang, '(max-width:900px) 92vw, 720px', 'latest', { alt: '' })}</div>
      <div class="feat-c rv">
        <h2 class="kick" id="latest-h">${esc(t('latest_h'))}</h2>
        <h3 class="feat-t"><a href="${songUrl(latest, lang)}">${esc(title(latest, lang))}</a></h3>
        ${second(latest, lang)}
        <p class="meta">${esc(t('tatvam_n', { n: latest.number }))}<span class="dot"></span>${esc(L(themes.get(latest.theme).title, lang))}<span class="dot"></span>${time(latest.duration)}</p>
        ${enText(latest.meaning, lang, 'p', 'feat-p')}${enBadge(latest.meaning, lang)}
        <div class="acts"><button type="button" class="btn gold" data-play="${latest.id}" data-entry="latest">${icon('play')}${esc(t('play'))}</button><a class="btn line" href="${songUrl(latest, lang)}">${esc(t('read_meaning'))}</a></div>
      </div>
    </div>
  </div>
</section>

<section class="sec sand" id="paths" aria-labelledby="paths-h">
  <div class="wrap"><h2 class="mid" id="paths-h">${esc(t('paths_h'))}</h2><ul class="paths">${paths}</ul></div>
</section>

<section class="sec" id="more" aria-labelledby="picks-h">
  <div class="wrap">
    <h2 id="picks-h">${esc(t('picks_h'))}</h2>
    <ul class="grid compact">${picks.map(s => card(s, lang, 'home')).join('')}</ul>
    <div class="prog">
      <div class="prog-h"><strong>${esc(t('progress', { n, total: cat.total }))}</strong><a class="btn" href="${url(lang, '/listen')}">${esc(t('view_all', { n }))}</a></div>
      <div class="prog-l" aria-hidden="true"><i style="--p:${n / cat.total}"></i></div>
      <p>${esc(t('progress_text', { n, total: cat.total }))}</p>
    </div>
  </div>
</section>

<section class="sec today" id="today" aria-labelledby="today-h" hidden>
  <div class="wrap today-in">
    <div id="today-m"></div>
    <div><h2 class="kick" id="today-h">${esc(t('today_h'))}</h2><p class="today-l" id="today-l"></p><p id="today-p"${lang === 'en' ? '' : ' lang="en"'}></p>${lang === 'en' ? '' : `<span class="badge">${esc(t('english_only'))}</span>`}<p class="meta" id="today-s"></p>
    <div class="acts"><button type="button" class="btn" id="today-play">${icon('play')}${esc(t('listen'))}</button><a class="btn ghost" id="today-m-a" href="${url(lang, '/listen')}">${esc(t('meaning'))}</a><button type="button" class="btn ghost" id="today-share">${icon('share')}${esc(t('share'))}</button></div></div>
  </div>
</section>

<section class="sec smita" id="smita" aria-labelledby="smita-h">
  <div class="wrap two">
    <div class="port rv"><picture><source type="image/webp" srcset="https://i.ytimg.com/vi_webp/${site.portrait.youtubeId}/maxresdefault.webp"><img src="https://i.ytimg.com/vi/${site.portrait.youtubeId}/maxresdefault.jpg" width="1280" height="720" alt="${esc(t('smita_alt'))}" loading="lazy" decoding="async"></picture></div>
    <div class="rv">
      <h2 id="smita-h">${esc(t('smita_h'))}</h2>
      <p>${esc(t('smita_1'))}</p>
      <p>${esc(t('smita_2'))}</p>
      <figure class="say"><blockquote lang="en">${esc(t('smita_quote'))}</blockquote><figcaption>${esc(t('smita_quote_src'))}</figcaption></figure>
      <img class="sig" src="/assets/art/smita-signature.svg" width="238" height="212" alt="${lang === 'en' ? 'Smita’s signature' : 'స్మిత సంతకం'}" loading="lazy">
    </div>
  </div>
</section>

<section class="closing dark" aria-labelledby="close-h">
  <div class="wrap closing-in">
    <div class="petal"><img src="/assets/art/lotus-panel.webp" width="900" height="1608" alt="" loading="lazy" decoding="async"><p><b lang="sa-Latn">Tat Tvam Asi</b><span>${esc(t('close_1'))}</span></p></div>
    <div class="rv"><h2 id="close-h">${esc(t('close_h'))}</h2><p>${esc(t('close_p'))}</p><div class="acts"><a class="btn gold" href="${site.subscribeUrl}" target="_blank" rel="noopener" data-out="subscribe">${esc(t('subscribe'))}</a></div></div>
  </div>
</section>`;
  const head = `<script>${lang === 'en' ? `try{if(!location.hash&&!location.search&&localStorage.getItem('tv:lang')==='te'&&document.referrer.indexOf(location.origin)!==0)location.replace('/te')}catch(e){}` : ''}if(location.hash==='#tatvas')location.replace('${url(lang, '/listen')}');if(location.hash==='#explore')location.replace('${url(lang, '/explore')}')</script>
<link rel="preload" as="image" type="image/webp" imagesrcset="${set(h.youtubeId, h.frame, 1)}" imagesizes="${hs}" fetchpriority="high">
`;
  const ld = { '@context': 'https://schema.org', '@graph': [{ '@type': 'WebSite', name: 'Tatvamasi', url: abs('/'), inLanguage: LANGS }, { '@type': 'MusicPlaylist', name: 'Tatvamasi: Nāda to Nirvāna', numTracks: n, url: abs(url(lang, '/listen')) }] };
  return shell({ lang, p: '/', ttl: t('site_title'), desc: t('home_desc'), body, head, ld, page: 'home' });
}

/* ───────── listen ───────── */
const opts = (list, any) => `<option value="">${esc(any)}</option>` + list.map(([v, l]) => `<option value="${v}">${esc(l)}</option>`).join('');
function listen(lang) {
  const t = T(lang), ch = [...new Set(songs.map(s => s.chapter))].sort((a, b) => a - b);
  const body = `
<section class="phead"><div class="wrap"><h1>${esc(t('listen_h'))}</h1><p class="lead">${esc(t('listen_p'))}</p></div></section>
<section class="lib" aria-label="${esc(t('listen_h'))}">
  <div class="wrap">
    <form class="find" id="find" role="search" hidden>
      <div class="f-q"><label for="q">${esc(t('search'))}</label><span class="f-i">${icon('search')}<input id="q" name="q" type="search" autocomplete="off" placeholder="${esc(t('search_ph'))}"></span></div>
      <div><label for="f-theme">${esc(t('theme'))}</label><select id="f-theme" name="theme">${opts(cat.themes.map(x => [x.id, L(x.title, lang)]), t('all_themes'))}</select></div>
      <div><label for="f-chapter">${esc(t('chapter'))}</label><select id="f-chapter" name="chapter">${opts(ch.map(c => [c, t('chapter_n', { n: c })]), t('all_chapters'))}</select></div>
      <div><label for="f-mood">${esc(t('mood'))}</label><select id="f-mood" name="mood">${opts(cat.moods.map(m => [m.id, L(m.title, lang)]), t('all_moods'))}</select></div>
      <div><label for="f-sort">${esc(t('sort'))}</label><select id="f-sort" name="sort"><option value="">${esc(t('sort_new'))}</option><option value="number">${esc(t('sort_num'))}</option></select></div>
      <label class="chk"><input type="checkbox" name="saved" id="f-saved" value="1"><span>${icon('heart')}${esc(t('saved'))}</span></label>
    </form>
    <div class="bar" id="bar" hidden><p id="count" role="status" aria-live="polite"></p><button type="button" class="link" id="clear" hidden>${esc(t('clear'))}</button><button type="button" class="btn sm ghost" id="play-list">${icon('play')}${esc(t('play_these'))}</button></div>
    <p class="saved-note" id="saved-note" hidden>${esc(t('saved_note'))}</p>
    <ul class="grid framed" id="list">${songs.map(s => thumbCard(s, lang, 'library', 'h2')).join('')}</ul>
    <div class="empty" id="empty" hidden><h2>${esc(t('empty_h'))}</h2><p id="empty-p">${esc(t('empty_p'))}</p><button type="button" class="btn" id="empty-clear">${esc(t('clear'))}</button></div>
    <div class="more"><button type="button" class="btn" id="more-b" hidden></button></div>
  </div>
</section>`;
  return shell({ lang, p: '/listen', ttl: `${t('listen_h')} · ${t('h1_name')}`, desc: t('listen_desc'), body, page: 'listen', og: 'listen' });
}

/* ───────── explore ───────── */
function explore(lang) {
  const t = T(lang);
  const tab = (id, label, img = '') => `<li><a href="${url(lang, '/explore')}${id ? '?theme=' + id : ''}" data-pick="${id}">${img}<span>${esc(label)}</span></a></li>`;
  const sections = cat.themes.map(th => {
    const cs = liveConcepts(th.id), n = inTheme(th.id).length;
    return `<section class="way" id="${th.id}" data-way="${th.id}" aria-labelledby="w-${th.id}">
  <div class="way-h">${medal(th, 96)}<div><p class="way-t">${esc(L(th.title, lang))}</p><h2 id="w-${th.id}">${esc(L(th.prompt, lang))}</h2><p>${esc(L(th.intro, lang))}</p><p class="meta">${esc(t('across', { s: plural(t, 'songs', n), c: plural(t, 'concepts', cs.length) }))}</p>
  <div class="acts"><a class="btn way-open" href="${url(lang, '/explore')}?theme=${th.id}" data-pick="${th.id}">${esc(t('open_path'))}</a><button type="button" class="btn ghost" data-queue="${th.id}">${icon('play')}${esc(t('play_these'))}</button></div></div></div>
  <div class="ideas">${cs.map(c => `<article class="idea" id="${c.id}"><h3>${esc(L(c.name, lang))}</h3><p class="idea-s">${esc(L(c.sub, lang))}</p>${enText(c.text, lang)}${enBadge(c.text, lang)}<ul class="rows">${inConcept(c.id).map(s => row(s, lang, 'explore')).join('')}</ul></article>`).join('')}</div>
</section>`;
  }).join('\n');
  const body = `
<section class="phead"><div class="wrap"><h1>${esc(t('explore_h'))}</h1><p class="lead">${esc(t('explore_p'))}</p></div></section>
<nav class="picks" id="picks" aria-label="${esc(t('choose_path'))}"><div class="wrap"><ul>${tab('', t('all_paths'))}${cat.themes.map(th => tab(th.id, L(th.title, lang), `<img src="/assets/art/${th.icon}.webp" width="44" height="44" alt="">`)).join('')}</ul></div></nav>
<div class="wrap ways" id="ways">${sections}</div>
<p class="vh" id="way-live" role="status" aria-live="polite"></p>`;
  const head = `<script>(function(){var h=location.hash.slice(1),q=new URLSearchParams(location.search).get('theme')||h;if(/^(${cat.themes.map(x => x.id).join('|')})$/.test(q))document.documentElement.setAttribute('data-way',q);else document.documentElement.setAttribute('data-way','all')})()</script>
<style>${cat.themes.map(x => `.js[data-way="${x.id}"] .way:not([data-way="${x.id}"])`).join(',')},.js[data-way="all"] .ideas{display:none}</style>
`;
  return shell({ lang, p: '/explore', ttl: `${t('explore_h')} · ${t('h1_name')}`, desc: t('explore_desc'), body, head, page: 'explore', og: 'explore' });
}

/* ───────── one page per song ───────── */
function song(s, lang) {
  const t = T(lang), th = themes.get(s.theme), poet = poets.get(s.poet);
  const i = byNumber.indexOf(s), prev = byNumber[i - 1], next = byNumber[i + 1];
  const related = [...new Set([...(s.related || []).map(id => songs.find(x => x.id === id)).filter(Boolean), ...songs.filter(x => x.concepts.some(c => s.concepts.includes(c))), ...songs.filter(x => x.poet && x.poet === s.poet), ...inTheme(s.theme)])].filter(x => x !== s).slice(0, 3);
  const step = (x, k) => `<a class="step ${k}" id="step-${k}" href="${x ? songUrl(x, lang) : '#'}"${x ? '' : ' hidden'}><span>${esc(t(k))}</span><b>${x ? esc(title(x, lang)) : ''}</b></a>`;
  const body = `
<article>
<header class="song dark"><div class="wrap">
  <p class="crumb"><a href="${url(lang, '/listen')}">${esc(t('breadcrumb'))}</a></p>
  <div class="feat">
    <div class="feat-m">${playThumb(s, lang, '(max-width:900px) 92vw, 720px', 'song', { alt: s.alt, eager: true })}</div>
    <div class="feat-c">
      <h1>${esc(title(s, lang))}</h1>${second(s, lang)}
      <p class="meta">${esc(t('tatvam_n', { n: s.number }))}<span class="dot"></span><a href="${url(lang, '/explore')}?theme=${th.id}">${esc(L(th.title, lang))}</a><span class="dot"></span>${esc(t('chapter_n', { n: s.chapter }))}<span class="dot"></span>${time(s.duration)}</p>
      <p class="who">${esc(t('sung_by', { a: s.artists.join(', ') }))}</p>
      <div class="acts"><button type="button" class="btn gold" data-play="${s.id}" data-entry="song">${icon('play')}${esc(t('play'))}</button><button type="button" class="btn line" data-share="${s.id}">${icon('share')}${esc(t('share'))}</button>${heart(s, lang)}</div>
    </div>
  </div>
</div></header>
<div class="wrap read" id="meaning">
  <section class="say-main"><h2>${esc(t('song_meaning_h'))}</h2>${enBadge(s.meaning, lang)}${enText(s.meaning, lang, 'p', 'lead')}${s.note ? `<p${lang === 'en' ? '' : ' lang="en"'}>${esc(s.note)}</p>` : ''}
  ${s.reflection ? enText(s.reflection, lang, 'blockquote') : ''}
  <p><a href="https://www.youtube.com/watch?v=${s.youtubeId}" target="_blank" rel="noopener" data-out="note">${esc(t('note_yt'))}</a></p></section>
  <section class="idea-side"><h2>${esc(t('song_concept_h'))}</h2>${s.concepts.map(id => concepts.get(id)).map(c => `<h3>${esc(L(c.name, lang))}</h3><p class="idea-s">${esc(L(c.sub, lang))}</p>${enText(c.text, lang)}${enBadge(c.text, lang)}`).join('')}</section>
</div>
${poet || s.lyrics || s.credits.length ? `<div class="sand"><div class="wrap read more-read">
  <div>${poet ? `<section><h2>${esc(t(poet.id === 'traditional' ? 'origin_h' : 'poet_h'))}</h2><h3>${esc(L(poet.name, lang))}</h3>${poet.context ? enText(poet.context, lang) + enBadge(poet.context, lang) : ''}</section>` : ''}
  ${s.lyrics?.transliteration ? `<section class="lyr"><h2>${esc(t('lyrics_h'))}</h2>${s.lyrics.transliteration.map(v => `<p lang="${s.number === 2 ? 'te' : 'sa'}-Latn">${v.map(esc).join('<br>')}</p>`).join('')}</section>` : ''}</div>
  <section><h2>${esc(t('credits_h'))}</h2><dl class="cred"${lang === 'en' ? '' : ' lang="en"'}>${s.credits.map(([r, n]) => `<div><dt>${esc(r)}</dt><dd>${esc(n)}</dd></div>`).join('')}</dl></section>
</div></div>` : ''}
</article>
<nav class="wrap steps" aria-label="${esc(t('nav_listen'))}">${step(prev, 'prev')}${step(next, 'next')}</nav>
${related.length ? `<section class="sec rel" aria-labelledby="rel-h"><div class="wrap"><h2 id="rel-h">${esc(t('related_h'))}</h2><ul class="grid compact">${related.map(x => card(x, lang, 'related')).join('')}</ul></div></section>` : ''}`;
  const thumb = yt(s.youtubeId, s.artwork.frame, 'maxres');
  const ld = { '@context': 'https://schema.org', '@graph': [
    { '@type': 'VideoObject', name: `${s.title.en} · Tatvamasi`, description: s.meaning.en, thumbnailUrl: [thumb], uploadDate: s.publishedAt, duration: iso(s.duration), embedUrl: `https://www.youtube.com/embed/${s.youtubeId}`, url: abs(songUrl(s, lang)) },
    { '@type': 'MusicRecording', name: s.title.en, alternateName: s.title.te, duration: iso(s.duration), byArtist: s.artists.map(a => ({ '@type': 'Person', name: a })), url: abs(songUrl(s, lang)), datePublished: s.publishedAt.slice(0, 10) }] };
  return shell({ lang, p: '/tatvam/' + s.slug, ttl: `${title(s, lang)} · ${t('tatvam_n', { n: s.number })} · ${t('h1_name')}`, desc: t('song_desc', { t: title(s, lang), n: s.number, a: s.artists.join(', ') }), body, ld, page: 'song', og: s.slug, type: 'music.song' }).replace('data-page="song"', `data-page="song" data-song="${s.id}"`);
}

/* ───────── write everything ───────── */
fs.rmSync(OUT, { recursive: true, force: true });
const write = (f, c) => { const p = path.join(OUT, f); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, c); };
fs.cpSync(path.join(ROOT, 'assets'), path.join(OUT, 'assets'), { recursive: true });
const min = s => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s*\n\s*/g, '\n').replace(/\n+/g, '\n');
write('assets/app/style.css', min(fs.readFileSync(path.join(ROOT, 'src/style.css'), 'utf8')));
fs.copyFileSync(path.join(ROOT, 'src/app.js'), path.join(OUT, 'assets/app/app.js'));
V.css = hash('src/style.css'); V.js = hash('src/app.js');
const JSKEYS = ['save', 'saved_toast', 'removed_toast', 'save_fail', 'showing', 'load_more', 'empty_p', 'empty_saved', 'player_error', 'player_skip', 'queue_pos', 'queue_done', 'copied', 'copy_fail', 'share_image_fail', 'tatvam_n', 'film_title', 'film_label', 'menu', 'close', 'card_h', 'play_song'];
for (const lang of LANGS) {
  const d = {
    lang, home: url(lang, '/'), base: site.baseUrl, film: site.filmId, analytics: site.analytics.provider, daily: cat.daily || {},
    text: Object.fromEntries(JSKEYS.map(k => [k, i18n[k][lang]])),
    themes: Object.fromEntries(cat.themes.map(x => [x.id, L(x.title, lang)])),
    concepts: Object.fromEntries(cat.concepts.map(c => [c.id, { name: L(c.name, lang), sub: L(c.sub, lang), sub_en: c.sub.en, text: c.text.en }])),
    songs: songs.map(s => ({ id: s.id, n: s.number, y: s.youtubeId, u: songUrl(s, lang), t: title(s, lang), en: s.title.en, d: s.duration, ch: s.chapter, th: s.theme, c: s.concepts[0], cs: s.concepts, m: s.moods, a: s.artists.join(', '), art: [s.artwork.frame, s.artwork.zoom, s.artwork.x, s.artwork.y], k: [s.title.en, s.title.te, ...s.aliases, ...s.artists, ...(s.poet ? [poets.get(s.poet).name.en, poets.get(s.poet).name.te, ...poets.get(s.poet).aliases] : [])].filter(Boolean) }))
  };
  const js = 'window.TV=' + JSON.stringify(d) + ';';
  V.data[lang] = crypto.createHash('sha1').update(js).digest('hex').slice(0, 8);
  write(`assets/app/data-${lang}.js`, js);
}
const file = p => (p === '/' ? '' : p.slice(1) + '/') + 'index.html';
for (const lang of LANGS) {
  write(file(url(lang, '/')), home(lang));
  write(file(url(lang, '/listen')), listen(lang));
  write(file(url(lang, '/explore')), explore(lang));
  for (const s of songs) write(file(songUrl(s, lang)), song(s, lang));
}
const t = T('en');
write('404.html', shell({ lang: 'en', p: '/404', ttl: `${t('nf_h')} · Tatvamasi`, desc: t('nf_p'), noindex: true, page: '404', body: `<section class="phead nf"><div class="wrap"><h1>${esc(t('nf_h'))}</h1><p class="lead">${esc(t('nf_p'))}</p><a class="btn" href="/listen">${esc(t('view_all', { n: songs.length }))}</a></div></section>` }));
// old address of the Explore guide: carries #devotion, #wisdom, #liberation and #together across
write('tatvas.html', `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Explore the Wisdom · Tatvamasi</title><meta name="robots" content="noindex"><link rel="canonical" href="${abs('/explore')}"><script>var h=location.hash.slice(1);location.replace('/explore'+(/^(devotion|wisdom|liberation|together)$/.test(h)?'?theme='+h:''))</script><noscript><meta http-equiv="refresh" content="0;url=/explore"></noscript></head><body><a href="/explore">Explore the Wisdom</a></body></html>`);
const pages = ['/', '/listen', '/explore', ...songs.map(s => '/tatvam/' + s.slug)];
write('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${pages.flatMap(p => LANGS.map(l => `<url><loc>${abs(url(l, p))}</loc>${LANGS.map(x => `<xhtml:link rel="alternate" hreflang="${x}" href="${abs(url(x, p))}"/>`).join('')}</url>`)).join('\n')}\n</urlset>\n`);
write('robots.txt', staging ? 'User-agent: *\nDisallow: /\n' : `User-agent: *\nAllow: /\nSitemap: ${abs('/sitemap.xml')}\n`);
const review = cat.concepts.filter(c => c.needsReview).map(c => c.id);
console.log(`Built ${songs.length} songs, ${pages.length * 2 + 2} pages. Latest: Tatvam ${latest.number}. ` + cat.themes.map(x => `${x.id} ${inTheme(x.id).length}`).join(', '));
if (review.length) console.log('Waiting for editorial review: ' + review.join(', '));
