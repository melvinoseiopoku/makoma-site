/* ============================================================
   M'AKOMA — scroll-driven 3D hero (turntable)
   Loads the pilot bracelet from CAD (bracelet_pilot.glb): the slim hub, eight beads and
   the cord exactly as it is knotted. The camera faces the symbols and the whole piece
   turns, so every bead comes round to you. Matte black and warm gold; a lit bead glows
   from inside its dome, like the real ones.
   Falls back to the static render on mobile / no-WebGL / reduced-motion.
   ============================================================ */
/* DEFERRED HERO
   These were static imports, so three.js and its addons were fetched and evaluated on every
   load -- including phones, which then spent seconds building a scene nobody had asked to
   see. They are bound lazily by loadDeps() now, which init() awaits. Nothing at module scope
   touches them, so the other ~2,400 lines below are unchanged. */
let THREE, GLTFLoader, DRACOLoader, RoomEnvironment,
    EffectComposer, RenderPass, UnrealBloomPass, OutputPass, createVitrineFX;

let depsPromise = null;
function loadDeps() {
  return depsPromise || (depsPromise = Promise.all([
    import("three"),
    import("three/addons/loaders/GLTFLoader.js"),
    import("three/addons/loaders/DRACOLoader.js"),
    import("three/addons/environments/RoomEnvironment.js"),
    import("three/addons/postprocessing/EffectComposer.js"),
    import("three/addons/postprocessing/RenderPass.js"),
    import("three/addons/postprocessing/UnrealBloomPass.js"),
    import("three/addons/postprocessing/OutputPass.js"),
    import("./vitrinefx.js?v=pilot-20261224"),
  ]).then(([t, gl, dr, re, ec, rp, ub, op, vfx]) => {
    THREE = t;
    GLTFLoader = gl.GLTFLoader; DRACOLoader = dr.DRACOLoader;
    RoomEnvironment = re.RoomEnvironment; EffectComposer = ec.EffectComposer;
    RenderPass = rp.RenderPass; UnrealBloomPass = ub.UnrealBloomPass;
    OutputPass = op.OutputPass; createVitrineFX = vfx.createVitrineFX;
  }));
}

const $ = (s) => document.querySelector(s);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (a, b, x) => { if (a === b) return x < a ? 0 : 1; const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;
// the designer is hidden from screen readers only while it is shut
const showDesigner = (on) => {
  const c = $("#customize"); if (!c) return;
  c.classList.toggle("is-open", on); c.setAttribute("aria-hidden", on ? "false" : "true");
};
const DEG = Math.PI / 180, TAU = Math.PI * 2;
// Two layouts, split on the same line as the stylesheet: WIDE puts the words and controls beside the
// piece, tall puts them above and below it.
const WIDE = window.matchMedia("(min-width:560px) and (min-aspect-ratio:5/4)");

const CAM_AZ = 0, CAM_EL = 15;      // low camera that faces the radial symbols
const SPIN_TURNS = 1;               // full revolutions across the scroll (8 beads → 1 is plenty)
const SPIN_PHASE = 280.6 * DEG;    // start rotation: the Akoma (heart) bead faces front at p=0

// [0..OBJECT_FRAC] = THE OBJECT. Before a single word of tech, the finished bracelet simply
// turns, with one bead opening as it comes round. It is jewellery first. Beyond OBJECT_FRAC the
// scroll belongs to the BOX SEGMENT: the designer is a PLACE on the page — crossing the boundary
// plays the fold on its own clock, and everything below the hero is reached by simply scrolling
// on through. (The old threading timeline stays dormant behind the pinned rawP.)
const OBJECT_FRAC = 0.32;
// (The phone-in-the-noise story that once owned the next 20% of the scroll is deleted, and the
// threading timeline it fed into is dormant — the box segment owns everything past the object.)

// ---- GATHER phase: after the hero settles, more scroll fades the text and brings in 5 clones of the
//      bracelet around the centre one — all in the SAME scene (no viewports). ----
const HERO_FRAC = 0.87;            // the hero anim (threading→settle) runs from 0 to here; a TINY scroll past it triggers the drop
const GATHER_END = 1.0;            // the short remaining scroll (HERO_FRAC→1) is the interactive dwell — not a scrubbed gather anymore
// ---- the GRAVITY DROP: the instant you scroll past "Five people. One quiet channel." the "table" under the bracelet
//      is pulled, it free-falls into the how-it-works section and lands with a firm, WEIGHTY thud + one small rebound.
//      Beads + hub rebound slightly out of sync; the loose clasp thread whips down and slaps. (feel: weighty & subtle) ----
const DROP_FALL = 0.48;            // fraction of the DROP that is free fall — the rest is the bounce + settle (a smooth, watchable fall)
const DROP_DIST = 2.7;             // how far the bracelet falls (× modelR) — hero "table" down to the how-it-works one
const DROP_BOUNCE = 0.11;          // height of the single rebound (× modelR) — one small weighty hop, then rest
const DROP_CAMLAG = 0.5;           // the camera reaches the landing framing by this drop fraction (lags the fall so it reads)
const DROP_IMPACT = 0.14;          // per-element rebound amplitude at impact (× modelR); beads/hub/thread jiggle out of sync
const DROP_WHIP = 0.42;            // clasp-thread whip amplitude at the free end (× modelR) — the rope BENDS + curls on impact
const DROP_LASH = 0.34;            // clasp-thread SIDEWAYS lash amplitude at the free end (× modelR) — the tail also whips laterally
const DROP_TRIGGER = 0.02;         // a TINY scroll past "Five people" (this much gather) flips the drop TARGET (down = fall, back = rise)
const DROP_TIME = 1.2;             // the forward drop (hold → fall → bounce) eases in over this long, on the idle clock
const DROP_REV = 0.6;              // reverse-scroll rewinds the drop over this long — the bracelet rises back up (no still-frame jump)
const DROP_HOLD_F = 0.3;           // the first 30% of the drop HOLDS the bracelet up (still showing "Five people") before it falls
const GATHER_N = 6;
const GATHER_SCALE = 0.45;         // each bracelet shrinks to this in the cluster
const GATHER_DIST = 6.1;           // camera pull-back at full gather (× modelR) — pulled back to clear room for the guide text
const GATHER_DROP = 0.12;          // shift the cluster DOWN by this fraction of the half-viewport, so the header clears its top
const GATHER_RING = 1.25;          // radius of the ring of 5 bracelets around the centre "You" bracelet (× modelR)
const GATHER_VSTRETCH = 1.22;      // portrait only: stretch the ring vertically into a gentle tall ellipse so a tall phone's height is used (beads stay big, sides don't clip more)
// ---- YOU-centric stage: the "You" bracelet is the big, central interaction target; the other five wait in the
//      background (small + dim) and only the RECEIVER steps forward, glowing + vibrating, when you reach them. ----
const GATHER_YOU_SCALE = 0.86;     // the big central YOU bracelet (× modelR, applied to the clone)
const GATHER_BG_SCALE = 0.3;       // the backgrounded others: small
const GATHER_BG_DIM = 0.16;        // their lit beads are dimmed right down while backgrounded
const GATHER_BG_RING = 1.15;       // radius of the faint background cluster tucked behind YOU (× modelR)
const GATHER_BG_FWD = 2.6;         // how far the background sits BEHIND YOU (× modelR, pushed from the camera → small + dim)
const GATHER_RECV_SCALE = 0.86;    // a called bracelet grows to EXACTLY YOU's size — the two meet as equals (== GATHER_YOU_SCALE)
const GATHER_RECV_LIFT = 0;        // (disabled) a warm emissive self-glow on receiver beads over-tinted them brown/washed — DAD's beads already match YOU under the scene lights, so no fake glow.
const GATHER_RECV_UP = 1.12;       // PORTRAIT/mobile: the receiver settles directly above/below YOU (× modelR)
// DESKTOP/landscape: the receiver settles AROUND YOU on a wide ring (out to the sides), not just top/bottom.
const GATHER_RECV_V = 1.12;        // ring vertical radius (× modelR)
const GATHER_RECV_H = 1.9;         // ring horizontal radius (× modelR) — wider, so receivers come in from the sides
const GATHER_RECV_FWD = 0.0;       // same depth as YOU — an equal beside you, not looming in front
const GATHER_RECV_GAPFILL = 0.86;  // camera looks toward the mid-point of the pair (× RECV_UP) so YOU + receiver are balanced
const PRESENCE_IN = 0.5, PRESENCE_HOLD = 1.6, PRESENCE_OUT = 0.95;   // receiver: rise → hold (glow/buzz) → recede (seconds)
const GATHER_COLX = 0.66;          // half horizontal gap between the two columns (× modelR)
const GATHER_ROWY = 0.72;          // vertical spacing between the three rows (× modelR)
const GATHER_TILT = -18 * DEG;     // the BOTTOM row pitches up by this (about screen-horizontal) so its beads angle up, not down
const GATHER_FLOAT = 0.022;        // very gentle float amplitude (× modelR) — barely-there drift
const GATHER_SIDE = 3.0;           // off-screen start for the side slide-in (× modelR)
const GATHER_FSPEED = [0.24, 0.31, 0.21, 0.34, 0.27, 0.19];   // vertical-drift speed per bracelet (slow, unsynchronised)
const GATHER_FPHASE = [0.0, 1.7, 3.2, 0.8, 4.5, 2.3];         // vertical-drift phase
const GATHER_FSPEED2 = [0.19, 0.27, 0.33, 0.22, 0.29, 0.25];  // horizontal-drift speed (diff freq → drifts every direction)
const GATHER_FPHASE2 = [2.1, 0.4, 3.9, 1.5, 2.8, 0.9];        // horizontal-drift phase
const GATHER_HUE = [0x48C9CB, 0xE0A52A, 0xB77AF4, 0xF0922C, 0x63CE88, 0x5C9CEB];   // tap-glow colour per person
// The six beads that light, counted from the hub's USB end as on the real bracelet (6 and 7 are plain).
const GATHER_NODE = [4, 0, 1, 2, 3, 5];   // bead node that represents each person (You·Mom·Dad·Priscilla·Sylvester·Phoebe); the heart is yours
const PERSON_OF_NODE = {};   // reverse of GATHER_NODE: bead node → the person it stands for, so a tap on a SPECIFIC bead reaches THAT person (not just the front one)
GATHER_NODE.forEach((n, p) => { PERSON_OF_NODE[n] = p; });
const GATHER_NAME = ["You", "Mom", "Dad", "Priscilla", "Sylvester", "Phoebe"];   // the name pinned under each bracelet
const GATHER_SHAKE = 0.025;        // vibrate amplitude of the REACHED BEAD when pinged (× modelR, bracelet-local); decays over ~0.42s
const ECHO_HOLD = 340;             // ms press-and-hold on a bracelet to start an ECHO (a quick tap stays a Pulse) — shortened so finger drift is less likely to cancel it
const ECHO_DUR = 1.9;              // seconds the Echo waveform streams from the pressed bead to the receiving bead
const GATHER_NOTE = [392.00, 440.00, 523.25, 587.33, 659.25, 783.99];   // each person's Echo pitch (G-pentatonic), like the carousel charm notes

const section = $("#hero");
const canvas = $("#heroCanvas");
const poster = $("#heroPoster");
const loaderEl = $("#heroLoader");
const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
let frameDt = 0.016;   // real per-frame seconds, set by the render loop (and the test hooks)
// SHIPPED SIMPLE (2026-08-14, Melvin's call): the multi-shot cinematic intro and the
// 6-beads strike beat are OFF — the hero opens straight on the turning piece. The
// machinery stays for the next iteration round; flip these to bring either back.
const INTRO_ENABLED = false;
const SEQ_BEAT_ENABLED = false;

function webglOK() {
  try { const c = document.createElement("canvas"); return !!(window.WebGLRenderingContext && (c.getContext("webgl2") || c.getContext("webgl"))); }
  catch (e) { return false; }
}
const coarse = window.matchMedia("(pointer: coarse)").matches;   // phone / touch — kept to TRIM cost on mobile, NOT to disable
const conn = navigator.connection || navigator.webkitConnection || {};
const slowNet = conn.saveData === true || /(^|-)2g$/.test(conn.effectiveType || "");
// On / the hero sits BEHIND a full-screen landing (video + Preorder/Support). The visitor spends
// seconds there, so the scene is built then — after the page's own load, when the main thread is
// idle — instead of on the first scroll, and no still is shown in the meantime (2026-09-23).
const behindLanding = !!(section && section.classList.contains("hero3d--behind-landing"));
function afterPageSettles(fn) {
  let fired = false;
  const go = () => { if (fired) return; fired = true; (window.requestIdleCallback || ((f) => setTimeout(f, 300)))(fn, { timeout: 1500 }); };
  if (document.readyState === "complete") go();
  else { window.addEventListener("load", go, { once: true }); setTimeout(go, 2500); }   // one stalled image must not hold the 3D back (review)
}

// /customize is a page of its own (customize.html, 2026-12-25): this stage and the designer's controls, with
// nothing under or behind them. It used to be the old homepage with the designer laid over it, and a visitor
// who scrolled while the bracelet was loading was left on that old page. So here the designer never closes,
// nothing cancels it, and the address never changes; the × is a link out.
const designerPage = !!(section && section.classList.contains("hero3d--designer"));
const MODEL = "assets/models/bracelet_pilot.glb?v=knots-20261225";
let modelEarly = null;   // /customize only: the model already on its way (see the start below)
// ?customize=1 opens the designer on arrival over any other page that carries this hero.
const wantsCustomize = designerPage || new URLSearchParams(location.search).has("customize");
if (designerPage) {
  const x = $("#boxClose");
  if (x) x.addEventListener("click", (e) => {          // back to the page of ours they came from, where they left it; else the link's own way home
    let ours = false;
    try { ours = history.length > 1 && new URL(document.referrer).origin === location.origin; } catch (err) { /* no referrer */ }
    if (!ours || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault(); history.back();
  });
}

// The interactive bead scroll now runs on phones too. The static poster is only a fallback for genuinely
// unsupported cases: no WebGL, an explicit reduced-motion preference, or a data-saver / 2G connection.
// On coarse-pointer devices we keep the experience but lighten the render (pixel ratio + shadow map) in init().
if (reduce || slowNet || !webglOK()) {
  section.classList.add("no3d");
  if (loaderEl) loaderEl.style.display = "none";
  window.__hero = { fallback: true };
  window.__openPosterPanel = openPosterPanel;          // the global CTA router below uses this
  if (wantsCustomize) openPosterPanel();
} else if (!wantsCustomize && (coarse || (window.innerWidth > 0 && window.innerWidth <= 820))
           && !new URLSearchParams(location.search).has("live3d")) {
  // (?live3d=1 is the authoring hatch: the film is CAPTURED from this live scene at phone
  // framing, so re-rendering it after any scene change needs the renderer on a phone viewport.)
  // PHONES: the hero is a FILM of the live scene — the renderer never boots on landing, so
  // there is no first-touch stall and scroll stays native. The designer is the one place
  // interactivity earns the GPU: a [data-open-box] tap boots the full scene on demand while
  // the film keeps playing, and the vitrine takes over only when it is actually ready.
  armDeferredHero();
} else if (behindLanding && !wantsCustomize) {
  // desktop behind the landing: same deferred start as phones (first scroll, a Customize tap with
  // feedback, or the page settling), rather than waiting on 'load' alone (review, 2026-09-23)
  armDeferredHero();
} else {
  window.__hero = { booting: true };                   // customize.html tells a slow start from no start by this
  // That page is nothing but this, so the model comes down alongside three.js instead of after it. A plain fetch,
  // not <link rel=preload>: Safari does not hand a preloaded file to the loader and would download it twice.
  if (designerPage) {
    modelEarly = fetch(MODEL).then((r) => { if (!r.ok) throw new Error("model " + r.status); return r.arrayBuffer(); });
    modelEarly.catch(() => {});                        // init() reports it; this only keeps the console quiet until then
  }
  init().catch(heroFailed);
}

// A 3D chain that fails to load (a dynamic import or the model dropping on a flaky connection)
// must not leave a black hero with a spinner that never stops. Fall back to the still: .no3d
// brings it back even behind the landing, where it is otherwise display:none (review, 2026-09-23).
function heroFailed(e) {
  console.warn("[hero3d] 3D did not load; showing the still instead:", e);
  section.classList.add("no3d");
  if (loaderEl) loaderEl.style.display = "none";
  if (poster) poster.classList.remove("hide");
  if (window.__hero) window.__hero.fallback = true;
  if (designerPage) openPosterPanel();                 // on its own page the designer opens with or without the 3D
}

// The designer without the 3D: its controls over a picture of the bracelet. On the paths that use it init()
// never ran or never finished, so it brings its own full open/shut pair, including popstate, or
// Back/Forward desync the URL from the panel.
function openPosterPanel() { (openPosterPanel.panel || (openPosterPanel.panel = makePosterPanel())).openIt(); }
function makePosterPanel() {
  let open = false, painted = false;
  const openIt = () => {
    if (open) return; open = true;
    section.classList.add("in-box");
    if (!painted && window.MAKOMA_DESIGN) {         // the picture follows the color picked
      painted = true;
      const D = window.MAKOMA_DESIGN, el = document.getElementById("customize");
      D.subscribe((st) => el.style.setProperty("--piece-pic",
        `url("${new URL(`assets/img/colourways/${D.shellDef(st.shell).id}-640.webp?v=knots-20261225`, document.baseURI).href}")`));
    }
    showDesigner(true);
    lockScroll(); setBoxURL(true);
  };
  const shutIt = () => {
    if (!open) return; open = false;
    unlockScroll(); setBoxURL(false);
    section.classList.remove("in-box");
    showDesigner(false);
  };
  if (!designerPage) {                               // its own page has nothing to shut the designer onto
    const closeBtn = document.getElementById("boxClose");
    if (closeBtn) closeBtn.addEventListener("click", shutIt);
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && open) shutIt(); });
    window.addEventListener("popstate", () => { if (urlSaysCustomize()) openIt(); else shutIt(); });
  }
  return { openIt, shutIt };
}

// While the designer is open the page behind must not scroll away from under the sticky canvas —
// the designer is a place you are IN, not a region you drive past.
function lockScroll()   { document.documentElement.classList.add("box-lock"); }
function unlockScroll() { document.documentElement.classList.remove("box-lock"); }

// Where the designer opens OVER a page, the URL says so (?customize=1), so the browser's back button
// closes it naturally. On its own page (/customize) the address is already right and never changes.
const urlSaysCustomize = () => designerPage || new URLSearchParams(location.search).has("customize");
function setBoxURL(open) {
  if (designerPage) return;
  try {
    if (open) {
      if (urlSaysCustomize()) return;                  // URL already right (direct load, or forward-nav)
      history.pushState({ mkBox: 1 }, "", "?customize=1");
    } else if (urlSaysCustomize()) {
      // If THIS entry is the one setBoxURL(true) pushed, step BACK off it: otherwise it stays behind
      // the current one, and every later Back press re-opens the designer. An entry we did NOT push
      // (direct load, pasted link) has real history behind it that isn't ours to pop, so rewrite it
      // in place instead.
      if (history.state && history.state.mkBox === 1) history.back();
      else history.replaceState({ mkBox: 0 }, "", location.pathname);
    }
  } catch (e) { /* history unavailable (sandboxed frame): the designer still works, the URL just doesn't follow */ }
}

// [data-open-box] must work from the FIRST paint. init()'s own listeners attach only after the
// renderer import resolves, and on the poster path init never runs at all — in both windows a raw
// click would really navigate to /customize (a full reload on production, a 404 on a bare dev
// server). One capture listener owns the intent from the start and routes it to whichever door
// exists right now; earlyBoxIntent carries a click that lands before init() has wired its API.
let earlyBoxIntent = false;
document.addEventListener("click", (ev) => {
  const el = ev.target && ev.target.closest && ev.target.closest("[data-open-box]");
  if (!el) return;
  ev.preventDefault();
  if (window.__openPosterPanel) { window.__openPosterPanel(); return; }   // no-WebGL poster panel
  if (window.__hero && window.__hero.box) { window.__hero.box.open(); return; }
  // Not wired yet — either init() is still loading, or the deferred-hero path is mid-boot with
  // its own click listener already detached. Either way the intent is recorded, and init()
  // consumes it the moment its API lands (armDeferredHero's own handler boots in parallel).
  earlyBoxIntent = true;
}, true);

// FILM HERO — TRIED AND REJECTED 2026-08-16. Melvin on an iPhone: "the hero film is itself
// laggy and makes the website feel cheap. Live cad is much smoother." Root cause of the judder
// was the capture rate: 18 fps divides evenly into NEITHER 60 Hz nor 120 Hz (3.33 / 6.67
// display-frames per film-frame), so the cadence stutters, while the live scene is rAF-synced
// and paces evenly even at a lower rate — plus the film had no motion blur and upscaled
// 810->1170 device px (soft). A future attempt needs 30 or 60 fps (both divide evenly) AND
// baked motion blur; at natural cruise that is 1131+ frames (~2 h capture).
// The film asset, <video> markup and phone-poster removal live in commits 0671275/fcffef9 —
// restore those to re-enable. setFilmLock() and ?live3d=1 below stay: any capture needs them.
function armFilmHero() {
  if (loaderEl) loaderEl.style.display = "none";
  window.__hero = { film: true };
  section.classList.add("film-mode");
  const film = $("#heroFilm");
  if (film) {
    film.preload = "auto";
    film.addEventListener("canplay", () => { section.classList.add("film-live"); }, { once: true });
    // Low Power Mode (and some data-saver settings) reject muted autoplay: bring the still
    // back as the hero rather than leaving an empty dark stage. The phone <picture> resolves
    // to a 1px gif, so the real file is swapped in only on this path.
    let posterBack = false;
    const filmFailed = () => {
      if (posterBack) return;
      posterBack = true;
      if (poster) {
        // the <picture> sources outrank the img — drop them so the real file resolves
        const pic = poster.closest("picture");
        if (pic) for (const src of [...pic.querySelectorAll("source")]) src.remove();
        poster.srcset = "assets/img/makoma-hero-760.webp?v=knots-20261225";
        poster.src = "assets/img/makoma-hero.jpg?v=knots-20261225";
        poster.style.display = "block";
      }
    };
    const go = () => film.play().then(() => { if (poster && posterBack) { posterBack = false; poster.style.display = ""; } }).catch(filmFailed);
    go();
    // pause the loop while the designer owns the stage; resume when it folds away
    window.addEventListener("makoma:boxopen", () => film.pause());
    window.addEventListener("makoma:boxclose", () => { if (!document.hidden) go(); });
    document.addEventListener("visibilitychange", () => { if (!section.classList.contains("in-box")) { if (document.hidden) film.pause(); else go(); } });
  }
  // designer intent is the ONLY thing that boots the renderer on a phone
  let started = false;
  const onClick = (ev) => {
    const el = ev.target && ev.target.closest && ev.target.closest("[data-open-box]");
    if (!el || started) return;
    ev.preventDefault();
    started = true;
    document.removeEventListener("click", onClick, true);
    init().then(() => { if (window.__hero && window.__hero.box) window.__hero.box.open(); });
  };
  document.addEventListener("click", onClick, true);
}

function armDeferredHero() {
  // behind the landing the loader stays: whoever scrolls down before the scene is up sees
  // "Rendering the bracelet…", never the still
  if (loaderEl && !behindLanding) loaderEl.style.display = "none";
  window.__hero = { deferred: true };
  let started = false;

  const boot = (thenOpenBox) => {
    if (started) return;
    started = true;
    detach();
    const t0 = performance.now();
    init().catch(heroFailed).then(() => {
      if (window.__hero) window.__hero.bootMs = Math.round(performance.now() - t0);
      // the tap that woke the hero should still land on the designer
      if (thenOpenBox && window.__hero && window.__hero.box) window.__hero.box.open();
    });
  };

  const onScroll = () => { if (window.scrollY > 40) boot(false); };
  const onTouch = () => boot(false);
  // NOT passive, and separate from the touch handler: only this one may preventDefault.
  const onClick = (ev) => {
    const el = ev.target && ev.target.closest && ev.target.closest("[data-open-box]");
    if (el) {
      ev.preventDefault();
      // A tap that lands BEFORE the scene has booted waits on the renderer, the decoder and
      // the model. Silence there reads as a dead button, so every Customize control says it is
      // working; enterBox clears it when the fold actually starts.
      document.querySelectorAll("[data-open-box]").forEach((o) => o.classList.add("is-working"));
    }
    boot(!!el);
  };

  const passive = { passive: true };
  function detach() {
    window.removeEventListener("scroll", onScroll, passive);
    section.removeEventListener("touchstart", onTouch, passive);
    document.removeEventListener("click", onClick, true);
  }
  window.addEventListener("scroll", onScroll, passive);
  section.addEventListener("touchstart", onTouch, passive);
  document.addEventListener("click", onClick, true);
  if (behindLanding) afterPageSettles(() => boot(false));   // whichever comes first: this, a scroll, a touch, a tap
}

