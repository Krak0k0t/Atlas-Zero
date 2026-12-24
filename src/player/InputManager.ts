import type { EventBus } from '../core/EventBus';
import type { ControlScheme } from '../core/types';

export interface MovementInput {
  forward: number;        // -1..+1 (W/S or LMB+RMB autorun in WoW mode)
  right: number;          // -1..+1 (D/A)
  sprint: boolean;
  jumpPressed: boolean;
  controlScheme: ControlScheme;
  leftMouseDown: boolean;
  rightMouseDown: boolean;
  autoRunForward: boolean;
}

export interface ExternalKeyInput {
  w?: boolean;
  a?: boolean;
  s?: boolean;
  d?: boolean;
  shift?: boolean;
  space?: boolean;
}

/**
 * Unified Keyboard & Mouse Input Manager supporting both:
 * - 'wow_mouse': World of Warcraft mouse + keyboard scheme (Mouse 3.txt):
 *   LMB drag = free camera orbit; RMB drag = camera orbit + character facing;
 *   LMB+RMB = auto-run forward steering with mouse; A/D = turn (or strafe when RMB held / target locked).
 * - 'classic': Legacy PointerLock + camera-relative WASD mode.
 *
 * Console check to verify canvas receives pointer events unobstructed:
 *   const c = document.getElementById('game-canvas');
 *   c.addEventListener('pointerdown', e => console.log('PD', e.button));
 *   c.addEventListener('pointermove', e => { if (e.buttons) console.log('PM', e.buttons, e.clientX, e.clientY); });
 */
export class InputManager {
  private readonly canvas: HTMLCanvasElement;
  private readonly bus: EventBus;
  private readonly keys = new Set<string>();

  private controlScheme: ControlScheme;
  private controlsActive = true;
  private isPointerLocked = false;

  // Mouse button flags stored directly on the instance (never stale closures)
  private isLeftMouseDown = false;
  private isRightMouseDown = false;
  private activePointerId: number | null = null;
  private lastPointerX = 0;
  private lastPointerY = 0;

  private lookDeltaX = 0;
  private lookDeltaY = 0;
  private zoomDelta = 0;
  private jumpQueued = false;
  private interactQueued = false;

  private readonly onKeyDownBound: (e: KeyboardEvent) => void;
  private readonly onKeyUpBound: (e: KeyboardEvent) => void;
  private readonly onPointerDownBound: (e: PointerEvent) => void;
  private readonly onPointerMoveBound: (e: PointerEvent) => void;
  private readonly onPointerUpBound: (e: PointerEvent) => void;
  private readonly onPointerCancelBound: (e: PointerEvent) => void;
  private readonly onContextMenuBound: (e: MouseEvent) => void;
  private readonly onWheelBound: (e: WheelEvent) => void;
  private readonly onPointerLockChangeBound: () => void;
  private readonly onBlurBound: () => void;

  private onTogglePause?: () => void;
  private onToggleJournal?: () => void;
  private onToggleAtlas?: () => void;
  private onToggleCameraMode?: () => void;
  private onToggleHeroCloseup?: () => void;
  private onToggleControls?: () => void;
  private onDialogueDigit?: (index: number) => boolean;
  private onUserGesture?: () => void;

  constructor(canvas: HTMLCanvasElement, bus: EventBus, initialScheme: ControlScheme = 'wow_mouse') {
    this.canvas = canvas;
    this.bus = bus;
    this.controlScheme = initialScheme;

    this.onKeyDownBound = this.handleKeyDown.bind(this);
    this.onKeyUpBound = this.handleKeyUp.bind(this);
    this.onPointerDownBound = this.handlePointerDown.bind(this);
    this.onPointerMoveBound = this.handlePointerMove.bind(this);
    this.onPointerUpBound = this.handlePointerUp.bind(this);
    this.onPointerCancelBound = this.handlePointerCancel.bind(this);
    this.onContextMenuBound = (e: MouseEvent) => {
      e.preventDefault();
    };
    this.onWheelBound = this.handleWheel.bind(this);
    this.onPointerLockChangeBound = this.handlePointerLockChange.bind(this);
    this.onBlurBound = this.handleBlur.bind(this);

    window.addEventListener('keydown', this.onKeyDownBound);
    window.addEventListener('keyup', this.onKeyUpBound);
    this.canvas.addEventListener('pointerdown', this.onPointerDownBound);
    this.canvas.addEventListener('pointermove', this.onPointerMoveBound);
    this.canvas.addEventListener('pointerup', this.onPointerUpBound);
    this.canvas.addEventListener('pointercancel', this.onPointerCancelBound);
    this.canvas.addEventListener('contextmenu', this.onContextMenuBound);
    this.canvas.addEventListener('wheel', this.onWheelBound, { passive: false });
    document.addEventListener('pointerlockchange', this.onPointerLockChangeBound);
    window.addEventListener('blur', this.onBlurBound);
  }

