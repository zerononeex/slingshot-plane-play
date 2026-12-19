// v2.6 Unified pooled particle system (1 single THREE.Points draw call, zero per-frame allocations):
// covers coin sparkles, gate-collect bursts, bonk puffs + debris, grade-scaled landing dust,
// boost flames, Dragon fire breath, secret sparkles, goal bursts, and Party Horn confetti.
import * as THREE from 'three';

const MAX = 240;

const VERT = `
attribute vec3 aColor;
attribute float aSize;
attribute float aAlpha;
attribute float aKind;
uniform float uScale;
varying vec3 vColor;
varying float vAlpha;
varying float vKind;
void main() {
  vColor = aColor;
  vAlpha = aAlpha;
  vKind = aKind;
  if (aAlpha <= 0.001 || aSize <= 0.001) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    return;
  }
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = clamp(aSize * uScale / max(1.0, -mv.z), 2.0, 118.0);
}`;

const FRAG = `
varying vec3 vColor;
varying float vAlpha;
varying float vKind;
void main() {
  vec2 p = gl_PointCoord - 0.5;
  float a = 0.0;
  vec3 c = vColor;
  if (vKind < 0.5) {
    float d = length(p) * 2.0;
    a = smoothstep(1.0, 0.14, d);
    a *= a;
    c = mix(vColor, vec3(1.0), smoothstep(0.45, 0.0, d) * 0.28);
  } else if (vKind < 1.5) {
    float star = max(exp(-abs(p.x) * 14.0 - abs(p.y) * 3.8), exp(-abs(p.y) * 14.0 - abs(p.x) * 3.8));
    float core = smoothstep(0.46, 0.0, length(p));
    a = clamp(star + core * 0.65, 0.0, 1.0);
    c = mix(vColor, vec3(1.0), core * 0.62);
  } else {
    float m = max(abs(p.x), abs(p.y) * 1.35);
    a = smoothstep(0.46, 0.34, m);
    c = vColor * (0.9 + 0.22 * (0.5 - p.y));
  }
  float outA = a * vAlpha;
  if (outA < 0.01) discard;
  gl_FragColor = vec4(c, outA);
}`;

// Particle kinds: 0 = soft orb (puff/dust/flame/smoke/splash), 1 = 4-point star sparkle, 2 = tile/confetti/bit
const ORB = 0, STAR = 1, TILE = 2;

