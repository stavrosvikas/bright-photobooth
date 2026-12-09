// BRIGHT UNIVERSE ink, in the browser (the booth is a small Android, no PC/server).
// A 1:1 port of server/scenes.py scene() + bright-toon/bright_toon.py ink(), with OpenCV.js (vendor/opencv.js,
// official 4.10 build). Runs in a Web Worker so the live view never stalls: a still is inked while people pose
// for the next one.
//   in : { id, frame: ImageData 1800x1200 (what the live view showed), mask: ImageData (person matte, any size) }
//   out: { id, L: Uint8ClampedArray (ink, gray), A: Uint8ClampedArray (alpha 0..255), ms }
/* global cv */
self.importScripts('../vendor/opencv.js');

const FILL_THR = 60, LINE_THR = .0025, FACE_C = 11, FACE_MIN = 90;
const SMOOTH_PASSES = 2;   // python uses 3; 2 looks the same at print size and saves ~25% on the Android
const LOCAL_C = 10;
const PHOTO_CONTRAST = 5.5, PHOTO_LINE_THR = .003;   // look 'photo': S-curve strength, line sensitivity        // local shadows: darker than the surroundings by this much -> black (faces in strong light)
let ready = (async () => {
  if (cv instanceof Promise) cv = await cv;
  // the emscripten module is a "thenable" that resolves to itself: never await it, wait for the runtime instead
  await new Promise(r => { const chk = () => (cv.Mat ? r() : setTimeout(chk, 50)); chk(); });
})();

const S = k => new cv.Size(k, k);
const ellipse = k => cv.getStructuringElement(cv.MORPH_ELLIPSE, S(k));

function pct(arr, sel, p) {   // percentile of a uint8 array inside a selection (histogram)
  const h = new Uint32Array(256); let n = 0;
  for (let i = 0; i < arr.length; i++) if (!sel || sel[i]) { h[arr[i]]++; n++; }
  if (!n) return 0;
  let want = p / 100 * (n - 1), c = 0;
  for (let v = 0; v < 256; v++) { c += h[v]; if (c > want) return v; }
  return 255;
}
// drop connected components smaller than minArea (in place, 0/1 or 0/255 uint8 Mat)
function dropSmall(m, minArea, keepIf) {
  const lab = new cv.Mat(), st = new cv.Mat(), ce = new cv.Mat();
  const n = cv.connectedComponentsWithStats(m, lab, st, ce, 8, cv.CV_32S);
  const drop = new Uint8Array(n);
  for (let i = 1; i < n; i++) drop[i] = keepIf ? !keepIf(st.data32S, i) : st.data32S[i * 5 + 4] < minArea;
  const L = lab.data32S, d = m.data;
  for (let i = 0; i < L.length; i++) if (drop[L[i]]) d[i] = 0;
  lab.delete(); st.delete(); ce.delete();
}

let seed = 7;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);

function cleanMatte(m) {   // scenes.clean_matte
  const W = m.cols, H = m.rows, N = W * H, d = m.data;
  const hard = new cv.Mat(H, W, cv.CV_8U); for (let i = 0; i < N; i++) hard.data[i] = d[i] > 127 ? 1 : 0;
  let lab = new cv.Mat(), st = new cv.Mat(), ce = new cv.Mat();
  let n = cv.connectedComponentsWithStats(hard, lab, st, ce, 8, cv.CV_32S);
  if (n > 1) {
    let big = 0; for (let i = 1; i < n; i++) big = Math.max(big, st.data32S[i * 5 + 4]);
    const lim = Math.max(.015 * N, .08 * big), drop = new Uint8Array(n);
    for (let i = 1; i < n; i++) drop[i] = st.data32S[i * 5 + 4] < lim;
    for (let i = 0; i < N; i++) if (drop[lab.data32S[i]]) d[i] = 0;
  }
  lab.delete(); st.delete(); ce.delete();
  for (let i = 0; i < N; i++) hard.data[i] = d[i] <= 127 ? 1 : 0;   // holes = background islands off the border
  lab = new cv.Mat(); st = new cv.Mat(); ce = new cv.Mat();
  n = cv.connectedComponentsWithStats(hard, lab, st, ce, 8, cv.CV_32S);
  const fill = new Uint8Array(n), s = st.data32S;
  for (let i = 1; i < n; i++) {
    const x = s[i * 5], y = s[i * 5 + 1], w = s[i * 5 + 2], h = s[i * 5 + 3], a = s[i * 5 + 4];
    fill[i] = a < .01 * N && x > 0 && y > 0 && x + w < W && y + h < H;
  }
  for (let i = 0; i < N; i++) if (fill[lab.data32S[i]]) d[i] = 255;
  lab.delete(); st.delete(); ce.delete(); hard.delete();
}

