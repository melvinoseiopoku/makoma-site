/* ============================================================
   M'AKOMA — the bead cut engine (lazy module)
   ------------------------------------------------------------
   Turns any SVG artwork into a REAL cut through a bead's dome: the
   extruded artwork is boolean-subtracted from the plain dome
   (three-bvh-csg), and the result replaces that bead's dome on the hero
   model. A real hole with cut walls and gold behind it, never a texture.

   Loaded only from the designer (dynamic import), so the page's first
   paint never pays for it: CSG + BVH + this file arrive on first use.

   blank_dome.glb holds two parts in the bead's own frame, in millimetres:
   BLANK_DOME, the pilot's dome with its symbol filled in, and GOLD_PLATE,
   the gold that sits just under the crown and shows through a cut. +Z is
   out through the symbol, +Y is up. The model carries an empty per bead
   (BEAD0…BEAD7) in that same frame, so placing a dome is copying it.
   ============================================================ */
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/addons/loaders/DRACOLoader.js";
import { SVGLoader } from "three/addons/loaders/SVGLoader.js";
import { Brush, Evaluator, SUBTRACTION } from "three-bvh-csg";

const TOP_MM = 6.4;                               // how far the crown stands above the bead's centre
const WINDOW_MM = 7.6;                            // max symbol diameter — sits inside the 9.5 mm gold plate
const TARGET_INK_MM2 = 18;                        // every cut removes the SAME area of cap — a lone "M" and
                                                  // a three-letter "MUM" carry equal visual weight. 18 mm² is
                                                  // the centre of the adinkra masters' range (12.4–32.3 mm²
                                                  // under the old fit), so the family barely moves.
const MIN_CUT_MM = 0.8;                           // narrowest cut that survives manufacturing at bead scale
const TOL_MM = 0.01;                              // how far a trimmed outline may stray from the artwork

/* Curves arrive sampled far finer than a bead can show: up to 8,000 points a symbol, which froze the
   page for a second or two per cut. Keep only the points that bend the outline by more than TOL_MM
   (Douglas-Peucker on a closed ring): the same cut, in a fraction of the time. */
function trimmed(ring) {
  const p = ring.slice();
  if (p.length > 1 && p[0].distanceTo(p[p.length - 1]) < 1e-6) p.pop();
  const n = p.length;
  if (n < 8) return p;
  let far = 0, fd = -1;
  for (let i = 1; i < n; i++) { const d = p[0].distanceToSquared(p[i]); if (d > fd) { fd = d; far = i; } }
  const keep = new Uint8Array(n + 1); keep[0] = keep[far] = 1;
  const todo = [[0, far], [far, n]];
  while (todo.length) {
    const [a, b] = todo.pop(), A = p[a], B = p[b % n], dx = B.x - A.x, dy = B.y - A.y, len = Math.hypot(dx, dy) || 1e-9;
    let at = -1, worst = TOL_MM;
    for (let i = a + 1; i < b; i++) { const d = Math.abs((p[i].x - A.x) * dy - (p[i].y - A.y) * dx) / len; if (d > worst) { worst = d; at = i; } }
    if (at > 0) { keep[at] = 1; todo.push([a, at], [at, b]); }
  }
  const out = p.filter((_, i) => keep[i]);
  return out.length > 2 ? out : p;
}

