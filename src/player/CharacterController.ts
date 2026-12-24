import * as THREE from 'three';
import type { EventBus } from '../core/EventBus';
import { MeridianShip } from '../scene/MeridianShip';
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

export class CharacterController {
  public readonly model: ICharacterModel;
  private readonly ship: MeridianShip;
  private readonly bus: EventBus;

  // Ship-local coordinates so the player moves naturally with the anchored deck
  private readonly localPos = new THREE.Vector3();
  private readonly velocity = new THREE.Vector3();
  private heading = 0; // 0 = facing -Z (bow & ancient coastal city)
  private grounded = true;
  private footstepTimer = 0;

  // Spawn on the clear port side of the main deck beside Atlas Zero so walking straight ahead is unobstructed
  private readonly spawnPos = new THREE.Vector3(-1.18, MeridianShip.MAIN_DECK_Y, 3.15);
  private readonly motionCtx: CharacterMotionContext = {
    state: 'idle',
    speedNorm: 0,
    turnRateRad: 0,
    justLanded: false,
    gazeTargetWorld: null,
  };

  constructor(model: ICharacterModel, ship: MeridianShip, bus: EventBus) {
    this.model = model;
    this.ship = ship;
    this.bus = bus;

    // Attach character directly under MeridianShip root for rock-solid deck footing
    this.ship.root.add(this.model.root);
    this.resetPosition();
  }

  public resetPosition(): void {
    this.localPos.copy(this.spawnPos);
    this.velocity.set(0, 0, 0);
    this.heading = 0;
    this.grounded = true;
    this.syncModelTransform();
  }

  public setLocalPosition(x: number, y: number, z: number): void {
    const resolved = this.ship.resolveWalkablePosition(this.spawnPos.x, this.spawnPos.z, x, z, y, 0.42);
    this.localPos.set(resolved.x, Math.max(resolved.deck.height, y), resolved.z);
    this.velocity.set(0, 0, 0);
    this.grounded = true;
    this.syncModelTransform();
  }

  public getLocalPosition(target = new THREE.Vector3()): THREE.Vector3 {
    return target.copy(this.localPos);
  }

  public getWorldPosition(target = new THREE.Vector3()): THREE.Vector3 {
    return this.ship.root.localToWorld(target.copy(this.localPos));
  }

  public getEyeWorldPosition(target = new THREE.Vector3()): THREE.Vector3 {
    return this.ship.root.localToWorld(target.set(this.localPos.x, this.localPos.y + 1.65, this.localPos.z));
  }

  public getFaceWorldPosition(target = new THREE.Vector3()): THREE.Vector3 {
    return this.model.getFaceWorldPosition(target);
  }

  public getHeading(): number {
    return this.heading;
  }

  public setGazeTarget(worldTarget: THREE.Vector3 | null): void {
    this.motionCtx.gazeTargetWorld = worldTarget;
  }

