import * as THREE from 'three';
import type { HeroTexturePack } from './HeroTextures';

export interface HumanRigJoints {
  pelvis: THREE.Group;
  spineLower: THREE.Group;
  chest: THREE.Group;
  neck: THREE.Group;
  head: THREE.Group;
  leftEye: THREE.Group;
  rightEye: THREE.Group;
  leftUpperLid: THREE.Group;
  rightUpperLid: THREE.Group;
  leftLowerLid: THREE.Group;
  rightLowerLid: THREE.Group;
  leftBrow: THREE.Group;
  rightBrow: THREE.Group;
  leftShoulder: THREE.Group;
  rightShoulder: THREE.Group;
  leftUpperArm: THREE.Group;
  rightUpperArm: THREE.Group;
  leftForearm: THREE.Group;
  rightForearm: THREE.Group;
  leftHand: THREE.Group;
  rightHand: THREE.Group;
  leftHip: THREE.Group;
  rightHip: THREE.Group;
  leftKnee: THREE.Group;
  rightKnee: THREE.Group;
  leftAnkle: THREE.Group;
  rightAnkle: THREE.Group;
  cloakChain: THREE.Group[];
  coatTailLeft: THREE.Group;
  coatTailRight: THREE.Group;
  coatTailBack: THREE.Group;
  hairBangs: THREE.Group[];
}

export interface BuiltHumanHero {
  root: THREE.Group;
  joints: HumanRigJoints;
  headWorldAnchor: THREE.Object3D;
}

function gauss(d: number, sigma: number): number {
  const x = d / sigma;
  return Math.exp(-0.5 * x * x);
}

function gauss2(du: number, dv: number, su: number, sv: number): number {
  return gauss(du, su) * gauss(dv, sv);
}

/**
 * Evaluates a point on the sculpted anatomical human head + neck surface
 * in head-local coordinates (facing -Z, crown at +Y, chin at -Y).
 * Exact (u, v) alignment with HeroTextures.ts 1024x1024 PBR face map.
 */
