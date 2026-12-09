// Bright Collective XMAS photobooth — client (Android kiosk browser, CPU only).
// Flow: idle/viewfinder -> countdown (1 or 4 poses) -> [processing] -> preview (ΞΑΝΑ / ΤΥΠΩΣΕ) -> printing -> idle.
import C from './config.js?v=20261209f';
import * as P from './print.js?v=20261209f';
import * as SC from './scene.js?v=20261209f';

const $ = id => document.getElementById(id);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const Q = new URLSearchParams(location.search);
const API = C.server.replace(/\/$/, '');

// ---------------------------------------------------------------- settings (operator, persisted)
const S = Object.assign({ copies: 1, guides: false, style: 'classic' },
  JSON.parse(localStorage.getItem('bright-booth') || '{}'));
// camera always, unless asked for the test photo (?test=1 or operator panel); that choice is never saved
S.source = Q.get('test') === '1' ? 'test' : 'camera';
if (!C.styles.some(s => s.id === S.style)) S.style = C.styles[0].id;
if (Q.get('noanim')) document.body.classList.add('noanim');
const save = () => localStorage.setItem('bright-booth', JSON.stringify({ ...S, source: undefined }));

// ---------------------------------------------------------------- stage scaling (design is 1920x1080)
function fit() {
  const s = Math.min(innerWidth / 1920, innerHeight / 1080);
  const st = $('stage');
  st.style.transform = `translate(${(innerWidth - 1920 * s) / 2}px, ${(innerHeight - 1080 * s) / 2}px) scale(${s})`;
}
addEventListener('resize', fit); fit();

// ---------------------------------------------------------------- screens
let screen = 'idle';
function show(name) {
  screen = name;
  document.body.classList.toggle('nolive', !['idle', 'count'].includes(name));
  document.querySelectorAll('.screen').forEach(s => s.classList.toggle('on', s.id === 's-' + name));
  document.querySelectorAll(`#s-${name} canvas.stars`).forEach(drawStars);
}
function drawStars(c) {
  c.width = 1920; c.height = 1080;
  const g = c.getContext('2d'); g.fillStyle = '#fff';
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 140; i++) { g.globalAlpha = .4 + rnd() * .6; g.beginPath(); g.arc(rnd() * 1920, rnd() * 1080, .8 + rnd() * 2.4, 0, 7); g.fill(); }
}
function toast(t, ms = 2200) { const e = $('toast'); e.textContent = t; e.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => e.classList.remove('on'), ms); }

// ---------------------------------------------------------------- source: camera / test image / xmas AR
let stream = null, camRes = '—', usingTest = false;
const video = $('video'), testimg = $('testimg'), ar = $('ar');

let camRetry;
async function startCamera() {
  stopCamera(); clearTimeout(camRetry);
  usingTest = false; document.body.classList.remove('nocam');
  if (S.source === 'camera' && navigator.mediaDevices?.getUserMedia) {
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: false,
        video: { width: { ideal: C.camera.width }, height: { ideal: C.camera.height }, facingMode: 'user' } });
      video.srcObject = stream; await video.play();
      camRes = `${video.videoWidth}x${video.videoHeight}`;
      // phones burn bright faces: ask the camera for a little less exposure where it allows it (Chrome Android)
      try {
        const tr = stream.getVideoTracks()[0], cap = tr.getCapabilities?.() || {};
        if (cap.exposureCompensation) {
          const ev = Math.max(cap.exposureCompensation.min, C.camera.exposureEV ?? -0.7);
          await tr.applyConstraints({ advanced: [{ exposureCompensation: ev }] });
        }
      } catch (e) { console.warn('exposure', e); }
      video.style.display = 'block'; video.classList.add('mirror'); testimg.style.display = 'none';
      return;
    } catch (e) {   // no test photo here: say it and keep trying
      console.warn('camera failed', e);
      video.style.display = testimg.style.display = 'none'; camRes = 'ΧΩΡΙΣ ΚΑΜΕΡΑ';
      document.body.classList.add('nocam');
      camRetry = setTimeout(() => { if (S.source === 'camera' && style().kind !== 'ar') startCamera().then(() => stream && setStyleSource()); }, 3000);
      return;
    }
  }
  usingTest = true;
  testimg.src = Q.get('img') || C.testImage; await testimg.decode().catch(() => {});
  camRes = `TEST ${testimg.naturalWidth}x${testimg.naturalHeight}`;
  video.style.display = 'none'; testimg.style.display = 'block';
}
function stopCamera() { stream?.getTracks().forEach(t => t.stop()); stream = null; video.srcObject = null; }

