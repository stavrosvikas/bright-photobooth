"""Put the filtered person into the designed backgrounds (assets/templates/bgN_back.png + bgN_front.png).

Order: BACK layer -> person (Bright filter look) -> FRONT layer (clouds etc. in front of the person).
The filters in ../bright-toon are used as they are, not rewritten:
  * toon  -> bright_toon.segment() + ink(), placed + haloed exactly like bright_toon.main()
  * star / night -> the filter is run twice, once on an all-black and once on an all-white canvas
    (its own background generators patched out). Comparing the two gives the person layer and its alpha
    exactly, whatever the filter draws: out_black = a*F, out_white = a*F + (1-a)*255.
"""
from pathlib import Path
import cv2
import numpy as np

TEMPLATES = Path(__file__).resolve().parent.parent / 'assets' / 'templates'
_cache = {}


def layers(n):
    """(back BGR float, front BGR float, front alpha float) for background n, cached."""
    if n not in _cache:
        back = cv2.imread(str(TEMPLATES / f'bg{n}_back.png'), cv2.IMREAD_COLOR)
        front = cv2.imread(str(TEMPLATES / f'bg{n}_front.png'), cv2.IMREAD_UNCHANGED)
        if back is None:
            raise FileNotFoundError(f'background {n} missing in {TEMPLATES}')
        if front is None:
            front = np.zeros(back.shape[:2] + (4,), np.uint8)
        _cache[n] = (back.astype(np.float32), front[..., :3].astype(np.float32), front[..., 3:].astype(np.float32) / 255.)
    return _cache[n]


def compose(n, person, alpha):
    """person: HxW gray uint8, alpha: HxW float 0..1 -> BGR uint8 1800x1200."""
    back, front, fa = layers(n)
    a = alpha[..., None]
    p = np.repeat(person[..., None].astype(np.float32), 3, axis=2)
    out = back * (1 - a) + p * a
    out = out * (1 - fa) + front * fa
    return np.clip(out, 0, 255).astype(np.uint8)


# ---------------------------------------------------------------- person layers
def front_top(n, x0=700, x1=1100):
    """First row (in the central person columns) where the front layer (cloud) is solid."""
    fa = layers(n)[2][:, x0:x1, 0]
    rows = np.where((fa > .5).mean(axis=1) > .5)[0]
    return int(rows[0]) if len(rows) else 1200


def toon_person(bt, img, n):
    """Same person treatment as bright_toon.main(): ink art, ~74% of the height, bottom centre, white halo + black line."""
    H, W = bt.OUT_H, bt.OUT_W
    mask = bt.segment(img)
    art = bt.ink(img, mask)
    ys, xs = np.where(mask > 127)
    pa = art[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
    pm = mask[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
    sc = (H * .74) / pa.shape[0]
    pa = cv2.resize(pa, None, fx=sc, fy=sc, interpolation=cv2.INTER_AREA)
    pm = cv2.resize(pm, None, fx=sc, fy=sc)
    ph, pw = pa.shape
    # raise the figure so the front cloud cuts it at the chest, not the chin
    ox, oy = (W - pw) // 2, max(40, min(H - ph, front_top(n) + int(ph * .25) - ph))
    ph = min(ph, H - oy)
    pa, pm = pa[:ph], pm[:ph]
    L = np.zeros((H, W), np.float32)
    A = np.zeros((H, W), np.float32)
    halo = cv2.dilate((pm > 127).astype(np.uint8), cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (31, 31)))
    hl = cv2.dilate(halo, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (7, 7))) - halo
    l, aa = L[oy:oy + ph, ox:ox + pw], A[oy:oy + ph, ox:ox + pw]
    l[hl > 0], aa[hl > 0] = 0, 1
    l[halo > 0], aa[halo > 0] = 255, 1
    a = pm.astype(np.float32) / 255.
    l[:] = l * (1 - a) + pa * a
    aa[:] = np.maximum(aa, a)
    # crisp ink like the filter's finish
    L = cv2.GaussianBlur(L, (3, 3), 0)
    L = np.where(L > 127, 255, 0).astype(np.float32)
    L = cv2.GaussianBlur(L, (0, 0), .6)
    return L.astype(np.uint8), cv2.GaussianBlur(A, (0, 0), .8)


def two_pass_person(bt, fx, fn, img, drop_crops=False):
    """Run filters.py's fn on black, then on white, background; derive person + alpha."""
    seg_cache = {}
    orig_seg, orig_space, orig_cloud, orig_crop = bt.segment, fx.space, bt.build_cloud, fx.crop

    def seg(i):  # GrabCut is not deterministic: matte once, reuse for both passes
        if 'm' not in seg_cache:
            seg_cache['m'] = orig_seg(i)
        return seg_cache['m'].copy()

    outs = []
    try:
        bt.segment = seg
        if drop_crops:  # night pastes the BRIGHT_ICONS satellite: that belongs to the background, not the person
            fx.crop = lambda x0, y0, x1, y1: np.zeros_like(orig_crop(x0, y0, x1, y1))
        bt.build_cloud = lambda h, w: (np.zeros((h, w), np.uint8), np.zeros((h, w), np.uint8))
        for val in (0, 255):
            fx.space = lambda h, w, *a, _v=val, **k: np.full((h, w), _v, np.uint8)
            bt.rng = np.random.default_rng(7)  # identical stipple / sparkles in both passes
            outs.append(fn(img).astype(np.float32))
    finally:
        bt.segment, fx.space, bt.build_cloud, fx.crop = orig_seg, orig_space, orig_cloud, orig_crop
    b, w = outs
    alpha = np.clip(1 - (w - b) / 255., 0, 1)
    alpha[alpha < .04] = 0
    person = np.where(alpha > 0, b / np.maximum(alpha, 1e-3), 0)
    return np.clip(person, 0, 255).astype(np.uint8), alpha


