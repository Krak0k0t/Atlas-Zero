import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { ResourceManager } from '../core/ResourceManager';
import type { ProceduralTexturePack } from './ProceduralTextures';

export type HarborVesselClass =
  | 'trade_carrack'
  | 'coastal_brigantine'
  | 'lateen_felucca'
  | 'harbor_sloop';

export interface HarborVesselMaterials {
  hullOak: THREE.MeshStandardMaterial;
  hullChestnut: THREE.MeshStandardMaterial;
  deckPlank: THREE.MeshStandardMaterial;
  sparTimber: THREE.MeshStandardMaterial;
  sailCanvas: THREE.MeshStandardMaterial;
  windowGlow: THREE.MeshStandardMaterial;
  accentGold: THREE.MeshStandardMaterial;
  accentTerracotta: THREE.MeshStandardMaterial;
  accentVerdigris: THREE.MeshStandardMaterial;
  accentBronze: THREE.MeshStandardMaterial;
}

export function createHarborVesselMaterials(
  resources: ResourceManager,
  textures: ProceduralTexturePack
): HarborVesselMaterials {
  return {
    hullOak: resources.registerMaterial(
      'harbor_vessel_hull_oak',
      new THREE.MeshStandardMaterial({
        map: textures.darkOak.map,
        bumpMap: textures.darkOak.bumpMap,
        bumpScale: 0.04,
        roughness: 0.84,
        metalness: 0.04,
        vertexColors: true,
        side: THREE.DoubleSide,
      })
    ),
    hullChestnut: resources.registerMaterial(
      'harbor_vessel_hull_chestnut',
      new THREE.MeshStandardMaterial({
        map: textures.darkOak.map,
        bumpMap: textures.darkOak.bumpMap,
        bumpScale: 0.04,
        color: '#9c7858',
        roughness: 0.82,
        metalness: 0.04,
        vertexColors: true,
        side: THREE.DoubleSide,
      })
    ),
    deckPlank: resources.registerMaterial(
      'harbor_vessel_deck_plank',
      new THREE.MeshStandardMaterial({
        map: textures.deckPlanks.map,
        bumpMap: textures.deckPlanks.bumpMap,
        bumpScale: 0.035,
        color: '#c9b392',
        roughness: 0.88,
        metalness: 0.02,
      })
    ),
    sparTimber: resources.registerMaterial(
      'harbor_vessel_spar_timber',
      new THREE.MeshStandardMaterial({
        map: textures.darkOak.map,
        color: '#6e5034',
        roughness: 0.8,
        metalness: 0.05,
      })
    ),
    sailCanvas: resources.registerMaterial(
      'harbor_vessel_sail_canvas',
      new THREE.MeshStandardMaterial({
        map: textures.sailCloth.map,
        bumpMap: textures.sailCloth.bumpMap,
        bumpScale: 0.02,
        color: '#d6cbb3',
        roughness: 0.91,
        metalness: 0.0,
        side: THREE.DoubleSide,
      })
    ),
    windowGlow: resources.registerMaterial(
      'harbor_vessel_window_glow',
      new THREE.MeshStandardMaterial({
        color: '#ffd996',
        emissive: '#f58d2c',
        emissiveIntensity: 1.55,
        roughness: 0.3,
      })
    ),
    accentGold: resources.registerMaterial(
      'harbor_vessel_accent_gold',
      new THREE.MeshStandardMaterial({
        map: textures.brass,
        color: '#cca052',
        roughness: 0.42,
        metalness: 0.65,
      })
    ),
    accentTerracotta: resources.registerMaterial(
      'harbor_vessel_accent_terracotta',
      new THREE.MeshStandardMaterial({
        color: '#8f3a2a',
        roughness: 0.78,
        metalness: 0.05,
      })
    ),
    accentVerdigris: resources.registerMaterial(
      'harbor_vessel_accent_verdigris',
      new THREE.MeshStandardMaterial({
        color: '#3f6e64',
        roughness: 0.72,
        metalness: 0.14,
      })
    ),
    accentBronze: resources.registerMaterial(
      'harbor_vessel_accent_bronze',
      new THREE.MeshStandardMaterial({
        color: '#4e3927',
        roughness: 0.74,
        metalness: 0.12,
      })
    ),
  };
}

/**
 * Normalizes attributes across geometries, merges them into a single draw call,
 * and disposes every intermediate temporary geometry cleanly.
 */
function mergeBatch(geos: THREE.BufferGeometry[], withVertexColor = false): THREE.BufferGeometry | null {
  if (geos.length === 0) return null;
  const prepared: THREE.BufferGeometry[] = [];

  for (const raw of geos) {
    const g = raw.index ? raw.toNonIndexed() : raw.clone();
    if (!g.attributes.normal) {
      g.computeVertexNormals();
    }
    const posAttr = g.attributes.position;
    if (!posAttr) {
      g.dispose();
      raw.dispose();
      continue;
    }
    const count = posAttr.count;
    if (!g.attributes.uv) {
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    }
    if (withVertexColor) {
      if (!g.attributes.color) {
        const cols = new Float32Array(count * 3);
        cols.fill(1);
        g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
      }
    } else if (g.attributes.color) {
      g.deleteAttribute('color');
    }
    // Keep only position, normal, uv (+ optional color) so mergeGeometries never mismatches
    for (const key of Object.keys(g.attributes)) {
      if (key !== 'position' && key !== 'normal' && key !== 'uv' && (!withVertexColor || key !== 'color')) {
        g.deleteAttribute(key);
      }
    }
    prepared.push(g);
    raw.dispose();
  }

  const merged = mergeGeometries(prepared, false);
  for (const p of prepared) p.dispose();
  if (!merged) {
    throw new Error('[HarborVessels] Failed to merge vessel geometry batch');
  }
  return merged;
}