function normalise(rgb, m) {   // scenes.normalise: people's own light range, middle tone -> 45% grey
  const g = new cv.Mat(); cv.cvtColor(rgb, g, cv.COLOR_RGB2GRAY);
  const sel = new Uint8Array(m.data.length); let cnt = 0;
  for (let i = 0; i < sel.length; i++) if (m.data[i] > 127) { sel[i] = 1; cnt++; }
  if (cnt >= 2000) {
    const lo = pct(g.data, sel, 2), hi = pct(g.data, sel, 98), med = pct(g.data, sel, 50);
    const r = Math.max(hi - lo, 40), mn = Math.min(.92, Math.max(.08, (med - lo) / r)), gam = Math.log(.45) / Math.log(mn);
    const lut = new Uint8Array(256);
    for (let v = 0; v < 256; v++) lut[v] = Math.floor(Math.pow(Math.min(1, Math.max(0, (v - lo) / r)), gam) * 255);
    const d = rgb.data; for (let i = 0; i < d.length; i++) d[i] = lut[d[i]];
  }
  g.delete();
}

function findFaces(rgb, mask) {   // bright_toon.find_faces: skin inside the matte
  const ycc = new cv.Mat(); cv.cvtColor(rgb, ycc, cv.COLOR_RGB2YCrCb);
  const lo = new cv.Mat(ycc.rows, ycc.cols, ycc.type(), new cv.Scalar(40, 135, 80)), hi = new cv.Mat(ycc.rows, ycc.cols, ycc.type(), new cv.Scalar(255, 175, 130));
  const sk = new cv.Mat(); cv.inRange(ycc, lo, hi, sk);
  for (let i = 0; i < sk.data.length; i++) if (mask.data[i] < 128) sk.data[i] = 0;
  let k = ellipse(25); cv.morphologyEx(sk, sk, cv.MORPH_CLOSE, k); k.delete();
  k = ellipse(15); cv.morphologyEx(sk, sk, cv.MORPH_OPEN, k); k.delete();
  const lab = new cv.Mat(), st = new cv.Mat(), ce = new cv.Mat();
  const n = cv.connectedComponentsWithStats(sk, lab, st, ce, 8, cv.CV_32S), s = st.data32S, minA = rgb.rows * rgb.cols * .01, out = [];
  for (let i = 1; i < n; i++) {
    const x = s[i * 5], y = s[i * 5 + 1], w = s[i * 5 + 2], h = s[i * 5 + 3], a = s[i * 5 + 4];
    if (a > minA && w / Math.max(h, 1) > .5 && w / Math.max(h, 1) < 1.6) out.push([x, y, w, h]);
  }
  [ycc, lo, hi, sk, lab, st, ce].forEach(m => m.delete());
  return out;
}

