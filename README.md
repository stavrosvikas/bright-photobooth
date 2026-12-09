# The Bright Collective — XMAS photobooth

Web app for The Bright Collective XMAS party booth. **The booth is a small, low-power Android device (camera +
printer) with no PC or server**, so everything runs in the browser on the device: camera, cut-out, filters, AR.

**Test it on a phone:** https://stavrosvikas.github.io/bright-photobooth/ (GitHub Pages, `gh-pages` branch).
Refresh to get the latest build. Without a printer, ΤΥΠΩΣΕ saves the 4 photos to the device instead.

## Flow (every style)

Pick a style (live camera preview) → **ΤΡΑΒΑ** → 4 stills, **3-2-1** before each («ΚΟΙΤΑ ΤΗΝ ΚΑΜΕΡΑ ΠΑΝΩ ΑΠΟ ΤΗΝ
ΟΘΟΝΗ», ΠΟΖΑ n/4) → the 4 on screen → **ΤΥΠΩΣΕ** (4 separate 10x15) or **ΞΑΝΑ**. Hidden operator panel.
If there is no camera the screen says so and retries every 3 s.

| Style | What it does | Files |
|---|---|---|
| ΚΛΑΣΙΚΗ | plain photo | `js/print.js` |
| BRIGHT UNIVERSE | people cut out live and placed between the designed back/front layers; each still is redrawn as a strong B&W photo with ink lines on top | `js/scene.js`, `js/ink-worker.js`, `assets/templates/` |
| XMAS | live 3D AR (hats etc.), three.js + MediaPipe | `xmas-ar/` (sibling folder, embedded in an iframe) |
| ΑΣΤΡΟΝΑΥΤΗΣ | face inside a realistic astronaut helmet (black suit, Bright mark instead of the X), 2 frames alternating per pose | `ar/astro.html`, `assets/astro/` |

Styles, countdowns, timeouts and print geometry: `js/config.js` (`styles`; older filter styles are in `moreStyles`).

## BRIGHT UNIVERSE

* **Backgrounds:** `assets/templates/bg1..4_back.png` + `bg1..4_front.png`, exported from
  `../templates/bright_photobooth_backgrounds.ai` (layer BACKGROUND = back, layer front = front, GUIDES hidden),
  1800x1200, same file names. One scene per pose.
* **Cut-out:** MediaPipe selfie segmenter (`vendor/mp/`, WASM, offline), any number of people.
* **Look (`inkLook` in `js/config.js`):**
  * `'photo'` (default, chosen 9/12): strong B&W photo + black ink lines + white sticker halo. Exposure is measured
    on the **faces** (skin, or the top of the cut-out), so dark clothes don't burn a lit face.
  * `'ink'`: the full ink look with black fills (1:1 port of `server/scenes.py` + `bright_toon.ink`). It can swallow
    faces in strong light and is much slower.
* **Engine:** OpenCV.js 4.10 (`vendor/opencv.js`, Apache 2.0) in a Web Worker, started at capture time while the guest
  poses for the next shot. `inkScale` (.5) = work at half size, upscale at the end; `?inkscale=1` overrides it for tests.
  The 4-photo screen shows `INK x.xs/ΦΩΤΟ` (average time per photo) while we tune for the booth device.
* Timing: ~0.8–1.7 s/photo on the dev PC; the old full ink was 9.3 s/photo on a phone.

## ΑΣΤΡΟΝΑΥΤΗΣ

`ar/astro.html` is a 2D canvas page (1800x1200, mirrored selfie view) using MediaPipe FaceLandmarker
(`vendor/mp/face_landmarker.task`). The face is drawn in colour, slightly desaturated
(`FACE_FILTER = 'contrast(1.06) saturate(.72)'`), with glass effects in the visor.
* `helmet.png`: generated (GPT image → Nano Banana 3 edit for the black suit), Bright `mark_outline_white` on the chest.
  Sources in `assets/astro/src/` (gitignored).
* `frame1/2_back.png` + `frame1/2_front.png`: the two artboards of `templates/astronaytis.ai` (clouds, characters, stars).
* `sparkle_01..09.png`: from `BRIGHT_illustrations_scene_layers.ai`.
* The app calls `__setFrame(i)` per pose and `__unlockFrame()` at the end (AR iframe contract below).

## AR iframe contract

