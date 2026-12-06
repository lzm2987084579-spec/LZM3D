import fs from 'node:fs';
import * as THREE from 'three';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { solveTwoBoneIK, bakeWorldTransformsToClip } from './limb_ik_solver.mjs';

// 兼容 Node 环境运行 Three.js FBXLoader（静默掉多于 4 权重的控制台冗余提示）
if (!globalThis.window) globalThis.window = globalThis;
if (!globalThis.document) {
  globalThis.document = { createElementNS: () => ({ style: {} }) };
}

/**
 * 解析单个 FBX 文件并返回其 Three.js Group、骨骼节点表与原始动画剪辑池
 */
export function loadParsedFBX(fbxPath) {
  const buf = fs.readFileSync(fbxPath);
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const origWarn = console.warn;
  console.warn = (...args) => {
    if (typeof args[0] === 'string' && args[0].includes('more than 4 skinning weights')) return;
    origWarn(...args);
  };
  let group;
  try {
    const loader = new FBXLoader();
    group = loader.parse(ab, '');
  } finally {
    console.warn = origWarn;
  }
  group.updateMatrixWorld(true);

  // 对所有四元数轨道做半球符号连续化，杜绝插值翻转
  for (const clip of group.animations || []) {
    for (const tr of clip.tracks) {
      if (tr instanceof THREE.QuaternionKeyframeTrack || tr.name.endsWith('.quaternion')) {
        const v = tr.values;
        for (let k = 4; k < v.length; k += 4) {
          const dot = v[k - 4] * v[k] + v[k - 3] * v[k + 1] + v[k - 2] * v[k + 2] + v[k - 1] * v[k + 3];
          if (dot < 0) {
            v[k] = -v[k];
            v[k + 1] = -v[k + 1];
            v[k + 2] = -v[k + 2];
            v[k + 3] = -v[k + 3];
          }
        }
      }
    }
  }

  const bones = [];
  const boneByName = new Map();
  group.traverse((o) => {
    if (o.isBone) {
      bones.push(o);
      boneByName.set(o.name, o);
    }
  });

  return { group, bones, boneByName, animations: group.animations || [] };
}

/**
 * 从商业级野猪三套 FBX（动画4：迈步蓄力猛冲挑顶、动画5：人立扬双蹄重踏、动画6：退步受击硬直）
 * 与标准公牛/骏马 FBX 中提取【归一化无量纲四足运动捕获模板】，
 * 可零滑步重定向上任意自研四足生物（野猪、重犇、皇鹿、烈驹、苍狼、魔龙、瑞麟、狮鹫、四足恐龙等）！
 */
