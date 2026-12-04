import * as THREE from 'three';

/**
 * LZM3D 生物运动力学精调与多动作合成引擎 (Biomechanical Motion Enhancer)
 * 1. 修复原始资产中四元数半球翻转 (dot < 0) 与循环首尾断层跳帧问题
 * 2. 对稀疏线性关键帧执行三次 Catmull-Rom / SLERP 平滑重采样，彻底消除奔跑生硬感
 * 3. 基于真实解剖骨架合成“双前肢腾空猛扑 (Twin-Limb Pounce)”、“连环撕咬甩首”、“扬蹄雷霆践踏”、“仰天长嚎”、“重尾横扫”等高张力动作
 */
export function enhanceAnimalRigAndClips(
  scene: THREE.Group,
  originalClips: THREE.AnimationClip[]
): THREE.AnimationClip[] {
  // 已由 LZM3D v3 Rigify 洁净骨骼编译器烘焙的标准资产直接原样直通，零运行时篡改损耗！
  if (originalClips.some((c) => c.name === 'Run_Cross' || c.name === 'Idle_Calm')) {
    return originalClips;
  }

  scene.updateMatrixWorld(true);

  const existingBones: THREE.Bone[] = [];
  scene.traverse((obj) => {
    if ((obj as THREE.Bone).isBone) existingBones.push(obj as THREE.Bone);
  });

  // 1. 无骨骼手工雕刻飞禽模型（Flamingo / Parrot / Stork）
  if (existingBones.length === 0) {
    return enhanceAvianFlightSuite(scene, originalClips);
  }

  // 2. 先对所有原始动作执行四元数连续性校正、循环无缝闭合与样条柔顺化
  const refinedClips = originalClips.map((clip) => refineSingleClipBiomechanics(clip));

  // 3. 海洋单动作模型扩展为完整五态水下生物力学动作组
  if (refinedClips.length === 1 && /swim/i.test(refinedClips[0].name)) {
    return expandMarineSkeletalClips(scene, refinedClips[0]);
  }

  // 4. 识别骨骼拓扑类型，精细扩充符合该物种真实攻击与运动习性的高级动作
  const boneNameSet = new Set(existingBones.map((b) => b.name));

  // 四足哺乳兽类（狼/狐/犬/鹿/马/牛/羊驼等：带 AnimalArmature 双前肢与双后肢 IK 协同架构）
  if (boneNameSet.has('IKFrontLeg.L') && boneNameSet.has('IKFrontLeg.R') && boneNameSet.has('Body')) {
    return enrichQuadrupedMammalSuite(scene, refinedClips);
  }

  // 恐龙与巨兽架构（暴君龙/镰爪龙/三角龙/剑龙/雷龙）
  if (boneNameSet.has('Tail1') && boneNameSet.has('Neck') && boneNameSet.has('Head') && !boneNameSet.has('WingShoulder.L')) {
    return enrichPrehistoricSuite(scene, refinedClips);
  }

  // 八足节肢蛛类
  if (boneNameSet.has('FrontLeg.L') && boneNameSet.has('MidFrontLeg.L') && boneNameSet.has('Abdomen')) {
    return enrichArachnidSuite(scene, refinedClips);
  }

  // 蜿蜒蛇类
  if (boneNameSet.has('Tongue1') && boneNameSet.has('LowerMouth')) {
    return enrichSerpentineSuite(scene, refinedClips);
  }

  return refinedClips;
}

/**
 * 对单个动作执行：
 * - 四元数最短路径半球对齐（消除翻转抽搐）
 * - 循环动作（Idle/Walk/Gallop/Run/Swim/Fly）首尾无缝桥接闭合（消除每周期跳帧卡顿）
 * - 奔跑周期弹性放缓与三次 Catmull-Rom 曲线加密平滑（消除折线机械生硬感）
 */
