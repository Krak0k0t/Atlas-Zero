import * as THREE from 'three';
import type { ResourceManager } from '../core/ResourceManager';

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

function makeCanvas(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('2D canvas context unavailable for procedural textures');
  }
  return [canvas, ctx];
}

function configureRepeatTexture(
  canvas: HTMLCanvasElement,
  repeatX: number,
  repeatY: number,
  isColor: boolean
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 8;
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export interface MaterialTextureSet {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap?: THREE.CanvasTexture;
}

export interface ProceduralTexturePack {
  deckPlanks: MaterialTextureSet;
  darkOak: MaterialTextureSet;
  sailCloth: MaterialTextureSet;
  ancientStone: MaterialTextureSet;
  cliffRock: MaterialTextureSet;
  rope: MaterialTextureSet;
  weatheredIron: MaterialTextureSet;
  crateWood: MaterialTextureSet;
  brass: THREE.CanvasTexture;
  atlasPage: THREE.CanvasTexture;
  softMist: THREE.CanvasTexture;
  cloudPuff: THREE.CanvasTexture;
}

export function buildProceduralTextures(resources: ResourceManager): ProceduralTexturePack {
  const deckPlanks = createWoodPlankSet(resources, 'deck_planks', 101, '#6c4d33', '#432b19', 12, 3, 6, true);
  const darkOak = createWoodPlankSet(resources, 'dark_oak', 202, '#412b1b', '#26170d', 8, 2, 2, false);
  const sailCloth = createSailClothSet(resources);
  const ancientStone = createAncientStoneSet(resources);
  const cliffRock = createCliffRockSet(resources);
  const rope = createRopeSet(resources);
  const weatheredIron = createWeatheredIronSet(resources);
  const crateWood = createCrateWoodSet(resources);
  const brass = createBrassTexture(resources);
  const atlasPage = createAtlasPageTexture(resources);
  const softMist = createRadialCloudTexture(resources, 'soft_mist', 77, 0.72);
  const cloudPuff = createRadialCloudTexture(resources, 'cloud_puff', 91, 0.92);

  return {
    deckPlanks,
    darkOak,
    sailCloth,
    ancientStone,
    cliffRock,
    rope,
    weatheredIron,
    crateWood,
    brass,
    atlasPage,
    softMist,
    cloudPuff,
  };
}

function createWoodPlankSet(
  resources: ResourceManager,
  key: string,
  seed: number,
  baseHex: string,
  darkHex: string,
  plankRows: number,
  repeatX: number,
  repeatY: number,
  saltWeathered = false
): MaterialTextureSet {
  const size = 512;
  const rand = mulberry32(seed);
  const [cCanvas, cCtx] = makeCanvas(size, size);
  const [bCanvas, bCtx] = makeCanvas(size, size);
  const [rCanvas, rCtx] = makeCanvas(size, size);

  const baseColor = new THREE.Color(baseHex);
  const darkColor = new THREE.Color(darkHex);
  const tmpColor = new THREE.Color();

  cCtx.fillStyle = darkHex;
  cCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#c4c4c4';
  rCtx.fillRect(0, 0, size, size);

  const plankW = size / plankRows;

  for (let i = 0; i < plankRows; i++) {
    const x0 = i * plankW;
    const toneShift = (rand() - 0.5) * 0.14;
    tmpColor.copy(baseColor).offsetHSL((rand() - 0.5) * 0.015, (rand() - 0.5) * 0.08, toneShift);

    // Plank body
    cCtx.fillStyle = `#${tmpColor.getHexString()}`;
    cCtx.fillRect(x0 + 2, 0, plankW - 4, size);

    // Subtle roughness variance per plank (weathered salt-damp oak vs dry sun-bleached grain)
    const roughVal = Math.floor(175 + rand() * 55);
    rCtx.fillStyle = `rgb(${roughVal},${roughVal},${roughVal})`;
    rCtx.fillRect(x0 + 2, 0, plankW - 4, size);

    bCtx.fillStyle = `rgb(${135 + Math.floor(rand() * 25)},${135 + Math.floor(rand() * 25)},${135 + Math.floor(rand() * 25)})`;
    bCtx.fillRect(x0 + 2, 0, plankW - 4, size);

    // Wood grain streaks
    for (let g = 0; g < 36; g++) {
      const gx = x0 + 3 + rand() * (plankW - 6);
      const alpha = 0.07 + rand() * 0.14;
      const lighter = rand() > 0.55;
      cCtx.strokeStyle = lighter
        ? `rgba(215, 175, 128, ${alpha * 0.55})`
        : `rgba(25, 14, 7, ${alpha})`;
      cCtx.lineWidth = 0.8 + rand() * 1.6;
      cCtx.beginPath();
      cCtx.moveTo(gx, 0);
      for (let y = 32; y <= size; y += 32) {
        cCtx.lineTo(gx + Math.sin(y * 0.03 + g) * 2.1, y);
      }
      cCtx.stroke();

      bCtx.strokeStyle = lighter ? 'rgba(185,185,185,0.22)' : 'rgba(90,90,90,0.28)';
      bCtx.lineWidth = 1;
      bCtx.beginPath();
      bCtx.moveTo(gx, 0);
      bCtx.lineTo(gx + (rand() - 0.5) * 3, size);
      bCtx.stroke();
    }

    // Natural wood knots & dark wear scuffs along selected planks
    if (rand() > 0.45) {
      const ky = 40 + rand() * (size - 80);
      const kx = x0 + plankW * (0.3 + rand() * 0.4);
      const kr = 3 + rand() * 4;
      cCtx.fillStyle = 'rgba(26, 15, 8, 0.42)';
      cCtx.beginPath();
      cCtx.ellipse(kx, ky, kr * 0.7, kr * 1.9, 0.1, 0, Math.PI * 2);
      cCtx.fill();
      bCtx.fillStyle = 'rgba(55, 55, 55, 0.45)';
      bCtx.beginPath();
      bCtx.ellipse(kx, ky, kr * 0.7, kr * 1.9, 0.1, 0, Math.PI * 2);
      bCtx.fill();
    }

    // Horizontal plank butt-joints & wooden dowels
    const jointY = Math.floor(((i * 197 + 63) % (size - 40)) + 20);
    cCtx.fillStyle = '#191009';
    cCtx.fillRect(x0 + 1, jointY, plankW - 2, 2.5);
    bCtx.fillStyle = '#181818';
    bCtx.fillRect(x0 + 1, jointY, plankW - 2, 3);
    rCtx.fillStyle = '#ffffff';
    rCtx.fillRect(x0 + 1, jointY, plankW - 2, 3);

    // Treenails near butt-joint
    for (const dy of [-8, 10]) {
      for (const dx of [plankW * 0.28, plankW * 0.72]) {
        cCtx.fillStyle = '#24160b';
        cCtx.beginPath();
        cCtx.arc(x0 + dx, jointY + dy, 2.2, 0, Math.PI * 2);
        cCtx.fill();
        bCtx.fillStyle = '#303030';
        bCtx.beginPath();
        bCtx.arc(x0 + dx, jointY + dy, 2.2, 0, Math.PI * 2);
        bCtx.fill();
      }
    }

    // Pitch caulking vertical seam
    cCtx.fillStyle = `#${darkColor.clone().multiplyScalar(0.35).getHexString()}`;
    cCtx.fillRect(x0, 0, 2.5, size);
    bCtx.fillStyle = '#141414';
    bCtx.fillRect(x0, 0, 3, size);
    rCtx.fillStyle = '#f0f0f0';
    rCtx.fillRect(x0, 0, 3, size);
  }

  // Sea-salt stains, damp patches & maritime boot scuff wear (realistic lived-in patina!)
  if (saltWeathered) {
    for (let s = 0; s < 22; s++) {
      const sx = rand() * size;
      const sy = rand() * size;
      const sr = 18 + rand() * 52;
      const damp = rand() > 0.45;
      const g = cCtx.createRadialGradient(sx, sy, 2, sx, sy, sr);
      g.addColorStop(0, damp ? 'rgba(22, 16, 11, 0.14)' : 'rgba(218, 206, 186, 0.085)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      cCtx.fillStyle = g;
      cCtx.fillRect(sx - sr, sy - sr, sr * 2, sr * 2);

      // Damp patches slightly lower roughness for subtle natural deck reflection variation
      if (damp) {
        const rg = rCtx.createRadialGradient(sx, sy, 2, sx, sy, sr);
        rg.addColorStop(0, 'rgba(105, 105, 105, 0.35)');
        rg.addColorStop(1, 'rgba(105, 105, 105, 0)');
        rCtx.fillStyle = rg;
        rCtx.fillRect(sx - sr, sy - sr, sr * 2, sr * 2);
      }
    }
  }

  const map = resources.registerTexture(`${key}_map`, configureRepeatTexture(cCanvas, repeatX, repeatY, true));
  const bumpMap = resources.registerTexture(`${key}_bump`, configureRepeatTexture(bCanvas, repeatX, repeatY, false));
  const roughnessMap = resources.registerTexture(`${key}_rough`, configureRepeatTexture(rCanvas, repeatX, repeatY, false));

  return { map, bumpMap, roughnessMap };
}

function createSailClothSet(resources: ResourceManager): MaterialTextureSet {
  const size = 512;
  const rand = mulberry32(303);
  const [cCanvas, cCtx] = makeCanvas(size, size);
  const [bCanvas, bCtx] = makeCanvas(size, size);

  // Warm weathered expedition linen
  const grad = cCtx.createLinearGradient(0, 0, 0, size);
  grad.addColorStop(0, '#e5d8bf');
  grad.addColorStop(0.55, '#d8c7a7');
  grad.addColorStop(1, '#bfa986');
  cCtx.fillStyle = grad;
  cCtx.fillRect(0, 0, size, size);

  bCtx.fillStyle = '#828282';
  bCtx.fillRect(0, 0, size, size);

  // Woven linen threads
  for (let i = 0; i < size; i += 4) {
    cCtx.fillStyle = `rgba(110, 88, 60, ${0.03 + rand() * 0.03})`;
    cCtx.fillRect(i, 0, 1, size);
    cCtx.fillRect(0, i, size, 1);
    bCtx.fillStyle = i % 8 === 0 ? 'rgba(155,155,155,0.22)' : 'rgba(105,105,105,0.18)';
    bCtx.fillRect(i, 0, 1, size);
    bCtx.fillRect(0, i, size, 1);
  }

  // Vertical stitched cloth panels
  const panels = 8;
  for (let p = 1; p < panels; p++) {
    const x = (p * size) / panels;
    cCtx.strokeStyle = 'rgba(92, 70, 44, 0.35)';
    cCtx.lineWidth = 2;
    cCtx.beginPath();
    cCtx.moveTo(x, 0);
    cCtx.lineTo(x, size);
    cCtx.stroke();

    bCtx.strokeStyle = '#c8c8c8';
    bCtx.lineWidth = 2;
    bCtx.beginPath();
    bCtx.moveTo(x, 0);
    bCtx.lineTo(x, size);
    bCtx.stroke();
  }

  // Horizontal reef-bands
  for (const ry of [size * 0.34, size * 0.68]) {
    cCtx.fillStyle = 'rgba(128, 102, 68, 0.2)';
    cCtx.fillRect(0, ry - 4, size, 8);
  }

  // Subtle Meridian Expedition Cartographer's Compass Crest (faded rust-gold ink)
  cCtx.save();
  cCtx.translate(size * 0.5, size * 0.48);
  cCtx.strokeStyle = 'rgba(122, 56, 36, 0.42)';
  cCtx.lineWidth = 4;
  cCtx.beginPath();
  cCtx.arc(0, 0, 74, 0, Math.PI * 2);
  cCtx.stroke();
  cCtx.lineWidth = 2;
  cCtx.beginPath();
  cCtx.arc(0, 0, 56, 0, Math.PI * 2);
  cCtx.stroke();

  // Four-point compass star
  cCtx.fillStyle = 'rgba(122, 56, 36, 0.38)';
  for (let k = 0; k < 4; k++) {
    cCtx.save();
    cCtx.rotate((k * Math.PI) / 2);
    cCtx.beginPath();
    cCtx.moveTo(0, -96);
    cCtx.lineTo(13, -15);
    cCtx.lineTo(0, 0);
    cCtx.lineTo(-13, -15);
    cCtx.closePath();
    cCtx.fill();
    cCtx.restore();
  }
  cCtx.restore();

  const map = resources.registerTexture('sail_map', configureRepeatTexture(cCanvas, 1, 1, true));
  const bumpMap = resources.registerTexture('sail_bump', configureRepeatTexture(bCanvas, 1, 1, false));
  return { map, bumpMap };
}

function createAncientStoneSet(resources: ResourceManager): MaterialTextureSet {
  const size = 512;
  const rand = mulberry32(404);
  const [cCanvas, cCtx] = makeCanvas(size, size);
  const [bCanvas, bCtx] = makeCanvas(size, size);

  cCtx.fillStyle = '#8b8375';
  cCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#757575';
  bCtx.fillRect(0, 0, size, size);

  const rows = 12;
  const rowH = size / rows;

  for (let r = 0; r < rows; r++) {
    const y = r * rowH;
    const cols = 6;
    const colW = size / cols;
    const offset = (r % 2) * (colW * 0.5);

    for (let c = -1; c <= cols; c++) {
      const x = c * colW + offset;
      const shade = 152 + Math.floor((rand() - 0.5) * 34);
      const warm = Math.floor(rand() * 14);
      cCtx.fillStyle = `rgb(${shade + warm}, ${shade + warm - 7}, ${shade - 18})`;
      cCtx.fillRect(x + 2, y + 2, colW - 4, rowH - 4);

      const bVal = 128 + Math.floor((rand() - 0.5) * 35);
      bCtx.fillStyle = `rgb(${bVal},${bVal},${bVal})`;
      bCtx.fillRect(x + 2, y + 2, colW - 4, rowH - 4);

      // Mortar shadow
      cCtx.strokeStyle = 'rgba(42, 38, 32, 0.55)';
      cCtx.lineWidth = 2.5;
      cCtx.strokeRect(x + 1, y + 1, colW - 2, rowH - 2);

      bCtx.strokeStyle = '#222222';
      bCtx.lineWidth = 3;
      bCtx.strokeRect(x + 1, y + 1, colW - 2, rowH - 2);
    }
  }

  // Coastal weathering & mineral speckling
  for (let i = 0; i < 1600; i++) {
    const px = rand() * size;
    const py = rand() * size;
    const rad = 1 + rand() * 3.5;
    cCtx.fillStyle = rand() > 0.65 ? 'rgba(65, 78, 60, 0.08)' : 'rgba(235, 224, 200, 0.07)';
    cCtx.beginPath();
    cCtx.arc(px, py, rad, 0, Math.PI * 2);
    cCtx.fill();
  }

  const map = resources.registerTexture('stone_map', configureRepeatTexture(cCanvas, 2, 2, true));
  const bumpMap = resources.registerTexture('stone_bump', configureRepeatTexture(bCanvas, 2, 2, false));
  return { map, bumpMap };
}

function createCliffRockSet(resources: ResourceManager): MaterialTextureSet {
  const size = 512;
  const rand = mulberry32(505);
  const [cCanvas, cCtx] = makeCanvas(size, size);
  const [bCanvas, bCtx] = makeCanvas(size, size);

  cCtx.fillStyle = '#4e5256';
  cCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);

  // Stratified coastal cliff layers
  for (let y = 0; y < size; y += 6) {
    const lum = 58 + Math.floor(Math.sin(y * 0.06) * 16 + (rand() - 0.5) * 20);
    cCtx.fillStyle = `rgb(${lum + 6}, ${lum + 3}, ${lum - 2})`;
    cCtx.fillRect(0, y, size, 7);

    const bLum = 100 + Math.floor(Math.sin(y * 0.08) * 35 + (rand() - 0.5) * 30);
    bCtx.fillStyle = `rgb(${bLum},${bLum},${bLum})`;
    bCtx.fillRect(0, y, size, 7);
  }

  // Cracks & faceted striations
  for (let i = 0; i < 420; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const w = 12 + rand() * 55;
    const h = 4 + rand() * 18;
    const dark = rand() > 0.45;
    cCtx.fillStyle = dark ? 'rgba(26, 28, 30, 0.24)' : 'rgba(138, 130, 118, 0.16)';
    cCtx.fillRect(x, y, w, h);
    bCtx.fillStyle = dark ? 'rgba(35,35,35,0.32)' : 'rgba(215,215,215,0.28)';
    bCtx.fillRect(x, y, w, h);
  }

  const map = resources.registerTexture('cliff_map', configureRepeatTexture(cCanvas, 6, 6, true));
  const bumpMap = resources.registerTexture('cliff_bump', configureRepeatTexture(bCanvas, 6, 6, false));
  return { map, bumpMap };
}

function createBrassTexture(resources: ResourceManager): THREE.CanvasTexture {
  const size = 256;
  const rand = mulberry32(606);
  const [canvas, ctx] = makeCanvas(size, size);

  const grad = ctx.createLinearGradient(0, 0, size, size);
  grad.addColorStop(0, '#c8a35a');
  grad.addColorStop(0.5, '#a8813e');
  grad.addColorStop(1, '#7c5c28');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 400; i++) {
    ctx.strokeStyle = `rgba(255, 232, 175, ${0.03 + rand() * 0.05})`;
    ctx.beginPath();
    const y = rand() * size;
    ctx.moveTo(0, y);
    ctx.lineTo(size, y + (rand() - 0.5) * 6);
    ctx.stroke();
  }
  // Subtle sea-air patina flecks
  for (let i = 0; i < 90; i++) {
    ctx.fillStyle = `rgba(68, 92, 76, ${0.04 + rand() * 0.08})`;
    ctx.beginPath();
    ctx.arc(rand() * size, rand() * size, 2 + rand() * 6, 0, Math.PI * 2);
    ctx.fill();
  }

  return resources.registerTexture('brass_map', configureRepeatTexture(canvas, 1, 1, true));
}

