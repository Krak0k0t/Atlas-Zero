import type * as THREE from 'three';
import type { CharacterMotionContext, ICharacterModel } from '../player/PlayerCharacter';
import type { WorldScene } from '../scene/WorldScene';
import type {
  IRegionDefinition,
  ISaveGamePayload,
  IWeatherState,
} from './FutureSystemsContracts';

const SAVE_STORAGE_PREFIX = 'atlas_zero_save_slot_';
const SAVE_SCHEMA_VERSION = 1;

export interface RegisteredNpc {
  id: string;
  name: string;
  model: ICharacterModel;
  update?: (elapsed: number, dt: number) => void;
}

/**
 * Concrete lightweight extension registries wired into GameEngine (Task 2 — Extensibility).
 * Provides real lifecycle hooks for Regions, NPCs/Companions, Dynamic Weather, and Save Slots
 * without introducing dead UI buttons or speculative bloat.
 */
export class EngineExtensionRegistry {
  private readonly regions = new Map<string, IRegionDefinition>();
  private activeRegionId = 'meridian_anchorage';
  private readonly npcs = new Map<string, RegisteredNpc>();
  private readonly world: WorldScene;

  private weather: IWeatherState = {
    kind: 'clear',
    windSpeed: 1.0,
    windHeadingRad: 0.45,
    fogDensity: 1.0,
  };

  private readonly idleNpcCtx: CharacterMotionContext = {
    state: 'idle',
    speedNorm: 0,
    turnRateRad: 0,
    justLanded: false,
    gazeTargetWorld: null,
  };

  constructor(world: WorldScene) {
    this.world = world;

    // Register the initial Task 1–2 playable region cleanly
    this.registerRegion({
      id: 'meridian_anchorage',
      name: 'Рейд у берегов Кальдеры (судно «Меридиан»)',
      civilizationId: 'morven',
      coordinates: { x: 0, z: 0 },
      rewriteVersion: 0,
      load: async () => undefined,
      unload: () => undefined,
    });

    // Register Port Caldera harbor region reached at the end of the Task 5 sea voyage
    this.registerRegion({
      id: 'port_caldera',
      name: 'Торговый порт Кальдера (гавань Морвена)',
      civilizationId: 'morven',
      coordinates: { x: 14, z: -260.3 },
      rewriteVersion: 0,
      load: async () => undefined,
      unload: () => undefined,
    });
  }

  public setActiveRegionId(regionId: string): void {
    if (this.regions.has(regionId)) {
      this.activeRegionId = regionId;
    }
  }

  // --- Regions ---
  public registerRegion(region: IRegionDefinition): void {
    this.regions.set(region.id, region);
  }

  public getActiveRegionId(): string {
    return this.activeRegionId;
  }

  public async transitionToRegion(regionId: string): Promise<boolean> {
    const next = this.regions.get(regionId);
    if (!next || regionId === this.activeRegionId) return false;
    const prev = this.regions.get(this.activeRegionId);
    prev?.unload();
    await next.load();
    this.activeRegionId = regionId;
    return true;
  }

  // --- Weather & Dynamic Atmosphere ---
  public getWeather(): IWeatherState {
    return { ...this.weather };
  }

  public setWeather(next: Partial<IWeatherState>): void {
    this.weather = { ...this.weather, ...next };
    const mistScale =
      this.weather.kind === 'sea_fog'
        ? 1.75
        : this.weather.kind === 'squall'
        ? 1.35
        : this.weather.kind === 'rewrite_anomaly'
        ? 1.5
        : 1.0;
    this.world.setWeatherMultipliers(this.weather.windSpeed, mistScale * this.weather.fogDensity);
  }

  // --- Interactive NPCs / Companions ---
  public registerNpc(npc: RegisteredNpc, parent: THREE.Object3D = this.world.ship.root): void {
    if (this.npcs.has(npc.id)) {
      this.removeNpc(npc.id);
    }
    parent.add(npc.model.root);
    this.npcs.set(npc.id, npc);
  }

  public removeNpc(id: string): void {
    const existing = this.npcs.get(id);
    if (!existing) return;
    existing.model.root.parent?.remove(existing.model.root);
    existing.model.dispose();
    this.npcs.delete(id);
  }

  public updateNpcs(elapsed: number, dt: number): void {
    for (const npc of this.npcs.values()) {
      if (npc.update) {
        npc.update(elapsed, dt);
      } else {
        npc.model.updateAnimation(this.idleNpcCtx, elapsed, dt);
      }
    }
  }

  // --- Save / Load Serialization Foundation ---
  public saveSlot(slotId: string, payload: Omit<ISaveGamePayload, 'schemaVersion' | 'savedAtIso'>): boolean {
    try {
      const full: ISaveGamePayload = {
        ...payload,
        schemaVersion: SAVE_SCHEMA_VERSION,
        savedAtIso: new Date().toISOString(),
      };
      window.localStorage.setItem(`${SAVE_STORAGE_PREFIX}${slotId}`, JSON.stringify(full));
      return true;
    } catch {
      return false;
    }
  }

  public loadSlot(slotId: string): ISaveGamePayload | null {
    try {
      const raw = window.localStorage.getItem(`${SAVE_STORAGE_PREFIX}${slotId}`);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<ISaveGamePayload>;
      if (parsed.schemaVersion !== SAVE_SCHEMA_VERSION || !Array.isArray(parsed.playerPosition)) {
        return null;
      }
      return parsed as ISaveGamePayload;
    } catch {
      return null;
    }
  }

  public clearSlot(slotId: string): void {
    try {
      window.localStorage.removeItem(`${SAVE_STORAGE_PREFIX}${slotId}`);
    } catch {
      // ignore storage errors
    }
  }

  public dispose(): void {
    for (const id of [...this.npcs.keys()]) {
      this.removeNpc(id);
    }
    this.regions.clear();
  }
}
