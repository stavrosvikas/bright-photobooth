"""Bright Collective XMAS photobooth - local server (Python stdlib + OpenCV, CPU only).

Serves the web app, runs the Bright filters and keeps the print queue.

    python server/booth_server.py [--port 8787] [--host 0.0.0.0] [--cert cert.pem --key key.pem]

Endpoints
    GET  /                      the booth app (app/index.html)
    GET  /xmas-ar/...           the live 3D Xmas AR (../xmas-ar, served as is)
    GET  /test/<file>           test images used when there is no camera
    GET  /api/status            printer / paper / queue / filters status (JSON)
    POST /api/filter            {"style": "toon|star|ufo_strip|night", "images": [dataURL, ...], "bg": 1-4|null} -> image/png
                                bg = person placed between assets/templates/bg<N>_back.png and bg<N>_front.png
                                {"style": "scene", "image": dataURL (3:2 frame), "mask": dataURL (matte), "bg": N, "look": "ink|photo"}
                                -> BRIGHT ΣΚΗΝΕΣ: the whole group in place, between bg<N> back and front
    POST /api/print             {"image": dataURL, "copies": n, "style": "...", "layout": "single|strip"} -> JSON
    POST /api/paper             {"count": n} -> reset the paper counter (operator panel)

Printing is a MOCK unless PRINT_CMD is set: every print is saved to server/prints/<date>/ and,
if PRINT_CMD is set, run as  PRINT_CMD "<file>" <copies>  (Spiros hooks the real printer there).
"""
import argparse, base64, json, os, socket, ssl, subprocess, sys, tempfile, threading, time, traceback
from datetime import datetime
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from pathlib import Path
from urllib.parse import urlparse, unquote

APP = Path(__file__).resolve().parent.parent              # .../bright photobooth/app
ROOT = APP.parent                                          # .../bright photobooth
FILTERS_DIR = Path(os.environ.get('BRIGHT_FILTERS_DIR', ROOT / 'bright-toon'))
XMAS_AR_DIR = Path(os.environ.get('BRIGHT_XMAS_AR_DIR', ROOT / 'xmas-ar'))
TEST_FILES = {  # name -> file, only these are served under /test/
    'single.jpg': FILTERS_DIR / 'test_input.jpg',
    'group.jpg': XMAS_AR_DIR / 'test_group.jpg',
}
PRINTS = Path(os.environ.get('BRIGHT_PRINTS_DIR', APP / 'server' / 'prints'))
PRINT_CMD = os.environ.get('PRINT_CMD', '').strip()
PAPER_START = int(os.environ.get('PAPER_START', 700))

# ---------------------------------------------------------------- filters: one warm worker process, killable
# The filters run in a child process that stays warm (imports + BRIGHT_ICONS ref loaded once). If a job takes
# longer than FILTER_TIMEOUT (e.g. the GrabCut placeholder matte stalls on a frame with nobody in it), the worker
# is killed and restarted, and the booth shows its "try again" screen instead of freezing.
import multiprocessing as mp

FILTER_TIMEOUT = float(os.environ.get('FILTER_TIMEOUT', 15))
_job = threading.Lock()   # one heavy CPU job at a time
_worker = None            # (process, parent_conn)
_filters_err = None
_filters_ok = False


