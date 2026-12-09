// BRIGHT ΣΚΗΝΕΣ — live: the people (any number) cut out on the tablet (MediaPipe selfie segmenter, CPU/WASM,
// files in vendor/mp, works offline) and drawn BETWEEN the designed back and front layers.
// What is on screen is what prints: capture() returns the same mirrored, lifted 3:2 frame + matte the live view used.
import C from './config.js?v=20261209b';

const W = 960, H = 640;            // live drawing size (3:2); print is 1800x1200
const MW = 384, MH = 256;          // live matte size
let seg = null, segImg = null, loading = null, raf = 0, cur = null, source = null, canvas = null, lastTs = 0;
const imgs = {};                    // bg -> {back, front}
const off = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });
const small = off(MW, MH), mask = off(MW, MH), person = off(W, H), sil = off(W, H);

export async function init() {
  inkWorker();   // OpenCV.js (10 MB) starts loading now, not at the first photo
  if (seg) return seg;
  return loading ??= (async () => {
    const base = new URL(C.segmenter, location.href).href;   // works on the booth server and on GitHub Pages
    const { FilesetResolver, ImageSegmenter } = await import(base + 'vision_bundle.mjs');
    const fs = await FilesetResolver.forVisionTasks(base + 'wasm');
    seg = await ImageSegmenter.createFromOptions(fs, {
      baseOptions: { modelAssetPath: base + 'selfie_segmenter.tflite', delegate: 'CPU' },
      // IMAGE mode: every frame on its own (no state between frames), so live (384x256) and stills (768x512) don't mix
      runningMode: 'IMAGE', outputConfidenceMasks: true, outputCategoryMask: false });
    segImg = seg;
    await Promise.all(C.scenes.map(s => layers(s.bg)));
    return seg;
  })();
}
function load(src) { const i = new Image(); i.src = src; return i.decode().then(() => i); }
async function layers(bg) {
  return imgs[bg] ??= { back: await load(`assets/templates/bg${bg}_back.png`), front: await load(`assets/templates/bg${bg}_front.png`) };
}

/** Draw the source (video/img) mirrored, cropped to 3:2 and lifted, into ctx of size w x h. */
function drawFrame(g, src, w, h, lift) {
  const sw = src.videoWidth || src.naturalWidth, sh = src.videoHeight || src.naturalHeight;
  const s = Math.max(w / sw, h / sh), dw = sw * s, dh = sh * s;
  g.save(); g.clearRect(0, 0, w, h);
  g.translate(w, 0); g.scale(-1, 1);                       // mirror, like a selfie: what they see is what prints
  g.drawImage(src, (w - dw) / 2, (h - dh) / 2 - lift * h, dw, dh);
  g.restore();
}

/** Run the segmenter on a w x h canvas, return a canvas whose alpha = person confidence. */
function matte(srcCanvas, out, still = false) {
  let r;
  r = (still ? segImg : seg).segment(srcCanvas);
  const m = r.confidenceMasks[0], f = m.getAsFloat32Array();
  const id = new ImageData(m.width, m.height), d = id.data;
  for (let i = 0, j = 0; i < f.length; i++, j += 4) { d[j] = d[j + 1] = d[j + 2] = 255; d[j + 3] = f[i] * 255; }
  r.close?.();
  if (out.width !== m.width) { out.width = m.width; out.height = m.height; }
  out.getContext('2d').putImageData(id, 0, 0);
  return out;
}

/** Person layer in the booth's look: B&W ink-ish, white sticker halo + black line (live approximation). */
function compose(g, frameC, maskC, L, w, h, rings = false) {
  const k = w / W;
  g.drawImage(L.back, 0, 0, w, h);
  // silhouette rings: black line, then white halo
  const sg = sil.getContext('2d');
  if (sil.width !== w) { sil.width = w; sil.height = h; person.width = w; person.height = h; }
  for (const [col, r] of rings ? [['#000', 11 * k], ['#fff', 8 * k]] : []) {   // the outline is the surprise of the print, not live
    sg.clearRect(0, 0, w, h); sg.globalCompositeOperation = 'source-over';
    for (let a = 0; a < 16; a++) sg.drawImage(maskC, Math.cos(a / 8 * Math.PI) * r, Math.sin(a / 8 * Math.PI) * r, w, h);
    sg.globalCompositeOperation = 'source-in'; sg.fillStyle = col; sg.fillRect(0, 0, w, h);
    g.drawImage(sil, 0, 0);
  }
  const pg = person.getContext('2d');
  pg.globalCompositeOperation = 'source-over'; pg.clearRect(0, 0, w, h);
  pg.filter = 'grayscale(1) contrast(1.55) brightness(.92)';   // plain B&W, strong levels
  pg.drawImage(frameC, 0, 0, w, h); pg.filter = 'none';
  pg.globalCompositeOperation = 'destination-in'; pg.drawImage(maskC, 0, 0, w, h);
  g.drawImage(person, 0, 0);
  g.drawImage(L.front, 0, 0, w, h);
}

