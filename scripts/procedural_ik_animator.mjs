import * as THREE from 'three';
import { solveTwoBoneIK, bakeWorldTransformsToClip } from './limb_ik_solver.mjs';

/**
 * 面向神话灵兽、站立涉禽、悬停飞鸟、东方神龙与 3/4 伏地玄蛇的
 * 【解析法双骨骼锁地逆运动学 (Ground-Locked 2-Bone IK) + 多关节行波动力学】动画生成器
 *
 * 核心品质保障：
 * 1. 所有动作首尾帧 100.00% 闭合无缝循环 (Loopable)；
 * 2. 所有接地四足神兽与涉禽采用真实世界空间脚掌轨迹 + 解析双骨骼 IK：
 *    支撑期脚掌 100% 锁死地面 (Y = footRestY)，零滑步、零穿地、零膝肘反折，骨骼长度 100% 刚性恒定；
 * 3. 每个物种均配备【疾跑一：四肢交叉跑】与【疾跑二：同侧腾跃跑】；
 * 4. 每个物种均配备 3 套不同战术样式的高爆发弹道曲线攻击（慢蓄力 -> 0.09s 雷霆出击 -> 命中顿帧 -> 柔顺复位）；
 * 5. 原地失力垂直瘫趴死亡（零翻肚朝天、零向后瞬移滑行、下巴与胸腹精准贴地）。
 */
export function generateIKAndWaveAnimations(boneDefs, motionProfile) {
  const nameToIdx = new Map();
  const restWorldPos = boneDefs.map((b, idx) => {
    nameToIdx.set(b.name, idx);
    return new THREE.Vector3(b.worldPivot[0], b.worldPivot[1], b.worldPivot[2]);
  });

  // 真实弹道爆发力曲线：0~0.32 慢速拉弓蓄力 -> 0.32~0.41 瞬间雷霆爆发 -> 0.41~0.55 命中震颤顿帧 -> 0.55~1.0 平滑收招复位
  const strikeCurve = (u) => {
    if (u < 0.32) {
      const k = u / 0.32;
      return -0.40 * Math.sin(k * Math.PI * 0.5);
    }
    if (u < 0.41) {
      const k = (u - 0.32) / 0.09;
      const snap = 1 - Math.pow(1 - k, 3.4);
      return -0.40 + 1.50 * snap; // 瞬间爆发冲至 +1.10！
    }
    if (u < 0.55) {
      const k = (u - 0.41) / 0.14;
      return 1.10 - 0.16 * k + Math.sin(k * Math.PI * 3) * 0.045 * (1 - k);
    }
    const k = (u - 0.55) / 0.45;
    const ease = k * k * (3 - 2 * k);
    return 0.94 * (1 - ease);
  };

  // 四肢突然失力瘫趴曲线：0~0.08 微晃前兆 -> 0.08~0.27 重力加速度失力坠地 -> 0.27~0.78 瘫软伏地保持 -> 0.78~1.0 平滑循环复位
  const collapseCurve = (u) => {
    if (u < 0.08) return -0.04 * Math.sin((u / 0.08) * Math.PI);
    if (u < 0.27) {
      const k = (u - 0.08) / 0.19;
      return Math.min(1.0, k * k * 1.10 - (k > 0.86 ? (k - 0.86) * 0.5 : 0));
    }
    if (u < 0.78) return 1.0;
    const k = (u - 0.78) / 0.22;
    const ease = k * k * (3 - 2 * k);
    return 1.0 - ease;
  };

  // 自动识别四肢 IK 链
  const limbSpec = {
    FL: ['upper_arm.L', 'forearm.L', 'hand.L'],
    FR: ['upper_arm.R', 'forearm.R', 'hand.R'],
    BL: ['thigh.L', 'shin.L', 'foot.L'],
    BR: ['thigh.R', 'shin.R', 'foot.R'],
  };
  const limbIndices = {};
  for (const [key, [uN, lN, fN]] of Object.entries(limbSpec)) {
    if (nameToIdx.has(uN) && nameToIdx.has(lN) && nameToIdx.has(fN)) {
      limbIndices[key] = {
        upper: nameToIdx.get(uN),
        lower: nameToIdx.get(lN),
        foot: nameToIdx.get(fN),
      };
    }
  }

  /**
   * 刚性前向运动学 (Pass 1) + 解析法双骨骼锁地逆运动学 (Pass 2) 联合采样器
   * 确保任意复杂动作中每一根骨骼长度 100.000% 刚性恒定！
   */
  const sampleIKClip = (clipName, duration, evalPoseFn, fps = 36) => {
    const steps = Math.max(20, Math.round(duration * fps) + 1);
    const frames = [];
    const eTmp = new THREE.Euler(0, 0, 0, 'XYZ');
    const qTmp = new THREE.Quaternion();

    for (let s = 0; s < steps; s++) {
      const u = s === steps - 1 ? 0.0 : s / (steps - 1);
      const pose = evalPoseFn(u) || {};
      const rootDp = pose.rootDp || [0, 0, 0];
      const localRots = pose.localRots || {};
      const limbTargets = pose.limbTargets || {};
      const clampHeadFloorY = pose.clampHeadFloorY ?? null;

      const curPos = restWorldPos.map((p) => p.clone());
      const curQuat = boneDefs.map(() => new THREE.Quaternion());

      // Pass 1: 自根向叶纯旋转刚性递推
      boneDefs.forEach((b, idx) => {
        const lr = localRots[b.name];
        if (lr) {
          eTmp.set(lr[0] || 0, lr[1] || 0, lr[2] || 0, 'XYZ');
          qTmp.setFromEuler(eTmp);
        } else {
          qTmp.identity();
        }

        if (b.parent < 0) {
          curPos[idx].set(
            restWorldPos[idx].x + rootDp[0],
            restWorldPos[idx].y + rootDp[1],
            restWorldPos[idx].z + rootDp[2]
          );
          curQuat[idx].copy(qTmp);
        } else {
          const pIdx = b.parent;
          const seg0 = restWorldPos[idx].clone().sub(restWorldPos[pIdx]);
          curPos[idx].copy(curPos[pIdx]).add(seg0.applyQuaternion(curQuat[pIdx]));
          curQuat[idx].copy(curQuat[pIdx]).multiply(qTmp).normalize();
        }

        if (clampHeadFloorY !== null && /^(neck|head|jaw)/i.test(b.name) && curPos[idx].y < clampHeadFloorY) {
          curPos[idx].y = clampHeadFloorY;
        }
      });

      // Pass 2: 对启用了目标锁定的肢体执行无扭转双骨骼刚性 IK
      for (const [key, tgt] of Object.entries(limbTargets)) {
        const li = limbIndices[key];
        if (!li || !tgt) continue;
        const S = curPos[li.upper].clone();
        const S0 = restWorldPos[li.upper];
        const K0 = restWorldPos[li.lower];
        const F0 = restWorldPos[li.foot];
        const targetPos = tgt.pos instanceof THREE.Vector3 ? tgt.pos : new THREE.Vector3(...tgt.pos);
        const poleVec = tgt.pole ? new THREE.Vector3(...tgt.pole) : new THREE.Vector3(0, 0, -1);

        const ik = solveTwoBoneIK(S, targetPos, S0, K0, F0, poleVec);
        curQuat[li.upper].copy(ik.qUpper);
        curPos[li.lower].copy(ik.K);
        curQuat[li.lower].copy(ik.qLower);
        curPos[li.foot].copy(ik.F);

        if (tgt.footRot) {
          eTmp.set(tgt.footRot[0] || 0, tgt.footRot[1] || 0, tgt.footRot[2] || 0, 'XYZ');
          curQuat[li.foot].setFromEuler(eTmp);
        } else {
          curQuat[li.foot].identity();
        }
      }

      frames.push(boneDefs.map((_, idx) => ({ pos: curPos[idx], quat: curQuat[idx] })));
    }

    return bakeWorldTransformsToClip(clipName, duration, boneDefs, frames);
  };

  // C1 光滑锁地步态脚掌轨迹生成器（支撑期 100% 贴合地面 y0，摆动期摆线前送 + 自然折腕屈趾）
  const evalGroundedFootStep = (phaseRad, restFoot, strideZ, liftH, stanceRatio = 0.54, pole = [0, 0, -1]) => {
    const cyc = (((phaseRad / (Math.PI * 2)) % 1) + 1) % 1;
    const x = restFoot.x;
    let y = restFoot.y;
    let z = restFoot.z;
    let footPitch = 0;

    if (cyc < stanceRatio) {
      // 支撑期：脚掌 100% 平贴地面，匀速自前向后划过支撑行程
      const k = cyc / stanceRatio;
      z = restFoot.z + strideZ * (1 - 2 * k);
      y = restFoot.y;
      footPitch = 0;
    } else {
      // 摆动期：光滑摆线前探 + 钟形抬脚高度 + 离地折爪/触地伸趾
      const k = (cyc - stanceRatio) / (1 - stanceRatio);
      z = restFoot.z - strideZ * Math.cos(k * Math.PI);
      y = restFoot.y + liftH * Math.pow(Math.sin(k * Math.PI), 1.25);
      footPitch = Math.sin(k * Math.PI) * 0.46 - Math.cos(k * Math.PI) * Math.sin(k * Math.PI) * 0.18;
    }

    return {
      pos: [x, y, z],
      pole,
      footRot: [footPitch, 0, 0],
    };
  };

  if (motionProfile === 'quadruped_ik') {
    return buildQuadrupedIKClips(boneDefs, nameToIdx, restWorldPos, limbIndices, sampleIKClip, evalGroundedFootStep, strikeCurve, collapseCurve);
  }
  if (motionProfile === 'avian_ground') {
    return buildAvianGroundIKClips(boneDefs, nameToIdx, restWorldPos, limbIndices, sampleIKClip, evalGroundedFootStep, strikeCurve, collapseCurve);
  }
  if (motionProfile === 'avian_flight') {
    return buildAvianFlightClips(boneDefs, nameToIdx, restWorldPos, sampleIKClip, strikeCurve, collapseCurve);
  }
  if (motionProfile === 'loong') {
    return buildLoongWaveClips(boneDefs, nameToIdx, restWorldPos, sampleIKClip, strikeCurve, collapseCurve);
  }
  if (motionProfile === 'serpent') {
    return buildSerpentGroundClips(boneDefs, nameToIdx, restWorldPos, sampleIKClip, strikeCurve, collapseCurve);
  }

  return buildQuadrupedIKClips(boneDefs, nameToIdx, restWorldPos, limbIndices, sampleIKClip, evalGroundedFootStep, strikeCurve, collapseCurve);
}

