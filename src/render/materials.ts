/** Physically based materials for the piano and room. Textures: Poly Haven (CC0) + procedural. */
import * as THREE from 'three';

const loader = new THREE.TextureLoader();
function tex(url: string, srgb: boolean, repeat: [number, number] = [1, 1], aniso = 16): THREE.Texture {
  const t = loader.load(url);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat[0], repeat[1]);
  t.anisotropy = aniso;
  return t;
}

/** Tiny deterministic value-noise canvas texture (for ivory grain, felt, lacquer micro-variation). */
function noiseTexture(size: number, seed: number, octaves: number, contrast: number, stretch: [number, number] = [1, 1]): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  const img = g.createImageData(size, size);
  let s = seed;
  const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  const grid: number[][] = [];
  const G = 64;
  for (let i = 0; i < G; i++) { grid.push([]); for (let j = 0; j < G; j++) grid[i].push(rnd()); }
  const smooth = (t: number) => t * t * (3 - 2 * t);
  const val = (x: number, y: number) => {
    const xi = Math.floor(x), yi = Math.floor(y), xf = smooth(x - xi), yf = smooth(y - yi);
    const a = grid[((xi % G) + G) % G][((yi % G) + G) % G], b = grid[(((xi + 1) % G) + G) % G][((yi % G) + G) % G];
    const cc = grid[((xi % G) + G) % G][(((yi + 1) % G) + G) % G], d = grid[(((xi + 1) % G) + G) % G][(((yi + 1) % G) + G) % G];
    return a + (b - a) * xf + (cc - a) * yf + (a - b - cc + d) * xf * yf;
  };
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let v = 0, amp = 0.5, f = 4 / size;
    for (let o = 0; o < octaves; o++) { v += amp * val(x * f * stretch[0] * (G / 4), y * f * stretch[1] * (G / 4)); amp *= 0.5; f *= 2; }
    const n = Math.max(0, Math.min(255, 128 + (v - 0.5) * 255 * contrast));
    const i = 4 * (y * size + x);
    img.data[i] = img.data[i + 1] = img.data[i + 2] = n; img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

export interface PianoMaterials {
  lacquer: THREE.MeshPhysicalMaterial;
  lacquerInner: THREE.MeshPhysicalMaterial;
  ivory: THREE.MeshPhysicalMaterial;
  ebony: THREE.MeshPhysicalMaterial;
  keyWood: THREE.MeshStandardMaterial;
  felt: THREE.MeshPhysicalMaterial;
  hammerFelt: THREE.MeshStandardMaterial;
  moulding: THREE.MeshStandardMaterial;
  buckskin: THREE.MeshStandardMaterial;
  damperHead: THREE.MeshStandardMaterial;
  wood: THREE.MeshStandardMaterial;
  spruce: THREE.MeshStandardMaterial;
  brass: THREE.MeshPhysicalMaterial;
  plate: THREE.MeshPhysicalMaterial;
  steel: THREE.MeshStandardMaterial;
  copper: THREE.MeshStandardMaterial;
  floor: THREE.MeshStandardMaterial;
  bench: THREE.MeshPhysicalMaterial;
  benchTop: THREE.MeshPhysicalMaterial;
}

