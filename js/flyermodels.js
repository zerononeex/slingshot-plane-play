// v1.4 REWARD FLYERS, PART 1 — the ten flyers (+ the Dragonite skin) as real game models, built the
// game's way: three.js primitives with baked vertex colours (plane.js bakeShading — the v0.7 Sleek
// shading), thin silhouette edges, canvas decals, glowing unlit parts. Nose along −Z, up +Y.
// NOT wired into the game (Part 2 comes after the owner's approval): only flyers-showcase.html uses it.
// THE DRAGON (and its skin) carries a two-joint wing rig; animate() moves it in
// place every frame (no allocation): flap rate + amplitude follow flapEffort(speed, climb).
import * as THREE from 'three';
import { bakeShading, panelTexture, glass } from './plane.js';
import { flyerById, flapEffort } from './flyers.js';
import { loadGlb } from './glbloader.js';

const lam = (color, extra) => new THREE.MeshLambertMaterial({ color, flatShading: true, vertexColors: true, ...extra });
const painted = (color, extra) => new THREE.MeshPhongMaterial({ color, map: panelTexture(), flatShading: true, vertexColors: true, specular: 0x70829e, shininess: 30, ...extra });
const metal = (color) => new THREE.MeshPhongMaterial({ color, flatShading: true, vertexColors: true, specular: 0xc8d4e6, shininess: 64 });
const glow = (color, extra) => new THREE.MeshBasicMaterial({ color, toneMapped: false, ...extra });
const EDGE_MAT = new THREE.LineBasicMaterial({ color: 0x0d1626, transparent: true, opacity: 0.38 });
EDGE_MAT.userData.shared = true;
const edges = (mesh) => { mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry, 28), EDGE_MAT)); return mesh; };
const glassMat = (extra) => glass(extra);

// v2.6 Dragon scale & wing-membrane procedural canvas textures (white-based so every paint tints WITH them).
let scaleTex = null, membraneTex = null, blurDiscTex = null;
function dragonScaleTexture() {
  if (scaleTex) return scaleTex;
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, 128, 128);
  const step = 16;
  for (let row = -1; row < 10; row++) {
    const oy = row * (step * 0.75), ox = (row % 2) * (step / 2);
    for (let col = -1; col < 10; col++) {
      const x = col * step + ox, y = oy;
      g.fillStyle = 'rgba(255, 255, 255, 0.25)';
      g.beginPath(); g.arc(x, y, step * 0.56, 0, Math.PI); g.fill();
      g.strokeStyle = 'rgba(20, 12, 16, 0.28)'; g.lineWidth = 2;
      g.beginPath(); g.arc(x, y, step * 0.56, 0.15, Math.PI - 0.15); g.stroke();
      g.strokeStyle = 'rgba(255, 255, 255, 0.45)'; g.lineWidth = 1.2;
      g.beginPath(); g.arc(x, y - 2, step * 0.42, 0.3, Math.PI - 0.3); g.stroke();
    }
  }
  scaleTex = new THREE.CanvasTexture(c);
  scaleTex.wrapS = scaleTex.wrapT = THREE.RepeatWrapping;
  scaleTex.repeat.set(3, 3);
  scaleTex.colorSpace = THREE.SRGBColorSpace;
  scaleTex.userData.shared = true;
  return scaleTex;
}
function membraneTexture() {
  if (membraneTex) return membraneTex;
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, 128, 128);
  g.strokeStyle = 'rgba(26, 12, 18, 0.22)'; g.lineWidth = 3;
  for (const x of [24, 58, 94]) {
    g.beginPath(); g.moveTo(x, 0); g.quadraticCurveTo(x + 12, 64, x - 6, 128); g.stroke();
  }
  g.strokeStyle = 'rgba(26, 12, 18, 0.12)'; g.lineWidth = 1.5;
  for (let y = 16; y < 128; y += 22) {
    g.beginPath(); g.moveTo(0, y); g.quadraticCurveTo(64, y + 8, 128, y); g.stroke();
  }
  membraneTex = new THREE.CanvasTexture(c);
  membraneTex.wrapS = membraneTex.wrapT = THREE.RepeatWrapping;
  membraneTex.colorSpace = THREE.SRGBColorSpace;
  membraneTex.userData.shared = true;
  return membraneTex;
}
function propBlurTexture() {
  if (blurDiscTex) return blurDiscTex;
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(64, 64, 6, 64, 64, 62);
  gr.addColorStop(0, 'rgba(35,40,54,0.58)'); gr.addColorStop(0.7, 'rgba(60,66,82,0.22)'); gr.addColorStop(1, 'rgba(60,66,82,0)');
  g.fillStyle = gr; g.beginPath(); g.arc(64, 64, 62, 0, Math.PI * 2); g.fill();
  g.strokeStyle = 'rgba(255,255,255,0.45)'; g.lineWidth = 3;
  for (const a of [0.2, 2.3, 4.3]) { g.beginPath(); g.arc(64, 64, 48, a, a + 0.75); g.stroke(); }
  blurDiscTex = new THREE.CanvasTexture(c);
  blurDiscTex.colorSpace = THREE.SRGBColorSpace;
  blurDiscTex.userData.shared = true;
  return blurDiscTex;
}

// A small canvas decal (made once per build).
function decal(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, side: THREE.DoubleSide });
}

// Place a mesh: position, rotation (radians), optional scale, under `parent`.
function put(parent, geo, mat, [x = 0, y = 0, z = 0] = [], [rx = 0, ry = 0, rz = 0] = [], s = null) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z); m.rotation.set(rx, ry, rz);
  if (s) m.scale.set(...s);
  parent.add(m);
  return m;
}
const along = (geo) => geo.rotateX(Math.PI / 2); // a Y-axis primitive turned to lie along Z

// A flat wing panel in the XZ plane: outline points [x, z] (x outward from the root).
function panel(points, thick = 0.06) {
  const s = new THREE.Shape();
  points.forEach(([x, z], i) => (i ? s.lineTo(x, z) : s.moveTo(x, z)));
  const g = new THREE.ExtrudeGeometry(s, { depth: thick, bevelEnabled: false });
  g.rotateX(Math.PI / 2); // shape XY → XZ, extruded downward
  g.translate(0, thick / 2, 0);
  return g;
}

