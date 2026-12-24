/**
 * Shared deterministic ocean surface wave sampler used by BOTH:
 *  - EnvironmentBuilder GLSL ocean vertex shader (exact same wave constants)
 *  - ShipNavigationSystem & MeridianShip hull heave/pitch/roll synchronization
 *
 * Keeping CPU and GPU wave formulas identical prevents ship clipping or gliding.
 */

const W1_DX = 0.853057; // normalize(vec2(0.85, 0.52))
const W1_DZ = 0.521817;
const W2_DX = -0.552375; // normalize(vec2(-0.55, 0.83))
const W2_DZ = 0.833596;
const W3_DX = 0.279999; // normalize(vec2(0.28, -0.96))
const W3_DZ = -0.959999;
const W4_DX = -0.920693; // normalize(vec2(-0.92, -0.39))
const W4_DZ = -0.390288;

export interface OceanWavePatch {
  centerHeight: number;
  pitchRad: number;
  rollRad: number;
}

/**
 * Exact CPU mirror of the ocean vertex shader's swell displacement at world (wx, wz).
 */
export function sampleOceanWaveHeight(
  wx: number,
  wz: number,
  elapsed: number,
  waveScale: number
): number {
  let h = 0;
  h += Math.sin((wx * W1_DX + wz * W1_DZ) * 0.085 + elapsed * 1.05) * 0.34;
  h += Math.sin((wx * W2_DX + wz * W2_DZ) * 0.135 + elapsed * 1.38) * 0.21;
  h += Math.sin((wx * W3_DX + wz * W3_DZ) * 0.21 + elapsed * 1.72) * 0.12;
  h += Math.sin((wx * W4_DX + wz * W4_DZ) * 0.31 + elapsed * 2.15) * 0.06;
  return h * waveScale;
}

/**
 * Samples the ocean surface at bow, stern, port, and starboard of the Meridian
 * so hull heave, pitch, and roll track the real visible swells underneath.
 */
export function sampleOceanWavePatch(
  shipX: number,
  shipZ: number,
  shipHeading: number,
  elapsed: number,
  waveScale: number,
  out: OceanWavePatch
): OceanWavePatch {
  // Forward vector in world XZ when heading = 0 is (0, -1)
  const fwdX = -Math.sin(shipHeading);
  const fwdZ = -Math.cos(shipHeading);
  const rightX = Math.cos(shipHeading);
  const rightZ = -Math.sin(shipHeading);

  const halfLen = 9.5;
  const halfBeam = 3.2;

  const hBow = sampleOceanWaveHeight(shipX + fwdX * halfLen, shipZ + fwdZ * halfLen, elapsed, waveScale);
  const hStern = sampleOceanWaveHeight(shipX - fwdX * halfLen, shipZ - fwdZ * halfLen, elapsed, waveScale);
  const hStarboard = sampleOceanWaveHeight(shipX + rightX * halfBeam, shipZ + rightZ * halfBeam, elapsed, waveScale);
  const hPort = sampleOceanWaveHeight(shipX - rightX * halfBeam, shipZ - rightZ * halfBeam, elapsed, waveScale);
  const hCenter = sampleOceanWaveHeight(shipX, shipZ, elapsed, waveScale);

  out.centerHeight = (hCenter * 0.4 + (hBow + hStern + hStarboard + hPort) * 0.15) * 0.72;
  // Positive rotation.x raises the bow (-Z), positive rotation.z raises starboard (+X) / lowers port (-X)
  out.pitchRad = Math.atan2(hBow - hStern, halfLen * 2) * 0.85;
  out.rollRad = Math.atan2(hStarboard - hPort, halfBeam * 2) * 0.75;
  return out;
}
