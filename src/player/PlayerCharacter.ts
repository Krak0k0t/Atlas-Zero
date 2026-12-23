import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { ResourceManager } from '../core/ResourceManager';
import { buildRealisticHumanHero, type HumanRigJoints } from './HeroAnatomyBuilder';
import {
  buildHeroTextures,
  createMaturedHeadTexture,
  type HeroTexturePack,
} from './HeroTextures';

export type CharacterAnimState = 'idle' | 'walk' | 'run' | 'jump';

export interface CharacterMotionContext {
  state: CharacterAnimState;
  speedNorm: number;      // 0..1 relative to walk speed (>1 when sprinting)
  turnRateRad: number;    // rad/s yaw angular velocity for natural banking
  justLanded: boolean;    // triggers elastic landing absorption
  gazeTargetWorld: THREE.Vector3 | null;
}

/**
 * Swappable character model abstraction (Task 2 expansion contract).
 * Supports both rigged GLB human characters with mocap animations + ARKit facial morphs
 * and a procedural fallback if model loading fails.
 */
export interface HeroAnimationTelemetry {
  modelType: 'gltf_human' | 'procedural_fallback';
  state: CharacterAnimState;
  activeClipName: string;
  clipTime: number;
  isRunning: boolean;
  morphs: Record<string, number>;
  boneAngles: {
    leftUpLegX: number;
    rightUpLegX: number;
    leftKneeX: number;
    rightKneeX: number;
    leftArmX: number;
    rightArmX: number;
    neckPitchDeg: number;
    headPitchDeg: number;
    spine1PitchDeg: number;
    spine2PitchDeg: number;
    hipsY: number;
  };
}

export interface ICharacterModel {
  readonly root: THREE.Group;
  setVisible(visible: boolean): void;
  getFaceWorldPosition(target: THREE.Vector3): THREE.Vector3;
  updateAnimation(ctx: CharacterMotionContext, elapsed: number, dt: number): void;
  triggerBlink?: () => void;
  getTelemetry?: () => HeroAnimationTelemetry;
  dispose(): void;
}

interface MorphMeshEntry {
  mesh: THREE.Mesh;
  dict: Record<string, number>;
  influences: number[];
}

/**
 * Production rigged human protagonist powered by a local high-poly photogrammetric GLB
 * (68-bone human skeleton + 1K normal/skin textures + 66 ARKit facial blendshapes)
 * driven by real motion-captured human Idle / Walk / Run / Jump animations and
 * layered living facial micro-animation (blinking, eye saccades, gaze, subtle expression).
 */
export class GltfHumanHero implements ICharacterModel {
  public readonly root: THREE.Group;

  private readonly innerGroup: THREE.Group;
  private readonly mixer: THREE.AnimationMixer;
  private readonly actions = new Map<CharacterAnimState, THREE.AnimationAction>();
  private readonly morphMeshes: MorphMeshEntry[] = [];
  private readonly headBone: THREE.Object3D | null;
  private readonly neckBone: THREE.Object3D | null;
  private readonly spine1Bone: THREE.Object3D | null;
  private readonly spine2Bone: THREE.Object3D | null;
  private readonly trackedBones: {
    hips: THREE.Object3D | null;
    leftUpLeg: THREE.Object3D | null;
    rightUpLeg: THREE.Object3D | null;
    leftLeg: THREE.Object3D | null;
    rightLeg: THREE.Object3D | null;
    leftArm: THREE.Object3D | null;
    rightArm: THREE.Object3D | null;
  };
  private readonly faceAnchor: THREE.Object3D;
  private readonly extraTextures: HeroTexturePack;
  private maturedHeadTex: THREE.CanvasTexture | null = null;

  private currentState: CharacterAnimState | null = null;
  private disposed = false;

  // Living facial expression & ocular state
  private blinkTimer = 2.2;
  private blinkProgress = -1;
  private saccadeTimer = 1.4;
  private targetLookX = 0; // -1 left .. +1 right
  private targetLookY = 0; // -1 down .. +1 up
  private currentLookX = 0;
  private currentLookY = 0;
  private currentHeadYaw = 0;
  private currentHeadPitch = 0;

  // Reusable scratch math objects (ZERO per-frame GC allocations)
  private readonly tmpLocalTarget = new THREE.Vector3();
  private readonly tmpFaceLocal = new THREE.Vector3();
  private readonly tmpAdditiveQuat = new THREE.Quaternion();
  private readonly tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ');

