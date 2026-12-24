import * as THREE from 'three';
import { InteractionSystem } from '../interaction/InteractionSystem';
import { registerMeridianInteractables } from '../interaction/meridianInteractables';
import { registerPortCalderaInteractables } from '../interaction/portInteractables';
import { CameraController } from '../player/CameraController';
import { CharacterController } from '../player/CharacterController';
import { InputManager, type ExternalKeyInput } from '../player/InputManager';
import {
  GltfHumanHero,
  ProceduralFallbackHero,
  type ICharacterModel,
} from '../player/PlayerCharacter';
import { GraphicsPipeline } from '../scene/GraphicsPipeline';
import { PortNpcSystem } from '../scene/PortNpcSystem';
import { WorldScene } from '../scene/WorldScene';
import { QUALITY_PROFILES, SettingsManager } from '../settings/SettingsManager';
import { DialogueSystem } from '../systems/DialogueSystem';
import { EngineExtensionRegistry } from '../systems/EngineExtensionRegistry';
import { JournalSystem } from '../systems/JournalSystem';
import { ShipNavigationSystem, type ShipHelmInput } from '../systems/ShipNavigationSystem';
import { StorySequenceSystem } from '../systems/StorySequenceSystem';
import { WindSystem } from '../systems/WindSystem';
import { UIManager } from '../ui/UIManager';
import { AudioManager } from './AudioManager';
import { EventBus } from './EventBus';
import { ResourceManager } from './ResourceManager';
import type { CameraMode, ControlScheme, QualityLevel } from './types';

export interface EngineStartupProgress {
  percent: number;
  label: string;
}

export class GameEngine {
  private readonly canvas: HTMLCanvasElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly bus: EventBus;
  private readonly resources: ResourceManager;
  private readonly settings: SettingsManager;
  private readonly audio: AudioManager;
  private readonly journal: JournalSystem;
  private readonly world: WorldScene;
  private readonly extensions: EngineExtensionRegistry;
  private readonly input: InputManager;
  private character!: CharacterController;
  private npcSystem!: PortNpcSystem;
  private dialogue!: DialogueSystem;
  private wind!: WindSystem;
  private shipNav!: ShipNavigationSystem;
  private story!: StorySequenceSystem;
  private cameraController!: CameraController;
  private readonly helmInput: ShipHelmInput = { throttleDelta: 0, steerDelta: 0 };
  private helmOverride: ShipHelmInput | null = null;
  private graphics!: GraphicsPipeline;
  private interactions!: InteractionSystem;
  private ui!: UIManager;
  private readonly uiRoot: HTMLElement;
  private readonly onProgress?: (p: EngineStartupProgress) => void;
  private ready = false;

  private rafId: number | null = null;
  private lastTimestamp = 0;
  private elapsedSimTime = 0;
  private paused = false;
  private tabHidden = false;
  private disposed = false;

  // Performance telemetry accumulators
  private fpsFrames = 0;
  private fpsAccum = 0;
  private readonly tmpPlayerWorld = new THREE.Vector3();
  private readonly tmpGazeTarget = new THREE.Vector3();
  private readonly idleInput = {
    forward: 0,
    right: 0,
    sprint: false,
    jumpPressed: false,
    controlScheme: 'wow_mouse' as ControlScheme,
    leftMouseDown: false,
    rightMouseDown: false,
    autoRunForward: false,
  };

  private readonly onResizeBound: () => void;
  private readonly onVisibilityBound: () => void;
  private readonly onPageHideBound: () => void;
  private readonly onContextLostBound: (e: Event) => void;
  private readonly onContextRestoredBound: () => void;

