import * as THREE from 'three';
import type { ResourceManager } from '../core/ResourceManager';
import type { GraphicsQualityProfile } from '../core/types';
import {
  buildDistantSailingVessel,
  buildMooredHarborVessel,
  createHarborVesselMaterials,
  type HarborVesselClass,
  type HarborVesselMaterials,
} from './HarborVessels';
import type { AtmospherePalette } from './LightingSystem';
import type { ProceduralTexturePack } from './ProceduralTextures';

// Deterministic seeded PRNG & 2D value/ridged noise for reproducible world geography
function hash2(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function valueNoise2D(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbm2D(x: number, y: number, octaves = 5): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise2D(x * freq, y * freq);
    freq *= 2.03;
    amp *= 0.5;
  }
  return sum;
}

function ridgedNoise2D(x: number, y: number, octaves = 5): number {
  let sum = 0;
  let amp = 0.55;
  let freq = 1;
  let weight = 1;
  for (let i = 0; i < octaves; i++) {
    let n = 1 - Math.abs(valueNoise2D(x * freq, y * freq) * 2 - 1);
    n = n * n * weight;
    weight = Math.min(1, Math.max(0, n * 1.6));
    sum += n * amp;
    freq *= 2.08;
    amp *= 0.48;
  }
  return sum;
}

interface BirdAgent {
  group: THREE.Group;
  leftWing: THREE.Mesh;
  rightWing: THREE.Mesh;
  centerX: number;
  centerZ: number;
  radiusX: number;
  radiusZ: number;
  baseY: number;
  speed: number;
  phase: number;
  flapSpeed: number;
}

interface MistSprite {
  mesh: THREE.Mesh;
  baseX: number;
  baseZ: number;
  driftSpeed: number;
  phase: number;
}

interface FloatingHarborProp {
  group: THREE.Object3D;
  baseY: number;
  phase: number;
  rollAmp: number;
}

/** Shifts existing coastal cliffs/city/lighthouse by -140m Z to create a full 330m navigable bay to Port Caldera */
const COAST_OFFSET_Z = -140;

export class EnvironmentBuilder {
  public readonly root: THREE.Group;

  private readonly oceanUniforms: Record<string, THREE.IUniform>;
  private oceanMesh: THREE.Mesh | null = null;
  private readonly mistSprites: MistSprite[] = [];
  private readonly cloudSprites: MistSprite[] = [];
  private readonly birds: BirdAgent[] = [];
  private readonly floatingHarborProps: FloatingHarborProp[] = [];
  private readonly harborBanners: Array<{ mesh: THREE.Object3D; baseYaw: number; phase: number }> = [];
  private readonly mistMaterials: THREE.MeshBasicMaterial[] = [];
  private readonly cloudMaterials: THREE.MeshBasicMaterial[] = [];
  private lighthouseBeamPivot: THREE.Object3D | null = null;
  private citadelRings: THREE.Object3D | null = null;
  private deckMotes: THREE.Points | null = null;
  private mistGroup: THREE.Group;
  private cloudGroup: THREE.Group;
  private birdsGroup: THREE.Group;
  private weatherWindScale = 1.0;
  private weatherMistScale = 1.0;
  private qualityMistScale = 1.0;

  constructor(
    resources: ResourceManager,
    textures: ProceduralTexturePack,
    initialPalette: AtmospherePalette
  ) {
    this.root = new THREE.Group();
    this.root.name = 'EydorWorldEnvironment';

    this.mistGroup = new THREE.Group();
    this.cloudGroup = new THREE.Group();
    this.birdsGroup = new THREE.Group();

    // 1. Custom animated GLSL Ocean
    this.oceanUniforms = this.createOcean(initialPalette);

    // 2. Distant Alpine Mountain Range
    this.createMountainRanges();

    // 3. Sculpted Rocky Coastline, Cliff Massifs, Sea Stacks & Coastal Pines
    const cliffMat = resources.registerMaterial(
      'eydor_cliff_mat',
      new THREE.MeshStandardMaterial({
        map: textures.cliffRock.map,
        bumpMap: textures.cliffRock.bumpMap,
        bumpScale: 0.35,
        roughness: 0.92,
        metalness: 0.03,
        vertexColors: true,
      })
    );
    this.createCoastlineAndCliffs(cliffMat);

    // 4. Ancient Coastal City (Caldera / Old Eydor), Towers, Aqueduct & Lighthouse
    const stoneMat = resources.registerMaterial(
      'eydor_ancient_stone_mat',
      new THREE.MeshStandardMaterial({
        map: textures.ancientStone.map,
        bumpMap: textures.ancientStone.bumpMap,
        bumpScale: 0.12,
        color: '#dfd3be',
        roughness: 0.84,
        metalness: 0.05,
      })
    );
    const goldRoofMat = resources.registerMaterial(
      'eydor_gold_roof_mat',
      new THREE.MeshStandardMaterial({
        map: textures.brass,
        color: '#cca45c',
        roughness: 0.34,
        metalness: 0.82,
      })
    );
    const verdigrisMat = resources.registerMaterial(
      'eydor_verdigris_mat',
      new THREE.MeshStandardMaterial({
        color: '#466f69',
        roughness: 0.62,
        metalness: 0.36,
      })
    );
    const vesselMats = createHarborVesselMaterials(resources, textures);
    this.createAncientCoastalCity(stoneMat, goldRoofMat, verdigrisMat, vesselMats);
    this.buildHistoricPortCaldera(resources, stoneMat, goldRoofMat, verdigrisMat, textures, vesselMats);
    this.buildChannelBuoys(resources, goldRoofMat, textures.softMist);

    // 5. Sea Mist, Drifting Sky Clouds, Soaring Seabirds & Sunlit Dust Motes
    this.createSeaMist(textures.softMist, initialPalette);
    this.createSkyClouds(textures.cloudPuff, initialPalette);
    this.createSeabirds();
    this.createDeckSunMotes();

    this.root.add(this.mistGroup, this.cloudGroup, this.birdsGroup);
  }

  public applyPalette(palette: AtmospherePalette): void {
    (this.oceanUniforms.uSunDirection!.value as THREE.Vector3).copy(palette.sunDirection);
    (this.oceanUniforms.uSunColor!.value as THREE.Color).copy(palette.sunColor);
    (this.oceanUniforms.uFogColor!.value as THREE.Color).copy(palette.fogColor);
    this.oceanUniforms.uFogDensity!.value = palette.fogDensity;
    (this.oceanUniforms.uWaterDeep!.value as THREE.Color).copy(palette.waterDeepColor);
    (this.oceanUniforms.uWaterShallow!.value as THREE.Color).copy(palette.waterShallowColor);
    (this.oceanUniforms.uSkyHorizon!.value as THREE.Color).copy(palette.skyHorizonColor);
    (this.oceanUniforms.uSkyZenith!.value as THREE.Color).copy(palette.skyZenithColor);

    for (const mat of this.mistMaterials) {
      mat.color.copy(palette.mistTint);
    }
    for (const mat of this.cloudMaterials) {
      mat.color.copy(palette.cloudTint);
    }
  }

  public applyQuality(profile: GraphicsQualityProfile): void {
    this.mistGroup.visible = profile.mistEnabled;
    this.cloudGroup.visible = profile.cloudsEnabled;
    this.birdsGroup.visible = true;
    if (this.deckMotes) {
      this.deckMotes.visible = profile.motesEnabled;
    }
    this.qualityMistScale = profile.mistScale;
    this.oceanUniforms.uDetailLevel!.value = profile.oceanDetailLevel;
    this.refreshMistOpacity();
  }

  public setWeatherMultipliers(windScale: number, mistScale: number): void {
    this.weatherWindScale = THREE.MathUtils.clamp(windScale, 0.25, 2.5);
    this.weatherMistScale = THREE.MathUtils.clamp(mistScale, 0.2, 2.2);
    this.oceanUniforms.uWaveScale!.value = THREE.MathUtils.lerp(0.65, 1.45, (this.weatherWindScale - 0.25) / 2.25);
    this.oceanUniforms.uWindStrength!.value = this.weatherWindScale;
    this.refreshMistOpacity();
  }

  public setOceanShipTelemetry(
    shipX: number,
    shipZ: number,
    shipHeading: number,
    speedNorm: number,
    turnRateRad: number,
    windScale: number,
    harborProximity: number
  ): void {
    const posUniform = this.oceanUniforms.uShipPos!.value as THREE.Vector2;
    posUniform.set(shipX, shipZ);
    this.oceanUniforms.uShipHeading!.value = shipHeading;
    this.oceanUniforms.uShipSpeed!.value = THREE.MathUtils.clamp(speedNorm, 0, 1.3);
    this.oceanUniforms.uShipTurnRate!.value = THREE.MathUtils.clamp(turnRateRad, -0.5, 0.5);
    this.oceanUniforms.uWindStrength!.value = THREE.MathUtils.clamp(windScale, 0.5, 1.8);

    const harborCalm = 1 - harborProximity * 0.52;
    this.oceanUniforms.uWaveScale!.value =
      THREE.MathUtils.lerp(0.65, 1.45, (windScale - 0.55) / 1.1) * harborCalm;

    // Snap ocean grid mesh to integer grid step (2400/180 = 13.3333m) around the ship => infinite water, zero vertex shimmer!
    if (this.oceanMesh) {
      const cell = 2400 / 180;
      this.oceanMesh.position.x = Math.round(shipX / cell) * cell;
      this.oceanMesh.position.z = Math.round((shipZ - 120) / cell) * cell;
    }

    // Keep sunlit sea-spray dust motes gently following the Meridian across the bay
    if (this.deckMotes) {
      this.deckMotes.position.x = shipX;
      this.deckMotes.position.z = shipZ;
    }
  }

  private refreshMistOpacity(): void {
    const scale = this.qualityMistScale * this.weatherMistScale;
    for (const mat of this.mistMaterials) {
      mat.opacity = Math.min(0.65, (mat.userData.baseOpacity as number) * scale);
    }
  }

  public dispose(resources: ResourceManager): void {
    resources.disposeObject3D(this.root);
    this.mistSprites.length = 0;
    this.cloudSprites.length = 0;
    this.birds.length = 0;
    this.floatingHarborProps.length = 0;
    this.harborBanners.length = 0;
    this.mistMaterials.length = 0;
    this.cloudMaterials.length = 0;
  }

