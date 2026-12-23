import type { EventBus } from '../core/EventBus';
import type { CameraMode, GameSettings, QualityLevel, TimeOfDayPreset } from '../core/types';

const STORAGE_KEY = 'atlas_zero_settings_v1';

export const DEFAULT_SETTINGS: GameSettings = {
  quality: 'high',
  fov: 65,
  mouseSensitivity: 1.0,
  invertY: false,
  cameraMode: 'third_person',
  timeOfDay: 'golden_dusk',
  audioVolume: 0.45,
  shipMotion: true,
  showControls: true,
  showPerformance: false,
};

const VALID_QUALITIES: readonly QualityLevel[] = ['low', 'medium', 'high'];
const VALID_CAMERA_MODES: readonly CameraMode[] = ['third_person', 'first_person'];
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
            ? Math.min(95, Math.max(50, parsed.fov))
            : DEFAULT_SETTINGS.fov,
        mouseSensitivity:
          typeof parsed.mouseSensitivity === 'number' && Number.isFinite(parsed.mouseSensitivity)
            ? Math.min(2.5, Math.max(0.25, parsed.mouseSensitivity))
            : DEFAULT_SETTINGS.mouseSensitivity,
        invertY: typeof parsed.invertY === 'boolean' ? parsed.invertY : DEFAULT_SETTINGS.invertY,
        cameraMode: VALID_CAMERA_MODES.includes(parsed.cameraMode as CameraMode)
          ? (parsed.cameraMode as CameraMode)
          : DEFAULT_SETTINGS.cameraMode,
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
      // Sandboxed iframe or private storage mode — silently continue in memory
    }
  }
}
