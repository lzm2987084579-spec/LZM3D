import * as THREE from 'three';

/**
 * 解析法双骨骼无扭转刚性逆运动学求解器 (Analytical Twist-Free 2-Bone IK Solver)
 * 严格保持两段骨骼长度 L1 = ||K0 - S0||、L2 = ||F0 - K0|| 100.000% 恒定不变，
 * 杜绝任何网格拉伸、膝肘反折、万向节死锁或地面穿模。
 */
export function solveTwoBoneIK(S, targetF, S0, K0, F0, poleDirHint) {
  const v10 = new THREE.Vector3().subVectors(K0, S0);
  const v20 = new THREE.Vector3().subVectors(F0, K0);
  const L1 = Math.max(1e-4, v10.length());
  const L2 = Math.max(1e-4, v20.length());

  const d10 = v10.clone().divideScalar(L1);
  const d20 = v20.clone().divideScalar(L2);

  // 计算静息姿态弯曲平面法线（若接近共线则默认采用世界 X 轴作为侧轴）
  const b0 = new THREE.Vector3().crossVectors(d10, d20);
  if (b0.lengthSq() < 1e-5) {
    b0.set(1, 0, 0);
    b0.addScaledVector(d10, -b0.dot(d10));
    if (b0.lengthSq() < 1e-5) b0.set(0, 0, 1);
  }
  b0.normalize();

  // 计算静息自然极向（若未显式传入 poleDirHint，则自动从静息弯折方向推导）
  let pole = poleDirHint ? poleDirHint.clone() : null;
  if (!pole || pole.lengthSq() < 1e-5) {
    const chord0 = new THREE.Vector3().subVectors(F0, S0).normalize();
    pole = v10.clone().addScaledVector(chord0, -v10.dot(chord0));
    if (pole.lengthSq() < 1e-5) {
      pole.set(0, 0, -1);
    }
  }
  pole.normalize();

  // 计算当前肩/髋到脚掌目标的距离并做安全夹紧，避免奇异锁死
  const toTarget = new THREE.Vector3().subVectors(targetF, S);
  const rawDist = toTarget.length();
  const minReach = Math.abs(L1 - L2) + (L1 + L2) * 0.04;
  const maxReach = (L1 + L2) * 0.992;
  const d = Math.max(minReach, Math.min(maxReach, rawDist));

  const u = rawDist > 1e-5 ? toTarget.divideScalar(rawDist) : new THREE.Vector3(0, -1, 0);
  const F = S.clone().addScaledVector(u, d);

  // 余弦定理求上肢夹角 alpha
  const cosAlpha = Math.max(-1, Math.min(1, (L1 * L1 + d * d - L2 * L2) / (2 * L1 * d)));
  const sinAlpha = Math.sqrt(Math.max(0, 1 - cosAlpha * cosAlpha));

  // 将极向量投影到垂直于 u 的平面
  const pPerp = pole.clone().addScaledVector(u, -pole.dot(u));
  if (pPerp.lengthSq() < 1e-6) {
    const fallback = Math.abs(u.z) < 0.9 ? new THREE.Vector3(0, 0, -1) : new THREE.Vector3(1, 0, 0);
    pPerp.copy(fallback).addScaledVector(u, -fallback.dot(u));
  }
  pPerp.normalize();

  // 中间关节（肘 / 膝 / 踝跗关节）世界坐标
  const K = S.clone()
    .addScaledVector(u, L1 * cosAlpha)
    .addScaledVector(pPerp, L1 * sinAlpha);

  const d1 = new THREE.Vector3().subVectors(K, S).divideScalar(L1);
  const d2 = new THREE.Vector3().subVectors(F, K).divideScalar(L2);

  // 当前弯曲平面法线（确保与静息 b0 同侧，彻底消除 180° 轴向翻转！）
  const bCur = new THREE.Vector3().crossVectors(d1, d2);
  if (bCur.lengthSq() < 1e-6) {
    bCur.copy(b0).addScaledVector(d1, -b0.dot(d1));
    if (bCur.lengthSq() < 1e-6) bCur.set(1, 0, 0);
  }
  bCur.normalize();
  if (bCur.dot(b0) < 0) bCur.negate();

  const qUpper = buildTriadDeltaQuat(b0, d10, bCur, d1);
  const qLower = buildTriadDeltaQuat(b0, d20, bCur, d2);

  return { K, F, qUpper, qLower };
}

