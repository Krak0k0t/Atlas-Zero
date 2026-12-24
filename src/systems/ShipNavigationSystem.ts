import * as THREE from 'three';
import type { EventBus } from '../core/EventBus';
import { sampleOceanWavePatch, type OceanWavePatch } from '../scene/OceanMath';
import type { MeridianShip } from '../scene/MeridianShip';
import type { PointOfSailEvaluation, WindSnapshot, WindSystem } from './WindSystem';

export interface SeaRouteWaypoint {
  id: string;
  name: string;
  shortLabel: string;
  x: number;
  z: number;
  radius: number;
  /** Atmospheric en-route message shown once upon reaching this landmark */
  eventKicker: string;
  eventText: string;
  isPort?: boolean;
}

export interface ShipHelmInput {
  throttleDelta: number; // +1 = W (more sail), -1 = S (reduce sail / brake)
  steerDelta: number;    // +1 = D (starboard), -1 = A (port)
}

export interface ShipNavigationSnapshot {
  x: number;
  z: number;
  headingRad: number;
  compassDeg: number;
  speedMps: number;
  speedKnots: number;
  sailTrim: number;
  rudderAngle: number;
  turnRateRad: number;
  heelRad: number;
  helmActive: boolean;
  dockingActive: boolean;
  arrivedAtCaldera: boolean;
  departedAnchorage: boolean;
  harborProximity: number;
  reachedWaypointIds: string[];
  activeWaypoint: SeaRouteWaypoint | null;
  distanceToTargetMeters: number;
  bearingToTargetDeg: number;
  distanceToCalderaMeters: number;
  bearingToCalderaDeg: number;
  onWatersideOfBerth: boolean;
  wind: WindSnapshot;
  pointOfSail: PointOfSailEvaluation;
}

export interface SerializedVoyageShipState {
  x: number;
  z: number;
  headingRad: number;
  sailTrim: number;
  departedAnchorage: boolean;
  arrivedAtCaldera: boolean;
  reachedWaypointIds: string[];
}

interface CircularHazard {
  x: number;
  z: number;
  radius: number;
}

interface OrientedBoxHazard {
  x: number;
  z: number;
  halfW: number;
  halfD: number;
  rotY: number;
}

/**
 * First sea route from the Meridian's initial anchorage to Historic Port Caldera.
 * All coordinates align with EnvironmentBuilder's 330m open Eydor bay channel.
 */
export const CALDERA_SEA_ROUTE: readonly SeaRouteWaypoint[] = [
  {
    id: 'wp_channel',
    name: 'Пролив Морвена',
    shortLabel: 'Пролив Морвена',
    x: -22,
    z: -96,
    radius: 26,
    eventKicker: 'Открытая вода · Пролив Морвена',
    eventText:
      '«Меридиан» вышел с якорной стоянки. Ветер наполняет марсели, а впереди сквозь морскую дымку проступают скалы пролива.',
  },
  {
    id: 'wp_lighthouse',
    name: 'Створ Западного маяка',
    shortLabel: 'Западный маяк',
    x: -24,
    z: -188,
    radius: 27,
    eventKicker: 'Ориентир пройден · Западный маяк',
    eventText:
      'Луч древнего маяка скользит по парусам. Порывы бокового ветра крепнут — правее по курсу уже видны башни и огни Кальдеры.',
  },
  {
    id: 'wp_approach',
    name: 'Внешний рейд Кальдеры',
    shortLabel: 'Внешний рейд',
    x: -4,
    z: -238,
    radius: 26,
    eventKicker: 'Внешний рейд · Порт Кальдера',
    eventText:
      'Море стихает за каменным молом. Сквозь шум прибоя доносится колокол гавани, а вдоль набережных теснятся мачты торговых судов.',
  },
  {
    id: 'wp_caldera_port',
    name: 'Главный причал порта Кальдера',
    shortLabel: 'Порт Кальдера',
    x: 14.0,
    z: -260.3,
    radius: 22,
    eventKicker: 'Прибытие · Порт Кальдера',
    eventText:
      '«Меридиан» чисто подходит к каменному причалу Кальдеры. Морской переход завершён — город древних архивов и последний ориентир перед вами.',
    isPort: true,
  },
];

// Ideal berthed position & orientation alongside Port Caldera's stone quay pier
const CALDERA_BERTH = {
  x: 14.0,
  z: -260.3,
  headingRad: -0.34,
};

const ARRIVAL_PIER_REF = {
  x: 24.9,
  z: -258.4,
  rotY: -0.34,
};

