import * as THREE from 'three';

/**
 * 保证所有物种均具备符合真实生物运动逻辑的多状态机游戏动作集（待机 / 巡航行走 / 疾飞冲刺 / 猛烈攻击 / 受击死亡）
 */
export function enhanceAnimalRigAndClips(
  scene: THREE.Group,
  originalClips: THREE.AnimationClip[]
): THREE.AnimationClip[] {
  scene.updateMatrixWorld(true);

  const existingBones: THREE.Bone[] = [];
  scene.traverse((obj) => {
    if ((obj as THREE.Bone).isBone) existingBones.push(obj as THREE.Bone);
  });

  // 1. 飞禽模型（Flamingo / Parrot / Stork）：保留其手工雕刻的 14 帧高拟真羽翼扑动 Morph 轨道，并绑定躯干骨骼实现自然悬停、滑翔、冲刺与猛烈俯冲啄击
  if (existingBones.length === 0) {
    return enhanceAvianFlightSuite(scene, originalClips);
  }

  // 2. 海洋脊椎模型（Shark / Whale / Dolphin / Manta）：基于局部骨骼比例派生自然协调的摆尾巡航、极速冲刺、蓄力突袭撕咬与翻肚沉没
  if (originalClips.length === 1 && /swim/i.test(originalClips[0].name)) {
    return expandMarineSkeletalClips(scene, originalClips[0]);
  }

  return originalClips;
}

