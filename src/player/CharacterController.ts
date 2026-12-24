import * as THREE from 'three';
import type { EventBus } from '../core/EventBus';
import type { LocationMode } from '../core/types';
import { MeridianShip } from '../scene/MeridianShip';
import {
  PortCalderaDistrict,
  type DynamicCircleObstacle,
} from '../scene/PortCalderaDistrict';
import type { MovementInput } from './InputManager';
import type {
  CharacterAnimState,
  CharacterMotionContext,
  ICharacterModel,
} from './PlayerCharacter';

const WALK_SPEED = 3.25;
const RUN_SPEED = 5.45;
const JUMP_VELOCITY = 5.35;
const GRAVITY = -16.2;
const KEYBOARD_TURN_RATE = 2.45; // rad/s for A/D body rotation in WoW mode when RMB is not held

interface GangwayTransition {
  toLand: boolean;
  waypoints: THREE.Vector3[];
  elapsed: number;
  duration: number;
  onComplete: () => void;
}

export class CharacterController {
  public readonly model: ICharacterModel;
  private readonly ship: MeridianShip;
  private readonly worldRoot: THREE.Scene;
  private readonly district: PortCalderaDistrict;
  private readonly bus: EventBus;

  private locationMode: LocationMode = 'ship';
  private currentZoneLabel = 'Палуба «Меридиана»';
  private currentSurface: 'stone' | 'wood' = 'wood';

  // Coordinates: ship-local when locationMode === 'ship', world-space when locationMode === 'land'
  private readonly localPos = new THREE.Vector3();
  private readonly velocity = new THREE.Vector3();
  private heading = 0; // 0 = facing -Z (in ship-local on ship, or world -Z on land)
  private grounded = true;
  private footstepTimer = 0;

  private currentTarget: THREE.Object3D | null = null;
  private transition: GangwayTransition | null = null;

  private readonly spawnPos = new THREE.Vector3(-1.18, MeridianShip.MAIN_DECK_Y, 3.15);
  private readonly tmpTargetWorld = new THREE.Vector3();
  private readonly tmpHeroWorld = new THREE.Vector3();
  private readonly motionCtx: CharacterMotionContext = {
    state: 'idle',
    speedNorm: 0,
    turnRateRad: 0,
    justLanded: false,
    gazeTargetWorld: null,
  };

  constructor(
    model: ICharacterModel,
    ship: MeridianShip,
    worldRoot: THREE.Scene,
    district: PortCalderaDistrict,
    bus: EventBus
  ) {
    this.model = model;
    this.ship = ship;
    this.worldRoot = worldRoot;
    this.district = district;
    this.bus = bus;

    this.ship.root.add(this.model.root);
    this.resetPosition();
  }

  public getLocationMode(): LocationMode {
    return this.locationMode;
  }

  public getCurrentZoneLabel(): string {
    return this.currentZoneLabel;
  }

  public isTransitioning(): boolean {
    return this.transition !== null;
  }

  public setTarget(target: THREE.Object3D | null): void {
    this.currentTarget = target;
  }

  public getTarget(): THREE.Object3D | null {
    return this.currentTarget;
  }

  public resetPosition(): void {
    this.transition = null;
    this.currentTarget = null;
    if (this.locationMode !== 'ship') {
      this.locationMode = 'ship';
      this.ship.root.add(this.model.root);
      this.currentZoneLabel = 'Палуба «Меридиана»';
      this.bus.emit('location:changed', { mode: 'ship', zoneLabel: this.currentZoneLabel });
    }
    this.localPos.copy(this.spawnPos);
    this.velocity.set(0, 0, 0);
    this.heading = 0;
    this.grounded = true;
    this.currentSurface = 'wood';
    this.syncModelTransform();
  }

  public resetLandPosition(): void {
    this.setLandWorldPosition(
      PortCalderaDistrict.PIER_SPAWN_POS.x,
      PortCalderaDistrict.PIER_SPAWN_POS.y,
      PortCalderaDistrict.PIER_SPAWN_POS.z,
      PortCalderaDistrict.PIER_SPAWN_YAW
    );
  }