function ink(rgb, mask, fillThr) {   // bright_toon.ink
  const H = rgb.rows, W = rgb.cols, N = W * H;
  const g = new cv.Mat(); cv.cvtColor(rgb, g, cv.COLOR_RGB2GRAY);
  const clahe = new cv.CLAHE(2.0, S(8)); const gc = new cv.Mat(); clahe.apply(g, gc); clahe.delete();
  let s = gc, t = new cv.Mat();
  for (let i = 0; i < SMOOTH_PASSES; i++) { cv.bilateralFilter(s, t, 9, 40, 9); [s, t] = [t, s]; }
  t.delete();
  // XDoG lines
  const f = new cv.Mat(); s.convertTo(f, cv.CV_32F, 1 / 255); s.delete();
  const g1 = new cv.Mat(), g2 = new cv.Mat();
  cv.GaussianBlur(f, g1, S(0), 1.2, 1.2); cv.GaussianBlur(f, g2, S(0), 1.92, 1.92); f.delete();
  const lines = new cv.Mat(H, W, cv.CV_8U);
  for (let i = 0; i < N; i++) lines.data[i] = g1.data32F[i] - .985 * g2.data32F[i] < -LINE_THR ? 1 : 0;
  g1.delete(); g2.delete();
  let k = cv.Mat.ones(2, 2, cv.CV_8U); cv.morphologyEx(lines, lines, cv.MORPH_OPEN, k); k.delete();
  dropSmall(lines, 40);
  // flat black fills
  const bf = new cv.Mat(), sb = new cv.Mat(); cv.bilateralFilter(g, bf, 9, 30, 9); cv.GaussianBlur(bf, sb, S(0), 3, 3); bf.delete();
  const blk = new cv.Mat(H, W, cv.CV_8U);
  for (let i = 0; i < N; i++) blk.data[i] = sb.data[i] < fillThr ? 255 : 0;
  sb.delete();
  cv.medianBlur(blk, blk, 9);
  for (let i = 0; i < N; i++) blk.data[i] = blk.data[i] ? 1 : 0;
  k = ellipse(5); cv.morphologyEx(blk, blk, cv.MORPH_OPEN, k); k.delete();
  k = ellipse(7); cv.morphologyEx(blk, blk, cv.MORPH_CLOSE, k); k.delete();
  const out = new Uint8ClampedArray(N).fill(255);
  for (let i = 0; i < N; i++) if (blk.data[i]) out[i] = 0;
  // white speckle inside blacks
  const sp = new cv.Mat(H, W, cv.CV_8U); for (let i = 0; i < N; i++) sp.data[i] = rnd() < .012 ? 1 : 0;
  k = cv.Mat.ones(1, 2, cv.CV_8U); cv.dilate(sp, sp, k); k.delete();
  const inner = new cv.Mat(); k = cv.Mat.ones(9, 9, cv.CV_8U); cv.erode(blk, inner, k); k.delete();
  for (let i = 0; i < N; i++) if (sp.data[i] && inner.data[i]) out[i] = 255;
  sp.delete(); inner.delete();
  for (let i = 0; i < N; i++) if (lines.data[i]) out[i] = 0;
  // white ink lines inside the black areas
  const in5 = new cv.Mat(); k = cv.Mat.ones(5, 5, cv.CV_8U); cv.erode(blk, in5, k); k.delete();
  for (let i = 0; i < N; i++) if (lines.data[i] && in5.data[i]) out[i] = 255;
  in5.delete(); blk.delete(); lines.delete();
  // faces: finer lines so eyes / nose / mouth read
  const faces = findFaces(rgb, mask);
  if (faces.length) {
    const fsm = new cv.Mat(); cv.bilateralFilter(g, fsm, 9, 20, 9);
    const gb = new cv.Mat(); cv.GaussianBlur(g, gb, S(0), 1.5, 1.5);
    for (const [fx, fy, fw, fh] of faces) {
      const fm = cv.Mat.zeros(H, W, cv.CV_8U);
      cv.ellipse(fm, new cv.Point(fx + (fw >> 1), fy + Math.floor(fh * .55)), new cv.Size(Math.floor(fw * .42), Math.floor(fh * .52)), 0, 0, 360, new cv.Scalar(1), -1);
      const bs = Math.max(31, Math.floor(fw * .12)) | 1;
      const at = new cv.Mat(); cv.adaptiveThreshold(fsm, at, 255, cv.ADAPTIVE_THRESH_GAUSSIAN_C, cv.THRESH_BINARY, bs, FACE_C);
      cv.medianBlur(at, at, 5);
      const fl = new cv.Mat(H, W, cv.CV_8U);
      for (let i = 0; i < N; i++) fl.data[i] = at.data[i] === 0 && fm.data[i] ? 1 : 0;
      dropSmall(fl, FACE_MIN);
      const p4 = pct(g.data, fm.data, 4);   // pupils / nostrils: darkest blobs inside the face
      for (let i = 0; i < N; i++) if (fl.data[i] || (fm.data[i] && gb.data[i] < p4)) out[i] = 0;
      fm.delete(); at.delete(); fl.delete();
    }
    fsm.delete(); gb.delete();
  }
  // silhouette contour line
  const hm = new cv.Mat(H, W, cv.CV_8U); for (let i = 0; i < N; i++) hm.data[i] = mask.data[i] > 127 ? 1 : 0;
  const edge = new cv.Mat(); k = ellipse(7); cv.morphologyEx(hm, edge, cv.MORPH_GRADIENT, k); k.delete();
  for (let i = 0; i < N; i++) if (edge.data[i]) out[i] = 0;
  hm.delete(); edge.delete(); g.delete(); gc.delete && !gc.isDeleted() && gc.delete();
  return out;
}