  public setControlScheme(scheme: ControlScheme): void {
    if (this.controlScheme === scheme) return;
    this.controlScheme = scheme;
    if (scheme === 'wow_mouse') {
      this.exitPointerLock();
    }
    this.resetMouseButtons();
  }

  public getControlScheme(): ControlScheme {
    return this.controlScheme;
  }

  public setShortcuts(handlers: {
    onTogglePause: () => void;
    onToggleJournal: () => void;
    onToggleAtlas?: () => void;
    onToggleCameraMode: () => void;
    onToggleHeroCloseup: () => void;
    onToggleControls: () => void;
    onDialogueDigit?: (index: number) => boolean;
    onUserGesture: () => void;
  }): void {
    this.onTogglePause = handlers.onTogglePause;
    this.onToggleJournal = handlers.onToggleJournal;
    this.onToggleAtlas = handlers.onToggleAtlas;
    this.onToggleCameraMode = handlers.onToggleCameraMode;
    this.onToggleHeroCloseup = handlers.onToggleHeroCloseup;
    this.onToggleControls = handlers.onToggleControls;
    this.onDialogueDigit = handlers.onDialogueDigit;
    this.onUserGesture = handlers.onUserGesture;
  }

  public setControlsActive(active: boolean): void {
    this.controlsActive = active;
    if (!active) {
      this.keys.clear();
      this.jumpQueued = false;
      this.interactQueued = false;
      this.lookDeltaX = 0;
      this.lookDeltaY = 0;
      this.resetMouseButtons();
      this.exitPointerLock();
    }
  }

  public setGameplayEnabled(enabled: boolean): void {
    this.setControlsActive(enabled);
  }

  /** Programmatic input bridge (compatible with Mouse 3.txt setInputState contract) */
  public setInputState(state: ExternalKeyInput): void {
    const syncKey = (code: string, pressed?: boolean) => {
      if (pressed === undefined) return;
      if (pressed) this.keys.add(code);
      else this.keys.delete(code);
    };
    syncKey('KeyW', state.w);
    syncKey('KeyA', state.a);
    syncKey('KeyS', state.s);
    syncKey('KeyD', state.d);
    syncKey('ShiftLeft', state.shift);
    if (state.space) this.jumpQueued = true;
  }

