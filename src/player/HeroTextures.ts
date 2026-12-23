import * as THREE from 'three';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D context unavailable for character PBR textures');
  return [canvas, ctx];
}

export interface HeroTexturePack {
  faceMap: THREE.CanvasTexture;
  faceBump: THREE.CanvasTexture;
  faceRoughness: THREE.CanvasTexture;
  irisMap: THREE.CanvasTexture;
  hairMap: THREE.CanvasTexture;
  hairBump: THREE.CanvasTexture;
  coatMap: THREE.CanvasTexture;
  coatBump: THREE.CanvasTexture;
  leatherMap: THREE.CanvasTexture;
  leatherBump: THREE.CanvasTexture;
  dispose: () => void;
}

/**
 * Refines the photogrammetric AvatarHead 1K diffuse texture in-place on an offscreen canvas
 * so the protagonist reads as a seasoned, wise ~40-year-old master cartographer in his prime:
 * - shifts youthful ginger hair & beard to rich dark espresso-chestnut,
 * - adds distinguished silver-grey temple streaks & subtle salt-and-pepper beard weathering,
 * - deepens and straightens the brow line for composed authority,
 * - warms the pale youthful complexion into subtle sun-weathered maritime skin.
 */
export function createMaturedHeadTexture(sourceTex: THREE.Texture | null): THREE.CanvasTexture | null {
  if (!sourceTex || !sourceTex.image) return null;
  const img = sourceTex.image as HTMLImageElement | HTMLCanvasElement | ImageBitmap;
  const w = (img as HTMLImageElement).naturalWidth || (img as HTMLCanvasElement).width || 1024;
  const h = (img as HTMLImageElement).naturalHeight || (img as HTMLCanvasElement).height || 1024;
  if (!w || !h) return null;

  const [canvas, ctx] = makeCanvas(w, h);
  ctx.drawImage(img as CanvasImageSource, 0, 0, w, h);

  const imgData = ctx.getImageData(0, 0, w, h);
  const d = imgData.data;
  const orig = new Uint8ClampedArray(d);
  const rand = mulberry32(4207);

  const smoothstep = (e0: number, e1: number, x: number): number => {
    const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
    return t * t * (3 - 2 * t);
  };

  // Pass 1: Gently symmetrize & even out the mustache and jaw beard zones (eliminates left/right scan patchiness!)
  for (let y = 0; y < h; y++) {
    const v = y / h;
    if (v < 0.41 || v > 0.70) continue;
    for (let x = 0; x < w; x++) {
      const u = x / w;
      if (u < 0.25 || u > 0.75) continue;

      // Clean feathered lip exclusion mask so natural lips stay untouched
      const lipDist = Math.hypot((u - 0.5) / 0.068, (v - 0.52) / 0.028);
      const lipMask = 1 - smoothstep(0.75, 1.25, lipDist);

      // Soft U-shaped beard + mustache symmetry envelope
      const beardOval = Math.hypot((u - 0.5) / 0.225, (v - 0.56) / 0.135);
      const mustacheOval = Math.hypot((u - 0.5) / 0.105, (v - 0.492) / 0.042);
      const symZone = Math.max(1 - smoothstep(0.7, 1.05, beardOval), 1 - smoothstep(0.65, 1.05, mustacheOval)) * (1 - lipMask);

      if (symZone <= 0.01) continue;

      const idx = (y * w + x) * 4;
      const mx = Math.max(0, Math.min(w - 1, w - 1 - x));
      const midx = (y * w + mx) * 4;

      // Blend slightly toward the darker/fuller twin in sparse mustache/cheek gaps so density looks groomed & even
      const l1 = orig[idx]! * 0.3 + orig[idx + 1]! * 0.59 + orig[idx + 2]! * 0.11;
      const l2 = orig[midx]! * 0.3 + orig[midx + 1]! * 0.59 + orig[midx + 2]! * 0.11;
      const mirrorWeight = (l2 < l1 ? 0.62 : 0.38) * symZone;

      d[idx] = Math.round(orig[idx]! * (1 - mirrorWeight) + orig[midx]! * mirrorWeight);
      d[idx + 1] = Math.round(orig[idx + 1]! * (1 - mirrorWeight) + orig[midx + 1]! * mirrorWeight);
      d[idx + 2] = Math.round(orig[idx + 2]! * (1 - mirrorWeight) + orig[midx + 2]! * mirrorWeight);
    }
  }

  // Pass 2: Smooth continuous hair/beard/skin maturation (ZERO hard binary threshold edges!)
  for (let y = 0; y < h; y++) {
    const v = y / h;
    for (let x = 0; x < w; x++) {
      const u = x / w;
      const idx = (y * w + x) * 4;
      let r = d[idx]!;
      let g = d[idx + 1]!;
      let b = d[idx + 2]!;

      const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      const redness = (r - b) / 255;

      // Soft masks for anatomical UV zones
      const dxFace = (u - 0.5) / 0.23;
      const dyFace = (v - 0.37) / 0.24;
      const faceDist = Math.hypot(dxFace, dyFace);
      const scalpMask = smoothstep(0.92, 1.08, faceDist) * (1 - smoothstep(0.58, 0.66, v));

      const lipDist = Math.hypot((u - 0.5) / 0.07, (v - 0.52) / 0.029);
      const lipMask = 1 - smoothstep(0.75, 1.28, lipDist);

      const beardOval = Math.hypot((u - 0.5) / 0.23, (v - 0.565) / 0.135);
      const mustacheOval = Math.hypot((u - 0.5) / 0.105, (v - 0.492) / 0.042);
      const beardZoneMask =
        Math.max(1 - smoothstep(0.75, 1.08, beardOval), 1 - smoothstep(0.68, 1.08, mustacheOval)) *
        (1 - lipMask);

      const leftBrowMask = 1 - smoothstep(0.65, 1.1, Math.hypot((u - 0.408) / 0.058, (v - 0.285) / 0.028));
      const rightBrowMask = 1 - smoothstep(0.65, 1.1, Math.hypot((u - 0.592) / 0.058, (v - 0.285) / 0.028));
      const browMask = Math.max(leftBrowMask, rightBrowMask);

      const leftTempleDist = Math.hypot((u - 0.265) / 0.055, (v - 0.34) / 0.095);
      const rightTempleDist = Math.hypot((u - 0.735) / 0.055, (v - 0.34) / 0.095);
      const templeSilverMask = Math.max(0, 1 - Math.min(leftTempleDist, rightTempleDist));

      // Continuous feathered hair probability (completely eliminates harsh patchy dark/light cutouts!)
      const scalpHairW = scalpMask * smoothstep(0.72, 0.48, lum) * smoothstep(0.05, 0.16, redness);
      const beardHairW = beardZoneMask * smoothstep(0.73, 0.46, lum) * smoothstep(0.09, 0.22, redness);
      const browHairW = browMask * smoothstep(0.7, 0.46, lum) * smoothstep(0.06, 0.18, redness);
      const hairW = Math.min(1, Math.max(scalpHairW, beardHairW, browHairW));

      // Sun-weathered warm olive-bronze skin target
      const skinR = r * 0.955;
      const skinG = g * 0.94;
      const skinB = b * 0.905;

      // Rich uniform dark espresso-chestnut hair/beard target
      const darkFactor = beardHairW > scalpHairW ? 0.67 : 0.58;
      let hairR = r * darkFactor * 0.87;
      let hairG = g * darkFactor * 0.92;
      let hairB = b * darkFactor * 1.09;

      // Evenly reinforce subtle mustache & chin tone so both sides read equally dense and well-groomed
      if (beardZoneMask > 0.15) {
        const groomEven = beardZoneMask * 0.14 * smoothstep(0.74, 0.5, lum);
        hairR = hairR * (1 - groomEven) + 74 * groomEven;
        hairG = hairG * (1 - groomEven) + 52 * groomEven;
        hairB = hairB * (1 - groomEven) + 39 * groomEven;
      }

      // Distinguished silver-grey weathering streaks at the temples
      if (templeSilverMask > 0.05 && scalpHairW > 0.2) {
        const streakNoise = Math.sin(y * 0.45 + x * 0.12) * 0.5 + 0.5;
        const silverMix = templeSilverMask * (0.24 + 0.34 * streakNoise) * (0.65 + rand() * 0.35);
        const silverLum = 152 + streakNoise * 32;
        hairR = hairR * (1 - silverMix) + silverLum * silverMix;
        hairG = hairG * (1 - silverMix) + (silverLum + 2) * silverMix;
        hairB = hairB * (1 - silverMix) + (silverLum + 8) * silverMix;
      }

      // Subtle, evenly distributed salt-and-pepper flecks strictly along lower jaw edges (not patchy on mustache!)
      if (beardHairW > 0.55 && v > 0.56 && Math.abs(u - 0.5) > 0.085 && rand() < 0.03) {
        const pepper = 0.32;
        hairR = hairR * (1 - pepper) + 165 * pepper;
        hairG = hairG * (1 - pepper) + 165 * pepper;
        hairB = hairB * (1 - pepper) + 170 * pepper;
      }

      r = skinR * (1 - hairW) + hairR * hairW;
      g = skinG * (1 - hairW) + hairG * hairW;
      b = skinB * (1 - hairW) + hairB * hairW;

      d[idx] = Math.max(0, Math.min(255, Math.round(r)));
      d[idx + 1] = Math.max(0, Math.min(255, Math.round(g)));
      d[idx + 2] = Math.max(0, Math.min(255, Math.round(b)));
    }
  }

  ctx.putImageData(imgData, 0, 0);

  // Subtle sculpted character depth: faint glabella focus lines, forehead creases & cheekbone definition
  ctx.save();
  ctx.strokeStyle = 'rgba(72, 46, 32, 0.14)';
  ctx.lineWidth = Math.max(1.5, w * 0.002);
  ctx.beginPath();
  ctx.moveTo(w * 0.489, h * 0.278);
  ctx.lineTo(w * 0.487, h * 0.306);
  ctx.moveTo(w * 0.511, h * 0.278);
  ctx.lineTo(w * 0.513, h * 0.306);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(78, 52, 36, 0.09)';
  ctx.lineWidth = Math.max(1.2, w * 0.0016);
  for (const fy of [0.205, 0.228]) {
    ctx.beginPath();
    ctx.moveTo(w * 0.39, h * fy);
    ctx.quadraticCurveTo(w * 0.5, h * (fy - 0.005), w * 0.61, h * fy);
    ctx.stroke();
  }

  // Subtle weathered cheekbone hollow & jaw definition
  const leftCheek = ctx.createRadialGradient(w * 0.34, h * 0.42, 4, w * 0.34, h * 0.42, w * 0.065);
  leftCheek.addColorStop(0, 'rgba(65, 42, 28, 0.11)');
  leftCheek.addColorStop(1, 'rgba(65, 42, 28, 0)');
  ctx.fillStyle = leftCheek;
  ctx.fillRect(w * 0.26, h * 0.34, w * 0.16, h * 0.16);

  const rightCheek = ctx.createRadialGradient(w * 0.66, h * 0.42, 4, w * 0.66, h * 0.42, w * 0.065);
  rightCheek.addColorStop(0, 'rgba(65, 42, 28, 0.11)');
  rightCheek.addColorStop(1, 'rgba(65, 42, 28, 0)');
  ctx.fillStyle = rightCheek;
  ctx.fillRect(w * 0.58, h * 0.34, w * 0.16, h * 0.16);
  ctx.restore();

  const outTex = new THREE.CanvasTexture(canvas);
  outTex.flipY = sourceTex.flipY;
  outTex.colorSpace = THREE.SRGBColorSpace;
  outTex.wrapS = sourceTex.wrapS;
  outTex.wrapT = sourceTex.wrapT;
  outTex.anisotropy = 8;
  outTex.needsUpdate = true;
  return outTex;
}