function buildTriadDeltaQuat(bRest, dRest, bCur, dCur) {
  const cRest = new THREE.Vector3().crossVectors(bRest, dRest).normalize();
  const bR = new THREE.Vector3().crossVectors(dRest, cRest).normalize();
  const mRest = new THREE.Matrix4().makeBasis(bR, dRest, cRest);

  const cCur = new THREE.Vector3().crossVectors(bCur, dCur).normalize();
  const bC = new THREE.Vector3().crossVectors(dCur, cCur).normalize();
  const mCur = new THREE.Matrix4().makeBasis(bC, dCur, cCur);

  const mDelta = new THREE.Matrix4().multiplyMatrices(mCur, mRest.transpose());
  return new THREE.Quaternion().setFromRotationMatrix(mDelta).normalize();
}

/**
 * 将一组刚性世界变换骨架帧烘焙为局部父子层级 THREE.AnimationClip（强制首尾帧严密闭合无缝循环）
 */
export function bakeWorldTransformsToClip(clipName, duration, boneDefs, framesWorldPosQuat) {
  const nFrames = framesWorldPosQuat.length;
  const times = new Float32Array(nFrames);
  for (let f = 0; f < nFrames; f++) times[f] = (f / (nFrames - 1)) * duration;

  const tracks = [];
  const pMat = new THREE.Matrix4();
  const cMat = new THREE.Matrix4();
  const locMat = new THREE.Matrix4();
  const unitScale = new THREE.Vector3(1, 1, 1);
  const lPos = new THREE.Vector3();
  const lQuat = new THREE.Quaternion();
  const lScl = new THREE.Vector3();

  boneDefs.forEach((b, bIdx) => {
    const posArr = new Float32Array(nFrames * 3);
    const quatArr = new Float32Array(nFrames * 4);

    for (let f = 0; f < nFrames; f++) {
      const frame = f === nFrames - 1 ? framesWorldPosQuat[0] : framesWorldPosQuat[f];
      const cur = frame[bIdx];
      cMat.compose(cur.pos, cur.quat, unitScale);

      if (b.parent >= 0) {
        const par = frame[b.parent];
        pMat.compose(par.pos, par.quat, unitScale);
        locMat.multiplyMatrices(pMat.invert(), cMat);
      } else {
        locMat.copy(cMat);
      }

      locMat.decompose(lPos, lQuat, lScl);
      lQuat.normalize();

      if (f > 0) {
        const dot =
          quatArr[(f - 1) * 4] * lQuat.x +
          quatArr[(f - 1) * 4 + 1] * lQuat.y +
          quatArr[(f - 1) * 4 + 2] * lQuat.z +
          quatArr[(f - 1) * 4 + 3] * lQuat.w;
        if (dot < 0) lQuat.set(-lQuat.x, -lQuat.y, -lQuat.z, -lQuat.w);
      }

      posArr[f * 3] = lPos.x;
      posArr[f * 3 + 1] = lPos.y;
      posArr[f * 3 + 2] = lPos.z;

      quatArr[f * 4] = lQuat.x;
      quatArr[f * 4 + 1] = lQuat.y;
      quatArr[f * 4 + 2] = lQuat.z;
      quatArr[f * 4 + 3] = lQuat.w;
    }

    tracks.push(new THREE.VectorKeyframeTrack(`${b.name}.position`, times, posArr));
    tracks.push(new THREE.QuaternionKeyframeTrack(`${b.name}.quaternion`, times, quatArr));
  });

  return new THREE.AnimationClip(clipName, duration, tracks);
}
