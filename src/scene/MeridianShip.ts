import * as THREE from 'three';
import type { ResourceManager } from '../core/ResourceManager';
import type { DeckSample, GraphicsQualityProfile } from '../core/types';
import type { ProceduralTexturePack } from './ProceduralTextures';

export interface MeridianAnchors {
  atlas: THREE.Object3D;
  captainChest: THREE.Object3D;
  helm: THREE.Object3D;
  spyglass: THREE.Object3D;
  shipBell: THREE.Object3D;
  navInstruments: THREE.Object3D;
  supplyCrates: THREE.Object3D;
  anchorCapstan: THREE.Object3D;
  spyglassLensWorldPos: THREE.Object3D;
}

interface AnimatedSail {
  mesh: THREE.Mesh;
  yard: THREE.Object3D;
  lowerYard: THREE.Object3D;
  furledCanvas: THREE.Object3D;
  basePositions: Float32Array;
  phase: number;
  amplitude: number;
}

function lerpAngleShortest(current: number, target: number, alpha: number): number {
  let diff = target - current;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return current + diff * alpha;
}

interface SwayingRigElement {
  pivot: THREE.Object3D;
  phase: number;
  ampZ: number;
  ampX: number;
  speed: number;
}

export interface SailingVisualState {
  rudderNormalized: number; // -1 (port) .. +1 (starboard)
  sailTrim: number;         // 0..1
  speedNorm: number;        // 0..1
  shipHeadingRad: number;   // world Y rotation
  localWindYaw: number;     // wind direction relative to ship heading
  windScale: number;        // 0.55..1.65
  sailEfficiency: number;   // 0.28..1.08
}

export class MeridianShip {
  public readonly root: THREE.Group;
  public readonly anchors: MeridianAnchors;
  public readonly cameraColliders: THREE.Object3D[] = [];

  private readonly sails: AnimatedSail[] = [];
  private readonly lanterns: THREE.PointLight[] = [];
  private readonly lanternMeshes: THREE.Mesh[] = [];
  private readonly lanternPivots: THREE.Object3D[] = [];
  private readonly swayingRigs: SwayingRigElement[] = [];
  private readonly highlightRings = new Map<string, THREE.Mesh>();
  private compassNeedle: THREE.Object3D | null = null;
  private shipWheel: THREE.Object3D | null = null;
  private wheelSpinVel = 0;
  private wheelAngleOffset = 0;
  private capstanDrumGroup: THREE.Object3D | null = null;
  private capstanSpinVel = 0;
  private bellPivot: THREE.Object3D | null = null;
  private bellSwingAmp = 0;
  private bellSwingTime = 0;
  private pennantMesh: THREE.Mesh | null = null;
  private pennantBasePos: Float32Array | null = null;
  private sternEnsignMesh: THREE.Mesh | null = null;
  private sternEnsignBasePos: Float32Array | null = null;
  private atlasMotes: THREE.Points | null = null;
  private atlasGlowLight: THREE.PointLight | null = null;
  private baseLanternIntensity = 3.6;
  private fineAnimationsEnabled = true;
  private windScale = 1.0;
  private readonly sailingState: SailingVisualState = {
    rudderNormalized: 0,
    sailTrim: 0,
    speedNorm: 0,
    shipHeadingRad: 0,
    localWindYaw: -0.55,
    windScale: 1.0,
    sailEfficiency: 0.85,
  };
  private smoothedWheelAngle = 0;
  private smoothedSailFill = 0.38;
  private externalTransformControlled = false;

  // Ship hull & deck constants
  public static readonly BOW_Z = -12.4;
  public static readonly STERN_Z = 10.2;
  public static readonly MAIN_DECK_Y = 2.0;
  public static readonly FORECASTLE_Y = 2.75;
  public static readonly QUARTERDECK_Y = 3.25;

  constructor(resources: ResourceManager, textures: ProceduralTexturePack) {
    this.root = new THREE.Group();
    this.root.name = 'MeridianShipRoot';

    // Shared weathered PBR materials (zero plastic sheen, authentic maritime patina)
    const deckMat = resources.registerMaterial(
      'meridian_deck_mat',
      new THREE.MeshStandardMaterial({
        map: textures.deckPlanks.map,
        bumpMap: textures.deckPlanks.bumpMap,
        bumpScale: 0.052,
        roughnessMap: textures.deckPlanks.roughnessMap,
        roughness: 0.86,
        metalness: 0.03,
      })
    );

    const darkOakMat = resources.registerMaterial(
      'meridian_dark_oak_mat',
      new THREE.MeshStandardMaterial({
        map: textures.darkOak.map,
        bumpMap: textures.darkOak.bumpMap,
        bumpScale: 0.045,
        roughnessMap: textures.darkOak.roughnessMap,
        roughness: 0.82,
        metalness: 0.04,
      })
    );

    const trimOakMat = resources.registerMaterial(
      'meridian_trim_oak_mat',
      new THREE.MeshStandardMaterial({
        color: '#5a3b23',
        map: textures.darkOak.map,
        bumpMap: textures.darkOak.bumpMap,
        bumpScale: 0.03,
        roughness: 0.62,
        metalness: 0.06,
      })
    );

    const brassMat = resources.registerMaterial(
      'meridian_brass_mat',
      new THREE.MeshStandardMaterial({
        map: textures.brass,
        color: '#d4af64',
        roughness: 0.34,
        metalness: 0.84,
      })
    );

    const ironMat = resources.registerMaterial(
      'meridian_iron_mat',
      new THREE.MeshStandardMaterial({
        map: textures.weatheredIron.map,
        bumpMap: textures.weatheredIron.bumpMap,
        bumpScale: 0.03,
        roughnessMap: textures.weatheredIron.roughnessMap,
        color: '#6b7076',
        roughness: 0.72,
        metalness: 0.74,
      })
    );

    const ropeMat = resources.registerMaterial(
      'meridian_rope_mat',
      new THREE.MeshStandardMaterial({
        map: textures.rope.map,
        bumpMap: textures.rope.bumpMap,
        bumpScale: 0.035,
        color: '#c2ad88',
        roughness: 0.94,
        metalness: 0.0,
      })
    );

    const crateMat = resources.registerMaterial(
      'meridian_crate_mat',
      new THREE.MeshStandardMaterial({
        map: textures.crateWood.map,
        bumpMap: textures.crateWood.bumpMap,
        bumpScale: 0.04,
        roughness: 0.86,
        metalness: 0.03,
      })
    );

    const sailMat = resources.registerMaterial(
      'meridian_sail_mat',
      new THREE.MeshStandardMaterial({
        map: textures.sailCloth.map,
        bumpMap: textures.sailCloth.bumpMap,
        bumpScale: 0.025,
        roughness: 0.9,
        metalness: 0.0,
        side: THREE.DoubleSide,
      })
    );

    const windowGlowMat = resources.registerMaterial(
      'meridian_window_glow',
      new THREE.MeshStandardMaterial({
        color: '#ffcf86',
        emissive: '#ff9d3b',
        emissiveIntensity: 1.75,
        roughness: 0.25,
        metalness: 0.1,
      })
    );

    // 1. Curved lofted wooden hull + keel + brass strakes + figurehead
    this.buildLoftedHull(darkOakMat, trimOakMat, brassMat);

    // 2. Multi-level planked decks, stairs, cargo hatch & instanced bulwark railings
    this.buildDecksAndStairs(deckMat, darkOakMat, trimOakMat);
    this.buildBulwarksAndRailings(darkOakMat, trimOakMat, brassMat);

    // 3. Captain's cabin bulkhead, stern gallery cornice, windows & fluttering ensign
    this.buildCaptainsCabin(darkOakMat, trimOakMat, brassMat, ironMat, windowGlowMat);

    // 4. Masts, yards, fife rails, deadeyes, pulley blocks, sails, bowsprit & live rigging
    this.buildMastsAndRigging(darkOakMat, trimOakMat, sailMat, ropeMat, brassMat, ironMat);

    // 5. Interactive landmarks (5 existing preserved + 3 new Task 3 stations)
    const atlas = this.buildCartographerTable(darkOakMat, trimOakMat, brassMat, textures.atlasPage);
    const navInstruments = this.buildNavigationInstrumentStand(darkOakMat, trimOakMat, brassMat);
    const captainChest = this.buildCaptainChest(darkOakMat, brassMat, ironMat);
    const helm = this.buildHelmAndCompass(trimOakMat, brassMat, ironMat, ropeMat);
    const { spyglass, lensAnchor } = this.buildBowSpyglass(trimOakMat, brassMat);
    const shipBell = this.buildShipBellAndLog(darkOakMat, trimOakMat, brassMat, textures.atlasPage);

    // 6. Lived-in maritime props: Admiralty anchor + forged chain + interactive capstan, supply crates, bilge pump & lanterns
    const { supplyCrates, anchorCapstan } = this.buildDeckProps(
      darkOakMat,
      trimOakMat,
      ironMat,
      brassMat,
      ropeMat,
      crateMat,
      sailMat
    );
    this.buildLanterns(brassMat, ironMat);

    this.anchors = {
      atlas,
      captainChest,
      helm,
      spyglass,
      shipBell,
      navInstruments,
      supplyCrates,
      anchorCapstan,
      spyglassLensWorldPos: lensAnchor,
    };
  }

  private addInstancedBatch(
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    matrices: THREE.Matrix4[],
    castShadow = true,
    receiveShadow = false
  ): THREE.InstancedMesh | null {
    if (matrices.length === 0) return null;
    const inst = new THREE.InstancedMesh(geo, mat, matrices.length);
    for (let i = 0; i < matrices.length; i++) {
      inst.setMatrixAt(i, matrices[i]!);
    }
    inst.instanceMatrix.needsUpdate = true;
    inst.castShadow = castShadow;
    inst.receiveShadow = receiveShadow;
    this.root.add(inst);
    return inst;
  }

  /**
   * Exact analytical beam half-width of the Meridian at local Z coordinate.
   * Shared by both hull geometry and player walkable collision bounds.
   */
  public static getHalfWidth(z: number): number {
    const t = THREE.MathUtils.clamp(
      (z - MeridianShip.BOW_Z) / (MeridianShip.STERN_Z - MeridianShip.BOW_Z),
      0,
      1
    );
    // Taper sharply at bow (t=0), widest amidships (t≈0.58), slightly sculpted at stern (t=1)
    if (t < 0.56) {
      const u = t / 0.56;
      return 0.42 + 3.25 * Math.pow(Math.sin(u * Math.PI * 0.5), 0.78);
    }
    const u = (t - 0.56) / 0.44;
    return 3.67 - 0.62 * u * u;
  }

  /**
   * Computes walkable deck surface elevation and zone in ship-local coordinates.
   */
  public sampleDeck(localX: number, localZ: number): DeckSample {
    const halfW = MeridianShip.getHalfWidth(localZ) - 0.52;
    const insideHull =
      localZ >= MeridianShip.BOW_Z + 0.85 &&
      localZ <= MeridianShip.STERN_Z - 0.48 &&
      Math.abs(localX) <= Math.max(0.2, halfW);

    // Quarterdeck & aft twin companionway stairs
    if (localZ >= 6.45) {
      return {
        height: MeridianShip.QUARTERDECK_Y,
        walkable: insideHull,
        zone: 'quarterdeck',
      };
    }

    if (localZ >= 4.75 && localZ < 6.45) {
      const onPortStair = localX <= -1.08 && localX >= -2.35;
      const onStarboardStair = localX >= 1.08 && localX <= 2.35;
      if (onPortStair || onStarboardStair) {
        const u = THREE.MathUtils.clamp((localZ - 4.75) / (6.45 - 4.75), 0, 1);
        return {
          height: THREE.MathUtils.lerp(MeridianShip.MAIN_DECK_Y, MeridianShip.QUARTERDECK_Y, u),
          walkable: insideHull,
          zone: 'stairs_aft',
        };
      }
    }

    // Forecastle & centered fore companionway stairs
    if (localZ <= -7.75) {
      return {
        height: MeridianShip.FORECASTLE_Y,
        walkable: insideHull,
        zone: 'forecastle',
      };
    }

    if (localZ < -6.45 && localZ > -7.75 && Math.abs(localX) <= 1.2) {
      const u = THREE.MathUtils.clamp((-6.45 - localZ) / (7.75 - 6.45), 0, 1);
      return {
        height: THREE.MathUtils.lerp(MeridianShip.MAIN_DECK_Y, MeridianShip.FORECASTLE_Y, u),
        walkable: insideHull,
        zone: 'stairs_fore',
      };
    }

    return {
      height: MeridianShip.MAIN_DECK_Y,
      walkable: insideHull,
      zone: 'main_deck',
    };
  }