/**
 * Generates high-resolution UV-aligned PBR textures for the protagonist:
 * - 1024x1024 human face skin with anatomical 3-zone vascular color (golden forehead,
 *   rosy cheeks/nose/ears, cooler jaw + natural fine stubble), dermal pores, lips,
 *   periorbital shading, and T-zone specular roughness map.
 * - 512x512 detailed human iris (radial stroma fibers, dark limbal ring, warm hazel flecks).
 * - Strand-textured layered hair, woven wool expedition coat, and weathered leather.
 */
export function buildHeroTextures(): HeroTexturePack {
  const { faceMap, faceBump, faceRoughness } = createFaceTextures();
  const irisMap = createIrisTexture();
  const { hairMap, hairBump } = createHairTextures();
  const { coatMap, coatBump } = createFabricTextures(412, '#1f2d3b', '#141e28', 2.4);
  const { coatMap: leatherMap, coatBump: leatherBump } = createLeatherTextures();

  return {
    faceMap,
    faceBump,
    faceRoughness,
    irisMap,
    hairMap,
    hairBump,
    coatMap,
    coatBump,
    leatherMap,
    leatherBump,
    dispose: () => {
      faceMap.dispose();
      faceBump.dispose();
      faceRoughness.dispose();
      irisMap.dispose();
      hairMap.dispose();
      hairBump.dispose();
      coatMap.dispose();
      coatBump.dispose();
      leatherMap.dispose();
      leatherBump.dispose();
    },
  };
}

