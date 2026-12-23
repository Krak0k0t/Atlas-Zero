import * as THREE from 'three';
import type { EventBus } from '../core/EventBus';
import type { CameraMode, GameSettings } from '../core/types';
import type { MeridianShip } from '../scene/MeridianShip';
import type { CharacterController } from './CharacterController';

const MIN_PITCH = -0.58;
const MAX_PITCH = 0.92;
const MIN_DISTANCE = 2.4;
const MAX_DISTANCE = 6.6;

export class CameraController {
  public readonly camera: THREE.PerspectiveCamera;
  private readonly character: CharacterController;
  private readonly ship: MeridianShip;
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

  private spyglassActive = false;
  private spyglassYaw = -0.22; // Aimed at the ancient coastal city & aqueduct across the bay
  private spyglassPitch = 0.08;

  private readonly smoothedTarget = new THREE.Vector3();
  private readonly desiredCameraPos = new THREE.Vector3();
  private readonly smoothedCameraPos = new THREE.Vector3();
  private readonly shipLocalProbe = new THREE.Vector3();
  private readonly tmpVec = new THREE.Vector3();
  private readonly raycaster = new THREE.Raycaster();
  private readonly rayDir = new THREE.Vector3();
  private initialized = false;

  private readonly unsubs: Array<() => void> = [];

  constructor(
    aspect: number,
    character: CharacterController,
    ship: MeridianShip,
    bus: EventBus,
    settings: GameSettings
  ) {
    this.character = character;
    this.ship = ship;
    this.bus = bus;

    this.mode = settings.cameraMode;
    this.baseFov = settings.fov;
    this.sensitivity = settings.mouseSensitivity;
    this.invertY = settings.invertY;

    this.camera = new THREE.PerspectiveCamera(this.baseFov, aspect, 0.12, 5200);
    this.applyModeVisibility();

    this.unsubs.push(
      bus.on('settings:changed', ({ settings: next }) => {
        this.baseFov = next.fov;
        this.sensitivity = next.mouseSensitivity;
        this.invertY = next.invertY;
        if (this.mode !== next.cameraMode) {
          this.mode = next.cameraMode;
          this.applyModeVisibility();
        }
      })
    );
  }

  public getYaw(): number {
    return this.currentYaw;
  }

  /** Compass heading in degrees (0 = North/-Z, 90 = East/+X, 180 = South/+Z, 270 = West/-X) */
  public getCompassDegrees(): number {
    const yaw = this.spyglassActive ? this.spyglassYaw : this.currentYaw;
    // yaw > 0 turns left (West), yaw < 0 turns right (East)
    const deg = ((-THREE.MathUtils.radToDeg(yaw)) % 360 + 360) % 360;
    return deg;
  }

  public isSpyglassActive(): boolean {
    return this.spyglassActive;
  }

  public setSpyglassActive(active: boolean): void {
    if (this.spyglassActive === active) return;
    this.spyglassActive = active;
    if (active) {
      this.spyglassYaw = -0.22; // Centered on Caldera & Grand Citadel across the bay
      this.spyglassPitch = 0.06;
      this.character.model.setVisible(false);
    } else {
      this.applyModeVisibility();
    }
    this.bus.emit('spyglass:changed', {
      active,
      targetName: active ? 'Побережье Эйдора · Гавань Кальдеры' : undefined,
    });
  }

  public resetView(): void {
    this.targetYaw = -0.06;
    this.targetPitch = 0.14;
    this.currentYaw = -0.06;
    this.currentPitch = 0.14;
    this.targetDistance = 3.25;
    this.currentDistance = 3.25;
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

    // Smooth FOV transition (normal <-> spyglass telephoto zoom)
    const desiredFov = this.spyglassActive ? 21 : this.baseFov;
    if (Math.abs(this.camera.fov - desiredFov) > 0.05) {
      this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, desiredFov, 1 - Math.exp(-9 * dt));
      this.camera.updateProjectionMatrix();
    }

    if (this.spyglassActive) {
      const lensWorld = this.ship.anchors.spyglassLensWorldPos.getWorldPosition(this.tmpVec);
      this.smoothedCameraPos.lerp(lensWorld, smoothPos);
      this.camera.position.copy(this.smoothedCameraPos);

      const lookDir = new THREE.Vector3(
        -Math.sin(this.spyglassYaw) * Math.cos(this.spyglassPitch),
        Math.sin(this.spyglassPitch),
        -Math.cos(this.spyglassYaw) * Math.cos(this.spyglassPitch)
      );
      this.camera.lookAt(lensWorld.clone().add(lookDir.multiplyScalar(120)));
      return;
    }

