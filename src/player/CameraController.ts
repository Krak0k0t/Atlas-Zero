import * as THREE from 'three';
import type { EventBus } from '../core/EventBus';
import type { CameraMode, GameSettings } from '../core/types';
import type { MeridianShip } from '../scene/MeridianShip';
import type { PortCalderaDistrict } from '../scene/PortCalderaDistrict';
import type { CharacterController } from './CharacterController';

const MIN_PITCH = -0.58;
const MAX_PITCH = 0.92;
const MIN_DISTANCE = 1.35;
const MAX_DISTANCE = 6.6;
const PORTRAIT_MIN_DIST = 0.52;
const PORTRAIT_MAX_DIST = 2.45;

export class CameraController {
  public readonly camera: THREE.PerspectiveCamera;
  private readonly character: CharacterController;
  private readonly ship: MeridianShip;
  private readonly district: PortCalderaDistrict;
  private readonly bus: EventBus;

  private mode: CameraMode;
  private baseFov: number;
  private sensitivity: number;
  private invertY: boolean;

  // Yaw = 0 looks straight toward -Z (ship bow, sparkling ocean, ancient coastal city)
  private targetYaw = -0.06;
  private targetPitch = 0.14;
  private currentYaw = -0.06;
  private currentPitch = 0.14;

  private targetDistance = 3.25;
  private currentDistance = 3.25;

  // Hero Portrait / Close-Up inspection orbit state (C key)
  private portraitYawOffset = 0.24; // Flattering 3/4 Rembrandt light angle facing hero's face
  private portraitPitch = 0.04;
  private portraitTargetDist = 0.78;
  private portraitCurrentDist = 0.78;

  private spyglassActive = false;
  private spyglassYaw = -0.22;
  private spyglassPitch = 0.08;

  // Sailing Helm Camera state (cinematic over-stern chase/orbit camera when steering the Meridian)
  private sailingHelmActive = false;
  private sailingYawOffset = 0;
  private sailingPitch = 0.24;
  private sailingTargetDist = 14.5;
  private sailingCurrentDist = 14.5;
  private readonly tmpShipWorld = new THREE.Vector3();

  // Pre-allocated scratch vectors (ZERO per-frame heap allocations in update loop)
  private readonly smoothedTarget = new THREE.Vector3();
  private readonly desiredCameraPos = new THREE.Vector3();
  private readonly smoothedCameraPos = new THREE.Vector3();
  private readonly shipLocalProbe = new THREE.Vector3();
  private readonly tmpEyeWorld = new THREE.Vector3();
  private readonly tmpFaceWorld = new THREE.Vector3();
  private readonly tmpPivotWorld = new THREE.Vector3();
  private readonly tmpLookDir = new THREE.Vector3();
  private readonly tmpLookAt = new THREE.Vector3();
  private readonly raycaster = new THREE.Raycaster();
  private readonly rayDir = new THREE.Vector3();
  private initialized = false;

  private readonly unsubs: Array<() => void> = [];

  constructor(
    aspect: number,
    character: CharacterController,
    ship: MeridianShip,
    district: PortCalderaDistrict,
    bus: EventBus,
    settings: GameSettings
  ) {
    this.character = character;
    this.ship = ship;
    this.district = district;
    this.bus = bus;

    this.mode = settings.cameraMode;
    this.baseFov = settings.fov;
    this.sensitivity = settings.mouseSensitivity;
    this.invertY = settings.invertY;

    this.camera = new THREE.PerspectiveCamera(this.baseFov, aspect, 0.08, 5200);
    // Align initial deck camera with the ship's current heading (essential after restoring mid-voyage saves)
    const initialShipYaw = this.ship.root.rotation.y - 0.06;
    this.targetYaw = initialShipYaw;
    this.currentYaw = initialShipYaw;
    this.applyModeVisibility();

    this.unsubs.push(
      bus.on('settings:changed', ({ settings: next }) => {
        this.baseFov = next.fov;
        this.sensitivity = next.mouseSensitivity;
        this.invertY = next.invertY;
        if (this.mode !== next.cameraMode) {
          this.mode = next.cameraMode;
          if (this.mode === 'hero_closeup') {
            this.portraitYawOffset = 0.24;
            this.portraitPitch = 0.04;
            this.portraitTargetDist = 0.78;
          }
          this.applyModeVisibility();
        }
      })
    );
  }