function evaluateHeadPoint(u: number, v: number, out: THREE.Vector3): THREE.Vector3 {
  const phi = (u - 0.5) * Math.PI * 2; // 0 = face centerline (-Z), ±PI = back of head (+Z)
  const sinPhi = Math.sin(phi);
  const cosPhi = Math.cos(phi);
  const du = u - 0.5;
  const absDu = Math.abs(du);

  // Split smoothly between cranium/face (v <= 0.80) and sculpted neck (v > 0.80)
  const neckBlend = THREE.MathUtils.smoothstep(v, 0.77, 0.86);

  // Vertical Y profile: crown (+0.118m) -> eyes (+0.015m) -> nose (-0.025m) -> chin (-0.106m) -> neck base (-0.205m)
  const theta = THREE.MathUtils.clamp(v / 0.81, 0, 1) * Math.PI;
  const headY = Math.cos(theta) * 0.112 + 0.006;
  const neckY = THREE.MathUtils.lerp(-0.102, -0.205, THREE.MathUtils.clamp((v - 0.78) / 0.22, 0, 1));
  const y = THREE.MathUtils.lerp(headY, neckY, neckBlend);

  // Base ellipsoidal cranium tapering realistically toward the jaw/chin (NOT a sphere!)
  const sinTheta = Math.sin(theta);
  let rx = 0.079 * sinTheta;
  let rz = 0.098 * sinTheta;

  // Slightly fuller back of cranium (occiput)
  if (cosPhi < 0) {
    rz *= 1 + Math.abs(cosPhi) * 0.06 * THREE.MathUtils.smoothstep(v, 0.1, 0.55);
  }

  // Taper lower face into masculine/adventurer jawline instead of balloon cheeks
  const lowerFaceMask = THREE.MathUtils.smoothstep(v, 0.44, 0.76);
  const frontMask = THREE.MathUtils.smoothstep(cosPhi, -0.15, 0.75);
  rx *= 1 - lowerFaceMask * 0.17 * (0.55 + 0.45 * frontMask);
  rz *= 1 - lowerFaceMask * 0.08 * (1 - frontMask);

  // Flat/slightly concave temporal planes above the ears
  const templeHollow = gauss2(absDu - 0.155, v - 0.34, 0.055, 0.095);
  rx -= templeHollow * 0.0065;

  // Defined jaw angle (gonion) tapering smoothly toward the chin
  const jawAngle = gauss2(absDu - 0.145, v - 0.67, 0.05, 0.065);
  rx += jawAngle * 0.0055;

  // Base cylindrical/anatomical neck radii with slight trapezius flare at the bottom
  const neckT = THREE.MathUtils.clamp((v - 0.80) / 0.20, 0, 1);
  let neckRx = 0.053 + neckT * neckT * 0.017;
  let neckRz = 0.055 + neckT * neckT * 0.014;

  // Sternocleidomastoid V-muscles & subtle Adam's apple on neck
  const scm = gauss2(absDu - (0.095 - neckT * 0.04), v - 0.90, 0.032, 0.07);
  neckRx += scm * 0.0032;
  neckRz += scm * 0.0025;
  const adamsApple = gauss2(du, v - 0.895, 0.022, 0.022) * Math.max(0, cosPhi);
  neckRz += adamsApple * 0.0045;

  const finalRx = THREE.MathUtils.lerp(rx, neckRx, neckBlend);
  const finalRz = THREE.MathUtils.lerp(rz, neckRz, neckBlend);

  let x = finalRx * sinPhi;
  // Neck sits slightly rearward under the skull (authentic human cervical alignment)
  const neckBackShift = neckBlend * 0.016;
  let z = -finalRz * cosPhi + neckBackShift;

  // --- HIGH-RELIEF ANATOMICAL FACIAL SCULPTING (strictly on the front face) ---
  if (cosPhi > 0.05 && neckBlend < 0.95) {
    const faceFade = THREE.MathUtils.smoothstep(cosPhi, 0.08, 0.45) * (1 - neckBlend);
    let forwardRelief = 0;

    // 1. Forehead prominence & supraorbital brow ridge (superciliary arch)
    const foreheadPlane = gauss2(du, v - 0.25, 0.125, 0.075);
    forwardRelief += foreheadPlane * 0.0045;

    const browArch =
      gauss2(absDu - 0.054, v - 0.362, 0.042, 0.024) +
      gauss2(du, v - 0.368, 0.022, 0.018) * 0.45;
    forwardRelief += browArch * 0.0078;

    // 2. Deep anatomical orbital eye sockets (carved INWARD so eyes sit inside skull)
    const eyeSocket = gauss2(absDu - 0.056, v - 0.432, 0.032, 0.031);
    forwardRelief -= eyeSocket * 0.0155;

    // 3. Sculpted zygomatic cheekbones + subtle hollowed buccal cheek contour below
    const cheekbone = gauss2(absDu - 0.095, v - 0.502, 0.046, 0.036);
    forwardRelief += cheekbone * 0.0082;
    const cheekHollow = gauss2(absDu - 0.105, v - 0.61, 0.042, 0.052);
    forwardRelief -= cheekHollow * 0.0052;

    // 4. Sculpted human nose: nasion dip, straight bony dorsal bridge, rounded tip, nostril wings & openings
    const nasionDip = gauss2(du, v - 0.422, 0.018, 0.018);
    forwardRelief -= nasionDip * 0.0032;

    const bridgeRamp =
      THREE.MathUtils.smoothstep(v, 0.415, 0.548) * (1 - THREE.MathUtils.smoothstep(v, 0.558, 0.592));
    const noseBridge = bridgeRamp * gauss(du, 0.017 + THREE.MathUtils.clamp((v - 0.43) * 0.05, 0, 0.008));
    forwardRelief += noseBridge * 0.0245;

    const noseTip = gauss2(du, v - 0.554, 0.019, 0.018);
    forwardRelief += noseTip * 0.0072;

    const nostrilWings = gauss2(absDu - 0.026, v - 0.566, 0.013, 0.013);
    forwardRelief += nostrilWings * 0.0088;

    const nostrilCavities = gauss2(absDu - 0.017, v - 0.581, 0.008, 0.008);
    forwardRelief -= nostrilCavities * 0.0058;

    // 5. Philtrum dimple, M-shaped Cupid's bow upper lip, recessed lip seam, lower lip pillow
    const philtrum = gauss2(du, v - 0.608, 0.011, 0.016);
    forwardRelief -= philtrum * 0.0028;

    // M-shaped Cupid's bow curve for upper lip
    const lipHalfSpan = 0.052;
    const lipMask = Math.max(0, 1 - Math.pow(absDu / lipHalfSpan, 2.2));
    const cupidsBowShift = -Math.exp(-Math.pow((absDu - 0.014) / 0.012, 2)) * 0.006 + Math.exp(-Math.pow(du / 0.008, 2)) * 0.004;
    const upperLip = lipMask * gauss(v - (0.638 + cupidsBowShift), 0.0105);
    const lipSeam = lipMask * gauss(v - 0.653, 0.0055);
    const lowerLip = Math.max(0, 1 - Math.pow(absDu / 0.048, 2.0)) * gauss(v - 0.671, 0.0125);

    forwardRelief += upperLip * 0.0082;
    forwardRelief -= lipSeam * 0.0052;
    forwardRelief += lowerLip * 0.0092;

    // 6. Labiomental crease & strong sculpted chin (mental protuberance)
    const chinFold = gauss2(du, v - 0.703, 0.042, 0.013);
    forwardRelief -= chinFold * 0.0045;
    const chinPad = gauss2(du, v - 0.746, 0.044, 0.028);
    forwardRelief += chinPad * 0.0115;

    // Apply facial relief outward along the local face normal direction
    z -= forwardRelief * faceFade * Math.max(0.25, cosPhi);
    x += forwardRelief * faceFade * sinPhi * 0.35;
  }

  // Tuck submental plane cleanly under the chin/jawline
  const underChinTuck = gauss2(du, v - 0.805, 0.14, 0.032) * Math.max(0, cosPhi);
  z += underChinTuck * 0.016;

  return out.set(x, y, z);
}