let arReady = false;
async function setStyleSource() {
  const st = style();
  const wantAr = st.kind === 'ar';
  document.body.classList.toggle('ar', wantAr);
  if (wantAr) { clearTimeout(camRetry); document.body.classList.remove('nocam'); }
  document.body.classList.toggle('scenes', st.kind === 'scenes');
  if (st.kind !== 'scenes') { SC.stop(); clearInterval(cycleT); }
  if (wantAr) {
    stopCamera(); video.style.display = testimg.style.display = 'none';
    ar.style.display = 'block';
    const url = (st.ar || C.xmasAr) + (S.source === 'test' ? '?img=' + encodeURIComponent(C.xmasArTestImage) : '');
    if (ar.dataset.url !== url) { arReady = false; ar.dataset.url = url; ar.src = url; }
    if (!arReady) { document.body.classList.add('ar-loading'); waitAr(); }
  } else {
    if (ar.style.display === 'block') { ar.src = 'about:blank'; ar.dataset.url = ''; arReady = false; ar.style.display = 'none'; }
    document.body.classList.remove('ar-loading');
    if (!stream && !usingTest) await startCamera();
    else if (usingTest) testimg.style.display = 'block';
    if (st.kind === 'scenes') {
      document.body.classList.add('ar-loading');
      try { await SC.live($('scenecv'), usingTest ? testimg : video, C.scenes[0]); idleCycle(); }
      catch (e) { console.error(e); toast('ΟΙ ΣΚΗΝΕΣ ΔΕΝ ΦΟΡΤΩΣΑΝ'); }
      document.body.classList.remove('ar-loading');
    }
  }
}
let cycleT, cycleI = 0;
function idleCycle() {   // start screen: the 4 scenes take turns, so people see what they will get
  clearInterval(cycleT); cycleI = 0; SC.setScene(C.scenes[0]);
  cycleT = setInterval(() => { if (screen === 'idle' && !busy) SC.setScene(C.scenes[++cycleI % C.scenes.length]); }, C.sceneIdleCycleMs);
}
async function waitAr() {
  for (let i = 0; i < 300 && !arReady; i++) {
    try {
      const w = ar.contentWindow, d = ar.contentDocument;
      if (d && d.head && !d.getElementById('booth-hide')) {   // hide the prototype's own buttons/status
        const s = d.createElement('style'); s.id = 'booth-hide';
        s.textContent = '#ui,#status,#shot{display:none!important}'; d.head.appendChild(s);
      }
      if (w && w.__ready) arReady = true;
    } catch (e) { /* not same-origin yet */ }
    if (!arReady) await sleep(200);
  }
  document.body.classList.remove('ar-loading');
  if (!arReady) toast('ΤΟ AR ΔΕΝ ΦΟΡΤΩΣΕ');
}

/** One frame at native resolution, un-mirrored (what gets printed). */
function grab() {
  const st = style();
  if (st.kind === 'scenes') return SC.capture();
  if (st.kind === 'ar') {
    const d = ar.contentDocument;
    const cs = [...d.querySelectorAll('canvas')].filter(c => c.width > 0 && getComputedStyle(c).display !== 'none' && c.closest('#wrap, #stage, body'));
    const W = cs[0].width, H = cs[0].height, o = P.canvas(W, H), g = o.getContext('2d');
    cs.forEach(c => { if (c.width === W && c.height === H) g.drawImage(c, 0, 0); });
    return o;
  }
  const src = usingTest ? testimg : video;
  const w = usingTest ? testimg.naturalWidth : video.videoWidth, h = usingTest ? testimg.naturalHeight : video.videoHeight;
  const o = P.canvas(w, h); o.getContext('2d').drawImage(src, 0, 0, w, h);
  return o;
}

