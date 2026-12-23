import * as THREE from 'three';

export interface ResourceErrorRecord {
  key: string;
  message: string;
  timestamp: number;
}

/**
 * Centralized asset & procedural resource cache with graceful error recovery,
 * anisotropy quality scaling, and leak-free WebGL GPU memory cleanup.
 */
export class ResourceManager {
  private readonly textures = new Map<string, THREE.Texture>();
  private readonly materials = new Map<string, THREE.Material>();
  private readonly geometries = new Map<string, THREE.BufferGeometry>();
  private readonly errors: ResourceErrorRecord[] = [];
  private readonly textureLoader = new THREE.TextureLoader();

  public registerTexture<T extends THREE.Texture>(key: string, texture: T): T {
    const prev = this.textures.get(key);
    if (prev && prev !== texture) {
      prev.dispose();
    }
    this.textures.set(key, texture);
    return texture;
  }

  public getTexture(key: string): THREE.Texture | undefined {
    return this.textures.get(key);
  }

  public registerMaterial<T extends THREE.Material>(key: string, material: T): T {
    const prev = this.materials.get(key);
    if (prev && prev !== material) {
      prev.dispose();
    }
    this.materials.set(key, material);
    return material;
  }

  public getMaterial(key: string): THREE.Material | undefined {
    return this.materials.get(key);
  }

  public registerGeometry<T extends THREE.BufferGeometry>(key: string, geometry: T): T {
    const prev = this.geometries.get(key);
    if (prev && prev !== geometry) {
      prev.dispose();
    }
    this.geometries.set(key, geometry);
    return geometry;
  }

  /** Dynamically updates anisotropic texture filtering on all cached textures for quality tiers */
  public applyAnisotropy(anisotropy: number, rendererMaxAnisotropy: number): void {
    const clamped = Math.max(1, Math.min(anisotropy, rendererMaxAnisotropy));
    for (const tex of this.textures.values()) {
      if (tex.anisotropy !== clamped) {
        tex.anisotropy = clamped;
        tex.needsUpdate = true;
      }
    }
  }

  /**
   * Safe external texture loader for future custom models/assets.
   * Never crashes the scene if a file is missing; falls back to procedural texture.
   */
  public async loadTextureSafe(
    key: string,
    url: string,
    fallbackFactory: () => THREE.Texture
  ): Promise<THREE.Texture> {
    const cached = this.textures.get(key);
    if (cached) return cached;

    try {
      const loaded = await this.textureLoader.loadAsync(url);
      loaded.colorSpace = THREE.SRGBColorSpace;
      this.textures.set(key, loaded);
      return loaded;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.recordError(key, `Failed to load texture "${url}": ${message}`);
      const fallback = fallbackFactory();
      this.textures.set(key, fallback);
      return fallback;
    }
  }

  /**
   * Recursively disposes geometries, materials, and uncached textures owned by an Object3D subtree.
   * Preserves textures/materials registered in ResourceManager (which are disposed in disposeAll()).
   */
  public disposeObject3D(root: THREE.Object3D): void {
    const managedTextures = new Set<THREE.Texture>(this.textures.values());
    const managedMaterials = new Set<THREE.Material>(this.materials.values());
    const managedGeometries = new Set<THREE.BufferGeometry>(this.geometries.values());

    const disposedGeos = new Set<THREE.BufferGeometry>();
    const disposedMats = new Set<THREE.Material>();
    const disposedTexs = new Set<THREE.Texture>();

    const disposeMatTextures = (mat: THREE.Material) => {
      const record = mat as unknown as Record<string, unknown>;
      for (const value of Object.values(record)) {
        if (value instanceof THREE.Texture && !managedTextures.has(value) && !disposedTexs.has(value)) {
          disposedTexs.add(value);
          value.dispose();
        }
      }
    };

    root.traverse((node) => {
      if (node instanceof THREE.Mesh || node instanceof THREE.Points || node instanceof THREE.Line) {
        const geo = node.geometry as THREE.BufferGeometry | undefined;
        if (geo && !managedGeometries.has(geo) && !disposedGeos.has(geo)) {
          disposedGeos.add(geo);
          geo.dispose();
        }

        const mats = Array.isArray(node.material) ? node.material : [node.material];
        for (const mat of mats) {
          if (mat && !managedMaterials.has(mat) && !disposedMats.has(mat)) {
            disposedMats.add(mat);
            disposeMatTextures(mat);
            mat.dispose();
          }
        }
      }
    });
  }

  public recordError(key: string, message: string): void {
    console.warn(`[ResourceManager] ${key}: ${message}`);
    this.errors.push({ key, message, timestamp: Date.now() });
  }

  public getErrors(): readonly ResourceErrorRecord[] {
    return this.errors;
  }

  public disposeAll(): void {
    for (const tex of this.textures.values()) tex.dispose();
    for (const mat of this.materials.values()) mat.dispose();
    for (const geo of this.geometries.values()) geo.dispose();
    this.textures.clear();
    this.materials.clear();
    this.geometries.clear();
  }
}