  public getMode(): CameraMode {
    return this.mode;
  }

  public getYaw(): number {
    return this.currentYaw;
  }

  public getTargetYaw(): number {
    return this.targetYaw;
  }

  public getCameraAngles(): { yaw: number; pitch: number; distance: number } {
    return {
      yaw: this.currentYaw,
      pitch: this.currentPitch,
      distance: this.currentDistance,
    };
  }

  public alignBehindCharacter(distance?: number): void {
    this.targetYaw = this.character.getWorldHeading();
    this.targetPitch = 0.17;
    if (distance !== undefined) {
      this.targetDistance = THREE.MathUtils.clamp(distance, MIN_DISTANCE, MAX_DISTANCE);
    }
  }

  /** Compass heading in degrees (0 = North/-Z, 90 = East/+X, 180 = South/+Z, 270 = West/-X) */
  public getCompassDegrees(): number {
    if (this.sailingHelmActive) {
      const yaw = this.ship.root.rotation.y;
      return (((-THREE.MathUtils.radToDeg(yaw)) % 360) + 360) % 360;
    }
    const yaw = this.spyglassActive ? this.spyglassYaw + this.ship.root.rotation.y : this.currentYaw;
    return (((-THREE.MathUtils.radToDeg(yaw)) % 360) + 360) % 360;
  }

  public isSailingHelmActive(): boolean {
    return this.sailingHelmActive;
  }

  public setSailingHelmMode(active: boolean): void {
    if (this.sailingHelmActive === active) return;
    this.sailingHelmActive = active;
    if (active) {
      this.spyglassActive = false;
      this.sailingYawOffset = 0;
      this.sailingPitch = 0.27;
      this.sailingTargetDist = 16.2;
      this.character.model.setVisible(true);
    } else {
      // Align third-person camera behind the ship's current heading on exit
      this.targetYaw = this.ship.root.rotation.y;
      this.currentYaw = this.targetYaw;
      this.applyModeVisibility();
    }
  }

  public isSpyglassActive(): boolean {
    return this.spyglassActive;
  }

  public setSpyglassActive(active: boolean): void {
    if (this.spyglassActive === active) return;
    this.spyglassActive = active;
    if (active) {
      this.spyglassYaw = -0.22;
      this.spyglassPitch = 0.08;
      this.character.model.setVisible(false);
    } else {
      this.applyModeVisibility();
    }
    this.bus.emit('spyglass:changed', {
      active,
      targetName: active ? 'Побережье Эйдора · Гавань Кальдеры' : undefined,
    });
  }

  /** Allows fine-tuning portrait distance/angle (e.g., macro face inspection vs full body) */
  public setPortraitFraming(distance: number, yawOffset = 0.24, pitch = 0.04): void {
    this.portraitTargetDist = THREE.MathUtils.clamp(distance, PORTRAIT_MIN_DIST, PORTRAIT_MAX_DIST);
    this.portraitCurrentDist = this.portraitTargetDist;
    this.portraitYawOffset = yawOffset;
    this.portraitPitch = THREE.MathUtils.clamp(pitch, -0.45, 0.55);
  }

  public resetView(): void {
    const baseYaw = this.ship.root.rotation.y - 0.06;
    this.targetYaw = baseYaw;
    this.targetPitch = 0.14;
    this.currentYaw = baseYaw;
    this.currentPitch = 0.14;
    this.targetDistance = 3.25;
    this.currentDistance = 3.25;
    this.portraitYawOffset = 0.24;
    this.portraitPitch = 0.04;
    this.portraitTargetDist = 0.78;
    this.initialized = false;
  }

