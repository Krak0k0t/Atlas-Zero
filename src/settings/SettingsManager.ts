import type { EventBus } from '../core/EventBus';
import type {
  CameraMode,
  ControlScheme,
  GameSettings,
  GraphicsQualityProfile,
  QualityLevel,
  TimeOfDayPreset,
} from '../core/types';

const STORAGE_KEY = 'atlas_zero_settings_v2';

export const QUALITY_PROFILES: Record<QualityLevel, GraphicsQualityProfile> = {
  low: {
    label: 'Низкое',
    maxDpr: 1.0,
    shadowsEnabled: false,
    shadowMapSize: 512,
    anisotropy: 1,
    postProcessing: false,
    bloomStrength: 0,
    bloomRadius: 0,
    bloomThreshold: 1.0,
    mistEnabled: false,
    mistScale: 0,
    cloudsEnabled: true,
    motesEnabled: false,
    oceanDetailLevel: 1,
  },
  medium: {
    label: 'Среднее',
    maxDpr: 1.35,
    shadowsEnabled: true,
    shadowMapSize: 1024,
    anisotropy: 4,
    postProcessing: false,
    bloomStrength: 0,
    bloomRadius: 0,
    bloomThreshold: 1.0,
    mistEnabled: true,
    mistScale: 0.7,
    cloudsEnabled: true,
    motesEnabled: false,
    oceanDetailLevel: 2,
  },
  high: {
    label: 'Высокое',
    maxDpr: 1.75,
    shadowsEnabled: true,
    shadowMapSize: 2048,
    anisotropy: 8,
    postProcessing: false, // Default keeps performance crisp without expensive passes
    bloomStrength: 0,
    bloomRadius: 0,
    bloomThreshold: 1.0,
    mistEnabled: true,
    mistScale: 1.0,
    cloudsEnabled: true,
    motesEnabled: true,
    oceanDetailLevel: 3,
  },
  ultra: {
    label: 'Ультра',
    maxDpr: 2.0,
    shadowsEnabled: true,
    shadowMapSize: 4096,
    anisotropy: 16,
    postProcessing: true, // Enables EffectComposer + restrained cinematic UnrealBloomPass
    bloomStrength: 0.22,
    bloomRadius: 0.55,
    bloomThreshold: 0.9,
    mistEnabled: true,
    mistScale: 1.15,
    cloudsEnabled: true,
    motesEnabled: true,
    oceanDetailLevel: 4,
  },
};

export const DEFAULT_SETTINGS: GameSettings = {
  quality: 'high',
  fov: 62,
  mouseSensitivity: 1.0,
  invertY: false,
  cameraMode: 'third_person',
  controlScheme: 'wow_mouse',
  timeOfDay: 'golden_dusk',
  audioVolume: 0.45,
  shipMotion: true,
  showControls: true,
  showPerformance: false,
};

const VALID_QUALITIES: readonly QualityLevel[] = ['low', 'medium', 'high', 'ultra'];
const VALID_CAMERA_MODES: readonly CameraMode[] = ['third_person', 'first_person', 'hero_closeup'];
const VALID_CONTROL_SCHEMES: readonly ControlScheme[] = ['wow_mouse', 'classic'];
const VALID_TIMES: readonly TimeOfDayPreset[] = ['golden_dusk', 'misty_dawn', 'eydor_noon'];

export class SettingsManager {
  private settings: GameSettings;
  private readonly bus: EventBus;

  constructor(bus: EventBus) {
    this.bus = bus;
    this.settings = this.load();
  }

  public get(): GameSettings {
    return { ...this.settings };
  }

  public getQualityProfile(): GraphicsQualityProfile {
    return QUALITY_PROFILES[this.settings.quality];
  }

  public update<K extends keyof GameSettings>(key: K, value: GameSettings[K]): void {
    if (this.settings[key] === value) return;
    this.settings = { ...this.settings, [key]: value };
    this.save();
    this.bus.emit('settings:changed', { settings: this.get(), changedKey: key });
    if (key === 'cameraMode') {
      this.bus.emit('camera:modeChanged', { mode: value as CameraMode });
    }
    if (key === 'timeOfDay') {
      this.bus.emit('world:timeOfDayChanged', { preset: value as TimeOfDayPreset });
    }
  }

  public resetToDefaults(): void {
    this.settings = { ...DEFAULT_SETTINGS };
    this.save();
    this.bus.emit('settings:changed', { settings: this.get() });
    this.bus.emit('camera:modeChanged', { mode: this.settings.cameraMode });
    this.bus.emit('world:timeOfDayChanged', { preset: this.settings.timeOfDay });
  }

  private load(): GameSettings {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return { ...DEFAULT_SETTINGS };
      const parsed = JSON.parse(raw) as Partial<GameSettings>;
      return {
        quality: VALID_QUALITIES.includes(parsed.quality as QualityLevel)
          ? (parsed.quality as QualityLevel)
          : DEFAULT_SETTINGS.quality,
        fov:
          typeof parsed.fov === 'number' && Number.isFinite(parsed.fov)
            ? Math.min(95, Math.max(48, parsed.fov))
            : DEFAULT_SETTINGS.fov,
        mouseSensitivity:
          typeof parsed.mouseSensitivity === 'number' && Number.isFinite(parsed.mouseSensitivity)
            ? Math.min(2.5, Math.max(0.25, parsed.mouseSensitivity))
            : DEFAULT_SETTINGS.mouseSensitivity,
        invertY: typeof parsed.invertY === 'boolean' ? parsed.invertY : DEFAULT_SETTINGS.invertY,
        cameraMode: VALID_CAMERA_MODES.includes(parsed.cameraMode as CameraMode)
          ? (parsed.cameraMode as CameraMode)
          : DEFAULT_SETTINGS.cameraMode,
        controlScheme: VALID_CONTROL_SCHEMES.includes(parsed.controlScheme as ControlScheme)
          ? (parsed.controlScheme as ControlScheme)
          : DEFAULT_SETTINGS.controlScheme,
        timeOfDay: VALID_TIMES.includes(parsed.timeOfDay as TimeOfDayPreset)
          ? (parsed.timeOfDay as TimeOfDayPreset)
          : DEFAULT_SETTINGS.timeOfDay,
        audioVolume:
          typeof parsed.audioVolume === 'number' && Number.isFinite(parsed.audioVolume)
            ? Math.min(1, Math.max(0, parsed.audioVolume))
            : DEFAULT_SETTINGS.audioVolume,
        shipMotion:
          typeof parsed.shipMotion === 'boolean' ? parsed.shipMotion : DEFAULT_SETTINGS.shipMotion,
        showControls:
          typeof parsed.showControls === 'boolean'
            ? parsed.showControls
            : DEFAULT_SETTINGS.showControls,
        showPerformance:
          typeof parsed.showPerformance === 'boolean'
            ? parsed.showPerformance
            : DEFAULT_SETTINGS.showPerformance,
      };
    } catch {
      return { ...DEFAULT_SETTINGS };
    }
  }

  private save(): void {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(this.settings));
    } catch {
      // Sandboxed iframe or private storage mode — continue cleanly in memory
    }
  }
}