async function init() {
  await loadDeps();
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
  // PHONE BUDGET: 1.75 -> 1.5 is 27% fewer fragments for a difference nobody can see on a
  // 3x screen. MSAA is left alone on purpose — Apple's tile-based GPUs resolve it in tile
  // memory, so it is nearly free, unlike resolution.
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, coarse ? 1.5 : 2));
  // vitrine VFX state — declared THIS early on purpose: resize() and render() touch volSmoke
  // and both run during init, long before the box section's code is evaluated (TDZ trap)
  const vfx = createVitrineFX(THREE);
  const readDay = () => { vfx.day.value = document.documentElement.getAttribute("data-theme") === "light" ? 1 : 0; };
  readDay(); new MutationObserver(readDay).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

  let volSmoke = null, smokeCb = null, bloomPass = null;   // bloomPass: resize() lowers its resolution on phones and can run before the pass is built
  const boxDepthHide = [];                 // glass walls + blob + smoke volume: excluded from the depth prepass
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(32, 1, 0.01, 1000);

  const pmrem = new THREE.PMREMGenerator(renderer);
  // Pass the renderer: RoomEnvironment is `constructor(renderer = null)` and only raises its
  // mainLight from intensity 5 to 900 when it gets one. This is the documented usage, but do
  // NOT expect it to change the render — measured A/B at three scroll positions, mean
  // luminance and gold coverage moved <1%. The environment's brightness comes from six
  // MeshBasicMaterial area-light panels (colour scalars 17..100), and MeshBasicMaterial is
  // unlit, so mainLight only touches the dim room shell. If the gold ever reads flat, the
  // cause is elsewhere.
  scene.environment = pmrem.fromScene(new RoomEnvironment(renderer), 0.04).texture;

  // camera looks from +X (az 0) low; key lights the front so the near symbols catch gold
  const key = new THREE.DirectionalLight(0xfff4e6, 3.6); key.position.set(20, 16, 7);
  key.castShadow = true; key.shadow.mapSize.set(coarse ? 768 : 2048, coarse ? 768 : 2048);   // the shadow pass is a whole extra scene render every frame — 768 halves its bandwidth on phones
  key.shadow.camera.near = 1; key.shadow.camera.far = 120;
  key.shadow.camera.left = -22; key.shadow.camera.right = 22; key.shadow.camera.top = 22; key.shadow.camera.bottom = -22;
  key.shadow.bias = -0.0004;
  const fill = new THREE.DirectionalLight(0xfff1dd, 0.8); fill.position.set(13, -3, -6);
  const rim = new THREE.DirectionalLight(0xbcd2ff, 1.4); rim.position.set(-17, 9, -5);
  const rim2 = new THREE.DirectionalLight(0xffd9a6, 0.8); rim2.position.set(-6, 5, 16);
  const backRim = new THREE.DirectionalLight(0xfff0d6, 0.0); backRim.position.set(-21, 8, 3);   // edge light to pop the beads off a dark bg
  const amb = new THREE.AmbientLight(0xffffff, 0.18);
  scene.add(key, fill, rim, rim2, backRim, amb);
  // Bead lighting is deliberately identical in both themes: matte black + warm gold = premium jewelry.
  // Cranking the rim/edge light in dark mode washed the beads out ("pale, sun-bleached"), so instead the
  // bracelet is separated from the page by a warm vignette POOL behind it (see .hero3d-sticky in style.css) —
  // the background does the work, not extra light on the beads.

  const spin = new THREE.Group();        // rotates with scroll (about the bracelet's vertical axis)
  const orient = new THREE.Group();      // carries the designer's gentle float
  spin.add(orient);
  scene.add(spin);
  let modelR = 10, modelHalfY = 1, modelRingR = 10;   // the piece's own dimensions at load — the ONLY safe basis for sizing the vitrine
  // OBJECT MODE: the hero's opening phase reuses the gather machinery so a tap can summon a
  // receiver, but WITHOUT the cluster's staging — YOU stays at the hero bracelet's exact size
  // and position, the exposure lift is off, and every instructional overlay stays hidden.
  let objectMode = false;
  /* The object phase says what the piece IS, one line at a time — an ambient cycle under the
     title, not a prompt. Each line is a pair so the second clause can carry the gold. */
  /* W1 — the first screen must say what this IS before anyone scrolls, one line at a time.
     Drawn from the thesis: the category claim (startup-thesis.md:15), the scarcity that is the
     whole point (phone-reversal-thesis.md:51), and what it actually does (startup-thesis.md:36).
     The hidden-in-jewelry theme is carried by the BEAD WORDS instead — see setupBeadWords,
     where it spells itself across the beads as they turn. */
  const OBJ_LINES = [
    ["The first",     "beaded technology."],
    ["Six people.",   "No one else gets through."],
    ["Their voice,",  "on your wrist."]
  ];
  const OBJ_IN = 0.7, OBJ_HOLD = 2.9, OBJ_OUT = 0.7, OBJ_SPAN = OBJ_IN + OBJ_HOLD + OBJ_OUT;
  let subEl = null, subIdx = -1, subBase = "";
  let gatherGroup = null; const gatherInstances = [];   // the 6 bracelet clones for the gather cluster
  const gSpin = [], gVel = [], gBuzz = [], gTarget = [], gSnapping = [], gPitch = [];   // spin · velocity · pulse · snap target · snapping · bottom-row upward tilt
  const gCalled = new Array(GATHER_N).fill(-99);       // idle-time each background bracelet was last summoned to receive (drives its step-forward)
  let gManyUp = false;   // more than one receiver up (SOS) — the frame must fit the fanned ring, not one caller
  const gRing = [];       // in the opening: does this bracelet stand in the SOS circle, or just below yours
  let gRecvPres = 0;                                    // strongest receiver step-forward this frame → the camera opens the frame to share it with YOU
  let dropClusterY = 0;                                 // the gravity-drop's current world-Y offset of the cluster (0 = hero table, −DROP_DIST·modelR = landed)
  let dropGd = 0, _dropPrevIdle = 0, _prevFg = 0;       // bidirectional time-based drop: gd eases toward a scroll-set target (0 = up on the hero table ↔ 1 = fully landed); _prevFg tracks the fall for one-shot SFX
  let gConn = null;                                     // the live bond: { p, sNode (their bead on YOUR wrist), rNode (your bead on THEIRS), sHue, rHue, pres } — both ends glow while together
  const _gfwd = new THREE.Vector3();                   // scratch: camera-forward, for pushing bracelets back/forward in depth
  const _dropUp = new THREE.Vector3(), _dropSide = new THREE.Vector3(), _dropQ = new THREE.Quaternion();   // scratch: world-up + a lateral axis mapped into the bracelet's spun local frame, for the drop rebound + lash
  // receiver step-forward envelope: 0 in the background → 1 fully up-front (glowing/buzzing) → back to 0
  const presenceEnv = (age) => {
    if (age < 0 || age > PRESENCE_IN + PRESENCE_HOLD + PRESENCE_OUT) return 0;
    if (age < PRESENCE_IN) { const t = age / PRESENCE_IN; return t * t * (3 - 2 * t); }
    if (age < PRESENCE_IN + PRESENCE_HOLD) return 1;
    const t = (age - PRESENCE_IN - PRESENCE_HOLD) / PRESENCE_OUT; return 1 - t * t * (3 - 2 * t);
  };
  const frontAngleOf = {};                             // bead node → spin angle that faces it to the camera
  let gLast = 0, gDragging = -1, gDownX = 0, gDownY = 0, gDownNode = -1, gDownHub = false, gMoved = false, gVertScroll = false, gLastX = 0;   // interaction state (gDownNode: the bead under the finger at press; gDownY: radial tap-slop origin; gVertScroll: a vertical gesture handed to the page)
  let gEcho = null, gHoldTimer = null, gHeld = false;                      // Echo (press-and-hold) state
  let echoCanvas = null, echoCtx = null;                                   // 2-D overlay the waveform stream draws on
  const beadGeomC = {};                                                    // node → bead geometry centre (shared local frame), for the bead's world position
  const _ew1 = new THREE.Vector3(), _ew2 = new THREE.Vector3(), _ep = new THREE.Vector3();   // echo scratch
  const _cw = new THREE.Vector3(), _cw2 = new THREE.Vector3();   // scratch: project the coach's target bead to screen

  // frame YOU big + central when solo; OPEN the frame to fit YOU + the receiver (as equals) when one steps up.
  function gatherFitDist() {
    const vHalf = Math.tan(camera.fov * 0.5 * DEG);                          // tan(vertical FOV / 2)
    const aspect = Math.max(camera.aspect, 0.05), portrait = aspect < 1;
    const bHalfV = GATHER_YOU_SCALE * 0.62 * modelR;                         // a bracelet's on-screen half-HEIGHT (wide + short)
    const bHalfW = GATHER_YOU_SCALE * modelR * 1.08;                         // a bracelet's on-screen half-WIDTH
    // STATIC frame (issue #3): permanently reserve room for ONE receiver, so YOU stays DEAD-CENTRE and never shifts
    // or shrinks when a receiver steps in. PORTRAIT: receiver goes top/bottom → reserve vertical room only. LANDSCAPE:
    // receiver rings AROUND YOU (out to the sides) → reserve room on BOTH axes so a side receiver never clips.
    let halfW, halfH;
    // portrait normally reserves room for ONE receiver above/below. On SOS the circle fans out
    // on both axes (see updateGather), so the frame has to open for the whole ring instead.
    if (portrait && gManyUp) { halfW = GATHER_RECV_H * 0.40 * modelR + bHalfW; halfH = GATHER_RECV_V * 1.02 * modelR + bHalfV; }
    else if (portrait) { halfW = bHalfW; halfH = GATHER_RECV_UP * modelR + bHalfV; }
    else { halfW = GATHER_RECV_H * modelR + bHalfW; halfH = GATHER_RECV_V * modelR + bHalfV; }
    const wFill = portrait ? 0.94 : 0.9;
    const hFill = portrait ? 0.9 : 0.88;
    const dW = halfW / (vHalf * aspect * wFill);
    const dH = halfH / (vHalf * hFill);
    return Math.max(dW, dH);
  }
  /* Same arithmetic as gatherFitDist, but for ONE bracelet with no receiver room reserved —
     so the object phase frames the piece to the viewport it is actually in. The fixed
     CAM_DIST_END is tuned for desktop and over-zooms badly in portrait. */
  // Wide screens: the headline keeps the left column and the piece takes the space beside it. A lens
  // shift, not a camera move, so the bracelet looks exactly the same wherever it sits.
  let seatPx = 0, seatFrac = 1, seatU = -1, seatDown = 0;
  const caseShift = (w) => 0.5 * Math.min(480, w * 0.41);   // how far left of centre the designer's case stands, beside its controls (px; --piece-x says the same in the stylesheet)
  function measureSeat(w, h) {
    seatPx = 0; seatFrac = 1; seatU = -1; section.style.removeProperty("--piece-x");
    const title = section.querySelector(".hero-title"), top = canvas.getBoundingClientRect().top;
    const words = $("#heroSub"), cta = $("#heroCta");
    if (designerPage) {                // no words here to stand clear of: the piece opens where its glass case will stand
      bandTop = 60; bandBot = h;
      if (WIDE.matches) { seatPx = -caseShift(w); seatFrac = Math.min(0.62, 0.96 * (1 + 2 * seatPx / w)); }
      return;
    }
    bandTop = words ? words.getBoundingClientRect().bottom - top + 10 : h * 0.3; bandBot = cta ? cta.getBoundingClientRect().top - top - 12 : h * 0.86;
    if (!title || !WIDE.matches) return;
    bandTop = h * 0.1; bandBot = h * 0.86;
    const r = document.createRange(); r.selectNodeContents(title);
    const left = r.getBoundingClientRect().right - canvas.getBoundingClientRect().left + w * 0.02, free = w * 0.98 - left;
    seatFrac = free / w; seatPx = left + free / 2 - w / 2;
    section.style.setProperty("--piece-x", (50 + 100 * seatPx / w).toFixed(1) + "%");   // the warm pool behind it follows
  }
  function seat(u, down = 0) {         // u: 1 = beside the headline, 0 = dead centre. down: px lower
    if (Math.abs(u - seatU) < 0.0005 && Math.abs(down - seatDown) < 0.05) return;
    seatU = u; seatDown = down;
    const w = canvas.clientWidth || 1, h = canvas.clientHeight || 1, x = seatPx * u;
    if (Math.abs(x) > 0.5 || Math.abs(down) > 0.05) camera.setViewOffset(w, h, -x, -down, w, h); else camera.clearViewOffset();
  }
  // When someone answers, the frame opens until both bracelets (or, on SOS, the whole circle) stand in
  // the clear part of the stage: under the words and above the buttons on a phone, beside them on a desktop.
  const PAIR_DROP = 1.36;              // × modelR, centre to centre: the answering bracelet hangs just below yours
  const RING_SCALE = 0.5, RING_AT = [null, [1.14, 0.62], [-1.14, 1.12], [-1.14, 0], [-1.14, -1.12], [1.14, -0.62]];   // SOS: two smaller bracelets above yours, three below ([up, right] × modelR)
  let bandTop = 0, bandBot = 1;        // px, measured with the seat
  const caseBand = { top: 0, bot: 1, step: null }, caseNow = { top: 0, bot: 0, set: false };   // the same for the designer's case (measureCase); up here because the first resize() measures both
  function meetFrame() {
    const h = canvas.clientHeight || 1, vHalf = Math.tan(camera.fov * 0.5 * DEG), aspect = Math.max(camera.aspect, 0.05), ring = gManyUp;
    const over = ring ? 1.14 + 0.66 * RING_SCALE : 0.66, under = ring ? over : 0.74 + PAIR_DROP, side = ring ? 1.12 + 1.08 * RING_SCALE : 1.08;
    const d = Math.max((over + under) * 0.5 * modelR / (vHalf * (bandBot - bandTop) / h), side * modelR / (vHalf * aspect * (seatPx ? seatFrac : 0.98)));
    return { d, shift: (bandTop + bandBot) / 2 - h / 2 - (under - over) * 0.5 * modelR * h / (2 * vHalf * d) };
  }
  // Tall screens: the piece keeps clear of the words above it and the buttons below. Most phones have
  // room to spare and nothing moves; a short one lowers it, and only then draws it smaller.
  let openDown = 0;                    // px the opening sits below centre; the designer's camera starts from here
  function clearOf(d, low) {           // low: how far below centre it already hangs, world units
    const h = canvas.clientHeight || 1, unit = h / (2 * Math.tan(camera.fov * 0.5 * DEG));   // px per world unit at distance 1
    d = Math.max(d, 1.48 * modelR * unit / Math.max(bandBot - bandTop, 80));
    const px = unit / d, at = h / 2 + low * px, lo = bandTop + 0.66 * modelR * px, hi = bandBot - 0.82 * modelR * px;
    return { d, down: clamp(at, lo, Math.max(lo, hi)) - at };
  }
  function objectFitDist() {
    const vHalf = Math.tan(camera.fov * 0.5 * DEG);
    const aspect = Math.max(camera.aspect, 0.05), portrait = aspect < 1;
    const bHalfV = 0.62 * modelR, bHalfW = 1.08 * modelR;   // scale 1 here, not GATHER_YOU_SCALE
    const wFill = portrait ? 1.06 : seatPx ? seatFrac : 0.62;   // portrait: >1 on purpose — the ring's widest passes crop a hair off-frame; presence beats completeness on a phone
    const hFill = portrait ? 0.58 : 0.66;   // portrait: the title owns the top — but phones are most of the traffic, so the piece takes what it can
    return Math.max(bHalfW / (vHalf * aspect * wFill), bHalfV / (vHalf * hFill));
  }
  // ---------------- THE INTRO (cine) ----------------
  function introEligible() {
    if (!INTRO_ENABLED) return false;
    if (wantsCustomize || reduce || section.classList.contains("no3d")) return false;
    try { if (localStorage.getItem(INTRO_KEY)) return false; } catch (e) {}
    return true;
  }
  function introStart() {
    cine.phase = "P0"; cine.t = 0; cine.rate = 0.06;      // near-still overhead hold
    section.classList.add("intro-live");
    if (introCenterEl) introCenterEl.classList.add("on");
    // any FRESH gesture skips — attached after a grace so the boot tap can't self-skip
    setTimeout(() => {
      if (!cine.phase) return;
      const skip = () => introFinish(true);
      window.addEventListener("wheel", skip, { once: true, passive: true });
      window.addEventListener("touchstart", skip, { once: true, passive: true });
      window.addEventListener("pointerdown", skip, { once: true });
      window.addEventListener("keydown", skip, { once: true });
      cine._offSkip = () => {
        window.removeEventListener("wheel", skip); window.removeEventListener("touchstart", skip);
        window.removeEventListener("pointerdown", skip); window.removeEventListener("keydown", skip);
      };
    }, 700);
  }
  function introFinish(skipped) {
    if (!cine.phase) return;
    cine.phase = null; cine.rate = 1;
    if (cine._offSkip) cine._offSkip();
    try { localStorage.setItem(INTRO_KEY, "1"); } catch (e) {}
    section.classList.remove("intro-live");
    if (introCenterEl) introCenterEl.classList.remove("on");
    if (introTypeEl) { introTypeEl.classList.remove("on"); introTypeEl.textContent = ""; }
    if (skipped && beadAsm) beadAsm._e = 0;                // snap the bead shut on a skip
  }
  // the scripted explosion: opens through P2, hangs, reassembles across the first half of P3
  function introExplodeE() {
    if (cine.phase === "P2") return smooth(0, 0.45, cine.t / INTRO_DUR.P2);
    if (cine.phase === "P3") return 1 - smooth(0, 0.5, cine.t / INTRO_DUR.P3);
    return 0;
  }
  // per-frame: advance the clock, drive rate/camera/text; returns true when it OWNS the camera
  function introFrame(dt) {
    if (!cine.phase) return false;
    cine.t += dt;
    const D = INTRO_DUR;
    if (cine.phase === "P0") {
      cine.rate = 0.06;
      if (cine.t >= D.P0) {
        cine.phase = "P1"; cine.t = 0;
        if (introCenterEl) introCenterEl.classList.remove("on");
      }
    } else if (cine.phase === "P1") {
      // steer the exploding bead to the front while the camera dives
      cine.rate = 0;
      if (beadAsm) {
        let d = angDelta(objTurn, beadAsm.frontY);
        objTurn += d * Math.min(1, 4.2 * dt);
      }
      if (cine.t >= D.P1) { cine.phase = "P2"; cine.t = 0; }
    } else if (cine.phase === "P2") {
      cine.rate = 0;                                       // frozen while the bead opens
      if (cine.t >= D.P2) {
        cine.phase = "P3"; cine.t = 0; cine.typeN = 0;
        if (introTypeEl) introTypeEl.classList.add("on");
      }
    } else if (cine.phase === "P3") {
      cine.rate = smooth(0.5, 1, cine.t / D.P3);           // the turn eases in as we land
      if (introTypeEl) {
        const n = Math.min(INTRO_LINE.length, Math.round((cine.t / (D.P3 * 0.92)) * INTRO_LINE.length));
        if (n !== cine.typeN) { cine.typeN = n; introTypeEl.textContent = INTRO_LINE.slice(0, n); }
      }
      if (cine.t >= D.P3 + 0.8) introFinish(false);        // a beat to read the finished line
    }
    // ---- the intro camera: overhead -> close-on-bead -> the standard framing ----
    const fit = objectFitDist();
    let el, d;
    if (cine.phase === "P0") { el = 86; d = fit * 1.06; }
    else if (cine.phase === "P1") { const u = smooth(0, 1, cine.t / D.P1); el = 86 + (16 - 86) * u; d = fit * (1.06 + (0.52 - 1.06) * u); }
    else if (cine.phase === "P2") { el = 16; d = fit * 0.52; }
    else if (cine.phase === "P3") { const u = smooth(0, 1, Math.min(1, cine.t / D.P3)); el = 16 + (CAM_EL - 16) * u; d = fit * (0.52 + (1 - 0.52) * u); }
    else return false;
    const elr = el * DEG, ce = Math.cos(elr);
    camera.position.set(Math.cos(CAM_AZ * DEG) * ce * d, Math.sin(elr) * d, Math.sin(CAM_AZ * DEG) * ce * d);
    camera.lookAt(0, 0, 0);
    return true;
  }

  function placeCamera(settle = 0, g = 0, dropY = 0) {
    const az = (CAM_AZ + (filmLock ? 0 : Math.sin(idle * 0.18)) * 0.7 * (1 - settle) * (1 - g)) * DEG;   // idle sway fades out as we settle (frozen for film capture — its 35s period can never loop)
    const el = (CAM_EL + (CAM_EL_END - CAM_EL) * settle) * DEG;               // rise toward the top-front edge
    let d = (3.15 + (CAM_DIST_END - 3.15) * settle) * modelR;                  // pull back to frame the whole bracelet
    let pan = CAM_PAN_END * modelR * settle;   // pan the framing DOWN so the bracelet rises into the upper frame
    // THE OBJECT sits DEAD CENTRE and fits whatever viewport it is in: CAM_PAN_END exists to lift
    // the bracelet into the upper frame for the settle, which is wrong for the opening.
    let down = 0;
    if (objectMode) {
      d = objectFitDist(); pan = camera.aspect < 1 ? -0.08 * modelR : 0;   // portrait: seat the piece a touch lower — it was floating in the void above the CTAs
      if (!seatPx) { const c = clearOf(d, -pan); d = c.d; down = c.down; }
      if (g > 0) { const m = meetFrame(); d = lerp(d, m.d, g); pan *= 1 - g; down = lerp(down, m.shift, g); }
      openDown = down;
    }
    seat(objectMode ? 1 : 0, down);
    if (g > 0 && !objectMode) { d = lerp(d, gatherFitDist(), g); pan = lerp(pan, 0, g); }   // gather: aim dead-centre on YOU; the frame is STATIC (never chases a receiver), so YOU never moves (#3)
    const ce = Math.cos(el);
    camera.position.set(Math.cos(az) * ce * d, Math.sin(el) * d - pan + dropY, Math.sin(az) * ce * d);
    camera.lookAt(0, -pan + dropY, 0);   // dropY: the camera follows the falling bracelet DOWN into the how-it-works frame
  }

  // etch a name into the flat UNDERSIDE of a clone's hub (HUB_BASE, −Z face) as a gold-inlay decal that is a real
  // child of the hub mesh — so it rides every spin/tilt the bracelet goes through, never a floating overlay.
  function engraveHubName(clone, name) {
    const base = clone.getObjectByName("HUB_BASE"); if (!base) return;
    base.geometry.computeBoundingBox();
    const bb = base.geometry.boundingBox, s = bb.getSize(new THREE.Vector3()), mid = bb.getCenter(new THREE.Vector3());
    const W = 1024, H = 288, maxW = W * 0.86, cv = document.createElement("canvas"); cv.width = W; cv.height = H;
    const ctx = cv.getContext("2d");
    // The engraving is drawn onto a canvas, so it never sees the CSS variables: it carries the
    // same Apple system stack by hand (San Francisco on iPhone and Mac, Inter elsewhere).
    const text = (name || "").toUpperCase(), FONT = (px) => `600 ${px}px -apple-system, BlinkMacSystemFont, system-ui, "Inter", "Segoe UI", Roboto, sans-serif`;
    const tw = (t, tr) => { let w = 0; for (const ch of t) w += ctx.measureText(ch).width; return w + tr * Math.max(0, t.length - 1); };
    let fs = 156; ctx.font = FONT(fs);
    while (tw(text, fs * 0.12) > maxW && fs > 28) { fs -= 6; ctx.font = FONT(fs); }
    const tr = fs * 0.12, total = tw(text, tr), cy = H / 2;
    ctx.textBaseline = "middle"; ctx.textAlign = "left";
    const stroke = (dx, dy, style) => { ctx.fillStyle = style; let x = (W - total) / 2 + dx; for (const ch of text) { ctx.fillText(ch, x, cy + dy); x += ctx.measureText(ch).width + tr; } };
    stroke(2.5, 3.5, "rgba(0,0,0,0.55)");        // carved shadow (depth)
    stroke(0, 0, "#e3c074");                       // warm-gold inlay
    stroke(-1, -1.5, "rgba(255,244,216,0.20)");    // faint top highlight (catch-light on the engraving)
    const tex = new THREE.CanvasTexture(cv); tex.anisotropy = 4; tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.MeshBasicMaterial({ map: tex, alphaToCoverage: true });   // hashed alpha → the name dissolves as part of the one-unit fade (matches the clone materials)
    const pw = s.x * 0.82, ph = pw * (H / W);      // a band across the flat underside, with margin
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(pw, ph), mat);
    plane.position.set(mid.x, mid.y, bb.min.z - 0.02);   // on the flat side that faces the wrist, just proud of the surface
    plane.rotation.y = Math.PI;                     // face outward from the underside
    plane.renderOrder = 3;
    base.add(plane);
    return mat;
  }

  // build 6 clones of the FINISHED hero bracelet (shared geometry) into one group — the gather cluster
  function buildGather() {
    gatherGroup = new THREE.Group(); gatherGroup.visible = false; scene.add(gatherGroup);
    for (let i = 0; i < GATHER_N; i++) {
      const mc = model.clone(true);
      // give EACH bead platform its OWN material, so a ping lights a single bead (one-to-one), never the whole bracelet;
      // and collect each bead's meshes (cap + base + symbol) by node so a ping can VIBRATE just that one bead.
      // EVERY material is cloned per-bracelet + made transparent, so each bracelet can fade in/out on its own
      // (the background five are invisible until summoned). `mats` = every material to drive opacity from.
      const lights = [0, 1, 2, 3, 4, 5, 6, 7].map(newLight), beadMeshes = {}, platOf = {}, mats = [], hubMeshes = [], threadMeshes = [];   // hub + clasp-thread meshes → the gravity-drop's per-element rebound
      let basinMat = null;
      const matMap = new Map();                                 // original → this bracelet's shared clone (black resin / hub / cord)
      // FADE AS ONE UNIT: every clone material fades via alphaToCoverage (opacity → MSAA sample coverage), not blended
      // transparency. It renders in the OPAQUE queue (each kept sample is opaque + writes depth), so a half-faded
      // bracelet is depth-culled to its own outer silhouette — no seeing the gold platforms / button / far beads
      // THROUGH it, and every part crosses the same coverage together (no component lingering brighter). MSAA on the
      // composer target resolves the coverage into a SMOOTH dissolve instead of a dither.
      const cloneShared = (orig) => { let c = matMap.get(orig); if (!c) { c = orig.clone(); c.alphaToCoverage = true; c.transparent = false; matMap.set(orig, c); mats.push(c); } return c; };
      const isInternal = (o) => { for (let a = o; a && a !== mc; a = a.parent) if (a.userData && a.userData.internal) return true; return false; };
      mc.traverse((o) => {
        if (!o.isMesh) return;
        if (isInternal(o)) { o.visible = false; return; }       // sealed-hub/bead internals: hidden in the cluster so a fading shell never shows them
        o.castShadow = o.receiveShadow = false;                 // no shadows on the clones
        o.visible = true;                                       // a clone is always whole (the original can be mid-explode when it is cloned)
        const orig = o.material, nm = o.name || "", bead = beadPart(nm); let node = NaN;
        const own = (m) => { m.alphaToCoverage = true; m.transparent = false; o.material = m; mats.push(m); };
        if (bead) {                                             // each bead owns its light, so a ping lights ONE bead
          node = bead.node;
          if (bead.kind === "PLATFORM") { platOf[node] = o; own(symbolMat(lights[node])); }   // the gold symbol — also locates the bead in world (echo endpoints)
          else own(domeMat(lights[node], bead.kind));
        } else if (nm === "BASIN_SWITCH") {
          basinMat = matBlack.clone(); basinMat.alphaToCoverage = true; basinMat.transparent = false; o.material = basinMat;
        } else o.material = Array.isArray(orig) ? orig.map((x) => cloneShared(x)) : cloneShared(orig);   // hub / cord: shared per bracelet
        if (!isNaN(node)) (beadMeshes[node] || (beadMeshes[node] = [])).push({ mesh: o, base: o.position.clone() });
        if (nm.indexOf("HUB_") === 0 || nm === "BASIN_SWITCH") hubMeshes.push({ mesh: o, base: o.position.clone() });   // hub assembly → its own weighty settle bob on landing
        else if (o.userData.adjuster) threadMeshes.push({ mesh: o, base: o.position.clone() });                         // loose clasp thread → flops down + jiggles longer
      });
      // ONLY YOU (i===0) drops → give its clasp rope its OWN geometry so the drop can BEND it (a real whip) without
      // touching the shared strands. Each strand vertex gets a t = position along the tail (0 = hub root, 1 = free tip).
      let threadStrands = null, threadBeads = null;
      if (i === 0) {
        threadStrands = []; threadBeads = [];
        for (const tm of threadMeshes) {
          const geo = tm.mesh.geometry;
          if (geo.type === "TubeGeometry") {
            const cg = geo.clone(); tm.mesh.geometry = cg;
            const pos = cg.attributes.position, base = new Float32Array(pos.array), tArr = new Float32Array(pos.count);
            for (let v = 0; v < pos.count; v++) tArr[v] = Math.min(1, Math.max(0, (base[v * 3 + 1] - 0.30) / 1.42));   // tail spans model-Y 0.30 (root) → 1.72 (tip)
            threadStrands.push({ mesh: tm.mesh, geo: cg, base, tArr });
          } else {
            const r = geo.parameters ? geo.parameters.radius : 0.2;
            threadBeads.push({ mesh: tm.mesh, base: tm.mesh.position.clone(), t: r > 0.17 ? 0.82 : 1.0 });   // quartz slider (0.22) mid-tail, end knot (0.13) at the tip
          }
        }
      }
      const ori = new THREE.Group(); ori.add(mc);
      const sp = new THREE.Group(); sp.add(ori);
      const pivot = new THREE.Group(); pivot.add(sp); gatherGroup.add(pivot);
      gSpin[i] = gTarget[i] = endSpin; gVel[i] = 0; gBuzz[i] = null; gSnapping[i] = false;
      const engMat = engraveHubName(mc, GATHER_NAME[i]);   // the name is etched into the hub's flat underside — part of the bracelet, turns with it
      if (engMat) mats.push(engMat);                      // …and fades with it
      gatherInstances.push({ pivot, spin: sp, mc, lights, beadMeshes, platOf, mats, engMat, basinMat, hubMeshes, threadMeshes, threadStrands, threadBeads, bodyMat: matMap.get(matBlack) || null, _shakeNode: -1, _whipped: false });
    }
    makeEchoCanvas();
    // all bracelets keep the same (uniform) facing; the BOTTOM row alone pitches up so its beads angle up, not down.
    const slotU = [GATHER_ROWY, GATHER_ROWY, 0, 0, -GATHER_ROWY, -GATHER_ROWY];
    for (let i = 0; i < GATHER_N; i++) gPitch[i] = slotU[i] < 0 ? GATHER_TILT : 0;
    // per-bead "front" spin angles, found against the cluster's (g=1) camera pose — for snap + the directed ping
    const ELr = CAM_EL_END * DEG, dG = GATHER_DIST * modelR;
    const camG = new THREE.Vector3(Math.cos(ELr) * dG, Math.sin(ELr) * dG, 0);
    const ref = gatherInstances[0], suf = (k) => (k === 0 ? "" : String(k)), wc = new THREE.Vector3();
    ref.pivot.position.set(0, 0, 0); ref.pivot.scale.setScalar(1);
    gatherGroup.updateMatrixWorld(true);
    for (const node of GATHER_NODE) {
      const plat = ref.spin.getObjectByName("PLATFORM" + suf(node)); if (!plat) continue;
      plat.geometry.computeBoundingBox();
      const gcl = plat.geometry.boundingBox.getCenter(new THREE.Vector3());   // the disc's REAL centre (geometry, not the mesh origin)
      beadGeomC[node] = gcl.clone();                                          // shared local centre → bead world pos = centre × platform.matrixWorld
      let best = Infinity, bestTh = 0;
      for (let k = 0; k < 360; k++) {
        const th = k / 360 * TAU; ref.spin.rotation.y = th; ref.spin.updateMatrixWorld(true);
        wc.copy(gcl).applyMatrix4(plat.matrixWorld);
        const d = wc.distanceToSquared(camG);
        if (d < best) { best = d; bestTh = th; }
      }
      frontAngleOf[node] = bestTh;
    }
    ref.spin.rotation.y = endSpin;   // all clones stay at the settled-hero pose (identical); swipe one to choose who to reach
  }
  // shortest signed angle and the person whose bead is nearest the front of bracelet `o`
  const angDelta = (from, to) => ((to - from + Math.PI) % TAU + TAU) % TAU - Math.PI;
  function frontPerson(spinVal) {
    let best = -1, bd = TAU;
    for (let pi = 0; pi < GATHER_N; pi++) { const d = angDelta(spinVal, frontAngleOf[GATHER_NODE[pi]]); if (Math.abs(d) < Math.abs(bd)) { bd = d; best = pi; } }
    return best;
  }
  // the FRIEND (never YOU) whose bead is nearest the front — the graceful fallback when a tap lands on a non-friend
  // bead (the "You" bead or the two symbolic beads) or between beads, so every tap still reaches a receiver.
  function frontFriend() {
    let best = 1, bd = TAU;
    for (let p = 1; p < GATHER_N; p++) { const d = Math.abs(angDelta(gSpin[0], frontAngleOf[GATHER_NODE[p]])); if (d < bd) { bd = d; best = p; } }
    return best;
  }
  function gSnapTo(i) { gTarget[i] = gSpin[i] + angDelta(gSpin[i], frontAngleOf[GATHER_NODE[frontPerson(gSpin[i])]]); gSnapping[i] = true; }
  const buzz = () => { try { if (navigator.vibrate) navigator.vibrate([0, 48, 110, 26]); } catch (e) {} };   // a heartbeat haptic (lub-dub) on the bead that's reached
  // summon person p's bracelet forward from the background to receive — one at a time (any other up-front bracelet recedes)
  function callReceiver(p) {
    if (p <= 0) return;
    for (let j = 1; j < GATHER_N; j++) if (j !== p && presenceEnv(idle - gCalled[j]) > 0.02) gCalled[j] = idle - (PRESENCE_IN + PRESENCE_HOLD);   // send others into recede
    // If p is ALREADY up in frame, don't yank it away and bring it back — just REFRESH its hold (hold it at full
    // presence and restart the dwell countdown). A re-tap then re-fires the ping/glow on the bracelet already here,
    // instead of a jarring fade-out/fade-in. Only a p that has faded (or nearly) steps up fresh from the background.
    if (presenceEnv(idle - gCalled[p]) < 0.02) gRing[p] = false;   // its place is settled while it is out of sight, so nothing ever jumps
    gCalled[p] = (presenceEnv(idle - gCalled[p]) > 0.5) ? (idle - PRESENCE_IN) : idle;
  }
  // the directed ping: tap a bead on YOUR bracelet → THAT bead's person steps forward, spins to YOUR bead, lights + vibrates it.
  // pTarget is the person the tapped bead stands for; if omitted (e.g. a non-bead tap) fall back to the front person.
  /* SOS. Pressing the hub button is not a message to one person — it calls the whole circle in
     at once, every bracelet arriving with the bead that stands for YOU buzzing on their wrist.
     Deliberately does NOT go through callReceiver(), whose whole job is to keep exactly one
     receiver up front; here they all come. The frame opens on its own because gRecvPres hits 1. */
  function sosAll(owner) {
    const ownNode = GATHER_NODE[owner];
    let staggered = 0;
    for (let j = 1; j < GATHER_N; j++) {
      if (j === owner) continue;
      gCalled[j] = idle; gRing[j] = true;                       // all of them, together
      gTarget[j] = gSpin[j] + angDelta(gSpin[j], frontAngleOf[ownNode]);
      gSnapping[j] = true;                                      // each turns YOUR bead to the front
      const d = 0.06 * staggered++;                             // a beat apart so it reads as a wave, not a blink
      setTimeout(() => { gBuzz[j] = { node: ownNode, t0: idle, hue: GATHER_HUE[owner] }; }, d * 1000);
    }
    gConn = null;                                               // this is not a one-to-one bond
    gBuzz[owner] = { node: ownNode, t0: idle, hue: GATHER_HUE[owner] };
    try { if (navigator.vibrate) navigator.vibrate([0, 90, 70, 90, 70, 160]); } catch (e) {}
    buzzSound(GATHER_NOTE[owner], 0.11);
    setTimeout(() => buzzSound(GATHER_NOTE[owner] * 1.5, 0.09), 150);
    setTimeout(() => buzzSound(GATHER_NOTE[owner] * 2.0, 0.08), 300);
  }

  function gReach(owner, pTarget) {
    if (window.__coach) window.__coach.done("tap");   // coach: a real tap completes the Tap step
    const p = (pTarget != null && pTarget >= 0) ? pTarget : frontPerson(gSpin[owner]); if (p < 0) return;
    const ownNode = GATHER_NODE[owner];   // the sender's own bead — the single bead that lights on the other bracelet
    if (p === owner) { gBuzz[owner] = { node: ownNode, t0: idle, hue: GATHER_HUE[owner] }; buzz(); buzzSound(GATHER_NOTE[owner], 0.09); return; }
    callReceiver(p);
    buzzSound(GATHER_NOTE[p], 0.09);                                        // the touched bead answers with ITS person's distinct buzz
    gConn = { p, sNode: GATHER_NODE[p], rNode: ownNode, sHue: GATHER_HUE[p], rHue: GATHER_HUE[owner], pres: 0 };   // the bond glows at BOTH ends while together
    gBuzz[owner] = { node: GATHER_NODE[p], t0: idle, hue: GATHER_HUE[p] };   // YOUR bead for THEM lights, in their colour — the near end of the bond
    gTarget[p] = gSpin[p] + angDelta(gSpin[p], frontAngleOf[ownNode]); gSnapping[p] = true;
    setTimeout(() => { gBuzz[p] = { node: ownNode, t0: idle, hue: GATHER_HUE[owner] }; buzz(); buzzSound(GATHER_NOTE[owner] * 1.5, 0.07); }, PRESENCE_IN * 1000 * 0.75);   // the far end: YOUR bead lights on THEIR wrist as it arrives up-front
  }

  // ---- Echo audio: the same soft Web-Audio voice as the bead carousel — a sustained sine + 5.5 Hz vibrato
  //      (the "transmission" hum), plus two-oscillator bell charms for the send + the landing. ----
  let _actx = null;
  function audioCtx() {
    if (_actx) { if (_actx.state === "suspended") _actx.resume(); return _actx; }
    try { const AC = window.AudioContext || window.webkitAudioContext; if (AC) _actx = new AC(); } catch (e) { _actx = null; }
    return _actx;
  }
  function bell(freq, dur, vol) {
    const c = audioCtx(); if (!c) return;
    try {
      const t = c.currentTime, o = c.createOscillator(), o2 = c.createOscillator(), g = c.createGain();
      o.type = "sine"; o2.type = "sine"; o.frequency.value = freq; o2.frequency.value = freq * 2.005;   // shimmer
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(vol || 0.12, t + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t + (dur || 0.5));
      o.connect(g); o2.connect(g); g.connect(c.destination);
      o.start(t); o2.start(t); o.stop(t + (dur || 0.5) + 0.02); o2.stop(t + (dur || 0.5) + 0.02);
    } catch (e) {}
  }
  // BEAD TAP = a soft HEARTBEAT (lub-dub) at a per-bead pitch + rhythm, so each bead you touch feels DISTINCT.
  function buzzSound(freq, vol) {
    const c = audioCtx(); if (!c) return;
    const V = vol || 0.18, f = freq || 440;
    const base = 44 + (f % 130) * 0.045;                 // ~44–63 Hz thump body — distinct low pitch per bead
    const gap = 0.13 + (f % 40) * 0.0016;                // slight per-bead rhythm variation between the two beats
    const thump = (dt, pitch, amp, dur) => {
      try {
        const tt = c.currentTime + dt, o = c.createOscillator(), g = c.createGain();
        o.type = "sine"; o.frequency.setValueAtTime(pitch * 1.7, tt); o.frequency.exponentialRampToValueAtTime(pitch, tt + 0.05);   // pitch drop = a soft body "thud"
        g.gain.setValueAtTime(0.0001, tt); g.gain.exponentialRampToValueAtTime(amp, tt + 0.006); g.gain.exponentialRampToValueAtTime(0.0001, tt + dur);
        o.connect(g); g.connect(c.destination); o.start(tt); o.stop(tt + dur + 0.03);
      } catch (e) {}
    };
    thump(0, base, V, 0.14);                              // "lub" (S1) — the stronger first beat
    thump(gap, base * 1.12, V * 0.68, 0.12);             // "dub" (S2) — softer, a touch higher, ~150 ms later
  }
  // filtered-noise whoosh (air) — the fall / lift
  // the cutter: a HISS. Pure high-passed noise — a tonal oscillator read as a toy raygun,
  // and what a cutting head actually makes is escaping gas over the ablation.
  function laserSound(dur) {
    const c = audioCtx(); if (!c) return;
    try {
      const t = c.currentTime, n = Math.max(1, Math.floor(c.sampleRate * dur));
      const buf = c.createBuffer(1, n, c.sampleRate), d = buf.getChannelData(0);
      for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
      const src = c.createBufferSource(); src.buffer = buf;
      const hp = c.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = 2600;
      const bp = c.createBiquadFilter(); bp.type = "bandpass"; bp.Q.value = 0.6; bp.frequency.value = 5200;
      const g = c.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.02, t + 0.06);
      // the hiss breathes as the head works, and spits a little where it bites
      for (let k = 1; k * 0.09 < dur - 0.3; k++) {
        g.gain.linearRampToValueAtTime(0.013 + 0.014 * Math.random(), t + k * 0.09);
      }
      g.gain.linearRampToValueAtTime(0, t + dur);
      src.connect(hp); hp.connect(bp); bp.connect(g); g.connect(c.destination);
      src.start(t); src.stop(t + dur + 0.05);
    } catch (e) { /* audio is a nicety */ }
  }
  function noiseWhoosh(dur, f0, f1, vol) {
    const c = audioCtx(); if (!c) return;
    try {
      const t = c.currentTime, n = Math.max(1, Math.floor(c.sampleRate * dur)), buf = c.createBuffer(1, n, c.sampleRate), d = buf.getChannelData(0);
      for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
      const src = c.createBufferSource(); src.buffer = buf;
      const flt = c.createBiquadFilter(); flt.type = "bandpass"; flt.Q.value = 0.9;
      flt.frequency.setValueAtTime(f0, t); flt.frequency.exponentialRampToValueAtTime(f1, t + dur);
      const g = c.createGain();
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + dur * 0.35); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      src.connect(flt); flt.connect(g); g.connect(c.destination); src.start(t);
    } catch (e) {}
  }
  const dropWhoosh = () => noiseWhoosh(0.5, 820, 150, 0.05);    // the bracelet lets go and falls through air
  const dropRise = () => noiseWhoosh(0.34, 200, 620, 0.03);     // reverse-scroll: it lifts back up
  function dropThud() {                                          // the landing: a deep body + a bright bead clack
    const c = audioCtx(); if (!c) return;
    try {
      const t = c.currentTime, o = c.createOscillator(), g = c.createGain();
      o.type = "sine"; o.frequency.setValueAtTime(125, t); o.frequency.exponentialRampToValueAtTime(46, t + 0.13);
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.24, t + 0.006); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
      o.connect(g); g.connect(c.destination); o.start(t); o.stop(t + 0.32);
    } catch (e) {}
    noiseWhoosh(0.08, 2400, 600, 0.05);                          // the beads + clasp clack on impact
  }
  // a slight airy "reveal" whoosh + faint rising shimmer as a CAD assembly explodes open
  function explodeSound() {
    noiseWhoosh(0.55, 300, 1400, 0.03);
    const c = audioCtx(); if (!c) return;
    try {
      const t = c.currentTime, o = c.createOscillator(), g = c.createGain();
      o.type = "sine"; o.frequency.setValueAtTime(520, t); o.frequency.exponentialRampToValueAtTime(1250, t + 0.42);
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.018, t + 0.06); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
      o.connect(g); g.connect(c.destination); o.start(t); o.stop(t + 0.52);
    } catch (e) {}
  }
  // a very slight low ambient pad while the bracelet threads together (lazily built; gain follows the threading level)
  let _amb = null;
  function threadAmbient(level) {
    const c = audioCtx(); if (!c) return;
    if (!_amb) {
      if (level <= 0.001) return;                                // don't spin it up until threading actually starts
      try {
        const t = c.currentTime, g = c.createGain(); g.gain.value = 0;
        const lp = c.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 360; lp.Q.value = 0.4;
        const o1 = c.createOscillator(), o2 = c.createOscillator();
        o1.type = "triangle"; o1.frequency.value = 98; o2.type = "triangle"; o2.frequency.value = 147; o2.detune.value = 5;
        const flfo = c.createOscillator(), flg = c.createGain(); flfo.type = "sine"; flfo.frequency.value = 0.08; flg.gain.value = 110;
        flfo.connect(flg); flg.connect(lp.frequency);
        o1.connect(lp); o2.connect(lp); lp.connect(g); g.connect(c.destination);
        o1.start(t); o2.start(t); flfo.start(t); _amb = { g };
      } catch (e) { _amb = null; return; }
    }
    try { _amb.g.gain.setTargetAtTime(Math.max(0, level) * 0.05, c.currentTime, 0.2); } catch (e) {}
  }
  let _echoOsc = null, _echoGain = null, _echoLfo = null;
  function echoSoundStart(freq) {
    const c = audioCtx(); if (!c) return;
    try {
      const t = c.currentTime;
      _echoOsc = c.createOscillator(); _echoGain = c.createGain(); _echoLfo = c.createOscillator();
      _echoOsc.type = "triangle"; _echoOsc.frequency.value = freq;                        // softer than a pure-sine beep
      // gentle throb so the delay taps read as distinct ECHO repeats, not one flat tone
      const tg = c.createGain(); _echoLfo.type = "sine"; _echoLfo.frequency.value = 4.2; tg.gain.value = 0.03;
      _echoLfo.connect(tg); tg.connect(_echoGain.gain);
      // a filter that OPENS as the echo leaves → it evolves, not a static beep
      const lp = c.createBiquadFilter(); lp.type = "lowpass"; lp.Q.value = 4;
      lp.frequency.setValueAtTime(500, t); lp.frequency.exponentialRampToValueAtTime(2400, t + 0.55);
      // THE ECHO: a feedback delay — the tone repeats, fading + darkening, like it's ringing across the distance
      const delay = c.createDelay(1.0); delay.delayTime.value = 0.3;
      const fb = c.createGain(); fb.gain.value = 0.46;
      const damp = c.createBiquadFilter(); damp.type = "lowpass"; damp.frequency.value = 1500;
      _echoGain.gain.setValueAtTime(0.0001, t);
      _echoGain.gain.exponentialRampToValueAtTime(0.05, t + 0.09);
      _echoOsc.connect(lp); lp.connect(_echoGain);
      _echoGain.connect(c.destination);                                                   // dry
      _echoGain.connect(delay); delay.connect(damp); damp.connect(fb); fb.connect(delay);  // feedback loop → the repeats
      delay.connect(c.destination);                                                        // …fed to the output
      _echoOsc.start(t); _echoLfo.start(t);
    } catch (e) {}
  }
  function echoSoundStop() {
    const c = audioCtx(); if (!c || !_echoOsc) return;
    try {
      const t = c.currentTime;
      _echoGain.gain.cancelScheduledValues(t); _echoGain.gain.setValueAtTime(_echoGain.gain.value, t);
      _echoGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
      _echoOsc.stop(t + 0.33); _echoLfo.stop(t + 0.33);
    } catch (e) {}
    _echoOsc = null; _echoGain = null; _echoLfo = null;
  }

  // ECHO (press-and-hold): an audio waveform streams from the pressed bead across to the receiving bead.
  // Sender bead = the one at the front of the held bracelet (whom you selected); receiver bead = your bead
  // on THAT person's bracelet (it turns to receive, then lights when the stream lands).
  function startEcho(owner, pTarget) {
    if (window.__coach) window.__coach.done("hold");   // coach: a real hold completes the Hold step
    const p = (pTarget != null && pTarget >= 0) ? pTarget : frontPerson(gSpin[owner]); if (p < 0) return;
    const sNode = GATHER_NODE[p], rNode = GATHER_NODE[owner], note = GATHER_NOTE[owner];
    echoSoundStop();                                                                                          // cut any echo voice still ringing
    if (p === owner) { gBuzz[owner] = { node: rNode, t0: idle, hue: GATHER_HUE[owner] }; buzz(); bell(note, 0.5, 0.1); return; }   // reaching yourself → just a pulse + chime
    callReceiver(p);                                                                                          // step p forward from the background to receive
    gConn = { p, sNode, rNode, sHue: GATHER_HUE[p], rHue: GATHER_HUE[owner], pres: 0 };                       // the bond glows at BOTH ends while together
    gBuzz[owner] = { node: sNode, t0: idle, hue: GATHER_HUE[p] };                                            // YOUR bead for THEM lights, in their colour — the near end of the bond
    gTarget[p] = gSpin[p] + angDelta(gSpin[p], frontAngleOf[rNode]); gSnapping[p] = true;                    // receiver turns to face you
    gEcho = { from: owner, to: p, sNode, rNode, t0: idle, hue: GATHER_HUE[owner], note, arrived: false };
    bell(note, 0.4, 0.07);                                                                                    // soft "send" chime as it leaves
    echoSoundStart(note);                                                                                     // the transmission hums across
    try { if (navigator.vibrate) navigator.vibrate(30); } catch (e) {}                                       // a soft "sending" cue
  }
  // a bead's world position: its geometry centre (shared local) through that instance's live platform matrix
  function beadWorld(inst, node, out) { const plat = inst.platOf[node], c = beadGeomC[node]; if (!plat || !c) return null; return out.copy(c).applyMatrix4(plat.matrixWorld); }
  function drawEcho(g) {
    if (!echoCtx) return;
    echoCtx.setTransform(1, 0, 0, 1, 0, 0); echoCtx.clearRect(0, 0, echoCanvas.width, echoCanvas.height);
    if (!gEcho) return;
    const e = (idle - gEcho.t0) / ECHO_DUR;
    if (g < 0.9 || e >= 1) { echoSoundStop(); gEcho = null; return; }
    gatherGroup.updateMatrixWorld(true);
    const W = echoCanvas.clientWidth || 1, H = echoCanvas.clientHeight || 1;
    if (objectMode) { spin.updateMatrixWorld(true); model.localToWorld(_ew1.copy(beadAt[gEcho.sNode].pos).addScaledVector(beadAt[gEcho.sNode].out, 6 * MM)); }
    if ((!objectMode && !beadWorld(gatherInstances[gEcho.from], gEcho.sNode, _ew1)) || !beadWorld(gatherInstances[gEcho.to], gEcho.rNode, _ew2)) return;
    _ep.copy(_ew1).project(camera); if (_ep.z >= 1) return; const sx = (_ep.x * 0.5 + 0.5) * W, sy = (-_ep.y * 0.5 + 0.5) * H;
    _ep.copy(_ew2).project(camera); if (_ep.z >= 1) return; const rx = (_ep.x * 0.5 + 0.5) * W, ry = (-_ep.y * 0.5 + 0.5) * H;
    echoCtx.setTransform(echoCanvas.width / W, 0, 0, echoCanvas.width / W, 0, 0);   // draw in CSS px (square dpr)
    drawWaveStream(echoCtx, sx, sy, rx, ry, e, gEcho.hue);
    if (!gEcho.arrived && e > 0.34) { gEcho.arrived = true; gBuzz[gEcho.to] = { node: gEcho.rNode, t0: idle, hue: gEcho.hue }; bell(gEcho.note * 1.5, 0.55, 0.1); try { if (navigator.vibrate) navigator.vibrate(22); } catch (e2) {} }   // landed: resolve a fifth up on the receiver
  }
  // the waveform itself: a gently bowed channel from sender→receiver with audio-style bars; the stream first
  // REACHES across (front advancing s→r), then bright bands keep FLOWING toward the receiver for the duration.
  function drawWaveStream(ctx, sx, sy, rx, ry, e, hue) {
    const colour = "#" + (hue >>> 0).toString(16).padStart(6, "0");
    const dx = rx - sx, dy = ry - sy, len = Math.hypot(dx, dy) || 1, nx = -dy / len, ny = dx / len;
    const bow = Math.min(len * 0.14, 64), cx = (sx + rx) / 2 + nx * bow, cy = (sy + ry) / 2 + ny * bow;
    const bez = (t) => { const o = 1 - t; return [o * o * sx + 2 * o * t * cx + t * t * rx, o * o * sy + 2 * o * t * cy + t * t * ry]; };
    const tan = (t) => [2 * (1 - t) * (cx - sx) + 2 * t * (rx - cx), 2 * (1 - t) * (cy - sy) + 2 * t * (ry - cy)];
    const reach = Math.min(1, e * 3), gEnv = Math.sin(Math.min(e, 1) * Math.PI), N = Math.max(22, Math.floor(len / 8));
    ctx.save(); ctx.lineCap = "round"; ctx.shadowColor = colour; ctx.shadowBlur = 8;
    ctx.globalAlpha = 0.16 * gEnv; ctx.strokeStyle = colour; ctx.lineWidth = 1.3; ctx.beginPath();   // faint channel
    for (let k = 0; k <= N; k++) { const [bx, by] = bez((k / N) * reach); k ? ctx.lineTo(bx, by) : ctx.moveTo(bx, by); }
    ctx.stroke();
    for (let k = 0; k <= N; k++) {                                                                   // audio bars
      const t = k / N; if (t > reach) break;
      const [bx, by] = bez(t), [tgx, tgy] = tan(t), tl = Math.hypot(tgx, tgy) || 1, pnx = -tgy / tl, pny = tgx / tl;
      const voice = Math.abs(Math.sin(t * 41.3) * 0.55 + Math.sin(t * 83.7 + 1.1) * 0.45);            // irregular → reads as audio
      const ends = Math.sin(t * Math.PI), front = Math.min(1, (reach - t) * 10);                      // taper at both beads + at the advancing front
      const flow = 0.5 + 0.5 * Math.sin((t - e * 1.7) * TAU * 2.6);                                   // bright bands travel toward the receiver
      const amp = (2.5 + 13 * voice) * ends * front * gEnv;
      if (amp < 0.6) continue;
      ctx.globalAlpha = (0.2 + 0.6 * flow) * gEnv * front; ctx.lineWidth = 2.4;
      ctx.beginPath(); ctx.moveTo(bx - pnx * amp, by - pny * amp); ctx.lineTo(bx + pnx * amp, by + pny * amp); ctx.stroke();
    }
    ctx.restore();
  }

  // The hero's text hooks. This used to be initPhone(), which also collected every bead/hub mesh so
  // the phone story could hide and fly them; with that story gone the model simply renders whole, and
  // all that is left to capture is the sub-line the object phase cycles its copy through.
  function initHeroText() {
    subEl = $("#heroSub"); if (subEl && !subBase) subBase = subEl.innerHTML;
  }

  // the gather choreography: the main bracelet shrinks from centre, the copies slide IN FROM THE SIDES into a
  // compact 2×3 cluster, then each floats on its own gentle (unsynchronised) bob. Hero text fades.
  function updateGather(g) {
    if (!gatherGroup) return;
    renderer.toneMappingExposure = objectMode ? 1.12 : 1.12 + 0.62 * g;   // lift the matte beads out of the dark as they cluster
    if (objectMode && outro) { outro.style.opacity = "0"; outro.style.pointerEvents = "none"; }
    if (!objectMode && g > 0.0015 && outro) { const oo = clamp(1 - smooth(0.0, 0.18, g), 0, 1); outro.style.opacity = String(oo); outro.style.pointerEvents = oo > 0.5 ? "auto" : "none"; }
    let recvPres = 0;   // the strongest step-forward among the five receivers → the header yields + the frame opens
    let recvUp = 0, ringUp = false;
    for (let j = 1; j < GATHER_N; j++) { const pj = presenceEnv(idle - gCalled[j]); recvPres = Math.max(recvPres, pj); if (pj > 0.02) { recvUp++; ringUp = ringUp || gRing[j]; } }
    const many = objectMode ? ringUp : recvUp > 1;   // SOS: the whole circle at once, not one caller
    gRecvPres = recvPres; gManyUp = many;
    if (gConn) { gConn.pres = presenceEnv(idle - gCalled[gConn.p]); if (gConn.pres <= 0.001) gConn = null; }   // the bond lives while they're together
    if (gatherGuideEl) gatherGuideEl.style.opacity = objectMode ? "0" : String(clamp(smooth(0.42, 0.8, g) * (1 - recvPres), 0, 1));   // guide fades in as the bracelets settle, and yields when a receiver steps up top
    if (window.__coach && !objectMode) window.__coach.setGather(g);   // first-run coach marks: freeze-frame + walk the gestures once
    const show = g > 0.0015;
    // Normally the clones take over from the hero original. In OBJECT MODE we keep the ORIGINAL
    // visible instead, because the exploded-bead rig (setupExplode) lives on it — the clones have
    // no such rig. The gather group stays live so receivers can still be summoned; YOU's own clone
    // is simply held invisible (see the pres line below) so we are not drawing two bracelets.
    gatherGroup.visible = show; spin.visible = objectMode ? true : !show;
    // These hosts are killed once the clones take over, so callouts can't float over the wrong
    // bracelet. OBJECT MODE is the exception for #beadLabels AND #beadWords: both run on the
    // ORIGINAL bracelet there — the bead reveal's callouts, and the "Technology hidden in
    // jewelry." words that rise from behind each bead as it comes round. Leaving #beadWords out
    // of this exception zeroed the host, so the words were computing and positioning correctly
    // every frame while rendering completely invisible.
    const keepInObject = { "#beadLabels": 1, "#beadWords": 1 };
    for (const id of ["#hubLabels", "#beadLabels", "#beadWords"]) {
      const h = $(id); if (!h) continue;
      h.style.opacity = (show && !(objectMode && keepInObject[id])) ? "0" : "";
    }
    if (!show) return;
    camera.updateMatrixWorld(true);
    const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);   // screen-right
    const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);      // screen-up
    // YOU (bracelet 0) is the big central stage. The other five wait small + dim in a ring BEHIND it; only the one
    // you REACH steps forward (glowing + buzzing) to receive, then recedes back into the background.
    const RN = GATHER_N - 1;
    const portrait = camera.aspect < 1;   // mobile → receivers top/bottom; desktop → receivers ring AROUND YOU (sides)
    camera.getWorldDirection(_gfwd);                                                    // into the scene (away from camera) — depth axis
    const eIn = smooth(0.06, 0.7, g);
    const entr = objectMode ? 1 : eIn * eIn * (3 - 2 * eIn);          // the whole stage blooms in as g→1; object mode is already 'there'
    if (objectMode) litBeads(beadLights, 0, 1);   // the hero bracelet answers a tap on the bead you touched
    for (let i = 0; i < GATHER_N; i++) {
      const inst = gatherInstances[i];
      // ping envelope, up front so the vibrate rides it: expire at 0.7s, half-sine pulse meanwhile
      const b = gBuzz[i];
      if (b && (idle - b.t0) / 0.7 >= 1) gBuzz[i] = null;
      const bb = gBuzz[i];
      const pl = bb ? Math.sin(Math.min((idle - bb.t0) / 0.7, 1) * Math.PI) : 0;
      // ---- POSE + FADE: YOU is always here; the others are INVISIBLE in the background and fade in only as they
      //      step forward to receive (opacity == presence), then fade back out and vanish. ----
      const pres = (i === 0) ? (objectMode ? 0 : 1) : presenceEnv(idle - gCalled[i]);   // object mode draws the ORIGINAL, so YOU's clone stays hidden
      inst.pivot.visible = pres > 0.004;
      if (!inst.pivot.visible) { inst._shakeNode = -1; continue; }   // fully faded out → skip (nothing to draw)
      for (const m of inst.mats) m.opacity = pres;
      // In the object phase the bracelet is not labelled — it is simply the piece. The names
      // belong to the cluster further down, where they identify who is who.
      if (objectMode && inst.engMat) inst.engMat.opacity = 0;                   // EVERY part crosses the same hashed-alpha coverage together → the bracelet dissolves in/out as ONE unit
      if (inst.basinMat) inst.basinMat.opacity = pres;               // the button (not in `mats`) fades on the same uniform curve
      // RECEIVER PARITY: lift ONLY a summoned receiver's bead bodies with a faint warm self-glow (× presence), so DAD
      // reads as bright as YOU even sitting low in the dark. YOU (i===0) is exempt — it already basks in the warm pool.
      if (inst.bodyMat) { inst.bodyMat.emissive.setHex(0x3a2a12); inst.bodyMat.emissiveIntensity = (i === 0 ? 0 : GATHER_RECV_LIFT) * pres; }
      let U, R, F, pivScale;
      if (i === 0) {
        U = 0; R = 0; F = 0;                                                             // YOU stays dead-centre + bright
        pivScale = objectMode ? 1 : lerp(1, GATHER_YOU_SCALE, entr);   // object mode: stay exactly the hero bracelet's size                                       // SEAMLESS hand-off (#4): enters at the hero bracelet's EXACT size (1), eases to YOU's cluster size — no pop-in
      } else {
        const th = (i - 1) * (TAU / RN) + Math.PI / RN;                                  // its fixed slot on the ring
        // WHERE it settles: PORTRAIT → directly above/below YOU (narrow screen); LANDSCAPE → around YOU, out to the
        // SIDES at its own ring angle. Its slot never changes — it's simply revealed there.
        let tU, tR;
        if (portrait && many) { tU = Math.cos(th) * GATHER_RECV_V * 1.02; tR = Math.sin(th) * GATHER_RECV_H * 0.40; }
        else if (portrait) { tU = (Math.cos(th) >= 0 ? 1 : -1) * GATHER_RECV_UP; tR = 0; }
        else { tU = Math.cos(th) * GATHER_RECV_V; tR = Math.sin(th) * GATHER_RECV_H; }
        if (objectMode) [tU, tR] = gRing[i] ? RING_AT[i] : [-PAIR_DROP, 0];
        // SUBTLE reveal — the bracelet was ALWAYS there; pressing just reveals it. NO travel: it holds its slot and
        // fades in (opacity == pres), with only a whisper of scale + a hair of depth. Never dragged in from afar.
        U = tU; R = tR;
        F = lerp(0.16, -GATHER_RECV_FWD, pres);                                          // a hair back → settles level
        pivScale = (objectMode ? (gRing[i] ? RING_SCALE : 1) : GATHER_RECV_SCALE) * lerp(0.93, 1, pres) * entr;
      }
      const amp = GATHER_FLOAT * modelR * entr;                                          // barely-there float
      const uu = U * modelR * entr + Math.sin(idle * GATHER_FSPEED[i] + GATHER_FPHASE[i]) * amp;
      const rr = R * modelR * entr + Math.sin(idle * GATHER_FSPEED2[i] + GATHER_FPHASE2[i]) * amp;
      const ff = F * modelR * entr;
      inst.pivot.position.set(up.x * uu + right.x * rr + _gfwd.x * ff, up.y * uu + right.y * rr + _gfwd.y * ff, up.z * uu + right.z * rr + _gfwd.z * ff);
      inst.pivot.scale.setScalar(pivScale);
      inst.pivot.quaternion.identity();
      // VIBRATE: a ping shakes ONLY the reached bead (its cap + base + symbol meshes)
      const shakeNode = bb ? bb.node : -1;
      if (inst._shakeNode !== shakeNode && inst._shakeNode >= 0) {
        const prev = inst.beadMeshes[inst._shakeNode]; if (prev) for (const bm of prev) bm.mesh.position.copy(bm.base);
      }
      inst._shakeNode = shakeNode;
      if (bb) {
        const sd = Math.max(0, 1 - (idle - bb.t0) / 0.42), k = GATHER_SHAKE * modelR * sd * sd;   // strongest at the hit, gone by ~0.42s
        const dx = Math.sin(idle * 88.0) * k, dy = Math.sin(idle * 97.0 + 1.3) * k, dz = Math.sin(idle * 105.0 + 2.6) * k;
        const meshes = inst.beadMeshes[bb.node];
        if (meshes) for (const bm of meshes) bm.mesh.position.set(bm.base.x + dx, bm.base.y + dy, bm.base.z + dz);
      }
      // spin: drag → momentum → SNAP to the nearest bead's front
      if (gDragging === i) { /* live drag sets gSpin */ }
      else if (gSnapping[i]) { const d = angDelta(gSpin[i], gTarget[i]); gSpin[i] += d * 0.2; if (Math.abs(d) < 0.003) { gSpin[i] = gTarget[i]; gSnapping[i] = false; } }
      else if (Math.abs(gVel[i]) > 0.0004) { gSpin[i] += gVel[i]; gVel[i] *= 0.92; if (Math.abs(gVel[i]) < 0.006) { gVel[i] = 0; gSnapTo(i); } }
      inst.spin.rotation.y = gSpin[i];
      // GRAVITY-DROP REBOUND (YOU only, on landing): every bead + the hub + the loose thread settles with its OWN
      // damped spring, staggered so they rebound slightly OUT OF SYNC like real loose beads. Weighty & subtle — small
      // amplitudes, quick decay, one main compression. World-up is mapped into the bracelet's spun local frame.
      if (i === 0) {
        const itau = (gLast - DROP_FALL) / (1 - DROP_FALL);
        if (gLast < 0.985 && itau > 0) {                                        // IMPACT: unsynchronized rebound + a real thread whip
          inst.mc.updateWorldMatrix(true, false);
          inst.mc.getWorldQuaternion(_dropQ); _dropQ.invert();
          _dropUp.set(0, 1, 0).applyQuaternion(_dropQ);                         // world-up in the bracelet's spun local frame
          const A = DROP_IMPACT * modelR;                                       // itau: 0 at impact → 1 by the settle; one compression + rebound, then rest
          for (const node in inst.beadMeshes) {                                  // beads: staggered freq + phase per node → they settle OUT OF SYNC
            const n = +node, off = -A * 0.5 * Math.exp(-3.2 * itau) * Math.sin((6.5 + (n % 4) * 0.8) * itau + n * 0.7);
            for (const bm of inst.beadMeshes[node]) bm.mesh.position.copy(bm.base).addScaledVector(_dropUp, off);
          }
          const hubOff = -A * 0.55 * Math.exp(-2.8 * itau) * Math.sin(5.0 * itau + 0.4);   // hub: heavier, slower, its own phase
          for (const bm of inst.hubMeshes) bm.mesh.position.copy(bm.base).addScaledVector(_dropUp, hubOff);
          // THREAD WHIP: the clasp rope genuinely BENDS — a travelling wave runs down the tail (root barely moves, the
          // free tip whips DOWN + curls, and LASHES sideways). Vertices displace along world-up (whip) + a lateral axis
          // (lash), each weighted toward the free tip and phase-shifted so the tail curls in an arc, not a straight kick.
          _dropSide.set(1, 0, 0).applyQuaternion(_dropQ);
          const WA = DROP_WHIP * modelR, LA = DROP_LASH * modelR;
          const wamp = (t) => -WA * Math.pow(t, 1.7) * Math.exp(-1.5 * itau) * Math.sin(6.2 * itau + 2.7 * t);
          const lamp = (t) => LA * Math.pow(t, 2.0) * Math.exp(-1.3 * itau) * Math.sin(4.7 * itau + 3.4 * t + 0.9);   // lateral lash — lags the whip, curls to the side
          for (const st of inst.threadStrands) {
            const a = st.geo.attributes.position.array, base = st.base, tA = st.tArr;
            for (let v = 0, nn = tA.length; v < nn; v++) { const t = tA[v], wo = wamp(t), lo = lamp(t), k = v * 3;
              a[k] = base[k] + _dropUp.x * wo + _dropSide.x * lo; a[k + 1] = base[k + 1] + _dropUp.y * wo + _dropSide.y * lo; a[k + 2] = base[k + 2] + _dropUp.z * wo + _dropSide.z * lo; }
            st.geo.attributes.position.needsUpdate = true;
          }
          for (const bd of inst.threadBeads) bd.mesh.position.copy(bd.base).addScaledVector(_dropUp, wamp(bd.t)).addScaledVector(_dropSide, lamp(bd.t));
          inst._whipped = true;
        } else {                                                                // falling (rigid) OR dwell (rest): beads + hub to base; un-bend the rope ONCE
          if (gLast < 0.985) for (const node in inst.beadMeshes) for (const bm of inst.beadMeshes[node]) bm.mesh.position.copy(bm.base);
          for (const bm of inst.hubMeshes) bm.mesh.position.copy(bm.base);
          if (inst._whipped) {
            for (const st of inst.threadStrands) { st.geo.attributes.position.array.set(st.base); st.geo.attributes.position.needsUpdate = true; }
            for (const bd of inst.threadBeads) bd.mesh.position.copy(bd.base);
            inst._whipped = false;
          }
        }
      }
      // every light scales by `pres`, so a bracelet fades in and out as ONE unit
      litBeads(inst.lights, i, pres);
    }
    // point the coach at the ACTUAL front bead of the YOU bracelet (only while it's asking) — a halo lands right on it
    if (window.__coach && window.__coach.needTarget && gatherInstances.length) {
      gatherGroup.updateMatrixWorld(true);
      const node = GATHER_NODE[frontPerson(gSpin[0])];
      if (beadWorld(gatherInstances[0], node, _cw)) {
        _cw2.copy(_cw).addScaledVector(right, 0.2 * GATHER_SCALE * modelR);   // a bead-radius offset → the halo's on-screen size
        const rect = canvas.getBoundingClientRect();
        _cw.project(camera); _cw2.project(camera);
        const sx = rect.left + (_cw.x * 0.5 + 0.5) * rect.width, sy = rect.top + (-_cw.y * 0.5 + 0.5) * rect.height;
        const rx = rect.left + (_cw2.x * 0.5 + 0.5) * rect.width, ry = rect.top + (-_cw2.y * 0.5 + 0.5) * rect.height;
        window.__coach.setTarget(sx, sy, Math.hypot(rx - sx, ry - sy));
      }
    }
    drawEcho(g);
    canvas.style.cursor = g > 0.92 ? "grab" : "default";
  }

  function build() {
    orient.add(model);
    // The file is already centred: beads and hub on the axis, the beads' own middle at y = 0. Size the
    // piece on those; the cord tails hang lower and only matter for how far down it reaches.
    model.updateMatrixWorld(true);
    const box = new THREE.Box3(), all = new THREE.Box3(), one = new THREE.Box3();
    model.traverse((o) => { if (!o.isMesh) return; one.setFromObject(o); all.union(one); if (!/^CORD_/.test(o.name)) box.union(one); });
    const size = box.getSize(new THREE.Vector3());
    modelR = Math.max(size.x, size.y, size.z) * 0.5;
    modelHalfY = -all.min.y;                          // how far below its middle the piece hangs
    // The piece's real radius about the spin axis, measured HERE and cached forever: at this
    // moment the model is centred and nothing else exists yet (no cut caps, no laser rig, no
    // reveal staging), which is what made every later measurement unreliable. modelR alone is
    // half the max DIMENSION, and the hub makes the ring wider than that at some angles — the
    // case sized on modelR let the piece poke through the glass.
    let rr2 = 0;
    const _mv = new THREE.Vector3();
    model.traverse((o) => {
      if (!o.isMesh || !o.geometry || !o.geometry.attributes || !o.geometry.attributes.position) return;
      const pa = o.geometry.attributes.position;
      const st = pa.count > 60000 ? 3 : 1;
      for (let i = 0; i < pa.count; i += st) {
        _mv.fromBufferAttribute(pa, i).applyMatrix4(o.matrixWorld);
        const d2 = _mv.x * _mv.x + _mv.z * _mv.z;
        if (d2 > rr2) rr2 = d2;
      }
    });
    modelRingR = Math.max(Math.sqrt(rr2), modelR);
    // Depth precision: the camera shipped with near 0.01 / far 1000 — a 100,000:1 range that
    // starves the depth buffer, and on phones the beads' bright internal plates won pixels
    // THROUGH the closed shells ("the bead looks like it leaks"). Scale the planes to the
    // scene: everything lives within a few modelR of the origin.
    camera.near = modelR * 0.04;
    camera.far = modelR * 60;
    camera.updateProjectionMatrix();

    const ground = new THREE.Mesh(new THREE.PlaneGeometry(modelR * 40, modelR * 40), new THREE.ShadowMaterial({ opacity: 0.2 }));
    ground.rotation.x = -Math.PI / 2; ground.position.y = -modelR * 1.15; ground.receiveShadow = true; scene.add(ground);
    groundMesh = ground;   // box mode hides it — its shadow plane would otherwise hang mid-air inside the vitrine

    ready = true;
    // pay the designer's build + shader compile while nobody is waiting (see prewarmDesigner)
    const _idle = window.requestIdleCallback || ((fn) => setTimeout(fn, 1));
    if (!new URLSearchParams(location.search).has("noprewarm")) whenHeroSeen(() => setTimeout(() => _idle(() => prewarmDesigner(), { timeout: 4000 }), 2500));   // ?noprewarm=1 isolates the prewarm when diagnosing framing
    if (loaderEl) loaderEl.classList.add("hide");
    poster.classList.add("hide");
    section.classList.add("live3d");   // light-mode overlays that rely on the canvas occluding them key off this
    // NOTE: the first render is kicked from the loader callback, AFTER setupExplode(), not here.
    // The object phase arms its turn off beadAsm.frontY, so a frame drawn before that rig exists
    // would paint at SPIN_PHASE and then visibly snap ~53° on the next one.
  }

  // ---- overlay ----
  const intro = $("#heroIntro"), outro = $("#heroOutro"), cue = $("#heroCue");
  const heroCta = $("#heroCta");   // the opening CTAs, pinned bottom-centre; fades with the intro copy
  const cutEl = $("#heroCut");     // full-bleed black, dipped through the object → threading cut
  const gatherGuideEl = $("#gatherGuide");
  const capWrap = $("#heroCaption"), capK = capWrap?.querySelector(".hc-kicker"), capT = capWrap?.querySelector(".hc-title"), capL = capWrap?.querySelector(".hc-line");
  // Scene-tied hero narrative — captions are PINNED to what the bracelet is doing (not spread evenly), so each
  // idea lands while the visual proves it: the bead opens → "alive / you touch it, it answers"; the spin →
  // "a bead per person", then "every symbol means something"; the hub opens → "the core". One screen-free line
  // per moment, never a spec dump. Claim discipline: descriptive only — no battery hours, no waterproof rating,
  // no GPS here until the specs are shippable (see the hub copy + the spec-claims note).
  const SCENE = {
    bead:    { k: "Alive in your hand",   t: "Touch it. It answers.",         l: "A gold plate beneath each symbol feels your touch, and answers in light, a soft pulse, and a voice." },
    person:  { k: "One bead, one person", t: "Everyone gets their own.",      l: "Not one screen for everyone. Each person you love lives on their own bead. Nothing else is built this way." },
    symbols: { k: "Adinkra",              t: "Every symbol means something.", l: "Each bead is engraved with an Adinkra symbol: endurance, return, the bonds that hold people together." },
    hub:     { k: "The core",             t: "Everything, quietly inside.",   l: "The battery, the sound, the mic, the brains: sealed into a hub small enough to forget you're wearing." },
  };
  function overlay(p, rawP, gd = 0) {    // p == anim (de-dwelled); rawP == raw scroll (keeps advancing through dwells); gd == drop progress
    // Fade the intro on RAW scroll, not anim. The bead explodes at its natural front (early), and anim
    // FREEZES during that dwell — so an anim-based fade would leave the intro frozen on top of the
    // explosion. Raw scroll keeps moving, so the copy clears before the bead opens.
    const introOp = 1 - smooth(0.035, 0.085, rawP == null ? p : rawP);
    if (intro) intro.style.opacity = introOp;
    if (cue) cue.style.opacity = introOp;
    if (heroCta) { heroCta.style.opacity = introOp; heroCta.style.pointerEvents = introOp > 0.5 ? "auto" : "none"; }
    section.style.setProperty("--intro-op", String(introOp));   // light-mode hero veil fades WITH the intro copy
    const outOp = smooth(0.9, 0.99, p) * (1 - smooth(0.04, 0.34, gd));   // "Five people" rises at the settle, then fades as the drop plays
    // the touch-demo takes over the outro fade once you scroll into it (suppressOutro); default off = unchanged
    if (outro && !(window.__hero && window.__hero._suppressOutro)) { outro.style.opacity = outOp; outro.style.pointerEvents = outOp > 0.5 ? "auto" : "none"; }
    // bottom prose captions removed: the exploded-bead callouts (TOUCH/LIGHT/A pulse), the
    // on-bead words ("Everyone gets their own"), and the hub component labels carry the story.
    if (capWrap) capWrap.style.opacity = "0";
  }

  let ready = false, progress = 0, target = 0, idle = 0, inView = true;
  // Behind the landing on /, the designer extras (board GLBs, vitrine, CSG) wait until the hero has
  // actually been on screen, so a visitor who only taps Preorder never downloads them (review).
  let heroSeen = !behindLanding;
  const seenQueue = [];
  const whenHeroSeen = (fn) => { if (heroSeen) fn(); else seenQueue.push(fn); };
  function onScroll() {
    // Plain mapping: the hero's travel is the timeline. [0..OBJECT_FRAC] the object phase,
    // beyond it the box segment — the render loop watches `progress` cross the boundary and
    // plays the fold (or its reverse) on its own clock. No locks, no gesture interception:
    // the designer is a place you scroll into and out of like any section.
    const rect = section.getBoundingClientRect();
    const total = section.offsetHeight - window.innerHeight;
    target = total > 4 ? clamp(-rect.top / total, 0, 1) : 0;
  }
  function resize() {
    // size to the canvas's ACTUAL displayed box, not window.innerHeight — on mobile the URL bar makes
    // innerHeight taller than the 100dvh canvas, and a taller buffer squished into a shorter box stretches
    // the render (beads go wide). Matching the buffer aspect to the display box keeps spheres round.
    const w = canvas.clientWidth || section.clientWidth || window.innerWidth || 1280;
    const h = canvas.clientHeight || window.innerHeight || 800;
    renderer.setSize(w, h, false); measureSeat(w, h); measureCase(true); camera.clearViewOffset(); camera.aspect = w / h; camera.updateProjectionMatrix();
    composer.setSize(w, h);
    if (coarse && bloomPass) bloomPass.setSize(Math.max(1, Math.round(w * 0.6)), Math.max(1, Math.round(h * 0.6)));   // bloom is a mip blur — 0.6x is invisible and saves a real pass on phones
    if (volSmoke) { const dbs = renderer.getDrawingBufferSize(new THREE.Vector2()); volSmoke.setSize(dbs.x, dbs.y); }
    sizeEchoCanvas();
  }
  // a 2-D overlay (over the WebGL canvas) the Echo waveform stream is drawn onto, sized to the same displayed box
  function makeEchoCanvas() {
    if (echoCanvas) return;
    echoCanvas = document.createElement("canvas"); echoCanvas.setAttribute("aria-hidden", "true");
    echoCanvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:4;";
    (canvas.parentElement || document.body).appendChild(echoCanvas);
    echoCtx = echoCanvas.getContext("2d");
    sizeEchoCanvas();
  }
  function sizeEchoCanvas() {
    if (!echoCanvas) return;
    const w = echoCanvas.clientWidth || canvas.clientWidth || 1, h = echoCanvas.clientHeight || canvas.clientHeight || 1;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    echoCanvas.width = Math.round(w * dpr); echoCanvas.height = Math.round(h * dpr);
  }

  // MSAA render target so alphaToCoverage (the one-unit bracelet fade) resolves to a SMOOTH dissolve, not a dither.
  const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: coarse ? 4 : 8 }));   // HalfFloat = HDR, matching the default composer live uses → ACES desaturates the bright emissive to white (not clamped amber); samples = MSAA for the alphaToCoverage fade
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.22, 0.7, 0.86); // soft gold glints
  bloomPass = bloom;
  /* Out of the box this pass adds alpha as well as light to every empty pixel, which laid a gray film
     over the page behind the canvas. Keep the light, leave the alpha alone. */
  Object.assign(bloom.blendMaterial, { blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor });
  composer.addPass(bloom);
  composer.addPass(new OutputPass());

  /* Cross-fade the object phase's three lines through the hero's own sub-line, so nothing new
     is added to the layout. Restores the original copy the moment the phase ends. */
  function cycleObjectLine(on) {
    if (!subEl) return;
    if (!on) {
      if (subIdx !== -1) { subEl.innerHTML = subBase; subEl.style.opacity = ""; subIdx = -1; }
      return;
    }
    const t = idle % (OBJ_LINES.length * OBJ_SPAN);
    const i = Math.floor(t / OBJ_SPAN), u = t - i * OBJ_SPAN;
    if (i !== subIdx) {
      subIdx = i;
      subEl.innerHTML = OBJ_LINES[i][0] + ' <span class="gold-ink">' + OBJ_LINES[i][1] + "</span>";
    }
    const op = u < OBJ_IN ? u / OBJ_IN
             : u < OBJ_IN + OBJ_HOLD ? 1
             : Math.max(0, 1 - (u - OBJ_IN - OBJ_HOLD) / OBJ_OUT);
    subEl.style.opacity = String(op);
  }

  /* THE ONE BEAD THAT OPENS — keyed to the TURN, not to a clock. akoma_ntoaso splits open only as
     it comes round to face you, is fully open dead-front, and is closed again before it swings
     away. So the reveal is something the rotation brings you rather than something that happens at
     the object.

     The input is the signed angle from the current turn to the angle that faces that bead
     (beadAsm.frontY): it sweeps +OBJ_EX_WIN -> 0 -> -OBJ_EX_WIN as the bead passes front, and
     anything beyond that window is off-frame and closed.

     IMPORTANT: `_e` is NOT "how open" — updateExplode carries its OWN open/hold/close envelope
     across e = 0 -> 1 (tilt up by .28, split out by .46, hold to .66, reassemble by .9). So e = 1
     is CLOSED AGAIN, not open. What this returns is therefore a RAMP through that envelope, with
     the segments placed so the fully-open hold straddles u = 0.5 — dead-front. Both ends of the
     sweep land on a closed state, which is also why the ±π wrap on the far side is invisible. */
  const OBJ_TURN = 0.16;                       // rad/s — the object's slow turn
  /* THE INTRO — a one-time cinematic opening with its own clocks and its own camera:
       P0 overhead: top-down on the ring, "First beaded technology" centred inside it
       P1 dive:     drop to the akoma bead as it eases to the front
       P2 explode:  the bead opens, and hangs open
       P3 zoomout:  pull back to the standard framing while the line types
       cruise:      the familiar clockwise turn ramps in, headline fades up
     The spin rate is DIFFERENT in every phase (near-still, steering, frozen, easing) — the
     uniform-pace turn is exactly what this breaks. Skippable by any fresh gesture; runs once
     (localStorage); reduced-motion and /customize go straight to cruise. */
  const INTRO_KEY = "makoma-intro-v1";
  const cine = { phase: null, t: 0, rate: 1, typeN: 0 };
  let seqRate = 1;               // the 6-beads sequence's own brake on the turn
  const INTRO_DUR = { P0: 3.0, P1: 1.5, P2: 2.2, P3: 2.6 };
  const introCenterEl = $("#introCenter"), introTypeEl = $("#introType");
  const INTRO_LINE = "Technology hidden in jewelry";
  // -1 = CLOCKWISE from the viewer: front beads travel right-to-left, so each glued word's
  // successor enters to its RIGHT and an overlap reads left-to-right, the way a sentence does.
  // (+1 spelled every pair backwards on screen.) Everything direction-dependent — the drift,
  // the arm offset, the reveal envelope's sweep, and the word->bead assignment — keys off this.
  const OBJ_DIR = -1;
  const OBJ_EX_WIN = 0.95;                     // rad (~54°) either side of dead-front that counts as "in frame"
  const OBJ_EX_LEAD = 0.30;                    // rad of closed turning before the bead first swings in (~2 s)
  let objTurn = SPIN_PHASE, objTurnPrev = 0, objTurnArmed = false;
  let filmLock = false;   // film capture: freeze the non-looping breathers + hand the turn to nudgeTurn
  const OBJ_EX_SEG = [
    [0.00, 0.10, 0,    0   ],   // swinging in — still shut
    [0.10, 0.35, 0,    0.46],   // tilt up + split out
    [0.35, 0.62, 0.46, 0.66],   // held open, straddling dead-front
    [0.62, 0.88, 0.66, 1   ],   // reassemble + tilt back
    [0.88, 1.00, 1,    1   ]    // swinging away — shut again (e = 1 is assembled)
  ];
  function objExplodeEnv(d) {
    const u = clamp((OBJ_EX_WIN - d) / (2 * OBJ_EX_WIN), 0, 1);
    for (const [u0, u1, e0, e1] of OBJ_EX_SEG) {
      if (u >= u1) continue;
      return e0 === e1 ? e0 : e0 + (e1 - e0) * smooth(u0, u1, u);
    }
    return 1;
  }

  function update(rawP0) {
    // The object phase owns the first OBJECT_FRAC of scroll; everything that follows is the
    // original timeline, rescaled into the remainder so its tuning still holds.
    const objP = clamp(rawP0 / OBJECT_FRAC, 0, 1);
    const inObject = objP < 1;
    // The object phase owns the turn below OBJECT_FRAC and the timeline owns it above — the
    // hand-off is a hard switch, and with the designer no longer parked on that boundary the
    // scroll now actually crosses it. #heroCut dips to black through the crossing to cover it.
    if (cutEl) {
      const dip = smooth(OBJECT_FRAC - 0.045, OBJECT_FRAC, rawP0) * (1 - smooth(OBJECT_FRAC, OBJECT_FRAC + 0.045, rawP0));
      cutEl.style.opacity = String(dip * 0.92);
    }
    // THE OBJECT. Do not reconstruct a bracelet here — the timeline already produces a
    // perfectly assembled one at the end of its threading/settle run (hub in place, cord
    // closed, every bead restored, camera in the tuned product-shot framing). So the object
    // phase simply RENDERS THAT STATE and turns it. Rebuilding it by hand is what dropped the
    // hub (the bead map held beads only) and glitched akoma_ntoaso (setupExplode reparents its
    // meshes, so restoring them from a saved base position cannot put it back).
    const rawP = inObject ? HERO_FRAC
                          : clamp((rawP0 - OBJECT_FRAC) / (1 - OBJECT_FRAC), 0, 1);
    // scroll timeline: [0..HERO_FRAC] the hero anim (threading → reveals → settle) →
    // [HERO_FRAC..GATHER_END] the gather → dwell to 1. (The phone story used to own the front of it.)
    const p = clamp(rawP / HERO_FRAC, 0, 1);
    const gather = Math.max(0, Math.min(1, (rawP - HERO_FRAC) / (GATHER_END - HERO_FRAC)));   // scroll into the gather zone — now only ARMS/triggers the drop
    // TIME-BASED DROP: a tiny scroll past "Five people" TRIGGERS the fall, which then plays out on its OWN clock (idle)
    // as one sudden motion — instead of the fall being scroll-scrubbed frame-by-frame (which read as a "frozen" drop).
    // BIDIRECTIONAL TIME-BASED DROP: a tiny scroll past the caption sets the target (past → 1 fall, back → 0 rise); gd
    // eases there on its OWN clock, so the fall plays as one sudden motion AND reverse-scroll smoothly REWINDS it.
    const dTgt = gather > DROP_TRIGGER ? 1 : 0;
    const ddt = Math.min(0.1, Math.max(0, idle - _dropPrevIdle)); _dropPrevIdle = idle;        // per-frame idle delta (clamped for tab-switch safety)
    if (dropGd < dTgt) dropGd = Math.min(1, dropGd + ddt / DROP_TIME);
    else if (dropGd > dTgt) dropGd = Math.max(0, dropGd - ddt / DROP_REV);
    const gd = dropGd;                                                                         // 0 = up on the hero table → 1 = fully landed
    const fg = Math.max(0, (gd - DROP_HOLD_F) / (1 - DROP_HOLD_F));                             // fall+bounce progress (stays 0 through the hold)
    gLast = fg;
    if (fg > _prevFg) {                                                                         // forward drop → whoosh as it lets go, thud when it lands
      if (_prevFg < 0.02 && fg >= 0.02) dropWhoosh();
      if (_prevFg < DROP_FALL && fg >= DROP_FALL) dropThud();
    } else if (fg < _prevFg && _prevFg >= 0.02 && fg < 0.02) dropRise();                        // reverse-scroll → a soft lift whoosh
    _prevFg = fg;
    // each reveal "steals" a dwell of scroll where spin + threading FREEZE while it opens & reassembles. Walk the
    // dwells (sorted by pE) to map raw scroll p -> animation progress + each reveal's local explode phase e.
    let anim = p;
    for (const rv of reveals) rv._e = 0;
    if (reveals.length) {
      const totalW = reveals.reduce((s, rv) => s + rv.W, 0), r = 1 / (1 - totalW);
      let remaining = p, a = 0;
      for (const rv of reveals) {
        const gap = (rv.pE - a) / r;                       // scroll to advance anim from a up to this reveal's pE
        if (remaining <= gap) { a += remaining * r; remaining = 0; break; }
        remaining -= gap; a = rv.pE;
        if (remaining <= rv.W) { rv._e = remaining / rv.W; remaining = 0; break; }   // inside this dwell
        remaining -= rv.W;                                 // past it (reassembled), keep walking
      }
      if (remaining > 0) a += remaining * r;
      anim = clamp(a, 0, 1);
    }
    // OBJECT PHASE: the finished bracelet turns, and the ONE bead that opens does so as it comes
    // round — the hero's own exploded-bead rig, not a second one. Both the turn and the explode
    // phase are worked out HERE, before the updateExplode pass below, because that pass resets
    // every reveal's _e to 0 each frame (so a later assignment is silently discarded) AND reads
    // spin's orientation to decide which way to tilt the assembly.
    // beadAsm.presentSpin is null, so updateExplode never seizes the spin for its own staging: the
    // bead tilts its axis up and splits flat while the piece keeps turning at a constant rate.
    if (inObject) {
      // Arm the turn just SHORT of the window the first time in, so the hero opens on a whole,
      // assembled piece and the bead swings in about two seconds later. Left at SPIN_PHASE it
      // starts 0.33 rad from front — INSIDE the window — so the very first frame would already be
      // a half-split bead. (SPIN_PHASE is tuned for the threading timeline, not for this.)
      if (!objTurnArmed && beadAsm) { objTurnArmed = true; objTurn = beadAsm.frontY - OBJ_DIR * (OBJ_EX_WIN + OBJ_EX_LEAD); objTurnPrev = idle; }

      if (!filmLock) objTurn += Math.min(0.1, Math.max(0, idle - objTurnPrev)) * OBJ_TURN * OBJ_DIR * cine.rate * seqRate;   // own accumulator, so the entry phase can be set without a jump; filmLock hands the turn to nudgeTurn so a capture sums to EXACTLY 2*pi
      objTurnPrev = idle;
      if (beadAsm) {
        beadAsm._e = cine.phase
          ? introExplodeE()                                     // the intro scripts the opening itself
          : objExplodeEnv(OBJ_DIR * angDelta(objTurn, beadAsm.frontY));   // the sweep mirrors with the direction
      }
    } else {
      // Disarm on the way out, so coming BACK to the top re-arms and opens on a whole piece again.
      // Latched, a return landed on the frozen angle — mid-split in one frame if they left mid-
      // reveal, or nothing at all for most of a revolution if they left just past it. The re-arm
      // is invisible: the phase boundary is already a hard cut, played behind the dip to black.
      objTurnArmed = false;
    }
    const settle = smooth(SETTLE0, 1, anim);       // 0 through the scroll, ramps to 1 at the very end (the pan-out)
    let spinY = SPIN_PHASE + anim * TAU * SPIN_TURNS;
    if (settle > 0) { let dd = endSpin - spinY; dd = ((dd + Math.PI) % TAU + TAU) % TAU - Math.PI; spinY += dd * settle; }   // ease to hub-at-back
    spin.rotation.y = inObject ? objTurn : spinY;   // the object phase owns its turn (set just above); the timeline owns it everywhere else
    matLED.emissiveIntensity = 3.4 + 0.7 * (filmLock ? 0.5 : 0.5 + 0.5 * Math.sin(idle * 0.6));      // the exploded bead's small PCB LED breathes (3.4..4.1)
    // GRAVITY DROP: the cluster free-falls from the hero "table" (y=0) to the how-it-works one (y=-DROP_DIST), then one
    // weighty rebound. The camera follows DOWN but LAGS, so the fall reads on screen before it settles centred.
    let dFall, dBounce = 0;
    if (fg < DROP_FALL) { const t = fg / DROP_FALL; dFall = t * t; }               // smooth gravity accel (t²) — a fluid fall, not an abrupt snap
    else { dFall = 1; const s = (fg - DROP_FALL) / (1 - DROP_FALL); dBounce = DROP_BOUNCE * 4 * s * (1 - s); }   // one arch rebound
    dropClusterY = (-DROP_DIST * dFall + dBounce) * modelR;
    const camY = -DROP_DIST * smooth(0, DROP_CAMLAG, fg) * modelR;
    if (gatherGroup) gatherGroup.position.set(0, dropClusterY, 0);
    // When someone is summoned in the object phase, ease the framing out to the gather fit so
    // the arriving bracelet is actually in shot, and let it close again as they recede.
    const cineOwnsCam = inObject ? introFrame(frameDt) : false;
    if (cineOwnsCam) { /* the intro is the camera while it plays */ }
    else placeCamera(settle, objectMode ? gRecvPres : fg, camY);
    threadAmbient(smooth(0.04, 0.16, anim) * (1 - smooth(0.86, 1.0, anim)) * (1 - Math.min(1, fg * 3)));   // slight ambient pad while the bracelet threads (off during the drop)
    for (const rv of reveals) {
      if (!inObject && rv._e > 0.06 && (rv._prevE || 0) <= 0.06) explodeSound();   // the CAD assembly opens → a slight airy reveal whoosh. Muted in the object phase on purpose: that reveal is ambient, and the opening of the page should not make a noise nobody asked for.
      rv._prevE = rv._e;
      updateExplode(rv, rv._e);
    }
    updateBeadLabels(beadAsm ? beadAsm._e : 0);
    // The object phase owns its own turn (objTurn, idle-clocked), so the scroll timeline's `anim`
    // is pinned there and the words would never fire. Convert the live turn back into the same
    // 0..1 the bead anchors were measured in — the exact inverse of setupBeadWords' frontAnim.
    updateBeadWords(
      inObject ? ((((objTurn - SPIN_PHASE) / (TAU * SPIN_TURNS)) % 1) + 1) % 1 : anim,
      inObject);
    // NOTE: no end-of-scroll hub rotation. Any "button up" rotation tilts the hub OUT of the
    // bracelet plane — but the cord and every bead's bus holes lie in one plane, so the hub must
    // stay in that plane too (exactly where it's threaded). It keeps its natural threaded
    // orientation through the settle, coplanar with the beads, so the cord stays in the bus holes.
    // Drive the intro fade off the RAW, un-remapped scroll so it is MONOTONIC across the whole
    // hero. Two earlier attempts were both wrong: rawP is pinned to HERO_FRAC in object mode (so
    // the fade read the opening as "long past the intro" and hid the title), and switching to the
    // object phase's own progress made the copy fade out and then FLASH BACK ON, because the
    // remapped rawP restarts near 0 the instant object mode ends. This holds the copy up through
    // the object phase, clears it as the phone story arrives, and keeps it cleared.
    const introDrive = 0.035 + 0.05 * smooth(OBJECT_FRAC * 0.72, OBJECT_FRAC, rawP0);
    overlay(anim, introDrive, fg);   // intro/cue fade on RAW scroll; the "Five people" outro fades as the FALL starts (held through DROP_HOLD_F)
    // (the old dip-to-black at the object → threading boundary is gone with the boundary itself:
    // OBJECT_FRAC now hands off to the box segment, which has its own transition — the fold)
    // Hand the object phase to the gather rig (YOU == the hero bracelet, unchanged in size or
    // place) so that tapping a bead can summon a receiver. Nothing is announced: the bracelet
    // just turns, and a touch is the only thing that reveals there is someone on the other end.
    objectMode = inObject;
    // Keep the gather maths in step with the turn (gReach/frontFriend read gSpin[0]); the turn
    // itself is advanced up in the reveal block.
    if (inObject) gSpin[0] = objTurn;
    cycleObjectLine(inObject);
    updateGather(inObject ? 1 : fg);
  }

  let raf = 0, _prevNow = 0;
  function render() {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(render);
    // REAL frame delta, not a fixed 16ms. The old fixed step ran every idle-clocked animation
    // in slow motion whenever rAF throttled — on phones (most of the traffic) the box entry
    // crawled at half speed and read as broken. Clamped so a backgrounded tab can't jump.
    const _now = performance.now();
    frameDt = _prevNow ? Math.min(0.05, Math.max(0.001, (_now - _prevNow) / 1000)) : 0.016;
    _prevNow = _now;
    idle += frameDt;
    progress += (target - progress) * (1 - Math.exp(-5.6 * frameDt));   // time-based smoothing: same feel at any fps
    if (Math.abs(target - progress) < 0.0002) progress = target;
    // film mode outside the designer: the canvas is display:none — skip the whole frame
    if (section.classList.contains("film-mode") && !boxMode && boxExitT0 == null && !pendingBox) { return; }
    if (ready && inView) {
      // The designer is entered by EXPLICIT INTENT only — a [data-open-box] tap or landing on
      // /customize — never by crossing a scroll boundary. (It used to own everything past
      // OBJECT_FRAC; scrolling the page opened it, which read as clutter to a visitor who just
      // wanted to know what the product is.) pendingBox carries an intent that arrived before
      // the model finished loading.
      if (pendingBox && !boxMode && !section.classList.contains("no3d")) {
        pendingBox = false;
        // Opened from its own link, nothing has aimed the camera yet: it still sits at the middle of the
        // ring, and the flight set off from there (one bead filling the screen). Two hero passes first (the
        // second knows it is the opening view), so it starts where a tap starts: on top of the still.
        if (!camera.position.lengthSq()) { update(progress); update(progress); }
        enterBox();
        lockScroll();
      }
      if (boxMode) updateBox(); else update(progress);
      updateDye();

      if (laser && laser.busy) laser.update(frameDt);
      if (volSmoke && volSmoke.active) {
        // packed-depth prepass for the smoke march — glass, blob and the volume itself sit out
        const vis = boxDepthHide.map((o) => o.visible);
        for (const o of boxDepthHide) o.visible = false;
        volSmoke.prepass(renderer, scene, camera);
        boxDepthHide.forEach((o, i) => { o.visible = vis[i]; });
      }
      composer.render();
    }
  }

  window.__hero = {
    setProgress(p) { p = clamp(p, 0, 1); target = progress = p; if (ready) { update(p); composer.render(); } },
    // deterministic drive for the idle-clocked object turn — tests (and art direction) can
    // sweep the ring without waiting on wall-clock rAF, which hidden/headless pages throttle
    nudgeTurn(d) { objTurn += d; objTurnPrev = idle; if (ready) { update(progress); composer.render(); } },
    // advance the WHOLE idle clock by hand — throttled pages starve rAF and every
    // idle-driven behaviour (the turn, the word beat, the reveal) crawls with it
    tick(dt) { frameDt = Math.min(0.05, Math.max(0.001, dt)); idle += Math.max(0, dt); if (ready) { if (boxMode) updateBox(); else update(progress); composer.render(); } },
    // bulk fast-forward: run the update pipeline WITHOUT the post chain (headless renders on
    // swiftshader cost ~200ms each — a 30s hunt would take minutes). One render at the end.
    ff(dt, steps, draw) { frameDt = Math.min(0.05, Math.max(0.001, dt)); for (let i = 0; i < steps; i++) { idle += Math.max(0, dt); if (ready) { if (boxMode) updateBox(); else update(progress); } } if (draw && ready) composer.render(); },
    // drive the intro's clock by hand (hidden/headless pages throttle rAF); dt in seconds
    introTick(dt) { if (cine.phase) { cine.t += Math.max(0, dt - 0.016); if (ready) { update(progress); composer.render(); } } },
    get introPhase() { return cine.phase; },
    suppressOutro(v) { this._suppressOutro = v; },   // the touch-demo owns the outro fade once it's in view
    setFilmLock(v) { filmLock = !!v; },              // film capture: see filmLock above
    get prewarmed() { return prewarmed; },           // diagnosis: did the designer's idle prewarm run?
    get boxMetrics() {
      const bb = new THREE.Box3().setFromObject(orient);
      const sz = bb.getSize(new THREE.Vector3());
      return { boxSide: +boxSide.toFixed(3), modelR: +modelR.toFixed(3), fov: +camera.fov.toFixed(1),
               camDist: +camera.position.length().toFixed(2), spread: +boxSpread.toFixed(3), spin: +boxIdleSpin.toFixed(3), aspect: +camera.aspect.toFixed(3),
               pieceX: +sz.x.toFixed(3), pieceY: +sz.y.toFixed(3), pieceZ: +sz.z.toFixed(3),
               ratio: boxSide ? +(Math.max(sz.x, sz.z) / boxSide).toFixed(3) : null };
    },
    get progress() { return progress; },
    get ready() { return ready; },
  };

  // Wake the AudioContext on the user's FIRST real interaction so sound starts as early as possible (not only after a bead
  // tap). Browsers only allow audio to resume from an ACTIVATION gesture (click/tap/key — NOT scroll/wheel), and a failed
  // resume must NOT consume the primer — so keep listening across ALL gestures until the context is actually running.
  const _AUDIO_EV = ["pointerdown", "touchstart", "touchend", "mousedown", "keydown", "click", "wheel"];
  const _primeAudio = () => {
    const c = audioCtx(); if (!c) return;                                   // audioCtx() creates + attempts a resume
    const done = () => { if (c.state === "running") _AUDIO_EV.forEach((ev) => window.removeEventListener(ev, _primeAudio)); };
    if (c.state === "running") done();
    else if (c.resume) c.resume().then(done).catch(done);                   // resolve when the gesture actually unlocks it
  };
  _AUDIO_EV.forEach((ev) => window.addEventListener(ev, _primeAudio, { passive: true }));
  window.addEventListener("scroll", onScroll, { passive: true });
  window.addEventListener("resize", resize);
  if (window.visualViewport) window.visualViewport.addEventListener("resize", resize);   // mobile URL-bar show/hide resizes the canvas box
  // rootMargin -1px: a hero whose top merely touches the viewport's bottom edge (exactly where it sits under
  // the landing) is NOT in view; one real pixel is. Without it the scene rendered every frame unseen.
  new IntersectionObserver((es) => {
    inView = es[0].isIntersecting;
    if (inView && !heroSeen) { heroSeen = true; while (seenQueue.length) seenQueue.shift()(); }
  }, { threshold: 0, rootMargin: "0px 0px -1px 0px" }).observe(section);
  resize();
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(resize);   // the headline's width decides where the piece sits

  // ---- gather interaction: drag a bracelet to spin it; tap it to light up + buzz (only once gathered) ----
  const gRay = new THREE.Raycaster();
  // a fat fingertip rarely lands pixel-perfect on YOU's mesh; sample a small cross so a near-miss still registers.
  // which bead node a mesh belongs to (its cap / base / symbol-disc are all named "<part><node>", node 0 unsuffixed)
  const beadNodeOf = (o) => { const b = beadPart(o.name); return b ? b.node : -1; };
  // the hub button — a press there is not a bead press, it is the SOS
  const isHubButton = (o) => /^(BASIN_SWITCH|HUB_TOP)/.test(o.name || "");
  // the person a tapped bead reaches: a friend bead → that friend; the "You"/symbolic beads or a between-beads tap → nearest friend
  const personForTap = (node) => { const p = (node >= 0) ? PERSON_OF_NODE[node] : undefined; return (p != null && p > 0) ? p : frontFriend(); };
  // Ray-pick the SPECIFIC bead tapped on YOU (so every exposed bead is independently pressable, not just the front one).
  // A 5-point cross gives fat-finger tolerance (centre first); hidden internals are skipped; a sample whose nearest
  // surface is another bracelet is discarded so a background bracelet can't hijack the tap.
  function gPickBead(ev) {
    const you = gatherInstances[0];
    if (!gatherGroup || !you) return { i: -1, node: -1 };
    // object mode displays the original, so raycast THAT; the clone is hidden there
    const target = (objectMode || boxMode) ? spin : you.pivot;
    if (!objectMode && !boxMode && !gatherGroup.visible) return { i: -1, node: -1 };
    const rect = canvas.getBoundingClientRect();
    const R = 16, offs = [[0, 0], [R, 0], [-R, 0], [0, R], [0, -R]];
    let youHit = false;
    for (const off of offs) {
      const nx = ((ev.clientX - rect.left + off[0]) / rect.width) * 2 - 1;
      const ny = -((ev.clientY - rect.top + off[1]) / rect.height) * 2 + 1;
      gRay.setFromCamera(new THREE.Vector2(nx, ny), camera);
      // ONLY raycast YOU: the background bracelets are opacity-0/invisible but their meshes are still raycast-hittable
      // (the raycaster ignores the pivot's visible flag), and they'd otherwise sit in front and block taps on YOU's beads.
      const hits = gRay.intersectObject(target, true);
      let hit = null; for (const h of hits) { if (h.object.visible) { hit = h; break; } }   // skip the hidden internals
      if (!hit) continue;
      youHit = true;
      if (isHubButton(hit.object)) return { i: 0, node: -1, hub: true };   // the hub → SOS
      const node = beadNodeOf(hit.object);
      if (node >= 0) return { i: 0, node };   // landed on a specific bead of YOU
    }
    return { i: youHit ? 0 : -1, node: -1 };   // on YOU but between beads (cord) → node -1
  }
  const clearHold = () => { if (gHoldTimer) { clearTimeout(gHoldTimer); gHoldTimer = null; } };
  canvas.addEventListener("pointerdown", (ev) => {
    if (boxMode) {
      const pick = gPickBead(ev);
      if (pick.node >= 0) window.dispatchEvent(new CustomEvent("makoma:pick", { detail: { node: pick.node } }));
      return;                                          // no summon/echo/drag inside the box
    }
    if (gLast < 0.90 && !objectMode) return;
    const pick = gPickBead(ev); if (pick.i !== 0) return;   // only the big central YOU bracelet is interactive; the others are backgrounded
    const i = 0;
    audioCtx();   // wake the AudioContext inside this gesture so the hold-fired Echo is allowed to sound
    gDragging = i; gDownNode = pick.node; gDownHub = !!pick.hub; gDownX = gLastX = ev.clientX; gDownY = ev.clientY; gMoved = false; gVertScroll = false; gVel[i] = 0;
    gHeld = false; clearHold();
    gHoldTimer = setTimeout(() => { gHoldTimer = null; if (gDragging === i && !gMoved) { gHeld = true; startEcho(i, personForTap(gDownNode)); } }, ECHO_HOLD);   // hold → Echo to the pressed bead's person
    // NOTE: no setPointerCapture here — capture only once a horizontal drag is confirmed (below), so a tap or a
    // vertical scroll gesture that begins on YOU is left to the browser (touch-action:pan-y keeps the page scrolling).
  });
  canvas.addEventListener("pointermove", (ev) => {
    if (gDragging < 0) return;
    if (gVertScroll) return;                                // committed to a vertical scroll → never spin
    if (!gMoved) {
      const dx = ev.clientX - gDownX, dy = ev.clientY - gDownY;
      if (Math.hypot(dx, dy) <= 10) return;                 // still inside platform tap-slop → keep the tap/hold alive
      gMoved = true; clearHold();                           // moved beyond the slop → no longer a tap/hold, either way
      if (Math.abs(dx) <= Math.abs(dy)) { gVertScroll = true; return; }   // vertical-dominant → hand it to the page scroll (no spin, no pulse)
      try { canvas.setPointerCapture(ev.pointerId); } catch (e) {}   // horizontal-dominant → it's a spin; grab the gesture only now
      if (window.__coach) window.__coach.done("drag");      // completes the coach's Drag step
    }
    const d = (ev.clientX - gLastX) * 0.012;
    gSpin[gDragging] += d; gVel[gDragging] = d; gLastX = ev.clientX;
  });
  const gEnd = (ev) => {
    if (gDragging < 0) return; const i = gDragging; gDragging = -1;
    clearHold();
    try { canvas.releasePointerCapture(ev.pointerId); } catch (e) {}
    if (gHeld) { gHeld = false; }                                        // the Echo already fired on the long press — no tap
    else if (!gMoved && ev.type === "pointerup") {
      if (gDownHub) sosAll(i);                                           // the hub button reaches EVERYONE
      else gReach(i, personForTap(gDownNode));                           // a bead reaches ITS person
    }
    else if (gMoved && !gVertScroll && Math.abs(gVel[i]) < 0.006) gSnapTo(i);   // slow horizontal-drag release → snap now; else momentum carries, then snaps
  };
  canvas.addEventListener("pointerup", gEnd);
  canvas.addEventListener("pointercancel", gEnd);

  // matte Akoma_4E look: deep matte-black resin + warm gold (no glossy clearcoat)
  const matBlack = new THREE.MeshPhysicalMaterial({ color: 0x0c0c0d, roughness: 0.82, metalness: 0.0, clearcoat: 0.0, envMapIntensity: 0.2 });
  const matGold = new THREE.MeshStandardMaterial({ color: 0xFFC928, roughness: 0.36, metalness: 1.0, envMapIntensity: 0.6 });
  /* ONE LIGHT PER BEAD, INSIDE IT. When a real bead lights, the whole dome takes the colour —
     brightest around the symbol, deeper round the sides — and the gold symbol shines in the middle.
     So the light is worked out on the dome itself; it is never a disc or a halo laid over the bead.
     A light is { tint, k } shared by that bead's dome, base and symbol. k: 0 = plain matte black, 1 = lit.
     Never leave a dome half lit at rest: low orange on black reads as brown, not as light. */
  const WARM = 0xffa935, WHITE = new THREE.Color(0xffffff), OUTWARD = new THREE.Vector3(0, 0, 1);
  const LIT_BEADS = 6;                 // the first six from the USB end; the last two are plain
  const SYM_REST = 0.35;               // the gold of those six keeps a low gleam
  const FRONT_GLOW = 0.8;              // the bead facing you is lit; the light passes on as the piece turns
  const beadAt = [];                   // node -> { pos, quat, out, front }: the bead's centre, the way its symbol faces, and the turn that faces it to you
  const newLight = (node) => ({ node, rest: node < LIT_BEADS ? SYM_REST : 0, tint: { value: new THREE.Color(WARM) }, k: { value: 0 }, sym: null });
  const beadLights = [0, 1, 2, 3, 4, 5, 6, 7].map(newLight);
  const restHue = new Array(8).fill(WARM);   // each bead's own colour: warm until the visitor designs theirs
  const beadPart = (nm) => { const m = /^(FB_CAP|FB_BASE|PLATFORM)(\d*)/.exec(nm || ""); return m ? { kind: m[1], node: +(m[2] || 0) } : null; };
  function domeMat(light, kind) {
    // which way "out through the symbol" points in that mesh's own frame: caps are modelled in place,
    // the eight bases are one shared part, and a cut cap is built facing +Z
    const at = kind === "CUT" ? null : beadAt[kind === "FB_BASE" ? 0 : light.node], face = at ? at.out : OUTWARD;
    const m = matBlack.clone(), own = { uTint: light.tint, uLit: light.k, uFace: { value: face }, uGain: { value: kind === "FB_BASE" ? 0.5 : 1 },
      uMid: { value: at ? at.pos : new THREE.Vector3() }, uRim: { value: 7.5 * (at ? 0.1235 : 1) } };   // its middle and its 7.5 mm radius (a cut cap is in millimetres; the rest in hero units, see MM)
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, own);
      sh.vertexShader = sh.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vDomeN, vDomeP;")
        .replace("#include <beginnormal_vertex>", "#include <beginnormal_vertex>\nvDomeN = objectNormal; vDomeP = position;");
      sh.fragmentShader = sh.fragmentShader
        .replace("#include <common>", "#include <common>\nuniform vec3 uTint, uFace, uMid;\nuniform float uLit, uGain, uRim;\nvarying vec3 vDomeN, vDomeP;")
        .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
          float lit = uLit * uGain;
          if (lit > 0.001) {
            float facing = dot(normalize(vDomeN), uFace);
            float toEye = clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0);
            // the light opens out from the symbol as it comes up, and deepens where it crosses more resin
            // (out from the middle too: the crown is nearly flat, and seen head-on it read as a flat disc)
            vec3 off = vDomeP - uMid; off -= dot(off, uFace) * uFace;
            float side = min(length(off) / uRim, 1.0);
            float core = pow(smoothstep(-1.0, 1.0, facing), mix(12.0, 2.1, lit)) * (0.7 + 0.3 * toEye) * (1.0 - 0.6 * side * side);
            vec3 through = pow(uTint, vec3(1.0 + 1.3 * (1.0 - core)));
            diffuseColor.rgb *= 1.0 - clamp(lit, 0.0, 1.0);
            // near-white light has no colour to deepen into, so it is held lower or the symbol drowns in it
            float pale = smoothstep(0.35, 0.65, min(uTint.r, min(uTint.g, uTint.b)));
            totalEmissiveRadiance += through * lit * core * mix(0.95, 0.62, pale);
          }`);
    };
    return m;
  }
  const symbolMat = (light) => (light.sym = matGold.clone());
  // the visitor's own bracelet: every dome shares one shell colour, so a colourway reaches all of them
  const shellDome = (light, kind) => { const m = domeMat(light, kind); m.color = matBlack.color; return m; };
  const _hue = new THREE.Color();
  function setLight(L, k, fade = 1) {  // L.tint is set by the caller
    L.k.value = k * fade;
    if (L.sym) { L.sym.emissive.copy(L.tint.value).lerp(WHITE, 0.6 * k); L.sym.emissiveIntensity = (L.rest + 2.6 * k) * fade; }
  }
  /* What bracelet i's lights are doing: the bead facing you is lit, the bead you reach comes fully
     alight in that person's colour, and while the two of you are together only those two ends are lit. */
  function litBeads(lights, i, fade) {
    const b = gBuzz[i], pl = b ? Math.sin(Math.min((idle - b.t0) / 0.7, 1) * Math.PI) : 0;
    // which bead stays lit while you are together: theirs on yours, yours on theirs — and yours on everyone's, on SOS
    const sos = i > 0 && !gConn && gRing[i];
    const held = sos ? GATHER_NODE[0] : gConn ? (i === 0 ? gConn.sNode : (i === gConn.p ? gConn.rNode : -1)) : -1, bond = held < 0 ? 0 : sos ? fade : gConn.pres;
    const turn = lights === beadLights ? spin.rotation.y : gSpin[i];
    for (let n = 0; n < 8; n++) {
      let face = n < LIT_BEADS ? FRONT_GLOW * (1 - smooth(0.1, 0.31, Math.abs(angDelta(turn, beadAt[n].front)))) : 0;   // beads sit 0.62 rad apart, so one is out before the next comes on
      if (n !== held) face *= 1 - Math.max(pl, bond);
      if (lights === beadLights && n === EXPLODE_NODE) face *= 1 - beadOpen;
      const tint = lights[n].tint.value.set(i === 0 ? restHue[n] : WARM), ping = b && n === b.node ? pl : 0;
      if (n === held) tint.lerp(_hue.set(sos ? GATHER_HUE[0] : i === 0 ? gConn.sHue : gConn.rHue), bond);
      if (ping) tint.lerp(_hue.set(b.hue), ping);
      setLight(lights[n], Math.max(face, ping, n === held ? FRONT_GLOW * bond : 0), fade);
    }
  }
  // the PCB's indicator LED — THIS is the actual light source. Bright warm emissive that
  // blooms; breathed gently in update().
  const matLED = new THREE.MeshStandardMaterial({ color: 0xfff1d4, emissive: 0xffb24a, emissiveIntensity: 3.2, roughness: 0.4, metalness: 0.0 });
  const matMetal = new THREE.MeshStandardMaterial({ color: 0x16161a, roughness: 0.46, metalness: 0.55, envMapIntensity: 0.35 });

  // ---- the cord. Real geometry in bracelet_pilot.glb: one cord each side of a bead, square knots between,
  // retied from photos of the real bracelet (tools/web-bracelet/README.md).
  // Its UVs run round the cord (u, 0..1) and along it in millimetres (v). ----
  const tl = new THREE.TextureLoader();
  const braidIn = [];                                    // the first picture waits for these: without them the cord is lit wrongly
  const braid = (n) => { let t; braidIn.push(new Promise((ok, no) => { t = tl.load("assets/textures/cord_braid_" + n + ".webp", ok, undefined, no); })); return t; };
  const cordNormal = braid("normal"), cordRough = braid("rough");
  [cordNormal, cordRough].forEach((t) => { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(2, 0.3); });
  cordNormal.colorSpace = THREE.NoColorSpace;
  const matCord = new THREE.MeshStandardMaterial({ color: 0x0a0a0a, roughness: 0.95, metalness: 0.0, envMapIntensity: 0.2, normalMap: cordNormal, normalScale: new THREE.Vector2(0.85, 0.85), roughnessMap: cordRough });
  // ---- THE DYE BATH: a cord colour change is not a manufacturing event, it's a dipping.
  // A wetting front sweeps across the piece (screen-right → left, frozen at click time and
  // then carried along by the turntable) and every cord element — the core, the belts round
  // each bead, the knots and both tails — shares this one material, so the
  // colour arrives progressively everywhere the cord goes. Three cues sell liquid over wipe:
  // a ragged per-strand front, a darker/glossier saturated band right behind it, and
  // capillary easing (√t — fast in, slowing as it climbs). Injected into the standard
  // shader so the cord keeps its normal/roughness maps and its lighting.
  const dyeU = {
    uDyeOn: { value: 0 }, uDyeOld: { value: new THREE.Color(0x0a0a0a) },
    uDyeAxis: { value: new THREE.Vector3(1, 0, 0) }, uDyeCtr: { value: new THREE.Vector3() },
    uDyeFront: { value: 1e9 }, uDyeBand: { value: 0.5 },
  };
  matCord.userData.dye = dyeU;
  matCord.onBeforeCompile = (sh) => {
    for (const k in dyeU) sh.uniforms[k] = dyeU[k];
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vDyeWP;\nvarying vec2 vDyeUv;")
      .replace("#include <begin_vertex>",
        "#include <begin_vertex>\nvDyeWP = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvDyeUv = vec2(uv.y * 0.05, uv.x);");
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", `#include <common>
        uniform float uDyeOn, uDyeFront, uDyeBand;
        uniform vec3 uDyeOld, uDyeAxis, uDyeCtr;
        varying vec3 vDyeWP;
        varying vec2 vDyeUv;`)
      .replace("#include <color_fragment>", `#include <color_fragment>
        float dyeWet = 0.0;
        if (uDyeOn > 0.5) {
          float s = dot(vDyeWP - uDyeCtr, uDyeAxis);
          // per-strand raggedness: dye runs ahead on some fibres and lags on others, so the
          // boundary is irregular around the cord (v) and along it (u) — never a razor edge
          float a = sin(vDyeUv.y * 37.0 + vDyeUv.x * 11.0);
          float b = sin(vDyeUv.x * 19.7 + 2.3) * sin(vDyeUv.y * 6.1);
          float jit = (a * 0.62 + b * 0.38) * uDyeBand * 0.85;
          float d = (s - (uDyeFront + jit)) / max(uDyeBand, 1e-4);
          float dyed = smoothstep(-0.5, 0.5, d);
          dyeWet = dyed * (1.0 - smoothstep(0.0, 1.7, d));   // saturated band trailing the front
          diffuseColor.rgb = mix(uDyeOld, diffuseColor.rgb, dyed);
          diffuseColor.rgb *= mix(1.0, 0.52, dyeWet);        // wet fibre is darker...
        }`)
      .replace("#include <roughnessmap_fragment>", `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, roughnessFactor * 0.3, dyeWet);   // ...and glossier`);
  };
  let dyeT0 = null, dyeYaw0 = 0;
  const dyeAxis0 = new THREE.Vector3(1, 0, 0), _dyeV = new THREE.Vector3();
  const DYE_DUR = 1.45;
  function updateDye() {
    if (dyeT0 == null) return;
    const T = idle - dyeT0;
    // capillary rise: height goes as √t — quick to enter, slowing as it climbs
    const p = Math.min(1, Math.sqrt(Math.max(0, T) / DYE_DUR));
    const d = spin.rotation.y - dyeYaw0;                  // the front rides with the piece
    const c = Math.cos(d), sn = Math.sin(d);
    dyeU.uDyeAxis.value.set(dyeAxis0.x * c + dyeAxis0.z * sn, 0, -dyeAxis0.x * sn + dyeAxis0.z * c);
    dyeU.uDyeCtr.value.copy(spin.getWorldPosition(_dyeV));
    const R = modelR * 1.3;
    dyeU.uDyeBand.value = modelR * 0.17;
    dyeU.uDyeFront.value = R - p * 2.0 * R;               // +R (all dry) → −R (all dyed)
    if (T > DYE_DUR + 0.3) { dyeT0 = null; dyeU.uDyeOn.value = 0; }
  }
  // ---- THE BEAD THAT OPENS. As it comes round to face you it tilts its axis to vertical and splits flat
  //      to show what is really inside (the pilot's own circuit, its light and its motor), then closes. ----
  const MM = 0.1235;                 // hero units per millimetre
  const EXPLODE_NODE = 5;            // akoma_ntoaso
  const EXPLODE_WIN = 0.2;           // scroll fraction each reveal's dwell occupies (spin/trace freeze)
  const EXPLODE_AXIS = new THREE.Vector3(0, 1, 0);   // world axis each assembly tilts to & splits along (Three Y-up = CAD +Z)
  let beadOpen = 0;                  // 0 whole, 1 split: the light belongs to the LED, so the lifted dome goes dark
  const reveals = [];                // [{ pivot, parts:[{obj,rest,dist}], axis, pE, W, internals:[...], presentSpin }]
  // end-of-scroll SETTLE: the spin eases to a stop with the hub at the back, the camera rises to a top-front 3/4
  // view and pulls back to frame the whole bracelet, and the hub rotates upright (button up) like the product shot.
  const SETTLE0 = 0.82, CAM_EL_END = 27, CAM_DIST_END = 4.7, CAM_PAN_END = 0.5;
  let beadAsm = null, endSpin = 0;

  // What is inside the bead is only ever seen once it opens, so its file (42 KB) stays off the critical
  // path: it is queued here and fetched on the first idle moment after the hero is on screen.
  const boardQueue = [];
  let boardsRequested = false;
  function buildInside() {           // the pilot's circuit for one bead, in the bead's own frame (mm, +Z out)
    const g = new THREE.Group();
    boardQueue.push(() => loader.load("assets/models/bead_inside.glb", (gltf) => {
      gltf.scene.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
      g.add(gltf.scene);
    }, undefined, (e) => console.warn("[hero3d] bead circuit failed to load:", e)));
    return g;
  }
  function requestBoards() {         // idempotent; safe to call from both the idle hook and the scroll handler
    if (boardsRequested) return;
    boardsRequested = true;
    while (boardQueue.length) boardQueue.shift()();
  }
  function buildMotor(axis) {          // the pilot's vibration motor: a sealed 10 × 2.7 mm coin on two wires
    const g = new THREE.Group(), R = 5 * MM, h = 1.35 * MM, b = 0.35 * MM;
    const can = new THREE.Mesh(new THREE.LatheGeometry([[0, -h], [R - b, -h], [R, -h + b], [R, h - b], [R - b, h], [0, h]].map(([x, y]) => new THREE.Vector2(x, y)), 48),
      new THREE.MeshStandardMaterial({ color: 0x8d9096, roughness: 0.42, metalness: 0.9, envMapIntensity: 0.6 }));
    g.add(can);
    for (const [c, dx] of [[0x9c2020, -1.2 * MM], [0x141414, 1.2 * MM]]) {
      const lead = new THREE.Mesh(new THREE.CylinderGeometry(0.4 * MM, 0.4 * MM, 3.2 * MM, 10), new THREE.MeshStandardMaterial({ color: c, roughness: 0.6 }));
      lead.position.set(dx, h + 1.6 * MM, R * 0.55); g.add(lead);
    }
    g.quaternion.setFromUnitVectors(EXPLODE_AXIS, axis);   // the coin lies across the bead
    g.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    return g;
  }

  // recenter a GLB shell node's geometry on its own centre + reparent into `pivot`, so the pivot rotates it IN PLACE
  function attachPart(pivot, name, dist) {
    const o = model.getObjectByName(name); if (!o) return null;
    o.updateWorldMatrix(true, false);
    o.geometry = o.geometry.clone();                     // beads share parts; only this one moves
    o.geometry.computeBoundingBox();
    const gcL = o.geometry.boundingBox.getCenter(new THREE.Vector3());
    const wc = gcL.clone().applyMatrix4(o.matrixWorld);
    const wq = o.getWorldQuaternion(new THREE.Quaternion());
    o.geometry.translate(-gcL.x, -gcL.y, -gcL.z);
    pivot.add(o); pivot.updateWorldMatrix(true, false);
    o.position.copy(pivot.worldToLocal(wc.clone()));
    o.quaternion.copy(pivot.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(wq));
    return { obj: o, rest: o.position.clone(), dir: null, dist };
  }
  const frontSpin = (pivot) => {   // spin angle that brings `pivot` frontmost (max world-X, toward the camera)
    let bestX = -Infinity, bestTh = 0; const tmpv = new THREE.Vector3(), sav = spin.rotation.y;
    for (let k = 0; k < 360; k++) { const th = k / 360 * TAU; spin.rotation.y = th; spin.updateMatrixWorld(true); pivot.getWorldPosition(tmpv); if (tmpv.x > bestX) { bestX = tmpv.x; bestTh = th; } }
    spin.rotation.y = sav; spin.updateMatrixWorld(true); return bestTh;
  };

  function setupExplode() {
    if (!model) return;
    model.updateMatrixWorld(true);
    setupBeadReveal();
    const hub = new THREE.Object3D(); hub.position.set(0, 0, 1); model.add(hub);
    endSpin = frontSpin(hub) + Math.PI;                  // settle target: hub at the BACK, beads to the camera
    model.remove(hub);
    if (SEQ_BEAT_ENABLED) setupBeadWords();              // off: do not fetch a font for words nobody sees
    // The gather CLONES hide what is inside the bead: there it is closed, and a fading shell must not
    // show it. The tag rides clone(true) via userData; buildGather skips tagged meshes.
    for (const g of beadAsm.internals) g.userData.internal = true;
    reveals.sort((a, b) => a.pE - b.pE);
  }

  function setupBeadReveal() {
    const at = beadAt[EXPLODE_NODE], axis = at.out.clone();
    const pivot = new THREE.Group(); pivot.position.copy(at.pos); model.add(pivot); model.updateMatrixWorld(true);
    const fs = frontSpin(pivot);
    const pE = (((fs - SPIN_PHASE) / (TAU * SPIN_TURNS)) % 1 + 1) % 1;
    const symbol = attachPart(pivot, "PLATFORM" + EXPLODE_NODE, 15 * MM);
    const parts = [symbol, attachPart(pivot, "FB_CAP" + EXPLODE_NODE, 10.5 * MM), attachPart(pivot, "FB_BASE" + EXPLODE_NODE, -7.5 * MM)];
    const board = buildInside(); board.quaternion.copy(at.quat); board.scale.setScalar(MM); pivot.add(board);
    parts.push({ obj: board, rest: board.position.clone(), dist: 2.2 * MM });
    const led = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.6, 0.6), matLED); led.position.z = 0.8; board.add(led);   // where it sits on the real board: dead centre, facing the symbol
    const motor = buildMotor(axis); motor.position.copy(axis).multiplyScalar(-3.4 * MM); pivot.add(motor);
    parts.push({ obj: motor, rest: motor.position.clone(), dist: -1.2 * MM });
    for (const p of parts) p.dir = axis;
    // touch goes IN at the symbol; the answer comes OUT as light and a pulse
    const labels = buildLabels(beadLabelHost, [[symbol.obj, "Touch"], [led, "Light"], [motor, "A pulse"]]);
    beadAsm = { pivot, parts, axis, pE, W: EXPLODE_WIN, internals: [board, motor], presentSpin: null, labels, frontY: fs };   // frontY: the object phase eases the turn here so the reveal never happens on the far side
    reveals.push(beadAsm);
  }

  // ---- on-bead words: attach each word of "Everyone gets their own" to a bead that comes
  //      around AFTER the exploded bead, so the phrase spells out across the beads as they spin.
  //      Each word is anchored to its bead (a child of `model`) so it tracks the bead's spin. ----
  function setupBeadWords() {
    if (!model) return;
    /* I2/I3 — the 6-beads strike. The old per-bead typed sentence retired to the intro; the
       cruise now carries ONE recurring beat: a wavy "6 beads" types in over the front bead,
       the rotation PAUSES, a strike draws through it, the rotation resumes while the struck
       words burn away — and "6 people allowed to distract you" types in at the same moment,
       facing the camera. */
    const beadR = modelR * 0.14;
    beadWordWave = beadR * 0.10;
    // an anchor with a text basis for EVERY bead, so the line can mount over whichever bead
    // is front when the beat begins
    wordAnchors = beadAt.map((b) => {
      const a = new THREE.Group(); a.position.copy(b.pos); model.add(a);
      const n = b.out.clone();
      const u = new THREE.Vector3(0, 1, 0);
      const t = new THREE.Vector3().crossVectors(u, n).normalize();
      const u2 = new THREE.Vector3().crossVectors(n, t).normalize();
      return { anchor: a, basis: new THREE.Matrix4().makeBasis(t, u2, n), up: u.clone(), radial: n };
    });
    Promise.all([
      // Extruded glyphs need real outlines, which a system font stack cannot hand over and
      // Apple does not license SF for shipping, so the 3D line is cut from Inter Medium, the
      // same face the site falls back to off Apple devices (built from assets/fonts by fontTools).
      fetch("assets/vendor/text/Inter-Medium-latin.ttf").then((r) => r.arrayBuffer()),
      import("opentype.js"),
      import("three/addons/loaders/SVGLoader.js"),
    ]).then(([buf, ot, svgm]) => {
      const font = (ot.parse || ot.default.parse)(buf);
      const SVGLoader = svgm.SVGLoader;
      const upm = font.unitsPerEm || 1000;
      const glyphCache = {};
      const geoFor = (ch, scale) => {
        const key = ch + "@" + scale.toFixed(5);
        if (glyphCache[key] !== undefined) return glyphCache[key];
        const d = font.getPath(ch, 0, 0, upm).toPathData(3);
        if (!d) { glyphCache[key] = null; return null; }
        const doc = new SVGLoader().parse('<svg xmlns="http://www.w3.org/2000/svg"><path d="' + d + '"/></svg>');
        const g = new THREE.ExtrudeGeometry(doc.paths.flatMap((pp) => SVGLoader.createShapes(pp)),
                                            { depth: upm * 0.06, bevelEnabled: false, curveSegments: 8 });
        g.scale(scale, -scale, scale);
        glyphCache[key] = g;
        return g;
      };
      const buildLine = (text, capH) => {
        const scale = capH / (upm * 0.728)   /* Inter's cap height, so capH is a true cap height */;
        const group = new THREE.Group();
        const total = font.getAdvanceWidth(text, upm) * scale;
        let cursor = -total / 2;
        const letters = [];
        for (const ch of text) {
          const geo = geoFor(ch, scale);
          const adv = font.getAdvanceWidth(ch, upm) * scale;
          if (geo) {
            const mat = new THREE.MeshStandardMaterial({
              color: 0xf6ecd4, roughness: 0.48, metalness: 0.08,
              emissive: 0x6b6250, emissiveIntensity: 0.55,
              transparent: true, opacity: 0, side: THREE.DoubleSide });
            const mesh = new THREE.Mesh(geo, mat);
            mesh.position.x = cursor;
            mesh.visible = false;
            group.add(mesh); letters.push(mesh);
          }
          cursor += adv;
        }
        group.visible = false;
        return { group, letters, width: total };
      };
      seqLine1 = buildLine("6 beads", beadR * 0.66);
      // line 2 WRAPS the bracelet: same letter size as line 1, each glyph seated on the ring's
      // circumference above the beads with its own radial basis, the whole arc a child of the
      // model — it turns with the piece exactly like "6 beads" does.
      const RING_R = beadAt.reduce((r, b) => r + Math.hypot(b.pos.x, b.pos.z), 0) / beadAt.length;
      seqRingR = RING_R;
      const buildArc = (text, capH) => {
        const scale = capH / (upm * 0.728)   /* Inter's cap height, so capH is a true cap height */;
        const group = new THREE.Group();
        const letters = [];
        const totalW = font.getAdvanceWidth(text, upm) * scale;
        const totalTh = totalW / RING_R;                       // arc the string subtends
        let cum = 0;
        for (const ch of text) {
          const adv = font.getAdvanceWidth(ch, upm) * scale;
          const geo = geoFor(ch, scale);
          if (geo) {
            const th = (cum + adv / 2) / RING_R - totalTh / 2; // letter centre angle, string centred on 0
            const n = new THREE.Vector3(Math.cos(th), 0, Math.sin(th));
            const u = new THREE.Vector3(0, 1, 0);
            const t = new THREE.Vector3().crossVectors(u, n).normalize();
            const u2 = new THREE.Vector3().crossVectors(n, t).normalize();
            const mat = new THREE.MeshStandardMaterial({
              color: 0xf6ecd4, roughness: 0.48, metalness: 0.08,
              emissive: 0x6b6250, emissiveIntensity: 0.55,
              transparent: true, opacity: 1, side: THREE.DoubleSide });
            const mesh = new THREE.Mesh(geo, mat);
            mesh.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(t, u2, n));
            mesh.position.set(n.x * RING_R, -beadR * 1.55, n.z * RING_R);
            mesh.visible = false;
            mesh.userData.baseY = -beadR * 1.55;
            group.add(mesh); letters.push(mesh);
          }
          cum += adv;
        }
        group.visible = false;
        return { group, letters, width: totalW, arc: totalTh };
      };
      seqLine2 = buildArc("6 people allowed to distract you", beadR * 0.66);
      model.add(seqLine2.group);                               // glued: it rides the spin
      // the strike: a thin bar that draws itself through line1
      const smat = new THREE.MeshStandardMaterial({ color: 0xf6ecd4, emissive: 0x6b6250, emissiveIntensity: 0.6, transparent: true, opacity: 0, side: THREE.DoubleSide });
      // a RIBBON, not a bar: its vertices ride the same sine as the letters each frame, so the
      // strike is as wavy as the word and passes through the centre of every glyph
      const sw = seqLine1.width * 1.12;
      const sgeo = new THREE.PlaneGeometry(sw, beadR * 0.07, 64, 1);
      seqStrike = new THREE.Mesh(sgeo, smat);
      seqStrike.visible = false;
      seqLine1.group.add(seqStrike);
      seqStrike.position.y = beadR * 0.66 * 0.30;          // the x-height centre of the lowercase body
      seqStrike.userData = { w: sw, nLetters: seqLine1.letters.length, base: sgeo.attributes.position.array.slice() };
      seqState = "WAIT"; seqT = idle;
      if (window.__hero) window.__hero.seq = () => ({ state: seqState, rate: seqRate, t: +(idle - seqT).toFixed(2), cine: cine.phase, box: boxMode, l1: seqLine1.group.visible, l2: seqLine2.group.visible, sweep: beadAsm ? +(OBJ_DIR * angDelta(objTurn, beadAsm.frontY)).toFixed(3) : null, e: beadAsm ? +beadAsm._e.toFixed(3) : null });
    }).catch((e) => console.warn("[wordseq] disabled:", e));
  }

  let beadWordWave = 0;   // set once the model scale is known (setupBeadWords)
  let seqRingR = 0;        // ring circumference radius the arc letters were baked onto
  const _bwV = new THREE.Vector3(), _bwC = new THREE.Vector3(), _bwR = new THREE.Vector3();
  const _bwQ = new THREE.Quaternion();
  // ---- the recurring 6-beads beat ----
  let wordAnchors = [], seqLine1 = null, seqLine2 = null, seqStrike = null;
  let seqState = null, seqT = 0, seqBead = 0;
  const SEQ_D = { WAIT: 3.0, TYPE1: 0.9, HOLD1: 0.7, PAUSE: 0.45, STRIKE: 0.6, BURN: 1.6, TYPE2: 1.5, SHOW2: 5.0, FADE2: 0.9 };   // one round only — DONE is terminal
  function seqGo(st) { seqState = st; seqT = idle; }
  function updateBeadWords(anim, objectMode) {
    if (!seqLine1) return;
    if (!SEQ_BEAT_ENABLED) {
      seqRate = 1;
      seqLine1.group.visible = false; seqLine2.group.visible = false;
      return;
    }
    const live = objectMode && !boxMode && !cine.phase;
    if (!live) {
      seqRate = 1;
      seqLine1.group.visible = false; seqLine2.group.visible = false;
      if (seqState !== "WAIT" && seqState !== "DONE") seqGo("WAIT");
      return;
    }
    const t = idle - seqT, wave = reduce ? 0 : beadWordWave;
    const setWave = (line, from) => {
      for (let i = 0; i < line.letters.length; i++) {
        const L = line.letters[i];
        if (L.visible) L.position.y = (from || 0) + wave * Math.sin(idle * 2.4 + i * 0.85);
      }
    };
    if (seqState === "WAIT") {
      seqRate = 1;
      if (t >= SEQ_D.WAIT) {
        const q = model.getWorldQuaternion(_bwQ);
        // start ONLY right after the exploding bead CLOSES at the back of the ring. The
        // reveal envelope hangs open for the whole leaving half-revolution (e=1 until sweep
        // ~ -2.6, closing near +-pi), and it starts REOPENING on approach around sweep +0.7 —
        // so the one clear run long enough for the ~11s beat is sweep (2.05, 3.1) with e=0.
        if (beadAsm) {
          const sweep = OBJ_DIR * angDelta(objTurn, beadAsm.frontY);
          if (!(sweep > 2.05 && sweep < 3.1) || beadAsm._e > 0.02) return;
        }
        // front-most bead, EXCLUDING the exploding one and its neighbours — biased toward
        // NDC x=+0.35 so the word (which drifts screen-left with the clockwise turn while
        // it types) stays clear of the headline column
        let bestI = -1, bestD = -1e9;
        wordAnchors.forEach((a, i) => {
          const away = Math.min((i - EXPLODE_NODE + 8) % 8, (EXPLODE_NODE - i + 8) % 8);
          if (away < 2) return;
          a.anchor.getWorldPosition(_bwV);
          _bwR.copy(a.radial).applyQuaternion(q);
          _bwC.copy(camera.position).sub(_bwV).normalize();
          const d = _bwR.dot(_bwC);
          _bwC.copy(_bwV).project(camera);
          if (_bwC.x < 0.08) return;                    // hard-left beads put the word on the headline
          if (d > bestD) { bestD = d; bestI = i; }
        });
        if (bestI < 0) return;
        seqBead = bestI;
        const A = wordAnchors[seqBead];
        A.anchor.add(seqLine1.group);
        seqLine1.group.quaternion.setFromRotationMatrix(A.basis);
        seqLine1.group.position.copy(A.up).multiplyScalar(modelR * 0.14 * 1.55);
        seqLine1.group.visible = true;
        seqLine1.letters.forEach((L) => { L.visible = false; L.material.opacity = 1; L.material.color.setHex(0xf6ecd4); L.material.emissive.setHex(0x6b6250); });
        seqStrike.visible = false; seqStrike.material.opacity = 0;
        seqGo("TYPE1");
      }
    } else if (seqState === "TYPE1") {
      seqRate = 1;
      const n = Math.min(seqLine1.letters.length, Math.ceil((t / SEQ_D.TYPE1) * seqLine1.letters.length));
      seqLine1.letters.forEach((L, i) => { L.visible = i < n; });
      setWave(seqLine1);
      if (t >= SEQ_D.TYPE1) seqGo("HOLD1");
    } else if (seqState === "HOLD1") {
      seqRate = 1; setWave(seqLine1);
      if (t >= SEQ_D.HOLD1) seqGo("PAUSE");
    } else if (seqState === "PAUSE") {
      seqRate = 1 - smooth(0, 0.35, t);                    // the rotation brakes to a stop
      setWave(seqLine1);
      if (t >= SEQ_D.PAUSE) { seqStrike.visible = true; seqGo("STRIKE"); }
    } else if (seqState === "STRIKE") {
      seqRate = 0;                                          // held still while the strike draws
      const u = smooth(0, 1, t / SEQ_D.STRIKE);
      seqStrike.material.opacity = 1;
      strikeWaveAndDraw(u);
      setWave(seqLine1);
      if (t >= SEQ_D.STRIKE) {
        // line 2 arrives AS the burn begins
        seqLine2.group.visible = true;
        seqLine2.letters.forEach((L) => { L.visible = false; L.material.opacity = 1; });
        aimArc();
        seqGo("BURN");
      }
    } else if (seqState === "BURN") {
      seqRate = smooth(0.15, 0.7, t);                       // the turn breathes back in
      // the struck words go like paper embers: stagger per letter, flash warm, rise, gone
      seqLine1.letters.forEach((L, i) => {
        const u = clamp((t - i * 0.05) / 0.9, 0, 1);
        if (u <= 0 || !L.visible) return;
        L.material.color.lerpColors(new THREE.Color(0xf6ecd4), new THREE.Color(0xc9722a), Math.min(1, u * 2));
        L.material.opacity = 1 - smooth(0.25, 1, u);
        L.position.y += 0.0035 * modelR * u;
      });
      seqStrike.material.opacity = 1 - smooth(0.3, 1, t / SEQ_D.BURN);
      strikeWaveAndDraw(1);
      aimArc();
      typeLine2(t);
      if (t >= SEQ_D.BURN) { seqLine1.group.visible = false; seqGo("TYPE2"); }
    } else if (seqState === "TYPE2") {
      seqRate = 1;
      typeLine2(SEQ_D.BURN + t);
      if (t >= SEQ_D.TYPE2) seqGo("SHOW2");
      aimArc();
    } else if (seqState === "SHOW2") {
      seqRate = 1;                                          // the glued block below waves line 2
      if (t >= SEQ_D.SHOW2) seqGo("FADE2");
    } else if (seqState === "FADE2") {
      seqRate = 1;
      const o = 1 - smooth(0, 1, t / SEQ_D.FADE2);
      seqLine2.letters.forEach((L) => { L.material.opacity = o; });
      if (t >= SEQ_D.FADE2) { seqLine2.group.visible = false; seqGo("DONE"); }
    } else if (seqState === "DONE") {
      seqRate = 1;                                          // the piece just spins from here on
    }
    // line 2 is GLUED to the model — it turns with the piece. Waving rides each letter's own
    // model-up axis via userData.baseY.
    if (seqLine2.group.visible) {
      const wv = reduce ? 0 : beadWordWave;
      seqLine2.letters.forEach((L, i) => {
        if (L.visible) L.position.y = L.userData.baseY + wv * Math.sin(idle * 2.4 + i * 0.85);
      });
    }
  }
  // seat the arc's centre facing the camera, nudged toward NDC x=+0.25 so the sentence
  // clears the headline column on the left. Numeric search: localToWorld absorbs the
  // model's flipped axes, scale and current spin, which a hand-derived atan2 got wrong.
  function aimArc() {
    let bestYaw = 0, bestScore = -1e9;
    const baseY = seqLine2.letters[0] ? seqLine2.letters[0].userData.baseY : 0;
    for (let k = 0; k < 96; k++) {
      const yaw = (k / 96) * Math.PI * 2;
      _bwV.set(Math.cos(yaw) * seqRingR, baseY, -Math.sin(yaw) * seqRingR);
      model.localToWorld(_bwV);
      model.getWorldPosition(_bwR);
      _bwC.copy(camera.position).sub(_bwV).normalize();
      _bwR.subVectors(_bwV, _bwR).normalize();
      const d = _bwR.dot(_bwC);
      _bwC.copy(_bwV).project(camera);
      const score = d - 0.9 * Math.abs(_bwC.x - 0.25);
      if (score > bestScore) { bestScore = score; bestYaw = yaw; }
    }
    seqLine2.group.rotation.set(0, bestYaw, 0);
  }
  // the ribbon's vertices ride the letters' sine; draw-in is a draw-range sweep left->right
  function strikeWaveAndDraw(u) {
    const g = seqStrike.geometry, ud = seqStrike.userData;
    const pos = g.attributes.position, base = ud.base;
    const wv = reduce ? 0 : beadWordWave;
    for (let vi = 0; vi < pos.count; vi++) {
      const bx = base[vi * 3];
      const f = ((bx + ud.w / 2) / ud.w) * (ud.nLetters - 1);   // fractional letter index at this x
      pos.setY(vi, base[vi * 3 + 1] + wv * Math.sin(idle * 2.4 + f * 0.85));
    }
    pos.needsUpdate = true;
    const triCount = 64 * 6;                                    // 64 width segments, 2 tris each
    g.setDrawRange(0, Math.max(0, Math.floor(u * 64)) * 6);
  }
  function typeLine2(tt) {
    const n = Math.min(seqLine2.letters.length, Math.ceil((tt / (SEQ_D.BURN + SEQ_D.TYPE2)) * seqLine2.letters.length));
    seqLine2.letters.forEach((L, i) => { L.visible = i < n; });
  }

  function updateExplode(asm, e) {
    const rot = clamp(Math.min(smooth(0.05, 0.28, e), 1 - smooth(0.74, 0.97, e)), 0, 1);   // tilt-up, hold, tilt-back
    const exp = clamp(Math.min(smooth(0.22, 0.46, e), 1 - smooth(0.66, 0.9, e)), 0, 1);    // split-out, hold, reassemble
    if (asm.presentSpin != null && rot > 0) {   // swing the bracelet to bring this assembly frontmost
      const frozen = SPIN_PHASE + asm.pE * TAU * SPIN_TURNS;
      let d = asm.presentSpin - frozen; d = ((d + Math.PI) % TAU + TAU) % TAU - Math.PI;
      spin.rotation.y = frozen + d * rot; spin.updateMatrixWorld(true);
    }
    // TILT so the assembly's axis faces EXPLODE_AXIS (world up), then split the parts flat along it.
    const tgt = EXPLODE_AXIS.clone()
      .applyQuaternion(spin.quaternion.clone().invert())
      .applyQuaternion(orient.quaternion.clone().invert()).normalize();
    asm.pivot.quaternion.slerpQuaternions(new THREE.Quaternion(), new THREE.Quaternion().setFromUnitVectors(asm.axis, tgt), rot);
    if (asm === beadAsm) beadOpen = exp;
    for (const pt of asm.parts) pt.obj.position.copy(pt.rest).addScaledVector(pt.dir, pt.dist * exp);
    for (const o of asm.internals) o.visible = exp > 0.004;
  }

  // ---- per-component labels: one tag pinned to each part, projected to screen and revealed as the assembly splits ----
  const beadLabelHost = $("#beadLabels");
  function buildLabels(host, defs) {
    if (!host) return [];
    host.innerHTML = "";
    return defs.map(([obj, text]) => {
      const el = document.createElement("div"); el.className = "hub-label";
      el.innerHTML = '<i></i><span>' + text + '</span>';
      host.appendChild(el);
      return { obj, el };
    });
  }
  // ---- bead-reveal callouts: Touch (electrode) → Light (PCB LED) + A pulse (motor) ----
  const _bLblV = new THREE.Vector3();
  function updateBeadLabels(e) {
    if (!beadAsm || !beadAsm.labels || !beadAsm.labels.length) return;
    const show = clamp(Math.min(smooth(0.34, 0.54, e), 1 - smooth(0.66, 0.86, e)), 0, 1);
    if (show < 0.01) { for (const L of beadAsm.labels) L.el.style.opacity = "0"; return; }
    const w = canvas.clientWidth || window.innerWidth || 1, h = canvas.clientHeight || window.innerHeight || 1;
    camera.updateMatrixWorld();
    beadAsm.labels.forEach((L, i) => {
      L.obj.getWorldPosition(_bLblV); _bLblV.project(camera);
      if (_bLblV.z >= 1) { L.el.style.opacity = "0"; return; }
      const x = (_bLblV.x * 0.5 + 0.5) * w, y = (-_bLblV.y * 0.5 + 0.5) * h;
      const side = i ? -1 : 1;                         // "Touch" right; "Light" and "A pulse" left, clear of the next bead coming round
      const off = Math.min(w, 1400) * 0.06 * side;
      L.el.style.left = Math.round(x + off) + "px"; L.el.style.top = Math.round(y) + "px";
      L.el.classList.toggle("flip", side < 0);
      L.el.style.opacity = String(show);
    });
  }


  // NOTE: a dev-only keydown handler used to live here to tune the braid params live (keys 1-8/g/f/e/d/b).
  // It called e.preventDefault() on those keys at the window level, which swallowed them everywhere on the
  // page — including the waitlist email field (you couldn't type an 'e', 'd', 'b', etc.). Removed for good.

  // ==================================================================
  // THE MANUFACTURING BOX. "Customize bracelet" plays a cinematic: a clear
  // acrylic vitrine on a lit white base rises under the turning piece, the
  // bracelet drops in (whoosh, thud, one soft bounce), and the customise
  // panel (#customize — the SAME panel configurator.js drives) slides in.
  // The lit base is a turntable: selecting a person eases their bead round
  // to the front; otherwise the piece keeps a slow display turn.
  // Page scroll is locked while the box is up, so the scroll timeline is
  // simply not consulted (render() calls updateBox() instead of update()).
  // The visitor's design (shell colourway + each person's light) is applied
  // to the REAL model here — and deliberately KEPT after closing, so the
  // hero keeps showing the bracelet they made.
  // ==================================================================
  const BOX_AZ = 26, BOX_EL = 12.5;         // three-quarter view — straight-on, a clear cube reads as a flat rectangle
  // THE CATCH — folded from a NET, per the founder's drawing. The bracelet never falls and never
  // idles in rotation: it hangs on a slow weightless bob (turning ONLY when a person is selected,
  // to present their bead). The base rises with the four glass walls lying OPEN around it, flat
  // like an unfolded box; then all four fold up TOGETHER, one slow unhurried breath — smooth in,
  // smooth out, nothing snapping — and the vitrine stands open-topped around the piece. No lid:
  // the glass frames the bracelet, it doesn't seal it.
  const BOX_RISE_AT = 0.2, BOX_RISE_T = 1.5;                 // the base + open net, up from below
  const BOX_FOLD_AT = 1.5, BOX_FOLD_T = 2.3;                 // all four walls at once, slow
  const BOX_CAM_T = 2.8, BOX_PANEL_AT = 4.0;
  let boxMode = false, boxT0 = 0, boxExitT0 = null, boxPanelShown = false, boxGroup = null, boxLight = null, boxPlate = null;
  // designer requested before the model was ready (CTA tap mid-load, or /customize itself). ?still=1 is the
  // authoring hatch: it holds the opening pose, which is what the page's still is photographed from.
  let pendingBox = wantsCustomize && !new URLSearchParams(location.search).has("still");
  let reopenAfterExit = false;       // Back to /customize (or a CTA tap) DURING the exit fold: reopen when it lands
  let pendingNavHash = null;         // a nav-link tap while the designer is open: close first, then glide there
  let boxRevFrom = null;             // pose captured at close so the reverse fold starts from WHERE THINGS ARE (closing mid-entry must not teleport walls)
  let boxCamBlend = 0;               // the entry camera blend actually reached — the reverse unwinds from here, not from 1
  let boxFolds = [], boxSpread = 1;                          // 1 = net fully open (the camera gives it room)
  let boxSide = 0, boxWallH = 0, boxBaseTh = 0, boxFloorY = 0, boxCY = 0, boxPieceR = 0;   // boxPieceR: the piece's radius about the spin axis — what the camera frames
  let boxSpin = 0, boxSpinTgt = null, boxSounded = false, boxSnapped = false, boxCamFrom = null, boxFlare = null;
  // idle turntable: once the glass closes, the WHOLE case (vitrine + piece, locked together)
  // revolves slowly — a display on a turntable — until the visitor first touches the
  // customization (dock press/focus, or a bead tap), then it settles square and stays put.
  // boxIdleSpin is kept wrapped to (-π/4, π/4]: the square case is 4-fold symmetric, so each
  // wrap shifts π/2 of case angle into boxSpin (piece total unchanged, box jump invisible) —
  // the settle after engagement is therefore never more than a 45° ease back to 0.
  let boxIdleSpin = 0, boxEngaged = false;
  // the smoke reveal: box.smoke(cb) billows warm smoke inside the case and runs cb at peak
  // obscurity, so a colour change is hidden mid-swap and REVEALED as the smoke clears.
  // Driven by the box clock in updateBox (never a timer — throttled timers pop effects late).
  const BOX_IDLE_RATE = 0.14;                          // rad/s — a full, unhurried turn in ~45s
  const engageBox = () => { if (boxMode) boxEngaged = true; };
  // colour buttons (.cfg-shell covers shells AND cords) deliberately do NOT engage: choosing
  // colours is part of the show — the case keeps revolving and the smoke reveal plays on the
  // turning turntable (the smoke group is a boxGroup child, so it rides the rotation).
  // The turntable stops only for the real work: Next, the roster, cuts, inputs, bead taps.
  const dockTouch = (e) => {
    if (!e.target || !e.target.closest) return;
    if (!e.target.closest(".box-dock")) return;
    if (e.target.closest(".cfg-shell")) return;
    engageBox();
  };
  document.addEventListener("pointerdown", dockTouch, true);
  document.addEventListener("focusin", dockTouch);
  window.addEventListener("makoma:pick", engageBox);
  let groundMesh = null, designApplied = false;

  function buildSmoke() {
    if (volSmoke) return;
    volSmoke = vfx.createSmoke({ boxSide, boxWallH, boxFloorY });
    boxGroup.add(volSmoke.mesh);
    boxDepthHide.push(volSmoke.mesh);
    const dbs = renderer.getDrawingBufferSize(new THREE.Vector2());
    volSmoke.setSize(dbs.x, dbs.y);
    // never block on this: compileAsync uses KHR_parallel_shader_compile where available.
    // (The idle prewarm below normally has it compiled long before the first colour tap.)
    if (renderer.compileAsync) renderer.compileAsync(scene, camera).catch(() => {});
    else renderer.compile(scene, camera);
  }
  // THE ENTRY STALL, PAID IN ADVANCE. Tapping Customize used to build the vitrine and compile
  // every one of its shaders (glass, plate, platforms, blob, and the smoke volume's 22-step
  // raymarch) inside the click — measured as a multi-second freeze on a CPU-throttled phone
  // before the fold could start moving. All of it now happens on an idle callback once the
  // hero has settled.
  //
  // The trap: renderer.compile() walks the scene with traverseVisible, and the vitrine is
  // built INVISIBLE — so compiling it in place warms nothing. Making it visible to compile
  // would flash the case into the hero on any frame that lands mid-compile. Instead a clone
  // (which SHARES materials and geometries, so the programs are the same ones) is staged in a
  // throwaway scene that is never rendered, and compiled against the live scene for lights.
  let prewarmed = false;
  function prewarmDesigner() {
    if (prewarmed || !ready || !model || boxMode) return;
    prewarmed = true;
    try {
      buildVitrine();
      buildSmoke();
      const probe = boxGroup.clone(true);
      probe.traverse((o) => { o.visible = true; });
      const tmp = new THREE.Scene();
      tmp.add(probe);
      const done = () => { tmp.remove(probe); };
      if (renderer.compileAsync) renderer.compileAsync(tmp, camera, scene).then(done).catch(done);
      else { renderer.compile(tmp, camera, scene); done(); }
    } catch (e) { /* prewarming is an optimisation: never let it break the designer */ }
    if (!slowNet) ensureCutEngine();          // the CSG stack is a network fetch — get it early too
  }
  function updateSmoke() {
    if (!volSmoke || !volSmoke.active) return;
    volSmoke.mesh.visible = true;
    volSmoke.updateCam(camera);
    const r = volSmoke.step(frameDt, idle);
    // the swap runs ONLY while the piece is fully shrouded; the t-gate is a safety net so a
    // pathological run can never leave the chosen colour unapplied
    if (smokeCb && (r.hidden || r.t > 1.4)) { const cb = smokeCb; smokeCb = null; cb(); }
    if (r.done) volSmoke.mesh.visible = false;
  }
  function buildVitrine() {
    if (boxGroup) return;
    // SIZE THE CASE FROM THE MODEL, NOT FROM THE LIVE SCENE. Every scene-derived measurement
    // here has failed in a different way, and each failure only showed up on someone's actual
    // phone: an axis-aligned box around a piece that SPINS swings 16% with the angle; the
    // reveal rigs park hidden parts far out; bounding spheres overshoot 40% because the cord is
    // one long mesh; and a scan of live meshes also picks up whatever the cut/laser stack has
    // added by then. modelR and modelHalfY are measured ONCE from the loaded GLB, before
    // anything stages the piece — so the case is now a pure function of the product, identical
    // on every device, at every moment, however the hero happens to be posed.
    // The load measurement is taken before the designer swaps caps (blank caps for unchosen
    // beads, CSG cut caps for chosen ones), and those reach further than the beads they replace:
    // measured worst live span 11.14 against a load radius of 4.90, i.e. 1.14x. The pad covers
    // that so the piece can never clip through the glass, and it keeps the case only ~1% wider
    // than the piece's widest turn — which is what lets the WHOLE case be in frame and the
    // bracelet still read large.
    boxPieceR = modelRingR * 1.15;
    boxSide = boxPieceR * 2;
    boxWallH = boxSide * 0.56;
    boxBaseTh = boxSide * 0.15;
    // the piece FLOATS, riding LOW in the glass — just clear of the plate, most of the air above
    boxFloorY = -modelHalfY - boxWallH * 0.16;   // canonical: the piece rides at y≈0 in box mode
    boxCY = boxFloorY + boxWallH * 0.42;    // what the box camera looks at
    boxGroup = new THREE.Group();
    const base = new THREE.Mesh(new THREE.BoxGeometry(boxSide * 1.06, boxBaseTh, boxSide * 1.06),
      new THREE.MeshStandardMaterial({ color: 0x060608, roughness: 0.7, metalness: 0.1, envMapIntensity: 0.02 }));
    // top face BURIED inside the plate (not coplanar with either plate face): the base and
    // plate tops both sat exactly at boxFloorY, and the lit base fought through the black
    // plate as a stepped z-fighting staircase — the "glitchy floor". 0.09×th puts the base
    // top between the plate's bottom (0.14×th) and top, hidden by the opaque plate.
    base.position.y = boxFloorY - boxBaseTh * 0.09 - boxBaseTh / 2;
    // BLACK, by founder decree (white → grey → black across rounds). And UNLIT black on purpose:
    // a lit plate — however dark its paint — reflects the studio key specularly at this camera's
    // near-grazing view and renders slate-grey. MeshBasic ignores lighting entirely, so the plate
    // is simply black; the piece's contact shadow is a painted blob on top (see below).
    boxPlate = new THREE.Mesh(new THREE.BoxGeometry(boxSide, boxBaseTh * 0.14, boxSide),
      new THREE.MeshBasicMaterial({ color: 0x08080a }));
    boxPlate.position.y = boxFloorY - boxBaseTh * 0.07;   // its TOP face is the floor under the piece
    // contact shadow: a soft PAINTED radial blob, not a shadow map. The real catcher rendered
    // blocky rectangles on the plate (both lights printed onto it, and the key's 44-unit shadow
    // frustum is far too coarse here) — glaring in the light theme. A floating piece only needs
    // a soft pool of dark beneath it, and paint has no acne.
    const blobCv = document.createElement("canvas"); blobCv.width = blobCv.height = 256;
    const bg2 = blobCv.getContext("2d");
    const grad = bg2.createRadialGradient(128, 128, 12, 128, 128, 122);
    grad.addColorStop(0, "rgba(0,0,0,0.5)"); grad.addColorStop(0.55, "rgba(0,0,0,0.26)"); grad.addColorStop(1, "rgba(0,0,0,0)");
    bg2.fillStyle = grad; bg2.fillRect(0, 0, 256, 256);
    const blob = new THREE.Mesh(new THREE.PlaneGeometry(boxSide * 0.82, boxSide * 0.82),   // SQUARE on purpose: an ellipse would flip its long axis on the turntable's invisible 90° wrap
      new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(blobCv), transparent: true, depthWrite: false }));
    blob.rotation.x = -Math.PI / 2;
    blob.position.y = boxFloorY + 0.012;
    blob.renderOrder = 1;
    boxDepthHide.push(blob);
    boxGroup.add(blob);
    // GLASS. Not `transmission` — that renders through the renderer's transmission buffer, which
    // under this pipeline (alpha canvas + EffectComposer) resolves WHITE and turned every pane
    // into frosted milk. Glass over a black stage is sold by absence + edges instead: panes at
    // near-zero opacity with a faint cool tint and a whisper of env sheen, and BRIGHT edge lines.
    // shader glass: view-dependent Fresnel + moving glare bands from a 4-fold-symmetric fake
    // studio rig (see vitrinefx.js) — reads as glass from every angle of the turntable, and
    // the 90° wrap maps the reflection pattern onto itself so it can never jump. Still no
    // `transmission` (white/frosted under the alpha-canvas + composer pipeline).
    const glassMat = vfx.paneMaterial();
    // edge bars share ONE shader material: cut-face green with Fresnel + glints that move
    // with the view, and a geometry-space shimmer (bars share geometry, so the 90° wrap swaps
    // identical patterns). Still deliberately NO bottom bar (it drew a line across the plinth).
    const edgeMat = vfx.edgeMaterial();
    const EDGE_T = 0.095;
    // FOUR HINGED WALLS + A LID, exactly a box net. Each wall is a nested pair: an OUTER group
    // carries the base placement + yaw (so "outward" is always the hinge frame's local +z), and an
    // inner HINGE group does nothing but rotate about its local X — rotation.x = π/2 is the pane
    // lying flat outward (the open net), 0 is the wall standing shut. The nesting is what keeps
    // the fold axis honest for the side walls; folding a yawed group with one Euler would rotate
    // about the wrong world axis. The lid is a child of the BACK wall's hinge, so the open net
    // shows wall + lid as one long flat arm (the drawing's long panel), and it can only close
    // after that wall has stood up.
    const hw = boxSide / 2, hy = boxFloorY + 0.02;             // hinge line a hair above the plate (z-fighting)
    const foldPane = (w, h) => {
      const hinge = new THREE.Group();
      const g = new THREE.PlaneGeometry(w, h);
      const m = new THREE.Mesh(g, glassMat); m.position.y = h / 2; m.renderOrder = 3;
      hinge.add(m);
      const bar = (sx, sy, px, py) => {
        const len = Math.max(sx, sy), th = Math.min(sx, sy);
        const b = new THREE.Mesh(new THREE.BoxGeometry(len, th, EDGE_T), edgeMat);
        if (sy > sx) b.rotation.z = Math.PI / 2;       // geometry is long-in-X (shimmer flows along it); stand uprights up here
        b.position.set(px, py, 0); b.renderOrder = 4; hinge.add(b);
      };
      bar(EDGE_T, h + EDGE_T, -w / 2, h / 2);        // left upright
      bar(EDGE_T, h + EDGE_T,  w / 2, h / 2);        // right upright
      bar(w + EDGE_T, EDGE_T, 0, h);                 // top rail — no bottom rail on purpose
      return hinge;
    };
    boxFolds = [];
    const mkWall = (px, pz, yaw, i) => {
      const outer = new THREE.Group();
      boxDepthHide.push(outer);            // glass must not write scene depth — smoke would clip on the panes
      outer.position.set(px, hy, pz); outer.rotation.y = yaw;
      const hinge = foldPane(boxSide, boxWallH);
      hinge.rotation.x = Math.PI / 2;                          // born open
      outer.add(hinge); boxGroup.add(outer);
      boxFolds.push({ hinge, at: BOX_FOLD_AT, done: false });
      return hinge;
    };
    mkWall(0, -hw, Math.PI, 0);
    mkWall(-hw, 0, -Math.PI / 2, 1);
    mkWall(hw, 0, Math.PI / 2, 2);
    mkWall(0, hw, 0, 3);
    // the vitrine's own downlight — a museum spot from above, so the piece is LIT over the plate
    // rather than backlit by it. Kept in its own STATIC rig, not the rising base, so the light
    // doesn't sweep up the piece during the rise.
    const spot = new THREE.SpotLight(0xffe9c4, 1.7, 0, 0.48, 0.7, 1.1);   // warm, restrained, and TIGHT — the cone hugs the floating piece so its pool doesn't paint the black plate grey
    spot.position.set(boxSide * 0.35, boxFloorY + boxWallH * 2.1, boxSide * 0.4);
    spot.target.position.set(0, boxFloorY, 0);
    // no shadow map: the contact shadow is PAINTED (the blob above). Every bias/near-far tuning
    // round still left blocky bands on the plate, so the map is off for good.
    boxLight = new THREE.Group(); boxLight.add(spot, spot.target);
    boxLight.visible = false;
    scene.add(boxLight);
    boxGroup.add(base, boxPlate);
    boxGroup.visible = false;
    scene.add(boxGroup);
    // (no cached per-node front table any more — box.focus() measures against the LIVE camera,
    // dock shift included, each time a bead is selected)
  }

  // The stored design onto the REAL model: the shell colourway recolours the shared shell colour (beads
  // and hub together — that IS what a colourway means), and each person's bead lights in their colour.
  function applyDesign() {
    const D = window.MAKOMA_DESIGN; if (!D || !model) return;
    const st = D.get();
    const shell = D.shellDef(st.shell), dark = shell.mark === "dark";
    matBlack.color.set(shell.hex);
    // a pale shell swallows gold, so its marks are burnt dark (design.js); they still light up when pulsed
    for (const L of beadLights) if (L.sym) {
      L.sym.color.set(dark ? 0x21160d : 0xFFC928); L.sym.metalness = dark ? 0 : 1; L.sym.roughness = dark ? 0.6 : 0.36;
      L.rest = dark || L.node >= LIT_BEADS ? 0 : SYM_REST;
    }
    if (D.cordDef) matCord.color.set(D.cordDef(st.cord).hex);   // the macramé itself — every cord part shares the material
    st.people.forEach((p, i) => { restHue[D.beadNode(i)] = p.glow; });
    designApplied = true;
    scheduleCuts(st);
  }

  // ==================================================================
  // CUSTOM CUTS. Each person's bead carries whatever they chose — an
  // Adinkra symbol, stencil initials, or their own traced artwork — as a
  // REAL cut through the cap (js/beadcut.js: blank redesigned cap minus
  // the extruded artwork, boolean CSG). Everything here is lazy: the CSG
  // stack, the font and the blank cap only load on first actual use, and
  // a bead whose choice equals the symbol BAKED onto it just shows the
  // pristine original mesh (the default bracelet costs zero CSG).
  // ==================================================================
  // the symbol each bead wears in the model, from the USB end round
  const BAKED = ["gye_nyame", "nsoroma", "sankofa", "aya", "akoma", "akoma_ntoaso", "nkonsonkonson", "tabono"];
  let cutMod = null, cutEngine = null, cutEnginePromise = null;
  let laser = null, laserMod = null;
  async function ensureLaser() {
    if (laser) return laser;
    if (!laserMod) laserMod = await import("./beadlaser.js?v=pilot-20261224");
    if (!laser) laser = laserMod.createLaser(THREE, { scene, camera });
    return laser;
  }
  // the laser is the act of CHOOSING. Restoring marks the visitor already picked — on entering
  // the box, or on any bulk re-apply — must land silently, or opening the designer with a saved
  // design fires a queue of carves nobody asked for.
  let silentCuts = false;
  const cutDome = {};                // node -> the dome material its blank and cut caps wear
  const cutKey = {};                 // node -> JSON of the spec currently applied ("" = original cap)
  let cutQueue = Promise.resolve();  // cuts serialise — CSG is fast but the store can churn faster

  function ensureCutEngine() {
    if (!cutEnginePromise) {
      cutEnginePromise = import("./beadcut.js?v=pilot-20261224").then(async (mod) => {
        cutMod = mod;
        while (!model || !ready) await new Promise((r) => setTimeout(r, 120));   // warm-up can outrun the GLB
        cutEngine = await mod.createCutEngine({
          model, MM,
          domeFor: (node) => cutDome[node] || (cutDome[node] = shellDome(beadLights[node], "CUT")),
          goldFor: (node) => beadLights[node].sym,
          onReplace(node, newMesh, origMesh) {
            const symbol = model.getObjectByName("PLATFORM" + (node || ""));
            if (symbol) symbol.visible = !newMesh;              // the cut has its own gold behind it
            if (newMesh) newMesh.name = "FB_CAP" + String(node) + "_CUT";   // beadNodeOf parses the leading digits → taps still select the person
            if (node === EXPLODE_NODE && beadAsm) {
              // the hero's exploding bead must lift whatever cap is CURRENT — swap the rig's ref.
              // Zero the rig FIRST: a cut can finish applying while the object-phase reveal is
              // mid-open, and attach() against a tilted pivot would bake the explode offset into
              // the new rest. The very next update() re-applies the live _e, so this is invisible.
              updateExplode(beadAsm, 0); beadAsm._e = 0;
              const part = beadAsm.parts.find((pt) => pt.obj === origMesh || pt.obj === beadAsm._cutObj);
              if (part) {
                if (!beadAsm._origRest) beadAsm._origRest = part.rest.clone();
                if (newMesh) {
                  origMesh.parent.attach(newMesh);                      // ride the explode pivot like the cap it replaces
                  part.obj = newMesh; part.rest = newMesh.position.clone(); beadAsm._cutObj = newMesh;
                } else {
                  part.obj = origMesh; part.rest = beadAsm._origRest.clone(); beadAsm._cutObj = null;
                }
              }
            }
          },
        });
        return cutEngine;
      });
      cutEnginePromise.catch((e) => {
        console.warn("[beadcut] engine init failed, will retry:", e);
        // retry, but not as a per-keystroke fetch storm — repaints call in constantly
        setTimeout(() => { cutEnginePromise = null; }, 5000);
      });
    }
    return cutEnginePromise;
  }

  async function svgForSpec(spec) {
    if (spec.type === "adinkra") return cutMod.adinkraSVG(spec.sym);
    if (spec.type === "initials") return await cutMod.initialsSVG(spec.text);
    if (spec.type === "upload") return spec.svg;
    return null;
  }

  function scheduleCuts(st) {
    const D = window.MAKOMA_DESIGN; if (!D) return;
    // The box is the MANUFACTURING context: a bead nobody has chosen for yet presents BLANK
    // there (including the two unassigned house beads), and gains its mark as it is chosen.
    // Outside the box the hero shows the finished display piece — unchosen beads wear their
    // baked symbols. cut = null distinguishes "not chosen" from an explicit choice.
    const specOf = {};
    st.people.forEach((p, i) => { specOf[D.beadNode(i)] = p.cut || null; });
    for (let node = 0; node < 8; node++) {
      const spec = node in specOf ? specOf[node] : null;    // the last two are nobody's — plain beads
      const isBaked = spec && spec.type === "adinkra" && spec.sym === BAKED[node];
      let key, action;
      // IN THE BOX every explicit choice is CUT, even the one symbol this bead happens to wear
      // in the baked model. Restoring to the baked cap was indistinguishable in the hero, but in
      // the manufacturing context it meant exactly one symbol per bead skipped the laser — the
      // mark simply appeared. Outside the box the baked cap is still the cheaper equivalent.
      if (spec && (!isBaked || boxMode)) { key = JSON.stringify(spec) + (boxMode ? "|box" : ""); action = "cut"; }
      else if (spec) { key = ""; action = "restore"; }      // the baked symbol, outside the box
      else if (boxMode) { key = "BLANK"; action = "blank"; }
      else { key = ""; action = "restore"; }
      if (cutKey[node] === key) continue;
      cutKey[node] = key;
      const withLaser = boxMode && !reduce && !silentCuts;   // decided NOW, not when the task runs
      cutQueue = cutQueue.then(async () => {
        if (cutKey[node] !== key) return;                   // superseded while queued
        try {
          if (action === "restore") { if (cutEngine) cutEngine.restore(node); return; }
          const eng = await ensureCutEngine();
          if (cutKey[node] !== key) return;
          if (action === "blank") { eng.applyBlank(node); return; }
          const svg = await svgForSpec(spec);
          if (!svg || cutKey[node] !== key) return;
          const opts = spec.type === "upload" ? { dropHoles: true } : {};
          // THE CARVE: in the box the mark is cut in front of you. The laser traces the real
          // fitted artwork on the cap that is currently on the bead, opening a true kerf as it
          // goes; the finished boolean (with proper cut walls) lands when the beam is done.
          if (withLaser) {
            try {
              const lz = await ensureLaser();
              if (cutKey[node] !== key) return;
              // a change of mind gets a FRESH blank to carve — you can't un-cut a cap
              if (!eng.installed(node) || eng.installed(node).userData.carved) eng.applyBlank(node);
              const cap = eng.installed(node);
              const shapes = eng.fitShapes(svg, opts);
              if (cap && shapes.length) {
                await new Promise((done) => {
                  let settled = false;
                  const fin = () => { if (!settled) { settled = true; done(); } };
                  // a hard wall-clock guard: if the tab is hidden the rAF clock stops and the
                  // carve would never finish, wedging the cut queue behind it
                  const guard = setTimeout(() => { try { lz.abort(); } catch (e) {} fin(); }, 12000);
                  lz.start({
                    node, shapes, capMesh: cap, matShell: matBlack,
                    halfMM: eng.WINDOW_MM * 0.62, capThickMM: eng.TOP_MM,
                    // the emitter is bolted high in the case's back corner and rides the
                    // turntable with it, so the beam always rakes in from inside the chamber
                    headAt: (out) => {
                      out.set(boxSide * 0.40, boxFloorY + boxWallH * 0.93, -boxSide * 0.40);
                      boxGroup.localToWorld(out);
                    },
                    isStale: () => cutKey[node] !== key,
                    onDone: () => { clearTimeout(guard); fin(); },
                  });
                  laserSound(2.4);
                });
              }
            } catch (e) { console.warn("[beadlaser]", e); }
            if (cutKey[node] !== key) return;
          }
          const done = await eng.applyCut(node, svg, opts);
          if (done && done.mesh) done.mesh.userData.carved = true;
        } catch (e) { console.warn("[beadcut]", node, e); if (cutKey[node] === key) cutKey[node] = undefined; }   // must stay retryable
      });
    }
  }

  // the panel's bridge (configurator.js is a classic script and cannot import the module)
  window.__hero.cut = {
    warm: () => { ensureCutEngine(); },
    initialsSVG: async (text) => { await ensureCutEngine(); return cutMod.initialsSVG(text); },
    manufacturingSVG: async (spec, label) => {
      await ensureCutEngine();
      const svg = await svgForSpec(spec);
      return svg ? cutMod.manufacturingSVG(svg, label) : null;
    },
  };


  // the public door: GO to the designer's place on the page — the crossing does the rest
  function openBox() {
    const cust = $("#customize"); if (!cust) return;
    introFinish(true);                                 // the designer outranks the opening
    audioCtx();                                        // wake audio inside the gesture
    if (section.classList.contains("no3d")) {          // no-WebGL fallback: the panel alone, over the poster
      section.classList.add("in-box"); showDesigner(true);
      lockScroll(); setBoxURL(true);
      return;
    }
    if (boxExitT0 != null) {                           // asked back in while the exit fold plays: don't
      setBoxURL(true); reopenAfterExit = true;         // swallow the tap — finish the fold, then re-enter
      return;
    }
    if (boxMode || pendingBox) return;
    // the canvas is sticky only inside the hero — make sure the visitor is looking at it. The hero is
    // no longer always at y=0: on / the two-button landing screen sits above it (2026-09-23).
    const heroTop = Math.round(section.getBoundingClientRect().top + window.scrollY);
    // "instant", not "auto": auto follows html{scroll-behavior:smooth}, and the animation's own scroll events
    // expired the pending open below, so a Customize tap before the model loaded never opened (review).
    if (Math.abs(window.scrollY - heroTop) > 4) window.scrollTo({ top: heroTop, behavior: "instant" });
    target = progress = 0;
    setBoxURL(true);
    if (ready) { enterBox(); lockScroll(); }
    else {
      pendingBox = true;                               // model still loading: enter the moment it's ready
      // …and SAY so. This is the tap that reads as lag: the boot may already be running (a
      // scroll started it), so the deferred-boot handler has detached and nothing else was
      // acknowledging the press. enterBox clears it when the fold starts.
      document.querySelectorAll("[data-open-box]").forEach((o) => o.classList.add("is-working"));
    }
  }
  // the state change the boundary crossing performs
  function enterBox() {
    if (boxMode) return;
    const cust = $("#customize"); if (!cust) return;
    for (const rv of reveals) { rv._e = 0; rv._prevE = 0; updateExplode(rv, 0); }   // the open bead closes for the catch
    for (const id of ["#hubLabels", "#beadLabels", "#beadWords"]) { const h = $(id); if (h) h.style.opacity = "0"; }
    if (seqLine1) { seqLine1.group.visible = false; seqLine2.group.visible = false; }   // the word beat stays OUT of the vitrine
    buildVitrine();
    if (groundMesh) groundMesh.visible = false;
    if (gatherGroup) gatherGroup.visible = false;
    spin.visible = true;
    ensureCutEngine();                                 // warm the cut stack the moment the designer opens
    boxMode = true; boxT0 = idle; boxSounded = false; boxSnapped = false; boxFlare = null; boxSpread = 1; boxPanelShown = false;
    boxIdleSpin = 0; boxEngaged = false; boxGroup.rotation.y = 0;   // fresh turntable on every entry
    silentCuts = true;                                 // marks already chosen simply ARE cut
    applyDesign();                                     // AFTER boxMode flips: unchosen beads present blank in here
    silentCuts = false;
    boxSpin = spin.rotation.y; boxSpinTgt = null;
    boxGroup.visible = true; boxLight.visible = true;
    for (const f of boxFolds) { f.done = false; f.hinge.rotation.x = Math.PI / 2; }
    // start the flight from the camera's REAL current aim — snapping the look-target to the
    // origin on frame one visibly threw the piece into the top corner on phones
    const _fwd = new THREE.Vector3();
    camera.getWorldDirection(_fwd);
    boxCamFrom = { pos: camera.position.clone(), tgt: camera.position.clone().addScaledVector(_fwd, camera.position.length() || 10) };
    boxRevFrom = null; boxCamBlend = 0; caseNow.set = false; measureCase(true);
    document.querySelectorAll("[data-open-box].is-working").forEach((o) => o.classList.remove("is-working"));
    section.classList.add("in-box");
    // The fixed nav sits ABOVE the designer (z-index 60) and the page behind is only
    // overflow-locked — Tab and hash-navigation could still drag it around under the vitrine.
    // The rest of the page goes inert while the designer is a place you are IN.
    for (const el of document.querySelectorAll("main > section:not(#hero), main > footer")) el.inert = true;
    // the dock's arrival is keyed to the BOX CLOCK inside updateBox, not a wall-clock timer —
    // a setTimeout can fire while rAF is paused (hidden tab, heavy load) and pop the dock in
    // before the fold has visually finished
  }

  function finalizeClose() {
    boxMode = false; boxExitT0 = null; boxRevFrom = null;
    window.dispatchEvent(new CustomEvent("makoma:boxclose"));
    if (camera.fov !== 32) { camera.fov = 32; camera.updateProjectionMatrix(); }   // hand the lens back to the object phase
    if (designApplied) applyDesign();                  // unchosen beads go back to their baked display symbols
    boxGroup.visible = false; if (boxLight) boxLight.visible = false;
    orient.position.y = 0;
    if (groundMesh) groundMesh.visible = true;
    objTurnArmed = false;                              // the object phase re-arms → re-opens on a whole piece
    section.classList.remove("in-box");
    for (const el of document.querySelectorAll("main > section:not(#hero), main > footer")) el.inert = false;
    // Back to /customize (or a CTA tap) landed while the fold was playing: the intent was
    // queued in reopenAfterExit, not swallowed — honour it now that the choreography has
    // finished. Deliberately does NOT consult urlSaysCustomize() here: the close's own
    // history.back() is asynchronous, so on a fold-free path (reduced motion) the URL can
    // still read /customize at this instant and a live check would re-open what the visitor
    // just closed. Every legitimate reopen sets the flag via popstate or openBox.
    if (reopenAfterExit) {
      reopenAfterExit = false;
      openBox();
      return;
    }
    // a nav link tapped from inside the designer: the fold has cleared, glide to the section
    if (pendingNavHash) {
      const dest = $(pendingNavHash); pendingNavHash = null;
      if (dest) dest.scrollIntoView({ behavior: reduce ? "auto" : "smooth" });
    }
    update(progress);                                  // repaint the object phase
  }
  function closeBox(opts) {
    if (section.classList.contains("no3d")) {
      section.classList.remove("in-box"); showDesigner(false);
      return;
    }
    if (!boxMode || boxExitT0 != null) return;
    showDesigner(false);
    if (opts && opts.reverse && !reduce) {
      // The catch plays backwards — walls unfold to the open net, the base sinks away, the piece
      // settles out of its float. Capture the pose AS IT IS: closing mid-entry (Escape during the
      // fold) must reverse from wherever the walls actually are, not teleport them to fully-shut.
      boxRevFrom = {
        hinge: boxFolds.length ? boxFolds[0].hinge.rotation.x / (Math.PI / 2) : 0,   // 0 = walls up, 1 = open net
        spread: boxSpread,
        y: boxGroup ? boxGroup.position.y : 0,
        float: orient.position.y,
        cam: boxCamBlend,
      };
      boxExitT0 = idle;
      return;
    }
    finalizeClose();
  }

  // Tall screens: the glass stands in the clear space between the name and the controls. The plinth goes
  // behind the controls when there is no room for it, and the stylesheet fades it out there (--ctl-top).
  function measureCase(fresh) {
    const who = $(".box-who"), ctl = $(".box-controls"), root = $("#customize");
    if (!who || !ctl || !root) return;
    const y0 = canvas.getBoundingClientRect().top, step = root.dataset.step;
    const top = who.getBoundingClientRect().bottom - y0 + 8, bot = ctl.getBoundingClientRect().top - y0 - 6;
    const same = !fresh && step === caseBand.step;   // within a step the case only ever makes room; it does not bob as tabs change
    caseBand.top = same ? Math.max(caseBand.top, top) : top; caseBand.bot = same ? Math.min(caseBand.bot, bot) : bot; caseBand.step = step;
    root.style.setProperty("--ctl-top", Math.round(bot + 6) + "px");
  }
  if (window.ResizeObserver) {
    const ro = new ResizeObserver(() => measureCase(false));
    for (const s of [".box-who", ".box-controls"]) if ($(s)) ro.observe($(s));
  }
  function caseSeat(d0, vHalf, el, h) {
    const a = caseNow.set && !reduce ? 1 - Math.exp(-frameDt * 7) : 1;
    caseNow.top += (caseBand.top - caseNow.top) * a; caseNow.bot += (caseBand.bot - caseNow.bot) * a; caseNow.set = true;
    const { top, bot } = caseNow, room = Math.max(bot - top, 60), se = Math.sin(el), ce = Math.cos(el);
    const R = boxSide * 0.72, floor = boxFloorY - boxCY;                    // the turntable's widest pose: corner to the front
    const px = (y, f, d) => (y * ce - f * se) / (d - y * se - f * ce) / vHalf * h / 2;   // px above the aim point
    let d = d0;
    const lid = () => px(floor + boxWallH, -R, d), foot = () => px(floor, R, d);
    for (let i = 0; i < 4; i++) d *= Math.max(1, (lid() - foot()) / room);
    d = Math.min(d, d0 / 0.62);                                             // never a toy: past this the controls simply overlap it
    const most = h / 2 - lid() - top, least = h / 2 - foot() - bot, all = h / 2 - px(floor - boxBaseTh, R * 1.06, d) - bot;
    return { d, up: least > most ? (least + most) / 2 : Math.min(most, Math.max(0.06 * h, all)) };
  }
  function boxCamera(blend) {
    const az = BOX_AZ * DEG, el = BOX_EL * DEG, wide = WIDE.matches;
    // portrait gets a LONGER LENS in the vitrine: at fov 32 up close, the near glass wall
    // blooms in perspective while the piece — half a case deeper — renders small. Narrowing
    // to 26 flattens that; blended with the entry so there is no zoom pop.
    const portrait0 = Math.max(camera.aspect, 0.05) < 1;
    const wantFov = portrait0 ? 24 : 32;
    if (Math.abs(camera.fov - (32 + (wantFov - 32) * blend)) > 0.01) { camera.fov = 32 + (wantFov - 32) * blend; camera.updateProjectionMatrix(); }
    const vHalf = Math.tan(camera.fov * 0.5 * DEG);
    const aspect = Math.max(camera.aspect, 0.05), portrait = aspect < 1;
    // fit the vitrine: its own half-extents, with room for the drop above it
    // while the net lies open it is far wider than the box — widen the fit with boxSpread and
    // let it tighten as the walls stand up
    // 0.82, not 0.78: the turntable holds the case at up to 45° where its projected width is
    // the DIAGONAL (~0.75×side half-width for the 1.06× base) — 0.78 clipped the near corner
    // off-frame at the rotation extremes
    // portrait: the piece is the subject — fit tight and let the OPEN NET clip at the sides
    // during the fold (it is packaging); desktop keeps room for the whole net
    const hHalf = (boxWallH + boxBaseTh) * (portrait ? 0.58 : 0.64);   // portrait: show the plinth and the lid rim, not just the glass
    // Portrait fits the WHOLE CASE (Melvin: "I want to be able to see the whole box, but it
    // should still be large"), measured at the turntable's worst angle where the case presents
    // its DIAGONAL rather than a flat face — otherwise the corners clip as it revolves.
    // 0.5*sqrt(2)*1.03 ≈ 0.73 of the side, so the glass just clears the frame at every angle.
    const wHalf = (portrait ? boxSide * 0.70 : boxSide * 0.82)
                  * (1 + (portrait ? 0.15 : 0.7) * boxSpread);
    const wFill = portrait ? 1.0 : 0.6, hFill = portrait ? 0.60 : 0.72;
    let d = Math.max(wHalf / (vHalf * aspect * wFill), hHalf / (vHalf * hFill)), up = 0;
    if (!wide) { const c = caseSeat(d, vHalf, el, canvas.clientHeight || 1); d = c.d; up = c.up; }
    seat(1 - blend, openDown * (1 - blend) - up * blend);
    const ce = Math.cos(el);
    const pos = new THREE.Vector3(Math.cos(az) * ce * d, Math.sin(el) * d + boxCY, Math.sin(az) * ce * d);
    const tgt = new THREE.Vector3(0, boxCY, 0);
    if (boxCamFrom && blend < 1) {
      pos.lerpVectors(boxCamFrom.pos, pos, blend);
      tgt.lerpVectors(boxCamFrom.tgt, tgt, smooth(0.3, 1, blend));   // aim leaves the piece only once the box is around it
    }
    camera.position.copy(pos);
    camera.lookAt(tgt);
    // the controls congregate in ONE dock: a right-hand column on wide screens (the scene shifts left),
    // a bottom strip on phones (caseSeat lifts the scene clear of it)
    if (wide) {
      const w = canvas.clientWidth || 1, h = canvas.clientHeight || 1;
      const worldPerPx = d * Math.tan(camera.fov * 0.5 * DEG) / (h * 0.5);
      camera.updateMatrixWorld(true);
      const _s = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);   // camera-right: move the camera RIGHT → the scene reads LEFT
      camera.position.addScaledVector(_s, caseShift(w) * worldPerPx * blend);   // the shift arrives with the framing
    }
  }

  function updateBox() {
    // THE REVERSE — leaving upward plays the fold backwards on its own clock
    if (boxExitT0 != null) {
      const te = idle - boxExitT0;
      const u = clamp(te / 1.7, 0, 1);
      const e = u * u * u * (u * (6 * u - 15) + 10);
      // every channel unwinds from the pose captured at close — an interrupted entry reverses
      // from where it actually was instead of snapping to the fully-open state first
      const rv = boxRevFrom || { hinge: 0, spread: 0, y: 0, float: 0.06 * modelR, cam: 1 };
      for (const f of boxFolds) f.hinge.rotation.x = (rv.hinge + (1 - rv.hinge) * e) * Math.PI / 2;   // unfold to the open net
      boxSpread = rv.spread + (1 - rv.spread) * e;
      boxGroup.position.y = rv.y + (-3.0 * modelR - rv.y) * smooth(0.5, 1, u); // the base sinks away late
      orient.position.y = (1 - e) * rv.float;                                  // the float eases out
      boxIdleSpin *= 1 - e;                                                    // the turntable unwinds with the fold
      boxGroup.rotation.y = boxIdleSpin;
      spin.rotation.y = boxSpin + boxIdleSpin;
      updateSmoke();                                                           // a live billow just fades through the exit
      boxCamera(rv.cam * (1 - e));                                             // the framing unwinds from the blend it reached
      if (u >= 1) finalizeClose();
      return;
    }
    const t = reduce ? 99 : idle - boxT0;
    // THE PIECE: it never falls. A slight rise as the mode opens — it lets go of the page — then
    // a slow weightless bob, riding low over the plate.
    const float = smooth(0, 1.6, t);
    orient.position.y = float * (0.06 * modelR + (reduce ? 0 : 0.035 * modelR * Math.sin(idle * 0.5)));
    // THE BASE rises from below with a soft breath of air…
    const rise = smooth(BOX_RISE_AT, BOX_RISE_AT + BOX_RISE_T, t);
    boxGroup.position.y = (1 - rise) * (-3.0 * modelR);
    if (!boxSounded && t >= BOX_RISE_AT) { boxSounded = true; if (!reduce) dropRise(); }
    // …then all four walls fold up TOGETHER on one slow smootherstep — eased at both ends, no
    // snap, no shudder. One quiet breath of air as they rise, one soft touch as they stand.
    const u = clamp((t - BOX_FOLD_AT) / BOX_FOLD_T, 0, 1);
    const e = u * u * u * (u * (6 * u - 15) + 10);
    for (const f of boxFolds) f.hinge.rotation.x = (1 - e) * Math.PI / 2;
    boxSpread = 1 - e;                                         // the camera gives the open net room
    if (u >= 1 && !boxSnapped) { boxSnapped = true; if (!reduce) noiseWhoosh(0.35, 700, 380, 0.022); }
    // the dock arrives once the glass has closed; "makoma:boxopen" tells the configurator to
    // present the currently-selected person's bead (the only rotation the piece does in here)
    if (!boxPanelShown && t >= BOX_PANEL_AT) {
      boxPanelShown = true;
      const cust = $("#customize");
      if (cust) { showDesigner(true); window.dispatchEvent(new CustomEvent("makoma:boxopen")); }
    }
    const dt = frameDt;
    // THE TURNTABLE: case + piece revolve as one once the glass has closed, until first touch.
    if (!boxEngaged && !reduce && t >= BOX_PANEL_AT) {
      boxIdleSpin += BOX_IDLE_RATE * dt;
      if (boxIdleSpin > Math.PI / 4) {                             // 4-fold wrap: box jump invisible, piece total unchanged
        boxIdleSpin -= Math.PI / 2; boxSpin += Math.PI / 2; if (boxSpinTgt != null) boxSpinTgt += Math.PI / 2;
      }
    } else if (boxIdleSpin !== 0) {
      boxIdleSpin *= Math.max(0, 1 - 2.5 * dt);                    // touched: settle square
      if (Math.abs(boxIdleSpin) < 0.002) boxIdleSpin = 0;
    }
    boxGroup.rotation.y = boxIdleSpin;
    // the piece itself turns only when a person is selected, easing their bead to the front
    if (boxSpinTgt != null) {
      // engaged: target is a WORLD angle (turntable settling to 0). Un-engaged: target is
      // RELATIVE to the turntable — chasing a world angle against the advancing rotation
      // never converges (steady-state lag > the clear threshold) and pins the piece to the
      // camera while the case revolves under it. Relative, the piece rides the turntable.
      const d = angDelta(boxSpin + (boxEngaged ? boxIdleSpin : 0), boxSpinTgt);
      boxSpin += d * Math.min(1, 5 * dt);
      if (Math.abs(d) < 0.012) boxSpinTgt = null;
    }
    spin.rotation.y = boxSpin + boxIdleSpin;
    // lights: the domes stay plain so the colourway shows, each symbol gleams in its person's colour,
    // and a pulse lights that one bead from inside for a moment
    const ft = boxFlare ? (idle - boxFlare.t0) / 1.3 : 1;
    for (let n = 0; n < 8; n++) { beadLights[n].tint.value.set(restHue[n]); setLight(beadLights[n], boxFlare && boxFlare.node === n ? smooth(0, 0.14, ft) * (1 - smooth(0.4, 1, ft)) : 0); }
    if (ft >= 1) boxFlare = null;
    updateSmoke();
    boxCamBlend = reduce ? 1 : smooth(0, BOX_CAM_T, t);   // recorded so an interrupted entry can unwind from here
    boxCamera(boxCamBlend);
  }

  window.__hero.box = {
    open: openBox,
    close: closeBox,
    get isOpen() { return boxMode; },
    // diagnosis hook (harmless, like seq()): the live state machine at a glance
    get debug() { return { boxMode, exit: boxExitT0 != null, reopen: reopenAfterExit, pending: pendingBox, panel: boxPanelShown, t: boxT0 != null ? +(idle - boxT0).toFixed(2) : null, hist: history.state ? JSON.stringify(history.state) : null }; },
    focus(node) {
      if (!boxMode || !model) return;
      // aim the bead at where the camera ACTUALLY is (including the dock's screen shift) —
      // the old cached per-azimuth table left far-side beads half out of frame
      const plat = model.getObjectByName("PLATFORM" + (node === 0 ? "" : String(node)));
      if (!plat) return;
      plat.geometry.computeBoundingBox();
      const pc = plat.geometry.boundingBox.getCenter(new THREE.Vector3());
      const camP = camera.getWorldPosition(new THREE.Vector3());
      const ctr = spin.getWorldPosition(new THREE.Vector3());
      const dir = camP.sub(ctr); dir.y = 0; dir.normalize();
      const sav = spin.rotation.y, v = new THREE.Vector3();
      let best = -Infinity, bth = boxSpin;
      for (let k = 0; k < 144; k++) {
        const th = k / 144 * TAU;
        spin.rotation.y = th; spin.updateMatrixWorld(true);
        v.copy(pc).applyMatrix4(plat.matrixWorld).sub(ctr); v.y = 0; v.normalize();
        const d = v.dot(dir);
        if (d > best) { best = d; bth = th; }
      }
      spin.rotation.y = sav; spin.updateMatrixWorld(true);
      boxSpinTgt = boxEngaged ? bth : bth - boxIdleSpin;   // un-engaged: aim within the turntable's frame (see updateBox)
    },
    pulse(node, hex) {
      if (!boxMode) return;
      if (hex) restHue[node] = hex;
      boxFlare = { node, t0: idle };
    },
    dye(cb, hex) {
      // cord colour: the dipping, not the chamber. Old colour is captured BEFORE the store
      // swap so the un-swept part of the cord keeps showing it until the front arrives.
      if (!boxMode || reduce || section.classList.contains("no3d")) { if (cb) cb(); return; }
      dyeU.uDyeOld.value.copy(matCord.color);
      if (cb) cb();                                      // applyDesign() sets matCord.color to `hex`
      // freeze the sweep to whatever "screen right" is at this instant, flattened to the
      // horizontal so the front is an upright plane crossing the piece
      camera.updateMatrixWorld(true);
      dyeAxis0.setFromMatrixColumn(camera.matrixWorld, 0); dyeAxis0.y = 0; dyeAxis0.normalize();
      dyeYaw0 = spin.rotation.y;
      dyeT0 = idle; dyeU.uDyeOn.value = 1;
      dyeU.uDyeFront.value = modelR * 1.3;
      noiseWhoosh(1.0, 300, 110, 0.009);                 // a soft immersion, not the pneumatic hiss
    },
    // shell colour: WATER thrown over the piece. The swap lands while the crown is at its
    // fullest and the piece is buried in sheets and droplets.
    smoke(cb, hex) {
      // the decontamination chamber: four pressurized jets flood the case in the CHOSEN
      // colour, cb swaps the piece only while it is fully hidden, and the clearing smoke
      // reveals it. Anywhere the effect can't play, the change just applies.
      if (!boxMode || reduce || section.classList.contains("no3d")) { if (cb) cb(); return; }
      buildSmoke();
      smokeCb = cb || null;                            // re-fire replaces a pending swap (last click wins)
      volSmoke.fire(hex);
      volSmoke.mesh.visible = true;
      noiseWhoosh(0.32, 1500, 520, 0.018);             // the pressurized burst of the nozzles...
      noiseWhoosh(1.1, 620, 240, 0.011);               // ...settling into a hiss that ends with it
    },
  };
  // "Customize bracelet" / "Design yours" open the box (the anchor
  // stays as fallback markup for non-JS; with the module alive the cinematic takes over)
  for (const el of document.querySelectorAll("[data-open-box]")) {
    el.addEventListener("click", (e) => { e.preventDefault(); openBox(); });
  }
  // Explicit close: play the reverse fold (walls unfold, the piece lifts out), free the page,
  // and step the URL back off /customize. Scroll no longer enters or exits the designer.
  const consumeNavHash = () => {
    if (!pendingNavHash) return;
    const dest = $(pendingNavHash); pendingNavHash = null;
    if (dest) dest.scrollIntoView({ behavior: reduce ? "auto" : "smooth" });
  };
  const exitBox = () => {
    if (designerPage) return;                          // the designer IS that page: there is nothing to shut it onto
    unlockScroll();
    setBoxURL(false);
    // An explicit close CANCELS any queued re-entry. Without this, X pressed while the exit
    // fold was still playing (with a Back/Forward reopen queued) let finalizeClose race the
    // history popstate and re-open the designer against the visitor's action — the box came
    // back by itself and, from the suite's angle, never closed.
    reopenAfterExit = false;
    const pendingOnly = pendingBox && !boxMode;        // intent armed but the fold never started —
    pendingBox = false;                                // there is no choreography to reverse
    if (section.classList.contains("no3d")) { closeBox(); consumeNavHash(); return; }
    if (pendingOnly) { consumeNavHash(); return; }
    closeBox({ reverse: true });
  };
  const boxCloseBtn = document.getElementById("boxClose");
  if (boxCloseBtn) boxCloseBtn.addEventListener("click", exitBox);
  // Escape also cancels a PENDING open (tapped Customize, model still loading) — without this the
  // intent has no cancellation path and fires whenever the model lands.
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && (boxMode || pendingBox)) exitBox(); });
  // A pending open is an intent, not a contract: if the visitor scrolls meaningfully away while
  // the model is still loading, they've moved on — expire it rather than yanking them into the
  // designer minutes later when the hero next crosses the viewport.
  window.addEventListener("scroll", () => {
    if (pendingBox && !boxMode && !designerPage && Math.abs(section.getBoundingClientRect().top) > window.innerHeight * 0.5) {
      pendingBox = false;
      setBoxURL(false);
      document.querySelectorAll("[data-open-box]").forEach((o) => o.classList.remove("is-working"));   // an expired intent must not leave the buttons spinning
    }
  }, { passive: true });
  // The fixed nav floats above the open designer. A nav link tapped in there should WORK — close
  // the designer, then go — instead of scrolling the locked page around underneath the vitrine.
  document.addEventListener("click", (ev) => {
    if (!(boxMode || pendingBox)) return;
    const a = ev.target && ev.target.closest && ev.target.closest('a[href^="#"]');
    if (!a || a.closest("#customize") || a.hasAttribute("data-open-box")) return;
    ev.preventDefault();
    pendingNavHash = a.getAttribute("href");
    exitBox();
  }, true);
  // Browser back/forward mirror open/close — /customize in the URL means the designer is open.
  window.addEventListener("popstate", () => {
    const wants = urlSaysCustomize();
    const closing = boxExitT0 != null;
    if (wants) {
      if (closing) { reopenAfterExit = true; return; }         // Back into a playing exit: queue, don't swallow
      const isOpen = boxMode || pendingBox || section.classList.contains("in-box");
      if (!isOpen) openBox();
    } else {
      reopenAfterExit = false;                                 // Forward-then-Back settled on closed
      const isOpen = boxMode || pendingBox || section.classList.contains("in-box");
      if (!isOpen) return;
      unlockScroll();
      pendingBox = false;
      if (section.classList.contains("no3d")) { closeBox(); return; }
      closeBox({ reverse: true });                             // guarded no-op if the exit is already playing
    }
  });

  // a CTA click that landed before this module finished wiring (the global capture listener
  // recorded it): honour it now — openBox parks it in pendingBox if the model is still loading
  if (earlyBoxIntent) { earlyBoxIntent = false; openBox(); }

  // live re-apply while designing (and keep the design on the hero afterwards)
  if (window.MAKOMA_DESIGN) window.MAKOMA_DESIGN.subscribe(() => { if (designApplied) applyDesign(); });

  let model = null;
  if (loaderEl) loaderEl.classList.remove("hide");
  const draco = new DRACOLoader(); draco.setDecoderPath("assets/vendor/three/draco/");
  const loader = new GLTFLoader(); loader.setDRACOLoader(draco);
  const fail = (err) => {
    console.warn("[hero3d] CAD load failed:", err);
    section.classList.add("no3d");
    section.classList.remove("live3d");
    if (loaderEl) loaderEl.style.display = "none";
    poster.classList.remove("hide");
    // A visitor who explicitly asked for the designer (/customize, or a CTA tap mid-load) must
    // not be stranded on a silent poster: the render loop that would consume pendingBox never
    // starts on this path. Re-route the intent through openBox, whose no3d branch opens the
    // panel over the poster.
    if (pendingBox) { pendingBox = false; if (designerPage) openPosterPanel(); else openBox(); }
  };
  const cordReady = Promise.all(braidIn).catch(() => { matCord.normalMap = matCord.roughnessMap = null; matCord.needsUpdate = true; });   // a plain cord beats a broken one
  const loadModel = (onLoad, onError) => {
    const show = (g) => cordReady.then(() => onLoad(g)).catch(onError);
    if (modelEarly) modelEarly.then((buf) => loader.parse(buf, "assets/models/", show, onError), onError);
    else loader.load(MODEL, show, undefined, onError);
  };
  loadModel((g) => {
    model = g.scene;
    for (let n = 0; n < 8; n++) {
      const e = model.getObjectByName("BEAD" + n);
      beadAt[n] = { pos: e.position.clone(), quat: e.quaternion.clone(), out: OUTWARD.clone().applyQuaternion(e.quaternion), front: Math.atan2(e.position.z, e.position.x) };
    }
    model.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = true; o.receiveShadow = true;
      const b = beadPart(o.name);
      if (b) o.material = b.kind === "PLATFORM" ? symbolMat(beadLights[b.node]) : shellDome(beadLights[b.node], b.kind);
      else o.material = o.name.indexOf("CORD_") === 0 ? matCord : o.name === "HUB_PORT" ? matMetal : matBlack;
    });
    initHeroText();     // capture the sub-line the object phase cycles its copy through
    build();
    setupExplode();
    litBeads(beadLights, 0, 1);   // the first frame is already lit
    onScroll();
    // FIRST paint — deliberately after setupExplode(), see the note at the end of build(). Behind the landing
    // the hero is off screen, so compile the shaders in parallel first (KHR_parallel_shader_compile) instead
    // of inside a presented frame, which stalled the landing video (review, 2026-09-23).
    const firstPaint = () => render();
    if (behindLanding && renderer.compileAsync) renderer.compileAsync(scene, camera).then(firstPaint, firstPaint);
    else firstPaint();
    if (introEligible()) introStart();   // the one-time cinematic opening
    buildGather();      // clone the FINISHED hero bracelet (after setupExplode → glow + hub correct) for the circle
    // setupExplode queued the bead's circuit rather than fetching it. Pull it in once the main thread
    // goes quiet (the timeout is the backstop for browsers without requestIdleCallback, e.g. older Safari).
    whenHeroSeen(() => (window.requestIdleCallback || ((fn) => setTimeout(fn, 1500)))(requestBoards, { timeout: 4000 }));
  }, fail);
}