  public requestPointerLock(): void {
    if (!this.controlsActive || this.controlScheme !== 'classic') return;
    if (document.pointerLockElement === this.canvas) return;
    try {
      const result = this.canvas.requestPointerLock?.() as unknown as Promise<void> | undefined;
      if (result && typeof result.catch === 'function') {
        result.catch(() => undefined);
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

  public getMouseButtons(): { left: boolean; right: boolean } {
    return { left: this.isLeftMouseDown, right: this.isRightMouseDown };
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

    if (!this.controlsActive) {
      return {
        forward: 0,
        right: 0,
        sprint: false,
        jumpPressed: false,
        controlScheme: this.controlScheme,
        leftMouseDown: false,
        rightMouseDown: false,
        autoRunForward: false,
      };
    }

    const keyForward =
      (this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0) -
      (this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0);
    const right =
      (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0) -
      (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0);
    const sprint = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');

    const autoRunForward =
      this.controlScheme === 'wow_mouse' && this.isLeftMouseDown && this.isRightMouseDown;
    const forward = autoRunForward ? 1 : keyForward;

    return {
      forward,
      right,
      sprint,
      jumpPressed,
      controlScheme: this.controlScheme,
      leftMouseDown: this.isLeftMouseDown,
      rightMouseDown: this.isRightMouseDown,
      autoRunForward,
    };
  }

  private resetMouseButtons(): void {
    if (this.activePointerId !== null) {
      try {
        if (this.canvas.hasPointerCapture?.(this.activePointerId)) {
          this.canvas.releasePointerCapture(this.activePointerId);
        }
      } catch {
        // Ignore capture release errors
      }
      this.activePointerId = null;
    }
    this.isLeftMouseDown = false;
    this.isRightMouseDown = false;
  }

  private handleKeyDown(e: KeyboardEvent): void {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

    this.onUserGesture?.();

    if (e.code === 'Escape') {
      e.preventDefault();
      this.onTogglePause?.();
      return;
    }

    // Allow selecting dialogue replies 1..4 while dialogue modal is open
    if (!e.repeat && this.onDialogueDigit) {
      if (e.code === 'Digit1' || e.code === 'Digit2' || e.code === 'Digit3' || e.code === 'Digit4') {
        const idx = Number(e.code.slice(5)) - 1;
        if (this.onDialogueDigit(idx)) {
          e.preventDefault();
          return;
        }
      }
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

    if (!this.controlsActive) return;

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

  private handlePointerDown(e: PointerEvent): void {
    if (!this.controlsActive) return;
    this.onUserGesture?.();

    if (e.button === 0) this.isLeftMouseDown = true;
    if (e.button === 2) this.isRightMouseDown = true;

    if (e.button === 0 || e.button === 2) {
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
      this.activePointerId = e.pointerId;
      try {
        this.canvas.setPointerCapture?.(e.pointerId);
      } catch {
        // Synthetic or non-capturable pointer event
      }
      if (this.controlScheme === 'classic' && e.button === 0 && !this.isPointerLocked) {
        this.requestPointerLock();
      }
    }
  }

  private handlePointerMove(e: PointerEvent): void {
    if (!this.controlsActive) return;

    if (this.controlScheme === 'classic' && this.isPointerLocked) {
      const mx = Math.max(-120, Math.min(120, e.movementX));
      const my = Math.max(-120, Math.min(120, e.movementY));
      this.lookDeltaX += mx;
      this.lookDeltaY += my;
      return;
    }

    if (this.isLeftMouseDown || this.isRightMouseDown) {
      const dx = Math.max(-120, Math.min(120, e.clientX - this.lastPointerX));
      const dy = Math.max(-120, Math.min(120, e.clientY - this.lastPointerY));
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
      this.lookDeltaX += dx * 1.25;
      this.lookDeltaY += dy * 1.25;
    }
  }

  private handlePointerUp(e: PointerEvent): void {
    if (e.button === 0) this.isLeftMouseDown = false;
    if (e.button === 2) this.isRightMouseDown = false;
    // Sync against bitmask if both were pressed and released cleanly
    if (e.buttons === 0) {
      this.isLeftMouseDown = false;
      this.isRightMouseDown = false;
    }
    if (!this.isLeftMouseDown && !this.isRightMouseDown) {
      try {
        if (this.canvas.hasPointerCapture?.(e.pointerId)) {
          this.canvas.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore release errors
      }
      if (this.activePointerId === e.pointerId) {
        this.activePointerId = null;
      }
    }
  }

  private handlePointerCancel(e: PointerEvent): void {
    this.handlePointerUp(e);
    this.resetMouseButtons();
  }

  private handleWheel(e: WheelEvent): void {
    if (!this.controlsActive) return;
    e.preventDefault();
    this.zoomDelta += Math.sign(e.deltaY) * 0.45;
  }

  private handlePointerLockChange(): void {
    this.isPointerLocked = document.pointerLockElement === this.canvas;
    this.bus.emit('pointerlock:changed', { locked: this.isPointerLocked });
  }

  private handleBlur(): void {
    this.keys.clear();
    this.resetMouseButtons();
  }

  public dispose(): void {
    this.resetMouseButtons();
    window.removeEventListener('keydown', this.onKeyDownBound);
    window.removeEventListener('keyup', this.onKeyUpBound);
    this.canvas.removeEventListener('pointerdown', this.onPointerDownBound);
    this.canvas.removeEventListener('pointermove', this.onPointerMoveBound);
    this.canvas.removeEventListener('pointerup', this.onPointerUpBound);
    this.canvas.removeEventListener('pointercancel', this.onPointerCancelBound);
    this.canvas.removeEventListener('contextmenu', this.onContextMenuBound);
    this.canvas.removeEventListener('wheel', this.onWheelBound);
    document.removeEventListener('pointerlockchange', this.onPointerLockChangeBound);
    window.removeEventListener('blur', this.onBlurBound);
  }
}