  public setLocalPosition(x: number, y: number, z: number, heading?: number): void {
    this.transition = null;
    if (this.locationMode !== 'ship') {
      this.locationMode = 'ship';
      this.ship.root.add(this.model.root);
    }
    const resolved = this.ship.resolveWalkablePosition(this.spawnPos.x, this.spawnPos.z, x, z, y, 0.42);
    this.localPos.set(resolved.x, Math.max(resolved.deck.height, y), resolved.z);
    if (heading !== undefined && Number.isFinite(heading)) {
      this.heading = heading;
    }
    this.velocity.set(0, 0, 0);
    this.grounded = true;
    this.currentSurface = 'wood';
    this.currentZoneLabel = 'Палуба «Меридиана»';
    this.syncModelTransform();
  }

  public setLandWorldPosition(x: number, y: number, z: number, heading?: number): void {
    this.transition = null;
    const prevMode = this.locationMode;
    this.locationMode = 'land';
    if (this.model.root.parent !== this.worldRoot) {
      this.worldRoot.add(this.model.root);
    }
    const resolved = this.district.resolveWalkablePosition(x, z, x, z, Math.max(y, 2.5), 0.42);
    this.localPos.set(resolved.x, resolved.height, resolved.z);
    if (heading !== undefined && Number.isFinite(heading)) {
      this.heading = heading;
    }
    this.velocity.set(0, 0, 0);
    this.grounded = true;
    this.currentSurface = resolved.surface;
    this.currentZoneLabel = resolved.zoneLabel;
    this.syncModelTransform();
    if (prevMode !== 'land') {
      this.bus.emit('location:changed', { mode: 'land', zoneLabel: this.currentZoneLabel });
    }
  }

  /**
   * Starts a short, realistic animated gangway crossing between Meridian's starboard waist
   * and the Main Expedition Berth (re-parenting the SAME hero model smoothly).
   */
  public beginGangwayTransition(toLand: boolean, onComplete: () => void): boolean {
    if (this.transition) return false;
    const waypoints = this.district.getGangwayTraversalPoints(this.ship.root, toLand);
    if (waypoints.length < 2) return false;

    // Move hero root into world-space for the smooth gangplank walk
    if (this.model.root.parent !== this.worldRoot) {
      this.worldRoot.add(this.model.root);
    }
    this.velocity.set(0, 0, 0);
    this.grounded = true;
    this.bus.emit('audio:sfx', { effect: 'gangway' });

    this.transition = {
      toLand,
      waypoints,
      elapsed: 0,
      duration: 1.35,
      onComplete,
    };
    return true;
  }

  public getLocalPosition(target = new THREE.Vector3()): THREE.Vector3 {
    return target.copy(this.localPos);
  }

  public getWorldPosition(target = new THREE.Vector3()): THREE.Vector3 {
    if (this.transition) {
      return target.copy(this.model.root.position);
    }
    if (this.locationMode === 'land') {
      return target.copy(this.localPos);
    }
    return this.ship.root.localToWorld(target.copy(this.localPos));
  }

  public getEyeWorldPosition(target = new THREE.Vector3()): THREE.Vector3 {
    if (this.transition) {
      return target.set(
        this.model.root.position.x,
        this.model.root.position.y + 1.65,
        this.model.root.position.z
      );
    }
    if (this.locationMode === 'land') {
      return target.set(this.localPos.x, this.localPos.y + 1.65, this.localPos.z);
    }
    return this.ship.root.localToWorld(
      target.set(this.localPos.x, this.localPos.y + 1.65, this.localPos.z)
    );
  }

  public getFaceWorldPosition(target = new THREE.Vector3()): THREE.Vector3 {
    return this.model.getFaceWorldPosition(target);
  }

  public getHeading(): number {
    return this.heading;
  }

  public getWorldHeading(): number {
    if (this.locationMode === 'land' || this.transition) {
      return this.model.root.rotation.y;
    }
    return this.ship.root.rotation.y + this.heading;
  }

  public setGazeTarget(worldTarget: THREE.Vector3 | null): void {
    this.motionCtx.gazeTargetWorld = worldTarget;
  }

