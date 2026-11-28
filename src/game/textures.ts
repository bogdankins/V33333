import * as THREE from 'three';

export interface ProceduralTextures {
  terrainMap: THREE.CanvasTexture;
  terrainNormalMap: THREE.CanvasTexture;
  terrainRoughnessMap: THREE.CanvasTexture;
  barkMap: THREE.CanvasTexture;
  barkBumpMap: THREE.CanvasTexture;
  stoneMap: THREE.CanvasTexture;
  stoneBumpMap: THREE.CanvasTexture;
  stoneRoughnessMap: THREE.CanvasTexture;
  foliageMap: THREE.CanvasTexture;
  foliageBumpMap: THREE.CanvasTexture;
  foliageRoughnessMap: THREE.CanvasTexture;
  fabricNormalMap: THREE.CanvasTexture;
  leatherNormalMap: THREE.CanvasTexture;
  contactShadowMap: THREE.CanvasTexture;
  hearthGlowMap: THREE.CanvasTexture;
  softParticleMap: THREE.CanvasTexture;
  flameSpriteMap: THREE.CanvasTexture;
  footprintMap: THREE.CanvasTexture;
  dungeonFloorMap: THREE.CanvasTexture;
  dungeonFloorNormalMap: THREE.CanvasTexture;
  dungeonFloorRoughnessMap: THREE.CanvasTexture;
  dungeonWallMap: THREE.CanvasTexture;
  dungeonWallNormalMap: THREE.CanvasTexture;
  dungeonWallRoughnessMap: THREE.CanvasTexture;
  dungeonRuneMap: THREE.CanvasTexture;
  dungeonMetalNormalMap: THREE.CanvasTexture;
  dispose: () => void;
}

function hash2(ix: number, iy: number, seed: number): number {
  let n = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041)) | 0;
  n = (n ^ (n >>> 13)) | 0;
  n = Math.imul(n, 1274126177) | 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function periodicNoise(u: number, v: number, period: number, seed: number): number {
  const x = u * period;
  const y = v * period;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);

  const ix0 = ((x0 % period) + period) % period;
  const iy0 = ((y0 % period) + period) % period;
  const ix1 = (ix0 + 1) % period;
  const iy1 = (iy0 + 1) % period;

  const n00 = hash2(ix0, iy0, seed);
  const n10 = hash2(ix1, iy0, seed);
  const n01 = hash2(ix0, iy1, seed);
  const n11 = hash2(ix1, iy1, seed);

  const nx0 = n00 + (n10 - n00) * sx;
  const nx1 = n01 + (n11 - n01) * sx;
  return nx0 + (nx1 - nx0) * sy;
}

function periodicFbm(u: number, v: number, basePeriod: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let p = basePeriod;
  for (let o = 0; o < octaves; o++) {
    sum += periodicNoise(u, v, p, seed + o * 97) * amp;
    norm += amp;
    amp *= 0.5;
    p *= 2;
  }
  return sum / norm;
}