export async function createCutEngine(ctx) {
  // ctx: { model, MM, domeFor(node), goldFor(node), onReplace(node, newMesh, origMesh) }
  const { model, MM } = ctx;

  // ---- the plain dome and its gold, once ----
  const draco = new DRACOLoader(); draco.setDecoderPath("assets/vendor/three/draco/");
  const loader = new GLTFLoader(); loader.setDRACOLoader(draco);
  const parts = await new Promise((res, rej) => {
    loader.load("assets/models/blank_dome.glb", (g) => {
      const at = (n) => { const o = g.scene.getObjectByName(n); return o && o.geometry; };
      const dome = at("BLANK_DOME"), plate = at("GOLD_PLATE");
      dome && plate ? res({ dome, plate }) : rej(new Error("plain dome: parts missing"));
    }, undefined, rej);
  });
  const capGeo = parts.dome;

  const frames = {};                               // node -> the dome it wears in the model, and the bead's frame
  for (let node = 0; node < 8; node++) {
    const capMesh = model.getObjectByName("FB_CAP" + (node || "")), at = model.getObjectByName("BEAD" + node);
    if (capMesh && at) frames[node] = { capMesh, at };
  }

  const evaluator = new Evaluator();
  evaluator.attributes = ["position", "normal"];
  const replaced = {};                             // node -> replacement mesh currently installed

  /* ---- SVG string → THREE.Shape[] in the canonical mm frame, fitted to the window ----
     SVG y grows DOWN; the cap's +Y is visual up → flip Y. X is kept as-is: the artwork is
     authored as seen from OUTSIDE the bead, which is exactly how the +Z face is viewed. */
  function shapesFromSVG(svgText, { dropHoles = false } = {}) {
    const parsed = new SVGLoader().parse(svgText);
    let shapes = [];
    for (const p of parsed.paths) shapes.push(...SVGLoader.createShapes(p));
    if (!shapes.length) return { shapes: [], islands: 0 };
    let islands = 0;
    for (const sh of shapes) { islands += sh.holes.length; if (dropHoles) sh.holes = []; }
    // fit: EQUAL INK AREA, capped by the window. Scaling every bbox to the window made sparse
    // artwork enormous (one initial dwarfed three); scaling so the CUT AREA is constant gives
    // every mark the same visual weight on the bead, and the window cap keeps wide art inside
    // the gold plate.
    const pts = [];
    for (const sh of shapes) { pts.push(...sh.getPoints(24)); for (const h of sh.holes) pts.push(...h.getPoints(24)); }
    let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
    for (const p of pts) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y); }
    const w = Math.max(maxX - minX, 1e-6), h = Math.max(maxY - minY, 1e-6);
    let inkUnit = 0;
    for (const sh of shapes) {
      inkUnit += Math.abs(THREE.ShapeUtils.area(sh.getPoints(48)));
      for (const hh of sh.holes) inkUnit -= Math.abs(THREE.ShapeUtils.area(hh.getPoints(48)));
    }
    inkUnit = Math.max(inkUnit, 1e-6);
    const s = Math.min(Math.sqrt(TARGET_INK_MM2 / inkUnit), WINDOW_MM / Math.max(w, h));
    const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
    const m = new THREE.Matrix3().set(s, 0, -cx * s, 0, -s, cy * s, 0, 0, 1);   // -s on Y: SVG y-down → cap y-up
    const xf = (v) => { const x = v.x, y = v.y; v.x = m.elements[0] * x + m.elements[3] * y + m.elements[6]; v.y = m.elements[1] * x + m.elements[4] * y + m.elements[7]; };
    // Every contour becomes a polygon Shape: curves are sampled finely, moved to millimetres, then
    // trimmed. That keeps the affine transform trivial and the extrusion watertight for CSG.
    const poly = [];
    const ring = (path) => trimmed(path.getPoints(48).map((p) => { const q = p.clone(); xf(q); return q; }));
    for (const sh of shapes) {
      const ns = new THREE.Shape(ring(sh));
      ns.holes = sh.holes.map((hh) => new THREE.Path(ring(hh)));
      poly.push(ns);
    }
    return { shapes: poly, islands };
  }

  /* ---- a fitted shape set → the cut cap geometry (canonical mm frame) ---- */
  const capBrush = new Brush(capGeo.clone());      // one for every cut: its search tree is built once
  capBrush.updateMatrixWorld();
  function cutCapGeometry(shapes) {
    const extr = new THREE.ExtrudeGeometry(shapes, { depth: TOP_MM + 6, bevelEnabled: false, curveSegments: 24 });
    extr.translate(0, 0, -3);                       // pierce cleanly through both faces
    const cutBrush = new Brush(extr);
    cutBrush.updateMatrixWorld();
    const out = evaluator.evaluate(capBrush, cutBrush, SUBTRACTION);
    return out.geometry;                            // keeps the dome's own smooth normals, and crisp cut walls
  }

  /* ---- install a dome on a bead ---- */
  function install(node, geo) {
    const fr = frames[node];
    if (!fr) throw new Error("no frame for bead " + node);
    const mesh = new THREE.Mesh(geo, ctx.domeFor(node));
    mesh.castShadow = true; mesh.receiveShadow = true;
    mesh.add(new THREE.Mesh(parts.plate, ctx.goldFor(node)));
    mesh.position.copy(fr.at.position); mesh.quaternion.copy(fr.at.quaternion); mesh.scale.setScalar(MM);
    if (replaced[node]) { replaced[node].parent && replaced[node].parent.remove(replaced[node]); replaced[node].geometry.dispose(); }
    model.add(mesh);
    replaced[node] = mesh;
    fr.capMesh.visible = false;
    if (ctx.onReplace) ctx.onReplace(node, mesh, fr.capMesh);
    return mesh;
  }

  function restore(node) {
    if (replaced[node]) {
      replaced[node].parent && replaced[node].parent.remove(replaced[node]);
      replaced[node].geometry.dispose();
      delete replaced[node];
    }
    const fr = frames[node];
    if (fr) { fr.capMesh.visible = true; if (ctx.onReplace) ctx.onReplace(node, null, fr.capMesh); }
  }

  /* ---- public: apply a cut spec ---- */
  async function applyCut(node, svgText, opts) {
    const { shapes, islands } = shapesFromSVG(svgText, opts);
    if (!shapes.length) throw new Error("empty artwork");
    const geo = cutCapGeometry(shapes);
    const mesh = install(node, geo);
    return { mesh, islands };
  }

  /* the un-cut blank — how the box presents a bead nobody has chosen for yet */
  function applyBlank(node) {
    return install(node, capGeo.clone());
  }

  return { applyCut, applyBlank, restore, WINDOW_MM, TOP_MM, MIN_CUT_MM,
    // the laser needs the SAME fitted artwork the boolean will use, and the dome currently on the bead
    fitShapes: (svgText, opts) => shapesFromSVG(svgText, opts).shapes,
    installed: (node) => replaced[node] || null };
}

