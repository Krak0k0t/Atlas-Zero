import * as THREE from 'three';
import { InteractionSystem } from '../interaction/InteractionSystem';
import { registerMeridianInteractables } from '../interaction/meridianInteractables';
import { CameraController } from '../player/CameraController';
import { CharacterController } from '../player/CharacterController';
import { InputManager } from '../player/InputManager';
import { ProceduralExpeditionHero } from '../player/PlayerCharacter';
import { WorldScene } from '../scene/WorldScene';
import { SettingsManager } from '../settings/SettingsManager';
import { JournalSystem } from '../systems/JournalSystem';
import { UIManager } from '../ui/UIManager';
import { AudioManager } from './AudioManager';
import { EventBus } from './EventBus';
import { ResourceManager } from './ResourceManager';
import type { QualityLevel } from './types';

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
  private readonly input: InputManager;
  private readonly character: CharacterController;
  private readonly cameraController: CameraController;
  private readonly interactions: InteractionSystem;
  private readonly ui: UIManager;

  private rafId: number | null = null;
  private lastTimestamp = 0;
  private elapsedSimTime = 0;
  private paused = false;
  private disposed = false;

  // Performance telemetry accumulators
  private fpsFrames = 0;
  private fpsAccum = 0;
  private readonly tmpPlayerWorld = new THREE.Vector3();

  private readonly onResizeBound: () => void;
  private readonly onContextLostBound: (e: Event) => void;
  private readonly onContextRestoredBound: () => void;

  constructor(
    canvas: HTMLCanvasElement,
    uiRoot: HTMLElement,
    onProgress?: (p: EngineStartupProgress) => void
  ) {
    this.canvas = canvas;
    onProgress?.({ percent: 18, label: 'Инициализация WebGL-рендера…' });

    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      powerPreference: 'high-performance',
      stencil: false,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.98;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.bus = new EventBus();
    this.resources = new ResourceManager();
    this.settings = new SettingsManager(this.bus);

    const initialSettings = this.settings.get();
    this.applyRendererQuality(initialSettings.quality);
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);

    this.audio = new AudioManager(this.bus, initialSettings.audioVolume);
    this.journal = new JournalSystem(this.bus);

    onProgress?.({ percent: 46, label: 'Построение судна «Меридиан» и берегов Эйдора…' });
    this.world = new WorldScene(this.renderer, this.resources, this.bus, initialSettings);

    onProgress?.({ percent: 74, label: 'Настройка камеры, персонажа и систем взаимодействия…' });
    this.input = new InputManager(this.canvas, this.bus);

    const heroModel = new ProceduralExpeditionHero();
    this.character = new CharacterController(heroModel, this.world.ship, this.bus);

    const aspect = Math.max(0.1, window.innerWidth / Math.max(1, window.innerHeight));
    this.cameraController = new CameraController(
      aspect,
      this.character,
      this.world.ship,
      this.bus,
      initialSettings
    );

    this.interactions = new InteractionSystem(this.bus);
    registerMeridianInteractables(
      this.interactions,
      this.world.ship,
      this.journal,
      this.cameraController,
      this.bus
    );

    onProgress?.({ percent: 90, label: 'Загрузка интерфейса экспедиции…' });
    this.ui = new UIManager(uiRoot, this.bus, this.journal, this.settings, {
      onOverlayStateChanged: (anyModalOpen) => {
        this.setPaused(anyModalOpen);
      },
      onToggleCameraMode: () => this.toggleCameraMode(),
      onResetPlayer: () => this.resetPlayerAndView(),
      onExitSpyglass: () => this.cameraController.setSpyglassActive(false),
    });

    this.input.setShortcuts({
      onTogglePause: () => this.ui.handleEscapeKey(),
      onToggleJournal: () => {
        if (this.cameraController.isSpyglassActive()) {
          this.cameraController.setSpyglassActive(false);
        }
        this.ui.toggleJournal();
      },
      onToggleCameraMode: () => this.toggleCameraMode(),
      onToggleControls: () => {
        const current = this.settings.get().showControls;
        this.settings.update('showControls', !current);
      },
      onUserGesture: () => this.audio.unlock(),
    });

    this.bus.on('settings:changed', ({ settings, changedKey }) => {
      if (!changedKey || changedKey === 'quality') {
        this.applyRendererQuality(settings.quality);
      }
    });

    this.onResizeBound = this.handleResize.bind(this);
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
    };

    window.addEventListener('resize', this.onResizeBound);
    this.canvas.addEventListener('webglcontextlost', this.onContextLostBound);
    this.canvas.addEventListener('webglcontextrestored', this.onContextRestoredBound);

    // Expose clean diagnostic handle on window for verification & future dev tools
    (window as unknown as { __ATLAS_ZERO__?: unknown }).__ATLAS_ZERO__ = {
      version: '0.1.0',
      getState: () => ({
        paused: this.paused,
        settings: this.settings.get(),
        cameraMode: this.settings.get().cameraMode,
        spyglassActive: this.cameraController.isSpyglassActive(),
        objectives: this.journal.getProgressStats(),
        unlockedEntries: this.journal.getUnlockedEntries().length,
        resourceErrors: this.resources.getErrors().length,
        drawCalls: this.renderer.info.render.calls,
        triangles: this.renderer.info.render.triangles,
      }),
      openJournal: () => this.ui.openJournal(),
      openSettings: () => this.ui.openSettings(),
      openPause: () => this.ui.openPause(),
      closeModals: () => this.ui.closeAllModals(),
      setTimeOfDay: (preset: 'golden_dusk' | 'misty_dawn' | 'eydor_noon') =>
        this.settings.update('timeOfDay', preset),
      setSpyglass: (active: boolean) => this.cameraController.setSpyglassActive(active),
      toggleCameraMode: () => this.toggleCameraMode(),
    };

    onProgress?.({ percent: 100, label: 'Добро пожаловать в Эйдор' });
  }

  public start(): void {
    if (this.rafId !== null || this.disposed) return;
    // Perform one immediate simulation + render pass so frame 0 is crystal clear
    this.step(0.016);
    this.lastTimestamp = performance.now();
    this.rafId = requestAnimationFrame(this.loop);
  }

  private readonly loop = (timestamp: number): void => {
    if (this.disposed) return;
    const rawDt = (timestamp - this.lastTimestamp) / 1000;
    this.lastTimestamp = timestamp;
    // Clamp dt so tab-switching never causes physics explosions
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

      if (this.cameraController.isSpyglassActive()) {
        if (this.input.consumeInteractPressed()) {
          this.cameraController.setSpyglassActive(false);
        }
        // Keep ship & ocean breathing gently while looking through the spyglass
        this.character.update(
          { forward: 0, right: 0, sprint: false, jumpPressed: false },
          this.cameraController.getYaw(),
          this.elapsedSimTime,
          dt
        );
      } else {
        const moveInput = this.input.readMovement();
        this.character.update(moveInput, this.cameraController.getYaw(), this.elapsedSimTime, dt);

        this.character.getWorldPosition(this.tmpPlayerWorld);
        this.interactions.update(this.tmpPlayerWorld, this.cameraController.camera);

        if (this.input.consumeInteractPressed()) {
          this.interactions.triggerActive();
        }
      }

      this.world.update(this.elapsedSimTime, dt, this.cameraController.camera.position);
      this.cameraController.update(dt);
      this.ui.updateCompass(this.cameraController.getCompassDegrees());
    }

    this.renderer.render(this.world.scene, this.cameraController.camera);

    // Performance telemetry sampling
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
    const next = current === 'third_person' ? 'first_person' : 'third_person';
    this.settings.update('cameraMode', next);
    this.bus.emit('toast:show', {
      title: 'Режим камеры',
      message: next === 'first_person' ? 'Включён вид от 1-го лица' : 'Включён вид от 3-го лица',
      kind: 'info',
    });
  }

  private resetPlayerAndView(): void {
    this.cameraController.setSpyglassActive(false);
    this.character.resetPosition();
    this.cameraController.resetView();
    this.bus.emit('toast:show', {
      title: 'Позиция восстановлена',
      message: 'Вы вернулись в центр палубы «Меридиана»',
      kind: 'info',
    });
  }

  private applyRendererQuality(quality: QualityLevel): void {
    const maxDpr = quality === 'high' ? 2 : quality === 'medium' ? 1.5 : 1;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxDpr));
    this.renderer.shadowMap.enabled = quality !== 'low';
  }

  private handleResize(): void {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    this.renderer.setSize(w, h, false);
    this.cameraController.setAspect(w / h);
  }

  public dispose(): void {
    this.disposed = true;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    window.removeEventListener('resize', this.onResizeBound);
    this.canvas.removeEventListener('webglcontextlost', this.onContextLostBound);
    this.canvas.removeEventListener('webglcontextrestored', this.onContextRestoredBound);
    this.input.dispose();
    this.cameraController.dispose();
    this.character.model.dispose();
    this.ui.dispose();
    this.audio.dispose();
    this.world.dispose();
    this.resources.disposeAll();
    this.bus.clear();
    this.renderer.dispose();
  }
}
