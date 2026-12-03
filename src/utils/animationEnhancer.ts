import * as THREE from 'three';

/**
 * 保证场景中所有动物均具备完整可导出的骨骼层级 (Skeleton) 与多状态机游戏动作集 (Idle / Walk / Run / Attack / Death)
 */
export function enhanceAnimalRigAndClips(
  scene: THREE.Group,
  originalClips: THREE.AnimationClip[]
): THREE.AnimationClip[] {
  scene.updateMatrixWorld(true);

  let existingBones: THREE.Bone[] = [];
  scene.traverse((obj) => {
    if ((obj as THREE.Bone).isBone) existingBones.push(obj as THREE.Bone);
  });

  // 情况 A：针对纯顶点变形飞禽模型（如 Flamingo / Parrot / Stork），自动绑定 6 关节飞禽翼骨系统并生成五态骨骼动画
  if (existingBones.length === 0) {
    return autoRigAvianScene(scene, originalClips);
  }

  // 情况 B：针对仅有单一 Swim 剪辑的海洋骨骼动物（Shark / Whale / Dolphin / Manta），在原生脊椎骨骼上派生完整五态动作集
  if (originalClips.length === 1 && /swim/i.test(originalClips[0].name)) {
    return expandMarineSkeletalClips(scene, originalClips[0]);
  }

  return originalClips;
}