def _worker_main(conn, filters_dir):
    try:
        sys.path.insert(0, filters_dir)
        import cv2, numpy as np
        import bright_toon as bt
        import filters as fx
        fx.ref()  # load the BRIGHT_ICONS reference now, not on the first guest
        conn.send(('ready', None))
    except BaseException as e:
        conn.send(('dead', f'{type(e).__name__}: {e}'))
        return
    tmp = Path(tempfile.gettempdir()) / 'bright_booth'
    tmp.mkdir(exist_ok=True)
    while True:
        style, blobs, bg = conn.recv()
        try:
            imgs = [cv2.imdecode(np.frombuffer(b, np.uint8), cv2.IMREAD_COLOR) for b in blobs[:1 if style == 'scene' else None]]
            if any(i is None for i in imgs):
                raise ValueError('bad image')
            if style == 'scene':  # blobs = [frame, mask], bg = (n, look)
                sys.path.insert(0, str(Path(__file__).resolve().parent))
                import scenes
                mask = cv2.imdecode(np.frombuffer(blobs[1], np.uint8), cv2.IMREAD_GRAYSCALE)
                n, look = bg
                res = scenes.scene(bt, imgs[0], mask, n, look)
            elif bg and style in ('toon', 'star', 'night'):
                sys.path.insert(0, str(Path(__file__).resolve().parent))
                import scenes  # person between the designed back + front layers
                res = scenes.render(bt, fx, style, imgs[0], bg)
            elif style == 'toon':
                out, tmp_in = str(tmp / 'toon_out.png'), str(tmp / 'toon_in.jpg')
                cv2.imwrite(tmp_in, imgs[0])
                bt.main(tmp_in, out)  # bright_toon.main writes the file itself
                res = cv2.imread(out, cv2.IMREAD_UNCHANGED)
            elif style == 'star':
                res = fx.f_star(imgs[0])
            elif style == 'night':
                res = fx.f_night(imgs[0])
            elif style == 'ufo_strip':
                res = fx.f_ufo_strip(imgs if len(imgs) == 4 else imgs[:1])
            else:
                raise ValueError('unknown style ' + str(style))
            conn.send(('ok', cv2.imencode('.png', res)[1].tobytes()))
        except BaseException as e:  # filters.py raises SystemExit('no face found')
            conn.send(('err', str(e) or type(e).__name__))


def _start_worker():
    global _worker, _filters_err, _filters_ok
    a, b = mp.Pipe()
    p = mp.Process(target=_worker_main, args=(b, str(FILTERS_DIR)), daemon=True)
    p.start()
    _worker = (p, a)
    if a.poll(60):
        kind, msg = a.recv()
        _filters_ok, _filters_err = kind == 'ready', msg
    else:
        _filters_ok, _filters_err = False, 'worker did not start'


def _kill_worker():
    global _worker
    if _worker:
        _worker[0].kill()
        _worker[0].join(5)
        _worker = None


def run_filter(style, images, bg=None):
    blobs = [base64.b64decode(u.split(',', 1)[-1]) for u in images]
    with _job:
        if _worker is None or not _worker[0].is_alive():
            _start_worker()
        if not _filters_ok:
            raise RuntimeError('filters not available: ' + str(_filters_err))
        p, conn = _worker
        conn.send((style, blobs, bg))
        if not conn.poll(FILTER_TIMEOUT):
            _kill_worker()
            threading.Thread(target=run_filter_warmup, daemon=True).start()  # respawn warm, off this request
            raise TimeoutError('filter timeout: no person found')
        kind, data = conn.recv()
    if kind != 'ok':
        raise RuntimeError(data)
    return data


# ---------------------------------------------------------------- mock printer
state = {'paper': PAPER_START, 'queue': 0, 'printed': 0, 'last': None, 'errors': 0}
_state_lock = threading.Lock()


def print_job(path, copies):
    try:
        if PRINT_CMD:
            subprocess.run(f'{PRINT_CMD} "{path}" {copies}', shell=True, check=True, timeout=120)
        else:
            time.sleep(2.5)  # mock: pretend the printer is busy
        with _state_lock:
            state['printed'] += copies
            state['paper'] = max(0, state['paper'] - copies)
    except Exception:
        traceback.print_exc()
        with _state_lock:
            state['errors'] += 1
    finally:
        with _state_lock:
            state['queue'] -= 1


def internet():
    try:
        socket.create_connection(('1.1.1.1', 53), timeout=1).close()
        return True
    except OSError:
        return False