  constructor(
    canvas: HTMLCanvasElement,
    uiRoot: HTMLElement,
    onProgress?: (p: EngineStartupProgress) => void
  ) {
    this.canvas = canvas;
    this.uiRoot = uiRoot;
    this.onProgress = onProgress;
    onProgress?.({ percent: 15, label: 'Инициализация WebGL-рендера…' });

    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      powerPreference: 'high-performance',
      stencil: false,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.76;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.bus = new EventBus();
    this.resources = new ResourceManager();
    this.settings = new SettingsManager(this.bus);

    const initialSettings = this.settings.get();

    this.audio = new AudioManager(this.bus, initialSettings.audioVolume);
    this.journal = new JournalSystem(this.bus);

    onProgress?.({ percent: 38, label: 'Построение судна «Меридиан» и берегов Эйдора…' });
    this.world = new WorldScene(this.renderer, this.resources, this.bus, initialSettings);
    this.extensions = new EngineExtensionRegistry(this.world);
    this.input = new InputManager(this.canvas, this.bus, initialSettings.controlScheme);

    this.onResizeBound = this.handleResize.bind(this);
    this.onVisibilityBound = this.handleVisibilityChange.bind(this);
    this.onPageHideBound = () => {
      if (this.ready && !this.disposed) {
        this.story.persistProgress();
      }
    };
    this.onContextLostBound = (e: Event) => {
      e.preventDefault();
      this.bus.emit('toast:show', {
        title: 'Потерян контекст WebGL',
        message: 'Ожидание восстановления графического ускорителя…',
        kind: 'warning',
      });
    };
    this.onContextRestoredBound = () => {
      this.world.applyTimeOfDay(this.settings.get().timeOfDay);
      this.graphics?.applyProfile(QUALITY_PROFILES[this.settings.get().quality]);
    };
  }

