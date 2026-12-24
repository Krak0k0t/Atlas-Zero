import type { EventBus } from '../core/EventBus';

export interface MovementInput {
  forward: number; // -1..+1
  right: number;   // -1..+1
  sprint: boolean;
  jumpPressed: boolean;
}

export class InputManager {
  private readonly canvas: HTMLCanvasElement;
  private readonly bus: EventBus;
  private readonly keys = new Set<string>();

  private lookDeltaX = 0;
  private lookDeltaY = 0;
  private zoomDelta = 0;
  private jumpQueued = false;
  private interactQueued = false;
  private isPointerLocked = false;
  private isDragging = false;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private gameplayEnabled = true;

  private readonly onKeyDownBound: (e: KeyboardEvent) => void;
  private readonly onKeyUpBound: (e: KeyboardEvent) => void;
  private readonly onMouseMoveBound: (e: MouseEvent) => void;
  private readonly onMouseDownBound: (e: MouseEvent) => void;
  private readonly onMouseUpBound: () => void;
  private readonly onWheelBound: (e: WheelEvent) => void;
  private readonly onPointerLockChangeBound: () => void;
  private readonly onBlurBound: () => void;

  private onTogglePause?: () => void;
  private onToggleJournal?: () => void;
  private onToggleAtlas?: () => void;
  private onToggleCameraMode?: () => void;
  private onToggleHeroCloseup?: () => void;
  private onToggleControls?: () => void;
  private onUserGesture?: () => void;

  constructor(canvas: HTMLCanvasElement, bus: EventBus) {
    this.canvas = canvas;
    this.bus = bus;

    this.onKeyDownBound = this.handleKeyDown.bind(this);
    this.onKeyUpBound = this.handleKeyUp.bind(this);
    this.onMouseMoveBound = this.handleMouseMove.bind(this);
    this.onMouseDownBound = this.handleMouseDown.bind(this);
    this.onMouseUpBound = this.handleMouseUp.bind(this);
    this.onWheelBound = this.handleWheel.bind(this);
    this.onPointerLockChangeBound = this.handlePointerLockChange.bind(this);
    this.onBlurBound = this.handleBlur.bind(this);

    window.addEventListener('keydown', this.onKeyDownBound);
    window.addEventListener('keyup', this.onKeyUpBound);
    window.addEventListener('mousemove', this.onMouseMoveBound);
    this.canvas.addEventListener('mousedown', this.onMouseDownBound);
    window.addEventListener('mouseup', this.onMouseUpBound);
    this.canvas.addEventListener('wheel', this.onWheelBound, { passive: false });
    document.addEventListener('pointerlockchange', this.onPointerLockChangeBound);
    window.addEventListener('blur', this.onBlurBound);
  }

  public setShortcuts(handlers: {
    onTogglePause: () => void;
    onToggleJournal: () => void;
    onToggleAtlas?: () => void;
    onToggleCameraMode: () => void;
    onToggleHeroCloseup: () => void;
    onToggleControls: () => void;
    onUserGesture: () => void;
  }): void {
    this.onTogglePause = handlers.onTogglePause;
    this.onToggleJournal = handlers.onToggleJournal;
    this.onToggleAtlas = handlers.onToggleAtlas;
    this.onToggleCameraMode = handlers.onToggleCameraMode;
    this.onToggleHeroCloseup = handlers.onToggleHeroCloseup;
    this.onToggleControls = handlers.onToggleControls;
    this.onUserGesture = handlers.onUserGesture;
  }

  public setGameplayEnabled(enabled: boolean): void {
    this.gameplayEnabled = enabled;
    if (!enabled) {
      this.keys.clear();
      this.jumpQueued = false;
      this.interactQueued = false;
      this.lookDeltaX = 0;
      this.lookDeltaY = 0;
      this.isDragging = false;
      this.exitPointerLock();
    }
  }

  public requestPointerLock(): void {
    if (!this.gameplayEnabled) return;
    if (document.pointerLockElement === this.canvas) return;
    try {
      const result = this.canvas.requestPointerLock?.() as unknown as Promise<void> | undefined;
      if (result && typeof result.catch === 'function') {
        result.catch(() => {
          // Pointer lock declined or unsupported in sandboxed embed — drag-look fallback stays active
        });
      }
    } catch {
      // Fallback drag-to-look handles camera orbit cleanly
    }
  }

  public exitPointerLock(): void {
    if (document.pointerLockElement === this.canvas) {
      try {
        document.exitPointerLock?.();
      } catch {
        // Ignore browser exit errors
      }
    }
  }