function addTransformed(
  bucket: THREE.BufferGeometry[],
  geo: THREE.BufferGeometry,
  pos: [number, number, number],
  rot: [number, number, number] = [0, 0, 0],
  scale: [number, number, number] = [1, 1, 1]
): void {
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(pos[0], pos[1], pos[2]),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rot[0], rot[1], rot[2], 'YXZ')),
    new THREE.Vector3(scale[0], scale[1], scale[2])
  );
  geo.applyMatrix4(m);
  bucket.push(geo);
}

function addCableGeo(
  bucket: THREE.BufferGeometry[],
  a: THREE.Vector3,
  b: THREE.Vector3,
  radius = 0.022
): void {
  const dist = a.distanceTo(b);
  if (dist < 0.05) return;
  const mid = a.clone().add(b).multiplyScalar(0.5);
  const dir = b.clone().sub(a).normalize();
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
  const mat = new THREE.Matrix4().compose(mid, q, new THREE.Vector3(1, 1, 1));
  const cyl = new THREE.CylinderGeometry(radius, radius, dist, 5);
  cyl.applyMatrix4(mat);
  bucket.push(cyl);
}

interface HullSpec {
  length: number;
  halfBeam: number;
  keelY: number;
  waistRailY: number;
  bowSheerRise: number;
  sternSheerRise: number;
  sternWidthRatio: number;
  bowSharpness: number;
  stations: number;
  profilePts: number;
  tarTint: string;
  upperTint: string;
}

function hullHalfWidthAt(t: number, spec: HullSpec): number {
  // t = 0 at bow (-length/2), t = 1 at stern (+length/2)
  if (t < 0.54) {
    const u = t / 0.54;
    return 0.12 + (spec.halfBeam - 0.12) * Math.pow(Math.sin(u * Math.PI * 0.5), spec.bowSharpness);
  }
  const u = (t - 0.54) / 0.46;
  return spec.halfBeam * (1 - (1 - spec.sternWidthRatio) * u * u);
}

function hullRailYAt(t: number, spec: HullSpec): number {
  if (t < 0.32) {
    const u = (0.32 - t) / 0.32;
    return spec.waistRailY + spec.bowSheerRise * u * u;
  }
  if (t > 0.62) {
    const u = (t - 0.62) / 0.38;
    return spec.waistRailY + spec.sternSheerRise * Math.pow(u, 1.55);
  }
  return spec.waistRailY;
}

/**
 * Builds a realistic lofted wooden sailing-ship hull with tapered bow, curved tumblehome,
 * rising bow/stern sheer, tarred waterline vertex shading, and closed sculpted stern transom.
 */
