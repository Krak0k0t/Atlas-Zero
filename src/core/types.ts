import type * as THREE from 'three';

export type QualityLevel = 'low' | 'medium' | 'high' | 'ultra';
export type TimeOfDayPreset = 'golden_dusk' | 'misty_dawn' | 'eydor_noon';
export type CameraMode = 'third_person' | 'first_person' | 'hero_closeup';
export type ControlScheme = 'wow_mouse' | 'classic';
export type LocationMode = 'ship' | 'land';

export interface GraphicsQualityProfile {
  label: string;
  maxDpr: number;
  shadowsEnabled: boolean;
  shadowMapSize: number;
  anisotropy: number;
  postProcessing: boolean;
  bloomStrength: number;
  bloomRadius: number;
  bloomThreshold: number;
  mistEnabled: boolean;
  mistScale: number;
  cloudsEnabled: boolean;
  motesEnabled: boolean;
  oceanDetailLevel: number; // 1 = low, 2 = medium, 3 = high, 4 = ultra
}

export interface GameSettings {
  quality: QualityLevel;
  fov: number;
  mouseSensitivity: number;
  invertY: boolean;
  cameraMode: CameraMode;
  controlScheme: ControlScheme;
  timeOfDay: TimeOfDayPreset;
  audioVolume: number;
  shipMotion: boolean;
  showControls: boolean;
  showPerformance: boolean;
}

export interface InspectContent {
  id: string;
  title: string;
  subtitle: string;
  category: 'artifact' | 'document' | 'navigation' | 'vista' | 'log';
  body: string[];
  quote?: string;
  journalEntryId?: string;
  objectiveId?: string;
}

export interface InteractableObject {
  id: string;
  label: string;
  actionVerb: string;
  object3D: THREE.Object3D;
  /** World-space (or ship-local) anchor position used for proximity & UI targeting */
  getWorldPosition(target: THREE.Vector3): THREE.Vector3;
  radius: number;
  /** Optional availability predicate (e.g., ship-only vs land-only or post-arrival gangway) */
  isAvailable?: () => boolean;
  /** Optional custom callback executed when the player presses E */
  onInteract: () => void;
  /** Visual highlight ring or subtle emissive cue */
  setHighlighted?: (highlighted: boolean) => void;
}

export interface JournalObjective {
  id: string;
  title: string;
  description: string;
  completed: boolean;
  optional?: boolean;
}

export interface JournalEntry {
  id: string;
  title: string;
  dateLabel: string;
  category: 'Свидетельство' | 'Запись капитана' | 'Наблюдение' | 'Наследство';
  summary: string;
  details: string[];
  quote?: string;
  unlocked: boolean;
  unlockedAt?: number;
}

export interface CodexEntry {
  id: string;
  title: string;
  subtitle: string;
  group: 'Команда «Меридиана»' | 'Семь цивилизаций Эйдора' | 'Судно и Атлас';
  description: string;
}

export interface PerformanceTelemetry {
  fps: number;
  frameMs: number;
  drawCalls: number;
  triangles: number;
  geometries: number;
  textures: number;
}

export interface DeckSample {
  /** Surface height in ship-local Y coordinates */
  height: number;
  /** Whether the horizontal position is walkable on the Meridian */
  walkable: boolean;
  /** Zone tag for footsteps, camera hints, or events */
  zone: 'main_deck' | 'quarterdeck' | 'forecastle' | 'stairs_aft' | 'stairs_fore';
}

export interface DialogueOptionView {
  id: string;
  label: string;
  visited?: boolean;
}

export interface DialogueViewState {
  npcId: string;
  npcName: string;
  npcRole: string;
  accentColor: string;
  nodeId: string;
  paragraphs: string[];
  note?: string;
  options: DialogueOptionView[];
}