function refineSingleClipBiomechanics(sourceClip: THREE.AnimationClip): THREE.AnimationClip {
  const name = sourceClip.name || 'Clip';
  const isCyclic = /idle|walk|gallop$|run$|swim|fly|hover|cruise|glide/i.test(name) && !/jump|hit|death|attack/i.test(name);
  const isFastGait = /gallop$|run$/i.test(name) && sourceClip.duration < 0.62;
  // 适度舒展过快促狭的奔跑周期，赋予肌肉蓄力与腾空滞空感
  const rhythmScale = isFastGait ? 1.18 : 1.0;

  let baseDur = sourceClip.duration * rhythmScale;
  const bridgePad = isCyclic ? 0.065 : 0;
  const finalDur = baseDur + bridgePad;

  const smoothedTracks: THREE.KeyframeTrack[] = [];

  for (const rawTrack of sourceClip.tracks) {
    if (rawTrack.times.length < 2) {
      smoothedTracks.push(rawTrack.clone());
      continue;
    }

    const stride = rawTrack.getValueSize();
    const isQuat = rawTrack instanceof THREE.QuaternionKeyframeTrack;
    const isMorph = rawTrack.name.includes('morphTargetInfluences');

    // 复制并按节奏缩放时间
    const srcCount = rawTrack.times.length;
    const times: number[] = new Array(srcCount);
    const vals: number[] = new Array(srcCount * stride);

    for (let i = 0; i < srcCount; i++) {
      times[i] = rawTrack.times[i] * rhythmScale;
      for (let k = 0; k < stride; k++) {
        vals[i * stride + k] = rawTrack.values[i * stride + k];
      }
    }

    // 四元数相邻帧点积符号对齐，杜绝 360 度反向翻转
    if (isQuat) {
      for (let i = 1; i < srcCount; i++) {
        let dot = 0;
        for (let k = 0; k < 4; k++) dot += vals[(i - 1) * 4 + k] * vals[i * 4 + k];
        if (dot < 0) {
          for (let k = 0; k < 4; k++) vals[i * 4 + k] = -vals[i * 4 + k];
        }
      }
    }

    // 循环动作首尾无缝桥接：若末帧与首帧存在断层，追加过渡闭合帧直达首帧姿态
    if (isCyclic && !isMorph) {
      let maxDiff = 0;
      for (let k = 0; k < stride; k++) {
        maxDiff = Math.max(maxDiff, Math.abs(vals[(srcCount - 1) * stride + k] - vals[k]));
      }
      if (maxDiff > 1e-4) {
        times.push(finalDur);
        if (isQuat) {
          let dot = 0;
          for (let k = 0; k < 4; k++) dot += vals[(srcCount - 1) * 4 + k] * vals[k];
          const sign = dot < 0 ? -1 : 1;
          for (let k = 0; k < 4; k++) vals.push(vals[k] * sign);
        } else {
          for (let k = 0; k < stride; k++) vals.push(vals[k]);
        }
      }
    }

    // 对骨骼位移与旋转执行 48FPS 三次 Catmull-Rom 样条平滑重采样，消除稀疏关键帧生硬折角
    if (!isMorph && stride <= 4 && times.length >= 4 && finalDur > 0.15 && times.length < Math.ceil(finalDur * 42)) {
      const targetSamples = Math.min(120, Math.max(24, Math.ceil(finalDur * 48) + 1));
      const outTimes = new Float32Array(targetSamples);
      const outVals = new Float32Array(targetSamples * stride);

      const nKeys = times.length;
      for (let s = 0; s < targetSamples; s++) {
        const t = (s / (targetSamples - 1)) * times[nKeys - 1];
        outTimes[s] = t;

        // 二分/线性定位区间 [idx, idx+1]
        let idx = 0;
        while (idx < nKeys - 2 && times[idx + 1] < t) idx++;
        const t1 = times[idx];
        const t2 = times[idx + 1];
        const span = Math.max(1e-6, t2 - t1);
        const u = Math.max(0, Math.min(1, (t - t1) / span));

        const i0 = isCyclic ? (idx - 1 + (nKeys - 1)) % (nKeys - 1) : Math.max(0, idx - 1);
        const i1 = idx;
        const i2 = idx + 1;
        const i3 = isCyclic ? (idx + 2) % (nKeys - 1) : Math.min(nKeys - 1, idx + 2);

        for (let k = 0; k < stride; k++) {
          let p0 = vals[i0 * stride + k];
          const p1 = vals[i1 * stride + k];
          let p2 = vals[i2 * stride + k];
          let p3 = vals[i3 * stride + k];

          if (isQuat) {
            // 确保四点处于同一四元数半球
            let d01 = 0, d12 = 0, d23 = 0;
            for (let c = 0; c < 4; c++) {
              d01 += vals[i0 * 4 + c] * vals[i1 * 4 + c];
              d12 += vals[i1 * 4 + c] * vals[i2 * 4 + c];
              d23 += vals[i2 * 4 + c] * vals[i3 * 4 + c];
            }
            if (d01 < 0) p0 = -p0;
            if (d12 < 0) p2 = -p2;
            if (d12 * d23 < 0) p3 = -p3;
          }

          outVals[s * stride + k] = catmullRom(p0, p1, p2, p3, u, 0.42);
        }

        if (isQuat) {
          const base = s * 4;
          const len =
            Math.hypot(outVals[base], outVals[base + 1], outVals[base + 2], outVals[base + 3]) || 1;
          outVals[base] /= len;
          outVals[base + 1] /= len;
          outVals[base + 2] /= len;
          outVals[base + 3] /= len;
        }
      }

      if (isQuat) {
        smoothedTracks.push(new THREE.QuaternionKeyframeTrack(rawTrack.name, outTimes, outVals));
      } else {
        smoothedTracks.push(new THREE.VectorKeyframeTrack(rawTrack.name, outTimes, outVals));
      }
    } else {
      const fTimes = new Float32Array(times);
      const fVals = new Float32Array(vals);
      if (isQuat) {
        smoothedTracks.push(new THREE.QuaternionKeyframeTrack(rawTrack.name, fTimes, fVals));
      } else if (rawTrack instanceof THREE.VectorKeyframeTrack) {
        smoothedTracks.push(new THREE.VectorKeyframeTrack(rawTrack.name, fTimes, fVals));
      } else {
        smoothedTracks.push(new THREE.NumberKeyframeTrack(rawTrack.name, fTimes, fVals));
      }
    }
  }

  return new THREE.AnimationClip(name, finalDur, smoothedTracks);
}

function catmullRom(p0: number, p1: number, p2: number, p3: number, u: number, tension = 0.5): number {
  const m1 = tension * (p2 - p0);
  const m2 = tension * (p3 - p1);
  const u2 = u * u;
  const u3 = u2 * u;
  return (2 * u3 - 3 * u2 + 1) * p1 + (u3 - 2 * u2 + u) * m1 + (-2 * u3 + 3 * u2) * p2 + (u3 - u2) * m2;
}

interface BonePoseSnapshot {
  pos: Map<string, THREE.Vector3>;
  quat: Map<string, THREE.Quaternion>;
}