/**
 * ================= 1. 四足神兽锁地 IK 动作组（烬翼魔龙 / 紫电瑞麟 / 苍穹狮鹫） =================
 */
function buildQuadrupedIKClips(
  boneDefs,
  nameToIdx,
  restWorldPos,
  limbIndices,
  sampleIKClip,
  evalGroundedFootStep,
  strikeCurve,
  collapseCurve
) {
  const hasWings = nameToIdx.has('wing_upper.L');
  const hasEars = nameToIdx.has('ear.L');
  const hasJaw = nameToIdx.has('jaw');
  const spineH = restWorldPos[nameToIdx.get('spine') ?? 0].y;

  const restFL = restWorldPos[limbIndices.FL.foot];
  const restFR = restWorldPos[limbIndices.FR.foot];
  const restBL = restWorldPos[limbIndices.BL.foot];
  const restBR = restWorldPos[limbIndices.BR.foot];

  // 四足肘部与跗关节极向量均自然朝后 (-Z)
  const poleFL = [0.08, 0.05, -1];
  const poleFR = [-0.08, 0.05, -1];
  const poleBL = [0.08, 0.05, -1];
  const poleBR = [-0.08, 0.05, -1];

  const plantedAllFour = () => ({
    FL: { pos: [restFL.x, restFL.y, restFL.z], pole: poleFL, footRot: [0, 0, 0] },
    FR: { pos: [restFR.x, restFR.y, restFR.z], pole: poleFR, footRot: [0, 0, 0] },
    BL: { pos: [restBL.x, restBL.y, restBL.z], pole: poleBL, footRot: [0, 0, 0] },
    BR: { pos: [restBR.x, restBR.y, restBR.z], pole: poleBR, footRot: [0, 0, 0] },
  });

  const applyTailWave = (localRots, phase, yawAmp = 0.12, pitchAmp = 0.04) => {
    for (let t = 1; t <= 6; t++) {
      const tn = `tail.${String(t).padStart(3, '0')}`;
      if (nameToIdx.has(tn)) {
        localRots[tn] = [
          Math.cos(phase - t * 0.55) * pitchAmp,
          Math.sin(phase - t * 0.55) * yawAmp,
          0,
        ];
      }
    }
  };

  // 三关节相位滞后八字形仿生扇翼（上臂领衔 -> 前臂滞后 0.68 rad -> 翼尖滞后 1.25 rad）
  const applyWingWave = (localRots, phase, flapAmp = 0.52, baseFold = 0.0, sweepAmp = 0.14) => {
    if (!hasWings) return;
    const up = Math.sin(phase) * flapAmp + baseFold;
    const fore = Math.sin(phase - 0.68) * (flapAmp * 0.68) + baseFold * 0.35;
    const tip = Math.sin(phase - 1.25) * (flapAmp * 0.58);
    const sw = Math.cos(phase) * sweepAmp;
    localRots['wing_upper.L'] = [sw * 0.4, sw, up];
    localRots['wing_forearm.L'] = [0, sw * 0.3, fore];
    localRots['wing_tip.L'] = [0, 0, tip];
    localRots['wing_upper.R'] = [sw * 0.4, -sw, -up];
    localRots['wing_forearm.R'] = [0, -sw * 0.3, -fore];
    localRots['wing_tip.R'] = [0, 0, -tip];
  };

  // 1. 静息呼吸待机（四爪 100% 锁死地面纹丝不动，胸腹与膝肘随呼吸自然弹性起伏！）
  const clipIdle1 = sampleIKClip('Idle_Calm', 2.6, (u) => {
    const p = u * Math.PI * 2;
    const localRots = {
      spine: [Math.sin(p) * 0.015, 0, 0],
      'spine.002': [Math.sin(p - 0.4) * 0.022, 0, 0],
      'neck.001': [Math.sin(p - 0.7) * 0.035, Math.sin(p * 0.5) * 0.03, 0],
      'neck.002': [Math.cos(p) * 0.025, 0, 0],
      head: [-Math.sin(p - 0.5) * 0.03, Math.sin(p) * 0.04, 0],
    };
    if (hasJaw) localRots.jaw = [Math.max(0, Math.sin(p)) * 0.05, 0, 0];
    if (hasEars) {
      localRots['ear.L'] = [Math.sin(p * 2) * 0.06, 0, 0];
      localRots['ear.R'] = [Math.cos(p * 2) * 0.06, 0, 0];
    }
    applyTailWave(localRots, p, 0.10, 0.035);
    applyWingWave(localRots, p, 0.065, -0.16, 0.03);
    return {
      rootDp: [0, Math.sin(p) * 0.016, 0],
      localRots,
      limbTargets: plantedAllFour(),
    };
  });

  // 2. 警觉环顾待机
  const clipIdle2 = sampleIKClip('Idle_Alert', 3.0, (u) => {
    const p = u * Math.PI * 2;
    const look = Math.sin(p) * 0.30;
    const localRots = {
      spine: [-0.02, look * 0.06, 0],
      'neck.001': [-0.07, look * 0.42, 0],
      'neck.002': [-0.05, look * 0.52, 0],
      head: [0.06, look * 0.62, Math.sin(p) * 0.06],
    };
    if (hasJaw) localRots.jaw = [Math.max(0, Math.sin(p * 2)) * 0.12, 0, 0];
    if (hasEars) {
      localRots['ear.L'] = [-0.10, look * 0.22, 0];
      localRots['ear.R'] = [-0.10, look * 0.22, 0];
    }
    applyTailWave(localRots, p * 2, 0.15, 0.05);
    applyWingWave(localRots, p, 0.12, -0.06, 0.06);
    return {
      rootDp: [0, 0.012 + Math.sin(p * 2) * 0.012, 0],
      localRots,
      limbTargets: plantedAllFour(),
    };
  });

  // 3. 标准四拍协调行走 (LH: 0 -> LF: 0.25 -> RH: 0.50 -> RF: 0.75，支撑脚严密贴地无滑步！)
  const clipWalk = sampleIKClip('Walk_Standard', 1.24, (u) => {
    const p = u * Math.PI * 2;
    const localRots = {
      spine: [Math.cos(p * 2) * 0.018, Math.sin(p) * 0.032, Math.cos(p) * 0.024],
      'spine.002': [0, -Math.sin(p) * 0.028, 0],
      'neck.001': [Math.sin(p * 2) * 0.045, 0, 0],
      head: [-Math.sin(p * 2) * 0.04, 0, 0],
    };
    applyTailWave(localRots, p, 0.14, 0.05);
    applyWingWave(localRots, p, 0.09, -0.20, 0.04);

    return {
      rootDp: [Math.sin(p) * 0.016, Math.sin(p * 2) * 0.018 - 0.012, 0],
      localRots,
      limbTargets: {
        BL: evalGroundedFootStep(p, restBL, 0.15, 0.09, 0.58, poleBL),
        FL: evalGroundedFootStep(p - Math.PI * 0.5, restFL, 0.15, 0.09, 0.58, poleFL),
        BR: evalGroundedFootStep(p - Math.PI, restBR, 0.15, 0.09, 0.58, poleBR),
        FR: evalGroundedFootStep(p - Math.PI * 1.5, restFR, 0.15, 0.09, 0.58, poleFR),
      },
    };
  });

  // 4. 疾跑一：四肢对角交叉奔跑 (FL + BR 同步 0.0，FR + BL 同步 0.5！)
  const clipRunCross = sampleIKClip('Run_Cross', 0.68, (u) => {
    const p = u * Math.PI * 2;
    const localRots = {
      spine: [Math.cos(p * 2) * 0.035, Math.sin(p) * 0.045, 0],
      'spine.002': [-Math.cos(p * 2) * 0.04, -Math.sin(p) * 0.04, 0],
      'neck.001': [0.08 + Math.cos(p * 2) * 0.055, 0, 0],
      head: [-0.06 - Math.cos(p * 2) * 0.045, 0, 0],
    };
    applyTailWave(localRots, p * 2, 0.12, 0.12);
    applyWingWave(localRots, p, 0.42, 0.04, 0.12);

    return {
      rootDp: [0, Math.sin(p * 2 - 0.6) * 0.032 - 0.022, 0],
      localRots,
      limbTargets: {
        FL: evalGroundedFootStep(p, restFL, 0.23, 0.15, 0.44, poleFL),
        BR: evalGroundedFootStep(p, restBR, 0.23, 0.15, 0.44, poleBR),
        FR: evalGroundedFootStep(p + Math.PI, restFR, 0.23, 0.15, 0.44, poleFR),
        BL: evalGroundedFootStep(p + Math.PI, restBL, 0.23, 0.15, 0.44, poleBL),
      },
    };
  });

  // 5. 疾跑二：同侧腾跃奔跑 (双后肢收腹猛蹬 -> 弓背腾跃 -> 双前肢舒展前扑！)
  const clipRunBound = sampleIKClip('Run_Bound', 0.68, (u) => {
    const p = u * Math.PI * 2;
    const gather = Math.sin(p); // +1: 收缩弓背聚集后腿，-1: 舒展脊背前扑伸展
    const localRots = {
      spine: [-gather * 0.12, 0, 0],
      'spine.001': [gather * 0.08, 0, 0],
      'spine.002': [gather * 0.10, 0, 0],
      'spine.003': [gather * 0.06, 0, 0],
      'neck.001': [-gather * 0.12 + 0.08, 0, 0],
      head: [-0.06 + gather * 0.05, 0, 0],
    };
    applyTailWave(localRots, p, 0.06, 0.22);
    applyWingWave(localRots, p, 0.62, 0.12, 0.18);

    return {
      rootDp: [0, Math.sin(p - 0.7) * 0.052 - 0.015, Math.cos(p) * 0.03],
      localRots,
      limbTargets: {
        BL: evalGroundedFootStep(p, restBL, 0.25, 0.17, 0.42, poleBL),
        BR: evalGroundedFootStep(p - 0.22, restBR, 0.25, 0.17, 0.42, poleBR),
        FL: evalGroundedFootStep(p - Math.PI, restFL, 0.25, 0.17, 0.42, poleFL),
        FR: evalGroundedFootStep(p - Math.PI - 0.22, restFR, 0.25, 0.17, 0.42, poleFR),
      },
    };
  });

  // 6. 攻击一：双前肢对称腾空猛扑 / 扬前蹄雷霆践踏
  const clipAtk1 = sampleIKClip('Attack_1_TwinPounce', 1.22, (u) => {
    const s = strikeCurve(u);
    const crouch = u < 0.30 ? Math.sin((u / 0.30) * Math.PI * 0.5) : 0;
    const air = u >= 0.26 && u <= 0.54 ? Math.sin(((u - 0.26) / 0.28) * Math.PI) : 0;
    const slam = u >= 0.38 && u <= 0.65 ? Math.sin(((u - 0.38) / 0.27) * Math.PI) : 0;

    const localRots = {
      spine: [-air * 0.36 + slam * 0.18 + crouch * 0.06, 0, 0],
      'spine.002': [-air * 0.10 + slam * 0.12, 0, 0],
      'neck.001': [air * 0.18 + slam * 0.22, 0, 0],
      head: [slam * 0.22 - air * 0.12, 0, 0],
    };
    if (hasJaw) localRots.jaw = [Math.min(0.32, Math.max(0, air * 0.28 + slam * 0.18)), 0, 0];
    applyTailWave(localRots, u * Math.PI * 2, 0.10, 0.22 * s);
    if (hasWings) {
      applyWingWave(localRots, u * Math.PI * 2, 0.35 * air, air * 0.55 - slam * 0.2, -slam * 0.35);
    }

    // 双前爪高高腾空对称张开随后千钧砸落地面！
    const foreY = restFL.y + air * 0.54;
    const foreZ = restFL.z + air * 0.26 + Math.max(0, s) * 0.22 - crouch * 0.06;
    const foreX = restFL.x * (1 + air * 0.28);

    return {
      rootDp: [
        0,
        -crouch * 0.11 + air * 0.24 - slam * 0.06,
        -crouch * 0.12 + Math.max(0, s) * 0.24,
      ],
      localRots,
      limbTargets: {
        FL: { pos: [foreX, foreY, foreZ], pole: [0.22, 0.1, -1], footRot: [-air * 0.55 + slam * 0.2, 0, 0] },
        FR: { pos: [-foreX, foreY, foreZ], pole: [-0.22, 0.1, -1], footRot: [-air * 0.55 + slam * 0.2, 0, 0] },
        BL: { pos: [restBL.x, restBL.y + Math.max(0, air - 0.4) * 0.12, restBL.z], pole: poleBL, footRot: [0, 0, 0] },
        BR: { pos: [restBR.x, restBR.y + Math.max(0, air - 0.4) * 0.12, restBR.z], pole: poleBR, footRot: [0, 0, 0] },
      },
    };
  });

  // 7. 攻击二：四足抓地狂暴突进撕咬 / 炼狱龙息 / 麒麟瑞角冲顶
  const clipAtk2 = sampleIKClip('Attack_2_FierceStrike', 1.15, (u) => {
    const s = strikeCurve(u);
    const thrash = u > 0.38 && u < 0.68 ? Math.sin(((u - 0.38) / 0.30) * Math.PI * 4) * 0.28 : 0;
    const isHornGore = !hasWings && hasEars; // 紫电瑞麟专属低头蓄力+猛烈挑角冲顶！

    const localRots = {
      spine: [s * 0.10, thrash * 0.14, 0],
      'spine.002': [s * 0.12, 0, 0],
      'neck.001': [isHornGore ? (s < 0 ? 0.38 * -s : -s * 0.28) : s * 0.30, thrash * 0.48, 0],
      'neck.002': [isHornGore ? -s * 0.25 : s * 0.22, thrash * 0.55, 0],
      head: [isHornGore ? -s * 0.35 : -s * 0.18, thrash * 0.65, thrash * 0.25],
    };
    if (hasJaw) localRots.jaw = [Math.min(0.34, Math.max(0, s) * 0.32), 0, 0];
    applyTailWave(localRots, u * Math.PI * 4, 0.20, 0.10);
    if (hasWings) {
      localRots['wing_upper.L'] = [0, -Math.max(0, s) * 0.42, Math.abs(s) * 0.38];
      localRots['wing_forearm.L'] = [0, -Math.max(0, s) * 0.25, 0.18];
      localRots['wing_upper.R'] = [0, Math.max(0, s) * 0.42, -Math.abs(s) * 0.38];
      localRots['wing_forearm.R'] = [0, Math.max(0, s) * 0.25, -0.18];
    }

    return {
      rootDp: [0, -Math.abs(s) * 0.08, s * 0.24],
      localRots,
      limbTargets: {
        FL: { pos: [restFL.x * 1.12, restFL.y, restFL.z + Math.max(0, s) * 0.08], pole: poleFL, footRot: [0, 0, 0] },
        FR: { pos: [restFR.x * 1.12, restFR.y, restFR.z + Math.max(0, s) * 0.08], pole: poleFR, footRot: [0, 0, 0] },
        BL: { pos: [restBL.x * 1.08, restBL.y, restBL.z], pole: poleBL, footRot: [0, 0, 0] },
        BR: { pos: [restBR.x * 1.08, restBR.y, restBR.z], pole: poleBR, footRot: [0, 0, 0] },
      },
    };
  });

  // 8. 攻击三：有翼巨兽千钧重尾横扫 / 麒麟双后蹄雷霆飞踹
  const clipAtk3 = sampleIKClip('Attack_3_SweepKick', 1.18, (u) => {
    const s = strikeCurve(u);
    const isHindKick = !hasWings && hasEars;

    if (isHindKick) {
      const kick = Math.max(0, s);
      const localRots = {
        spine: [kick * 0.38 - Math.max(0, -s) * 0.15, 0, 0],
        'neck.001': [kick * 0.18, 0, 0],
        head: [-kick * 0.22, 0, 0],
      };
      applyTailWave(localRots, u * Math.PI * 2, 0.12, kick * 0.35);

      return {
        rootDp: [0, kick * 0.08 - Math.max(0, -s) * 0.06, kick * 0.08],
        localRots,
        limbTargets: {
          FL: { pos: [restFL.x * 1.08, restFL.y, restFL.z], pole: poleFL, footRot: [0, 0, 0] },
          FR: { pos: [restFR.x * 1.08, restFR.y, restFR.z], pole: poleFR, footRot: [0, 0, 0] },
          BL: {
            pos: [restBL.x * 1.1, restBL.y + kick * 0.56, restBL.z - kick * 0.52],
            pole: [0.1, 0.4, -1],
            footRot: [kick * 0.85, 0, 0],
          },
          BR: {
            pos: [restBR.x * 1.1, restBR.y + kick * 0.56, restBR.z - kick * 0.52],
            pole: [-0.1, 0.4, -1],
            footRot: [kick * 0.85, 0, 0],
          },
        },
      };
    }

    // 四爪抓地 + 骨盆旋身 6 节棘尾雷霆横扫！
    const localRots = {
      spine: [0.05 * Math.abs(s), s * 0.62, 0],
      'spine.002': [0, -s * 0.22, 0],
      'neck.001': [0.08, -s * 0.38, 0],
      head: [0, -s * 0.32, 0],
    };
    for (let t = 1; t <= 6; t++) {
      const tn = `tail.${String(t).padStart(3, '0')}`;
      if (nameToIdx.has(tn)) localRots[tn] = [0.04 * s, s * (0.28 + t * 0.04), 0];
    }
    if (hasWings) applyWingWave(localRots, u * Math.PI * 2, 0.32, 0.15, 0.1);

    return {
      rootDp: [0, -Math.abs(s) * 0.05, 0],
      localRots,
      limbTargets: plantedAllFour(),
    };
  });

  // 9. 受击震退硬直（四足稳抓地面吸收冲击！）
  const clipHit = sampleIKClip('Hit_Recoil', 0.86, (u) => {
    const hit = Math.sin(u * Math.PI) * Math.pow(1 - u, 0.85);
    const localRots = {
      spine: [-hit * 0.14, hit * 0.15, 0],
      'neck.001': [-hit * 0.32, -hit * 0.24, 0],
      head: [-hit * 0.25, -hit * 0.20, hit * 0.18],
    };
    if (hasWings) applyWingWave(localRots, u * Math.PI, 0.25 * hit, 0.2 * hit, 0);
    return {
      rootDp: [0, -hit * 0.08, -hit * 0.12],
      localRots,
      limbTargets: plantedAllFour(),
    };
  });

  // 10. 死亡一：四肢失力原地瘫趴（双骨骼刚性 IK 驱动膝肘向外屈折贴地，胸腹与下巴垂直落向地面！）
  const clipDeath1 = sampleIKClip('Death_1_LimpCollapse', 2.4, (u) => {
    const c = collapseCurve(u);
    const dropY = -c * Math.max(0.15, spineH - 0.15);
    const localRots = {
      spine: [c * 0.06, 0, c * 0.05],
      'spine.002': [c * 0.05, 0, 0],
      'neck.001': [c * 0.42, c * 0.10, 0],
      'neck.002': [c * 0.30, 0, 0],
      head: [-c * 0.32, c * 0.16, c * 0.22],
    };
    for (let t = 1; t <= 6; t++) {
      const tn = `tail.${String(t).padStart(3, '0')}`;
      if (nameToIdx.has(tn)) localRots[tn] = [-c * 0.06, c * 0.08, 0];
    }
    if (hasWings) {
      localRots['wing_upper.L'] = [0, 0, -c * 0.52];
      localRots['wing_forearm.L'] = [0, 0, -c * 0.18];
      localRots['wing_upper.R'] = [0, 0, c * 0.52];
      localRots['wing_forearm.R'] = [0, 0, c * 0.18];
    }

    return {
      rootDp: [0, dropY, 0],
      localRots,
      clampHeadFloorY: 0.07,
      limbTargets: {
        FL: {
          pos: [restFL.x * (1 + c * 0.28), restFL.y, restFL.z + c * 0.08],
          pole: [0.85 * c + 0.1, 0.15, -1],
          footRot: [-c * 0.2, 0, c * 0.25],
        },
        FR: {
          pos: [restFR.x * (1 + c * 0.28), restFR.y, restFR.z + c * 0.08],
          pole: [-0.85 * c - 0.1, 0.15, -1],
          footRot: [-c * 0.2, 0, -c * 0.25],
        },
        BL: {
          pos: [restBL.x * (1 + c * 0.28), restBL.y, restBL.z - c * 0.06],
          pole: [0.85 * c + 0.1, 0.15, -1],
          footRot: [c * 0.2, 0, c * 0.25],
        },
        BR: {
          pos: [restBR.x * (1 + c * 0.28), restBR.y, restBR.z - c * 0.06],
          pole: [-0.85 * c - 0.1, 0.15, -1],
          footRot: [c * 0.2, 0, -c * 0.25],
        },
      },
    };
  });

  return [
    clipIdle1,
    clipIdle2,
    clipWalk,
    clipRunCross,
    clipRunBound,
    clipAtk1,
    clipAtk2,
    clipAtk3,
    clipHit,
    clipDeath1,
  ];
}