/* ---- helpers shared with the panel (no three.js needed) ---- */
export function adinkraSVG(sym) {
  const g = (window.ADINKRA_PATHS || {})[sym];
  if (!g) return null;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${g.viewBox}">` +
    g.paths.map((d) => `<path d="${d}"/>`).join("") + "</svg>";
}

let fontPromise = null;
export async function initialsSVG(text) {
  if (!fontPromise) {
    fontPromise = import("opentype.js").then((ot) =>
      fetch("assets/vendor/text/AllertaStencil-Regular.ttf")
        .then((r) => r.arrayBuffer())
        .then((buf) => ot.parse(buf)));
  }
  const font = await fontPromise;
  const size = 100;
  const path = font.getPath(String(text || "").toUpperCase(), 0, 0, size, { kerning: true });
  const bb = path.getBoundingBox();
  const pad = 4;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${bb.x1 - pad} ${bb.y1 - pad} ${bb.x2 - bb.x1 + 2 * pad} ${bb.y2 - bb.y1 + 2 * pad}"><path d="${path.toPathData(3)}"/></svg>`;
}

/* The manufacturing file: the SAME artwork, on the A4-style page the laser masters use
   (03_SYMBOLS_FOR_LASER convention), symbol scaled to 60 mm and centred. */
export function manufacturingSVG(svgText, label) {
  // the label is a person's name — free text. Inside an XML comment, "--" is illegal and "-->"
  // breaks OUT of the comment (markup injection into a same-origin blob). Reduce to a safe
  // alphabet and collapse hyphen runs before it goes anywhere near the file.
  const safe = String(label || "bead").replace(/[^\w '.]/g, "").replace(/\s+/g, " ").trim().slice(0, 40) || "bead";
  const inner = svgText.replace(/^<svg[^>]*>/, "").replace(/<\/svg>$/, "");
  const vb = /viewBox="([^"]+)"/.exec(svgText);
  const [x, y, w, h] = (vb ? vb[1] : "0 0 100 100").split(/\s+/).map(Number);
  const s = 60 / Math.max(w, h);
  const tx = 105 - (x + w / 2) * s, ty = 148.5 - (y + h / 2) * s;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 210 297" width="210mm" height="297mm">` +
    `<!-- M'AKOMA custom bead cut - ${safe} - generated by the site designer -->` +
    `<g transform="translate(${tx.toFixed(3)},${ty.toFixed(3)}) scale(${s.toFixed(5)})">${inner}</g></svg>`;
}
