import * as THREE from 'three';

export type CharacterAnimState = 'idle' | 'walk' | 'run' | 'jump';

/**
 * Swappable character model abstraction.
 * Future milestones can implement this interface with a rigged GLTF/FBX mesh
 * and THREE.AnimationMixer without changing CharacterController or CameraController.
 */
export interface ICharacterModel {
  readonly root: THREE.Group;
  setVisible(visible: boolean): void;
  updateAnimation(state: CharacterAnimState, speedNorm: number, elapsed: number, dt: number): void;
  dispose(): void;
}

/**
 * Stylized placeholder adventurer / expedition captain model for Task 1.
 * Features articulated limbs, expedition coat, traveler's cloak, brass clasp,
 * leather cartographer satchel, and smooth procedural locomotion animation.
 */
export class ProceduralExpeditionHero implements ICharacterModel {
  public readonly root: THREE.Group;

  private readonly bodyPivot: THREE.Group;
  private readonly headGroup: THREE.Group;
  private readonly leftArm: THREE.Group;
  private readonly rightArm: THREE.Group;
  private readonly leftLeg: THREE.Group;
  private readonly rightLeg: THREE.Group;
  private readonly cloakPivot: THREE.Group;

  private stridePhase = 0;

  constructor() {
    this.root = new THREE.Group();
    this.root.name = 'PlayerCharacterRoot';

    const coatMat = new THREE.MeshStandardMaterial({
      color: '#1e2c3a',
      roughness: 0.82,
      metalness: 0.06,
    });
    const cloakMat = new THREE.MeshStandardMaterial({
      color: '#4f2822',
      roughness: 0.88,
      metalness: 0.04,
      side: THREE.DoubleSide,
    });
    const leatherMat = new THREE.MeshStandardMaterial({
      color: '#4b3120',
      roughness: 0.72,
      metalness: 0.08,
    });
    const skinMat = new THREE.MeshStandardMaterial({
      color: '#d9b391',
      roughness: 0.78,
    });
    const hairMat = new THREE.MeshStandardMaterial({
      color: '#251b15',
      roughness: 0.88,
    });
    const brassMat = new THREE.MeshStandardMaterial({
      color: '#d5ae62',
      roughness: 0.32,
      metalness: 0.85,
    });

    this.bodyPivot = new THREE.Group();
    this.root.add(this.bodyPivot);

    // Legs & expedition boots
    const buildLeg = (xOffset: number): THREE.Group => {
      const hip = new THREE.Group();
      hip.position.set(xOffset, 0.82, 0);

      const thigh = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.072, 0.44, 10), coatMat);
      thigh.position.y = -0.22;
      thigh.castShadow = true;

      const boot = new THREE.Mesh(new THREE.CylinderGeometry(0.076, 0.068, 0.4, 10), leatherMat);
      boot.position.y = -0.62;
      boot.castShadow = true;