  /**
   * Clamps a horizontal point to the walkable deck interior & keeps the player
   * from clipping through central props (masts, chart table, cabin bulkhead).
   */
  public resolveWalkablePosition(
    prevX: number,
    prevZ: number,
    nextX: number,
    nextZ: number,
    currentY: number,
    radius = 0.42
  ): { x: number; z: number; deck: DeckSample } {
    let x = nextX;
    let z = THREE.MathUtils.clamp(nextZ, MeridianShip.BOW_Z + 1.0, MeridianShip.STERN_Z - 0.62);

    // Hull lateral boundary
    const maxW = Math.max(0.25, MeridianShip.getHalfWidth(z) - 0.48 - radius);
    x = THREE.MathUtils.clamp(x, -maxW, maxW);

    // Prevent walking straight into the vertical step face of the cabin bulkhead or forecastle wall
    // unless on stairs or already elevated
    if (z > 6.18 && currentY < MeridianShip.QUARTERDECK_Y - 0.45) {
      const inStairLane = Math.abs(x) >= 1.08 && Math.abs(x) <= 2.38;
      if (!inStairLane) {
        z = Math.min(z, 6.18);
      }
    }

    // Forecastle step ledge at z = -7.55 when not on central stairs or already up
    if (z < -7.55 && currentY < MeridianShip.FORECASTLE_Y - 0.35 && Math.abs(x) > 1.18) {
      z = Math.max(z, -7.55);
    }

    // Solid circular obstacles on deck (masts, chart table, nav stand, capstan, helm pedestal, supply crates)
    const obstacles: Array<{ ox: number; oz: number; r: number; minY: number; maxY: number }> = [
      { ox: 0, oz: -2.2, r: 0.56, minY: 1.5, maxY: 8 }, // Mainmast + fife rail
      { ox: 0, oz: -7.75, r: 0.48, minY: 2.0, maxY: 8 }, // Foremast + fife rail
      { ox: 0, oz: 1.3, r: 1.02, minY: 1.8, maxY: 3.1 }, // Chart table
      { ox: 1.38, oz: 0.72, r: 0.42, minY: 1.8, maxY: 3.2 }, // Navigation instrument stand
      { ox: 1.15, oz: -2.35, r: 0.34, minY: 1.8, maxY: 3.2 }, // Bilge pump
      { ox: 2.48, oz: 2.75, r: 0.72, minY: 1.8, maxY: 3.4 }, // Starboard supply crates
      { ox: 0, oz: 8.15, r: 0.56, minY: 3.0, maxY: 4.8 }, // Ship's wheel & binnacle
      { ox: 0, oz: -9.55, r: 0.56, minY: 2.4, maxY: 3.9 }, // Anchor capstan
      { ox: 0, oz: -10.85, r: 0.38, minY: 2.5, maxY: 4.2 }, // Bow spyglass tripod
      { ox: 1.05, oz: 5.95, r: 0.52, minY: 1.8, maxY: 3.0 }, // Captain's chest
    ];

    for (const obs of obstacles) {
      if (currentY < obs.minY || currentY > obs.maxY) continue;
      const dx = x - obs.ox;
      const dz = z - obs.oz;
      const distSq = dx * dx + dz * dz;
      const minDist = obs.r + radius;
      if (distSq < minDist * minDist) {
        const dist = Math.sqrt(distSq) || 0.001;
        const push = (minDist - dist) / dist;
        x += dx * push;
        z += dz * push;
      }
    }

    // Re-clamp hull bounds after obstacle push
    z = THREE.MathUtils.clamp(z, MeridianShip.BOW_Z + 1.0, MeridianShip.STERN_Z - 0.62);
    const maxW2 = Math.max(0.25, MeridianShip.getHalfWidth(z) - 0.48 - radius);
    x = THREE.MathUtils.clamp(x, -maxW2, maxW2);

    const deck = this.sampleDeck(x, z);
    if (!deck.walkable) {
      return { x: prevX, z: prevZ, deck: this.sampleDeck(prevX, prevZ) };
    }
    return { x, z, deck };
  }

  public setHighlight(id: string, active: boolean): void {
    const ring = this.highlightRings.get(id);
    if (!ring) return;
    ring.visible = active;
  }

  public triggerBellRing(): void {
    this.bellSwingAmp = 0.42;
    this.bellSwingTime = 0;
  }

  public triggerHelmSpin(): void {
    this.wheelSpinVel = 1.95;
  }

  public triggerCapstanTurn(): void {
    this.capstanSpinVel = 1.45;
  }

  public setWindScale(windScale: number): void {
    this.windScale = THREE.MathUtils.clamp(windScale, 0.35, 2.2);
  }

  public setSailingVisualState(state: SailingVisualState): void {
    this.externalTransformControlled = true;
    this.sailingState.rudderNormalized = state.rudderNormalized;
    this.sailingState.sailTrim = state.sailTrim;
    this.sailingState.speedNorm = state.speedNorm;
    this.sailingState.shipHeadingRad = state.shipHeadingRad;
    this.sailingState.localWindYaw = state.localWindYaw;
    this.sailingState.windScale = state.windScale;
    this.sailingState.sailEfficiency = state.sailEfficiency;
    this.windScale = THREE.MathUtils.clamp(state.windScale, 0.35, 2.2);
  }

  public applyQuality(profile: GraphicsQualityProfile): void {
    const isLow = profile.oceanDetailLevel <= 1;
    this.fineAnimationsEnabled = !isLow;
    if (this.atlasMotes) {
      this.atlasMotes.visible = profile.motesEnabled;
    }
    for (let i = 0; i < this.lanterns.length; i++) {
      // On LOW keep only primary warm deck illumination to reduce fragment light cost
      this.lanterns[i]!.visible = !isLow || i === 0;
    }
  }

  public setLanternIntensity(intensity: number): void {
    this.baseLanternIntensity = intensity;
    for (const light of this.lanterns) {
      light.intensity = intensity;
    }
    for (const mesh of this.lanternMeshes) {
      const mat = mesh.material as THREE.MeshStandardMaterial;
      mat.emissiveIntensity = Math.max(0.5, intensity * 0.65);
    }
  }

  public update(elapsed: number, dt: number, shipMotionEnabled: boolean): void {
    const wScale = this.windScale;
    const s = this.sailingState;

    // Gentle anchored ocean swell fallback only when ShipNavigationSystem isn't driving ship root
    if (!this.externalTransformControlled) {
      if (shipMotionEnabled) {
        this.root.position.y = Math.sin(elapsed * 0.72) * 0.075 + Math.cos(elapsed * 0.43) * 0.03;
        this.root.rotation.z = Math.sin(elapsed * 0.58 + 0.6) * 0.011;
        this.root.rotation.x = Math.cos(elapsed * 0.47) * 0.007;
      } else {
        this.root.position.y = THREE.MathUtils.lerp(this.root.position.y, 0, Math.min(1, dt * 4));
        this.root.rotation.z = THREE.MathUtils.lerp(this.root.rotation.z, 0, Math.min(1, dt * 4));
        this.root.rotation.x = THREE.MathUtils.lerp(this.root.rotation.x, 0, Math.min(1, dt * 4));
      }
    }

    // Smooth sail inflation & wind breathing (slack at anchor -> deep taut belly under full sail)
    const targetFill = THREE.MathUtils.clamp(
      0.34 + s.sailTrim * (0.68 + s.sailEfficiency * 0.34) * THREE.MathUtils.clamp(wScale, 0.65, 1.45),
      0.3,
      1.32
    );
    this.smoothedSailFill = THREE.MathUtils.lerp(this.smoothedSailFill, targetFill, 1 - Math.exp(-3.2 * dt));
    const braceTarget = THREE.MathUtils.clamp(Math.sin(s.localWindYaw) * 0.24, -0.26, 0.26);

    for (const sail of this.sails) {
      const posAttr = sail.mesh.geometry.attributes.position as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;
      const base = sail.basePositions;
      const amp = sail.amplitude * Math.min(1.5, 0.55 + wScale * 0.45) * (0.65 + s.sailTrim * 0.55);
      const speedMult = 1.15 + wScale * 0.48;
      const nextYardYaw = THREE.MathUtils.lerp(sail.mesh.rotation.y, 0.1 + braceTarget, 1 - Math.exp(-2.2 * dt));
      sail.mesh.rotation.y = nextYardYaw;
      sail.yard.rotation.y = nextYardYaw;
      sail.lowerYard.rotation.y = nextYardYaw;
      sail.furledCanvas.rotation.y = nextYardYaw;
      for (let i = 0; i < posAttr.count; i++) {
        const idx = i * 3;
        const bx = base[idx]!;
        const by = base[idx + 1]!;
        const bz = base[idx + 2]!;
        const wave = Math.sin(elapsed * speedMult + sail.phase + bx * 0.55 + by * 0.35) * amp;
        arr[idx + 2] = bz * this.smoothedSailFill + wave * (1 - Math.abs(by) * 0.12);
      }
      posAttr.needsUpdate = true;
    }

    // Fluttering expedition pennant at foremast peak aligned dynamically with apparent wind
    const windDisplayYaw = s.localWindYaw + Math.PI * 0.5;
    if (this.pennantMesh && this.pennantBasePos) {
      this.pennantMesh.rotation.y = lerpAngleShortest(
        this.pennantMesh.rotation.y,
        windDisplayYaw,
        1 - Math.exp(-2.5 * dt)
      );
      const posAttr = this.pennantMesh.geometry.attributes.position as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;
      for (let i = 0; i < posAttr.count; i++) {
        const idx = i * 3;
        const bx = this.pennantBasePos[idx]!;
        const bz = this.pennantBasePos[idx + 2]!;
        const tailFactor = Math.max(0, bx / 2.8);
        arr[idx + 2] = bz + Math.sin(elapsed * (4.4 + wScale * 1.4) - bx * 2.3) * (0.18 + wScale * 0.08) * tailFactor;
      }
      posAttr.needsUpdate = true;
    }

    // Fluttering Meridian stern expedition ensign flag responding to apparent wind
    if (this.sternEnsignMesh && this.sternEnsignBasePos) {
      this.sternEnsignMesh.rotation.y = lerpAngleShortest(
        this.sternEnsignMesh.rotation.y,
        windDisplayYaw,
        1 - Math.exp(-2.2 * dt)
      );
      const posAttr = this.sternEnsignMesh.geometry.attributes.position as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;
      for (let i = 0; i < posAttr.count; i++) {
        const idx = i * 3;
        const bx = this.sternEnsignBasePos[idx]!;
        const bz = this.sternEnsignBasePos[idx + 2]!;
        const f = Math.max(0, bx / 1.9);
        arr[idx + 2] =
          bz +
          (Math.sin(elapsed * (3.8 + wScale * 1.3) - bx * 3.1) * (0.13 + wScale * 0.06) +
            Math.cos(elapsed * 2.3 - bx * 1.4) * 0.04) *
            f;
      }
      posAttr.needsUpdate = true;
    }

    // Gently swaying hanging rigging lines & tackle blocks with subtle wind tension offset
    if (this.fineAnimationsEnabled) {
      const windLean = Math.sin(s.localWindYaw) * 0.055 * (0.5 + s.sailTrim * 0.7) * Math.min(1.4, wScale);
      for (const rig of this.swayingRigs) {
        rig.pivot.rotation.z = windLean + Math.sin(elapsed * rig.speed + rig.phase) * rig.ampZ * Math.min(1.35, wScale);
        rig.pivot.rotation.x = Math.cos(elapsed * rig.speed * 0.8 + rig.phase) * rig.ampX * Math.min(1.35, wScale);
      }
    }

    // Subtle lantern flicker & pendulum sway
    for (let i = 0; i < this.lanterns.length; i++) {
      const flicker =
        1 + Math.sin(elapsed * 6.5 + i * 2.1) * 0.045 + Math.cos(elapsed * 11.3 + i) * 0.025;
      this.lanterns[i]!.intensity = this.baseLanternIntensity * flicker;
    }
    if (this.fineAnimationsEnabled) {
      for (let i = 0; i < this.lanternPivots.length; i++) {
        this.lanternPivots[i]!.rotation.z = Math.sin(elapsed * 1.55 + i * 1.4) * 0.05;
        this.lanternPivots[i]!.rotation.x = Math.cos(elapsed * 1.15 + i) * 0.035;
      }
    }

    // Quarterdeck binnacle compass needle tracks true North relative to ship heading + subtle Eydor drift
    if (this.compassNeedle) {
      this.compassNeedle.rotation.y =
        -s.shipHeadingRad + Math.sin(elapsed * 0.85) * 0.06 + Math.sin(elapsed * 2.4) * 0.02;
    }

    // Ship's spoked oak wheel rotates physically with rudder angle (up to ~1.15 turns port/starboard)
    if (this.shipWheel) {
      if (Math.abs(this.wheelSpinVel) > 0.005) {
        this.wheelAngleOffset += this.wheelSpinVel * dt;
        this.wheelSpinVel *= Math.exp(-dt * 2.2);
      }
      const targetSteerAngle = -s.rudderNormalized * Math.PI * 2.3;
      this.smoothedWheelAngle = THREE.MathUtils.lerp(
        this.smoothedWheelAngle,
        targetSteerAngle,
        1 - Math.exp(-6.5 * dt)
      );
      this.shipWheel.rotation.z =
        this.wheelAngleOffset + this.smoothedWheelAngle + Math.sin(elapsed * 0.45) * 0.035;
    }

    // Anchor capstan subtle rotation when inspected
    if (this.capstanDrumGroup && Math.abs(this.capstanSpinVel) > 0.005) {
      this.capstanDrumGroup.rotation.y += this.capstanSpinVel * dt;
      this.capstanSpinVel *= Math.exp(-dt * 2.4);
    }

    // Ship's bell swing decay
    if (this.bellPivot && this.bellSwingAmp > 0.002) {
      this.bellSwingTime += dt;
      this.bellPivot.rotation.z = Math.sin(this.bellSwingTime * 8.5) * this.bellSwingAmp;
      this.bellSwingAmp *= Math.exp(-dt * 1.55);
    }

    // Atlas Zero mystical golden dust motes & gentle shimmer
    if (this.atlasMotes && this.atlasMotes.visible) {
      const posAttr = this.atlasMotes.geometry.attributes.position as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;
      for (let i = 0; i < posAttr.count; i++) {
        const idx = i * 3;
        arr[idx + 1] = ((arr[idx + 1]! + dt * 0.18) % 0.72);
      }
      posAttr.needsUpdate = true;
      this.atlasMotes.rotation.y = elapsed * 0.35;
    }
    if (this.atlasGlowLight) {
      this.atlasGlowLight.intensity = 1.6 + Math.sin(elapsed * 2.6) * 0.32;
    }

    // Pulse active interaction highlight rings
    for (const ring of this.highlightRings.values()) {
      if (!ring.visible) continue;
      ring.rotation.z = elapsed * 0.9;
      const s = 1 + Math.sin(elapsed * 4.2) * 0.08;
      ring.scale.set(s, s, 1);
    }
  }

