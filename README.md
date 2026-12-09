# Bright Collective XMAS photobooth

Web app for the XMAS party booth: Android kiosk tablet (camera + printer) in the browser, talking to a small
local Python server that runs the Bright illustration filters on CPU and keeps the print queue.

Flow (same as Spiros's prototype): **start / viewfinder** with style picker and ΤΡΑΒΑ → **3‑2‑1**
(«ΚΟΙΤΑ ΤΗΝ ΚΑΜΕΡΑ ΠΑΝΩ ΑΠΟ ΤΗΝ ΟΘΟΝΗ», 4 poses show ΠΟΖΑ n/4) → **ΓΙΝΕΤΑΙ ΜΑΓΕΙΑ…** (filters only) →
**preview** ΞΑΝΑ / ΤΥΠΩΣΕ → **ΤΥΠΩΝΕΤΑΙ!** → back to start. Hidden **operator panel**.

| Style | Shots | Made by | Print |
|---|---|---|---|
| ΚΛΑΣΙΚΗ | 1 | browser | 10x15 single |
| ΑΣΠΡΟΜΑΥΡΗ | 1 | browser | 10x15 single |
| 4 ΠΟΖΕΣ | 4 | browser | strip sheet (2 strips) |
| BRIGHT TOON | 1 | server `bright_toon.py` | 10x15 single |
| ΓΙΝΕ ΑΣΤΕΡΙ | 1 | server `filters.py star` | 10x15 single |
| UFO ΛΩΡΙΔΑ | 4 | server `filters.py ufo_strip` | strip sheet (2 strips) |
| ΝΥΧΤΕΡΙΝΟ | 1 | server `filters.py night` | 10x15 single |
| XMAS AR | 1 | browser, live 3D (`../xmas-ar`, embedded as is) | 10x15 single |

## Flow (all styles)

Menu: **ΚΛΑΣΙΚΗ**, **BRIGHT UNIVERSE**, **XMAS** (`styles` in `js/config.js`; the other filters are in `moreStyles`).
Pick a style (live camera preview) → ΤΡΑΒΑ → 4 stills, 3-2-1 before each → the 4 on screen → ΤΥΠΩΣΕ (4 × 10x15) or ΞΑΝΑ.
The camera is always the real one; the test photo only with `?test=1` or the operator panel, never saved.
If there is no camera the screen says so and retries every 3 s.

## BRIGHT UNIVERSE (designed backgrounds, live)

`assets/templates/bg1..4_back.png` + `bg1..4_front.png` are exported from
`../templates/bright_photobooth_backgrounds.ai` (layer **BACKGROUND** = back, layer **front** = front, GUIDES hidden).
In the style **BRIGHT UNIVERSE** the tablet cuts out everyone in the frame (1, 2, 3… people) with the MediaPipe selfie
segmenter (`vendor/mp/`, CPU/WASM, offline) and shows them live **between** back and front. 4 poses, one scene each
(3-2-1 per pose); on the start screen the scenes take turns. What they see is what prints: the server
(`server/scenes.py` `scene()`) only redraws the people in the ink look at full size and keeps them in place.
All 4 photos always print, each as its own 10x15. Order / lift per scene: `scenes` in `js/config.js`.
After editing the .ai, re-export both layers per artboard at 1800x1200 with the same file names.
The other filter styles (TOON, ΓΙΝΕ ΑΣΤΕΡΙ, ΝΥΧΤΕΡΙΝΟ, UFO) keep their own look.
`vendor/mp/selfie_segmenter.tflite` is Google's MediaPipe model (Apache 2.0); the bundle + wasm are the same files as xmas-ar/mp.

## Run (local)

Needs Python 3 with `opencv-python`, `numpy`, `Pillow` (already used by the filters). No other packages.

```
python server/booth_server.py --port 8787
```

Open `http://localhost:8787/`. No camera? It falls back to a test photo automatically; force it with
`http://localhost:8787/?test=1` or the operator panel (ΠΗΓΗ). Keyboard: Space/Enter = ΤΡΑΒΑ, O = operator.

Folder layout it expects (all siblings in `bright photobooth/`):

```
app/          this repo
bright-toon/  bright_toon.py + filters.py (override: BRIGHT_FILTERS_DIR)
xmas-ar/      live 3D AR page, served at /xmas-ar/ (override: BRIGHT_XMAS_AR_DIR)
```

The filters read the `BRIGHT_ICONS ref.psd` path set inside `bright_toon.py` — that file must exist on the server.

## Fonts (licence!)

`fonts/` is in `.gitignore`. The files used during design are **unlicensed ABC trial** copies
(`ABCGintoGRKNord-{Medium,Bold,Black}-Trial.otf`, `ABCDiatypeGreekMono-{Regular,Medium,Bold}-Trial.otf`).
**Before the party, drop the licensed files into `app/fonts/`** and update the `@font-face` file names at the top of
`css/booth.css` if they differ. Without fonts the app still works with system fallbacks.

## Operator panel

Open with **5 quick taps on the BRIGHT logo** (top left) or key **O**. Shows printer (MOCK), paper left, queue,
printed since start, internet, filter server, camera resolution, XMAS AR. Buttons: TEST PRINT, ΑΝΤΙΤΥΠΑ (1‑3),
ΧΑΡΤΙ: ΓΕΜΙΣΜΑ (reset to 700), ΠΗΓΗ (camera / test image), ΟΔΗΓΟΙ BRANDING (shows Spiros's branding zones on the
preview), RELOAD, ΚΛΕΙΣΙΜΟ. Settings are kept in the browser's localStorage.

## Printing (Spiros)

Every print is saved by the server as a finished JPEG in `server/prints/<date>/HHMMSS_<style>_<layout>.jpg`:

* **single** — 1800x1200 (10x15 @ 300 dpi, landscape), photo full bleed. Branding is **not** drawn: Spiros overlays it.
  To keep an empty band at the bottom instead, set `print.singleBrandZone` (px) in `js/config.js`.
* **strip** — 1800x1200 sheet with two identical 4‑photo strips, rotated so the photos' tops point left; the right end
  of each strip (≈ 260 px) is left **black and empty** for Spiros's branding. The printer cuts it into two 5x15 strips.

Printing is a **mock** (2.5 s delay, counters only) unless `PRINT_CMD` is set; then the server runs
`PRINT_CMD "<file>" <copies>` for each job, e.g. `set PRINT_CMD=python C:\booth\send_to_printer.py`.
Other env: `PAPER_START` (700), `BRIGHT_PRINTS_DIR`, `FILTER_TIMEOUT` (15 s).

## Server API

| | |
|---|---|
| `GET /api/status` | printer, paper, queue, printed, internet, filters, busy, xmas_ar |
| `POST /api/filter` | `{"style":"toon|star|ufo_strip|night","images":[dataURL…]}` → PNG (1800x1200, or 948x2680 strip) |
| `POST /api/print` | `{"image":dataURL,"copies":n,"style":"…","layout":"single|strip"}` |
| `POST /api/paper` | `{"count":700}` |

Filters run one at a time in a warm worker process. If a job passes `FILTER_TIMEOUT` (the GrabCut placeholder matte
can stall on a frame with nobody in it) the worker is killed and restarted, and the guest sees «ΔΕΝ ΣΕ ΒΡΗΚΑΜΕ!» with
ΞΑΝΑ / ΚΛΑΣΙΚΗ. Timing on the dev PC: toon / star / night ≈ 1–2 s, UFO strip ≈ 4 s.

**Matting:** `bright_toon.segment()` is GrabCut for now. The target is RVM
(`Luben streetball 1vs1/booth-fx/rvm_mobilenetv3_fp32.onnx`), which needs `onnxruntime` on the server (not installed yet).

## Deploy on the Android kiosk

1. Run the server on the booth PC/server (`--host 0.0.0.0`, default). Allow port 8787 in the firewall.
2. The tablet opens `http://<server-ip>:8787/` full screen (kiosk browser / Chrome "Add to home screen").
3. **Camera needs a secure origin.** `localhost` is fine, a LAN IP over http is not. Pick one:
   * run the server with a certificate: `python server/booth_server.py --cert cert.pem --key key.pem` and open `https://…`
     (self‑signed: accept it once on the tablet), or
   * Chrome flag `chrome://flags/#unsafely-treat-insecure-origin-as-secure` → add `http://<server-ip>:8787`, or
   * load the page in Spiros's kiosk WebView with camera permission granted.
4. Landscape 1920x1080 is the design size; any other screen is scaled to fit (letterboxed).
5. XMAS AR runs MediaPipe + three.js **on the tablet** (CPU); it takes the camera over while selected.

`js/config.js` holds styles, countdown times, timeouts and print geometry. `?demo=preview&style=<id>` /
`?demo=count` / `?screen=wait|printing|error|op` / `&noanim=1` open single screens for review screenshots.

## Brand assets

`assets/brand/` — logo (asterisk + BRIGHT) and mark, exported from *The-Bright-Collective-brand-manual-2024.ai*.
`assets/ill/` — star man, UFO, clouds, sparkles etc. from *BRIGHT_illustrations_scene_layers.ai*. Colours: black /
white only (brand manual primaries).