function buildLoftedVesselHull(spec: HullSpec): {
  hullGeo: THREE.BufferGeometry;
  transomGeo: THREE.BufferGeometry;
  deckGeo: THREE.BufferGeometry;
  strakeGeos: THREE.BufferGeometry[];
} {
  const { stations, profilePts } = spec;
  const halfLen = spec.length * 0.5;
  const positions: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const tarCol = new THREE.Color(spec.tarTint);
  const woodCol = new THREE.Color(spec.upperTint);
  const tmpCol = new THREE.Color();

  for (let s = 0; s <= stations; s++) {
    const t = s / stations;
    const z = THREE.MathUtils.lerp(-halfLen, halfLen, t);
    const beam = hullHalfWidthAt(t, spec);
    const railY = hullRailYAt(t, spec);
    const keelY = spec.keelY + (1 - Math.sin(t * Math.PI)) * 0.38;

    for (let p = 0; p < profilePts; p++) {
      const v = (p / (profilePts - 1)) * 2 - 1; // -1 (port) .. 0 (keel) .. +1 (stbd)
      const absV = Math.abs(v);
      const sign = Math.sign(v);
      const xScale = Math.pow(absV, 0.56) * (1 - 0.08 * Math.pow(absV, 4));
      const x = sign * beam * xScale;
      const y = THREE.MathUtils.lerp(keelY, railY, Math.pow(absV, 1.28));

      positions.push(x, y, z);
      uvs.push(t * 3.8, (p / (profilePts - 1)) * 1.8);

      const waterlineBlend = THREE.MathUtils.smoothstep(y, -0.05, 0.72);
      tmpCol.lerpColors(tarCol, woodCol, waterlineBlend);
      colors.push(tmpCol.r, tmpCol.g, tmpCol.b);
    }
  }

  for (let s = 0; s < stations; s++) {
    for (let p = 0; p < profilePts - 1; p++) {
      const a = s * profilePts + p;
      const b = (s + 1) * profilePts + p;
      const c = (s + 1) * profilePts + (p + 1);
      const d = s * profilePts + (p + 1);
      indices.push(a, d, b, b, d, c);
    }
  }

  const hullGeo = new THREE.BufferGeometry();
  hullGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  hullGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  hullGeo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  hullGeo.setIndex(indices);
  hullGeo.computeVertexNormals();

  // Flush curved stern transom fan matching the exact stern cross-section profile (zero boxy corners!)
  const sternCenterY = (spec.keelY + 0.38 + hullRailYAt(1, spec)) * 0.52;
  const tPos: number[] = [];
  const tUv: number[] = [];
  const tCol: number[] = [];
  const sternBaseIdx = stations * profilePts;
  const getSternVert = (p: number): [number, number, number, number, number, number] => {
    const idx = sternBaseIdx + p;
    return [
      positions[idx * 3]!,
      positions[idx * 3 + 1]!,
      positions[idx * 3 + 2]!,
      colors[idx * 3]!,
      colors[idx * 3 + 1]!,
      colors[idx * 3 + 2]!,
    ];
  };
  const centerBlend = THREE.MathUtils.smoothstep(sternCenterY, -0.05, 0.72);
  const centerCol = new THREE.Color().lerpColors(tarCol, woodCol, centerBlend);
  for (let p = 0; p < profilePts - 1; p++) {
    const [x0, y0, z0, r0, g0, b0] = getSternVert(p);
    const [x1, y1, z1, r1, g1, b1] = getSternVert(p + 1);
    tPos.push(0, sternCenterY, halfLen, x1, y1, z1, x0, y0, z0);
    tUv.push(0.5, 0.5, (p + 1) / (profilePts - 1), 0, p / (profilePts - 1), 0);
    tCol.push(centerCol.r, centerCol.g, centerCol.b, r1, g1, b1, r0, g0, b0);
  }
  // Close top horizontal rail chord across the stern transom
  const [lx, ly, lz, lr, lg, lb] = getSternVert(0);
  const [rx, ry, rz, rr, rg, rb] = getSternVert(profilePts - 1);
  tPos.push(0, sternCenterY, halfLen, lx, ly, lz, rx, ry, rz);
  tUv.push(0.5, 0.5, 0, 1, 1, 1);
  tCol.push(centerCol.r, centerCol.g, centerCol.b, lr, lg, lb, rr, rg, rb);

  const transomGeo = new THREE.BufferGeometry();
  transomGeo.setAttribute('position', new THREE.Float32BufferAttribute(tPos, 3));
  transomGeo.setAttribute('uv', new THREE.Float32BufferAttribute(tUv, 2));
  transomGeo.setAttribute('color', new THREE.Float32BufferAttribute(tCol, 3));
  transomGeo.computeVertexNormals();

  // Tapered wooden planked deck following exact hull outline
  const shape = new THREE.Shape();
  const deckSteps = 14;
  for (let i = 0; i <= deckSteps; i++) {
    const t = i / deckSteps;
    const z = THREE.MathUtils.lerp(-halfLen + 0.25, halfLen - 0.15, t);
    const w = Math.max(0.08, hullHalfWidthAt(t, spec) - 0.14);
    if (i === 0) shape.moveTo(w, z);
    else shape.lineTo(w, z);
  }
  for (let i = deckSteps; i >= 0; i--) {
    const t = i / deckSteps;
    const z = THREE.MathUtils.lerp(-halfLen + 0.25, halfLen - 0.15, t);
    const w = Math.max(0.08, hullHalfWidthAt(t, spec) - 0.14);
    shape.lineTo(-w, z);
  }
  shape.closePath();
  const deckGeo = new THREE.ExtrudeGeometry(shape, { depth: 0.16, bevelEnabled: false, curveSegments: 1 });
  deckGeo.rotateX(Math.PI * 0.5);
  deckGeo.translate(0, spec.waistRailY - 0.52, 0);

  // Decorative exterior sheer strake & wooden cap-rails tracing port & starboard contours
  const strakeGeos: THREE.BufferGeometry[] = [];
  for (const side of [-1, 1]) {
    const strakePts: THREE.Vector3[] = [];
    for (let s = 0; s <= 12; s++) {
      const t = s / 12;
      const z = THREE.MathUtils.lerp(-halfLen + 0.2, halfLen - 0.08, t);
      const x = side * (hullHalfWidthAt(t, spec) + 0.04);
      const y = hullRailYAt(t, spec) - 0.34;
      strakePts.push(new THREE.Vector3(x, y, z));
    }
    const curve = new THREE.CatmullRomCurve3(strakePts);
    strakeGeos.push(new THREE.TubeGeometry(curve, 18, 0.07, 5, false));
  }

  return { hullGeo, transomGeo, deckGeo, strakeGeos };
}

/**
 * Builds a gracefully curved billowing or partially reefed canvas sail (no flat rectangles!).
 */