An AR page has a canvas in `#wrap` and sets `window.__ready`. The app hides `#ui, #status, #shot` and grabs the
canvases for the stills. Optional: `__setFrame(i, lock)` / `__unlockFrame()` to pick a frame per pose.

## Run locally (development)

Any static server works. The Python server is only for development (it saves prints and serves `/xmas-ar/`):

```
python server/booth_server.py --port 8787
```

Open `http://localhost:8787/`. `?test=1&img=/assets/<file>.jpg` uses a test photo instead of the camera;
`&noanim=1`, `?demo=preview&style=<id>`, `?screen=wait|printing|error|op` open single screens for review.
Keyboard: Space/Enter = ΤΡΑΒΑ, O = operator panel.

Folder layout (siblings in `bright photobooth/`):

```
app/          this repo
xmas-ar/      live 3D AR page (served at /xmas-ar/ locally; copied into the Pages site)
bright-toon/  bright_toon.py + filters.py (original Python filters, reference for the JS port)
templates/    .ai sources for backgrounds and the astronaut frames
```

## GitHub

* Repo: https://github.com/stavrosvikas/bright-photobooth (public). `main` = this folder.
  Gitignored: `fonts/`, `server/prints/`, `assets/astro/src/`.
* Pages: `gh-pages` = `git archive` of main without `server/`, plus `xmas-ar/` and the trial fonts (test site only).
  JS module URLs carry `?v=<build>` so phones don't keep an old build: bump it in `index.html`, `js/app.js`,
  `js/print.js`, `js/scene.js` on every release.
* Collaborator: prakasrel777 (Σπύρος), write.

## Fonts (licence!)

`fonts/` is gitignored on main. The files are **unlicensed ABC trial** copies
(`ABCGintoGRKNord-{Medium,Bold,Black}-Trial.otf`, `ABCDiatypeGreekMono-{Regular,Medium,Bold}-Trial.otf`).
**Before the party, put the licensed files in `app/fonts/`** and update the `@font-face` names at the top of
`css/booth.css` if they differ. Without fonts the app still works with system fallbacks.

## Printing — OPEN

The prints are 1800x1200 JPEGs (10x15 @ 300 dpi, landscape, full bleed, no branding drawn: Σπύρος overlays it).
**How the Android sends them to the printer is not solved yet** (no server on the booth). Today:
* with the dev server: `POST /api/print` saves to `server/prints/<date>/HHMMSS_<style>_<layout>.jpg`
  (mock print unless `PRINT_CMD` is set);
* without a server (phone / Pages): the photos are downloaded and the toast says «ΧΩΡΙΣ ΕΚΤΥΠΩΤΗ — ΟΙ ΦΩΤΟ ΑΠΟΘΗΚΕΥΤΗΚΑΝ».

## Camera

Needs a secure origin (https or localhost); GitHub Pages is https. Front camera (`facingMode: 'user'`); where Chrome
Android allows it, the app asks for −0.7 EV exposure (`camera.exposureEV` in `js/config.js`) so bright faces don't burn.

## Open points

* Printing from the Android (above).
* Real timing on the booth device for BRIGHT UNIVERSE and for the XMAS three.js AR.
* Portrait phone layout: the UI is designed for a landscape 1920x1080 tablet and looks tiny on a portrait phone.

## Operator panel

**5 quick taps on the logo** (top left) or key **O**. Printer, paper left, queue, printed, internet, camera
resolution. Buttons: TEST PRINT, ΑΝΤΙΤΥΠΑ (1-3), ΧΑΡΤΙ: ΓΕΜΙΣΜΑ (700), ΠΗΓΗ (camera / test image), ΟΔΗΓΟΙ BRANDING,
RELOAD, ΚΛΕΙΣΙΜΟ. Settings are kept in localStorage.

## Brand assets

`assets/brand/` — from *The-Bright-Collective-brand-manual-2024.ai*: `logo_tbc_white.svg` (**THE BRIGHT COLLECTIVE**,
the logo used in the app header), `mark_outline_white.svg` / `mark_filled_black.svg` (the mark alone).
`logo_bright_white.svg` (short BRIGHT lockup) is kept but not used. `assets/ill/` — illustrations from
*BRIGHT_illustrations_scene_layers.ai*. Colours: black / white only (brand manual primaries).
