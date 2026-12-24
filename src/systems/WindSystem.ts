import * as THREE from 'three';

export type PointOfSailKind =
  | 'running'
  | 'broad_reach'
  | 'beam_reach'
  | 'close_hauled'
  | 'in_irons';

export interface WindSnapshot {
  /** Direction the wind blows TOWARD in Three.js yaw radians (0 = North/-Z, -PI/2 = East/+X) */
  blowToRad: number;
  /** Compass bearing wind blows FROM in degrees (0 = N, 90 = E, 180 = S, 270 = W) */
  fromCompassDeg: number;
  /** Compass bearing wind blows TOWARD in degrees (0 = N, 90 = E, 180 = S, 270 = W) */
  toCompassDeg: number;
  /** Wind speed in knots (approx 6..18 kn) */
  speedKnots: number;
  /** Normalized sea wind scale (0.55..1.65) driving ocean swell & sail billow */
  windScale: number;
  /** Natural gust envelope (0..1) */
  gustIntensity: number;
}

export interface PointOfSailEvaluation {
  kind: PointOfSailKind;
  labelRu: string;
  /** Sail thrust efficiency factor (0.28..1.08) */
  efficiency: number;
  /** Signed lateral push on sails (-1..+1) causing realistic heel away from beam wind */
  crosswindForce: number;
  /** Angle of apparent wind in ship-local radians for fluttering pennants & ensigns */
  localWindYaw: number;
}

function wrapAngle(rad: number): number {
  let a = rad;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

/**
 * Dynamic maritime wind system for Eydor Bay & the Caldera Channel.
 * Smoothly shifts direction and strength across open water vs. headland vs. sheltered harbor.
 */
export class WindSystem {
  private blowToRad = -0.58; // Predominantly WSW -> ENE (~33° off North, great broad/beam reach northward!)
  private speedKnots = 11.5;
  private gustIntensity = 0.25;
  private weatherBaseScale = 1.0;

  public readonly snapshot: WindSnapshot = {
    blowToRad: -0.58,
    fromCompassDeg: 213,
    toCompassDeg: 33,
    speedKnots: 11.5,
    windScale: 1.0,
    gustIntensity: 0.25,
  };

  public setBaseWeatherScale(scale: number): void {
    this.weatherBaseScale = THREE.MathUtils.clamp(scale, 0.5, 1.8);
  }

  public update(elapsed: number, shipX: number, shipZ: number, harborProximity: number): WindSnapshot {
    // Organic slow meteorological veering + regional channel shifts (no jerky randomness)
    const openSeaProgress = THREE.MathUtils.clamp(-shipZ / 220, 0, 1);
    const capeFactor = Math.exp(-Math.pow((shipZ + 175) / 68, 2)); // Stronger cross-breeze past Western Lighthouse

    // Base wind blows roughly toward NNE (-0.52 rad), shifting gently toward East near the headland
    const slowVeer = Math.sin(elapsed * 0.045) * 0.26 + Math.cos(elapsed * 0.019) * 0.14;
    const spatialShift = capeFactor * -0.35 + (shipX / 240) * 0.12;
    this.blowToRad = wrapAngle(-0.55 + slowVeer + spatialShift);

    // Smooth swells of wind gusts, calming nicely inside Port Caldera's sheltered harbor
    const gustWave =
      0.5 + 0.35 * Math.sin(elapsed * 0.17 + 0.8) + 0.15 * Math.cos(elapsed * 0.41);
    this.gustIntensity = THREE.MathUtils.clamp(gustWave * (1 - harborProximity * 0.45), 0.1, 1.0);

    const baseKnots = 9.4 + openSeaProgress * 3.2 + capeFactor * 3.4 - harborProximity * 4.2;
    this.speedKnots = THREE.MathUtils.clamp(
      (baseKnots + this.gustIntensity * 2.8) * this.weatherBaseScale,
      5.2,
      19.5
    );

    const windScale = THREE.MathUtils.clamp(0.55 + (this.speedKnots - 5) / 11.5, 0.55, 1.65);
    const toCompassDeg = (((-THREE.MathUtils.radToDeg(this.blowToRad)) % 360) + 360) % 360;
    const fromCompassDeg = (toCompassDeg + 180) % 360;

    this.snapshot.blowToRad = this.blowToRad;
    this.snapshot.fromCompassDeg = fromCompassDeg;
    this.snapshot.toCompassDeg = toCompassDeg;
    this.snapshot.speedKnots = this.speedKnots;
    this.snapshot.windScale = windScale;
    this.snapshot.gustIntensity = this.gustIntensity;
    return this.snapshot;
  }

  /**
   * Evaluates how well the Meridian's sails catch the wind at the given world heading.
   * Zero allocations when `out` is reused.
   */
  public evaluatePointOfSail(
    shipHeading: number,
    out: PointOfSailEvaluation
  ): PointOfSailEvaluation {
    // rel = 0 => wind blows directly along ship forward (running downwind / фордевинд)
    // rel = +-PI => ship points straight into the wind (headwind / в левентик)
    const rel = wrapAngle(this.blowToRad - shipHeading);
    const absDeg = Math.abs(THREE.MathUtils.radToDeg(rel));

    let kind: PointOfSailKind;
    let labelRu: string;
    let efficiency: number;

    if (absDeg <= 32) {
      kind = 'running';
      labelRu = 'Фордевинд';
      efficiency = THREE.MathUtils.lerp(0.84, 0.96, absDeg / 32);
    } else if (absDeg <= 72) {
      kind = 'broad_reach';
      labelRu = 'Бакштаг';
      efficiency = THREE.MathUtils.lerp(0.96, 1.08, (absDeg - 32) / 40);
    } else if (absDeg <= 112) {
      kind = 'beam_reach';
      labelRu = 'Галфинд';
      efficiency = THREE.MathUtils.lerp(1.08, 0.96, (absDeg - 72) / 40);
    } else if (absDeg <= 148) {
      kind = 'close_hauled';
      labelRu = 'Бейдевинд';
      efficiency = THREE.MathUtils.lerp(0.96, 0.56, (absDeg - 112) / 36);
    } else {
      kind = 'in_irons';
      labelRu = 'Встречный';
      efficiency = THREE.MathUtils.lerp(0.56, 0.28, (absDeg - 148) / 32);
    }

    out.kind = kind;
    out.labelRu = labelRu;
    out.efficiency = efficiency;
    // Lateral component of wind pushing against the canvas => realistic heeling
    out.crosswindForce = Math.sin(rel) * (this.speedKnots / 14);
    // Relative local wind direction for fluttering pennants & stern ensign
    out.localWindYaw = rel;
    return out;
  }
}