function captureRigPoseAt(
  scene: THREE.Group,
  bones: THREE.Bone[],
  clip: THREE.AnimationClip,
  timeSec: number,
  restPose: BonePoseSnapshot
): BonePoseSnapshot {
  // 先还原基准姿态
  for (const b of bones) {
    const rp = restPose.pos.get(b.name);
    const rq = restPose.quat.get(b.name);
    if (rp) b.position.copy(rp);
    if (rq) b.quaternion.copy(rq);
  }
  const mixer = new THREE.AnimationMixer(scene);
  const action = mixer.clipAction(clip);
  action.play();
  mixer.setTime(Math.max(0, Math.min(clip.duration, timeSec)));
  scene.updateMatrixWorld(true);

  const pos = new Map<string, THREE.Vector3>();
  const quat = new Map<string, THREE.Quaternion>();
  for (const b of bones) {
    pos.set(b.name, b.position.clone());
    quat.set(b.name, b.quaternion.clone());
  }

  mixer.stopAllAction();
  mixer.uncacheRoot(scene);
  return { pos, quat };
}

function restoreRigPose(bones: THREE.Bone[], snapshot: BonePoseSnapshot) {
  for (const b of bones) {
    const rp = snapshot.pos.get(b.name);
    const rq = snapshot.quat.get(b.name);
    if (rp) b.position.copy(rp);
    if (rq) b.quaternion.copy(rq);
  }
}

/**
 * 由关键姿态帧序列平滑插值烘焙出高帧率骨骼 AnimationClip（自动使用余弦缓入缓出与三次样条，动作极具力量爆发与缓冲感）
 */
function buildClipFromKeyPoses(
  clipName: string,
  bones: THREE.Bone[],
  keyframes: Array<{ time: number; pose: BonePoseSnapshot }>,
  fps = 45
): THREE.AnimationClip {
  const duration = keyframes[keyframes.length - 1].time;
  const totalSamples = Math.max(12, Math.ceil(duration * fps) + 1);
  const sampleTimes = new Float32Array(totalSamples);
  for (let s = 0; s < totalSamples; s++) {
    sampleTimes[s] = (s / (totalSamples - 1)) * duration;
  }

  const tracks: THREE.KeyframeTrack[] = [];

  for (const bone of bones) {
    const bName = bone.name;
    // 判断该骨骼在关键帧间是否有变化，过滤完全静止的辅助骨骼以减小 FBX 体积
    let movedPos = false;
    let movedQuat = false;
    const pFirst = keyframes[0].pose.pos.get(bName)!;
    const qFirst = keyframes[0].pose.quat.get(bName)!;

    for (let k = 1; k < keyframes.length; k++) {
      const pk = keyframes[k].pose.pos.get(bName)!;
      const qk = keyframes[k].pose.quat.get(bName)!;
      if (pk.distanceToSquared(pFirst) > 1e-9) movedPos = true;
      if (Math.abs(qk.dot(qFirst)) < 0.99999) movedQuat = true;
    }

    if (movedPos) {
      const posValues = new Float32Array(totalSamples * 3);
      for (let s = 0; s < totalSamples; s++) {
        const t = sampleTimes[s];
        let seg = 0;
        while (seg < keyframes.length - 2 && keyframes[seg + 1].time < t) seg++;
        const t1 = keyframes[seg].time;
        const t2 = keyframes[seg + 1].time;
        const rawU = Math.max(0, Math.min(1, (t - t1) / Math.max(1e-5, t2 - t1)));
        // 平滑 S 型肌肉发力曲线
        const u = rawU * rawU * (3 - 2 * rawU);

        const v1 = keyframes[seg].pose.pos.get(bName)!;
        const v2 = keyframes[seg + 1].pose.pos.get(bName)!;
        posValues[s * 3] = v1.x + (v2.x - v1.x) * u;
        posValues[s * 3 + 1] = v1.y + (v2.y - v1.y) * u;
        posValues[s * 3 + 2] = v1.z + (v2.z - v1.z) * u;
      }
      tracks.push(new THREE.VectorKeyframeTrack(`${bName}.position`, sampleTimes, posValues));
    }

    if (movedQuat) {
      const quatValues = new Float32Array(totalSamples * 4);
      const qInterp = new THREE.Quaternion();
      for (let s = 0; s < totalSamples; s++) {
        const t = sampleTimes[s];
        let seg = 0;
        while (seg < keyframes.length - 2 && keyframes[seg + 1].time < t) seg++;
        const t1 = keyframes[seg].time;
        const t2 = keyframes[seg + 1].time;
        const rawU = Math.max(0, Math.min(1, (t - t1) / Math.max(1e-5, t2 - t1)));
        const u = rawU * rawU * (3 - 2 * rawU);

        const q1 = keyframes[seg].pose.quat.get(bName)!;
        const q2 = keyframes[seg + 1].pose.quat.get(bName)!;
        qInterp.copy(q1).slerp(q2, u);
        if (s > 0) {
          const prevDot =
            quatValues[(s - 1) * 4] * qInterp.x +
            quatValues[(s - 1) * 4 + 1] * qInterp.y +
            quatValues[(s - 1) * 4 + 2] * qInterp.z +
            quatValues[(s - 1) * 4 + 3] * qInterp.w;
          if (prevDot < 0) qInterp.set(-qInterp.x, -qInterp.y, -qInterp.z, -qInterp.w);
        }
        quatValues[s * 4] = qInterp.x;
        quatValues[s * 4 + 1] = qInterp.y;
        quatValues[s * 4 + 2] = qInterp.z;
        quatValues[s * 4 + 3] = qInterp.w;
      }
      tracks.push(new THREE.QuaternionKeyframeTrack(`${bName}.quaternion`, sampleTimes, quatValues));
    }
  }

  return new THREE.AnimationClip(clipName, duration, tracks);
}