  private constructor(
    avatarScene: THREE.Group,
    clips: Partial<Record<CharacterAnimState, THREE.AnimationClip>>,
    rpmRefQuats: Map<string, THREE.Quaternion>
  ) {
    this.root = new THREE.Group();
    this.root.name = 'HumanProtagonistRoot';
    this.extraTextures = buildHeroTextures();

    // glTF humanoids face +Z; rotate inner wrapper by PI so hero faces -Z (bow of Meridian)
    this.innerGroup = new THREE.Group();
    this.innerGroup.rotation.y = Math.PI;
    this.innerGroup.add(avatarScene);
    this.root.add(this.innerGroup);

    // Measure loaded rest-pose bounding box to seat feet accurately at Y = 0 and scale to ~1.80m
    avatarScene.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(avatarScene);
    const rawHeight = Math.max(0.5, box.max.y - box.min.y);
    const scale = 1.80 / rawHeight;
    this.innerGroup.scale.setScalar(scale);
    this.innerGroup.position.y = -box.min.y * scale;

    // Capture exact AvatarSDK upright rest-pose quaternions BEFORE AnimationMixer overrides them!
    // ReadyPlayerMe mocap clips carry a +25 deg forward Neck bind offset & +18 deg Spine slouch
    // that causes a hunched-neck goofball posture if applied raw; delta-retargeting fixes it completely.
    const upperBodyBones = [
      'Spine',
      'Spine1',
      'Spine2',
      'Neck',
      'Head',
      'LeftShoulder',
      'RightShoulder',
    ];
    const avatarRestQuats = new Map<string, THREE.Quaternion>();
    for (const bName of upperBodyBones) {
      const node = avatarScene.getObjectByName(bName);
      if (node) {
        const q = node.quaternion.clone();
        // Level the rest Head & Spine2 into proud, open-chested noble stature
        if (bName === 'Head') {
          q.setFromEuler(new THREE.Euler(THREE.MathUtils.degToRad(-2.5), 0, 0, 'YXZ'));
        } else if (bName === 'Neck') {
          q.setFromEuler(new THREE.Euler(THREE.MathUtils.degToRad(-1.5), 0, 0, 'YXZ'));
        } else if (bName === 'Spine2') {
          q.setFromEuler(new THREE.Euler(THREE.MathUtils.degToRad(-2.5), 0, 0, 'YXZ'));
        }
        avatarRestQuats.set(bName, q);
      }
    }

    // Enhance realistic PBR shading on eyes, skin, lashes, mature hair/beard, and maritime frock attire
    const headBone = avatarScene.getObjectByName('Head') ?? null;
    const neckBone = avatarScene.getObjectByName('Neck') ?? null;
    const hipsNode = avatarScene.getObjectByName('Hips');
    const spine1Node = avatarScene.getObjectByName('Spine1') ?? null;
    const spine2Node = avatarScene.getObjectByName('Spine2') ?? null;
    const hipsRestY = hipsNode ? hipsNode.position.y : 0.9336;
    const hipsRestZ = hipsNode ? hipsNode.position.z : 0;

    avatarScene.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
        // Critical for close-up portrait camera so animated skinned meshes never cull prematurely
        obj.frustumCulled = false;

        const meshName = obj.name.toLowerCase();
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (let mi = 0; mi < mats.length; mi++) {
          const mat = mats[mi];
          if (mat instanceof THREE.MeshStandardMaterial) {
            if (meshName.includes('eyeball') || meshName.includes('eye_mesh')) {
              // Upgrade living eyeballs to clearcoat physical cornea for realistic wet sunlight catchlights
              const cornea = new THREE.MeshPhysicalMaterial({
                map: mat.map,
                normalMap: mat.normalMap,
                color: mat.color,
                roughness: 0.08,
                metalness: 0.0,
                clearcoat: 1.0,
                clearcoatRoughness: 0.03,
                envMapIntensity: 1.85,
              });
              mat.dispose();
              if (Array.isArray(obj.material)) obj.material[mi] = cornea;
              else obj.material = cornea;
            } else if (meshName.includes('head')) {
              // Mature the photogrammetric 1K head map: dark espresso hair/beard, silver temples, weathered skin
              const matured = createMaturedHeadTexture(mat.map);
              if (matured) {
                mat.map?.dispose();
                mat.map = matured;
                this.maturedHeadTex = matured;
              }
              mat.color.set('#d6beac');
              mat.roughness = 0.68;
              mat.metalness = 0.0;
              mat.envMapIntensity = 0.4;
              mat.needsUpdate = true;
            } else if (meshName.includes('body')) {
              mat.color.set('#ceb39f');
              mat.roughness = 0.68;
              mat.metalness = 0.0;
              mat.envMapIntensity = 0.4;
            } else if (meshName.includes('eyelash')) {
              mat.depthWrite = false;
              mat.alphaTest = 0.08;
            } else if (meshName.includes('outfit_top')) {
              // Rich dark maritime officer's navy wool melton coat torso preserving real GLB cloth folds
              mat.map?.dispose();
              mat.map = this.extraTextures.coatMap;
              mat.color.set('#849cb8');
              mat.roughness = 0.86;
              mat.metalness = 0.04;
              mat.envMapIntensity = 0.52;
              mat.needsUpdate = true;
            } else if (meshName.includes('outfit_bottom')) {
              // Dark weathered charcoal-slate expedition breeches preserving real cloth folds
              mat.color.set('#585148');
              mat.roughness = 0.88;
              mat.metalness = 0.02;
              mat.envMapIntensity = 0.46;
              mat.needsUpdate = true;
            } else if (meshName.includes('outfit_shoes')) {
              // Dark weathered saddle-leather seafarer boots
              mat.map?.dispose();
              mat.map = this.extraTextures.leatherMap;
              mat.color.set('#8e6446');
              mat.roughness = 0.6;
              mat.metalness = 0.06;
              mat.needsUpdate = true;
            }
          }
        }

        if (obj.morphTargetDictionary && obj.morphTargetInfluences) {
          this.morphMeshes.push({
            mesh: obj,
            dict: obj.morphTargetDictionary,
            influences: obj.morphTargetInfluences,
          });
        }
      }
    });

    // Build tailored seasoned maritime scholar-expedition outerwear mounted to skeleton bones:
    // high structured wool collar, linen cravat (covers bare V-neck), leather shoulder mantle, baldric & belt
    const coatWoolMat = new THREE.MeshStandardMaterial({
      map: this.extraTextures.coatMap,
      bumpMap: this.extraTextures.coatBump,
      bumpScale: 0.008,
      color: '#6b829d',
      roughness: 0.86,
      metalness: 0.04,
    });
    const cravatLinenMat = new THREE.MeshStandardMaterial({
      color: '#d4c8b2',
      roughness: 0.88,
      metalness: 0.0,
    });
    const leatherAccessoryMat = new THREE.MeshStandardMaterial({
      map: this.extraTextures.leatherMap,
      bumpMap: this.extraTextures.leatherBump,
      bumpScale: 0.006,
      color: '#4a2f1d',
      roughness: 0.64,
      metalness: 0.08,
    });
    const brassAccessoryMat = new THREE.MeshStandardMaterial({
      color: '#cfa95c',
      roughness: 0.3,
      metalness: 0.86,
    });

    if (hipsNode) {
      // Fitted weathered leather expedition belt, antique brass buckle & hip cartographer's pouch
      const beltGroup = new THREE.Group();
      beltGroup.position.set(0, 0.035, 0.008);
      const beltBand = new THREE.Mesh(new THREE.CylinderGeometry(0.166, 0.17, 0.056, 22), leatherAccessoryMat);
      beltBand.scale.set(1.13, 1, 0.79);
      beltBand.castShadow = true;
      const buckle = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.062, 0.018), brassAccessoryMat);
      buckle.position.set(0, 0, 0.136);
      const pouch = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.135, 0.12), leatherAccessoryMat);
      pouch.position.set(-0.188, -0.045, 0.01);
      pouch.rotation.z = 0.12;
      pouch.castShadow = true;
      const pouchClasp = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.026, 0.02), brassAccessoryMat);
      pouchClasp.position.set(-0.228, -0.03, 0.01);
      beltGroup.add(beltBand, buckle, pouch, pouchClasp);
      hipsNode.add(beltGroup);
    }

    if (spine2Node) {
      // 1. Sleek cream-linen undershirt & expedition neckcloth tucked flush inside the V-neck opening
      const cravatGroup = new THREE.Group();
      cravatGroup.position.set(0, 0.132, 0.015);
      const chestShirt = new THREE.Mesh(new THREE.CylinderGeometry(0.072, 0.095, 0.115, 18), cravatLinenMat);
      chestShirt.scale.set(1.06, 1, 0.72);
      const brassPin = new THREE.Mesh(new THREE.SphereGeometry(0.009, 10, 8), brassAccessoryMat);
      brassPin.position.set(0, 0.025, 0.068);
      cravatGroup.add(chestShirt, brassPin);
      spine2Node.add(cravatGroup);

      // 2. Fitted low maritime navigator's stand-up wool collar hugging the base of the neck cleanly
      const collarMat = coatWoolMat.clone();
      collarMat.side = THREE.DoubleSide;
      const collar = new THREE.Mesh(
        new THREE.CylinderGeometry(0.08, 0.098, 0.068, 24, 1, true, Math.PI * 0.18, Math.PI * 1.64),
        collarMat
      );
      collar.position.set(0, 0.175, -0.008);
      collar.scale.set(1.06, 1, 0.92);
      collar.castShadow = true;
      spine2Node.add(collar);

      // 3. Brass map scroll case slung neatly across the back (sits cleanly flush against the coat back)
      const scrollCase = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.36, 10), brassAccessoryMat);
      scrollCase.position.set(0.03, 0.02, -0.15);
      scrollCase.rotation.z = -0.64;
      scrollCase.castShadow = true;
      spine2Node.add(scrollCase);
    }

    this.headBone = headBone;
    this.neckBone = neckBone;
    this.spine1Bone = spine1Node;
    this.spine2Bone = spine2Node;
    this.trackedBones = {
      hips: hipsNode ?? null,
      leftUpLeg: avatarScene.getObjectByName('LeftUpLeg') ?? null,
      rightUpLeg: avatarScene.getObjectByName('RightUpLeg') ?? null,
      leftLeg: avatarScene.getObjectByName('LeftLeg') ?? null,
      rightLeg: avatarScene.getObjectByName('RightLeg') ?? null,
      leftArm: avatarScene.getObjectByName('LeftArm') ?? null,
      rightArm: avatarScene.getObjectByName('RightArm') ?? null,
    };

    // Attach accurate face anchor directly to the Head bone so portrait camera tracks living head motion!
    this.faceAnchor = new THREE.Object3D();
    if (this.headBone) {
      this.faceAnchor.position.set(0, 0.078, 0.065);
      this.headBone.add(this.faceAnchor);
    } else {
      this.faceAnchor.position.set(0, 1.64, -0.05);
      this.root.add(this.faceAnchor);
    }

    // Bind retargeted, sanitized in-place motion-captured animations to the 68-bone skeleton
    this.mixer = new THREE.AnimationMixer(avatarScene);
    const states: CharacterAnimState[] = ['idle', 'walk', 'run', 'jump'];
    for (const st of states) {
      const clip = clips[st];
      if (!clip) continue;
      const sanitized = GltfHumanHero.sanitizeInPlaceClip(
        clip,
        st,
        hipsRestY,
        hipsRestZ,
        avatarRestQuats,
        rpmRefQuats
      );
      const action = this.mixer.clipAction(sanitized);
      if (st === 'jump') {
        action.setLoop(THREE.LoopOnce, 1);
        action.clampWhenFinished = true;
      } else {
        action.setLoop(THREE.LoopRepeat, Infinity);
      }
      this.actions.set(st, action);
    }

    // Start immediately in living mocap standing idle with upright noble posture
    const idle = this.actions.get('idle');
    if (idle) {
      idle.play();
      this.currentState = 'idle';
      this.mixer.update(0.016);
    }
  }

  /**
   * Strips XZ horizontal root-motion travel AND performs exact bind-pose delta retargeting on
   * Spine / Spine1 / Spine2 / Neck / Head / Shoulders so ReadyPlayerMe's +25° forward neck bind
   * offset and asymmetric slouched shoulders never transfer onto AvatarSDK's upright skeleton.
   */
  private static sanitizeInPlaceClip(
    clip: THREE.AnimationClip,
    state: CharacterAnimState,
    avatarHipsY: number,
    avatarHipsZ: number,
    avatarRestQuats: Map<string, THREE.Quaternion>,
    rpmRefQuats: Map<string, THREE.Quaternion>
  ): THREE.AnimationClip {
    const cloned = clip.clone();
    const filteredTracks: THREE.KeyframeTrack[] = [];

    const qIdentity = new THREE.Quaternion();
    const qKeyframe = new THREE.Quaternion();
    const qRefInv = new THREE.Quaternion();
    const qDelta = new THREE.Quaternion();
    const qDamped = new THREE.Quaternion();
    const qResult = new THREE.Quaternion();
    const qPitchFix = new THREE.Quaternion();

    // Per-bone motion damping so subtle human breathing & stride sway stay natural without neck bobbing
    const upperDamping: Record<string, number> = {
      Spine: 0.72,
      Spine1: 0.65,
      Spine2: 0.62,
      Neck: 0.28,
      Head: 0.25,
      LeftShoulder: 0.45,
      RightShoulder: 0.45,
    };

    // During sprint (M_Run_001), Hips leans forward ~20°, so gently counter-level upper spine & head
    const statePitchBiasDeg: Partial<Record<string, number>> =
      state === 'run'
        ? { Spine1: -6, Spine2: -6, Neck: -4, Head: -5 }
        : state === 'walk'
        ? { Spine1: -2, Spine2: -2, Neck: -1, Head: -1 }
        : {};

    for (const track of cloned.tracks) {
      if (track.name.endsWith('.scale')) continue;

      if (track.name === 'Hips.position' || track.name.endsWith('.Hips.position')) {
        const vals = track.values;
        let sumY = 0;
        const count = Math.floor(vals.length / 3);
        for (let i = 0; i < count; i++) {
          sumY += vals[i * 3 + 1]!;
        }
        const meanY = count > 0 ? sumY / count : avatarHipsY;
        const scaleRatio = meanY > 0.2 ? avatarHipsY / meanY : 1.0;

        for (let i = 0; i < count; i++) {
          vals[i * 3] = 0;
          vals[i * 3 + 1] = avatarHipsY + (vals[i * 3 + 1]! - meanY) * scaleRatio;
          vals[i * 3 + 2] = avatarHipsZ;
        }
        filteredTracks.push(track);
        continue;
      }

      if (track.name.endsWith('.quaternion')) {
        const boneName = track.name.replace(/\.quaternion$/, '').split('.').pop() ?? '';
        const avatarRest = avatarRestQuats.get(boneName);
        const rpmRef = rpmRefQuats.get(boneName);
        const damp = upperDamping[boneName];

        if (avatarRest && rpmRef && damp !== undefined) {
          qRefInv.copy(rpmRef).invert();
          const biasDeg = statePitchBiasDeg[boneName] ?? 0;
          qPitchFix.setFromEuler(new THREE.Euler(THREE.MathUtils.degToRad(biasDeg), 0, 0, 'YXZ'));

          const vals = track.values;
          const count = Math.floor(vals.length / 4);
          for (let i = 0; i < count; i++) {
            const o = i * 4;
            qKeyframe.set(vals[o]!, vals[o + 1]!, vals[o + 2]!, vals[o + 3]!).normalize();
            // Isolate dynamic motion delta relative to RPM neutral pose
            qDelta.copy(qRefInv).multiply(qKeyframe);
            if (qDelta.w < 0) qDelta.set(-qDelta.x, -qDelta.y, -qDelta.z, -qDelta.w);
            // Dampen upper-body motion cleanly onto AvatarSDK's proud upright rest pose
            qDamped.copy(qIdentity).slerp(qDelta, damp);
            qResult.copy(avatarRest).multiply(qPitchFix).multiply(qDamped).normalize();

            vals[o] = qResult.x;
            vals[o + 1] = qResult.y;
            vals[o + 2] = qResult.z;
            vals[o + 3] = qResult.w;
          }
        }
      }

      filteredTracks.push(track);
    }

    cloned.tracks = filteredTracks;
    return cloned;
  }

  public static async loadLocal(
    baseModelUrl: string,
    animationUrls: Record<CharacterAnimState, string>,
    resources?: ResourceManager
  ): Promise<GltfHumanHero> {
    const loader = new GLTFLoader();
    const avatarGltf = await loader.loadAsync(baseModelUrl);

    const clips: Partial<Record<CharacterAnimState, THREE.AnimationClip>> = {};
    const rpmRefQuats = new Map<string, THREE.Quaternion>();
    const refBoneNames = ['Spine', 'Spine1', 'Spine2', 'Neck', 'Head', 'LeftShoulder', 'RightShoulder'];

    const entries = Object.entries(animationUrls) as Array<[CharacterAnimState, string]>;
    await Promise.all(
      entries.map(async ([state, url]) => {
        try {
          const animGltf = await loader.loadAsync(url);
          const first = animGltf.animations[0];
          if (first) clips[state] = first;
          // Capture RPM neutral reference pose from the standing idle skeleton (exact bind offset source)
          if (state === 'idle') {
            for (const bName of refBoneNames) {
              const bNode = animGltf.scene.getObjectByName(bName);
              if (bNode) rpmRefQuats.set(bName, bNode.quaternion.clone());
            }
            // Fallback to frame 0 of idle clip if scene nodes are identity
            if (first) {
              for (const tr of first.tracks) {
                if (!tr.name.endsWith('.quaternion')) continue;
                const bName = tr.name.replace(/\.quaternion$/, '').split('.').pop() ?? '';
                if (refBoneNames.includes(bName) && tr.values.length >= 4) {
                  rpmRefQuats.set(
                    bName,
                    new THREE.Quaternion(tr.values[0]!, tr.values[1]!, tr.values[2]!, tr.values[3]!).normalize()
                  );
                }
              }
            }
          }
        } catch (err) {
          resources?.recordError(
            `hero_anim_${state}`,
            `Failed to load animation "${url}": ${err instanceof Error ? err.message : String(err)}`
          );
        }
      })
    );

    return new GltfHumanHero(avatarGltf.scene, clips, rpmRefQuats);
  }

  public setVisible(visible: boolean): void {
    this.root.visible = visible;
  }

  public getFaceWorldPosition(target: THREE.Vector3): THREE.Vector3 {
    this.root.updateMatrixWorld(true);
    return this.faceAnchor.getWorldPosition(target);
  }

  public updateAnimation(ctx: CharacterMotionContext, elapsed: number, dt: number): void {
    if (this.disposed) return;

    // 1. Crossfade smoothly between motion-captured human states
    if (ctx.state !== this.currentState) {
      const next = this.actions.get(ctx.state) ?? this.actions.get('idle');
      const prev = this.currentState ? this.actions.get(this.currentState) : undefined;
      if (next && next !== prev) {
        next.reset();
        next.enabled = true;
        next.setEffectiveWeight(1);
        next.play();
        if (prev) {
          prev.crossFadeTo(next, ctx.state === 'jump' ? 0.1 : 0.24, false);
        }
      }
      this.currentState = ctx.state;
    }

    // Match playback cadence subtly to real ground movement speed so feet never skate
    const activeAction = this.currentState ? this.actions.get(this.currentState) : undefined;
    if (activeAction) {
      if (this.currentState === 'walk') {
        activeAction.setEffectiveTimeScale(THREE.MathUtils.clamp(ctx.speedNorm * 1.05, 0.72, 1.35));
      } else if (this.currentState === 'run') {
        activeAction.setEffectiveTimeScale(THREE.MathUtils.clamp(ctx.speedNorm * 0.68, 0.85, 1.25));
      } else {
        activeAction.setEffectiveTimeScale(1.0);
      }
    }

    this.mixer.update(dt);

    // 2. Additive human head gaze tracking (eyes & head naturally notice camera / Atlas / objects!)
    this.updateLivingFaceAndGaze(ctx, elapsed, dt);
  }

  public triggerBlink(): void {
    this.blinkProgress = 0.001;
  }

  public getTelemetry(): HeroAnimationTelemetry {
    const active = this.currentState ? this.actions.get(this.currentState) : undefined;
    const readMorph = (name: string): number => {
      for (const m of this.morphMeshes) {
        const idx = m.dict[name];
        if (idx !== undefined) return Number((m.influences[idx] ?? 0).toFixed(3));
      }
      return 0;
    };
    const rotX = (b: THREE.Object3D | null) => Number((b ? b.rotation.x : 0).toFixed(3));
    return {
      modelType: 'gltf_human',
      state: this.currentState ?? 'idle',
      activeClipName: active?.getClip().name ?? 'none',
      clipTime: Number((active?.time ?? 0).toFixed(3)),
      isRunning: Boolean(active?.isRunning()),
      morphs: {
        eyeBlinkLeft: readMorph('eyeBlinkLeft'),
        eyeBlinkRight: readMorph('eyeBlinkRight'),
        eyeLookInLeft: readMorph('eyeLookInLeft'),
        eyeLookOutLeft: readMorph('eyeLookOutLeft'),
        eyeLookUpLeft: readMorph('eyeLookUpLeft'),
        eyeSquintLeft: readMorph('eyeSquintLeft'),
        browInnerUp: readMorph('browInnerUp'),
        mouthSmileLeft: readMorph('mouthSmileLeft'),
        jawOpen: readMorph('jawOpen'),
      },
      boneAngles: {
        leftUpLegX: rotX(this.trackedBones.leftUpLeg),
        rightUpLegX: rotX(this.trackedBones.rightUpLeg),
        leftKneeX: rotX(this.trackedBones.leftLeg),
        rightKneeX: rotX(this.trackedBones.rightLeg),
        leftArmX: rotX(this.trackedBones.leftArm),
        rightArmX: rotX(this.trackedBones.rightArm),
        neckPitchDeg: Number(THREE.MathUtils.radToDeg(this.neckBone?.rotation.x ?? 0).toFixed(1)),
        headPitchDeg: Number(THREE.MathUtils.radToDeg(this.headBone?.rotation.x ?? 0).toFixed(1)),
        spine1PitchDeg: Number(THREE.MathUtils.radToDeg(this.spine1Bone?.rotation.x ?? 0).toFixed(1)),
        spine2PitchDeg: Number(THREE.MathUtils.radToDeg(this.spine2Bone?.rotation.x ?? 0).toFixed(1)),
        hipsY: Number((this.trackedBones.hips?.position.y ?? 0).toFixed(3)),
      },
    };
  }

  private setMorph(name: string, value: number): void {
    const v = THREE.MathUtils.clamp(value, 0, 1);
    for (const entry of this.morphMeshes) {
      const idx = entry.dict[name];
      if (idx !== undefined) {
        entry.influences[idx] = v;
      }
    }
  }

  private updateLivingFaceAndGaze(ctx: CharacterMotionContext, elapsed: number, dt: number): void {
    // --- A. Natural irregular blinking (fast close ~70ms, softer open ~140ms) ---
    if (this.blinkProgress < 0) {
      this.blinkTimer -= dt;
      if (this.blinkTimer <= 0) {
        this.blinkProgress = 0;
        this.blinkTimer = 2.6 + ((Math.sin(elapsed * 29.3) * 0.5 + 0.5) * 3.1);
      }
    }

    let blinkAmount = 0;
    if (this.blinkProgress >= 0) {
      this.blinkProgress += dt / 0.21;
      if (this.blinkProgress >= 1) {
        this.blinkProgress = -1;
      } else {
        const raw =
          this.blinkProgress < 0.33
            ? this.blinkProgress / 0.33
            : 1 - (this.blinkProgress - 0.33) / 0.67;
        blinkAmount = Math.sin(raw * Math.PI * 0.5);
      }
    }

    this.setMorph('eyeBlinkLeft', blinkAmount);
    this.setMorph('eyeBlinkRight', blinkAmount);

    // --- B. Micro-saccadic eye movements (breaks lifeless doll stare immediately!) ---
    this.saccadeTimer -= dt;
    if (this.saccadeTimer <= 0) {
      this.saccadeTimer = 1.2 + ((Math.sin(elapsed * 19.7) * 0.5 + 0.5) * 2.4);
      if (ctx.gazeTargetWorld) {
        this.targetLookX = Math.sin(elapsed * 8.3) * 0.14;
        this.targetLookY = Math.cos(elapsed * 6.7) * 0.1;
      } else {
        this.targetLookX = Math.sin(elapsed * 4.9) * 0.36;
        this.targetLookY = Math.cos(elapsed * 3.3) * 0.18;
      }
    }

    const eyeLerp = 1 - Math.exp(-24 * dt);
    this.currentLookX = THREE.MathUtils.lerp(this.currentLookX, this.targetLookX, eyeLerp);
    this.currentLookY = THREE.MathUtils.lerp(this.currentLookY, this.targetLookY, eyeLerp);

    // Drive synchronized ARKit eyeball + eyelid gaze morphs
    const lookLeft = Math.max(0, -this.currentLookX);
    const lookRight = Math.max(0, this.currentLookX);
    const lookUp = Math.max(0, this.currentLookY);
    const lookDown = Math.max(0, -this.currentLookY);

    this.setMorph('eyeLookOutLeft', lookLeft);
    this.setMorph('eyeLookInRight', lookLeft);
    this.setMorph('eyeLookInLeft', lookRight);
    this.setMorph('eyeLookOutRight', lookRight);
    this.setMorph('eyeLookUpLeft', lookUp);
    this.setMorph('eyeLookUpRight', lookUp);
    this.setMorph('eyeLookDownLeft', lookDown);
    this.setMorph('eyeLookDownRight', lookDown);

    // --- C. Seasoned, composed ~40yo scholar-captain facial expression (zero goofy smile or meek brows) ---
    const breathWave = Math.sin(elapsed * 1.35) * 0.5 + 0.5;
    const focusSquint = ctx.state === 'run' ? 0.28 : 0.16 + Math.sin(elapsed * 0.45) * 0.03;
    const resoluteBrow = ctx.state === 'run' ? 0.34 : 0.23 + Math.sin(elapsed * 0.38) * 0.03;
    this.setMorph('eyeSquintLeft', focusSquint);
    this.setMorph('eyeSquintRight', focusSquint);
    this.setMorph('browInnerUp', 0.0);
    this.setMorph('browDownLeft', resoluteBrow);
    this.setMorph('browDownRight', resoluteBrow);
    this.setMorph('mouthSmileLeft', 0.0);
    this.setMorph('mouthSmileRight', 0.0);
    this.setMorph('mouthPressLeft', 0.08);
    this.setMorph('mouthPressRight', 0.08);
    this.setMorph('mouthFrownLeft', 0.03);
    this.setMorph('mouthFrownRight', 0.03);
    this.setMorph('jawOpen', ctx.state === 'run' ? 0.045 + breathWave * 0.035 : breathWave * 0.008);

    // --- D. Dignified, level-chin head & eye tracking (strictly upright neck, zero downward slump) ---
    let desiredYaw = 0;
    let desiredPitch = 0;
    if (ctx.gazeTargetWorld && this.headBone) {
      this.root.worldToLocal(this.tmpLocalTarget.copy(ctx.gazeTargetWorld));
      this.faceAnchor.getWorldPosition(this.tmpFaceLocal);
      this.root.worldToLocal(this.tmpFaceLocal);
      const dx = this.tmpLocalTarget.x - this.tmpFaceLocal.x;
      const dy = this.tmpLocalTarget.y - this.tmpFaceLocal.y;
      const dz = this.tmpLocalTarget.z - this.tmpFaceLocal.z;
      const horiz = Math.hypot(dx, dz) || 0.001;
      const rawYaw = Math.atan2(-dx, -dz);
      const rawPitch = Math.atan2(dy, horiz);
      if (Math.abs(rawYaw) < 1.35) {
        desiredYaw = THREE.MathUtils.clamp(rawYaw * 0.48, -0.38, 0.38);
        // Clamp pitch strictly so chin stays proud & level (never dips into a slumped downward stare)
        desiredPitch = THREE.MathUtils.clamp(-rawPitch * 0.35, -0.14, 0.08);
      }
    }

    const headLerp = 1 - Math.exp(-5.0 * dt);
    this.currentHeadYaw = THREE.MathUtils.lerp(this.currentHeadYaw, desiredYaw, headLerp);
    this.currentHeadPitch = THREE.MathUtils.lerp(this.currentHeadPitch, desiredPitch, headLerp);

    if (this.neckBone && (Math.abs(this.currentHeadYaw) > 0.002 || Math.abs(this.currentHeadPitch) > 0.002)) {
      this.tmpEuler.set(this.currentHeadPitch * 0.35, this.currentHeadYaw * 0.35, 0, 'YXZ');
      this.tmpAdditiveQuat.setFromEuler(this.tmpEuler);
      this.neckBone.quaternion.multiply(this.tmpAdditiveQuat);
    }
    if (this.headBone && (Math.abs(this.currentHeadYaw) > 0.002 || Math.abs(this.currentHeadPitch) > 0.002)) {
      this.tmpEuler.set(this.currentHeadPitch * 0.65, this.currentHeadYaw * 0.65, 0, 'YXZ');
      this.tmpAdditiveQuat.setFromEuler(this.tmpEuler);
      this.headBone.quaternion.multiply(this.tmpAdditiveQuat);
    }
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.mixer.stopAllAction();
    this.morphMeshes.length = 0;
    this.extraTextures.dispose();
    this.maturedHeadTex?.dispose();
    this.maturedHeadTex = null;

    const geos = new Set<THREE.BufferGeometry>();
    const mats = new Set<THREE.Material>();
    const texs = new Set<THREE.Texture>();

    this.root.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        geos.add(obj.geometry);
        const list = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of list) {
          mats.add(m);
          const rec = m as unknown as Record<string, unknown>;
          for (const val of Object.values(rec)) {
            if (val instanceof THREE.Texture) texs.add(val);
          }
        }
      }
    });
    geos.forEach((g) => g.dispose());
    texs.forEach((t) => t.dispose());
    mats.forEach((m) => m.dispose());
  }
}