// A vertical fin: an outline [h, z] (h up from the root), canted `cant` rad outward to side sx.
const fin = (parent, pts, mat, pos, sx = 0, cant = 0, thick = 0.05) => edges(put(parent, panel(pts, thick), mat, pos, [0, 0, Math.PI / 2 - sx * cant]));
// A spinning propeller (glossy Phong spinner + blades + soft motion blur disc) facing −Z.
function propeller(parent, pos, r, bladeMat, hubMat, n = 1) { // n full-length blades = 2n tips
  const p = new THREE.Group();
  p.position.set(...pos);
  const spinner = new THREE.MeshPhongMaterial({ color: hubMat.color, flatShading: true, vertexColors: true, specular: 0xffffff, shininess: 90 });
  put(p, along(new THREE.ConeGeometry(r * 0.18, r * 0.44, 12)), spinner, [0, 0, -r * 0.14], [Math.PI, 0, 0]);
  const blades = new THREE.Group();
  for (let i = 0; i < n; i++) put(blades, new THREE.BoxGeometry(r * 2, r * 0.17, 0.05), bladeMat, [0, 0, 0], [0, 0.18, (i * Math.PI) / n]);
  p.add(blades);
  const blurMat = new THREE.MeshBasicMaterial({ map: propBlurTexture(), transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide });
  const blur = new THREE.Mesh(new THREE.CircleGeometry(r * 1.05, 24), blurMat);
  blur.position.z = -0.02;
  p.add(blur);
  p.userData = { blades, blurMat, blur };
  parent.add(p);
  return p;
}
const exhaust = (parent, pos, r, len, color) => put(parent, along(new THREE.ConeGeometry(r, len, 12)), glow(color, { transparent: true, opacity: 0.85 }), [pos[0], pos[1], pos[2] + len / 2]);

// Async Blender PBR GLB upgrade helper for every reward flyer: hides procedural fallback,
// clones PaintBody for dynamic recolouring, and rebinds Propeller/Elevator/Dragon wing rigs.
function mountFlyerGlb(m, fb, url, c, parts, { propPrefix = 'PropBlade', blurRadius = 0.85, dragonRig = false } = {}) {
  loadGlb(url).then((glb) => {
    if (!glb) return;
    const root = glb.root.clone(true);
    const cloned = new Map();
    root.traverse((o) => {
      if (!o.isMesh || !o.material) return;
      if (o.material.name === 'PaintBody') {
        if (!cloned.has(o.material)) {
          const cm = o.material.clone();
          cm.color.setHex(c.body);
          cm.userData.shared = false;
          cloned.set(o.material, cm);
          if (parts.registerBodyMat) parts.registerBodyMat(cm);
        }
        o.material = cloned.get(o.material);
      }
    });
    const propNode = root.getObjectByName('Propeller');
    if (propNode) {
      const bladesGroup = new THREE.Group();
      for (const ch of [...propNode.children]) if (ch.name.startsWith(propPrefix)) bladesGroup.add(ch);
      propNode.add(bladesGroup);
      const blurMat = new THREE.MeshBasicMaterial({ map: propBlurTexture(), transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide });
      const blur = new THREE.Mesh(new THREE.CircleGeometry(blurRadius, 24), blurMat);
      blur.position.z = -0.02;
      propNode.add(blur);
      propNode.userData = { blades: bladesGroup, blurMat, blur };
      parts.prop = propNode;
    }
    const elevNode = root.getObjectByName('Elevator');
    if (elevNode) parts.elev = elevNode;
    if (dragonRig) {
      const il = root.getObjectByName('WingInner_L'), ol = root.getObjectByName('WingOuter_L');
      const ir = root.getObjectByName('WingInner_R'), or = root.getObjectByName('WingOuter_R');
      if (il && ol && ir && or) parts.wings = [{ inner: il, outer: ol, side: -1 }, { inner: ir, outer: or, side: 1 }];
      const tailNode = root.getObjectByName('Tail');
      if (tailNode) parts.tail = tailNode;
    }
    fb.visible = false;
    m.add(root);
  }).catch(() => {});
}