/**
 * Exact UV layout matching buildAnatomicalHeadGeometry():
 * u = 0.5 -> face centerline (-Z), u = 0.25/0.75 -> ears, u = 0/1 -> back of skull
 * v = 0.0 -> crown, 0.36 -> brows, 0.43 -> eyes, 0.56 -> nose tip, 0.65 -> lip seam,
 * 0.75 -> chin, 0.84..1.0 -> neck & throat
 */
function createFaceTextures(): {
  faceMap: THREE.CanvasTexture;
  faceBump: THREE.CanvasTexture;
  faceRoughness: THREE.CanvasTexture;
} {
  const S = 1024;
  const rand = mulberry32(8842);
  const [cCanvas, cCtx] = makeCanvas(S, S);
  const [bCanvas, bCtx] = makeCanvas(S, S);
  const [rCanvas, rCtx] = makeCanvas(S, S);

  // Base sun-weathered natural maritime adventurer skin tone
  const baseGrad = cCtx.createLinearGradient(0, 0, 0, S);
  baseGrad.addColorStop(0.0, '#c89b79');
  baseGrad.addColorStop(0.32, '#d5a885'); // slightly golden forehead
  baseGrad.addColorStop(0.56, '#d39f7e'); // mid-face warmth
  baseGrad.addColorStop(0.82, '#c59678'); // cooler jaw
  baseGrad.addColorStop(1.0, '#b58769');  // shadowed neck
  cCtx.fillStyle = baseGrad;
  cCtx.fillRect(0, 0, S, S);

  // Neutral bump & skin roughness base (0.64 matte dermal baseline)
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, S, S);
  rCtx.fillStyle = '#a8a8a8';
  rCtx.fillRect(0, 0, S, S);

  const softBlob = (
    ctx: CanvasRenderingContext2D,
    u: number,
    v: number,
    ru: number,
    rv: number,
    innerColor: string,
    outerColor: string
  ) => {
    ctx.save();
    ctx.translate(u * S, v * S);
    ctx.scale(ru * S, rv * S);
    const g = ctx.createRadialGradient(0, 0, 0.05, 0, 0, 1);
    g.addColorStop(0, innerColor);
    g.addColorStop(1, outerColor);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, 1, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  };

  // --- 1. ARTIST'S 3-ZONE FACIAL VASCULAR & MELANIN SUBSURFACE VARIATION ---
  // Warm rosy cheeks & cheekbones (hemoglobin blush)
  softBlob(cCtx, 0.405, 0.505, 0.075, 0.065, 'rgba(186, 86, 70, 0.24)', 'rgba(186, 86, 70, 0)');
  softBlob(cCtx, 0.595, 0.505, 0.075, 0.065, 'rgba(186, 86, 70, 0.24)', 'rgba(186, 86, 70, 0)');
  // Warm vascular tint across nasal bridge & nose tip
  softBlob(cCtx, 0.5, 0.54, 0.042, 0.065, 'rgba(192, 92, 72, 0.25)', 'rgba(192, 92, 72, 0)');
  // Subtle forehead sun warmth & temple coolness
  softBlob(cCtx, 0.5, 0.28, 0.14, 0.07, 'rgba(225, 178, 128, 0.20)', 'rgba(225, 178, 128, 0)');
  softBlob(cCtx, 0.34, 0.37, 0.06, 0.08, 'rgba(105, 95, 92, 0.16)', 'rgba(105, 95, 92, 0)');
  softBlob(cCtx, 0.66, 0.37, 0.06, 0.08, 'rgba(105, 95, 92, 0.16)', 'rgba(105, 95, 92, 0)');

  // --- 2. ORBITAL SOCKET SHADING, EYELID CREASES & BROW FOUNDATION ---
  for (const side of [-1, 1]) {
    const eu = 0.5 + side * 0.056;
    // Deep warm-umber socket ambient occlusion
    softBlob(cCtx, eu, 0.43, 0.048, 0.042, 'rgba(72, 42, 32, 0.48)', 'rgba(72, 42, 32, 0)');
    // Subtle natural tear-trough / lower eye shadow
    softBlob(cCtx, eu, 0.465, 0.042, 0.022, 'rgba(98, 66, 62, 0.26)', 'rgba(98, 66, 62, 0)');
    // Soft brow-bone highlight
    softBlob(cCtx, eu + side * 0.01, 0.378, 0.04, 0.018, 'rgba(236, 198, 166, 0.22)', 'rgba(236, 198, 166, 0)');

    // Upper eyelid crease line
    cCtx.strokeStyle = 'rgba(76, 44, 30, 0.42)';
    cCtx.lineWidth = 2.6;
    cCtx.beginPath();
    cCtx.moveTo((eu - side * 0.032) * S, 0.415 * S);
    cCtx.quadraticCurveTo(eu * S, 0.398 * S, (eu + side * 0.036) * S, 0.416 * S);
    cCtx.stroke();

    // Soft feathered brow-hair undertone beneath sculpted 3D brows
    for (let h = 0; h < 65; h++) {
      const t = h / 64;
      const bu = (0.5 + side * (0.022 + t * 0.072)) * S;
      const arch = Math.sin(t * Math.PI) * 0.012 - t * 0.004;
      const bv = (0.362 - arch + (rand() - 0.5) * 0.011) * S;
      cCtx.strokeStyle = `rgba(48, 33, 24, ${0.24 + rand() * 0.24})`;
      cCtx.lineWidth = 1.4;
      cCtx.beginPath();
      cCtx.moveTo(bu, bv);
      cCtx.lineTo(bu + side * 7, bv - 2 + t * 5);
      cCtx.stroke();
    }
  }

  // --- 3. NOSE AMBIENT SHADOWS & NOSTRIL OPENINGS ---
  // Subtle lateral nasal shadow lines giving real sculptural definition
  softBlob(cCtx, 0.468, 0.515, 0.018, 0.06, 'rgba(105, 68, 48, 0.24)', 'rgba(105, 68, 48, 0)');
  softBlob(cCtx, 0.532, 0.515, 0.018, 0.06, 'rgba(105, 68, 48, 0.24)', 'rgba(105, 68, 48, 0)');
  // Under-nose septum shadow & concave dark nostrils
  softBlob(cCtx, 0.5, 0.585, 0.032, 0.018, 'rgba(65, 36, 26, 0.44)', 'rgba(65, 36, 26, 0)');
  softBlob(cCtx, 0.483, 0.578, 0.012, 0.009, 'rgba(26, 13, 10, 0.85)', 'rgba(26, 13, 10, 0)');
  softBlob(cCtx, 0.517, 0.578, 0.012, 0.009, 'rgba(26, 13, 10, 0.85)', 'rgba(26, 13, 10, 0)');

  // Subtle nasolabial fold contours
  for (const side of [-1, 1]) {
    cCtx.strokeStyle = 'rgba(102, 66, 48, 0.22)';
    cCtx.lineWidth = 4;
    cCtx.beginPath();
    cCtx.moveTo((0.5 + side * 0.036) * S, 0.568 * S);
    cCtx.quadraticCurveTo(
      (0.5 + side * 0.062) * S,
      0.618 * S,
      (0.5 + side * 0.066) * S,
      0.672 * S
    );
    cCtx.stroke();
  }

  // --- 4. NATURAL HUMAN LIPS (MUTED ROSE-TERRACOTTA + VERMILION BORDER + MOUTH SEAM) ---
  // Upper lip M-shaped Cupid's bow
  cCtx.save();
  cCtx.fillStyle = 'rgba(154, 86, 78, 0.62)';
  cCtx.beginPath();
  cCtx.moveTo(0.45 * S, 0.652 * S);
  cCtx.quadraticCurveTo(0.478 * S, 0.628 * S, 0.491 * S, 0.635 * S);
  cCtx.quadraticCurveTo(0.5 * S, 0.641 * S, 0.509 * S, 0.635 * S);
  cCtx.quadraticCurveTo(0.522 * S, 0.628 * S, 0.55 * S, 0.652 * S);
  cCtx.quadraticCurveTo(0.5 * S, 0.658 * S, 0.45 * S, 0.652 * S);
  cCtx.closePath();
  cCtx.fill();

  // Fuller lower lip pillow
  cCtx.fillStyle = 'rgba(174, 102, 92, 0.58)';
  cCtx.beginPath();
  cCtx.moveTo(0.453 * S, 0.653 * S);
  cCtx.quadraticCurveTo(0.5 * S, 0.659 * S, 0.547 * S, 0.653 * S);
  cCtx.quadraticCurveTo(0.526 * S, 0.684 * S, 0.5 * S, 0.685 * S);
  cCtx.quadraticCurveTo(0.474 * S, 0.684 * S, 0.453 * S, 0.653 * S);
  cCtx.closePath();
  cCtx.fill();

  // Natural shadowed lip parting seam & mouth corners
  cCtx.strokeStyle = 'rgba(56, 26, 22, 0.72)';
  cCtx.lineWidth = 2.4;
  cCtx.beginPath();
  cCtx.moveTo(0.449 * S, 0.653 * S);
  cCtx.quadraticCurveTo(0.5 * S, 0.659 * S, 0.551 * S, 0.653 * S);
  cCtx.stroke();
  softBlob(cCtx, 0.449, 0.654, 0.011, 0.009, 'rgba(56, 28, 22, 0.45)', 'rgba(56, 28, 22, 0)');
  softBlob(cCtx, 0.551, 0.654, 0.011, 0.009, 'rgba(56, 28, 22, 0.45)', 'rgba(56, 28, 22, 0)');
  // Labiomental shadow under lower lip
  softBlob(cCtx, 0.5, 0.702, 0.044, 0.016, 'rgba(84, 52, 38, 0.34)', 'rgba(84, 52, 38, 0)');
  cCtx.restore();

  // Smooth satin roughness on lips & natural T-zone skin oils
  softBlob(rCtx, 0.5, 0.656, 0.055, 0.025, 'rgba(92, 92, 92, 0.85)', 'rgba(168, 168, 168, 0)');
  softBlob(rCtx, 0.5, 0.54, 0.032, 0.06, 'rgba(110, 110, 110, 0.7)', 'rgba(168, 168, 168, 0)');
  softBlob(rCtx, 0.5, 0.29, 0.11, 0.055, 'rgba(125, 125, 125, 0.6)', 'rgba(168, 168, 168, 0)');

  // --- 5. WEATHERED ADVENTURER FINE STUBBLE / SHORT BEARD SHADOW (BREAKS PLASTIC DOLL LOOK!) ---
  // Cool beard-shadow base along jaw, chin, sideburns & upper lip
  softBlob(cCtx, 0.5, 0.74, 0.135, 0.085, 'rgba(58, 48, 44, 0.22)', 'rgba(58, 48, 44, 0)');
  softBlob(cCtx, 0.5, 0.618, 0.052, 0.018, 'rgba(58, 46, 40, 0.18)', 'rgba(58, 46, 40, 0)');

  for (let i = 0; i < 4200; i++) {
    const u = 0.31 + rand() * 0.38;
    const v = 0.56 + rand() * 0.26;
    const du = Math.abs(u - 0.5);

    // Anatomical beard/stubble mask: moustache, chin, lower cheeks, jawline, sideburns
    const inMoustache = du < 0.056 && v > 0.595 && v < 0.635;
    const inChin = du < 0.072 && v > 0.685 && v < 0.795;
    const inJawCheek = du > 0.052 && du < 0.165 && v > 0.58 + (0.165 - du) * 0.65 && v < 0.81;
    const inSideburn = du > 0.145 && du < 0.185 && v > 0.43 && v < 0.62;

    if (!(inMoustache || inChin || inJawCheek || inSideburn)) continue;
    // Skip right over the lips
    if (du < 0.054 && v > 0.63 && v < 0.688) continue;

    const x = u * S;
    const y = v * S;
    const alpha = 0.18 + rand() * 0.26;
    cCtx.strokeStyle = `rgba(38, 28, 22, ${alpha})`;
    cCtx.lineWidth = 1.05;
    cCtx.beginPath();
    cCtx.moveTo(x, y);
    cCtx.lineTo(x + (u - 0.5) * 3, y + 2.4 + rand() * 1.8);
    cCtx.stroke();

    bCtx.fillStyle = `rgba(195, 195, 195, ${alpha * 0.8})`;
    bCtx.fillRect(x, y, 1.4, 2.2);
  }

  // --- 6. FINE DERMAL SKIN PORES, SUBTLE EXPRESSION LINES & SUN FRECKLES ---
  for (let i = 0; i < 6500; i++) {
    const x = (0.22 + rand() * 0.56) * S;
    const y = (0.18 + rand() * 0.72) * S;
    const dark = rand() > 0.42;
    bCtx.fillStyle = dark ? 'rgba(105,105,105,0.22)' : 'rgba(155,155,155,0.18)';
    bCtx.fillRect(x, y, 1.6, 1.6);

    if (i < 900) {
      // Subtle weathered sun-flecks across nose & cheeks
      cCtx.fillStyle = `rgba(128, 80, 52, ${0.04 + rand() * 0.06})`;
      cCtx.beginPath();
      cCtx.arc(x, y, 1.2 + rand() * 1.8, 0, Math.PI * 2);
      cCtx.fill();
    }
  }

  // Subtle forehead brow tension lines & under-jaw neck shadow
  bCtx.strokeStyle = 'rgba(92, 92, 92, 0.35)';
  bCtx.lineWidth = 2;
  for (const fy of [0.275, 0.302]) {
    bCtx.beginPath();
    bCtx.moveTo(0.41 * S, fy * S);
    bCtx.quadraticCurveTo(0.5 * S, (fy - 0.008) * S, 0.59 * S, fy * S);
    bCtx.stroke();
  }
  softBlob(cCtx, 0.5, 0.855, 0.18, 0.045, 'rgba(62, 38, 28, 0.32)', 'rgba(62, 38, 28, 0)');

  // Natural hairline blend at back & crown so skin blends organically beneath hair locks
  const crownGrad = cCtx.createLinearGradient(0, 0, 0, 0.24 * S);
  crownGrad.addColorStop(0, '#2c1e16');
  crownGrad.addColorStop(0.65, 'rgba(44, 30, 22, 0.85)');
  crownGrad.addColorStop(1, 'rgba(44, 30, 22, 0)');
  cCtx.fillStyle = crownGrad;
  cCtx.fillRect(0, 0, S, 0.24 * S);

  const faceMap = new THREE.CanvasTexture(cCanvas);
  faceMap.colorSpace = THREE.SRGBColorSpace;
  faceMap.anisotropy = 8;
  faceMap.needsUpdate = true;

  const faceBump = new THREE.CanvasTexture(bCanvas);
  faceBump.colorSpace = THREE.NoColorSpace;
  faceBump.anisotropy = 8;
  faceBump.needsUpdate = true;

  const faceRoughness = new THREE.CanvasTexture(rCanvas);
  faceRoughness.colorSpace = THREE.NoColorSpace;
  faceRoughness.anisotropy = 8;
  faceRoughness.needsUpdate = true;

  return { faceMap, faceBump, faceRoughness };
}