/**
 * Self-contained procedural fallback character model used automatically if
 * the GLB protagonist fails to load (Task 1/2 resource error resilience).
 */
export class ProceduralFallbackHero implements ICharacterModel {
  public readonly root: THREE.Group;
  private readonly textures: HeroTexturePack;
  private readonly joints: HumanRigJoints;
  private readonly headWorldAnchor: THREE.Object3D;
  private stridePhase = 0;
  private disposed = false;

  constructor() {
    this.textures = buildHeroTextures();
    const built = buildRealisticHumanHero(this.textures);
    this.root = built.root;
    this.joints = built.joints;
    this.headWorldAnchor = built.headWorldAnchor;
  }

  public setVisible(visible: boolean): void {
    this.root.visible = visible;
  }

  public getFaceWorldPosition(target: THREE.Vector3): THREE.Vector3 {
    return this.headWorldAnchor.getWorldPosition(target);
  }

  public updateAnimation(ctx: CharacterMotionContext, elapsed: number, dt: number): void {
    if (this.disposed) return;
    const j = this.joints;
    const smooth = 1 - Math.exp(-12 * dt);
    if (ctx.state === 'walk' || ctx.state === 'run') {
      const rate = ctx.state === 'run' ? 10.2 : 6.8;
      this.stridePhase += dt * rate;
      const swing = Math.sin(this.stridePhase) * (ctx.state === 'run' ? 0.65 : 0.42);
      j.leftHip.rotation.x = THREE.MathUtils.lerp(j.leftHip.rotation.x, swing, smooth);
      j.rightHip.rotation.x = THREE.MathUtils.lerp(j.rightHip.rotation.x, -swing, smooth);
      j.leftKnee.rotation.x = THREE.MathUtils.lerp(j.leftKnee.rotation.x, -Math.max(0, Math.cos(this.stridePhase)) * 0.85, smooth);
      j.rightKnee.rotation.x = THREE.MathUtils.lerp(j.rightKnee.rotation.x, -Math.max(0, -Math.cos(this.stridePhase)) * 0.85, smooth);
      j.leftUpperArm.rotation.x = THREE.MathUtils.lerp(j.leftUpperArm.rotation.x, -swing * 0.75, smooth);
      j.rightUpperArm.rotation.x = THREE.MathUtils.lerp(j.rightUpperArm.rotation.x, swing * 0.75, smooth);
    } else {
      const breath = Math.sin(elapsed * 1.6) * 0.012;
      j.chest.rotation.x = breath;
      j.leftHip.rotation.x = THREE.MathUtils.lerp(j.leftHip.rotation.x, 0, smooth);
      j.rightHip.rotation.x = THREE.MathUtils.lerp(j.rightHip.rotation.x, 0, smooth);
      j.leftKnee.rotation.x = THREE.MathUtils.lerp(j.leftKnee.rotation.x, -0.04, smooth);
      j.rightKnee.rotation.x = THREE.MathUtils.lerp(j.rightKnee.rotation.x, -0.04, smooth);
      j.leftUpperArm.rotation.x = THREE.MathUtils.lerp(j.leftUpperArm.rotation.x, 0.03, smooth);
      j.rightUpperArm.rotation.x = THREE.MathUtils.lerp(j.rightUpperArm.rotation.x, 0.03, smooth);
    }
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.textures.dispose();
    this.root.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
        else obj.material.dispose();
      }
    });
  }
}