function buildCurvedSailGeo(
  width: number,
  height: number,
  bellyDepth: number,
  taperTop = 0.86
): THREE.BufferGeometry {
  const geo = new THREE.PlaneGeometry(width, height, 8, 6);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const vx = pos.getX(i);
    const vy = pos.getY(i);
    const nx = vx / (width * 0.5);
    const ny = (vy + height * 0.5) / height; // 0 bottom .. 1 top
    pos.setX(i, vx * THREE.MathUtils.lerp(1.06, taperTop, ny));
    const belly = Math.sin(ny * Math.PI) * Math.cos(nx * Math.PI * 0.44) * bellyDepth;
    pos.setZ(i, belly);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a curved triangular lateen or jib sail geometry with authentic wind camber.
 */
function buildLateenSailGeo(yardLength: number, dropHeight: number, camber: number): THREE.BufferGeometry {
  const geo = new THREE.PlaneGeometry(yardLength, dropHeight, 8, 5);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const vx = pos.getX(i); // -L/2 .. +L/2
    const vy = pos.getY(i); // -H/2 .. +H/2
    const u = (vx + yardLength * 0.5) / yardLength; // 0 tack .. 1 peak
    const v = (vy + dropHeight * 0.5) / dropHeight; // 0 foot .. 1 yard edge
    // Narrow to a triangular tack at u=0 and graceful clew sweep at u=1
    const triScale = Math.sin(u * Math.PI * 0.82) * 0.92 + 0.08;
    const ny = THREE.MathUtils.lerp(dropHeight * 0.5 - dropHeight * triScale, dropHeight * 0.5, v);
    const belly = Math.sin(u * Math.PI) * Math.sin(v * Math.PI) * camber;
    pos.setY(i, ny);
    pos.setZ(i, belly);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds one of four visually distinct, realistic low-poly historic wooden sailing vessels
 * for Port Caldera's working waterfront, batched into ~6 draw calls total.
 */
export function buildMooredHarborVessel(
  vesselClass: HarborVesselClass,
  mats: HarborVesselMaterials
): THREE.Group {
  const group = new THREE.Group();
  group.name = `HarborVessel_${vesselClass}`;

  const hullBucket: THREE.BufferGeometry[] = [];
  const deckBucket: THREE.BufferGeometry[] = [];
  const sparBucket: THREE.BufferGeometry[] = [];
  const accentBucket: THREE.BufferGeometry[] = [];
  const sailBucket: THREE.BufferGeometry[] = [];
  const glowBucket: THREE.BufferGeometry[] = [];

  const specs: Record<HarborVesselClass, HullSpec> = {
    trade_carrack: {
      length: 14.8,
      halfBeam: 2.15,
      keelY: -1.15,
      waistRailY: 2.2,
      bowSheerRise: 0.72,
      sternSheerRise: 1.45,
      sternWidthRatio: 0.76,
      bowSharpness: 0.72,
      stations: 14,
      profilePts: 9,
      tarTint: '#2a2018',
      upperTint: '#b49a7c',
    },
    coastal_brigantine: {
      length: 13.8,
      halfBeam: 1.92,
      keelY: -1.05,
      waistRailY: 1.95,
      bowSheerRise: 0.65,
      sternSheerRise: 0.92,
      sternWidthRatio: 0.72,
      bowSharpness: 0.8,
      stations: 14,
      profilePts: 9,
      tarTint: '#29211b',
      upperTint: '#c2a684',
    },
    lateen_felucca: {
      length: 12.8,
      halfBeam: 1.82,
      keelY: -0.95,
      waistRailY: 1.72,
      bowSheerRise: 0.85,
      sternSheerRise: 0.76,
      sternWidthRatio: 0.62,
      bowSharpness: 0.88,
      stations: 14,
      profilePts: 9,
      tarTint: '#2d2219',
      upperTint: '#c7aa86',
    },
    harbor_sloop: {
      length: 10.6,
      halfBeam: 1.66,
      keelY: -0.88,
      waistRailY: 1.62,
      bowSheerRise: 0.56,
      sternSheerRise: 0.58,
      sternWidthRatio: 0.68,
      bowSharpness: 0.82,
      stations: 12,
      profilePts: 9,
      tarTint: '#26211c',
      upperTint: '#bfa486',
    },
  };

  const spec = specs[vesselClass];
  const halfLen = spec.length * 0.5;
  const deckY = spec.waistRailY - 0.52;
  const { hullGeo, transomGeo, deckGeo, strakeGeos } = buildLoftedVesselHull(spec);

  hullBucket.push(hullGeo, transomGeo);
  deckBucket.push(deckGeo);
  accentBucket.push(...strakeGeos);

  // Curved wooden stempost prow curving forward from keel up toward bowsprit
  const stemCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, spec.keelY + 0.2, -halfLen + 0.5),
    new THREE.Vector3(0, 0.55, -halfLen - 0.15),
    new THREE.Vector3(0, spec.waistRailY + spec.bowSheerRise + 0.2, -halfLen - 0.45),
  ]);
  sparBucket.push(new THREE.TubeGeometry(stemCurve, 10, 0.13, 6, false));

  // Port & Starboard curved wooden cap-rails topping the bulwarks
  for (const side of [-1, 1]) {
    const railPts: THREE.Vector3[] = [];
    for (let s = 0; s <= 12; s++) {
      const t = s / 12;
      const z = THREE.MathUtils.lerp(-halfLen + 0.15, halfLen - 0.05, t);
      railPts.push(new THREE.Vector3(side * (hullHalfWidthAt(t, spec) - 0.06), hullRailYAt(t, spec) + 0.06, z));
    }
    sparBucket.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(railPts), 16, 0.065, 5, false));
  }

  // Angled wooden bowsprit extending forward past the stempost
  const bowspritLen = vesselClass === 'lateen_felucca' ? 3.2 : vesselClass === 'harbor_sloop' ? 3.5 : 4.2;
  addTransformed(
    sparBucket,
    new THREE.CylinderGeometry(0.055, 0.115, bowspritLen, 8),
    [0, spec.waistRailY + spec.bowSheerRise + 0.22, -halfLen - bowspritLen * 0.34],
    [Math.PI * 0.5 + 0.32, 0, 0]
  );
  // Neatly lashed furled jib along bowsprit
  addTransformed(
    sailBucket,
    new THREE.CylinderGeometry(0.09, 0.13, bowspritLen * 0.58, 7),
    [0, spec.waistRailY + spec.bowSheerRise + 0.34, -halfLen - bowspritLen * 0.4],
    [Math.PI * 0.5 + 0.32, 0, 0]
  );

  // Raised stern cabin / poop deck superstructure tailored to vessel class
  const sternW = hullHalfWidthAt(0.86, spec) * 1.72;
  const cabinLen = vesselClass === 'trade_carrack' ? 4.2 : vesselClass === 'harbor_sloop' ? 2.6 : 3.4;
  const cabinH = vesselClass === 'trade_carrack' ? 1.55 : vesselClass === 'harbor_sloop' ? 0.85 : 1.12;
  const cabinZ = halfLen - cabinLen * 0.52 - 0.15;
  addTransformed(
    sparBucket,
    new THREE.BoxGeometry(sternW, cabinH, cabinLen),
    [0, deckY + cabinH * 0.5, cabinZ]
  );
  // Planked roof atop the stern quarterdeck / poop deck + aft taffrail
  addTransformed(
    deckBucket,
    new THREE.BoxGeometry(sternW + 0.14, 0.14, cabinLen + 0.16),
    [0, deckY + cabinH + 0.06, cabinZ]
  );
  addTransformed(
    accentBucket,
    new THREE.BoxGeometry(sternW + 0.18, 0.16, 0.16),
    [0, deckY + cabinH + 0.58, halfLen - 0.2]
  );

  // Warm glowing stern gallery windows + brass-rimmed side portholes
  const winCount = vesselClass === 'harbor_sloop' ? 2 : 3;
  for (let i = 0; i < winCount; i++) {
    const wx = ((i - (winCount - 1) * 0.5) / Math.max(1, winCount - 1)) * (sternW * 0.56);
    addTransformed(
      glowBucket,
      new THREE.BoxGeometry(0.32, 0.34, 0.08),
      [wx, deckY + cabinH * 0.62, halfLen + 0.04]
    );
  }
  for (const side of [-1, 1]) {
    const portZList = vesselClass === 'harbor_sloop' ? [cabinZ] : [cabinZ - 0.85, cabinZ + 0.72];
    for (const pz of portZList) {
      const px = side * (hullHalfWidthAt((pz + halfLen) / spec.length, spec) + 0.01);
      addTransformed(
        glowBucket,
        new THREE.CylinderGeometry(0.13, 0.13, 0.08, 8),
        [px, deckY + 0.42, pz],
        [0, 0, Math.PI * 0.5]
      );
    }
  }

  // Hanging brass stern lantern post + warm glowing lamp
  addTransformed(
    sparBucket,
    new THREE.CylinderGeometry(0.035, 0.045, 1.35, 6),
    [0, deckY + cabinH + 0.75, halfLen - 0.18],
    [0.24, 0, 0]
  );
  addTransformed(
    glowBucket,
    new THREE.SphereGeometry(0.24, 8, 6),
    [0, deckY + cabinH + 1.48, halfLen - 0.02]
  );

  // Midship wooden cargo hatch + deck trade barrels & crates for authentic working-port life
  addTransformed(
    sparBucket,
    new THREE.BoxGeometry(spec.halfBeam * 0.88, 0.24, spec.length * 0.16),
    [0, deckY + 0.12, -0.4]
  );
  addTransformed(
    deckBucket,
    new THREE.BoxGeometry(spec.halfBeam * 0.76, 0.08, spec.length * 0.14),
    [0, deckY + 0.26, -0.4]
  );
  for (const [bx, bz] of [
    [-spec.halfBeam * 0.55, 0.65],
    [-spec.halfBeam * 0.48, 1.25],
    [spec.halfBeam * 0.52, -1.6],
  ] as const) {
    addTransformed(
      deckBucket,
      new THREE.CylinderGeometry(0.22, 0.2, 0.62, 8),
      [bx, deckY + 0.31, bz]
    );
  }

  const spritTip = new THREE.Vector3(
    0,
    spec.waistRailY + spec.bowSheerRise + 0.82,
    -halfLen - bowspritLen * 0.76
  );

  // --- DISTINCT RIGGING, MASTS, YARDARMS & SAILS PER VESSEL CLASS ---
  const addShrouds = (mastZ: number, mastTopY: number, spanZ = 0.75) => {
    const t = THREE.MathUtils.clamp((mastZ + halfLen) / spec.length, 0.12, 0.88);
    const railX = hullHalfWidthAt(t, spec) - 0.08;
    const railY = hullRailYAt(t, spec);
    const topAnchor = new THREE.Vector3(0, mastTopY * 0.72, mastZ);
    for (const side of [-1, 1]) {
      for (const dz of [-spanZ, spanZ]) {
        addCableGeo(sparBucket, new THREE.Vector3(side * railX, railY, mastZ + dz), topAnchor, 0.018);
      }
    }
  };

  if (vesselClass === 'trade_carrack') {
    // Raised forecastle deck at bow
    const foreW = hullHalfWidthAt(0.18, spec) * 1.55;
    addTransformed(deckBucket, new THREE.BoxGeometry(foreW, 0.16, 2.8), [0, deckY + 0.55, -halfLen + 2.0]);

    const masts: Array<[number, number, number]> = [
      [-2.5, 13.8, 0.21], // Foremast
      [1.7, 12.0, 0.18],  // Main/Mizzen mast
    ];
    for (let i = 0; i < masts.length; i++) {
      const [mz, mh, mr] = masts[i]!;
      addTransformed(sparBucket, new THREE.CylinderGeometry(mr * 0.45, mr, mh, 8), [0, deckY + mh * 0.5, mz]);
      // Crow's nest lookout basket
      addTransformed(
        sparBucket,
        new THREE.CylinderGeometry(0.62, 0.48, 0.42, 8),
        [0, deckY + mh * 0.68, mz]
      );
      // Lower & upper square yards with neatly furled canvas rolls
      for (const [frac, span] of [
        [0.44, i === 0 ? 6.4 : 5.4],
        [0.76, i === 0 ? 4.8 : 4.1],
      ] as const) {
        const yy = deckY + mh * frac;
        addTransformed(
          sparBucket,
          new THREE.CylinderGeometry(0.06, 0.085, span, 6),
          [0, yy, mz - 0.18],
          [0, 0.14, Math.PI * 0.5]
        );
        addTransformed(
          sailBucket,
          new THREE.CylinderGeometry(0.22, 0.2, span * 0.86, 8),
          [0, yy - 0.2, mz - 0.2],
          [0, 0.14, Math.PI * 0.5]
        );
      }
      addShrouds(mz, deckY + mh);
    }
    addCableGeo(sparBucket, new THREE.Vector3(0, deckY + 13.1, -2.5), spritTip, 0.022);
    addCableGeo(sparBucket, new THREE.Vector3(0, deckY + 12.8, -2.5), new THREE.Vector3(0, deckY + 11.4, 1.7), 0.02);
    addCableGeo(sparBucket, new THREE.Vector3(0, deckY + 11.4, 1.7), new THREE.Vector3(0, deckY + cabinH + 0.5, halfLen - 0.2), 0.02);
    // Masthead pennant
    addTransformed(accentBucket, buildCurvedSailGeo(1.7, 0.34, 0.08, 0.35), [0.85, deckY + 13.6, -2.5], [0, 0.2, 0]);
  } else if (vesselClass === 'coastal_brigantine') {
    // Foremast: square-rigged with half-brailed topsail
    const foreZ = -2.35;
    const foreH = 13.0;
    addTransformed(sparBucket, new THREE.CylinderGeometry(0.08, 0.18, foreH, 8), [0, deckY + foreH * 0.5, foreZ]);
    addTransformed(sparBucket, new THREE.BoxGeometry(1.15, 0.09, 0.12), [0, deckY + foreH * 0.66, foreZ]);
    for (const [frac, span] of [
      [0.42, 5.8],
      [0.74, 4.4],
    ] as const) {
      const yy = deckY + foreH * frac;
      addTransformed(sparBucket, new THREE.CylinderGeometry(0.055, 0.08, span, 6), [0, yy, foreZ - 0.16], [0, -0.16, Math.PI * 0.5]);
      addTransformed(sailBucket, new THREE.CylinderGeometry(0.19, 0.18, span * 0.85, 8), [0, yy - 0.18, foreZ - 0.18], [0, -0.16, Math.PI * 0.5]);
    }
    addShrouds(foreZ, deckY + foreH);

    // Main/Mizzen mast: raked aft with gaff boom + curved reefed fore-and-aft sail
    const mainZ = 1.65;
    const mainH = 12.2;
    addTransformed(sparBucket, new THREE.CylinderGeometry(0.075, 0.16, mainH, 8), [0, deckY + mainH * 0.5, mainZ], [0.06, 0, 0]);
    // Lower boom & upper angled gaff spar
    addTransformed(sparBucket, new THREE.CylinderGeometry(0.055, 0.07, 4.6, 6), [0, deckY + 2.4, mainZ + 2.2], [Math.PI * 0.5, 0, 0]);
    addTransformed(sparBucket, new THREE.CylinderGeometry(0.045, 0.06, 3.6, 6), [0, deckY + 7.6, mainZ + 1.55], [Math.PI * 0.5 - 0.36, 0, 0]);
    // Neatly brailed gaff sail along boom
    addTransformed(sailBucket, new THREE.CylinderGeometry(0.18, 0.15, 4.2, 8), [0, deckY + 2.62, mainZ + 2.15], [Math.PI * 0.5, 0, 0]);
    addShrouds(mainZ, deckY + mainH);

    addCableGeo(sparBucket, new THREE.Vector3(0, deckY + 12.4, foreZ), spritTip, 0.02);
    addCableGeo(sparBucket, new THREE.Vector3(0, deckY + 11.8, foreZ), new THREE.Vector3(0, deckY + 11.5, mainZ), 0.018);
    addTransformed(accentBucket, buildCurvedSailGeo(1.55, 0.3, 0.07, 0.32), [0.75, deckY + foreH - 0.1, foreZ], [0, -0.15, 0]);
  } else if (vesselClass === 'lateen_felucca') {
    // Authentic Mediterranean twin-masted lateen trader with long diagonal yards & curved brailed sails
    const lateenMasts: Array<[number, number, number, number]> = [
      [-1.9, 10.6, 8.6, 0.54],  // Fore lateen mast
      [1.8, 8.8, 6.8, 0.58],    // Aft lateen mast
    ];
    for (const [mz, mh, yardLen, tilt] of lateenMasts) {
      addTransformed(sparBucket, new THREE.CylinderGeometry(0.07, 0.16, mh, 8), [0, deckY + mh * 0.5, mz], [-0.07, 0, 0]);
      // Long angled diagonal lateen yardarm
      const pivotY = deckY + mh * 0.68;
      addTransformed(
        sparBucket,
        new THREE.CylinderGeometry(0.04, 0.07, yardLen, 6),
        [0.14, pivotY, mz + 0.35],
        [Math.PI * 0.5 - tilt, 0.08, 0]
      );
      // Curved partially brailed lateen canvas hanging beneath the diagonal spar
      addTransformed(
        sailBucket,
        buildLateenSailGeo(yardLen * 0.84, 2.05, 0.32),
        [0.24, pivotY - 0.62, mz + 0.35],
        [tilt * 0.85, Math.PI * 0.5 + 0.08, 0]
      );
      addShrouds(mz, deckY + mh, 0.6);
    }
    // Shaded deck cargo awning over aft waist
    addTransformed(
      sailBucket,
      buildCurvedSailGeo(2.5, 2.2, 0.25, 0.96),
      [0, deckY + 1.85, 0.1],
      [-Math.PI * 0.5, 0, 0]
    );
    addCableGeo(sparBucket, new THREE.Vector3(0, deckY + 10.1, -1.9), spritTip, 0.018);
    addTransformed(accentBucket, buildCurvedSailGeo(1.4, 0.28, 0.06, 0.3), [0.7, deckY + 10.5, -1.9]);
  } else {
    // harbor_sloop: nimble single-masted cutter with tall raked mast, crosstrees, boom & half-set gaff sail
    const mastZ = -0.75;
    const mastH = 11.4;
    addTransformed(sparBucket, new THREE.CylinderGeometry(0.07, 0.16, mastH, 8), [0, deckY + mastH * 0.5, mastZ], [0.08, 0, 0]);
    addTransformed(sparBucket, new THREE.BoxGeometry(1.05, 0.08, 0.1), [0, deckY + mastH * 0.68, mastZ + 0.3]);
    // Gaff boom + upper gaff spar
    addTransformed(sparBucket, new THREE.CylinderGeometry(0.05, 0.07, 4.4, 6), [0, deckY + 2.1, mastZ + 2.3], [Math.PI * 0.5, 0, 0]);
    addTransformed(sparBucket, new THREE.CylinderGeometry(0.04, 0.055, 3.2, 6), [0, deckY + 7.2, mastZ + 1.65], [Math.PI * 0.5 - 0.38, 0, 0]);
    // Neatly furled mainsail bundle + loose curved pennant at masthead
    addTransformed(sailBucket, new THREE.CylinderGeometry(0.17, 0.14, 4.0, 8), [0, deckY + 2.32, mastZ + 2.25], [Math.PI * 0.5, 0, 0]);
    addShrouds(mastZ, deckY + mastH, 0.55);
    addCableGeo(sparBucket, new THREE.Vector3(0, deckY + mastH * 0.92, mastZ + 0.4), spritTip, 0.018);
    addCableGeo(sparBucket, new THREE.Vector3(0, deckY + mastH * 0.9, mastZ + 0.4), new THREE.Vector3(0, deckY + cabinH + 0.45, halfLen - 0.2), 0.016);
    addTransformed(accentBucket, buildCurvedSailGeo(1.3, 0.28, 0.06, 0.3), [0.65, deckY + mastH - 0.15, mastZ + 0.45]);
  }

  const hullMat =
    vesselClass === 'coastal_brigantine' || vesselClass === 'lateen_felucca'
      ? mats.hullChestnut
      : mats.hullOak;
  const accentMat =
    vesselClass === 'trade_carrack'
      ? mats.accentGold
      : vesselClass === 'lateen_felucca'
      ? mats.accentTerracotta
      : vesselClass === 'harbor_sloop'
      ? mats.accentVerdigris
      : mats.accentBronze;

  const hullMerged = mergeBatch(hullBucket, true);
  if (hullMerged) {
    const m = new THREE.Mesh(hullMerged, hullMat);
    m.castShadow = true;
    m.receiveShadow = true;
    group.add(m);
  }
  const deckMerged = mergeBatch(deckBucket, false);
  if (deckMerged) {
    const m = new THREE.Mesh(deckMerged, mats.deckPlank);
    m.receiveShadow = true;
    group.add(m);
  }
  const sparMerged = mergeBatch(sparBucket, false);
  if (sparMerged) {
    const m = new THREE.Mesh(sparMerged, mats.sparTimber);
    m.castShadow = true;
    group.add(m);
  }
  const accentMerged = mergeBatch(accentBucket, false);
  if (accentMerged) {
    group.add(new THREE.Mesh(accentMerged, accentMat));
  }
  const sailMerged = mergeBatch(sailBucket, false);
  if (sailMerged) {
    const m = new THREE.Mesh(sailMerged, mats.sailCanvas);
    m.castShadow = true;
    group.add(m);
  }
  const glowMerged = mergeBatch(glowBucket, false);
  if (glowMerged) {
    group.add(new THREE.Mesh(glowMerged, mats.windowGlow));
  }

  return group;
}

