import * as THREE from 'three';
import type { ResourceManager } from '../core/ResourceManager';
import type { CharacterMotionContext, ICharacterModel } from '../player/PlayerCharacter';
import type { EngineExtensionRegistry } from '../systems/EngineExtensionRegistry';
import type { DynamicCircleObstacle, PortCalderaDistrict } from './PortCalderaDistrict';

export type NpcActivityStyle = 'clerk_ledger' | 'fisherman_nets' | 'carry_patrol' | 'merchant_stall' | 'sailor_watch' | 'warehouse_patrol' | 'mystic_astrolabe';

export interface PortNpcDefinition {
  id: string;
  name: string;
  role: string;
  accentColor: string;
  height: number;
  coatColor: string;
  trouserColor: string;
  skinColor: string;
  hairColor: string;
  hatStyle: 'clerk_cap' | 'knit_cap' | 'none' | 'scarf' | 'sailor_cap' | 'hood';
  hatColor: string;
  hasBeard?: boolean;
  activity: NpcActivityStyle;
  homeX: number;
  homeZ: number;
  homeYaw: number;
  waypoints?: Array<{ x: number; z: number; pauseSec: number }>;
}

/**
 * Articulated low-poly historic human NPC model implementing ICharacterModel
 * with natural proportions (~1.72-1.82m), distinct maritime garments, held work props,
 * and procedural breathing / head-look / work / walking-gait animation.
 */
class ProceduralPortNpcModel implements ICharacterModel {
  public readonly root: THREE.Group;

  private readonly torsoPivot: THREE.Group;
  private readonly headPivot: THREE.Group;
  private readonly leftArmPivot: THREE.Group;
  private readonly rightArmPivot: THREE.Group;
  private readonly leftLegPivot: THREE.Group;
  private readonly rightLegPivot: THREE.Group;
  private readonly highlightRing: THREE.Mesh;
  private readonly activity: NpcActivityStyle;
  private readonly phaseOffset: number;
  private walkCycle = 0;

