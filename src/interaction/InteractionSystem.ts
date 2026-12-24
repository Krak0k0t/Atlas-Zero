import * as THREE from 'three';
import type { EventBus } from '../core/EventBus';
import type { InteractableObject } from '../core/types';

export class InteractionSystem {
  private readonly bus: EventBus;
  private readonly interactables: InteractableObject[] = [];
  private activeTarget: InteractableObject | null = null;

  private readonly tmpTargetPos = new THREE.Vector3();
  private readonly tmpToTarget = new THREE.Vector3();
  private readonly tmpCamDir = new THREE.Vector3();

  constructor(bus: EventBus) {
    this.bus = bus;
  }

  public register(item: InteractableObject): void {
    this.interactables.push(item);
  }

  public getActiveTarget(): InteractableObject | null {
    return this.activeTarget;
  }

  public getRegisteredIds(): string[] {
    return this.interactables.map((i) => i.id);
  }

  public triggerById(id: string): boolean {
    const found = this.interactables.find((i) => i.id === id);
    if (!found) return false;
    found.onInteract();
    return true;
  }

  public update(playerWorldPos: THREE.Vector3, camera: THREE.Camera): void {
    camera.getWorldDirection(this.tmpCamDir);

    let best: InteractableObject | null = null;
    let bestScore = Infinity;

    for (const item of this.interactables) {
      if (item.isAvailable && !item.isAvailable()) continue;
      item.getWorldPosition(this.tmpTargetPos);
      const dist = playerWorldPos.distanceTo(this.tmpTargetPos);
      if (dist > item.radius) continue;

      this.tmpToTarget.copy(this.tmpTargetPos).sub(camera.position).normalize();
      const alignment = this.tmpCamDir.dot(this.tmpToTarget);
      if (alignment < 0.25 && dist > 1.8) continue;

      // Favor closer & better-aligned objects
      const score = dist - alignment * 1.1;
      if (score < bestScore) {
        bestScore = score;
        best = item;
      }
    }

    if (best !== this.activeTarget) {
      this.activeTarget?.setHighlighted?.(false);
      this.activeTarget = best;
      this.activeTarget?.setHighlighted?.(true);
      this.bus.emit('interaction:focus', { target: this.activeTarget });
    }
  }

  public triggerActive(): boolean {
    if (!this.activeTarget) return false;
    this.activeTarget.onInteract();
    return true;
  }

  public clearFocus(): void {
    if (!this.activeTarget) return;
    this.activeTarget.setHighlighted?.(false);
    this.activeTarget = null;
    this.bus.emit('interaction:focus', { target: null });
  }
}