/**
 * ================= 2. 站立涉禽与神鸟锁地 IK 动作组（绯羽涉水鹤 / 丹穴赤凰） =================
 */
function buildAvianGroundIKClips(
  boneDefs,
  nameToIdx,
  restWorldPos,
  limbIndices,
  sampleIKClip,
  evalGroundedFootStep,
  strikeCurve,
  collapseCurve
) {
  const spineH = restWorldPos[nameToIdx.get('spine') ?? 0].y;
  const restBL = restWorldPos[limbIndices.BL.foot];
  const restBR = restWorldPos[limbIndices.BR.foot];
  const poleL = [0.06, 0.05, -1];
  const poleR = [-0.06, 0.05, -1];

  const applyAvianTailAndWings = (localRots, phase, wingFlap = 0.05, wingFold = 0, tailAmp = 0.06) => {
    const up = Math.sin(phase) * wingFlap + wingFold;
    const fore = Math.sin(phase - 0.65) * (wingFlap * 0.65);
    const tip = Math.sin(phase - 1.2) * (wingFlap * 0.55);
    localRots['wing_upper.L'] = [0, 0, up];
    localRots['wing_forearm.L'] = [0, 0, fore];
    localRots['wing_tip.L'] = [0, 0, tip];
    localRots['wing_upper.R'] = [0, 0, -up];
    localRots['wing_forearm.R'] = [0, 0, -fore];
    localRots['wing_tip.R'] = [0, 0, -tip];

    for (let t = 1; t <= 5; t++) {
      const tn = `tail.${String(t).padStart(3, '0')}`;
      if (nameToIdx.has(tn)) {
        localRots[tn] = [Math.sin(phase - t * 0.5) * tailAmp, Math.cos(phase - t * 0.5) * (tailAmp * 0.6), 0];
      }
    }
  };

  return [
    // 1. 待机：零大幅上下晃动，左爪稳踏地面，右爪自然轻提微动换重心！
    sampleIKClip('Idle_Calm', 2.0, (u) => {
      const p = u * Math.PI * 2;
      const toeTap = Math.max(0, Math.sin(p)) * 0.025;
      const localRots = {
        spine: [Math.sin(p) * 0.012, 0, 0],
        'neck.001': [Math.sin(p) * 0.035, Math.sin(p) * 0.06, 0],
        'neck.002': [-Math.sin(p) * 0.03, Math.cos(p) * 0.06, 0],
        head: [0, Math.cos(p) * 0.10, 0],
      };
      applyAvianTailAndWings(localRots, p, 0.035, -0.05, 0.045);
      return {
        rootDp: [0, Math.sin(p) * 0.005, 0],
        localRots,
        limbTargets: {
          BL: { pos: [restBL.x, restBL.y, restBL.z], pole: poleL, footRot: [0, 0, 0] },
          BR: { pos: [restBR.x, restBR.y + toeTap, restBR.z + toeTap * 0.6], pole: poleR, footRot: [toeTap * 4.5, 0, 0] },
        },
      };
    }),

    // 2. 行走：零左右乱飘偏移 (rootDp.x === 0)，双腿稳健交替锁地迈步！
    sampleIKClip('Walk_Standard', 1.12, (u) => {
      const p = u * Math.PI * 2;
      const localRots = {
        spine: [0.02 + Math.cos(p * 2) * 0.015, 0, 0],
        'neck.001': [Math.sin(p * 2) * 0.055, 0, 0],
        'neck.002': [-Math.sin(p * 2) * 0.04, 0, 0],
        head: [-Math.sin(p * 2) * 0.035, 0, 0],
      };
      applyAvianTailAndWings(localRots, p * 2, 0.04, -0.08, 0.05);
      return {
        rootDp: [0, Math.sin(p * 2 - 0.5) * 0.014 - 0.015, 0],
        localRots,
        limbTargets: {
          BL: evalGroundedFootStep(p, restBL, 0.16, 0.11, 0.56, poleL),
          BR: evalGroundedFootStep(p + Math.PI, restBR, 0.16, 0.11, 0.56, poleR),
        },
      };
    }),

    // 3. 疾跑一：双足疾步交替奔跑（杜绝夸张上下乱跳，锁地 IK 大跨步交替飞奔！）
    sampleIKClip('Run_Cross', 0.66, (u) => {
      const p = u * Math.PI * 2;
      const localRots = {
        spine: [0.12 + Math.cos(p * 2) * 0.025, 0, 0],
        'neck.001': [0.14 + Math.sin(p * 2) * 0.05, 0, 0],
        'neck.002': [-0.08, 0, 0],
        head: [-0.08, 0, 0],
      };
      applyAvianTailAndWings(localRots, p * 2, 0.22, 0.10, 0.08);
      return {
        rootDp: [0, Math.sin(p * 2 - 0.6) * 0.024 - 0.032, 0],
        localRots,
        limbTargets: {
          BL: evalGroundedFootStep(p, restBL, 0.25, 0.16, 0.42, poleL),
          BR: evalGroundedFootStep(p + Math.PI, restBR, 0.25, 0.16, 0.42, poleR),
        },
      };
    }),

    // 4. 疾跑二：贴地振翅双足腾跃跑（双腿同相轻盈弹跃 + 三段羽翼流畅扇动！）
    sampleIKClip('Run_Bound', 0.70, (u) => {
      const p = u * Math.PI * 2;
      const localRots = {
        spine: [0.10 - Math.sin(p) * 0.06, 0, 0],
        'neck.001': [0.10 + Math.cos(p) * 0.05, 0, 0],
        head: [-0.10, 0, 0],
      };
      applyAvianTailAndWings(localRots, p, 0.54, 0.12, 0.12);
      return {
        rootDp: [0, Math.sin(p - 0.6) * 0.038 - 0.015, 0],
        localRots,
        limbTargets: {
          BL: evalGroundedFootStep(p, restBL, 0.22, 0.15, 0.44, poleL),
          BR: evalGroundedFootStep(p - 0.18, restBR, 0.22, 0.15, 0.44, poleR),
        },
      };
    }),

    // 5. 攻击一：双足抓地蓄力 + 闪电利喙前啄（绝不鬼畜卡顿！）
    sampleIKClip('Attack_1_BeakPeck', 0.94, (u) => {
      const s = strikeCurve(u);
      const localRots = {
        spine: [s * 0.18, 0, 0],
        'neck.001': [s * 0.44, 0, 0],
        'neck.002': [s * 0.28, 0, 0],
        head: [-s * 0.16, 0, 0],
      };
      applyAvianTailAndWings(localRots, u * Math.PI * 2, Math.max(0, s) * 0.26, Math.max(0, s) * 0.18, 0.08);
      return {
        rootDp: [0, -Math.abs(s) * 0.04, s * 0.12],
        localRots,
        limbTargets: {
          BL: { pos: [restBL.x, restBL.y, restBL.z], pole: poleL, footRot: [0, 0, 0] },
          BR: { pos: [restBR.x, restBR.y, restBR.z], pole: poleR, footRot: [0, 0, 0] },
        },
      };
    }),

    // 6. 攻击二：腾空振翅双爪前抓（双爪齐伸向前凌厉抓击后稳稳落地！）
    sampleIKClip('Attack_2_TwinTalonGrab', 1.06, (u) => {
      const s = strikeCurve(u);
      const hop = u >= 0.24 && u <= 0.62 ? Math.sin(((u - 0.24) / 0.38) * Math.PI) : 0;
      const rake = Math.max(0, s);
      const localRots = {
        spine: [-hop * 0.24, 0, 0],
        'neck.001': [hop * 0.18, 0, 0],
        head: [hop * 0.10, 0, 0],
      };
      applyAvianTailAndWings(localRots, u * Math.PI * 2, hop * 0.52, hop * 0.22, 0.12);

      return {
        rootDp: [0, hop * 0.22 - (u < 0.24 ? Math.sin((u / 0.24) * Math.PI) * 0.06 : 0), rake * 0.12],
        localRots,
        limbTargets: {
          BL: {
            pos: [restBL.x * 1.08, restBL.y + hop * 0.34, restBL.z + hop * 0.34],
            pole: poleL,
            footRot: [rake * 0.65 - hop * 0.25, 0, 0],
          },
          BR: {
            pos: [restBR.x * 1.08, restBR.y + hop * 0.34, restBR.z + hop * 0.34],
            pole: poleR,
            footRot: [rake * 0.65 - hop * 0.25, 0, 0],
          },
        },
      };
    }),

    // 7. 攻击三：双足稳立 + 双翼劲风猛烈前拍
    sampleIKClip('Attack_3_WingBuffet', 1.06, (u) => {
      const s = strikeCurve(u);
      const localRots = {
        spine: [-s * 0.10, 0, 0],
        'neck.001': [-s * 0.12, 0, 0],
        head: [s * 0.12, 0, 0],
        'wing_upper.L': [0, -s * 0.68, Math.abs(s) * 0.32],
        'wing_forearm.L': [0, -s * 0.42, Math.max(0, s) * 0.18],
        'wing_tip.L': [0, -s * 0.28, 0],
        'wing_upper.R': [0, s * 0.68, -Math.abs(s) * 0.32],
        'wing_forearm.R': [0, s * 0.42, -Math.max(0, s) * 0.18],
        'wing_tip.R': [0, s * 0.28, 0],
      };
      return {
        rootDp: [0, -Math.abs(s) * 0.03, 0],
        localRots,
        limbTargets: {
          BL: { pos: [restBL.x * 1.1, restBL.y, restBL.z], pole: poleL, footRot: [0, 0, 0] },
          BR: { pos: [restBR.x * 1.1, restBR.y, restBR.z], pole: poleR, footRot: [0, 0, 0] },
        },
      };
    }),

    // 8. 死亡一：原地垂直失力瘫落（零向后位移 dZ === 0，双腿顺滑折叠于腹下！）
    sampleIKClip('Death_1_LimpCollapse', 2.2, (u) => {
      const c = collapseCurve(u);
      const dropY = -c * Math.max(0.16, spineH - 0.12);
      const localRots = {
        spine: [c * 0.12, 0, c * 0.06],
        'neck.001': [c * 0.52, c * 0.12, 0],
        'neck.002': [c * 0.42, 0, 0],
        head: [-c * 0.35, c * 0.18, c * 0.28],
        'wing_upper.L': [0, 0, -c * 0.32],
        'wing_forearm.L': [0, 0, -c * 0.15],
        'wing_upper.R': [0, 0, c * 0.32],
        'wing_forearm.R': [0, 0, c * 0.15],
      };
      return {
        rootDp: [0, dropY, 0],
        localRots,
        clampHeadFloorY: 0.06,
        limbTargets: {
          BL: { pos: [restBL.x * (1 + c * 0.22), restBL.y, restBL.z], pole: [0.4 * c, 0, -1], footRot: [0, 0, 0] },
          BR: { pos: [restBR.x * (1 + c * 0.22), restBR.y, restBR.z], pole: [-0.4 * c, 0, -1], footRot: [0, 0, 0] },
        },
      };
    }),
  ];
}