// ───────────────────────── the flyers ─────────────────────────
const BUILD = {
  glider(m, c, parts) { // Mario Kart-style plane glider over a little go-kart (Blender PBR hero + procedural fallback)
    const fb = new THREE.Group(); m.add(fb);
    const red = painted(c.body), white = painted(c.trim), dark = metal(c.dark), skin = lam(0xffd2a8);
    for (const sx of [-1, 1]) { // the striped glider wing, a gentle dihedral
      const w = edges(put(fb, panel([[0, -0.7], [2.5, -0.35], [2.6, 0.15], [0, 0.5]], 0.08), red, [0, 1.6, 0], [0, 0, sx * 0.1], [sx, 1, 1]));
      for (const x of [0.9, 1.9]) put(w, new THREE.BoxGeometry(0.32, 0.1, x < 1 ? 1.05 : 0.8), white, [x, 0, x < 1 ? -0.07 : -0.1]);
      put(fb, new THREE.CylinderGeometry(0.035, 0.035, 1.25, 6), dark, [sx * 0.45, 0.95, 0.05], [0, 0, sx * 0.3]); // struts down to the kart
    }
    const checker = decal(128, 64, (g) => { for (let y = 0; y < 2; y++) for (let x = 0; x < 8; x++) { g.fillStyle = (x + y) % 2 ? '#ffffff' : '#182236'; g.fillRect(x * 16, y * 32, 16, 32); } });
    put(fb, new THREE.PlaneGeometry(1.1, 0.36), checker, [0, 1.66, -0.1], [-Math.PI / 2, 0, 0]);
    edges(put(fb, along(new THREE.CylinderGeometry(0.2, 0.14, 2.6, 10)), red, [0, 1.75, 0.5])); // the little fuselage
    put(fb, new THREE.BoxGeometry(0.42, 0.06, 1.5), white, [0, 1.95, 0.4]);
    parts.prop = propeller(fb, [0, 1.75, -0.85], 0.55, white, red);
    parts.elev = edges(put(fb, panel([[0, 0], [0.9, 0.25], [0.9, 0.5], [0, 0.55], [-0.9, 0.5], [-0.9, 0.25]], 0.05), white, [0, 1.75, 1.45])); // tailplane
    fin(fb, [[0, 0], [0.7, 0.3], [0.7, 0.5], [0, 0.6]], red, [0, 1.75, 1.35]);
    // the go-kart + its driver + twin exhaust pipes
    edges(put(fb, new THREE.BoxGeometry(1.1, 0.32, 1.9), red, [0, 0, 0.1]));
    put(fb, new THREE.BoxGeometry(1.2, 0.14, 0.25), white, [0, -0.05, -0.92]); // bumper
    put(fb, new THREE.BoxGeometry(0.6, 0.45, 0.2), dark, [0, 0.35, 0.55]); // seat back
    for (const sx of [-1, 1]) {
      put(fb, along(new THREE.CylinderGeometry(0.06, 0.08, 0.5, 8)), metal(0xc8d2de), [sx * 0.34, 0.24, 1.15], [0.25, 0, 0]);
      for (const z of [-0.6, 0.75]) put(fb, new THREE.CylinderGeometry(0.26, 0.26, 0.24, 14).rotateZ(Math.PI / 2), dark, [sx * 0.66, -0.12, z]);
    }
    put(fb, new THREE.SphereGeometry(0.24, 12, 10), skin, [0, 0.58, 0.3]); // driver
    put(fb, new THREE.SphereGeometry(0.26, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), red, [0, 0.64, 0.3]); // red cap
    put(fb, new THREE.BoxGeometry(0.3, 0.04, 0.18), red, [0, 0.64, 0.06]); // cap brim
    put(fb, new THREE.BoxGeometry(0.3, 0.16, 0.24), lam(0x2f6fe8), [0, 0.28, 0.3]); // blue overalls
    put(fb, new THREE.TorusGeometry(0.16, 0.03, 6, 14), dark, [0, 0.35, -0.12], [-0.6, 0, 0]); // steering wheel
    mountFlyerGlb(m, fb, 'assets/models/plane_glider.glb', c, parts, { propPrefix: 'GBlade', blurRadius: 0.62 });
  },

  tornado(m, c, parts) { // Sonic's red biplane (Blender PBR hero + procedural fallback)
    const fb = new THREE.Group(); m.add(fb);
    const red = painted(c.body), white = painted(c.trim), dark = metal(c.dark), chrome = metal(0xc8d2de);
    edges(put(fb, along(new THREE.CylinderGeometry(0.46, 0.22, 3.2, 12)), red, [0, 0, 0.35]));
    edges(put(fb, along(new THREE.CylinderGeometry(0.5, 0.48, 0.55, 14)), white, [0, 0, -1.4]));
    parts.prop = propeller(fb, [0, 0, -1.72], 0.95, lam(0x8a6a4a), red);
    edges(put(fb, new THREE.BoxGeometry(5.2, 0.09, 0.95), red, [0, 1.0, -0.45]));
    edges(put(fb, new THREE.BoxGeometry(4.9, 0.09, 0.9), red, [0, -0.32, -0.35]));
    const round = decal(96, 96, (g) => {
      g.fillStyle = '#ffffff'; g.beginPath(); g.arc(48, 48, 42, 0, 7); g.fill();
      g.fillStyle = '#2456d8'; g.beginPath(); g.arc(48, 48, 30, 0, 7); g.fill();
      g.fillStyle = '#ffd23f'; g.beginPath(); g.arc(48, 48, 14, 0, 7); g.fill();
    });
    put(fb, new THREE.SphereGeometry(0.24, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2), glassMat(), [0, 0.44, -0.52], [], [1.1, 0.85, 0.75]);
    for (const sx of [-1, 1]) {
      put(fb, new THREE.CircleGeometry(0.36, 18), round, [sx * 1.55, 1.055, -0.45], [-Math.PI / 2, 0, 0]);
      put(fb, along(new THREE.CylinderGeometry(0.04, 0.045, 0.55, 6)), chrome, [sx * 0.46, -0.02, -0.95], [0.15, 0, -sx * 0.5]);
      for (const y of [1.0, -0.32]) put(fb, new THREE.BoxGeometry(0.5, 0.11, y > 0 ? 0.97 : 0.92), white, [sx * 2.2, y, y > 0 ? -0.45 : -0.35]);
      for (const z of [-0.75, -0.15]) { put(fb, new THREE.CylinderGeometry(0.035, 0.035, 1.32, 6), white, [sx * 1.85, 0.34, z]); put(fb, new THREE.CylinderGeometry(0.03, 0.03, 0.75, 6), dark, [sx * 0.32, 0.65, z]); }
      put(fb, new THREE.CylinderGeometry(0.03, 0.03, 0.75, 6), dark, [sx * 0.3, -0.55, -0.65]);
      put(fb, new THREE.CylinderGeometry(0.22, 0.22, 0.12, 14).rotateZ(Math.PI / 2), dark, [sx * 0.4, -0.9, -0.65]);
      put(fb, new THREE.SphereGeometry(0.2, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.6), red, [sx * 0.4, -0.86, -0.62], [], [0.85, 1, 1.8]);
    }
    parts.elev = edges(put(fb, panel([[0, 0], [1.0, 0.25], [1.0, 0.55], [0, 0.6], [-1.0, 0.55], [-1.0, 0.25]], 0.05), red, [0, 0.05, 1.55]));
    fin(fb, [[0, -0.1], [0.8, 0.25], [0.8, 0.5], [0, 0.6]], red, [0, 0.15, 1.45]);
    for (const z of [-0.1, 0.75]) put(fb, new THREE.TorusGeometry(0.28, 0.05, 6, 14), dark, [0, 0.42, z], [Math.PI / 2, 0, 0]);
    const blue = lam(0x2456d8), orange = lam(0xf5a142);
    put(fb, new THREE.SphereGeometry(0.25, 12, 10), blue, [0, 0.62, 0.75]);
    for (let i = 0; i < 5; i++) put(fb, along(new THREE.ConeGeometry(0.1, 0.45, 6)), blue, [(i - 2) * 0.1, 0.62 + (i % 2) * 0.12, 1.0], [0.3 - (i % 2) * 0.5, (i - 2) * 0.2, 0]);
    put(fb, new THREE.SphereGeometry(0.13, 10, 8), lam(0xffd2a8), [0, 0.57, 0.56], [], [1.2, 0.8, 0.6]);
    put(fb, new THREE.SphereGeometry(0.22, 12, 10), orange, [0, 0.58, -0.1]);
    for (const sx of [-1, 1]) put(fb, new THREE.ConeGeometry(0.08, 0.25, 4), orange, [sx * 0.13, 0.82, -0.08], [0, 0, -sx * 0.3]);
    mountFlyerGlb(m, fb, 'assets/models/tornado.glb', c, parts, { blurRadius: 0.96 });
  },

  bluefalcon(m, c, parts) { // F-Zero anti-gravity racer (Blender PBR hero + procedural fallback)
    const fb = new THREE.Group(); m.add(fb);
    const hull = painted(c.body), yellow = painted(c.trim), deep = painted(c.dark), white = lam(0xffffff);
    edges(put(fb, panel([[0, -2.7], [0.5, -1.7], [1.15, 0.1], [1.35, 1.3], [1.05, 1.85], [-1.05, 1.85], [-1.35, 1.3], [-1.15, 0.1], [-0.5, -1.7]], 0.42), hull, [0, 0, 0]));
    edges(put(fb, panel([[0, -1.6], [0.55, -0.4], [0.75, 1.5], [-0.75, 1.5], [-0.55, -0.4]], 0.25), deep, [0, 0.3, 0]));
    put(fb, new THREE.SphereGeometry(0.4, 14, 10), glassMat(), [0, 0.5, -0.35], [], [0.9, 0.6, 1.7]);
    for (const sx of [-1, 1]) {
      put(fb, new THREE.BoxGeometry(0.12, 0.44, 2.4), yellow, [sx * 1.1, 0.0, 0.25], [0, sx * -0.12, 0]);
      put(fb, new THREE.BoxGeometry(0.1, 0.05, 1.2), yellow, [sx * 0.35, 0.23, -1.55], [0, sx * 0.33, 0]);
      edges(put(fb, along(new THREE.CylinderGeometry(0.28, 0.3, 0.9, 12)), metal(0x9aa3b0), [sx * 0.6, 0.15, 1.95]));
      fin(fb, [[0, 0], [0.55, 0.3], [0.55, 0.55], [0, 0.6]], hull, [sx * 1.15, 0.2, 1.2], sx, 0.25);
    }
    const flame = new THREE.Group();
    for (const sx of [-1, 1]) exhaust(flame, [sx * 0.6, 0.15, 2.4], 0.24, 1.6, 0x9fd8ff);
    m.add(flame);
    parts.flame = flame;
    put(m, new THREE.CircleGeometry(1.1, 24), glow(0x7fe0ff, { transparent: true, opacity: 0.35, depthWrite: false, side: THREE.DoubleSide }), [0, -0.3, 0.2], [Math.PI / 2, 0, 0], [1, 1.6, 1]);
    const num = decal(128, 128, (g) => { g.fillStyle = '#fff'; g.beginPath(); g.arc(64, 64, 58, 0, 7); g.fill(); g.lineWidth = 6; g.strokeStyle = '#ffd23f'; g.stroke(); g.fillStyle = '#14306e'; g.font = 'italic 900 62px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('07', 64, 68); });
    put(fb, new THREE.CircleGeometry(0.34, 20), num, [0, 0.44, 0.9], [-Math.PI / 2, 0, Math.PI]);
    put(fb, new THREE.BoxGeometry(0.5, 0.05, 0.1), white, [0, 0.2, -2.0]);
    mountFlyerGlb(m, fb, 'assets/models/bluefalcon.glb', c, parts);
  },

  vicviper(m, c, parts) { // Gradius needle-nose fighter (Blender PBR hero + procedural fallback)
    const fb = new THREE.Group(); m.add(fb);
    const white = painted(c.body), blue = painted(c.trim), red = lam(c.dark), grey = metal(0x8a93a3);
    edges(put(fb, along(new THREE.CylinderGeometry(0.22, 0.4, 2.6, 8)), white, [0, 0, 0.3]));
    edges(put(fb, along(new THREE.ConeGeometry(0.22, 2.0, 8)), white, [0, 0, -2.0], [Math.PI, 0, 0]));
    put(fb, new THREE.SphereGeometry(0.2, 12, 8), glassMat(), [0, 0.22, -0.7], [], [1, 0.72, 2.0]);
    const chev = decal(96, 96, (g) => {
      g.fillStyle = '#2466e0'; g.beginPath(); g.moveTo(12, 80); g.lineTo(48, 16); g.lineTo(84, 80); g.lineTo(64, 80); g.lineTo(48, 46); g.lineTo(32, 80); g.closePath(); g.fill();
    });
    for (const sx of [-1, 1]) {
      const w = edges(put(fb, panel([[0.15, 1.5], [0.25, -0.2], [0.75, -2.5], [1.05, -2.45], [0.95, -0.3], [2.0, 0.95], [2.0, 1.5]], 0.07), white, [0, -0.05, 0], [], [sx, 1, 1]));
      put(w, new THREE.BoxGeometry(0.22, 0.09, 1.6), blue, [0.85, 0, -1.3], [0, 0.25, 0]);
      put(w, new THREE.BoxGeometry(1.0, 0.09, 0.2), red, [1.35, 0, 1.1]);
      put(fb, new THREE.PlaneGeometry(0.55, 0.55), chev, [sx * 1.4, -0.005, 0.65], [-Math.PI / 2, 0, 0]);
      fin(fb, [[0, 0], [0.55, 0.35], [0.55, 0.6], [0, 0.65]], blue, [sx * 0.35, 0.15, 1.0], sx, 0.35);
      put(fb, along(new THREE.CylinderGeometry(0.17, 0.2, 0.5, 10)), grey, [sx * 0.25, -0.05, 1.7]);
    }
    const flame = new THREE.Group();
    for (const sx of [-1, 1]) exhaust(flame, [sx * 0.25, -0.05, 1.95], 0.16, 1.1, 0x7fd8ff);
    m.add(flame);
    parts.flame = flame;
    for (const [x, y, z] of [[-1.1, 0.25, 2.6], [1.2, -0.35, 3.3]]) {
      put(fb, new THREE.SphereGeometry(0.26, 14, 10), glow(0xff8a1a), [x, y, z]);
      put(m, new THREE.SphereGeometry(0.42, 14, 10), glow(0xffc04d, { transparent: true, opacity: 0.32, depthWrite: false }), [x, y, z]);
    }
    mountFlyerGlb(m, fb, 'assets/models/vicviper.glb', c, parts);
  },

  raptor(m, c, parts) { // F-22A stealth fighter (Blender PBR hero + procedural fallback)
    const fb = new THREE.Group(); m.add(fb);
    const grey = painted(c.body), dark = metal(c.dark), lite = painted(0x98a4b4);
    edges(put(fb, panel([[0, -3.0], [0.32, -1.9], [0.6, -0.7], [0.72, 1.6], [0.6, 2.15], [-0.6, 2.15], [-0.72, 1.6], [-0.6, -0.7], [-0.32, -1.9]], 0.42), grey, [0, 0, 0]));
    edges(put(fb, panel([[0, -2.0], [0.3, -1.0], [0.35, 1.5], [-0.35, 1.5], [-0.3, -1.0]], 0.2), lite, [0, 0.25, 0]));
    put(fb, new THREE.SphereGeometry(0.24, 14, 10), glassMat({ color: c.trim, opacity: 0.86, shininess: 130 }), [0, 0.38, -1.35], [], [1, 0.7, 2.6]);
    const insig = decal(128, 64, (g) => {
      g.fillStyle = 'rgba(28, 38, 56, 0.72)'; g.fillRect(10, 22, 108, 20); g.beginPath(); g.arc(64, 32, 22, 0, 7); g.fill();
      g.fillStyle = '#e8eff8'; g.fillRect(14, 28, 28, 8); g.fillRect(86, 28, 28, 8);
      g.beginPath(); for (let i = 0; i < 10; i++) { const a = (i / 10) * Math.PI * 2 - Math.PI / 2, r = i % 2 ? 7 : 17; g[i ? 'lineTo' : 'moveTo'](64 + Math.cos(a) * r, 32 + Math.sin(a) * r); } g.closePath(); g.fill();
    });
    const tailBand = decal(128, 64, (g) => {
      g.fillStyle = '#ffd23f'; g.fillRect(0, 12, 128, 12); g.fillStyle = '#182438'; g.fillRect(0, 26, 128, 8);
      g.fillStyle = '#e8eff8'; g.font = 'italic 900 22px system-ui, sans-serif'; g.textAlign = 'center'; g.fillText('FF · 01', 64, 54);
    });
    const stabGroup = new THREE.Group(); stabGroup.position.set(0, 0, 2.1); fb.add(stabGroup);
    parts.elev = stabGroup;
    const flame = new THREE.Group();
    for (const sx of [-1, 1]) {
      edges(put(fb, panel([[0.5, -0.65], [2.45, 1.15], [2.4, 1.5], [0.5, 1.3]], 0.06), grey, [0, 0, 0], [], [sx, 1, 1]));
      put(fb, new THREE.PlaneGeometry(0.75, 0.36), insig, [sx * 1.45, 0.04, 0.85], [-Math.PI / 2, 0, 0]);
      edges(put(stabGroup, panel([[0.5, -0.45], [1.65, 0.25], [1.65, 0.6], [0.5, 0.45]], 0.05), grey, [0, 0, 0], [], [sx, 1, 1]));
      const tf = fin(fb, [[0, 0.1], [0.95, 0.6], [0.95, 1.0], [0, 1.15]], grey, [sx * 0.5, 0.18, 1.0], sx, 0.45);
      put(tf, new THREE.PlaneGeometry(0.45, 0.24), tailBand, [0.55, 0.035, 0.78], [-Math.PI / 2, 0, 0]);
      put(fb, new THREE.BoxGeometry(0.32, 0.36, 0.8), dark, [sx * 0.7, -0.05, -0.55], [0, sx * 0.12, 0]);
      put(fb, new THREE.BoxGeometry(0.38, 0.3, 0.38), dark, [sx * 0.3, 0, 2.25]);
      put(fb, new THREE.BoxGeometry(0.28, 0.2, 0.05), glow(0xff9a3a), [sx * 0.3, 0, 2.45]);
      exhaust(flame, [sx * 0.3, 0, 2.46], 0.16, 1.1, 0xff9a3a);
    }
    m.add(flame);
    parts.flame = flame;
    mountFlyerGlb(m, fb, 'assets/models/raptor.glb', c, parts);
  },

  xfa27(m, c, parts) { // Ace Combat XFA-27 (Blender PBR hero + procedural fallback)
    const fb = new THREE.Group(); m.add(fb);
    const white = painted(c.body), red = painted(c.trim), dark = metal(c.dark);
    edges(put(fb, along(new THREE.CylinderGeometry(0.32, 0.45, 3.4, 10)), white, [0, 0, 0.3]));
    edges(put(fb, along(new THREE.ConeGeometry(0.32, 1.4, 10)), white, [0, 0, -2.1], [Math.PI, 0, 0]));
    put(fb, new THREE.SphereGeometry(0.24, 12, 8), glassMat(), [0, 0.32, -1.0], [], [1, 0.75, 2.2]);
    put(fb, new THREE.BoxGeometry(0.1, 0.06, 2.2), red, [0, 0.4, 0.4]);
    const scar = decal(96, 96, (g) => {
      g.fillStyle = '#d8262c'; g.beginPath(); g.moveTo(14, 72); g.lineTo(48, 16); g.lineTo(82, 72); g.lineTo(48, 52); g.closePath(); g.fill();
      g.strokeStyle = '#ffd23f'; g.lineWidth = 4; g.stroke();
    });
    const flame = new THREE.Group();
    for (const sx of [-1, 1]) {
      const w = edges(put(fb, panel([[0.35, 0.3], [2.3, -0.65], [2.45, -0.3], [0.35, 1.35]], 0.07), white, [0, -0.05, 0.4], [], [sx, 1, 1]));
      put(w, new THREE.BoxGeometry(0.9, 0.09, 0.14), red, [1.6, 0, -0.18], [0, 0.45, 0]);
      put(fb, new THREE.PlaneGeometry(0.55, 0.55), scar, [sx * 1.25, 0.0, 0.55], [-Math.PI / 2, 0, 0]);
      edges(put(fb, panel([[0.3, -1.55], [1.05, -1.3], [1.05, -1.1], [0.3, -0.95]], 0.05), white, [0, 0.05, 0], [], [sx, 1, 1]));
      fin(fb, [[0, 0], [0.85, 0.45], [0.85, 0.8], [0, 0.95]], red, [sx * 0.4, 0.2, 1.1], sx, 0.35);
      put(fb, along(new THREE.CylinderGeometry(0.06, 0.06, 0.9, 8)), white, [sx * 1.3, -0.2, 0.25]);
      put(fb, along(new THREE.ConeGeometry(0.06, 0.18, 8)), red, [sx * 1.3, -0.2, -0.3], [Math.PI, 0, 0]);
      put(fb, along(new THREE.CylinderGeometry(0.22, 0.25, 0.3, 12, 1, true)), metal(0x555b66), [sx * 0.25, -0.05, 2.0]);
      exhaust(flame, [sx * 0.25, -0.05, 2.15], 0.2, 1.0, 0xffa24a);
    }
    m.add(flame);
    parts.flame = flame;
    mountFlyerGlb(m, fb, 'assets/models/xfa27.glb', c, parts);
  },

  xwing(m, c, parts) { // Star Wars X-Wing (Blender PBR hero + procedural fallback)
    const fb = new THREE.Group(); m.add(fb);
    const hull = painted(c.body), red = painted(c.trim), dark = metal(c.dark);
    edges(put(fb, new THREE.BoxGeometry(0.7, 0.6, 1.9), hull, [0, 0, 0.75]));
    edges(put(fb, new THREE.CylinderGeometry(0.08, 0.42, 2.8, 4).rotateX(-Math.PI / 2).rotateZ(Math.PI / 4), hull, [0, -0.02, -1.6]));
    for (const sx of [-1, 1]) put(fb, new THREE.BoxGeometry(0.03, 0.12, 1.5), red, [sx * 0.24, 0.0, -1.3], [0, -sx * 0.1, 0]);
    const crest = decal(96, 96, (g) => {
      g.fillStyle = '#d8402a'; g.beginPath(); g.arc(48, 48, 38, 0, 7); g.fill();
      g.fillStyle = '#ffffff'; g.beginPath(); g.moveTo(48, 16); g.lineTo(66, 66); g.lineTo(48, 52); g.lineTo(30, 66); g.closePath(); g.fill();
    });
    const red5 = decal(128, 64, (g) => { g.fillStyle = '#d8402a'; for (let i = 0; i < 5; i++) g.fillRect(10 + i * 22, 10, 14, 44); });
    put(fb, new THREE.CircleGeometry(0.18, 16), crest, [0, 0.23, -1.25], [-Math.PI / 2, 0, 0]);
    put(fb, new THREE.SphereGeometry(0.26, 12, 8), glassMat(), [0, 0.32, -0.15], [], [1, 0.7, 1.7]);
    put(fb, new THREE.SphereGeometry(0.17, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), metal(0x2f6fe8), [0, 0.3, 0.55]);
    put(fb, new THREE.CylinderGeometry(0.17, 0.17, 0.14, 12), metal(0xdfe6ee), [0, 0.25, 0.55]);
    const flame = new THREE.Group();
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
      const w = new THREE.Group(); w.position.set(sx * 0.3, sy * 0.12, 0.9); w.rotation.z = sx * sy * 0.3;
      edges(put(w, panel([[0, -0.3], [2.3, -0.1], [2.3, 0.35], [0, 0.65]], 0.05), hull, [], [], [sx, 1, 1]));
      put(w, new THREE.BoxGeometry(0.8, 0.07, 0.14), red, [sx * 1.6, 0, 0.05]);
      put(w, new THREE.PlaneGeometry(0.55, 0.24), red5, [sx * 1.15, sy > 0 ? 0.04 : -0.04, 0.2], [-Math.PI / 2, 0, 0]);
      put(w, along(new THREE.CylinderGeometry(0.035, 0.035, 1.6, 6)), dark, [sx * 2.32, 0, -0.55]);
      put(w, along(new THREE.CylinderGeometry(0.06, 0.06, 0.25, 6)), dark, [sx * 2.32, 0, -1.4]);
      put(w, new THREE.SphereGeometry(0.045, 6, 4), glow(0xff6a4a), [sx * 2.32, 0, -1.55]);
      edges(put(w, along(new THREE.CylinderGeometry(0.2, 0.2, 1.3, 12)), metal(0xc9ccd2), [sx * 0.45, sy * 0.18, 0.05]));
      put(w, along(new THREE.CylinderGeometry(0.16, 0.16, 0.05, 12)), glow(0xff6a4a), [sx * 0.45, sy * 0.18, 0.72]);
      exhaust(flame, [sx * 0.72, sy * 0.42, 1.65], 0.15, 0.9, 0xff7a5a);
      fb.add(w);
    }
    m.add(flame);
    parts.flame = flame;
    mountFlyerGlb(m, fb, 'assets/models/xwing.glb', c, parts);
  },

  raven(m, c, parts) { // Ace Combat 7 ADF-11F (Blender PBR hero + procedural fallback)
    const fb = new THREE.Group(); m.add(fb);
    const body = painted(c.body), dark = metal(c.dark), lite = painted(0x6b7280);
    edges(put(fb, panel([[0, -3.0], [0.3, -1.8], [0.55, 0.0], [0.6, 2.0], [-0.6, 2.0], [-0.55, 0.0], [-0.3, -1.8]], 0.4), body, [0, 0, 0]));
    edges(put(fb, panel([[0, -2.2], [0.28, -0.6], [0.3, 1.6], [-0.3, 1.6], [-0.28, -0.6]], 0.2), lite, [0, 0.22, 0]));
    put(fb, new THREE.BoxGeometry(0.32, 0.05, 0.6), glow(c.trim), [0, 0.1, -2.15]);
    put(fb, new THREE.SphereGeometry(0.2, 10, 8), glassMat(), [0, 0.35, -1.0], [], [1, 0.6, 2.4]);
    for (const sx of [-1, 1]) {
      const w = edges(put(fb, panel([[0.3, -1.0], [1.5, 0.5], [2.7, 1.75], [2.75, 2.15], [1.8, 1.8], [0.3, 1.7]], 0.06), body, [0, -0.02, 0], [0, 0, sx * -0.05], [sx, 1, 1]));
      put(w, new THREE.BoxGeometry(1.6, 0.08, 0.06), glow(c.trim), [1.55, 0, 0.5], [0, -0.78, 0]);
      fin(fb, [[0, 0.2], [0.65, 0.65], [0.65, 0.9], [0, 1.0]], dark, [sx * 0.45, 0.15, 1.1], sx, 0.7);
    }
    put(fb, along(new THREE.CylinderGeometry(0.3, 0.34, 0.3, 12, 1, true)), metal(0x2a2d33), [0, 0, 2.1]);
    parts.flame = exhaust(m, [0, 0, 2.2], 0.28, 3.0, 0x8fd0ff);
    mountFlyerGlb(m, fb, 'assets/models/raven.glb', c, parts);
  },

  arwing(m, c, parts) { // Star Fox all-range fighter — Blender PBR GLB hero model with instant procedural fallback
    const fb = new THREE.Group();
    m.add(fb);
    const white = painted(c.body), blue = painted(c.trim);
    edges(put(fb, new THREE.CylinderGeometry(0.05, 0.8, 3.8, 4).rotateX(-Math.PI / 2).rotateZ(Math.PI / 4), white, [0, 0, -0.4], [], [1, 0.55, 1]));
    edges(put(fb, new THREE.BoxGeometry(1.0, 0.4, 0.7), white, [0, 0, 1.6]));
    put(fb, new THREE.SphereGeometry(0.28, 14, 10), glassMat(), [0, 0.45, -0.35], [], [1, 0.7, 2.0]);
    fin(fb, [[0, 0.2], [0.75, 0.75], [0.75, 1.0], [0, 1.15]], blue, [0, 0.35, 0.35]);
    const sfMark = decal(128, 128, (g) => {
      g.fillStyle = '#1d56d8'; g.beginPath(); g.moveTo(64, 14); g.lineTo(106, 94); g.lineTo(64, 72); g.lineTo(22, 94); g.closePath(); g.fill();
      g.strokeStyle = '#ffd23f'; g.lineWidth = 6; g.stroke();
      g.fillStyle = '#ffffff'; g.beginPath(); g.moveTo(64, 34); g.lineTo(82, 74); g.lineTo(64, 62); g.lineTo(46, 74); g.closePath(); g.fill();
    });
    put(fb, new THREE.PlaneGeometry(0.46, 0.46), sfMark, [0, 0.28, -1.25], [-Math.PI / 2 + 0.14, 0, 0]);
    const flame = new THREE.Group();
    for (const sx of [-1, 1]) {
      const w = edges(put(fb, panel([[0, -0.1], [1.7, 0.45], [1.7, 0.9], [0, 1.2]], 0.07), white, [sx * 0.55, 0, 0.1], [0, 0, -sx * 0.32], [sx, 1, 1]));
      put(w, new THREE.BoxGeometry(0.9, 0.09, 0.12), blue, [0.9, 0, 0.35], [0, -0.3, 0]);
      put(w, new THREE.PlaneGeometry(0.42, 0.42), sfMark, [0.78, 0.05, 0.72], [-Math.PI / 2, 0, 0]);
      edges(put(w, panel([[-0.25, 0.1], [0.15, -0.55], [0.95, -0.2], [1.05, 0.25], [0.6, 0.95], [-0.1, 1.0]], 0.07), blue, [1.68, 0, 0.35], [0, 0, Math.PI / 2 + 0.32]));
      edges(put(fb, along(new THREE.CylinderGeometry(0.22, 0.24, 0.9, 12)), metal(0xc9ccd2), [sx * 0.42, -0.05, 1.35]));
      exhaust(flame, [sx * 0.64, -0.02, 1.92], 0.17, 1.25, 0x5fd8ff);
    }
    exhaust(flame, [0, 0.02, 1.84], 0.14, 1.05, 0x8cf0ff);
    m.add(flame);
    parts.flame = flame;

    loadGlb('./assets/models/arwing.glb').then((asset) => {
      if (!asset) return;
      const glb = asset.root.clone(true);
      let paintClone = null;
      glb.traverse((o) => {
        if (!o.isMesh) return;
        if (o.material?.name === 'PaintBody') {
          if (!paintClone) {
            paintClone = o.material.clone();
            paintClone.userData.shared = false;
            if (parts.registerBodyMat) parts.registerBodyMat(paintClone);
          }
          o.material = paintClone;
        }
      });
      const lw = glb.getObjectByName('LeftWing');
      const rw = glb.getObjectByName('RightWing');
      if (lw && rw) parts.arwingWings = { lw, rw };
      m.add(glb);
      fb.visible = false;
    });
  },

  dragon(m, c, parts, def) { // THE DRAGON & Dragonite skin (Blender PBR articulated hero + procedural fallback)
    const fb = new THREE.Group(); m.add(fb);
    const nite = def.id === 'dragonite';
    const body = new THREE.MeshPhongMaterial({ color: c.body, map: dragonScaleTexture(), flatShading: true, vertexColors: true, specular: 0xffe4c4, shininess: 32 });
    const belly = lam(c.trim), dark = lam(c.dark), horn = metal(c.horn);
    edges(put(fb, new THREE.SphereGeometry(0.62, 16, 12), body, [0, 0, 0.3], [], nite ? [1.1, 1.05, 2.0] : [1, 0.95, 2.1]));
    for (let i = 0; i < 6; i++) put(fb, new THREE.BoxGeometry(0.62 - Math.abs(i - 2.5) * 0.06, 0.08, 0.22), belly, [0, -0.52 + Math.abs(i - 2.5) * 0.03 - (nite ? 0.05 : 0), -0.4 + i * 0.26]);
    put(fb, along(new THREE.CylinderGeometry(0.22, 0.34, 0.9, 10)), body, [0, 0.32, -1.25], [-0.45, 0, 0]);
    const head = new THREE.Group(); head.position.set(0, 0.62, -1.75); fb.add(head);
    edges(put(head, new THREE.BoxGeometry(0.5, 0.42, 0.75), body, [0, 0, 0]));
    edges(put(head, new THREE.BoxGeometry(0.4, 0.24, 0.5), body, [0, -0.08, -0.55]));
    put(head, new THREE.BoxGeometry(0.34, 0.07, 0.42), belly, [0, -0.22, -0.5]);
    for (const sx of [-1, 1]) {
      if (nite) {
        put(head, new THREE.CylinderGeometry(0.025, 0.035, 0.7, 6), body, [sx * 0.14, 0.5, -0.05], [-0.45, 0, -sx * 0.15]);
        put(head, new THREE.CylinderGeometry(0.02, 0.025, 0.35, 6), body, [sx * 0.19, 0.82, -0.32], [-1.3, 0, -sx * 0.15]);
      } else put(head, new THREE.ConeGeometry(0.08, 0.55, 8), horn, [sx * 0.18, 0.32, 0.25], [-0.9, 0, sx * -0.25]);
      put(head, new THREE.SphereGeometry(0.06, 8, 6), glow(nite ? 0x1d1d22 : 0xffe14d), [sx * 0.2, 0.08, -0.22]);
      put(head, new THREE.SphereGeometry(0.03, 6, 4), glow(0x1d1d22), [sx * 0.08, -0.02, -0.8]);
    }
    if (!nite) for (let i = 0; i < 7; i++) put(fb, new THREE.ConeGeometry(0.08, 0.28, 4), horn, [0, 0.55 - i * 0.02, -0.75 + i * 0.32]);
    const tail = new THREE.Group(); tail.position.set(0, 0.05, 1.5); fb.add(tail);
    let z = 0;
    for (let i = 0; i < 6; i++) { const r = 0.26 - i * 0.04; put(tail, along(new THREE.CylinderGeometry(r * 0.8, r, 0.42, 8)), body, [0, -i * 0.04, z + 0.2]); if (!nite) put(tail, new THREE.ConeGeometry(0.06, 0.2, 4), horn, [0, r + 0.05 - i * 0.04, z + 0.2]); z += 0.4; }
    if (!nite) edges(put(tail, panel([[0, 0], [0.35, 0.45], [0, 0.7], [-0.35, 0.45]], 0.05), dark, [0, -0.22, z + 0.05]));
    parts.tail = tail;
    for (const sx of [-1, 1]) for (const z2 of [-0.3, 0.8]) {
      put(fb, new THREE.CylinderGeometry(0.08, 0.1, 0.4, 6), body, [sx * 0.34, -0.62, z2]);
      for (const cx of [-0.06, 0, 0.06]) put(fb, new THREE.ConeGeometry(0.03, 0.14, 4), nite ? belly : horn, [sx * 0.34 + cx, -0.85, z2 - 0.06], [-Math.PI / 2 - 0.4, 0, 0]);
    }
    parts.wings = BUILD_WING.membrane(fb, c, 'dragon');
    mountFlyerGlb(m, fb, nite ? 'assets/models/dragonite.glb' : 'assets/models/dragon.glb', c, parts, { dragonRig: true });
  },
};

// The flap rig: each wing = an inner group (shoulder hinge) + an outer group (wrist hinge).
const BUILD_WING = {
  // The Dragon: a bony leading edge with a veined leathery membrane (scalloped trailing edge).
  membrane(m, c, kind) {
    const big = kind === 'dragon', out = [];
    const mem = lam(c.membrane, { map: membraneTexture(), side: THREE.DoubleSide }), bone = lam(big ? c.horn : c.dark);
    for (const sx of [-1, 1]) {
      const inner = new THREE.Group(), outer = new THREE.Group();
      const reach = big ? 1.5 : 1.35;
      inner.position.set(sx * (big ? 0.45 : 0.28), big ? 0.35 : 0.12, big ? -0.1 : -0.15);
      outer.position.set(sx * reach, 0, 0);
      m.add(inner); inner.add(outer);
      put(inner, new THREE.CylinderGeometry(0.06, 0.08, reach, 6).rotateZ(Math.PI / 2), bone, [sx * reach / 2, 0, 0]);
      edges(put(inner, panel([[0, -0.1], [reach, 0], [reach, big ? 0.9 : 0.7], [reach * 0.55, big ? 1.15 : 0.85], [0, big ? 1.2 : 0.8]], 0.03), mem, [], [], [sx, 1, 1]));
      const tip = big ? 1.9 : 1.85;
      put(outer, new THREE.CylinderGeometry(0.04, 0.06, tip, 6).rotateZ(Math.PI / 2), bone, [sx * tip / 2, 0, 0]);
      if (big) put(outer, new THREE.ConeGeometry(0.06, 0.25, 4).rotateZ(-sx * Math.PI / 2), bone, [sx * (tip + 0.1), 0, 0]); // wing claw
      edges(put(outer, panel([[0, 0], [tip, -0.05], [tip * 0.85, 0.35], [tip * 0.55, 0.55], [tip * 0.3, 0.75], [0, 0.9]], 0.03), mem, [], [], [sx, 1, 1]));
      out.push({ inner, outer, side: sx });
    }
    return out;
  },
};

// Build one flyer by id ('dragonite' = the Dragon in the Dragonite skin). Returns
// { root, model, def, wings, animate(dt, speed, climb, boosting, steerX, steerY) }.
export function buildFlyer(id) {
  const def = flyerById(id);
  if (!def) throw new Error(`no flyer ${id}`);
  const root = new THREE.Group(), model = new THREE.Group();
  const bodyListeners = [], pendingBodyMats = [];
  const parts = {
    registerBodyMat(mat) {
      pendingBodyMats.push(mat);
      for (const fn of bodyListeners) fn(mat);
    },
  };
  root.add(model);
  BUILD[def.skinOf ?? def.id](model, def.colors, parts, def);
  bakeShading(model);
  let phase = 0, t = 0, wingBoost = 0;
  // Per frame, in place: the flap (effort from speed + climb), prop spin + blur, flame boost flare, control deflections.
  function animate(dt, speed = 30, climb = 0, boosting = false, steerX = 0, steerY = 0) {
    t += dt;
    if (def.flap) {
      const effort = flapEffort(speed, climb);
      phase += dt * Math.PI * 2 * def.flap.rate * (0.5 + effort) * (boosting ? 1.25 : 1);
      const a = def.flap.amp * effort;
      for (const w of parts.wings ?? []) {
        w.inner.rotation.z = w.side * (0.08 + a * Math.sin(phase));
        w.outer.rotation.z = w.side * (a * 0.7 * Math.sin(phase - 0.8));
      }
      model.position.y = -0.12 * effort * Math.sin(phase); // the body bobs against the stroke
    }
    if (parts.prop) {
      const rate = (12 + speed * 0.9) * (boosting ? 1.5 : 1);
      parts.prop.rotation.z += dt * rate;
      const u = parts.prop.userData;
      if (u?.blurMat) {
        const k = Math.min(1, Math.max(0, (rate - 20) / 18));
        u.blurMat.opacity = 0.88 * k;
        u.blur.visible = k > 0.02;
        u.blades.visible = k < 0.78;
      }
    }
    if (parts.flame) {
      const b = boosting ? 1.55 : 1;
      parts.flame.scale.set(boosting ? 1.2 : 1, boosting ? 1.2 : 1, b * (0.85 + 0.15 * Math.sin(t * 31) + 0.1 * Math.sin(t * 17)));
    }
    if (parts.arwingWings) {
      wingBoost += ((boosting ? 1 : 0) - wingBoost) * Math.min(1, dt * 7);
      parts.arwingWings.lw.rotation.z = 0.14 * wingBoost - steerX * 0.12;
      parts.arwingWings.rw.rotation.z = -0.14 * wingBoost - steerX * 0.12;
    }
    if (parts.tail) {
      parts.tail.rotation.y = 0.12 * Math.sin(t * 1.7) - steerX * 0.22;
      parts.tail.rotation.x = steerY * 0.16;
    }
    if (parts.elev) parts.elev.rotation.x = -steerY * 0.24;
  }
  const onBodyMat = (fn) => { bodyListeners.push(fn); for (const mat of pendingBodyMats) fn(mat); };
  return { root, model, def, get wings() { return parts.wings ?? []; }, animate, onBodyMat };
}