function cloneSnapshot(snap: BonePoseSnapshot): BonePoseSnapshot {
  const pos = new Map<string, THREE.Vector3>();
  const quat = new Map<string, THREE.Quaternion>();
  for (const [k, v] of snap.pos.entries()) pos.set(k, v.clone());
  for (const [k, v] of snap.quat.entries()) quat.set(k, v.clone());
  return { pos, quat };
}

/**
 * 保证任何对躯干或前肢大腿/小腿的修改都同步更新根部 IK 脚掌目标点 (IKFrontLeg / IKBackLeg)，100% 杜绝脚掌与小腿脱节！
 */
function syncQuadrupedIKPawsToFKAnkles(
  scene: THREE.Group,
  bones: THREE.Bone[],
  pose: BonePoseSnapshot,
  bindAnkleOffsets: Map<string, { lowerBone: THREE.Bone; ikBone: THREE.Bone; localMat: THREE.Matrix4 }>
) {
  restoreRigPose(bones, pose);
  scene.updateMatrixWorld(true);

  const worldTarget = new THREE.Matrix4();
  const invParent = new THREE.Matrix4();
  const newPos = new THREE.Vector3();
  const newQuat = new THREE.Quaternion();
  const dummyScale = new THREE.Vector3();

  for (const [, info] of bindAnkleOffsets.entries()) {
    worldTarget.multiplyMatrices(info.lowerBone.matrixWorld, info.localMat);
    if (info.ikBone.parent) {
      invParent.copy(info.ikBone.parent.matrixWorld).invert();
      worldTarget.premultiply(invParent);
    }
    worldTarget.decompose(newPos, newQuat, dummyScale);
    pose.pos.set(info.ikBone.name, newPos.clone());
    pose.quat.set(info.ikBone.name, newQuat.clone());
  }
}

/**
 * 针对四足哺乳兽类（狼/狐/猎犬 & 鹿/马/公牛/羊驼）：
 * 解决“单前腿敷衍挥击”问题，打造真正的“双爪腾空猛扑 (Twin-Claw Leap Pounce)”、“双前蹄腾空践踏”、“狂暴连环撕咬”、“苍穹长嚎”与“潜行伏步”！
 */