function enhanceAvianFlightSuite(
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

  const spanX = Math.max(0.1, size.x);
  const heightY = Math.max(0.1, size.y);
  const lenZ = Math.max(0.1, size.z);

  // 构建规范躯干与翼展骨骼以便支持骨骼可视化与 FBX 骨架导出（全部顶点平稳绑定至 Bird_Spine，配合原生高精度羽翼 Morph 动画防止双倍拉扯变形）
  const rootBone = new THREE.Bone();
  rootBone.name = 'Bird_Root';
  rootBone.position.set(center.x, bbox.min.y, center.z);

  const spineBone = new THREE.Bone();
  spineBone.name = 'Bird_Spine';
  spineBone.position.set(0, center.y - bbox.min.y, 0);
  rootBone.add(spineBone);

  const headBone = new THREE.Bone();
  headBone.name = 'Bird_Head';
  headBone.position.set(0, heightY * 0.16, lenZ * 0.36);
  spineBone.add(headBone);

  const tailBone = new THREE.Bone();
  tailBone.name = 'Bird_Tail';
  tailBone.position.set(0, -heightY * 0.05, -lenZ * 0.38);
  spineBone.add(tailBone);

  const wingL = new THREE.Bone();
  wingL.name = 'Bird_Wing_L';
  wingL.position.set(-spanX * 0.32, heightY * 0.08, 0);
  spineBone.add(wingL);

  const wingR = new THREE.Bone();
  wingR.name = 'Bird_Wing_R';
  wingR.position.set(spanX * 0.32, heightY * 0.08, 0);
  spineBone.add(wingR);

  const bones = [rootBone, spineBone, headBone, tailBone, wingL, wingR];

  const posAttr = geom.getAttribute('position');
  const vCount = posAttr.count;
  const skinIndices = new Uint16Array(vCount * 4);
  const skinWeights = new Float32Array(vCount * 4);
  for (let i = 0; i < vCount; i++) {
    skinIndices[i * 4] = 1; // 统一由 Bird_Spine 驱动刚体俯冲/盘旋位移，翅膀扇动由原生手工雕刻 Morph 驱动，画面丝滑不畸变
    skinWeights[i * 4] = 1.0;
  }
  geom.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndices, 4));
  geom.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeights, 4));

  const skinnedMesh = new THREE.SkinnedMesh(geom, primaryMesh.material);
  skinnedMesh.name = primaryMesh.name || 'BirdMesh';
  skinnedMesh.position.copy(primaryMesh.position);
  skinnedMesh.quaternion.copy(primaryMesh.quaternion);
  skinnedMesh.scale.copy(primaryMesh.scale);
  skinnedMesh.castShadow = true;
  skinnedMesh.receiveShadow = true;
  skinnedMesh.updateMorphTargets();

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

  const baseMorphClip = morphClips[0];
  const baseDur = baseMorphClip ? baseMorphClip.duration : 1.1;

  // 辅助函数：克隆并缩放原生雕刻翅膀扇动轨道周期，重定向到新 SkinnedMesh 名称
  const buildScaledMorphTracks = (timeScaleFactor: number, repeatCycles = 1): THREE.KeyframeTrack[] => {
    if (!baseMorphClip) return [];
    const singleDur = baseDur * timeScaleFactor;
    return baseMorphClip.tracks.map((tr) => {
      const propPart = tr.name.includes('.') ? tr.name.slice(tr.name.indexOf('.')) : `.${tr.name}`;
      const newName = `${skinnedMesh.name}${propPart}`;
      const origLen = tr.times.length;
      const stride = tr.getValueSize();

      if (repeatCycles <= 1) {
        const times = new Float32Array(origLen);
        for (let i = 0; i < origLen; i++) times[i] = tr.times[i] * timeScaleFactor;
        return new THREE.NumberKeyframeTrack(newName, times, tr.values.slice());
      }

      const totalSamples = origLen * repeatCycles;
      const times = new Float32Array(totalSamples);
      const values = new Float32Array(totalSamples * stride);
      for (let c = 0; c < repeatCycles; c++) {
        for (let i = 0; i < origLen; i++) {
          const idx = c * origLen + i;
          times[idx] = c * singleDur + tr.times[i] * timeScaleFactor;
          for (let k = 0; k < stride; k++) {
            values[idx * stride + k] = tr.values[i * stride + k];
          }
        }
      }
      return new THREE.NumberKeyframeTrack(newName, times, values);
    });
  };

  const sy = spineBone.position.y;
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();

  // 1. 悬停待机 (Idle_Hover): 舒缓振翅 + 呼吸上下起伏
  const idleDur = baseDur * 1.25;
  const idleMorph = buildScaledMorphTracks(1.25, 1);
  const idleBob = heightY * 0.08;
  const idleClip = new THREE.AnimationClip('Idle_Hover', idleDur, [
    ...idleMorph,
    new THREE.VectorKeyframeTrack(
      'Bird_Spine.position',
      [0, idleDur * 0.5, idleDur],
      [0, sy, 0, 0, sy + idleBob, 0, 0, sy, 0]
    ),
  ]);

  // 2. 巡弋滑翔 (Glide_Walk): 慢速展翼滑翔 + 优雅左右侧倾盘旋
  const glideDur = baseDur * 1.8;
  const glideMorph = buildScaledMorphTracks(1.8, 1);
  const glideTimes = [0, glideDur * 0.25, glideDur * 0.5, glideDur * 0.75, glideDur];
  const glideQuat: number[] = [];
  for (const bankDeg of [0, 14, 0, -14, 0]) {
    e.set(0.05, 0, (bankDeg * Math.PI) / 180);
    q.setFromEuler(e);
    glideQuat.push(q.x, q.y, q.z, q.w);
  }
  const glideClip = new THREE.AnimationClip('Glide_Walk', glideDur, [
    ...glideMorph,
    new THREE.QuaternionKeyframeTrack('Bird_Spine.quaternion', glideTimes, glideQuat),
  ]);

  // 3. 振翅疾飞 (Fly_Sprint / 奔跑): 高频强劲扇翅 + 前倾破风姿态
  const sprintDur = baseDur * 0.62 * 2;
  const sprintMorph = buildScaledMorphTracks(0.62, 2);
  e.set(0.18, 0, 0);
  q.setFromEuler(e);
  const sprintClip = new THREE.AnimationClip('Fly_Sprint', sprintDur, [
    ...sprintMorph,
    new THREE.QuaternionKeyframeTrack(
      'Bird_Spine.quaternion',
      [0, sprintDur],
      [q.x, q.y, q.z, q.w, q.x, q.y, q.z, q.w]
    ),
    new THREE.VectorKeyframeTrack(
      'Bird_Spine.position',
      [0, sprintDur * 0.25, sprintDur * 0.5, sprintDur * 0.75, sprintDur],
      [
        0, sy, 0,
        0, sy + heightY * 0.1, lenZ * 0.08,
        0, sy, 0,
        0, sy + heightY * 0.1, lenZ * 0.08,
        0, sy, 0,
      ]
    ),
  ]);

  // 4. 猛禽式俯冲掠袭攻击 (Dive_Attack): 拔高蓄力 -> 大幅度向前下方俯冲猛啄 -> 拉升复位
  const atkSingle = baseDur * 0.55;
  const atkDur = atkSingle * 2;
  const atkMorph = buildScaledMorphTracks(0.55, 2);
  const atkTimes = [0, atkDur * 0.28, atkDur * 0.56, atkDur * 0.82, atkDur];
  const atkPos = [
    0, sy, 0,
    0, sy + heightY * 0.16, -lenZ * 0.24, // 腾空蓄力且保持在黄金画面内
    0, sy - heightY * 0.28, lenZ * 0.68,  // 大幅度俯冲猛击目标！
    0, sy + heightY * 0.08, lenZ * 0.15,  // 掠过拉起
    0, sy, 0,
  ];
  const atkQuat: number[] = [];
  for (const pitch of [0, -0.35, 0.58, -0.15, 0]) {
    e.set(pitch, 0, 0);
    q.setFromEuler(e);
    atkQuat.push(q.x, q.y, q.z, q.w);
  }
  const attackClip = new THREE.AnimationClip('Dive_Attack', atkDur, [
    ...atkMorph,
    new THREE.VectorKeyframeTrack('Bird_Spine.position', atkTimes, atkPos),
    new THREE.QuaternionKeyframeTrack('Bird_Spine.quaternion', atkTimes, atkQuat),
  ]);

  // 5. 受击失衡坠落 (Hit_Fall)
  const fallDur = 1.35;
  const fallTimes = [0, 0.22, 0.75, 1.35];
  const fallPos = [
    0, sy, 0,
    0, sy + heightY * 0.22, -lenZ * 0.18,
    0, sy * 0.42, -lenZ * 0.06,
    0, sy * 0.15, 0,
  ];
  const fallQuat: number[] = [];
  for (const [rx, ry, rz] of [
    [0, 0, 0],
    [-0.42, 0.18, 0.35],
    [0.22, 0.35, 1.35],
    [0.12, 0.45, 1.65],
  ]) {
    e.set(rx, ry, rz);
    q.setFromEuler(e);
    fallQuat.push(q.x, q.y, q.z, q.w);
  }
  const fallClip = new THREE.AnimationClip('Hit_Fall', fallDur, [
    new THREE.VectorKeyframeTrack('Bird_Spine.position', fallTimes, fallPos),
    new THREE.QuaternionKeyframeTrack('Bird_Spine.quaternion', fallTimes, fallQuat),
  ]);

  return [idleClip, glideClip, sprintClip, attackClip, fallClip];
}