function createRopeSet(resources: ResourceManager): MaterialTextureSet {
  const size = 256;
  const rand = mulberry32(707);
  const [cCanvas, cCtx] = makeCanvas(size, size);
  const [bCanvas, bCtx] = makeCanvas(size, size);

  cCtx.fillStyle = '#8d7552';
  cCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#787878';
  bCtx.fillRect(0, 0, size, size);

  // Braided diagonal hemp strands
  for (let k = -size; k < size * 2; k += 10) {
    cCtx.strokeStyle = 'rgba(56, 42, 24, 0.55)';
    cCtx.lineWidth = 3;
    cCtx.beginPath();
    cCtx.moveTo(k, 0);
    cCtx.lineTo(k + size * 0.55, size);
    cCtx.stroke();

    cCtx.strokeStyle = 'rgba(195, 168, 126, 0.35)';
    cCtx.lineWidth = 2;
    cCtx.beginPath();
    cCtx.moveTo(k + 4, 0);
    cCtx.lineTo(k + 4 + size * 0.55, size);
    cCtx.stroke();

    bCtx.strokeStyle = '#2a2a2a';
    bCtx.lineWidth = 3.5;
    bCtx.beginPath();
    bCtx.moveTo(k, 0);
    bCtx.lineTo(k + size * 0.55, size);
    bCtx.stroke();

    bCtx.strokeStyle = '#dcdcdc';
    bCtx.lineWidth = 3;
    bCtx.beginPath();
    bCtx.moveTo(k + 5, 0);
    bCtx.lineTo(k + 5 + size * 0.55, size);
    bCtx.stroke();
  }

  for (let i = 0; i < 650; i++) {
    cCtx.fillStyle = rand() > 0.5 ? 'rgba(220,196,154,0.12)' : 'rgba(38,26,14,0.14)';
    cCtx.fillRect(rand() * size, rand() * size, 3, 1.5);
  }

  const map = resources.registerTexture('rope_map', configureRepeatTexture(cCanvas, 2, 6, true));
  const bumpMap = resources.registerTexture('rope_bump', configureRepeatTexture(bCanvas, 2, 6, false));
  return { map, bumpMap };
}