  public update(elapsed: number, dt: number, cameraPos: THREE.Vector3): void {
    this.oceanUniforms.uTime!.value = elapsed;

    // Sweeping golden lighthouse beam across the misty bay
    if (this.lighthouseBeamPivot) {
      this.lighthouseBeamPivot.rotation.y = elapsed * 0.34;
    }

    // Subtle mystical armillary rings rotating atop the ancient Observatory Citadel
    if (this.citadelRings) {
      this.citadelRings.rotation.y = elapsed * 0.28;
      this.citadelRings.rotation.z = Math.sin(elapsed * 0.35) * 0.14;
    }

    // Bobbing moored harbor merchant vessels & channel marker buoys
    for (const f of this.floatingHarborProps) {
      f.group.position.y = f.baseY + Math.sin(elapsed * 1.15 + f.phase) * 0.14;
      f.group.rotation.z = Math.sin(elapsed * 0.92 + f.phase) * f.rollAmp;
      f.group.rotation.x = Math.cos(elapsed * 0.78 + f.phase) * f.rollAmp * 0.6;
    }

    // Gentle wind sway on arrival pier & harbor entrance signal pennants
    for (const b of this.harborBanners) {
      b.mesh.rotation.y = b.baseYaw + Math.sin(elapsed * 2.4 + b.phase) * 0.18;
    }

    // Drift sea mist gently & keep facing camera cleanly horizontally
    for (const m of this.mistSprites) {
      m.mesh.position.x = m.baseX + Math.sin(elapsed * m.driftSpeed + m.phase) * 18;
      m.mesh.position.z = m.baseZ + Math.cos(elapsed * m.driftSpeed * 0.7 + m.phase) * 8;
      m.mesh.lookAt(cameraPos.x, m.mesh.position.y, cameraPos.z);
    }

    // High sky clouds drifting slowly across the horizon
    for (const c of this.cloudSprites) {
      c.mesh.position.x = c.baseX + Math.sin(elapsed * c.driftSpeed + c.phase) * 42;
      c.mesh.lookAt(cameraPos.x, c.mesh.position.y - 35, cameraPos.z);
    }

    // Wheeling coastal seabirds with smooth wing flapping
    for (const b of this.birds) {
      const ang = elapsed * b.speed + b.phase;
      const nx = b.centerX + Math.cos(ang) * b.radiusX;
      const nz = b.centerZ + Math.sin(ang) * b.radiusZ;
      const dx = -Math.sin(ang) * b.radiusX;
      const dz = Math.cos(ang) * b.radiusZ;
      b.group.position.set(nx, b.baseY + Math.sin(ang * 2.0 + b.phase) * 2.4, nz);
      b.group.rotation.y = Math.atan2(dx, dz);
      // Intermittent gliding + flapping
      const flapCycle = Math.sin(elapsed * b.flapSpeed + b.phase);
      const glideMask = Math.max(0.15, Math.sin(elapsed * 0.45 + b.phase) * 0.5 + 0.5);
      const wingAngle = flapCycle * 0.52 * glideMask;
      b.leftWing.rotation.z = wingAngle;
      b.rightWing.rotation.z = -wingAngle;
    }

    // Sunlit ambient dust / sea-spray particles drifting lazily over the ship
    if (this.deckMotes && this.deckMotes.visible) {
      const posAttr = this.deckMotes.geometry.attributes.position as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;
      for (let i = 0; i < posAttr.count; i++) {
        const idx = i * 3;
        arr[idx] = arr[idx]! + Math.sin(elapsed * 0.3 + i) * dt * 0.14;
        arr[idx + 1] = arr[idx + 1]! + Math.cos(elapsed * 0.25 + i * 1.3) * dt * 0.06;
        if (arr[idx + 1]! > 9) arr[idx + 1] = 2.4;
        if (arr[idx + 1]! < 2.2) arr[idx + 1] = 8.6;
      }
      posAttr.needsUpdate = true;
    }
  }

  private createOcean(palette: AtmospherePalette): Record<string, THREE.IUniform> {
    const uniforms: Record<string, THREE.IUniform> = {
      uTime: { value: 0 },
      uDetailLevel: { value: 3 },
      uWaveScale: { value: 1.0 },
      uWindStrength: { value: 1.0 },
      uShipPos: { value: new THREE.Vector2(0, 0) },
      uShipHeading: { value: 0 },
      uShipSpeed: { value: 0 },
      uShipTurnRate: { value: 0 },
      uSunDirection: { value: palette.sunDirection.clone() },
      uSunColor: { value: palette.sunColor.clone() },
      uFogColor: { value: palette.fogColor.clone() },
      uFogDensity: { value: palette.fogDensity },
      uWaterDeep: { value: palette.waterDeepColor.clone() },
      uWaterShallow: { value: palette.waterShallowColor.clone() },
      uSkyHorizon: { value: palette.skyHorizonColor.clone() },
      uSkyZenith: { value: palette.skyZenithColor.clone() },
    };

    const vertexShader = /* glsl */ `
      uniform float uTime;
      uniform float uWaveScale;
      uniform vec2 uShipPos;
      varying vec3 vWorldPos;
      varying float vWaveHeight;

      float wave(vec2 p, vec2 dir, float freq, float speed, float amp) {
        return sin(dot(p, dir) * freq + uTime * speed) * amp;
      }

      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vec2 p = worldPos.xz;

        // Distance fade centered on ship so swells remain crisp all along the voyage to Caldera
        float dist = length(p - uShipPos);
        float swellScale = smoothstep(950.0, 60.0, dist) * uWaveScale;

        float h = 0.0;
        h += wave(p, normalize(vec2(0.85, 0.52)), 0.085, 1.05, 0.34);
        h += wave(p, normalize(vec2(-0.55, 0.83)), 0.135, 1.38, 0.21);
        h += wave(p, normalize(vec2(0.28, -0.96)), 0.21, 1.72, 0.12);
        h += wave(p, normalize(vec2(-0.92, -0.39)), 0.31, 2.15, 0.06);

        worldPos.y += h * swellScale;
        vWorldPos = worldPos.xyz;
        vWaveHeight = h * swellScale;

        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `;

    const fragmentShader = /* glsl */ `
      uniform float uTime;
      uniform float uDetailLevel;
      uniform float uWindStrength;
      uniform vec2 uShipPos;
      uniform float uShipHeading;
      uniform float uShipSpeed;
      uniform float uShipTurnRate;
      uniform vec3 uSunDirection;
      uniform vec3 uSunColor;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      uniform vec3 uWaterDeep;
      uniform vec3 uWaterShallow;
      uniform vec3 uSkyHorizon;
      uniform vec3 uSkyZenith;

      varying vec3 vWorldPos;
      varying float vWaveHeight;

      // Fast smooth 2D noise for rich micro-ripples & specular sun sparkles
      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      float waterSurfaceHeight(vec2 p) {
        float t = uTime;
        float h = 0.0;
        h += noise(p * 0.18 + vec2(t * 0.26, t * 0.19)) * 0.48;
        h += noise(p * 0.44 + vec2(-t * 0.34, t * 0.29)) * 0.26;
        if (uDetailLevel > 1.5) {
          h += noise(p * 1.15 + vec2(t * 0.58, -t * 0.46)) * 0.13;
        }
        if (uDetailLevel > 2.5) {
          h += noise(p * 2.65 + vec2(-t * 0.85, -t * 0.72)) * 0.055;
        }
        if (uDetailLevel > 3.5) {
          h += noise(p * 5.2 + vec2(t * 1.15, t * 0.92)) * 0.025;
        }
        return h;
      }

      void main() {
        vec3 V = normalize(cameraPosition - vWorldPos);
        float camDist = length(cameraPosition - vWorldPos);

        // Compute multi-scale analytic normal with distance-adaptive epsilon to eliminate far-field aliasing
        float eps = mix(0.14, 1.25, smoothstep(15.0, 420.0, camDist));
        float hC = waterSurfaceHeight(vWorldPos.xz);
        float hX = waterSurfaceHeight(vWorldPos.xz + vec2(eps, 0.0));
        float hZ = waterSurfaceHeight(vWorldPos.xz + vec2(0.0, eps));
        float normalStrength = mix(0.75, 0.28, smoothstep(40.0, 520.0, camDist));
        vec3 N = normalize(vec3((hC - hX) * normalStrength / eps, 1.0, (hC - hZ) * normalStrength / eps));

        // Physically motivated Schlick Fresnel
        float NdotV = max(dot(N, V), 0.001);
        float fresnel = 0.03 + 0.97 * pow(1.0 - NdotV, 4.6);

        // Sky reflection tint along reflected view direction — keep rich marine hue even at low viewing angles
        vec3 R = reflect(-V, N);
        float skyGrad = clamp(R.y * 1.9 + 0.14, 0.0, 1.0);
        vec3 skyReflect = mix(mix(uWaterShallow, uSkyHorizon, 0.55), uSkyZenith, pow(skyGrad, 0.55));

        // Shallow turquoise glow near the crescent coastal bay & Port Caldera basin (z ~ -240..-380)
        float coastProximity = smoothstep(-190.0, -295.0, vWorldPos.z) * smoothstep(-460.0, -295.0, vWorldPos.z);
        float baySides = smoothstep(240.0, 35.0, abs(vWorldPos.x - 10.0));
        float shallowMask = clamp(coastProximity * baySides * 0.85, 0.0, 1.0);

        // Subtle emerald-turquoise subsurface scattering through sunlit wave crests
        vec3 L = normalize(uSunDirection);
        float backLight = pow(clamp(dot(V, -L + N * 0.35), 0.0, 1.0), 3.0);
        float crestMask = smoothstep(-0.15, 0.55, vWaveHeight + (hC - 0.45));
        vec3 waterBody = mix(uWaterDeep, uWaterShallow, shallowMask + crestMask * 0.28);
        waterBody += uWaterShallow * uSunColor * backLight * crestMask * 0.36;

        // Combine water refraction + sky reflection via physically balanced Fresnel
        vec3 color = mix(waterBody, skyReflect, clamp(fresnel * 0.68, 0.0, 0.78));

        // Dual-lobe sun specular glitter path across the ocean
        vec3 H = normalize(L + V);
        float NdotH = max(dot(N, H), 0.0);
        float broadSpec = pow(NdotH, 68.0) * 0.42;
        float crispGlint = pow(NdotH, 480.0) * 3.8;
        color += uSunColor * (broadSpec + crispGlint) * smoothstep(-0.02, 0.14, L.y);

        // --- DYNAMIC SHIP-LOCAL FOAM, BOW SPRAY & CURVED KELVIN STERN WAKE ---
        vec2 relWorld = vWorldPos.xz - uShipPos;
        float ch = cos(uShipHeading);
        float sh = sin(uShipHeading);
        // Forward = (-sh, -ch), Right = (ch, -sh), Aft = (sh, ch)
        float localRight = relWorld.x * ch - relWorld.y * sh;
        float localAft = relWorld.x * sh + relWorld.y * ch;

        float foamNoise = noise(vWorldPos.xz * 1.45 + vec2(uTime * 0.62, -uTime * 0.35));
        float fineFoam = noise(vWorldPos.xz * 3.1 - vec2(uTime * 0.85, uTime * 0.55));

        // 1. Soft water-line hull foam lapping around the moving Meridian
        vec2 shipEllVec = vec2(localRight / 4.2, localAft / 13.5);
        float shipEll = length(shipEllVec);
        float hullFoam = smoothstep(1.34, 0.96, shipEll) * smoothstep(0.75, 0.95, shipEll);
        float foamMask = hullFoam * smoothstep(0.28, 0.70, foamNoise) * (0.52 + uShipSpeed * 0.35);

        // 2. Dynamic Bow Wave Foam breaking into a frothy V-crest ahead of the stem
        float bowZ = localAft + 12.2; // 0 right at the bow cutwater, >0 aft along cheeks
        float bowBand = smoothstep(-2.4, 0.6, bowZ) * smoothstep(14.5, 0.8, bowZ);
        float bowVDist = abs(abs(localRight) - max(0.0, bowZ * 0.38 + 0.6));
        float bowCrest = bowBand * smoothstep(2.4, 0.15, bowVDist) * smoothstep(0.24, 0.74, fineFoam);
        foamMask += bowCrest * clamp(uShipSpeed * 1.05, 0.0, 0.95);

        // 3. Dynamic Curved Kelvin Stern Wake curving organically with turn rate!
        float wakeLen = 14.0 + uShipSpeed * 52.0;
        float aftDist = localAft - 8.8;
        if (aftDist > 0.0 && aftDist < wakeLen && uShipSpeed > 0.04) {
          float wakeT = aftDist / wakeLen; // 0 at stern .. 1 at far tail
          // Bend wake centerline opposite to ship turn rate so the trail curves cleanly through turns
          float curvedRight = localRight + uShipTurnRate * aftDist * aftDist * 0.015;
          float vArmPos = 2.1 + aftDist * 0.29;
          float vArmMask = smoothstep(2.5 + wakeT * 3.4, 0.25, abs(abs(curvedRight) - vArmPos));
          float centerWash = smoothstep(2.6 + wakeT * 3.8, 0.0, abs(curvedRight)) * 0.68;
          float wakeFade = (1.0 - wakeT) * (1.0 - wakeT) * smoothstep(0.0, 3.5, aftDist);
          float wakeFoamNoise = smoothstep(0.22, 0.78, foamNoise * 0.65 + fineFoam * 0.35);
          foamMask += (vArmMask * 0.85 + centerWash) * wakeFade * wakeFoamNoise * clamp(uShipSpeed * 1.1, 0.0, 0.92);
        }

        // Animated coastal surf foam washing softly along the crescent shoreline & rocky stacks
        float shoreBand = smoothstep(-245.0, -278.0, vWorldPos.z) * smoothstep(-335.0, -282.0, vWorldPos.z);
        float surfWave = sin(vWorldPos.z * 0.42 + uTime * 1.35 + foamNoise * 3.0) * 0.5 + 0.5;
        foamMask += shoreBand * smoothstep(0.55, 0.92, surfWave) * 0.24;

        // Wind-driven ocean crest whitecaps on stronger swells
        float windWhitecap = smoothstep(0.76 - (uWindStrength - 1.0) * 0.14, 0.92, hC);
        foamMask += windWhitecap * smoothstep(260.0, 20.0, camDist) * (0.12 + max(0.0, uWindStrength - 0.8) * 0.18);
        color = mix(color, mix(vec3(0.93, 0.96, 0.98), uSkyHorizon, 0.32), clamp(foamMask, 0.0, 0.78));

        // Seamless exponential atmospheric fog matching THREE.FogExp2
        float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * camDist * camDist);
        color = mix(color, uFogColor, clamp(fogFactor, 0.0, 1.0));

        gl_FragColor = vec4(color, 1.0);
      }
    `;

    const geo = new THREE.PlaneGeometry(2400, 2400, 180, 180);
    geo.rotateX(-Math.PI * 0.5);

    const mat = new THREE.ShaderMaterial({
      uniforms,
      vertexShader,
      fragmentShader,
      transparent: false,
      depthWrite: true,
    });

    const ocean = new THREE.Mesh(geo, mat);
    ocean.position.set(0, 0, -240);
    ocean.name = 'EydorOcean';
    this.oceanMesh = ocean;
    this.root.add(ocean);

    return uniforms;
  }

