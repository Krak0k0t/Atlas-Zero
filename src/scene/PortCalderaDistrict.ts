import * as THREE from 'three';
import type { ResourceManager } from '../core/ResourceManager';
import type { ProceduralTexturePack } from './ProceduralTextures';

export interface WalkableZone {
  id: string;
  label: string;
  cx: number;
  cz: number;
  halfW: number;
  halfD: number;
  rotY: number;
  /** Surface Y at local z = -halfD (or flat height when slopeAxis is omitted) */
  yStart: number;
  /** Surface Y at local z = +halfD (or local x = +halfW if slopeAxis === 'x') */
  yEnd: number;
  slopeAxis?: 'z' | 'x';
  surface: 'stone' | 'wood';
}

export interface SolidObb {
  cx: number;
  cz: number;
  halfW: number;
  halfD: number;
  rotY: number;
}

export interface DynamicCircleObstacle {
  x: number;
  z: number;
  radius: number;
}

export interface LandSampleResult {
  x: number;
  z: number;
  height: number;
  surface: 'stone' | 'wood';
  zoneLabel: string;
}

export interface PortDistrictAnchors {
  pierGangwayPoint: THREE.Object3D;
  oldRegistryLedger: THREE.Object3D;
  archiveWindow: THREE.Object3D;
  harborNoticeboard: THREE.Object3D;
  warehouseManifest: THREE.Object3D;
}

function worldToLocalXZ(
  wx: number,
  wz: number,
  cx: number,
  cz: number,
  rotY: number
): { lx: number; lz: number } {
  const dx = wx - cx;
  const dz = wz - cz;
  const c = Math.cos(rotY);
  const s = Math.sin(rotY);
  return {
    lx: dx * c - dz * s,
    lz: dx * s + dz * c,
  };
}

function localToWorldXZ(
  lx: number,
  lz: number,
  cx: number,
  cz: number,
  rotY: number
): { x: number; z: number } {
  const c = Math.cos(rotY);
  const s = Math.sin(rotY);
  return {
    x: cx + lx * c + lz * s,
    z: cz - lx * s + lz * c,
  };
}

function sampleZoneHeight(zone: WalkableZone, lx: number, lz: number): number {
  if (!zone.slopeAxis) return zone.yStart;
  if (zone.slopeAxis === 'z') {
    const t = THREE.MathUtils.clamp((lz + zone.halfD) / Math.max(0.001, zone.halfD * 2), 0, 1);
    return THREE.MathUtils.lerp(zone.yStart, zone.yEnd, t);
  }
  const t = THREE.MathUtils.clamp((lx + zone.halfW) / Math.max(0.001, zone.halfW * 2), 0, 1);
  return THREE.MathUtils.lerp(zone.yStart, zone.yEnd, t);
}

/**
 * Task 6 — Playable Port Caldera Waterfront District.
 * Extends the existing HistoricPortCaldera architecture without rebuilding the city:
 * - Hinged disembarkation gangplank connecting berthed Meridian to the Main Expedition Berth
 * - Connected walkable zones: Main Berth, Harbor Square, Fisherman's Corner, Port Archive
 *   (with enterable reading vestibule & exterior document issue window), Warehouse Loading Bay,
 *   and Timber Cargo Piers 1 & 2 with staircases
 * - Instanced props & exact sliding collision / ground-height solver.
 */
export class PortCalderaDistrict {
  public readonly root: THREE.Group;
  public readonly anchors: PortDistrictAnchors;
  public readonly cameraColliders: THREE.Object3D[] = [];

  private readonly gangwayGroup: THREE.Group;
  private readonly walkableZones: WalkableZone[] = [];
  private readonly solidObbs: SolidObb[] = [];
  private readonly highlightMeshes = new Map<string, THREE.Mesh>();
  private readonly tmpVec = new THREE.Vector3();

  /** Exact world-space landing point on the Main Expedition Berth oak promenade */
  public static readonly PIER_SPAWN_POS = new THREE.Vector3(21.65, 3.42, -257.95);
  public static readonly PIER_SPAWN_YAW = -0.34;

  /** Ship-local boarding/disembarkation spot on Meridian's starboard waist */
  public static readonly SHIP_GANGWAY_LOCAL = new THREE.Vector3(2.35, 2.02, 1.5);

  constructor(resources: ResourceManager, textures: ProceduralTexturePack) {
    this.root = new THREE.Group();
    this.root.name = 'PortCalderaPlayableDistrict';

    const stoneMat = resources.registerMaterial(
      'caldera_dist_stone',
      new THREE.MeshStandardMaterial({
        map: textures.ancientStone.map,
        bumpMap: textures.ancientStone.bumpMap,
        bumpScale: 0.14,
        color: '#d8ccb7',
        roughness: 0.86,
        metalness: 0.04,
      })
    );
    const wornStoneMat = resources.registerMaterial(
      'caldera_dist_worn_stone',
      new THREE.MeshStandardMaterial({
        map: textures.ancientStone.map,
        bumpMap: textures.ancientStone.bumpMap,
        bumpScale: 0.16,
        color: '#bfb39e',
        roughness: 0.9,
        metalness: 0.03,
      })
    );
    const oakMat = resources.registerMaterial(
      'caldera_dist_oak',
      new THREE.MeshStandardMaterial({
        map: textures.darkOak.map,
        bumpMap: textures.darkOak.bumpMap,
        bumpScale: 0.05,
        color: '#6e4e34',
        roughness: 0.84,
        metalness: 0.04,
      })
    );
    const plankMat = resources.registerMaterial(
      'caldera_dist_plank',
      new THREE.MeshStandardMaterial({
        map: textures.deckPlanks.map,
        bumpMap: textures.deckPlanks.bumpMap,
        bumpScale: 0.04,
        color: '#b49268',
        roughness: 0.85,
        metalness: 0.03,
      })
    );
    const crateMat = resources.registerMaterial(
      'caldera_dist_crate',
      new THREE.MeshStandardMaterial({
        map: textures.crateWood.map,
        color: '#916e47',
        roughness: 0.88,
      })
    );
    const roofTileMat = resources.registerMaterial(
      'caldera_dist_terracotta',
      new THREE.MeshStandardMaterial({
        color: '#884833',
        roughness: 0.82,
        metalness: 0.05,
      })
    );
    const slateRoofMat = resources.registerMaterial(
      'caldera_dist_slate',
      new THREE.MeshStandardMaterial({
        color: '#3f4b54',
        roughness: 0.78,
        metalness: 0.12,
      })
    );
    const awningMat = resources.registerMaterial(
      'caldera_dist_awning',
      new THREE.MeshStandardMaterial({
        map: textures.sailCloth.map,
        color: '#a34430',
        roughness: 0.9,
        side: THREE.DoubleSide,
      })
    );
    const creamClothMat = resources.registerMaterial(
      'caldera_dist_cream_cloth',
      new THREE.MeshStandardMaterial({
        map: textures.sailCloth.map,
        color: '#dfd2b8',
        roughness: 0.9,
        side: THREE.DoubleSide,
      })
    );
    const ropeMat = resources.registerMaterial(
      'caldera_dist_rope',
      new THREE.MeshStandardMaterial({
        map: textures.rope.map,
        color: '#baa37a',
        roughness: 0.94,
      })
    );
    const brassMat = resources.registerMaterial(
      'caldera_dist_brass',
      new THREE.MeshStandardMaterial({
        map: textures.brass,
        color: '#cca355',
        roughness: 0.34,
        metalness: 0.82,
      })
    );
    const ironMat = resources.registerMaterial(
      'caldera_dist_iron',
      new THREE.MeshStandardMaterial({
        color: '#2c3138',
        roughness: 0.5,
        metalness: 0.78,
      })
    );
    const lampGlowMat = resources.registerMaterial(
      'caldera_dist_lamp_glow',
      new THREE.MeshStandardMaterial({
        color: '#ffe3a8',
        emissive: '#ff9c38',
        emissiveIntensity: 2.3,
        roughness: 0.22,
      })
    );
    const ledgerMat = resources.registerMaterial(
      'caldera_dist_ledger',
      new THREE.MeshStandardMaterial({
        color: '#5b281d',
        roughness: 0.74,
        metalness: 0.1,
      })
    );
    const parchmentMat = resources.registerMaterial(
      'caldera_dist_parchment',
      new THREE.MeshStandardMaterial({
        color: '#eadbb7',
        emissive: '#382914',
        emissiveIntensity: 0.35,
        roughness: 0.88,
      })
    );

    // 1. Register exact walkable pads & ramps matching existing + extended Port Caldera geometry
    this.registerWalkableNetwork();

    // 2. Build hinged disembarkation gangplank connecting Meridian (berthed) <-> Main Expedition Berth
    this.gangwayGroup = this.buildDisembarkationGangway(plankMat, oakMat, ropeMat, brassMat);
    this.gangwayGroup.visible = false;
    this.root.add(this.gangwayGroup);

    // 3. Build stone connector stairs, Harbor Square esplanade & Fisherman's Corner deck
    this.buildHarborSquareAndConnectors(stoneMat, wornStoneMat, plankMat, oakMat, ironMat, ropeMat, brassMat, lampGlowMat);

    // 4. Build Harbor Clerk Shelter Booth on Main Berth + Market Stall + Fountain + Handcart
    const noticeAnchor = this.buildPlazaLifeProps(
      stoneMat,
      oakMat,
      plankMat,
      crateMat,
      awningMat,
      creamClothMat,
      slateRoofMat,
      brassMat,
      ironMat,
      ropeMat,
      lampGlowMat,
      parchmentMat
    );

    // 5. Build Fisherman's Corner shed, hanging nets, baskets & dory
    this.buildFishermansCorner(oakMat, plankMat, slateRoofMat, ropeMat, crateMat, lampGlowMat);

    // 6. Build enterable Port Archive & Registry House (quest "Чужая запись")
    const { ledgerAnchor, windowAnchor } = this.buildPortArchiveBuilding(
      stoneMat,
      wornStoneMat,
      oakMat,
      plankMat,
      roofTileMat,
      brassMat,
      ironMat,
      lampGlowMat,
      ledgerMat,
      parchmentMat
    );

    // 7. Build enterable Warehouse Loading Bay & wooden staircases down to Timber Cargo Piers 1 & 2
    const warehouseManifestAnchor = this.buildWarehouseAndPierStairs(
      stoneMat,
      oakMat,
      plankMat,
      crateMat,
      roofTileMat,
      ironMat,
      brassMat,
      lampGlowMat,
      parchmentMat
    );

    // 8. Instanced crates, barrels & perimeter bollards for grounded eye-level storytelling
    this.buildInstancedPortProps(oakMat, crateMat, ironMat);

    // Anchor on the pier right beside the boarding archway for returning to Meridian
    const pierGangwayPoint = new THREE.Object3D();
    pierGangwayPoint.position.set(21.15, 3.42, -257.8);
    this.root.add(pierGangwayPoint);

    this.anchors = {
      pierGangwayPoint,
      oldRegistryLedger: ledgerAnchor,
      archiveWindow: windowAnchor,
      harborNoticeboard: noticeAnchor,
      warehouseManifest: warehouseManifestAnchor,
    };
  }