function createWeatheredIronSet(resources: ResourceManager): MaterialTextureSet {
  const size = 256;
  const rand = mulberry32(808);
  const [cCanvas, cCtx] = makeCanvas(size, size);
  const [bCanvas, bCtx] = makeCanvas(size, size);
  const [rCanvas, rCtx] = makeCanvas(size, size);

  cCtx.fillStyle = '#2a2e33';
  cCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#a2a2a2';
  rCtx.fillRect(0, 0, size, size);

  // Hammered forged steel pits + subtle warm salt-air rust oxidation
  for (let i = 0; i < 380; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const rad = 2 + rand() * 9;
    const rusty = rand() > 0.72;
    cCtx.fillStyle = rusty
      ? `rgba(104, 58, 32, ${0.12 + rand() * 0.18})`
      : rand() > 0.5
      ? 'rgba(72, 78, 84, 0.16)'
      : 'rgba(18, 20, 24, 0.24)';
    cCtx.beginPath();
    cCtx.arc(x, y, rad, 0, Math.PI * 2);
    cCtx.fill();

    bCtx.fillStyle = rusty ? 'rgba(65,65,65,0.3)' : 'rgba(145,145,145,0.22)';
    bCtx.beginPath();
    bCtx.arc(x, y, rad, 0, Math.PI * 2);
    bCtx.fill();

    if (rusty) {
      rCtx.fillStyle = 'rgba(225,225,225,0.45)';
      rCtx.beginPath();
      rCtx.arc(x, y, rad * 1.1, 0, Math.PI * 2);
      rCtx.fill();
    }
  }

  const map = resources.registerTexture('iron_map', configureRepeatTexture(cCanvas, 2, 2, true));
  const bumpMap = resources.registerTexture('iron_bump', configureRepeatTexture(bCanvas, 2, 2, false));
  const roughnessMap = resources.registerTexture('iron_rough', configureRepeatTexture(rCanvas, 2, 2, false));
  return { map, bumpMap, roughnessMap };
}