function buildAnatomicalHeadGeometry(): THREE.BufferGeometry {
  const uSegs = 72;
  const vSegs = 56;
  const vertCount = (uSegs + 1) * (vSegs + 1);
  const positions = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const indices: number[] = [];
  const tmp = new THREE.Vector3();

  let ptr = 0;
  let uvPtr = 0;
  for (let iv = 0; iv <= vSegs; iv++) {
    const v = iv / vSegs;
    for (let iu = 0; iu <= uSegs; iu++) {
      const u = iu / uSegs;
      evaluateHeadPoint(u, v, tmp);
      positions[ptr++] = tmp.x;
      positions[ptr++] = tmp.y;
      positions[ptr++] = tmp.z;

      // flipY=true on CanvasTexture means v=0 (crown, top of canvas) maps to uv.y=1.0
      uvs[uvPtr++] = u;
      uvs[uvPtr++] = 1 - v;
    }
  }

  for (let iv = 0; iv < vSegs; iv++) {
    for (let iu = 0; iu < uSegs; iu++) {
      const a = iv * (uSegs + 1) + iu;
      const b = a + 1;
      const c = b + (uSegs + 1);
      const d = a + (uSegs + 1);
      indices.push(a, b, d);
      indices.push(b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a multi-layer realistic human eye (sclera+iris sphere, glossy clearcoat cornea,
 * curved pivoting upper & lower eyelids with lash rims) positioned precisely inside the orbital socket.
 */
function buildRealisticEyeAssembly(
  side: -1 | 1,
  irisMat: THREE.Material,
  corneaMat: THREE.Material,
  eyelidSkinMat: THREE.Material,
  lashMat: THREE.Material
): {
  assembly: THREE.Group;
  eyeballPivot: THREE.Group;
  upperLidPivot: THREE.Group;
  lowerLidPivot: THREE.Group;
} {
  const socketPoint = evaluateHeadPoint(0.5 + side * 0.056, 0.432, new THREE.Vector3());
  const assembly = new THREE.Group();
  // Seat eyeball neatly inside the sculpted socket so cornea sits flush with the orbital rim
  assembly.position.set(socketPoint.x, socketPoint.y, socketPoint.z - 0.0025);

  const eyeRadius = 0.0124;

  const eyeballPivot = new THREE.Group();
  const eyeGeo = new THREE.SphereGeometry(eyeRadius, 24, 18);
  // Rotate so CanvasTexture center (u=0.5, v=0.5 = pupil/iris) faces straight forward (-Z)
  eyeGeo.rotateY(Math.PI * 0.5);
  const eyeball = new THREE.Mesh(eyeGeo, irisMat);
  eyeballPivot.add(eyeball);

  // Subtle wet glossy cornea shell catching real golden-hour sky & sun catchlights
  const corneaGeo = new THREE.SphereGeometry(eyeRadius * 1.035, 22, 16);
  const cornea = new THREE.Mesh(corneaGeo, corneaMat);
  eyeballPivot.add(cornea);
  assembly.add(eyeballPivot);

  // Sculpted upper eyelid shell wrapping snugly around the upper hemisphere of the eyeball
  const upperLidPivot = new THREE.Group();
  const lidR = eyeRadius * 1.13;
  const upperLidGeo = new THREE.SphereGeometry(lidR, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.48);
  const upperLid = new THREE.Mesh(upperLidGeo, eyelidSkinMat);
  // Rotate lid shell back slightly (~-0.38 rad open resting pose)
  upperLidPivot.add(upperLid);

  // Delicate curved upper eyelash margin positioned along the FRONT (-Z) edge of the upper eyelid
  const lashGeo = new THREE.TorusGeometry(lidR * 0.995, 0.0013, 6, 18, Math.PI * 0.72);
  const lash = new THREE.Mesh(lashGeo, lashMat);
  lash.rotation.x = -Math.PI * 0.5;
  lash.rotation.z = Math.PI * 0.14;
  lash.position.y = 0.0005;
  upperLidPivot.add(lash);
  // Positive X rotation tilts front (-Z) edge UPWARD to open the eye naturally
  upperLidPivot.rotation.x = 0.44;
  assembly.add(upperLidPivot);

  // Sculpted lower eyelid rim supporting the bottom edge of the iris
  const lowerLidPivot = new THREE.Group();
  const lowerLidGeo = new THREE.SphereGeometry(
    lidR * 0.995,
    20,
    10,
    0,
    Math.PI * 2,
    Math.PI * 0.54,
    Math.PI * 0.46
  );
  const lowerLid = new THREE.Mesh(lowerLidGeo, eyelidSkinMat);
  lowerLidPivot.add(lowerLid);
  // Negative X rotation tilts front (-Z) edge DOWNWARD to open the lower rim cleanly
  lowerLidPivot.rotation.x = -0.24;
  assembly.add(lowerLidPivot);

  return { assembly, eyeballPivot, upperLidPivot, lowerLidPivot };
}

function buildSculptedEyebrow(side: -1 | 1, hairMat: THREE.Material): THREE.Group {
  const browGroup = new THREE.Group();
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= 8; i++) {
    const t = i / 8;
    const u = 0.5 + side * (0.02 + t * 0.074);
    const arch = Math.sin(t * Math.PI) * 0.014 - t * 0.004;
    const v = 0.362 - arch;
    const p = evaluateHeadPoint(u, v, new THREE.Vector3());
    p.z -= 0.0032; // Rest naturally on the supraorbital ridge
    pts.push(p);
  }
  const curve = new THREE.CatmullRomCurve3(pts);
  const tube = new THREE.TubeGeometry(curve, 14, 0.0036, 7, false);
  // Taper brow smoothly toward the outer tail
  const pos = tube.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i);
    const py = pos.getY(i);
    const pz = pos.getZ(i);
    const tailFactor = THREE.MathUtils.clamp((Math.abs(px) - 0.012) / 0.048, 0, 1);
    const sample = curve.getPoint(tailFactor);
    const scale = 1.05 - tailFactor * 0.55;
    pos.setXYZ(
      i,
      sample.x + (px - sample.x) * scale,
      sample.y + (py - sample.y) * scale * 0.72,
      sample.z + (pz - sample.z) * scale * 0.65
    );
  }
  tube.computeVertexNormals();
  const mesh = new THREE.Mesh(tube, hairMat);
  browGroup.add(mesh);
  return browGroup;
}

function buildSculptedEar(side: -1 | 1, skinMat: THREE.Material): THREE.Group {
  const ear = new THREE.Group();
  const anchor = evaluateHeadPoint(0.5 + side * 0.245, 0.495, new THREE.Vector3());
  ear.position.set(anchor.x, anchor.y, anchor.z + 0.005);
  ear.rotation.y = side * 0.36;
  ear.rotation.z = -side * 0.1;

  // Sculpted outer helix rim (curved C-shape)
  const helixPts = [
    new THREE.Vector3(0, 0.016, -0.007),
    new THREE.Vector3(side * 0.006, 0.026, 0.002),
    new THREE.Vector3(side * 0.009, 0.012, 0.011),
    new THREE.Vector3(side * 0.008, -0.008, 0.009),
    new THREE.Vector3(side * 0.003, -0.024, 0.001),
    new THREE.Vector3(0, -0.022, -0.005),
  ];
  const helix = new THREE.Mesh(
    new THREE.TubeGeometry(new THREE.CatmullRomCurve3(helixPts), 14, 0.0034, 7, false),
    skinMat
  );
  // Inner ear shell / concha backing
  const shell = new THREE.Mesh(new THREE.SphereGeometry(0.016, 10, 10), skinMat);
  shell.scale.set(0.32, 1.35, 0.75);
  shell.position.set(side * 0.002, 0.0, 0.002);

  // Soft earlobe
  const lobe = new THREE.Mesh(new THREE.SphereGeometry(0.0068, 8, 8), skinMat);
  lobe.position.set(side * 0.002, -0.023, -0.001);
  lobe.scale.set(0.75, 1.15, 0.85);

  ear.add(shell, helix, lobe);
  return ear;
}

/**
 * Builds natural layered expedition hair: fitted scalp under-layer + 46 sculpted
 * tapered curved hair locks parted off-center, with animated wind-swept front strands.
 */
function buildLayeredHumanHair(hairMat: THREE.Material): {
  hairGroup: THREE.Group;
  windBangs: THREE.Group[];
} {
  const hairGroup = new THREE.Group();
  const windBangs: THREE.Group[] = [];

  // Fitted scalp coverage base (follows exact cranium surface so no gaps appear between locks)
  const uSegs = 36;
  const vSegs = 20;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const tmp = new THREE.Vector3();

  for (let iv = 0; iv <= vSegs; iv++) {
    const f = iv / vSegs;
    for (let iu = 0; iu <= uSegs; iu++) {
      const u = iu / uSegs;
      const absDu = Math.abs(u - 0.5);
      // Hairline stays high at forehead (v=0.22), curves down behind temples & low at nape (v=0.72)
      const maxV =
        absDu < 0.16
          ? 0.21 + absDu * 0.42
          : absDu < 0.27
          ? 0.28 + (absDu - 0.16) * 2.2
          : 0.52 + (absDu - 0.27) * 0.92;
      const v = f * Math.min(0.73, maxV);
      evaluateHeadPoint(u, v, tmp);
      const lift = 1.032 + Math.sin(f * Math.PI) * 0.032;
      positions.push(tmp.x * lift, tmp.y + 0.004 * (1 - f * 0.5), tmp.z * lift);
      uvs.push(u * 3, f * 2);
    }
  }
  for (let iv = 0; iv < vSegs; iv++) {
    for (let iu = 0; iu < uSegs; iu++) {
      const a = iv * (uSegs + 1) + iu;
      const b = a + 1;
      const c = b + (uSegs + 1);
      const d = a + (uSegs + 1);
      indices.push(a, b, d, b, c, d);
    }
  }
  const scalpGeo = new THREE.BufferGeometry();
  scalpGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  scalpGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  scalpGeo.setIndex(indices);
  scalpGeo.computeVertexNormals();
  const scalpMesh = new THREE.Mesh(scalpGeo, hairMat);
  scalpMesh.castShadow = true;
  hairGroup.add(scalpMesh);

  // Sculpted individual curved hair locks sweeping naturally back from an off-center part
  const addLock = (
    uStart: number,
    vStart: number,
    uEnd: number,
    vEnd: number,
    thickness: number,
    liftOut: number,
    isAnimatedBang = false
  ) => {
    const p0 = evaluateHeadPoint(uStart, vStart, new THREE.Vector3()).multiplyScalar(1.045);
    const pMid1 = evaluateHeadPoint(
      THREE.MathUtils.lerp(uStart, uEnd, 0.35),
      THREE.MathUtils.lerp(vStart, vEnd, 0.35),
      new THREE.Vector3()
    ).multiplyScalar(1.045 + liftOut);
    const pMid2 = evaluateHeadPoint(
      THREE.MathUtils.lerp(uStart, uEnd, 0.72),
      THREE.MathUtils.lerp(vStart, vEnd, 0.72),
      new THREE.Vector3()
    ).multiplyScalar(1.04 + liftOut * 0.7);
    const pEnd = evaluateHeadPoint(uEnd, vEnd, new THREE.Vector3()).multiplyScalar(1.055 + liftOut * 0.45);
    if (vEnd > 0.62) {
      pEnd.y -= (vEnd - 0.62) * 0.14;
      pEnd.z += 0.012;
    }

    const pivot = new THREE.Group();
    pivot.position.copy(p0);
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0, 0),
      pMid1.sub(p0),
      pMid2.sub(p0),
      pEnd.sub(p0),
    ]);

    const tube = new THREE.TubeGeometry(curve, 10, thickness, 6, false);
    // Flatten slightly into ribbon-like natural lock & taper cleanly to a sharp tip
    const pos = tube.attributes.position as THREE.BufferAttribute;
    const len = curve.getLength() || 0.08;
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vy = pos.getY(i);
      const vz = pos.getZ(i);
      const approxT = THREE.MathUtils.clamp(Math.hypot(vx, vy, vz) / len, 0, 1);
      const cPt = curve.getPoint(approxT);
      const taper = 1 - Math.pow(approxT, 1.5) * 0.85;
      pos.setXYZ(
        i,
        cPt.x + (vx - cPt.x) * taper * 1.35,
        cPt.y + (vy - cPt.y) * taper * 0.62,
        cPt.z + (vz - cPt.z) * taper * 1.15
      );
    }
    tube.computeVertexNormals();
    const lockMesh = new THREE.Mesh(tube, hairMat);
    lockMesh.castShadow = true;
    pivot.add(lockMesh);
    hairGroup.add(pivot);
    if (isAnimatedBang) {
      windBangs.push(pivot);
    }
  };

  // Swept front & crown locks framing the forehead naturally (left-to-right sweep)
  const frontSpecs: Array<[number, number, number, number, number, number, boolean]> = [
    [0.44, 0.14, 0.54, 0.255, 0.011, 0.075, true],
    [0.46, 0.12, 0.59, 0.265, 0.0115, 0.085, true],
    [0.49, 0.11, 0.64, 0.29, 0.012, 0.08, true],
    [0.42, 0.17, 0.36, 0.31, 0.0105, 0.065, true],
    [0.40, 0.19, 0.31, 0.38, 0.0105, 0.055, true],
    [0.53, 0.13, 0.67, 0.34, 0.011, 0.075, false],
    [0.58, 0.15, 0.71, 0.40, 0.0115, 0.07, false],
    [0.37, 0.16, 0.28, 0.44, 0.011, 0.065, false],
  ];
  for (const spec of frontSpecs) {
    addLock(...spec);
  }

  // Layered side, crown, and back windswept expedition locks wrapping down to the collar
  for (let i = 0; i < 36; i++) {
    const t = i / 36;
    const u0 = (0.14 + t * 0.72) % 1;
    // Skip central forehead face region for side/back sweep
    if (Math.abs(u0 - 0.5) < 0.14) continue;
    const v0 = 0.08 + (i % 3) * 0.08;
    const sweep = u0 < 0.5 ? -0.045 : 0.045;
    const u1 = THREE.MathUtils.clamp(u0 + sweep, 0.02, 0.98);
    const isBack = Math.abs(u0 - 0.5) > 0.3;
    const v1 = isBack ? 0.68 + (i % 4) * 0.045 : 0.48 + (i % 3) * 0.06;
    addLock(u0, v0, u1, v1, 0.0125 + (i % 2) * 0.0025, 0.06 + (i % 3) * 0.018, false);
  }

  return { hairGroup, windBangs };
}