  /**
   * Loads the rigged human protagonist GLB + mocap animations asynchronously (with clean
   * procedural fallback if loading fails) and wires Camera, GraphicsPipeline, and UI.
   */
  public async init(): Promise<void> {
    if (this.ready || this.disposed) return;

    const initialSettings = this.settings.get();
    const initialProfile = QUALITY_PROFILES[initialSettings.quality];

    this.onProgress?.({ percent: 62, label: 'Загрузка реалистичной 3D-модели героя и анимаций…' });
    let heroModel: ICharacterModel;
    try {
      heroModel = await GltfHumanHero.loadLocal(
        './models/protagonist.glb',
        {
          idle: './models/animations/idle.glb',
          walk: './models/animations/walk.glb',
          run: './models/animations/run.glb',
          jump: './models/animations/jump.glb',
        },
        this.resources
      );
    } catch (err) {
      this.resources.recordError(
        'protagonist_glb',
        `GLB load failed, using procedural fallback: ${err instanceof Error ? err.message : String(err)}`
      );
      heroModel = new ProceduralFallbackHero();
    }

    if (this.disposed) {
      heroModel.dispose();
      return;
    }

    this.character = new CharacterController(
      heroModel,
      this.world.ship,
      this.world.scene,
      this.world.portDistrict,
      this.bus
    );
    this.npcSystem = new PortNpcSystem(this.world.portDistrict, this.extensions, this.resources);
    this.wind = new WindSystem();
    this.shipNav = new ShipNavigationSystem(this.world.ship, this.wind, this.bus);
    this.dialogue = new DialogueSystem(
      this.bus,
      ({ actionId }) => {
        if (actionId === 'start_foreign_entry_quest') {
          this.story.startForeignEntryQuest();
        } else if (actionId === 'complete_foreign_entry_quest') {
          this.story.completeForeignEntryQuest();
        }
      },
      () => {
        if (this.story) this.story.persistProgress();
      }
    );

    this.story = new StorySequenceSystem(
      this.bus,
      this.journal,
      this.extensions,
      () => {
        const p = this.character.getLocalPosition();
        return [Number(p.x.toFixed(3)), Number(p.y.toFixed(3)), Number(p.z.toFixed(3))];
      },
      ([x, y, z]) => this.character.setLocalPosition(x, y, z),
      {
        exportShipState: () => this.shipNav.exportState(),
        restoreShipState: (saved) => this.shipNav.restoreState(saved),
        resetShipState: () => this.shipNav.resetToAnchorage(),
        getLocationMode: () => this.character.getLocationMode(),
        getPlayerHeading: () => this.character.getHeading(),
        restoreLandPosition: ([x, y, z], heading) =>
          this.character.setLandWorldPosition(x, y, z, heading),
        exportDialogueState: () => this.dialogue.exportState(),
        restoreDialogueState: (flags, visited) => this.dialogue.restoreState(flags, visited),
        resetDialogueState: () => this.dialogue.resetState(),
      }
    );

    const aspect = Math.max(0.1, window.innerWidth / Math.max(1, window.innerHeight));
    this.cameraController = new CameraController(
      aspect,
      this.character,
      this.world.ship,
      this.world.portDistrict,
      this.bus,
      initialSettings
    );
    if (this.character.getLocationMode() === 'land') {
      this.cameraController.alignBehindCharacter(3.55);
    }

    this.graphics = new GraphicsPipeline(
      this.renderer,
      this.world.scene,
      this.cameraController.camera,
      initialProfile
    );

    this.interactions = new InteractionSystem(this.bus);
    registerMeridianInteractables(
      this.interactions,
      this.world.ship,
      this.journal,
      this.story,
      this.shipNav,
      this.cameraController,
      this.bus,
      () => this.character.getLocationMode() === 'ship'
    );
    registerPortCalderaInteractables(
      this.interactions,
      this.world.ship,
      this.world.portDistrict,
      this.npcSystem,
      this.character,
      this.cameraController,
      this.shipNav,
      this.dialogue,
      this.story,
      this.bus,
      () => this.audio.setLocationMode(this.character.getLocationMode())
    );

    this.onProgress?.({ percent: 90, label: 'Загрузка интерфейса экспедиции…' });
    this.ui = new UIManager(this.uiRoot, this.bus, this.journal, this.story, this.settings, {
      onOverlayStateChanged: (anyModalOpen) => {
        this.setPaused(anyModalOpen);
      },
      onSaveGame: () => {
        const ok = this.story.persistProgress();
        this.bus.emit('toast:show', {
          title: ok ? 'Игра сохранена' : 'Не удалось сохранить',
          message: ok
            ? 'Позиция героя, состояние «Меридиана» и прогресс экспедиции записаны'
            : 'Браузер ограничил доступ к локальному хранилищу',
          kind: ok ? 'discovery' : 'warning',
        });
      },
      onToggleCameraMode: () => this.toggleCameraMode(),
      onResetPlayer: () => this.resetPlayerAndView(),
      onResetProgress: () => {
        this.dialogue.resetState();
        this.shipNav.resetToAnchorage();
        this.character.resetPosition();
        this.cameraController.setSailingHelmMode(false);
        this.cameraController.resetView();
        this.story.resetProgress();
      },
      onExitSpyglass: () => this.cameraController.setSpyglassActive(false),
      onOpenAtlasChart: () => this.story.openAtlasZero(),
      onExitHelmMode: () => this.shipNav.exitHelmMode(),
      onSelectDialogueOption: (optionId) => this.dialogue.chooseOption(optionId),
      onCloseDialogue: () => {
        this.dialogue.close();
        this.character.setTarget(null);
        this.npcSystem.setConversingNpc(null);
      },
    });

    // Synchronize HUD location subtitle, audio environment, and gangway state right after save restore
    const initNav = this.shipNav.getSnapshot();
    this.world.portDistrict.setGangwayDeployed(initNav.arrivedAtCaldera && !initNav.dockingActive);
    this.audio.setLocationMode(this.character.getLocationMode());
    this.bus.emit('location:changed', {
      mode: this.character.getLocationMode(),
      zoneLabel: this.character.getCurrentZoneLabel(),
    });

    this.input.setShortcuts({
      onTogglePause: () => this.ui.handleEscapeKey(),
      onToggleJournal: () => {
        if (this.cameraController.isSpyglassActive()) {
          this.cameraController.setSpyglassActive(false);
        }
        this.ui.toggleJournal();
      },
      onToggleAtlas: () => {
        if (this.cameraController.isSpyglassActive()) {
          this.cameraController.setSpyglassActive(false);
        }
        this.ui.toggleAtlas();
      },
      onToggleCameraMode: () => this.toggleCameraMode(),
      onToggleHeroCloseup: () => this.toggleHeroCloseup(),
      onToggleControls: () => {
        const current = this.settings.get().showControls;
        this.settings.update('showControls', !current);
      },
      onDialogueDigit: (idx) => {
        if (!this.dialogue.isOpen()) return false;
        return this.dialogue.chooseOptionByIndex(idx);
      },
      onUserGesture: () => this.audio.unlock(),
    });

    this.bus.on('helm:modeChanged', ({ active }) => {
      this.cameraController.setSailingHelmMode(active);
      if (active) {
        this.interactions.clearFocus();
      }
    });

    this.bus.on('dialogue:updated', ({ state }) => {
      if (!state) {
        this.character.setTarget(null);
        this.npcSystem.setConversingNpc(null);
      }
    });

    this.bus.on('settings:changed', ({ settings, changedKey }) => {
      if (!changedKey || changedKey === 'quality') {
        this.graphics.applyProfile(QUALITY_PROFILES[settings.quality]);
      }
      if (!changedKey || changedKey === 'controlScheme') {
        this.input.setControlScheme(settings.controlScheme);
      }
    });

    window.addEventListener('resize', this.onResizeBound);
    window.addEventListener('pagehide', this.onPageHideBound);
    window.addEventListener('beforeunload', this.onPageHideBound);
    document.addEventListener('visibilitychange', this.onVisibilityBound);
    this.canvas.addEventListener('webglcontextlost', this.onContextLostBound);
    this.canvas.addEventListener('webglcontextrestored', this.onContextRestoredBound);

    (window as unknown as { __ATLAS_ZERO__?: unknown }).__ATLAS_ZERO__ = {
      version: '0.2.0',
      getState: () => ({
        paused: this.paused,
        disposed: this.disposed,
        settings: this.settings.get(),
        cameraMode: this.cameraController.getMode(),
        spyglassActive: this.cameraController.isSpyglassActive(),
        postProcessingActive: this.graphics.isPostProcessingActive(),
        activeRegionId: this.extensions.getActiveRegionId(),
        objectives: this.journal.getProgressStats(),
        unlockedEntries: this.journal.getUnlockedEntries().length,
        resourceErrors: this.resources.getErrors().length,
        drawCalls: this.renderer.info.render.calls,
        triangles: this.renderer.info.render.triangles,
        gpuGeometries: this.renderer.info.memory.geometries,
        gpuTextures: this.renderer.info.memory.textures,
      }),
      openJournal: () => this.ui.openJournal(),
      openSettings: () => this.ui.openSettings(),
      openPause: () => this.ui.openPause(),
      closeModals: () => this.ui.closeAllModals(),
      setQuality: (q: QualityLevel) => this.settings.update('quality', q),
      setTimeOfDay: (preset: 'golden_dusk' | 'misty_dawn' | 'eydor_noon') =>
        this.settings.update('timeOfDay', preset),
      setCameraMode: (mode: CameraMode) => this.settings.update('cameraMode', mode),
      setPortraitFraming: (distance: number, yawOffset?: number, pitch?: number) =>
        this.cameraController.setPortraitFraming(distance, yawOffset, pitch),
      setSpyglass: (active: boolean) => this.cameraController.setSpyglassActive(active),
      toggleCameraMode: () => this.toggleCameraMode(),
      getHeroTelemetry: () => ({
        ...this.character.model.getTelemetry?.(),
        localPos: this.character.getLocalPosition().toArray().map((n) => Number(n.toFixed(3))),
      }),
      triggerHeroBlink: () => this.character.model.triggerBlink?.(),
      getInteractables: () => this.interactions.getRegisteredIds(),
      triggerInteractable: (id: string) => this.interactions.triggerById(id),
      getStoryState: () => this.story.getSnapshot(),
      getVoyageState: () => this.shipNav.getSnapshot(),
      saveGame: () => this.story.persistProgress(),
      enterHelm: () => this.shipNav.enterHelmMode(),
      exitHelm: () => this.shipNav.exitHelmMode(),
      setHelmControls: (throttleDelta: number, steerDelta: number) => {
        this.helmOverride = { throttleDelta, steerDelta };
      },
      clearHelmControls: () => {
        this.helmOverride = null;
      },
      openAtlas: () => this.story.openAtlasZero(),
      resetStory: () => {
        this.helmOverride = null;
        this.dialogue.resetState();
        this.shipNav.resetToAnchorage();
        this.character.resetPosition();
        this.cameraController.setSailingHelmMode(false);
        this.cameraController.resetView();
        this.story.resetProgress();
      },
      triggerAtlasReveal: () => this.ui.triggerAtlasRevealForTest(),
      // Task 6 + Mouse 3.txt bridge & verification helpers
      setControlScheme: (scheme: ControlScheme) => this.settings.update('controlScheme', scheme),
      setInputState: (keys: ExternalKeyInput) => this.input.setInputState(keys),
      setTarget: (targetId: string | null) => {
        const npc = targetId ? this.npcSystem.getNpcById(targetId) : undefined;
        this.character.setTarget(npc ? npc.model.root : null);
      },
      setControlsActive: (active: boolean) => this.input.setControlsActive(active),
      getLocationState: () => {
        const w = this.character.getWorldPosition();
        return {
          mode: this.character.getLocationMode(),
          zoneLabel: this.character.getCurrentZoneLabel(),
          transitioning: this.character.isTransitioning(),
          worldPos: [Number(w.x.toFixed(3)), Number(w.y.toFixed(3)), Number(w.z.toFixed(3))],
          heading: Number(this.character.getHeading().toFixed(4)),
          worldHeading: Number(this.character.getWorldHeading().toFixed(4)),
          camera: this.cameraController.getCameraAngles(),
          controlScheme: this.settings.get().controlScheme,
        };
      },
      setLandPosition: (x: number, y: number, z: number, heading?: number) => {
        this.character.setLandWorldPosition(x, y, z, heading);
        this.cameraController.alignBehindCharacter(3.55);
      },
      getNpcList: () =>
        this.npcSystem.npcs.map((n) => ({
          id: n.def.id,
          name: n.def.name,
          role: n.def.role,
          pos: [Number(n.x.toFixed(2)), Number(n.y.toFixed(2)), Number(n.z.toFixed(2))],
        })),
      getDialogueState: () => this.dialogue.getViewState(),
      chooseDialogueOption: (optionId: string) => this.dialogue.chooseOption(optionId),
      closeDialogue: () => {
        this.dialogue.close();
        this.character.setTarget(null);
        this.npcSystem.setConversingNpc(null);
      },
    };

    this.ready = true;
    this.onProgress?.({ percent: 100, label: 'Добро пожаловать в Эйдор' });
  }