function expandMarineSkeletalClips(
  scene: THREE.Group,
  baseSwimClip: THREE.AnimationClip
): THREE.AnimationClip[] {
  const cruiseClip = baseSwimClip.clone();
  cruiseClip.name = 'Swim_Cruise';

  // 1. 悬停呼吸待机 (Idle_Hover)
  const idleTracks = baseSwimClip.tracks.map((track) => {
    const cloned = track.clone();
    for (let i = 0; i < cloned.times.length; i++) cloned.times[i] *= 1.6;
    if (cloned instanceof THREE.QuaternionKeyframeTrack) {
      const q = new THREE.Quaternion();
      const idQ = new THREE.Quaternion();
      for (let i = 0; i < cloned.values.length; i += 4) {
        q.set(cloned.values[i], cloned.values[i + 1], cloned.values[i + 2], cloned.values[i + 3]);
        idQ.identity().slerp(q, 0.42);
        cloned.values[i] = idQ.x;
        cloned.values[i + 1] = idQ.y;
        cloned.values[i + 2] = idQ.z;
        cloned.values[i + 3] = idQ.w;
      }
    }
    return cloned;
  });
  const idleClip = new THREE.AnimationClip('Idle_Hover', baseSwimClip.duration * 1.6, idleTracks);

  // 2. 极速冲刺游动 (Fast_Swim / 奔跑)
  const fastScale = 0.52;
  const fastTracks = baseSwimClip.tracks.map((track) => {
    const cloned = track.clone();
    for (let i = 0; i < cloned.times.length; i++) cloned.times[i] *= fastScale;
    return cloned;
  });
  const fastClip = new THREE.AnimationClip('Fast_Swim', baseSwimClip.duration * fastScale, fastTracks);

  // 查找根骨骼并严格按局部骨骼空间尺度计算突袭位移（修复 Armature 100x 缩放导致突袭飞出画面的问题）
  let rootBone: THREE.Bone | null = null;
  scene.traverse((obj) => {
    if (!rootBone && (obj as THREE.Bone).isBone && !(obj.parent && (obj.parent as THREE.Bone).isBone)) {
      rootBone = obj as THREE.Bone;
    }
  });

  const clips: THREE.AnimationClip[] = [idleClip, cruiseClip, fastClip];

  if (rootBone) {
    const rb = rootBone as THREE.Bone;
    scene.updateMatrixWorld(true);
    const worldBox = new THREE.Box3().setFromObject(scene);
    const worldSize = worldBox.getSize(new THREE.Vector3());
    const worldBodyLen = Math.max(0.2, worldSize.x, worldSize.y, worldSize.z);

    // 将世界体长换算回根骨骼父节点（Armature）的局部尺度
    const parentWorldScale = new THREE.Vector3(1, 1, 1);
    if (rb.parent) rb.parent.getWorldScale(parentWorldScale);
    const scaleFactor = Math.max(0.001, parentWorldScale.y, parentWorldScale.z);
    const localBodyLen = worldBodyLen / scaleFactor;

    // 判断 Armature 是否为 Blender -90° X 轴旋转（若是，则局部 +Y 对应世界后/前轴，局部 +Z 对应世界上下轴）
    const forwardWorldInLocal = new THREE.Vector3(0, 0, 1);
    const upWorldInLocal = new THREE.Vector3(0, 1, 0);
    if (rb.parent) {
      const invQ = rb.parent.getWorldQuaternion(new THREE.Quaternion()).invert();
      forwardWorldInLocal.applyQuaternion(invQ).normalize();
      upWorldInLocal.applyQuaternion(invQ).normalize();
    }

    const basePos = rb.position.clone();
    const baseQuat = rb.quaternion.clone();

    // 3. 蓄力突袭撕咬攻击 (Attack_Lunge)：保留高频摆尾脊椎动画 + 蓄力后缩 + 猛烈前扑冲刺！
    const atkScale = 0.65;
    const atkDur = baseSwimClip.duration * atkScale;
    const spineSwimTracks = baseSwimClip.tracks
      .filter((tr) => !tr.name.startsWith(`${rb.name}.position`))
      .map((tr) => {
        const cloned = tr.clone();
        for (let i = 0; i < cloned.times.length; i++) cloned.times[i] *= atkScale;
        return cloned;
      });

    const p0 = basePos.clone();
    const pWindup = basePos
      .clone()
      .addScaledVector(forwardWorldInLocal, -localBodyLen * 0.28)
      .addScaledVector(upWorldInLocal, -localBodyLen * 0.05);
    const pStrike = basePos
      .clone()
      .addScaledVector(forwardWorldInLocal, localBodyLen * 0.68)
      .addScaledVector(upWorldInLocal, localBodyLen * 0.08);
    const pRecover = basePos.clone().addScaledVector(forwardWorldInLocal, localBodyLen * 0.14);

    const atkTimes = [0, atkDur * 0.3, atkDur * 0.56, atkDur * 0.82, atkDur];
    const atkPos = [
      p0.x, p0.y, p0.z,
      pWindup.x, pWindup.y, pWindup.z,
      pStrike.x, pStrike.y, pStrike.z,
      pRecover.x, pRecover.y, pRecover.z,
      p0.x, p0.y, p0.z,
    ];

    clips.push(
      new THREE.AnimationClip('Attack_Lunge', atkDur, [
        ...spineSwimTracks,
        new THREE.VectorKeyframeTrack(`${rb.name}.position`, atkTimes, atkPos),
      ])
    );

    // 4. 受击翻滚沉没 (Death_Sink)
    const deathDur = 1.45;
    const dTimes = [0, 0.25, 0.85, 1.45];
    const pHit = basePos
      .clone()
      .addScaledVector(forwardWorldInLocal, -localBodyLen * 0.12)
      .addScaledVector(upWorldInLocal, localBodyLen * 0.06);
    const pSink1 = basePos.clone().addScaledVector(upWorldInLocal, -localBodyLen * 0.12);
    const pSink2 = basePos.clone().addScaledVector(upWorldInLocal, -localBodyLen * 0.22);

    const dPos = [
      p0.x, p0.y, p0.z,
      pHit.x, pHit.y, pHit.z,
      pSink1.x, pSink1.y, pSink1.z,
      pSink2.x, pSink2.y, pSink2.z,
    ];

    const dQuat: number[] = [];
    const rotQ = new THREE.Quaternion();
    for (const rollAngle of [0, -0.35, 1.75, 2.95]) {
      rotQ.setFromAxisAngle(forwardWorldInLocal, rollAngle);
      const finalQ = baseQuat.clone().premultiply(rotQ);
      dQuat.push(finalQ.x, finalQ.y, finalQ.z, finalQ.w);
    }

    clips.push(
      new THREE.AnimationClip('Death_Sink', deathDur, [
        new THREE.VectorKeyframeTrack(`${rb.name}.position`, dTimes, dPos),
        new THREE.QuaternionKeyframeTrack(`${rb.name}.quaternion`, dTimes, dQuat),
      ])
    );
  }

  return clips;
}