const frameLive = off(W, H);
function tick() {
  raf = requestAnimationFrame(tick);
  if (!seg || !cur || !source || !canvas) return;
  const L = imgs[cur.bg]; if (!L) return;
  const sw = source.videoWidth || source.naturalWidth; if (!sw) return;
  drawFrame(frameLive.getContext('2d'), source, W, H, cur.lift);
  small.getContext('2d').drawImage(frameLive, 0, 0, MW, MH);
  matte(small, mask);
  compose(canvas.getContext('2d'), frameLive, mask, L, W, H);
}

/** Start/keep the live scene on `cv` from `src` with scene `sc` ({bg, lift}). */
export async function live(cv, src, sc) {
  canvas = cv; source = src; cur = sc;
  if (cv.width !== W) { cv.width = W; cv.height = H; }
  await init();
  if (!raf) tick();
}
export function setScene(sc) { cur = sc; }
export function setSource(src) { source = src; }
export function stop() { cancelAnimationFrame(raf); raf = 0; }

/** Full-quality capture of what is on screen now: { frame: 1800x1200 canvas, mask: 768x512 canvas, look: composite }. */
export function capture() {
  const fw = 1800, fh = 1200, frame = off(fw, fh);
  drawFrame(frame.getContext('2d'), source, fw, fh, cur.lift);
  const mid = off(768, 512); mid.getContext('2d').drawImage(frame, 0, 0, 768, 512);
  const m = matte(mid, off(768, 512), true);
  const look = off(fw, fh); compose(look.getContext('2d'), frame, m, imgs[cur.bg], fw, fh, true);
  const cap = { frame, mask: maskOnly(m), look, bg: cur.bg };
  cap.inked = inkScene(cap).catch(e => { console.warn('ink failed, using the live look', e); return look; });   // starts now, runs while they pose
  return cap;
}

// ---------------------------------------------------------------- the ink look, in a worker (no server on the booth)
let worker, wid = 0;
export const inkTimes = [];   // ms per still (shown on the preview while we tune it for the booth's Android)
const pending = new Map();
export function inkWorker() {
  if (worker) return worker;
  worker = new Worker(new URL('ink-worker.js?v=20261209b', import.meta.url));
  worker.onmessage = e => {
    const d = e.data; if (d.id == null) return;
    const p = pending.get(d.id); pending.delete(d.id);
    if (p) d.error ? p.no(new Error(d.error)) : p.ok(d);
  };
  return worker;
}
function inkScene(cap) {
  const id = ++wid, W = cap.frame.width, H = cap.frame.height;
  const frame = cap.frame.getContext('2d').getImageData(0, 0, W, H);
  const mask = cap.mask.getContext('2d').getImageData(0, 0, cap.mask.width, cap.mask.height);
  const scale = +(new URLSearchParams(location.search).get('inkscale') || C.inkScale || 1);
  return new Promise((ok, no) => { pending.set(id, { ok, no }); inkWorker().postMessage({ id, frame, mask, scale, look: C.inkLook || 'photo' }); }).then(d => {
    console.info(`ink ${d.ms} ms`); inkTimes.push(d.ms);
    const px = new ImageData(W, H), o = px.data;
    for (let i = 0, j = 0; i < d.L.length; i++, j += 4) { o[j] = o[j + 1] = o[j + 2] = d.L[i]; o[j + 3] = d.A[i]; }
    const person = off(W, H); person.getContext('2d').putImageData(px, 0, 0);
    const out = off(W, H), g = out.getContext('2d'), Lr = imgs[cap.bg];
    g.drawImage(Lr.back, 0, 0, W, H); g.drawImage(person, 0, 0); g.drawImage(Lr.front, 0, 0, W, H);
    return out;
  });
}
function maskOnly(m) {  // alpha -> gray (what the server reads)
  const o = off(m.width, m.height), g = o.getContext('2d');
  g.fillStyle = '#000'; g.fillRect(0, 0, o.width, o.height); g.drawImage(m, 0, 0);
  return o;
}
export const ready = () => !!(seg && segImg && source && cur && imgs[cur.bg]);