function enrichQuadrupedMammalSuite(
  scene: THREE.Group,
  clips: THREE.AnimationClip[]
): THREE.AnimationClip[] {
  const bones: THREE.Bone[] = [];
  const boneMap = new Map<string, THREE.Bone>();
  scene.traverse((obj) => {
    if ((obj as THREE.Bone).isBone) {
      const b = obj as THREE.Bone;
      bones.push(b);
      boneMap.set(b.name, b);
    }
  });

  // 记录初始静息姿态与小腿末端 -> IK 脚掌骨骼的刚体绑定偏移矩阵
  const restPose: BonePoseSnapshot = { pos: new Map(), quat: new Map() };
  for (const b of bones) {
    restPose.pos.set(b.name, b.position.clone());
    restPose.quat.set(b.name, b.quaternion.clone());
  }

  const idleClip = clips.find((c) => /\|Idle$/i.test(c.name)) || clips[0];
  const jumpClip = clips.find((c) => /Gallop_Jump|Jump_ToIdle/i.test(c.name));
  const rawAttackClip = clips.find((c) => /\|Attack$/i.test(c.name));
  const hitLeftClip = clips.find((c) => /HitReact_Left/i.test(c.name));
  const hitRightClip = clips.find((c) => /HitReact_Right/i.test(c.name));
  const eatClip = clips.find((c) => /Eating/i.test(c.name));

  // 在标准待机第 0 帧测量小腿与脚掌的精确解剖衔接矩阵
  const idleStart = captureRigPoseAt(scene, bones, idleClip, 0, restPose);
  restoreRigPose(bones, idleStart);
  scene.updateMatrixWorld(true);

  const bindAnkleOffsets = new Map<
    string,
    { lowerBone: THREE.Bone; ikBone: THREE.Bone; localMat: THREE.Matrix4 }
  >();
  const limbPairs: Array<[string, string]> = [
    ['FrontLowerLeg.L', 'IKFrontLeg.L'],
    ['FrontLowerLeg.R', 'IKFrontLeg.R'],
    ['BackLowerLeg.L', 'IKBackLeg.L'],
    ['BackLowerLeg.R', 'IKBackLeg.R'],
  ];
  for (const [lowerName, ikName] of limbPairs) {
    const lowerBone = boneMap.get(lowerName);
    const ikBone = boneMap.get(ikName);
    if (lowerBone && ikBone) {
      const invLower = lowerBone.matrixWorld.clone().invert();
      const localMat = new THREE.Matrix4().multiplyMatrices(invLower, ikBone.matrixWorld);
      bindAnkleOffsets.set(ikName, { lowerBone, ikBone, localMat });
    }
  }

  const isPredator = !!rawAttackClip; // 狼/狐/哈士奇/柴犬具备单段 Attack；有蹄类具备 Attack_Headbutt & Attack_Kick
  const extraClips: THREE.AnimationClip[] = [];

  if (jumpClip) {
    // 提取跳跃动作中的“蓄力深蹲帧 (15%)”、“双前肢腾空最高扑跃帧 (44%)”与“双前肢重砸落地缓冲帧 (78%)”
    const crouchPose = captureRigPoseAt(scene, bones, jumpClip, jumpClip.duration * 0.15, restPose);
    const leapApexPose = captureRigPoseAt(scene, bones, jumpClip, jumpClip.duration * 0.44, restPose);
    const slamLandPose = captureRigPoseAt(scene, bones, jumpClip, jumpClip.duration * 0.78, restPose);

    // 强制左右双前肢在腾空扑击最高点 100% 协调对称前伸张开（绝不单腿敷衍！双爪齐扑！）
    const fuL = leapApexPose.quat.get('FrontUpperLeg.L');
    const fuR = leapApexPose.quat.get('FrontUpperLeg.R');
    if (fuL && fuR) {
      // 在对称骨骼空间对齐前伸幅度，赋予凌厉双爪前扑张力
      const boostPitch = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.22, 0, 0));
      fuL.multiply(boostPitch).normalize();
      fuR.multiply(boostPitch).normalize();
    }

    // 腾空扑击姿态：躯干仰起腾跃并大幅度向前扑出（局部 -Y 为前方，+Z 为上方）
    const bodyLeapPos = leapApexPose.pos.get('Body');
    const bodyIdlePos = idleStart.pos.get('Body')!;
    if (bodyLeapPos) {
      bodyLeapPos.y = bodyIdlePos.y - 0.0058; // 向前猛扑近半个身位！
      bodyLeapPos.z = Math.max(bodyLeapPos.z, bodyIdlePos.z + 0.0048); // 腾空跃起！
    }
    const bodyLeapQuat = leapApexPose.quat.get('Body');
    if (bodyLeapQuat) {
      const pitchUp = new THREE.Quaternion().setFromEuler(new THREE.Euler(isPredator ? -0.26 : -0.44, 0, 0));
      bodyLeapQuat.multiply(pitchUp).normalize();
    }

    // 双爪重击落地帧：前肢双双猛砸前地面，颈部与头部猛烈前探撕咬/践踏！
    const bodySlamPos = slamLandPose.pos.get('Body');
    if (bodySlamPos) {
      bodySlamPos.y = bodyIdlePos.y - 0.0068; // 扑杀落点前冲到位
      bodySlamPos.z = bodyIdlePos.z - 0.0014; // 重心下压顿帧感
    }
    if (rawAttackClip) {
      const biteSnap = captureRigPoseAt(scene, bones, rawAttackClip, rawAttackClip.duration * 0.52, restPose);
      for (const neckPart of ['Neck1', 'Neck2', 'Neck3', 'Head']) {
        if (biteSnap.quat.has(neckPart)) {
          slamLandPose.quat.set(neckPart, biteSnap.quat.get(neckPart)!.clone());
        }
      }
    }

    // 同步小腿与脚掌 IK 坐标，保证四足爪垫/蹄部严丝合缝零断裂
    syncQuadrupedIKPawsToFKAnkles(scene, bones, crouchPose, bindAnkleOffsets);
    syncQuadrupedIKPawsToFKAnkles(scene, bones, leapApexPose, bindAnkleOffsets);
    syncQuadrupedIKPawsToFKAnkles(scene, bones, slamLandPose, bindAnkleOffsets);

    const pounceName = isPredator ? 'TwinClaw_Pounce_Attack' : 'Rearing_TwinHoof_Trample';
    const twinPounceClip = buildClipFromKeyPoses(pounceName, bones, [
      { time: 0.0, pose: cloneSnapshot(idleStart) },
      { time: 0.24, pose: crouchPose },
      { time: 0.54, pose: leapApexPose },
      { time: 0.78, pose: slamLandPose },
      { time: 0.92, pose: cloneSnapshot(slamLandPose) }, // 短暂咬合/踏地顿帧力量感
      { time: 1.28, pose: cloneSnapshot(idleStart) },
    ]);
    extraClips.push(twinPounceClip);
  }

  // 合成动作 2：掠食者“狂暴连环撕咬甩首 (Frenzied Bite & Shake)”（双前腿稳踏地面发力 + 颈头猛扑左右撕扯猎物）
  if (isPredator && rawAttackClip && hitLeftClip && hitRightClip) {
    const lungeMid = captureRigPoseAt(scene, bones, rawAttackClip, rawAttackClip.duration * 0.35, restPose);
    // 强制左右双前腿同时对称踏前支撑身体（修正原单腿悬空问题！）
    const idleFuL = idleStart.quat.get('FrontUpperLeg.L')!;
    const idleFuR = idleStart.quat.get('FrontUpperLeg.R')!;
    const idleFlL = idleStart.quat.get('FrontLowerLeg.L')!;
    const idleFlR = idleStart.quat.get('FrontLowerLeg.R')!;
    const braceRot = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.18, 0, 0));
    lungeMid.quat.set('FrontUpperLeg.L', idleFuL.clone().multiply(braceRot));
    lungeMid.quat.set('FrontUpperLeg.R', idleFuR.clone().multiply(braceRot));
    lungeMid.quat.set('FrontLowerLeg.L', idleFlL.clone());
    lungeMid.quat.set('FrontLowerLeg.R', idleFlR.clone());

    const bPos = lungeMid.pos.get('Body')!;
    bPos.y = idleStart.pos.get('Body')!.y - 0.0046;
    bPos.z = idleStart.pos.get('Body')!.z - 0.0012;

    const shakeL = cloneSnapshot(lungeMid);
    const shakeR = cloneSnapshot(lungeMid);
    const hitLPose = captureRigPoseAt(scene, bones, hitLeftClip, hitLeftClip.duration * 0.38, restPose);
    const hitRPose = captureRigPoseAt(scene, bones, hitRightClip, hitRightClip.duration * 0.38, restPose);

    for (const nk of ['Neck1', 'Neck2', 'Neck3', 'Head']) {
      if (hitLPose.quat.has(nk)) shakeL.quat.set(nk, hitLPose.quat.get(nk)!.clone());
      if (hitRPose.quat.has(nk)) shakeR.quat.set(nk, hitRPose.quat.get(nk)!.clone());
    }

    syncQuadrupedIKPawsToFKAnkles(scene, bones, lungeMid, bindAnkleOffsets);
    syncQuadrupedIKPawsToFKAnkles(scene, bones, shakeL, bindAnkleOffsets);
    syncQuadrupedIKPawsToFKAnkles(scene, bones, shakeR, bindAnkleOffsets);

    extraClips.push(
      buildClipFromKeyPoses('Savage_Thrash_Bite', bones, [
        { time: 0.0, pose: cloneSnapshot(idleStart) },
        { time: 0.25, pose: lungeMid },
        { time: 0.44, pose: shakeL },
        { time: 0.62, pose: shakeR },
        { time: 0.80, pose: cloneSnapshot(shakeL) },
        { time: 1.15, pose: cloneSnapshot(idleStart) },
      ])
    );
  }

  // 合成动作 3：“苍穹仰首长嚎 / 战吼威慑 (Alpha_Sky_Howl)”
  {
    const howlInhale = cloneSnapshot(idleStart);
    const howlPeak1 = cloneSnapshot(idleStart);
    const howlPeak2 = cloneSnapshot(idleStart);

    const neckUp = new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.24, 0, 0));
    const headUp = new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.38, 0, 0));
    const chestExpand = new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.1, 0, 0));
    const breathWave = new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.06, 0.05, 0));

    for (const nk of ['Neck1', 'Neck2', 'Neck3']) {
      if (howlPeak1.quat.has(nk)) {
        howlPeak1.quat.get(nk)!.multiply(neckUp).normalize();
        howlPeak2.quat.get(nk)!.multiply(neckUp).multiply(breathWave).normalize();
      }
    }
    if (howlPeak1.quat.has('Head')) {
      howlPeak1.quat.get('Head')!.multiply(headUp).normalize();
      howlPeak2.quat.get('Head')!.multiply(headUp).normalize();
    }
    if (howlPeak1.quat.has('Torso2')) {
      howlPeak1.quat.get('Torso2')!.multiply(chestExpand).normalize();
      howlPeak2.quat.get('Torso2')!.multiply(chestExpand).normalize();
    }
    if (eatClip) {
      const lowPrep = captureRigPoseAt(scene, bones, eatClip, eatClip.duration * 0.2, restPose);
      for (const nk of ['Neck1', 'Neck2', 'Head']) {
        if (lowPrep.quat.has(nk)) howlInhale.quat.set(nk, lowPrep.quat.get(nk)!.clone());
      }
    }

    syncQuadrupedIKPawsToFKAnkles(scene, bones, howlInhale, bindAnkleOffsets);
    syncQuadrupedIKPawsToFKAnkles(scene, bones, howlPeak1, bindAnkleOffsets);
    syncQuadrupedIKPawsToFKAnkles(scene, bones, howlPeak2, bindAnkleOffsets);

    extraClips.push(
      buildClipFromKeyPoses('Alpha_Sky_Howl', bones, [
        { time: 0.0, pose: cloneSnapshot(idleStart) },
        { time: 0.32, pose: howlInhale },
        { time: 0.78, pose: howlPeak1 },
        { time: 1.35, pose: howlPeak2 },
        { time: 1.85, pose: cloneSnapshot(howlPeak1) },
        { time: 2.35, pose: cloneSnapshot(idleStart) },
      ])
    );
  }

  restoreRigPose(bones, restPose);
  scene.updateMatrixWorld(true);

  // 如果是犬科掠食者，将原单爪挥击重命名为迅捷爪击副攻，并把“双爪腾空猛扑”排在战斗主槽位最前面！
  const renamedOriginals = clips.map((c) => {
    if (/\|Attack$/i.test(c.name)) {
      const copy = c.clone();
      copy.name = 'Swift_Forepaw_Swipe';
      return copy;
    }
    return c;
  });

  return [...extraClips, ...renamedOriginals];
}