// ---------------------------------------------------------------- style picker
const style = () => [...C.styles, ...C.moreStyles].find(s => s.id === S.style) || C.styles[0];
function renderChips() {
  $('styles').innerHTML = C.styles.map(s =>
    `<button class="chip ${s.id === S.style ? 'on' : ''}" data-id="${s.id}"><b>${s.label}</b><small>${s.tag}</small></button>`).join('');
}
$('styles').addEventListener('click', e => {
  const b = e.target.closest('.chip'); if (!b || busy) return;
  S.style = b.dataset.id; save(); renderChips(); setStyleSource();
});

// ---------------------------------------------------------------- capture flow
let busy = false, result = null;   // result = { canvas, layout, style }
async function countdown(n, pose) {
  show('count');
  const num = $('num');
  $('poses').classList.toggle('on', !!pose);
  if (pose) {
    $('poseLabel').textContent = `ΠΟΖΑ ${pose}/4`;
    [...$('poseDots').children].forEach((d, i) => d.className = i < pose - 1 ? 'done' : i === pose - 1 ? 'now' : '');
  }
  for (let i = n; i >= 1; i--) {
    num.textContent = i; num.classList.remove('pop'); void num.offsetWidth; num.classList.add('pop');
    await sleep(1000);
  }
  num.textContent = '';
  const f = $('flash'); f.classList.remove('go'); void f.offsetWidth; f.classList.add('go');
  const frame = grab();
  if (pose) [...$('poseDots').children][pose - 1].className = 'done';
  return frame;
}

async function shoot() {
  if (busy) return;
  const st = style();
  if (st.kind === 'ar' && !arReady) return toast('ΠΕΡΙΜΕΝΕ ΝΑ ΦΟΡΤΩΣΕΙ ΤΟ AR');
  if (st.kind !== 'ar' && !stream && !usingTest) return toast('ΔΕΝ ΒΡΙΣΚΩ ΚΑΜΕΡΑ — ΦΩΝΑΞΕ ΤΟΝ OPERATOR');
  if (st.kind === 'scenes' && !SC.ready()) return toast('ΠΕΡΙΜΕΝΕ ΝΑ ΦΟΡΤΩΣΟΥΝ ΟΙ ΣΚΗΝΕΣ');
  busy = true;
  try {
    const frames = [];
    if (C.photos === 4 || st.kind === 'scenes') {   // every style: 4 stills, 3-2-1 each
      clearInterval(cycleT);
      for (let p = 1; p <= 4; p++) {
        if (st.kind === 'scenes') SC.setScene(C.scenes[(p - 1) % C.scenes.length]);
        if (st.frames) ar.contentWindow.__setFrame?.(p - 1);   // AR with several frames: a new one per pose
        $('sceneNext').textContent = p < 4 ? (st.kind === 'scenes' || st.frames ? 'ΜΕΤΑ: ΑΛΛΗ ΣΚΗΝΗ' : 'ΜΕΤΑ: ΑΛΛΑΞΕ ΠΟΖΑ') : 'ΤΕΛΕΥΤΑΙΑ!';
        frames.push(await countdown(p === 1 ? C.countdown : C.poseCountdown, p)); await sleep(C.betweenPoses);
      }
      $('sceneNext').textContent = '';
      if (st.frames) ar.contentWindow.__unlockFrame?.();
    } else if (st.shots === 4) {
      for (let p = 1; p <= 4; p++) { frames.push(await countdown(p === 1 ? C.countdown : C.poseCountdown, p)); await sleep(C.betweenPoses); }
    } else {
      frames.push(await countdown(C.countdown)); await sleep(450);
    }
    await build(st, frames);
  } finally { busy = false; }
}