      const foot = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.08, 0.22), leatherMat);
      foot.position.set(0, -0.78, -0.04);
      foot.castShadow = true;

      hip.add(thigh, boot, foot);
      return hip;
    };

    this.leftLeg = buildLeg(-0.12);
    this.rightLeg = buildLeg(0.12);
    this.bodyPivot.add(this.leftLeg, this.rightLeg);

    // Torso, flared expedition coat & belt
    const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.16, 0.56, 12), coatMat);
    torso.position.y = 1.12;
    torso.scale.set(1.12, 1, 0.78);
    torso.castShadow = true;
    this.bodyPivot.add(torso);

    const coatSkirt = new THREE.Mesh(
      new THREE.CylinderGeometry(0.175, 0.255, 0.38, 12, 1, true),
      coatMat
    );
    coatSkirt.position.y = 0.76;
    coatSkirt.scale.set(1.1, 1, 0.84);
    coatSkirt.castShadow = true;
    this.bodyPivot.add(coatSkirt);

    const belt = new THREE.Mesh(new THREE.CylinderGeometry(0.185, 0.185, 0.08, 12), leatherMat);
    belt.position.y = 0.91;
    belt.scale.set(1.12, 1, 0.82);
    this.bodyPivot.add(belt);

    const buckle = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.07, 0.04), brassMat);
    buckle.position.set(0, 0.91, -0.15);
    this.bodyPivot.add(buckle);

    // Cartographer's leather satchel & rolled chart tube on the right hip
    const satchel = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.22, 0.2), leatherMat);
    satchel.position.set(0.23, 0.86, 0.04);
    satchel.rotation.z = -0.12;
    satchel.castShadow = true;
    const scrollTube = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, 0.38, 8), brassMat);
    scrollTube.position.set(-0.18, 1.05, 0.16);
    scrollTube.rotation.z = 0.58;
    scrollTube.castShadow = true;
    this.bodyPivot.add(satchel, scrollTube);

    // Sculpted shoulder mantle & flowing traveler's cloak
    const mantle = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.29, 0.22, 14), cloakMat);
    mantle.position.y = 1.34;
    mantle.scale.set(1.12, 1, 0.86);
    mantle.castShadow = true;
    this.bodyPivot.add(mantle);

    const clasp = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.042, 0.025, 10), brassMat);
    clasp.rotation.x = Math.PI * 0.5;
    clasp.position.set(0, 1.34, -0.19);
    this.bodyPivot.add(clasp);

    this.cloakPivot = new THREE.Group();
    this.cloakPivot.position.set(0, 1.35, 0.13);
    const capeGeo = new THREE.PlaneGeometry(0.46, 0.82, 4, 6);
    capeGeo.translate(0, -0.41, 0);
    const capeMesh = new THREE.Mesh(capeGeo, cloakMat);
    capeMesh.rotation.x = 0.14;
    capeMesh.castShadow = true;
    this.cloakPivot.add(capeMesh);
    this.bodyPivot.add(this.cloakPivot);

    // Arms & leather gloves
    const buildArm = (xOffset: number): THREE.Group => {
      const shoulder = new THREE.Group();
      shoulder.position.set(xOffset, 1.32, 0);

      const upper = new THREE.Mesh(new THREE.CylinderGeometry(0.062, 0.055, 0.34, 8), coatMat);
      upper.position.y = -0.17;
      upper.castShadow = true;

      const forearm = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.045, 0.28, 8), leatherMat);
      forearm.position.y = -0.45;
      forearm.castShadow = true;

      const hand = new THREE.Mesh(new THREE.SphereGeometry(0.046, 8, 8), leatherMat);
      hand.position.y = -0.6;

      shoulder.add(upper, forearm, hand);
      return shoulder;
    };

    this.leftArm = buildArm(-0.26);
    this.rightArm = buildArm(0.26);
    this.bodyPivot.add(this.leftArm, this.rightArm);

    // Head & windswept hair
    this.headGroup = new THREE.Group();
    this.headGroup.position.set(0, 1.54, 0);

    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.062, 0.12, 8), skinMat);
    neck.position.y = -0.05;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.125, 14, 12), skinMat);
    head.position.y = 0.07;
    head.scale.set(0.92, 1.06, 0.96);
    head.castShadow = true;

    const hairCap = new THREE.Mesh(
      new THREE.SphereGeometry(0.132, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.62),
      hairMat
    );
    hairCap.position.set(0, 0.09, 0.015);
    hairCap.rotation.x = -0.18;
    hairCap.castShadow = true;

    this.headGroup.add(neck, head, hairCap);
    this.bodyPivot.add(this.headGroup);
  }

  public setVisible(visible: boolean): void {
    this.root.visible = visible;
  }

  public updateAnimation(
    state: CharacterAnimState,
    speedNorm: number,
    elapsed: number,
    dt: number
  ): void {
    const smooth = Math.min(1, dt * 12);

    if (state === 'walk' || state === 'run') {
      const rate = state === 'run' ? 11.5 : 7.8;
      this.stridePhase += dt * rate * Math.max(0.45, speedNorm);
      const swing = Math.sin(this.stridePhase) * (state === 'run' ? 0.62 : 0.42) * speedNorm;
      const bob = Math.abs(Math.cos(this.stridePhase)) * (state === 'run' ? 0.055 : 0.032) * speedNorm;

      this.leftLeg.rotation.x = THREE.MathUtils.lerp(this.leftLeg.rotation.x, swing, smooth);
      this.rightLeg.rotation.x = THREE.MathUtils.lerp(this.rightLeg.rotation.x, -swing, smooth);
      this.leftArm.rotation.x = THREE.MathUtils.lerp(this.leftArm.rotation.x, -swing * 0.78, smooth);
      this.rightArm.rotation.x = THREE.MathUtils.lerp(this.rightArm.rotation.x, swing * 0.78, smooth);
      this.bodyPivot.position.y = THREE.MathUtils.lerp(this.bodyPivot.position.y, bob, smooth);
      this.bodyPivot.rotation.x = THREE.MathUtils.lerp(
        this.bodyPivot.rotation.x,
        state === 'run' ? -0.1 : -0.04,
        smooth
      );
      this.cloakPivot.rotation.x = THREE.MathUtils.lerp(
        this.cloakPivot.rotation.x,
        0.22 + speedNorm * 0.32 + Math.sin(elapsed * 5.2) * 0.05,
        smooth
      );
    } else if (state === 'jump') {
      this.leftLeg.rotation.x = THREE.MathUtils.lerp(this.leftLeg.rotation.x, 0.38, smooth);
      this.rightLeg.rotation.x = THREE.MathUtils.lerp(this.rightLeg.rotation.x, -0.25, smooth);
      this.leftArm.rotation.x = THREE.MathUtils.lerp(this.leftArm.rotation.x, -0.45, smooth);
      this.rightArm.rotation.x = THREE.MathUtils.lerp(this.rightArm.rotation.x, -0.35, smooth);
      this.bodyPivot.rotation.x = THREE.MathUtils.lerp(this.bodyPivot.rotation.x, -0.06, smooth);
      this.cloakPivot.rotation.x = THREE.MathUtils.lerp(this.cloakPivot.rotation.x, 0.45, smooth);
    } else {
      // Calm breathing idle on the ship's deck with gentle sea breeze in the cloak
      const breath = Math.sin(elapsed * 1.9) * 0.012;
      this.leftLeg.rotation.x = THREE.MathUtils.lerp(this.leftLeg.rotation.x, 0, smooth);
      this.rightLeg.rotation.x = THREE.MathUtils.lerp(this.rightLeg.rotation.x, 0, smooth);
      this.leftArm.rotation.x = THREE.MathUtils.lerp(this.leftArm.rotation.x, Math.sin(elapsed * 1.5) * 0.03, smooth);
      this.rightArm.rotation.x = THREE.MathUtils.lerp(this.rightArm.rotation.x, -Math.sin(elapsed * 1.5) * 0.03, smooth);
      this.bodyPivot.position.y = THREE.MathUtils.lerp(this.bodyPivot.position.y, breath, smooth);
      this.bodyPivot.rotation.x = THREE.MathUtils.lerp(this.bodyPivot.rotation.x, 0, smooth);
      this.cloakPivot.rotation.x = THREE.MathUtils.lerp(
        this.cloakPivot.rotation.x,
        0.14 + Math.sin(elapsed * 2.4) * 0.06,
        smooth
      );
    }
  }

  public dispose(): void {
    this.root.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) {
          obj.material.forEach((m) => m.dispose());
        } else {
          obj.material.dispose();
        }
      }
    });
  }
}