def render(bt, fx, style, img, bg):
    if style == 'toon':
        p, a = toon_person(bt, img, int(bg))
    elif style == 'star':
        p, a = two_pass_person(bt, fx, fx.f_star, img)
    elif style == 'night':
        p, a = two_pass_person(bt, fx, fx.f_night, img, drop_crops=True)
    else:
        raise ValueError(f'no background version of {style}')
    return compose(int(bg), p, a)


def clean_matte(m):
    """Drop stray bits of room (small islands), fill small holes in people."""
    hard = (m > 127).astype(np.uint8)
    n, lab, st, _ = cv2.connectedComponentsWithStats(hard, 8)
    if n > 1:
        big = st[1:, cv2.CC_STAT_AREA].max()
        drop = np.zeros(n, bool)
        drop[1:] = st[1:, cv2.CC_STAT_AREA] < max(.015 * m.size, .08 * big)
        m = m.copy(); m[drop[lab]] = 0
    inv = (m <= 127).astype(np.uint8)
    n, lab, st, _ = cv2.connectedComponentsWithStats(inv, 8)
    for i in range(1, n):  # holes = background islands not touching the border
        x, y, w, h, a = st[i]
        if a < .01 * m.size and x > 0 and y > 0 and x + w < m.shape[1] and y + h < m.shape[0]:
            m[lab == i] = 255
    return m


def normalise(img, m):
    """Stretch the people's own light range (bright room / dark room) so the ink gets lines and black fills."""
    sel = m > 127
    if sel.sum() < 2000:
        return img
    g = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)[sel]
    lo, hi, med = np.percentile(g, 2), np.percentile(g, 98), np.median(g)
    rngv = max(hi - lo, 40.)
    f = np.clip((img.astype(np.float32) - lo) / rngv, 0, 1)
    mn = np.clip((med - lo) / rngv, .08, .92)
    f = f ** (np.log(.45) / np.log(mn))          # people's middle tone -> 45% grey
    return (f * 255).astype(np.uint8)


# ---------------------------------------------------------------- BRIGHT ΣΚΗΝΕΣ: whole frame, any number of people
def scene(bt, img, mask, n, look='ink'):
    """img: camera frame already cropped to 3:2 (as shown live), mask: person matte from the tablet (any size).
    The people stay exactly where they were in the live view (WYSIWYG); back -> people -> front."""
    H, W = 1200, 1800
    img = cv2.resize(img, (W, H), interpolation=cv2.INTER_AREA)
    try:  # keep what the camera gave (debugging the look on site); server/prints is not in git
        import time
        rd = Path(__file__).resolve().parent / 'prints' / '_raw'; rd.mkdir(parents=True, exist_ok=True)
        stamp = time.strftime('%Y%m%d_%H%M%S') + f'_{int(time.time() * 1000) % 1000:03d}_bg{n}'
        cv2.imwrite(str(rd / f'{stamp}.jpg'), img, [cv2.IMWRITE_JPEG_QUALITY, 90]); cv2.imwrite(str(rd / f'{stamp}_mask.png'), mask)
    except Exception:
        pass
    m = cv2.resize(mask, (W, H), interpolation=cv2.INTER_CUBIC)
    m = clean_matte(m)
    img = normalise(img, m)
    m = cv2.GaussianBlur(m, (0, 0), 2.0)
    hard = (m > 127).astype(np.uint8)
    if look == 'photo':
        g = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
        art = cv2.createCLAHE(2.0, (8, 8)).apply(g)
    else:
        # black level relative to THIS photo: the darkest ~30% of the people always goes black (webcams are soft and
        # low-contrast, an absolute threshold leaves the face all white).
        raw = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
        sb = cv2.GaussianBlur(cv2.bilateralFilter(raw, 9, 30, 9), (0, 0), 3)
        sel = m > 127
        old = bt.FILL_THR, bt.LINE_THR
        if sel.sum() > 2000:
            bt.FILL_THR = max(old[0], float(np.percentile(sb[sel], 30)))
        try:
            art = bt.ink(img, m)
        finally:
            bt.FILL_THR, bt.LINE_THR = old
    L = np.zeros((H, W), np.float32)
    A = np.zeros((H, W), np.float32)
    if hard.any():  # white sticker halo + black line around the group, like the toon filter
        halo = cv2.dilate(hard, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (27, 27)))
        ring = cv2.dilate(halo, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (7, 7))) - halo
        L[ring > 0], A[ring > 0] = 0, 1
        L[halo > 0], A[halo > 0] = 255, 1
    a = m.astype(np.float32) / 255.
    L = L * (1 - a) + art.astype(np.float32) * a
    A = np.maximum(A, a)
    if look != 'photo':
        L = cv2.GaussianBlur(L, (3, 3), 0)
        L = np.where(L > 127, 255, 0).astype(np.float32)
        L = cv2.GaussianBlur(L, (0, 0), .6)
    return compose(int(n), L.astype(np.uint8), cv2.GaussianBlur(A, (0, 0), .8))