async function build(st, frames) {
  if ((st.kind === 'photo' || st.kind === 'ar') && frames.length === 4) {   // 4 stills -> 4 x 10x15
    const canvases = frames.map(f => P.single(f, { bw: st.bw }));
    return preview({ canvases, canvas: canvases[0], layout: 'four', style: st, frames });
  }
  if (st.kind === 'photo' || st.kind === 'ar') return preview({ canvas: P.single(frames[0], { bw: st.bw }), layout: 'single', style: st, frames });
  if (st.kind === 'strip') return preview({ canvas: P.strip(frames, { bw: st.bw }), layout: 'strip', style: st, frames });
  if (st.kind === 'scenes') return buildScenes(st, frames);
  // filters on the server
  show('wait'); $('waitStyle').textContent = st.label;
  const bar = $('waitBar'), est = st.shots === 4 ? 5500 : 2200, t0 = performance.now();
  const tick = setInterval(() => { bar.style.width = Math.min(92, (performance.now() - t0) / est * 92) + '%'; }, 60);
  try {
    const images = frames.map(f => downsized(f, 1920).toDataURL('image/jpeg', .9));
    const r = await fetch(API + '/api/filter', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ style: st.filter, images, bg: nextBg(st) }) });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || r.status);
    const img = await createImageBitmap(await r.blob());
    bar.style.width = '100%'; await sleep(250);
    if (st.kind === 'filter-strip') {
      const c = P.canvas(img.width, img.height); c.getContext('2d').drawImage(img, 0, 0);
      preview({ canvas: c, layout: 'strip', style: st, frames });
    } else preview({ canvas: P.fitSingle(img), layout: 'single', style: st, frames });
  } catch (e) {
    console.warn('filter failed', e);
    result = { frames, style: st };
    $('errMsg').textContent = /face|person|timeout/i.test(e.message) ? 'ΣΤΑΣΟΥ ΣΤΗ ΜΕΣΗ, ΚΟΝΤΑ ΣΤΗΝ ΚΑΜΕΡΑ, ΚΑΙ ΞΑΝΑ' : 'ΚΑΤΙ ΠΗΓΕ ΣΤΡΑΒΑ ΜΕ ΤΟ ΦΙΛΤΡΟ — ΞΑΝΑ Ή ΚΛΑΣΙΚΗ';
    show('error');
  } finally { clearInterval(tick); }
}
async function buildScenes(st, caps) {
  show('wait'); $('waitStyle').textContent = st.label;
  const bar = $('waitBar'); bar.style.width = '4%';
  const canvases = [];
  for (const [i, c] of caps.entries()) {   // ink look, made in the browser (worker) while they posed; live look if it fails
    canvases.push(P.fitSingle(await c.inked));
    bar.style.width = (i + 1) / caps.length * 100 + '%';
  }
  await sleep(250);
  preview({ canvases, canvas: canvases[0], layout: 'four', style: st, frames: caps.map(c => c.frame) });
}
function nextBg(st) {  // backgrounds take turns per style
  if (!st.bg?.length) return null;
  const k = 'bright-bg-' + st.id, i = +(localStorage.getItem(k) || 0);
  localStorage.setItem(k, (i + 1) % st.bg.length);
  return st.bg[i % st.bg.length];
}
function downsized(c, max) {
  if (c.width <= max) return c;
  const s = max / c.width, o = P.canvas(max, Math.round(c.height * s));
  o.getContext('2d').drawImage(c, 0, 0, o.width, o.height); return o;
}

