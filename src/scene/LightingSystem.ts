import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import type { QualityLevel, TimeOfDayPreset } from '../core/types';

export interface AtmospherePalette {
  sunDirection: THREE.Vector3;
  sunColor: THREE.Color;
  fogColor: THREE.Color;
  fogDensity: number;
  waterDeepColor: THREE.Color;
  waterShallowColor: THREE.Color;
  skyHorizonColor: THREE.Color;
  skyZenithColor: THREE.Color;
  lanternIntensity: number;
  cloudTint: THREE.Color;
  mistTint: THREE.Color;
  exposure: number;
}

interface PresetConfig {
  elevationDeg: number;
  azimuthDeg: number;
  turbidity: number;
  rayleigh: number;
  mieCoefficient: number;
  mieDirectionalG: number;
  sunHex: string;
  sunIntensity: number;
  hemiSkyHex: string;
  hemiGroundHex: string;
  hemiIntensity: number;
  fogHex: string;
  fogDensity: number;
  waterDeepHex: string;
  waterShallowHex: string;
  skyHorizonHex: string;
  skyZenithHex: string;
  lanternIntensity: number;
  cloudTintHex: string;
  mistTintHex: string;
  exposure: number;
}

const PRESETS: Record<TimeOfDayPreset, PresetConfig> = {
  golden_dusk: {
    elevationDeg: 15.5,
    azimuthDeg: -128, // Dramatic 3/4 cross-lighting from forward-west so cliffs, sails & city catch sculpted relief
    turbidity: 4.4,
    rayleigh: 1.95,
    mieCoefficient: 0.0028,
    mieDirectionalG: 0.78,
    sunHex: '#ffc98a',
    sunIntensity: 3.1,
    hemiSkyHex: '#8eb6de',
    hemiGroundHex: '#4f4338',
    hemiIntensity: 1.45,
    fogHex: '#b4a59d',
    fogDensity: 0.00175,
    waterDeepHex: '#0a2940',
    waterShallowHex: '#1b6476',
    skyHorizonHex: '#c7b5a3',
    skyZenithHex: '#254f85',
    lanternIntensity: 3.4,
    cloudTintHex: '#f0d8be',
    mistTintHex: '#d5cdc4',
    exposure: 0.76,
  },
  misty_dawn: {
    elevationDeg: 13.5,
    azimuthDeg: 122, // Golden-rose morning cross-light over the eastern cliffs & ancient city
    turbidity: 3.8,
    rayleigh: 2.05,
    mieCoefficient: 0.003,
    mieDirectionalG: 0.76,
    sunHex: '#ffd7b3',
    sunIntensity: 2.85,
    hemiSkyHex: '#9ec0e0',
    hemiGroundHex: '#444652',
    hemiIntensity: 1.5,
    fogHex: '#aabac8',
    fogDensity: 0.00215,
    waterDeepHex: '#0b2b45',
    waterShallowHex: '#1e697d',
    skyHorizonHex: '#c8c3c2',
    skyZenithHex: '#2c5588',
    lanternIntensity: 3.8,
    cloudTintHex: '#e7ddd9',
    mistTintHex: '#c5d4e0',
    exposure: 0.78,
  },
  eydor_noon: {
    elevationDeg: 38,
    azimuthDeg: -124,
    turbidity: 2.6,
    rayleigh: 1.25,
    mieCoefficient: 0.0022,
    mieDirectionalG: 0.74,
    sunHex: '#fff5e0',
    sunIntensity: 3.3,
    hemiSkyHex: '#a9d2fa',
    hemiGroundHex: '#524b40',
    hemiIntensity: 1.45,
    fogHex: '#b4cfe3',
    fogDensity: 0.0013,
    waterDeepHex: '#093452',
    waterShallowHex: '#177e8f',
    skyHorizonHex: '#b6d5eb',
    skyZenithHex: '#2160a8',
    lanternIntensity: 1.0,
    cloudTintHex: '#f5f8fc',
    mistTintHex: '#d5e6f2',
    exposure: 0.76,
  },
};

export class LightingSystem {
  public readonly sky: Sky;
  public readonly sunLight: THREE.DirectionalLight;
  public readonly fillLight: THREE.DirectionalLight;
  public readonly hemiLight: THREE.HemisphereLight;

  private readonly scene: THREE.Scene;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly pmremGenerator: THREE.PMREMGenerator;
  private envRT: THREE.WebGLRenderTarget | null = null;
  private currentPreset: TimeOfDayPreset = 'golden_dusk';
  private palette: AtmospherePalette;