function createIrisTexture(): THREE.CanvasTexture {
  const S = 512;
  const rand = mulberry32(9912);
  const [canvas, ctx] = makeCanvas(S, S);

  // Off-white living human sclera (slightly warm with delicate peripheral tint — NEVER stark #fff!)
  const sclera = ctx.createRadialGradient(S * 0.5, S * 0.5, S * 0.16, S * 0.5, S * 0.5, S * 0.5);
  sclera.addColorStop(0, '#eee8e0');
  sclera.addColorStop(0.68, '#dfd4ca');
  sclera.addColorStop(1, '#c3a49a');
  ctx.fillStyle = sclera;
  ctx.fillRect(0, 0, S, S);

  // Delicate scleral micro-capillaries near periphery
  for (let i = 0; i < 28; i++) {
    const ang = rand() * Math.PI * 2;
    const r0 = S * 0.34;
    const r1 = S * 0.49;
    ctx.strokeStyle = `rgba(176, 86, 82, ${0.08 + rand() * 0.08})`;
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(S * 0.5 + Math.cos(ang) * r0, S * 0.5 + Math.sin(ang) * r0);
    ctx.lineTo(S * 0.5 + Math.cos(ang + 0.08) * r1, S * 0.5 + Math.sin(ang + 0.08) * r1);
    ctx.stroke();
  }

  const cx = S * 0.5;
  const cy = S * 0.5;
  const irisR = S * 0.195;

  // Dark slate limbal ring framing the iris
  ctx.fillStyle = '#1b2833';
  ctx.beginPath();
  ctx.arc(cx, cy, irisR * 1.04, 0, Math.PI * 2);
  ctx.fill();

  // Stormy slate-teal / hazel-amber iris base gradient
  const irisGrad = ctx.createRadialGradient(cx, cy, irisR * 0.25, cx, cy, irisR);
  irisGrad.addColorStop(0, '#7c653e');   // warm golden-hazel central collarette
  irisGrad.addColorStop(0.38, '#476b74'); // stormy sea-grey-green stroma
  irisGrad.addColorStop(0.84, '#29414d');
  irisGrad.addColorStop(1, '#16232d');    // crisp dark limbal border
  ctx.fillStyle = irisGrad;
  ctx.beginPath();
  ctx.arc(cx, cy, irisR, 0, Math.PI * 2);
  ctx.fill();

  // 180 detailed radial iris stroma fibers & golden flecks
  for (let i = 0; i < 180; i++) {
    const a = (i / 180) * Math.PI * 2 + (rand() - 0.5) * 0.03;
    const inner = irisR * (0.34 + rand() * 0.12);
    const outer = irisR * (0.78 + rand() * 0.18);
    const warm = rand() > 0.72;
    ctx.strokeStyle = warm
      ? `rgba(196, 152, 84, ${0.22 + rand() * 0.25})`
      : `rgba(128, 178, 188, ${0.14 + rand() * 0.24})`;
    ctx.lineWidth = 1.2 + rand() * 1.4;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * inner, cy + Math.sin(a) * inner);
    ctx.lineTo(cx + Math.cos(a + (rand() - 0.5) * 0.06) * outer, cy + Math.sin(a + (rand() - 0.5) * 0.06) * outer);
    ctx.stroke();
  }

  // Deep jet-black human pupil
  ctx.fillStyle = '#07080a';
  ctx.beginPath();
  ctx.arc(cx, cy, irisR * 0.36, 0, Math.PI * 2);
  ctx.fill();

  // Subtle soft painted catchlight backup (complemented by live 3D cornea reflections)
  ctx.fillStyle = 'rgba(255, 248, 232, 0.35)';
  ctx.beginPath();
  ctx.arc(cx - irisR * 0.26, cy - irisR * 0.26, irisR * 0.11, 0, Math.PI * 2);
  ctx.fill();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

