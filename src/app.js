(function () {
  'use strict';
  const TV = window.TV; if (!TV) return;
  const $ = (s, r) => (r || document).querySelector(s), $$ = (s, r) => [...(r || document).querySelectorAll(s)];
  const root = document.documentElement, page = root.dataset.page;
  const song = id => TV.songs.find(s => s.id === id);
  const tx = (k, v) => TV.text[k].replace(/\{(\w+)\}/g, (_, x) => v[x]);
  const store = { get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }, set(k, v) { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } } };
  const calm = matchMedia('(prefers-reduced-motion: reduce)');

  /* ───────── measurement ─────────
     Every event is announced on window as "tatvamasi:event". It leaves the browser only when a provider is set in
     data/site.json, and never when the visitor asks not to be tracked. Search text is never included. */
  const mayTrack = TV.analytics && !navigator.globalPrivacyControl && navigator.doNotTrack !== '1';
  function track(name, data) {
    const d = Object.assign({ page, locale: TV.lang, device: innerWidth < 700 ? 'phone' : innerWidth < 1100 ? 'tablet' : 'desktop' }, data);
    window.dispatchEvent(new CustomEvent('tatvamasi:event', { detail: Object.assign({ name }, d) }));
    if (mayTrack && TV.analytics === 'vercel') { window.va = window.va || function () { (window.vaq = window.vaq || []).push(arguments); }; window.va('event', { name, data: d }); }
  }
  if (mayTrack && TV.analytics === 'vercel') { const s = document.createElement('script'); s.defer = true; s.src = '/_vercel/insights/script.js'; document.head.append(s); }
  if (page === 'home') track('home_view');

  let toastT;
  function toast(m) { const t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 2600); }

  /* ───────── menu ───────── */
  const mb = $('#menu-b'), menu = $('#menu');
  function setMenu(open, focus) {
    menu.classList.toggle('open', open); mb.setAttribute('aria-expanded', open);
    $('span', mb).textContent = open ? TV.text.close : TV.text.menu; $('use', mb).setAttribute('href', open ? '#i-x' : '#i-menu');
    if (!open && focus) mb.focus();
  }
  mb.addEventListener('click', () => setMenu(!menu.classList.contains('open')));
  menu.addEventListener('click', e => { if (e.target.closest('a')) setMenu(false); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && menu.classList.contains('open')) setMenu(false, true); });
  document.addEventListener('click', e => { if (menu.classList.contains('open') && !e.target.closest('.top')) setMenu(false); });
  const syncHead = () => root.style.setProperty('--head', $('#top').offsetHeight + 'px'); syncHead(); addEventListener('resize', syncHead);

  // active section on the home page
  if (page === 'home' && 'IntersectionObserver' in window) {
    const link = { about: $('[data-nav=journey]', menu), smita: $('[data-nav=smita]', menu) }, on = {};
    const io = new IntersectionObserver(es => { es.forEach(e => on[e.target.id] = e.isIntersecting); for (const k in link) on[k] ? link[k].setAttribute('aria-current', 'location') : link[k].removeAttribute('aria-current'); }, { rootMargin: '-40% 0px -50% 0px' });
    ['about', 'smita'].forEach(i => io.observe($('#' + i)));
  }
  // links back to the page already open
  document.addEventListener('click', e => {
    const a = e.target.closest('a'); if (!a) return;
    if (a.matches('[data-home]') && page === 'home') { e.preventDefault(); scrollTo({ top: 0 }); history.replaceState(null, '', location.pathname); }
    if (a.id === 'to-top') { e.preventDefault(); scrollTo({ top: 0 }); $('.brand').focus({ preventScroll: true }); }
    if (a.dataset.lang) { store.set('tv:lang', a.dataset.lang); a.href = a.getAttribute('href').split(/[?#]/)[0] + location.search + location.hash; }
    if (a.dataset.out) track(a.dataset.out === 'subscribe' ? 'subscribe_click' : 'outbound_click', { target: a.dataset.out });
    if (a.dataset.themeLink) track('theme_select', { theme: a.dataset.themeLink, entry: 'home' });
  });
  const tt = $('#to-top'); let tick;
  addEventListener('scroll', () => { if (tick) return; tick = requestAnimationFrame(() => { tick = 0; tt.hidden = scrollY < innerHeight * 2; }); }, { passive: true });

  /* ───────── reveals ───────── */
  const rv = $$('.rv,.prog-l');
  if (calm.matches || !('IntersectionObserver' in window)) rv.forEach(x => x.classList.add('in'));
  else { const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }), { rootMargin: '0px 0px -8% 0px' }); rv.forEach(x => io.observe(x)); }

  /* ───────── dialogs ───────── */
  const back = new WeakMap();
  function openDlg(d, trigger) { back.set(d, { el: trigger || document.activeElement, y: scrollY }); d.showModal(); d.scrollTop = 0; $('.x', d).focus({ preventScroll: true }); }
  $$('dialog').forEach(d => {
    d.addEventListener('click', e => { if (e.target.closest('[data-close]')) return d.close(); if (e.target === d) { const r = d.getBoundingClientRect(); if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) d.close(); } });
    d.addEventListener('close', () => { const b = back.get(d); if (!b) return; if (!$('dialog[open]')) scrollTo({ top: b.y, behavior: 'instant' }); if (b.el && b.el.isConnected) b.el.focus({ preventScroll: true }); });
  });

  /* ───────── player ───────── */
  const P = $('#player'), frame = $('#pl-frame'), err = $('#pl-err'), qbox = $('#pl-q');
  let now = null, queue = null, pos = 0, yt = null, watch = 0, run = 0, started = false, dir = 1;
  let api;
  const loadApi = () => api || (api = new Promise((ok, no) => {
    if (window.YT && YT.Player) return ok();
    const prev = window.onYouTubeIframeAPIReady; window.onYouTubeIframeAPIReady = () => { prev && prev(); ok(); };
    const s = document.createElement('script'); s.src = 'https://www.youtube.com/iframe_api'; s.onerror = () => { api = null; no(); }; document.head.append(s);
  }));
  function halt() { clearTimeout(watch); run++; try { yt && yt.destroy && yt.destroy(); } catch (e) { } yt = null; frame.replaceChildren(); }
  function fail(code) {
    if (started) return;
    clearTimeout(watch); track('play_error', { song: now.id, entry: now.entry, code: code || 'timeout' });
    $('#pl-err-t').textContent = TV.text.player_error; err.hidden = false;
    // in a collection, an unavailable song is skipped
    if (queue && [2, 5, 100, 101, 150].includes(code) && pos + dir >= 0 && pos + dir < queue.length) { $('#pl-err-t').textContent = TV.text.player_skip; const r = run; setTimeout(() => { if (r === run && P.open) step(dir); }, 1800); }
  }
  function start() {
    halt(); started = false; err.hidden = true; const r = run;
    const f = document.createElement('iframe');
    f.src = 'https://www.youtube-nocookie.com/embed/' + now.y + '?autoplay=1&rel=0&playsinline=1&enablejsapi=1&hl=' + TV.lang + '&origin=' + encodeURIComponent(location.origin);
    f.title = now.t; f.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen'; f.allowFullscreen = true; f.referrerPolicy = 'strict-origin-when-cross-origin';
    let ready = false; f.addEventListener('load', () => { ready = true; });
    frame.append(f);
    watch = setTimeout(() => { if (r === run && !ready) fail(); }, 12000);
    loadApi().then(() => {
      if (r !== run) return;
      yt = new YT.Player(f, { events: {
        onStateChange(e) {
          if (r !== run) return;
          if (e.data === 1 && !started) { started = true; clearTimeout(watch); err.hidden = true; track('play_start', { song: now.id, entry: now.entry }); }
          if (e.data === 0 && queue) { if (pos < queue.length - 1) { dir = 1; step(1); } else $('#pl-pos').textContent = TV.text.queue_done; }
        },
        onError(e) { if (r === run) { started = false; fail(e.data); } }
      } });
    }).catch(() => { });
  }
  function show() {
    $('#pl-title').textContent = now.t; $('#pl-meta').textContent = now.meta;
    $('#pl-yt').href = 'https://www.youtube.com/watch?v=' + now.y;
    $('#pl-read').hidden = $('#pl-share').hidden = !now.u; if (now.u) $('#pl-read').href = now.u + '#meaning';
    qbox.hidden = !queue;
    if (queue) { $('#pl-pos').textContent = tx('queue_pos', { a: pos + 1, n: queue.length }); $('#pl-prev').disabled = pos === 0; $('#pl-next').disabled = pos === queue.length - 1; }
    track('play_request', { song: now.id, entry: now.entry }); start();
  }
  const asNow = (s, entry) => ({ id: s.id, y: s.y, t: s.t, u: s.u, meta: tx('tatvam_n', { n: s.n }) + ' · ' + s.a, entry });
  function play(id, entry, trigger) { queue = null; now = asNow(song(id), entry); if (!P.open) openDlg(P, trigger); show(); }
  function playQueue(ids, entry, trigger) { if (!ids.length) return; queue = ids; pos = 0; dir = 1; now = asNow(song(ids[0]), entry); if (!P.open) openDlg(P, trigger); show(); }
  function step(n) { pos += n; dir = n; now = asNow(song(queue[pos]), now.entry); show(); P.scrollTop = 0; }
  P.addEventListener('close', () => { halt(); queue = null; });
  $('#pl-retry').addEventListener('click', start);
  $('#pl-prev').addEventListener('click', () => step(-1));
  $('#pl-next').addEventListener('click', () => step(1));
  $('#pl-stop').addEventListener('click', () => P.close());
  $('#pl-read').addEventListener('click', () => P.close());
  $('#pl-share').addEventListener('click', e => openShare(now.id, e.currentTarget));
  $('#pl-yt').addEventListener('click', () => track('outbound_click', { target: 'watch', song: now.id }));
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-play],[data-film],[data-queue],[data-save],[data-share]'); if (!b) return;
    if (b.dataset.play) { e.preventDefault(); remember(b); play(b.dataset.play, b.dataset.entry, b); }
    else if (b.hasAttribute('data-film')) { queue = null; now = { id: 'film', y: TV.film, t: TV.text.film_title, meta: TV.text.film_label, entry: 'film' }; openDlg(P, b); show(); }
    else if (b.dataset.queue) playQueue(TV.songs.filter(s => s.th === b.dataset.queue).map(s => s.id), 'collection', b);
    else if (b.dataset.save) toggleSave(b.dataset.save);
    else if (b.dataset.share) openShare(b.dataset.share, b);
  });

  /* ───────── saved songs, on this device ───────── */
  const readSaved = () => { try { const a = JSON.parse(store.get('tv:saved') || '[]'); return Array.isArray(a) ? a.filter(song) : []; } catch (e) { return []; } };
  let saved = readSaved();
  const paintSaved = () => $$('[data-save]').forEach(b => b.setAttribute('aria-pressed', saved.includes(b.dataset.save)));
  function toggleSave(id) {
    const has = saved.includes(id), next = has ? saved.filter(x => x !== id) : [id, ...saved];
    if (!store.set('tv:saved', JSON.stringify(next))) return toast(TV.text.save_fail);
    saved = next; paintSaved(); toast(has ? TV.text.removed_toast : TV.text.saved_toast); if (!has) track('save', { song: id }); if (page === 'listen') applyList();
  }
  paintSaved(); addEventListener('storage', e => { if (e.key === 'tv:saved') { saved = readSaved(); paintSaved(); } });

  /* ───────── share ───────── */
  const S = $('#share'); let sid;
  const link = s => TV.base + s.u;
  function openShare(id, trigger) {
    sid = id; const s = song(id), u = link(s); $('#sh-song').textContent = s.t; $('#sh-url').value = u; $('#sh-msg').textContent = '';
    $('#sh-wa').href = 'https://wa.me/?text=' + encodeURIComponent(s.t + ' · Tatvamasi\n' + u);
    $('#sh-dev').hidden = !navigator.share; openDlg(S, trigger);
  }
  $('#sh-url').addEventListener('focus', e => e.target.select());
  $('#sh-copy').addEventListener('click', async () => {
    const i = $('#sh-url'); let ok = false;
    try { await navigator.clipboard.writeText(i.value); ok = true; } catch (e) { i.focus(); i.select(); try { ok = document.execCommand('copy'); } catch (x) { } }
    $('#sh-msg').textContent = ok ? TV.text.copied : TV.text.copy_fail; if (ok) track('share', { song: sid, method: 'copy' });
  });
  $('#sh-wa').addEventListener('click', () => track('share', { song: sid, method: 'whatsapp' }));
  $('#sh-dev').addEventListener('click', async () => { const s = song(sid); try { await navigator.share({ title: s.t + ' · Tatvamasi', url: link(s) }); track('share', { song: sid, method: 'device' }); } catch (e) { } });
  $('#sh-card').addEventListener('click', () => { const id = sid, b = back.get(S); S.close(); openMaker(id, b && b.el); });

  /* ───────── share cards, drawn here in the browser ───────── */
  const M = $('#maker'), cv = $('#mk-c'); let mid;
  const pic = src => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src; });
  async function draw() {
    const s = song(mid), c = TV.concepts[s.c], W = 1080, H = +$('[name=mk]:checked', M).value, g = cv.getContext('2d');
    const tall = H > 1500; cv.width = W; cv.height = H; cv.setAttribute('aria-label', c.sub_en + '. ' + s.en + ', Tatvam ' + s.n);
    const [bg, logo] = await Promise.all([pic('/assets/art/lotus-panel.webp'), pic('/assets/wordmark-light.webp'), document.fonts.load('600 90px Cormorant', 'Aā'), document.fonts.load('400 40px "EB Garamond"'), document.fonts.load('600 30px Manrope')]);
    const k = Math.max(W / bg.width, H / bg.height); g.drawImage(bg, (W - bg.width * k) / 2, (H - bg.height * k) / 2, bg.width * k, bg.height * k);
    g.fillStyle = 'rgba(64,13,23,.38)'; g.fillRect(0, 0, W, H);
    g.strokeStyle = '#C49A5A'; g.lineWidth = 2; g.strokeRect(38, 38, W - 76, H - 76);
    g.textAlign = 'center'; g.textBaseline = 'alphabetic';
    const wrap = (t, w) => { const o = []; let l = ''; for (const x of t.split(' ')) { const n = l ? l + ' ' + x : x; if (g.measureText(n).width > w && l) { o.push(l); l = x; } else l = n; } o.push(l); return o; };
    g.font = '600 104px Cormorant'; const head = wrap(c.sub_en, 860); g.font = '400 42px "EB Garamond"'; const body = wrap(c.text, 780);
    let y = (H - (head.length * 104 + 44 + body.length * 58)) / 2 + 60; if (!tall) y += 10;
    g.fillStyle = '#FBF3E5'; g.font = '600 104px Cormorant'; for (const l of head) { g.fillText(l, W / 2, y); y += 104; }
    y += 14; g.font = '400 42px "EB Garamond"'; for (const l of body) { g.fillText(l, W / 2, y); y += 58; }
    const lw = 330; g.drawImage(logo, (W - lw) / 2, tall ? 190 : 120, lw, lw * logo.height / logo.width);
    const b = H - (tall ? 210 : 130); g.fillStyle = '#E4C697'; g.font = '600 34px Manrope'; g.fillText(s.en, W / 2, b); g.font = '500 27px Manrope'; g.fillText('Tatvam ' + s.n + '  ·  ' + 'Smita', W / 2, b + 44);
  }
  const blob = () => new Promise(ok => cv.toBlob(ok, 'image/png'));
  const fname = () => 'tatvamasi-' + song(mid).u.split('/').pop() + '-' + cv.width + 'x' + cv.height + '.png';
  function openMaker(id, trigger) {
    mid = id; $('#mk-msg').textContent = ''; $('#mk-sh').hidden = !(navigator.canShare && navigator.canShare({ files: [new File(['x'], 'x.png', { type: 'image/png' })] }));
    openDlg(M, trigger); draw();
  }
  $$('[name=mk]').forEach(r => r.addEventListener('change', draw));
  const download = async () => { const a = document.createElement('a'); a.href = URL.createObjectURL(await blob()); a.download = fname(); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); track('share', { song: mid, method: 'card_download' }); };
  $('#mk-dl').addEventListener('click', download);
  $('#mk-sh').addEventListener('click', async () => { try { await navigator.share({ files: [new File([await blob()], fname(), { type: 'image/png' })] }); track('share', { song: mid, method: 'card' }); } catch (e) { if (e.name !== 'AbortError') $('#mk-msg').textContent = TV.text.share_image_fail; } });

  /* ───────── the list a visitor came from, for Previous and Next ───────── */
  const sess = { get(k) { try { return JSON.parse(sessionStorage.getItem(k)); } catch (e) { return null; } }, set(k, v) { try { sessionStorage.setItem(k, JSON.stringify(v)); } catch (e) { } } };
  function remember(el) { const l = el.closest('#list,.rows'); if (l) sess.set('tv:order', $$('li[data-id]', l).filter(x => !x.dataset.off).map(x => x.dataset.id)); }
  document.addEventListener('click', e => { const a = e.target.closest('a[href*="/tatvam/"]'); if (!a) return; if (a.closest('.steps')) return; if (a.closest('#list,.rows')) remember(a); else try { sessionStorage.removeItem('tv:order'); } catch (x) { } });
  if (page === 'song') {
    const o = (sess.get('tv:order') || []).filter(song), i = o.indexOf(root.dataset.song);
    if (i > -1 && o.length > 1) [['prev', o[i - 1]], ['next', o[i + 1]]].forEach(([k, id]) => { const a = $('#step-' + k), s = id && song(id); a.hidden = !s; if (s) { a.href = s.u; $('b', a).textContent = s.t; } });
  }

  /* ───────── Listen: search, filters, order, load more ───────── */
  // Folds spelling so that "Bhaja Govindham", "bhaja govindam" and "భజ గోవిందం" all find the same song.
  const fold = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9\u0c00-\u0c7f]+/g, '').replace(/([bcdgjkpt])h/g, '$1').replace(/sh/g, 's').replace(/w/g, 'v').replace(/ee/g, 'i').replace(/oo/g, 'u').replace(/y/g, 'i').replace(/([a-z])\1+/g, '$1');
  let applyList = () => { };
  if (page === 'listen') {
    const F = $('#find'), list = $('#list'), more = $('#more-b'), items = new Map($$('li', list).map(l => [l.dataset.id, l])), STEP = 12;
    const idx = new Map(TV.songs.map(s => [s.id, s.k.map(fold)]));
    const keys = ['q', 'theme', 'chapter', 'mood', 'sort', 'saved']; let shown = STEP, match = [];
    const memo = () => 'tv:list:' + location.pathname + location.search;
    const fromUrl = () => { const u = new URLSearchParams(location.search); keys.forEach(k => { const el = F.elements[k]; if (k === 'saved') el.checked = u.get(k) === '1'; else { el.value = u.get(k) || ''; if (el.value !== (u.get(k) || '')) el.value = ''; } }); };
    const state = () => ({ q: F.elements.q.value.trim(), theme: F.elements.theme.value, chapter: F.elements.chapter.value, mood: F.elements.mood.value, sort: F.elements.sort.value, saved: F.elements.saved.checked ? '1' : '' });
    applyList = function () {
      const f = state(), words = f.q.split(/\s+/).map(fold).filter(Boolean), whole = fold(f.q);
      match = TV.songs.filter(s => (!f.theme || s.th === f.theme) && (!f.chapter || s.ch === +f.chapter) && (!f.mood || s.m.includes(f.mood)) && (!f.saved || saved.includes(s.id)) &&
        (!whole || idx.get(s.id).some(k => k.includes(whole)) || words.every(w => idx.get(s.id).some(k => k.includes(w)))));
      if (f.sort === 'number') match = [...match].sort((a, b) => a.n - b.n);
      const vis = new Set(match.slice(0, shown).map(s => s.id));
      match.forEach(s => list.append(items.get(s.id)));
      items.forEach((li, id) => { li.hidden = !vis.has(id); if (match.some(s => s.id === id)) delete li.dataset.off; else li.dataset.off = 1; });
      const left = match.length - vis.size, any = keys.some(k => k !== 'sort' && f[k]);
      $('#count').textContent = tx('showing', { a: vis.size, n: match.length });
      more.hidden = left <= 0; more.textContent = tx('load_more', { n: left });
      $('#clear').hidden = !any || !match.length; $('#empty').hidden = !!match.length; $('#play-list').hidden = !match.length; $('#saved-note').hidden = !f.saved;
      $('#empty-p').textContent = f.saved && !saved.length ? TV.text.empty_saved : TV.text.empty_p;
      return f;
    };
    let zt;
    const changed = () => {
      shown = STEP; const f = applyList(), u = new URLSearchParams(); keys.forEach(k => f[k] && u.set(k, f[k]));
      history.replaceState(null, '', location.pathname + (u.size || [...u].length ? '?' + u : ''));
      clearTimeout(zt); zt = setTimeout(() => { if (!match.length) track('zero_results', { theme: f.theme, chapter: f.chapter, mood: f.mood, searched: !!f.q }); }, 900);
    };
    F.addEventListener('submit', e => e.preventDefault());
    F.addEventListener('input', changed);
    F.elements.theme.addEventListener('change', e => e.target.value && track('theme_select', { theme: e.target.value, entry: 'library' }));
    const clear = () => { F.reset(); keys.forEach(k => { if (k !== 'saved') F.elements[k].value = ''; else F.elements[k].checked = false; }); changed(); F.elements.q.focus(); };
    $('#clear').addEventListener('click', clear); $('#empty-clear').addEventListener('click', clear);
    more.addEventListener('click', () => { const first = match[shown]; shown += STEP; applyList(); sess.set(memo(), { shown, y: scrollY }); if (first) $('.st a', items.get(first.id)).focus({ preventScroll: true }); });
    $('#play-list').addEventListener('click', e => playQueue(match.map(s => s.id), 'list', e.currentTarget));
    fromUrl(); F.hidden = $('#bar').hidden = false;
    const nav = performance.getEntriesByType('navigation')[0], was = sess.get(memo()), again = nav && (nav.type === 'back_forward' || nav.type === 'reload') && was;
    if (again) shown = was.shown;
    applyList(); list.dataset.ready = 1;
    if (again) { history.scrollRestoration = 'manual'; const go = () => scrollTo({ top: was.y, behavior: 'instant' }); go(); addEventListener('load', go, { once: true }); }
    addEventListener('pagehide', () => sess.set(memo(), { shown, y: scrollY }));
    addEventListener('popstate', () => { fromUrl(); applyList(); });
  }

  /* ───────── Explore: one path at a time ───────── */
  if (page === 'explore') {
    const live = $('#way-live');
    const paint = id => { root.dataset.way = id || 'all'; $$('.picks a').forEach(a => a.dataset.pick === id ? a.setAttribute('aria-current', 'true') : a.removeAttribute('aria-current')); };
    const read = () => { const q = new URLSearchParams(location.search).get('theme') || location.hash.slice(1); return TV.themes[q] ? q : ''; };
    const first = read(); if (first && location.hash) history.replaceState(null, '', location.pathname + '?theme=' + first); paint(first);
    document.addEventListener('click', e => {
      const a = e.target.closest('[data-pick]'); if (!a || e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault();
      const id = a.dataset.pick, from = $('#ways').getBoundingClientRect().top; paint(id); history.pushState(null, '', location.pathname + (id ? '?theme=' + id : ''));
      live.textContent = id ? TV.themes[id] + ', ' + $('#w-' + id).textContent : '';
      if (id) track('theme_select', { theme: id, entry: 'explore' });
      const top = $('#ways').getBoundingClientRect().top + scrollY - (innerWidth > 620 ? $('#picks').offsetHeight + $('#top').offsetHeight : $('#top').offsetHeight);
      if (from < 0 || a.classList.contains('way-open')) scrollTo({ top, behavior: 'instant' });
      if (a.classList.contains('way-open')) { const h = $('#w-' + id); h.tabIndex = -1; h.focus({ preventScroll: true }); }
    });
    addEventListener('popstate', () => paint(read()));
  }

  /* ───────── Today’s Tatva: changes at midnight, India time ───────── */
  const tb = $('#today');
  if (tb && TV.songs.length) {
    const day = new Date(Date.now() + 198e5).toISOString().slice(0, 10), n = Math.floor((Date.now() + 198e5) / 864e5);
    const o = [...TV.songs].sort((a, b) => a.n - b.n), s = song(TV.daily[day]) || o[n % o.length], c = TV.concepts[s.c];
    $('#today-l').textContent = c.sub; $('#today-p').textContent = c.text; $('#today-s').textContent = s.t + ' · ' + tx('tatvam_n', { n: s.n });
    const f = 'default', b = document.createElement('button'), im = new Image(), u = (k, e) => 'https://i.ytimg.com/vi' + (e === 'webp' ? '_webp' : '') + '/' + s.y + '/' + k + f + '.' + e;
    im.className = 'tn'; im.alt = ''; im.loading = 'lazy'; im.width = 1280; im.height = 720; im.sizes = innerWidth > 900 ? '560px' : '92vw';
    im.srcset = [['mq', 320], ['hq', 480], ['sd', 640], ['maxres', 1280]].map(([k, w]) => u(k, 'webp') + ' ' + w + 'w').join(', '); im.src = u('sd', 'jpg');
    b.type = 'button'; b.className = 'thumb'; b.dataset.play = s.id; b.dataset.entry = 'today'; b.setAttribute('aria-label', tx('play_song', { t: s.t, d: Math.floor(s.d / 60) + ':' + String(s.d % 60).padStart(2, '0') }));
    b.innerHTML = '<span class="num" data-n="' + tx('tatvam_n', { n: s.n }) + '"></span><span class="dur" aria-hidden="true">' + Math.floor(s.d / 60) + ':' + String(s.d % 60).padStart(2, '0') + '</span><span class="pl"><svg class="i" aria-hidden="true"><use href="#i-play"/></svg></span>'; b.prepend(im); $('#today-m').append(b);
    $('#today-play').dataset.play = s.id; $('#today-play').dataset.entry = 'today'; $('#today-m-a').href = s.u + '#meaning'; $('#today-share').addEventListener('click', e => openShare(s.id, e.currentTarget));
    tb.hidden = false;
  }
})();