  constructor(def: PortNpcDefinition, phaseOffset: number) {
    this.root = new THREE.Group();
    this.root.name = `PortNpc_${def.id}`;
    this.activity = def.activity;
    this.phaseOffset = phaseOffset;

    const scale = def.height / 1.76;

    const skinMat = new THREE.MeshStandardMaterial({ color: def.skinColor, roughness: 0.72 });
    const coatMat = new THREE.MeshStandardMaterial({ color: def.coatColor, roughness: 0.86, metalness: 0.03 });
    const trouserMat = new THREE.MeshStandardMaterial({ color: def.trouserColor, roughness: 0.88 });
    const bootMat = new THREE.MeshStandardMaterial({ color: '#3b2718', roughness: 0.68 });
    const hairMat = new THREE.MeshStandardMaterial({ color: def.hairColor, roughness: 0.82 });
    const hatMat = new THREE.MeshStandardMaterial({ color: def.hatColor, roughness: 0.82 });
    const beltMat = new THREE.MeshStandardMaterial({ color: '#472e1c', roughness: 0.66 });
    const brassMat = new THREE.MeshStandardMaterial({ color: '#d4ac5c', roughness: 0.32, metalness: 0.82 });
    const eyeMat = new THREE.MeshStandardMaterial({ color: '#1b1d22', roughness: 0.25 });

    const body = new THREE.Group();
    body.scale.setScalar(scale);
    this.root.add(body);

    // Subtle ground highlight ring shown when the player targets this NPC
    const ringGeo = new THREE.RingGeometry(0.42, 0.52, 20);
    ringGeo.rotateX(-Math.PI * 0.5);
    const ringMat = new THREE.MeshBasicMaterial({
      color: def.accentColor,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.highlightRing = new THREE.Mesh(ringGeo, ringMat);
    this.highlightRing.position.y = 0.04;
    this.root.add(this.highlightRing);

    // Legs (hip at y = 0.88)
    const buildLeg = (side: -1 | 1): THREE.Group => {
      const hip = new THREE.Group();
      hip.position.set(side * 0.11, 0.88, 0);
      const thigh = new THREE.Mesh(new THREE.CylinderGeometry(0.072, 0.06, 0.48, 7), trouserMat);
      thigh.position.y = -0.24;
      thigh.castShadow = true;
      const boot = new THREE.Mesh(new THREE.CylinderGeometry(0.058, 0.055, 0.4, 7), bootMat);
      boot.position.y = -0.66;
      boot.castShadow = true;
      const foot = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.08, 0.22), bootMat);
      foot.position.set(0, -0.84, -0.05);
      hip.add(thigh, boot, foot);
      return hip;
    };
    this.leftLegPivot = buildLeg(-1);
    this.rightLegPivot = buildLeg(1);
    body.add(this.leftLegPivot, this.rightLegPivot);

    // Torso (waist at y = 0.90)
    this.torsoPivot = new THREE.Group();
    this.torsoPivot.position.set(0, 0.9, 0);
    const chest = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.16, 0.56, 9), coatMat);
    chest.scale.set(1.12, 1, 0.72);
    chest.position.y = 0.28;
    chest.castShadow = true;
    const coatSkirt = new THREE.Mesh(new THREE.CylinderGeometry(0.175, 0.22, 0.3, 9), coatMat);
    coatSkirt.scale.set(1.1, 1, 0.76);
    coatSkirt.position.y = -0.08;
    const belt = new THREE.Mesh(new THREE.CylinderGeometry(0.175, 0.178, 0.065, 9), beltMat);
    belt.scale.set(1.12, 1, 0.75);
    belt.position.y = 0.04;
    const buckle = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.058, 0.02), brassMat);
    buckle.position.set(0, 0.04, -0.135);
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.11, 0.08, 8), hatMat);
    collar.position.y = 0.57;
    this.torsoPivot.add(chest, coatSkirt, belt, buckle, collar);

    // Mysterious cartographer mantle cape
    if (def.hatStyle === 'hood') {
      const cape = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.34, 0.95, 8, 1, true, -Math.PI * 0.4, Math.PI * 0.8), hatMat);
      cape.material.side = THREE.DoubleSide;
      cape.position.set(0, 0.12, 0.05);
      cape.rotation.y = Math.PI;
      this.torsoPivot.add(cape);
    }

    // Arms (shoulders at y = 0.51 in torsoPivot)
    const buildArm = (side: -1 | 1): THREE.Group => {
      const sh = new THREE.Group();
      sh.position.set(side * 0.24, 0.51, 0);
      const sleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.058, 0.048, 0.54, 7), coatMat);
      sleeve.position.y = -0.25;
      sleeve.castShadow = true;
      const hand = new THREE.Mesh(new THREE.SphereGeometry(0.048, 7, 6), skinMat);
      hand.position.y = -0.55;
      sh.add(sleeve, hand);
      return sh;
    };
    this.leftArmPivot = buildArm(-1);
    this.rightArmPivot = buildArm(1);
    this.torsoPivot.add(this.leftArmPivot, this.rightArmPivot);

    // Role-specific held props
    if (def.activity === 'clerk_ledger' || def.activity === 'warehouse_patrol') {
      const book = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.04, 0.3), new THREE.MeshStandardMaterial({ color: '#decba4', roughness: 0.88 }));
      book.position.set(0, -0.52, -0.14);
      book.rotation.x = 0.45;
      this.leftArmPivot.add(book);
    } else if (def.activity === 'carry_patrol') {
      const box = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.34, 0.36), new THREE.MeshStandardMaterial({ color: '#8f6a42', roughness: 0.88 }));
      box.position.set(0, 0.22, -0.34);
      box.castShadow = true;
      this.torsoPivot.add(box);
    } else if (def.activity === 'mystic_astrolabe') {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.015, 6, 14), brassMat);
      ring.position.set(0, -0.52, -0.14);
      const core = new THREE.Mesh(new THREE.SphereGeometry(0.025, 6, 6), new THREE.MeshStandardMaterial({ color: '#a8f8e2', emissive: '#3ad4a8', emissiveIntensity: 1.5 }));
      core.position.copy(ring.position);
      this.rightArmPivot.add(ring, core);
    }

    // Head (neck at y = 0.62 in torsoPivot)
    this.headPivot = new THREE.Group();
    this.headPivot.position.set(0, 0.62, 0);
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.062, 0.09, 7), skinMat);
    neck.position.y = 0.03;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.12, 10, 8), skinMat);
    head.scale.set(0.92, 1.06, 0.96);
    head.position.y = 0.16;
    head.castShadow = true;
    // Eyes facing -Z (forward)
    for (const ex of [-0.042, 0.042]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.014, 6, 5), eyeMat);
      eye.position.set(ex, 0.175, -0.105);
      this.headPivot.add(eye);
    }
    const hairCap = new THREE.Mesh(new THREE.SphereGeometry(0.126, 9, 7, 0, Math.PI * 2, 0, Math.PI * 0.58), hairMat);
    hairCap.position.set(0, 0.175, 0.012);
    this.headPivot.add(neck, head, hairCap);

    if (def.hasBeard) {
      const beard = new THREE.Mesh(new THREE.SphereGeometry(0.092, 8, 6), hairMat);
      beard.scale.set(0.96, 0.85, 0.85);
      beard.position.set(0, 0.095, -0.045);
      this.headPivot.add(beard);
    }

    if (def.hatStyle === 'clerk_cap' || def.hatStyle === 'sailor_cap') {
      const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.18, 0.03, 10), hatMat);
      brim.position.y = 0.25;
      const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.115, 0.125, 0.09, 10), hatMat);
      crown.position.y = 0.3;
      this.headPivot.add(brim, crown);
    } else if (def.hatStyle === 'knit_cap') {
      const beanie = new THREE.Mesh(new THREE.SphereGeometry(0.132, 9, 6, 0, Math.PI * 2, 0, Math.PI * 0.55), hatMat);
      beanie.position.set(0, 0.2, 0.01);
      this.headPivot.add(beanie);
    } else if (def.hatStyle === 'scarf') {
      const scarf = new THREE.Mesh(new THREE.CylinderGeometry(0.132, 0.145, 0.16, 9), hatMat);
      scarf.position.set(0, 0.21, 0.015);
      this.headPivot.add(scarf);
    } else if (def.hatStyle === 'hood') {
      const hood = new THREE.Mesh(new THREE.SphereGeometry(0.155, 10, 8), hatMat);
      hood.scale.set(0.98, 1.05, 1.08);
      hood.position.set(0, 0.18, 0.03);
      this.headPivot.add(hood);
    }

    this.torsoPivot.add(this.headPivot);
    body.add(this.torsoPivot);
  }

  public setHighlighted(active: boolean): void {
    const mat = this.highlightRing.material as THREE.MeshBasicMaterial;
    mat.opacity = active ? 0.65 : 0.0;
  }

  public setVisible(visible: boolean): void {
    this.root.visible = visible;
  }

  public getFaceWorldPosition(target: THREE.Vector3): THREE.Vector3 {
    this.headPivot.getWorldPosition(target);
    target.y += 0.15;
    return target;
  }

  public updateAnimation(ctx: CharacterMotionContext, elapsed: number, dt: number): void {
    const t = elapsed + this.phaseOffset;
    const isWalking = ctx.state === 'walk' || ctx.state === 'run';

    if (isWalking) {
      this.walkCycle += dt * (4.8 + ctx.speedNorm * 3.2);
      const swing = Math.sin(this.walkCycle) * 0.48;
      this.leftLegPivot.rotation.x = swing;
      this.rightLegPivot.rotation.x = -swing;
      if (this.activity === 'carry_patrol') {
        this.leftArmPivot.rotation.x = -0.82;
        this.rightArmPivot.rotation.x = -0.82;
      } else {
        this.leftArmPivot.rotation.x = -swing * 0.65;
        this.rightArmPivot.rotation.x = swing * 0.65;
      }
      this.torsoPivot.position.y = 0.9 + Math.abs(Math.cos(this.walkCycle)) * 0.03;
      this.torsoPivot.rotation.x = 0.05;
      this.headPivot.rotation.y = THREE.MathUtils.lerp(this.headPivot.rotation.y, 0, Math.min(1, dt * 6));
      return;
    }

    // Return legs smoothly to natural stance
    const relax = Math.min(1, dt * 7);
    this.leftLegPivot.rotation.x = THREE.MathUtils.lerp(this.leftLegPivot.rotation.x, 0.03, relax);
    this.rightLegPivot.rotation.x = THREE.MathUtils.lerp(this.rightLegPivot.rotation.x, -0.03, relax);

    // Living breathing + role-specific idle gestures
    this.torsoPivot.position.y = 0.9 + Math.sin(t * 1.9) * 0.012;
    if (this.activity === 'clerk_ledger' || this.activity === 'warehouse_patrol') {
      this.leftArmPivot.rotation.x = -0.68 + Math.sin(t * 1.4) * 0.05;
      this.rightArmPivot.rotation.x = -0.42 + Math.sin(t * 2.8) * 0.14;
      this.torsoPivot.rotation.x = 0.06;
    } else if (this.activity === 'fisherman_nets') {
      this.leftArmPivot.rotation.x = -0.58 + Math.sin(t * 2.4) * 0.16;
      this.rightArmPivot.rotation.x = -0.58 + Math.cos(t * 2.4) * 0.16;
      this.torsoPivot.rotation.x = 0.14 + Math.sin(t * 1.2) * 0.04;
    } else if (this.activity === 'merchant_stall') {
      this.leftArmPivot.rotation.x = -0.25 + Math.sin(t * 2.1) * 0.16;
      this.rightArmPivot.rotation.x = -0.35 + Math.cos(t * 1.8) * 0.22;
      this.torsoPivot.rotation.x = 0.02;
    } else if (this.activity === 'carry_patrol') {
      this.leftArmPivot.rotation.x = -0.78;
      this.rightArmPivot.rotation.x = -0.78;
      this.torsoPivot.rotation.x = 0.04;
    } else if (this.activity === 'mystic_astrolabe') {
      this.leftArmPivot.rotation.x = -0.14;
      this.rightArmPivot.rotation.x = -0.72 + Math.sin(t * 1.1) * 0.06;
      this.torsoPivot.rotation.x = 0.0;
    } else {
      // sailor_watch
      this.leftArmPivot.rotation.x = -0.12 + Math.sin(t * 1.1) * 0.05;
      this.rightArmPivot.rotation.x = -0.22 + Math.cos(t * 0.9) * 0.07;
      this.torsoPivot.rotation.x = Math.sin(t * 0.8) * 0.03;
    }

    // Natural curious head look-around (or focused gaze when player is nearby)
    const desiredHeadYaw = ctx.gazeTargetWorld ? 0 : Math.sin(t * 0.65) * 0.32;
    this.headPivot.rotation.y = THREE.MathUtils.lerp(this.headPivot.rotation.y, desiredHeadYaw, Math.min(1, dt * 4));
  }

  public dispose(): void {
    this.root.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) m.dispose();
      }
    });
  }
}