function autoRigAvianScene(
  scene: THREE.Group,
  morphClips: THREE.AnimationClip[]
): THREE.AnimationClip[] {
  const targetMeshes: THREE.Mesh[] = [];
  scene.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh && !(obj as THREE.SkinnedMesh).isSkinnedMesh) {
      targetMeshes.push(obj as THREE.Mesh);
    }
  });

  if (targetMeshes.length === 0) return morphClips;

  const primaryMesh = targetMeshes[0];
  const geom = primaryMesh.geometry.clone();
  geom.computeBoundingBox();
  const bbox = geom.boundingBox || new THREE.Box3(new THREE.Vector3(-1, -1, -1), new THREE.Vector3(1, 1, 1));
  const center = new THREE.Vector3();
  const size = new THREE.Vector3();
  bbox.getCenter(center);
  bbox.getSize(size);

  const halfSpanX = Math.max(0.01, size.x * 0.5);
  const halfLenZ = Math.max(0.01, size.z * 0.5);
  const wingPivotX = halfSpanX * 0.14;

  // 创建 6 骨骼飞禽骨架:
  // 0: Bird_Root -> 1: Bird_Spine -> [2: Bird_Head, 3: Bird_Tail, 4: Bird_Wing_L, 5: Bird_Wing_R]
  const rootBone = new THREE.Bone();
  rootBone.name = 'Bird_Root';
  rootBone.position.set(center.x, bbox.min.y, center.z);

  const spineBone = new THREE.Bone();
  spineBone.name = 'Bird_Spine';
  spineBone.position.set(0, center.y - bbox.min.y, 0);
  rootBone.add(spineBone);

  const headBone = new THREE.Bone();
  headBone.name = 'Bird_Head';
  headBone.position.set(0, size.y * 0.12, halfLenZ * 0.55);
  spineBone.add(headBone);

  const tailBone = new THREE.Bone();
  tailBone.name = 'Bird_Tail';
  tailBone.position.set(0, -size.y * 0.04, -halfLenZ * 0.55);
  spineBone.add(tailBone);

  const wingLBone = new THREE.Bone();
  wingLBone.name = 'Bird_Wing_L';
  wingLBone.position.set(-wingPivotX, size.y * 0.05, 0);
  spineBone.add(wingLBone);

  const wingRBone = new THREE.Bone();
  wingRBone.name = 'Bird_Wing_R';
  wingRBone.position.set(wingPivotX, size.y * 0.05, 0);
  spineBone.add(wingRBone);

  const wingTipL = new THREE.Bone();
  wingTipL.name = 'Bird_WingTip_L';
  wingTipL.position.set(-(halfSpanX * 0.72), 0, 0);
  wingLBone.add(wingTipL);

  const wingTipR = new THREE.Bone();
  wingTipR.name = 'Bird_WingTip_R';
  wingTipR.position.set(halfSpanX * 0.72, 0, 0);
  wingRBone.add(wingTipR);

  const bones = [rootBone, spineBone, headBone, tailBone, wingLBone, wingRBone, wingTipL, wingTipR];

  // 计算顶点蒙皮权重
  const posAttr = geom.getAttribute('position');
  const vCount = posAttr.count;
  const skinIndices = new Uint16Array(vCount * 4);
  const skinWeights = new Float32Array(vCount * 4);

  for (let i = 0; i < vCount; i++) {
    const vx = posAttr.getX(i) - center.x;
    const vz = posAttr.getZ(i) - center.z;
    const absX = Math.abs(vx);

    if (absX > wingPivotX) {
      // 翅膀区域：内侧归 Wing_L/R (4/5)，外侧渐进混合到 WingTip_L/R (6/7)
      const wingRatio = Math.min(1, (absX - wingPivotX) / Math.max(0.01, halfSpanX - wingPivotX));
      const innerIdx = vx < 0 ? 4 : 5;
      const outerIdx = vx < 0 ? 6 : 7;
      const outerW = Math.max(0, (wingRatio - 0.35) / 0.65) * 0.65;
      const spineBlend = Math.max(0, 1 - wingRatio * 3.2) * 0.35;
      const innerW = 1 - outerW - spineBlend;

      skinIndices[i * 4] = innerIdx;
      skinIndices[i * 4 + 1] = outerIdx;
      skinIndices[i * 4 + 2] = 1; // Spine
      skinIndices[i * 4 + 3] = 0;
      skinWeights[i * 4] = innerW;
      skinWeights[i * 4 + 1] = outerW;
      skinWeights[i * 4 + 2] = spineBlend;
      skinWeights[i * 4 + 3] = 0;
    } else if (vz > halfLenZ * 0.35) {
      // 头部与颈部区域
      const headW = Math.min(0.85, (vz - halfLenZ * 0.35) / Math.max(0.01, halfLenZ * 0.65));
      skinIndices[i * 4] = 2; // Head
      skinIndices[i * 4 + 1] = 1; // Spine
      skinWeights[i * 4] = headW;
      skinWeights[i * 4 + 1] = 1 - headW;
    } else if (vz < -halfLenZ * 0.35) {
      // 尾羽区域
      const tailW = Math.min(0.85, (-vz - halfLenZ * 0.35) / Math.max(0.01, halfLenZ * 0.65));
      skinIndices[i * 4] = 3; // Tail
      skinIndices[i * 4 + 1] = 1; // Spine
      skinWeights[i * 4] = tailW;
      skinWeights[i * 4 + 1] = 1 - tailW;
    } else {
      // 躯干核心
      skinIndices[i * 4] = 1; // Spine
      skinWeights[i * 4] = 1;
    }
  }

  geom.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndices, 4));
  geom.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeights, 4));

  const skinnedMesh = new THREE.SkinnedMesh(geom, primaryMesh.material);
  skinnedMesh.name = primaryMesh.name || 'AvianBody';
  skinnedMesh.position.copy(primaryMesh.position);
  skinnedMesh.quaternion.copy(primaryMesh.quaternion);
  skinnedMesh.scale.copy(primaryMesh.scale);
  skinnedMesh.castShadow = true;
  skinnedMesh.receiveShadow = true;

  // 若材质支持顶点色且几何体含 color 属性，开启 vertexColors
  if (geom.getAttribute('color')) {
    const mats = Array.isArray(skinnedMesh.material) ? skinnedMesh.material : [skinnedMesh.material];
    mats.forEach((m) => {
      if ('vertexColors' in m) {
        (m as THREE.MeshStandardMaterial).vertexColors = true;
        m.needsUpdate = true;
      }
    });
  }

  skinnedMesh.add(rootBone);
  const parent = primaryMesh.parent || scene;
  parent.remove(primaryMesh);
  parent.add(skinnedMesh);

  skinnedMesh.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(bones);
  skinnedMesh.bind(skeleton, skinnedMesh.matrixWorld);

  const bobAmp = size.y * 0.08;
  const lungeDist = size.z * 0.55;

  const makeFlapClip = (
    name: string,
    duration: number,
    cycles: number,
    flapDeg: number,
    tipExtraDeg: number,
    bodyBob: number,
    bankDeg: number
  ) => {
    const steps = 25;
    const times: number[] = [];
    const spinePos: number[] = [];
    const spineQuat: number[] = [];
    const wingLQuat: number[] = [];
    const wingRQuat: number[] = [];
    const tipLQuat: number[] = [];
    const tipRQuat: number[] = [];
    const tailQuat: number[] = [];

    const q = new THREE.Quaternion();
    const e = new THREE.Euler();

    for (let s = 0; s <= steps; s++) {
      const u = s / steps;
      const t = u * duration;
      const phase = u * Math.PI * 2 * cycles;
      times.push(t);

      // 躯干升沉与侧倾
      spinePos.push(
        spineBone.position.x,
        spineBone.position.y - Math.sin(phase) * bodyBob,
        spineBone.position.z
      );
      e.set(Math.cos(phase) * 0.06, 0, (bankDeg * Math.PI * Math.sin(u * Math.PI * 2)) / 180);
      q.setFromEuler(e);
      spineQuat.push(q.x, q.y, q.z, q.w);

      const angleRad = (Math.sin(phase) * flapDeg * Math.PI) / 180;
      const tipRad = (Math.sin(phase - 0.55) * tipExtraDeg * Math.PI) / 180;

      e.set(0, 0, -angleRad);
      q.setFromEuler(e);
      wingLQuat.push(q.x, q.y, q.z, q.w);

      e.set(0, 0, angleRad);
      q.setFromEuler(e);
      wingRQuat.push(q.x, q.y, q.z, q.w);

      e.set(0, 0, -tipRad);
      q.setFromEuler(e);
      tipLQuat.push(q.x, q.y, q.z, q.w);

      e.set(0, 0, tipRad);
      q.setFromEuler(e);
      tipRQuat.push(q.x, q.y, q.z, q.w);

      e.set(Math.sin(phase + 0.8) * 0.12, 0, 0);
      q.setFromEuler(e);
      tailQuat.push(q.x, q.y, q.z, q.w);
    }

    return new THREE.AnimationClip(name, duration, [
      new THREE.VectorKeyframeTrack('Bird_Spine.position', times, spinePos),
      new THREE.QuaternionKeyframeTrack('Bird_Spine.quaternion', times, spineQuat),
      new THREE.QuaternionKeyframeTrack('Bird_Wing_L.quaternion', times, wingLQuat),
      new THREE.QuaternionKeyframeTrack('Bird_Wing_R.quaternion', times, wingRQuat),
      new THREE.QuaternionKeyframeTrack('Bird_WingTip_L.quaternion', times, tipLQuat),
      new THREE.QuaternionKeyframeTrack('Bird_WingTip_R.quaternion', times, tipRQuat),
      new THREE.QuaternionKeyframeTrack('Bird_Tail.quaternion', times, tailQuat),
    ]);
  };

  // 4. 俯冲啄击攻击动画
  const makeDiveAttackClip = () => {
    const duration = 1.2;
    const times = [0, 0.35, 0.65, 0.9, 1.2];
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();

    const sy = spineBone.position.y;
    const spinePos = [
      0, sy, 0,
      0, sy + bobAmp * 1.8, -lungeDist * 0.35,
      0, sy - bobAmp * 1.4, lungeDist * 0.9,
      0, sy + bobAmp * 0.4, lungeDist * 0.2,
      0, sy, 0,
    ];

    const pitches = [0, -0.38, 0.52, -0.1, 0];
    const wingSweeps = [0, 0.65, -0.55, 0.3, 0];
    const spineQuat: number[] = [];
    const wingLQuat: number[] = [];
    const wingRQuat: number[] = [];

    for (let i = 0; i < times.length; i++) {
      e.set(pitches[i], 0, 0);
      q.setFromEuler(e);
      spineQuat.push(q.x, q.y, q.z, q.w);

      e.set(0, wingSweeps[i] * 0.4, -wingSweeps[i]);
      q.setFromEuler(e);
      wingLQuat.push(q.x, q.y, q.z, q.w);

      e.set(0, -wingSweeps[i] * 0.4, wingSweeps[i]);
      q.setFromEuler(e);
      wingRQuat.push(q.x, q.y, q.z, q.w);
    }

    return new THREE.AnimationClip('Dive_Attack', duration, [
      new THREE.VectorKeyframeTrack('Bird_Spine.position', times, spinePos),
      new THREE.QuaternionKeyframeTrack('Bird_Spine.quaternion', times, spineQuat),
      new THREE.QuaternionKeyframeTrack('Bird_Wing_L.quaternion', times, wingLQuat),
      new THREE.QuaternionKeyframeTrack('Bird_Wing_R.quaternion', times, wingRQuat),
    ]);
  };

  // 5. 受击坠落动画
  const makeHitFallClip = () => {
    const duration = 1.4;
    const times = [0, 0.2, 0.7, 1.4];
    const sy = spineBone.position.y;
    const spinePos = [
      0, sy, 0,
      0, sy + bobAmp * 0.9, -lungeDist * 0.2,
      0, sy * 0.45, -lungeDist * 0.1,
      0, sy * 0.18, 0,
    ];
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const spineQuat: number[] = [];
    const rots: Array<[number, number, number]> = [
      [0, 0, 0],
      [-0.45, 0.2, 0.35],
      [0.25, 0.4, 1.35],
      [0.15, 0.5, 1.75],
    ];
    for (const [rx, ry, rz] of rots) {
      e.set(rx, ry, rz);
      q.setFromEuler(e);
      spineQuat.push(q.x, q.y, q.z, q.w);
    }
    return new THREE.AnimationClip('Hit_Fall', duration, [
      new THREE.VectorKeyframeTrack('Bird_Spine.position', times, spinePos),
      new THREE.QuaternionKeyframeTrack('Bird_Spine.quaternion', times, spineQuat),
    ]);
  };

  return [
    makeFlapClip('Idle_Hover', 2.0, 2, 18, 12, bobAmp * 0.6, 0),
    makeFlapClip('Glide_Walk', 2.4, 1, 9, 6, bobAmp * 0.35, 14),
    makeFlapClip('Fly_Sprint', 1.1, 2, 38, 26, bobAmp * 1.1, 4),
    makeDiveAttackClip(),
    makeHitFallClip(),
  ];
}