  public setGangwayDeployed(deployed: boolean): void {
    this.gangwayGroup.visible = deployed;
  }

  public setHighlight(key: string, active: boolean): void {
    const mesh = this.highlightMeshes.get(key);
    if (!mesh) return;
    const mat = mesh.material;
    if (mat instanceof THREE.MeshStandardMaterial) {
      mat.emissive.set(active ? '#d49a3a' : '#382914');
      mat.emissiveIntensity = active ? 0.95 : 0.3;
    }
  }

  /**
   * Returns smooth world-space traversal waypoints for disembarking Meridian -> Pier or Pier -> Meridian.
   */
  public getGangwayTraversalPoints(shipRoot: THREE.Object3D, toLand: boolean): THREE.Vector3[] {
    const deckSpot = PortCalderaDistrict.SHIP_GANGWAY_LOCAL.clone();
    shipRoot.localToWorld(deckSpot);

    const railSpot = new THREE.Vector3(3.45, 2.08, 1.5);
    shipRoot.localToWorld(railSpot);

    const landingSpot = new THREE.Vector3(19.35, 2.22, -258.42);
    const archSpot = new THREE.Vector3(21.65, 3.42, -257.95);

    return toLand
      ? [deckSpot, railSpot, landingSpot, archSpot]
      : [archSpot, landingSpot, railSpot, deckSpot];
  }

  private registerWalkableNetwork(): void {
    // 1. Main Expedition Arrival Pier (y = 3.34 avg with oak promenade)
    this.walkableZones.push({
      id: 'arrival_pier',
      label: 'Главный причал экспедиции',
      cx: 24.9,
      cz: -258.4,
      halfW: 4.55,
      halfD: 13.6,
      rotY: -0.34,
      yStart: 3.36,
      yEnd: 3.36,
      surface: 'wood',
    });

    // 2. Smooth stone stair ramp connecting arrivalPier north end (y=3.36) -> Harbor Square (y=3.90)
    // Local z=-13.4 is north end of pier, extending north along pier heading (-0.34)
    const rampCenter = localToWorldXZ(-0.3, -15.2, 24.9, -258.4, -0.34);
    this.walkableZones.push({
      id: 'pier_to_square_stairs',
      label: 'Подъём на Портовую площадь',
      cx: rampCenter.x,
      cz: rampCenter.z,
      halfW: 3.8,
      halfD: 2.35,
      rotY: -0.34,
      yStart: 3.92, // north (-halfD) matches Harbor Square
      yEnd: 3.36,   // south (+halfD) matches Arrival Pier
      slopeAxis: 'z',
      surface: 'stone',
    });

    // 3. Harbor Square Esplanade (west extension of mainQuay, cleanly meeting Fisherman's steps at x~22.5!)
    this.walkableZones.push({
      id: 'harbor_square',
      label: 'Портовая площадь Кальдеры',
      cx: 32.8,
      cz: -277.0,
      halfW: 10.3,
      halfD: 5.9,
      rotY: 0.24,
      yStart: 3.92,
      yEnd: 3.92,
      surface: 'stone',
    });

    // 4. Steps from Harbor Square (y=3.92) down west to Fisherman's Corner (y=3.36)
    this.walkableZones.push({
      id: 'fisherman_steps',
      label: 'Спуск к Рыбацкому углу',
      cx: 21.8,
      cz: -280.4,
      halfW: 1.5,
      halfD: 2.6,
      rotY: 0.2,
      yStart: 3.36, // west (-halfW)
      yEnd: 3.92,   // east (+halfW)
      slopeAxis: 'x',
      surface: 'stone',
    });

    // 5. Fisherman's Corner (clear of Meridian's bowsprit tip by >2.2m!)
    this.walkableZones.push({
      id: 'fishermans_corner',
      label: 'Рыбацкий угол Кальдеры',
      cx: 18.2,
      cz: -281.8,
      halfW: 4.1,
      halfD: 3.35,
      rotY: 0.18,
      yStart: 3.36,
      yEnd: 3.36,
      surface: 'wood',
    });

    // 6. Port Archive open vaulted vestibule (enterable interior!)
    this.walkableZones.push({
      id: 'port_archive_vestibule',
      label: 'Портовый архив · Читальный зал',
      cx: 28.9,
      cz: -283.2,
      halfW: 2.35,
      halfD: 2.55,
      rotY: 0.24,
      yStart: 3.98,
      yEnd: 3.98,
      surface: 'wood',
    });

    // 7. Main Commercial Quay Waterfront Promenade (spanning Warehouses & Timber Piers)
    this.walkableZones.push({
      id: 'main_quay',
      label: 'Торговая набережная Кальдеры',
      cx: 54.0,
      cz: -282.6,
      halfW: 24.5,
      halfD: 6.2,
      rotY: 0.24,
      yStart: 3.92,
      yEnd: 3.92,
      surface: 'stone',
    });

    // 8. Enterable Warehouse Loading Bay interior alcove
    this.walkableZones.push({
      id: 'warehouse_bay_interior',
      label: 'Торговый склад №1',
      cx: 41.2,
      cz: -285.8,
      halfW: 2.25,
      halfD: 2.5,
      rotY: 0.24,
      yStart: 3.96,
      yEnd: 3.96,
      surface: 'wood',
    });

    // 9. Wooden staircase down from Main Quay (y=3.92) -> Timber Cargo Pier 1 (y=2.72)
    this.walkableZones.push({
      id: 'pier1_stairs',
      label: 'Сход на Первый грузовой пирс',
      cx: 42.6,
      cz: -274.2,
      halfW: 2.2,
      halfD: 2.1,
      rotY: 0.22,
      yStart: 3.92, // north (-halfD)
      yEnd: 2.72,   // south (+halfD)
      slopeAxis: 'z',
      surface: 'wood',
    });

    // 10. Timber Cargo Pier 1 (right beside trade_carrack & coastal_brigantine!)
    this.walkableZones.push({
      id: 'timber_pier_1',
      label: 'Первый грузовой пирс',
      cx: 44.5,
      cz: -265.5,
      halfW: 2.25,
      halfD: 8.6,
      rotY: 0.22,
      yStart: 2.72,
      yEnd: 2.72,
      surface: 'wood',
    });

    // 11. Wooden staircase down from Main Quay (y=3.92) -> Timber Cargo Pier 2 (y=2.72)
    this.walkableZones.push({
      id: 'pier2_stairs',
      label: 'Сход на Второй грузовой пирс',
      cx: 57.6,
      cz: -279.8,
      halfW: 2.2,
      halfD: 2.2,
      rotY: 0.3,
      yStart: 3.92,
      yEnd: 2.72,
      slopeAxis: 'z',
      surface: 'wood',
    });

    // 12. Timber Cargo Pier 2 (right beside coastal_brigantine & lateen_felucca!)
    this.walkableZones.push({
      id: 'timber_pier_2',
      label: 'Второй грузовой пирс',
      cx: 60.5,
      cz: -270.5,
      halfW: 2.25,
      halfD: 9.5,
      rotY: 0.3,
      yStart: 2.72,
      yEnd: 2.72,
      surface: 'wood',
    });
  }