  public start(): void {
    if (!this.ready || this.rafId !== null || this.disposed) return;
    this.step(0.016);
    this.story.startOrResume();
    this.lastTimestamp = performance.now();
    this.rafId = requestAnimationFrame(this.loop);
  }

  private readonly loop = (timestamp: number): void => {
    if (this.disposed) return;
    if (this.tabHidden) {
      this.rafId = null;
      return;
    }

    const rawDt = (timestamp - this.lastTimestamp) / 1000;
    this.lastTimestamp = timestamp;
    const dt = Math.min(0.05, Math.max(0.001, rawDt));

    this.step(dt);
    this.rafId = requestAnimationFrame(this.loop);
  };

  private step(dt: number): void {
    if (!this.paused) {
      this.elapsedSimTime += dt;

      const { dx, dy } = this.input.consumeLookDelta();
      const zoom = this.input.consumeZoomDelta();
      this.cameraController.applyLookInput(dx, dy, zoom);

      const mode = this.cameraController.getMode();
      const isSpyglass = this.cameraController.isSpyglassActive();
      const isAtHelm = this.shipNav.isHelmActive();

      if (isAtHelm) {
        if (this.input.consumeInteractPressed()) {
          this.shipNav.exitHelmMode();
        }
        const moveInput = this.input.readMovement();
        if (this.helmOverride) {
          this.helmInput.throttleDelta = this.helmOverride.throttleDelta;
          this.helmInput.steerDelta = this.helmOverride.steerDelta;
        } else {
          this.helmInput.throttleDelta = moveInput.forward;
          this.helmInput.steerDelta = moveInput.right;
        }
        const navSnap = this.shipNav.update(
          this.helmInput,
          this.elapsedSimTime,
          dt,
          this.world.isShipMotionEnabled()
        );
        this.world.portDistrict.setGangwayDeployed(navSnap.arrivedAtCaldera && !navSnap.dockingActive);
        this.character.updateAtHelm(navSnap.rudderAngle, this.elapsedSimTime, dt);
        this.world.setOceanShipTelemetry(
          navSnap.x,
          navSnap.z,
          navSnap.headingRad,
          Math.min(1.2, Math.abs(navSnap.speedMps) / 8.5),
          navSnap.turnRateRad,
          navSnap.wind.windScale,
          navSnap.harborProximity
        );
        this.audio.updateMaritimeAtmosphere(
          Math.min(1, Math.abs(navSnap.speedMps) / 8.5),
          navSnap.wind.windScale,
          navSnap.sailTrim,
          Math.min(1, Math.abs(navSnap.turnRateRad) / 0.35),
          navSnap.harborProximity
        );
        this.world.update(this.elapsedSimTime, dt, this.cameraController.camera.position);
        this.extensions.updateNpcs(this.elapsedSimTime, dt);
        this.cameraController.update(dt);
        this.ui.updateCompass(navSnap.compassDeg, navSnap);
        this.ui.updateMaritimeHud(navSnap);
      } else {
        this.helmInput.throttleDelta = 0;
        this.helmInput.steerDelta = 0;
        const navSnap = this.shipNav.update(
          this.helmInput,
          this.elapsedSimTime,
          dt,
          this.world.isShipMotionEnabled()
        );
        this.world.portDistrict.setGangwayDeployed(navSnap.arrivedAtCaldera && !navSnap.dockingActive);
        this.world.setOceanShipTelemetry(
          navSnap.x,
          navSnap.z,
          navSnap.headingRad,
          Math.min(1.2, Math.abs(navSnap.speedMps) / 8.5),
          navSnap.turnRateRad,
          navSnap.wind.windScale,
          navSnap.harborProximity
        );
        this.audio.updateMaritimeAtmosphere(
          Math.min(1, Math.abs(navSnap.speedMps) / 8.5),
          navSnap.wind.windScale,
          navSnap.sailTrim,
          Math.min(1, Math.abs(navSnap.turnRateRad) / 0.35),
          navSnap.harborProximity
        );

        if (isSpyglass) {
          if (this.input.consumeInteractPressed()) {
            this.cameraController.setSpyglassActive(false);
          }
          this.character.setGazeTarget(null);
          this.character.update(this.idleInput, this.cameraController.getYaw(), this.elapsedSimTime, dt);
        } else {
          const moveInput = this.input.readMovement();
          const npcCircles =
            this.character.getLocationMode() === 'land'
              ? this.npcSystem.getCollisionCircles()
              : [];
          this.character.update(
            moveInput,
            moveInput.rightMouseDown
              ? this.cameraController.getTargetYaw()
              : this.cameraController.getYaw(),
            this.elapsedSimTime,
            dt,
            npcCircles
          );

          this.character.getWorldPosition(this.tmpPlayerWorld);
          this.npcSystem.setPlayerWorldPosition(this.tmpPlayerWorld);
          this.interactions.update(this.tmpPlayerWorld, this.cameraController.camera);

          // Drive realistic protagonist gaze: gently look at camera in Portrait mode or focused interactable
          if (mode === 'hero_closeup') {
            this.character.setGazeTarget(this.cameraController.camera.position);
          } else {
            const focused = this.interactions.getActiveTarget();
            if (focused) {
              focused.getWorldPosition(this.tmpGazeTarget);
              this.character.setGazeTarget(this.tmpGazeTarget);
            } else {
              this.character.setGazeTarget(null);
            }
          }

          if (this.input.consumeInteractPressed()) {
            this.interactions.triggerActive();
          }
        }

        this.world.update(this.elapsedSimTime, dt, this.cameraController.camera.position);
        this.extensions.updateNpcs(this.elapsedSimTime, dt);
        this.cameraController.update(dt);
        this.ui.updateCompass(this.cameraController.getCompassDegrees(), navSnap);
        this.ui.updateMaritimeHud(navSnap);
      }
    }

    this.graphics.render();

    // Performance & GPU memory telemetry sampling
    this.fpsFrames += 1;
    this.fpsAccum += dt;
    if (this.fpsAccum >= 0.5) {
      const fps = Math.round(this.fpsFrames / this.fpsAccum);
      const frameMs = (this.fpsAccum / this.fpsFrames) * 1000;
      this.bus.emit('telemetry:updated', {
        fps,
        frameMs,
        drawCalls: this.renderer.info.render.calls,
        triangles: this.renderer.info.render.triangles,
        geometries: this.renderer.info.memory.geometries,
        textures: this.renderer.info.memory.textures,
      });
      this.fpsFrames = 0;
      this.fpsAccum = 0;
    }
  }

