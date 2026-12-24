// Streaming world for any stage: pooled terrain chunks + instanced scenery, the
// stage's static features (columns, cavern roofs, arches, rings, updrafts, dust
// devils, windsocks, city windows) in one "lap group", per-flight coins, distance
// flags and the launch site. Nothing is allocated per frame: chunks recycle by
// rewriting their buffers; stage meshes are built once per stage switch.
import * as THREE from 'three';
import { WORLD, LAUNCH } from './config.js';
import { DECK } from './terrain.js';
import { rng, makePatternPicker, patternCoins, featureCoins } from './coins.js';
import { fillSceneryChunk, newSceneryChunk, TREE_SLOTS, ROCK_SLOTS, columnCap, sceneryX, sceneryArc } from './scenery.js';
import { buildCritter, animateCritter, resetCritter } from './critters.js';
import { neonify, edgeMat } from './neonlook.js';
import { GUIDE } from './guiderings.js';
import { merged, cyl, cone, box, ico } from './meshkit.js';
import { loadGlb } from './glbloader.js';

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _e = new THREE.Euler();
const _c = new THREE.Color();
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);

const lam = (color, extra) => new THREE.MeshLambertMaterial({ color, flatShading: true, ...extra });
const phong = (color, extra) => new THREE.MeshPhongMaterial({ color, flatShading: true, specular: 0xfff6e0, shininess: 65, ...extra });