  public updateAtHelm(rudderNormalized: number, elapsed: number, dt: number): void {
    // Position the hero naturally behind the quarterdeck oak wheel facing forward (-Z)
    const helmStandX = 0;
    const helmStandY = MeridianShip.QUARTERDECK_Y;
    const helmStandZ = 8.76;

    const blend = 1 - Math.exp(-8.5 * dt);
    this.localPos.x = THREE.MathUtils.lerp(this.localPos.x, helmStandX, blend);
    this.localPos.y = THREE.MathUtils.lerp(this.localPos.y, helmStandY, blend);
    this.localPos.z = THREE.MathUtils.lerp(this.localPos.z, helmStandZ, blend);
    this.velocity.set(0, 0, 0);
    this.grounded = true;

    // Slight natural captain lean/turn following the wheel spokes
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

  public update(input: MovementInput, cameraYaw: number, elapsed: number, dt: number): void {
    const moveLen = Math.hypot(input.forward, input.right);
    const hasMove = moveLen > 0.01;
    const targetSpeed = input.sprint ? RUN_SPEED : WALK_SPEED;

    let desiredVx = 0;
    let desiredVz = 0;
    let turnRateRad = 0;

    if (hasMove) {
      const nf = input.forward / moveLen;
      const nr = input.right / moveLen;

      // Convert world camera yaw into ship-local yaw so WASD stays camera-aligned at any ship heading!
      const localCamYaw = cameraYaw - this.ship.root.rotation.y;
      const fwdX = -Math.sin(localCamYaw);
      const fwdZ = -Math.cos(localCamYaw);
      const rightX = Math.cos(localCamYaw);
      const rightZ = -Math.sin(localCamYaw);

      const dirX = fwdX * nf + rightX * nr;
      const dirZ = fwdZ * nf + rightZ * nr;

      desiredVx = dirX * targetSpeed;
      desiredVz = dirZ * targetSpeed;

      // Smoothly turn character toward movement direction and compute natural angular bank rate
      const targetHeading = Math.atan2(-dirX, -dirZ);
      let delta = targetHeading - this.heading;
      while (delta > Math.PI) delta -= Math.PI * 2;
      while (delta < -Math.PI) delta += Math.PI * 2;
      const stepYaw = delta * Math.min(1, dt * 9.5);
      this.heading += stepYaw;
      turnRateRad = stepYaw / Math.max(0.001, dt);
    }

    const accel = this.grounded ? 12.5 : 4.5;
    const blend = Math.min(1, dt * accel);
    this.velocity.x = THREE.MathUtils.lerp(this.velocity.x, desiredVx, blend);
    this.velocity.z = THREE.MathUtils.lerp(this.velocity.z, desiredVz, blend);

    // Jump impulse on Space
    if (input.jumpPressed && this.grounded) {
      this.velocity.y = JUMP_VELOCITY;
      this.grounded = false;
      this.bus.emit('audio:sfx', { effect: 'footstep' });
    }

    // Gravity
    this.velocity.y += GRAVITY * dt;

    // Horizontal motion + deck boundary & prop collision resolution
    const nextX = this.localPos.x + this.velocity.x * dt;
    const nextZ = this.localPos.z + this.velocity.z * dt;
    const resolved = this.ship.resolveWalkablePosition(
      this.localPos.x,
      this.localPos.z,
      nextX,
      nextZ,
      this.localPos.y
    );

    this.localPos.x = resolved.x;
    this.localPos.z = resolved.z;

    // Vertical integration & crisp deck landing / smooth stair descent
    const nextY = this.localPos.y + this.velocity.y * dt;
    const groundY = resolved.deck.height;
    let justLanded = false;

    if (nextY <= groundY) {
      if (!this.grounded && this.velocity.y < -1.8) {
        justLanded = true;
        this.bus.emit('audio:sfx', { effect: 'footstep' });
      }
      this.localPos.y = groundY;
      this.velocity.y = 0;
      this.grounded = true;
    } else if (this.grounded && nextY - groundY < 0.28 && this.velocity.y <= 0) {
      // Smoothly glue downward when walking down companionway stairs
      this.localPos.y = groundY;
      this.velocity.y = 0;
    } else {
      this.localPos.y = nextY;
      this.grounded = false;
    }

    this.syncModelTransform();

    // Locomotion animation state & wooden plank footsteps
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
        this.bus.emit('audio:sfx', { effect: 'footstep' });
      }
    } else {
      this.footstepTimer = 0.25;
    }

    this.motionCtx.state = animState;
    this.motionCtx.speedNorm = horizSpeed / WALK_SPEED;
    this.motionCtx.turnRateRad = turnRateRad;
    this.motionCtx.justLanded = justLanded;

    this.model.updateAnimation(this.motionCtx, elapsed, dt);
    this.ship.root.updateMatrixWorld(false);
  }

  private syncModelTransform(): void {
    this.model.root.position.copy(this.localPos);
    this.model.root.rotation.y = this.heading;
  }
}