function scene(frame, maskImg, scale = 1) {   // scenes.scene (look 'ink'); scale < 1 = faster, upscaled at the end
  const FW = frame.width, FH = frame.height, W = Math.round(FW * scale), H = Math.round(FH * scale), N = W * H;
  const rgba = cv.matFromImageData(frame), rgb = new cv.Mat(); cv.cvtColor(rgba, rgb, cv.COLOR_RGBA2RGB); rgba.delete();
  if (scale !== 1) cv.resize(rgb, rgb, new cv.Size(W, H), 0, 0, cv.INTER_AREA);
  const mra = cv.matFromImageData(maskImg), ms = new cv.Mat(); cv.cvtColor(mra, ms, cv.COLOR_RGBA2GRAY); mra.delete();
  const m = new cv.Mat(); cv.resize(ms, m, new cv.Size(W, H), 0, 0, cv.INTER_CUBIC); ms.delete();
  cleanMatte(m);
  normalise(rgb, m);
  cv.GaussianBlur(m, m, S(0), 2, 2);
  // black level relative to this photo: the darkest ~30% of the people goes black
  const raw = new cv.Mat(); cv.cvtColor(rgb, raw, cv.COLOR_RGB2GRAY);
  const bf = new cv.Mat(), sb = new cv.Mat(); cv.bilateralFilter(raw, bf, 9, 30, 9); cv.GaussianBlur(bf, sb, S(0), 3, 3);
  const sel = new Uint8Array(N); let cnt = 0; for (let i = 0; i < N; i++) if (m.data[i] > 127) { sel[i] = 1; cnt++; }
  const fillThr = cnt > 2000 ? Math.max(FILL_THR, pct(sb.data, sel, 30)) : FILL_THR;
  raw.delete(); bf.delete();
  seed = 7;
  const art = ink(rgb, m, fillThr);
  // local shadows: a bright face over a black shirt gets no blacks from the global level -> comic shading from
  // what is darker than its own neighbourhood (eye sockets, shadow side, beard, mouth)
  {
    const loc = new cv.Mat(), k = Math.floor(W * .06) | 1; cv.blur(sb, loc, S(k));
    const lb = new cv.Mat(H, W, cv.CV_8U);
    for (let i = 0; i < N; i++) lb.data[i] = sel[i] && sb.data[i] < loc.data[i] - LOCAL_C ? 255 : 0;
    cv.medianBlur(lb, lb, 9);
    const ke = ellipse(7); cv.morphologyEx(lb, lb, cv.MORPH_OPEN, ke); ke.delete();
    dropSmall(lb, Math.max(40, 150 * scale * scale));
    for (let i = 0; i < N; i++) if (lb.data[i]) art[i] = 0;
    loc.delete(); lb.delete();
  }
  sb.delete();
  // white sticker halo + black line around the group
  const hard = new cv.Mat(H, W, cv.CV_8U); for (let i = 0; i < N; i++) hard.data[i] = sel[i];
  const halo = new cv.Mat(), ring = new cv.Mat();
  let k = ellipse(27); cv.dilate(hard, halo, k); k.delete();
  k = ellipse(7); cv.dilate(halo, ring, k); k.delete();
  const L = new cv.Mat(H, W, cv.CV_32F), A = new cv.Mat(H, W, cv.CV_32F);
  const l = L.data32F, a = A.data32F;
  for (let i = 0; i < N; i++) {
    let lv = 0, av = 0;
    if (halo.data[i]) { lv = 255; av = 1; } else if (ring.data[i]) { lv = 0; av = 1; }
    const mm = m.data[i] / 255;
    l[i] = lv * (1 - mm) + art[i] * mm; a[i] = Math.max(av, mm);
  }
  hard.delete(); halo.delete(); ring.delete(); m.delete(); rgb.delete();
  cv.GaussianBlur(L, L, S(3), 0, 0);
  if (scale !== 1) { cv.resize(L, L, new cv.Size(FW, FH), 0, 0, cv.INTER_CUBIC); cv.resize(A, A, new cv.Size(FW, FH), 0, 0, cv.INTER_LINEAR); }
  const l2 = L.data32F, a2 = A.data32F, NF = FW * FH;
  for (let i = 0; i < NF; i++) l2[i] = l2[i] > 127 ? 255 : 0;   // re-threshold at print size: edges stay crisp
  cv.GaussianBlur(L, L, S(0), .6, .6);
  cv.GaussianBlur(A, A, S(0), .8, .8);
  const Lo = new Uint8ClampedArray(NF), Ao = new Uint8ClampedArray(NF);
  for (let i = 0; i < NF; i++) { Lo[i] = L.data32F[i]; Ao[i] = A.data32F[i] * 255; }
  L.delete(); A.delete();
  return { L: Lo, A: Ao };
}