// v2.6 Sun disc + soft radial halo canvas textures (created once).
function sunTexture(inner, mid, edge) {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(64, 64, 2, 64, 64, 62);
  gr.addColorStop(0, inner);
  gr.addColorStop(0.28, mid);
  gr.addColorStop(0.62, edge);
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// Terrain vertex x positions: 2 m apart in the middle ±40 m, coarser out to the edges.
function terrainXs(half) {
  const xs = [-half];
  for (let x = -half + 11; x < -40; x += 11) xs.push(x);
  for (let x = -40; x <= 40; x += 2) xs.push(x);
  for (let x = 51; x < half; x += 11) xs.push(x);
  xs.push(half);
  return xs;
}

// Column colours per kind (cap sizes live in scenery.js COLUMN_CAPS, shared with the colliders).
const COLUMN_LOOK = {
  tree: { body: 0x7a4a28, cap: 0x3a9a3a },
  pine: { body: 0x6b4423, cap: 0x2f6b4f },
  pillar: { body: 0xb85a32, cap: 0xc96a3a },
  cactus: { body: 0x3f9a4a, cap: 0x4fb35a },
  waterTower: { body: 0x8fa3b8, cap: 0xd14b3b },
  antenna: { body: 0xdddddd, cap: 0xff3030, glow: true },
  post: { body: 0x7d5230, cap: 0x7d5230 },
  lighthouse: { body: 0xffffff, cap: 0xe8262c, glow: true },
  pylon: { body: 0xff5d2e, cap: 0xffe14d, glow: true },
  flag: { body: 0xffffff, cap: 0xff4fa3 },
  aqueductLeg: { body: 0xd9b46a, cap: 0xd9b46a },
  basalt: { body: 0x2a2628, cap: 0x3a3436 }, // v1.3 Volcano
};

// v1.6 Star Fox's pockets wear the classic pocket looks (the falls grotto, the gold mine, the temple).
const POCKET_LOOK = { waterfallHideout: 'grotto', minersCache: 'goldMine', buriedTomb: 'temple',
  hiddenHangar: 'glacier', bunkerCache: 'goldMine', smugglersMoon: 'comet' }; // v1.7 Star Wars' (the ice hangar, the bunker's stores, a dark little moon)

export function createWorld(scene) {
  const hemi = new THREE.HemisphereLight(0xf6fbff, 0x6f9a52, 1.85);
  scene.add(hemi);
  const SUN_DIR = new THREE.Vector3(-105, 130, -175).normalize();
  const sun = new THREE.DirectionalLight(0xfff3d6, 2.45);
  sun.position.copy(SUN_DIR).multiplyScalar(140);
  scene.add(sun);
  scene.background = new THREE.Color(0x9fdcff);
  scene.fog = new THREE.Fog(0x9fdcff, WORLD.fogNear, WORLD.fogFar);

  // v2.6 Visible Sun: glowing disc + soft atmospheric halo aligned with the directional light.
  const sunRig = new THREE.Group();
  const sunDiscMat = new THREE.SpriteMaterial({ map: sunTexture('rgba(255,255,255,1)', 'rgba(255,252,235,0.95)', 'rgba(255,240,190,0)'), transparent: true, depthWrite: false, fog: false, toneMapped: false });
  const sunHaloMat = new THREE.SpriteMaterial({ map: sunTexture('rgba(255,248,220,0.6)', 'rgba(255,232,170,0.28)', 'rgba(255,210,130,0.06)'), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, toneMapped: false });
  const sunDisc = new THREE.Sprite(sunDiscMat);
  sunDisc.scale.setScalar(56);
  sunDisc.position.copy(SUN_DIR).multiplyScalar(435);
  sunDisc.renderOrder = -1.5;
  const sunHalo = new THREE.Sprite(sunHaloMat);
  sunHalo.scale.setScalar(185);
  sunHalo.position.copy(SUN_DIR).multiplyScalar(438);
  sunHalo.renderOrder = -1.6;
  sunRig.add(sunHalo, sunDisc);
  scene.add(sunRig);

  // Space dressing: two-tier tinted starfield, lit crescent Earth + atmosphere halo, and a crescent moon.
  const spaceSky = new THREE.Group();
  const starPos = new Float32Array(1100 * 3), starCol = new Float32Array(1100 * 3);
  const sr = rng(4242);
  const starPal = [[1, 1, 1], [0.82, 0.91, 1], [1, 0.94, 0.78], [0.88, 0.82, 1]];
  for (let i = 0; i < 1100; i++) {
    const a = sr() * Math.PI * 2, e = Math.asin(sr() * 1.15 - 0.12), R = 425;
    starPos.set([Math.cos(a) * Math.cos(e) * R, Math.sin(e) * R, Math.sin(a) * Math.cos(e) * R], i * 3);
    const sc = starPal[i % starPal.length], br = 0.55 + sr() * 0.45;
    starCol.set([sc[0] * br, sc[1] * br, sc[2] * br], i * 3);
  }
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
  starGeo.setAttribute('color', new THREE.BufferAttribute(starCol, 3));
  spaceSky.add(new THREE.Points(starGeo, new THREE.PointsMaterial({ vertexColors: true, size: 2.4, sizeAttenuation: false, fog: false, toneMapped: false })));
  const earth = new THREE.Mesh(new THREE.IcosahedronGeometry(38, 2), new THREE.MeshLambertMaterial({ color: 0x3f86e8, emissive: 0x0a1c3a, fog: false }));
  earth.position.set(-160, 170, -330);
  const land = new THREE.Mesh(new THREE.IcosahedronGeometry(38.5, 1), new THREE.MeshLambertMaterial({ color: 0x4fb35a, emissive: 0x0b2614, fog: false, transparent: true, opacity: 0.65 }));
  land.scale.set(1, 0.6, 1);
  earth.add(land);
  const earthAtmo = new THREE.Sprite(new THREE.SpriteMaterial({ map: sunTexture('rgba(110,190,255,0.45)', 'rgba(80,165,255,0.22)', 'rgba(50,120,255,0.04)'), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, toneMapped: false }));
  earthAtmo.scale.setScalar(118);
  earth.add(earthAtmo);
  spaceSky.add(earth);
  const moon = new THREE.Mesh(new THREE.IcosahedronGeometry(16, 2), new THREE.MeshLambertMaterial({ color: 0xd8dee8, emissive: 0x161c28, fog: false }));
  moon.position.set(175, 145, -355);
  spaceSky.add(moon);
  spaceSky.visible = false;
  scene.add(spaceSky);

  // v1.3 VOLCANO: drifting embers — a small cloud of points riding with the camera, rising and wrapping.
  const EMBERS = 140, emberPos = new Float32Array(EMBERS * 3), er = rng(777);
  for (let i = 0; i < EMBERS; i++) emberPos.set([(er() - 0.5) * 120, er() * 50 - 10, -er() * 160], i * 3);
  const emberGeo = new THREE.BufferGeometry();
  emberGeo.setAttribute('position', new THREE.BufferAttribute(emberPos, 3).setUsage(THREE.DynamicDrawUsage));
  const embers = new THREE.Points(emberGeo, new THREE.PointsMaterial({ color: 0xffa040, size: 0.6, transparent: true, opacity: 0.85 }));
  embers.frustumCulled = false;
  embers.visible = false;
  scene.add(embers);
  let emberDir = 1, emberSpeed = 1; // +1 embers rise (Volcano), −1 leaves fall (Jungle); v1.5 each Dragon War arc sets its own
  function driftEmbers(dt, camPos) {
    embers.position.set(camPos.x, 0, camPos.z);
    for (let i = 0; i < EMBERS; i++) {
      let y = emberPos[i * 3 + 1] + emberDir * emberSpeed * dt * (2 + (i % 5)); if (y > 45) y -= 55; else if (y < -10) y += 55;
      emberPos[i * 3 + 1] = y; emberPos[i * 3] += Math.sin(y * 0.2 + i) * dt * 0.8;
    }
    emberGeo.attributes.position.needsUpdate = true;
  }

  // ---------- v0.7 / v2.6 sky: a 3-stop gradient dome + sun-side atmospheric warmth ----------
  // Rides with the camera; fog uses the horizon stop. ACES-tuned so bright skies stay bright & rich.
  const domeGeo = new THREE.SphereGeometry(470, 24, 14);
  domeGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(domeGeo.attributes.position.count * 3), 3));
  const dome = new THREE.Mesh(domeGeo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false }));
  dome.renderOrder = -2;
  dome.frustumCulled = false;
  scene.add(dome);
  const _z = new THREE.Color(), _h = new THREE.Color(), _w = new THREE.Color(), _k = new THREE.Color(), _sg = new THREE.Color();
  function paintSky(th) {
    let sunWarm = 0;
    if (th.space) { _z.setHex(0x03050f); _h.setHex(th.sky); _w.setHex(0x161c3a); }
    else if (th.neon) { _z.setHex(th.neon.void); _h.setHex(th.neon.void); _w.setHex(th.neon.void); } // v1.2: the void
    else {
      _h.setHex(th.sky).lerp(_k.setHex(0xffffff), 0.14);           // horizon: bright sky without ACES washout
      _z.setHex(th.sky).offsetHSL(0, 0.14, -0.14);                 // zenith: rich vivid sky tone
      _w.copy(_h).lerp(_k.setHex(0xfff4dc), 0.34);                 // near-ground haze: gentle warmth
      _sg.setHex(th.sun ?? 0xfff3d6);
      sunWarm = 0.24;
      if (th.spaceK) { // v1.6 Star Fox: a surface sky lerping into a space sky (the ASCENT / DESCENT zones)
        const q = th.spaceK;
        _h.lerp(_k.setHex(th.sky), q); _z.lerp(_k.setHex(0x03050f), q); _w.lerp(_k.setHex(0x161c3a), q);
        sunWarm *= 1 - q;
      }
    }
    const pos = domeGeo.attributes.position, col = domeGeo.attributes.color;
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i) / 470, vy = pos.getY(i) / 470, vz = pos.getZ(i) / 470;
      if (vy >= 0) _k.copy(_h).lerp(_z, Math.pow(vy, 0.58)); else _k.copy(_h).lerp(_w, Math.min(1, -vy * 5));
      if (sunWarm > 0.001) {
        const dot = Math.max(0, vx * SUN_DIR.x + vy * SUN_DIR.y + vz * SUN_DIR.z);
        if (dot > 0.2) _k.lerp(_sg, Math.pow((dot - 0.2) / 0.8, 2.4) * sunWarm);
      }
      col.setXYZ(i, _k.r, _k.g, _k.b);
    }
    col.needsUpdate = true;
    return _h;
  }

  // ---------- v0.7 / v2.6 depth: TWO far, atmospherically-tinted silhouette ranges (deeper horizon) ----------
  const FAR_R = 420, MID_FAR_R = 375, FAR_N = 160;
  function makeFarRing(order) {
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array((FAR_N + 1) * 2 * 3), col = new Float32Array((FAR_N + 1) * 2 * 3);
    const idx = [];
    for (let i = 0; i < FAR_N; i++) { const a = i * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setIndex(idx);
    const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, fog: false, depthWrite: false }));
    mesh.renderOrder = order;
    mesh.frustumCulled = false;
    scene.add(mesh);
    return { geo, pos, col, mesh };
  }
  const farBack = makeFarRing(-1.2), farMid = makeFarRing(-1.0);
  const farLayer = farBack.mesh, midFarLayer = farMid.mesh;
  const FAR_STYLE = { plains: 'hills', canyon: 'mesas', city: 'towers', snow: 'peaks', desert: 'dunes', ocean: 'islands', space: 'rims', jetstream: 'peaks', volcano: 'peaks', skyislands: 'islands',
    snowfields: 'peaks', deepforest: 'hills', warplains: 'castles', firelands: 'peaks', skycastles: 'islands', // v1.5: Dragon War's arcs
    greenworld: 'hills', asteroids: 'rims', oceanworld: 'islands', fleet: 'rims', desertworld: 'dunes', solarworld: 'peaks', bossworld: 'castles', // v1.6: Star Fox's
    twinsuns: 'mesas', orbital: 'rims', iceworld: 'peaks', cloudworld: 'islands', forestmoon: 'hills', greatfleet: 'rims', greatstation: 'towers' }; // v1.7: Star Wars'
  function profile(style, a) {
    const s1 = Math.sin(a * 3 + 1.3), s2 = Math.sin(a * 7 + 0.4), s3 = Math.sin(a * 17 + 2.2);
    switch (style) {
      case 'mesas': return 22 + (s1 > 0.1 ? 20 : 4) + (s2 > 0.5 ? 10 : 0);
      case 'towers': { const b = Math.floor(a * 40); return 18 + ((b * 7919) % 13) * 4 * (b % 3 ? 1 : 0.4); }
      case 'peaks': return 30 + 35 * Math.abs(Math.sin(a * 5 + 0.7)) ** 1.6 + 10 * s3;
      case 'dunes': return 12 + 10 * (0.5 + 0.5 * s1) + 4 * s2;
      case 'islands': return 4 + Math.max(0, 22 * Math.sin(a * 4 + 0.9) - 6) + 3 * s3;
      case 'rims': return 10 + 8 * Math.abs(s2) + 4 * s3;
      case 'castles': { const b = Math.floor(a * 60), keep = (b * 7919) % 17; return 14 + 6 * (0.5 + 0.5 * s1) + (keep < 3 ? 22 + keep * 6 : keep < 6 ? 10 : 0) + (b % 2 ? 2.5 : 0); } // v1.5: walls, keeps, merlons
      default: return 16 + 12 * (0.5 + 0.5 * s1) + 6 * s2 + 2 * s3; // rolling hills
    }
  }
  const _k2 = new THREE.Color();
  function writeFarRing(ring, R, style, phase, hScale, horizon, topCol) {
    const { geo, pos, col } = ring;
    for (let i = 0; i <= FAR_N; i++) {
      const a = (i / FAR_N) * Math.PI * 2, h = profile(style, a + phase) * hScale;
      const x = Math.cos(a) * R, z = Math.sin(a) * R, o = i * 6;
      pos[o] = x; pos[o + 1] = -30; pos[o + 2] = z;
      pos[o + 3] = x; pos[o + 4] = h; pos[o + 5] = z;
      col[o] = horizon.r; col[o + 1] = horizon.g; col[o + 2] = horizon.b;
      col[o + 3] = topCol.r; col[o + 4] = topCol.g; col[o + 5] = topCol.b;
    }
    geo.attributes.position.needsUpdate = true;
    geo.attributes.color.needsUpdate = true;
  }
  function buildFar(st, horizon, arc = null) {
    const style = FAR_STYLE[arc ? arc.id : st.id] ?? 'hills';
    const rockHex = arc ? arc.rock : st.theme.rock;
    const isSpace = !!(arc ? arc.space : st.theme.space);
    const farTop = _k.setHex(rockHex).lerp(horizon, isSpace ? 0.42 : 0.68); // paler, atmospheric far range
    const midTop = _k2.setHex(rockHex).lerp(horizon, isSpace ? 0.22 : 0.42); // deeper closer silhouette
    writeFarRing(farBack, FAR_R, style, 0, 1.05, horizon, farTop);
    writeFarRing(farMid, MID_FAR_R, style, 1.37, 0.64, horizon, midTop);
  }

  const L = WORLD.chunkLength;
  const N = WORLD.chunkCount;
  const HALF = WORLD.chunkHalfWidth;
  let terrain = null;
  let stage = null;
  let theme = null;

  // Flat ground beyond the chunks' side edges (not under them: ditches and pits go below 0).
  const baseMat = lam(0x7cc95a);
  const bases = [-1, 1].map((side) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(3000, 3000), baseMat);
    m.rotation.x = -Math.PI / 2;
    m.userData.side = side;
    scene.add(m);
    return m;
  });

  // v2.6 Animated ocean water sheet (Ocean Islands): scrolling ripple shimmer + crisp sun-glint specular.
  const waterTex = (() => {
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const g = c.getContext('2d');
    g.fillStyle = '#2ea4e6'; g.fillRect(0, 0, 128, 128);
    for (let y = 0; y < 128; y += 8) {
      g.fillStyle = y % 16 === 0 ? 'rgba(210, 246, 255, 0.26)' : 'rgba(18, 86, 148, 0.16)';
      for (let x = 0; x < 128; x += 24) {
        const ox = (y * 5) % 24;
        g.beginPath(); g.ellipse((x + ox) % 128, y + 3, 10, 2.2, 0, 0, Math.PI * 2); g.fill();
      }
    }
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(34, 26);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  })();
  const waterMat = new THREE.MeshPhongMaterial({
    color: 0x35b0ed, emissive: 0x062a48, specular: 0xfff8dc, shininess: 145,
    map: waterTex, transparent: true, opacity: 0.72, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -1,
  });
  const waterMesh = new THREE.Mesh(new THREE.PlaneGeometry(1800, 1300).rotateX(-Math.PI / 2), waterMat);
  waterMesh.visible = false;
  waterMesh.frustumCulled = false;
  scene.add(waterMesh);

  // Stage 1 Plains procedural detail textures: seamless grass tufts & clover grain (tiled on terrain) & varnished deck planks.
  const meadowTex = (() => {
    const c = document.createElement('canvas'); c.width = c.height = 256;
    const g = c.getContext('2d');
    g.fillStyle = '#f8fbf5'; g.fillRect(0, 0, 256, 256);
    const r = rng(104729);
    // Subtle seamless diagonal meadow grass weave (wrapped across edges for zero tile seams)
    for (let i = 0; i < 320; i++) {
      const x = r() * 256, y = r() * 256, h = 5 + r() * 8, lean = (r() - 0.5) * 4;
      g.strokeStyle = r() < 0.55 ? 'rgba(138,186,118,0.22)' : 'rgba(255,255,235,0.26)';
      g.lineWidth = 1.4;
      for (const ox of [-256, 0, 256]) for (const oy of [-256, 0, 256]) {
        if (x + ox < -12 || x + ox > 268 || y + oy < -12 || y + oy > 268) continue;
        g.beginPath(); g.moveTo(x + ox, y + oy); g.lineTo(x + ox + lean, y + oy - h); g.stroke();
      }
    }
    // Delicate clover & sunlit daisy flecks
    for (let i = 0; i < 28; i++) {
      const x = r() * 256, y = r() * 256;
      g.fillStyle = r() < 0.72 ? 'rgba(255,255,248,0.42)' : 'rgba(255,236,138,0.45)';
      g.beginPath(); g.arc(x, y, 1.4, 0, Math.PI * 2); g.fill();
    }
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 2;
    t.userData.shared = true;
    return t;
  })();
  const plankTex = (() => {
    const c = document.createElement('canvas'); c.width = 128; c.height = 256;
    const g = c.getContext('2d');
    g.fillStyle = '#c88d52'; g.fillRect(0, 0, 128, 256);
    for (let y = 0; y < 256; y += 32) {
      g.fillStyle = y % 64 === 0 ? 'rgba(255,236,196,0.12)' : 'rgba(92,52,22,0.10)';
      g.fillRect(0, y, 128, 30);
      g.fillStyle = 'rgba(72,38,14,0.38)'; g.fillRect(0, y + 30, 128, 2);
      // Warm wood grain lines
      g.strokeStyle = 'rgba(110,64,26,0.16)'; g.lineWidth = 1.5;
      g.beginPath(); g.moveTo(0, y + 10); g.bezierCurveTo(42, y + 6, 86, y + 16, 128, y + 12); g.stroke();
      // Brass nail studs along plank edges
      g.fillStyle = '#e8c468';
      for (const nx of [12, 116]) { g.beginPath(); g.arc(nx, y + 15, 2.5, 0, Math.PI * 2); g.fill(); }
    }
    // Bright Mario Kart center launch chevron guideline!
    g.fillStyle = 'rgba(255, 240, 180, 0.45)';
    g.fillRect(58, 0, 12, 256);
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(1, 3);
    t.colorSpace = THREE.SRGBColorSpace;
    t.userData.shared = true;
    return t;
  })();
  // Per-biome procedural detail textures (zero download cost; multiplied cleanly with vertex colours).
  function makeTerrainTex(seed, baseHex, drawFn) {
    const c = document.createElement('canvas'); c.width = c.height = 256;
    const g = c.getContext('2d');
    g.fillStyle = baseHex; g.fillRect(0, 0, 256, 256);
    drawFn(g, rng(seed));
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 2;
    t.userData.shared = true;
    return t;
  }
  const sandRockTex = makeTerrainTex(20491, '#faf7f2', (g, r) => {
    for (let y = 0; y < 256; y += 10) {
      g.strokeStyle = y % 20 === 0 ? 'rgba(185,120,76,0.18)' : 'rgba(255,244,220,0.22)';
      g.lineWidth = 2.2;
      g.beginPath(); g.moveTo(0, y);
      for (let x = 0; x <= 256; x += 32) g.lineTo(x, y + Math.sin(x * Math.PI / 128 + y * 0.2) * 3.5);
      g.stroke();
    }
    for (let i = 0; i < 160; i++) {
      g.fillStyle = r() < 0.5 ? 'rgba(150,92,58,0.16)' : 'rgba(255,238,200,0.22)';
      g.beginPath(); g.arc(r() * 256, r() * 256, 1.2 + r() * 1.4, 0, Math.PI * 2); g.fill();
    }
  });
  const snowTex = makeTerrainTex(30493, '#fcfdff', (g, r) => {
    for (let i = 0; i < 42; i++) {
      const x = r() * 256, y = r() * 256, w = 28 + r() * 44;
      g.strokeStyle = 'rgba(158,198,238,0.20)'; g.lineWidth = 3;
      for (const ox of [-256, 0, 256]) {
        g.beginPath(); g.moveTo(x + ox, y); g.quadraticCurveTo(x + ox + w * 0.5, y - 5, x + ox + w, y); g.stroke();
      }
    }
    for (let i = 0; i < 95; i++) {
      g.fillStyle = 'rgba(255,255,255,0.55)';
      g.fillRect(r() * 256, r() * 256, 2, 2);
    }
  });
  const asphaltTex = makeTerrainTex(40499, '#f3f5f8', (g, r) => {
    g.strokeStyle = 'rgba(110,124,148,0.22)'; g.lineWidth = 2;
    for (let k = 0; k < 256; k += 64) {
      g.beginPath(); g.moveTo(k, 0); g.lineTo(k, 256); g.stroke();
      g.beginPath(); g.moveTo(0, k); g.lineTo(256, k); g.stroke();
    }
    for (let i = 0; i < 180; i++) {
      g.fillStyle = r() < 0.5 ? 'rgba(90,100,118,0.14)' : 'rgba(255,255,255,0.20)';
      g.fillRect(r() * 256, r() * 256, 2, 2);
    }
  });
  const volcanoTex = makeTerrainTex(50503, '#f2eff0', (g, r) => {
    for (let i = 0; i < 48; i++) {
      const x = r() * 256, y = r() * 256, a = r() * Math.PI * 2, len = 18 + r() * 36;
      g.strokeStyle = r() < 0.25 ? 'rgba(255,140,60,0.20)' : 'rgba(65,52,58,0.24)';
      g.lineWidth = 1.8;
      for (const ox of [-256, 0, 256]) for (const oy of [-256, 0, 256]) {
        if (x + ox < -40 || x + ox > 296 || y + oy < -40 || y + oy > 296) continue;
        g.beginPath(); g.moveTo(x + ox, y + oy); g.lineTo(x + ox + Math.cos(a) * len, y + oy + Math.sin(a) * len); g.stroke();
      }
    }
  });
  const lunarTex = makeTerrainTex(60509, '#f3f5f9', (g, r) => {
    for (let i = 0; i < 24; i++) {
      const x = r() * 256, y = r() * 256, rad = 5 + r() * 14;
      g.strokeStyle = 'rgba(110,120,145,0.22)'; g.lineWidth = 2;
      for (const ox of [-256, 0, 256]) for (const oy of [-256, 0, 256]) {
        if (x + ox < -20 || x + ox > 276 || y + oy < -20 || y + oy > 276) continue;
        g.beginPath(); g.arc(x + ox, y + oy, rad, 0, Math.PI * 2); g.stroke();
      }
    }
  });
  const metalDeckTex = (() => {
    const c = document.createElement('canvas'); c.width = 128; c.height = 256;
    const g = c.getContext('2d');
    g.fillStyle = '#8b96a8'; g.fillRect(0, 0, 128, 256);
    for (let y = 0; y < 256; y += 32) {
      g.fillStyle = y % 64 === 0 ? 'rgba(255,255,255,0.08)' : 'rgba(24,32,48,0.12)';
      g.fillRect(0, y, 128, 30);
      g.fillStyle = 'rgba(22,30,44,0.45)'; g.fillRect(0, y + 30, 128, 2);
      g.fillStyle = '#d4e2f4';
      for (const nx of [10, 118]) { g.beginPath(); g.arc(nx, y + 15, 2.2, 0, Math.PI * 2); g.fill(); }
    }
    // Illuminated cyan/gold launch rail chevron strip!
    g.fillStyle = 'rgba(64, 224, 255, 0.55)'; g.fillRect(58, 0, 12, 256);
    g.fillStyle = 'rgba(255, 224, 96, 0.65)'; g.fillRect(20, 0, 4, 256); g.fillRect(104, 0, 4, 256);
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(1, 3);
    t.colorSpace = THREE.SRGBColorSpace; t.userData.shared = true;
    return t;
  })();

  // Terrain chunks (indexed grid, rewritten in place on recycle).
  const xs = terrainXs(HALF);
  const ZS = 21; // rows along d (4 m apart)
  const groundMat = lam(0xffffff, { vertexColors: true });
  const chunkUvs = new Float32Array(xs.length * ZS * 2);
  {
    let ui = 0;
    for (let r = 0; r < ZS; r++) {
      const v = (r / (ZS - 1)) * (L / 18);
      for (let c = 0; c < xs.length; c++) {
        chunkUvs[ui++] = xs[c] / 18;
        chunkUvs[ui++] = v;
      }
    }
  }
  const chunks = [];
  for (let i = 0; i < N; i++) {
    const count = xs.length * ZS;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(chunkUvs, 2));
    const up = new Float32Array(count * 3);
    for (let n = 1; n < up.length; n += 3) up[n] = 1; // flat shading derives real normals per face
    geo.setAttribute('normal', new THREE.BufferAttribute(up, 3));
    const idx = [];
    for (let r = 0; r < ZS - 1; r++) {
      for (let c = 0; c < xs.length - 1; c++) {
        const a = r * xs.length + c, b = a + 1, cc = a + xs.length, dd = cc + 1;
        idx.push(a, b, cc, b, dd, cc); // counter-clockwise seen from above
      }
    }
    geo.setIndex(idx);
    const mesh = new THREE.Mesh(geo, groundMat);
    mesh.frustumCulled = false;
    scene.add(mesh);
    chunks.push({ slot: i, index: -9999, mesh, scenery: newSceneryChunk() });
  }

  // Instanced small scenery (shared by all stages; looks change with the theme).
  const inst = (geo, mat, count, parent = scene) => {
    const m = new THREE.InstancedMesh(geo, mat, count);
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.frustumCulled = false; // instances span the whole world
    for (let i = 0; i < count; i++) m.setMatrixAt(i, ZERO);
    parent.add(m);
    return m;
  };
  const TP = TREE_SLOTS, RP = ROCK_SLOTS, CP = WORLD.cloudsPerChunk * 3, AP = 12;
  const trunkGeo = new THREE.CylinderGeometry(0.24, 0.36, 1, 6).translate(0, 0.5, 0);
  const trunkMat = lam(0x8a5a35);
  const trunks = inst(trunkGeo, trunkMat, N * TP);
  // v2.6 Two-tone multi-tier pine & fluffy multi-lobe leafy crowns (same 1 draw call each).
  const coneGeo = merged([
    [cone(1.05, 0.62, 7), 0xc8d8c8, [0, 0.3, 0]],
    [cone(0.76, 0.56, 7), 0xf4fff2, [0, 0.72, 0]],
  ]);
  const coneMat = lam(0x2f9e44, { vertexColors: true });
  const cones = inst(coneGeo, coneMat, N * TP);
  const ballGeo = merged([
    [ico(0.95, 0), 0xd0e2cc, [0, -0.05, 0]],
    [ico(0.68, 0), 0xf8fff4, [0.42, 0.32, 0.25]],
    [ico(0.62, 0), 0xeaf8e6, [-0.45, 0.22, -0.2]],
  ]);
  const ballMat = lam(0x51b848, { vertexColors: true });
  const balls = inst(ballGeo, ballMat, N * TP);
  const rockGeo = merged([
    [new THREE.DodecahedronGeometry(1, 0), 0xdadce0, [0, 0, 0]],
    [new THREE.DodecahedronGeometry(0.55, 0), 0xf4f6fa, [0.45, -0.25, 0.35]],
  ]);
  const rockMatSmall = lam(0x9a9aa5, { vertexColors: true });
  const rocks = inst(rockGeo, rockMatSmall, N * RP);
  for (const m of [trunks, cones, balls, rocks]) {
    for (let i = 0; i < m.count; i++) m.setColorAt(i, _c.setRGB(1, 1, 1));
  }

  // v2.6 Theme-driven decorative off-corridor instanced props (purely visual; outside ±28 m).
  const PROP_GEO = {
    shrub: merged([[ico(0.9, 0), 0xc6dec2, [0, 0.55, 0], [0, 0, 0], [1.2, 0.75, 1.1]], [ico(0.62, 0), 0xf4fff0, [0.45, 0.8, 0.2]], [ico(0.55, 0), 0xe6f6e2, [-0.45, 0.7, -0.2]]]),
    flower: merged([[ico(0.7, 0), 0x4ca846, [0, 0.32, 0], [0, 0, 0], [1.2, 0.55, 1.2]], [ico(0.28, 0), 0xffe44d, [0.35, 0.65, 0.2]], [ico(0.26, 0), 0xff7ab8, [-0.32, 0.62, -0.15]], [ico(0.24, 0), 0xffffff, [0.05, 0.72, -0.3]]]),
    spire: merged([[cyl(0.55, 0.95, 2.2, 6), 0xd6c2b0, [0, 1.1, 0]], [cyl(0.35, 0.6, 1.6, 6), 0xf2e4d4, [0, 2.9, 0]], [box(1.1, 0.32, 1.1), 0xffe8d2, [0, 3.8, 0]]]),
    crystal: merged([[new THREE.OctahedronGeometry(0.65, 0), 0xe6f8ff, [0, 1.3, 0], [0, 0.3, 0.12], [0.7, 2.2, 0.7]], [new THREE.OctahedronGeometry(0.5, 0), 0xb8e6ff, [0.5, 0.85, 0.2], [0.2, 0, -0.35], [0.6, 1.6, 0.6]]]),
    lamp: merged([[cyl(0.08, 0.12, 4.4, 6), 0x4a5568, [0, 2.2, 0]], [box(0.7, 0.12, 0.12), 0x4a5568, [0.35, 4.35, 0]], [ico(0.28, 0), 0xfff2a8, [0.68, 4.15, 0]]]),
    buoy: merged([[cyl(0.7, 0.85, 0.7, 8), 0xe83b2c, [0, 0.2, 0]], [cyl(0.35, 0.55, 1.0, 8), 0xffffff, [0, 0.95, 0]], [ico(0.25, 0), 0xffd23f, [0, 1.65, 0]]]),
    torii: merged([[cyl(0.22, 0.26, 4.6, 6), 0xd83226, [-1.5, 2.3, 0]], [cyl(0.22, 0.26, 4.6, 6), 0xd83226, [1.5, 2.3, 0]], [box(4.6, 0.38, 0.45), 0xe63b2e, [0, 4.65, 0]], [box(3.8, 0.28, 0.32), 0x242834, [0, 4.95, 0]], [box(3.4, 0.24, 0.28), 0xd83226, [0, 3.85, 0]]]),
    cairn: merged([[new THREE.DodecahedronGeometry(0.9, 0), 0xc8ccd4, [0, 0.55, 0], [0, 0, 0], [1.2, 0.65, 1.1]], [new THREE.DodecahedronGeometry(0.62, 0), 0xe2e6ee, [0, 1.35, 0], [0, 0.5, 0], [1.1, 0.6, 1]], [new THREE.DodecahedronGeometry(0.36, 0), 0xffffff, [0, 1.95, 0]]]),
  };
  const accentMatA = lam(0xffffff, { vertexColors: true });
  const accentMatB = lam(0xffffff, { vertexColors: true });
  const accentA = inst(PROP_GEO.shrub, accentMatA, N * AP);
  const accentB = inst(PROP_GEO.flower, accentMatB, N * (AP / 2));
  for (const m of [accentA, accentB]) for (let i = 0; i < m.count; i++) m.setColorAt(i, _c.setRGB(1, 1, 1));
  let accentCfg = { a: 'shrub', b: 'flower', ca: 0x4ab848, cb: 0xffffff, on: true, waterOnly: false };

  // v2.6 Puffier multi-lobe instanced clouds with soft lit shading + 2nd far cloud bank layer.
  function makePuffyCloud(lobes) {
    const pos = [], nrm = [], col = [];
    const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), S = new THREE.Vector3(), P = new THREE.Vector3();
    for (const [x, y, z, sx, sy, sz] of lobes) {
      const g = new THREE.IcosahedronGeometry(1, 1).toNonIndexed();
      M.compose(P.set(x, y, z), Q, S.set(sx, sy, sz));
      g.applyMatrix4(M);
      g.computeVertexNormals();
      const p = g.attributes.position, n = g.attributes.normal;
      for (let i = 0; i < p.count; i++) {
        pos.push(p.getX(i), p.getY(i), p.getZ(i));
        nrm.push(n.getX(i), n.getY(i), n.getZ(i));
        const t = Math.min(1, Math.max(0, (p.getY(i) + 0.9) / 2.2));
        col.push(0.8 + 0.2 * t, 0.85 + 0.15 * t, 0.93 + 0.07 * t);
      }
    }
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    out.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
    out.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    return out;
  }
  const puffyCloudGeo = makePuffyCloud([
    [0, 0.22, 0, 1.35, 0.85, 1.05],
    [-1.05, -0.04, 0.15, 0.95, 0.68, 0.85],
    [1.05, -0.02, -0.1, 0.98, 0.72, 0.88],
    [-0.45, 0.45, -0.18, 0.85, 0.62, 0.78],
    [0.52, 0.4, 0.22, 0.82, 0.6, 0.76],
  ]);
  const spaceCloudGeo = new THREE.IcosahedronGeometry(1, 0).toNonIndexed();
  {
    const n = spaceCloudGeo.attributes.position.count, col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { const t = (spaceCloudGeo.attributes.position.getY(i) + 1) / 2; col[i * 3] = 0.78 + 0.22 * t; col[i * 3 + 1] = 0.8 + 0.2 * t; col[i * 3 + 2] = 0.88 + 0.12 * t; }
    spaceCloudGeo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  }
  const cloudMat = new THREE.MeshLambertMaterial({ color: 0xffffff, emissive: 0x6a7688, vertexColors: true, flatShading: false });
  const clouds = inst(puffyCloudGeo, cloudMat, N * CP);

  // Second cloud layer: high distant cumulus banks orbiting with the camera and drifting gently.
  const FAR_CLOUDS = 22;
  const farCloudMat = new THREE.MeshLambertMaterial({ color: 0xffffff, emissive: 0x7c889a, vertexColors: true, flatShading: false, transparent: true, opacity: 0.82, fog: false, depthWrite: false });
  const farClouds = inst(puffyCloudGeo, farCloudMat, FAR_CLOUDS);
  farClouds.renderOrder = -0.5;
  {
    const fr = rng(9001);
    for (let i = 0; i < FAR_CLOUDS; i++) {
      const a = (i / FAR_CLOUDS) * Math.PI * 2 + (fr() - 0.5) * 0.22;
      const dist = 290 + fr() * 95;
      const y = 78 + fr() * 58;
      const sc = 13 + fr() * 14;
      _q.setFromEuler(_e.set(0, -a + Math.PI / 2, 0));
      _m.compose(_p.set(Math.cos(a) * dist, y, Math.sin(a) * dist), _q, _s.set(sc * 1.4, sc * 0.52, sc * 0.85));
      farClouds.setMatrixAt(i, _m);
    }
    farClouds.instanceMatrix.needsUpdate = true;
  }
  const coinGeo = new THREE.CylinderGeometry(0.9, 0.9, 0.18, 14).rotateX(Math.PI / 2);
  const roundCoins = inst(coinGeo, phong(0xffc61a, { emissive: 0x5c3a00, specular: 0xfff8c8, shininess: 85 }), WORLD.coinSlots);
  // Space: STAR COINS (looks only — still worth 1).
  const star = new THREE.Shape();
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2 + Math.PI / 2, r = i % 2 ? 0.45 : 1.05;
    if (i === 0) star.moveTo(Math.cos(a) * r, Math.sin(a) * r); else star.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  const starCoins = inst(new THREE.ExtrudeGeometry(star, { depth: 0.2, bevelEnabled: false }).translate(0, 0, -0.1), phong(0xffe14d, { emissive: 0x6c5200, specular: 0xfff9d6, shininess: 85 }), WORLD.coinSlots);
  // Per-coin colour for the v0.7 glint (created up front so the shader has it from the first frame).
  for (const m of [roundCoins, starCoins]) for (let i = 0; i < WORLD.coinSlots; i++) m.setColorAt(i, _c.setRGB(1, 1, 1));
  let coinMesh = roundCoins;

  // ---------- the lap group: every static stage feature, moved lap by lap ----------
  const lapGroup = new THREE.Group();
  scene.add(lapGroup);
  let lapShown = -1;
  const stageMeshes = []; // disposed on stage switch
  const keep = (o) => { stageMeshes.push(o); lapGroup.add(o); return o; };

  const colBody = inst(new THREE.CylinderGeometry(1, 1, 1, 8).translate(0, 0.5, 0), lam(0xffffff), 64, lapGroup);
  const colCap = inst(new THREE.IcosahedronGeometry(1, 0), lam(0xffffff), 64, lapGroup);
  const plainsColTrunk = inst(trunkGeo, trunkMat, 40, lapGroup);
  const plainsColCrown = inst(ballGeo, ballMat, 40, lapGroup);
  plainsColTrunk.visible = plainsColCrown.visible = false;
  for (const m of [plainsColTrunk, plainsColCrown]) for (let i = 0; i < 40; i++) m.setColorAt(i, _c.setRGB(1, 1, 1));
  const ringMesh = inst(new THREE.TorusGeometry(1, 0.12, 6, 18), phong(0xffd23f, { emissive: 0x8a6400, specular: 0xfff6cc, shininess: 80 }), 32, lapGroup);
  // v0.7: a soft inner glow edge on every ring / star ring (same matrices, additive).
  const ringGlow = inst(new THREE.TorusGeometry(0.88, 0.07, 4, 24), new THREE.MeshBasicMaterial({ color: 0xfff1a0, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }), 32, lapGroup);
  const loopRingMesh = inst(new THREE.TorusGeometry(1, 0.13, 6, 18), phong(0xff4fd8, { emissive: 0x6a1a5a, specular: 0xffc8f2, shininess: 75 }), 40, lapGroup);
  // v2.1 WATERFALL GUIDE RINGS (decoration): soft white-cyan, thinner and a little smaller than a coin ring.
  const guideRingMesh = inst(new THREE.TorusGeometry(1, 0.08, 5, 20), new THREE.MeshBasicMaterial({ color: GUIDE.color, transparent: true, opacity: 0.75, depthWrite: false, fog: false }), 40, lapGroup);
  const asteroidMesh = inst(new THREE.DodecahedronGeometry(1, 0), lam(0x8a8d96), 96, lapGroup);
  const updraftRings = inst(new THREE.TorusGeometry(1, 0.05, 4, 16).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.45, depthWrite: false }), 30, lapGroup);
  const updraftCols = [];
  const devilCones = [];

  // Wind streaks (tailwind = forward, gust = sideways): a small pool reused every frame.
  const STREAKS = 70;
  const streakMesh = inst(new THREE.BoxGeometry(0.06, 0.06, 2.2), new THREE.MeshBasicMaterial({ color: 0x5f8fc8, transparent: true, opacity: 0.8 }), STREAKS);
  const streaks = Array.from({ length: STREAKS }, () => ({ x: 0, y: 0, d: 0, band: null }));

  function setInst(mesh, i, x, y, d, sx, sy, sz, ry = 0, rx = 0) {
    _e.set(rx, ry, 0);
    _q.setFromEuler(_e);
    _m.compose(_p.set(x, y, -d), _q, _s.set(sx, sy, sz));
    mesh.setMatrixAt(i, _m);
  }

  function clearStageMeshes() {
    for (const o of stageMeshes) {
      lapGroup.remove(o);
      o.traverse?.((m) => {
        if (!m.geometry?.userData?.shared) m.geometry?.dispose();
        if (!m.material?.userData?.shared) m.material?.dispose?.();
      });
    }
    stageMeshes.length = 0;
    updraftCols.length = 0;
    devilCones.length = 0;
    critters.length = 0;
  }
  // BUMPABLES: one figure each (in the lap group); t = seconds since its bump this lap (−1 = idle).
  const critters = [];
  let clockT = 0;
  function resetCritters() { for (const c of critters) { c.t = -1; c.lap = -1; resetCritter(c.g); } }
  function bump(index, lap) { const c = critters[index]; if (c) { resetCritter(c.g); c.t = 0; c.lap = lap; } }

  // Build the stage's static meshes (called on stage switch, never per frame).
  function buildStageMeshes() {
    clearStageMeshes();
    const rockMat = lam(theme.rock);
    // Columns.
    for (let i = 0; i < 64; i++) { colBody.setMatrixAt(i, ZERO); colCap.setMatrixAt(i, ZERO); }
    for (let i = 0; i < 40; i++) { plainsColTrunk.setMatrixAt(i, ZERO); plainsColCrown.setMatrixAt(i, ZERO); }
    const treeReady = !theme.neon && sceneryGlbCache.get('assets/models/p1_oak.glb') && sceneryGlbCache.get('assets/models/p1_trunk.glb');
    let ptIdx = 0;
    terrain.columns.slice(0, 64).forEach((t, i) => {
      const look = COLUMN_LOOK[t.kind] ?? COLUMN_LOOK.pillar;
      const g = terrain.surfaceAt(t.x, t.d, -Infinity);
      const cap = columnCap(t);
      if (!theme.neon && t.kind === 'tree' && ptIdx < 40) {
        const tint = 0.90 + ((i * 37) % 19) / 100;
        setInst(plainsColTrunk, ptIdx, t.x, g - 0.5, t.d, t.r * 2.5, t.h + 0.5, t.r * 2.5, i * 0.9);
        setInst(plainsColCrown, ptIdx, t.x, g + t.h + cap.y * 0.35, t.d, cap.r * 1.15, cap.y * 1.05, cap.r * 1.15, i * 1.3);
        plainsColTrunk.setColorAt(ptIdx, _c.setRGB(tint, tint * 0.96, tint * 0.92));
        plainsColCrown.setColorAt(ptIdx, _c.setRGB(tint, Math.min(1, tint + 0.04), tint * 0.94));
        ptIdx++;
        if (treeReady) return;
      }
      setInst(colBody, i, t.x, g - 0.5, t.d, t.r, t.h + 0.5, t.r);
      const COURSE = { flags: 0xff4fa3, banners: 0xffd23f, scaffold: 0xffb020, palms: 0x3fae4a, buoys: 0xff7a1a, pylons: 0xff5d2e };
      colBody.setColorAt(i, _c.setHex(theme.neon ? theme.neon.feature : t.kind === 'lighthouse' && i % 2 ? 0xe8262c : t.kind === 'flag' ? (t.look === 'scaffold' ? 0xffb020 : 0xffffff) : look.body)); // v1.2: glowing neon posts
      setInst(colCap, i, t.x, g + t.h + cap.y * 0.4, t.d, cap.r, cap.y, cap.r);
      colCap.setColorAt(i, _c.setHex(theme.neon ? theme.neon.feature : t.kind === 'flag' ? COURSE[t.look] ?? look.cap : look.cap));
    });
    plainsColTrunk.visible = plainsColCrown.visible = !!(treeReady && ptIdx > 0);
    for (const m of [colBody, colCap, plainsColTrunk, plainsColCrown]) {
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }

    // Cavern roofs (rock, ice, a lit building, a pyramid, a sea cave).
    for (const c of stage.caverns) {
      const g = new THREE.Group();
      const left = c.laneMax < 0;
      const mat = c.canopy ? lam(0x2f7a3a) : c.cloud ? lam(0xf4f7fc, { emissive: 0x8a96a8 }) : c.ice ? lam(0xbfe6ff, { emissive: 0x2a5a7a }) : c.station ? lam(0xdfe6ee, { emissive: 0x1a2230 }) : c.shape === 'block' ? lam(0xb8a890) : c.shape === 'pyramid' ? lam(0xd9b46a) : rockMat;
      const mid = (c.start + c.end) / 2, half = (c.end - c.start) / 2;
      const topAt = (d) => (c.shape === 'pyramid' ? c.height * Math.max(0, 1 - Math.abs(d - mid) / half) : c.height);
      const top = Math.min(topAt(c.mouth), topAt(c.exit));
      const h = Math.max(1, top - c.roof);
      const x0 = left ? c.laneMin - 4 : c.laneMin - 2, x1 = left ? c.laneMax + 2 : c.laneMax + 4;
      const slab = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, h, c.exit - c.mouth), mat);
      slab.position.set((x0 + x1) / 2, c.roof + h / 2, -(c.mouth + c.exit) / 2);
      g.add(slab);
      const mouth = new THREE.Mesh(new THREE.PlaneGeometry(c.laneMax - c.laneMin, c.roof),
        new THREE.MeshBasicMaterial({ color: c.ice ? 0x5fb8e8 : 0x2b2420, side: THREE.DoubleSide, transparent: true, opacity: 0.35, depthWrite: false }));
      mouth.position.set((c.laneMin + c.laneMax) / 2, c.roof / 2, -c.mouth - 0.5);
      g.add(mouth);
      if (c.alcove) {
        const a = c.alcove;
        const ax0 = a.laneMax !== undefined ? c.laneMax : a.laneMin - 2, ax1 = a.laneMax !== undefined ? a.laneMax + 2 : c.laneMin;
        const box = new THREE.Mesh(new THREE.BoxGeometry(Math.abs(ax1 - ax0), h, a.to - a.from), mat);
        box.position.set((ax0 + ax1) / 2, c.roof + h / 2, -(a.from + a.to) / 2);
        g.add(box);
      }
      if (c.lit || c.ice || c.shape === 'pyramid') {
        // Lights along the tunnel ceiling.
        const lampMat = new THREE.MeshBasicMaterial({ color: c.ice ? 0x9fe6ff : 0xffe28a });
        for (let d = c.mouth + 5; d < c.exit; d += 10) {
          const lamp = new THREE.Mesh(new THREE.BoxGeometry(2, 0.2, 1), lampMat);
          lamp.position.set((c.laneMin + c.laneMax) / 2, c.roof - 0.2, -d);
          g.add(lamp);
        }
      }
      keep(g);
    }

    // Arches: two side blocks, a lintel and (for raised arches) a base wall.
    for (const a of terrain.arches) {
      const g = new THREE.Group();
      const piece = (x0, x1, y0, y1) => {
        if (x1 - x0 < 0.1 || y1 - y0 < 0.1) return;
        const m = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, y1 - y0, a.depth), rockMat);
        m.position.set((x0 + x1) / 2, (y0 + y1) / 2, -a.d);
        g.add(m);
      };
      const ox0 = a.cx - a.w / 2, ox1 = a.cx + a.w / 2;
      piece(-34, ox0, a.base - 4, a.top);
      piece(ox1, 34, a.base - 4, a.top);
      piece(ox0, ox1, a.y0abs + a.h, a.top);
      if (a.y0abs > a.base + 0.5) piece(ox0, ox1, a.base - 4, a.y0abs);
      keep(g);
    }

    for (const b of terrain.bumpables ?? []) {
      const g = buildCritter(b.type);
      critters.push({ g, b, home: { x: b.x, y: b.cy, d: b.d }, t: -1, lap: -1 });
      keep(g);
    }

    // SLOTS: two themed walls around the 2 m gap (tilt through!).
    const SLOT_LOOK = { trees: 0x7a4a28, pillars: theme.rock, towers: 0x8a94a6, ice: 0xbfe6ff, pyramid: 0xd9b46a, rocks: 0x6f6a64, station: 0xdfe6ee, cloud: 0x8e98aa };
    for (const sl of terrain.slots ?? []) {
      const mat = lam(SLOT_LOOK[sl.look] ?? theme.rock, sl.look === 'ice' ? { emissive: 0x2a5a7a } : undefined);
      for (const side of [-1, 1]) {
        const w = new THREE.Mesh(new THREE.BoxGeometry(sl.wall, sl.h + 1, 2), mat);
        w.position.set(sl.x + side * (sl.gap / 2 + sl.wall / 2), sl.base + (sl.h + 1) / 2 - 1, -sl.d);
        keep(w);
        if (sl.look === 'trees') { // the tutorial slot's two hero trees: leafy tops above the gap
          const top = new THREE.Mesh(new THREE.IcosahedronGeometry(2.6, 0), lam(0x3a9a3a));
          top.position.set(sl.x + side * (sl.gap / 2 + sl.wall / 2 + 0.6), sl.base + sl.h + 2.2, -sl.d);
          keep(top);
        }
      }
    }
    // LOOP RINGS: each ring faces along its circle.
    for (let i = 0; i < 40; i++) loopRingMesh.setMatrixAt(i, ZERO);
    (terrain.loopRings ?? []).slice(0, 40).forEach((r, i) => setInst(loopRingMesh, i, r.x, r.y, r.d, r.r, r.r, r.r, 0, (r.k / 8) * Math.PI * 2));
    loopRingMesh.instanceMatrix.needsUpdate = true;
    // WATERFALL GUIDE RINGS: a row along each waterfall pocket's safe line (lap-local; the mega caves' rows live in megaview).
    for (let i = 0; i < 40; i++) guideRingMesh.setMatrixAt(i, ZERO);
    (terrain.guideRings?.lap ?? []).slice(0, 40).forEach((r, i) => setInst(guideRingMesh, i, r.x, r.y, r.d, r.r, r.r, r.r));
    guideRingMesh.instanceMatrix.needsUpdate = true;
    // DIVE GATES: a low blue banner between the posts.
    for (const g of terrain.diveGates ?? []) {
      const cv = document.createElement('canvas');
      cv.width = 256; cv.height = 48;
      const c2 = cv.getContext('2d');
      c2.fillStyle = '#2f7fe0'; c2.fillRect(0, 0, 256, 48);
      c2.fillStyle = '#ffffff'; c2.font = 'bold 30px system-ui, sans-serif'; c2.textAlign = 'center'; c2.textBaseline = 'middle';
      c2.fillText('▼ DIVE GATE ▼', 128, 26);
      const tex = new THREE.CanvasTexture(cv);
      tex.colorSpace = THREE.SRGBColorSpace;
      const ban = new THREE.Mesh(new THREE.BoxGeometry(g.w, 1.4, 0.2), lam(0xffffff, { map: tex, emissive: 0x333333, emissiveMap: tex }));
      ban.position.set(g.x, g.base + g.h + 0.7, -g.d);
      keep(ban);
    }

    // Speed gates: a glowing banner across the pylon tops.
    for (const gt of terrain.gates ?? []) {
      const cv = document.createElement('canvas');
      cv.width = 256; cv.height = 48;
      const c2 = cv.getContext('2d');
      c2.fillStyle = '#ff5d2e'; c2.fillRect(0, 0, 256, 48);
      c2.fillStyle = '#fff6c0'; c2.font = 'bold 32px system-ui, sans-serif'; c2.textAlign = 'center'; c2.textBaseline = 'middle';
      c2.fillText('SPEED GATE', 128, 26);
      const tex = new THREE.CanvasTexture(cv);
      tex.colorSpace = THREE.SRGBColorSpace;
      const ban = new THREE.Mesh(new THREE.BoxGeometry(gt.w, 2.2, 0.3), lam(0xffffff, { map: tex, emissive: 0x3a3a3a, emissiveMap: tex }));
      ban.position.set(gt.x, gt.base + gt.h + 1.4, -gt.d);
      keep(ban);
    }

    // Storm clouds: dark puffy clusters (the collider is the big puff).
    const stormMat = lam(0x4b5466, { emissive: 0x141821 });
    for (const c of terrain.storms ?? []) {
      const g = new THREE.Group();
      const main = new THREE.Mesh(new THREE.IcosahedronGeometry(c.r, 1), stormMat);
      g.add(main);
      for (const [ox, oy, k] of [[0.55, -0.25, 0.6], [-0.6, -0.15, 0.55], [0.1, 0.45, 0.5]]) {
        const p2 = new THREE.Mesh(new THREE.IcosahedronGeometry(c.r * k, 1), stormMat);
        p2.position.set(c.r * ox, c.r * oy, c.r * 0.2);
        g.add(p2);
      }
      g.position.set(c.x, c.cy, -c.d);
      keep(g);
    }

    // Bridges across the corridor: cloud, covered (wood with a red roof), rock, stone (river arches /
    // the aqueduct), snow.
    for (const b of terrain.bridges ?? []) {
      const mat = b.kind === 'cloud' ? lam(0xf7f9fd, { emissive: 0x7d8899 }) : b.kind === 'covered' ? lam(0x9a6a3a)
        : b.kind === 'snow' ? lam(0xf2f7ff, { emissive: 0x3a4a5a }) : b.kind === 'stone' ? lam(b.aqueduct ? 0xd9b46a : 0xa8a29a) : rockMat;
      const bg = new THREE.Group();
      const fb = new THREE.Group();
      const slab = new THREE.Mesh(new THREE.BoxGeometry(b.x1 - b.x0, b.y1 - b.y0, b.depth), mat);
      slab.position.set((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, -b.d);
      fb.add(slab);
      if (b.kind === 'covered') { // a little red roof on top
        const roof = new THREE.Mesh(new THREE.BoxGeometry(b.x1 - b.x0 + 1, 1, b.depth + 1), lam(0xc0392b));
        roof.position.set((b.x0 + b.x1) / 2, b.y1 + 0.5, -b.d);
        fb.add(roof);
      }
      bg.add(fb);
      keep(bg);
      const BRIDGE_GLB = {
        covered: 'assets/models/p1_bridge.glb',
        rock: 'assets/models/w_bridge_rock.glb',
        stone: 'assets/models/w_bridge_stone.glb',
        snow: 'assets/models/w_bridge_snow.glb',
        cloud: 'assets/models/w_bridge_cloud.glb',
      };
      const brUrl = !theme.neon && BRIDGE_GLB[b.kind];
      if (brUrl) {
        const bw = b.x1 - b.x0, bh = b.y1 - b.y0, bd = b.depth;
        const bx = (b.x0 + b.x1) / 2, by = b.y0, bz = -b.d;
        loadGlb(brUrl).then((glb) => {
          if (!glb || !bg.parent) return;
          const m = glb.root.clone(true);
          m.position.set(bx, by, bz);
          m.scale.set(bw / 60, bh / 3.5, bd / 10);
          fb.visible = false;
          bg.add(m);
        }).catch(() => {});
      }
      if (b.arches) for (let x = b.x0 + 6; x < b.x1; x += 12) { // the river bridge's low arch piers (looks only, outside the lane)
        if (Math.abs(x) < 8) continue;
        const pier = new THREE.Mesh(new THREE.BoxGeometry(1.4, b.under, b.depth * 0.8), mat);
        pier.position.set(x, b.base + b.under / 2, -b.d);
        keep(pier);
      }
    }
    // SUB-AREAS: a glowing PORTAL at the side of the corridor, an end-portal in the pocket lane,
    // the pocket's own decor along its sides (looks only), and the BONUS STASH sign.
    const PORTAL = { mushrooms: 0xffd23f, slotCanyon: 0xff9a3c, garden: 0x7fff9a, aurora: 0x9fe6ff, oasis: 0x5fffd0, coral: 0xff7ab8, nebula: 0xc08aff, stormEye: 0xffd23f,
      sunflowers: 0xffe14d, goldMine: 0xffb020, neon: 0xff3fd0, glacier: 0xbff4ff, temple: 0xffc070, shipwreck: 0x5fd0ff, comet: 0x9fd8ff, rainbow: 0xff6ad5, // v1.0 second pockets
      gridCore: 0x00e5ff, prism: 0xff2bd6, // v1.2 Neon Void
      lavaTube: 0xff6a1a, magmaVault: 0xffb020, templeRuins: 0xffd27a, parrotHollow: 0x5fe06a, grotto: 0x9fe0ff, rainbowRoof: 0xff6ad5 }; // v1.3
    for (const p of terrain.pockets ?? []) {
      const glow = new THREE.MeshBasicMaterial({ color: PORTAL[p.look] ?? 0xffd23f });
      const ringAt = (x, d, base) => {
        const ring = new THREE.Mesh(new THREE.TorusGeometry(p.portal.w / 2, 0.45, 8, 28), glow);
        ring.position.set(x, base + p.portal.w / 2 + 0.6, -d);
        keep(ring);
        for (const side of [-1, 1]) {
          const post = new THREE.Mesh(new THREE.BoxGeometry(0.7, p.portal.w / 2 + 0.8, 0.7), glow);
          post.position.set(x + side * p.portal.w / 2, base + (p.portal.w / 2 + 0.8) / 2, -d);
          keep(post);
        }
      };
      ringAt(p.portal.x, p.portal.d, p.portalBase);
      ringAt(p.cx, p.end, terrain.surfaceAt(p.cx, p.end, -Infinity));
      // Decor along both sides of the lane.
      for (let d = p.start + 10, i = 0; d < p.end - 10; d += 34, i++) for (const side of [-1, 1]) {
        const x = p.cx + side * (p.half + 2.5 + (i % 2) * 2), g0 = terrain.surfaceAt(x, d, -Infinity), y = new THREE.Group();
        const look = POCKET_LOOK[p.look] ?? p.look; // v1.6 Star Fox's pockets wear the classic looks —
        if (POCKET_LOOK[p.look] && (i % 2 || side > 0)) continue; // sparsely (three pockets on a mega-stage: the draw-call budget)
        if (look === 'mushrooms') {
          const fb = new THREE.Group();
          const st = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.7, 4 + (i % 3), 7), lam(0xf2e6d0)); st.position.y = 2; fb.add(st);
          const cap = new THREE.Mesh(new THREE.SphereGeometry(2.6, 9, 5, 0, Math.PI * 2, 0, Math.PI / 2), lam(i % 2 ? 0xe8262c : 0xb04ad1)); cap.position.y = 4 + (i % 3); fb.add(cap);
          y.add(fb);
          const fly = new THREE.Mesh(new THREE.SphereGeometry(0.18, 5, 3), new THREE.MeshBasicMaterial({ color: 0xfff6a0 })); fly.position.set(-side * 2, 6, 3); y.add(fly);
          if (stage.id === 'plains') {
            const sc = 0.9 + (i % 3) * 0.16, ry = (i * 1.3 + side) % 6.28;
            loadGlb('assets/models/p1_mushroom.glb').then((glb) => {
              if (!glb || !y.parent) return;
              const m = glb.root.clone(true); m.scale.setScalar(sc); m.rotation.y = ry;
              fb.visible = false; y.add(m);
            }).catch(() => {});
          }
        }
        else if (look === 'garden') { const pl = new THREE.Mesh(new THREE.BoxGeometry(2.4, 1.2, 2.4), lam(0x8a5a35)); pl.position.y = 0.6; y.add(pl); const bush = new THREE.Mesh(new THREE.IcosahedronGeometry(1.4, 0), lam(0x3fae4a)); bush.position.y = 2; y.add(bush); }
        else if (look === 'aurora') { const ice = new THREE.Mesh(new THREE.OctahedronGeometry(1.6, 0), lam(0xbfe6ff, { emissive: 0x2a6a8a })); ice.position.y = 1.6; y.add(ice); if (side > 0) { const rib = new THREE.Mesh(new THREE.PlaneGeometry(2 * p.half + 8, 5), new THREE.MeshBasicMaterial({ color: i % 2 ? 0x6fffb0 : 0xb08aff, transparent: true, opacity: 0.35, side: THREE.DoubleSide, depthWrite: false })); rib.position.set(-side * (p.half + 3), 16, 0); rib.rotation.x = -0.4; y.add(rib); } }
        else if (look === 'oasis') { const tr = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.35, 6, 6), lam(0x9a7046)); tr.position.y = 3; y.add(tr); const fr = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 0), lam(0x3fae4a)); fr.scale.set(2.4, 0.6, 2.4); fr.position.y = 6.2; y.add(fr); }
        else if (look === 'coral') { const c = new THREE.Mesh(new THREE.IcosahedronGeometry(1.2, 0), lam([0xff7ab8, 0xff9a3c, 0xb04ad1][i % 3])); c.scale.set(1, 1.6, 1); c.position.y = 0.8; y.add(c); if (i % 3 === 0) { const stack = new THREE.Mesh(new THREE.BoxGeometry(3, 18, 3), lam(0x8a7a6a)); stack.position.set(side * 3, 9, 0); y.add(stack); } }
        else if (look === 'nebula') { const n = new THREE.Mesh(new THREE.IcosahedronGeometry(3 + (i % 3), 1), new THREE.MeshBasicMaterial({ color: i % 2 ? 0xb04ad1 : 0x19c3c3, transparent: true, opacity: 0.25, depthWrite: false })); n.position.y = 8; y.add(n); }
        else if (look === 'stormEye') { const c = new THREE.Mesh(new THREE.IcosahedronGeometry(4, 1), lam(0x4b5466, { emissive: 0x141821 })); c.position.y = 10 + (i % 3) * 3; y.add(c); }
        // v1.0 SECOND POCKETS
        else if (look === 'sunflowers') {
          const fb = new THREE.Group();
          const st = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.2, 5 + (i % 3), 6), lam(0x3f8a2a)); st.position.y = 2.6; fb.add(st);
          const fl = new THREE.Mesh(new THREE.CylinderGeometry(1.3, 1.3, 0.3, 12), lam(0xffc61a)); fl.rotation.x = Math.PI / 2; fl.position.y = 5.4 + (i % 3); fb.add(fl);
          const mid = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.6, 0.35, 10), lam(0x5a3a1a)); mid.rotation.x = Math.PI / 2; mid.position.set(0, 5.4 + (i % 3), 0.05); fb.add(mid);
          y.add(fb);
          if (stage.id === 'plains') {
            const sc = 0.92 + (i % 3) * 0.16, ry = -side * 0.42;
            loadGlb('assets/models/p1_sunflower.glb').then((glb) => {
              if (!glb || !y.parent) return;
              const m = glb.root.clone(true); m.scale.setScalar(sc); m.rotation.y = ry;
              fb.visible = false; y.add(m);
            }).catch(() => {});
          }
        }
        else if (look === 'goldMine') { const beam = new THREE.Mesh(new THREE.BoxGeometry(0.6, 7, 0.6), lam(0x7a5230)); beam.position.y = 3.5; y.add(beam); const top = new THREE.Mesh(new THREE.BoxGeometry(4, 0.6, 0.6), lam(0x7a5230)); top.position.set(-side * 2, 7, 0); y.add(top); if (i % 2) { const nug = new THREE.Mesh(new THREE.DodecahedronGeometry(0.7, 0), lam(0xffc61a, { emissive: 0x6a4a00 })); nug.position.set(-side * 1.5, 0.6, 1); y.add(nug); } const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.3, 6, 4), new THREE.MeshBasicMaterial({ color: 0xffd27a })); lamp.position.set(-side * 1.2, 6.4, 0); y.add(lamp); }
        else if (look === 'neon') { const sign = new THREE.Mesh(new THREE.BoxGeometry(0.3, 2.4, 4), new THREE.MeshBasicMaterial({ color: [0xff3fd0, 0x3fe0ff, 0xffe14d][i % 3] })); sign.position.y = 5 + (i % 2) * 3; y.add(sign); const wall = new THREE.Mesh(new THREE.BoxGeometry(2, 12, 6), lam(0x2a2f45)); wall.position.set(side * 1.6, 6, 0); y.add(wall); }
        else if (look === 'glacier') { const sp = new THREE.Mesh(new THREE.ConeGeometry(1.4, 7 + (i % 3) * 2, 5), lam(0xd8f6ff, { emissive: 0x1a4a6a })); sp.position.y = 3.5 + (i % 3); y.add(sp); }
        else if (look === 'temple') { const col = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 1, 8, 10), lam(0xe2b97a)); col.position.y = 4; y.add(col); const cap = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.8, 2.6), lam(0xc99a5a)); cap.position.y = 8.4; y.add(cap); }
        else if (look === 'shipwreck') { if (i % 3 === 0) { const hull = new THREE.Mesh(new THREE.BoxGeometry(3, 2.5, 9), lam(0x6b4423)); hull.rotation.z = side * 0.4; hull.position.y = 1; y.add(hull); const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.25, 9, 6), lam(0x8a5a35)); mast.rotation.z = side * 0.5; mast.position.y = 4.5; y.add(mast); } else { const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.6, 1.2, 8), lam(0x9a6b3a)); barrel.position.y = 0.6; y.add(barrel); } }
        else if (look === 'comet') { const ice = new THREE.Mesh(new THREE.IcosahedronGeometry(1.4 + (i % 2), 0), lam(0xcfe6ff, { emissive: 0x1a3a6a })); ice.position.y = 7 + (i % 3) * 2; y.add(ice); const tail = new THREE.Mesh(new THREE.ConeGeometry(0.9, 6, 6), new THREE.MeshBasicMaterial({ color: 0x9fd8ff, transparent: true, opacity: 0.35, depthWrite: false })); tail.rotation.x = -Math.PI / 2; tail.position.set(0, 7 + (i % 3) * 2, -3.5); y.add(tail); }
        else if (look === 'rainbow') { const arc = new THREE.Mesh(new THREE.TorusGeometry(3, 0.35, 6, 18, Math.PI), new THREE.MeshBasicMaterial({ color: [0xff4f4f, 0xffa23f, 0xffe14d, 0x5fe06a, 0x4fb0ff, 0xb06aff][i % 6] })); arc.position.y = 9; arc.rotation.y = Math.PI / 2; y.add(arc); const puff = new THREE.Mesh(new THREE.IcosahedronGeometry(2.4, 1), lam(0xffffff)); puff.position.y = 8; y.add(puff); }
        else if (look === 'lavaTube') { const r = new THREE.Mesh(new THREE.DodecahedronGeometry(1.6 + (i % 2), 0), lam(0x3a2a28)); r.position.y = 1.2; y.add(r); if (i % 2 === 0) { const glow = new THREE.Mesh(new THREE.SphereGeometry(0.5, 6, 4), new THREE.MeshBasicMaterial({ color: 0xff6a1a })); glow.position.set(-side * 1.4, 0.5, 0); y.add(glow); } }
        else if (look === 'magmaVault') { const crystal = new THREE.Mesh(new THREE.OctahedronGeometry(1.4, 0), new THREE.MeshBasicMaterial({ color: [0xff8a1a, 0xffc61a, 0xff4a1a][i % 3] })); crystal.scale.set(1, 2, 1); crystal.position.y = 2.6 + (i % 2); y.add(crystal); const base = new THREE.Mesh(new THREE.BoxGeometry(2.2, 1, 2.2), lam(0x2a2628)); base.position.y = 0.5; y.add(base); }
        else if (look === 'templeRuins') { const col = new THREE.Mesh(new THREE.BoxGeometry(1.6, 5 + (i % 3) * 2, 1.6), lam(0x9a9070)); col.position.y = 2.5 + (i % 3); y.add(col); const vine = new THREE.Mesh(new THREE.BoxGeometry(1.7, 1.2, 1.7), lam(0x3f9a3a)); vine.position.y = 5 + (i % 3) * 2; y.add(vine); }
        else if (look === 'parrotHollow') { const tr = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.6, 9, 6), lam(0x6b4423)); tr.position.y = 4.5; y.add(tr); const crown = new THREE.Mesh(new THREE.IcosahedronGeometry(2.4, 0), lam(0x2f8a3a)); crown.position.y = 9.5; y.add(crown); const bird = new THREE.Mesh(new THREE.SphereGeometry(0.5, 6, 4), lam([0xff3030, 0x2fa8ff, 0xffd23f][i % 3])); bird.position.set(-side * 1.2, 7, 0); y.add(bird); }
        else if (look === 'grotto') { const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(1.8, 0), lam(0x8a7a6a)); rock.position.y = 1.4; y.add(rock); if (i % 2 === 0) { const fall = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 10), new THREE.MeshBasicMaterial({ color: 0x9fe0ff, transparent: true, opacity: 0.7, side: THREE.DoubleSide })); fall.position.set(0, 6, 0); y.add(fall); } }
        else if (look === 'rainbowRoof') { const arc = new THREE.Mesh(new THREE.TorusGeometry(2.6, 0.3, 6, 18, Math.PI), new THREE.MeshBasicMaterial({ color: [0xff4f4f, 0xffa23f, 0xffe14d, 0x5fe06a, 0x4fb0ff, 0xb06aff][i % 6] })); arc.position.y = 8; arc.rotation.y = Math.PI / 2; y.add(arc); const puff = new THREE.Mesh(new THREE.IcosahedronGeometry(1.6, 1), lam(0xffffff)); puff.position.y = 1.2; y.add(puff); }
        else if (look === 'gridCore') { const c = new THREE.Mesh(new THREE.BoxGeometry(2.4, 6 + (i % 3) * 2, 2.4), lam(0x0a0a18)); c.position.y = 3 + (i % 3); y.add(c); const cap = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.3, 2.6), new THREE.MeshBasicMaterial({ color: 0x00e5ff, toneMapped: false })); cap.position.y = 6.2 + (i % 3) * 2; y.add(cap); }
        else if (look === 'prism') { const col = [0xff2bd6, 0x00e5ff, 0xffe14d][i % 3]; const pr = new THREE.Mesh(new THREE.OctahedronGeometry(1.6, 0), phong(col, { emissive: col, emissiveIntensity: 0.45, specular: 0xffffff, shininess: 100, transparent: true, opacity: 0.85 })); pr.scale.set(1, 2.4, 1); pr.position.y = 5 + (i % 2) * 3; y.add(pr); }
        else { const crystal = new THREE.Mesh(new THREE.OctahedronGeometry(1.2, 0), lam(0xffb070, { emissive: 0x6a3a10 })); crystal.position.y = 1.2; y.add(crystal); }
        y.position.set(x, g0, -d);
        keep(y);
      }
      if (p.look === 'garden') { const ft = new THREE.Mesh(new THREE.CylinderGeometry(2, 2.4, 1, 12), lam(0xdfe6ee)); ft.position.set(p.cx + p.half + 4, terrain.surfaceAt(p.cx, (p.start + p.end) / 2, -Infinity) + 0.5, -(p.start + p.end) / 2); keep(ft); }
      if (p.look === 'oasis') { const pond = new THREE.Mesh(new THREE.CircleGeometry(6, 18).rotateX(-Math.PI / 2), lam(0x2fa8e0)); pond.position.set(p.cx, terrain.surfaceAt(p.cx, (p.start + p.end) / 2, -Infinity) + 0.05, -(p.start + p.end) / 2); keep(pond); }
      // The BONUS STASH sign.
      const cv = document.createElement('canvas');
      cv.width = 256; cv.height = 64;
      const c2 = cv.getContext('2d');
      c2.fillStyle = '#ffc61a'; c2.fillRect(0, 0, 256, 64);
      c2.fillStyle = '#5b3b00'; c2.font = 'bold 34px system-ui, sans-serif'; c2.textAlign = 'center'; c2.textBaseline = 'middle';
      c2.fillText('BONUS STASH!', 128, 34);
      const tex = new THREE.CanvasTexture(cv);
      tex.colorSpace = THREE.SRGBColorSpace;
      const sign = new THREE.Mesh(new THREE.PlaneGeometry(6, 1.5), new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide }));
      sign.position.set(p.stash.x, p.stashBase + p.stash.y + 3.5, -p.stash.d);
      keep(sign);
    }

    // ARCHWAYS: two legs + a lintel.
    for (const a of terrain.archways ?? []) {
      const mat = rockMat;
      for (const side of [-1, 1]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(a.leg, a.h + a.thick + 6, a.depth), mat);
        leg.position.set(a.cx + side * (a.w / 2 + a.leg / 2), a.base + (a.h + a.thick) / 2 - 3, -a.d);
        keep(leg);
      }
      const lintel = new THREE.Mesh(new THREE.BoxGeometry(a.w + a.leg * 2, a.thick, a.depth), mat);
      lintel.position.set(a.cx, a.base + a.h + a.thick / 2, -a.d);
      keep(lintel);
    }
    // Decor: the City construction crane (looks only, off the lane).
    for (const dc of stage.decor ?? []) if (dc.kind === 'crane') {
      const g0 = terrain.surfaceAt(dc.x, dc.d, -Infinity), y = new THREE.Group(), steel = lam(0xffb020);
      const mast = new THREE.Mesh(new THREE.BoxGeometry(1.2, 30, 1.2), steel); mast.position.set(0, 15, 0); y.add(mast);
      const jib = new THREE.Mesh(new THREE.BoxGeometry(18, 0.8, 0.8), steel); jib.position.set(6, 29.5, 0); y.add(jib);
      const hook = new THREE.Mesh(new THREE.BoxGeometry(0.1, 8, 0.1), lam(0x333344)); hook.position.set(12, 25.5, 0); y.add(hook);
      y.position.set(dc.x, g0, -dc.d);
      keep(y);
    }

    // Floating asteroids.
    for (let i = 0; i < 96; i++) asteroidMesh.setMatrixAt(i, ZERO);
    terrain.asteroids.slice(0, 96).forEach((a, i) => {
      const g = terrain.surfaceAt(a.x, a.d, -Infinity);
      setInst(asteroidMesh, i, a.x, g + a.y, a.d, a.r * 1.1, a.r * 0.9, a.r, i * 1.7, i * 0.9);
    });
    asteroidMesh.instanceMatrix.needsUpdate = true;

    // Rings.
    for (let i = 0; i < 32; i++) ringMesh.setMatrixAt(i, ZERO);
    for (let i = 0; i < 32; i++) ringGlow.setMatrixAt(i, ZERO);
    terrain.rings.slice(0, 32).forEach((r, i) => { setInst(ringMesh, i, r.x, r.y, r.d, r.r, r.r, r.r); setInst(ringGlow, i, r.x, r.y, r.d, r.r, r.r, r.r); });
    ringMesh.instanceMatrix.needsUpdate = true;
    ringGlow.instanceMatrix.needsUpdate = true;

    // Updrafts: a shimmering column each (rings rise inside, animated per frame).
    for (const u of stage.updrafts) {
      const g = terrain.surfaceAt(u.x, u.d, -Infinity);
      const col = new THREE.Mesh(new THREE.CylinderGeometry(u.r, u.r, 60, 16, 1, true),
        new THREE.MeshBasicMaterial({ color: theme.lava ? 0xffb070 : 0xfff1d0, transparent: true, opacity: 0.14, side: THREE.DoubleSide, depthWrite: false }));
      col.position.set(u.x, g + 30, -u.d);
      if (theme.lava) { // v1.3 Volcano: a LAVA THERMAL's glowing vent crack on the ground
        const vent = new THREE.Mesh(new THREE.CircleGeometry(u.r * 0.55, 7).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: theme.lava.vent }));
        vent.position.set(u.x, g + 0.15, -u.d);
        keep(vent);
      }
      updraftCols.push({ u, base: g });
      keep(col);
    }

    // Dust devils: spinning tan cones.
    for (const v of stage.devils) {
      const g = terrain.surfaceAt(v.x, v.d, -Infinity);
      const cone = new THREE.Mesh(new THREE.CylinderGeometry(v.r, v.r * 0.25, 26, 10, 3, true),
        new THREE.MeshBasicMaterial({ color: 0xd8b07a, transparent: true, opacity: 0.35, side: THREE.DoubleSide, depthWrite: false }));
      cone.position.set(v.x, g + 13, -v.d);
      devilCones.push(cone);
      keep(cone);
    }

    // Windsocks at the start of each wind band.
    const sockMat = lam(0xff7a1a);
    for (const b of [...stage.tailwinds, ...stage.gusts]) {
      const x = (b.x0 + b.x1) / 2, g = terrain.surfaceAt(x, b.d0, -Infinity);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 6, 5), lam(0xffffff));
      pole.position.set(x, g + 3, -b.d0);
      const sock = new THREE.Mesh(new THREE.ConeGeometry(0.6, 2.4, 8, 1, true), sockMat);
      const fwd = b.push !== undefined && stage.tailwinds.includes(b);
      sock.rotation.set(fwd ? -Math.PI / 2 : 0, 0, fwd ? 0 : (b.push > 0 ? -Math.PI / 2 : Math.PI / 2));
      sock.position.set(x + (fwd ? 0 : Math.sign(b.push) * 1.2), g + 5.6, -b.d0 - (fwd ? 1.2 : 0));
      keep(pole); keep(sock);
    }

    // City: window lights on the building faces that look at the corridor, + the helipad.
    if (theme.windows && terrain.blocks.length) {
      const wins = [];
      for (const b of terrain.blocks) {
        if (b.h < 6) continue;
        const face = b.x0 > 0 ? b.x0 - 0.05 : b.x1 + 0.05;
        for (let y = 3; y < b.h - 1; y += 3) for (let d = b.d0 + 2; d < b.d1 - 1; d += 4) if ((d * 7 + y * 3) % 5 < 3) wins.push([face, y, d]);
      }
      const winMesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1.2, 1.4).rotateY(Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffe08a }), Math.max(1, wins.length));
      winMesh.frustumCulled = false;
      wins.forEach(([x, y, d], i) => setInst(winMesh, i, x, y, d, 1, 1, 1));
      keep(winMesh);
      for (const b of terrain.blocks.filter((q) => q.helipad)) {
        const c = document.createElement('canvas');
        c.width = c.height = 128;
        const g2 = c.getContext('2d');
        g2.fillStyle = '#3b3f48'; g2.fillRect(0, 0, 128, 128);
        g2.strokeStyle = '#ffd23f'; g2.lineWidth = 8; g2.beginPath(); g2.arc(64, 64, 52, 0, Math.PI * 2); g2.stroke();
        g2.fillStyle = '#ffffff'; g2.font = 'bold 80px system-ui, sans-serif'; g2.textAlign = 'center'; g2.textBaseline = 'middle'; g2.fillText('H', 64, 68);
        const tex = new THREE.CanvasTexture(c);
        tex.colorSpace = THREE.SRGBColorSpace;
        const pad = new THREE.Mesh(new THREE.CircleGeometry(5, 20).rotateX(-Math.PI / 2), lam(0xffffff, { map: tex }));
        pad.position.set((b.x0 + b.x1) / 2, b.h + 0.06, -(b.d0 + b.d1) / 2);
        keep(pad);
      }
    }
    // v1.3 JUNGLE: soft mist bands drifting low across the corridor.
    if (theme.jungle) for (const d of [150, 900, 1620]) {
      const mist = new THREE.Mesh(new THREE.PlaneGeometry(110, 26).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: theme.jungle.mist, transparent: true, opacity: 0.22, depthWrite: false }));
      mist.position.set(0, terrain.surfaceAt(0, d, -Infinity) + 6, -d);
      keep(mist);
    }
    // v1.2 NEON VOID: every lap feature drawn as dark faces + neon edges (the theme's colours).
    if (theme.neon) for (const o of stageMeshes) neonify(o, theme.neon);
  }

  function showLap(lap) {
    lapShown = lap;
    lapGroup.position.set(0, 0, -lap * terrain.cycle);
  }

  // ---------- small scenery ---------- (placement lives in scenery.js, shared with the colliders)

  // ---------- v1.5 a mega-stage's ARCS (theme.arcs): the ground palette of each 1,000 m zone (its arc's,
  // shifted by the zone's tint, blended over ±250 m at the arc edges) and the sky / light blend ----------
  const _ag = { low: [0, 0, 0], grass: [0, 0, 0], high: [0, 0, 0], water: null, lava: null, river: null };
  const _arcK = { a: null, b: null, k: 0, i: 0 };
  function arcPair(d) {
    const A = theme.arcs, L = A[0].to - A[0].from, i = Math.max(0, Math.min(A.length - 1, Math.floor(d / L))), into = d - i * L;
    _arcK.a = A[i]; _arcK.b = A[i]; _arcK.k = 0; _arcK.i = i;
    const BL = theme.blend ?? 250; // v1.6: Star Fox's transition zones (±300 m)
    if (into < BL && i > 0) { _arcK.b = A[i - 1]; _arcK.k = 0.5 - into / (2 * BL); }
    else if (L - into < BL && i < A.length - 1) { _arcK.b = A[i + 1]; _arcK.k = 0.5 - (L - into) / (2 * BL); }
    return _arcK;
  }
  const PAL_KEYS = ['low', 'grass', 'high'], _tint = [0, 0];
  function arcGround(d) {
    const { a, b, k } = arcPair(d);
    theme.zoneTint(Math.floor(d / 1000), _tint);
    const br = _tint[0], warm = _tint[1];
    for (const key of PAL_KEYS) {
      const ca = a.pal[key], cb = b.pal[key], o = _ag[key];
      for (let j = 0; j < 3; j++) o[j] = (ca[j] + (cb[j] - ca[j]) * k) * br + (j === 0 ? warm : j === 2 ? -warm : 0);
    }
    const near = k < 0.5 ? a : b;
    _ag.lava = near.lava ?? null; _ag.river = near.lava || near.cloudSea ? null : near.water ?? null;
    return _ag;
  }

  const _rc = new THREE.Color(), _ac = new THREE.Color();
  const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
  function groundColor(h, slope, x, d) {
    if (theme.neon) { _c.setHex(theme.neon.face); return; } // v1.2: black ground (the grid is the light)
    if (theme.lava && h < -1) { _c.setRGB(...theme.lava.glow).convertSRGBToLinear(); return; } // v1.3 Volcano: lava rivers + pools glow
    if (theme.jungle && h < -1) { _c.setRGB(...theme.jungle.river).convertSRGBToLinear(); return; } // v1.3 Jungle: the winding river
    const G = theme.arcs ? arcGround(d) : theme.ground;
    if (G.lava && h < -1) { _c.setRGB(...G.lava).convertSRGBToLinear(); return; }   // v1.5 the Firelands' lava rivers glow
    if (G.river && h < -1) { _c.setRGB(...G.river).convertSRGBToLinear(); return; } // v1.5 a frozen / running river
    const n1 = Math.sin(x * 0.055 + d * 0.043) * 0.5 + Math.cos(x * 0.13 - d * 0.097) * 0.35 + Math.sin(x * 0.29 + d * 0.23) * 0.15;
    const shade = 0.5 + 0.5 * Math.sin(x * 0.37 + d * 0.23) * Math.cos(d * 0.11);
    if (G.water && terrain.surfaceKind(x, d) === 'water') {
      const shimmer = 0.5 + 0.5 * Math.sin(x * 0.22 + d * 0.19) * Math.cos(d * 0.08 - x * 0.07);
      _c.setRGB(clamp01(G.water[0] + 0.05 * shimmer), clamp01(G.water[1] + 0.07 * shimmer), clamp01(G.water[2] + 0.04 * shade)).convertSRGBToLinear();
      return;
    }
    let r, g, b;
    if (theme.windows && h > 3) {
      r = G.high[0]; g = G.high[1]; b = G.high[2];
    } else if (G.water && h < 1.65) {
      // Shore foam band right at water's edge → wet sand → warm beach → grass
      if (h < 0.32) {
        const fk = 1 - clamp01(h / 0.32);
        r = G.low[0] + (0.96 - G.low[0]) * fk * 0.88;
        g = G.low[1] + (0.99 - G.low[1]) * fk * 0.88;
        b = G.low[2] + (1.0 - G.low[2]) * fk * 0.88;
      } else if (h < 1.15) {
        r = G.low[0]; g = G.low[1]; b = G.low[2];
      } else {
        const bk = clamp01((h - 1.15) / 0.5);
        r = G.low[0] + (G.grass[0] - G.low[0]) * bk;
        g = G.low[1] + (G.grass[1] - G.low[1]) * bk;
        b = G.low[2] + (G.grass[2] - G.low[2]) * bk;
      }
    } else {
      // Smooth noise-broken height banding (no flat two-tone stripes).
      const hn = h + n1 * 3.8;
      if (hn < -0.5) {
        const lk = clamp01((-0.5 - hn) / 3.5);
        r = G.grass[0] + (G.low[0] - G.grass[0]) * lk;
        g = G.grass[1] + (G.low[1] - G.grass[1]) * lk;
        b = G.grass[2] + (G.low[2] - G.grass[2]) * lk;
      } else if (hn > 11) {
        const hk = clamp01((hn - 11) / 8);
        r = G.grass[0] + (G.high[0] - G.grass[0]) * hk;
        g = G.grass[1] + (G.high[1] - G.grass[1]) * hk;
        b = G.grass[2] + (G.high[2] - G.grass[2]) * hk;
      } else {
        r = G.grass[0]; g = G.grass[1]; b = G.grass[2];
      }
      // Patchwork countryside fields on green worlds (outer gentle slopes).
      const isGreen = !theme.windows && !theme.space && !theme.lava && !G.lava && G.grass[1] > G.grass[0] * 1.12 && G.grass[1] > G.grass[2] * 1.15;
      if (isGreen && Math.abs(x) > 15 && slope < 0.34 && h > -0.4 && h < 13) {
        const fx = Math.floor((x + 600) / 34), fd = Math.floor((d + 600) / 46);
        const cell = ((Math.sin(fx * 12.9898 + fd * 78.233) * 43758.5453) % 1 + 1) % 1;
        const edgeX = Math.min(1, Math.min((x + 600) % 34, 34 - ((x + 600) % 34)) / 4);
        const edgeD = Math.min(1, Math.min((d + 600) % 46, 46 - ((d + 600) % 46)) / 5);
        const pw = Math.min(1, (Math.abs(x) - 15) / 14) * edgeX * edgeD * (1 - slope / 0.34);
        if (cell < 0.28) { r += 0.13 * pw; g += 0.07 * pw; b -= 0.05 * pw; }       // sunlit wheat / meadow
        else if (cell < 0.58) { r -= 0.05 * pw; g += 0.05 * pw; b -= 0.02 * pw; }  // lush clover
        else if (cell < 0.8) { r += 0.04 * pw; g -= 0.04 * pw; b -= 0.03 * pw; }   // warm pasture
      }
    }
    // Lava / river rim tint right above the channel floor.
    if ((theme.lava || G.lava) && h >= -1 && h < 0.6) {
      const ek = 1 - (h + 1) / 1.6;
      r += 0.26 * ek; g += 0.07 * ek;
    }
    // Broad organic modulation + valley depth + fine grain, converted from sRGB palette → linear for ACES.
    const valley = h < 0 ? Math.max(-0.08, h * 0.015) : Math.min(0.06, h * 0.003);
    const grain = (((Math.sin(x * 12.9898 + d * 78.233) * 43758.5453) % 1) + 1) % 1 * 0.032 - 0.016;
    const mod = 0.055 * shade + 0.035 * n1 + valley + grain;
    _c.setRGB(clamp01(r + mod), clamp01(g + mod), clamp01(b + mod * 0.75)).convertSRGBToLinear();
    // Slope-based rock on steep faces (blended in linear space with subtle horizontal strata).
    if (!theme.windows && slope > 0.36) {
      const sk = clamp01((slope - 0.36) / 0.52) * 0.78;
      const strata = 0.88 + 0.16 * Math.sin(h * 0.85 + n1 * 1.8);
      _c.r += (_rc.r * strata - _c.r) * sk;
      _c.g += (_rc.g * strata - _c.g) * sk;
      _c.b += (_rc.b * strata - _c.b) * sk;
    }
  }

  // v1.2 NEON VOID: a glowing grid on the ground — lines along the chunk's own vertices (every 8 m),
  // made the first time a neon world shows the chunk and rewritten in place on recycle.
  const GRID_COLS = xs.map((x, c) => (Math.abs(x) > 40 || x % 8 === 0 ? c : -1)).filter((c) => c >= 0);
  const GRID_ROWS = Array.from({ length: ZS }, (_, r) => r).filter((r) => r % 2 === 0);
  function writeGrid(ch) {
    const n = (GRID_COLS.length * (ZS - 1) + GRID_ROWS.length * (xs.length - 1)) * 2;
    if (!ch.grid) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
      ch.grid = new THREE.LineSegments(geo, edgeMat(theme.neon.grid));
      ch.grid.frustumCulled = false;
      scene.add(ch.grid);
    }
    ch.grid.material = edgeMat(theme.neon.grid);
    const src = ch.mesh.geometry.attributes.position, dst = ch.grid.geometry.attributes.position;
    let i = 0;
    const put = (v) => { dst.setXYZ(i++, src.getX(v), src.getY(v) + 0.06, src.getZ(v)); };
    for (const c of GRID_COLS) for (let r = 0; r < ZS - 1; r++) { put(r * xs.length + c); put((r + 1) * xs.length + c); }
    for (const r of GRID_ROWS) for (let c = 0; c < xs.length - 1; c++) { put(r * xs.length + c); put(r * xs.length + c + 1); }
    dst.needsUpdate = true;
  }

  // v2.6 Theme accent props map (decorative off-corridor instanced props).
  const ACCENT_LOOK = {
    plains: { a: 'shrub', b: 'flower', ca: 0x4cb848, cb: 0xffffff, on: true },
    canyon: { a: 'spire', b: 'shrub', ca: 0xc2683a, cb: 0x7c8a48, on: true },
    city: { a: 'lamp', b: 'shrub', ca: 0xffffff, cb: 0x4ca64a, on: true },
    snow: { a: 'crystal', b: 'cairn', ca: 0xbfeaff, cb: 0xdce8f4, on: true },
    desert: { a: 'spire', b: 'cairn', ca: 0xd29c56, cb: 0xc8a468, on: true },
    ocean: { a: 'buoy', b: 'shrub', ca: 0xffffff, cb: 0x3eb04a, on: true, waterA: true },
    space: { a: 'crystal', b: 'cairn', ca: 0x98b4ff, cb: 0x8a8f9a, on: true },
    volcano: { a: 'crystal', b: 'spire', ca: 0xff7a2a, cb: 0x4a3836, on: true },
    jungle: { a: 'shrub', b: 'torii', ca: 0x30983a, cb: 0xffffff, on: true },
    skyislands: { a: 'crystal', b: 'torii', ca: 0x98e6ff, cb: 0xffffff, on: false },
    jetstream: { a: 'shrub', b: 'flower', ca: 0xffffff, cb: 0xffffff, on: false },
    neonvoid: { a: 'shrub', b: 'flower', ca: 0xffffff, cb: 0xffffff, on: false },
    // Mega-stage arcs
    snowfields: { a: 'crystal', b: 'cairn', ca: 0xc6ecff, cb: 0xd8e4f0, on: true },
    deepforest: { a: 'shrub', b: 'flower', ca: 0x308e38, cb: 0xeef8d8, on: true },
    warplains: { a: 'cairn', b: 'shrub', ca: 0xa89a86, cb: 0x629842, on: true },
    firelands: { a: 'crystal', b: 'spire', ca: 0xff6e24, cb: 0x443230, on: true },
    skycastles: { a: 'crystal', b: 'torii', ca: 0xffe498, cb: 0xffffff, on: false },
    greenworld: { a: 'shrub', b: 'flower', ca: 0x48b448, cb: 0xffffff, on: true },
    asteroids: { a: 'crystal', b: 'cairn', ca: 0x98b4ff, cb: 0x7a7686, on: false },
    oceanworld: { a: 'buoy', b: 'shrub', ca: 0xffffff, cb: 0x3eb05a, on: true, waterA: true },
    fleet: { a: 'crystal', b: 'cairn', ca: 0xd8a8ff, cb: 0x6a6a7a, on: false },
    desertworld: { a: 'spire', b: 'cairn', ca: 0xc89a5a, cb: 0xb89058, on: true },
    solarworld: { a: 'crystal', b: 'spire', ca: 0xffa838, cb: 0x5a2818, on: true },
    bossworld: { a: 'crystal', b: 'spire', ca: 0xff5a4a, cb: 0x5a2a28, on: true },
    twinsuns: { a: 'spire', b: 'cairn', ca: 0xc8965c, cb: 0xb48a5a, on: true },
    orbital: { a: 'crystal', b: 'cairn', ca: 0xa8c4ff, cb: 0x727684, on: false },
    iceworld: { a: 'crystal', b: 'cairn', ca: 0xc8ebff, cb: 0xd4e2f0, on: true },
    cloudworld: { a: 'shrub', b: 'flower', ca: 0xffffff, cb: 0xffffff, on: false },
    forestmoon: { a: 'shrub', b: 'torii', ca: 0x388432, cb: 0xffffff, on: true },
    greatfleet: { a: 'crystal', b: 'cairn', ca: 0xffb8d8, cb: 0x6a6a7a, on: false },
    greatstation: { a: 'cairn', b: 'crystal', ca: 0x7e8490, cb: 0x98c4ff, on: false },
  };
  function applyAccents(id) {
    const cfg = ACCENT_LOOK[id] ?? ACCENT_LOOK.plains;
    accentCfg = cfg;
    accentA.geometry = PROP_GEO[cfg.a];
    accentB.geometry = PROP_GEO[cfg.b];
    accentMatA.color.setHex(cfg.ca);
    accentMatB.color.setHex(cfg.cb);
    accentA.visible = accentB.visible = cfg.on && !theme.neon;
  }

  function buildChunk(ch, k) {
    ch.index = k;
    const d0 = k * L;
    const pos = ch.mesh.geometry.attributes.position;
    const col = ch.mesh.geometry.attributes.color;
    const cols = xs.length;
    const arc = sceneryArc(theme, d0);
    _rc.setHex(arc ? arc.rock : theme.rock);
    // Pass 1: sample heights into position buffer.
    let i = 0;
    for (let r = 0; r < ZS; r++) {
      const d = d0 + (r / (ZS - 1)) * L;
      for (let c = 0; c < cols; c++) {
        pos.setXYZ(i++, xs[c], terrain.surfaceAt(xs[c], d, -Infinity), -d);
      }
    }
    // Pass 2: compute local slope from adjacent vertices (zero extra terrain queries) & paint rich vertex colours.
    const dz = L / (ZS - 1);
    i = 0;
    for (let r = 0; r < ZS; r++) {
      const d = d0 + r * dz;
      const r0 = r > 0 ? r - 1 : r, r1 = r < ZS - 1 ? r + 1 : r;
      const spanZ = Math.max(1, (r1 - r0) * dz);
      for (let c = 0; c < cols; c++) {
        const h = pos.getY(i);
        const c0 = c > 0 ? c - 1 : c, c1 = c < cols - 1 ? c + 1 : c;
        const dhdx = (pos.getY(r * cols + c1) - pos.getY(r * cols + c0)) / Math.max(1, xs[c1] - xs[c0]);
        const dhdz = (pos.getY(r1 * cols + c) - pos.getY(r0 * cols + c)) / spanZ;
        const slope = Math.hypot(dhdx, dhdz);
        groundColor(h, slope, xs[c], d);
        col.setXYZ(i, _c.r, _c.g, _c.b);
        i++;
      }
    }
    pos.needsUpdate = true;
    col.needsUpdate = true;
    if (theme.neon) writeGrid(ch);

    const sc = fillSceneryChunk(stage, terrain, k, ch.scenery);
    const vr = rng(k * 9973 + 53); // visual-only variation & accent prop RNG (never touches collider RNG!)
    const scKind = arc ? arc.scenery.kind : theme.scenery;
    for (let t = 0; t < TP; t++) {
      const idx = ch.slot * TP + t;
      const o = sc.trees[t];
      const { x, d, h, s, spin } = o;
      const tint = 0.86 + vr() * 0.28, warm = (vr() - 0.5) * 0.1;
      if (o.kind === 'none') { trunks.setMatrixAt(idx, ZERO); cones.setMatrixAt(idx, ZERO); balls.setMatrixAt(idx, ZERO); continue; }
      trunks.setColorAt(idx, _ac.setRGB(tint, tint * 0.96, tint * 0.92));
      if (o.kind === 'cactus') {
        setInst(trunks, idx, x, h, d, 1.4 * s, 4 * s, 1.4 * s);
        setInst(balls, idx, x, h + 4 * s, d, 0.45 * s, 0.45 * s, 0.45 * s);
        balls.setColorAt(idx, _ac.setRGB(tint + warm, tint, tint - warm * 0.5));
        cones.setMatrixAt(idx, ZERO);
        continue;
      }
      if (o.kind === 'palm') {
        setInst(trunks, idx, x, h, d, 0.7 * s, 5 * s, 0.7 * s, 0, 0.12);
        setInst(balls, idx, x, h + 5 * s, d, 2.2 * s, 0.6 * s, 2.2 * s, spin);
        balls.setColorAt(idx, _ac.setRGB(tint + warm, tint, tint - warm * 0.4));
        cones.setMatrixAt(idx, ZERO);
        continue;
      }
      setInst(trunks, idx, x, h, d, s, o.trunkH, s);
      if (o.kind === 'cone') {
        setInst(cones, idx, x, h + o.trunkH, d, 1.5 * s, 3.4 * s, 1.5 * s, spin);
        const snowTip = scKind === 'snowpine' ? 0.16 : 0;
        cones.setColorAt(idx, _ac.setRGB(clamp01(tint + warm + snowTip), clamp01(tint + snowTip), clamp01(tint + snowTip * 1.4)));
        balls.setMatrixAt(idx, ZERO);
      } else {
        setInst(balls, idx, x, h + o.trunkH + 1.2 * s, d, (o.street ? 1.1 : 1.5) * s, 1.4 * s, (o.street ? 1.1 : 1.5) * s, spin);
        balls.setColorAt(idx, _ac.setRGB(clamp01(tint + warm * 1.2), clamp01(tint + 0.04), clamp01(tint - warm * 0.6)));
        cones.setMatrixAt(idx, ZERO);
      }
    }
    for (let t = 0; t < RP; t++) {
      const idx = ch.slot * RP + t;
      const o = sc.rocks[t];
      const tint = 0.84 + vr() * 0.3;
      if (!o.on) { rocks.setMatrixAt(idx, ZERO); continue; }
      setInst(rocks, idx, o.x, o.h, o.d, o.s * 1.3, o.s, o.s, o.ry);
      rocks.setColorAt(idx, _ac.setRGB(tint, tint * 0.98, tint * 0.96));
    }
    // Off-corridor decorative accent props (strictly |x| > 28, zero collision impact).
    const aCount = accentCfg.on && !theme.neon ? AP : 0;
    for (let t = 0; t < AP; t++) {
      const idx = ch.slot * AP + t;
      if (t >= aCount) { accentA.setMatrixAt(idx, ZERO); continue; }
      const d = d0 + vr() * L;
      const side = vr() < 0.5 ? -1 : 1;
      let x = side * (30 + vr() * (HALF - 42));
      x = sceneryX(stage, terrain, x, d);
      const isW = terrain.surfaceKind(x, d) === 'water';
      if (Math.abs(x) < 28 || Math.abs(x) > HALF - 8 || (accentCfg.waterA ? !isW : isW)) { accentA.setMatrixAt(idx, ZERO); continue; }
      const h = terrain.surfaceAt(x, d, Infinity);
      const s = 0.85 + vr() * 1.05, ry = vr() * Math.PI * 2, tint = 0.86 + vr() * 0.26;
      setInst(accentA, idx, x, accentCfg.waterA ? 0.02 : h - 0.1, d, s, s, s, ry);
      accentA.setColorAt(idx, _ac.setRGB(tint, tint, tint));
    }
    const BP = AP / 2;
    for (let t = 0; t < BP; t++) {
      const idx = ch.slot * BP + t;
      if (!aCount) { accentB.setMatrixAt(idx, ZERO); continue; }
      const d = d0 + vr() * L;
      const side = vr() < 0.5 ? -1 : 1;
      let x = side * (34 + vr() * (HALF - 46));
      x = sceneryX(stage, terrain, x, d);
      if (Math.abs(x) < 30 || Math.abs(x) > HALF - 10 || terrain.surfaceKind(x, d) === 'water') { accentB.setMatrixAt(idx, ZERO); continue; }
      const h = terrain.surfaceAt(x, d, Infinity);
      const isTorii = accentCfg.b === 'torii';
      if (isTorii && t > 0) { accentB.setMatrixAt(idx, ZERO); continue; } // occasional scenic shrine arch
      const s = isTorii ? 1.5 + vr() * 0.5 : 0.9 + vr() * 0.9, ry = vr() * Math.PI * 2, tint = 0.88 + vr() * 0.24;
      setInst(accentB, idx, x, h - 0.08, d, s, s, s, ry);
      accentB.setColorAt(idx, _ac.setRGB(tint, tint, tint));
    }
    sc.clouds.forEach((c, ci) => {
      const isSp = !!theme.space;
      for (let p = 0; p < 3; p++) {
        const sx = isSp ? c.s * (p === 1 ? 1.3 : 1) : c.s * (p === 1 ? 1.45 : 1.05);
        const sy = isSp ? c.s * 0.8 : c.s * (p === 1 ? 0.92 : 0.72);
        setInst(clouds, ch.slot * CP + ci * 3 + p, c.x + (p - 1) * c.s * 1.45, c.y + (p === 1 ? c.s * 0.35 : -c.s * 0.1), c.d + (p - 1) * c.s * 0.4, sx, sy, c.s * 1.05, p * 1.9 + ci);
      }
    });
    for (const m of [trunks, cones, balls, rocks, accentA, accentB]) {
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
    clouds.instanceMatrix.needsUpdate = true;
  }

  // ---------- coins for this flight ----------
  const segs = new Map();   // segment k → coin array
  let picker = null, coinRand = null;
  const lapsDone = new Set();
  const active = [];        // coins in the visible window (rebuilt when the window moves)
  let windowFirst = null;

  function ensureSegment(k) {
    if (segs.has(k)) return;
    segs.set(k, patternCoins(stage, terrain, k, picker.pick(k), coinRand).map((c) => ({ ...c, alive: true })));
  }
  function ensureLap(lap) {
    if (lapsDone.has(lap)) return;
    lapsDone.add(lap);
    for (const c of featureCoins(stage, terrain, lap)) {
      const k = Math.floor(c.d / L);
      ensureSegment(k);
      segs.get(k).push({ ...c, alive: true });
    }
  }

  // Distance flags (two pooled flags, one pole each side of the corridor).
  const flags = [];
  const poleMat = lam(0xffffff);
  for (let i = 0; i < 2; i++) {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 128;
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const clothMat = lam(0xffffff, { map: tex, side: THREE.DoubleSide, emissive: 0x262626 });
    const group = new THREE.Group();
    for (const side of [-1, 1]) {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 12, 6), poleMat);
      pole.position.set(side * WORLD.flagX, 6, 0);
      group.add(pole);
      const cloth = new THREE.Mesh(new THREE.PlaneGeometry(8, 4), clothMat);
      cloth.position.set(side * (WORLD.flagX - 4.2), 10, 0);
      group.add(cloth);
    }
    group.visible = false;
    scene.add(group);
    flags.push({ group, canvas, tex, n: -1 });
  }
  function drawFlag(f, meters) {
    const g = f.canvas.getContext('2d');
    g.fillStyle = '#ff5d5d';
    g.fillRect(0, 0, 256, 128);
    g.fillStyle = '#fff';
    g.fillRect(8, 8, 240, 112);
    g.fillStyle = '#ff5d5d';
    g.font = 'bold 64px system-ui, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(`${meters} m`, 128, 68);
    f.tex.needsUpdate = true;
  }

  // ---------- launch site: pad (grows with the RAMP level), slingshot, bands ----------
  const wood = lam(0xb07a45);
  const darkWood = lam(0x7d5230);
  const launch = new THREE.Group();
  const deck = new THREE.Mesh(new THREE.BoxGeometry(DECK.halfWidth * 2, 0.3, 1), wood);
  launch.add(deck);
  const posts = [];
  for (const px of [-1, 1]) for (const f of [0.05, 0.5, 0.95]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.35, 1, 0.35), darkWood);
    post.userData = { px, f };
    launch.add(post);
    posts.push(post);
  }
  const rails = [-1, 1].map((side) => {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.4, 1), phong(0xffc61a, { specular: 0xfff6c0, shininess: 80 }));
    rail.userData.side = side;
    launch.add(rail);
    return rail;
  });
  const forkD = DECK.end - 0.2;
  const arms = [];
  const knobs = [];
  const knobMat = phong(0xff5d5d, { specular: 0xffffff, shininess: 75 });
  for (const side of [-1, 1]) {
    const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.16, 2.0, 6), darkWood);
    arm.rotation.z = -side * 0.2;
    arm.userData.side = side;
    launch.add(arm);
    arms.push(arm);
    const knob = new THREE.Mesh(new THREE.SphereGeometry(0.2, 6, 4), knobMat);
    knob.userData.side = side;
    launch.add(knob);
    knobs.push(knob);
  }
  scene.add(launch);

  const tips = [new THREE.Vector3(), new THREE.Vector3()];
  const anchors = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const bandMat = lam(0xd9b77a);
  const bandGeo = new THREE.CylinderGeometry(0.07, 0.07, 1, 5).translate(0, 0.5, 0);
  const attachOffsets = [0, 0, -0.12, -0.12];
  const bands = anchors.map(() => {
    const b = new THREE.Mesh(bandGeo, bandMat);
    scene.add(b);
    return b;
  });
  let bandThickness = 1;
  const pouch = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.2, 0.15), lam(0x6b3b1f));
  scene.add(pouch);
  const restPoint = new THREE.Vector3();

  // Rebuild the pad for a ramp level (on purchase / new flight, never per frame).
  function setRamp(rampLv, extra) {
    const top = LAUNCH.deckHeight + rampLv.height;
    const start = DECK.start - extra;
    const len = DECK.end - start;
    deck.scale.z = len;
    deck.position.set(0, top - 0.15, -(start + len / 2));
    for (const p of posts) {
      p.scale.y = top + 4; // reaches down into the sea on the Ocean stage too
      p.position.set(p.userData.px * (DECK.halfWidth - 0.3), (top - 4) / 2, -(start + 0.5 + p.userData.f * (len - 1)));
    }
    for (const r of rails) {
      r.visible = rampLv.rails;
      r.scale.z = len;
      r.position.set(r.userData.side * (DECK.halfWidth - 0.1), top + 0.2, -(start + len / 2));
    }
    for (const a of arms) a.position.set(a.userData.side * 1.65, top + 0.95, -forkD);
    knobs.forEach((k, i) => {
      tips[i].set(k.userData.side * 1.85, top + 1.95, -forkD);
      k.position.copy(tips[i]);
    });
    for (let i = 0; i < 4; i++) {
      anchors[i].copy(tips[i % 2]);
      if (i >= 2) anchors[i].y -= 0.32;
    }
    restPoint.set(0, top + 1.1, -forkD);
  }

  // Band look = strength (colour ladder lives in config BAND).
  function setBandLook(look) {
    bandMat.color.setHex(look.color);
    bandThickness = look.thickness;
    bands[2].visible = bands[3].visible = look.doubleBands;
    for (const a of arms) a.scale.set(look.frameScale, 1, look.frameScale);
    for (const k of knobs) k.scale.setScalar(look.frameScale);
    knobMat.color.setHex(look.level >= 10 ? 0xffffff : look.level >= 6 ? look.color : look.level >= 5 ? 0xffc61a : 0xff5d5d);
    bandRainbow = !!look.rainbow; // v1.0 Lv10: the bands shimmer through the rainbow
  }
  let bandRainbow = false;
  const _bandHsl = new THREE.Color();

  const _dir = new THREE.Vector3();
  const _end = new THREE.Vector3();
  const UP = new THREE.Vector3(0, 1, 0);
  // Stretch the bands from the fork tips to `p` (a world point).
  function setBands(p) {
    if (bandRainbow) bandMat.color.copy(_bandHsl.setHSL((performance.now() / 4000) % 1, 0.9, 0.6));
    pouch.position.copy(p);
    bands.forEach((b, i) => {
      _end.copy(p).y += attachOffsets[i];
      _dir.subVectors(_end, anchors[i]);
      const len = _dir.length();
      b.position.copy(anchors[i]);
      b.scale.set(bandThickness, Math.max(0.01, len), bandThickness);
      b.quaternion.setFromUnitVectors(UP, _dir.multiplyScalar(1 / Math.max(len, 1e-4)));
    });
  }

  // ---------- per-frame ----------
  let spin = 0, clock = 0;
  let usedSet = new Set(); // the flight's used arches/rings/devils (ids `${lap}:${i}<type>`)
  function animateGimmicks(planeD, dt) {
    clock += dt;
    const lapOff = lapShown * terrain.cycle;
    // Updraft rings rise through their columns.
    let n = 0;
    for (const { u, base } of updraftCols) {
      for (let j = 0; j < 6 && n < 30; j++, n++) {
        const y = base + ((clock * 6 + j * 10) % 60);
        const s = u.r * (0.55 + 0.1 * Math.sin(clock * 3 + j));
        setInst(updraftRings, n, u.x, y, u.d, s, 1, s);
      }
    }
    for (; n < 30; n++) updraftRings.setMatrixAt(n, ZERO);
    updraftRings.instanceMatrix.needsUpdate = true;
    for (const c of devilCones) c.rotation.y += dt * 6;
    // Used rings turn grey.
    terrain.rings.slice(0, 32).forEach((r, i) => ringMesh.setColorAt(i, _c.setHex(usedSet.has(`${lapShown}:${r.id}ring`) ? 0x9a9a9a : 0xffffff)));
    if (ringMesh.instanceColor) ringMesh.instanceColor.needsUpdate = true;
    // Wind streaks in the bands near the plane.
    const bandsNear = [];
    for (const b of stage.tailwinds) if (b.d1 + lapOff > planeD - 40 && b.d0 + lapOff < planeD + 260) bandsNear.push({ b, fwd: true, off: lapOff });
    for (const b of stage.gusts) if (b.d1 + lapOff > planeD - 40 && b.d0 + lapOff < planeD + 260) bandsNear.push({ b, fwd: false, off: lapOff });
    // v1.2 SLIPSTREAM lanes (absolute distances, a box of air): light rushes through them.
    if (terrain.neon) for (const b of terrain.neon.lanes) if (b.d1 > planeD - 40 && b.d0 < planeD + 260) bandsNear.push({ b, fwd: true, off: 0, lane: true });
    if (terrain.mega) for (const b of terrain.mega.lanes) if (b.d1 > planeD - 40 && b.d0 < planeD + 260) bandsNear.push({ b, fwd: true, off: 0, lane: true }); // v1.5 WAR-WIND lanes
    for (let i = 0; i < STREAKS; i++) {
      const s = streaks[i];
      const nb = bandsNear[i % Math.max(1, bandsNear.length)];
      if (!nb) { streakMesh.setMatrixAt(i, ZERO); continue; }
      const b = nb.b, off = nb.off;
      if (s.band !== b || s.d < b.d0 + off || s.d > b.d1 + off || s.x < b.x0 || s.x > b.x1) {
        s.band = b;
        s.x = b.x0 + Math.random() * (b.x1 - b.x0);
        s.d = b.d0 + off + Math.random() * (b.d1 - b.d0);
        s.y = nb.lane ? b.y0 + Math.random() * (b.y1 - b.y0) : terrain.surfaceAt(s.x, s.d, Infinity) + 2 + Math.random() * 24;
      }
      if (nb.fwd) s.d += (nb.lane ? 160 : 40) * dt; else s.x += Math.sign(b.push) * 25 * dt;
      setInst(streakMesh, i, s.x, s.y, s.d, 1, 1, 1, nb.fwd ? 0 : Math.PI / 2, theme.jungle ? -0.8 : 0); // v1.3 Jungle: slanting monsoon rain
    }
    streakMesh.instanceMatrix.needsUpdate = true;
  }

  function update(planeD, planeX, dt, camPos = null) {
    // Bumpables: idle life, or their set-piece (only in the lap they were bumped in).
    for (const c of critters) {
      const mine = c.lap === lapShown && c.t >= 0;
      if (mine) c.t += dt;
      else if (c.t >= 0) { c.t = -1; c.lap = -1; resetCritter(c.g); }
      animateCritter(c.g, c.b.cast.leave, mine ? c.t : -1, clockT, c.home);
      if (c.b.tailLap !== undefined && c.b.tailLap !== lapShown) c.g.visible = false; // v1.1 deep tail: one lap only
    }
    clockT += dt;
    if (fogPulse > 0) {
      fogPulse = Math.max(0, fogPulse - dt);
      const k = Math.min(1, fogPulse / 0.4, (2 - fogPulse) / 0.3 + 0.0001);
      const fn = tuneFogNear(theme), ff = tuneFogFar(theme);
      scene.fog.near = fn * (1 - 0.95 * k);
      scene.fog.far = ff + (30 - ff) * k;
    }
    if (spaceSky.visible && camPos) spaceSky.position.copy(camPos);
    if (camPos) {
      dome.position.copy(camPos);
      sunRig.position.copy(camPos);
      farLayer.position.set(camPos.x, 0, camPos.z);
      midFarLayer.position.set(camPos.x, 0, camPos.z);
      if (farClouds.visible) { farClouds.position.set(camPos.x, 0, camPos.z); farClouds.rotation.y += dt * 0.004; }
    }
    if (clouds.visible && !theme.space) clouds.position.x = Math.sin(clockT * 0.07) * 5;
    else clouds.position.x = 0;
    if (waterMesh.visible) {
      waterMesh.position.set(0, 0.06, -planeD - 140);
      waterTex.offset.y += dt * 0.24;
      waterTex.offset.x += dt * 0.07;
    }
    if (theme.arcs && dome.visible) applyArcLook(planeD);
    if (embers.visible && camPos) driftEmbers(dt, camPos);
    const first = Math.floor(planeD / L) - 1;
    for (let k = first; k < first + N; k++) {
      const slot = ((k % N) + N) % N;
      if (chunks[slot].index !== k) buildChunk(chunks[slot], k);
    }
    for (const b of bases) b.position.set(b.userData.side * (HALF + 1500), -0.3, -planeD);
    // A lap's features end near its end, so switch to the next lap just before it.
    const lap = Math.floor((Math.max(0, planeD) + 50) / terrain.cycle);
    if (lap !== lapShown) showLap(lap);
    animateGimmicks(planeD, dt);

    // Coins in the visible window.
    if (picker) {
      if (first !== windowFirst) {
        windowFirst = first;
        ensureLap(Math.floor(Math.max(0, planeD - L) / terrain.cycle));
        ensureLap(Math.floor(Math.max(0, planeD + N * L) / terrain.cycle));
        active.length = 0;
        for (let k = Math.max(0, first); k < first + N; k++) {
          ensureSegment(k);
          for (const c of segs.get(k)) active.push(c);
        }
      }
      spin += dt * 3;
      let i = 0;
      for (const c of active) {
        if (i >= WORLD.coinSlots) break;
        if (c.alive) {
          const k = c.big ? 2.2 : 1, turn = spin + c.d * 0.2;
          // v0.7 GLINT: a quick bright flash as each coin turns face-on (still unmistakably gold).
          const g = Math.max(0, Math.cos(turn * 2)) ** 24;
          coinMesh.setColorAt(i, _c.setRGB(1 + 0.9 * g, 1 + 0.8 * g, 1 + 0.5 * g));
          setInst(coinMesh, i++, c.x, c.y, c.d, k, k, k, turn); // big = a slot TOKEN
        }
      }
      for (; i < WORLD.coinSlots; i++) coinMesh.setMatrixAt(i, ZERO);
      coinMesh.instanceMatrix.needsUpdate = true;
      if (coinMesh.instanceColor) coinMesh.instanceColor.needsUpdate = true;
    }

    // Flags for the milestones near the plane.
    const every = WORLD.flagEvery;
    for (let n = Math.max(1, Math.ceil((planeD - 60) / every)); n * every < planeD + WORLD.fogFar; n++) {
      const f = flags[n % 2];
      if (f.n !== n) {
        f.n = n;
        drawFlag(f, n * every);
        f.group.position.set(0, Math.max(0, terrain.surfaceAt(0, n * every, Infinity)) * 0.3, -n * every);
        f.group.visible = true;
      }
    }
  }

  // v1.5 the arc look at the plane: sky, fog, lights, clouds and the ground beyond the chunks blend over
  // ±250 m at an arc's edge (repainted only when the blend moves a step); the arc's particles, scenery
  // colours and far range swap at the edge itself.
  let arcKey = -1, arcNow = -1;
  const _skyTh = { sky: 0, sun: 0xfff3d6 }, _l1 = new THREE.Color(), _l2 = new THREE.Color();
  const lerpHex = (out, h1, h2, k) => out.setHex(h1).lerp(_l2.setHex(h2), k);
  const tintSun = (hex) => {
    sunDiscMat.color.setHex(hex).lerp(_l2.setHex(0xffffff), 0.55);
    sunHaloMat.color.setHex(hex);
  };
  const tuneFogNear = (th) => (th.neon ? th.fogNear : Math.round(th.fogNear * 1.15));
  const tuneFogFar = (th) => (th.neon || th.fogFar >= 450 ? th.fogFar : Math.min(445, Math.round(th.fogFar * 1.1)));
  const PARTICLES = { snow: [0.7, 1, 0.9], leaves: [0.6, 0.6, 0.9], ash: [0.45, 0.35, 0.7], embers: [0.6, 1, 0.85], motes: [0.5, 0.3, 0.6],
    stardust: [0.45, 0.5, 0.9], bubbles: [0.6, 0.8, 0.75], sand: [0.5, 1.4, 0.7], wisps: [0.8, 4, 0.75], reentry: [0.7, 5, 0.95], hyper: [0.9, 9, 1] }; // size, speed, opacity (v1.6: Star Fox's; v1.7: hyperspace)
  // v1.6 the TRANSITION zones' particles: air wisps rushing past on the way up, re-entry glow on the way down.
  const TRANSIT = { ascent: { kind: 'wisps', color: 0xffffff, dir: -1 }, descent: { kind: 'reentry', color: 0xff8a3a, dir: -1 }, hyperspace: { kind: 'hyper', color: 0xdfefff, dir: -1 } }; // v1.7: + HYPERSPACE
  const _uw = new THREE.Color(0x0a4a7a);
  // the under-water blend at the plane (0 → 1 over 80 m inside a sector's ends)
  function waterK(planeD) {
    const W = terrain.mega?.water;
    if (!W) return 0;
    for (const w of W) if (planeD > w.d0 && planeD < w.d1) return Math.min(1, (planeD - w.d0) / 80, (w.d1 - planeD) / 80);
    return 0;
  }
  function applyArcLook(planeD) {
    const { a, b, k, i } = arcPair(Math.max(0, planeD));
    const tr = theme.transitions ? theme.transitions.find((t) => planeD >= t.d0 && planeD <= t.d1) ?? null : null;
    const tq = tr ? (planeD < tr.d ? 1 : 2) : 0, wk = Math.round(waterK(planeD) * 10) / 10;
    const key = i * 100 + Math.round(k * 20) * (a === b ? 0 : b.from > a.from ? 1 : -1) + tq * 100000 + wk * 1e6;
    if (key !== arcKey) {
      arcKey = key;
      _skyTh.sky = lerpHex(_l1, a.sky, b.sky, k).getHex();
      _skyTh.sun = lerpHex(_l1, a.sun, b.sun, k).getHex();
      _skyTh.spaceK = (a.space ? 1 - k : 0) + (b.space ? k : 0);
      const horizon = paintSky(_skyTh);
      if (wk > 0) horizon.lerp(_uw, wk); // v1.6 underwater: the deep blue closes in
      scene.background.copy(horizon); scene.fog.color.copy(horizon);
      const fn = tuneFogNear(theme), ff = tuneFogFar(theme);
      scene.fog.near = fn + (20 - fn) * wk; scene.fog.far = ff + (240 - ff) * wk;
      // v1.6 the space arcs: the starfield (fading in through an ASCENT) and the planet left behind
      if (theme.arcs.some((x) => x.space)) {
        spaceSky.visible = _skyTh.spaceK > 0.05;
        const pl = (_skyTh.spaceK > 0.5 ? (a.space ? a : b) : null)?.planet;
        earth.visible = !!pl;
        moon.visible = _skyTh.spaceK > 0.5 && !pl;
        if (pl) { earth.material.color.setHex(pl[0]); land.material.color.setHex(pl[1]); }
      }
      hemi.color.setHex(0xffffff).lerp(_l2.setHex(_skyTh.sky), 0.22 * (1 - _skyTh.spaceK));
      hemi.groundColor.copy(lerpHex(_l1, a.hemi, b.hemi, k));
      hemi.intensity = 1.85 - 0.65 * _skyTh.spaceK;
      sun.color.setHex(_skyTh.sun);
      sun.intensity = 2.45 + 0.2 * _skyTh.spaceK;
      tintSun(_skyTh.sun);
      cloudMat.color.copy(lerpHex(_l1, a.cloud, b.cloud, k));
      farCloudMat.color.copy(cloudMat.color);
      baseMat.color.copy(lerpHex(_l1, a.base, b.base, k));
      const near = k < 0.5 ? a : b, ni = theme.arcs.indexOf(near);
      sunRig.visible = dome.visible && _skyTh.spaceK < 0.5 && !near.suns && wk < 0.5;
      farClouds.visible = dome.visible && _skyTh.spaceK < 0.35 && wk < 0.4;
      if (ni !== arcNow) {
        arcNow = ni;
        buildFar(stage, horizon, near);
        applyAccents(near.id);
        clouds.geometry = near.space ? spaceCloudGeo : puffyCloudGeo;
        cloudMat.flatShading = !!near.space; cloudMat.needsUpdate = true;
        rockMatSmall.color.setHex(near.rock);
        coneMat.color.setHex(near.scenery.cone); ballMat.color.setHex(near.scenery.ball); trunkMat.color.setHex(near.scenery.trunk);
        updraftRings.material.color.setHex(near.lava ? 0xffa060 : 0xffffff);
        applyWorldPack(near.id, near.scenery.kind);
      }
      const part = tr && (tr.kind !== 'ascent' || planeD < tr.d) ? TRANSIT[tr.kind] : near.particles; // v1.6: a transition's own particles
      const pk = PARTICLES[part.kind] ?? PARTICLES.snow;
      embers.material.color.setHex(part.color); embers.material.size = pk[0]; embers.material.opacity = pk[2];
      emberDir = part.dir; emberSpeed = pk[1];
    }
  }

  // Pocket looks: the Nebula Pocket's purple fog, the Eye of the Storm's golden calm.
  const POCKET_FOG = { hiddenHangar: 0x5a7a9a, bunkerCache: 0x2a3a2a, smugglersMoon: 0x14182a, waterfallHideout: 0x3a6a7a, minersCache: 0x2a2436, buriedTomb: 0x6a4a1a, dragonRoost: 0x5a2a18, warChest: 0x4a3a18, nebula: 0x3a1a5a, stormEye: 0xffd98a, aurora: 0x2a4a6a, goldMine: 0x4a3418, neon: 0x2a1a40, comet: 0x14204a, gridCore: 0x001820, prism: 0x1a0018, lavaTube: 0x4a1a08, magmaVault: 0x5a2a08, templeRuins: 0x6a5a2a, parrotHollow: 0x2a5a2a, grotto: 0x5a8aa8, rainbowRoof: 0x8a6aa8 };
  function setPocketLook(look) {
    const c = look && POCKET_FOG[look];
    if (c) { scene.fog.color.setHex(c); scene.background.setHex(c); }
    else if (theme.arcs) arcKey = -1; // v1.5: the arc look repaints the sky next frame
    else { const h = paintSky(theme); scene.fog.color.copy(h); scene.background.copy(h); }
    dome.visible = !c; // a tinted pocket hides the sky dome + far range (v1.2: the void never has one)
    farLayer.visible = midFarLayer.visible = !c && !theme.neon;
    farClouds.visible = !c && !theme.neon && !theme.space;
    sunRig.visible = !c && !theme.neon && !theme.space && !(theme.arcs && theme.arcs[0]?.suns);
  }
  // The cloud tunnel feels like fog for 2 s (v0.6 part 2).
  let fogPulse = 0;
  function fogIn(seconds = 2) { fogPulse = seconds; }

  // Biome-aware Blender PBR instanced scenery pack across ALL 15 stages & mega-stage arcs (zero extra draw calls).
  const origArmGeo = arms[0].geometry;
  const sceneryGlbCache = new Map(); // url -> { geo, mat } | null
  const sceneryGlbPending = new Set();
  const PROP_GLB_URL = {
    shrub: 'assets/models/p1_shrub.glb',
    flower: 'assets/models/p1_flowers.glb',
    spire: 'assets/models/w_spire.glb',
    crystal: 'assets/models/w_crystal.glb',
    lamp: 'assets/models/w_lamp.glb',
    buoy: 'assets/models/w_buoy.glb',
    torii: 'assets/models/w_torii.glb',
    cairn: 'assets/models/w_cairn.glb',
  };
  const METAL_PAD_STAGES = new Set(['city', 'space', 'jetstream', 'volcano', 'neonvoid', 'starfox', 'starwars']);
  const SAND_BIOMES = new Set(['canyon', 'desert', 'desertworld', 'twinsuns']);
  const SNOW_BIOMES = new Set(['snow', 'snowfields', 'iceworld']);
  const VOLCANO_BIOMES = new Set(['volcano', 'firelands', 'solarworld', 'bossworld']);
  const SPACE_BIOMES = new Set(['space', 'asteroids', 'orbital', 'fleet', 'greatfleet', 'greatstation']);
  let activeBiomeId = 'plains', activeScKind = 'oak';
  let crystalMatA = null, crystalMatB = null;
  function firstMeshOf(glb) {
    let found = null;
    glb?.root?.traverse((o) => { if (!found && o.isMesh) found = o; });
    if (!found) return null;
    const mat = found.material.clone();
    mat.color.setHex(0xffffff); // preserve full baked vibrancy + let per-instance tinting shine
    mat.userData.shared = true;
    return { geo: found.geometry, mat };
  }
  function wantSceneryGlb(url) {
    if (!url) return null;
    if (sceneryGlbCache.has(url)) return sceneryGlbCache.get(url);
    if (!sceneryGlbPending.has(url)) {
      sceneryGlbPending.add(url);
      loadGlb(url).then((glb) => {
        sceneryGlbPending.delete(url);
        sceneryGlbCache.set(url, firstMeshOf(glb));
        if (stage) applyWorldPack(activeBiomeId, activeScKind);
      }).catch(() => { sceneryGlbPending.delete(url); });
    }
    return null;
  }
  function applyWorldPack(biomeId, scKind) {
    activeBiomeId = biomeId;
    activeScKind = scKind;
    const isNeon = !!theme?.neon;
    const isMetalPad = METAL_PAD_STAGES.has(stage?.id);
    // Terrain detail texture per biome (Neon Void, Jetstream & Cloud World stay crisp untextured).
    const tMap = isNeon || biomeId === 'jetstream' || biomeId === 'cloudworld' ? null
      : SAND_BIOMES.has(biomeId) ? sandRockTex
      : SNOW_BIOMES.has(biomeId) ? snowTex
      : biomeId === 'city' ? asphaltTex
      : VOLCANO_BIOMES.has(biomeId) ? volcanoTex
      : SPACE_BIOMES.has(biomeId) ? lunarTex
      : meadowTex;
    groundMat.map = tMap;
    groundMat.needsUpdate = true;
    // Launch deck planks (wood stages) vs titanium runway deck (sci-fi / city / volcano / space stages).
    wood.map = isNeon ? null : (isMetalPad ? metalDeckTex : plankTex);
    wood.color.setHex(isNeon ? 0x161c34 : 0xffffff);
    wood.needsUpdate = true;

    if (isNeon) {
      balls.geometry = ballGeo; balls.material = ballMat;
      cones.geometry = coneGeo; cones.material = coneMat;
      trunks.geometry = trunkGeo; trunks.material = trunkMat;
      rocks.geometry = rockGeo; rocks.material = rockMatSmall;
      accentA.geometry = PROP_GEO[accentCfg.a]; accentA.material = accentMatA;
      accentB.geometry = PROP_GEO[accentCfg.b]; accentB.material = accentMatB;
      for (const a of arms) { a.geometry = origArmGeo; a.material = darkWood; }
      plainsColTrunk.visible = plainsColCrown.visible = false;
      return;
    }

    const trunkUrl = scKind === 'cactus' ? 'assets/models/w_cactus.glb'
      : scKind === 'palm' ? 'assets/models/w_palm_trunk.glb' : 'assets/models/p1_trunk.glb';
    const ballUrl = scKind === 'cactus' ? 'assets/models/w_cactus_flower.glb'
      : scKind === 'palm' ? 'assets/models/w_palm_crown.glb' : 'assets/models/p1_oak.glb';
    const coneUrl = scKind === 'snowpine' ? 'assets/models/w_snowpine.glb' : 'assets/models/p1_pine.glb';
    const rockUrl = SAND_BIOMES.has(biomeId) ? 'assets/models/w_canyon_rock.glb'
      : SNOW_BIOMES.has(biomeId) ? 'assets/models/w_snow_rock.glb'
      : (VOLCANO_BIOMES.has(biomeId) || SPACE_BIOMES.has(biomeId)) ? 'assets/models/w_volcano_rock.glb'
      : 'assets/models/p1_rock.glb';
    const forkUrl = isMetalPad ? 'assets/models/w_fork_metal.glb' : 'assets/models/p1_fork_arm.glb';
    const accAUrl = accentCfg.on ? PROP_GLB_URL[accentCfg.a] : null;
    const accBUrl = accentCfg.on ? PROP_GLB_URL[accentCfg.b] : null;

    const gTrunk = wantSceneryGlb(trunkUrl);
    const gBall = wantSceneryGlb(ballUrl);
    const gCone = wantSceneryGlb(coneUrl);
    const gRock = wantSceneryGlb(rockUrl);
    const gFork = wantSceneryGlb(forkUrl);
    const gAccA = wantSceneryGlb(accAUrl);
    const gAccB = wantSceneryGlb(accBUrl);

    trunks.geometry = gTrunk ? gTrunk.geo : trunkGeo; trunks.material = gTrunk ? gTrunk.mat : trunkMat;
    balls.geometry = gBall ? gBall.geo : ballGeo; balls.material = gBall ? gBall.mat : ballMat;
    cones.geometry = gCone ? gCone.geo : coneGeo; cones.material = gCone ? gCone.mat : coneMat;
    rocks.geometry = gRock ? gRock.geo : rockGeo; rocks.material = gRock ? gRock.mat : rockMatSmall;

    // Crystals tint cleanly to each biome's accent colour; baked multi-colour props stay full-vibrancy white.
    if (gAccA) {
      accentA.geometry = gAccA.geo;
      if (accentCfg.a === 'crystal') {
        if (!crystalMatA) { crystalMatA = gAccA.mat.clone(); crystalMatA.userData.shared = true; }
        crystalMatA.color.setHex(accentCfg.ca);
        accentA.material = crystalMatA;
      } else accentA.material = gAccA.mat;
    } else { accentA.geometry = PROP_GEO[accentCfg.a]; accentA.material = accentMatA; }

    if (gAccB) {
      accentB.geometry = gAccB.geo;
      if (accentCfg.b === 'crystal') {
        if (!crystalMatB) { crystalMatB = gAccB.mat.clone(); crystalMatB.userData.shared = true; }
        crystalMatB.color.setHex(accentCfg.cb);
        accentB.material = crystalMatB;
      } else accentB.material = gAccB.mat;
    } else { accentB.geometry = PROP_GEO[accentCfg.b]; accentB.material = accentMatB; }

    for (const a of arms) {
      a.geometry = gFork ? gFork.geo : origArmGeo;
      a.material = gFork ? gFork.mat : darkWood;
    }

    // Upgrade corridor tree columns across every stage that has oak trees.
    const oakEntry = sceneryGlbCache.get('assets/models/p1_oak.glb');
    const trunkEntry = sceneryGlbCache.get('assets/models/p1_trunk.glb');
    const hasTreeCols = !!(terrain?.columns?.some((t) => t.kind === 'tree'));
    if (hasTreeCols && (!oakEntry || !trunkEntry)) {
      wantSceneryGlb('assets/models/p1_oak.glb');
      wantSceneryGlb('assets/models/p1_trunk.glb');
    }
    const useTrees = !!(hasTreeCols && oakEntry && trunkEntry);
    if (useTrees) {
      plainsColTrunk.geometry = trunkEntry.geo;
      plainsColTrunk.material = trunkEntry.mat;
      plainsColCrown.geometry = oakEntry.geo;
      plainsColCrown.material = oakEntry.mat;
      terrain.columns.slice(0, 64).forEach((t, i) => {
        if (t.kind === 'tree') { colBody.setMatrixAt(i, ZERO); colCap.setMatrixAt(i, ZERO); }
      });
      colBody.instanceMatrix.needsUpdate = true;
      colCap.instanceMatrix.needsUpdate = true;
    }
    plainsColTrunk.visible = plainsColCrown.visible = useTrees;
  }

  // Switch stage: theme + static meshes (never per frame).
  function setStage(newStage, newTerrain) {
    stage = newStage;
    theme = stage.theme;
    terrain = newTerrain;
    const horizon = paintSky(theme);
    buildFar(stage, horizon);
    scene.background.copy(horizon);
    scene.fog.color.copy(horizon); // fog matched to the horizon stop
    scene.fog.near = tuneFogNear(theme);
    scene.fog.far = tuneFogFar(theme);
    hemi.color.setHex(0xffffff).lerp(_l2.setHex(theme.sky), theme.neon || theme.space ? 0.1 : 0.22);
    hemi.groundColor.setHex(theme.hemiGround);
    sun.color.setHex(theme.sun);
    hemi.intensity = theme.neon ? 0.6 : theme.space ? 1.15 : 1.85; // v2.6 ACES-compensated bright worlds; Neon Void stays dim
    sun.intensity = theme.neon ? 0.65 : theme.space ? 2.6 : 2.45;
    tintSun(theme.sun);
    sunRig.visible = !theme.neon && !theme.space && !(theme.arcs && theme.arcs[0]?.suns);
    baseMat.color.setHex(theme.base);
    waterMesh.visible = !!stage.water;
    rockMatSmall.color.setHex(stage.id === 'snow' ? 0xdfe8f2 : theme.rock);
    const sc = theme.scenery;
    coneMat.color.setHex(sc === 'snowpine' ? 0x2f6b4f : sc === 'pine' ? 0x3f7a3a : 0x2f9e44);
    ballMat.color.setHex(sc === 'cactus' ? 0x4fb35a : sc === 'palm' ? 0x3fae4a : 0x51b848);
    trunkMat.color.setHex(sc === 'cactus' ? 0x3f9a4a : sc === 'palm' ? 0x9a7046 : 0x8a5a35);
    const initBiome = theme.arcs ? theme.arcs[0].id : stage.id;
    const initSc = theme.arcs ? theme.arcs[0].scenery.kind : sc;
    applyAccents(initBiome);
    spaceSky.visible = !!theme.space;
    earth.visible = true; moon.visible = !!theme.space;
    earth.material.color.setHex(0x3f86e8); land.material.color.setHex(0x4fb35a); // v1.6: Star Fox recolours / hides it
    coinMesh = theme.space ? starCoins : roundCoins;
    for (const m of [roundCoins, starCoins]) { for (let i = 0; i < WORLD.coinSlots; i++) m.setMatrixAt(i, ZERO); m.instanceMatrix.needsUpdate = true; }
    // Space: the CATAPULT RAIL on a moon LAUNCH PAD (metal + glowing energy bands).
    wood.color.setHex(theme.space ? 0x8e96a3 : 0xb07a45);
    darkWood.color.setHex(theme.space ? 0xc9d0da : 0x7d5230);
    bandMat.emissive.setHex(theme.space ? 0x335577 : 0x000000);
    applyWorldPack(initBiome, initSc);
    clouds.geometry = theme.space ? spaceCloudGeo : puffyCloudGeo;
    cloudMat.flatShading = !!theme.space; cloudMat.needsUpdate = true;
    cloudMat.color.setHex(theme.space ? 0x7a7d86 : theme.lava ? theme.lava.ash : 0xffffff);   // space: floating rock islets; v1.3 volcano: ash
    cloudMat.emissive.setHex(theme.space ? 0x15161c : 0x6a7688);
    farCloudMat.color.copy(cloudMat.color);
    // v1.2 NEON VOID: an empty black void — no far range, no clouds; the ground grid shows.
    farLayer.visible = midFarLayer.visible = clouds.visible = !theme.neon;
    farClouds.visible = !theme.neon && !theme.space;
    embers.visible = !!(theme.lava || theme.jungle || theme.arcs); // v1.3: drifting embers (Volcano) / falling leaves (Jungle); v1.5 every Dragon War arc
    emberSpeed = 1; embers.material.size = 0.6; embers.material.opacity = 0.85;
    arcKey = -1; arcNow = -1; // v1.5: the arc look re-applies from the next frame
    if (theme.lava) { embers.material.color.setHex(theme.lava.ember); emberDir = 1; }
    if (theme.jungle) { embers.material.color.setHex(0x5fbf4a); emberDir = -1; }
    streakMesh.material.color.setHex(theme.neon ? theme.neon.lane : theme.jungle ? theme.jungle.rain : theme.arcs ? 0xffe9a8 : 0x5f8fc8);
    updraftRings.material.color.setHex(theme.lava ? 0xffa060 : 0xffffff);
    for (const ch of chunks) if (ch.grid) ch.grid.visible = !!theme.neon;
    buildStageMeshes();
    for (const ch of chunks) ch.index = -9999;
    lapShown = -1;
  }

  // New terrain (the ramp level changes the deck) and a fresh, seeded coin layout.
  function newFlight(newTerrain, seed) {
    terrain = newTerrain;
    for (const ch of chunks) ch.index = -9999;
    for (const f of flags) { f.n = -1; f.group.visible = false; }
    segs.clear();
    lapsDone.clear();
    active.length = 0;
    windowFirst = null;
    picker = makePatternPicker(stage, terrain, seed);
    resetCritters(); // bumpables respawn every flight
    coinRand = rng(seed * 31 + 7);
    lapShown = -1;
    update(0, 0, 0);
  }

  return {
    update, newFlight, setStage, setBands, setBandLook, setRamp, restPoint, forkD, bump, fogIn, setPocketLook,
    activeCoins: () => active, setUsed: (set) => { usedSet = set; },
  };
}