  public updateAtHelm(rudderNormalized: number, elapsed: number, dt: number): void {
    const helmStandX = 0;
    const helmStandY = MeridianShip.QUARTERDECK_Y;
    const helmStandZ = 8.76;

    const blend = 1 - Math.exp(-8.5 * dt);
    this.localPos.x = THREE.MathUtils.lerp(this.localPos.x, helmStandX, blend);
    this.localPos.y = THREE.MathUtils.lerp(this.localPos.y, helmStandY, blend);
    this.localPos.z = THREE.MathUtils.lerp(this.localPos.z, helmStandZ, blend);
    this.velocity.set(0, 0, 0);
    this.grounded = true;

    const targetHeading = -rudderNormalized * 0.16;
    let delta = targetHeading - this.heading;
    while (delta > Math.PI) delta -= Math.PI * 2;
    while (delta < -Math.PI) delta += Math.PI * 2;
    this.heading += delta * blend;

    this.syncModelTransform();

    this.motionCtx.state = 'idle';
    this.motionCtx.speedNorm = 0;
    this.motionCtx.turnRateRad = -rudderNormalized * 0.25;
    this.motionCtx.justLanded = false;
    this.motionCtx.gazeTargetWorld = null;
    this.model.updateAnimation(this.motionCtx, elapsed, dt);
    this.ship.root.updateMatrixWorld(false);
  }