function createCrateWoodSet(resources: ResourceManager): MaterialTextureSet {
  const size = 256;
  const rand = mulberry32(909);
  const [cCanvas, cCtx] = makeCanvas(size, size);
  const [bCanvas, bCtx] = makeCanvas(size, size);

  cCtx.fillStyle = '#5e4228';
  cCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#787878';
  bCtx.fillRect(0, 0, size, size);

  // Horizontal crate slats
  for (let row = 0; row < 5; row++) {
    const y = (row * size) / 5;
    const shade = 82 + Math.floor((rand() - 0.5) * 18);
    cCtx.fillStyle = `rgb(${shade + 12}, ${shade - 10}, ${shade - 32})`;
    cCtx.fillRect(0, y + 2, size, size / 5 - 4);
    cCtx.fillStyle = '#22150a';
    cCtx.fillRect(0, y, size, 2.5);
    bCtx.fillStyle = '#181818';
    bCtx.fillRect(0, y, size, 3);
  }

  // Outer wooden frame battens & diagonal brace
  cCtx.strokeStyle = '#48301b';
  cCtx.lineWidth = 22;
  cCtx.strokeRect(11, 11, size - 22, size - 22);
  cCtx.beginPath();
  cCtx.moveTo(18, size - 18);
  cCtx.lineTo(size - 18, 18);
  cCtx.stroke();

  bCtx.strokeStyle = '#d4d4d4';
  bCtx.lineWidth = 22;
  bCtx.strokeRect(11, 11, size - 22, size - 22);
  bCtx.beginPath();
  bCtx.moveTo(18, size - 18);
  bCtx.lineTo(size - 18, 18);
  bCtx.stroke();

  // Iron corner nails
  cCtx.fillStyle = '#24262a';
  for (const nx of [14, size - 14]) {
    for (const ny of [14, size - 14]) {
      cCtx.beginPath();
      cCtx.arc(nx, ny, 4.5, 0, Math.PI * 2);
      cCtx.fill();
    }
  }

  // Subtle faded expedition stencil mark
  cCtx.fillStyle = 'rgba(28, 22, 16, 0.45)';
  cCtx.font = 'bold 20px serif';
  cCtx.textAlign = 'center';
  cCtx.fillText('MERIDIAN · IV', size * 0.5, size * 0.56);

  const map = resources.registerTexture('crate_map', configureRepeatTexture(cCanvas, 1, 1, true));
  const bumpMap = resources.registerTexture('crate_bump', configureRepeatTexture(bCanvas, 1, 1, false));
  return { map, bumpMap };
}