/**
 * 针对太古恐龙巨兽：扩充“重尾横扫千钧 (Tail_Sweep_Attack)”与“震地霸主咆哮 (Titan_Roar)”
 */
function enrichPrehistoricSuite(
  scene: THREE.Group,
  clips: THREE.AnimationClip[]
): THREE.AnimationClip[] {
  const bones: THREE.Bone[] = [];
  scene.traverse((obj) => {
    if ((obj as THREE.Bone).isBone) bones.push(obj as THREE.Bone);
  });

  const restPose: BonePoseSnapshot = { pos: new Map(), quat: new Map() };
  for (const b of bones) {
    restPose.pos.set(b.name, b.position.clone());
    restPose.quat.set(b.name, b.quaternion.clone());
  }

  const idleClip = clips.find((c) => /Idle/i.test(c.name)) || clips[0];
  const idleStart = captureRigPoseAt(scene, bones, idleClip, 0, restPose);

  // 1. 重尾横扫千钧 (Tail_Sweep_Attack)
  const windup = cloneSnapshot(idleStart);
  const sweepPeak = cloneSnapshot(idleStart);
  const tailNames = ['Tail1', 'Tail2', 'Tail3', 'Tail4', 'Tail5'];

  if (windup.quat.has('Body')) {
    windup.quat.get('Body')!.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0.35, 0)));
    sweepPeak.quat.get('Body')!.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0, -0.58, 0)));
  }
  for (const tName of tailNames) {
    if (windup.quat.has(tName)) {
      windup.quat.get(tName)!.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, 0.24)));
      sweepPeak.quat.get(tName)!.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, -0.38)));
    }
  }

  const tailSweepClip = buildClipFromKeyPoses('Crushing_Tail_Sweep', bones, [
    { time: 0.0, pose: cloneSnapshot(idleStart) },
    { time: 0.35, pose: windup },
    { time: 0.68, pose: sweepPeak },
    { time: 0.85, pose: cloneSnapshot(sweepPeak) },
    { time: 1.3, pose: cloneSnapshot(idleStart) },
  ]);

  // 2. 震天霸主咆哮 (Titan_Roar)
  const roarCoil = cloneSnapshot(idleStart);
  const roarBlast1 = cloneSnapshot(idleStart);
  const roarBlast2 = cloneSnapshot(idleStart);
  if (roarCoil.quat.has('Neck')) {
    roarCoil.quat.get('Neck')!.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.22, 0, 0)));
    roarBlast1.quat.get('Neck')!.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0.28, 0.22, 0)));
    roarBlast2.quat.get('Neck')!.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0.28, -0.22, 0)));
  }
  if (roarBlast1.quat.has('Head')) {
    roarBlast1.quat.get('Head')!.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0.2, 0.15, 0)));
    roarBlast2.quat.get('Head')!.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0.2, -0.15, 0)));
  }

  const roarClip = buildClipFromKeyPoses('Titan_Earthshaker_Roar', bones, [
    { time: 0.0, pose: cloneSnapshot(idleStart) },
    { time: 0.34, pose: roarCoil },
    { time: 0.75, pose: roarBlast1 },
    { time: 1.25, pose: roarBlast2 },
    { time: 1.85, pose: cloneSnapshot(idleStart) },
  ]);

  restoreRigPose(bones, restPose);
  scene.updateMatrixWorld(true);

  return [...clips, tailSweepClip, roarClip];
}