  private setPaused(paused: boolean): void {
    if (this.paused === paused) return;
    this.paused = paused;
    this.input.setGameplayEnabled(!paused);
    if (paused) {
      this.interactions.clearFocus();
    }
    this.bus.emit('pause:changed', { paused });
  }

  private toggleCameraMode(): void {
    const current = this.settings.get().cameraMode;
    const next: CameraMode = current === 'first_person' ? 'third_person' : 'first_person';
    this.settings.update('cameraMode', next);
    this.bus.emit('toast:show', {
      title: 'Режим камеры',
      message: next === 'first_person' ? 'Включён вид от 1-го лица' : 'Включён вид от 3-го лица',
      kind: 'info',
    });
  }

  private toggleHeroCloseup(): void {
    if (this.cameraController.isSpyglassActive()) {
      this.cameraController.setSpyglassActive(false);
    }
    const current = this.settings.get().cameraMode;
    const next: CameraMode = current === 'hero_closeup' ? 'third_person' : 'hero_closeup';
    this.settings.update('cameraMode', next);
    this.bus.emit('toast:show', {
      title: 'Камера осмотра',
      message:
        next === 'hero_closeup'
          ? 'Портретный осмотр героя (мышь — вращение, колесо — зум)'
          : 'Возврат к камере от 3-го лица',
      kind: 'info',
    });
  }