  public setAspect(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  public applyLookInput(dx: number, dy: number, zoomDelta: number): void {
    const sens = (this.spyglassActive ? 0.00085 : 0.0023) * this.sensitivity;
    const ySign = this.invertY ? -1 : 1;

    if (this.spyglassActive) {
      this.spyglassYaw = THREE.MathUtils.clamp(this.spyglassYaw - dx * sens, -0.95, 0.95);
      this.spyglassPitch = THREE.MathUtils.clamp(this.spyglassPitch + dy * sens * ySign, -0.22, 0.38);
      return;
    }

    if (this.sailingHelmActive) {
      this.sailingYawOffset -= dx * sens;
      this.sailingPitch = THREE.MathUtils.clamp(
        this.sailingPitch + dy * sens * ySign,
        0.04,
        0.72
      );
      if (zoomDelta !== 0) {
        this.sailingTargetDist = THREE.MathUtils.clamp(
          this.sailingTargetDist + zoomDelta * 1.4,
          8.5,
          26.0
        );
      }
      return;
    }

    if (this.mode === 'hero_closeup') {
      this.portraitYawOffset -= dx * sens;
      this.portraitPitch = THREE.MathUtils.clamp(
        this.portraitPitch + dy * sens * ySign,
        -0.42,
        0.55
      );
      if (zoomDelta !== 0) {
        this.portraitTargetDist = THREE.MathUtils.clamp(
          this.portraitTargetDist + zoomDelta * 0.32,
          PORTRAIT_MIN_DIST,
          PORTRAIT_MAX_DIST
        );
      }
      return;
    }

    this.targetYaw -= dx * sens;
    this.targetPitch = THREE.MathUtils.clamp(
      this.targetPitch + dy * sens * ySign,
      MIN_PITCH,
      MAX_PITCH
    );

    if (this.mode === 'third_person' && zoomDelta !== 0) {
      this.targetDistance = THREE.MathUtils.clamp(
        this.targetDistance + zoomDelta,
        MIN_DISTANCE,
        MAX_DISTANCE
      );
    }
  }

  public update(dt: number): void {
    const smoothAngle = 1 - Math.exp(-16 * dt);
    const smoothPos = 1 - Math.exp(-12 * dt);

    // Smooth cinema FOV transitions: normal <-> portrait lens <-> spyglass <-> wide sailing chase view
    const desiredFov = this.spyglassActive
      ? 21
      : this.sailingHelmActive
      ? Math.min(78, this.baseFov + 4)
      : this.mode === 'hero_closeup'
      ? 38
      : this.baseFov;
    if (Math.abs(this.camera.fov - desiredFov) > 0.05) {
      this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, desiredFov, 1 - Math.exp(-9 * dt));
      this.camera.updateProjectionMatrix();
    }

    if (this.sailingHelmActive) {
      // Smoothly follow behind and above the Meridian's stern, showcasing sails, bow foam, wake & horizon
      this.sailingCurrentDist = THREE.MathUtils.lerp(
        this.sailingCurrentDist,
        this.sailingTargetDist,
        1 - Math.exp(-6 * dt)
      );
      // Gently re-center user yaw offset very slowly only if tiny; otherwise honor player orbit angle
      const shipHeading = this.ship.root.rotation.y;
      const worldYaw = shipHeading + this.sailingYawOffset;

      // Focus point slightly forward of the quarterdeck so the bow & sea ahead fill the frame cleanly above stern ensign
      this.tmpShipWorld.set(0, 5.4, 0.2);
      this.ship.root.localToWorld(this.tmpShipWorld);

      const horiz = Math.cos(this.sailingPitch) * this.sailingCurrentDist;
      const vert = Math.sin(this.sailingPitch) * this.sailingCurrentDist;

      this.desiredCameraPos.set(
        this.tmpShipWorld.x + Math.sin(worldYaw) * horiz,
        Math.max(3.2, this.tmpShipWorld.y + vert + 1.8),
        this.tmpShipWorld.z + Math.cos(worldYaw) * horiz
      );

      const sailSmooth = 1 - Math.exp(-6.5 * dt);
      if (!this.initialized) {
        this.smoothedTarget.copy(this.tmpShipWorld);
        this.smoothedCameraPos.copy(this.desiredCameraPos);
        this.initialized = true;
      } else {
        this.smoothedTarget.lerp(this.tmpShipWorld, sailSmooth);
        this.smoothedCameraPos.lerp(this.desiredCameraPos, sailSmooth);
      }

      this.camera.position.copy(this.smoothedCameraPos);
      this.camera.lookAt(this.smoothedTarget);
      return;
    }

    if (this.spyglassActive) {
      this.ship.anchors.spyglassLensWorldPos.getWorldPosition(this.tmpEyeWorld);
      this.smoothedCameraPos.lerp(this.tmpEyeWorld, smoothPos);
      this.camera.position.copy(this.smoothedCameraPos);

      const spyWorldYaw = this.spyglassYaw + this.ship.root.rotation.y;
      this.tmpLookDir.set(
        -Math.sin(spyWorldYaw) * Math.cos(this.spyglassPitch),
        Math.sin(this.spyglassPitch),
        -Math.cos(spyWorldYaw) * Math.cos(this.spyglassPitch)
      );
      this.tmpLookAt.copy(this.tmpEyeWorld).addScaledVector(this.tmpLookDir, 120);
      this.camera.lookAt(this.tmpLookAt);
      return;
    }

    if (this.mode === 'hero_closeup') {
      // Portrait / Hero Inspection orbit right in front of the protagonist's sculpted face
      this.portraitCurrentDist = THREE.MathUtils.lerp(
        this.portraitCurrentDist,
        this.portraitTargetDist,
        smoothAngle
      );
      this.character.getFaceWorldPosition(this.tmpFaceWorld);
      // Lower focus target subtly when zoomed out to full body (>1.4m)
      const bodyDrop = THREE.MathUtils.smoothstep(this.portraitCurrentDist, 1.15, 2.35) * 0.42;
      this.tmpPivotWorld.set(
        this.tmpFaceWorld.x,
        this.tmpFaceWorld.y - 0.02 - bodyDrop,
        this.tmpFaceWorld.z
      );

      // Works cleanly on both ship deck and Port Caldera land!
      const frontAngle = this.character.getWorldHeading() + this.portraitYawOffset;
      const horiz = Math.cos(this.portraitPitch) * this.portraitCurrentDist;
      const vert = Math.sin(this.portraitPitch) * this.portraitCurrentDist;

      this.desiredCameraPos.set(
        this.tmpPivotWorld.x - Math.sin(frontAngle) * horiz,
        this.tmpPivotWorld.y + vert,
        this.tmpPivotWorld.z - Math.cos(frontAngle) * horiz
      );

      this.enforceSurfaceClearance(this.desiredCameraPos);
      if (!this.initialized) {
        this.smoothedTarget.copy(this.tmpPivotWorld);
        this.smoothedCameraPos.copy(this.desiredCameraPos);
        this.initialized = true;
      } else {
        this.smoothedTarget.lerp(this.tmpPivotWorld, smoothPos);
        this.smoothedCameraPos.lerp(this.desiredCameraPos, smoothPos);
      }
      this.camera.position.copy(this.smoothedCameraPos);
      this.camera.lookAt(this.smoothedTarget);
      return;
    }

    this.currentYaw = THREE.MathUtils.lerp(this.currentYaw, this.targetYaw, smoothAngle);
    this.currentPitch = THREE.MathUtils.lerp(this.currentPitch, this.targetPitch, smoothAngle);
    this.currentDistance = THREE.MathUtils.lerp(this.currentDistance, this.targetDistance, smoothAngle);

    this.character.getEyeWorldPosition(this.tmpEyeWorld);

    if (this.mode === 'first_person') {
      if (!this.initialized) {
        this.smoothedCameraPos.copy(this.tmpEyeWorld);
        this.initialized = true;
      } else {
        this.smoothedCameraPos.lerp(this.tmpEyeWorld, 1 - Math.exp(-22 * dt));
      }
      this.enforceSurfaceClearance(this.smoothedCameraPos);
      this.camera.position.copy(this.smoothedCameraPos);

      this.tmpLookDir.set(
        -Math.sin(this.currentYaw) * Math.cos(this.currentPitch),
        -Math.sin(this.currentPitch),
        -Math.cos(this.currentYaw) * Math.cos(this.currentPitch)
      );
      this.tmpLookAt.copy(this.smoothedCameraPos).addScaledVector(this.tmpLookDir, 30);
      this.camera.lookAt(this.tmpLookAt);
      return;
    }

    // Third-person cinematic adventure RPG over-the-shoulder orbit camera
    const rightX = Math.cos(this.currentYaw);
    const rightZ = -Math.sin(this.currentYaw);
    const shoulderOffset = THREE.MathUtils.lerp(0.18, 0.36, THREE.MathUtils.smoothstep(this.currentDistance, 1.5, 3.2));

    this.tmpPivotWorld.set(
      this.tmpEyeWorld.x + rightX * shoulderOffset,
      this.tmpEyeWorld.y + 0.04,
      this.tmpEyeWorld.z + rightZ * shoulderOffset
    );

    const horizDist = Math.cos(this.currentPitch) * this.currentDistance;
    const vertDist = Math.sin(this.currentPitch) * this.currentDistance;

    // Camera sits behind the player along (+sin(yaw), +cos(yaw)) so yaw=0 looks forward toward -Z
    this.desiredCameraPos.set(
      this.tmpPivotWorld.x + Math.sin(this.currentYaw) * horizDist,
      this.tmpPivotWorld.y + vertDist,
      this.tmpPivotWorld.z + Math.cos(this.currentYaw) * horizDist
    );

    // Pull camera smoothly inward if hull, cabin bulkhead, masts, or railing lies between pivot and camera
    this.resolveCameraOcclusion(this.tmpPivotWorld, this.desiredCameraPos);

    // Enforce deck, hull & ocean anti-clipping before damping
    this.enforceSurfaceClearance(this.desiredCameraPos);

    if (!this.initialized) {
      this.smoothedTarget.copy(this.tmpPivotWorld);
      this.smoothedCameraPos.copy(this.desiredCameraPos);
      this.initialized = true;
    } else {
      this.smoothedTarget.lerp(this.tmpPivotWorld, smoothPos);
      this.smoothedCameraPos.lerp(this.desiredCameraPos, smoothPos);
    }

    this.enforceSurfaceClearance(this.smoothedCameraPos);
    this.camera.position.copy(this.smoothedCameraPos);
    this.camera.lookAt(this.smoothedTarget);
  }

