import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import type { GraphicsQualityProfile } from '../core/types';

/**
 * Modular WebGL graphics & post-processing pipeline (Task 2 — Graphics System).
 * Uses direct rendering on LOW/MEDIUM/HIGH for crisp default performance, and
 * activates EffectComposer + restrained UnrealBloomPass + OutputPass on ULTRA.
 */
export class GraphicsPipeline {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;

  private composer: EffectComposer | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private postProcessingEnabled = false;
  private width = 1;
  private height = 1;
  private disposed = false;

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    initialProfile: GraphicsQualityProfile
  ) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.width = Math.max(1, window.innerWidth);
    this.height = Math.max(1, window.innerHeight);

    this.applyProfile(initialProfile);
  }

  public applyProfile(profile: GraphicsQualityProfile): void {
    if (this.disposed) return;

    const dpr = Math.min(window.devicePixelRatio || 1, profile.maxDpr);
    this.renderer.setPixelRatio(dpr);
    this.renderer.shadowMap.enabled = profile.shadowsEnabled;
    this.renderer.setSize(this.width, this.height, false);

    this.postProcessingEnabled = profile.postProcessing;

    if (profile.postProcessing) {
      if (!this.composer) {
        this.createComposer(profile);
      } else if (this.bloomPass) {
        this.bloomPass.strength = profile.bloomStrength;
        this.bloomPass.radius = profile.bloomRadius;
        this.bloomPass.threshold = profile.bloomThreshold;
      }
      this.composer?.setPixelRatio(dpr);
      this.composer?.setSize(this.width, this.height);
    } else if (this.composer) {
      // Free composer render targets immediately when stepping down from ULTRA
      this.disposeComposer();
    }
  }

  public resize(width: number, height: number): void {
    if (this.disposed) return;
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.renderer.setSize(this.width, this.height, false);
    if (this.composer) {
      this.composer.setSize(this.width, this.height);
    }
  }

  public render(): void {
    if (this.disposed) return;
    if (this.postProcessingEnabled && this.composer) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }

  public isPostProcessingActive(): boolean {
    return this.postProcessingEnabled && this.composer !== null;
  }

  private createComposer(profile: GraphicsQualityProfile): void {
    const composer = new EffectComposer(this.renderer);
    const renderPass = new RenderPass(this.scene, this.camera);
    const bloomPass = new UnrealBloomPass(
      new THREE.Vector2(this.width, this.height),
      profile.bloomStrength,
      profile.bloomRadius,
      profile.bloomThreshold
    );
    const outputPass = new OutputPass();

    composer.addPass(renderPass);
    composer.addPass(bloomPass);
    composer.addPass(outputPass);

    this.composer = composer;
    this.bloomPass = bloomPass;
  }

  private disposeComposer(): void {
    if (!this.composer) return;
    this.bloomPass?.dispose();
    this.composer.dispose();
    this.composer = null;
    this.bloomPass = null;
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.disposeComposer();
  }
}