export function createFx(scene) {
  const pos = new Float32Array(MAX * 3);
  const col = new Float32Array(MAX * 3);
  const size = new Float32Array(MAX);
  const alpha = new Float32Array(MAX);
  const kind = new Float32Array(MAX);

  const geo = new THREE.BufferGeometry();
  const aPos = new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage);
  const aCol = new THREE.BufferAttribute(col, 3).setUsage(THREE.DynamicDrawUsage);
  const aSize = new THREE.BufferAttribute(size, 1).setUsage(THREE.DynamicDrawUsage);
  const aAlpha = new THREE.BufferAttribute(alpha, 1).setUsage(THREE.DynamicDrawUsage);
  const aKind = new THREE.BufferAttribute(kind, 1).setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('position', aPos);
  geo.setAttribute('aColor', aCol);
  geo.setAttribute('aSize', aSize);
  geo.setAttribute('aAlpha', aAlpha);
  geo.setAttribute('aKind', aKind);

  const uniforms = { uScale: { value: 640 } };
  const mat = new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms,
    transparent: true,
    depthWrite: false,
    fog: false,
  });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  points.visible = false;
  scene.add(points);

  const pool = Array.from({ length: MAX }, () => ({
    alive: false, life: 0, max: 1,
    x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0,
    gy: 0, drag: 0, size: 1, grow: 0, base: 1, flicker: false, kind: ORB,
  }));
  let cursor = 0;
  let liveCount = 0;

  function spawn(x, y, z, { color, size: sz = 1, life = 1, vx = 0, vy = 0, vz = 0, gy = 0, drag = 0, grow = 0, flicker = false, opacity = 1, shape = ORB }) {
    const i = cursor;
    cursor = (cursor + 1) % MAX;
    const p = pool[i];
    if (!p.alive) liveCount++;
    p.alive = true;
    p.life = p.max = life;
    p.x = x; p.y = y; p.z = z;
    p.vx = vx; p.vy = vy; p.vz = vz;
    p.gy = gy; p.drag = drag;
    p.size = sz; p.grow = grow;
    p.base = opacity; p.flicker = flicker;
    p.kind = shape;

    const o = i * 3;
    pos[o] = x; pos[o + 1] = y; pos[o + 2] = z;
    col[o] = ((color >> 16) & 255) / 255;
    col[o + 1] = ((color >> 8) & 255) / 255;
    col[o + 2] = (color & 255) / 255;
    size[i] = sz;
    alpha[i] = opacity;
    kind[i] = shape;
    points.visible = true;
  }

  const r = Math.random;
  const BOOST_COL = {
    runner: [0x00f0ff, 0x8cfbff],
    ship: [0x6fd4ff, 0xd8f6ff],
    jet: [0xff9a2a, 0xfff0a0],
    ember: [0xff6a1a, 0xffe060],
    leaf: [0x7fe88a, 0xd8ffbe],
    cloud: [0xffffff, 0xc8ebff],
    knight: [0xffd23f, 0xfff5c0],
    starhound: [0x5fb8ff, 0xe0f5ff],
    kestrel: [0xff6a4a, 0xffe08a],
  };

  const api = {
    flame(x, y, z) {
      spawn(x + (r() - 0.5) * 0.6, y + r() * 0.3, z + (r() - 0.5) * 0.6, {
        color: r() < 0.5 ? 0xff7a1a : 0xffd84a, size: 1.05 + r() * 0.65, life: 0.4 + r() * 0.25, vy: 2.0 + r(), grow: 0.45, flicker: true,
      });
    },
    smoke(x, y, z, thin = 1) {
      spawn(x + (r() - 0.5) * 0.8, y + 0.4, z + (r() - 0.5) * 0.8, {
        color: 0x8c94a0, size: 0.7 + r() * 0.45, life: 1.5 + r(), vy: 1.6 + r() * 0.8, vx: (r() - 0.5) * 0.7, grow: 1.2, opacity: 0.52 * thin,
      });
    },
    puff(x, y, z) {
      spawn(x + (r() - 0.5) * 0.25, y + (r() - 0.5) * 0.25, z, {
        color: 0xeaf0f8, size: 0.45, life: 0.42, vz: 6, grow: 1.5, opacity: 0.72, drag: 1.2,
      });
    },
    // Polished boost exhaust flame + hot spark tinted to the plane's trail look.
    boostFlame(x, y, z, look = 'prop') {
      const [c1, c2] = BOOST_COL[look] ?? [0xff9a2a, 0xffe46b];
      spawn(x + (r() - 0.5) * 0.22, y + (r() - 0.5) * 0.2, z + 0.35, {
        color: r() < 0.65 ? c1 : c2, size: 0.55 + r() * 0.35, life: 0.24 + r() * 0.12,
        vx: (r() - 0.5) * 1.1, vy: (r() - 0.5) * 0.9, vz: 9 + r() * 5, grow: 0.9, flicker: true, opacity: 0.92,
      });
      if (r() < 0.45) {
        spawn(x + (r() - 0.5) * 0.3, y + (r() - 0.5) * 0.3, z + 0.5, {
          color: c2, size: 0.38, life: 0.22, vx: (r() - 0.5) * 2.4, vy: (r() - 0.5) * 2.0, vz: 11 + r() * 4, grow: -0.9, flicker: true, shape: STAR,
        });
      }
    },
    // Dragon / Dragonite fire breath stream shooting ahead during boost (visual only).
    fireBreath(x, y, z, speed = 40) {
      const fwd = -(speed * 0.55 + 24);
      for (let i = 0; i < 2; i++) {
        spawn(x + (r() - 0.5) * 0.5, y + (r() - 0.5) * 0.4, z - r() * 1.4, {
          color: i === 0 ? (r() < 0.5 ? 0xff5a14 : 0xff981f) : 0xffe259,
          size: 0.95 + r() * 0.85, life: 0.32 + r() * 0.18,
          vx: (r() - 0.5) * 5.2, vy: (r() - 0.4) * 3.8, vz: fwd - r() * 14,
          grow: 2.2, flicker: true, opacity: 0.9,
        });
      }
      if (r() < 0.6) {
        spawn(x + (r() - 0.5) * 0.7, y + (r() - 0.5) * 0.5, z - 1.2, {
          color: 0xfff2a8, size: 0.52, life: 0.35,
          vx: (r() - 0.5) * 8, vy: (r() - 0.3) * 6, vz: fwd - r() * 18,
          grow: -0.7, flicker: true, shape: STAR,
        });
      }
    },
    spark(x, y, z, color = 0xfff3b0) {
      spawn(x, y, z, { color, size: 0.42, life: 0.22, grow: -1.0, flicker: true, shape: STAR });
    },
    // Coin pickup sparkle: crisp gold + white stars.
    coinSparkle(x, y, z, n = 5) {
      const count = Math.min(10, n);
      for (let i = 0; i < count; i++) {
        const a = (i / count) * Math.PI * 2 + r() * 0.5, sp = 2.6 + r() * 3.2;
        spawn(x + (r() - 0.5) * 0.5, y + (r() - 0.5) * 0.4, z + (r() - 0.5) * 0.5, {
          color: i % 3 ? 0xffd84a : 0xffffff, size: 0.46 + r() * 0.25, life: 0.42 + r() * 0.2,
          vx: Math.cos(a) * sp, vy: Math.sin(a) * sp + 1.4, vz: (r() - 0.5) * 2.5,
          grow: -0.6, flicker: true, shape: STAR,
        });
      }
    },
    // Gate-collect burst: violet, gold & white expanding star ring.
    gateBurst(x, y, z, color = 0xb484ff) {
      for (let i = 0; i < 22; i++) {
        const a = (i / 22) * Math.PI * 2, sp = 6.5 + r() * 5.5;
        const c = i % 3 === 0 ? 0xffffff : i % 3 === 1 ? 0xffd84a : color;
        spawn(x, y, z, {
          color: c, size: 0.72 + r() * 0.4, life: 0.72 + r() * 0.3,
          vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, vz: (r() - 0.5) * 5,
          drag: 1.4, grow: -0.5, flicker: true, shape: STAR,
        });
      }
    },
    // Bonk puff + debris bits combined.
    bonkPuff(x, y, z, c1, c2) {
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2 + r() * 0.4, sp = 1.8 + r() * 2.4;
        spawn(x, y, z, {
          color: 0xf4f6fa, size: 0.75 + r() * 0.45, life: 0.55 + r() * 0.25,
          vx: Math.cos(a) * sp, vy: 0.8 + r() * 2.0, vz: Math.sin(a) * sp,
          drag: 2.2, grow: 1.5, opacity: 0.65,
        });
      }
      api.bits(x, y, z, c1, c2);
    },
    splash(x, y, z, big = false) {
      const n = big ? 26 : 12;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        const sp = (big ? 7 : 4) * (0.6 + r() * 0.6);
        spawn(x, y + 0.2, z, {
          color: i % 3 ? 0xffffff : 0x8cd4ff, size: big ? 0.95 : 0.65, life: 0.75,
          vx: Math.cos(a) * sp, vy: 3.5 + r() * (big ? 7 : 4), vz: Math.sin(a) * sp,
          gy: -12, grow: 0.5, opacity: 0.88,
        });
      }
    },
    sparkleBurst(x, y, z) {
      for (let i = 0; i < 20; i++) {
        const a = (i / 20) * Math.PI * 2;
        spawn(x, y, z, {
          color: i % 2 ? 0xffe14d : 0xffffff, size: 0.62 + r() * 0.25, life: 0.9,
          vx: Math.cos(a) * 6.5, vy: Math.sin(a) * 6.5, vz: (r() - 0.5) * 4,
          drag: 1.2, grow: -0.45, flicker: true, shape: STAR,
        });
      }
    },
    // v0.9 STAGE GOALS: the goal appearing (a big gold burst) and STAGE COMPLETE confetti.
    goalBurst(x, y, z, scale = 1) {
      for (let i = 0; i < 28; i++) {
        const a = (i / 28) * Math.PI * 2, sp = (10 + r() * 6) * scale;
        spawn(x, y, z, {
          color: i % 3 ? 0xffcf2e : 0xffffff, size: 1.7 * scale, life: 1.25,
          vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, vz: (r() - 0.5) * 6,
          drag: 1.1, grow: -0.65, flicker: true, shape: STAR,
        });
      }
    },
    confetti(x, y, z) {
      const cols = [0xff4fa3, 0xffd23f, 0x3fc5ff, 0x3ccf5a, 0xffffff, 0x8a4dff];
      for (let i = 0; i < 42; i++) {
        const a = r() * Math.PI * 2, sp = 4 + r() * 7.5;
        spawn(x, y + 1, z, {
          color: cols[i % cols.length], size: 0.42 + r() * 0.28, life: 1.45 + r() * 0.65,
          vx: Math.cos(a) * sp, vy: 5 + r() * 6.5, vz: Math.sin(a) * sp,
          gy: -5.5, drag: 1.3, grow: -0.08, flicker: true, shape: i % 5 === 0 ? STAR : TILE,
        });
      }
    },
    // Launch / touchdown dust, world-tinted, scaled by impact & landing grade.
    dust(x, y, z, color, n = 10, sizeVal = 0.7) {
      for (let i = 0; i < n; i++) {
        const a = r() * Math.PI * 2, sp = 1.5 + r() * 3.2;
        spawn(x + (r() - 0.5), y, z + (r() - 0.5), {
          color, size: sizeVal * (0.65 + r() * 0.6), life: 0.7 + r() * 0.5,
          vx: Math.cos(a) * sp, vy: 0.7 + r() * 1.7, vz: Math.sin(a) * sp,
          drag: 1.5, grow: 1.25, opacity: 0.58,
        });
      }
    },
    // Bonk: stage-flavoured fluttering bits (leaves, pebbles, paper, puffs, sand, spray, sparks).
    bits(x, y, z, c1, c2) {
      for (let i = 0; i < 16; i++) {
        const a = r() * Math.PI * 2, sp = 3 + r() * 5.2;
        spawn(x, y, z, {
          color: i % 2 ? c1 : c2, size: 0.34 + r() * 0.32, life: 0.65 + r() * 0.4,
          vx: Math.cos(a) * sp, vy: 1.5 + r() * 5.2, vz: Math.sin(a) * sp,
          gy: -9.5, drag: 0.8, grow: -0.2, shape: TILE,
        });
      }
    },
    update(dt) {
      if (liveCount === 0) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 1.25);
      uniforms.uScale.value = Math.min(1800, (window.innerHeight || 720) * dpr * 0.78);
      for (let i = 0; i < MAX; i++) {
        const p = pool[i];
        if (!p.alive) continue;
        p.life -= dt;
        if (p.life <= 0) {
          p.alive = false;
          liveCount--;
          alpha[i] = 0;
          size[i] = 0;
          continue;
        }
        if (p.drag > 0) {
          const damp = Math.max(0, 1 - p.drag * dt);
          p.vx *= damp; p.vy *= damp; p.vz *= damp;
        }
        p.vy += p.gy * dt;
        p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
        p.size = Math.max(0.05, p.size + p.grow * dt);
        const o = i * 3;
        pos[o] = p.x; pos[o + 1] = p.y; pos[o + 2] = p.z;
        const k = p.life / p.max;
        size[i] = p.flicker ? p.size * (0.8 + Math.random() * 0.4) : p.size;
        alpha[i] = p.base * Math.min(1, k * 1.5);
      }
      aPos.needsUpdate = true;
      aCol.needsUpdate = true;
      aSize.needsUpdate = true;
      aAlpha.needsUpdate = true;
      aKind.needsUpdate = true;
      if (liveCount === 0) points.visible = false;
    },
    clear() {
      for (let i = 0; i < MAX; i++) { pool[i].alive = false; alpha[i] = 0; size[i] = 0; }
      liveCount = 0;
      aAlpha.needsUpdate = true;
      aSize.needsUpdate = true;
      points.visible = false;
    },
  };
  return api;
}