/**
 * Builds an articulated 5-fingered relaxed human hand (palm, thumb, 4 curved fingers).
 */
function buildRealisticHand(side: -1 | 1, skinMat: THREE.Material): THREE.Group {
  const hand = new THREE.Group();

  // Sculpted palm (wider at knuckles, slightly cupped inward)
  const palm = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.082, 0.068), skinMat);
  palm.position.set(0, -0.042, -0.003);
  palm.castShadow = true;
  hand.add(palm);

  // Softly rounded wrist heel & knuckle ridge
  const knuckles = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.068, 8), skinMat);
  knuckles.rotation.x = Math.PI * 0.5;
  knuckles.position.set(0, -0.082, -0.003);
  hand.add(knuckles);

  // Articulated thumb angled forward and inward
  const thumbGroup = new THREE.Group();
  thumbGroup.position.set(-side * 0.008, -0.036, -0.034);
  thumbGroup.rotation.x = -0.52;
  thumbGroup.rotation.z = side * 0.42;
  const thumbProx = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.008, 0.034, 7), skinMat);
  thumbProx.position.y = -0.017;
  const thumbDist = new THREE.Mesh(new THREE.CylinderGeometry(0.0078, 0.0062, 0.028, 7), skinMat);
  thumbDist.position.set(-side * 0.004, -0.044, -0.004);
  thumbDist.rotation.z = side * 0.25;
  thumbGroup.add(thumbProx, thumbDist);
  hand.add(thumbGroup);

  // Four tapered slightly curled anatomical fingers (index, middle, ring, pinky)
  const fingerLengths = [0.066, 0.074, 0.069, 0.055];
  const fingerZ = [-0.025, -0.008, 0.009, 0.025];
  const fingerRadii = [0.0078, 0.008, 0.0076, 0.0064];

  for (let i = 0; i < 4; i++) {
    const len = fingerLengths[i]!;
    const rad = fingerRadii[i]!;
    const fBase = new THREE.Group();
    fBase.position.set(-side * 0.002, -0.082, fingerZ[i]!);
    // Natural relaxed finger curl inward toward the palm
    fBase.rotation.z = side * (0.16 + i * 0.055);

    const prox = new THREE.Mesh(new THREE.CylinderGeometry(rad, rad * 0.88, len * 0.56, 7), skinMat);
    prox.position.y = -len * 0.28;
    prox.castShadow = true;

    const mid = new THREE.Mesh(new THREE.CylinderGeometry(rad * 0.85, rad * 0.65, len * 0.46, 7), skinMat);
    mid.position.set(-side * 0.006, -len * 0.72, 0);
    mid.rotation.z = side * 0.34;
    mid.castShadow = true;

    fBase.add(prox, mid);
    hand.add(fBase);
  }

  return hand;
}