// look 'photo' (user, 9/12): strong black & white PHOTO underneath, only the ink LINES on top.
// The face always reads (no fills that can swallow it) and it is lighter than the full ink.
function photoScene(frame, maskImg, scale = .5) {
  const FW = frame.width, FH = frame.height, NF = FW * FH;
  const W = Math.round(FW * scale), H = Math.round(FH * scale), N = W * H;
  const rgba = cv.matFromImageData(frame), full = new cv.Mat(); cv.cvtColor(rgba, full, cv.COLOR_RGBA2RGB); rgba.delete();
  const small = new cv.Mat(); cv.resize(full, small, new cv.Size(W, H), 0, 0, cv.INTER_AREA);
  const mra = cv.matFromImageData(maskImg), ms = new cv.Mat(); cv.cvtColor(mra, ms, cv.COLOR_RGBA2GRAY); mra.delete();
  const m = new cv.Mat(); cv.resize(ms, m, new cv.Size(W, H), 0, 0, cv.INTER_CUBIC); ms.delete();
  cleanMatte(m);
  // people's own light range -> levels (measured small, applied to the full-size photo)
  const gs = new cv.Mat(); cv.cvtColor(small, gs, cv.COLOR_RGB2GRAY);
  const sel = new Uint8Array(N); let cnt = 0; for (let i = 0; i < N; i++) if (m.data[i] > 127) { sel[i] = 1; cnt++; }
  // exposure from the FACES, not the whole body: a black shirt pulled the middle tone down, the curve then
  // lifted everything and a lit face burnt to white. Skin -> 0.6 grey; no skin found -> the head (top of the matte)
  let lo = 0, hi = 255, med = 128;
  if (cnt > 2000) {
    lo = pct(gs.data, sel, 2);
    const face = new Uint8Array(N); let fc = 0;
    for (const [fx, fy, fw, fh] of findFaces(small, m))
      for (let y = fy; y < Math.min(H, fy + fh); y++) for (let x = fx; x < Math.min(W, fx + fw); x++) { const i = y * W + x; if (sel[i]) { face[i] = 1; fc++; } }
    if (fc < 800) {   // grey / odd light: top 35% of the people
      let top = H, bot = 0; for (let i = 0; i < N; i++) if (sel[i]) { const y = (i / W) | 0; if (y < top) top = y; if (y > bot) bot = y; }
      const lim = top + (bot - top) * .35; fc = 0;
      for (let i = 0; i < N; i++) if (sel[i] && i / W < lim) { face[i] = 1; fc++; }
    }
    med = pct(gs.data, face, 50);
    hi = Math.max(pct(gs.data, face, 99), pct(gs.data, sel, 98));
  }
  const r = Math.max(hi - lo, 40), mn = Math.min(.9, Math.max(.1, (med - lo) / r)), gam = Math.log(.6) / Math.log(mn);
  const lut = new Uint8Array(256);
  for (let v = 0; v < 256; v++) {
    const x = Math.pow(Math.min(1, Math.max(0, (v - lo) / r)), gam);
    const y = 1 / (1 + Math.exp(-(x - .5) * PHOTO_CONTRAST));          // strong S-curve: deep blacks, clean whites
    const y0 = 1 / (1 + Math.exp(PHOTO_CONTRAST * .5)), y1 = 1 / (1 + Math.exp(-PHOTO_CONTRAST * .5));
    lut[v] = Math.round((y - y0) / (y1 - y0) * 255);
  }
  // lines (half size): XDoG on the smoothed gray
  const clahe = new cv.CLAHE(2.0, S(8)); const gc = new cv.Mat(); clahe.apply(gs, gc); clahe.delete();
  const sm = new cv.Mat(); cv.bilateralFilter(gc, sm, 7, 40, 7); gc.delete();
  const f = new cv.Mat(); sm.convertTo(f, cv.CV_32F, 1 / 255); sm.delete();
  const g1 = new cv.Mat(), g2 = new cv.Mat();
  cv.GaussianBlur(f, g1, S(0), 1.0, 1.0); cv.GaussianBlur(f, g2, S(0), 1.6, 1.6); f.delete();
  const lines = new cv.Mat(H, W, cv.CV_8U);
  for (let i = 0; i < N; i++) lines.data[i] = sel[i] && g1.data32F[i] - .985 * g2.data32F[i] < -PHOTO_LINE_THR ? 1 : 0;
  g1.delete(); g2.delete();
  dropSmall(lines, 12);
  // silhouette contour
  const hm = new cv.Mat(H, W, cv.CV_8U); for (let i = 0; i < N; i++) hm.data[i] = sel[i];
  const edge = new cv.Mat(); let k = ellipse(5); cv.morphologyEx(hm, edge, cv.MORPH_GRADIENT, k); k.delete();
  for (let i = 0; i < N; i++) lines.data[i] = lines.data[i] || edge.data[i] ? 255 : 0;
  edge.delete();
  // white sticker halo + black ring
  const halo = new cv.Mat(), ring = new cv.Mat();
  k = ellipse(27); cv.dilate(hm, halo, k); k.delete();
  k = ellipse(7); cv.dilate(halo, ring, k); k.delete(); hm.delete();
  for (let i = 0; i < N; i++) { halo.data[i] *= 255; ring.data[i] *= 255; }
  cv.GaussianBlur(m, m, S(0), 2, 2);
  // everything up to print size
  const up = (mat, interp) => { const o = new cv.Mat(); cv.resize(mat, o, new cv.Size(FW, FH), 0, 0, interp); mat.delete(); return o; };
  const LN = up(lines, cv.INTER_LINEAR), HA = up(halo, cv.INTER_LINEAR), RI = up(ring, cv.INTER_LINEAR), MM = up(m, cv.INTER_LINEAR);
  const gf = new cv.Mat(); cv.cvtColor(full, gf, cv.COLOR_RGB2GRAY); full.delete(); small.delete(); gs.delete();
  const Lo = new Uint8ClampedArray(NF), Ao = new Uint8ClampedArray(NF);
  const ln = LN.data, ha = HA.data, ri = RI.data, mm = MM.data, gd = gf.data;
  for (let i = 0; i < NF; i++) {
    const lw = ln[i] > 110 ? Math.min(1, (ln[i] - 110) / 60) : 0;          // anti-aliased line coverage
    const person = lut[gd[i]] * (1 - lw);
    const a = mm[i] / 255;
    const outside = ha[i] > 127 ? 255 : 0, oa = Math.max(ha[i], ri[i]) / 255;
    Lo[i] = outside * (1 - a) + person * a;
    Ao[i] = Math.max(oa, a) * 255;
  }
  [LN, HA, RI, MM, gf].forEach(x => x.delete());
  return { L: Lo, A: Ao };
}

self.onmessage = async e => {
  const { id, frame, mask, scale, look } = e.data;
  try {
    await ready;
    const t0 = performance.now();
    const { L, A } = look === 'ink' ? scene(frame, mask, scale || 1) : photoScene(frame, mask, scale || .5);
    self.postMessage({ id, L, A, ms: Math.round(performance.now() - t0) }, [L.buffer, A.buffer]);
  } catch (err) {
    self.postMessage({ id, error: String(err && err.message || err) });
  }
};
self.postMessage({ hello: true });
ready.then(() => self.postMessage({ ready: true }));