  public dispose(resources: ResourceManager): void {
    resources.disposeObject3D(this.root);
    this.sails.length = 0;
    this.lanterns.length = 0;
    this.lanternMeshes.length = 0;
    this.lanternPivots.length = 0;
    this.swayingRigs.length = 0;
    this.cameraColliders.length = 0;
    this.highlightRings.clear();
  }

  private buildLoftedHull(
    darkOakMat: THREE.Material,
    trimOakMat: THREE.Material,
    brassMat: THREE.Material
  ): void {
    const stations = 36;
    const profilePts = 11; // Cross-section points from port rail down to keel and up to starboard rail

    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];

    for (let s = 0; s <= stations; s++) {
      const u = s / stations;
      const z = THREE.MathUtils.lerp(MeridianShip.BOW_Z, MeridianShip.STERN_Z, u);
      const beam = MeridianShip.getHalfWidth(z);

      // Sheer line rises gracefully at bow (forecastle) and stern (quarterdeck)
      let railY = 2.95;
      if (z < -6.8) {
        railY = THREE.MathUtils.lerp(2.95, 3.68, THREE.MathUtils.clamp((-6.8 - z) / 5.6, 0, 1));
      } else if (z > 6.2) {
        railY = THREE.MathUtils.lerp(2.95, 4.18, THREE.MathUtils.clamp((z - 6.2) / 4.0, 0, 1));
      }
      const keelY = -1.65 + (1 - Math.sin(u * Math.PI)) * 0.45;

      // Cross-section from port top rail (-1) -> keel (0) -> starboard top rail (+1)
      for (let p = 0; p < profilePts; p++) {
        const v = (p / (profilePts - 1)) * 2 - 1; // -1 .. +1
        const absV = Math.abs(v);
        const sign = Math.sign(v);

        // Full curved tumblehome / bilge profile
        const xScale = Math.pow(absV, 0.58) * (1 - 0.05 * Math.pow(absV, 4));
        const x = sign * beam * xScale;
        const y = THREE.MathUtils.lerp(keelY, railY, Math.pow(absV, 1.35));

        positions.push(x, y, z);
        uvs.push(u * 4.5, (p / (profilePts - 1)) * 2.2);
      }
    }

    for (let s = 0; s < stations; s++) {
      for (let p = 0; p < profilePts - 1; p++) {
        const a = s * profilePts + p;
        const b = (s + 1) * profilePts + p;
        const c = (s + 1) * profilePts + (p + 1);
        const d = s * profilePts + (p + 1);
        indices.push(a, d, b);
        indices.push(b, d, c);
      }
    }

    const hullGeo = new THREE.BufferGeometry();
    hullGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    hullGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    hullGeo.setIndex(indices);
    hullGeo.computeVertexNormals();

    const hullMatDouble = (darkOakMat as THREE.MeshStandardMaterial).clone();
    hullMatDouble.side = THREE.DoubleSide;
    const hullMesh = new THREE.Mesh(hullGeo, hullMatDouble);
    hullMesh.castShadow = true;
    hullMesh.receiveShadow = true;
    this.root.add(hullMesh);
    this.cameraColliders.push(hullMesh);

    // Sculpted stern transom bulkhead closing the aft hull
    const sternW = MeridianShip.getHalfWidth(MeridianShip.STERN_Z);
    const transomGeo = new THREE.BoxGeometry(sternW * 1.94, 5.1, 0.42);
    const transom = new THREE.Mesh(transomGeo, darkOakMat);
    transom.position.set(0, 1.65, MeridianShip.STERN_Z + 0.05);
    transom.castShadow = true;
    transom.receiveShadow = true;
    this.root.add(transom);
    this.cameraColliders.push(transom);

    // Gilded brass trim moldings wrapping the exterior sheer strake
    for (const side of [-1, 1]) {
      const pts: THREE.Vector3[] = [];
      for (let s = 0; s <= 24; s++) {
        const z = THREE.MathUtils.lerp(MeridianShip.BOW_Z + 0.3, MeridianShip.STERN_Z, s / 24);
        const x = side * (MeridianShip.getHalfWidth(z) + 0.06);
        let y = 2.55;
        if (z < -6.8) y += THREE.MathUtils.clamp((-6.8 - z) / 5.6, 0, 1) * 0.65;
        if (z > 6.2) y += THREE.MathUtils.clamp((z - 6.2) / 4.0, 0, 1) * 1.1;
        pts.push(new THREE.Vector3(x, y, z));
      }
      const curve = new THREE.CatmullRomCurve3(pts);
      const trimGeo = new THREE.TubeGeometry(curve, 36, 0.065, 6, false);
      const trim = new THREE.Mesh(trimGeo, brassMat);
      this.root.add(trim);
    }