/**
 * Constructs the complete 1.78m anatomically proportioned human protagonist
 * with realistic sculpted face, multi-layer eyes, layered wind-swayed hair,
 * multi-layered expedition attire, and a 22-joint biomechanical skeleton.
 */
export function buildRealisticHumanHero(textures: HeroTexturePack): BuiltHumanHero {
  const root = new THREE.Group();
  root.name = 'RealisticProtagonistRoot';

  // --- PHYSICALLY BASED CHARACTER MATERIALS ---
  const faceSkinMat = new THREE.MeshPhysicalMaterial({
    map: textures.faceMap,
    bumpMap: textures.faceBump,
    bumpScale: 0.0028,
    roughnessMap: textures.faceRoughness,
    roughness: 0.68,
    metalness: 0.0,
    sheen: 0.32,
    sheenRoughness: 0.68,
    sheenColor: new THREE.Color('#f0b596'),
  });

  const bodySkinMat = new THREE.MeshPhysicalMaterial({
    color: '#ce9e7e',
    roughness: 0.64,
    metalness: 0.0,
    sheen: 0.28,
    sheenRoughness: 0.7,
    sheenColor: new THREE.Color('#eba988'),
  });

  const irisMat = new THREE.MeshStandardMaterial({
    map: textures.irisMap,
    roughness: 0.22,
    metalness: 0.0,
  });

  const corneaMat = new THREE.MeshPhysicalMaterial({
    color: '#ffffff',
    transparent: true,
    opacity: 0.24,
    roughness: 0.03,
    metalness: 0.0,
    clearcoat: 1.0,
    clearcoatRoughness: 0.03,
    envMapIntensity: 2.3,
    depthWrite: false,
  });

  const lashMat = new THREE.MeshStandardMaterial({
    color: '#1b120d',
    roughness: 0.85,
  });

  const hairMat = new THREE.MeshPhysicalMaterial({
    map: textures.hairMap,
    bumpMap: textures.hairBump,
    bumpScale: 0.005,
    color: '#5a3d2b',
    roughness: 0.56,
    metalness: 0.05,
    sheen: 0.42,
    sheenRoughness: 0.48,
    sheenColor: new THREE.Color('#a37b58'),
  });

  const coatMat = new THREE.MeshStandardMaterial({
    map: textures.coatMap,
    bumpMap: textures.coatBump,
    bumpScale: 0.008,
    color: '#253647',
    roughness: 0.84,
    metalness: 0.04,
    side: THREE.DoubleSide,
  });

  const cloakMat = new THREE.MeshStandardMaterial({
    map: textures.coatMap,
    bumpMap: textures.coatBump,
    bumpScale: 0.007,
    color: '#5b2e26',
    roughness: 0.88,
    metalness: 0.02,
    side: THREE.DoubleSide,
  });

  const shirtMat = new THREE.MeshStandardMaterial({
    color: '#d9ceb8',
    roughness: 0.9,
  });

  const trouserMat = new THREE.MeshStandardMaterial({
    map: textures.coatMap,
    color: '#282c31',
    roughness: 0.88,
  });

  const leatherMat = new THREE.MeshStandardMaterial({
    map: textures.leatherMap,
    bumpMap: textures.leatherBump,
    bumpScale: 0.006,
    color: '#573a25',
    roughness: 0.62,
    metalness: 0.06,
  });

  const darkBootMat = new THREE.MeshStandardMaterial({
    map: textures.leatherMap,
    bumpMap: textures.leatherBump,
    bumpScale: 0.006,
    color: '#3c2719',
    roughness: 0.56,
    metalness: 0.08,
  });

  const brassMat = new THREE.MeshStandardMaterial({
    color: '#d9b568',
    roughness: 0.28,
    metalness: 0.88,
  });

  // --- 1. PELVIS ROOT (y = 0.95m — exact 8-head 1.78m human proportion!) ---
  const pelvis = new THREE.Group();
  pelvis.position.set(0, 0.95, 0);
  root.add(pelvis);

  const pelvisMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.148, 0.158, 0.18, 16), trouserMat);
  pelvisMesh.scale.set(1.16, 1, 0.78);
  pelvisMesh.castShadow = true;
  pelvis.add(pelvisMesh);

  // Heavy weathered leather expedition waist belt + brass buckle + leather pouch
  const belt = new THREE.Mesh(new THREE.CylinderGeometry(0.162, 0.164, 0.062, 18), leatherMat);
  belt.position.y = 0.075;
  belt.scale.set(1.16, 1, 0.82);
  pelvis.add(belt);

  const buckleFrame = new THREE.Mesh(new THREE.BoxGeometry(0.064, 0.066, 0.02), brassMat);
  buckleFrame.position.set(0, 0.075, -0.136);
  pelvis.add(buckleFrame);

  const satchel = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.17, 0.15), leatherMat);
  satchel.position.set(0.195, -0.04, 0.03);
  satchel.rotation.z = -0.12;
  satchel.castShadow = true;
  pelvis.add(satchel);

  // Split articulated coat-tail panels attached to pelvis (sway organically with legs!)
  const makeTailPanel = (w: number, h: number, pos: [number, number, number], rotY: number): THREE.Group => {
    const g = new THREE.Group();
    g.position.set(pos[0], pos[1], pos[2]);
    g.rotation.y = rotY;
    const geo = new THREE.PlaneGeometry(w, h, 3, 5);
    geo.translate(0, -h * 0.5, 0);
    // Subtle outward flare along bottom hem
    const p = geo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const fy = -p.getY(i) / h;
      p.setZ(i, p.getZ(i) + fy * fy * 0.065);
    }
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, coatMat);
    mesh.castShadow = true;
    g.add(mesh);
    return g;
  };

  const coatTailLeft = makeTailPanel(0.22, 0.44, [-0.145, 0.05, -0.04], -Math.PI * 0.35);
  const coatTailRight = makeTailPanel(0.22, 0.44, [0.145, 0.05, -0.04], Math.PI * 0.35);
  const coatTailBack = makeTailPanel(0.36, 0.48, [0, 0.05, 0.125], 0);
  pelvis.add(coatTailLeft, coatTailRight, coatTailBack);

  // --- 2. LOWER SPINE & ATHLETIC SCULPTED CHEST ---
  const spineLower = new THREE.Group();
  spineLower.position.set(0, 0.09, 0);
  pelvis.add(spineLower);

  const abdomen = new THREE.Mesh(new THREE.CylinderGeometry(0.162, 0.146, 0.22, 16), coatMat);
  abdomen.position.y = 0.1;
  abdomen.scale.set(1.14, 1, 0.78);
  abdomen.castShadow = true;
  spineLower.add(abdomen);

  const chest = new THREE.Group();
  chest.position.set(0, 0.21, 0);
  spineLower.add(chest);

  // Broad athletic ribcage & shoulders
  const ribcage = new THREE.Mesh(new THREE.CylinderGeometry(0.195, 0.162, 0.28, 18), coatMat);
  ribcage.position.y = 0.14;
  ribcage.scale.set(1.16, 1, 0.74);
  ribcage.castShadow = true;
  chest.add(ribcage);

  // Sculpted trapezius / upper shoulder bridge
  const shoulderBridge = new THREE.Mesh(new THREE.SphereGeometry(0.19, 16, 12), coatMat);
  shoulderBridge.position.set(0, 0.26, 0.005);
  shoulderBridge.scale.set(1.24, 0.42, 0.68);
  shoulderBridge.castShadow = true;
  chest.add(shoulderBridge);

  // Open coat collar & woven expedition linen shirt V-neck at throat
  const shirtV = new THREE.Mesh(new THREE.CylinderGeometry(0.088, 0.105, 0.14, 12), shirtMat);
  shirtV.position.set(0, 0.245, -0.052);
  shirtV.scale.set(0.95, 1, 0.85);
  chest.add(shirtV);

  // Sculpted turned coat lapels & double-breasted brass buttons
  for (const s of [-1, 1]) {
    const lapel = new THREE.Mesh(new THREE.BoxGeometry(0.058, 0.21, 0.022), coatMat);
    lapel.position.set(s * 0.072, 0.21, -0.132);
    lapel.rotation.z = s * 0.22;
    lapel.rotation.y = -s * 0.28;
    chest.add(lapel);

    for (const by of [0.02, 0.11, 0.19]) {
      const btn = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.008, 8), brassMat);
      btn.rotation.x = Math.PI * 0.5;
      btn.position.set(s * 0.052, by, -0.136);
      chest.add(btn);
    }
  }

  // Diagonal leather expedition sash resting flat against torso front & back
  const baldric = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.42, 0.255), leatherMat);
  baldric.position.set(0, 0.13, 0);
  baldric.rotation.z = 0.56;
  chest.add(baldric);

  const chartTube = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.34, 10), brassMat);
  chartTube.position.set(-0.14, 0.09, 0.148);
  chartTube.rotation.z = 0.62;
  chartTube.castShadow = true;
  chest.add(chartTube);

  // Traveler's shoulder mantle & 3-segment flowing cloth cloak
  const mantle = new THREE.Mesh(
    new THREE.CylinderGeometry(0.115, 0.245, 0.16, 18, 1, true),
    cloakMat
  );
  mantle.position.set(0, 0.255, 0.015);
  mantle.scale.set(1.08, 1, 0.82);
  mantle.castShadow = true;
  chest.add(mantle);

  const mantleClasp = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.012, 12), brassMat);
  mantleClasp.rotation.x = Math.PI * 0.5;
  mantleClasp.position.set(0, 0.272, -0.135);
  chest.add(mantleClasp);

  const cloakChain: THREE.Group[] = [];
  let cloakParent: THREE.Object3D = chest;
  const segWidths = [0.38, 0.44, 0.52];
  const segHeights = [0.28, 0.28, 0.30];
  for (let i = 0; i < 3; i++) {
    const seg = new THREE.Group();
    seg.position.set(0, i === 0 ? 0.27 : -segHeights[i - 1]!, i === 0 ? 0.135 : 0);
    const geo = new THREE.PlaneGeometry(segWidths[i]!, segHeights[i]!, 4, 2);
    geo.translate(0, -segHeights[i]! * 0.5, 0);
    const mesh = new THREE.Mesh(geo, cloakMat);
    mesh.castShadow = true;
    seg.add(mesh);
    cloakParent.add(seg);
    cloakChain.push(seg);
    cloakParent = seg;
  }

  // --- 3. ANATOMICAL NECK & SCULPTED REALISTIC HUMAN HEAD ---
  const neck = new THREE.Group();
  neck.position.set(0, 0.31, -0.004);
  chest.add(neck);

  const head = new THREE.Group();
  head.position.set(0, 0.185, -0.006); // Head center at ~1.655m -> crown at ~1.775m!
  neck.add(head);

  const headGeo = buildAnatomicalHeadGeometry();
  const headMesh = new THREE.Mesh(headGeo, faceSkinMat);
  headMesh.castShadow = true;
  headMesh.receiveShadow = true;
  head.add(headMesh);

  // Sculpted 3D ears
  head.add(buildSculptedEar(-1, bodySkinMat));
  head.add(buildSculptedEar(1, bodySkinMat));

  // Multi-layer realistic human eyes & animated eyelids inside orbital sockets
  const leftEyeAsm = buildRealisticEyeAssembly(-1, irisMat, corneaMat, bodySkinMat, lashMat);
  const rightEyeAsm = buildRealisticEyeAssembly(1, irisMat, corneaMat, bodySkinMat, lashMat);
  head.add(leftEyeAsm.assembly, rightEyeAsm.assembly);

  // Sculpted expressive 3D eyebrows
  const leftBrow = buildSculptedEyebrow(-1, hairMat);
  const rightBrow = buildSculptedEyebrow(1, hairMat);
  head.add(leftBrow, rightBrow);

  // Layered wind-swept natural human hair
  const { hairGroup, windBangs } = buildLayeredHumanHair(hairMat);
  head.add(hairGroup);

  const headWorldAnchor = new THREE.Object3D();
  headWorldAnchor.position.set(0, 0.005, -0.04);
  head.add(headWorldAnchor);

  // --- 4. ARTICULATED ARMS (SHOULDER -> UPPER ARM -> ELBOW -> FOREARM -> 5-FINGER HAND) ---
  const buildArmChain = (side: -1 | 1) => {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * 0.23, 0.245, 0);
    chest.add(shoulder);

    // Sculpted deltoid cap
    const deltoid = new THREE.Mesh(new THREE.SphereGeometry(0.068, 12, 10), coatMat);
    deltoid.scale.set(0.95, 1.05, 0.95);
    deltoid.castShadow = true;
    shoulder.add(deltoid);

    const upperArm = new THREE.Group();
    shoulder.add(upperArm);

    const bicep = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.048, 0.29, 12), coatMat);
    bicep.position.y = -0.145;
    bicep.castShadow = true;
    upperArm.add(bicep);

    const elbowCap = new THREE.Mesh(new THREE.SphereGeometry(0.047, 10, 8), coatMat);
    elbowCap.position.y = -0.29;
    upperArm.add(elbowCap);

    const forearm = new THREE.Group();
    forearm.position.set(0, -0.29, 0);
    upperArm.add(forearm);

    const sleeveLower = new THREE.Mesh(new THREE.CylinderGeometry(0.046, 0.036, 0.24, 12), coatMat);
    sleeveLower.position.y = -0.12;
    sleeveLower.castShadow = true;
    forearm.add(sleeveLower);

    // Turned leather coat cuff with brass sleeve button
    const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.041, 0.055, 12), leatherMat);
    cuff.position.y = -0.215;
    cuff.castShadow = true;
    forearm.add(cuff);

    const hand = buildRealisticHand(side, bodySkinMat);
    hand.position.set(0, -0.245, 0);
    forearm.add(hand);

    return { shoulder, upperArm, forearm, hand };
  };

  const leftArm = buildArmChain(-1);
  const rightArm = buildArmChain(1);

  // --- 5. ARTICULATED LEGS & EXPEDITION BOOTS (HIP -> THIGH -> KNEE -> SHIN -> ANKLE -> BOOT) ---
  const buildLegChain = (side: -1 | 1) => {
    const hip = new THREE.Group();
    hip.position.set(side * 0.105, -0.05, 0);
    pelvis.add(hip);

    const thigh = new THREE.Mesh(new THREE.CylinderGeometry(0.082, 0.064, 0.43, 14), trouserMat);
    thigh.position.y = -0.215;
    thigh.scale.set(0.95, 1, 1.04);
    thigh.castShadow = true;
    hip.add(thigh);

    const kneeCap = new THREE.Mesh(new THREE.SphereGeometry(0.062, 10, 8), trouserMat);
    kneeCap.position.y = -0.43;
    hip.add(kneeCap);

    const knee = new THREE.Group();
    knee.position.set(0, -0.43, 0);
    hip.add(knee);

    // Tall buckled weathered leather expedition boot shaft covering calf & shin
    const bootTopCuff = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.062, 0.07, 14), leatherMat);
    bootTopCuff.position.y = -0.05;
    bootTopCuff.castShadow = true;
    knee.add(bootTopCuff);

    const shin = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.044, 0.37, 14), darkBootMat);
    shin.position.y = -0.22;
    shin.castShadow = true;
    knee.add(shin);

    // Brass boot strap buckle
    const bootStrap = new THREE.Mesh(new THREE.TorusGeometry(0.062, 0.006, 6, 16), leatherMat);
    bootStrap.rotation.x = Math.PI * 0.5;
    bootStrap.position.y = -0.085;
    knee.add(bootStrap);

    const ankle = new THREE.Group();
    ankle.position.set(0, -0.405, 0);
    knee.add(ankle);

    // Sculpted arched boot foot, heel & toe box (sole lands cleanly at root Y = 0.00m!)
    const heel = new THREE.Mesh(new THREE.BoxGeometry(0.082, 0.042, 0.095), darkBootMat);
    heel.position.set(0, -0.044, 0.022);
    heel.castShadow = true;

    const instep = new THREE.Mesh(new THREE.BoxGeometry(0.086, 0.056, 0.145), darkBootMat);
    instep.position.set(0, -0.036, -0.042);
    instep.castShadow = true;

    const toeBox = new THREE.Mesh(new THREE.SphereGeometry(0.046, 10, 8), darkBootMat);
    toeBox.scale.set(0.95, 0.58, 1.32);
    toeBox.position.set(0, -0.039, -0.118);
    toeBox.castShadow = true;

    ankle.add(heel, instep, toeBox);
    return { hip, knee, ankle };
  };

  const leftLeg = buildLegChain(-1);
  const rightLeg = buildLegChain(1);

  return {
    root,
    headWorldAnchor,
    joints: {
      pelvis,
      spineLower,
      chest,
      neck,
      head,
      leftEye: leftEyeAsm.eyeballPivot,
      rightEye: rightEyeAsm.eyeballPivot,
      leftUpperLid: leftEyeAsm.upperLidPivot,
      rightUpperLid: rightEyeAsm.upperLidPivot,
      leftLowerLid: leftEyeAsm.lowerLidPivot,
      rightLowerLid: rightEyeAsm.lowerLidPivot,
      leftBrow,
      rightBrow,
      leftShoulder: leftArm.shoulder,
      rightShoulder: rightArm.shoulder,
      leftUpperArm: leftArm.upperArm,
      rightUpperArm: rightArm.upperArm,
      leftForearm: leftArm.forearm,
      rightForearm: rightArm.forearm,
      leftHand: leftArm.hand,
      rightHand: rightArm.hand,
      leftHip: leftLeg.hip,
      rightHip: rightLeg.hip,
      leftKnee: leftLeg.knee,
      rightKnee: rightLeg.knee,
      leftAnkle: leftLeg.ankle,
      rightAnkle: rightLeg.ankle,
      cloakChain,
      coatTailLeft,
      coatTailRight,
      coatTailBack,
      hairBangs: windBangs,
    },
  };
}