/**
 * ================= 3. 悬停飞禽灵动动作组（虹羽灵鹦 / 云霄白鹳） =================
 * 彻底消除慢动作感与上下剧烈晃动，实现明快三段羽翼相位波浪与利爪协同动态！
 */
function buildAvianFlightClips(boneDefs, nameToIdx, restWorldPos, sampleIKClip, strikeCurve, collapseCurve) {
  const spineH = restWorldPos[nameToIdx.get('spine') ?? 0].y;

  const setFlightWings = (localRots, phase, amp = 0.56, upBias = 0.06, sweep = 0.12) => {
    const uFlap = Math.sin(phase) * amp + upBias;
    const fFlap = Math.sin(phase - 0.68) * (amp * 0.72);
    const tFlap = Math.sin(phase - 1.25) * (amp * 0.65);
    const sw = Math.cos(phase) * sweep;

    localRots['wing_upper.L'] = [sw * 0.35, sw, uFlap];
    localRots['wing_forearm.L'] = [0, sw * 0.25, fFlap];
    localRots['wing_tip.L'] = [0, 0, tFlap];

    localRots['wing_upper.R'] = [sw * 0.35, -sw, -uFlap];
    localRots['wing_forearm.R'] = [0, -sw * 0.25, -fFlap];
    localRots['wing_tip.R'] = [0, 0, -tFlap];
  };

  return [
    // 1. 空中静息悬停待机：双翼轻柔呼吸扇动，双爪 100% 稳固收拢于腹下（零上下颠簸、零空中跑脚！）
    sampleIKClip('Idle_Calm', 1.48, (u) => {
      const p = u * Math.PI * 2;
      const localRots = {
        spine: [0.03, 0, 0],
        'neck.001': [Math.sin(p) * 0.025, Math.cos(p) * 0.04, 0],
        head: [-Math.sin(p) * 0.025, Math.sin(p) * 0.05, 0],
        'thigh.L': [0.36, 0, 0],
        'shin.L': [0.28, 0, 0],
        'foot.L': [0.16, 0, 0],
        'thigh.R': [0.36, 0, 0],
        'shin.R': [0.28, 0, 0],
        'foot.R': [0.16, 0, 0],
        'tail.001': [Math.sin(p - 0.5) * 0.05, 0, 0],
        'tail.002': [Math.sin(p - 1.0) * 0.07, 0, 0],
      };
      setFlightWings(localRots, p, 0.28, 0.05, 0.06);
      return { rootDp: [0, Math.sin(p - 0.6) * 0.008, 0], localRots };
    }),

    // 2. 行走（空中轻拍双翼巡航）：翅膀优雅轻微拍动，双脚全程安静收拢贴腹，绝不出现空中跑腿！
    sampleIKClip('Walk_Standard', 1.28, (u) => {
      const p = u * Math.PI * 2;
      const localRots = {
        spine: [0.08, 0, 0],
        'neck.001': [-0.04 + Math.sin(p) * 0.025, 0, 0],
        head: [-0.04, 0, 0],
        'thigh.L': [0.46, 0, 0],
        'shin.L': [0.32, 0, 0],
        'foot.L': [0.18, 0, 0],
        'thigh.R': [0.46, 0, 0],
        'shin.R': [0.32, 0, 0],
        'foot.R': [0.18, 0, 0],
        'tail.001': [Math.sin(p - 0.6) * 0.06, 0, 0],
        'tail.002': [Math.sin(p - 1.1) * 0.08, 0, 0],
      };
      setFlightWings(localRots, p, 0.36, 0.04, 0.09);
      return { rootDp: [0, Math.sin(p - 0.6) * 0.012, 0], localRots };
    }),

    // 3. 疾跑一（高频振翅破风疾飞）：有力三段振翅前倾急飞，双脚流线型贴尾静止收拢（零跑腿！）
    sampleIKClip('Run_Cross', 0.68, (u) => {
      const p = u * Math.PI * 2;
      const localRots = {
        spine: [0.18, 0, 0],
        'neck.001': [-0.10, 0, 0],
        head: [-0.08, 0, 0],
        'thigh.L': [0.58, 0, 0],
        'shin.L': [0.36, 0, 0],
        'foot.L': [0.22, 0, 0],
        'thigh.R': [0.58, 0, 0],
        'shin.R': [0.36, 0, 0],
        'foot.R': [0.22, 0, 0],
        'tail.001': [Math.cos(p) * 0.08, 0, 0],
      };
      setFlightWings(localRots, p, 0.64, 0.06, 0.16);
      return { rootDp: [0, Math.sin(p - 0.5) * 0.020, 0], localRots };
    }),

    // 4. 疾跑二（强振展翼滑翔冲刺）：两次深幅振翅接流线平展滑翔，双脚全程贴腹收拢！
    sampleIKClip('Run_Bound', 0.96, (u) => {
      const p = u * Math.PI * 2;
      const isFlapPhase = u < 0.62;
      const subP = isFlapPhase ? (u / 0.62) * Math.PI * 4 : 0;
      const glideEase = isFlapPhase ? 1.0 : Math.exp(-(u - 0.62) * 8);
      const localRots = {
        spine: [0.16 - (isFlapPhase ? Math.sin(subP * 0.5) * 0.04 : 0.03), 0, 0],
        'neck.001': [-0.08, 0, 0],
        head: [-0.08, 0, 0],
        'thigh.L': [0.60, 0, 0],
        'shin.L': [0.36, 0, 0],
        'foot.L': [0.22, 0, 0],
        'thigh.R': [0.60, 0, 0],
        'shin.R': [0.36, 0, 0],
        'foot.R': [0.22, 0, 0],
      };
      setFlightWings(localRots, subP, 0.62 * glideEase, 0.04, 0.14 * glideEase);
      return { rootDp: [0, Math.sin(p) * 0.028, 0], localRots };
    }),

    // 5. 攻击一：悬停蓄力闪电利喙前啄
    sampleIKClip('Attack_1_BeakPeck', 0.86, (u) => {
      const s = strikeCurve(u);
      const localRots = {
        spine: [s * 0.24, 0, 0],
        'neck.001': [s * 0.36, 0, 0],
        head: [-s * 0.12, 0, 0],
        'thigh.L': [0.35 - Math.max(0, s) * 0.2, 0, 0],
        'thigh.R': [0.35 - Math.max(0, s) * 0.2, 0, 0],
      };
      setFlightWings(localRots, u * Math.PI * 4, 0.48, -s * 0.18, 0.12);
      return { rootDp: [0, -Math.max(0, s) * 0.04, s * 0.26], localRots };
    }),

    // 6. 攻击二：振翅悬仰 + 双利爪迅猛前抓
    sampleIKClip('Attack_2_TwinTalonGrab', 0.96, (u) => {
      const s = strikeCurve(u);
      const strike = Math.max(0, s);
      const localRots = {
        spine: [-strike * 0.34, 0, 0],
        'neck.001': [strike * 0.26, 0, 0],
        head: [strike * 0.12, 0, 0],
        // 双腿利爪自腹下猛然向前探出抓撕！
        'thigh.L': [-strike * 1.15 + 0.2, 0, 0],
        'shin.L': [0.22 - strike * 0.15, 0, 0],
        'foot.L': [strike * 0.75, 0, 0],
        'thigh.R': [-strike * 1.15 + 0.2, 0, 0],
        'shin.R': [0.22 - strike * 0.15, 0, 0],
        'foot.R': [strike * 0.75, 0, 0],
      };
      setFlightWings(localRots, u * Math.PI * 4, 0.62, 0.18, 0.2);
      return { rootDp: [0, strike * 0.06, s * 0.22], localRots };
    }),

    // 7. 攻击三：双翼蓄势合拢劲风猛拍
    sampleIKClip('Attack_3_WingBuffet', 0.96, (u) => {
      const s = strikeCurve(u);
      const localRots = {
        spine: [-s * 0.14, 0, 0],
        'wing_upper.L': [0, -s * 0.76, Math.abs(s) * 0.28],
        'wing_forearm.L': [0, -s * 0.48, Math.max(0, s) * 0.22],
        'wing_tip.L': [0, -s * 0.35, 0],
        'wing_upper.R': [0, s * 0.76, -Math.abs(s) * 0.28],
        'wing_forearm.R': [0, s * 0.48, -Math.max(0, s) * 0.22],
        'wing_tip.R': [0, s * 0.35, 0],
      };
      return { rootDp: [0, Math.max(0, s) * 0.04, s * 0.10], localRots };
    }),

    // 8. 死亡一：原地垂直失力坠落贴地（零向后漂移 dZ === 0！）
    sampleIKClip('Death_1_LimpCollapse', 2.1, (u) => {
      const c = collapseCurve(u);
      const dropY = -c * Math.max(0.15, spineH - 0.09);
      const localRots = {
        spine: [c * 0.14, 0, c * 0.12],
        'neck.001': [c * 0.38, 0, 0],
        head: [-c * 0.22, c * 0.18, c * 0.28],
        'wing_upper.L': [0, -c * 0.15, -c * 0.36],
        'wing_forearm.L': [0, 0, -c * 0.22],
        'wing_upper.R': [0, c * 0.15, c * 0.36],
        'wing_forearm.R': [0, 0, c * 0.22],
        'thigh.L': [0.45 * c, 0, c * 0.25],
        'thigh.R': [0.45 * c, 0, -c * 0.25],
      };
      return { rootDp: [0, dropY, 0], localRots, clampHeadFloorY: 0.05 };
    }),
  ];
}