// ---------------------------------------------------------------- preview
let idleTimer;
// ΤΥΠΩΜΑΤΑ − N +: with 4 photos `sel` = which of them print (in pose order); otherwise `count` = copies
let sel = [], count = 1;
function preview(r) {
  if (C.branding?.enabled && !r.branded) {          // logo + wish + date: what is on screen is what prints
    if (r.canvases) r.canvases = r.canvases.map(c => P.brand(c, 'single'));
    r.canvas = r.layout === 'four' ? r.canvases[0] : P.brand(r.canvas, r.layout === 'strip' ? 'strip' : 'single');
    r.branded = true;
  }
  result = r;
  const four = r.layout === 'four';
  $('frame').classList.toggle('four', four);
  $('grid4').innerHTML = four ? r.canvases.map((c, i) =>
    `<div class="cell" data-i="${i}"><img src="${c.toDataURL('image/jpeg', .85)}"><div class="tick"></div></div>`).join('') : '';
  if (!four) $('previewImg').src = r.canvas.toDataURL('image/jpeg', .9);
  const n0 = Math.max(1, Math.min(C.printsDefault || 1, four ? r.canvases.length : C.maxPrints || 4));
  sel = four ? [...Array(n0).keys()] : [];
  count = four ? 1 : n0;
  drawCount();
  drawGuides();
  show('preview');
  armIdle();
}
function drawCount() {
  const r = result, four = r.layout === 'four', n = four ? sel.length : count;
  const max = four ? r.canvases.length : C.maxPrints || 4;
  $('cNum').textContent = n;
  $('cMinus').disabled = n <= 1;
  $('cPlus').disabled = n >= max;
  document.querySelectorAll('#grid4 .cell').forEach(el => {
    const k = sel.indexOf(+el.dataset.i);
    el.classList.toggle('on', k >= 0); el.classList.toggle('off', k < 0);
    el.querySelector('.tick').textContent = k >= 0 ? sel.slice().sort((a, b) => a - b).indexOf(+el.dataset.i) + 1 : '';
  });
  $('previewStyle').textContent = r.style.label + (r.layout === 'strip' ? ` · ${n} × 2 ΛΩΡΙΔΕΣ` : ` · ${n} × 10×15`)
    + (r.style.kind === 'scenes' && SC.inkTimes.length ? ` · INK ${(SC.inkTimes.slice(-4).reduce((a, b) => a + b, 0) / Math.min(4, SC.inkTimes.length) / 1000).toFixed(1)}s/ΦΩΤΟ` : '');
}
$('cPlus').onclick = () => {
  if (!result) return;
  if (result.layout === 'four') { const i = result.canvases.findIndex((_, j) => !sel.includes(j)); if (i >= 0) sel.push(i); }
  else count = Math.min(C.maxPrints || 4, count + 1);
  drawCount();
};
$('cMinus').onclick = () => {
  if (!result) return;
  if (result.layout === 'four') { if (sel.length > 1) sel.pop(); }
  else count = Math.max(1, count - 1);
  drawCount();
};
$('grid4').onclick = e => {            // tap a photo: add it, or take it out (at least one stays)
  const cell = e.target.closest('.cell'); if (!cell || !result || result.layout !== 'four') return;
  const i = +cell.dataset.i, k = sel.indexOf(i);
  if (k >= 0) { if (sel.length > 1) sel.splice(k, 1); } else sel.push(i);
  drawCount();
};
function drawGuides() {
  $('guides').innerHTML = !S.guides || !result?.layout ? '' : P.brandZones(result.layout).map(z =>
    `<div style="left:${z.x * 100}%;top:${z.y * 100}%;width:${z.w * 100}%;height:${z.h * 100}%">BRANDING<br>(SPIROS)</div>`).join('');
}
function armIdle() { clearTimeout(idleTimer); idleTimer = setTimeout(() => { if (screen === 'preview' || screen === 'error') home(); }, C.previewTimeout * 1000); }
document.addEventListener('pointerdown', () => { if (screen === 'preview' || screen === 'error') armIdle(); }, true);

function home() { clearTimeout(idleTimer); result = null; show('idle'); if (style().kind === 'scenes') idleCycle(); }