  constructor(scene: THREE.Scene, renderer: THREE.WebGLRenderer) {
    this.scene = scene;
    this.renderer = renderer;
    this.pmremGenerator = new THREE.PMREMGenerator(renderer);
    this.pmremGenerator.compileEquirectangularShader();

    this.sky = new Sky();
    this.sky.scale.setScalar(4500);
    scene.add(this.sky);

    // Primary Sun Directional Light with crisp PCFSoft shadows fitted to the Meridian
    this.sunLight = new THREE.DirectionalLight('#ffbe7a', 3.35);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.near = 10;
    this.sunLight.shadow.camera.far = 140;
    const d = 22;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0005;
    this.sunLight.shadow.normalBias = 0.03;
    scene.add(this.sunLight);
    scene.add(this.sunLight.target);
    this.sunLight.target.position.set(0, 2, -1);

    // Subtle cool sky bounce light from opposite direction for sculptural shadow readability on coastal cliffs
    this.fillLight = new THREE.DirectionalLight('#90b8e0', 1.15);
    this.fillLight.position.set(25, 28, 60);
    scene.add(this.fillLight);

    // Sky/ground ambient hemisphere fill
    this.hemiLight = new THREE.HemisphereLight('#8cb3d8', '#35271e', 0.95);
    scene.add(this.hemiLight);

    this.palette = {
      sunDirection: new THREE.Vector3(),
      sunColor: new THREE.Color(),
      fogColor: new THREE.Color(),
      fogDensity: 0.00185,
      waterDeepColor: new THREE.Color(),
      waterShallowColor: new THREE.Color(),
      skyHorizonColor: new THREE.Color(),
      skyZenithColor: new THREE.Color(),
      lanternIntensity: 3.6,
      cloudTint: new THREE.Color(),
      mistTint: new THREE.Color(),
      exposure: 0.98,
    };

    this.applyPreset('golden_dusk');
  }

  public getPalette(): AtmospherePalette {
    return this.palette;
  }

  public getCurrentPreset(): TimeOfDayPreset {
    return this.currentPreset;
  }

  public applyQuality(quality: QualityLevel): void {
    const mapSize = quality === 'high' ? 2048 : quality === 'medium' ? 1024 : 512;
    this.sunLight.castShadow = quality !== 'low';
    if (this.sunLight.shadow.mapSize.x !== mapSize) {
      this.sunLight.shadow.mapSize.set(mapSize, mapSize);
      if (this.sunLight.shadow.map) {
        this.sunLight.shadow.map.dispose();
        this.sunLight.shadow.map = null;
      }
    }
  }

  public applyPreset(preset: TimeOfDayPreset): AtmospherePalette {
    this.currentPreset = preset;
    const cfg = PRESETS[preset];

    const skyUniforms = this.sky.material.uniforms as Record<string, THREE.IUniform>;
    skyUniforms.turbidity!.value = cfg.turbidity;
    skyUniforms.rayleigh!.value = cfg.rayleigh;
    skyUniforms.mieCoefficient!.value = cfg.mieCoefficient;
    skyUniforms.mieDirectionalG!.value = cfg.mieDirectionalG;

    const phi = THREE.MathUtils.degToRad(90 - cfg.elevationDeg);
    const theta = THREE.MathUtils.degToRad(cfg.azimuthDeg);
    const sunDir = new THREE.Vector3().setFromSphericalCoords(1, phi, theta).normalize();
    (skyUniforms.sunPosition!.value as THREE.Vector3).copy(sunDir);

    this.sunLight.position.copy(sunDir).multiplyScalar(68);
    this.sunLight.color.set(cfg.sunHex);
    this.sunLight.intensity = cfg.sunIntensity;

    this.fillLight.position.set(-sunDir.x * 30, 26, Math.abs(sunDir.z) * 55 + 25);
    this.hemiLight.color.set(cfg.hemiSkyHex);
    this.hemiLight.groundColor.set(cfg.hemiGroundHex);
    this.hemiLight.intensity = cfg.hemiIntensity;

    this.scene.fog = new THREE.FogExp2(cfg.fogHex, cfg.fogDensity);
    this.renderer.toneMappingExposure = cfg.exposure;

    this.palette.sunDirection.copy(sunDir);
    this.palette.sunColor.set(cfg.sunHex);
    this.palette.fogColor.set(cfg.fogHex);
    this.palette.fogDensity = cfg.fogDensity;
    this.palette.waterDeepColor.set(cfg.waterDeepHex);
    this.palette.waterShallowColor.set(cfg.waterShallowHex);
    this.palette.skyHorizonColor.set(cfg.skyHorizonHex);
    this.palette.skyZenithColor.set(cfg.skyZenithHex);
    this.palette.lanternIntensity = cfg.lanternIntensity;
    this.palette.cloudTint.set(cfg.cloudTintHex);
    this.palette.mistTint.set(cfg.mistTintHex);
    this.palette.exposure = cfg.exposure;

    this.rebuildEnvironmentMap();
    return this.palette;
  }

  private rebuildEnvironmentMap(): void {
    const skyScene = new THREE.Scene();
    const envSky = new Sky();
    envSky.scale.setScalar(100);
    const src = this.sky.material.uniforms as Record<string, THREE.IUniform>;
    const dst = envSky.material.uniforms as Record<string, THREE.IUniform>;
    dst.turbidity!.value = src.turbidity!.value;
    dst.rayleigh!.value = src.rayleigh!.value;
    dst.mieCoefficient!.value = src.mieCoefficient!.value;
    dst.mieDirectionalG!.value = src.mieDirectionalG!.value;
    (dst.sunPosition!.value as THREE.Vector3).copy(src.sunPosition!.value as THREE.Vector3);
    skyScene.add(envSky);

    if (this.envRT) {
      this.envRT.dispose();
    }
    this.envRT = this.pmremGenerator.fromScene(skyScene, 0.04);
    this.scene.environment = this.envRT.texture;
    envSky.geometry.dispose();
    (envSky.material as THREE.Material).dispose();
  }

  public dispose(): void {
    if (this.envRT) {
      this.envRT.dispose();
      this.envRT = null;
    }
    this.pmremGenerator.dispose();
    this.sky.geometry.dispose();
    (this.sky.material as THREE.Material).dispose();
  }
}