  private createMountainRanges(): void {
    // Majestic multi-ridge alpine silhouette sweeping behind the coastal bay & ancient city
    const width = 1850;
    const depth = 520;
    const segX = 148;
    const segZ = 48;
    const geo = new THREE.PlaneGeometry(width, depth, segX, segZ);
    geo.rotateX(-Math.PI * 0.5);

    const pos = geo.attributes.position as THREE.BufferAttribute;
    const colors = new Float32Array(pos.count * 3);
    const colLow = new THREE.Color('#4d5f66');
    const colMid = new THREE.Color('#74787f');
    const colHigh = new THREE.Color('#a49f98');
    const colSnow = new THREE.Color('#edece7');
    const tmp = new THREE.Color();

    for (let i = 0; i < pos.count; i++) {
      const lx = pos.getX(i);
      const lz = pos.getZ(i);
      const nx = lx / (width * 0.5); // -1 .. +1
      const nz = (lz + depth * 0.5) / depth; // 0 (back) .. 1 (front toward sea)

      // Smooth fade at front/back/side edges so mountain mass emerges organically from mist/water
      const edgeX = Math.max(0, 1 - Math.pow(Math.abs(nx), 3.4));
      const frontFade = THREE.MathUtils.smoothstep(nz, 1.0, 0.72);
      const backFade = THREE.MathUtils.smoothstep(nz, 0.0, 0.25);
      const envelope = edgeX * frontFade * backFade;

      // Dramatic alpine peaks framing left, center-left, and behind the eastern citadel
      const peakA = Math.exp(-Math.pow((lx + 240) / 210, 2)) * 1.15;
      const peakB = Math.exp(-Math.pow((lx - 65) / 180, 2)) * 0.95;
      const peakC = Math.exp(-Math.pow((lx - 340) / 230, 2)) * 1.25;
      const ridgeProfile = 0.55 + peakA + peakB + peakC;

      const rNoise = ridgedNoise2D(lx * 0.0042 + 4.1, lz * 0.0052 + 1.9, 5);
      const detail = fbm2D(lx * 0.014, lz * 0.014, 3) * 0.22;
      const elevation = Math.max(-8, envelope * (rNoise * 135 * ridgeProfile + detail * 42) - 6);

      pos.setY(i, elevation);

      // Elevation-based atmospheric alpine rock & snow coloration
      if (elevation < 38) {
        tmp.lerpColors(colLow, colMid, THREE.MathUtils.clamp(elevation / 38, 0, 1));
      } else if (elevation < 118) {
        tmp.lerpColors(colMid, colHigh, (elevation - 38) / 80);
      } else {
        const snowMix = THREE.MathUtils.clamp((elevation - 118) / 52, 0, 1);
        tmp.lerpColors(colHigh, colSnow, snowMix);
      }
      colors[i * 3] = tmp.r;
      colors[i * 3 + 1] = tmp.g;
      colors[i * 3 + 2] = tmp.b;
    }

    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();

    const mountainMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.95,
      metalness: 0.02,
      flatShading: false,
    });

    const mountains = new THREE.Mesh(geo, mountainMat);
    mountains.position.set(0, -1, -550 + COAST_OFFSET_Z);
    mountains.name = 'EydorMountainRange';
    this.root.add(mountains);
  }

  private createCoastlineAndCliffs(cliffMat: THREE.Material): void {
    // Sculpted eastern coastal cliff massif supporting the Ancient City of Eydor / Caldera
    const buildCliffIsland = (
      cx: number,
      cz: number,
      rx: number,
      rz: number,
      peakY: number,
      plateauY: number,
      seedOffset: number
    ) => {
      const geo = new THREE.PlaneGeometry(rx * 2.4, rz * 2.4, 58, 58);
      geo.rotateX(-Math.PI * 0.5);
      const pos = geo.attributes.position as THREE.BufferAttribute;
      const colors = new Float32Array(pos.count * 3);
      const wetRock = new THREE.Color('#40464b');
      const dryCliff = new THREE.Color('#857b6f');
      const mossyTop = new THREE.Color('#5e7350');
      const tmp = new THREE.Color();

      for (let i = 0; i < pos.count; i++) {
        const lx = pos.getX(i);
        const lz = pos.getZ(i);
        const wx = cx + lx;
        const wz = cz + lz;
        const radial = Math.hypot(lx / rx, lz / rz);
        const coastWarp = (fbm2D(wx * 0.018 + seedOffset, wz * 0.018, 4) - 0.5) * 0.42;
        const r = radial + coastWarp;

        // Steep dramatic sea cliff profile rising abruptly from the water to a sculpted terrace
        const mask = 1 - THREE.MathUtils.smoothstep(r, 0.42, 1.05);
        const ridge = ridgedNoise2D(wx * 0.022 + seedOffset, wz * 0.022, 4);
        let h = -7 + mask * (peakY * (0.62 + ridge * 0.58));

        // Optional flat-ish terraced city plateau near the top so buildings sit naturally
        if (plateauY > 0 && h > plateauY) {
          h = plateauY + (h - plateauY) * 0.34;
        }
        pos.setY(i, h);

        if (h < 3.5) {
          tmp.lerpColors(wetRock, dryCliff, THREE.MathUtils.clamp((h + 2) / 5.5, 0, 1));
        } else if (h < plateauY * 0.75) {
          tmp.copy(dryCliff);
        } else {
          tmp.lerpColors(dryCliff, mossyTop, THREE.MathUtils.clamp((h - plateauY * 0.65) / 14, 0, 0.72));
        }
        colors[i * 3] = tmp.r;
        colors[i * 3 + 1] = tmp.g;
        colors[i * 3 + 2] = tmp.b;
      }

      geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      geo.computeVertexNormals();
      const mesh = new THREE.Mesh(geo, cliffMat);
      mesh.position.set(cx, 0, cz);
      mesh.receiveShadow = true;
      this.root.add(mesh);
    };

    // Main Eastern City Cliff Massif (Caldera / Ancient Eydor headland — rises cleanly behind the waterfront warehouses!)
    buildCliffIsland(78, -220 + COAST_OFFSET_Z, 92, 62, 46, 33, 1.2);
    // Lower harbor cliff terrace rising behind Port Archive & Harbor Square (south skirt clear of z > -296)
    buildCliffIsland(30, -182 + COAST_OFFSET_Z, 34, 24, 17, 11, 4.7);
    // Far Eastern coastal continuation ridge
    buildCliffIsland(215, -245 + COAST_OFFSET_Z, 115, 88, 64, 0, 8.3);

    // Western Rocky Headland & Lighthouse Promontory
    buildCliffIsland(-108, -175 + COAST_OFFSET_Z, 76, 66, 44, 0, 12.1);
    buildCliffIsland(-56, -128 + COAST_OFFSET_Z, 23, 21, 20, 15.5, 15.4);
    // Far Western misty cliff spur
    buildCliffIsland(-245, -210 + COAST_OFFSET_Z, 105, 82, 58, 0, 19.6);

    // Dramatic jagged sea stacks framing the navigable Morven Channel without blocking the fairway
    const seaStacks: Array<[number, number, number, number, number]> = [
      [-14, -144 + COAST_OFFSET_Z, 8.5, 22, 7.5],
      [-82, -104 + COAST_OFFSET_Z, 7.5, 16, 6.5],
      [-64, -182, 6.0, 13.0, 5.4],
      [36, -212, 6.2, 11.5, 5.5],
      [126, -135 + COAST_OFFSET_Z, 11, 24, 9.5],
      [-148, -118 + COAST_OFFSET_Z, 12, 27, 10],
      [158, -162 + COAST_OFFSET_Z, 14, 31, 12],
      [-48, -168 + COAST_OFFSET_Z, 8.5, 19, 7.5],
    ];

    const stackMat = (cliffMat as THREE.MeshStandardMaterial).clone();
    stackMat.vertexColors = false;
    stackMat.color = new THREE.Color('#7a746c');

    for (let s = 0; s < seaStacks.length; s++) {
      const [sx, sz, radX, h, radZ] = seaStacks[s]!;
      const geo = new THREE.DodecahedronGeometry(1, 2);
      const pos = geo.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i++) {
        const vx = pos.getX(i);
        const vy = pos.getY(i);
        const vz = pos.getZ(i);
        const n = 0.72 + fbm2D(vx * 2.1 + s * 3.7, vz * 2.1 + vy * 1.6, 3) * 0.56;
        // Wider base, jagged craggy summit
        const taper = vy > 0 ? 1 - vy * 0.36 : 1.15;
        pos.setXYZ(i, vx * radX * n * taper, vy * h * 0.55 + h * 0.32, vz * radZ * n * taper);
      }
      geo.computeVertexNormals();
      const stack = new THREE.Mesh(geo, stackMat);
      stack.position.set(sx, -2.5, sz);
      this.root.add(stack);
    }

    // Instanced Mediterranean coastal cypresses & pines along cliff ledges
    this.buildCoastalFoliage();
  }

  private buildCoastalFoliage(): void {
    const foliageGeo = new THREE.ConeGeometry(1.4, 7.2, 7);
    foliageGeo.translate(0, 3.6, 0);
    const foliageMat = new THREE.MeshStandardMaterial({
      color: '#2c4134',
      roughness: 0.92,
      metalness: 0.0,
    });

    const placements: Array<[number, number, number, number]> = [];
    // Clusters along eastern cliff rims & western headland
    const clusters: Array<{ cx: number; cz: number; y: number; r: number; count: number }> = [
      { cx: 50, cz: -186 + COAST_OFFSET_Z, y: 24, r: 22, count: 48 },
      { cx: 95, cz: -212 + COAST_OFFSET_Z, y: 31, r: 28, count: 55 },
      { cx: 28, cz: -178 + COAST_OFFSET_Z, y: 12, r: 14, count: 24 },
      { cx: -86, cz: -156 + COAST_OFFSET_Z, y: 22, r: 24, count: 52 },
      { cx: -125, cz: -182 + COAST_OFFSET_Z, y: 29, r: 30, count: 48 },
      { cx: -58, cz: -129 + COAST_OFFSET_Z, y: 15.5, r: 10, count: 16 },
    ];

    let idxSeed = 1;
    for (const c of clusters) {
      for (let i = 0; i < c.count; i++) {
        idxSeed++;
        const ang = hash2(idxSeed, 1.3) * Math.PI * 2;
        const rad = Math.sqrt(hash2(idxSeed, 2.7)) * c.r;
        const x = c.cx + Math.cos(ang) * rad;
        const z = c.cz + Math.sin(ang) * rad;
        const scale = 0.72 + hash2(idxSeed, 4.1) * 0.95;
        const y = c.y - (rad / c.r) * 4.5 + (hash2(idxSeed, 6.2) - 0.5) * 2.5;
        placements.push([x, y, z, scale]);
      }
    }

    const inst = new THREE.InstancedMesh(foliageGeo, foliageMat, placements.length);
    const dummy = new THREE.Object3D();
    const shade = new THREE.Color();
    for (let i = 0; i < placements.length; i++) {
      const [x, y, z, s] = placements[i]!;
      dummy.position.set(x, y, z);
      dummy.scale.set(s * (0.85 + hash2(i, 9.1) * 0.3), s, s * (0.85 + hash2(i, 9.1) * 0.3));
      dummy.rotation.y = hash2(i, 5.5) * Math.PI * 2;
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);

      shade.setHSL(0.39 + (hash2(i, 7.7) - 0.5) * 0.05, 0.25, 0.16 + hash2(i, 8.2) * 0.08);
      inst.setColorAt(i, shade);
    }
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    this.root.add(inst);
  }

  private createAncientCoastalCity(
    stoneMat: THREE.Material,
    goldRoofMat: THREE.Material,
    verdigrisMat: THREE.Material,
    vesselMats: HarborVesselMaterials
  ): void {
    const cityGroup = new THREE.Group();
    cityGroup.name = 'AncientCityCaldera';
    cityGroup.position.z = COAST_OFFSET_Z;

    const warmWindowMat = new THREE.MeshStandardMaterial({
      color: '#ffd999',
      emissive: '#ff9d3b',
      emissiveIntensity: 2.2,
      roughness: 0.3,
    });

    const terracottaMat = new THREE.MeshStandardMaterial({
      color: '#8f523a',
      roughness: 0.85,
      metalness: 0.04,
    });

    // --- 1. GRAND CITADEL & OBSERVATORY SPIRE crowning the eastern cliff ---
    const citadel = new THREE.Group();
    citadel.position.set(66, 33, -196);

    // Massive terraced stone acropolis plinth
    const plinth1 = new THREE.Mesh(new THREE.CylinderGeometry(20, 24, 9, 10), stoneMat);
    plinth1.position.y = 4.5;
    const plinth2 = new THREE.Mesh(new THREE.CylinderGeometry(14.5, 16.5, 11, 10), stoneMat);
    plinth2.position.y = 14.5;
    citadel.add(plinth1, plinth2);

    // Flying buttress ribs around the lower citadel drum
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI * 2) / 8;
      const buttress = new THREE.Mesh(new THREE.BoxGeometry(2.2, 16, 5.5), stoneMat);
      buttress.position.set(Math.cos(a) * 16.5, 11, Math.sin(a) * 16.5);
      buttress.rotation.y = -a + Math.PI * 0.5;
      citadel.add(buttress);
    }

    // Pillared sanctuary rotunda & glowing amber chamber
    const coreGlow = new THREE.Mesh(new THREE.CylinderGeometry(8.2, 8.2, 10, 12), warmWindowMat);
    coreGlow.position.y = 24.5;
    citadel.add(coreGlow);

    for (let i = 0; i < 12; i++) {
      const a = (i * Math.PI * 2) / 12;
      const col = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.9, 12, 8), stoneMat);
      col.position.set(Math.cos(a) * 11.2, 25, Math.sin(a) * 11.2);
      citadel.add(col);
    }

    // Ribbed gilded Observatory dome & soaring spire
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(11.4, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.52),
      goldRoofMat
    );
    dome.position.y = 30.5;
    const lanternTop = new THREE.Mesh(new THREE.CylinderGeometry(2.8, 3.8, 7.5, 8), stoneMat);
    lanternTop.position.y = 43;
    const spire = new THREE.Mesh(new THREE.ConeGeometry(2.4, 15, 8), goldRoofMat);
    spire.position.y = 54;
    citadel.add(dome, lanternTop, spire);

    // Subtle slowly rotating golden armillary rings around the Citadel spire (hint of Zero Coordinate!)
    const ringsPivot = new THREE.Group();
    ringsPivot.position.y = 48.5;
    const arm1 = new THREE.Mesh(new THREE.TorusGeometry(6.8, 0.26, 8, 32), goldRoofMat);
    const arm2 = new THREE.Mesh(new THREE.TorusGeometry(5.2, 0.22, 8, 28), goldRoofMat);
    arm2.rotation.x = Math.PI * 0.38;
    ringsPivot.add(arm1, arm2);
    this.citadelRings = ringsPivot;
    citadel.add(ringsPivot);

    cityGroup.add(citadel);

    // --- 2. ICONIC COASTAL WATCHTOWERS & BELL TOWERS ---
    const towerSpecs: Array<{ x: number; y: number; z: number; h: number; r: number; roof: 'gold' | 'verdigris' }> = [
      { x: 35, y: 13, z: -168, h: 25, r: 3.8, roof: 'verdigris' },
      { x: 51, y: 23, z: -178, h: 28, r: 4.1, roof: 'gold' },
      { x: 86, y: 30, z: -184, h: 27, r: 4.0, roof: 'verdigris' },
      { x: 108, y: 24, z: -172, h: 22, r: 3.5, roof: 'gold' },
      { x: 20, y: 12, z: -166, h: 20, r: 3.2, roof: 'verdigris' },
      { x: 88, y: 33, z: -216, h: 31, r: 4.4, roof: 'gold' },
    ];

    for (const t of towerSpecs) {
      const tower = new THREE.Group();
      tower.position.set(t.x, t.y, t.z);

      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(t.r * 0.82, t.r, t.h, 8), stoneMat);
      shaft.position.y = t.h * 0.5;
      const crown = new THREE.Mesh(new THREE.CylinderGeometry(t.r * 1.1, t.r * 0.86, 2.6, 8), stoneMat);
      crown.position.y = t.h + 1.0;
      const belfryGlow = new THREE.Mesh(new THREE.CylinderGeometry(t.r * 0.65, t.r * 0.65, 3.2, 8), warmWindowMat);
      belfryGlow.position.y = t.h + 3.4;
      const roofMesh = new THREE.Mesh(
        new THREE.ConeGeometry(t.r * 1.12, t.h * 0.38, 8),
        t.roof === 'gold' ? goldRoofMat : verdigrisMat
      );
      roofMesh.position.y = t.h + 5.0 + t.h * 0.19;

      tower.add(shaft, crown, belfryGlow, roofMesh);
      cityGroup.add(tower);
    }

    // --- 3. ANCIENT SEA AQUEDUCT / COLONNADED VIADUCT spanning the western cove (clear of Fisherman's Corner & Archive) ---
    const viaductGroup = new THREE.Group();
    const pierCount = 5;
    const startX = -20;
    const endX = 11;
    const viaductZ = -146;
    const topY = 14.2;

    for (let i = 0; i < pierCount; i++) {
      const px = THREE.MathUtils.lerp(startX, endX, i / (pierCount - 1));
      const pierH = topY + 6;
      const pier = new THREE.Mesh(new THREE.BoxGeometry(2.8, pierH, 3.6), stoneMat);
      pier.position.set(px, topY - pierH * 0.5, viaductZ);
      viaductGroup.add(pier);

      // Arched span between adjacent piers (skip span 1 slightly broken for ancient ruin storytelling!)
      if (i < pierCount - 1 && i !== 1) {
        const nextX = THREE.MathUtils.lerp(startX, endX, (i + 1) / (pierCount - 1));
        const spanW = nextX - px;
        const deckSlab = new THREE.Mesh(new THREE.BoxGeometry(spanW + 0.6, 1.9, 3.4), stoneMat);
        deckSlab.position.set((px + nextX) * 0.5, topY + 0.85, viaductZ);
        viaductGroup.add(deckSlab);

        const arch = new THREE.Mesh(
          new THREE.TorusGeometry(spanW * 0.42, 0.85, 6, 14, Math.PI),
          stoneMat
        );
        arch.position.set((px + nextX) * 0.5, topY - 2.6, viaductZ);
        viaductGroup.add(arch);
      }
    }
    cityGroup.add(viaductGroup);

    // --- 4. WESTERN HEADLAND LIGHTHOUSE with sweeping golden beam ---
    const lhGroup = new THREE.Group();
    lhGroup.position.set(-56, 15.5, -128);

    const lhBase = new THREE.Mesh(new THREE.CylinderGeometry(4.6, 5.8, 5, 10), stoneMat);
    lhBase.position.y = 2.5;
    const lhShaft = new THREE.Mesh(new THREE.CylinderGeometry(3.0, 4.2, 18, 12), stoneMat);
    lhShaft.position.y = 14;
    const lhBalcony = new THREE.Mesh(new THREE.CylinderGeometry(4.1, 3.4, 1.4, 12), stoneMat);
    lhBalcony.position.y = 23.2;
    const lhLantern = new THREE.Mesh(new THREE.CylinderGeometry(2.3, 2.3, 3.4, 12), warmWindowMat);
    lhLantern.position.y = 25.4;
    const lhRoof = new THREE.Mesh(new THREE.ConeGeometry(3.0, 4.8, 12), verdigrisMat);
    lhRoof.position.y = 29.5;
    lhGroup.add(lhBase, lhShaft, lhBalcony, lhLantern, lhRoof);

    // Sweeping translucent volumetric-style golden light beam
    const beamPivot = new THREE.Group();
    beamPivot.position.y = 25.4;
    const beamMat = new THREE.MeshBasicMaterial({
      color: '#ffdb94',
      transparent: true,
      opacity: 0.14,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    const beamGeo = new THREE.ConeGeometry(16, 130, 16, 1, true);
    beamGeo.translate(0, -65, 0);
    beamGeo.rotateX(Math.PI * 0.5);
    const beamA = new THREE.Mesh(beamGeo, beamMat);
    const beamB = new THREE.Mesh(beamGeo, beamMat);
    beamB.rotation.y = Math.PI;
    beamPivot.add(beamA, beamB);
    this.lighthouseBeamPivot = beamPivot;
    lhGroup.add(beamPivot);
    cityGroup.add(lhGroup);

    // --- 5. TERRACED HARBOR QUAYS, BREAKWATER & CASCADING CITY FABRIC ---
    // Harbor seawall & warm flickering harbor beacons (kept cleanly east of the arrival berth slip)
    const quay = new THREE.Mesh(new THREE.BoxGeometry(50, 4.6, 10), stoneMat);
    quay.position.set(54, 1.1, -144.5);
    quay.rotation.y = 0.24;
    cityGroup.add(quay);

    // Upper city cliff terrace beacons (kept cleanly off the walkable Harbor Square & Main Quay!)
    const beaconCoords: Array<[number, number, number]> = [
      [24, 15.5, -168],
      [42, 18.5, -172],
      [64, 22.0, -178],
      [84, 25.0, -182],
      [-37, 6.2, -118],
    ];
    for (const [bx, by, bz] of beaconCoords) {
      const brazier = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 0.9, 2.2, 6), stoneMat);
      brazier.position.set(bx, by - 0.6, bz);
      const flame = new THREE.Mesh(new THREE.SphereGeometry(0.85, 8, 8), warmWindowMat);
      flame.position.set(bx, by + 0.85, bz);
      cityGroup.add(brazier, flame);
    }

    // Instanced Mediterranean-fantasy terraced buildings cascading up the eastern cliffs
    const buildingCount = 165;
    const bodyGeo = new THREE.BoxGeometry(1, 1, 1);
    const roofGeo = new THREE.ConeGeometry(0.82, 0.55, 4);
    roofGeo.rotateY(Math.PI * 0.25);

    const bodyInst = new THREE.InstancedMesh(bodyGeo, stoneMat, buildingCount);
    const roofInst = new THREE.InstancedMesh(roofGeo, terracottaMat, buildingCount);
    const winInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1.02, 0.22, 1.02), warmWindowMat, Math.floor(buildingCount * 0.55));

    const dummy = new THREE.Object3D();
    const tint = new THREE.Color();
    let winIdx = 0;

    for (let i = 0; i < buildingCount; i++) {
      // Distribute across 3 dramatic cliff terraces facing the bay
      const tier = i % 3;
      const u = hash2(i * 1.7, 3.1);
      const v = hash2(i * 2.9, 7.4);

      let bx: number, bz: number, by: number;
      if (tier === 0) {
        // Lower cliff terrace behind the walkable port warehouses
        bx = 18 + u * 68;
        bz = -164 - v * 20;
        by = 10 + v * 7;
      } else if (tier === 1) {
        // Mid cliffside residential/guild terrace
        bx = 34 + u * 78;
        bz = -176 - v * 28;
        by = 17 + v * 11;
      } else {
        // Upper acropolis terrace flanking the Grand Citadel
        bx = 44 + u * 76;
        bz = -196 - v * 34;
        by = 27 + v * 8;
      }

      // Avoid clipping inside the Grand Citadel plinth
      if (Math.hypot(bx - 66, bz + 196) < 23) {
        bx += 28;
      }

      const w = 3.2 + hash2(i, 11.2) * 5.5;
      const d = 3.2 + hash2(i, 13.5) * 5.2;
      const h = 4.2 + hash2(i, 15.8) * 9.5;
      const rotY = (hash2(i, 18.1) - 0.5) * 0.9;

      dummy.position.set(bx, by + h * 0.5, bz);
      dummy.scale.set(w, h, d);
      dummy.rotation.set(0, rotY, 0);
      dummy.updateMatrix();
      bodyInst.setMatrixAt(i, dummy.matrix);

      tint.setHSL(0.09 + (hash2(i, 21.1) - 0.5) * 0.03, 0.16, 0.68 + (hash2(i, 23.3) - 0.5) * 0.16);
      bodyInst.setColorAt(i, tint);

      dummy.position.set(bx, by + h + (Math.max(w, d) * 0.34) * 0.5, bz);
      dummy.scale.set(w * 1.05, Math.max(w, d) * 0.62, d * 1.05);
      dummy.rotation.set(0, rotY, 0);
      dummy.updateMatrix();
      roofInst.setMatrixAt(i, dummy.matrix);

      if (winIdx < winInst.count && hash2(i, 27.4) > 0.42) {
        dummy.position.set(bx, by + h * 0.68, bz);
        dummy.scale.set(w * 0.86, 1.4, d * 0.86);
        dummy.rotation.set(0, rotY, 0);
        dummy.updateMatrix();
        winInst.setMatrixAt(winIdx, dummy.matrix);
        winIdx++;
      }
    }

    bodyInst.instanceMatrix.needsUpdate = true;
    roofInst.instanceMatrix.needsUpdate = true;
    winInst.count = winIdx;
    winInst.instanceMatrix.needsUpdate = true;
    if (bodyInst.instanceColor) bodyInst.instanceColor.needsUpdate = true;

    cityGroup.add(bodyInst, roofInst, winInst);

    // --- 6. DISTANT HARBOR SAILING SILHOUETTES in open outer bay (clear of mole & arrival berth) ---
    this.addDistantVesselSilhouette(cityGroup, -92, -62, 0.55, vesselMats);
    this.addDistantVesselSilhouette(cityGroup, 76, -82, -0.35, vesselMats);

    this.root.add(cityGroup);
  }

  private addDistantVesselSilhouette(
    parent: THREE.Group,
    x: number,
    z: number,
    rotY: number,
    vesselMats: HarborVesselMaterials
  ): void {
    const vessel = buildDistantSailingVessel(vesselMats);
    vessel.position.set(x, 0.15, z);
    vessel.rotation.y = rotY;
    parent.add(vessel);
    this.floatingHarborProps.push({
      group: vessel,
      baseY: 0.15,
      phase: x * 0.11 + z * 0.07,
      rollAmp: 0.022,
    });
  }

  /**
   * Task 5 / 5.2: Historic Port Caldera commercial waterfront extending the existing terraced city.
   * Features a clearly marked dedicated Main Expedition Berth alongside (14.0, -260.3),
   * dressed stone quays, timber cargo piers, dockside cranes, arched warehouses,
   * color-signaled harbor gate bastions, and four distinct sculpted wooden sailing vessels.
   */
  private buildHistoricPortCaldera(
    resources: ResourceManager,
    stoneMat: THREE.Material,
    goldRoofMat: THREE.Material,
    verdigrisMat: THREE.Material,
    textures: ProceduralTexturePack,
    vesselMats: HarborVesselMaterials
  ): void {
    const portGroup = new THREE.Group();
    portGroup.name = 'HistoricPortCaldera';

    const timberMat = resources.registerMaterial(
      'caldera_port_timber_mat',
      new THREE.MeshStandardMaterial({
        map: textures.darkOak.map,
        color: '#6b4c32',
        roughness: 0.86,
        metalness: 0.04,
      })
    );
    const berthDeckMat = resources.registerMaterial(
      'caldera_berth_deck_mat',
      new THREE.MeshStandardMaterial({
        map: textures.deckPlanks.map,
        bumpMap: textures.deckPlanks.bumpMap,
        bumpScale: 0.04,
        color: '#b59467',
        roughness: 0.82,
        metalness: 0.03,
      })
    );
    const crateMat = resources.registerMaterial(
      'caldera_port_crate_mat',
      new THREE.MeshStandardMaterial({
        map: textures.crateWood.map,
        color: '#8f6c44',
        roughness: 0.88,
      })
    );
    const ropeMat = resources.registerMaterial(
      'caldera_port_rope_mat',
      new THREE.MeshStandardMaterial({
        map: textures.rope.map,
        color: '#c2ab82',
        roughness: 0.94,
      })
    );
    const terracottaMat = resources.registerMaterial(
      'caldera_port_terracotta_mat',
      new THREE.MeshStandardMaterial({
        color: '#8a4c36',
        roughness: 0.84,
        metalness: 0.04,
      })
    );
    const ironMat = resources.registerMaterial(
      'caldera_port_iron_mat',
      new THREE.MeshStandardMaterial({
        color: '#2d3136',
        roughness: 0.52,
        metalness: 0.78,
      })
    );
    const lanternGlowMat = resources.registerMaterial(
      'caldera_port_lantern_mat',
      new THREE.MeshStandardMaterial({
        color: '#ffe0a0',
        emissive: '#ff9b36',
        emissiveIntensity: 2.3,
        roughness: 0.25,
      })
    );
    const portSignalRedMat = resources.registerMaterial(
      'caldera_signal_red_mat',
      new THREE.MeshStandardMaterial({
        color: '#ff9c8a',
        emissive: '#e03e2d',
        emissiveIntensity: 2.7,
        roughness: 0.2,
      })
    );
    const stbdSignalEmeraldMat = resources.registerMaterial(
      'caldera_signal_emerald_mat',
      new THREE.MeshStandardMaterial({
        color: '#a8ffe0',
        emissive: '#22c78e',
        emissiveIntensity: 2.6,
        roughness: 0.2,
      })
    );
    const berthBannerMat = resources.registerMaterial(
      'caldera_berth_banner_mat',
      new THREE.MeshStandardMaterial({
        color: '#8e2820',
        emissive: '#2a0906',
        roughness: 0.82,
        side: THREE.DoubleSide,
      })
    );
    const emeraldBannerMat = resources.registerMaterial(
      'caldera_emerald_banner_mat',
      new THREE.MeshStandardMaterial({
        color: '#2c685c',
        emissive: '#091f1b',
        roughness: 0.82,
        side: THREE.DoubleSide,
      })
    );
    const haloAmberMat = resources.registerMaterial(
      'caldera_halo_amber_mat',
      new THREE.SpriteMaterial({
        map: textures.softMist,
        color: '#ffcf76',
        transparent: true,
        opacity: 0.42,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    );
    const haloEmeraldMat = resources.registerMaterial(
      'caldera_halo_emerald_mat',
      new THREE.SpriteMaterial({
        map: textures.softMist,
        color: '#4cf0b8',
        transparent: true,
        opacity: 0.42,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    );

    const buildTaperedPennantGeo = (len: number, height: number): THREE.BufferGeometry => {
      const geo = new THREE.PlaneGeometry(len, height, 6, 1);
      geo.translate(len * 0.5, 0, 0);
      const pos = geo.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i++) {
        const u = pos.getX(i) / len;
        pos.setY(i, pos.getY(i) * (1 - 0.88 * u));
        pos.setZ(i, Math.sin(u * Math.PI * 1.5) * 0.08 * u);
      }
      geo.computeVertexNormals();
      return geo;
    };

    // 1. Main Dressed-Stone Commercial Quay & Waterfront Esplanade cleanly behind arrival berth (14.0, -260.3)
    const mainQuay = new THREE.Mesh(new THREE.BoxGeometry(56, 5.2, 15), stoneMat);
    mainQuay.position.set(54.0, 1.3, -284.0);
    mainQuay.rotation.y = 0.24;
    mainQuay.receiveShadow = true;
    portGroup.add(mainQuay);

    // Dedicated Main Expedition Arrival Pier grouped in local coordinates for exact berth alignment
    const arrivalPierGroup = new THREE.Group();
    arrivalPierGroup.position.set(24.9, 0, -258.4);
    arrivalPierGroup.rotation.y = -0.34;

    const arrivalPier = new THREE.Mesh(new THREE.BoxGeometry(9.8, 4.6, 28.0), stoneMat);
    arrivalPier.position.set(0, 1.0, 0);
    arrivalPier.receiveShadow = true;
    arrivalPierGroup.add(arrivalPier);

    // Distinctive timber-planked promenade walkway & brass-trimmed coping marking the dedicated Meridian berth
    const berthWalkway = new THREE.Mesh(new THREE.BoxGeometry(3.1, 0.14, 25.4), berthDeckMat);
    berthWalkway.position.set(-2.35, 3.35, 0);
    berthWalkway.receiveShadow = true;
    const brassEdgeCurb = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.18, 26.8), goldRoofMat);
    brassEdgeCurb.position.set(-4.72, 3.36, 0);
    // Continuous oak rubbing strake beam along the waterside berthing wall
    const rubbingBeam = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.34, 26.6), timberMat);
    rubbingBeam.position.set(-5.02, 2.75, 0);
    arrivalPierGroup.add(berthWalkway, brassEdgeCurb, rubbingBeam);

    // Instanced heavy oak dock fender pilings along the free waterside (-X) face (1 draw call)
    const fenderCount = 11;
    const fenderGeo = new THREE.CylinderGeometry(0.18, 0.22, 4.4, 7);
    const fenderInst = new THREE.InstancedMesh(fenderGeo, timberMat, fenderCount);
    const tmpObj = new THREE.Object3D();
    for (let i = 0; i < fenderCount; i++) {
      const lz = -12.5 + i * 2.5;
      tmpObj.position.set(-5.02, 1.35, lz);
      tmpObj.rotation.set(0, 0, 0);
      tmpObj.scale.set(1, 1, 1);
      tmpObj.updateMatrix();
      fenderInst.setMatrixAt(i, tmpObj.matrix);
    }
    fenderInst.instanceMatrix.needsUpdate = true;
    arrivalPierGroup.add(fenderInst);

    // Instanced iron mooring bollards + coiled hemp mooring hawsers along the waterside coping (2 draw calls)
    const bollardInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.28, 0.34, 0.95, 8), ironMat, 5);
    const hawserInst = new THREE.InstancedMesh(new THREE.TorusGeometry(0.42, 0.09, 7, 14), ropeMat, 5);
    for (let i = 0; i < 5; i++) {
      const lz = (i - 2) * 5.2;
      tmpObj.position.set(-4.15, 3.65, lz);
      tmpObj.rotation.set(0, 0, 0);
      tmpObj.scale.set(1, 1, 1);
      tmpObj.updateMatrix();
      bollardInst.setMatrixAt(i, tmpObj.matrix);

      tmpObj.position.set(-3.28, 3.45, lz + 0.45);
      tmpObj.rotation.set(Math.PI * 0.5, 0, 0);
      tmpObj.updateMatrix();
      hawserInst.setMatrixAt(i, tmpObj.matrix);
    }
    bollardInst.instanceMatrix.needsUpdate = true;
    hawserInst.instanceMatrix.needsUpdate = true;
    arrivalPierGroup.add(bollardInst, hawserInst);

    // Disembarkation boarding steps & oak gangway landing stage on the mid-pier waterside edge
    const gangwayLanding = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.24, 4.6), berthDeckMat);
    gangwayLanding.position.set(-5.3, 2.05, 1.8);
    gangwayLanding.receiveShadow = true;
    arrivalPierGroup.add(gangwayLanding);

    const stepInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1.0, 0.16, 0.62), berthDeckMat, 5);
    for (let s = 0; s < 5; s++) {
      tmpObj.position.set(-5.25, 2.24 + s * 0.23, -0.35 - s * 0.52);
      tmpObj.rotation.set(0, 0, 0);
      tmpObj.scale.set(1, 1, 1);
      tmpObj.updateMatrix();
      stepInst.setMatrixAt(s, tmpObj.matrix);
    }
    stepInst.instanceMatrix.needsUpdate = true;
    arrivalPierGroup.add(stepInst);

    // Oak gangway handrail & warm brass boarding-gate arch welcoming the Meridian
    for (const rz of [-0.4, 4.0]) {
      const archPost = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.14, 3.2, 8), timberMat);
      archPost.position.set(-3.75, 4.9, rz);
      arrivalPierGroup.add(archPost);
    }
    const archBeam = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.28, 4.9), timberMat);
    archBeam.position.set(-3.75, 6.45, 1.8);
    const archPlaque = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.44, 2.1), goldRoofMat);
    archPlaque.position.set(-3.78, 6.45, 1.8);
    const archLamp = new THREE.Mesh(new THREE.SphereGeometry(0.32, 8, 8), lanternGlowMat);
    archLamp.position.set(-3.75, 5.95, 1.8);
    arrivalPierGroup.add(archBeam, archPlaque, archLamp);

    // Tall distinctive Berth Signal Beacons & fluttering expedition pennants at seaward & landward ends
    for (const [lx, lz, isSeaward, phase] of [
      [-3.85, 12.2, true, 0.4],
      [-3.85, -12.0, false, 2.2],
    ] as const) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.2, 6.2, 8), timberMat);
      post.position.set(lx, 6.2, lz);
      const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.26, 0.35, 8), goldRoofMat);
      collar.position.set(lx, 9.2, lz);
      const lamp = new THREE.Mesh(
        new THREE.SphereGeometry(0.54, 10, 8),
        isSeaward ? stbdSignalEmeraldMat : lanternGlowMat
      );
      lamp.position.set(lx, 9.65, lz);
      const halo = new THREE.Sprite(isSeaward ? haloEmeraldMat : haloAmberMat);
      halo.position.set(lx, 9.65, lz);
      halo.scale.set(4.2, 4.2, 1);
      arrivalPierGroup.add(post, collar, lamp, halo);

      // Fluttering tapered nautical harbor berth signal pennant
      const banner = new THREE.Mesh(
        buildTaperedPennantGeo(1.7, 0.42),
        isSeaward ? emeraldBannerMat : berthBannerMat
      );
      banner.position.set(lx, 8.55, lz);
      banner.rotation.y = 0.4;
      arrivalPierGroup.add(banner);
      this.harborBanners.push({ mesh: banner, baseYaw: 0.4, phase });
    }
    portGroup.add(arrivalPierGroup);

    for (const [lx, lz] of [
      [42.5, -271.0],
      [56.5, -274.5],
    ] as const) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.19, 4.6, 8), timberMat);
      post.position.set(lx, 5.4, lz);
      const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.45, 8, 8), lanternGlowMat);
      lamp.position.set(lx, 7.85, lz);
      portGroup.add(post, lamp);
    }

    // 2. Two Heavy Timber Cargo Piers extending out on oak pilings into the harbor basin
    const buildTimberPier = (px: number, pz: number, rotY: number, length: number) => {
      const pier = new THREE.Group();
      pier.position.set(px, 2.5, pz);
      pier.rotation.y = rotY;
      const deck = new THREE.Mesh(new THREE.BoxGeometry(5.2, 0.42, length), timberMat);
      deck.receiveShadow = true;
      pier.add(deck);
      const pilingGeo = new THREE.CylinderGeometry(0.24, 0.28, 6.2, 7);
      for (let z = -length * 0.45; z <= length * 0.45; z += 4.2) {
        for (const sx of [-2.1, 2.1]) {
          const piling = new THREE.Mesh(pilingGeo, timberMat);
          piling.position.set(sx, -2.9, z);
          pier.add(piling);
        }
      }
      // Stacked trade barrels & cargo crates on pier deck
      const crate1 = new THREE.Mesh(new THREE.BoxGeometry(1.3, 1.15, 1.3), crateMat);
      crate1.position.set(1.2, 0.78, -2.2);
      const crate2 = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.95, 1.1), crateMat);
      crate2.position.set(1.1, 0.68, -0.7);
      const crate3 = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.85, 0.85), crateMat);
      crate3.position.set(1.15, 1.75, -1.9);
      pier.add(crate1, crate2, crate3);
      portGroup.add(pier);
    };
    buildTimberPier(44.5, -265.5, 0.22, 18);
    buildTimberPier(60.5, -270.5, 0.3, 20);

    // 3. Three Wooden Harbor Dockside Cargo Cranes with angled jibs & suspended crates
    const buildHarborCrane = (cx: number, cy: number, cz: number, rotY: number) => {
      const crane = new THREE.Group();
      crane.position.set(cx, cy, cz);
      crane.rotation.y = rotY;
      const base = new THREE.Mesh(new THREE.BoxGeometry(2.4, 2.2, 2.4), stoneMat);
      base.position.y = 1.1;
      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.36, 9.5, 8), timberMat);
      mast.position.y = 6.2;
      const jib = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.36, 8.6), timberMat);
      jib.position.set(0, 9.2, 3.2);
      jib.rotation.x = -0.35;
      const strut = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.24, 5.2), timberMat);
      strut.position.set(0, 6.2, 2.1);
      strut.rotation.x = -0.82;
      const rope = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 4.8, 5), ironMat);
      rope.position.set(0, 7.6, 6.8);
      const slingCrate = new THREE.Mesh(new THREE.BoxGeometry(1.45, 1.25, 1.45), crateMat);
      slingCrate.position.set(0, 4.9, 6.8);
      crane.add(base, mast, jib, strut, rope, slingCrate);
      portGroup.add(crane);
    };
    // Keep arrival-pier crane well back on the east half, angled back toward the stone quay warehouses
    buildHarborCrane(28.0, 3.2, -264.2, -2.95);
    buildHarborCrane(45.5, 3.4, -275.5, -0.3);
    buildHarborCrane(61.5, 3.4, -280.0, 0.1);

    // 4. Historic Stone-and-Timber Eastern Harbor Warehouses (WH4 & WH1 are replaced by enterable Port Archive & Loading Bay in PortCalderaDistrict)
    const warehouseSpecs: Array<[number, number, number, number, number, number, number]> = [
      [52.8, 3.8, -288.6, 12.5, 9.0, 10.2, 0.24],
      [66.2, 4.0, -292.0, 13.0, 8.6, 9.8, 0.26],
      [78.2, 4.8, -295.2, 11.0, 8.4, 9.2, 0.3],
    ];
    for (const [wx, wy, wz, w, h, d, ry] of warehouseSpecs) {
      const wh = new THREE.Group();
      wh.position.set(wx, wy, wz);
      wh.rotation.y = ry;
      const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), stoneMat);
      body.position.y = h * 0.5;
      // Pitched terracotta gable roof
      const roof = new THREE.Mesh(new THREE.ConeGeometry(Math.max(w, d) * 0.76, h * 0.52, 4), terracottaMat);
      roof.position.y = h + h * 0.26;
      roof.rotation.y = Math.PI * 0.25;
      // Recessed timber cargo door & warm upper office windows
      const door = new THREE.Mesh(new THREE.BoxGeometry(w * 0.32, h * 0.44, 0.35), timberMat);
      door.position.set(0, h * 0.22, d * 0.5 + 0.05);
      const upperWin = new THREE.Mesh(new THREE.BoxGeometry(w * 0.55, 1.15, 0.3), lanternGlowMat);
      upperWin.position.set(0, h * 0.72, d * 0.5 + 0.04);
      wh.add(body, roof, door, upperWin);
      portGroup.add(wh);
    }

    // 5. Harbor Defense Seawall Mole & Twin Entrance Bastion Watchtowers with Port/Starboard Signal Lights
    const moleWall = new THREE.Mesh(new THREE.BoxGeometry(36, 5.4, 6.2), stoneMat);
    moleWall.position.set(-28, 1.6, -246);
    moleWall.rotation.y = -0.35;
    portGroup.add(moleWall);

    const buildHarborGateTower = (
      tx: number,
      tz: number,
      domeMat: THREE.Material,
      signalMat: THREE.Material,
      flagMat: THREE.Material,
      phase: number
    ) => {
      const tower = new THREE.Group();
      tower.position.set(tx, 0, tz);
      const plinth = new THREE.Mesh(new THREE.CylinderGeometry(5.6, 6.8, 5.5, 10), stoneMat);
      plinth.position.y = 2.0;
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(4.0, 4.9, 14.5, 10), stoneMat);
      shaft.position.y = 11.8;
      const parapet = new THREE.Mesh(new THREE.CylinderGeometry(4.9, 4.2, 2.2, 10), stoneMat);
      parapet.position.y = 19.6;
      const beacon = new THREE.Mesh(new THREE.CylinderGeometry(2.4, 2.4, 3.0, 10), signalMat);
      beacon.position.y = 22.0;
      const cap = new THREE.Mesh(new THREE.ConeGeometry(3.5, 5.6, 10), domeMat);
      cap.position.y = 26.2;
      // Harbor entrance banner mast at top of bastion
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.14, 5.4, 6), timberMat);
      pole.position.y = 30.8;
      const flag = new THREE.Mesh(buildTaperedPennantGeo(3.6, 0.88), flagMat);
      flag.position.set(0, 32.6, 0);
      flag.rotation.y = 0.5;
      this.harborBanners.push({ mesh: flag, baseYaw: 0.5, phase });
      tower.add(plinth, shaft, parapet, beacon, cap, pole, flag);
      portGroup.add(tower);
    };
    buildHarborGateTower(-18, -241, verdigrisMat, portSignalRedMat, berthBannerMat, 0.8);   // Western port-hand bastion (red beacon)
    buildHarborGateTower(30.5, -241, goldRoofMat, stbdSignalEmeraldMat, emeraldBannerMat, 2.6); // Eastern starboard-hand bastion (emerald beacon)

    // 6. Four Distinct Sculpted Wooden Sailing Ships moored across Port Caldera (leaving the Main Berth basin wide open!)
    const mooredSpecs: Array<{
      kind: HarborVesselClass;
      x: number;
      z: number;
      rotY: number;
      phase: number;
      rollAmp: number;
    }> = [
      { kind: 'trade_carrack', x: 39.0, z: -259.5, rotY: 0.22, phase: 0.2, rollAmp: 0.022 },
      { kind: 'coastal_brigantine', x: 52.5, z: -260.0, rotY: 0.26, phase: 1.4, rollAmp: 0.025 },
      { kind: 'lateen_felucca', x: 69.6, z: -267.0, rotY: 0.30, phase: 2.7, rollAmp: 0.028 },
      { kind: 'harbor_sloop', x: -14.5, z: -260.5, rotY: -0.35, phase: 3.9, rollAmp: 0.032 },
    ];
    for (const s of mooredSpecs) {
      const ship = buildMooredHarborVessel(s.kind, vesselMats);
      ship.position.set(s.x, -0.12, s.z);
      ship.rotation.y = s.rotY;
      portGroup.add(ship);
      this.floatingHarborProps.push({
        group: ship,
        baseY: -0.12,
        phase: s.phase,
        rollAmp: s.rollAmp,
      });
    }

    this.root.add(portGroup);
  }

  /**
   * Illuminated wooden & brass maritime channel marker buoys along the fairway to Port Caldera,
   * plus a lateral Port (red) / Starboard (emerald) Harbor Entrance Gate framing the direct approach corridor.
   */
  private buildChannelBuoys(
    resources: ResourceManager,
    brassMat: THREE.Material,
    softMistTex: THREE.CanvasTexture
  ): void {
    const buoyCoords: Array<[number, number, number]> = [
      [-22, -96, 0.0],  // Waypoint 1: Morven Channel
      [-24, -188, 1.9], // Waypoint 2: Western Lighthouse Narrows
      [-4, -238, 3.6],  // Waypoint 3: Caldera Harbor Approach
    ];

    const buoyBodyMat = resources.registerMaterial(
      'eydor_buoy_body_mat',
      new THREE.MeshStandardMaterial({ color: '#7d2820', roughness: 0.78 })
    );
    const gateStbdBodyMat = resources.registerMaterial(
      'eydor_gate_stbd_body_mat',
      new THREE.MeshStandardMaterial({ color: '#2b6a5d', roughness: 0.74 })
    );
    const glowMat = resources.registerMaterial(
      'eydor_buoy_amber_glow',
      new THREE.MeshStandardMaterial({
        color: '#ffe5a8',
        emissive: '#ffaa38',
        emissiveIntensity: 2.8,
        roughness: 0.2,
      })
    );
    const gateRedGlowMat = resources.registerMaterial(
      'eydor_gate_red_glow',
      new THREE.MeshStandardMaterial({
        color: '#ff9d8f',
        emissive: '#e63c2b',
        emissiveIntensity: 3.0,
        roughness: 0.2,
      })
    );
    const gateEmeraldGlowMat = resources.registerMaterial(
      'eydor_gate_emerald_glow',
      new THREE.MeshStandardMaterial({
        color: '#b0ffe4',
        emissive: '#22d195',
        emissiveIntensity: 3.0,
        roughness: 0.2,
      })
    );
    const gateHaloRedMat = resources.registerMaterial(
      'eydor_gate_halo_red',
      new THREE.SpriteMaterial({
        map: softMistTex,
        color: '#ff6c54',
        transparent: true,
        opacity: 0.48,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    );
    const gateHaloEmeraldMat = resources.registerMaterial(
      'eydor_gate_halo_emerald',
      new THREE.SpriteMaterial({
        map: softMistTex,
        color: '#4cf0b8',
        transparent: true,
        opacity: 0.48,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    );

    const baseGeo = new THREE.CylinderGeometry(1.15, 0.85, 1.1, 10);
    const cageGeo = new THREE.CylinderGeometry(0.25, 0.72, 2.8, 6, 1, true);
    const lampGeo = new THREE.SphereGeometry(0.42, 10, 8);

    for (const [bx, bz, phase] of buoyCoords) {
      const buoy = new THREE.Group();
      buoy.position.set(bx, 0.1, bz);

      const floatBase = new THREE.Mesh(baseGeo, buoyBodyMat);
      floatBase.position.y = 0.2;
      const cage = new THREE.Mesh(cageGeo, brassMat);
      cage.position.y = 2.0;
      const lamp = new THREE.Mesh(lampGeo, glowMat);
      lamp.position.y = 3.6;
      buoy.add(floatBase, cage, lamp);

      this.root.add(buoy);
      this.floatingHarborProps.push({ group: buoy, baseY: 0.1, phase, rollAmp: 0.085 });
    }

    // Dedicated Port Caldera Harbor Entrance Gate Buoys (22.5m wide corridor aligned 0.8 deg to Main Berth!)
    const gateSpecs: Array<{
      x: number;
      z: number;
      phase: number;
      body: THREE.Material;
      glow: THREE.Material;
      halo: THREE.SpriteMaterial;
    }> = [
      { x: -8.5, z: -224.0, phase: 0.9, body: buoyBodyMat, glow: gateRedGlowMat, halo: gateHaloRedMat },
      { x: 13.5, z: -228.5, phase: 2.7, body: gateStbdBodyMat, glow: gateEmeraldGlowMat, halo: gateHaloEmeraldMat },
    ];
    for (const g of gateSpecs) {
      const gateBuoy = new THREE.Group();
      gateBuoy.position.set(g.x, 0.15, g.z);
      const floatBase = new THREE.Mesh(baseGeo, g.body);
      floatBase.position.y = 0.25;
      floatBase.scale.set(1.18, 1.15, 1.18);
      const band = new THREE.Mesh(new THREE.CylinderGeometry(1.38, 1.38, 0.22, 10), brassMat);
      band.position.y = 0.52;
      const cage = new THREE.Mesh(cageGeo, brassMat);
      cage.position.y = 2.35;
      cage.scale.set(1.12, 1.2, 1.12);
      const lamp = new THREE.Mesh(lampGeo, g.glow);
      lamp.position.y = 4.2;
      lamp.scale.setScalar(1.22);
      const halo = new THREE.Sprite(g.halo);
      halo.position.y = 4.2;
      halo.scale.set(3.4, 3.4, 1);
      gateBuoy.add(floatBase, band, cage, lamp, halo);

      this.root.add(gateBuoy);
      this.floatingHarborProps.push({ group: gateBuoy, baseY: 0.15, phase: g.phase, rollAmp: 0.075 });
    }
  }

  private createSeaMist(mistTex: THREE.CanvasTexture, palette: AtmospherePalette): void {
    const geo = new THREE.PlaneGeometry(1, 1);
    const count = 34;

    for (let i = 0; i < count; i++) {
      const baseOpacity = 0.14 + hash2(i, 41.2) * 0.16;
      const mat = new THREE.MeshBasicMaterial({
        map: mistTex,
        color: palette.mistTint.clone(),
        transparent: true,
        opacity: baseOpacity,
        depthWrite: false,
        fog: true,
      });
      mat.userData.baseOpacity = baseOpacity;
      this.mistMaterials.push(mat);

      const mesh = new THREE.Mesh(geo, mat);
      const x = (hash2(i, 42.7) - 0.5) * 440;
      const z = -65 - hash2(i, 43.9) * 260;
      const y = 3.5 + hash2(i, 44.3) * 14;
      const scaleW = 55 + hash2(i, 45.1) * 95;
      const scaleH = 14 + hash2(i, 46.2) * 24;

      mesh.position.set(x, y, z);
      mesh.scale.set(scaleW, scaleH, 1);
      this.mistGroup.add(mesh);

      this.mistSprites.push({
        mesh,
        baseX: x,
        baseZ: z,
        driftSpeed: 0.04 + hash2(i, 47.4) * 0.06,
        phase: hash2(i, 48.8) * Math.PI * 2,
      });
    }
  }

  private createSkyClouds(cloudTex: THREE.CanvasTexture, palette: AtmospherePalette): void {
    const geo = new THREE.PlaneGeometry(1, 1);
    const count = 26;

    for (let i = 0; i < count; i++) {
      const baseOpacity = 0.22 + hash2(i, 51.2) * 0.24;
      const mat = new THREE.MeshBasicMaterial({
        map: cloudTex,
        color: palette.cloudTint.clone(),
        transparent: true,
        opacity: baseOpacity,
        depthWrite: false,
        fog: false,
      });
      this.cloudMaterials.push(mat);

      const mesh = new THREE.Mesh(geo, mat);
      const angle = (hash2(i, 52.3) - 0.5) * Math.PI * 1.45;
      const dist = 420 + hash2(i, 53.6) * 420;
      const x = Math.sin(angle) * dist;
      const z = -Math.cos(angle) * dist;
      const y = 115 + hash2(i, 54.8) * 135;
      const scaleW = 160 + hash2(i, 55.2) * 240;
      const scaleH = 48 + hash2(i, 56.1) * 76;

      mesh.position.set(x, y, z);
      mesh.scale.set(scaleW, scaleH, 1);
      this.cloudGroup.add(mesh);

      this.cloudSprites.push({
        mesh,
        baseX: x,
        baseZ: z,
        driftSpeed: 0.015 + hash2(i, 57.5) * 0.025,
        phase: hash2(i, 58.9) * Math.PI * 2,
      });
    }
  }

  private createSeabirds(): void {
    const wingGeo = new THREE.BufferGeometry();
    const verts = new Float32Array([
      0, 0, 0.25,
      1.15, 0.06, -0.05,
      0.55, 0.02, -0.32,
      0, 0, 0.25,
      0.55, 0.02, -0.32,
      0, 0, -0.25,
    ]);
    wingGeo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
    wingGeo.computeVertexNormals();

    const birdMat = new THREE.MeshStandardMaterial({
      color: '#ece6da',
      roughness: 0.8,
      side: THREE.DoubleSide,
    });

    for (let i = 0; i < 14; i++) {
      const group = new THREE.Group();
      const leftWing = new THREE.Mesh(wingGeo, birdMat);
      leftWing.scale.x = -1;
      const rightWing = new THREE.Mesh(wingGeo, birdMat);
      group.add(leftWing, rightWing);

      const scale = 0.72 + hash2(i, 61.1) * 0.55;
      group.scale.setScalar(scale);
      this.birdsGroup.add(group);

      this.birds.push({
        group,
        leftWing,
        rightWing,
        centerX: (hash2(i, 62.2) - 0.5) * 140,
        centerZ: -45 - hash2(i, 63.3) * 115,
        radiusX: 18 + hash2(i, 64.4) * 34,
        radiusZ: 14 + hash2(i, 65.5) * 28,
        baseY: 16 + hash2(i, 66.6) * 24,
        speed: (0.14 + hash2(i, 67.7) * 0.14) * (i % 2 === 0 ? 1 : -1),
        phase: hash2(i, 68.8) * Math.PI * 2,
        flapSpeed: 4.5 + hash2(i, 69.9) * 2.5,
      });
    }
  }

  private createDeckSunMotes(): void {
    const count = 90;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      positions[i * 3] = (hash2(i, 71.1) - 0.5) * 18;
      positions[i * 3 + 1] = 2.4 + hash2(i, 72.2) * 6.5;
      positions[i * 3 + 2] = (hash2(i, 73.3) - 0.5) * 26;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.PointsMaterial({
      color: '#ffe2b0',
      size: 0.055,
      transparent: true,
      opacity: 0.52,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.deckMotes = new THREE.Points(geo, mat);
    this.root.add(this.deckMotes);
  }
}