async function doPrint(r = result, copies = S.copies) {
  const four = r.layout === 'four';
  const picked = four ? sel.slice().sort((a, b) => a - b) : [0];
  const outs = four ? picked.map(i => r.canvases[i]) : [r.layout === 'strip' ? P.sheet(r.canvas) : r.canvas];
  if (!four) copies *= count;           // − N + on a single / strip = copies (operator ΑΝΤΙΤΥΠΑ multiplies)
  const bodies = outs.map((out, i) => ({ image: out.toDataURL('image/jpeg', C.jpegQuality), copies,
    style: four ? `${r.style.id}${picked[i] + 1}` : r.style.id, layout: four ? 'single' : r.layout }));
  show('printing');
  const bar = $('printBar'); bar.style.transition = 'none'; bar.style.width = '0';
  requestAnimationFrame(() => { bar.style.transition = `width ${C.printScreenMs}ms linear`; bar.style.width = '100%'; });
  try {
    for (const body of bodies) {
      const res = await fetch(API + '/api/print', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      if (!res.ok) throw new Error(res.status);
    }
  } catch (e) {
    console.error(e);
    if (!API && !(await fetch('api/status').then(r => r.ok).catch(() => false))) {
      // no booth server (e.g. the GitHub Pages demo on a phone): save the photos instead of printing
      bodies.forEach((b, i) => { const a = document.createElement('a'); a.href = b.image; a.download = `bright-${b.style}-${i + 1}.jpg`; a.click(); });
      toast('ΧΩΡΙΣ ΕΚΤΥΠΩΤΗ — ΟΙ ΦΩΤΟ ΑΠΟΘΗΚΕΥΤΗΚΑΝ', 5000);
    } else toast('ΣΦΑΛΜΑ ΕΚΤΥΠΩΣΗΣ — ΦΩΝΑΞΕ ΤΟΝ OPERATOR', 5000);
  }
  await sleep(C.printScreenMs);
  if (screen === 'printing') home();
}

$('go').onclick = shoot;
$('again').onclick = home;
$('print').onclick = () => doPrint();
$('errAgain').onclick = home;
$('errClassic').onclick = () => {
  if (!result?.frames) return home();
  const st = C.styles[0], fr = result.frames;
  preview(fr.length === 4 ? { canvas: P.strip(fr), layout: 'strip', style: C.moreStyles.find(s => s.id === 'poses4'), frames: fr }
    : { canvas: P.single(fr[0]), layout: 'single', style: st, frames: fr });
};

// ---------------------------------------------------------------- operator panel
let taps = [];
$('logo').addEventListener('pointerdown', () => {
  const t = performance.now(); taps = taps.filter(x => t - x < 2500); taps.push(t);
  if (taps.length >= 5) { taps = []; openOp(); }
});
addEventListener('keydown', e => {
  if (e.key === 'o' || e.key === 'O') $('s-op').classList.contains('on') ? closeOp() : openOp();
  else if (e.key === 'Escape') closeOp();
  else if ((e.key === ' ' || e.key === 'Enter') && screen === 'idle' && !$('s-op').classList.contains('on')) shoot();
});
let opTimer;
function openOp() { $('s-op').classList.add('on'); refreshOp(); opTimer = setInterval(refreshOp, 2000); }
function closeOp() { $('s-op').classList.remove('on'); clearInterval(opTimer); }
async function refreshOp() {
  const btn = k => document.querySelector(`[data-op="${k}"]`);
  btn('copies').textContent = `ΑΝΤΙΤΥΠΑ: ${S.copies}`;
  btn('source').textContent = `ΠΗΓΗ: ${S.source === 'test' ? 'TEST ΕΙΚΟΝΑ' : 'ΚΑΜΕΡΑ'}`;
  btn('guides').textContent = `ΟΔΗΓΟΙ BRANDING: ${S.guides ? 'ON' : 'OFF'}`;
  let s = {};
  try { s = await (await fetch(API + '/api/status')).json(); } catch (e) { s = { printer: 'SERVER OFFLINE' }; }
  const pad = (a, n = 28) => (a + ' '.repeat(n)).slice(0, n);
  $('opStatus').textContent = [
    `ΕΚΤΥΠΩΤΗΣ: ${s.printer ?? '—'}`,
    `ΧΑΡΤΙ (ΥΠΟΛΟΙΠΟ): ${s.paper ?? '—'}`,
    pad(`ΣΤΗΝ ΟΥΡΑ: ${s.queue ?? '—'}`) + `ΤΥΠΩΘΗΚΑΝ ΑΠΟ ΤΗΝ ΕΚΚΙΝΗΣΗ: ${s.printed ?? '—'}`,
    pad(`INTERNET: ${s.internet === undefined ? '—' : s.internet ? 'ΝΑΙ' : 'ΟΧΙ'}`) + `ΦΙΛΤΡΑ: ${s.filters === 'OK' ? (s.busy ? 'ΔΟΥΛΕΥΟΥΝ' : 'ΕΤΟΙΜΑ') : (s.filters ?? '—')}`,
    pad(`ΚΑΜΕΡΑ: ${style().kind === 'ar' ? 'XMAS AR' : camRes}`) + `XMAS AR: ${s.xmas_ar ? (arReady ? 'ΕΤΟΙΜΟ' : 'ΔΙΑΘΕΣΙΜΟ') : 'ΛΕΙΠΕΙ'}`,
    s.errors ? `ΣΦΑΛΜΑΤΑ ΕΚΤΥΠΩΣΗΣ: ${s.errors}` : '',
    s.filters_error ? `ΦΙΛΤΡΑ: ${s.filters_error}` : '',
  ].filter(Boolean).join('\n');
}
document.querySelector('.op-btns').addEventListener('click', async e => {
  const k = e.target.dataset?.op; if (!k) return;
  if (k === 'close') return closeOp();
  if (k === 'reload') return location.reload();
  if (k === 'copies') { S.copies = S.copies % 3 + 1; save(); }
  if (k === 'guides') { S.guides = !S.guides; save(); drawGuides(); }
  if (k === 'source') { S.source = S.source === 'test' ? 'camera' : 'test'; save(); stopCamera(); usingTest = false; await startCamera(); SC.setSource(usingTest ? testimg : video); await setStyleSource(); }
  if (k === 'paper') { await fetch(API + '/api/paper', { method: 'POST', body: JSON.stringify({ count: 700 }) }); toast('ΧΑΡΤΙ: 700'); }
  if (k === 'test') { closeOp(); return doPrint({ canvas: testCard(), layout: 'single', style: { id: 'test', label: 'TEST' } }, 1); }
  refreshOp();
});
function testCard() {
  const c = P.canvas(C.print.w, C.print.h), g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  g.strokeStyle = '#000'; g.lineWidth = 6; g.strokeRect(24, 24, c.width - 48, c.height - 48);
  for (let i = 0; i < 10; i++) { g.fillStyle = `rgb(${i * 28},${i * 28},${i * 28})`; g.fillRect(150 + i * 150, 760, 150, 150); }
  g.fillStyle = '#000'; g.font = '900 120px "Ginto Nord"'; g.textAlign = 'center'; g.fillText('TEST PRINT', 900, 420);
  g.font = '400 40px "Diatype Mono"'; g.fillText(`1800 × 1200 · 10×15 · ${new Date().toLocaleString('el-GR')}`, 900, 540);
  return c;
}

// ---------------------------------------------------------------- boot
window.booth = { shoot, show, S, grab, doPrint, preview, build, C, SC };
renderChips();
show('idle');
await (style().kind === 'ar' ? setStyleSource() : startCamera().then(setStyleSource));
window.booth.ready = true;
// debug/screenshots: ?screen=wait|printing|error|op
if (Q.get('screen') === 'op') openOp(); else if (Q.get('screen')) show(Q.get('screen'));
// review/screenshot helpers: ?demo=preview|count[&style=<id>]  (uses the current source, no countdown)
if (Q.get('demo')) {
  if (Q.get('style')) { S.style = Q.get('style'); renderChips(); await setStyleSource(); }
  const st = style();
  if (st.kind === 'ar') for (let i = 0; i < 100 && !arReady; i++) await sleep(100);
  if (Q.get('demo') === 'preview') {
    if (st.kind === 'scenes') { const caps = []; for (const sc of C.scenes) { SC.setScene(sc); await sleep(300); caps.push(grab()); } await build(st, caps); }
    else { const f = grab(); await build(st, Array(C.photos === 4 ? 4 : st.shots).fill(f)); }
  }
  if (Q.get('demo') === 'count') {
    show('count'); $('num').textContent = '2'; $('poses').classList.toggle('on', true);
    [...$('poseDots').children].forEach((d, i) => d.className = i < 1 ? 'done' : i === 1 ? 'now' : '');
    $('poseLabel').textContent = 'ΠΟΖΑ 2/4';
  }
}
