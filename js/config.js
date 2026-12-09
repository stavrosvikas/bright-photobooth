// Booth settings. Operator-panel changes (copies, source, guides) are kept in localStorage on top of these.
export default {
  // '' = same server that serves this page (booth_server.py). Set e.g. 'http://192.168.1.20:8787' if split.
  server: '',

  // The menu. (The other filters — ΑΣΠΡΟΜΑΥΡΗ, 4 ΠΟΖΕΣ, BRIGHT TOON, ΓΙΝΕ ΑΣΤΕΡΙ, UFO ΛΩΡΙΔΑ,
  // ΝΥΧΤΕΡΙΝΟ — still work in the server; put a line from `moreStyles` back here to show one again.)
  styles: [
    { id: 'classic', label: 'ΚΛΑΣΙΚΗ',         tag: '4 ΠΟΖΕΣ · 4 ΦΩΤΟ',  shots: 4, kind: 'photo' },
    { id: 'scenes',  label: 'BRIGHT UNIVERSE', tag: '4 ΠΟΖΕΣ · 4 ΦΩΤΟ',  shots: 4, kind: 'scenes' },
    { id: 'xmas',    label: 'XMAS',            tag: '4 ΠΟΖΕΣ · 4 ΦΩΤΟ',  shots: 4, kind: 'ar' },
    { id: 'astro',   label: 'ΑΣΤΡΟΝΑΥΤΗΣ',     tag: '4 ΠΟΖΕΣ · 4 ΦΩΤΟ',  shots: 4, kind: 'ar', ar: 'ar/astro.html', frames: 2 },
  ],
  moreStyles: [
    { id: 'bw',      label: 'ΑΣΠΡΟ\u00adΜΑΥΡΗ', tag: '10×15',            shots: 1, kind: 'photo', bw: true },
    { id: 'poses4',  label: '4 ΠΟΖΕΣ',     tag: 'ΛΩΡΙΔΕΣ',          shots: 4, kind: 'strip' },
    { id: 'toon',    label: 'BRIGHT TOON', tag: 'ILLUSTRATION',     shots: 1, kind: 'filter', filter: 'toon' },
    { id: 'star',    label: 'ΓΙΝΕ ΑΣΤΕΡΙ', tag: 'ILLUSTRATION',     shots: 1, kind: 'filter', filter: 'star' },
    { id: 'ufo',     label: 'UFO ΛΩΡΙΔΑ',  tag: 'ΛΩΡΙΔΕΣ · 4 ΠΟΖΕΣ', shots: 4, kind: 'filter-strip', filter: 'ufo_strip' },
    { id: 'night',   label: 'ΝΥΧΤΕΡΙΝΟ',   tag: 'ILLUSTRATION',     shots: 1, kind: 'filter', filter: 'night' },
  ],

  // BRIGHT UNIVERSE: the designed backgrounds from templates/bright_photobooth_backgrounds.ai
  // (assets/templates/bgN_back.png + bgN_front.png). Live: the people (1, 2, 3…) are cut out on the tablet and shown
  // BETWEEN the back and the front layer, one scene per pose; what they see is what prints (4 x 10x15).
  // lift = how much higher the people sit than in the camera (share of the height), so the front clouds
  // cover the body and not the face; only as much as the front fully covers at the bottom.
  scenes: [
    { bg: 1, lift: 0 },
    { bg: 2, lift: 0 },
    { bg: 3, lift: 0 },
    { bg: 4, lift: 0 },
  ],
  sceneIdleCycleMs: 3500,  // on the start screen the scenes take turns so people see what they get
  segmenter: 'vendor/mp/',

  // Every style works the same: 4 stills (3-2-1 before each), then the 4 on screen -> ΤΥΠΩΣΕ (4 x 10x15) or ΞΑΝΑ.
  photos: 4,
  // ΤΥΠΩΜΑΤΑ − N + on the preview: 4 photos -> which / how many print (1..4); single or strip -> copies (1..maxPrints)
  printsDefault: 1,
  maxPrints: 4,

  // Small Bright branding on every print (and on the preview): logo, the wish of the 2026 card, the date.
  // single 10x15: logo bottom left, wish + date bottom right · strip: the empty end zone of each strip.
  branding: {
    enabled: true,
    logo: 'assets/brand/logo_tbc_white.svg',
    wish: ['Cheers to a', 'BRIGHTER NEW YEAR'],   // [light part, bold part], drawn on one line
    date: true,
  },
  // BRIGHT UNIVERSE ink runs in the browser (OpenCV.js worker). 1 = full 1800x1200 (slow on a small Android),
  // .67 / .5 = faster, upscaled + re-thresholded. ?inkscale=.5 in the URL overrides it for tests.
  inkScale: .5,
  inkLook: 'photo',   // 'photo' = strong B&W photo + ink lines (user 9/12) · 'ink' = full ink with black fills

  countdown: 3,            // seconds before a single shot
  poseCountdown: 3,        // seconds before each of the 4 poses
  betweenPoses: 1100,      // ms pause after a pose (flash + "next")
  previewTimeout: 60,      // s on the preview with no touch -> back to start
  printScreenMs: 9000,     // how long "ΤΥΠΩΝΕΤΑΙ!" stays
  jpegQuality: 0.95,

  // Print geometry (300 dpi, 10x15 landscape). Branding is added by Spiros: nothing is drawn in these zones.
  print: {
    w: 1800, h: 1200,
    singleBrandZone: 0,    // px kept empty at the bottom of the 10x15 single (0 = full bleed, branding overlaid)
    strip: { fw: 900, fh: 600, pad: 24, brand: 160 }, // same geometry as filters.py f_ufo_strip -> 948 x 2680
  },

  camera: { width: 1920, height: 1080 },
  testImage: '/test/single.jpg',      // used when there is no camera (or source = TEST in the operator panel)
  xmasAr: 'xmas-ar/index.html',
  xmasArTestImage: '/test/group.jpg',
};