export interface PortNpcRuntime {
  def: PortNpcDefinition;
  model: ProceduralPortNpcModel;
  x: number;
  y: number;
  z: number;
  yaw: number;
  waypointIdx: number;
  pauseTimer: number;
  conversing: boolean;
}

export const PORT_CALDERA_NPCS: readonly PortNpcDefinition[] = [
  {
    id: 'npc_harbor_clerk',
    name: 'Лоренц Келл',
    role: 'Смотритель Главного причала',
    accentColor: '#e4b862',
    height: 1.79,
    coatColor: '#2d3f54',
    trouserColor: '#2c2926',
    skinColor: '#cfa98b',
    hairColor: '#56473d',
    hatStyle: 'clerk_cap',
    hatColor: '#233142',
    hasBeard: true,
    activity: 'clerk_ledger',
    homeX: 25.0,
    homeZ: -263.8,
    homeYaw: 2.78, // Facing southward toward arriving crew on the Main Berth
  },
  {
    id: 'npc_fisherman',
    name: 'Старый Томас',
    role: 'Портовый рыбак',
    accentColor: '#6db5aa',
    height: 1.73,
    coatColor: '#4c5b53',
    trouserColor: '#3a352f',
    skinColor: '#c39778',
    hairColor: '#9c968c',
    hatStyle: 'knit_cap',
    hatColor: '#6e3428',
    hasBeard: true,
    activity: 'fisherman_nets',
    homeX: 18.4,
    homeZ: -280.8,
    homeYaw: 2.95,
  },
  {
    id: 'npc_dockworker',
    name: 'Брам',
    role: 'Портовый грузчик',
    accentColor: '#c9884a',
    height: 1.83,
    coatColor: '#7b5d40',
    trouserColor: '#3b322a',
    skinColor: '#c79b7a',
    hairColor: '#3e2d22',
    hatStyle: 'none',
    hatColor: '#59422e',
    activity: 'carry_patrol',
    homeX: 43.2,
    homeZ: -279.2,
    homeYaw: 3.0,
    waypoints: [
      { x: 43.2, z: -279.2, pauseSec: 2.8 },
      { x: 42.6, z: -274.2, pauseSec: 0.4 },
      { x: 43.8, z: -268.2, pauseSec: 3.0 },
      { x: 42.6, z: -274.2, pauseSec: 0.4 },
    ],
  },
  {
    id: 'npc_merchant',
    name: 'Марта Соль',
    role: 'Торговка пряностями и парусиной',
    accentColor: '#d96b52',
    height: 1.69,
    coatColor: '#7c352d',
    trouserColor: '#463730',
    skinColor: '#d4b094',
    hairColor: '#3b251c',
    hatStyle: 'scarf',
    hatColor: '#c79c52',
    activity: 'merchant_stall',
    homeX: 35.6,
    homeZ: -278.3,
    homeYaw: 3.05,
  },
  {
    id: 'npc_sailor',
    name: 'Хенрик',
    role: 'Матрос с каракки «Северный Ветер»',
    accentColor: '#5d98ba',
    height: 1.77,
    coatColor: '#3b4e63',
    trouserColor: '#2c3138',
    skinColor: '#c79c7e',
    hairColor: '#6b4c30',
    hatStyle: 'sailor_cap',
    hatColor: '#253342',
    activity: 'sailor_watch',
    homeX: 44.3,
    homeZ: -262.4,
    homeYaw: 1.65,
  },
  {
    id: 'npc_warehouse_worker',
    name: 'Олвин',
    role: 'Кладовщик Торгового склада №1',
    accentColor: '#b89b62',
    height: 1.76,
    coatColor: '#5e4f3e',
    trouserColor: '#322d27',
    skinColor: '#cfa88c',
    hairColor: '#4d3b2b',
    hatStyle: 'clerk_cap',
    hatColor: '#473a2d',
    activity: 'warehouse_patrol',
    homeX: 41.2,
    homeZ: -282.6,
    homeYaw: 3.1,
    waypoints: [
      { x: 41.2, z: -282.6, pauseSec: 3.4 },
      { x: 40.9, z: -285.2, pauseSec: 3.6 },
    ],
  },
  {
    id: 'npc_mysterious_cartographer',
    name: 'Серафина Ворн',
    role: 'Молчаливый картограф у Архива',
    accentColor: '#5ae0bd',
    height: 1.74,
    coatColor: '#222b38',
    trouserColor: '#1b2029',
    skinColor: '#d9c2b2',
    hairColor: '#27262d',
    hatStyle: 'hood',
    hatColor: '#1d2734',
    activity: 'mystic_astrolabe',
    homeX: 26.8,
    homeZ: -280.2,
    homeYaw: 2.65,
  },
];