  private resetPlayerAndView(): void {
    this.cameraController.setSpyglassActive(false);
    if (this.settings.get().cameraMode === 'hero_closeup') {
      this.settings.update('cameraMode', 'third_person');
    }
    if (this.character.getLocationMode() === 'land') {
      this.character.resetLandPosition();
      this.cameraController.alignBehindCharacter(3.55);
      this.bus.emit('toast:show', {
        title: 'Позиция восстановлена',
        message: 'Вы вернулись на Главный причал Кальдеры',
        kind: 'info',
      });
    } else {
      this.character.resetPosition();
      this.cameraController.resetView();
      this.bus.emit('toast:show', {
        title: 'Позиция восстановлена',
        message: 'Вы вернулись в центр палубы «Меридиана»',
        kind: 'info',
      });
    }
  }

  private handleResize(): void {
    if (this.disposed) return;
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    this.cameraController.setAspect(w / h);
    this.graphics.resize(w, h);
  }

  private handleVisibilityChange(): void {
    if (this.disposed) return;
    this.tabHidden = document.hidden;
    if (!this.tabHidden && this.rafId === null) {
      this.lastTimestamp = performance.now();
      this.rafId = requestAnimationFrame(this.loop);
    }
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    window.removeEventListener('resize', this.onResizeBound);
    window.removeEventListener('pagehide', this.onPageHideBound);
    window.removeEventListener('beforeunload', this.onPageHideBound);
    document.removeEventListener('visibilitychange', this.onVisibilityBound);
    this.canvas.removeEventListener('webglcontextlost', this.onContextLostBound);
    this.canvas.removeEventListener('webglcontextrestored', this.onContextRestoredBound);

    this.input.dispose();
    this.cameraController?.dispose();
    this.character?.model.dispose();
    this.story?.dispose();
    this.extensions.dispose();
    this.graphics?.dispose();
    this.ui?.dispose();
    this.audio.dispose();
    this.world.dispose();
    this.resources.disposeAll();
    this.bus.clear();
    this.renderer.dispose();
  }
}
