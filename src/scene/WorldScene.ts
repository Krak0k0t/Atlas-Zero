import * as THREE from 'three';
import type { EventBus } from '../core/EventBus';
import type { ResourceManager } from '../core/ResourceManager';
import type { GameSettings, QualityLevel, TimeOfDayPreset } from '../core/types';
import { QUALITY_PROFILES } from '../settings/SettingsManager';
import { EnvironmentBuilder } from './EnvironmentBuilder';
import { LightingSystem } from './LightingSystem';
import { MeridianShip } from './MeridianShip';
import { PortCalderaDistrict } from './PortCalderaDistrict';
import { buildProceduralTextures, type ProceduralTexturePack } from './ProceduralTextures';

/**
 * Top-level 3D world scene orchestrator for ATLAS ZERO.
 * Owns lighting, Eydor environment, Meridian ship, playable Port Caldera district,
 * clean GPU disposal, and hooks for future regions, dynamic weather, and Rewriting states.
 */
export class WorldScene {
  public readonly scene: THREE.Scene;
  public readonly lighting: LightingSystem;
  public readonly environment: EnvironmentBuilder;
  public readonly portDistrict: PortCalderaDistrict;
  public readonly ship: MeridianShip;
  public readonly textures: ProceduralTexturePack;

  private readonly resources: ResourceManager;
  private readonly renderer: THREE.WebGLRenderer;
  private shipMotionEnabled: boolean;
  private readonly unsubs: Array<() => void> = [];
  private disposed = false;

  constructor(
    renderer: THREE.WebGLRenderer,
    resources: ResourceManager,
    bus: EventBus,
    initialSettings: GameSettings
  ) {
    this.renderer = renderer;
    this.resources = resources;
    this.scene = new THREE.Scene();
    this.shipMotionEnabled = initialSettings.shipMotion;

    this.textures = buildProceduralTextures(resources);
    this.lighting = new LightingSystem(this.scene, renderer);
    const palette = this.lighting.applyPreset(initialSettings.timeOfDay);

    this.environment = new EnvironmentBuilder(resources, this.textures, palette);
    this.scene.add(this.environment.root);

    this.portDistrict = new PortCalderaDistrict(resources, this.textures);
    this.scene.add(this.portDistrict.root);

    this.ship = new MeridianShip(resources, this.textures);
    this.ship.setLanternIntensity(palette.lanternIntensity);
    this.scene.add(this.ship.root);

    this.applyQuality(initialSettings.quality);

    this.unsubs.push(
      bus.on('settings:changed', ({ settings, changedKey }) => {
        this.shipMotionEnabled = settings.shipMotion;
        if (!changedKey || changedKey === 'quality') {
          this.applyQuality(settings.quality);
        }
        if (!changedKey || changedKey === 'timeOfDay') {
          this.applyTimeOfDay(settings.timeOfDay);
        }
      })
    );
  }

  public applyQuality(quality: QualityLevel): void {
    const profile = QUALITY_PROFILES[quality];
    this.lighting.applyQuality(profile);
    this.environment.applyQuality(profile);
    this.ship.applyQuality(profile);
    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    this.resources.applyAnisotropy(profile.anisotropy, maxAniso);
  }

  public applyTimeOfDay(preset: TimeOfDayPreset): void {
    const palette = this.lighting.applyPreset(preset);
    this.environment.applyPalette(palette);
    this.ship.setLanternIntensity(palette.lanternIntensity);
  }

  public setWeatherMultipliers(windScale: number, mistScale: number): void {
    this.environment.setWeatherMultipliers(windScale, mistScale);
    this.ship.setWindScale(windScale);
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
    this.environment.setOceanShipTelemetry(
      shipX,
      shipZ,
      shipHeading,
      speedNorm,
      turnRateRad,
      windScale,
      harborProximity
    );
  }

  public isShipMotionEnabled(): boolean {
    return this.shipMotionEnabled;
  }

  public update(elapsed: number, dt: number, cameraWorldPos: THREE.Vector3): void {
    this.ship.update(elapsed, dt, this.shipMotionEnabled);
    this.environment.update(elapsed, dt, cameraWorldPos);
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const unsub of this.unsubs) unsub();
    this.unsubs.length = 0;

    this.ship.dispose(this.resources);
    this.portDistrict.dispose(this.resources);
    this.environment.dispose(this.resources);
    this.lighting.dispose();
    this.scene.clear();
  }
}