function createHairTextures(): { hairMap: THREE.CanvasTexture; hairBump: THREE.CanvasTexture } {
  const S = 512;
  const rand = mulberry32(7731);
  const [cCanvas, cCtx] = makeCanvas(S, S);
  const [bCanvas, bCtx] = makeCanvas(S, S);

  cCtx.fillStyle = '#2a1d15';
  cCtx.fillRect(0, 0, S, S);
  bCtx.fillStyle = '#707070';
  bCtx.fillRect(0, 0, S, S);

  // Rich layered dark-chestnut directional hair strands with warm highlights
  for (let i = 0; i < 650; i++) {
    const x = rand() * S;
    const tone = rand();
    cCtx.strokeStyle =
      tone > 0.78
        ? `rgba(104, 72, 48, ${0.32 + rand() * 0.3})`
        : tone > 0.35
        ? `rgba(54, 36, 24, ${0.42 + rand() * 0.3})`
        : `rgba(24, 15, 10, ${0.48 + rand() * 0.35})`;
    cCtx.lineWidth = 1.1 + rand() * 2.1;
    cCtx.beginPath();
    cCtx.moveTo(x, 0);
    cCtx.bezierCurveTo(x + (rand() - 0.5) * 14, S * 0.33, x + (rand() - 0.5) * 14, S * 0.66, x, S);
    cCtx.stroke();

    const bVal = Math.floor(80 + tone * 145);
    bCtx.strokeStyle = `rgb(${bVal},${bVal},${bVal})`;
    bCtx.lineWidth = 1.5;
    bCtx.beginPath();
    bCtx.moveTo(x, 0);
    bCtx.lineTo(x + (rand() - 0.5) * 6, S);
    bCtx.stroke();
  }

  const hairMap = new THREE.CanvasTexture(cCanvas);
  hairMap.wrapS = THREE.RepeatWrapping;
  hairMap.wrapT = THREE.RepeatWrapping;
  hairMap.colorSpace = THREE.SRGBColorSpace;
  hairMap.needsUpdate = true;

  const hairBump = new THREE.CanvasTexture(bCanvas);
  hairBump.wrapS = THREE.RepeatWrapping;
  hairBump.wrapT = THREE.RepeatWrapping;
  hairBump.colorSpace = THREE.NoColorSpace;
  hairBump.needsUpdate = true;

  return { hairMap, hairBump };
}

