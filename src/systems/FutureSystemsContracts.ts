/**
 * Forward-looking architectural contracts for upcoming ATLAS ZERO phases.
 * These interfaces establish stable extension points so new regions, settlements,
 * vessels, companions, dialogues, quests, inventory, saves, weather, and
 * Eydor's "Rewriting" (dynamic world geography) plug cleanly into WorldScene and GameEngine.
 */

export interface IRegionDefinition {
  id: string;
  name: string;
  civilizationId: string;
  coordinates: { x: number; z: number };
  rewriteVersion: number;
  load(): Promise<void>;
  unload(): void;
}

export interface ISettlement {
  id: string;
  name: string;
  regionId: string;
  population: number;
  isUnrecordedTerritory: boolean;
}

export interface IVesselDescriptor {
  id: string;
  name: string;
  vesselClass: 'expedition_brig' | 'merchant_caravel' | 'ghost_ship';
  hullIntegrity: number;
  crewCapacity: number;
}

export interface ICompanionProfile {
  id: string;
  name: string;
  role: string;
  factionAffiliation: string;
  trustLevel: number;
  recruited: boolean;
}

export interface IDialogueChoice {
  id: string;
  text: string;
  nextNodeId: string | null;
  worldFlagEffect?: Record<string, string | number | boolean>;
}

export interface IDialogueNode {
  id: string;
  speakerId: string;
  text: string;
  choices: IDialogueChoice[];
}

export interface IQuestState {
  id: string;
  title: string;
  act: number;
  status: 'active' | 'completed' | 'failed';
  branchTag?: string;
}

export interface IInventoryItem {
  id: string;
  name: string;
  category: 'evidence' | 'chart' | 'artifact' | 'supply' | 'key';
  quantity: number;
  loreNote?: string;
}

export interface IWeatherState {
  kind: 'clear' | 'sea_fog' | 'squall' | 'rewrite_anomaly';
  windSpeed: number;
  windHeadingRad: number;
  fogDensity: number;
}

export interface IWorldRewriteSnapshot {
  versionId: string;
  activeRegionIds: string[];
  alteredLandmarks: Record<string, 'present' | 'vanished' | 'shifted'>;
  evidenceScore: number;
}

export interface ISaveGamePayload {
  schemaVersion: number;
  savedAtIso: string;
  activeRegionId: string;
  playerPosition: [number, number, number];
  unlockedEntryIds: string[];
  completedObjectiveIds: string[];
  worldFlags: Record<string, string | number | boolean>;
  rewriteSnapshot: IWorldRewriteSnapshot;
}