// Coastal cliffs, headland rock formations, harbor bastions & sea stacks (matched to EnvironmentBuilder)
const COASTAL_HAZARDS: readonly CircularHazard[] = [
  // Main Eastern Caldera cliff massif & lower harbor headland
  { x: 76, z: -338, radius: 66 },
  { x: 48, z: -292, radius: 24 },
  { x: 34, z: -298, radius: 22 },
  // Western Lighthouse promontory & rocky headland
  { x: -56, z: -268, radius: 21 },
  { x: -108, z: -315, radius: 64 },
  // Port Caldera twin harbor entrance bastion towers
  { x: -18, z: -241, radius: 6.8 },
  { x: 30.5, z: -241, radius: 6.8 },
  // Sea stacks framing the outer channel & harbor coves
  { x: -14, z: -284, radius: 8.5 },
  { x: -48, z: -308, radius: 9.0 },
  { x: -82, z: -244, radius: 9.5 },
  { x: -64, z: -182, radius: 8.0 },
  { x: 36, z: -212, radius: 8.0 },
  { x: 126, z: -275, radius: 13.0 },
  { x: -148, z: -258, radius: 14.0 },
];

// Port Caldera stone quays, cargo piers, seawall mole, viaduct & moored merchant ships
const PORT_BOX_HAZARDS: readonly OrientedBoxHazard[] = [
  { x: 24.9, z: -258.4, halfW: 4.9, halfD: 14.0, rotY: -0.34 }, // arrivalPier
  { x: 54.0, z: -284.0, halfW: 28.0, halfD: 7.5, rotY: 0.24 }, // mainQuay
  { x: 44.5, z: -265.5, halfW: 2.6, halfD: 9.0, rotY: 0.22 },  // timberPier1
  { x: 60.5, z: -270.5, halfW: 2.6, halfD: 10.0, rotY: 0.30 }, // timberPier2
  { x: -28.0, z: -246.0, halfW: 18.0, halfD: 3.1, rotY: -0.35 }, // moleWall
  { x: 12.0, z: -286.0, halfW: 26.0, halfD: 2.2, rotY: 0.0 },  // ancient aqueduct piers
  // Moored merchant vessels inside the harbor basin (synchronized with EnvironmentBuilder mooredSpecs)
  { x: 39.0, z: -259.5, halfW: 2.2, halfD: 8.6, rotY: 0.22 },   // trade_carrack
  { x: 52.5, z: -260.0, halfW: 2.0, halfD: 8.0, rotY: 0.26 },   // coastal_brigantine
  { x: 69.6, z: -267.0, halfW: 1.9, halfD: 7.4, rotY: 0.30 },   // lateen_felucca
  { x: -14.5, z: -260.5, halfW: 1.75, halfD: 6.4, rotY: -0.35 }, // harbor_sloop (tucked by west mole)
];

// Three hull circles along the Meridian's centerline (stern, midship, bow) matching its 22.6m x 7.34m beam
const HULL_PROBE_OFFSETS_Z = [6.8, 0.0, -8.2] as const;
const HULL_PROBE_RADIUS = 3.85;

const NAVIGABLE_BOUNDS = {
  minX: -220,
  maxX: 220,
  minZ: -320,
  maxZ: 110,
};