/**
 * Manages the 7 living residents of Port Caldera:
 * spawns models via EngineExtensionRegistry, updates patrol/idle/turn-to-player behaviors,
 * and supplies dynamic collision circles so hero & NPCs never clip through each other.
 */
export class PortNpcSystem {
  public readonly npcs: PortNpcRuntime[] = [];
  private readonly district: PortCalderaDistrict;
  private readonly playerWorldPos = new THREE.Vector3(0, -100, 0);
  private readonly tmpCircleCache: DynamicCircleObstacle[] = [];
  private readonly motionCtx: CharacterMotionContext = {
    state: 'idle',
    speedNorm: 0,
    turnRateRad: 0,
    justLanded: false,
    gazeTargetWorld: null,
  };

  constructor(
    district: PortCalderaDistrict,
    extensions: EngineExtensionRegistry,
    _resources: ResourceManager
  ) {
    this.district = district;

    PORT_CALDERA_NPCS.forEach((def, idx) => {
      const model = new ProceduralPortNpcModel(def, idx * 1.37);
      const ground = district.sampleGround(def.homeX, def.homeZ, 5.0, 0.4);
      const startY = ground ? ground.height : 3.92;
      model.root.position.set(def.homeX, startY, def.homeZ);
      model.root.rotation.y = def.homeYaw;

      const runtime: PortNpcRuntime = {
        def,
        model,
        x: def.homeX,
        y: startY,
        z: def.homeZ,
        yaw: def.homeYaw,
        waypointIdx: 0,
        pauseTimer: 1.5 + idx * 0.5,
        conversing: false,
      };
      this.npcs.push(runtime);
      this.tmpCircleCache.push({ x: def.homeX, z: def.homeZ, radius: 0.42 });

      extensions.registerNpc(
        {
          id: def.id,
          name: def.name,
          model,
          update: (elapsed, dt) => this.updateSingleNpc(runtime, idx, elapsed, dt),
        },
        district.root
      );
    });
  }