  public update(
    input: MovementInput,
    cameraYaw: number,
    elapsed: number,
    dt: number,
    dynamicNpcCircles: readonly DynamicCircleObstacle[] = []
  ): void {
    // 1. Handle animated gangplank disembarkation / re-boarding walk
    if (this.transition) {
      this.updateGangwayTransition(elapsed, dt);
      return;
    }

    const targetSpeed = input.sprint ? RUN_SPEED : WALK_SPEED;
    const refFrameYaw = this.locationMode === 'ship' ? this.ship.root.rotation.y : 0;
    const localCamYaw = cameraYaw - refFrameYaw;

    // Horizontal forwardXZ & rightXZ vectors derived from cameraYaw (Mouse 3.txt)
    const camFwdX = -Math.sin(localCamYaw);
    const camFwdZ = -Math.cos(localCamYaw);
    const camRightX = Math.cos(localCamYaw);
    const camRightZ = -Math.sin(localCamYaw);

    let desiredVx = 0;
    let desiredVz = 0;
    let turnRateRad = 0;

    if (input.controlScheme === 'wow_mouse') {
      if (this.currentTarget) {
        // Locked target rule (Mouse 3.txt #4): face target smoothly on XZ, A/D strafes around target!
        this.currentTarget.getWorldPosition(this.tmpTargetWorld);
        this.getWorldPosition(this.tmpHeroWorld);
        const dxW = this.tmpTargetWorld.x - this.tmpHeroWorld.x;
        const dzW = this.tmpTargetWorld.z - this.tmpHeroWorld.z;
        const targetWorldYaw = Math.atan2(-dxW, -dzW);
        const desiredLocalYaw = targetWorldYaw - refFrameYaw;
        const step = this.computeShortestYawStep(this.heading, desiredLocalYaw, Math.min(1, dt * 10));
        this.heading += step;
        turnRateRad = step / Math.max(0.001, dt);

        const moveLen = Math.hypot(input.forward, input.right);
        if (moveLen > 0.01) {
          const nf = input.forward / moveLen;
          const nr = input.right / moveLen;
          const tFwdX = -Math.sin(desiredLocalYaw);
          const tFwdZ = -Math.cos(desiredLocalYaw);
          const tRightX = Math.cos(desiredLocalYaw);
          const tRightZ = -Math.sin(desiredLocalYaw);
          desiredVx = (tFwdX * nf + tRightX * nr) * targetSpeed;
          desiredVz = (tFwdZ * nf + tRightZ * nr) * targetSpeed;
        }
      } else if (input.rightMouseDown) {
        // RMB held (alone OR with LMB autorun): align character body with camera forwardXZ, A/D strafes!
        const step = this.computeShortestYawStep(this.heading, localCamYaw, Math.min(1, dt * 16));
        this.heading += step;
        turnRateRad = step / Math.max(0.001, dt);

        const moveLen = Math.hypot(input.forward, input.right);
        if (moveLen > 0.01) {
          const nf = input.forward / moveLen;
          const nr = input.right / moveLen;
          desiredVx = (camFwdX * nf + camRightX * nr) * targetSpeed;
          desiredVz = (camFwdZ * nf + camRightZ * nr) * targetSpeed;
        }
      } else {
        // No RMB held (LMB-only orbit OR keyboard only):
        // - LMB drag does NOT rotate character body
        // - A/D rotates character heading smoothly
        // - W/S moves forward/backward along character's own facing!
        if (Math.abs(input.right) > 0.01) {
          const yawDelta = -input.right * KEYBOARD_TURN_RATE * dt;
          this.heading += yawDelta;
          turnRateRad = yawDelta / Math.max(0.001, dt);
        }
        if (Math.abs(input.forward) > 0.01) {
          const bodyFwdX = -Math.sin(this.heading);
          const bodyFwdZ = -Math.cos(this.heading);
          const backFactor = input.forward < 0 ? 0.68 : 1.0;
          desiredVx = bodyFwdX * input.forward * targetSpeed * backFactor;
          desiredVz = bodyFwdZ * input.forward * targetSpeed * backFactor;
        }
      }
    } else {
      // Classic mode: camera-relative WASD with character turning into velocity
      const moveLen = Math.hypot(input.forward, input.right);
      if (moveLen > 0.01) {
        const nf = input.forward / moveLen;
        const nr = input.right / moveLen;
        const dirX = camFwdX * nf + camRightX * nr;
        const dirZ = camFwdZ * nf + camRightZ * nr;
        desiredVx = dirX * targetSpeed;
        desiredVz = dirZ * targetSpeed;

        const targetHeading = Math.atan2(-dirX, -dirZ);
        const step = this.computeShortestYawStep(this.heading, targetHeading, Math.min(1, dt * 9.5));
        this.heading += step;
        turnRateRad = step / Math.max(0.001, dt);
      }
    }

    const accel = this.grounded ? 12.5 : 4.5;
    const blend = Math.min(1, dt * accel);
    this.velocity.x = THREE.MathUtils.lerp(this.velocity.x, desiredVx, blend);
    this.velocity.z = THREE.MathUtils.lerp(this.velocity.z, desiredVz, blend);

    // Jump impulse on Space
    if (input.jumpPressed && this.grounded) {
      this.velocity.y = JUMP_VELOCITY;
      this.grounded = false;
      this.bus.emit('audio:sfx', { effect: this.currentSurface === 'stone' ? 'stone_step' : 'footstep' });
    }

    // Gravity
    this.velocity.y += GRAVITY * dt;

    // Horizontal motion + surface-aware collision resolution (Ship deck OR Port Caldera land)
    const nextX = this.localPos.x + this.velocity.x * dt;
    const nextZ = this.localPos.z + this.velocity.z * dt;
    let groundY: number;

    if (this.locationMode === 'ship') {
      const resolved = this.ship.resolveWalkablePosition(
        this.localPos.x,
        this.localPos.z,
        nextX,
        nextZ,
        this.localPos.y
      );
      this.localPos.x = resolved.x;
      this.localPos.z = resolved.z;
      groundY = resolved.deck.height;
      this.currentSurface = 'wood';
    } else {
      const resolved = this.district.resolveWalkablePosition(
        this.localPos.x,
        this.localPos.z,
        nextX,
        nextZ,
        this.localPos.y,
        0.42,
        dynamicNpcCircles
      );
      this.localPos.x = resolved.x;
      this.localPos.z = resolved.z;
      groundY = resolved.height;
      this.currentSurface = resolved.surface;
      if (resolved.zoneLabel !== this.currentZoneLabel) {
        this.currentZoneLabel = resolved.zoneLabel;
        this.bus.emit('location:changed', { mode: 'land', zoneLabel: this.currentZoneLabel });
      }
    }

    // Vertical integration & crisp stair/ramp grounding
    const nextY = this.localPos.y + this.velocity.y * dt;
    let justLanded = false;

    if (nextY <= groundY) {
      if (!this.grounded && this.velocity.y < -1.8) {
        justLanded = true;
        this.bus.emit('audio:sfx', { effect: this.currentSurface === 'stone' ? 'stone_step' : 'footstep' });
      }
      this.localPos.y = groundY;
      this.velocity.y = 0;
      this.grounded = true;
    } else if (this.grounded && nextY - groundY < 0.34 && this.velocity.y <= 0) {
      // Glue smoothly when walking down steps & ramps
      this.localPos.y = groundY;
      this.velocity.y = 0;
    } else {
      this.localPos.y = nextY;
      this.grounded = false;
    }

    this.syncModelTransform();

    // Locomotion animation state & surface-matched footsteps
    const horizSpeed = Math.hypot(this.velocity.x, this.velocity.z);
    let animState: CharacterAnimState = 'idle';
    if (!this.grounded) {
      animState = 'jump';
    } else if (horizSpeed > 4.0) {
      animState = 'run';
    } else if (horizSpeed > 0.18) {
      animState = 'walk';
    }

    if (this.grounded && horizSpeed > 0.35) {
      this.footstepTimer -= dt * (animState === 'run' ? 2.85 : 1.9);
      if (this.footstepTimer <= 0) {
        this.footstepTimer = 1;
        this.bus.emit('audio:sfx', {
          effect: this.currentSurface === 'stone' ? 'stone_step' : 'footstep',
        });
      }
    } else {
      this.footstepTimer = 0.25;
    }

    this.motionCtx.state = animState;
    this.motionCtx.speedNorm = horizSpeed / WALK_SPEED;
    this.motionCtx.turnRateRad = turnRateRad;
    this.motionCtx.justLanded = justLanded;

    this.model.updateAnimation(this.motionCtx, elapsed, dt);
    if (this.locationMode === 'ship') {
      this.ship.root.updateMatrixWorld(false);
    } else {
      this.model.root.updateMatrixWorld(false);
    }
  }