function createAtlasPageTexture(resources: ResourceManager): THREE.CanvasTexture {
  const size = 512;
  const [canvas, ctx] = makeCanvas(size, size);

  // Aged golden parchment
  const bg = ctx.createRadialGradient(size * 0.5, size * 0.5, 40, size * 0.5, size * 0.5, size * 0.7);
  bg.addColorStop(0, '#f3e5c2');
  bg.addColorStop(0.7, '#d9be8d');
  bg.addColorStop(1, '#9f7d4d');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, size, size);

  // Book center fold shadow
  const fold = ctx.createLinearGradient(size * 0.46, 0, size * 0.54, 0);
  fold.addColorStop(0, 'rgba(55,35,15,0)');
  fold.addColorStop(0.5, 'rgba(55,35,15,0.45)');
  fold.addColorStop(1, 'rgba(55,35,15,0)');
  ctx.fillStyle = fold;
  ctx.fillRect(size * 0.46, 0, size * 0.08, size);

  // Ornate border
  ctx.strokeStyle = '#5a3a1e';
  ctx.lineWidth = 4;
  ctx.strokeRect(18, 18, size - 36, size - 36);
  ctx.lineWidth = 1.5;
  ctx.strokeRect(26, 26, size - 52, size - 52);

  // Left page: Celestial Zero Coordinate rings & compass lines
  ctx.save();
  ctx.translate(size * 0.27, size * 0.5);
  ctx.strokeStyle = 'rgba(130, 82, 26, 0.75)';
  ctx.lineWidth = 2;
  for (const r of [24, 52, 82, 102]) {
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.stroke();
  }
  for (let a = 0; a < 12; a++) {
    const ang = (a * Math.PI) / 6;
    ctx.beginPath();
    ctx.moveTo(Math.cos(ang) * 18, Math.sin(ang) * 18);
    ctx.lineTo(Math.cos(ang) * 106, Math.sin(ang) * 106);
    ctx.stroke();
  }
  ctx.fillStyle = '#d9982b';
  ctx.beginPath();
  ctx.arc(0, 0, 10, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Right page: Shifting silhouette of the vanished city Iliar
  ctx.save();
  ctx.translate(size * 0.74, size * 0.48);
  ctx.strokeStyle = '#6c3818';
  ctx.fillStyle = 'rgba(182, 128, 62, 0.35)';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(-75, 45);
  ctx.bezierCurveTo(-85, -30, -35, -88, 25, -72);
  ctx.bezierCurveTo(85, -55, 88, 35, 32, 74);
  ctx.bezierCurveTo(-18, 92, -62, 80, -75, 45);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Golden glowing coordinate lines
  ctx.strokeStyle = '#e7a938';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(5, -6, 30, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return resources.registerTexture('atlas_page', tex);
}

function createRadialCloudTexture(
  resources: ResourceManager,
  key: string,
  seed: number,
  softness: number
): THREE.CanvasTexture {
  const size = 256;
  const rand = mulberry32(seed);
  const [canvas, ctx] = makeCanvas(size, size);
  ctx.clearRect(0, 0, size, size);

  // Layer overlapping soft radial puffs strictly inside the safe inner disc
  for (let i = 0; i < 14; i++) {
    const cx = size * 0.5 + (rand() - 0.5) * size * 0.28;
    const cy = size * 0.5 + (rand() - 0.5) * size * 0.16;
    const rad = size * (0.14 + rand() * 0.16);
    const g = ctx.createRadialGradient(cx, cy, rad * 0.05, cx, cy, rad);
    g.addColorStop(0, `rgba(255, 255, 255, ${0.15 * softness})`);
    g.addColorStop(0.5, `rgba(245, 248, 255, ${0.06 * softness})`);
    g.addColorStop(1, 'rgba(245, 248, 255, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, rad, 0, Math.PI * 2);
    ctx.fill();
  }

  // Aggressive zero-edge vignette well before the canvas boundary to prevent rectangular edges
  ctx.globalCompositeOperation = 'destination-in';
  const mask = ctx.createRadialGradient(size * 0.5, size * 0.5, size * 0.05, size * 0.5, size * 0.5, size * 0.42);
  mask.addColorStop(0, 'rgba(255,255,255,1)');
  mask.addColorStop(0.55, 'rgba(255,255,255,0.45)');
  mask.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = mask;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return resources.registerTexture(key, tex);
}