  public setPlayerWorldPosition(pos: THREE.Vector3): void {
    this.playerWorldPos.copy(pos);
  }

  public setConversingNpc(npcId: string | null): void {
    for (const n of this.npcs) {
      n.conversing = n.def.id === npcId;
    }
  }

  public getNpcById(npcId: string): PortNpcRuntime | undefined {
    return this.npcs.find((n) => n.def.id === npcId);
  }

  public getCollisionCircles(): readonly DynamicCircleObstacle[] {
    return this.tmpCircleCache;
  }

  private updateSingleNpc(npc: PortNpcRuntime, index: number, elapsed: number, dt: number): void {
    const dxPlayer = this.playerWorldPos.x - npc.x;
    const dzPlayer = this.playerWorldPos.z - npc.z;
    const distToPlayer = Math.hypot(dxPlayer, dzPlayer);
    const playerNearby = distToPlayer < 4.2 && Math.abs(this.playerWorldPos.y - npc.y) < 2.2;

    let moving = false;
    let speedNorm = 0;

    // Patrol along short verified walkable routes when not talking or yielded to nearby player
    if (npc.def.waypoints && npc.def.waypoints.length > 1 && !npc.conversing && distToPlayer > 2.2) {
      const target = npc.def.waypoints[npc.waypointIdx]!;
      const dx = target.x - npc.x;
      const dz = target.z - npc.z;
      const dist = Math.hypot(dx, dz);

      if (dist < 0.25) {
        npc.pauseTimer -= dt;
        if (npc.pauseTimer <= 0) {
          npc.waypointIdx = (npc.waypointIdx + 1) % npc.def.waypoints.length;
          npc.pauseTimer = npc.def.waypoints[npc.waypointIdx]!.pauseSec;
        }
      } else {
        const walkSpeed = 1.28;
        const step = Math.min(dist, walkSpeed * dt);
        const nx = npc.x + (dx / dist) * step;
        const nz = npc.z + (dz / dist) * step;
        const sampled = this.district.sampleGround(nx, nz, npc.y + 0.4, 0.25);
        if (sampled) {
          npc.x = nx;
          npc.z = nz;
          npc.y = THREE.MathUtils.lerp(npc.y, sampled.height, Math.min(1, dt * 12));
          moving = true;
          speedNorm = 0.72;
          const desiredYaw = Math.atan2(-dx, -dz);
          npc.yaw = this.stepYaw(npc.yaw, desiredYaw, dt * 6.0);
        }
      }
    }

    // Turn politely toward the protagonist when conversing or approached closely
    if (!moving && (npc.conversing || playerNearby)) {
      const lookYaw = Math.atan2(-dxPlayer, -dzPlayer);
      npc.yaw = this.stepYaw(npc.yaw, lookYaw, dt * 5.2);
    } else if (!moving && !npc.def.waypoints) {
      npc.yaw = this.stepYaw(npc.yaw, npc.def.homeYaw, dt * 2.2);
    }

    npc.model.root.position.set(npc.x, npc.y, npc.z);
    npc.model.root.rotation.y = npc.yaw;

    const circle = this.tmpCircleCache[index];
    if (circle) {
      circle.x = npc.x;
      circle.z = npc.z;
    }

    this.motionCtx.state = moving ? 'walk' : 'idle';
    this.motionCtx.speedNorm = speedNorm;
    this.motionCtx.turnRateRad = 0;
    this.motionCtx.justLanded = false;
    this.motionCtx.gazeTargetWorld = playerNearby || npc.conversing ? this.playerWorldPos : null;
    npc.model.updateAnimation(this.motionCtx, elapsed, dt);
  }

  private stepYaw(current: number, target: number, rate: number): number {
    let delta = target - current;
    while (delta > Math.PI) delta -= Math.PI * 2;
    while (delta < -Math.PI) delta += Math.PI * 2;
    return current + delta * Math.min(1, rate);
  }
}