    this.currentYaw = THREE.MathUtils.lerp(this.currentYaw, this.targetYaw, smoothAngle);
    this.currentPitch = THREE.MathUtils.lerp(this.currentPitch, this.targetPitch, smoothAngle);
    this.currentDistance = THREE.MathUtils.lerp(this.currentDistance, this.targetDistance, smoothAngle);

    const eyeWorld = this.character.getEyeWorldPosition(this.tmpVec);

    if (this.mode === 'first_person') {
      if (!this.initialized) {
        this.smoothedCameraPos.copy(eyeWorld);
        this.initialized = true;
      } else {
        this.smoothedCameraPos.lerp(eyeWorld, 1 - Math.exp(-22 * dt));
      }
      this.enforceSurfaceClearance(this.smoothedCameraPos);
      this.camera.position.copy(this.smoothedCameraPos);

      const lookDir = new THREE.Vector3(
        -Math.sin(this.currentYaw) * Math.cos(this.currentPitch),
        -Math.sin(this.currentPitch),
        -Math.cos(this.currentYaw) * Math.cos(this.currentPitch)
      );
      this.camera.lookAt(this.smoothedCameraPos.clone().add(lookDir.multiplyScalar(30)));
      return;
    }

    // Third-person cinematic adventure RPG over-the-shoulder orbit camera
    const rightX = Math.cos(this.currentYaw);
    const rightZ = -Math.sin(this.currentYaw);
    const shoulderOffset = 0.36;

    const pivotWorld = new THREE.Vector3(
      eyeWorld.x + rightX * shoulderOffset,
      eyeWorld.y + 0.08,
      eyeWorld.z + rightZ * shoulderOffset
    );

    const horizDist = Math.cos(this.currentPitch) * this.currentDistance;
    const vertDist = Math.sin(this.currentPitch) * this.currentDistance;

    // Camera sits behind the player along (+sin(yaw), +cos(yaw)) so yaw=0 looks forward toward -Z
    this.desiredCameraPos.set(
      pivotWorld.x + Math.sin(this.currentYaw) * horizDist,
      pivotWorld.y + vertDist,
      pivotWorld.z + Math.cos(this.currentYaw) * horizDist
    );

    // Pull camera smoothly inward if hull, cabin bulkhead, or quarterdeck railing lies between pivot and camera
    this.resolveCameraOcclusion(pivotWorld, this.desiredCameraPos);

    // Enforce deck, hull & ocean anti-clipping before damping
    this.enforceSurfaceClearance(this.desiredCameraPos);

    if (!this.initialized) {
      this.smoothedTarget.copy(pivotWorld);
      this.smoothedCameraPos.copy(this.desiredCameraPos);
      this.initialized = true;
    } else {
      this.smoothedTarget.lerp(pivotWorld, smoothPos);
      this.smoothedCameraPos.lerp(this.desiredCameraPos, smoothPos);
    }

    this.enforceSurfaceClearance(this.smoothedCameraPos);
    this.camera.position.copy(this.smoothedCameraPos);
    this.camera.lookAt(this.smoothedTarget);
  }

  private resolveCameraOcclusion(pivot: THREE.Vector3, desiredPos: THREE.Vector3): void {
    if (this.ship.cameraColliders.length === 0) return;
    this.rayDir.copy(desiredPos).sub(pivot);
    const maxDist = this.rayDir.length();
    if (maxDist < 0.05) return;
    this.rayDir.divideScalar(maxDist);

    this.raycaster.set(pivot, this.rayDir);
    this.raycaster.near = 0.2;
    this.raycaster.far = maxDist;
    const hits = this.raycaster.intersectObjects(this.ship.cameraColliders, false);
    const nearest = hits[0];
    if (nearest && nearest.distance < maxDist) {
      const safeDist = Math.max(0.95, nearest.distance - 0.35);
      desiredPos.copy(pivot).addScaledVector(this.rayDir, safeDist);
    }
  }

  /**
   * Prevents the camera from ever sinking below the ocean surface or clipping under
   * the Meridian's planked deck / quarterdeck / forecastle surfaces.
   */
  private enforceSurfaceClearance(worldPos: THREE.Vector3): void {
    // 1. Absolute ocean surface floor clearance
    if (worldPos.y < 1.15) {
      worldPos.y = 1.15;
    }

    // 2. Transform into Meridian ship-local coordinates and clamp above deck planking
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
      const minShipY = deckSample.height + 0.42;
      if (this.shipLocalProbe.y < minShipY) {
        this.shipLocalProbe.y = minShipY;
        this.ship.root.localToWorld(this.shipLocalProbe);
        worldPos.copy(this.shipLocalProbe);
      }
    }
  }

  private applyModeVisibility(): void {
    this.character.model.setVisible(this.mode === 'third_person' && !this.spyglassActive);
  }

  public dispose(): void {
    for (const unsub of this.unsubs) unsub();
    this.unsubs.length = 0;
  }
}