/**
 * Builds an unmistakable low-poly wooden sailing ship silhouette for the outer Eydor Bay
 * (lofted tapered hull, angled bowsprit, dual masts & curved billowing sails — only 3 draw calls).
 */
export function buildDistantSailingVessel(mats: HarborVesselMaterials): THREE.Group {
  const group = new THREE.Group();
  group.name = 'DistantSailingVessel';

  const spec: HullSpec = {
    length: 11.4,
    halfBeam: 1.55,
    keelY: -0.75,
    waistRailY: 1.48,
    bowSheerRise: 0.55,
    sternSheerRise: 0.72,
    sternWidthRatio: 0.68,
    bowSharpness: 0.8,
    stations: 8,
    profilePts: 7,
    tarTint: '#292018',
    upperTint: '#9c8369',
  };

  const { hullGeo, transomGeo, deckGeo, strakeGeos } = buildLoftedVesselHull(spec);
  deckGeo.dispose();
  for (const s of strakeGeos) s.dispose();
  const hullMerged = mergeBatch([hullGeo, transomGeo], true);
  if (hullMerged) {
    group.add(new THREE.Mesh(hullMerged, mats.hullOak));
  }

  const sparBucket: THREE.BufferGeometry[] = [];
  const sailBucket: THREE.BufferGeometry[] = [];
  const halfLen = spec.length * 0.5;
  const deckY = 1.15;

  // Bowsprit + 2 tapered masts + yards
  addTransformed(sparBucket, new THREE.CylinderGeometry(0.04, 0.08, 3.2, 6), [0, 2.05, -halfLen - 1.1], [Math.PI * 0.5 + 0.34, 0, 0]);
  addTransformed(sparBucket, new THREE.CylinderGeometry(0.06, 0.13, 10.8, 6), [0, deckY + 5.4, -1.6]);
  addTransformed(sparBucket, new THREE.CylinderGeometry(0.05, 0.11, 9.2, 6), [0, deckY + 4.6, 1.8]);
  addTransformed(sparBucket, new THREE.CylinderGeometry(0.04, 0.055, 4.6, 5), [0, deckY + 5.2, -1.75], [0, 0.15, Math.PI * 0.5]);
  addTransformed(sparBucket, new THREE.CylinderGeometry(0.035, 0.05, 3.8, 5), [0, deckY + 8.4, -1.72], [0, 0.15, Math.PI * 0.5]);
  addTransformed(sparBucket, new THREE.CylinderGeometry(0.035, 0.05, 3.8, 5), [0, deckY + 5.0, 1.65], [0, 0.15, Math.PI * 0.5]);

  // Curved billowing square sails + forward jib sail (clearly readable sailboat silhouette from afar!)
  addTransformed(sailBucket, buildCurvedSailGeo(4.3, 3.4, -0.72, 0.88), [0, deckY + 3.6, -1.82], [0, 0.15, 0]);
  addTransformed(sailBucket, buildCurvedSailGeo(3.5, 2.5, -0.58, 0.84), [0, deckY + 7.1, -1.78], [0, 0.15, 0]);
  addTransformed(sailBucket, buildCurvedSailGeo(3.5, 3.0, -0.62, 0.86), [0, deckY + 3.55, 1.58], [0, 0.15, 0]);
  addTransformed(sailBucket, buildLateenSailGeo(4.4, 2.1, 0.35), [0, deckY + 3.6, -halfLen + 0.3], [0.58, Math.PI * 0.5, 0]);

  const sparMerged = mergeBatch(sparBucket, false);
  if (sparMerged) group.add(new THREE.Mesh(sparMerged, mats.sparTimber));
  const sailMerged = mergeBatch(sailBucket, false);
  if (sailMerged) group.add(new THREE.Mesh(sailMerged, mats.sailCanvas));

  return group;
}
