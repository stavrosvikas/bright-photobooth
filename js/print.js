// Print compositions: 10x15 single (1800x1200) and the strip sheet (two 4-pose strips on one 10x15).
import C from './config.js?v=20261209d';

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