  private updateGangwayTransition(elapsed: number, dt: number): void {
    const tr = this.transition!;
    tr.elapsed += dt;
    const progress = THREE.MathUtils.clamp(tr.elapsed / tr.duration, 0, 1);
    const segCount = tr.waypoints.length - 1;
    const scaled = progress * segCount;
    const segIdx = Math.min(segCount - 1, Math.floor(scaled));
    const localT = scaled - segIdx;
    const p0 = tr.waypoints[segIdx]!;
    const p1 = tr.waypoints[segIdx + 1]!;

    this.model.root.position.lerpVectors(p0, p1, localT);
    const dx = p1.x - p0.x;
    const dz = p1.z - p0.z;
    if (Math.hypot(dx, dz) > 0.02) {
      const targetYaw = Math.atan2(-dx, -dz);
      this.model.root.rotation.y += this.computeShortestYawStep(
        this.model.root.rotation.y,
        targetYaw,
        Math.min(1, dt * 12)
      );
    }

    this.footstepTimer -= dt * 2.2;
    if (this.footstepTimer <= 0) {
      this.footstepTimer = 1;
      this.bus.emit('audio:sfx', { effect: 'footstep' });
    }

    this.motionCtx.state = 'walk';
    this.motionCtx.speedNorm = 0.85;
    this.motionCtx.turnRateRad = 0;
    this.motionCtx.justLanded = false;
    this.motionCtx.gazeTargetWorld = null;
    this.model.updateAnimation(this.motionCtx, elapsed, dt);
    this.model.root.updateMatrixWorld(false);

    if (progress >= 1) {
      const doneCb = tr.onComplete;
      const toLand = tr.toLand;
      this.transition = null;
      if (toLand) {
        this.setLandWorldPosition(
          PortCalderaDistrict.PIER_SPAWN_POS.x,
          PortCalderaDistrict.PIER_SPAWN_POS.y,
          PortCalderaDistrict.PIER_SPAWN_POS.z,
          PortCalderaDistrict.PIER_SPAWN_YAW
        );
      } else {
        this.setLocalPosition(
          PortCalderaDistrict.SHIP_GANGWAY_LOCAL.x,
          PortCalderaDistrict.SHIP_GANGWAY_LOCAL.y,
          PortCalderaDistrict.SHIP_GANGWAY_LOCAL.z,
          Math.PI * 0.5
        );
        this.bus.emit('location:changed', { mode: 'ship', zoneLabel: 'Палуба «Меридиана»' });
      }
      doneCb();
    }
  }

  private computeShortestYawStep(current: number, target: number, factor: number): number {
    let delta = target - current;
    while (delta > Math.PI) delta -= Math.PI * 2;
    while (delta < -Math.PI) delta += Math.PI * 2;
    return delta * factor;
  }

  private syncModelTransform(): void {
    this.model.root.position.copy(this.localPos);
    this.model.root.rotation.y = this.heading;
  }
}