    // Carved prow stempost timber curving forward under the bowsprit
    const stemCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, -1.1, MeridianShip.BOW_Z + 1.2),
      new THREE.Vector3(0, 0.6, MeridianShip.BOW_Z - 0.15),
      new THREE.Vector3(0, 2.5, MeridianShip.BOW_Z - 0.65),
      new THREE.Vector3(0, 3.6, MeridianShip.BOW_Z - 0.35),
    ]);
    const stem = new THREE.Mesh(new THREE.TubeGeometry(stemCurve, 18, 0.24, 8, false), trimOakMat);
    stem.castShadow = true;
    this.root.add(stem);

    // Gilded astrolabe/compass prow figurehead beneath the bowsprit
    const figGroup = new THREE.Group();
    figGroup.position.set(0, 2.85, MeridianShip.BOW_Z - 0.9);
    const ring1 = new THREE.Mesh(new THREE.TorusGeometry(0.45, 0.055, 8, 24), brassMat);
    const ring2 = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.04, 8, 20), brassMat);
    ring2.rotation.y = Math.PI * 0.45;
    const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.18, 0), brassMat);
    figGroup.add(ring1, ring2, core);
    this.root.add(figGroup);
  }

  private createDeckPlateGeometry(zStart: number, zEnd: number, thickness: number): THREE.BufferGeometry {
    const shape = new THREE.Shape();
    const steps = 20;
    for (let i = 0; i <= steps; i++) {
      const z = THREE.MathUtils.lerp(zStart, zEnd, i / steps);
      const w = MeridianShip.getHalfWidth(z) - 0.05;
      if (i === 0) shape.moveTo(w, z);
      else shape.lineTo(w, z);
    }
    for (let i = steps; i >= 0; i--) {
      const z = THREE.MathUtils.lerp(zStart, zEnd, i / steps);
      const w = MeridianShip.getHalfWidth(z) - 0.05;
      shape.lineTo(-w, z);
    }
    shape.closePath();

    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: thickness,
      bevelEnabled: false,
      curveSegments: 1,
    });
    // Rotate shape from XY plane to XZ plane so top surface rests at Y = 0
    geo.rotateX(Math.PI * 0.5);

    // Normalize UVs cleanly for crisp wood plank scaling
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const uv = geo.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      uv.setXY(i, pos.getX(i) * 0.16, pos.getZ(i) * 0.085);
    }
    uv.needsUpdate = true;
    geo.computeVertexNormals();
    return geo;
  }

  private buildDecksAndStairs(
    deckMat: THREE.Material,
    darkOakMat: THREE.Material,
    trimOakMat: THREE.Material
  ): void {
    // Main deck
    const mainDeck = new THREE.Mesh(
      this.createDeckPlateGeometry(-7.8, 6.6, 0.24),
      deckMat
    );
    mainDeck.position.y = MeridianShip.MAIN_DECK_Y;
    mainDeck.receiveShadow = true;
    this.root.add(mainDeck);

    // Raised Quarterdeck (stern)
    const quarterDeck = new THREE.Mesh(
      this.createDeckPlateGeometry(6.42, MeridianShip.STERN_Z, 0.24),
      deckMat
    );
    quarterDeck.position.y = MeridianShip.QUARTERDECK_Y;
    quarterDeck.castShadow = true;
    quarterDeck.receiveShadow = true;
    this.root.add(quarterDeck);

    // Raised Forecastle deck (bow)
    const forecastleDeck = new THREE.Mesh(
      this.createDeckPlateGeometry(MeridianShip.BOW_Z + 0.15, -7.72, 0.24),
      deckMat
    );
    forecastleDeck.position.y = MeridianShip.FORECASTLE_Y;
    forecastleDeck.castShadow = true;
    forecastleDeck.receiveShadow = true;
    this.root.add(forecastleDeck);

    // Forecastle aft bulkhead wall under the bow steps
    const foreWallW = MeridianShip.getHalfWidth(-7.7) * 1.92;
    const foreWall = new THREE.Mesh(new THREE.BoxGeometry(foreWallW, 0.85, 0.2), darkOakMat);
    foreWall.position.set(0, 2.35, -7.76);
    foreWall.castShadow = true;
    foreWall.receiveShadow = true;
    this.root.add(foreWall);
    this.cameraColliders.push(foreWall);

    // Fore companionway steps (centered, z = -6.45 to -7.75)
    this.buildStaircase(0, -6.48, -7.72, MeridianShip.MAIN_DECK_Y, MeridianShip.FORECASTLE_Y, 1.9, 5, deckMat, trimOakMat);

    // Aft twin companionway stairs to Quarterdeck (port & starboard, z = 4.75 to 6.45)
    this.buildStaircase(-1.72, 4.78, 6.44, MeridianShip.MAIN_DECK_Y, MeridianShip.QUARTERDECK_Y, 1.15, 7, deckMat, trimOakMat);
    this.buildStaircase(1.72, 4.78, 6.44, MeridianShip.MAIN_DECK_Y, MeridianShip.QUARTERDECK_Y, 1.15, 7, deckMat, trimOakMat);

    // Detailed coamed wooden cargo grating hatch amidships forward of mainmast (instanced slats!)
    const hatchFrame = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.22, 2.2), trimOakMat);
    hatchFrame.position.set(0, MeridianShip.MAIN_DECK_Y + 0.1, -4.45);
    hatchFrame.castShadow = true;
    hatchFrame.receiveShadow = true;
    this.root.add(hatchFrame);

    // Dark recessed cargo hold interior visible beneath the wooden grating
    const holdVoid = new THREE.Mesh(
      new THREE.PlaneGeometry(1.9, 1.9),
      new THREE.MeshStandardMaterial({ color: '#140f0a', roughness: 0.96 })
    );
    holdVoid.rotation.x = -Math.PI * 0.5;
    holdVoid.position.set(0, MeridianShip.MAIN_DECK_Y + 0.13, -4.45);
    this.root.add(holdVoid);

    const slatMats: THREE.Matrix4[] = [];
    const tmpM = new THREE.Matrix4();
    const qRotY = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI * 0.5);
    const qId = new THREE.Quaternion();
    const vOne = new THREE.Vector3(1, 1, 1);
    for (let i = -3; i <= 3; i++) {
      slatMats.push(tmpM.compose(new THREE.Vector3(0, MeridianShip.MAIN_DECK_Y + 0.2, -4.45 + i * 0.26), qId, vOne).clone());
      slatMats.push(tmpM.compose(new THREE.Vector3(i * 0.26, MeridianShip.MAIN_DECK_Y + 0.19, -4.45), qRotY, vOne).clone());
    }
    this.addInstancedBatch(new THREE.BoxGeometry(1.88, 0.055, 0.095), darkOakMat, slatMats, false, true);
  }

  private buildStaircase(
    centerX: number,
    zStart: number,
    zEnd: number,
    yStart: number,
    yEnd: number,
    width: number,
    steps: number,
    treadMat: THREE.Material,
    railMat: THREE.Material
  ): void {
    const dz = (zEnd - zStart) / steps;
    const dy = (yEnd - yStart) / steps;
    const treadDepth = Math.abs(dz) * 1.15;

    for (let i = 0; i < steps; i++) {
      const stepMesh = new THREE.Mesh(
        new THREE.BoxGeometry(width, 0.1, treadDepth),
        treadMat
      );
      stepMesh.position.set(centerX, yStart + dy * (i + 0.65), zStart + dz * (i + 0.5));
      stepMesh.castShadow = true;
      stepMesh.receiveShadow = true;
      this.root.add(stepMesh);
    }

    // Side stringers & oak handrails
    const length = Math.hypot(zEnd - zStart, yEnd - yStart);
    const pitch = Math.atan2(yEnd - yStart, zEnd - zStart);
    for (const s of [-1, 1]) {
      const sx = centerX + s * (width * 0.5 + 0.05);
      const stringer = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.22, length), railMat);
      stringer.position.set(sx, (yStart + yEnd) * 0.5, (zStart + zEnd) * 0.5);
      stringer.rotation.x = -pitch;
      stringer.castShadow = true;
      this.root.add(stringer);

      const handrail = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, length), railMat);
      handrail.position.set(sx, (yStart + yEnd) * 0.5 + 0.78, (zStart + zEnd) * 0.5);
      handrail.rotation.x = -pitch;
      handrail.castShadow = true;
      this.root.add(handrail);

      for (const end of [0, 1]) {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 0.85, 8), railMat);
        post.position.set(
          sx,
          THREE.MathUtils.lerp(yStart, yEnd, end) + 0.42,
          THREE.MathUtils.lerp(zStart, zEnd, end)
        );
        post.castShadow = true;
        this.root.add(post);
      }
    }
  }

  private buildBulwarksAndRailings(
    darkOakMat: THREE.Material,
    trimOakMat: THREE.Material,
    brassMat: THREE.Material
  ): void {
    const postMatrices: THREE.Matrix4[] = [];
    const finialMatrices: THREE.Matrix4[] = [];
    const tmpM = new THREE.Matrix4();
    const qId = new THREE.Quaternion();
    const vOne = new THREE.Vector3(1, 1, 1);

    // Port & Starboard curved wooden cap-rails + instanced stanchions tracing the hull contour
    for (const side of [-1, 1]) {
      const railPts: THREE.Vector3[] = [];
      const segments = 28;
      for (let i = 0; i <= segments; i++) {
        const z = THREE.MathUtils.lerp(MeridianShip.BOW_Z + 0.35, MeridianShip.STERN_Z - 0.08, i / segments);
        const x = side * (MeridianShip.getHalfWidth(z) - 0.14);
        let deckY = MeridianShip.MAIN_DECK_Y;
        if (z <= -7.7) deckY = MeridianShip.FORECASTLE_Y;
        else if (z < -6.45) {
          deckY = THREE.MathUtils.lerp(MeridianShip.MAIN_DECK_Y, MeridianShip.FORECASTLE_Y, (-6.45 - z) / 1.25);
        } else if (z >= 6.45) deckY = MeridianShip.QUARTERDECK_Y;
        else if (z > 5.8) {
          deckY = THREE.MathUtils.lerp(MeridianShip.MAIN_DECK_Y, MeridianShip.QUARTERDECK_Y, (z - 5.8) / 0.65);
        }
        const railY = deckY + 1.02;
        railPts.push(new THREE.Vector3(x, railY, z));

        if (i % 2 === 0) {
          postMatrices.push(tmpM.compose(new THREE.Vector3(x, deckY + 0.51, z), qId, vOne).clone());
          if (i % 6 === 0) {
            finialMatrices.push(tmpM.compose(new THREE.Vector3(x, railY + 0.09, z), qId, vOne).clone());
          }
        }
      }

      const curve = new THREE.CatmullRomCurve3(railPts);
      const capRail = new THREE.Mesh(new THREE.TubeGeometry(curve, 48, 0.095, 8, false), trimOakMat);
      capRail.castShadow = true;
      capRail.receiveShadow = true;
      this.root.add(capRail);
    }

    // Stern taffrail balustrade across the back of the quarterdeck
    const sternW = MeridianShip.getHalfWidth(MeridianShip.STERN_Z - 0.12) - 0.15;
    const sternRail = new THREE.Mesh(new THREE.BoxGeometry(sternW * 2, 0.18, 0.24), trimOakMat);
    sternRail.position.set(0, MeridianShip.QUARTERDECK_Y + 1.06, MeridianShip.STERN_Z - 0.15);
    sternRail.castShadow = true;
    this.root.add(sternRail);
    this.cameraColliders.push(sternRail);

    // Ornate carved brass stern rail molding & end-caps
    const sternMolding = new THREE.Mesh(new THREE.BoxGeometry(sternW * 2.04, 0.05, 0.28), brassMat);
    sternMolding.position.set(0, MeridianShip.QUARTERDECK_Y + 0.94, MeridianShip.STERN_Z - 0.15);
    this.root.add(sternMolding);

    for (let i = -5; i <= 5; i++) {
      postMatrices.push(
        tmpM.compose(
          new THREE.Vector3((i / 5) * (sternW - 0.2), MeridianShip.QUARTERDECK_Y + 0.52, MeridianShip.STERN_Z - 0.15),
          qId,
          new THREE.Vector3(0.85, 1, 0.85)
        ).clone()
      );
    }

    // Quarterdeck forward safety railing (between the twin stairs)
    const qFrontRail = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.11, 0.12), trimOakMat);
    qFrontRail.position.set(0, MeridianShip.QUARTERDECK_Y + 0.96, 6.52);
    qFrontRail.castShadow = true;
    this.root.add(qFrontRail);
    this.cameraColliders.push(qFrontRail);
    for (let i = -3; i <= 3; i++) {
      postMatrices.push(
        tmpM.compose(
          new THREE.Vector3(i * 0.34, MeridianShip.QUARTERDECK_Y + 0.47, 6.52),
          qId,
          new THREE.Vector3(0.75, 0.92, 0.75)
        ).clone()
      );
    }

    // Render all 49 railing stanchions & finials in just 2 instanced draw calls!
    this.addInstancedBatch(new THREE.CylinderGeometry(0.055, 0.07, 1.02, 8), darkOakMat, postMatrices, true, false);
    this.addInstancedBatch(new THREE.SphereGeometry(0.075, 10, 8), brassMat, finialMatrices, false, false);
  }

  private buildCaptainsCabin(
    darkOakMat: THREE.Material,
    trimOakMat: THREE.Material,
    brassMat: THREE.Material,
    ironMat: THREE.Material,
    windowGlowMat: THREE.Material
  ): void {
    const bulkheadW = MeridianShip.getHalfWidth(6.5) * 1.92;
    const bulkhead = new THREE.Mesh(new THREE.BoxGeometry(bulkheadW, 1.32, 0.26), darkOakMat);
    bulkhead.position.set(0, MeridianShip.MAIN_DECK_Y + 0.66, 6.52);
    bulkhead.castShadow = true;
    bulkhead.receiveShadow = true;
    this.root.add(bulkhead);
    this.cameraColliders.push(bulkhead);

    // Carved cornice header above captain's cabin bulkhead
    const cornice = new THREE.Mesh(new THREE.BoxGeometry(bulkheadW + 0.12, 0.14, 0.34), trimOakMat);
    cornice.position.set(0, MeridianShip.MAIN_DECK_Y + 1.28, 6.48);
    cornice.castShadow = true;
    this.root.add(cornice);

    // Recessed paneled captain's cabin door (center) with iron strap hinges & brass ring handle
    const doorFrame = new THREE.Mesh(new THREE.BoxGeometry(1.18, 1.24, 0.16), trimOakMat);
    doorFrame.position.set(0, MeridianShip.MAIN_DECK_Y + 0.62, 6.38);
    this.root.add(doorFrame);

    const doorPanel = new THREE.Mesh(new THREE.BoxGeometry(0.92, 1.12, 0.18), darkOakMat);
    doorPanel.position.set(0, MeridianShip.MAIN_DECK_Y + 0.58, 6.37);
    this.root.add(doorPanel);

    for (const hy of [0.35, 0.85]) {
      const hinge = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.045, 0.03), ironMat);
      hinge.position.set(-0.32, MeridianShip.MAIN_DECK_Y + hy, 6.27);
      this.root.add(hinge);
    }

    const handle = new THREE.Mesh(new THREE.TorusGeometry(0.065, 0.016, 8, 16), brassMat);
    handle.position.set(0.32, MeridianShip.MAIN_DECK_Y + 0.62, 6.27);
    this.root.add(handle);

    // Warm glowing leaded-glass windows flanking the cabin door & across the stern gallery
    for (const sx of [-0.9, 0.9]) {
      const winFrame = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.62, 0.12), trimOakMat);
      winFrame.position.set(sx, MeridianShip.MAIN_DECK_Y + 0.72, 6.38);
      this.root.add(winFrame);

      const pane = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.48), windowGlowMat);
      pane.position.set(sx, MeridianShip.MAIN_DECK_Y + 0.72, 6.31);
      pane.rotation.y = Math.PI;
      this.root.add(pane);

      const barH = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.03, 0.03), darkOakMat);
      barH.position.set(sx, MeridianShip.MAIN_DECK_Y + 0.72, 6.3);
      const barV = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.5, 0.03), darkOakMat);
      barV.position.set(sx, MeridianShip.MAIN_DECK_Y + 0.72, 6.3);
      this.root.add(barH, barV);
    }

    // Stern gallery windows & brass nameplate plaque facing aft
    for (const sx of [-1.45, 0, 1.45]) {
      const frame = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.76, 0.1), trimOakMat);
      frame.position.set(sx, 2.55, MeridianShip.STERN_Z + 0.24);
      const pane = new THREE.Mesh(new THREE.PlaneGeometry(0.74, 0.64), windowGlowMat);
      pane.position.set(sx, 2.55, MeridianShip.STERN_Z + 0.3);
      this.root.add(frame, pane);
    }

    // Stern angled wooden flagstaff + fluttering deep crimson & gold expedition ensign!
    const staff = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.05, 4.4, 8), trimOakMat);
    staff.position.set(0, MeridianShip.QUARTERDECK_Y + 2.35, MeridianShip.STERN_Z + 0.78);
    staff.rotation.x = 0.46;
    staff.castShadow = true;
    this.root.add(staff);

    const staffTip = new THREE.Mesh(new THREE.SphereGeometry(0.08, 10, 8), brassMat);
    staffTip.position.set(0, MeridianShip.QUARTERDECK_Y + 4.35, MeridianShip.STERN_Z + 1.75);
    this.root.add(staffTip);

    const ensignGeo = new THREE.PlaneGeometry(1.9, 1.05, 14, 6);
    ensignGeo.translate(0.95, 0, 0);
    this.sternEnsignBasePos = new Float32Array((ensignGeo.attributes.position as THREE.BufferAttribute).array as Float32Array);
    const ensignMat = new THREE.MeshStandardMaterial({
      color: '#7c2420',
      roughness: 0.84,
      metalness: 0.04,
      side: THREE.DoubleSide,
    });
    this.sternEnsignMesh = new THREE.Mesh(ensignGeo, ensignMat);
    this.sternEnsignMesh.position.set(0, MeridianShip.QUARTERDECK_Y + 3.65, MeridianShip.STERN_Z + 1.42);
    this.sternEnsignMesh.rotation.y = 0.52;
    this.sternEnsignMesh.castShadow = true;
    this.root.add(this.sternEnsignMesh);
  }

  private buildMastsAndRigging(
    darkOakMat: THREE.Material,
    trimOakMat: THREE.Material,
    sailMat: THREE.Material,
    ropeMat: THREE.Material,
    brassMat: THREE.Material,
    ironMat: THREE.Material
  ): void {
    // Mainmast (z = -2.2)
    this.buildSingleMast(0, -2.2, MeridianShip.MAIN_DECK_Y, 19.2, 0.34, darkOakMat, trimOakMat, sailMat, ironMat, brassMat, true);

    // Foremast (z = -7.75)
    this.buildSingleMast(0, -7.75, MeridianShip.FORECASTLE_Y, 15.8, 0.28, darkOakMat, trimOakMat, sailMat, ironMat, brassMat, false);

    // Angled wooden bowsprit extending dramatically out over the sea + furled jib sail & dolphin striker
    const bowspritLength = 7.8;
    const bowsprit = new THREE.Mesh(
      new THREE.CylinderGeometry(0.09, 0.21, bowspritLength, 12),
      darkOakMat
    );
    bowsprit.position.set(0, 4.35, -14.7);
    bowsprit.rotation.x = Math.PI * 0.5 + 0.33;
    bowsprit.castShadow = true;
    this.root.add(bowsprit);

    // Furled jib canvas lashed along the upper bowsprit
    const furledJib = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.17, 4.6, 10), sailMat);
    furledJib.position.set(0, 4.62, -15.3);
    furledJib.rotation.x = Math.PI * 0.5 + 0.33;
    furledJib.castShadow = true;
    this.root.add(furledJib);

    // Dolphin striker spar hanging beneath bowsprit with martingale stays
    const striker = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.055, 1.85, 8), darkOakMat);
    striker.position.set(0, 3.38, -14.9);
    striker.rotation.x = -0.18;
    this.root.add(striker);

    // Batch ALL static rigging cables, shrouds & ratlines into ONE InstancedMesh (massive draw call win!)
    const cableMatrices: THREE.Matrix4[] = [];
    const deadeyeMatrices: THREE.Matrix4[] = [];
    const upVec = new THREE.Vector3(0, 1, 0);
    const tmpDir = new THREE.Vector3();
    const tmpMid = new THREE.Vector3();
    const tmpQ = new THREE.Quaternion();
    const tmpScale = new THREE.Vector3();

    const addCable = (a: THREE.Vector3, b: THREE.Vector3, radius = 0.022) => {
      const dist = a.distanceTo(b);
      if (dist < 0.01) return;
      tmpMid.copy(a).add(b).multiplyScalar(0.5);
      tmpDir.copy(b).sub(a).normalize();
      tmpQ.setFromUnitVectors(upVec, tmpDir);
      tmpScale.set(radius, dist, radius);
      cableMatrices.push(new THREE.Matrix4().compose(tmpMid, tmpQ, tmpScale));
    };

    const mainTop = new THREE.Vector3(0, 19.8, -2.2);
    const mainMid = new THREE.Vector3(0, 13.6, -2.2);
    const foreTop = new THREE.Vector3(0, 17.5, -7.75);
    const foreMid = new THREE.Vector3(0, 11.8, -7.75);
    const spritTip = new THREE.Vector3(0, 5.65, -18.2);
    const spritMid = new THREE.Vector3(0, 4.75, -15.4);
    const strikerTip = new THREE.Vector3(0, 2.45, -14.75);

    // Longitudinal & martingale stays
    addCable(foreTop, spritTip, 0.026);
    addCable(foreMid, spritMid, 0.028);
    addCable(spritTip, strikerTip, 0.018);
    addCable(strikerTip, new THREE.Vector3(0, 2.1, -12.6), 0.02);
    addCable(mainTop, foreTop, 0.024);
    addCable(mainMid, foreMid, 0.028);
    addCable(mainTop, new THREE.Vector3(0, 4.2, 9.9), 0.024);

    // Lateral shrouds, wooden deadeye blocks at chainplates & horizontal ratlines on both masts
    for (const side of [-1, 1]) {
      const mainChainZ = [-1.4, -2.2, -3.0];
      for (const cz of mainChainZ) {
        const bx = side * (MeridianShip.getHalfWidth(cz) - 0.12);
        const bottom = new THREE.Vector3(bx, 2.95, cz);
        addCable(bottom, new THREE.Vector3(side * 0.25, 13.6, -2.2), 0.024);
        // Twin wooden deadeye pulley blocks at bulwark chainplate
        deadeyeMatrices.push(
          new THREE.Matrix4().compose(
            new THREE.Vector3(bx, 3.05, cz),
            new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, Math.PI * 0.5)),
            new THREE.Vector3(1, 1, 1)
          ),
          new THREE.Matrix4().compose(
            new THREE.Vector3(bx - side * 0.04, 3.42, cz),
            new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, Math.PI * 0.5)),
            new THREE.Vector3(0.95, 0.95, 0.95)
          )
        );
      }

      for (let r = 1; r <= 12; r++) {
        const f = r / 13;
        const p1 = new THREE.Vector3(side * (MeridianShip.getHalfWidth(-1.4) - 0.12), 2.95, -1.4).lerp(
          new THREE.Vector3(side * 0.25, 13.6, -2.2),
          f
        );
        const p2 = new THREE.Vector3(side * (MeridianShip.getHalfWidth(-3.0) - 0.12), 2.95, -3.0).lerp(
          new THREE.Vector3(side * 0.25, 13.6, -2.2),
          f
        );
        addCable(p1, p2, 0.012);
      }

      const foreChainZ = [-7.1, -7.8, -8.5];
      for (const cz of foreChainZ) {
        const bx = side * (MeridianShip.getHalfWidth(cz) - 0.12);
        const bottom = new THREE.Vector3(bx, 3.45, cz);
        addCable(bottom, new THREE.Vector3(side * 0.22, 11.8, -7.75), 0.022);
        deadeyeMatrices.push(
          new THREE.Matrix4().compose(
            new THREE.Vector3(bx, 3.55, cz),
            new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, Math.PI * 0.5)),
            new THREE.Vector3(0.9, 0.9, 0.9)
          )
        );
      }
      for (let r = 1; r <= 9; r++) {
        const f = r / 10;
        const p1 = new THREE.Vector3(side * (MeridianShip.getHalfWidth(-7.1) - 0.12), 3.45, -7.1).lerp(
          new THREE.Vector3(side * 0.22, 11.8, -7.75),
          f
        );
        const p2 = new THREE.Vector3(side * (MeridianShip.getHalfWidth(-8.5) - 0.12), 3.45, -8.5).lerp(
          new THREE.Vector3(side * 0.22, 11.8, -7.75),
          f
        );
        addCable(p1, p2, 0.011);
      }
    }

    this.addInstancedBatch(new THREE.CylinderGeometry(1, 1, 1, 5), ropeMat, cableMatrices, false, false);
    this.addInstancedBatch(new THREE.CylinderGeometry(0.11, 0.11, 0.08, 10), trimOakMat, deadeyeMatrices, true, false);

    // Fife rails & instanced belaying pins around Mainmast & Foremast
    const pinMatrices: THREE.Matrix4[] = [];
    const buildFifeRail = (mz: number, baseY: number, halfSpan: number) => {
      for (const side of [-1, 1]) {
        const railBar = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, halfSpan * 2), trimOakMat);
        railBar.position.set(side * 0.62, baseY + 0.84, mz);
        railBar.castShadow = true;
        this.root.add(railBar);
        for (const pz of [-halfSpan + 0.1, halfSpan - 0.1]) {
          const post = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.055, 0.86, 8), darkOakMat);
          post.position.set(side * 0.62, baseY + 0.43, mz + pz);
          this.root.add(post);
        }
        for (let p = -2; p <= 2; p++) {
          pinMatrices.push(
            new THREE.Matrix4().compose(
              new THREE.Vector3(side * 0.62, baseY + 0.86, mz + p * 0.22),
              new THREE.Quaternion(),
              new THREE.Vector3(1, 1, 1)
            )
          );
        }
      }
    };
    buildFifeRail(-2.2, MeridianShip.MAIN_DECK_Y, 0.68);
    buildFifeRail(-7.75, MeridianShip.FORECASTLE_Y, 0.58);
    this.addInstancedBatch(new THREE.CylinderGeometry(0.018, 0.012, 0.34, 6), brassMat, pinMatrices, false, false);

    // Gently swaying hanging halyards & wooden tackle pulley blocks beneath the yardarms!
    const hangingSpecs: Array<[number, number, number, number, number]> = [
      [-1.75, MeridianShip.MAIN_DECK_Y + 6.7, -2.4, 3.8, 0.0],
      [1.85, MeridianShip.MAIN_DECK_Y + 6.7, -2.4, 3.6, 1.4],
      [-1.35, MeridianShip.FORECASTLE_Y + 5.6, -7.95, 3.1, 2.5],
      [1.45, MeridianShip.FORECASTLE_Y + 5.6, -7.95, 3.3, 3.9],
    ];
    for (const [hx, hy, hz, len, phase] of hangingSpecs) {
      const pivot = new THREE.Group();
      pivot.position.set(hx, hy, hz);
      const line = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, len, 5), ropeMat);
      line.position.y = -len * 0.5;
      const pulley = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.19, 0.08), trimOakMat);
      pulley.position.y = -len;
      const hook = new THREE.Mesh(new THREE.TorusGeometry(0.045, 0.012, 6, 10), ironMat);
      hook.position.y = -len - 0.12;
      pivot.add(line, pulley, hook);
      this.root.add(pivot);
      this.swayingRigs.push({ pivot, phase, ampZ: 0.045, ampX: 0.025, speed: 1.15 });
    }

    // Fluttering crimson-and-gold expedition pennant atop the foremast
    const penGeo = new THREE.PlaneGeometry(2.8, 0.42, 14, 2);
    penGeo.translate(1.4, 0, 0);
    // Taper to swallowtail tip
    const pPos = penGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pPos.count; i++) {
      const x = pPos.getX(i);
      const y = pPos.getY(i);
      pPos.setY(i, y * (1 - (x / 2.8) * 0.72));
    }
    this.pennantBasePos = new Float32Array(pPos.array as Float32Array);

    const penMat = new THREE.MeshStandardMaterial({
      color: '#8f2c24',
      emissive: '#330d09',
      roughness: 0.78,
      side: THREE.DoubleSide,
    });
    this.pennantMesh = new THREE.Mesh(penGeo, penMat);
    this.pennantMesh.position.set(0, 18.2, -7.75);
    this.pennantMesh.rotation.y = 0.55; // Blowing slightly across the bay
    this.root.add(this.pennantMesh);
  }

  private buildSingleMast(
    x: number,
    z: number,
    baseY: number,
    height: number,
    baseRadius: number,
    darkOakMat: THREE.Material,
    trimOakMat: THREE.Material,
    sailMat: THREE.Material,
    ironMat: THREE.Material,
    brassMat: THREE.Material,
    isMain: boolean
  ): void {
    const mast = new THREE.Mesh(
      new THREE.CylinderGeometry(baseRadius * 0.42, baseRadius, height, 14),
      darkOakMat
    );
    mast.position.set(x, baseY + height * 0.5, z);
    mast.castShadow = true;
    mast.receiveShadow = true;
    this.root.add(mast);
    this.cameraColliders.push(mast);

    // Instanced wrought-iron hoop bands around the mast (1 draw call!)
    const hoopMats: THREE.Matrix4[] = [];
    const qId = new THREE.Quaternion();
    for (let h = 1.6; h < height - 1.5; h += 2.6) {
      const frac = h / height;
      const rad = THREE.MathUtils.lerp(baseRadius, baseRadius * 0.42, frac) + 0.015;
      hoopMats.push(
        new THREE.Matrix4().compose(new THREE.Vector3(x, baseY + h, z), qId, new THREE.Vector3(rad, 1, rad))
      );
    }
    this.addInstancedBatch(new THREE.CylinderGeometry(1, 1, 0.14, 12), ironMat, hoopMats, false, false);

    // Wooden crow's nest lookout platform
    const nestY = baseY + height * 0.58;
    const nestFloor = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 0.75, 0.18, 12), trimOakMat);
    nestFloor.position.set(x, nestY, z);
    nestFloor.castShadow = true;
    this.root.add(nestFloor);

    const nestRim = new THREE.Mesh(new THREE.TorusGeometry(0.92, 0.05, 8, 18), trimOakMat);
    nestRim.rotation.x = Math.PI * 0.5;
    nestRim.position.set(x, nestY + 0.65, z);
    this.root.add(nestRim);

    // Lower yardarm with neatly brailed / furled canvas (keeps player horizon view unobstructed!)
    const lowerYardY = baseY + (isMain ? 6.8 : 5.7);
    const lowerSpan = isMain ? 9.6 : 7.8;
    const lowerYard = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.13, lowerSpan, 10), darkOakMat);
    lowerYard.rotation.z = Math.PI * 0.5;
    lowerYard.rotation.y = 0.14; // Subtle natural yard brace angle
    lowerYard.position.set(x, lowerYardY, z - 0.25);
    lowerYard.castShadow = true;
    this.root.add(lowerYard);

    // Furled canvas roll lashed beneath lower yardarm
    const furledGeo = new THREE.CylinderGeometry(0.24, 0.22, lowerSpan * 0.86, 12, 8);
    furledGeo.rotateZ(Math.PI * 0.5);
    const furled = new THREE.Mesh(furledGeo, sailMat);
    furled.position.set(x, lowerYardY - 0.24, z - 0.28);
    furled.rotation.y = 0.14;
    furled.castShadow = true;
    this.root.add(furled);

    // Upper topsail yardarm + full billowing curved sail catching golden sunset light!
    const upperYardY = baseY + (isMain ? 14.8 : 12.2);
    const upperSpan = isMain ? 7.8 : 6.2;
    const sailHeight = isMain ? 5.2 : 4.2;

    const upperYard = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.11, upperSpan, 10), darkOakMat);
    upperYard.rotation.z = Math.PI * 0.5;
    upperYard.rotation.y = 0.14;
    upperYard.position.set(x, upperYardY, z - 0.22);
    upperYard.castShadow = true;
    this.root.add(upperYard);

    const sailGeo = new THREE.PlaneGeometry(upperSpan * 0.9, sailHeight, 18, 12);
    const posAttr = sailGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < posAttr.count; i++) {
      const vx = posAttr.getX(i);
      const vy = posAttr.getY(i);
      const nx = vx / (upperSpan * 0.45);
      const ny = (vy + sailHeight * 0.5) / sailHeight; // 0 bottom .. 1 top
      // Graceful trapezoid widening slightly toward the bottom & deep wind belly
      posAttr.setX(i, vx * (0.88 + (1 - ny) * 0.18));
      const belly = Math.sin(ny * Math.PI) * Math.cos(nx * Math.PI * 0.42) * (isMain ? -1.15 : -0.92);
      posAttr.setZ(i, belly);
    }
    sailGeo.computeVertexNormals();

    const sailMesh = new THREE.Mesh(sailGeo, sailMat);
    sailMesh.position.set(x, upperYardY - sailHeight * 0.52, z - 0.26);
    sailMesh.rotation.y = 0.14;
    sailMesh.castShadow = true;
    sailMesh.receiveShadow = true;
    this.root.add(sailMesh);

    this.sails.push({
      mesh: sailMesh,
      yard: upperYard,
      lowerYard,
      furledCanvas: furled,
      basePositions: new Float32Array((sailGeo.attributes.position as THREE.BufferAttribute).array as Float32Array),
      phase: isMain ? 0.0 : 1.7,
      amplitude: isMain ? 0.14 : 0.11,
    });

    // Brass finial sphere on masthead
    const finial = new THREE.Mesh(new THREE.SphereGeometry(0.14, 12, 10), brassMat);
    finial.position.set(x, baseY + height + 0.12, z);
    this.root.add(finial);
  }

  private createHighlightRing(id: string, radius: number, position: THREE.Vector3): void {
    const ringGeo = new THREE.RingGeometry(radius * 0.94, radius, 40);
    const ringMat = new THREE.MeshBasicMaterial({
      color: '#e8c47a',
      transparent: true,
      opacity: 0.42,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.rotation.x = -Math.PI * 0.5;
    ring.position.copy(position);
    ring.visible = false;
    this.root.add(ring);
    this.highlightRings.set(id, ring);
  }

  private buildCartographerTable(
    darkOakMat: THREE.Material,
    trimOakMat: THREE.Material,
    brassMat: THREE.Material,
    atlasPageTex: THREE.Texture
  ): THREE.Object3D {
    const group = new THREE.Group();
    group.position.set(0, MeridianShip.MAIN_DECK_Y, 1.3);

    // Heavy oak chart table
    const top = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.12, 1.15), trimOakMat);
    top.position.y = 0.92;
    top.castShadow = true;
    top.receiveShadow = true;
    group.add(top);

    for (const sx of [-0.72, 0.72]) {
      for (const sz of [-0.44, 0.44]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.92, 0.12), darkOakMat);
        leg.position.set(sx, 0.46, sz);
        leg.castShadow = true;
        group.add(leg);
      }
    }

    // Open leather-bound "ATLAS ZERO" lectern & glowing cartographic spread
    const lectern = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.08, 0.54), darkOakMat);
    lectern.position.set(-0.08, 1.05, 0.02);
    lectern.rotation.x = 0.24;
    group.add(lectern);

    const pagesMat = new THREE.MeshStandardMaterial({
      map: atlasPageTex,
      emissive: '#d89b3c',
      emissiveMap: atlasPageTex,
      emissiveIntensity: 0.45,
      roughness: 0.72,
    });
    const openBook = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.04, 0.46), pagesMat);
    openBook.position.set(-0.08, 1.1, 0.03);
    openBook.rotation.x = 0.24;
    group.add(openBook);

    // Brass armillary sphere / astrolabe beside the Atlas
    const astroGroup = new THREE.Group();
    astroGroup.position.set(0.56, 1.24, -0.18);
    const astroBase = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.15, 0.1, 12), brassMat);
    astroBase.position.y = -0.22;
    const astroStem = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.03, 0.2, 8), brassMat);
    astroStem.position.y = -0.1;
    const r1 = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.014, 8, 24), brassMat);
    const r2 = new THREE.Mesh(new THREE.TorusGeometry(0.13, 0.012, 8, 24), brassMat);
    r2.rotation.y = Math.PI * 0.48;
    const r3 = new THREE.Mesh(new THREE.TorusGeometry(0.1, 0.01, 8, 20), brassMat);
    r3.rotation.x = Math.PI * 0.35;
    astroGroup.add(astroBase, astroStem, r1, r2, r3);
    group.add(astroGroup);

    // Rolled parchment charts
    const scrollMat = new THREE.MeshStandardMaterial({ color: '#dbc497', roughness: 0.85 });
    for (let i = 0; i < 3; i++) {
      const scroll = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, 0.52, 10), scrollMat);
      scroll.rotation.z = Math.PI * 0.5;
      scroll.rotation.y = 0.25 + i * 0.18;
      scroll.position.set(-0.56, 1.02 + (i === 2 ? 0.05 : 0), -0.32 + i * 0.06);
      group.add(scroll);
    }

    // Floating warm golden cartographic dust motes rising subtly from Atlas Zero
    const moteCount = 26;
    const motePos = new Float32Array(moteCount * 3);
    for (let i = 0; i < moteCount; i++) {
      const ang = (i / moteCount) * Math.PI * 2;
      const rad = 0.08 + ((i * 37) % 100) * 0.0026;
      motePos[i * 3] = Math.cos(ang) * rad;
      motePos[i * 3 + 1] = ((i * 53) % 100) * 0.007;
      motePos[i * 3 + 2] = Math.sin(ang) * rad;
    }
    const moteGeo = new THREE.BufferGeometry();
    moteGeo.setAttribute('position', new THREE.BufferAttribute(motePos, 3));
    const moteMat = new THREE.PointsMaterial({
      color: '#ffcf70',
      size: 0.045,
      transparent: true,
      opacity: 0.8,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.atlasMotes = new THREE.Points(moteGeo, moteMat);
    this.atlasMotes.position.set(-0.08, 1.14, 0.03);
    group.add(this.atlasMotes);

    // Subtle localized golden glow above Atlas Zero
    this.atlasGlowLight = new THREE.PointLight('#ffbe64', 1.6, 5.2, 1.8);
    this.atlasGlowLight.position.set(-0.08, 1.55, 0.05);
    group.add(this.atlasGlowLight);

    this.root.add(group);
    this.createHighlightRing('atlas', 1.15, new THREE.Vector3(0, MeridianShip.MAIN_DECK_Y + 0.03, 1.3));
    return group;
  }

  /**
   * Task 3 landmark: Brass navigation instruments stand (sextant, meridian globe, sandglass, dividers)
   * positioned cleanly beside the Cartographer's Table on starboard midships.
   */
  private buildNavigationInstrumentStand(
    darkOakMat: THREE.Material,
    trimOakMat: THREE.Material,
    brassMat: THREE.Material
  ): THREE.Object3D {
    const group = new THREE.Group();
    group.position.set(1.38, MeridianShip.MAIN_DECK_Y, 0.72);
    group.rotation.y = -0.45;

    // Turned oak navigator's pedestal table
    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.18, 0.86, 10), darkOakMat);
    col.position.y = 0.43;
    col.castShadow = true;
    const top = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.34, 0.07, 16), trimOakMat);
    top.position.y = 0.88;
    top.castShadow = true;
    top.receiveShadow = true;
    const brassRim = new THREE.Mesh(new THREE.TorusGeometry(0.36, 0.014, 8, 24), brassMat);
    brassRim.rotation.x = Math.PI * 0.5;
    brassRim.position.y = 0.89;
    group.add(col, top, brassRim);

    // Antique nautical globe in tilted brass meridian ring
    const globeStand = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.09, 0.08, 10), brassMat);
    globeStand.position.set(-0.1, 0.95, -0.05);
    const globeMat = new THREE.MeshStandardMaterial({ color: '#c4ab7e', roughness: 0.65, metalness: 0.12 });
    const globe = new THREE.Mesh(new THREE.SphereGeometry(0.125, 16, 14), globeMat);
    globe.position.set(-0.1, 1.13, -0.05);
    const meridianRing = new THREE.Mesh(new THREE.TorusGeometry(0.145, 0.011, 8, 20), brassMat);
    meridianRing.position.set(-0.1, 1.13, -0.05);
    meridianRing.rotation.z = 0.38;
    group.add(globeStand, globe, meridianRing);

    // Brass marine sextant arc resting beside the globe
    const sextantArc = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.011, 6, 14, Math.PI * 0.45), brassMat);
    sextantArc.position.set(0.12, 0.95, 0.08);
    sextantArc.rotation.x = Math.PI * 0.5;
    sextantArc.rotation.z = -0.5;
    const sextantArm = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.016, 0.022), brassMat);
    sextantArm.position.set(0.14, 0.955, 0.09);
    sextantArm.rotation.y = 0.35;
    group.add(sextantArc, sextantArm);

    // Brass & glass marine sandglass / chronometer
    const glassMat = new THREE.MeshStandardMaterial({
      color: '#e6d6b5',
      roughness: 0.18,
      metalness: 0.1,
      transparent: true,
      opacity: 0.78,
    });
    const hgTop = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.016, 10), brassMat);
    hgTop.position.set(0.08, 1.07, -0.14);
    const hgBot = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.016, 10), brassMat);
    hgBot.position.set(0.08, 0.925, -0.14);
    const hgBulb1 = new THREE.Mesh(new THREE.ConeGeometry(0.036, 0.068, 10), glassMat);
    hgBulb1.rotation.x = Math.PI;
    hgBulb1.position.set(0.08, 1.03, -0.14);
    const hgBulb2 = new THREE.Mesh(new THREE.ConeGeometry(0.036, 0.068, 10), glassMat);
    hgBulb2.position.set(0.08, 0.965, -0.14);
    group.add(hgTop, hgBot, hgBulb1, hgBulb2);

    this.root.add(group);
    this.createHighlightRing('nav_instruments', 0.56, new THREE.Vector3(1.38, MeridianShip.MAIN_DECK_Y + 0.03, 0.72));
    return group;
  }

  private buildCaptainChest(
    darkOakMat: THREE.Material,
    brassMat: THREE.Material,
    ironMat: THREE.Material
  ): THREE.Object3D {
    const group = new THREE.Group();
    group.position.set(1.05, MeridianShip.MAIN_DECK_Y, 5.95);
    group.rotation.y = -0.35;

    const body = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.46, 0.52), darkOakMat);
    body.position.y = 0.23;
    body.castShadow = true;
    body.receiveShadow = true;
    group.add(body);

    const lid = new THREE.Mesh(
      new THREE.CylinderGeometry(0.26, 0.26, 0.84, 12, 1, false, 0, Math.PI),
      darkOakMat
    );
    lid.rotation.z = Math.PI * 0.5;
    lid.position.y = 0.46;
    lid.castShadow = true;
    group.add(lid);

    // Iron & brass chest straps + lockplate
    for (const bx of [-0.28, 0.28]) {
      const strap = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.48, 0.55), ironMat);
      strap.position.set(bx, 0.24, 0);
      group.add(strap);
    }
    const lock = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.16, 0.04), brassMat);
    lock.position.set(0, 0.42, -0.27);
    group.add(lock);

    // Wax-sealed letter resting on the chest lid
    const letter = new THREE.Mesh(
      new THREE.BoxGeometry(0.24, 0.015, 0.17),
      new THREE.MeshStandardMaterial({ color: '#ead8b4', roughness: 0.8 })
    );
    letter.position.set(0.05, 0.72, -0.02);
    letter.rotation.y = 0.22;
    group.add(letter);

    const waxSeal = new THREE.Mesh(
      new THREE.CylinderGeometry(0.032, 0.032, 0.016, 10),
      new THREE.MeshStandardMaterial({ color: '#9c1f1c', roughness: 0.45 })
    );
    waxSeal.position.set(0.05, 0.735, -0.02);
    group.add(waxSeal);

    this.root.add(group);
    this.createHighlightRing('captain_chest', 0.68, new THREE.Vector3(1.05, MeridianShip.MAIN_DECK_Y + 0.03, 5.95));
    return group;
  }

  private buildHelmAndCompass(
    trimOakMat: THREE.Material,
    brassMat: THREE.Material,
    ironMat: THREE.Material,
    ropeMat: THREE.Material
  ): THREE.Object3D {
    const group = new THREE.Group();
    group.position.set(0, MeridianShip.QUARTERDECK_Y, 8.15);

    // Carved oak wheel pedestal & steering drum barrel with coiled tiller ropes
    const base = new THREE.Mesh(new THREE.BoxGeometry(0.56, 1.05, 0.44), trimOakMat);
    base.position.y = 0.52;
    base.castShadow = true;
    group.add(base);

    const steeringDrum = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.42, 12), ropeMat);
    steeringDrum.rotation.x = Math.PI * 0.5;
    steeringDrum.position.set(0, 0.94, 0.0);
    group.add(steeringDrum);

    // Tiller lines angling down through brass deck sheaves on port & starboard
    for (const sx of [-1, 1]) {
      const tillerRope = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 1.08, 6), ropeMat);
      tillerRope.position.set(sx * 0.34, 0.48, 0.0);
      tillerRope.rotation.z = sx * 0.38;
      const sheave = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.05, 10), brassMat);
      sheave.position.set(sx * 0.52, 0.03, 0.0);
      group.add(tillerRope, sheave);
    }

    // Ship's spoked wooden & brass wheel
    const wheel = new THREE.Group();
    wheel.position.set(0, 1.05, 0.24);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.52, 0.048, 10, 28), trimOakMat);
    const brassHub = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.12, 12), brassMat);
    brassHub.rotation.x = Math.PI * 0.5;
    wheel.add(rim, brassHub);

    for (let i = 0; i < 8; i++) {
      const ang = (i * Math.PI) / 4;
      const spoke = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.026, 1.32, 8), trimOakMat);
      spoke.rotation.z = ang;
      wheel.add(spoke);

      const tip = new THREE.Mesh(new THREE.SphereGeometry(0.034, 8, 8), brassMat);
      tip.position.set(Math.cos(ang + Math.PI * 0.5) * 0.66, Math.sin(ang + Math.PI * 0.5) * 0.66, 0);
      wheel.add(tip);
    }
    wheel.castShadow = true;
    this.shipWheel = wheel;
    group.add(wheel);

    // Brass compass binnacle just forward of the helm
    const binnacle = new THREE.Group();
    binnacle.position.set(0, 0, -0.58);
    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.2, 0.96, 12), trimOakMat);
    col.position.y = 0.48;
    const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.18, 0.18, 16), brassMat);
    bowl.position.y = 1.02;
    const dial = new THREE.Mesh(
      new THREE.CylinderGeometry(0.18, 0.18, 0.02, 16),
      new THREE.MeshStandardMaterial({ color: '#efe2c6', emissive: '#6a4b1f', emissiveIntensity: 0.35 })
    );
    dial.position.y = 1.12;

    const needlePivot = new THREE.Group();
    needlePivot.position.y = 1.145;
    const needle = new THREE.Mesh(new THREE.ConeGeometry(0.026, 0.24, 4), ironMat);
    needle.rotation.x = -Math.PI * 0.5;
    needle.position.z = -0.05;
    needlePivot.add(needle);
    this.compassNeedle = needlePivot;

    binnacle.add(col, bowl, dial, needlePivot);
    group.add(binnacle);

    this.root.add(group);
    this.createHighlightRing('helm', 0.95, new THREE.Vector3(0, MeridianShip.QUARTERDECK_Y + 0.03, 8.15));
    return group;
  }

  private buildBowSpyglass(
    trimOakMat: THREE.Material,
    brassMat: THREE.Material
  ): { spyglass: THREE.Object3D; lensAnchor: THREE.Object3D } {
    const group = new THREE.Group();
    group.position.set(0, MeridianShip.FORECASTLE_Y, -10.85);

    // Oak surveyor tripod
    for (let i = 0; i < 3; i++) {
      const ang = (i * Math.PI * 2) / 3 + Math.PI / 6;
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.032, 1.24, 8), trimOakMat);
      leg.position.set(Math.cos(ang) * 0.2, 0.58, Math.sin(ang) * 0.2);
      leg.rotation.z = -Math.cos(ang) * 0.24;
      leg.rotation.x = Math.sin(ang) * 0.24;
      leg.castShadow = true;
      group.add(leg);
    }

    const mount = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.09, 0.14, 12), brassMat);
    mount.position.y = 1.16;
    group.add(mount);

    // Brass telescope barrel aimed toward the ancient coastal city
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.044, 0.92, 14), brassMat);
    barrel.rotation.x = Math.PI * 0.5 - 0.05;
    barrel.rotation.z = -0.18;
    barrel.position.set(0.05, 1.28, -0.05);
    barrel.castShadow = true;
    group.add(barrel);

    const lensAnchor = new THREE.Object3D();
    // Place optical lens point cleanly clear of the brass barrel and bow railing
    lensAnchor.position.set(0.18, 1.65, -1.35);
    group.add(lensAnchor);

    this.root.add(group);
    this.createHighlightRing('spyglass', 0.72, new THREE.Vector3(0, MeridianShip.FORECASTLE_Y + 0.03, -10.85));
    return { spyglass: group, lensAnchor };
  }

  private buildShipBellAndLog(
    darkOakMat: THREE.Material,
    trimOakMat: THREE.Material,
    brassMat: THREE.Material,
    atlasPageTex: THREE.Texture
  ): THREE.Object3D {
    const group = new THREE.Group();
    group.position.set(-1.35, MeridianShip.MAIN_DECK_Y, -1.55);
    group.rotation.y = 0.5;

    // Belfry oak arch frame
    for (const sx of [-0.28, 0.28]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.09, 1.55, 0.09), darkOakMat);
      post.position.set(sx, 0.78, 0);
      post.castShadow = true;
      group.add(post);
    }
    const crossBeam = new THREE.Mesh(new THREE.BoxGeometry(0.74, 0.12, 0.14), trimOakMat);
    crossBeam.position.set(0, 1.55, 0);
    group.add(crossBeam);

    // Swinging bronze bell
    const bellPivot = new THREE.Group();
    bellPivot.position.set(0, 1.48, 0);
    const bellBody = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.21, 0.34, 16), brassMat);
    bellBody.position.y = -0.2;
    bellBody.castShadow = true;
    bellPivot.add(bellBody);
    this.bellPivot = bellPivot;
    group.add(bellPivot);

    // Small watch log lectern beside the bell
    const stand = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.86, 0.36), trimOakMat);
    stand.position.set(0, 0.43, 0.34);
    stand.castShadow = true;
    group.add(stand);

    const logBook = new THREE.Mesh(
      new THREE.BoxGeometry(0.36, 0.04, 0.26),
      new THREE.MeshStandardMaterial({ map: atlasPageTex, roughness: 0.85 })
    );
    logBook.position.set(0, 0.89, 0.34);
    logBook.rotation.x = 0.25;
    group.add(logBook);

    this.root.add(group);
    this.createHighlightRing('ship_bell', 0.76, new THREE.Vector3(-1.35, MeridianShip.MAIN_DECK_Y + 0.03, -1.55));
    return group;
  }

  private buildDeckProps(
    darkOakMat: THREE.Material,
    trimOakMat: THREE.Material,
    ironMat: THREE.Material,
    brassMat: THREE.Material,
    ropeMat: THREE.Material,
    crateMat: THREE.Material,
    sailMat: THREE.Material
  ): { supplyCrates: THREE.Object3D; anchorCapstan: THREE.Object3D } {
    // 1. Weathered oak barrels with instanced iron hoops clustered along bulwarks
    const barrelCoords: Array<[number, number, number]> = [
      [-2.75, MeridianShip.MAIN_DECK_Y, 2.55],
      [-2.62, MeridianShip.MAIN_DECK_Y, 3.25],
      [2.72, MeridianShip.MAIN_DECK_Y, -0.45],
      [2.52, MeridianShip.MAIN_DECK_Y, -1.15],
      [-2.42, MeridianShip.MAIN_DECK_Y, -4.75],
      [2.25, MeridianShip.MAIN_DECK_Y, -4.95],
    ];
    const barrelMatrices: THREE.Matrix4[] = [];
    const hoopMatrices: THREE.Matrix4[] = [];
    const qId = new THREE.Quaternion();
    const vOne = new THREE.Vector3(1, 1, 1);
    for (const [bx, by, bz] of barrelCoords) {
      barrelMatrices.push(new THREE.Matrix4().compose(new THREE.Vector3(bx, by + 0.41, bz), qId, vOne));
      hoopMatrices.push(
        new THREE.Matrix4().compose(new THREE.Vector3(bx, by + 0.18, bz), qId, vOne),
        new THREE.Matrix4().compose(new THREE.Vector3(bx, by + 0.64, bz), qId, vOne)
      );
    }
    this.addInstancedBatch(new THREE.CylinderGeometry(0.3, 0.27, 0.82, 12), trimOakMat, barrelMatrices, true, true);
    this.addInstancedBatch(new THREE.CylinderGeometry(0.306, 0.306, 0.045, 12), ironMat, hoopMatrices, false, false);

    // 2. Interactive Expedition Supply Crates & Tarpaulin Cargo Cluster on Starboard Main Deck
    const supplyCrates = new THREE.Group();
    supplyCrates.position.set(2.48, MeridianShip.MAIN_DECK_Y, 2.75);
    const crateSpecs: Array<[number, number, number, number, number]> = [
      [0.08, 0, -0.34, 0.86, 0.14],
      [0.06, 0, 0.56, 0.74, -0.22],
      [-0.04, 0.78, -0.05, 0.56, 0.42],
    ];
    for (const [cx, cy, cz, size, rot] of crateSpecs) {
      const crate = new THREE.Mesh(new THREE.BoxGeometry(size, size, size), crateMat);
      crate.position.set(cx, cy + size * 0.5, cz);
      crate.rotation.y = rot;
      crate.castShadow = true;
      crate.receiveShadow = true;
      supplyCrates.add(crate);
    }
    // Folded spare expedition canvas tarpaulin & brass-sealed manifest chest atop crate
    const tarp = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.1, 0.48), sailMat);
    tarp.position.set(0.06, 0.79, 0.56);
    tarp.rotation.y = -0.15;
    tarp.castShadow = true;
    const brassTag = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.015, 0.1), brassMat);
    brassTag.position.set(-0.04, 1.35, -0.05);
    brassTag.rotation.y = 0.42;
    supplyCrates.add(tarp, brassTag);
    this.root.add(supplyCrates);
    this.createHighlightRing('supply_crates', 0.96, new THREE.Vector3(2.48, MeridianShip.MAIN_DECK_Y + 0.03, 2.75));

    // 3. Copper & Oak Ship's Bilge Pump beside the Mainmast
    const pumpGroup = new THREE.Group();
    pumpGroup.position.set(1.15, MeridianShip.MAIN_DECK_Y, -2.35);
    pumpGroup.rotation.y = -0.4;
    const pumpBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.15, 1.05, 10), darkOakMat);
    pumpBarrel.position.y = 0.52;
    pumpBarrel.castShadow = true;
    const pumpCollar = new THREE.Mesh(new THREE.CylinderGeometry(0.135, 0.135, 0.12, 10), brassMat);
    pumpCollar.position.y = 0.92;
    const pumpSpout = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.045, 0.32, 8), brassMat);
    pumpSpout.rotation.z = Math.PI * 0.42;
    pumpSpout.position.set(0.18, 0.74, 0);
    const pumpLever = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.85, 8), ironMat);
    pumpLever.rotation.z = -1.1;
    pumpLever.position.set(-0.18, 1.08, 0);
    pumpGroup.add(pumpBarrel, pumpCollar, pumpSpout, pumpLever);
    this.root.add(pumpGroup);

    // 4. Stowed spare wooden spar along port scuppers + heavy timber deck cleats/bollards
    const spareSpar = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.1, 4.4, 8), darkOakMat);
    spareSpar.rotation.x = Math.PI * 0.5;
    spareSpar.position.set(-2.95, MeridianShip.MAIN_DECK_Y + 0.12, -1.6);
    spareSpar.castShadow = true;
    this.root.add(spareSpar);

    const cleatCoords: Array<[number, number, number]> = [
      [-2.85, MeridianShip.MAIN_DECK_Y, 0.4],
      [2.85, MeridianShip.MAIN_DECK_Y, 0.4],
      [-2.15, MeridianShip.FORECASTLE_Y, -9.1],
      [2.15, MeridianShip.FORECASTLE_Y, -9.1],
      [-2.55, MeridianShip.QUARTERDECK_Y, 8.3],
      [2.55, MeridianShip.QUARTERDECK_Y, 8.3],
    ];
    for (const [cx, cy, cz] of cleatCoords) {
      const cleatBase = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.18, 0.34), ironMat);
      cleatBase.position.set(cx, cy + 0.09, cz);
      const cleatTop = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.07, 0.54), ironMat);
      cleatTop.position.set(cx, cy + 0.2, cz);
      this.root.add(cleatBase, cleatTop);
    }

    // 5. Instanced coiled mooring ropes on deck (3 concentric rings per coil in 1 draw call!)
    const ropeCoils: Array<[number, number, number]> = [
      [-1.9, MeridianShip.MAIN_DECK_Y, -3.5],
      [1.85, MeridianShip.MAIN_DECK_Y, -5.1],
      [-1.35, MeridianShip.FORECASTLE_Y, -8.8],
      [1.55, MeridianShip.QUARTERDECK_Y, 7.6],
    ];
    const coilMatrices: THREE.Matrix4[] = [];
    const qFlat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI * 0.5);
    for (const [rx, ry, rz] of ropeCoils) {
      for (let ring = 0; ring < 3; ring++) {
        const s = 1 - ring * 0.22;
        coilMatrices.push(
          new THREE.Matrix4().compose(new THREE.Vector3(rx, ry + 0.042 + ring * 0.032, rz), qFlat, new THREE.Vector3(s, s, 1))
        );
      }
    }
    this.addInstancedBatch(new THREE.TorusGeometry(0.24, 0.042, 7, 16), ropeMat, coilMatrices, false, true);

    // 6. Interactive Wooden & Iron Anchor Capstan + Forged Linked Iron Anchor Chain + Admiralty Anchor!
    const anchorCapstan = new THREE.Group();
    anchorCapstan.position.set(0, MeridianShip.FORECASTLE_Y, -9.55);

    const capstanDrumGroup = new THREE.Group();
    const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.36, 0.88, 12), trimOakMat);
    drum.position.y = 0.44;
    drum.castShadow = true;
    const ironRing = new THREE.Mesh(new THREE.CylinderGeometry(0.37, 0.39, 0.1, 12), ironMat);
    ironRing.position.y = 0.06;
    const head = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.36, 0.22, 12), darkOakMat);
    head.position.y = 0.92;
    const brassCap = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.28, 0.06, 12), brassMat);
    brassCap.position.y = 1.05;
    capstanDrumGroup.add(drum, ironRing, head, brassCap);
    for (let i = 0; i < 4; i++) {
      const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 1.38, 6), trimOakMat);
      bar.rotation.z = Math.PI * 0.5;
      bar.rotation.y = (i * Math.PI) / 4;
      bar.position.y = 0.92;
      capstanDrumGroup.add(bar);
    }
    this.capstanDrumGroup = capstanDrumGroup;
    anchorCapstan.add(capstanDrumGroup);
    this.root.add(anchorCapstan);
    this.createHighlightRing('anchor_capstan', 0.78, new THREE.Vector3(0, MeridianShip.FORECASTLE_Y + 0.03, -9.55));

    // Instanced forged iron anchor chain running from capstan across forecastle through starboard hawsepipe!
    const chainPts = [
      new THREE.Vector3(0.35, MeridianShip.FORECASTLE_Y + 0.16, -9.55),
      new THREE.Vector3(0.85, MeridianShip.FORECASTLE_Y + 0.05, -9.95),
      new THREE.Vector3(1.22, MeridianShip.FORECASTLE_Y + 0.05, -10.55),
      new THREE.Vector3(1.48, MeridianShip.FORECASTLE_Y + 0.32, -10.85),
      new THREE.Vector3(1.62, MeridianShip.FORECASTLE_Y - 0.15, -10.95),
      new THREE.Vector3(1.68, MeridianShip.FORECASTLE_Y - 1.35, -10.95),
    ];
    const chainCurve = new THREE.CatmullRomCurve3(chainPts);
    const chainSamples = 46;
    const chainMatrices: THREE.Matrix4[] = [];
    const tmpTan = new THREE.Vector3();
    const qBase = new THREE.Quaternion();
    const qTwist = new THREE.Quaternion();
    for (let i = 0; i < chainSamples; i++) {
      const u = i / (chainSamples - 1);
      const pt = chainCurve.getPoint(u);
      chainCurve.getTangent(u, tmpTan);
      qBase.setFromUnitVectors(new THREE.Vector3(0, 1, 0), tmpTan);
      qTwist.setFromAxisAngle(new THREE.Vector3(0, 1, 0), (i % 2) * (Math.PI * 0.5));
      qBase.multiply(qTwist);
      chainMatrices.push(new THREE.Matrix4().compose(pt, qBase.clone(), new THREE.Vector3(1, 1.35, 1)));
    }
    this.addInstancedBatch(new THREE.TorusGeometry(0.055, 0.018, 6, 10), ironMat, chainMatrices, true, false);

    // Forged Admiralty Anchor hung over the starboard bow cathead!
    const cathead = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.18, 0.22), darkOakMat);
    cathead.position.set(1.42, MeridianShip.FORECASTLE_Y + 0.72, -10.65);
    cathead.rotation.y = 0.35;
    cathead.castShadow = true;
    this.root.add(cathead);

    const anchorGroup = new THREE.Group();
    anchorGroup.position.set(1.76, MeridianShip.FORECASTLE_Y - 0.2, -10.75);
    anchorGroup.rotation.y = 0.35;
    const shank = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.055, 1.65, 8), ironMat);
    const stock = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 1.15), darkOakMat);
    stock.position.y = 0.65;
    const anchorRing = new THREE.Mesh(new THREE.TorusGeometry(0.13, 0.025, 8, 16), ironMat);
    anchorRing.position.y = 0.92;
    const crown = new THREE.Mesh(new THREE.TorusGeometry(0.46, 0.042, 8, 18, Math.PI), ironMat);
    crown.rotation.z = Math.PI;
    crown.position.y = -0.35;
    for (const sx of [-1, 1]) {
      const fluke = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.28, 4), ironMat);
      fluke.position.set(sx * 0.46, -0.28, 0);
      fluke.rotation.z = -sx * 0.35;
      anchorGroup.add(fluke);
    }
    anchorGroup.add(shank, stock, anchorRing, crown);
    this.root.add(anchorGroup);

    return { supplyCrates, anchorCapstan };
  }

  private buildLanterns(brassMat: THREE.Material, ironMat: THREE.Material): void {
    const lanternSpecs: Array<{ pos: [number, number, number]; hasLight: boolean; scale?: number; bracketDir?: number }> = [
      { pos: [-1.45, MeridianShip.MAIN_DECK_Y + 1.15, 6.22], hasLight: true, bracketDir: 1 }, // Cabin port lantern
      { pos: [1.45, MeridianShip.MAIN_DECK_Y + 1.15, 6.22], hasLight: false, bracketDir: 1 }, // Cabin starboard lantern
      { pos: [0.35, MeridianShip.MAIN_DECK_Y + 2.55, -2.2], hasLight: true }, // Mainmast deck lantern
      { pos: [-2.15, MeridianShip.QUARTERDECK_Y + 1.4, 9.95], hasLight: false, scale: 1.2, bracketDir: -1 }, // Stern port
      { pos: [0, MeridianShip.QUARTERDECK_Y + 1.55, 10.1], hasLight: true, scale: 1.35, bracketDir: -1 }, // Grand stern lantern
      { pos: [2.15, MeridianShip.QUARTERDECK_Y + 1.4, 9.95], hasLight: false, scale: 1.2, bracketDir: -1 }, // Stern starboard
      { pos: [1.35, MeridianShip.FORECASTLE_Y + 1.25, -9.2], hasLight: false }, // Forecastle bow lantern
    ];

    const sharedGlassMat = new THREE.MeshStandardMaterial({
      color: '#ffe0a3',
      emissive: '#ff9c38',
      emissiveIntensity: 2.3,
      roughness: 0.2,
    });

    for (const spec of lanternSpecs) {
      const s = spec.scale ?? 1;

      // Wrought-iron hanging wall bracket / post supporting each lantern realistically
      if (spec.bracketDir) {
        const bracket = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.04, 0.34 * s), ironMat);
        bracket.position.set(spec.pos[0], spec.pos[1] + 0.16 * s, spec.pos[2] + spec.bracketDir * 0.16 * s);
        this.root.add(bracket);
      }

      const pivot = new THREE.Group();
      pivot.position.set(spec.pos[0], spec.pos[1], spec.pos[2]);

      const cap = new THREE.Mesh(new THREE.ConeGeometry(0.16 * s, 0.16 * s, 6), brassMat);
      cap.position.y = 0.08 * s;

      const glass = new THREE.Mesh(new THREE.CylinderGeometry(0.11 * s, 0.09 * s, 0.24 * s, 6), sharedGlassMat);
      glass.position.y = -0.1 * s;
      this.lanternMeshes.push(glass);

      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.11 * s, 0.06 * s, 0.08 * s, 6), brassMat);
      base.position.y = -0.25 * s;

      pivot.add(cap, glass, base);

      if (spec.hasLight) {
        const light = new THREE.PointLight('#ffaa52', this.baseLanternIntensity, 14, 1.7);
        light.position.y = -0.12 * s;
        pivot.add(light);
        this.lanterns.push(light);
      }

      this.lanternPivots.push(pivot);
      this.root.add(pivot);
    }
  }
}