function createFabricTextures(
  seed: number,
  baseHex: string,
  darkHex: string,
  repeat: number
): { coatMap: THREE.CanvasTexture; coatBump: THREE.CanvasTexture } {
  const S = 256;
  const rand = mulberry32(seed);
  const [cCanvas, cCtx] = makeCanvas(S, S);
  const [bCanvas, bCtx] = makeCanvas(S, S);

  cCtx.fillStyle = baseHex;
  cCtx.fillRect(0, 0, S, S);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, S, S);

  // Fine isotropic wool melton weave (no distracting horizontal stripe banding!)
  for (let i = 0; i < 4800; i++) {
    const x = rand() * S;
    const y = rand() * S;
    const dark = rand() > 0.48;
    cCtx.fillStyle = dark ? darkHex : 'rgba(130, 158, 188, 0.08)';
    cCtx.fillRect(x, y, 2, 2);
    bCtx.fillStyle = dark ? 'rgba(96, 96, 96, 0.35)' : 'rgba(156, 156, 156, 0.35)';
    bCtx.fillRect(x, y, 2, 2);
  }

  // Subtle diagonal micro-twill fibers at low contrast
  cCtx.strokeStyle = 'rgba(255, 255, 255, 0.025)';
  cCtx.lineWidth = 1;
  for (let k = -S; k < S * 2; k += 6) {
    cCtx.beginPath();
    cCtx.moveTo(k, 0);
    cCtx.lineTo(k + S, S);
    cCtx.stroke();
  }

  const coatMap = new THREE.CanvasTexture(cCanvas);
  coatMap.wrapS = THREE.RepeatWrapping;
  coatMap.wrapT = THREE.RepeatWrapping;
  coatMap.repeat.set(repeat, repeat);
  coatMap.colorSpace = THREE.SRGBColorSpace;
  coatMap.needsUpdate = true;

  const coatBump = new THREE.CanvasTexture(bCanvas);
  coatBump.wrapS = THREE.RepeatWrapping;
  coatBump.wrapT = THREE.RepeatWrapping;
  coatBump.repeat.set(repeat, repeat);
  coatBump.colorSpace = THREE.NoColorSpace;
  coatBump.needsUpdate = true;

  return { coatMap, coatBump };
}