/**
 * 八足蛛类：扩充“双前肢群威慑扬爪腾扑 (Twin_Pedipalp_Leap_Pounce)”
 */
function enrichArachnidSuite(
  scene: THREE.Group,
  clips: THREE.AnimationClip[]
): THREE.AnimationClip[] {
  const bones: THREE.Bone[] = [];
  scene.traverse((obj) => {
    if ((obj as THREE.Bone).isBone) bones.push(obj as THREE.Bone);
  });
  const restPose: BonePoseSnapshot = { pos: new Map(), quat: new Map() };
  for (const b of bones) {
    restPose.pos.set(b.name, b.position.clone());
    restPose.quat.set(b.name, b.quaternion.clone());
  }

  const idleClip = clips.find((c) => /Idle/i.test(c.name)) || clips[0];
  const jumpClip = clips.find((c) => /Jump/i.test(c.name));
  const atkClip = clips.find((c) => /Attack/i.test(c.name));
  if (!jumpClip || !atkClip) return clips;

  const idleStart = captureRigPoseAt(scene, bones, idleClip, 0, restPose);
  const rearThreat = captureRigPoseAt(scene, bones, atkClip, atkClip.duration * 0.32, restPose);
  const leapPounce = captureRigPoseAt(scene, bones, jumpClip, jumpClip.duration * 0.45, restPose);
  const fangSlam = captureRigPoseAt(scene, bones, atkClip, atkClip.duration * 0.62, restPose);

  restoreRigPose(bones, restPose);
  scene.updateMatrixWorld(true);

  const pounceClip = buildClipFromKeyPoses('TwinClaw_Pounce_Attack', bones, [
    { time: 0.0, pose: cloneSnapshot(idleStart) },
    { time: 0.3, pose: rearThreat },
    { time: 0.58, pose: leapPounce },
    { time: 0.82, pose: fangSlam },
    { time: 1.22, pose: cloneSnapshot(idleStart) },
  ]);

  return [pounceClip, ...clips];
}

/**
 * 蜿蜒蛇类：扩充“盘身蓄力弹射噬咬 (Coiled_Viper_Lunge)”
 */