function wrapAngle(rad: number): number {
  let a = rad;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

/**
 * Physically plausible wooden sailing ship controller & route navigator for the Meridian.
 * Features heavy hull inertia, hydrodynamic rudder lag, wind point-of-sail speed scaling,
 * wave-locked hull heave/pitch/roll, coastal hazard deflection, and smooth Port Caldera berthing.
 */
export class ShipNavigationSystem {
  private readonly ship: MeridianShip;
  private readonly wind: WindSystem;
  private readonly bus: EventBus;

  // Ship world kinematics
  private x = 0;
  private z = 0;
  private headingRad = 0; // 0 = facing North (-Z)
  private forwardSpeed = 0; // m/s
  private lateralSpeed = 0; // small realistic leeway drift, heavily damped by keel
  private yawVelocity = 0;  // rad/s
  private sailTrim = 0;     // 0 (furled/stopped) .. 1 (full canvas)
  private rudderTarget = 0; // -1 (port) .. +1 (starboard)
  private rudderActual = 0; // lagged physical rudder blade angle
  private heelRad = 0;      // smoothed roll heel into wind & turn
  private dynamicPitchRad = 0;
  private smoothedWaveY = 0;
  private smoothedWavePitch = 0;
  private smoothedWaveRoll = 0;

  // Mode & voyage progression
  private helmActive = false;
  private dockingActive = false;
  private dockingEntrySpeed = 4.2;
  private arrivedAtCaldera = false;
  private departedAnchorage = false;
  private restoredHoveTo = false;
  private harborProximity = 0;
  private readonly reachedWaypoints = new Set<string>();
  private collisionCooldown = 0;
  private autosaveElapsed = 0;

  // Pre-allocated scratch structs (zero per-frame allocations)
  private readonly wavePatch: OceanWavePatch = { centerHeight: 0, pitchRad: 0, rollRad: 0 };
  private readonly pointOfSail: PointOfSailEvaluation = {
    kind: 'broad_reach',
    labelRu: 'Бакштаг',
    efficiency: 1.0,
    crosswindForce: 0,
    localWindYaw: 0,
  };

  constructor(ship: MeridianShip, wind: WindSystem, bus: EventBus) {
    this.ship = ship;
    this.wind = wind;
    this.bus = bus;
  }

  public isHelmActive(): boolean {
    return this.helmActive;
  }

  public isDocking(): boolean {
    return this.dockingActive;
  }

  public hasArrivedAtCaldera(): boolean {
    return this.arrivedAtCaldera;
  }

  public getHeading(): number {
    return this.headingRad;
  }

  public getPositionXZ(): { x: number; z: number } {
    return { x: this.x, z: this.z };
  }

  public enterHelmMode(): boolean {
    this.restoredHoveTo = false;
    if (this.helmActive) return true;
    this.helmActive = true;
    this.bus.emit('helm:modeChanged', { active: true });
    this.bus.emit('audio:sfx', { effect: 'creak' });
    return true;
  }

  public exitHelmMode(): void {
    if (!this.helmActive) return;
    this.helmActive = false;
    this.rudderTarget = 0;
    this.bus.emit('helm:modeChanged', { active: false });
    this.bus.emit('voyage:stateChanged', { reason: 'helm_exit' });
  }

  public toggleHelmMode(): void {
    if (this.helmActive) {
      this.exitHelmMode();
    } else {
      this.enterHelmMode();
    }
  }

  /** Programmatic sail/rudder helper useful for smooth docking & QA verification */
  public setSailTrim(trim: number): void {
    this.restoredHoveTo = false;
    this.sailTrim = THREE.MathUtils.clamp(trim, 0, 1);
  }

  public setRudderTarget(rudder: number): void {
    this.rudderTarget = THREE.MathUtils.clamp(rudder, -1, 1);
  }

  public resetToAnchorage(): void {
    this.x = 0;
    this.z = 0;
    this.headingRad = 0;
    this.forwardSpeed = 0;
    this.lateralSpeed = 0;
    this.yawVelocity = 0;
    this.sailTrim = 0;
    this.rudderTarget = 0;
    this.rudderActual = 0;
    this.heelRad = 0;
    this.dynamicPitchRad = 0;
    this.helmActive = false;
    this.dockingActive = false;
    this.arrivedAtCaldera = false;
    this.departedAnchorage = false;
    this.restoredHoveTo = false;
    this.harborProximity = 0;
    this.reachedWaypoints.clear();
    this.autosaveElapsed = 0;
    this.applyShipTransform();
    this.bus.emit('helm:modeChanged', { active: false });
  }

  public exportState(): SerializedVoyageShipState {
    return {
      x: Number(this.x.toFixed(2)),
      z: Number(this.z.toFixed(2)),
      headingRad: Number(this.headingRad.toFixed(4)),
      sailTrim: Number(this.sailTrim.toFixed(3)),
      departedAnchorage: this.departedAnchorage,
      arrivedAtCaldera: this.arrivedAtCaldera,
      reachedWaypointIds: Array.from(this.reachedWaypoints),
    };
  }

  public restoreState(saved: Partial<SerializedVoyageShipState> | undefined): void {
    if (!saved) {
      this.resetToAnchorage();
      return;
    }
    this.x = typeof saved.x === 'number' && Number.isFinite(saved.x) ? saved.x : 0;
    this.z = typeof saved.z === 'number' && Number.isFinite(saved.z) ? saved.z : 0;
    this.headingRad =
      typeof saved.headingRad === 'number' && Number.isFinite(saved.headingRad) ? saved.headingRad : 0;
    this.sailTrim =
      typeof saved.sailTrim === 'number' && Number.isFinite(saved.sailTrim)
        ? THREE.MathUtils.clamp(saved.sailTrim, 0, 1)
        : 0;
    this.departedAnchorage = Boolean(saved.departedAnchorage);
    this.arrivedAtCaldera = Boolean(saved.arrivedAtCaldera);
    this.dockingActive = false;
    this.helmActive = false;
    this.forwardSpeed = 0;
    this.restoredHoveTo = !this.arrivedAtCaldera && this.sailTrim > 0.01;
    this.lateralSpeed = 0;
    this.yawVelocity = 0;
    this.rudderTarget = 0;
    this.rudderActual = 0;
    this.reachedWaypoints.clear();
    if (Array.isArray(saved.reachedWaypointIds)) {
      for (const id of saved.reachedWaypointIds) {
        if (typeof id === 'string') this.reachedWaypoints.add(id);
      }
    }
    this.harborProximity = this.computeHarborProximity();
    this.applyShipTransform();
  }

  public update(
    input: ShipHelmInput,
    elapsed: number,
    dt: number,
    shipMotionEnabled: boolean
  ): ShipNavigationSnapshot {
    if (this.collisionCooldown > 0) this.collisionCooldown = Math.max(0, this.collisionCooldown - dt);

    this.harborProximity = this.computeHarborProximity();
    const windSnap = this.wind.update(elapsed, this.x, this.z, this.harborProximity);
    this.wind.evaluatePointOfSail(this.headingRad, this.pointOfSail);

    // 1. Handle Harbor Auto-Berthing when inside Port Caldera's arrival zone
    if (this.dockingActive) {
      this.updateAutoBerthing(dt);
    } else {
      this.updateFreeSailing(input, dt, windSnap);
    }

    // 2. Synchronize hull heave, pitch, and roll with the exact GLSL ocean surface waves
    const harborCalm = 1 - this.harborProximity * 0.52;
    const waveScale = THREE.MathUtils.lerp(0.65, 1.45, (windSnap.windScale - 0.55) / 1.1) * harborCalm;
    sampleOceanWavePatch(this.x, this.z, this.headingRad, elapsed, waveScale, this.wavePatch);

    const waveLerp = 1 - Math.exp(-3.4 * dt);
    if (shipMotionEnabled) {
      this.smoothedWaveY = THREE.MathUtils.lerp(this.smoothedWaveY, this.wavePatch.centerHeight, waveLerp);
      this.smoothedWavePitch = THREE.MathUtils.lerp(this.smoothedWavePitch, this.wavePatch.pitchRad, waveLerp);
      this.smoothedWaveRoll = THREE.MathUtils.lerp(this.smoothedWaveRoll, this.wavePatch.rollRad, waveLerp);
    } else {
      this.smoothedWaveY = THREE.MathUtils.lerp(this.smoothedWaveY, 0, waveLerp);
      this.smoothedWavePitch = THREE.MathUtils.lerp(this.smoothedWavePitch, 0, waveLerp);
      this.smoothedWaveRoll = THREE.MathUtils.lerp(this.smoothedWaveRoll, 0, waveLerp);
    }

    // Realistic heel away from beam wind + subtle outward turn roll & bow rise at speed
    // Positive rotation.z tilts mast toward port (-X); positive crosswindForce pushes toward port (-X)
    const targetHeel =
      this.pointOfSail.crosswindForce * (0.015 + this.sailTrim * 0.048) -
      this.yawVelocity * 0.11;
    this.heelRad = THREE.MathUtils.lerp(this.heelRad, THREE.MathUtils.clamp(targetHeel, -0.095, 0.095), 1 - Math.exp(-2.1 * dt));

    const speedNorm = THREE.MathUtils.clamp(Math.abs(this.forwardSpeed) / 9.2, 0, 1);
    const targetDynPitch = speedNorm * 0.022;
    this.dynamicPitchRad = THREE.MathUtils.lerp(this.dynamicPitchRad, targetDynPitch, 1 - Math.exp(-2.2 * dt));

    this.applyShipTransform();

    // Feed live sailing telemetry to MeridianShip visuals (wheel, compass, sails, yardarms, pennants)
    this.ship.setSailingVisualState({
      rudderNormalized: this.rudderActual,
      sailTrim: this.sailTrim,
      speedNorm,
      shipHeadingRad: this.headingRad,
      localWindYaw: this.pointOfSail.localWindYaw,
      windScale: windSnap.windScale,
      sailEfficiency: this.pointOfSail.efficiency,
    });

    // 3. Check maritime milestones & Port Caldera arrival trigger
    this.checkRouteProgression(dt);

    return this.getSnapshot();
  }

  private updateFreeSailing(input: ShipHelmInput, dt: number, windSnap: WindSnapshot): void {
    // Controls active only when player stands at the helm
    if (this.helmActive) {
      if (input.throttleDelta > 0) {
        this.sailTrim = THREE.MathUtils.clamp(this.sailTrim + input.throttleDelta * 0.52 * dt, 0, 1);
      } else if (input.throttleDelta < 0) {
        this.sailTrim = THREE.MathUtils.clamp(this.sailTrim + input.throttleDelta * 0.65 * dt, 0, 1);
      }

      if (Math.abs(input.steerDelta) > 0.01) {
        this.rudderTarget = THREE.MathUtils.clamp(this.rudderTarget + input.steerDelta * 1.35 * dt, -1, 1);
      } else {
        // Gentle self-centering of the ship's wheel when player releases A/D
        const decay = 0.72 * dt;
        if (Math.abs(this.rudderTarget) <= decay) this.rudderTarget = 0;
        else this.rudderTarget -= Math.sign(this.rudderTarget) * decay;
      }
    } else {
      // Outside helm mode: rudder settles gently amidships while vessel keeps natural slow inertia/coast
      this.rudderTarget = THREE.MathUtils.lerp(this.rudderTarget, 0, 1 - Math.exp(-1.5 * dt));
    }

    // Hydrodynamic rudder blade lag (realistic heavy wooden ship response delay!)
    this.rudderActual = THREE.MathUtils.lerp(this.rudderActual, this.rudderTarget, 1 - Math.exp(-1.85 * dt));

    // Hold safely hove-to at exact restored coordinates after page reload until player engages the helm
    if (this.restoredHoveTo && !this.helmActive) {
      this.forwardSpeed = THREE.MathUtils.lerp(this.forwardSpeed, 0, 1 - Math.exp(-3.0 * dt));
      this.lateralSpeed = THREE.MathUtils.lerp(this.lateralSpeed, 0, 1 - Math.exp(-3.0 * dt));
      this.yawVelocity = THREE.MathUtils.lerp(this.yawVelocity, 0, 1 - Math.exp(-3.0 * dt));
      return;
    }

    // Wind-driven forward propulsion:
    // windStrengthFactor scales realistically with wind knots (0.65..1.25)
    const windStrengthFactor = THREE.MathUtils.clamp(windSnap.speedKnots / 11.5, 0.58, 1.32);
    const maxSailAccel = 2.85; // Heavy brig builds way smoothly over ~6-8 seconds
    let thrustAccel = this.sailTrim * maxSailAccel * this.pointOfSail.efficiency * windStrengthFactor;

    // When sails are furled and player holds S at the helm: backwater / braking oars drag
    const braking = this.helmActive && input.throttleDelta < 0 && this.sailTrim <= 0.04;
    if (braking) {
      if (this.forwardSpeed > 0.15) {
        thrustAccel -= 1.55;
      } else if (this.forwardSpeed > -1.35) {
        thrustAccel -= 0.78;
      }
    }

    // Quadratic water resistance + linear skin drag
    const waterDrag =
      0.036 * this.forwardSpeed * Math.abs(this.forwardSpeed) +
      0.16 * this.forwardSpeed;
    // Extra hull resistance during sharp turns (authentic wooden sailing physics!)
    const turnDrag = Math.abs(this.yawVelocity) * Math.abs(this.forwardSpeed) * 0.34;

    const netAccel = thrustAccel - waterDrag - Math.sign(this.forwardSpeed) * turnDrag;
    this.forwardSpeed = THREE.MathUtils.clamp(this.forwardSpeed + netAccel * dt, -1.6, 10.2);
    if (this.sailTrim < 0.01 && !braking && Math.abs(this.forwardSpeed) < 0.04) {
      this.forwardSpeed = 0;
    }

    // Small lateral leeway drift from strong beam wind, heavily resisted by the wooden keel
    const leewayPush = this.pointOfSail.crosswindForce * this.sailTrim * 0.32;
    this.lateralSpeed = THREE.MathUtils.lerp(this.lateralSpeed, leewayPush, 1 - Math.exp(-1.4 * dt));

    // Yaw turning rate: depends on rudder angle & water flow past rudder blade, capped realistically
    const flowAuthority = THREE.MathUtils.clamp(
      0.34 + (Math.abs(this.forwardSpeed) / 6.5) * 0.66,
      0.34,
      1.0
    );
    const reverseSign = this.forwardSpeed < -0.25 ? -0.65 : 1.0;
    const maxTurnRate = 0.38; // ~22 deg/sec max turn rate -> real heavy tall-ship arc!
    // Positive steerDelta (D = starboard) decreases Three.js rotation.y (clockwise from above)
    const desiredYawVel = -this.rudderActual * maxTurnRate * flowAuthority * reverseSign;
    this.yawVelocity = THREE.MathUtils.lerp(this.yawVelocity, desiredYawVel, 1 - Math.exp(-1.65 * dt));
    this.headingRad = wrapAngle(this.headingRad + this.yawVelocity * dt);

    // Integrate world XZ motion
    const fwdX = -Math.sin(this.headingRad);
    const fwdZ = -Math.cos(this.headingRad);
    const rightX = Math.cos(this.headingRad);
    const rightZ = -Math.sin(this.headingRad);

    this.x += (fwdX * this.forwardSpeed + rightX * this.lateralSpeed) * dt;
    this.z += (fwdZ * this.forwardSpeed + rightZ * this.lateralSpeed) * dt;

    this.resolveCoastalHazards();
  }

  private updateAutoBerthing(dt: number): void {
    // Gently furl canvas and guide the Meridian smoothly alongside Port Caldera's main stone pier
    this.restoredHoveTo = false;
    this.sailTrim = THREE.MathUtils.lerp(this.sailTrim, 0, 1 - Math.exp(-2.2 * dt));
    this.rudderTarget = 0;
    this.rudderActual = THREE.MathUtils.lerp(this.rudderActual, 0, 1 - Math.exp(-2.5 * dt));

    const dx = CALDERA_BERTH.x - this.x;
    const dz = CALDERA_BERTH.z - this.z;
    const dist = Math.hypot(dx, dz);

    // Smooth monotonic deceleration from approach speed down to a gentle stop at the quay (no velocity spike)
    const desiredSpeed = Math.min(this.dockingEntrySpeed, Math.max(0.55, dist * 0.28));
    const clampedCurrent = Math.min(Math.max(0, this.forwardSpeed), this.dockingEntrySpeed);
    this.forwardSpeed = THREE.MathUtils.lerp(clampedCurrent, desiredSpeed, 1 - Math.exp(-2.0 * dt));
    const stepDist = Math.min(dist, this.forwardSpeed * dt);
    if (dist > 0.001) {
      this.x += (dx / dist) * stepDist;
      this.z += (dz / dist) * stepDist;
    }
    this.lateralSpeed = 0;

    // Align ship parallel to the stone quay slightly faster than lateral closing so bow clears pier cleanly
    const headErr = wrapAngle(CALDERA_BERTH.headingRad - this.headingRad);
    const headStep = headErr * (1 - Math.exp(-2.0 * dt));
    this.yawVelocity = headStep / Math.max(0.001, dt);
    this.headingRad = wrapAngle(this.headingRad + headStep);

    if (dist < 0.75 && Math.abs(headErr) < 0.05) {
      this.x = CALDERA_BERTH.x;
      this.z = CALDERA_BERTH.z;
      this.headingRad = CALDERA_BERTH.headingRad;
      this.forwardSpeed = 0;
      this.yawVelocity = 0;
      this.sailTrim = 0;
      this.dockingActive = false;
      if (!this.arrivedAtCaldera) {
        this.arrivedAtCaldera = true;
        this.reachedWaypoints.add('wp_caldera_port');
        this.ship.triggerBellRing();
        this.bus.emit('audio:sfx', { effect: 'bell' });
        if (this.helmActive) {
          this.helmActive = false;
          this.bus.emit('helm:modeChanged', { active: false });
        }
        this.bus.emit('voyage:arrived', { portId: 'caldera', portName: 'Порт Кальдера' });
        this.bus.emit('voyage:stateChanged', { reason: 'arrived' });
      }
    }
  }

  private resolveCoastalHazards(): void {
    let collided = false;
    const fwdX = -Math.sin(this.headingRad);
    const fwdZ = -Math.cos(this.headingRad);

    const dampInwardVelocity = (nx: number, nz: number) => {
      const vx = fwdX * this.forwardSpeed;
      const vz = fwdZ * this.forwardSpeed;
      const vn = vx * nx + vz * nz;
      if (vn < 0) {
        const intoAxis = fwdX * nx + fwdZ * nz;
        if (Math.abs(intoAxis) > 0.15) {
          this.forwardSpeed *= 0.55;
        } else {
          this.forwardSpeed *= 0.82;
        }
      }
    };

    // Check stern, midship & bow hull probes against circular cliffs, sea stacks & harbor bastions
    for (const zOff of HULL_PROBE_OFFSETS_Z) {
      const px = this.x - fwdX * zOff;
      const pz = this.z - fwdZ * zOff;

      for (const h of COASTAL_HAZARDS) {
        const dx = px - h.x;
        const dz = pz - h.z;
        const dist = Math.hypot(dx, dz);
        const minDist = h.radius + HULL_PROBE_RADIUS;
        if (dist < minDist && dist > 0.001) {
          const nx = dx / dist;
          const nz = dz / dist;
          const push = minDist - dist;
          this.x += nx * push;
          this.z += nz * push;
          dampInwardVelocity(nx, nz);
          collided = true;
        }
      }

      // Check against oriented Port Caldera quays, piers, mole wall, viaduct & moored ships
      for (const b of PORT_BOX_HAZARDS) {
        const dx = px - b.x;
        const dz = pz - b.z;
        const c = Math.cos(b.rotY);
        const s = Math.sin(b.rotY);
        // Transform probe into box-local coordinates
        const lx = dx * c - dz * s;
        const lz = dx * s + dz * c;
        const cx = THREE.MathUtils.clamp(lx, -b.halfW, b.halfW);
        const cz = THREE.MathUtils.clamp(lz, -b.halfD, b.halfD);
        const rx = lx - cx;
        const rz = lz - cz;
        const dist = Math.hypot(rx, rz);

        if (dist < HULL_PROBE_RADIUS) {
          let lnx = 0;
          let lnz = 0;
          let push = 0;
          if (dist > 0.0005) {
            lnx = rx / dist;
            lnz = rz / dist;
            push = HULL_PROBE_RADIUS - dist;
          } else {
            // Probe center inside box: push out along nearest box face
            const penX = b.halfW - Math.abs(lx);
            const penZ = b.halfD - Math.abs(lz);
            if (penX < penZ) {
              lnx = lx >= 0 ? 1 : -1;
              push = penX + HULL_PROBE_RADIUS;
            } else {
              lnz = lz >= 0 ? 1 : -1;
              push = penZ + HULL_PROBE_RADIUS;
            }
          }
          // Rotate local push normal back to world XZ
          const wnx = lnx * c + lnz * s;
          const wnz = -lnx * s + lnz * c;
          this.x += wnx * push;
          this.z += wnz * push;
          dampInwardVelocity(wnx, wnz);
          collided = true;
        }
      }
    }

    if (this.x < NAVIGABLE_BOUNDS.minX) {
      this.x = NAVIGABLE_BOUNDS.minX;
      this.forwardSpeed *= 0.6;
      collided = true;
    } else if (this.x > NAVIGABLE_BOUNDS.maxX) {
      this.x = NAVIGABLE_BOUNDS.maxX;
      this.forwardSpeed *= 0.6;
      collided = true;
    }
    if (this.z < NAVIGABLE_BOUNDS.minZ) {
      this.z = NAVIGABLE_BOUNDS.minZ;
      this.forwardSpeed *= 0.6;
      collided = true;
    } else if (this.z > NAVIGABLE_BOUNDS.maxZ) {
      this.z = NAVIGABLE_BOUNDS.maxZ;
      this.forwardSpeed *= 0.6;
      collided = true;
    }

    if (collided && this.collisionCooldown <= 0) {
      this.collisionCooldown = 2.6;
      this.bus.emit('audio:sfx', { effect: 'creak' });
      this.bus.emit('toast:show', {
        title: 'Мелководье и препятствие',
        message: 'Штурман отводит «Меридиан» обратно на чистую воду фарватера.',
        kind: 'warning',
      });
    }
  }

  private isOnWatersideOfArrivalPier(wx: number, wz: number): boolean {
    const dx = wx - ARRIVAL_PIER_REF.x;
    const dz = wz - ARRIVAL_PIER_REF.z;
    const c = Math.cos(ARRIVAL_PIER_REF.rotY);
    const s = Math.sin(ARRIVAL_PIER_REF.rotY);
    const localX = dx * c - dz * s;
    return localX < -5.2 && wz < -236;
  }

  private checkRouteProgression(dt: number): void {
    // 1. Departing anchorage checkpoint
    if (!this.departedAnchorage && Math.hypot(this.x, this.z) > 22) {
      this.departedAnchorage = true;
      this.bus.emit('voyage:stateChanged', { reason: 'checkpoint' });
    }

    // 2. Check waypoints sequentially (or allow passing an onward waypoint cleanly)
    for (let i = 0; i < CALDERA_SEA_ROUTE.length; i++) {
      const wp = CALDERA_SEA_ROUTE[i]!;
      if (this.reachedWaypoints.has(wp.id)) continue;

      const d = Math.hypot(this.x - wp.x, this.z - wp.z);
      if (d <= wp.radius) {
        if (wp.isPort) {
          if (!this.arrivedAtCaldera && !this.dockingActive && this.isOnWatersideOfArrivalPier(this.x, this.z)) {
            this.dockingActive = true;
            this.dockingEntrySpeed = THREE.MathUtils.clamp(Math.max(this.forwardSpeed, 2.2), 2.2, 5.5);
            this.restoredHoveTo = false;
            this.bus.emit('toast:show', {
              title: 'Подход к причалу Кальдеры',
              message: 'Паруса убираются, «Меридиан» плавно заходит на швартовку.',
              kind: 'discovery',
            });
          }
        } else {
          this.reachedWaypoints.add(wp.id);
          this.bus.emit('voyage:waypointReached', {
            waypointId: wp.id,
            title: wp.name,
            index: i,
          });
          this.bus.emit('voyage:stateChanged', { reason: 'waypoint' });
        }
        break;
      }
    }

    // 3. Sensible low-frequency underway checkpoint save (every 5.5s when moving, NEVER per frame!)
    if (Math.abs(this.forwardSpeed) > 0.6 && !this.dockingActive) {
      this.autosaveElapsed += dt;
      if (this.autosaveElapsed >= 5.5) {
        this.autosaveElapsed = 0;
        this.bus.emit('voyage:stateChanged', { reason: 'checkpoint' });
      }
    }
  }

  private computeHarborProximity(): number {
    const d = Math.hypot(this.x - CALDERA_BERTH.x, this.z - CALDERA_BERTH.z);
    return THREE.MathUtils.clamp(1 - (d - 22) / 95, 0, 1);
  }

  private applyShipTransform(): void {
    this.ship.root.position.set(this.x, this.smoothedWaveY, this.z);
    this.ship.root.rotation.order = 'YXZ';
    this.ship.root.rotation.y = this.headingRad;
    this.ship.root.rotation.x = this.smoothedWavePitch + this.dynamicPitchRad;
    this.ship.root.rotation.z = this.smoothedWaveRoll + this.heelRad;
  }

  public getActiveWaypoint(): SeaRouteWaypoint | null {
    for (const wp of CALDERA_SEA_ROUTE) {
      if (!this.reachedWaypoints.has(wp.id)) return wp;
    }
    return null;
  }

  public getSnapshot(): ShipNavigationSnapshot {
    const activeWp = this.getActiveWaypoint();
    const targetX = activeWp ? activeWp.x : CALDERA_BERTH.x;
    const targetZ = activeWp ? activeWp.z : CALDERA_BERTH.z;
    const dx = targetX - this.x;
    const dz = targetZ - this.z;
    const distTarget = Math.hypot(dx, dz);
    const cdx = CALDERA_BERTH.x - this.x;
    const cdz = CALDERA_BERTH.z - this.z;
    const distCaldera = Math.hypot(cdx, cdz);

    // World compass bearing to destination (0 = N/-Z, 90 = E/+X, 180 = S/+Z, 270 = W/-X)
    const targetYaw = Math.atan2(-dx, -dz);
    const bearingToTargetDeg = (((-THREE.MathUtils.radToDeg(targetYaw)) % 360) + 360) % 360;
    const calderaYaw = Math.atan2(-cdx, -cdz);
    const bearingToCalderaDeg = (((-THREE.MathUtils.radToDeg(calderaYaw)) % 360) + 360) % 360;
    const compassDeg = (((-THREE.MathUtils.radToDeg(this.headingRad)) % 360) + 360) % 360;

    return {
      x: this.x,
      z: this.z,
      headingRad: this.headingRad,
      compassDeg,
      speedMps: this.forwardSpeed,
      speedKnots: Math.max(0, this.forwardSpeed * 1.38),
      sailTrim: this.sailTrim,
      rudderAngle: this.rudderActual,
      turnRateRad: this.yawVelocity,
      heelRad: this.heelRad,
      helmActive: this.helmActive,
      dockingActive: this.dockingActive,
      arrivedAtCaldera: this.arrivedAtCaldera,
      departedAnchorage: this.departedAnchorage,
      harborProximity: this.harborProximity,
      reachedWaypointIds: Array.from(this.reachedWaypoints),
      activeWaypoint: activeWp,
      distanceToTargetMeters: distTarget,
      bearingToTargetDeg,
      distanceToCalderaMeters: distCaldera,
      bearingToCalderaDeg,
      onWatersideOfBerth: this.isOnWatersideOfArrivalPier(this.x, this.z),
      wind: this.wind.snapshot,
      pointOfSail: this.pointOfSail,
    };
  }
}