export function createMaterials(): PianoMaterials {
  const ivoryGrain = noiseTexture(256, 7, 5, 0.18, [0.25, 3]);
  const micro = noiseTexture(256, 11, 4, 0.5);
  const lacquer = new THREE.MeshPhysicalMaterial({
    color: 0x010101, roughness: 0.6, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.018,
    specularIntensity: 0.2, envMapIntensity: 0.9,
  });
  const lacquerInner = lacquer.clone();
  lacquerInner.clearcoatRoughness = 0.08;
  const ivory = new THREE.MeshPhysicalMaterial({
    color: 0xe2d9c6, roughness: 0.34, metalness: 0, clearcoat: 0.3, clearcoatRoughness: 0.2, vertexColors: true,
    roughnessMap: ivoryGrain, sheen: 0.25, sheenColor: new THREE.Color(0xfff6e6), sheenRoughness: 0.6,
    specularIntensity: 0.6,
  });
  const ebony = new THREE.MeshPhysicalMaterial({
    color: 0x060606, roughness: 0.55, metalness: 0, clearcoat: 0.05, clearcoatRoughness: 0.4, roughnessMap: micro, vertexColors: true,
  });
  const keyWood = new THREE.MeshStandardMaterial({ color: 0xd9c49f, roughness: 0.8 });
  const felt = new THREE.MeshPhysicalMaterial({ color: 0x3a0d11, roughness: 1, sheen: 0.8, sheenColor: new THREE.Color(0x6a2a30), sheenRoughness: 0.8 });
  const hammerFelt = new THREE.MeshStandardMaterial({ color: 0xe6e0d2, roughness: 1 });
  const moulding = new THREE.MeshStandardMaterial({ color: 0xb98955, roughness: 0.55 });
  const buckskin = new THREE.MeshStandardMaterial({ color: 0x6e5236, roughness: 0.95 });
  const damperHead = new THREE.MeshStandardMaterial({ color: 0x1a120c, roughness: 0.45 });
  const wood = new THREE.MeshStandardMaterial({
    map: tex('/tex/fine_grained_wood_diff_2k.jpg', true, [1, 1]),
    roughnessMap: tex('/tex/fine_grained_wood_rough_2k.jpg', false),
    normalMap: tex('/tex/fine_grained_wood_nor_gl_2k.jpg', false),
    color: 0xc8a070, roughness: 0.75,
  });
  const spruce = new THREE.MeshStandardMaterial({
    map: tex('/tex/fine_grained_wood_diff_2k.jpg', true, [2, 1]), color: 0xf0d9a8, roughness: 0.6,
    normalMap: tex('/tex/fine_grained_wood_nor_gl_2k.jpg', false, [2, 1]),
  });
  const brass = new THREE.MeshPhysicalMaterial({ color: 0x6a4c1e, metalness: 1, roughness: 0.3, clearcoat: 0.2 });
  const plate = new THREE.MeshPhysicalMaterial({ color: 0x8f6a2c, metalness: 0.8, roughness: 0.36, clearcoat: 0.4, clearcoatRoughness: 0.25 });
  const steel = new THREE.MeshStandardMaterial({ color: 0xd8d8d8, metalness: 1, roughness: 0.25 });
  const copper = new THREE.MeshStandardMaterial({ color: 0xb06a3a, metalness: 1, roughness: 0.35 });
  const floor = new THREE.MeshStandardMaterial({
    map: tex('/tex/herringbone_parquet_diff_2k.jpg', true, [9, 9]),
    normalMap: tex('/tex/herringbone_parquet_nor_gl_2k.jpg', false, [9, 9]),
    normalScale: new THREE.Vector2(0.5, 0.5),
    color: 0x857464, roughness: 0.5, transparent: true, envMapIntensity: 0.7,
  });
  // break up the visible tiling of the parquet with a low-frequency brightness/roughness variation
  const macro = noiseTexture(256, 23, 4, 1.4);
  floor.onBeforeCompile = (sh) => {
    sh.uniforms.macroMap = { value: macro };
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D macroMap;')
      .replace('#include <map_fragment>', '#include <map_fragment>\n float mv = texture2D(macroMap, vMapUv * 0.043).r; diffuseColor.rgb *= mix(0.78, 1.18, mv);')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n roughnessFactor *= mix(0.8, 1.15, texture2D(macroMap, vMapUv * 0.031 + 0.5).r);');
  };
  const bench = new THREE.MeshPhysicalMaterial({ color: 0x050505, roughness: 0.35, clearcoat: 1, clearcoatRoughness: 0.06 });
  const benchTop = new THREE.MeshPhysicalMaterial({ color: 0x111111, roughness: 0.7, sheen: 0.6, sheenColor: new THREE.Color(0x333333), sheenRoughness: 0.5 });
  return { lacquer, lacquerInner, ivory, ebony, keyWood, felt, hammerFelt, moulding, buckskin, damperHead, wood, spruce, brass, plate, steel, copper, floor, bench, benchTop };
}