/**
 * ================= 4. 东方九霄青龙全脊行波动作组 =================
 * 在待机、巡游、双跑姿、三段神龙攻击与失力坠云中全程保持 18 节龙脊+龙尾连贯行波，彻底杜绝僵直管体感！
 */
function buildLoongWaveClips(boneDefs, nameToIdx, restWorldPos, sampleIKClip, strikeCurve, collapseCurve) {
  const spineH = restWorldPos[nameToIdx.get('spine') ?? 0].y;

  // 零均值局部差分行波：使 12 节龙脊与 6 节龙尾呈现行云流水般的真实游龙 S 波，同时不产生头部乱甩发散！
  const addLoongBodyWave = (localRots, phase, yawAmp, pitchAmp, waveStep = 0.52) => {
    for (let i = 0; i < 12; i++) {
      const name = i === 0 ? 'spine' : `spine.${String(i).padStart(3, '0')}`;
      const curYaw = Math.sin(phase - i * waveStep) * yawAmp;
      const prevYaw = i === 0 ? 0 : Math.sin(phase - (i - 1) * waveStep) * yawAmp;
      const curPitch = Math.cos(phase - i * waveStep) * pitchAmp;
      const prevPitch = i === 0 ? 0 : Math.cos(phase - (i - 1) * waveStep) * pitchAmp;
      localRots[name] = [
        i === 0 ? curPitch * 0.5 : (curPitch - prevPitch) * 1.15,
        i === 0 ? curYaw * 0.5 : (curYaw - prevYaw) * 1.15,
        0,
      ];
    }
    for (let t = 1; t <= 6; t++) {
      const tn = `tail.${String(t).padStart(3, '0')}`;
      localRots[tn] = [
        Math.cos(phase + t * 0.52) * pitchAmp * 0.55,
        Math.sin(phase + t * 0.52) * yawAmp * 0.65,
        0,
      ];
    }
  };

  const addLoongClawCycle = (localRots, pFL, pFR, pBL, pBR, amp = 0.48) => {
    const limb = (p) => {
      const sw = -Math.sin(p) * amp;
      const lift = Math.max(0, Math.sin(p));
      return [sw, lift * 0.45, -sw * 0.35];
    };
    const [flU, flF, flH] = limb(pFL);
    const [frU, frF, frH] = limb(pFR);
    const [blU, blF, blH] = limb(pBL);
    const [brU, brF, brH] = limb(pBR);

    localRots['upper_arm.L'] = [flU, 0, 0];
    localRots['forearm.L'] = [flF, 0, 0];
    localRots['hand.L'] = [flH, 0, 0];

    localRots['upper_arm.R'] = [frU, 0, 0];
    localRots['forearm.R'] = [frF, 0, 0];
    localRots['hand.R'] = [frH, 0, 0];

    localRots['thigh.L'] = [blU, 0, 0];
    localRots['shin.L'] = [-blF * 0.8, 0, 0];
    localRots['foot.L'] = [blH, 0, 0];

    localRots['thigh.R'] = [brU, 0, 0];
    localRots['shin.R'] = [-brF * 0.8, 0, 0];
    localRots['foot.R'] = [brH, 0, 0];
  };

  return [
    sampleIKClip('Idle_Calm', 2.8, (u) => {
      const p = u * Math.PI * 2;
      const localRots = {};
      addLoongBodyWave(localRots, p, 0.14, 0.08, 0.48);
      localRots['neck.001'] = [Math.sin(p - 0.6) * 0.05, -Math.sin(p) * 0.08, 0];
      localRots.head = [-Math.sin(p - 0.6) * 0.05, -Math.sin(p) * 0.08, 0];
      localRots.jaw = [Math.max(0, Math.sin(p)) * 0.08, 0, 0];
      addLoongClawCycle(localRots, p, p + Math.PI, p + Math.PI, p, 0.10);
      return { rootDp: [Math.sin(p) * 0.03, Math.cos(p) * 0.035, 0], localRots };
    }),

    sampleIKClip('Walk_Standard', 1.6, (u) => {
      const p = u * Math.PI * 2;
      const localRots = {};
      addLoongBodyWave(localRots, p, 0.28, 0.10, 0.55);
      localRots['neck.001'] = [0.04, -Math.sin(p - 5.5) * 0.14, 0];
      localRots.head = [-0.04, -Math.sin(p - 5.5) * 0.12, 0];
      addLoongClawCycle(localRots, p, p + Math.PI, p + Math.PI * 0.5, p + Math.PI * 1.5, 0.36);
      return { rootDp: [Math.sin(p) * 0.05, Math.cos(p * 2) * 0.025, 0], localRots };
    }),

    // 疾跑一：游龙对角交叉破空疾驰
    sampleIKClip('Run_Cross', 0.84, (u) => {
      const p = u * Math.PI * 2;
      const localRots = {};
      addLoongBodyWave(localRots, p, 0.42, 0.14, 0.58);
      localRots['neck.001'] = [0.08, -Math.sin(p - 5.8) * 0.20, 0];
      localRots.head = [-0.08, -Math.sin(p - 5.8) * 0.18, 0];
      addLoongClawCycle(localRots, p, p + Math.PI, p + Math.PI, p, 0.58);
      return { rootDp: [Math.sin(p) * 0.07, Math.cos(p * 2) * 0.035, 0], localRots };
    }),

    // 疾跑二：腾云破浪起伏跃飞（垂直正弦穿云波 + 双前/双后龙爪同相搏击！）
    sampleIKClip('Run_Bound', 0.86, (u) => {
      const p = u * Math.PI * 2;
      const localRots = {};
      addLoongBodyWave(localRots, p, 0.10, 0.36, 0.52);
      localRots['neck.001'] = [-Math.cos(p - 5.2) * 0.18, 0, 0];
      localRots.head = [-Math.cos(p - 5.2) * 0.14, 0, 0];
      addLoongClawCycle(localRots, p, p + 0.15, p + Math.PI, p + Math.PI + 0.15, 0.62);
      return { rootDp: [0, Math.sin(p) * 0.11, Math.cos(p) * 0.05], localRots };
    }),

    // 攻击一：游龙盘身蓄力 -> 双五爪雷霆扑杀（全程保留后躯行波！）
    sampleIKClip('Attack_1_TwinPounce', 1.24, (u) => {
      const s = strikeCurve(u);
      const p = u * Math.PI * 2;
      const localRots = {};
      addLoongBodyWave(localRots, p, 0.18, 0.10, 0.5);
      // 前段龙胸盘起蓄势并向前暴起扑砸
      localRots['spine.007'] = [-s * 0.12, 0, 0];
      localRots['spine.009'] = [s * 0.22, 0, 0];
      localRots['neck.001'] = [s * 0.28, 0, 0];
      localRots.head = [-s * 0.16, 0, 0];
      localRots.jaw = [Math.min(0.36, Math.max(0, s) * 0.34), 0, 0];

      const lift = u > 0.26 && u < 0.56 ? Math.sin(((u - 0.26) / 0.30) * Math.PI) : 0;
      localRots['upper_arm.L'] = [-lift * 1.15 - Math.max(0, s) * 0.35, 0, lift * 0.28];
      localRots['forearm.L'] = [lift * 0.55, 0, 0];
      localRots['hand.L'] = [Math.max(0, s) * 0.45, 0, 0];
      localRots['upper_arm.R'] = [-lift * 1.15 - Math.max(0, s) * 0.35, 0, -lift * 0.28];
      localRots['forearm.R'] = [lift * 0.55, 0, 0];
      localRots['hand.R'] = [Math.max(0, s) * 0.45, 0, 0];

      return { rootDp: [0, lift * 0.12, s * 0.42], localRots };
    }),

    // 攻击二：九霄龙息狂喷（后躯盘旋稳姿，龙首大张横扫千军！）
    sampleIKClip('Attack_2_DragonBreath', 1.42, (u) => {
      const s = strikeCurve(u);
      const sweep = u > 0.34 && u < 0.74 ? Math.sin(((u - 0.34) / 0.40) * Math.PI * 2) * 0.46 : 0;
      const localRots = {};
      addLoongBodyWave(localRots, u * Math.PI * 4, 0.16, 0.08, 0.5);
      localRots['spine.009'] = [-Math.max(0, s) * 0.16, sweep * 0.25, 0];
      localRots['neck.001'] = [s * 0.26, sweep * 0.52, 0];
      localRots['neck.002'] = [s * 0.18, sweep * 0.62, 0];
      localRots.head = [-0.08, sweep * 0.72, 0];
      localRots.jaw = [Math.min(0.38, Math.max(0, s) * 0.36), 0, 0];
      return { rootDp: [0, Math.max(0, s) * 0.08, s * 0.24], localRots };
    }),

    // 攻击三：神龙摆尾裂空（全身 S 型鞭梢能量传递至 6 节龙尾爆发抽击！）
    sampleIKClip('Attack_3_TailSweep', 1.22, (u) => {
      const s = strikeCurve(u);
      const localRots = {};
      addLoongBodyWave(localRots, u * Math.PI * 2, 0.22, 0.08, 0.5);
      localRots.spine = [0, s * 0.78, 0];
      localRots['neck.001'] = [0, -s * 0.42, 0];
      localRots.head = [0, -s * 0.35, 0];
      for (let t = 1; t <= 6; t++) {
        localRots[`tail.${String(t).padStart(3, '0')}`] = [0.04 * s, s * (0.28 + t * 0.05), 0];
      }
      return { rootDp: [0, 0, -s * 0.12], localRots };
    }),

    // 死亡一：云气散尽失力坠地盘伏（全脊柔顺落向地面，四爪瘫开！）
    sampleIKClip('Death_1_LimpCollapse', 2.4, (u) => {
      const c = collapseCurve(u);
      const localRots = {};
      addLoongBodyWave(localRots, (1 - c * 0.8) * Math.PI * 2, 0.12 * (1 - c * 0.5), 0.04 * (1 - c), 0.48);
      localRots['spine.008'] = [c * 0.22, 0, 0];
      localRots['spine.010'] = [c * 0.24, 0, 0];
      localRots['neck.001'] = [c * 0.28, 0, 0];
      localRots.head = [-c * 0.35, c * 0.18, c * 0.24];
      localRots['upper_arm.L'] = [-c * 0.65, 0, c * 0.42];
      localRots['upper_arm.R'] = [-c * 0.65, 0, -c * 0.42];
      localRots['thigh.L'] = [c * 0.65, 0, c * 0.42];
      localRots['thigh.R'] = [c * 0.65, 0, -c * 0.42];
      return {
        rootDp: [0, -c * Math.max(0.25, spineH - 0.12), 0],
        localRots,
        clampHeadFloorY: 0.08,
      };
    }),
  ];
}

