// Print compositions: 10x15 single (1800x1200) and the strip sheet (two 4-pose strips on one 10x15).
import C from './config.js?v=20261209f';

const P = C.print;
export const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };

// draw src into (x,y,w,h) as object-fit: cover
function cover(g, src, x, y, w, h) {
  const sw = src.width || src.naturalWidth, sh = src.height || src.naturalHeight;
  const s = Math.max(w / sw, h / sh);
  const cw = w / s, ch = h / s;
  g.drawImage(src, (sw - cw) / 2, (sh - ch) / 2, cw, ch, x, y, w, h);
}

/** 10x15 single from a camera frame. Bottom brand zone (if any) stays black. */
export function single(frame, { bw = false } = {}) {
  const c = canvas(P.w, P.h), g = c.getContext('2d');
  g.fillStyle = '#000'; g.fillRect(0, 0, P.w, P.h);
  if (bw) g.filter = 'grayscale(1) contrast(1.12) brightness(1.03)';
  cover(g, frame, 0, 0, P.w, P.h - P.singleBrandZone);
  g.filter = 'none';
  return c;
}

/** Fit an already finished 1800x1200 image (filters) onto the print. */
export function fitSingle(img) {
  const c = canvas(P.w, P.h), g = c.getContext('2d');
  g.fillStyle = '#000'; g.fillRect(0, 0, P.w, P.h);
  cover(g, img, 0, 0, P.w, P.h);
  return c;
}

/** Vertical strip: 4 frames, black, empty brand zone at the bottom (same layout as the UFO filter strip). */
export function strip(frames, { bw = false } = {}) {
  const { fw, fh, pad, brand } = P.strip;
  const c = canvas(fw + pad * 2, fh * 4 + pad * 5 + brand), g = c.getContext('2d');
  g.fillStyle = '#000'; g.fillRect(0, 0, c.width, c.height);
  if (bw) g.filter = 'grayscale(1) contrast(1.12)';
  frames.forEach((f, i) => cover(g, f, pad, pad + i * (fh + pad), fw, fh));
  g.filter = 'none';
  return c;
}

/** Two copies of a vertical strip on one 10x15 landscape sheet: rotated so the photos' tops point left and
 *  the brand zone sits on the right (as in Spiros's sheet). The printer cuts it into two 5x15 strips. */
export function sheet(stripImg) {
  const c = canvas(P.w, P.h), g = c.getContext('2d');
  g.fillStyle = '#000'; g.fillRect(0, 0, P.w, P.h);
  const sw = stripImg.width, sh = stripImg.height;           // vertical: sw < sh
  const m = 12, rowH = P.h / 2;
  const s = Math.min((P.w - 2 * m) / sh, (rowH - 2 * m) / sw);
  for (let r = 0; r < 2; r++) {
    g.save();
    g.translate(m + sh * s / 2, rowH * r + rowH / 2);          // photos from the left edge, spare width -> brand zone
    g.rotate(-Math.PI / 2);                                   // CCW: strip top -> left
    g.drawImage(stripImg, -sw * s / 2, -sh * s / 2, sw * s, sh * s);
    g.restore();
  }
  return c;
}

/** Guides drawn only on screen (operator toggle): where Spiros's branding goes. */
export function brandZones(layout) {
  if (layout === 'single') return P.singleBrandZone ? [{ x: 0, y: (P.h - P.singleBrandZone) / P.h, w: 1, h: P.singleBrandZone / P.h }]
    : [{ x: 0, y: 0.82, w: 1, h: 0.18, overlay: true }];
  const { fh, pad, brand } = P.strip, H = fh * 4 + pad * 5 + brand;
  return [{ x: 0, y: (H - brand) / H, w: 1, h: brand / H }];
}

// ---------------------------------------------------------------- branding (small, on top of the finished print)
const B = C.branding || {};
const logo = new Image();
if (B.enabled && B.logo) logo.src = B.logo;
if (document.fonts?.load) ['900', '500'].forEach(w => document.fonts.load(`${w} 20px "Ginto Nord"`).catch(() => {}));
const head = (w, px) => `${w} ${px}px "Ginto Nord", system-ui, sans-serif`;
const mono = px => `500 ${px}px "Diatype Mono", ui-monospace, monospace`;
const today = () => { const d = new Date(), p = n => String(n).padStart(2, '0'); return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()}`; };

/** The wish on one line, light part + bold part, right- or centre-aligned at x, shrunk to fit maxW. */
function wishLine(g, x, y, px, align, maxW) {
  const [light = '', bold = ''] = B.wish || [];
  if (!light && !bold) return;
  const first = bold ? light + ' ' : light;
  g.font = head(500, px); const a = g.measureText(first).width;
  g.font = head(900, px); const b = g.measureText(bold).width;
  const k = Math.min(1, maxW / (a + b)), x0 = align === 'right' ? x - (a + b) * k : x - (a + b) * k / 2;
  g.textAlign = 'left';
  g.font = head(500, px * k); g.fillText(first, x0, y);
  g.font = head(900, px * k); g.fillText(bold, x0 + a * k, y);
}

/** A copy of a finished print with the branding. layout: 'single' (10x15) or 'strip' (one vertical strip). */
export function brand(src, layout) {
  if (!B.enabled) return src;
  const c = canvas(src.width, src.height), g = c.getContext('2d');
  g.drawImage(src, 0, 0);
  g.fillStyle = '#fff'; g.textBaseline = 'alphabetic';
  const hasLogo = logo.complete && logo.naturalWidth > 0;
  if (layout === 'strip') {                      // the empty zone at the bottom of the strip
    const W = c.width, y0 = c.height - P.strip.brand, cx = W / 2;
    if (hasLogo) { const lh = 40, lw = lh * logo.naturalWidth / logo.naturalHeight; g.drawImage(logo, cx - lw / 2, y0 + 22, lw, lh); }
    wishLine(g, cx, y0 + 98, 24, 'center', W - 80);
    if (B.date) { g.globalAlpha = .75; g.font = mono(16); g.textAlign = 'center'; g.fillText(today(), cx, y0 + 128); g.globalAlpha = 1; }
    return c;
  }
  const W = c.width, H = c.height, k = H / 1200, m = 56 * k, base = H - 44 * k;
  const gr = g.createLinearGradient(0, H * .84, 0, H);
  gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(0,0,0,.55)');
  g.fillStyle = gr; g.fillRect(0, H * .84, W, H * .16); g.fillStyle = '#fff';
  if (hasLogo) { const lh = 54 * k, lw = lh * logo.naturalWidth / logo.naturalHeight; g.drawImage(logo, m, base - lh, lw, lh); }
  wishLine(g, W - m, base - (B.date ? 30 * k : 0), 26 * k, 'right', W * .45);
  if (B.date) { g.globalAlpha = .75; g.font = mono(18 * k); g.textAlign = 'right'; g.fillText(today(), W - m, base); g.globalAlpha = 1; }
  return c;
}