export function loadNormalizedBoarAndQuadTemplates(uploadDir) {
  const boar4 = loadParsedFBX(`${uploadDir}/media_1796474833169_0053e2d4.fbx`);
  const boar5 = loadParsedFBX(`${uploadDir}/media_1796474833177_71525935.fbx`);
  const boar6 = loadParsedFBX(`${uploadDir}/media_1796474833177_66fe0a8f.fbx`);
  const bull = loadParsedFBX(`${uploadDir}/media_1796474976119_070fea08.fbx`);
  const wolf = loadParsedFBX(`${uploadDir}/media_1796475003747_d2945692.fbx`);

  const extractBip001Template = (fbx, clipIdx = 0) => {
    const clip = fbx.animations[clipIdx];
    const mx = new THREE.AnimationMixer(fbx.group);
    mx.clipAction(clip).play();

    const getB = (n) => fbx.boneByName.get(n);
    const pel = getB('Bip001-Pelvis');
    const sp1 = getB('Bip001-Spine');
    const sp2 = getB('Bip001-Spine1');
    const neck = getB('Bip001-Neck');
    const head = getB('Bip001-Head');
    const jaw = getB('Bip001-Jaw');
    const tail = getB('Bip001-Tail');
    const lf = getB('Bip001-L-Finger0') || getB('Bip001-L-Hand');
    const rf = getB('Bip001-R-Finger0') || getB('Bip001-R-Hand');
    const lb = getB('Bip001-L-Toe0') || getB('Bip001-L-Foot');
    const rb = getB('Bip001-R-Toe0') || getB('Bip001-R-Foot');

    mx.setTime(0);
    fbx.group.updateMatrixWorld(true);

    const pel0 = pel.getWorldPosition(new THREE.Vector3());
    const head0 = head.getWorldPosition(new THREE.Vector3());
    const lf0 = lf.getWorldPosition(new THREE.Vector3());
    const rf0 = rf.getWorldPosition(new THREE.Vector3());
    const lb0 = lb.getWorldPosition(new THREE.Vector3());
    const rb0 = rb.getWorldPosition(new THREE.Vector3());

    const refHeight = Math.max(1e-3, pel0.y - Math.min(lf0.y, rf0.y, lb0.y, rb0.y));
    const refLength = Math.max(1e-3, ((lf0.z + rf0.z) * 0.5) - ((lb0.z + rb0.z) * 0.5));
    const refWidth = Math.max(1e-3, (Math.abs(lf0.x - rf0.x) + Math.abs(lb0.x - rb0.x)) * 0.5);

    const qPel0Inv = pel.getWorldQuaternion(new THREE.Quaternion()).invert();
    const qSp20Inv = sp2.getWorldQuaternion(new THREE.Quaternion()).invert();
    const qNeck0Inv = neck.getWorldQuaternion(new THREE.Quaternion()).invert();
    const qHead0Inv = head.getWorldQuaternion(new THREE.Quaternion()).invert();
    const qTail0Inv = tail ? tail.getWorldQuaternion(new THREE.Quaternion()).invert() : new THREE.Quaternion();

    const sampleCount = Math.max(36, Math.round(clip.duration * 36) + 1);
    const samples = [];

    for (let s = 0; s < sampleCount; s++) {
      const u = s === sampleCount - 1 ? 0 : s / (sampleCount - 1);
      mx.setTime(u * clip.duration);
      fbx.group.updateMatrixWorld(true);

      const pelP = pel.getWorldPosition(new THREE.Vector3());
      const lfP = lf.getWorldPosition(new THREE.Vector3());
      const rfP = rf.getWorldPosition(new THREE.Vector3());
      const lbP = lb.getWorldPosition(new THREE.Vector3());
      const rbP = rb.getWorldPosition(new THREE.Vector3());

      const dqPel = pel.getWorldQuaternion(new THREE.Quaternion()).multiply(qPel0Inv).normalize();
      const dqSp2 = sp2.getWorldQuaternion(new THREE.Quaternion()).multiply(qSp20Inv).normalize();
      const dqNeck = neck.getWorldQuaternion(new THREE.Quaternion()).multiply(qNeck0Inv).normalize();
      const dqHead = head.getWorldQuaternion(new THREE.Quaternion()).multiply(qHead0Inv).normalize();
      const dqTail = tail ? tail.getWorldQuaternion(new THREE.Quaternion()).multiply(qTail0Inv).normalize() : new THREE.Quaternion();

      samples.push({
        pelvisNormDp: [
          (pelP.x - pel0.x) / refWidth,
          (pelP.y - pel0.y) / refHeight,
          (pelP.z - pel0.z) / refLength,
        ],
        flNormDp: [
          (lfP.x - lf0.x) / refWidth,
          Math.max(0, lfP.y - lf0.y) / refHeight,
          (lfP.z - lf0.z) / refLength,
        ],
        frNormDp: [
          (rfP.x - rf0.x) / refWidth,
          Math.max(0, rfP.y - rf0.y) / refHeight,
          (rfP.z - rf0.z) / refLength,
        ],
        blNormDp: [
          (lbP.x - lb0.x) / refWidth,
          Math.max(0, lbP.y - lb0.y) / refHeight,
          (lbP.z - lb0.z) / refLength,
        ],
        brNormDp: [
          (rbP.x - rb0.x) / refWidth,
          Math.max(0, rbP.y - rb0.y) / refHeight,
          (rbP.z - rbP.z) / refLength,
        ],
        dqPel,
        dqSp2,
        dqNeck,
        dqHead,
        dqTail,
      });
    }

    mx.stopAllAction();
    mx.uncacheRoot(fbx.group);
    return { duration: clip.duration, samples };
  };

  const extractAnimalArmatureTemplate = (fbx, clipRegex) => {
    const idleClip = fbx.animations.find((a) => /\|Idle$/i.test(a.name)) || fbx.animations[0];
    const clip = fbx.animations.find((a) => clipRegex.test(a.name)) || idleClip;
    const mx = new THREE.AnimationMixer(fbx.group);

    const getB = (n) => fbx.boneByName.get(n);
    const pel = getB('Back');
    const sp2 = getB('Torso3') || getB('Torso2');
    const neck = getB('Neck2') || getB('Neck1');
    const head = getB('Head');
    const tail = getB('Tail2') || getB('Tail1');
    const lf = getB('FFL') || getB('IKFrontLegL');
    const rf = getB('FFR') || getB('IKFrontLegR');
    const lb = getB('FFBL') || getB('IKBackLegL');
    const rb = getB('FFBR') || getB('IKBackLegR');

    const actIdle = mx.clipAction(idleClip);
    actIdle.play();
    mx.setTime(0);
    fbx.group.updateMatrixWorld(true);

    const pel0 = pel.getWorldPosition(new THREE.Vector3());
    const lf0 = lf.getWorldPosition(new THREE.Vector3());
    const rf0 = rf.getWorldPosition(new THREE.Vector3());
    const lb0 = lb.getWorldPosition(new THREE.Vector3());
    const rb0 = rb.getWorldPosition(new THREE.Vector3());

    const refHeight = Math.max(1e-3, pel0.y - Math.min(lf0.y, rf0.y, lb0.y, rb0.y));
    const refLength = Math.max(1e-3, ((lf0.z + rf0.z) * 0.5) - ((lb0.z + rb0.z) * 0.5));
    const refWidth = Math.max(1e-3, (Math.abs(lf0.x - rf0.x) + Math.abs(lb0.x - rb0.x)) * 0.5);

    const qPel0Inv = pel.getWorldQuaternion(new THREE.Quaternion()).invert();
    const qSp20Inv = sp2.getWorldQuaternion(new THREE.Quaternion()).invert();
    const qNeck0Inv = neck.getWorldQuaternion(new THREE.Quaternion()).invert();
    const qHead0Inv = head.getWorldQuaternion(new THREE.Quaternion()).invert();
    const qTail0Inv = tail ? tail.getWorldQuaternion(new THREE.Quaternion()).invert() : new THREE.Quaternion();

    mx.stopAllAction();
    const act = mx.clipAction(clip);
    act.play();

    const sampleCount = Math.max(32, Math.round(Math.min(3.5, clip.duration) * 36) + 1);
    const samples = [];

    for (let s = 0; s < sampleCount; s++) {
      const u = s === sampleCount - 1 ? 0 : s / (sampleCount - 1);
      mx.setTime(u * clip.duration);
      fbx.group.updateMatrixWorld(true);

      const pelP = pel.getWorldPosition(new THREE.Vector3());
      const lfP = lf.getWorldPosition(new THREE.Vector3());
      const rfP = rf.getWorldPosition(new THREE.Vector3());
      const lbP = lb.getWorldPosition(new THREE.Vector3());
      const rbP = rb.getWorldPosition(new THREE.Vector3());

      samples.push({
        pelvisNormDp: [
          (pelP.x - pel0.x) / refWidth,
          (pelP.y - pel0.y) / refHeight,
          (pelP.z - pel0.z) / refLength,
        ],
        flNormDp: [
          (lfP.x - lf0.x) / refWidth,
          Math.max(0, lfP.y - lf0.y) / refHeight,
          (lfP.z - lf0.z) / refLength,
        ],
        frNormDp: [
          (rfP.x - rf0.x) / refWidth,
          Math.max(0, rfP.y - rf0.y) / refHeight,
          (rfP.z - rf0.z) / refLength,
        ],
        blNormDp: [
          (lbP.x - lb0.x) / refWidth,
          Math.max(0, lbP.y - lb0.y) / refHeight,
          (lbP.z - lb0.z) / refLength,
        ],
        brNormDp: [
          (rbP.x - rb0.x) / refWidth,
          Math.max(0, rbP.y - rb0.y) / refHeight,
          (rbP.z - rbP.z) / refLength,
        ],
        dqPel: pel.getWorldQuaternion(new THREE.Quaternion()).multiply(qPel0Inv).normalize(),
        dqSp2: sp2.getWorldQuaternion(new THREE.Quaternion()).multiply(qSp20Inv).normalize(),
        dqNeck: neck.getWorldQuaternion(new THREE.Quaternion()).multiply(qNeck0Inv).normalize(),
        dqHead: head.getWorldQuaternion(new THREE.Quaternion()).multiply(qHead0Inv).normalize(),
        dqTail: tail ? tail.getWorldQuaternion(new THREE.Quaternion()).multiply(qTail0Inv).normalize() : new THREE.Quaternion(),
      });
    }

    mx.stopAllAction();
    mx.uncacheRoot(fbx.group);
    return { duration: clip.duration, samples };
  };

  return {
    boar4Raw: boar4,
    boar5Raw: boar5,
    boar6Raw: boar6,
    chargeGore: extractBip001Template(boar4, 0),
    rearStomp: extractBip001Template(boar5, 0),
    hitStagger: extractBip001Template(boar6, 0),
    bullIdle1: extractAnimalArmatureTemplate(bull, /\|Idle$/i),
    bullIdle2: extractAnimalArmatureTemplate(bull, /\|Idle_2$/i),
    bullWalk: extractAnimalArmatureTemplate(bull, /\|Walk$/i),
    bullGallop: extractAnimalArmatureTemplate(bull, /\|Gallop$/i),
    bullKick: extractAnimalArmatureTemplate(bull, /\|Attack_Kick$/i),
    wolfIdle1: extractAnimalArmatureTemplate(wolf, /\|Idle$/i),
    wolfWalk: extractAnimalArmatureTemplate(wolf, /\|Walk$/i),
    wolfGallop: extractAnimalArmatureTemplate(wolf, /\|Gallop$/i),
    wolfAttack: extractAnimalArmatureTemplate(wolf, /\|Attack$/i),
  };
}