function heightToNormalCanvas(
  heights: Float32Array,
  size: number,
  strength: number
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const data = img.data;

  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;

      const hL = heights[y * size + xm];
      const hR = heights[y * size + xp];
      const hU = heights[ym * size + x];
      const hD = heights[yp * size + x];

      const dx = (hL - hR) * strength;
      const dy = (hU - hD) * strength;
      const dz = 1.0;
      const invLen = 1 / Math.hypot(dx, dy, dz);

      const idx = (y * size + x) * 4;
      data[idx] = Math.max(0, Math.min(255, Math.round((dx * invLen * 0.5 + 0.5) * 255)));
      data[idx + 1] = Math.max(0, Math.min(255, Math.round((dy * invLen * 0.5 + 0.5) * 255)));
      data[idx + 2] = Math.max(0, Math.min(255, Math.round((dz * invLen * 0.5 + 0.5) * 255)));
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function heightToBumpCanvas(heights: Float32Array, size: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const data = img.data;
  for (let i = 0; i < size * size; i++) {
    const v = Math.max(0, Math.min(255, Math.round(heights[i] * 255)));
    const idx = i * 4;
    data[idx] = v;
    data[idx + 1] = v;
    data[idx + 2] = v;
    data[idx + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return configureNoMipTexture(tex, false);
}

function configureMap(
  tex: THREE.CanvasTexture,
  isColor: boolean,
  maxAnisotropy: number,
  disableMipmaps = false
): THREE.CanvasTexture {
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  if (isColor) {
    tex.colorSpace = THREE.SRGBColorSpace;
  }
  if (disableMipmaps) {
    tex.generateMipmaps = false;
    tex.minFilter = THREE.LinearFilter;
    tex.anisotropy = 1;
  } else {
    tex.anisotropy = Math.min(4, maxAnisotropy);
  }
  return tex;
}

function configureNoMipTexture(tex: THREE.CanvasTexture, isColor: boolean): THREE.CanvasTexture {
  tex.generateMipmaps = false;
  tex.minFilter = THREE.LinearFilter;
  if (isColor) {
    tex.colorSpace = THREE.SRGBColorSpace;
  }
  return tex;
}

export function createProceduralTextures(maxAnisotropy: number): ProceduralTextures {
  // ---------------------------------------------------------------------------
  // 1. Forest Floor PBR Suite (512x512 max for terrain)
  // ---------------------------------------------------------------------------
  const tSize = 512;
  const terrainHeight = new Float32Array(tSize * tSize);
  const tAlbedoCanvas = document.createElement('canvas');
  tAlbedoCanvas.width = tSize;
  tAlbedoCanvas.height = tSize;
  const tCtx = tAlbedoCanvas.getContext('2d')!;
  const tImg = tCtx.createImageData(tSize, tSize);

  const tRoughCanvas = document.createElement('canvas');
  tRoughCanvas.width = tSize;
  tRoughCanvas.height = tSize;
  const trCtx = tRoughCanvas.getContext('2d')!;
  const trImg = trCtx.createImageData(tSize, tSize);

  for (let y = 0; y < tSize; y++) {
    const v = y / tSize;
    for (let x = 0; x < tSize; x++) {
      const u = x / tSize;
      const macro = periodicFbm(u, v, 4, 4, 11);
      const mid = periodicFbm(u, v, 12, 3, 47);
      const micro = periodicFbm(u, v, 32, 2, 103);
      const grit = hash2(x, y, 211);
      // Wind-sculpted sastrugi snow ripples with exact integer harmonics so the tile wraps seamlessly
      const rippleWarp = periodicFbm(u, v, 4, 3, 29) * 2.8;
      const sastrugi = Math.sin((u * 4 + v * 2) * Math.PI * 2 + rippleWarp) * 0.5 + 0.5;
      const windCrest = Math.pow(sastrugi, 1.45);

      const h = macro * 0.36 + mid * 0.28 + windCrest * 0.22 + micro * 0.1 + grit * 0.04;
      terrainHeight[y * tSize + x] = h;

      // Expressive cold chalk-white drifts vs cool glacier-blue wind hollows & packed crust
      const driftMix = Math.max(0, Math.min(1, (1 - windCrest) * 0.55 + (0.55 - macro) * 1.35));
      const crustMix = Math.max(0, Math.min(1, (mid - 0.54) * 2.5));

      let r = 200 + h * 46;
      let g = 214 + h * 40;
      let b = 228 + h * 28;

      // Cool arctic ice-blue shaded troughs between snow ripples
      r = r * (1 - driftMix * 0.24) + 158 * driftMix * 0.24;
      g = g * (1 - driftMix * 0.18) + 188 * driftMix * 0.18;
      b = b * (1 - driftMix * 0.09) + 220 * driftMix * 0.09;

      // Subtle wind-exposed frosted lichen & soil flecks
      r = r * (1 - crustMix * 0.18) + 152 * crustMix * 0.18;
      g = g * (1 - crustMix * 0.16) + 162 * crustMix * 0.16;
      b = b * (1 - crustMix * 0.14) + 174 * crustMix * 0.14;

      // Crisp specular ice crystal glints
      const iceCrystal = grit > 0.91 && micro > 0.48;
      if (iceCrystal) {
        r += 22;
        g += 24;
        b += 26;
      }

      const idx = (y * tSize + x) * 4;
      tImg.data[idx] = Math.max(0, Math.min(255, Math.round(r)));
      tImg.data[idx + 1] = Math.max(0, Math.min(255, Math.round(g)));
      tImg.data[idx + 2] = Math.max(0, Math.min(255, Math.round(b)));
      tImg.data[idx + 3] = 255;

      // Roughness: soft powdery matte Carpathian snow (226..252 -> ~0.89..0.99) so firelight reflects gently without icy glare
      const roughVal = iceCrystal
        ? 216
        : Math.max(226, Math.min(252, Math.round(244 - windCrest * 12 + (macro - 0.5) * 10)));
      trImg.data[idx] = roughVal;
      trImg.data[idx + 1] = roughVal;
      trImg.data[idx + 2] = roughVal;
      trImg.data[idx + 3] = 255;
    }
  }
  tCtx.putImageData(tImg, 0, 0);
  // Subtle dry winter twigs & fallen pine needles scattered across the snow (wrapped seamlessly across borders)
  for (let i = 0; i < 1200; i++) {
    const px = hash2(i, 1, 701) * tSize;
    const py = hash2(i, 2, 709) * tSize;
    const ang = hash2(i, 3, 719) * Math.PI * 2;
    const len = 3 + hash2(i, 4, 727) * 5.0;
    const dx = Math.cos(ang) * len;
    const dy = Math.sin(ang) * len;
    tCtx.strokeStyle =
      i % 3 === 0 ? 'rgba(92, 76, 62, 0.20)' : i % 2 === 0 ? 'rgba(134, 152, 174, 0.24)' : 'rgba(244, 249, 255, 0.30)';
    tCtx.lineWidth = 1.0;
    const oxList = px + dx < 0 ? [0, tSize] : px + dx > tSize ? [0, -tSize] : [0];
    const oyList = py + dy < 0 ? [0, tSize] : py + dy > tSize ? [0, -tSize] : [0];
    for (let oi = 0; oi < oxList.length; oi++) {
      for (let oj = 0; oj < oyList.length; oj++) {
        const sx = px + oxList[oi];
        const sy = py + oyList[oj];
        tCtx.beginPath();
        tCtx.moveTo(sx, sy);
        tCtx.lineTo(sx + dx, sy + dy);
        tCtx.stroke();
      }
    }
  }

  trCtx.putImageData(trImg, 0, 0);

  const terrainMap = configureMap(new THREE.CanvasTexture(tAlbedoCanvas), true, maxAnisotropy);
  const terrainNormalMap = configureMap(
    heightToNormalCanvas(terrainHeight, tSize, 7.2),
    false,
    maxAnisotropy
  );
  const terrainRoughnessMap = configureMap(
    new THREE.CanvasTexture(tRoughCanvas),
    false,
    maxAnisotropy,
    true
  );

  // ---------------------------------------------------------------------------
  // 2. Conifer Bark Texture + Lightweight Bump Map (256x256, shared instances)
  // ---------------------------------------------------------------------------
  const bSize = 256;
  const barkHeight = new Float32Array(bSize * bSize);
  const barkCanvas = document.createElement('canvas');
  barkCanvas.width = bSize;
  barkCanvas.height = bSize;
  const bCtx = barkCanvas.getContext('2d')!;
  const bImg = bCtx.createImageData(bSize, bSize);

  const barkKnots = [
    { u: 0.24, v: 0.28, rx: 0.052, ry: 0.095 },
    { u: 0.68, v: 0.62, rx: 0.046, ry: 0.085 },
    { u: 0.48, v: 0.86, rx: 0.038, ry: 0.072 },
  ];

  for (let y = 0; y < bSize; y++) {
    const v = y / bSize;
    for (let x = 0; x < bSize; x++) {
      const u = x / bSize;
      // Vertically elongated cracks with knot-warped bark plates in warm brown-grey
      let knotMask = 0;
      let knotSwirl = 0;
      for (let k = 0; k < barkKnots.length; k++) {
        const kn = barkKnots[k];
        let du = Math.abs(u - kn.u);
        if (du > 0.5) du = 1 - du;
        let dv = Math.abs(v - kn.v);
        if (dv > 0.5) dv = 1 - dv;
        const d = Math.hypot(du / kn.rx, dv / kn.ry);
        if (d < 1.35) {
          knotSwirl += (1.35 - d) * 0.07;
          if (d < 1.0) {
            knotMask = Math.max(knotMask, 1.0 - d * d);
          }
        }
      }

      const warp = periodicFbm(u, v, 6, 3, 311) * 0.08 + knotSwirl;
      const ridge = periodicNoise((u + warp) % 1, v * 0.22, 24, 317);
      const deepCrack = Math.pow(periodicNoise((u + warp * 0.5) % 1, v * 0.16, 14, 323), 2.4);
      const plate = periodicFbm(u, v * 0.45, 14, 3, 331);
      const fiber = periodicNoise(u, v, 48, 347);
      const furrow = Math.max(
        0,
        Math.pow(ridge, 1.35) * 0.54 + plate * 0.26 + fiber * 0.12 - (1.0 - deepCrack) * 0.24 - knotMask * 0.36
      );
      barkHeight[y * bSize + x] = furrow;

      const lichen = periodicFbm(u, v, 8, 2, 359);
      const isLichen = lichen > 0.74 && furrow > 0.52 && knotMask < 0.2;

      let r = 64 + furrow * 62 - knotMask * 34;
      let g = 50 + furrow * 48 - knotMask * 28;
      let b = 42 + furrow * 38 - knotMask * 24;
      if (isLichen) {
        r = r * 0.62 + 92 * 0.38;
        g = g * 0.62 + 104 * 0.38;
        b = b * 0.62 + 94 * 0.38;
      }

      const idx = (y * bSize + x) * 4;
      bImg.data[idx] = Math.max(0, Math.min(255, Math.round(r)));
      bImg.data[idx + 1] = Math.max(0, Math.min(255, Math.round(g)));
      bImg.data[idx + 2] = Math.max(0, Math.min(255, Math.round(b)));
      bImg.data[idx + 3] = 255;
    }
  }
  bCtx.putImageData(bImg, 0, 0);

  const barkMap = configureMap(new THREE.CanvasTexture(barkCanvas), true, maxAnisotropy);
  const barkBumpMap = heightToBumpCanvas(barkHeight, bSize);

  // ---------------------------------------------------------------------------
  // 3. Chiseled Rock & Frost-Flecked Cliff Texture + Bump Map (256x256)
  // ---------------------------------------------------------------------------
  const sSize = 256;
  const stoneHeight = new Float32Array(sSize * sSize);
  const stoneCanvas = document.createElement('canvas');
  stoneCanvas.width = sSize;
  stoneCanvas.height = sSize;
  const sCtx = stoneCanvas.getContext('2d')!;
  const sImg = sCtx.createImageData(sSize, sSize);

  for (let y = 0; y < sSize; y++) {
    const v = y / sSize;
    for (let x = 0; x < sSize; x++) {
      const u = x / sSize;
      const strata = periodicFbm(u, v * 1.7, 6, 4, 401);
      const crackNoise = Math.abs(periodicFbm(u, v, 11, 3, 409) - 0.5) * 2.0;
      const crack = Math.pow(Math.min(1, crackNoise * 3.4), 0.42);
      const microCrack = Math.abs(periodicNoise(u * 1.4, v * 0.9, 24, 421) - 0.5) * 2.0;
      const grain = periodicNoise(u, v, 44, 419);
      const h = (strata * 0.58 + grain * 0.24) * crack * (0.72 + microCrack * 0.28) + 0.14 * strata;
      stoneHeight[y * sSize + x] = h;

      const frostNoise = periodicFbm(u, v, 9, 3, 433);
      const frostFleck = (frostNoise > 0.66 && h > 0.46) || (grain > 0.87 && crack > 0.55);

      let r = 74 + h * 70;
      let g = 82 + h * 72;
      let b = 92 + h * 76;

      if (crack < 0.35) {
        const dark = 0.65 + crack;
        r *= dark;
        g *= dark;
        b *= dark;
      }
      if (frostFleck) {
        const f = Math.min(1, 0.45 + (frostNoise - 0.5) * 1.4);
        r = r * (1 - f * 0.5) + 214 * f * 0.5;
        g = g * (1 - f * 0.5) + 228 * f * 0.5;
        b = b * (1 - f * 0.5) + 244 * f * 0.5;
      }

      const idx = (y * sSize + x) * 4;
      sImg.data[idx] = Math.max(0, Math.min(255, Math.round(r)));
      sImg.data[idx + 1] = Math.max(0, Math.min(255, Math.round(g)));
      sImg.data[idx + 2] = Math.max(0, Math.min(255, Math.round(b)));
      sImg.data[idx + 3] = 255;
    }
  }
  sCtx.putImageData(sImg, 0, 0);

  const stoneMap = configureMap(new THREE.CanvasTexture(stoneCanvas), true, maxAnisotropy);
  const stoneBumpMap = heightToBumpCanvas(stoneHeight, sSize);

  const sRoughCanvas = document.createElement('canvas');
  sRoughCanvas.width = sSize;
  sRoughCanvas.height = sSize;
  const srCtx = sRoughCanvas.getContext('2d')!;
  const srImg = srCtx.createImageData(sSize, sSize);
  for (let i = 0; i < sSize * sSize; i++) {
    const h = stoneHeight[i];
    // Rough matte granite (0.82..0.98) with slightly crisper frosted mineral facets
    const rv = Math.max(206, Math.min(252, Math.round(248 - h * 36)));
    const idx = i * 4;
    srImg.data[idx] = rv;
    srImg.data[idx + 1] = rv;
    srImg.data[idx + 2] = rv;
    srImg.data[idx + 3] = 255;
  }
  srCtx.putImageData(srImg, 0, 0);
  const stoneRoughnessMap = configureMap(
    new THREE.CanvasTexture(sRoughCanvas),
    false,
    maxAnisotropy,
    true
  );

  // ---------------------------------------------------------------------------
  // 4. Stylized Pine Needle & Snow-Dusted Canvas Texture + Roughness/Bump Suite (256x256)
  // ---------------------------------------------------------------------------
  const fSize = 256;
  const fHeight = new Float32Array(fSize * fSize);
  const folCanvas = document.createElement('canvas');
  folCanvas.width = fSize;
  folCanvas.height = fSize;
  const fCtx = folCanvas.getContext('2d')!;

  // Base pine canopy gradient (y=0 -> cone upper slope with shadowed overlap + snow catch; y=fSize -> outer bough fringe)
  const fGrad = fCtx.createLinearGradient(0, 0, 0, fSize);
  fGrad.addColorStop(0.0, '#183324');
  fGrad.addColorStop(0.24, '#244b34');
  fGrad.addColorStop(0.62, '#2d5c3f');
  fGrad.addColorStop(0.88, '#234932');
  fGrad.addColorStop(1.0, '#163022');
  fCtx.fillStyle = fGrad;
  fCtx.fillRect(0, 0, fSize, fSize);

  // Helper to wrap strokes seamlessly horizontally across u=0 / u=1
  const drawWrappedLine = (
    ctx: CanvasRenderingContext2D,
    x0: number,
    y0: number,
    x1: number,
    y1: number
  ) => {
    const offsets = x0 < 20 || x1 < 20 ? [0, fSize] : x0 > fSize - 20 || x1 > fSize - 20 ? [0, -fSize] : [0];
    for (let o = 0; o < offsets.length; o++) {
      const ox = offsets[o];
      ctx.beginPath();
      ctx.moveTo(x0 + ox, y0);
      ctx.lineTo(x1 + ox, y1);
      ctx.stroke();
    }
  };

  // Layer 1: Dark branchlet shadow pockets so tiered boughs have crisp visual depth
  for (let i = 0; i < 420; i++) {
    const cx = hash2(i, 1, 501) * fSize;
    const cy = hash2(i, 2, 502) * fSize;
    const len = 8 + hash2(i, 3, 504) * 14;
    const spread = (hash2(i, 4, 505) - 0.5) * 0.7;
    const ang = Math.PI * 0.5 + spread;
    fCtx.strokeStyle = 'rgba(10, 24, 17, 0.55)';
    fCtx.lineWidth = 2.4;
    drawWrappedLine(fCtx, cx, cy, cx + Math.cos(ang) * len, cy + Math.sin(ang) * len);
  }

  // Layer 2: Dense radiating spruce needle sprays (downward chevron fans like real Carpathian spruce twigs)
  for (let i = 0; i < 2200; i++) {
    const x = hash2(i, 1, 503) * fSize;
    const y = hash2(i, 2, 509) * fSize;
    const vNorm = y / fSize; // 0 = upper shelf, 1 = lower drooping tips
    const fanSide = i % 2 === 0 ? 1 : -1;
    const ang = Math.PI * 0.5 + fanSide * (0.22 + hash2(i, 3, 521) * 0.72);
    const len = 5.5 + hash2(i, 4, 523) * 9.5;
    const tone = hash2(i, 5, 541);
    fCtx.strokeStyle =
      tone > 0.78
        ? 'rgba(84, 134, 96, 0.88)'
        : tone > 0.45
          ? 'rgba(48, 94, 64, 0.90)'
          : tone > 0.18
            ? 'rgba(28, 60, 41, 0.88)'
            : 'rgba(14, 34, 23, 0.85)';
    fCtx.lineWidth = vNorm > 0.72 ? 1.5 : 1.2;
    drawWrappedLine(fCtx, x, y, x + Math.cos(ang) * len, y + Math.sin(ang) * len);
  }

  // Layer 3: Crisp patchy winter snow & rime-frost dusting settled on upper & mid bough shelves
  const fRoughCanvas = document.createElement('canvas');
  fRoughCanvas.width = fSize;
  fRoughCanvas.height = fSize;
  const frCtx = fRoughCanvas.getContext('2d')!;
  // Base high-roughness matte conifer needles (232 = ~0.91 roughness -> zero plastic sheen)
  frCtx.fillStyle = 'rgb(236, 236, 236)';
  frCtx.fillRect(0, 0, fSize, fSize);

  for (let i = 0; i < 560; i++) {
    const u = hash2(i, 1, 563);
    const v = hash2(i, 2, 569);
    // Concentrate snow patches across upper-middle shelves and frosted outer tips
    const patchNoise = periodicFbm(u, v, 5, 3, 577);
    const shelfBias = v < 0.72 ? 1.0 - v * 0.42 : (v - 0.72) * 1.1;
    if (patchNoise + shelfBias * 0.36 < 0.80) continue;
    const x = u * fSize;
    const y = v * fSize;
    const ang = Math.PI * 0.5 + (hash2(i, 3, 587) - 0.5) * 1.1;
    const len = 4.0 + hash2(i, 4, 593) * 8.5;
    const snowAlpha = Math.min(0.92, 0.42 + (patchNoise - 0.45) * 1.15);
    fCtx.strokeStyle =
      i % 3 === 0
        ? `rgba(224, 237, 248, ${snowAlpha.toFixed(2)})`
        : `rgba(182, 206, 220, ${(snowAlpha * 0.88).toFixed(2)})`;
    fCtx.lineWidth = 2.0 + hash2(i, 5, 599) * 1.6;
    drawWrappedLine(fCtx, x, y, x + Math.cos(ang) * len, y + Math.sin(ang) * len);

    // Snow/rime is slightly crisper matte (~0.82 -> 210) than deep shadowed needles (~0.96 -> 245)
    frCtx.strokeStyle = 'rgb(206, 206, 206)';
    frCtx.lineWidth = 2.6;
    drawWrappedLine(frCtx, x, y, x + Math.cos(ang) * len, y + Math.sin(ang) * len);
  }

  // Layer 4: Fine frosted needle highlights peeking through snow & branch edges
  for (let i = 0; i < 360; i++) {
    const x = hash2(i, 1, 611) * fSize;
    const y = hash2(i, 2, 617) * fSize;
    const ang = Math.PI * 0.5 + (hash2(i, 3, 619) - 0.5) * 1.3;
    const len = 3.5 + hash2(i, 4, 631) * 6.0;
    fCtx.strokeStyle = i % 2 === 0 ? 'rgba(136, 174, 152, 0.65)' : 'rgba(234, 244, 252, 0.72)';
    fCtx.lineWidth = 1.0;
    drawWrappedLine(fCtx, x, y, x + Math.cos(ang) * len, y + Math.sin(ang) * len);
  }

  const fImg = fCtx.getImageData(0, 0, fSize, fSize);
  const frImg = frCtx.getImageData(0, 0, fSize, fSize);
  for (let i = 0; i < fSize * fSize; i++) {
    const lum = (fImg.data[i * 4] * 0.25 + fImg.data[i * 4 + 1] * 0.55 + fImg.data[i * 4 + 2] * 0.20) / 255;
    fHeight[i] = lum;
    // Deep dark needle crevices -> max roughness 252 (~0.99); frosted needle tips -> ~208 (~0.82)
    const curR = frImg.data[i * 4];
    const blendedR = Math.max(204, Math.min(252, Math.round(curR * 0.6 + (252 - lum * 42) * 0.4)));
    frImg.data[i * 4] = blendedR;
    frImg.data[i * 4 + 1] = blendedR;
    frImg.data[i * 4 + 2] = blendedR;
    frImg.data[i * 4 + 3] = 255;
  }
  frCtx.putImageData(frImg, 0, 0);

  const foliageMap = configureMap(new THREE.CanvasTexture(folCanvas), true, maxAnisotropy);
  const foliageBumpMap = heightToBumpCanvas(fHeight, fSize);
  const foliageRoughnessMap = configureMap(
    new THREE.CanvasTexture(fRoughCanvas),
    false,
    maxAnisotropy,
    true
  );

  // ---------------------------------------------------------------------------
  // 5. Woven Fabric & Grained Leather Micro-Normal Maps (128x128, no mipmaps)
  // ---------------------------------------------------------------------------
  const mSize = 128;
  const fabricHeight = new Float32Array(mSize * mSize);
  const leatherHeight = new Float32Array(mSize * mSize);
  for (let y = 0; y < mSize; y++) {
    const v = y / mSize;
    for (let x = 0; x < mSize; x++) {
      const u = x / mSize;
      const warp = Math.sin(u * Math.PI * 64) * 0.5 + 0.5;
      const weft = Math.sin(v * Math.PI * 64) * 0.5 + 0.5;
      fabricHeight[y * mSize + x] = warp * 0.5 + weft * 0.5;

      const cell = periodicFbm(u, v, 24, 2, 607);
      const crease = Math.abs(periodicFbm(u, v, 8, 2, 613) - 0.5);
      leatherHeight[y * mSize + x] = cell * 0.72 + crease * 0.28;
    }
  }
  const fabricNormalMap = configureMap(
    heightToNormalCanvas(fabricHeight, mSize, 2.2),
    false,
    maxAnisotropy,
    true
  );
  const leatherNormalMap = configureMap(
    heightToNormalCanvas(leatherHeight, mSize, 3.0),
    false,
    maxAnisotropy,
    true
  );

  // ---------------------------------------------------------------------------
  // 6. Soft Radial Contact Shadow (no mipmaps needed)
  // ---------------------------------------------------------------------------
  const shadowCanvas = document.createElement('canvas');
  shadowCanvas.width = 128;
  shadowCanvas.height = 128;
  const shCtx = shadowCanvas.getContext('2d')!;
  const sGrad = shCtx.createRadialGradient(64, 64, 8, 64, 64, 62);
  sGrad.addColorStop(0, 'rgba(6, 10, 14, 0.72)');
  sGrad.addColorStop(0.58, 'rgba(6, 10, 14, 0.3)');
  sGrad.addColorStop(1, 'rgba(6, 10, 14, 0)');
  shCtx.fillStyle = sGrad;
  shCtx.fillRect(0, 0, 128, 128);
  const contactShadowMap = configureNoMipTexture(new THREE.CanvasTexture(shadowCanvas), false);

  // ---------------------------------------------------------------------------
  // 7. Warm Radial Ground Glow Around Campfire (128x128, no mipmaps)
  // ---------------------------------------------------------------------------
  const glowCanvas = document.createElement('canvas');
  glowCanvas.width = 128;
  glowCanvas.height = 128;
  const gCtx = glowCanvas.getContext('2d')!;
  const gGrad = gCtx.createRadialGradient(64, 64, 3, 64, 64, 62);
  gGrad.addColorStop(0, 'rgba(255, 176, 82, 0.9)');
  gGrad.addColorStop(0.34, 'rgba(245, 114, 34, 0.45)');
  gGrad.addColorStop(0.7, 'rgba(190, 68, 18, 0.14)');
  gGrad.addColorStop(1, 'rgba(190, 68, 18, 0)');
  gCtx.fillStyle = gGrad;
  gCtx.fillRect(0, 0, 128, 128);
  const hearthGlowMap = configureNoMipTexture(new THREE.CanvasTexture(glowCanvas), true);

  // ---------------------------------------------------------------------------
  // 8. Soft Radial Particle Sprite (no mipmaps)
  // ---------------------------------------------------------------------------
  const ptCanvas = document.createElement('canvas');
  ptCanvas.width = 64;
  ptCanvas.height = 64;
  const pCtx = ptCanvas.getContext('2d')!;
  const pGrad = pCtx.createRadialGradient(32, 32, 1, 32, 32, 30);
  pGrad.addColorStop(0, 'rgba(255, 255, 255, 1)');
  pGrad.addColorStop(0.32, 'rgba(255, 255, 255, 0.62)');
  pGrad.addColorStop(0.72, 'rgba(255, 255, 255, 0.15)');
  pGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
  pCtx.fillStyle = pGrad;
  pCtx.fillRect(0, 0, 64, 64);
  const softParticleMap = configureNoMipTexture(new THREE.CanvasTexture(ptCanvas), true);

  // ---------------------------------------------------------------------------
  // 8b. Soft Teardrop Flame Wisp Sprite (64x64, no mipmaps, zero hard edges)
  // ---------------------------------------------------------------------------
  const flCanvas = document.createElement('canvas');
  flCanvas.width = 64;
  flCanvas.height = 64;
  const flCtx = flCanvas.getContext('2d')!;
  flCtx.clearRect(0, 0, 64, 64);
  // Lower glowing flame belly
  const flBase = flCtx.createRadialGradient(32, 40, 2, 32, 38, 22);
  flBase.addColorStop(0, 'rgba(255, 255, 255, 1)');
  flBase.addColorStop(0.38, 'rgba(255, 245, 225, 0.78)');
  flBase.addColorStop(0.75, 'rgba(255, 220, 190, 0.22)');
  flBase.addColorStop(1, 'rgba(255, 200, 160, 0)');
  flCtx.fillStyle = flBase;
  flCtx.fillRect(0, 0, 64, 64);
  // Tapered upper licking flame tongue
  flCtx.save();
  flCtx.translate(32, 26);
  flCtx.scale(0.62, 1.15);
  const flTip = flCtx.createRadialGradient(0, 2, 1, 0, 0, 22);
  flTip.addColorStop(0, 'rgba(255, 255, 255, 0.9)');
  flTip.addColorStop(0.45, 'rgba(255, 240, 210, 0.45)');
  flTip.addColorStop(1, 'rgba(255, 210, 170, 0)');
  flCtx.fillStyle = flTip;
  flCtx.beginPath();
  flCtx.arc(0, 0, 22, 0, Math.PI * 2);
  flCtx.fill();
  flCtx.restore();
  const flameSpriteMap = configureNoMipTexture(new THREE.CanvasTexture(flCanvas), true);

  // ---------------------------------------------------------------------------
  // 9. Boot Footprint Decal Texture (no mipmaps)
  // ---------------------------------------------------------------------------
  const fpCanvas = document.createElement('canvas');
  fpCanvas.width = 64;
  fpCanvas.height = 64;
  const fppCtx = fpCanvas.getContext('2d')!;
  fppCtx.fillStyle = 'rgba(22, 16, 11, 0.72)';
  fppCtx.beginPath();
  fppCtx.ellipse(32, 24, 10, 15, 0, 0, Math.PI * 2);
  fppCtx.fill();
  fppCtx.beginPath();
  fppCtx.ellipse(32, 46, 8, 8, 0, 0, Math.PI * 2);
  fppCtx.fill();
  const footprintMap = configureNoMipTexture(new THREE.CanvasTexture(fpCanvas), false);

  // ---------------------------------------------------------------------------
  // 10. Dungeon Basalt Flagstone Floor PBR Suite (256x256)
  // ---------------------------------------------------------------------------
  const dfSize = 256;
  const dfHeight = new Float32Array(dfSize * dfSize);
  const dfCanvas = document.createElement('canvas');
  dfCanvas.width = dfSize;
  dfCanvas.height = dfSize;
  const dfCtx = dfCanvas.getContext('2d')!;
  const dfImg = dfCtx.createImageData(dfSize, dfSize);

  const dfRoughCanvas = document.createElement('canvas');
  dfRoughCanvas.width = dfSize;
  dfRoughCanvas.height = dfSize;
  const dfrCtx = dfRoughCanvas.getContext('2d')!;
  const dfrImg = dfrCtx.createImageData(dfSize, dfSize);

  const dfRows = 4;
  const dfCols = 4;
  for (let y = 0; y < dfSize; y++) {
    const v = y / dfSize;
    const rowF = v * dfRows;
    const rowIdx = Math.floor(rowF) % dfRows;
    const rowLocal = rowF - Math.floor(rowF);
    const stagger = (rowIdx % 2) * 0.5 + (hash2(rowIdx, 7, 811) - 0.5) * 0.16;

    for (let x = 0; x < dfSize; x++) {
      const u = x / dfSize;
      const colF = ((u + stagger + 1) % 1) * dfCols;
      const colIdx = Math.floor(colF) % dfCols;
      const colLocal = colF - Math.floor(colF);

      const tileHash = hash2(colIdx, rowIdx, 823);
      const tileTone = (tileHash - 0.5) * 0.22;
      const warp = (periodicFbm(u, v, 14, 2, 829) - 0.5) * 0.045;

      // Distance from mortar seam (bevelled slab edges)
      const edgeU = Math.min(colLocal, 1 - colLocal) + warp;
      const edgeV = Math.min(rowLocal, 1 - rowLocal) + warp * 0.8;
      const edgeDist = Math.min(edgeU, edgeV);
      const bevel = Math.max(0, Math.min(1, (edgeDist - 0.022) / 0.055));

      const stoneGrain = periodicFbm(u, v, 8, 4, 839);
      const chisel = Math.abs(periodicNoise(u * 2.2, v * 0.85, 18, 853) - 0.5) * 2;
      const puddleNoise = periodicFbm(u, v, 3, 3, 863);
      const crackNoise = Math.abs(periodicFbm(u + tileHash * 0.3, v, 9, 3, 877) - 0.5) * 2;
      const crack = crackNoise < 0.055 && bevel > 0.4 ? (0.055 - crackNoise) / 0.055 : 0;

      const slabH = (0.58 + tileTone + stoneGrain * 0.28 + chisel * 0.09) * bevel - crack * 0.25;
      const h = Math.max(0, Math.min(1, 0.14 + slabH * 0.86));
      dfHeight[y * dfSize + x] = h;

      // Cool slate-basalt base with subtle mossy/damp mineral shifts
      let r = 46 + h * 46 + tileTone * 38;
      let g = 52 + h * 48 + tileTone * 34;
      let b = 60 + h * 54 + tileTone * 32;

      // Deep dark mortar & recessed hairline cracks
      if (bevel < 0.45) {
        const m = 1 - bevel / 0.45;
        r *= 1 - m * 0.58;
        g *= 1 - m * 0.56;
        b *= 1 - m * 0.52;
      }
      if (crack > 0) {
        r *= 1 - crack * 0.52;
        g *= 1 - crack * 0.52;
        b *= 1 - crack * 0.5;
      }
      // Subtle damp lichen in mortar seams
      if (bevel < 0.5 && puddleNoise > 0.55) {
        g += 10;
        r -= 4;
      }

      const idx = (y * dfSize + x) * 4;
      dfImg.data[idx] = Math.max(0, Math.min(255, Math.round(r)));
      dfImg.data[idx + 1] = Math.max(0, Math.min(255, Math.round(g)));
      dfImg.data[idx + 2] = Math.max(0, Math.min(255, Math.round(b)));
      dfImg.data[idx + 3] = 255;

      // Roughness: polished/damp worn slate centers reflect torchlight (~82..145), mortar is matte (~238)
      const isDampPatch = puddleNoise > 0.62 && bevel > 0.45;
      const rough = isDampPatch
        ? Math.round(72 + stoneGrain * 36)
        : Math.max(105, Math.min(244, Math.round(236 - bevel * 96 + chisel * 18)));
      dfrImg.data[idx] = rough;
      dfrImg.data[idx + 1] = rough;
      dfrImg.data[idx + 2] = rough;
      dfrImg.data[idx + 3] = 255;
    }
  }
  dfCtx.putImageData(dfImg, 0, 0);
  dfrCtx.putImageData(dfrImg, 0, 0);

  const dungeonFloorMap = configureMap(new THREE.CanvasTexture(dfCanvas), true, maxAnisotropy);
  const dungeonFloorNormalMap = configureMap(
    heightToNormalCanvas(dfHeight, dfSize, 5.8),
    false,
    maxAnisotropy
  );
  const dungeonFloorRoughnessMap = configureMap(
    new THREE.CanvasTexture(dfRoughCanvas),
    false,
    maxAnisotropy,
    true
  );

  // ---------------------------------------------------------------------------
  // 11. Dungeon Crypt Ashlar Wall Masonry PBR Suite (256x256)
  // ---------------------------------------------------------------------------
  const dwSize = 256;
  const dwHeight = new Float32Array(dwSize * dwSize);
  const dwCanvas = document.createElement('canvas');
  dwCanvas.width = dwSize;
  dwCanvas.height = dwSize;
  const dwCtx = dwCanvas.getContext('2d')!;
  const dwImg = dwCtx.createImageData(dwSize, dwSize);

  const dwRoughCanvas = document.createElement('canvas');
  dwRoughCanvas.width = dwSize;
  dwRoughCanvas.height = dwSize;
  const dwrCtx = dwRoughCanvas.getContext('2d')!;
  const dwrImg = dwrCtx.createImageData(dwSize, dwSize);

  const dwCourses = 6;
  const dwBlocksPerCourse = 3;
  for (let y = 0; y < dwSize; y++) {
    const v = y / dwSize;
    const courseF = v * dwCourses;
    const courseIdx = Math.floor(courseF) % dwCourses;
    const courseLocal = courseF - Math.floor(courseF);
    const courseShift = (courseIdx % 2) * 0.5;
    // Lower wall dampness gradient + upper soot gradient (note v=0 is top on CanvasTexture)
    const dampGradient = Math.pow(Math.max(0, v - 0.55) / 0.45, 1.3);
    const sootGradient = Math.pow(Math.max(0, 0.35 - v) / 0.35, 1.2);

    for (let x = 0; x < dwSize; x++) {
      const u = x / dwSize;
      const blockF = ((u + courseShift + 1) % 1) * dwBlocksPerCourse;
      const blockIdx = Math.floor(blockF) % dwBlocksPerCourse;
      const blockLocal = blockF - Math.floor(blockF);
      const bSeed = hash2(blockIdx, courseIdx, 911);

      const warp = (periodicFbm(u, v, 12, 2, 919) - 0.5) * 0.032;
      const edgeU = Math.min(blockLocal, 1 - blockLocal) + warp;
      const edgeV = Math.min(courseLocal, 1 - courseLocal) + warp * 0.7;
      const edge = Math.min(edgeU, edgeV);
      const faceBevel = Math.max(0, Math.min(1, (edge - 0.024) / 0.065));

      const roughHewn = periodicFbm(u, v, 7, 4, 929);
      const striations = periodicNoise(u * 3.0, v, 16, 941);
      const drip = periodicFbm(u * 2.5, v * 0.35, 10, 3, 953);

      // Subtle carved diamond relief along course 1 (frieze band near top)
      let frieze = 0;
      if (courseIdx === 1 && courseLocal > 0.28 && courseLocal < 0.72) {
        const tri = Math.abs(((u * 12) % 1) - 0.5) + Math.abs(courseLocal - 0.5) * 1.1;
        if (tri < 0.36 && tri > 0.2) frieze = 0.14;
      }

      const h = Math.max(
        0,
        Math.min(
          1,
          0.12 +
            faceBevel * (0.52 + (bSeed - 0.5) * 0.16 + roughHewn * 0.28 + striations * 0.08) +
            frieze
        )
      );
      dwHeight[y * dwSize + x] = h;

      let r = 54 + h * 52 + (bSeed - 0.5) * 20;
      let g = 58 + h * 53 + (bSeed - 0.5) * 18;
      let b = 66 + h * 58 + (bSeed - 0.5) * 16;

      // Mortar & soot streaks
      if (faceBevel < 0.4) {
        const m = 1 - faceBevel / 0.4;
        r *= 1 - m * 0.58;
        g *= 1 - m * 0.58;
        b *= 1 - m * 0.55;
      }
      if (drip > 0.58) {
        const d = (drip - 0.58) * 1.4 * (0.35 + dampGradient * 0.65);
        r *= 1 - d * 0.42;
        g *= 1 - d * 0.34;
        b *= 1 - d * 0.38;
      }
      const darken = dampGradient * 0.24 + sootGradient * 0.28;
      r *= 1 - darken;
      g *= 1 - darken;
      b *= 1 - darken * 0.9;

      const idx = (y * dwSize + x) * 4;
      dwImg.data[idx] = Math.max(0, Math.min(255, Math.round(r)));
      dwImg.data[idx + 1] = Math.max(0, Math.min(255, Math.round(g)));
      dwImg.data[idx + 2] = Math.max(0, Math.min(255, Math.round(b)));
      dwImg.data[idx + 3] = 255;

      const rough = Math.max(
        118,
        Math.min(246, Math.round(234 - faceBevel * 66 - dampGradient * 45 + striations * 14))
      );
      dwrImg.data[idx] = rough;
      dwrImg.data[idx + 1] = rough;
      dwrImg.data[idx + 2] = rough;
      dwrImg.data[idx + 3] = 255;
    }
  }
  dwCtx.putImageData(dwImg, 0, 0);
  dwrCtx.putImageData(dwrImg, 0, 0);

  const dungeonWallMap = configureMap(new THREE.CanvasTexture(dwCanvas), true, maxAnisotropy);
  const dungeonWallNormalMap = configureMap(
    heightToNormalCanvas(dwHeight, dwSize, 6.0),
    false,
    maxAnisotropy
  );
  const dungeonWallRoughnessMap = configureMap(
    new THREE.CanvasTexture(dwRoughCanvas),
    false,
    maxAnisotropy,
    true
  );

  // ---------------------------------------------------------------------------
  // 12. Carved Nordic Medallion Texture & Hammered Metal Normal Map (256x256 / 128x128)
  // ---------------------------------------------------------------------------
  const drSize = 256;
  const drCanvas = document.createElement('canvas');
  drCanvas.width = drSize;
  drCanvas.height = drSize;
  const drCtx = drCanvas.getContext('2d')!;
  drCtx.fillStyle = '#252b34';
  drCtx.fillRect(0, 0, drSize, drSize);

  const cx = drSize / 2;
  const cy = drSize / 2;
  const radGrad = drCtx.createRadialGradient(cx, cy, 8, cx, cy, 124);
  radGrad.addColorStop(0, '#1d3242');
  radGrad.addColorStop(0.55, '#2b323d');
  radGrad.addColorStop(1, '#181c22');
  drCtx.fillStyle = radGrad;
  drCtx.beginPath();
  drCtx.arc(cx, cy, 124, 0, Math.PI * 2);
  drCtx.fill();

  // Concentric carved stone & bronze-inlay rings
  drCtx.strokeStyle = '#536275';
  drCtx.lineWidth = 6;
  drCtx.beginPath();
  drCtx.arc(cx, cy, 114, 0, Math.PI * 2);
  drCtx.stroke();

  drCtx.strokeStyle = '#38bdf8';
  drCtx.lineWidth = 2.5;
  drCtx.beginPath();
  drCtx.arc(cx, cy, 94, 0, Math.PI * 2);
  drCtx.stroke();

  drCtx.strokeStyle = '#9aa8ba';
  drCtx.lineWidth = 3;
  drCtx.beginPath();
  drCtx.arc(cx, cy, 66, 0, Math.PI * 2);
  drCtx.stroke();

  // 8-point Nordic compass star + rune ticks around outer band
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    const innerR = i % 2 === 0 ? 72 : 82;
    const outerR = 110;
    drCtx.strokeStyle = i % 2 === 0 ? '#7dd3fc' : '#64748b';
    drCtx.lineWidth = i % 2 === 0 ? 2.5 : 1.8;
    drCtx.beginPath();
    drCtx.moveTo(cx + Math.cos(a) * innerR, cy + Math.sin(a) * innerR);
    drCtx.lineTo(cx + Math.cos(a) * outerR, cy + Math.sin(a) * outerR);
    drCtx.stroke();
  }
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    drCtx.strokeStyle = '#c29b4a';
    drCtx.lineWidth = 3;
    drCtx.beginPath();
    drCtx.moveTo(cx, cy);
    drCtx.lineTo(cx + Math.cos(a) * 58, cy + Math.sin(a) * 58);
    drCtx.stroke();
  }
  drCtx.fillStyle = '#38bdf8';
  drCtx.beginPath();
  drCtx.arc(cx, cy, 12, 0, Math.PI * 2);
  drCtx.fill();

  const dungeonRuneMap = configureMap(
    new THREE.CanvasTexture(drCanvas),
    true,
    maxAnisotropy,
    true
  );

  const dmSize = 128;
  const dmHeight = new Float32Array(dmSize * dmSize);
  for (let y = 0; y < dmSize; y++) {
    const v = y / dmSize;
    for (let x = 0; x < dmSize; x++) {
      const u = x / dmSize;
      const hammer = periodicFbm(u, v, 14, 3, 971);
      const brush = periodicNoise(u * 0.5, v * 2.5, 24, 983);
      dmHeight[y * dmSize + x] = hammer * 0.72 + brush * 0.28;
    }
  }
  const dungeonMetalNormalMap = configureMap(
    heightToNormalCanvas(dmHeight, dmSize, 3.8),
    false,
    maxAnisotropy,
    true
  );

  return {
    terrainMap,
    terrainNormalMap,
    terrainRoughnessMap,
    barkMap,
    barkBumpMap,
    stoneMap,
    stoneBumpMap,
    stoneRoughnessMap,
    foliageMap,
    foliageBumpMap,
    foliageRoughnessMap,
    fabricNormalMap,
    leatherNormalMap,
    contactShadowMap,
    hearthGlowMap,
    softParticleMap,
    flameSpriteMap,
    footprintMap,
    dungeonFloorMap,
    dungeonFloorNormalMap,
    dungeonFloorRoughnessMap,
    dungeonWallMap,
    dungeonWallNormalMap,
    dungeonWallRoughnessMap,
    dungeonRuneMap,
    dungeonMetalNormalMap,
    dispose: () => {
      terrainMap.dispose();
      terrainNormalMap.dispose();
      terrainRoughnessMap.dispose();
      barkMap.dispose();
      barkBumpMap.dispose();
      stoneMap.dispose();
      stoneBumpMap.dispose();
      stoneRoughnessMap.dispose();
      foliageMap.dispose();
      foliageBumpMap.dispose();
      foliageRoughnessMap.dispose();
      fabricNormalMap.dispose();
      leatherNormalMap.dispose();
      contactShadowMap.dispose();
      hearthGlowMap.dispose();
      softParticleMap.dispose();
      flameSpriteMap.dispose();
      footprintMap.dispose();
      dungeonFloorMap.dispose();
      dungeonFloorNormalMap.dispose();
      dungeonFloorRoughnessMap.dispose();
      dungeonWallMap.dispose();
      dungeonWallNormalMap.dispose();
      dungeonWallRoughnessMap.dispose();
      dungeonRuneMap.dispose();
      dungeonMetalNormalMap.dispose();
    },
  };
}