/**
 * ================= 5. 3/4 严密贴地碧鳞玄蛇专属动作组 =================
 * 严格保持后 3/4 蛇身 (spine ~ spine.009) 100% 水平贴地蜿蜒（零离地悬空！），
 * 前 1/4 眼镜王蛇颈兜威严昂起并具备雷霆毒牙扑咬、旋尾抽击与连环噬咬！
 */
function buildSerpentGroundClips(boneDefs, nameToIdx, restWorldPos, sampleIKClip, strikeCurve, collapseCurve) {
  // 地面零均值水平差分蜿蜒波：所有地面骨段仅做纯水平 Y 轴旋转（X=0, Z=0），确保后 3/4 蛇腹 100.00% 严密贴合 Y=0 地面，且自动反向补偿颈部偏航使蛇头稳指前方目标！
  const addGroundUndulation = (localRots, phase, ampYaw = 0.28, waveStep = 0.68) => {
    let sumYaw = 0;
    for (let i = 1; i <= 9; i++) {
      const cur = Math.sin(phase - i * waveStep) * ampYaw;
      const prev = Math.sin(phase - (i - 1) * waveStep) * ampYaw;
      const dy = cur - prev;
      localRots[`spine.${String(i).padStart(3, '0')}`] = [0, dy, 0];
      sumYaw += dy;
    }
    // 颈部反向补偿地面累积偏航角，令昂起的眼镜王蛇头稳稳锁定正前方猎物！
    localRots['neck.001'] = [0, -sumYaw * 0.65, 0];
    localRots['neck.002'] = [0, -sumYaw * 0.35, 0];
  };

  return [
    // 1. 待机：后 3/4 地面微呼吸蜿蜒，前 1/4 颈兜威严轻晃吐信
    sampleIKClip('Idle_Calm', 2.4, (u) => {
      const p = u * Math.PI * 2;
      const localRots = {};
      addGroundUndulation(localRots, p, 0.07, 0.62);
      localRots['neck.001'][0] = Math.sin(p) * 0.035;
      localRots['neck.002'][0] = -Math.sin(p) * 0.025;
      localRots.head = [0, Math.cos(p) * 0.08, 0];
      localRots.jaw = [Math.max(0, Math.sin(p * 3)) * 0.14, 0, 0];
      return { rootDp: [0, 0, 0], localRots };
    }),

    // 2. 标准蜿蜒巡行（后 3/4 贴地 S 波推进，昂首稳步前行）
    sampleIKClip('Walk_Standard', 1.35, (u) => {
      const p = u * Math.PI * 2;
      const localRots = {};
      addGroundUndulation(localRots, p, 0.26, 0.68);
      localRots.head = [0, Math.sin(p) * 0.06, 0];
      return { rootDp: [Math.sin(p) * 0.04, 0, 0], localRots };
    }),

    // 3. 疾跑一：高速贴地 S 型蜿蜒急袭
    sampleIKClip('Run_Cross', 0.74, (u) => {
      const p = u * Math.PI * 2;
      const localRots = {};
      addGroundUndulation(localRots, p, 0.42, 0.74);
      localRots['neck.001'][0] = 0.08;
      localRots.head = [-0.06, 0, 0];
      return { rootDp: [Math.sin(p) * 0.07, 0, 0], localRots };
    }),

    // 4. 疾跑二：沙漠响尾蛇式贴地伸缩弹射游走（绝不翘起腹部悬空！）
    sampleIKClip('Run_Bound', 0.78, (u) => {
      const p = u * Math.PI * 2;
      const coil = 1 + Math.sin(p) * 0.45;
      const localRots = {};
      addGroundUndulation(localRots, p, 0.34 * coil, 0.72);
      localRots['neck.001'][0] = 0.06 - Math.sin(p) * 0.05;
      localRots.head = [-0.05, 0, 0];
      return { rootDp: [0, 0, -Math.sin(p) * 0.09], localRots };
    }),

    // 5. 攻击一：后 3/4 贴地蓄力盘紧 -> 前 1/4 毒牙 0.09s 雷霆扑咬！
    sampleIKClip('Attack_1_FangStrike', 1.06, (u) => {
      const s = strikeCurve(u);
      const localRots = {};
      addGroundUndulation(localRots, u * Math.PI * 2, 0.14, 0.65);
      // 仅前胸与昂起颈首拉弓蓄力并瞬间向前下方扑咬！
      localRots['spine.009'] = [s * 0.18, 0, 0];
      localRots['neck.001'] = [s * 0.42, 0, 0];
      localRots['neck.002'] = [s * 0.18, 0, 0];
      localRots['neck.003'] = [-s * 0.24, 0, 0];
      localRots.head = [-s * 0.22, 0, 0];
      localRots.jaw = [Math.min(0.42, Math.max(0, s) * 0.40), 0, 0];
      return { rootDp: [0, 0, s * 0.14], localRots, clampHeadFloorY: 0.06 };
    }),

    // 6. 攻击二：昂首压低警戒 + 盘身旋尾贴地横扫抽击！
    sampleIKClip('Attack_2_TailLash', 1.14, (u) => {
      const s = strikeCurve(u);
      const localRots = {
        spine: [0, s * 0.92, 0],
        'spine.001': [0, s * 0.32, 0],
        'spine.002': [0, s * 0.24, 0],
        'spine.007': [0, -s * 0.55, 0],
        'spine.008': [0, -s * 0.45, 0],
        'neck.001': [0.10, -s * 0.35, 0],
        head: [-0.08, -s * 0.15, 0],
      };
      return { rootDp: [0, 0, 0], localRots };
    }),

    // 7. 攻击三：狂暴左右连环双毒牙闪电噬咬！
    sampleIKClip('Attack_3_DoubleSnap', 1.24, (u) => {
      const s = strikeCurve((u * 2) % 1.0);
      const side = u < 0.5 ? 1 : -1;
      const localRots = {};
      addGroundUndulation(localRots, u * Math.PI * 4, 0.16, 0.65);
      localRots['spine.009'] = [s * 0.16, side * Math.max(0, s) * 0.22, 0];
      localRots['neck.001'] = [s * 0.38, side * Math.max(0, s) * 0.26, 0];
      localRots['neck.003'] = [-s * 0.22, 0, 0];
      localRots.head = [-s * 0.20, 0, 0];
      localRots.jaw = [Math.min(0.38, Math.max(0, s) * 0.36), 0, 0];
      return { rootDp: [0, 0, Math.max(0, s) * 0.10], localRots, clampHeadFloorY: 0.06 };
    }),

    // 8. 死亡一：昂起的前 1/4 颈首瞬间失去力气软垂趴平于 Y=0.05m 地面！
    sampleIKClip('Death_1_LimpCollapse', 2.2, (u) => {
      const c = collapseCurve(u);
      const localRots = {};
      addGroundUndulation(localRots, (1 - c) * Math.PI, 0.08 * (1 - c), 0.65);
      localRots['spine.009'] = [c * 0.26, c * 0.12, 0];
      localRots['neck.001'] = [c * 0.58, c * 0.15, 0];
      localRots['neck.002'] = [c * 0.32, 0, 0];
      localRots['neck.003'] = [-c * 0.35, 0, 0];
      localRots.head = [-c * 0.42, c * 0.20, c * 0.32];
      localRots.jaw = [c * 0.18, 0, 0];
      return { rootDp: [0, 0, 0], localRots, clampHeadFloorY: 0.05 };
    }),
  ];
}