function expandMarineSkeletalClips(
  scene: THREE.Group,
  baseSwimClip: THREE.AnimationClip
): THREE.AnimationClip[] {
  // 标准化主游动剪辑名称
  const cruiseClip = baseSwimClip.clone();
  cruiseClip.name = 'Swim_Cruise';

  // 1. 悬停呼吸待机 (Idle_Hover): 放慢周期并降低脊椎摆尾旋转幅度至 38%
  const idleTracks = baseSwimClip.tracks.map((track) => {
    const cloned = track.clone();
    for (let i = 0; i < cloned.times.length; i++) {
      cloned.times[i] *= 1.65;
    }
    if (cloned instanceof THREE.QuaternionKeyframeTrack) {
      const q = new THREE.Quaternion();
      const idQ = new THREE.Quaternion();
      for (let i = 0; i < cloned.values.length; i += 4) {
        q.set(cloned.values[i], cloned.values[i + 1], cloned.values[i + 2], cloned.values[i + 3]);
        idQ.identity().slerp(q, 0.38);
        cloned.values[i] = idQ.x;
        cloned.values[i + 1] = idQ.y;
        cloned.values[i + 2] = idQ.z;
        cloned.values[i + 3] = idQ.w;
      }
    }
    return cloned;
  });
  const idleClip = new THREE.AnimationClip('Idle_Hover', baseSwimClip.duration * 1.65, idleTracks);

  // 2. 极速冲刺游动 (Fast_Swim): 缩短周期至 0.55x 并加大摆尾幅度
  const fastTracks = baseSwimClip.tracks.map((track) => {
    const cloned = track.clone();
    for (let i = 0; i < cloned.times.length; i++) {
      cloned.times[i] *= 0.55;
    }
    return cloned;
  });
  const fastClip = new THREE.AnimationClip('Fast_Swim', baseSwimClip.duration * 0.55, fastTracks);

  // 查找根骨骼以叠加突袭撕咬前冲与死亡翻滚
  let rootBone: THREE.Bone | null = null;
  scene.traverse((obj) => {
    if (!rootBone && (obj as THREE.Bone).isBone && !(obj.parent && (obj.parent as THREE.Bone).isBone)) {
      rootBone = obj as THREE.Bone;
    }
  });

  const bbox = new THREE.Box3().setFromObject(scene);
  const size = new THREE.Vector3();
  bbox.getSize(size);
  const bodyLen = Math.max(0.5, size.z, size.x);

  const clips: THREE.AnimationClip[] = [idleClip, cruiseClip, fastClip];

  if (rootBone) {
    const rb = rootBone as THREE.Bone;
    const rx = rb.position.x;
    const ry = rb.position.y;
    const rz = rb.position.z;
    const baseQ = rb.quaternion.clone();

    // 3. 突袭撕咬攻击 (Attack_Lunge)
    const atkDur = 1.15;
    const atkTimes = [0, 0.32, 0.58, 0.85, 1.15];
    const atkPos = [
      rx, ry, rz,
      rx, ry - bodyLen * 0.05, rz - bodyLen * 0.22,
      rx, ry + bodyLen * 0.08, rz + bodyLen * 0.48,
      rx, ry, rz + bodyLen * 0.12,
      rx, ry, rz,
    ];
    const atkQuat: number[] = [];
    const e = new THREE.Euler();
    const dq = new THREE.Quaternion();
    for (const pitch of [0, 0.18, -0.26, 0.08, 0]) {
      e.set(pitch, 0, 0);
      dq.setFromEuler(e).premultiply(baseQ);
      atkQuat.push(dq.x, dq.y, dq.z, dq.w);
    }
    clips.push(
      new THREE.AnimationClip('Attack_Lunge', atkDur, [
        new THREE.VectorKeyframeTrack(`${rb.name}.position`, atkTimes, atkPos),
        new THREE.QuaternionKeyframeTrack(`${rb.name}.quaternion`, atkTimes, atkQuat),
      ])
    );

    // 4. 受击翻滚沉没 (Death_Sink)
    const deathDur = 1.5;
    const deathTimes = [0, 0.25, 0.85, 1.5];
    const deathPos = [
      rx, ry, rz,
      rx, ry + bodyLen * 0.06, rz - bodyLen * 0.1,
      rx, ry - bodyLen * 0.08, rz,
      rx, ry - bodyLen * 0.16, rz,
    ];
    const deathQuat: number[] = [];
    for (const roll of [0, -0.35, 1.85, 2.85]) {
      e.set(0.1, 0, roll);
      dq.setFromEuler(e).premultiply(baseQ);
      deathQuat.push(dq.x, dq.y, dq.z, dq.w);
    }
    clips.push(
      new THREE.AnimationClip('Death_Sink', deathDur, [
        new THREE.VectorKeyframeTrack(`${rb.name}.position`, deathTimes, deathPos),
        new THREE.QuaternionKeyframeTrack(`${rb.name}.quaternion`, deathTimes, deathQuat),
      ])
    );
  }

  return clips;
}
