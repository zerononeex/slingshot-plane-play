// Minimal, zero-dependency glTF 2.0 (.glb) loader for vendored Three.js r170.
// Supports Blender's standard GLB exports: node hierarchies, interleaved or packed BufferViews,
// PBR MeshStandardMaterial (baseColor, metallicRoughness, normal, AO, emissive, alpha), and
// cached template cloning (materials & textures tagged userData.shared = true).
import * as THREE from 'three';

const COMP_TYPE = {
  5120: Int8Array,
  5121: Uint8Array,
  5122: Int16Array,
  5123: Uint16Array,
  5125: Uint32Array,
  5126: Float32Array,
};
const TYPE_SIZE = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
const cache = new Map();

function readAccessor(gltf, bin, index) {
  const acc = gltf.accessors[index];
  const bv = gltf.bufferViews[acc.bufferView];
  const Ctor = COMP_TYPE[acc.componentType];
  const comps = TYPE_SIZE[acc.type];
  const bpe = Ctor.BYTES_PER_ELEMENT;
  const start = (bv.byteOffset || 0) + (acc.byteOffset || 0);
  const stride = bv.byteStride || comps * bpe;
  if (stride === comps * bpe) {
    return { array: new Ctor(bin.buffer, bin.byteOffset + start, acc.count * comps), comps, normalized: !!acc.normalized };
  }
  const out = new Ctor(acc.count * comps);
  const dv = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  for (let i = 0; i < acc.count; i++) {
    const base = start + i * stride;
    for (let c = 0; c < comps; c++) {
      const off = base + c * bpe;
      if (Ctor === Float32Array) out[i * comps + c] = dv.getFloat32(off, true);
      else if (Ctor === Uint16Array) out[i * comps + c] = dv.getUint16(off, true);
      else if (Ctor === Uint32Array) out[i * comps + c] = dv.getUint32(off, true);
      else if (Ctor === Uint8Array) out[i * comps + c] = dv.getUint8(off);
      else if (Ctor === Int16Array) out[i * comps + c] = dv.getInt16(off, true);
      else out[i * comps + c] = dv.getInt8(off);
    }
  }
  return { array: out, comps, normalized: !!acc.normalized };
}