  private buildDisembarkationGangway(
    plankMat: THREE.Material,
    oakMat: THREE.Material,
    ropeMat: THREE.Material,
    brassMat: THREE.Material
  ): THREE.Group {
    const g = new THREE.Group();
    g.name = 'MeridianDisembarkGangway';

    // Exact world coordinates bridging berthed Meridian waist (16.66, 2.02, -257.77) -> pier landing (19.30, 2.08, -258.47)
    const pA = new THREE.Vector3(16.45, 2.05, -257.72);
    const pB = new THREE.Vector3(19.35, 2.12, -258.48);
    const mid = pA.clone().add(pB).multiplyScalar(0.5);
    const len = pA.distanceTo(pB) + 0.45;
    const yaw = Math.atan2(pB.x - pA.x, pB.z - pA.z);

    const bridge = new THREE.Group();
    bridge.position.copy(mid);
    bridge.rotation.y = yaw;

    // Main oak gangplank deck + side stringers
    const deck = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.14, len), plankMat);
    deck.castShadow = true;
    deck.receiveShadow = true;
    bridge.add(deck);

    for (const sx of [-0.72, 0.72]) {
      const beam = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.2, len + 0.08), oakMat);
      beam.position.set(sx, 0.04, 0);
      bridge.add(beam);

      // Vertical rope-rail stanchions + stretched hemp rope handrail
      for (const sz of [-len * 0.42, 0, len * 0.42]) {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.045, 1.02, 6), oakMat);
        post.position.set(sx, 0.56, sz);
        const cap = new THREE.Mesh(new THREE.SphereGeometry(0.055, 6, 6), brassMat);
        cap.position.set(sx, 1.08, sz);
        bridge.add(post, cap);
      }
      const ropeRail = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, len * 0.88, 6), ropeMat);
      ropeRail.rotation.x = Math.PI * 0.5;
      ropeRail.position.set(sx, 0.98, 0);
      bridge.add(ropeRail);
    }

    // Transverse non-slip oak foot cleats
    const cleatCount = 7;
    const cleatInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1.32, 0.045, 0.09), oakMat, cleatCount);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < cleatCount; i++) {
      dummy.position.set(0, 0.085, -len * 0.4 + (i / (cleatCount - 1)) * len * 0.8);
      dummy.rotation.set(0, 0, 0);
      dummy.updateMatrix();
      cleatInst.setMatrixAt(i, dummy.matrix);
    }
    cleatInst.instanceMatrix.needsUpdate = true;
    bridge.add(cleatInst);

    // Additional broad timber ramp connecting pier landing stage (y=2.12) straight up to the boarding archway (y=3.42)
    const upperStart = new THREE.Vector3(19.35, 2.12, -258.48);
    const upperEnd = new THREE.Vector3(21.45, 3.38, -257.88);
    const uMid = upperStart.clone().add(upperEnd).multiplyScalar(0.5);
    const uLen = upperStart.distanceTo(upperEnd);
    const uYaw = Math.atan2(upperEnd.x - upperStart.x, upperEnd.z - upperStart.z);
    const uPitch = -Math.asin((upperEnd.y - upperStart.y) / uLen);

    const innerRamp = new THREE.Group();
    innerRamp.position.copy(uMid);
    innerRamp.rotation.order = 'YXZ';
    innerRamp.rotation.y = uYaw;
    innerRamp.rotation.x = uPitch;
    const rampDeck = new THREE.Mesh(new THREE.BoxGeometry(1.45, 0.14, uLen + 0.2), plankMat);
    rampDeck.receiveShadow = true;
    innerRamp.add(rampDeck);

    g.add(bridge, innerRamp);
    return g;
  }

  private buildHarborSquareAndConnectors(
    stoneMat: THREE.Material,
    wornStoneMat: THREE.Material,
    plankMat: THREE.Material,
    oakMat: THREE.Material,
    ironMat: THREE.Material,
    ropeMat: THREE.Material,
    brassMat: THREE.Material,
    lampGlowMat: THREE.Material
  ): void {
    // 1. Extended Harbor Square stone foundation unifying arrivalPier & mainQuay seamlessly
    const plaza = new THREE.Mesh(new THREE.BoxGeometry(21.2, 5.24, 12.6), stoneMat);
    plaza.position.set(32.8, 1.3, -277.0);
    plaza.rotation.y = 0.24;
    plaza.receiveShadow = true;
    this.root.add(plaza);

    // Dressed stone paving border strips on the Harbor Square
    const curb = new THREE.Mesh(new THREE.BoxGeometry(22.6, 0.08, 1.1), wornStoneMat);
    curb.position.set(32.5, 3.93, -271.5);
    curb.rotation.y = 0.24;
    curb.receiveShadow = true;
    this.root.add(curb);

    // 2. Wide stone staircase bridging Arrival Pier (y=3.36) -> Harbor Square (y=3.92)
    const stairGroup = new THREE.Group();
    const rampPos = localToWorldXZ(-0.3, -15.2, 24.9, -258.4, -0.34);
    stairGroup.position.set(rampPos.x, 0, rampPos.z);
    stairGroup.rotation.y = -0.34;
    const basePlinth = new THREE.Mesh(new THREE.BoxGeometry(8.2, 3.6, 4.6), stoneMat);
    basePlinth.position.set(0, 1.65, 0);
    stairGroup.add(basePlinth);
    const stepCount = 4;
    for (let i = 0; i < stepCount; i++) {
      const t = (i + 1) / stepCount;
      const step = new THREE.Mesh(new THREE.BoxGeometry(7.8, 0.16, 1.05), wornStoneMat);
      step.position.set(0, 3.34 + t * 0.54, 1.6 - i * 0.92);
      step.receiveShadow = true;
      stairGroup.add(step);
    }
    // Flanking stone parapet cheeks & lantern posts at top of pier steps
    for (const sx of [-4.05, 4.05]) {
      const cheek = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.85, 4.2), wornStoneMat);
      cheek.position.set(sx, 3.85, 0);
      stairGroup.add(cheek);
    }
    this.root.add(stairGroup);

    // 3. Fisherman's Corner foundation deck + 3 wide stone steps descending from Harbor Square
    const fishDeck = new THREE.Mesh(new THREE.BoxGeometry(8.8, 4.5, 7.2), wornStoneMat);
    fishDeck.position.set(18.2, 1.05, -281.8);
    fishDeck.rotation.y = 0.18;
    fishDeck.receiveShadow = true;
    const fishPlanks = new THREE.Mesh(new THREE.BoxGeometry(8.2, 0.12, 6.6), plankMat);
    fishPlanks.position.set(18.2, 3.32, -281.8);
    fishPlanks.rotation.y = 0.18;
    fishPlanks.receiveShadow = true;
    this.root.add(fishDeck, fishPlanks);

    const fishStair = new THREE.Group();
    fishStair.position.set(21.8, 0, -280.4);
    fishStair.rotation.y = 0.2;
    for (let s = 0; s < 3; s++) {
      const st = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.2, 5.0), stoneMat);
      st.position.set(-0.9 + s * 0.9, 3.44 + s * 0.18, 0);
      st.receiveShadow = true;
      fishStair.add(st);
    }
    this.root.add(fishStair);

    // 4. Historic iron & oak waterfront streetlamps lighting Harbor Square & Quay at eye level
    const lampSpots: Array<[number, number, number]> = [
      [25.6, 3.92, -274.2],
      [36.4, 3.92, -275.4],
      [48.2, 3.92, -278.2],
      [62.5, 3.92, -281.5],
      [21.0, 3.36, -278.9],
    ];
    for (const [lx, ly, lz] of lampSpots) {
      const post = new THREE.Group();
      post.position.set(lx, ly, lz);
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.24, 0.5, 8), ironMat);
      base.position.y = 0.25;
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.09, 3.1, 8), ironMat);
      shaft.position.y = 1.95;
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.06, 0.06), ironMat);
      arm.position.set(0.22, 3.4, 0);
      const globe = new THREE.Mesh(new THREE.SphereGeometry(0.2, 8, 8), lampGlowMat);
      globe.position.set(0.46, 3.22, 0);
      const cap = new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.2, 6), brassMat);
      cap.position.set(0.46, 3.46, 0);
      post.add(base, shaft, arm, globe, cap);
      this.root.add(post);
    }

    // 5. Low oak & rope protective railings along waterside drop-offs (Fisherman's south edge + Plaza west edge)
    const addRopeFence = (x1: number, z1: number, x2: number, z2: number, y: number, posts: number) => {
      for (let i = 0; i < posts; i++) {
        const t = i / Math.max(1, posts - 1);
        const px = THREE.MathUtils.lerp(x1, x2, t);
        const pz = THREE.MathUtils.lerp(z1, z2, t);
        const p = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.11, 0.98, 7), oakMat);
        p.position.set(px, y + 0.49, pz);
        this.root.add(p);
      }
      const len = Math.hypot(x2 - x1, z2 - z1);
      const rope = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, len, 6), ropeMat);
      rope.position.set((x1 + x2) * 0.5, y + 0.78, (z1 + z2) * 0.5);
      rope.rotation.order = 'YXZ';
      rope.rotation.y = Math.atan2(x2 - x1, z2 - z1);
      rope.rotation.x = Math.PI * 0.5;
      this.root.add(rope);
    };
    addRopeFence(14.8, -278.5, 21.6, -279.1, 3.36, 4);
    addRopeFence(34.6, -272.2, 40.4, -273.6, 3.92, 4);
  }

  private buildPlazaLifeProps(
    stoneMat: THREE.Material,
    oakMat: THREE.Material,
    plankMat: THREE.Material,
    crateMat: THREE.Material,
    awningMat: THREE.Material,
    creamClothMat: THREE.Material,
    slateRoofMat: THREE.Material,
    brassMat: THREE.Material,
    ironMat: THREE.Material,
    ropeMat: THREE.Material,
    lampGlowMat: THREE.Material,
    parchmentMat: THREE.Material
  ): THREE.Object3D {
    // 1. Harbor Clerk Booth on east-north side of Main Arrival Pier (Лоренц Келл's post)
    const clerkWorld = localToWorldXZ(2.35, -8.2, 24.9, -258.4, -0.34);
    const booth = new THREE.Group();
    booth.position.set(clerkWorld.x, 3.36, clerkWorld.z);
    booth.rotation.y = -0.34 - Math.PI * 0.5;
    const desk = new THREE.Mesh(new THREE.BoxGeometry(2.1, 1.05, 0.85), oakMat);
    desk.position.set(0, 0.52, 0);
    desk.castShadow = true;
    desk.receiveShadow = true;
    const manifestBook = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.06, 0.34), parchmentMat);
    manifestBook.position.set(-0.2, 1.08, 0.06);
    manifestBook.rotation.y = 0.2;
    const deskLamp = new THREE.Mesh(new THREE.SphereGeometry(0.12, 8, 6), lampGlowMat);
    deskLamp.position.set(0.65, 1.24, -0.1);
    for (const sx of [-0.96, 0.96]) {
      const p = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 2.55, 6), oakMat);
      p.position.set(sx, 1.28, -0.35);
      booth.add(p);
    }
    const canopy = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.14, 1.55), slateRoofMat);
    canopy.position.set(0, 2.55, 0.05);
    canopy.rotation.x = 0.18;
    booth.add(desk, manifestBook, deskLamp, canopy);
    this.root.add(booth);
    this.solidObbs.push({ cx: clerkWorld.x, cz: clerkWorld.z, halfW: 0.72, halfD: 1.2, rotY: -0.34 });

    // 2. Octagonal Stone Harbor Well / Fountain in center of Harbor Square
    const wellX = 31.8;
    const wellZ = -275.4;
    const well = new THREE.Group();
    well.position.set(wellX, 3.92, wellZ);
    const basin = new THREE.Mesh(new THREE.CylinderGeometry(1.45, 1.62, 0.92, 8), stoneMat);
    basin.position.y = 0.46;
    basin.castShadow = true;
    basin.receiveShadow = true;
    const waterDisc = new THREE.Mesh(
      new THREE.CylinderGeometry(1.18, 1.18, 0.06, 8),
      new THREE.MeshStandardMaterial({ color: '#1b4754', roughness: 0.16, metalness: 0.25 })
    );
    waterDisc.position.y = 0.78;
    for (const sx of [-1.15, 1.15]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 2.25, 7), oakMat);
      post.position.set(sx, 1.55, 0);
      well.add(post);
    }
    const crossBar = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 2.5, 8), oakMat);
    crossBar.rotation.z = Math.PI * 0.5;
    crossBar.position.y = 2.05;
    const wellRoof = new THREE.Mesh(new THREE.ConeGeometry(1.72, 0.95, 8), slateRoofMat);
    wellRoof.position.y = 2.95;
    const finial = new THREE.Mesh(new THREE.SphereGeometry(0.14, 8, 6), brassMat);
    finial.position.y = 3.45;
    well.add(basin, waterDisc, crossBar, wellRoof, finial);
    this.root.add(well);
    this.solidObbs.push({ cx: wellX, cz: wellZ, halfW: 1.62, halfD: 1.62, rotY: 0 });

    // 3. Harbor Market Stall with Striped Awning (Торговка Марта Соль)
    const stallX = 36.2;
    const stallZ = -280.0;
    const stall = new THREE.Group();
    stall.position.set(stallX, 3.92, stallZ);
    stall.rotation.y = 0.24;
    const counter = new THREE.Mesh(new THREE.BoxGeometry(3.3, 1.0, 1.15), plankMat);
    counter.position.set(0, 0.5, 0);
    counter.castShadow = true;
    counter.receiveShadow = true;
    for (const [px, pz] of [
      [-1.55, -0.52],
      [1.55, -0.52],
      [-1.55, 0.52],
      [1.55, 0.52],
    ] as const) {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.065, pz < 0 ? 2.55 : 2.25, 6), oakMat);
      pole.position.set(px, (pz < 0 ? 2.55 : 2.25) * 0.5, pz);
      stall.add(pole);
    }
    const awning = new THREE.Mesh(new THREE.BoxGeometry(3.65, 0.09, 1.85), awningMat);
    awning.position.set(0, 2.42, 0.06);
    awning.rotation.x = 0.22;
    const trimCloth = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.1, 1.86), creamClothMat);
    trimCloth.position.set(0, 2.43, 0.06);
    trimCloth.rotation.x = 0.22;
    // Spice sacks & cloth bolts on counter
    for (const bx of [-0.95, -0.35, 0.55]) {
      const bolt = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.65, 8), bx > 0 ? creamClothMat : awningMat);
      bolt.rotation.z = Math.PI * 0.5;
      bolt.position.set(bx, 1.14, 0.08);
      stall.add(bolt);
    }
    const stallLamp = new THREE.Mesh(new THREE.SphereGeometry(0.14, 8, 6), lampGlowMat);
    stallLamp.position.set(1.25, 2.05, 0.42);
    stall.add(counter, awning, trimCloth, stallLamp);
    this.root.add(stall);
    this.solidObbs.push({ cx: stallX, cz: stallZ, halfW: 1.78, halfD: 0.72, rotY: 0.24 });

    // 4. Wooden Two-Wheeled Port Handcart loaded with trade crates & coiled rope
    const cartX = 48.2;
    const cartZ = -281.4;
    const cart = new THREE.Group();
    cart.position.set(cartX, 3.92, cartZ);
    cart.rotation.y = -0.32;
    const bed = new THREE.Mesh(new THREE.BoxGeometry(1.35, 0.14, 2.15), plankMat);
    bed.position.y = 0.68;
    const cartCrate = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.78, 0.96), crateMat);
    cartCrate.position.set(0, 1.12, -0.25);
    const ropeCoil = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.08, 6, 12), ropeMat);
    ropeCoil.rotation.x = Math.PI * 0.5;
    ropeCoil.position.set(0.1, 0.82, 0.65);
    for (const sx of [-0.74, 0.74]) {
      const wheel = new THREE.Mesh(new THREE.TorusGeometry(0.46, 0.06, 6, 12), oakMat);
      wheel.rotation.y = Math.PI * 0.5;
      wheel.position.set(sx, 0.48, 0);
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.14, 8), ironMat);
      hub.rotation.z = Math.PI * 0.5;
      hub.position.set(sx, 0.48, 0);
      cart.add(wheel, hub);
    }
    cart.add(bed, cartCrate, ropeCoil);
    this.root.add(cart);
    this.solidObbs.push({ cx: cartX, cz: cartZ, halfW: 0.95, halfD: 1.25, rotY: -0.32 });

    // 5. Harbor Master's Noticeboard at the north entrance of Arrival Pier -> Harbor Square
    const boardX = 26.2;
    const boardZ = -275.8;
    const board = new THREE.Group();
    board.position.set(boardX, 3.92, boardZ);
    board.rotation.y = 0.42;
    for (const sx of [-0.78, 0.78]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.075, 2.3, 6), oakMat);
      post.position.set(sx, 1.15, 0);
      board.add(post);
    }
    const panel = new THREE.Mesh(new THREE.BoxGeometry(1.52, 1.12, 0.12), oakMat);
    panel.position.set(0, 1.55, 0);
    const hood = new THREE.Mesh(new THREE.BoxGeometry(1.78, 0.14, 0.48), slateRoofMat);
    hood.position.set(0, 2.22, 0.05);
    hood.rotation.x = 0.2;
    const billMat = parchmentMat.clone();
    const bill = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.64, 0.04), billMat);
    bill.position.set(-0.26, 1.56, 0.08);
    const bill2 = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.52, 0.04), parchmentMat);
    bill2.position.set(0.36, 1.5, 0.08);
    board.add(panel, hood, bill, bill2);
    this.root.add(board);
    this.highlightMeshes.set('harbor_noticeboard', bill);
    this.solidObbs.push({ cx: boardX, cz: boardZ, halfW: 0.9, halfD: 0.35, rotY: 0.42 });

    const noticeAnchor = new THREE.Object3D();
    noticeAnchor.position.set(boardX, 5.25, boardZ);
    this.root.add(noticeAnchor);
    return noticeAnchor;
  }

  private buildFishermansCorner(
    oakMat: THREE.Material,
    plankMat: THREE.Material,
    slateRoofMat: THREE.Material,
    ropeMat: THREE.Material,
    crateMat: THREE.Material,
    lampGlowMat: THREE.Material
  ): void {
    // Cozy timber fisherman's tackle shed tucked against the northwest corner
    const shedX = 15.6;
    const shedZ = -283.6;
    const shed = new THREE.Group();
    shed.position.set(shedX, 3.36, shedZ);
    shed.rotation.y = 0.18;
    const body = new THREE.Mesh(new THREE.BoxGeometry(3.2, 2.45, 2.6), oakMat);
    body.position.y = 1.22;
    body.castShadow = true;
    body.receiveShadow = true;
    const roof = new THREE.Mesh(new THREE.ConeGeometry(2.55, 1.15, 4), slateRoofMat);
    roof.position.y = 3.0;
    roof.rotation.y = Math.PI * 0.25;
    const door = new THREE.Mesh(new THREE.BoxGeometry(0.95, 1.85, 0.14), plankMat);
    door.position.set(0.4, 0.92, 1.32);
    const shedLamp = new THREE.Mesh(new THREE.SphereGeometry(0.14, 8, 6), lampGlowMat);
    shedLamp.position.set(-0.55, 1.92, 1.38);
    shed.add(body, roof, door, shedLamp);
    this.root.add(shed);
    this.cameraColliders.push(body);
    this.solidObbs.push({ cx: shedX, cz: shedZ, halfW: 1.75, halfD: 1.45, rotY: 0.18 });

    // Drying fishing net rack & hanging rope tackle
    const rack = new THREE.Group();
    rack.position.set(19.2, 3.36, -284.0);
    rack.rotation.y = 0.16;
    for (const sx of [-1.25, 1.25]) {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.075, 2.2, 6), oakMat);
      pole.position.set(sx, 1.1, 0);
      rack.add(pole);
    }
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 2.65, 6), oakMat);
    bar.rotation.z = Math.PI * 0.5;
    bar.position.y = 2.08;
    const netMat = new THREE.MeshStandardMaterial({
      color: '#9c8f73',
      roughness: 0.95,
      wireframe: true,
      side: THREE.DoubleSide,
    });
    const netGeo = new THREE.PlaneGeometry(2.35, 1.55, 10, 7);
    const nPos = netGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < nPos.count; i++) {
      const nx = nPos.getX(i) / 1.18;
      const ny = (nPos.getY(i) + 0.775) / 1.55;
      nPos.setZ(i, Math.sin(nx * Math.PI) * 0.14 * (1 - ny));
    }
    netGeo.computeVertexNormals();
    const netMesh = new THREE.Mesh(netGeo, netMat);
    netMesh.position.set(0, 1.26, 0.06);
    const basket = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.25, 0.52, 8), crateMat);
    basket.position.set(-0.9, 0.26, 0.42);
    const coil = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.07, 6, 12), ropeMat);
    coil.rotation.x = Math.PI * 0.5;
    coil.position.set(0.85, 0.09, 0.48);
    rack.add(bar, netMesh, basket, coil);
    this.root.add(rack);
    this.solidObbs.push({ cx: 19.2, cz: -284.0, halfW: 1.4, halfD: 0.5, rotY: 0.16 });
  }

  /**
   * Enterable Port Caldera Archive & Registry Pavilion (Quest "Чужая запись").
   * Features:
   * - Exterior Document Issue Window & oak counter facing Harbor Square
   * - Walkable vaulted reading vestibule with bookshelves, brass lantern & Old Port Registry Ledger
   */
  private buildPortArchiveBuilding(
    stoneMat: THREE.Material,
    wornStoneMat: THREE.Material,
    oakMat: THREE.Material,
    plankMat: THREE.Material,
    roofTileMat: THREE.Material,
    brassMat: THREE.Material,
    ironMat: THREE.Material,
    lampGlowMat: THREE.Material,
    ledgerMat: THREE.Material,
    parchmentMat: THREE.Material
  ): { ledgerAnchor: THREE.Object3D; windowAnchor: THREE.Object3D } {
    const ax = 28.6;
    const az = -284.4;
    const rotY = 0.24;
    const archive = new THREE.Group();
    archive.name = 'PortCalderaArchive';
    archive.position.set(ax, 3.92, az);
    archive.rotation.y = rotY;

    // Warm oak vestibule floor
    const floor = new THREE.Mesh(new THREE.BoxGeometry(8.8, 0.12, 6.2), plankMat);
    floor.position.set(0, 0.04, 0.2);
    floor.receiveShadow = true;
    archive.add(floor);

    // Solid left wing (exterior Document Issue Window faces +Z onto Harbor Square!)
    const leftWing = new THREE.Mesh(new THREE.BoxGeometry(3.2, 5.4, 5.8), stoneMat);
    leftWing.position.set(-2.9, 2.7, 0);
    leftWing.castShadow = true;
    leftWing.receiveShadow = true;
    archive.add(leftWing);
    this.cameraColliders.push(leftWing);

    // Exterior Document Issue Window & counter on leftWing south (+Z) facade
    const winFrame = new THREE.Mesh(new THREE.BoxGeometry(1.72, 1.38, 0.22), oakMat);
    winFrame.position.set(-2.85, 1.85, 2.92);
    const winGlass = new THREE.Mesh(new THREE.BoxGeometry(1.42, 1.08, 0.1), lampGlowMat);
    winGlass.position.set(-2.85, 1.88, 2.96);
    const counterLedge = new THREE.Mesh(new THREE.BoxGeometry(1.95, 0.14, 0.62), plankMat);
    counterLedge.position.set(-2.85, 1.14, 3.16);
    const brassSign = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.32, 0.12), brassMat);
    brassSign.position.set(-2.85, 2.82, 2.96);
    // Iron window grille bars
    for (const gx of [-3.3, -2.85, -2.4]) {
      const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 1.08, 6), ironMat);
      bar.position.set(gx, 1.88, 3.04);
      archive.add(bar);
    }
    archive.add(winFrame, winGlass, counterLedge, brassSign);

    // Right wall & Back wall forming the OPEN ENTERABLE Reading Vestibule (local x ∈ [-1.2, +3.6], z ∈ [-2.4, +2.8])
    const rightWall = new THREE.Mesh(new THREE.BoxGeometry(0.85, 5.4, 5.8), stoneMat);
    rightWall.position.set(3.85, 2.7, 0);
    rightWall.castShadow = true;
    archive.add(rightWall);
    this.cameraColliders.push(rightWall);

    const backWall = new THREE.Mesh(new THREE.BoxGeometry(5.6, 5.4, 0.85), stoneMat);
    backWall.position.set(1.2, 2.7, -2.5);
    backWall.castShadow = true;
    archive.add(backWall);
    this.cameraColliders.push(backWall);

    // Front open vaulted doorway lintel & pilasters welcoming the player inside
    const lintel = new THREE.Mesh(new THREE.BoxGeometry(5.6, 1.55, 0.72), wornStoneMat);
    lintel.position.set(1.2, 4.62, 2.65);
    const plaque = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.42, 0.14), brassMat);
    plaque.position.set(1.2, 4.35, 3.05);
    const pilL = new THREE.Mesh(new THREE.BoxGeometry(0.65, 3.9, 0.75), wornStoneMat);
    pilL.position.set(-1.12, 1.95, 2.65);
    const pilR = new THREE.Mesh(new THREE.BoxGeometry(0.65, 3.9, 0.75), wornStoneMat);
    pilR.position.set(3.52, 1.95, 2.65);
    archive.add(lintel, plaque, pilL, pilR);

    // Upper floor cornice & terracotta hipped roof
    const upperBand = new THREE.Mesh(new THREE.BoxGeometry(9.2, 0.35, 6.4), wornStoneMat);
    upperBand.position.set(0.0, 5.48, 0);
    const roof = new THREE.Mesh(new THREE.ConeGeometry(6.7, 2.8, 4), roofTileMat);
    roof.position.set(0.0, 7.02, 0);
    roof.rotation.y = Math.PI * 0.25;
    archive.add(upperBand, roof);

    // Interior bookshelves lined with archival ledgers along backWall
    const shelf = new THREE.Mesh(new THREE.BoxGeometry(3.8, 2.9, 0.55), oakMat);
    shelf.position.set(1.2, 1.48, -1.78);
    archive.add(shelf);
    const bookInst = new THREE.InstancedMesh(new THREE.BoxGeometry(0.14, 0.34, 0.26), ledgerMat, 18);
    const d = new THREE.Object3D();
    for (let i = 0; i < 18; i++) {
      const row = Math.floor(i / 6);
      const col = i % 6;
      d.position.set(-0.2 + col * 0.56, 0.8 + row * 0.78, -1.55);
      d.rotation.set(0, (i % 3 - 1) * 0.06, 0);
      d.updateMatrix();
      bookInst.setMatrixAt(i, d.matrix);
    }
    bookInst.instanceMatrix.needsUpdate = true;
    archive.add(bookInst);

    // Reading Lectern & Interactable "Старый портовый реестр (Том IV)" inside the vestibule!
    const lectern = new THREE.Mesh(new THREE.BoxGeometry(0.95, 1.06, 0.72), oakMat);
    lectern.position.set(1.2, 0.55, -0.35);
    const openBookMat = parchmentMat.clone();
    const openBook = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.08, 0.48), openBookMat);
    openBook.position.set(1.2, 1.14, -0.32);
    openBook.rotation.x = 0.16;
    const bookCover = new THREE.Mesh(new THREE.BoxGeometry(0.74, 0.05, 0.52), ledgerMat);
    bookCover.position.set(1.2, 1.1, -0.32);
    bookCover.rotation.x = 0.16;
    const intLamp = new THREE.Mesh(new THREE.SphereGeometry(0.19, 8, 8), lampGlowMat);
    intLamp.position.set(1.2, 3.25, -0.15);
    const intChain = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 1.9, 5), ironMat);
    intChain.position.set(1.2, 4.25, -0.15);
    archive.add(lectern, bookCover, openBook, intLamp, intChain);
    this.highlightMeshes.set('old_port_registry', openBook);

    this.root.add(archive);

    // Solid OBB colliders for the 3 walls & lectern (leaving the doorway & vestibule interior 100% walkable!)
    const pushLocalObb = (lx: number, lz: number, hw: number, hd: number) => {
      const w = localToWorldXZ(lx, lz, ax, az, rotY);
      this.solidObbs.push({ cx: w.x, cz: w.z, halfW: hw, halfD: hd, rotY });
    };
    pushLocalObb(-2.9, 0.0, 1.75, 3.05); // Left wing + issue counter
    pushLocalObb(3.85, 0.0, 0.55, 3.0);  // Right wall
    pushLocalObb(1.2, -2.25, 2.75, 0.85); // Back wall + shelves
    pushLocalObb(1.2, -0.35, 0.52, 0.42); // Lectern

    const ledgerPos = localToWorldXZ(1.2, -0.32, ax, az, rotY);
    const ledgerAnchor = new THREE.Object3D();
    ledgerAnchor.position.set(ledgerPos.x, 5.15, ledgerPos.z);
    this.root.add(ledgerAnchor);

    const winPos = localToWorldXZ(-2.85, 3.35, ax, az, rotY);
    const windowAnchor = new THREE.Object3D();
    windowAnchor.position.set(winPos.x, 5.45, winPos.z);
    this.root.add(windowAnchor);

    return { ledgerAnchor, windowAnchor };
  }

  /**
   * Enterable Warehouse Loading Bay (replacing plain WH1) + Wooden Staircases down to Timber Piers 1 & 2.
   */
  private buildWarehouseAndPierStairs(
    stoneMat: THREE.Material,
    oakMat: THREE.Material,
    plankMat: THREE.Material,
    crateMat: THREE.Material,
    roofTileMat: THREE.Material,
    ironMat: THREE.Material,
    brassMat: THREE.Material,
    lampGlowMat: THREE.Material,
    parchmentMat: THREE.Material
  ): THREE.Object3D {
    const wx = 41.2;
    const wz = -286.6;
    const rotY = 0.24;
    const wh = new THREE.Group();
    wh.name = 'WarehouseLoadingBay';
    wh.position.set(wx, 3.92, wz);
    wh.rotation.y = rotY;

    const bayFloor = new THREE.Mesh(new THREE.BoxGeometry(10.6, 0.1, 7.2), plankMat);
    bayFloor.position.set(0, 0.04, 0.1);
    bayFloor.receiveShadow = true;
    wh.add(bayFloor);

    // Left wall, Right wall, Back wall leaving central 4.6m-wide loading bay wide open to walk into!
    const lWall = new THREE.Mesh(new THREE.BoxGeometry(2.8, 6.4, 7.2), stoneMat);
    lWall.position.set(-3.9, 3.2, 0);
    const rWall = new THREE.Mesh(new THREE.BoxGeometry(2.8, 6.4, 7.2), stoneMat);
    rWall.position.set(3.9, 3.2, 0);
    const bWall = new THREE.Mesh(new THREE.BoxGeometry(5.6, 6.4, 1.0), stoneMat);
    bWall.position.set(0, 3.2, -3.1);
    const topLintel = new THREE.Mesh(new THREE.BoxGeometry(5.6, 2.3, 0.9), stoneMat);
    topLintel.position.set(0, 5.25, 3.15);
    const roof = new THREE.Mesh(new THREE.ConeGeometry(8.1, 3.4, 4), roofTileMat);
    roof.position.set(0, 8.1, 0);
    roof.rotation.y = Math.PI * 0.25;
    // Open timber barn doors swung outward
    for (const sx of [-2.45, 2.45]) {
      const doorLeaf = new THREE.Mesh(new THREE.BoxGeometry(1.15, 3.6, 0.14), oakMat);
      doorLeaf.position.set(sx + Math.sign(sx) * 0.55, 1.85, 3.72);
      doorLeaf.rotation.y = -Math.sign(sx) * 0.35;
      wh.add(doorLeaf);
    }
    // Interior stacked expedition crates, hanging hoist lantern & cargo manifest desk
    const c1 = new THREE.Mesh(new THREE.BoxGeometry(1.25, 1.05, 1.25), crateMat);
    c1.position.set(-1.55, 0.58, -1.65);
    const c2 = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.85, 0.95), crateMat);
    c2.position.set(-1.45, 1.52, -1.7);
    const desk = new THREE.Mesh(new THREE.BoxGeometry(1.25, 1.02, 0.72), oakMat);
    desk.position.set(1.55, 0.55, -1.4);
    const sheetMat = parchmentMat.clone();
    const sheet = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.05, 0.42), sheetMat);
    sheet.position.set(1.55, 1.09, -1.36);
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.22, 8, 8), lampGlowMat);
    lamp.position.set(0, 3.55, 0.4);
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 1.6, 5), ironMat);
    rod.position.set(0, 4.35, 0.4);
    const badge = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.34, 0.12), brassMat);
    badge.position.set(0, 4.35, 3.65);
    wh.add(lWall, rWall, bWall, topLintel, roof, c1, c2, desk, sheet, lamp, rod, badge);
    this.cameraColliders.push(lWall, rWall, bWall);
    this.highlightMeshes.set('warehouse_manifest', sheet);
    this.root.add(wh);

    const pushLocalObb = (lx: number, lz: number, hw: number, hd: number) => {
      const w = localToWorldXZ(lx, lz, wx, wz, rotY);
      this.solidObbs.push({ cx: w.x, cz: w.z, halfW: hw, halfD: hd, rotY });
    };
    pushLocalObb(-3.9, 0, 1.55, 3.65);
    pushLocalObb(3.9, 0, 1.55, 3.65);
    pushLocalObb(0, -3.0, 2.8, 0.75);
    pushLocalObb(-1.55, -1.65, 0.72, 0.72);
    pushLocalObb(1.55, -1.4, 0.72, 0.48);

    // Solid OBBs for the remaining eastern stone warehouses (WH2, WH3, WH5) and cranes
    this.solidObbs.push(
      { cx: 52.8, cz: -288.6, halfW: 6.4, halfD: 5.2, rotY: 0.24 },
      { cx: 66.2, cz: -292.0, halfW: 6.7, halfD: 5.1, rotY: 0.26 },
      { cx: 78.2, cz: -295.2, halfW: 5.7, halfD: 4.8, rotY: 0.3 },
      // Harbor dockside cranes (arrival pier crane + 2 quay cranes)
      { cx: 28.0, cz: -264.2, halfW: 1.35, halfD: 1.35, rotY: -2.95 },
      { cx: 45.5, cz: -275.5, halfW: 1.35, halfD: 1.35, rotY: -0.3 },
      { cx: 61.5, cz: -280.0, halfW: 1.35, halfD: 1.35, rotY: 0.1 }
    );

    // Wooden staircases connecting Main Quay (y=3.92) -> Timber Cargo Piers 1 & 2 (y=2.72)
    const buildPierStaircase = (sx: number, sz: number, ry: number) => {
      const stair = new THREE.Group();
      stair.position.set(sx, 0, sz);
      stair.rotation.y = ry;
      const steps = 6;
      const treadInst = new THREE.InstancedMesh(new THREE.BoxGeometry(3.8, 0.18, 0.68), plankMat, steps);
      const d = new THREE.Object3D();
      for (let i = 0; i < steps; i++) {
        const t = i / (steps - 1);
        d.position.set(0, THREE.MathUtils.lerp(3.86, 2.78, t), -1.75 + t * 3.5);
        d.rotation.set(0, 0, 0);
        d.updateMatrix();
        treadInst.setMatrixAt(i, d.matrix);
      }
      treadInst.instanceMatrix.needsUpdate = true;
      stair.add(treadInst);
      for (const side of [-1.95, 1.95]) {
        const rail = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.24, 4.1), oakMat);
        rail.position.set(side, 3.82, 0);
        rail.rotation.x = 0.29;
        const pTop = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.09, 1.2, 6), oakMat);
        pTop.position.set(side, 4.3, -1.75);
        const pBot = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.09, 1.2, 6), oakMat);
        pBot.position.set(side, 3.2, 1.75);
        stair.add(rail, pTop, pBot);
      }
      this.root.add(stair);
    };
    buildPierStaircase(42.6, -274.2, 0.22);
    buildPierStaircase(57.6, -279.8, 0.3);

    const mPos = localToWorldXZ(1.55, -1.36, wx, wz, rotY);
    const manifestAnchor = new THREE.Object3D();
    manifestAnchor.position.set(mPos.x, 5.1, mPos.z);
    this.root.add(manifestAnchor);
    return manifestAnchor;
  }

  private buildInstancedPortProps(
    oakMat: THREE.Material,
    crateMat: THREE.Material,
    ironMat: THREE.Material
  ): void {
    const barrelCoords: Array<[number, number, number]> = [
      [28.6, 3.92, -274.0],
      [29.3, 3.92, -274.4],
      [38.8, 3.92, -279.6],
      [39.5, 3.92, -279.9],
      [51.4, 3.92, -281.8],
      [52.1, 3.92, -282.2],
      [45.8, 2.72, -267.5],
      [61.8, 2.72, -272.2],
      [17.2, 3.36, -280.6],
      [17.8, 3.36, -281.1],
    ];
    const barrelInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.32, 0.29, 0.88, 9), oakMat, barrelCoords.length);
    const d = new THREE.Object3D();
    barrelCoords.forEach(([bx, by, bz], i) => {
      d.position.set(bx, by + 0.44, bz);
      d.rotation.set(0, i * 0.7, 0);
      d.scale.set(1, 1, 1);
      d.updateMatrix();
      barrelInst.setMatrixAt(i, d.matrix);
    });
    barrelInst.instanceMatrix.needsUpdate = true;
    barrelInst.castShadow = true;
    barrelInst.receiveShadow = true;
    this.root.add(barrelInst);

    const crateCoords: Array<[number, number, number, number]> = [
      [33.8, 3.92, -279.8, 0.15],
      [46.2, 3.92, -282.5, 0.3],
      [54.2, 3.92, -283.4, -0.2],
      [63.2, 3.92, -284.8, 0.22],
      [68.8, 3.92, -285.8, 0.1],
    ];
    const crateInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1.02, 0.92, 1.02), crateMat, crateCoords.length);
    crateCoords.forEach(([cx, cy, cz, ry], i) => {
      d.position.set(cx, cy + 0.46, cz);
      d.rotation.set(0, ry, 0);
      d.scale.set(1, 1, 1);
      d.updateMatrix();
      crateInst.setMatrixAt(i, d.matrix);
      this.solidObbs.push({ cx, cz, halfW: 0.58, halfD: 0.58, rotY: ry });
    });
    crateInst.instanceMatrix.needsUpdate = true;
    crateInst.castShadow = true;
    crateInst.receiveShadow = true;
    this.root.add(crateInst);

    // Extra waterside iron mooring bollards along Main Quay edge
    const bollardCoords: Array<[number, number]> = [
      [36.5, -273.5],
      [49.5, -277.0],
      [54.5, -278.4],
      [66.2, -281.2],
      [72.5, -282.6],
    ];
    const bInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.24, 0.28, 0.78, 8), ironMat, bollardCoords.length);
    bollardCoords.forEach(([bx, bz], i) => {
      d.position.set(bx, 3.92 + 0.39, bz);
      d.rotation.set(0, 0, 0);
      d.updateMatrix();
      bInst.setMatrixAt(i, d.matrix);
    });
    bInst.instanceMatrix.needsUpdate = true;
    this.root.add(bInst);
  }

  /**
   * Finds the best walkable zone containing (wx, wz) within step-up reach of currentY.
   */
  public sampleGround(
    wx: number,
    wz: number,
    currentY: number,
    margin = 0
  ): { zone: WalkableZone; height: number } | null {
    let best: { zone: WalkableZone; height: number } | null = null;
    for (const z of this.walkableZones) {
      const { lx, lz } = worldToLocalXZ(wx, wz, z.cx, z.cz, z.rotY);
      if (Math.abs(lx) <= z.halfW + margin && Math.abs(lz) <= z.halfD + margin) {
        const h = sampleZoneHeight(z, lx, lz);
        if (h <= currentY + 0.85) {
          if (!best || h > best.height) {
            best = { zone: z, height: h };
          }
        }
      }
    }
    return best;
  }

  private pushOutOfSolidObstacles(
    wx: number,
    wz: number,
    radius: number,
    dynamicCircles: readonly DynamicCircleObstacle[]
  ): { x: number; z: number } {
    let x = wx;
    let z = wz;

    for (let pass = 0; pass < 2; pass++) {
      for (const box of this.solidObbs) {
        const { lx, lz } = worldToLocalXZ(x, z, box.cx, box.cz, box.rotY);
        const cx = THREE.MathUtils.clamp(lx, -box.halfW, box.halfW);
        const cz = THREE.MathUtils.clamp(lz, -box.halfD, box.halfD);
        const dx = lx - cx;
        const dz = lz - cz;
        const distSq = dx * dx + dz * dz;
        if (distSq < radius * radius) {
          let nlx = lx;
          let nlz = lz;
          if (distSq > 1e-6) {
            const dist = Math.sqrt(distSq);
            const push = radius - dist;
            nlx += (dx / dist) * push;
            nlz += (dz / dist) * push;
          } else {
            const px = box.halfW - Math.abs(lx);
            const pz = box.halfD - Math.abs(lz);
            if (px < pz) nlx = Math.sign(lx || 1) * (box.halfW + radius);
            else nlz = Math.sign(lz || 1) * (box.halfD + radius);
          }
          const back = localToWorldXZ(nlx, nlz, box.cx, box.cz, box.rotY);
          x = back.x;
          z = back.z;
        }
      }

      for (const c of dynamicCircles) {
        const dx = x - c.x;
        const dz = z - c.z;
        const minDist = radius + c.radius;
        const distSq = dx * dx + dz * dz;
        if (distSq < minDist * minDist && distSq > 1e-6) {
          const dist = Math.sqrt(distSq);
          const push = minDist - dist;
          x += (dx / dist) * push;
          z += (dz / dist) * push;
        }
      }
    }

    return { x, z };
  }

  /**
   * Resolves pedestrian world position inside Port Caldera's walkable network with
   * smooth sliding along building walls, crates, NPCs, pier edges, and stairs.
   */
  public resolveWalkablePosition(
    prevX: number,
    prevZ: number,
    nextX: number,
    nextZ: number,
    currentY: number,
    radius = 0.42,
    dynamicCircles: readonly DynamicCircleObstacle[] = []
  ): LandSampleResult {
    // 1. Push target out of walls, stalls, crates & NPCs
    const pushed = this.pushOutOfSolidObstacles(nextX, nextZ, radius, dynamicCircles);

    // 2. Check full target inside walkable network
    const full = this.sampleGround(pushed.x, pushed.z, currentY);
    if (full) {
      return {
        x: pushed.x,
        z: pushed.z,
        height: full.height,
        surface: full.zone.surface,
        zoneLabel: full.zone.label,
      };
    }

    // 3. Try smooth axis-aligned sliding along water edges / quay borders
    const tryX = this.pushOutOfSolidObstacles(pushed.x, prevZ, radius, dynamicCircles);
    const sampleX = this.sampleGround(tryX.x, tryX.z, currentY);
    if (sampleX) {
      return {
        x: tryX.x,
        z: tryX.z,
        height: sampleX.height,
        surface: sampleX.zone.surface,
        zoneLabel: sampleX.zone.label,
      };
    }

    const tryZ = this.pushOutOfSolidObstacles(prevX, pushed.z, radius, dynamicCircles);
    const sampleZ = this.sampleGround(tryZ.x, tryZ.z, currentY);
    if (sampleZ) {
      return {
        x: tryZ.x,
        z: tryZ.z,
        height: sampleZ.height,
        surface: sampleZ.zone.surface,
        zoneLabel: sampleZ.zone.label,
      };
    }

    // 4. Clamp cleanly to the boundary of the current walkable zone (allows diagonal pier-edge sliding!)
    const prevSample = this.sampleGround(prevX, prevZ, currentY, 0.35);
    if (prevSample) {
      const z = prevSample.zone;
      const loc = worldToLocalXZ(pushed.x, pushed.z, z.cx, z.cz, z.rotY);
      const clampedLx = THREE.MathUtils.clamp(loc.lx, -z.halfW + 0.02, z.halfW - 0.02);
      const clampedLz = THREE.MathUtils.clamp(loc.lz, -z.halfD + 0.02, z.halfD - 0.02);
      const worldClamped = localToWorldXZ(clampedLx, clampedLz, z.cx, z.cz, z.rotY);
      const safe = this.pushOutOfSolidObstacles(worldClamped.x, worldClamped.z, radius, dynamicCircles);
      const s = this.sampleGround(safe.x, safe.z, currentY, 0.15) ?? prevSample;
      return {
        x: safe.x,
        z: safe.z,
        height: s.height,
        surface: s.zone.surface,
        zoneLabel: s.zone.label,
      };
    }

    // Safe fallback onto Main Expedition Berth if restored from an invalid out-of-bounds save
    this.tmpVec.copy(PortCalderaDistrict.PIER_SPAWN_POS);
    return {
      x: this.tmpVec.x,
      z: this.tmpVec.z,
      height: this.tmpVec.y,
      surface: 'wood',
      zoneLabel: 'Главный причал экспедиции',
    };
  }

  public dispose(resources: ResourceManager): void {
    resources.disposeObject3D(this.root);
    this.cameraColliders.length = 0;
    this.highlightMeshes.clear();
  }
}