function createLeatherTextures(): { coatMap: THREE.CanvasTexture; coatBump: THREE.CanvasTexture } {
  const S = 256;
  const rand = mulberry32(5521);
  const [cCanvas, cCtx] = makeCanvas(S, S);
  const [bCanvas, bCtx] = makeCanvas(S, S);

  cCtx.fillStyle = '#483020';
  cCtx.fillRect(0, 0, S, S);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, S, S);

  for (let i = 0; i < 1800; i++) {
    const x = rand() * S;
    const y = rand() * S;
    const r = 1 + rand() * 3.5;
    cCtx.fillStyle = rand() > 0.5 ? 'rgba(95, 64, 40, 0.14)' : 'rgba(28, 16, 10, 0.16)';
    cCtx.beginPath();
    cCtx.arc(x, y, r, 0, Math.PI * 2);
    cCtx.fill();

    bCtx.fillStyle = rand() > 0.5 ? 'rgba(165,165,165,0.2)' : 'rgba(85,85,85,0.2)';
    bCtx.beginPath();
    bCtx.arc(x, y, r, 0, Math.PI * 2);
    bCtx.fill();
  }

  const coatMap = new THREE.CanvasTexture(cCanvas);
  coatMap.wrapS = THREE.RepeatWrapping;
  coatMap.wrapT = THREE.RepeatWrapping;
  coatMap.repeat.set(2, 2);
  coatMap.colorSpace = THREE.SRGBColorSpace;
  coatMap.needsUpdate = true;

  const coatBump = new THREE.CanvasTexture(bCanvas);
  coatBump.wrapS = THREE.RepeatWrapping;
  coatBump.wrapT = THREE.RepeatWrapping;
  coatBump.repeat.set(2, 2);
  coatBump.colorSpace = THREE.NoColorSpace;
  coatBump.needsUpdate = true;

  return { coatMap, coatBump };
}