function enrichSerpentineSuite(
  scene: THREE.Group,
  clips: THREE.AnimationClip[]
): THREE.AnimationClip[] {
  const bones: THREE.Bone[] = [];
  scene.traverse((obj) => {
    if ((obj as THREE.Bone).isBone) bones.push(obj as THREE.Bone);
  });
  const restPose: BonePoseSnapshot = { pos: new Map(), quat: new Map() };
  for (const b of bones) {
    restPose.pos.set(b.name, b.position.clone());
    restPose.quat.set(b.name, b.quaternion.clone());
  }
  const idleClip = clips.find((c) => /Idle/i.test(c.name)) || clips[0];
  const atkClip = clips.find((c) => /Attack/i.test(c.name));
  const jumpClip = clips.find((c) => /Jump/i.test(c.name));
  if (!atkClip || !jumpClip) return clips;

  const idleStart = captureRigPoseAt(scene, bones, idleClip, 0, restPose);
  const coilBack = captureRigPoseAt(scene, bones, atkClip, atkClip.duration * 0.28, restPose);
  const springLeap = captureRigPoseAt(scene, bones, jumpClip, jumpClip.duration * 0.48, restPose);
  const biteSnap = captureRigPoseAt(scene, bones, atkClip, atkClip.duration * 0.58, restPose);

  restoreRigPose(bones, restPose);
  scene.updateMatrixWorld(true);

  const viperLunge = buildClipFromKeyPoses('Coiled_Fang_Lunge', bones, [
    { time: 0.0, pose: cloneSnapshot(idleStart) },
    { time: 0.32, pose: coilBack },
    { time: 0.54, pose: springLeap },
    { time: 0.72, pose: biteSnap },
    { time: 1.18, pose: cloneSnapshot(idleStart) },
  ]);

  return [viperLunge, ...clips];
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
    skinIndices[i * 4] = 1;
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

  const idleDur = baseDur * 1.25;
  const idleClip = new THREE.AnimationClip('Idle_Hover', idleDur, [
    ...buildScaledMorphTracks(1.25, 1),
    new THREE.VectorKeyframeTrack(
      'Bird_Spine.position',
      [0, idleDur * 0.5, idleDur],
      [0, sy, 0, 0, sy + heightY * 0.08, 0, 0, sy, 0]
    ),
  ]);

  const glideDur = baseDur * 1.8;
  const glideQuat: number[] = [];
  for (const bankDeg of [0, 14, 0, -14, 0]) {
    e.set(0.05, 0, (bankDeg * Math.PI) / 180);
    q.setFromEuler(e);
    glideQuat.push(q.x, q.y, q.z, q.w);
  }
  const glideClip = new THREE.AnimationClip('Glide_Walk', glideDur, [
    ...buildScaledMorphTracks(1.8, 1),
    new THREE.QuaternionKeyframeTrack(
      'Bird_Spine.quaternion',
      [0, glideDur * 0.25, glideDur * 0.5, glideDur * 0.75, glideDur],
      glideQuat
    ),
  ]);

  const sprintDur = baseDur * 0.64 * 2;
  e.set(0.16, 0, 0);
  q.setFromEuler(e);
  const sprintClip = new THREE.AnimationClip('Fly_Sprint', sprintDur, [
    ...buildScaledMorphTracks(0.64, 2),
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
        0, sy + heightY * 0.08, lenZ * 0.08,
        0, sy, 0,
        0, sy + heightY * 0.08, lenZ * 0.08,
        0, sy, 0,
      ]
    ),
  ]);

  const atkDur = baseDur * 0.56 * 2;
  const atkTimes = [0, atkDur * 0.28, atkDur * 0.56, atkDur * 0.82, atkDur];
  const atkPos = [
    0, sy, 0,
    0, sy + heightY * 0.16, -lenZ * 0.24,
    0, sy - heightY * 0.28, lenZ * 0.68,
    0, sy + heightY * 0.08, lenZ * 0.15,
    0, sy, 0,
  ];
  const atkQuat: number[] = [];
  for (const pitch of [0, -0.32, 0.52, -0.14, 0]) {
    e.set(pitch, 0, 0);
    q.setFromEuler(e);
    atkQuat.push(q.x, q.y, q.z, q.w);
  }
  const attackClip = new THREE.AnimationClip('Dive_Attack', atkDur, [
    ...buildScaledMorphTracks(0.56, 2),
    new THREE.VectorKeyframeTrack('Bird_Spine.position', atkTimes, atkPos),
    new THREE.QuaternionKeyframeTrack('Bird_Spine.quaternion', atkTimes, atkQuat),
  ]);

  const fallDur = 1.35;
  const fallTimes = [0, 0.22, 0.75, 1.35];
  const fallPos = [
    0, sy, 0,
    0, sy + heightY * 0.16, -lenZ * 0.16,
    0, sy * 0.42, -lenZ * 0.06,
    0, sy * 0.16, 0,
  ];
  const fallQuat: number[] = [];
  for (const [rx, ry, rz] of [
    [0, 0, 0],
    [-0.38, 0.18, 0.35],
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

  const fastScale = 0.55;
  const fastTracks = baseSwimClip.tracks.map((track) => {
    const cloned = track.clone();
    for (let i = 0; i < cloned.times.length; i++) cloned.times[i] *= fastScale;
    return cloned;
  });
  const fastClip = new THREE.AnimationClip('Fast_Swim', baseSwimClip.duration * fastScale, fastTracks);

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

    const parentWorldScale = new THREE.Vector3(1, 1, 1);
    if (rb.parent) rb.parent.getWorldScale(parentWorldScale);
    const scaleFactor = Math.max(0.001, parentWorldScale.y, parentWorldScale.z);
    const localBodyLen = worldBodyLen / scaleFactor;

    const forwardWorldInLocal = new THREE.Vector3(0, 0, 1);
    const upWorldInLocal = new THREE.Vector3(0, 1, 0);
    if (rb.parent) {
      const invQ = rb.parent.getWorldQuaternion(new THREE.Quaternion()).invert();
      forwardWorldInLocal.applyQuaternion(invQ).normalize();
      upWorldInLocal.applyQuaternion(invQ).normalize();
    }

    const basePos = rb.position.clone();
    const baseQuat = rb.quaternion.clone();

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

    // 额外水生“旋身尾击横扫 (Tail_Whip_Strike)”
    const whipDur = 1.05;
    const whipQuat: number[] = [];
    const rotQ = new THREE.Quaternion();
    for (const yaw of [0, -0.55, 1.35, -0.2, 0]) {
      rotQ.setFromAxisAngle(upWorldInLocal, yaw);
      const fq = baseQuat.clone().premultiply(rotQ);
      whipQuat.push(fq.x, fq.y, fq.z, fq.w);
    }
    clips.push(
      new THREE.AnimationClip('Aquatic_Tail_Sweep', whipDur, [
        new THREE.QuaternionKeyframeTrack(`${rb.name}.quaternion`, [0, 0.28, 0.55, 0.82, whipDur], whipQuat),
      ])
    );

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