/**
 * 将提取出的【无量纲真实 FBX 四足模板】通过比例缩放 + 双骨骼刚性锁地 IK 烘焙至任意目标 Rigify 骨架！
 * 支持附加双翼（如西方魔龙、狮鹫）自然协同扇动。
 */
export function bakeTemplateOntoQuadrupedRig(clipName, template, boneDefs, limbMap, options = {}) {
  const {
    durationScale = 1.0,
    strideScale = 1.0,
    poseScale = 0.85,
    wingFlapAmp = 0.0,
    wingBaseFold = -0.15,
    jawOpenOnPeak = 0.0,
  } = options;

  const nameToIdx = new Map();
  const restPos = boneDefs.map((b, i) => {
    nameToIdx.set(b.name, i);
    return new THREE.Vector3(...b.worldPivot);
  });

  const rootIdx = 0;
  const pel0 = restPos[rootIdx];
  const fl0 = restPos[limbMap.FL.foot];
  const fr0 = restPos[limbMap.FR.foot];
  const bl0 = restPos[limbMap.BL.foot];
  const br0 = restPos[limbMap.BR.foot];

  const tgtHeight = Math.max(0.15, pel0.y - Math.min(fl0.y, fr0.y, bl0.y, br0.y));
  const tgtLength = Math.max(0.20, ((fl0.z + fr0.z) * 0.5) - ((bl0.z + rbZ(br0)) * 0.5));
  const tgtWidth = Math.max(0.10, (Math.abs(fl0.x - fr0.x) + Math.abs(bl0.x - br0.x)) * 0.5);

  const hasWings = nameToIdx.has('wing_upper.L');
  const hasJaw = nameToIdx.has('jaw') || nameToIdx.has('Jaw');
  const jawName = nameToIdx.has('jaw') ? 'jaw' : 'Jaw';

  const nFrames = template.samples.length;
  const outDuration = template.duration * durationScale;
  const frames = [];
  const idQ = new THREE.Quaternion();

  for (let f = 0; f < nFrames; f++) {
    const s = f === nFrames - 1 ? template.samples[0] : template.samples[f];
    const u = f === nFrames - 1 ? 0 : f / (nFrames - 1);
    const p = u * Math.PI * 2;

    const curPos = restPos.map((v) => v.clone());
    const curQuat = boneDefs.map(() => new THREE.Quaternion());

    // 1. 骨盆平移与旋转
    curPos[rootIdx].set(
      pel0.x + s.pelvisNormDp[0] * tgtWidth * poseScale,
      pel0.y + s.pelvisNormDp[1] * tgtHeight * poseScale,
      pel0.z + s.pelvisNormDp[2] * tgtLength * strideScale * poseScale
    );
    curQuat[rootIdx].copy(idQ).slerp(s.dqPel, poseScale);

    // 2. 沿脊柱、颈、头、尾传递真实 FBX 姿态旋转（骨长 100% 恒定！）
    boneDefs.forEach((b, idx) => {
      if (idx === rootIdx) return;
      const pIdx = b.parent;
      if (pIdx < 0) return;

      const nm = b.name;
      let targetWorldQ = curQuat[pIdx].clone();

      if (/^(spine\.00[123]|Spine|Spine1|Torso|Torso2|Torso3)$/i.test(nm)) {
        targetWorldQ = idQ.clone().slerp(s.dqSp2, poseScale);
      } else if (/^(neck|Neck)/i.test(nm)) {
        targetWorldQ = idQ.clone().slerp(s.dqNeck, poseScale);
      } else if (/^(head|Head)$/i.test(nm)) {
        targetWorldQ = idQ.clone().slerp(s.dqHead, Math.min(0.92, poseScale * 1.05));
      } else if (/^(tail|Tail)/i.test(nm)) {
        const tNum = parseInt(nm.replace(/\D/g, '') || '1', 10);
        const wave = new THREE.Quaternion().setFromEuler(
          new THREE.Euler(0, Math.sin(p - tNum * 0.45) * 0.08, 0)
        );
        targetWorldQ = idQ.clone().slerp(s.dqTail, 0.65).multiply(wave).normalize();
      } else if (hasJaw && nm === jawName) {
        const openAmt = jawOpenOnPeak * Math.max(0, Math.sin(u * Math.PI));
        const jQ = new THREE.Quaternion().setFromEuler(new THREE.Euler(openAmt, 0, 0));
        targetWorldQ = curQuat[pIdx].clone().multiply(jQ).normalize();
      } else if (hasWings && /^wing_/i.test(nm)) {
        const side = nm.endsWith('.L') ? 1 : -1;
        const isUpper = nm.includes('upper');
        const isFore = nm.includes('forearm');
        const lag = isUpper ? 0 : isFore ? 0.68 : 1.25;
        const scaleA = isUpper ? 1.0 : isFore ? 0.68 : 0.55;
        const flap = (Math.sin(p - lag) * wingFlapAmp + (isUpper ? wingBaseFold : wingBaseFold * 0.3)) * side;
        const wQ = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, flap * scaleA));
        targetWorldQ = curQuat[pIdx].clone().multiply(wQ).normalize();
      }

      const seg0 = restPos[idx].clone().sub(restPos[pIdx]);
      curPos[idx].copy(curPos[pIdx]).add(seg0.applyQuaternion(curQuat[pIdx]));
      curQuat[idx].copy(targetWorldQ);
    });

    // 3. 四肢解析法刚性双骨 IK（严格复刻源 FBX 真实抬脚迈步、蓄力退步与落地支撑，支撑脚 Y === restFootY 零滑步！）
    const applyLimb = (key, normDp, fRest) => {
      const lm = limbMap[key];
      const S = curPos[lm.upper].clone();
      const S0 = restPos[lm.upper];
      const K0 = restPos[lm.lower];
      const F0 = restPos[lm.foot];

      const tgtF = new THREE.Vector3(
        fRest.x + normDp[0] * tgtWidth * poseScale,
        fRest.y + normDp[1] * tgtHeight * Math.min(0.92, poseScale * 1.06),
        fRest.z + normDp[2] * tgtLength * strideScale * 0.88
      );

      // 自动沿静息肘/跗弯折方向给定无翻转极向
      const chord0 = F0.clone().sub(S0).normalize();
      const pole = K0.clone().sub(S0);
      pole.addScaledVector(chord0, -pole.dot(chord0));
      if (pole.lengthSq() < 1e-5) pole.set(fRest.x >= 0 ? 0.1 : -0.1, 0.05, -1);
      pole.normalize();

      const ik = solveTwoBoneIK(S, tgtF, S0, K0, F0, pole);
      curQuat[lm.upper].copy(ik.qUpper);
      curPos[lm.lower].copy(ik.K);
      curQuat[lm.lower].copy(ik.qLower);
      curPos[lm.foot].copy(ik.F);

      const liftRatio = Math.min(1, normDp[1] * 2.5);
      const footQ = new THREE.Quaternion().setFromEuler(new THREE.Euler(liftRatio * 0.38, 0, 0));
      curQuat[lm.foot].copy(footQ);

      for (const toeIdx of lm.toes || []) {
        const segT = restPos[toeIdx].clone().sub(F0);
        curPos[toeIdx].copy(curPos[lm.foot]).add(segT.applyQuaternion(footQ));
        if (curPos[toeIdx].y < 0.008) curPos[toeIdx].y = 0.008;
        curQuat[toeIdx].copy(footQ);
      }
    };

    applyLimb('FL', s.flNormDp, fl0);
    applyLimb('FR', s.frNormDp, fr0);
    applyLimb('BL', s.blNormDp, bl0);
    applyLimb('BR', s.brNormDp, br0);

    frames.push(boneDefs.map((_, idx) => ({ pos: curPos[idx], quat: curQuat[idx] })));
  }

  return bakeWorldTransformsToClip(clipName, outDuration, boneDefs, frames);
}

function rbZ(v) {
  return v.z;
}