async function decodeImage(gltf, bin, imgIdx) {
  const img = gltf.images[imgIdx];
  const bv = gltf.bufferViews[img.bufferView];
  const slice = bin.subarray(bv.byteOffset || 0, (bv.byteOffset || 0) + bv.byteLength);
  const blob = new Blob([slice], { type: img.mimeType || 'image/png' });
  if (typeof createImageBitmap === 'function') {
    return createImageBitmap(blob);
  }
  const url = URL.createObjectURL(blob);
  try {
    const el = new Image();
    el.src = url;
    await el.decode();
    return el;
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function parseGlb(buffer) {
  const dv = new DataView(buffer);
  if (dv.getUint32(0, true) !== 0x46546c67) throw new Error('Not a GLB file');
  let off = 12, gltf = null, bin = null;
  while (off < buffer.byteLength) {
    const len = dv.getUint32(off, true);
    const type = dv.getUint32(off + 4, true);
    const body = new Uint8Array(buffer, off + 8, len);
    if (type === 0x4e4f534a) gltf = JSON.parse(new TextDecoder().decode(body));
    else if (type === 0x004e4942) bin = body;
    off += 8 + len;
  }
  if (!gltf) throw new Error('GLB missing JSON chunk');

  // Decode embedded textures once
  const textures = [];
  if (gltf.textures?.length) {
    const images = await Promise.all((gltf.images || []).map((_, i) => decodeImage(gltf, bin, i)));
    for (const tdef of gltf.textures) {
      const tex = new THREE.Texture(images[tdef.source]);
      tex.flipY = false; // glTF 2.0 UV origin is top-left
      tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
      tex.anisotropy = 4;
      tex.needsUpdate = true;
      tex.userData.shared = true;
      textures.push(tex);
    }
  }

  const getTex = (info, srgb = false) => {
    if (!info) return null;
    const base = textures[info.index];
    if (!base) return null;
    if (srgb && base.colorSpace !== THREE.SRGBColorSpace) {
      base.colorSpace = THREE.SRGBColorSpace;
      base.needsUpdate = true;
    }
    return base;
  };

  // Build PBR materials
  const materials = (gltf.materials || []).map((mdef) => {
    const pbr = mdef.pbrMetallicRoughness || {};
    const bc = pbr.baseColorFactor || [1, 1, 1, 1];
    const mat = new THREE.MeshStandardMaterial({
      name: mdef.name || '',
      color: new THREE.Color(bc[0], bc[1], bc[2]),
      metalness: pbr.metallicFactor ?? 1.0,
      roughness: pbr.roughnessFactor ?? 1.0,
      side: mdef.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
    });
    const map = getTex(pbr.baseColorTexture, true);
    if (map) mat.map = map;
    const mr = getTex(pbr.metallicRoughnessTexture, false);
    if (mr) { mat.metalnessMap = mr; mat.roughnessMap = mr; }
    const norm = getTex(mdef.normalTexture, false);
    if (norm) {
      mat.normalMap = norm;
      if (mdef.normalTexture.scale != null) mat.normalScale.setScalar(mdef.normalTexture.scale);
    }
    const ao = getTex(mdef.occlusionTexture, false);
    if (ao) {
      mat.aoMap = ao;
      mat.aoMapIntensity = mdef.occlusionTexture.strength ?? 1.0;
    }
    if (mdef.emissiveFactor) {
      mat.emissive.setRGB(mdef.emissiveFactor[0], mdef.emissiveFactor[1], mdef.emissiveFactor[2]);
    }
    const em = getTex(mdef.emissiveTexture, true);
    if (em) mat.emissiveMap = em;
    if (mdef.alphaMode === 'BLEND' || bc[3] < 0.999) {
      mat.transparent = true;
      mat.opacity = bc[3];
    } else if (mdef.alphaMode === 'MASK') {
      mat.alphaTest = mdef.alphaCutoff ?? 0.5;
    }
    mat.userData.shared = true;
    return mat;
  });

  const defaultMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5, metalness: 0.1 });
  defaultMat.userData.shared = true;

  // Build BufferGeometries per mesh primitive
  const meshDefs = (gltf.meshes || []).map((mesh) =>
    mesh.primitives.map((prim) => {
      const geo = new THREE.BufferGeometry();
      const attrs = prim.attributes;
      if (attrs.POSITION != null) {
        const a = readAccessor(gltf, bin, attrs.POSITION);
        geo.setAttribute('position', new THREE.BufferAttribute(a.array, a.comps, a.normalized));
      }
      if (attrs.NORMAL != null) {
        const a = readAccessor(gltf, bin, attrs.NORMAL);
        geo.setAttribute('normal', new THREE.BufferAttribute(a.array, a.comps, a.normalized));
      }
      if (attrs.TEXCOORD_0 != null) {
        const a = readAccessor(gltf, bin, attrs.TEXCOORD_0);
        const uv = new THREE.BufferAttribute(a.array, a.comps, a.normalized);
        geo.setAttribute('uv', uv);
        if (attrs.TEXCOORD_1 == null) geo.setAttribute('uv1', uv); // ensures Three.js aoMap works on UV0
      }
      if (attrs.TEXCOORD_1 != null) {
        const a = readAccessor(gltf, bin, attrs.TEXCOORD_1);
        geo.setAttribute('uv1', new THREE.BufferAttribute(a.array, a.comps, a.normalized));
      }
      if (attrs.COLOR_0 != null) {
        const a = readAccessor(gltf, bin, attrs.COLOR_0);
        geo.setAttribute('color', new THREE.BufferAttribute(a.array, a.comps, a.normalized));
      }
      if (prim.indices != null) {
        const idx = readAccessor(gltf, bin, prim.indices);
        geo.setIndex(new THREE.BufferAttribute(idx.array, 1));
      }
      if (!geo.attributes.normal) geo.computeVertexNormals();
      geo.userData.shared = true;
      const mat = prim.material != null ? materials[prim.material] : defaultMat;
      if (geo.attributes.color && !mat.vertexColors) {
        const m = mat.clone();
        m.vertexColors = true;
        m.userData.shared = true;
        return { geo, mat: m };
      }
      return { geo, mat };
    }),
  );

  // Assemble node hierarchy
  function buildNode(ni) {
    const nd = gltf.nodes[ni];
    let obj;
    if (nd.mesh != null) {
      const prims = meshDefs[nd.mesh];
      if (prims.length === 1) {
        obj = new THREE.Mesh(prims[0].geo, prims[0].mat);
      } else {
        obj = new THREE.Group();
        for (const p of prims) obj.add(new THREE.Mesh(p.geo, p.mat));
      }
    } else {
      obj = new THREE.Group();
    }
    if (nd.name) obj.name = nd.name;
    if (nd.matrix) {
      obj.applyMatrix4(new THREE.Matrix4().fromArray(nd.matrix));
    } else {
      if (nd.translation) obj.position.fromArray(nd.translation);
      if (nd.rotation) obj.quaternion.fromArray(nd.rotation);
      if (nd.scale) obj.scale.fromArray(nd.scale);
    }
    for (const c of nd.children || []) obj.add(buildNode(c));
    return obj;
  }

  const root = new THREE.Group();
  const sc = gltf.scenes?.[gltf.scene ?? 0];
  for (const ni of sc?.nodes || []) root.add(buildNode(ni));
  return { root, materials, textures };
}

export function loadGlb(url) {
  if (typeof window === 'undefined' || typeof fetch !== 'function') return Promise.resolve(null);
  if (!cache.has(url)) {
    const p = fetch(url)
      .then((r) => (r.ok ? r.arrayBuffer() : null))
      .then((buf) => (buf ? parseGlb(buf) : null))
      .catch(() => null);
    cache.set(url, p);
  }
  return cache.get(url);
}