# ---------------------------------------------------------------- http
class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **k):
        super().__init__(*a, directory=str(APP), **k)

    def log_message(self, fmt, *args):
        if '/api/' in self.path:
            sys.stderr.write('%s %s\n' % (self.log_date_time_string(), fmt % args))

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def translate_path(self, path):
        p = unquote(urlparse(path).path)
        if p.startswith('/xmas-ar/'):
            rel = p[len('/xmas-ar/'):]
            full = (XMAS_AR_DIR / rel).resolve()
            if XMAS_AR_DIR.resolve() in full.parents or full == XMAS_AR_DIR.resolve():
                return str(full)
            return str(APP / '__nope__')
        if p.startswith('/test/'):
            return str(TEST_FILES.get(p[len('/test/'):], APP / '__nope__'))
        if p.startswith('/server/') or p.startswith('/fonts/../'):
            return str(APP / '__nope__')
        return super().translate_path(path)

    def guess_type(self, path):
        if str(path).endswith('.mjs'):
            return 'text/javascript'
        if str(path).endswith('.otf'):
            return 'font/otf'
        if str(path).endswith('.wasm'):
            return 'application/wasm'
        return super().guess_type(path)

    def _json(self, obj, code=200):
        b = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(b)))
        self.end_headers()
        self.wfile.write(b)

    def _body(self):
        n = int(self.headers.get('Content-Length', 0))
        return json.loads(self.rfile.read(n) or b'{}')

    def do_GET(self):
        if self.path.startswith('/api/status'):
            with _state_lock:
                s = dict(state)
            s.update(printer='READY (MOCK)' if not PRINT_CMD else 'READY',
                     mock=not PRINT_CMD, filters='OK' if _filters_ok else ('ERROR' if _filters_err else 'LOADING'),
                     filters_error=_filters_err, busy=_job.locked(), internet=internet(),
                     xmas_ar=(XMAS_AR_DIR / 'index.html').exists())
            return self._json(s)
        return super().do_GET()

    def do_POST(self):
        try:
            if self.path.startswith('/api/filter'):
                d = self._body()
                t = time.time()
                if d.get('style') == 'scene':
                    png = run_filter('scene', [d['image'], d['mask']], (int(d.get('bg', 1)), d.get('look', 'ink')))
                else:
                    png = run_filter(d.get('style'), d.get('images') or [], d.get('bg'))
                sys.stderr.write('filter %s done in %.2fs\n' % (d.get('style'), time.time() - t))
                self.send_response(200)
                self.send_header('Content-Type', 'image/png')
                self.send_header('Content-Length', str(len(png)))
                self.end_headers()
                self.wfile.write(png)
                return
            if self.path.startswith('/api/print'):
                d = self._body()
                copies = max(1, min(5, int(d.get('copies', 1))))
                day = PRINTS / datetime.now().strftime('%Y-%m-%d')
                day.mkdir(parents=True, exist_ok=True)
                ext = 'jpg' if d['image'].startswith('data:image/jpeg') else 'png'
                path = day / f"{datetime.now().strftime('%H%M%S')}_{d.get('style', 'x')}_{d.get('layout', 'single')}.{ext}"
                path.write_bytes(base64.b64decode(d['image'].split(',', 1)[-1]))
                with _state_lock:
                    state['queue'] += 1
                    state['last'] = str(path)
                threading.Thread(target=print_job, args=(str(path), copies), daemon=True).start()
                return self._json({'ok': True, 'file': path.name, 'copies': copies})
            if self.path.startswith('/api/paper'):
                d = self._body()
                with _state_lock:
                    state['paper'] = int(d.get('count', PAPER_START))
                return self._json({'ok': True, 'paper': state['paper']})
            self._json({'error': 'not found'}, 404)
        except (Exception, SystemExit) as e:  # filters.py raises SystemExit('no face found')
            traceback.print_exc()
            self._json({'error': str(e) or type(e).__name__}, 422)


def run_filter_warmup():
    with _job:
        if _worker is None:
            _start_worker()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--host', default='0.0.0.0')
    ap.add_argument('--port', type=int, default=8787)
    ap.add_argument('--cert'), ap.add_argument('--key')
    a = ap.parse_args()
    PRINTS.mkdir(parents=True, exist_ok=True)
    threading.Thread(target=lambda: run_filter_warmup(), daemon=True).start()  # start the warm worker
    srv = ThreadingHTTPServer((a.host, a.port), Handler)
    scheme = 'http'
    if a.cert:
        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        ctx.load_cert_chain(a.cert, a.key)
        srv.socket = ctx.wrap_socket(srv.socket, server_side=True)
        scheme = 'https'
    print(f'Bright photobooth on {scheme}://localhost:{a.port}/  (filters: {FILTERS_DIR})', flush=True)
    srv.serve_forever()


if __name__ == '__main__':
    main()