  public getPointerLocked(): boolean {
    return this.isPointerLocked;
  }

  public consumeLookDelta(): { dx: number; dy: number } {
    const dx = this.lookDeltaX;
    const dy = this.lookDeltaY;
    this.lookDeltaX = 0;
    this.lookDeltaY = 0;
    return { dx, dy };
  }

  public consumeZoomDelta(): number {
    const z = this.zoomDelta;
    this.zoomDelta = 0;
    return z;
  }

  public consumeInteractPressed(): boolean {
    const pressed = this.interactQueued;
    this.interactQueued = false;
    return pressed;
  }

  public readMovement(): MovementInput {
    const jumpPressed = this.jumpQueued;
    this.jumpQueued = false;

    if (!this.gameplayEnabled) {
      return { forward: 0, right: 0, sprint: false, jumpPressed: false };
    }

    const forward =
      (this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0) -
      (this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0);
    const right =
      (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0) -
      (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0);
    const sprint = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');

    return { forward, right, sprint, jumpPressed };
  }

  private handleKeyDown(e: KeyboardEvent): void {
    // Ignore typing inside form inputs if any
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

    this.onUserGesture?.();

    if (e.code === 'Escape') {
      e.preventDefault();
      this.onTogglePause?.();
      return;
    }

    if (e.code === 'KeyJ' && !e.repeat) {
      e.preventDefault();
      this.onToggleJournal?.();
      return;
    }

    if (e.code === 'KeyM' && !e.repeat) {
      e.preventDefault();
      this.onToggleAtlas?.();
      return;
    }

    if (!this.gameplayEnabled) return;

    if (e.code === 'KeyV' && !e.repeat) {
      this.onToggleCameraMode?.();
      return;
    }

    if (e.code === 'KeyC' && !e.repeat) {
      this.onToggleHeroCloseup?.();
      return;
    }

    if (e.code === 'KeyH' && !e.repeat) {
      this.onToggleControls?.();
      return;
    }

    if (e.code === 'Space' && !e.repeat) {
      e.preventDefault();
      this.jumpQueued = true;
    }

    if (e.code === 'KeyE' && !e.repeat) {
      this.interactQueued = true;
    }

    this.keys.add(e.code);
  }

  private handleKeyUp(e: KeyboardEvent): void {
    this.keys.delete(e.code);
  }

  private handleMouseDown(e: MouseEvent): void {
    if (!this.gameplayEnabled) return;
    this.onUserGesture?.();

    if (e.button === 0 || e.button === 2) {
      this.isDragging = true;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
      if (e.button === 0 && !this.isPointerLocked) {
        this.requestPointerLock();
      }
    }
  }

  private handleMouseUp(): void {
    this.isDragging = false;
  }

  private handleMouseMove(e: MouseEvent): void {
    if (!this.gameplayEnabled) return;

    if (this.isPointerLocked) {
      // Clamp extreme jump spikes some browsers emit on initial lock
      const mx = Math.max(-120, Math.min(120, e.movementX));
      const my = Math.max(-120, Math.min(120, e.movementY));
      this.lookDeltaX += mx;
      this.lookDeltaY += my;
      return;
    }

    if (this.isDragging) {
      const dx = e.clientX - this.lastPointerX;
      const dy = e.clientY - this.lastPointerY;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
      this.lookDeltaX += dx * 1.25;
      this.lookDeltaY += dy * 1.25;
    }
  }

  private handleWheel(e: WheelEvent): void {
    if (!this.gameplayEnabled) return;
    e.preventDefault();
    this.zoomDelta += Math.sign(e.deltaY) * 0.45;
  }

  private handlePointerLockChange(): void {
    this.isPointerLocked = document.pointerLockElement === this.canvas;
    this.bus.emit('pointerlock:changed', { locked: this.isPointerLocked });
  }

  private handleBlur(): void {
    this.keys.clear();
    this.isDragging = false;
  }

  public dispose(): void {
    window.removeEventListener('keydown', this.onKeyDownBound);
    window.removeEventListener('keyup', this.onKeyUpBound);
    window.removeEventListener('mousemove', this.onMouseMoveBound);
    this.canvas.removeEventListener('mousedown', this.onMouseDownBound);
    window.removeEventListener('mouseup', this.onMouseUpBound);
    this.canvas.removeEventListener('wheel', this.onWheelBound);
    document.removeEventListener('pointerlockchange', this.onPointerLockChangeBound);
    window.removeEventListener('blur', this.onBlurBound);
  }
}