  private resolveCameraOcclusion(pivot: THREE.Vector3, desiredPos: THREE.Vector3): void {
    const colliders =
      this.character.getLocationMode() === 'land'
        ? this.district.cameraColliders
        : this.ship.cameraColliders;
    if (colliders.length === 0) return;
    this.rayDir.copy(desiredPos).sub(pivot);
    const maxDist = this.rayDir.length();
    if (maxDist < 0.05) return;
    this.rayDir.divideScalar(maxDist);

    this.raycaster.set(pivot, this.rayDir);
    this.raycaster.near = 0.2;
    this.raycaster.far = maxDist;
    const hits = this.raycaster.intersectObjects(colliders, false);
    const nearest = hits[0];
    if (nearest && nearest.distance < maxDist) {
      const safeDist = Math.max(0.85, nearest.distance - 0.35);
      desiredPos.copy(pivot).addScaledVector(this.rayDir, safeDist);
    }
  }

  /**
   * Prevents the camera from ever sinking below the ocean surface, the Meridian's planked decks,
   * or Port Caldera's stone quay / pier / stair surfaces.
   */
  private enforceSurfaceClearance(worldPos: THREE.Vector3): void {
    if (worldPos.y < 1.15) {
      worldPos.y = 1.15;
    }

    if (this.character.getLocationMode() === 'land') {
      const land = this.district.sampleGround(worldPos.x, worldPos.z, worldPos.y + 4.0, 0.45);
      if (land) {
        const minLandY = land.height + 0.42;
        if (worldPos.y < minLandY) {
          worldPos.y = minLandY;
        }
      }
      return;
    }

    this.shipLocalProbe.copy(worldPos);
    this.ship.root.worldToLocal(this.shipLocalProbe);

    const insideShipFootprint =
      this.shipLocalProbe.z >= -13.0 &&
      this.shipLocalProbe.z <= 10.8 &&
      Math.abs(this.shipLocalProbe.x) <= 4.3;

    if (insideShipFootprint) {
      const deckSample = this.ship.sampleDeck(
        THREE.MathUtils.clamp(this.shipLocalProbe.x, -3.2, 3.2),
        THREE.MathUtils.clamp(this.shipLocalProbe.z, -11.5, 9.8)
      );
      const minShipY = deckSample.height + 0.38;
      if (this.shipLocalProbe.y < minShipY) {
        this.shipLocalProbe.y = minShipY;
        this.ship.root.localToWorld(this.shipLocalProbe);
        worldPos.copy(this.shipLocalProbe);
      }
    }
  }

  private applyModeVisibility(): void {
    const showHero = this.mode !== 'first_person' && !this.spyglassActive;
    this.character.model.setVisible(showHero);
  }

  public dispose(): void {
    for (const unsub of this.unsubs) unsub();
    this.unsubs.length = 0;
  }
}
