import fs from 'node:fs';
import * as THREE from 'three';
import { solveTwoBoneIK } from './limb_ik_solver.mjs';

/**
 * 从原始带动画的 .glb 文件中无损提取真实 Blender 骨骼关键帧世界矩阵：
 * 1. 100% 剔除 PoleTarget、root、冗余耳尖骨与无权重悬空刺骨 Body；对有权重 Body 应用刚体枢轴重定位定理移入脊柱中心；
 * 2. 将 IKFrontLeg/IKBackLeg 原地改名并重挂接至小腿末端，保留 100% 踝趾双关节细腻度且彻底消灭原点蜘蛛网线；
 * 3. 应用刚体枢轴重定位定理校准大腿/上臂骨骼至网格截面几何中心（蒙皮形变矩阵 100.000% 恒等不变！）；
 * 4. 自动检测每条腿峰值前摆相位 u_peak，基于肩/髋插槽相对变换合成精准【四肢交叉跑】与【同侧腾跃跑】；
 * 5. 构建三套高爆发弹道攻击与基于双骨刚性 IK 的零拉伸【四肢失力瘫趴死亡】。
 */
export function compileRetargetedRigifyGLB(srcGlbPath, options = {}) {
  const {
    targetSpan = 1.85,
    groundAtZero = true,
    hasEars = true,
    isHornet = false,
    isBipedDino = false,
  } = options;

  const buf = fs.readFileSync(srcGlbPath);
  const jsonLen = buf.readUInt32LE(12);
  const gltf = JSON.parse(buf.toString('utf8', 20, 20 + jsonLen));
  const binStart = 20 + jsonLen + 8;

  const getAcc = (accIdx) => {
    const acc = gltf.accessors[accIdx];
    const bv = gltf.bufferViews[acc.bufferView];
    const byteOffset = binStart + (bv.byteOffset || 0) + (acc.byteOffset || 0);
    const numComp =
      acc.type === 'SCALAR' ? 1 : acc.type === 'VEC2' ? 2 : acc.type === 'VEC3' ? 3 : acc.type === 'VEC4' ? 4 : 16;
    const count = acc.count;
    const ct = acc.componentType;
    const elemSize = ct === 5126 || ct === 5125 ? 4 : ct === 5123 || ct === 5122 ? 2 : 1;
    const stride = bv.byteStride || elemSize * numComp;
    const out = new Float32Array(count * numComp);

    for (let i = 0; i < count; i++) {
      const base = byteOffset + i * stride;
      for (let c = 0; c < numComp; c++) {
        const off = base + c * elemSize;
        let v = 0;
        if (ct === 5126) v = buf.readFloatLE(off);
        else if (ct === 5123) v = buf.readUInt16LE(off);
        else if (ct === 5122) v = buf.readInt16LE(off);
        else if (ct === 5125) v = buf.readUInt32LE(off);
        else if (ct === 5121) v = buf.readUInt8(off);
        else v = buf.readInt8(off);
        if (acc.normalized) {
          if (ct === 5121) v /= 255;
          else if (ct === 5123) v /= 65535;
        }
        out[i * numComp + c] = v;
      }
    }
    return { out, count, numComp };
  };

  const skin = gltf.skins[0];
  const jointNodeSet = new Set(skin.joints);

  // 1. 构建原始 Three.js 场景树
  const threeNodes = (gltf.nodes || []).map((n, i) => {
    const obj = jointNodeSet.has(i) ? new THREE.Bone() : new THREE.Object3D();
    obj.name = n.name || `Node_${i}`;
    if (n.matrix) {
      obj.matrix.fromArray(n.matrix);
      obj.matrix.decompose(obj.position, obj.quaternion, obj.scale);
    } else {
      if (n.translation) obj.position.set(...n.translation);
      if (n.rotation) obj.quaternion.set(...n.rotation);
      if (n.scale) obj.scale.set(...n.scale);
    }
    return obj;
  });

  const hasParent = new Set();
  (gltf.nodes || []).forEach((n, i) => {
    for (const c of n.children || []) {
      threeNodes[i].add(threeNodes[c]);
      hasParent.add(c);
    }
  });

  const sceneRoot = new THREE.Group();
  threeNodes.forEach((obj, i) => {
    if (!hasParent.has(i)) sceneRoot.add(obj);
  });
  sceneRoot.updateMatrixWorld(true);

  const restLocal = threeNodes.map((o) => ({
    p: o.position.clone(),
    q: o.quaternion.clone(),
    s: o.scale.clone(),
  }));
  const resetToBindPose = () => {
    threeNodes.forEach((o, i) => {
      o.position.copy(restLocal[i].p);
      o.quaternion.copy(restLocal[i].q);
      o.scale.copy(restLocal[i].s);
    });
    sceneRoot.updateMatrixWorld(true);
  };

  // 解析原始动画剪辑
  const rawClips = (gltf.animations || []).map((anim, aIdx) => {
    const tracks = [];
    for (const ch of anim.channels || []) {
      const targetNode = threeNodes[ch.target.node];
      if (!targetNode) continue;
      const samp = anim.samplers[ch.sampler];
      const times = getAcc(samp.input).out;
      const rawVals = getAcc(samp.output);
      let vals = rawVals.out;
      if (samp.interpolation === 'CUBICSPLINE') {
        const comp = rawVals.numComp;
        const clean = new Float32Array(times.length * comp);
        for (let k = 0; k < times.length; k++) {
          for (let c = 0; c < comp; c++) {
            clean[k * comp + c] = rawVals.out[(k * 3 + 1) * comp + c];
          }
        }
        vals = clean;
      }

      if (ch.target.path === 'rotation') {
        for (let k = 1; k < times.length; k++) {
          let dot = 0;
          for (let c = 0; c < 4; c++) dot += vals[(k - 1) * 4 + c] * vals[k * 4 + c];
          if (dot < 0) for (let c = 0; c < 4; c++) vals[k * 4 + c] = -vals[k * 4 + c];
        }
        tracks.push(new THREE.QuaternionKeyframeTrack(`${targetNode.name}.quaternion`, times, vals));
      } else if (ch.target.path === 'translation') {
        tracks.push(new THREE.VectorKeyframeTrack(`${targetNode.name}.position`, times, vals));
      } else if (ch.target.path === 'scale') {
        tracks.push(new THREE.VectorKeyframeTrack(`${targetNode.name}.scale`, times, vals));
      }
    }
    return new THREE.AnimationClip(anim.name || `Clip_${aIdx}`, -1, tracks);
  });

  // 2. 提取绑定姿态世界空间网格并统计每个原始关节的真实权重总和
  resetToBindPose();
  const origJointNodes = skin.joints.map((jIdx) => threeNodes[jIdx]);
  const origNameMap = new Map();
  origJointNodes.forEach((jn, idx) => origNameMap.set(jn.name, idx));

  const ibmRaw = getAcc(skin.inverseBindMatrices).out;
  const origBindSkinMats = origJointNodes.map((bNode, i) => {
    const ibm = new THREE.Matrix4().fromArray(ibmRaw, i * 16);
    return new THREE.Matrix4().multiplyMatrices(bNode.matrixWorld, ibm);
  });

  const materials = (
    gltf.materials || [{ name: 'Default', pbrMetallicRoughness: { baseColorFactor: [0.8, 0.8, 0.8, 1] } }]
  ).map((m, idx) => {
    const f = m.pbrMetallicRoughness?.baseColorFactor || [0.85, 0.85, 0.85, 1];
    return {
      name: (m.name || `Mat_${idx}`).replace(/[^\w\-]/g, '_'),
      color: [f[0], f[1], f[2]],
      roughness: m.pbrMetallicRoughness?.roughnessFactor ?? 0.62,
      metallic: m.pbrMetallicRoughness?.metallicFactor ?? 0.08,
    };
  });

  const rawPos = [];
  const rawNorm = [];
  const rawCol = [];
  const rawIdx = [];
  const rawMatIdx = [];
  const rawVertWeights = [];
  const weightSumPerOrigJoint = new Float64Array(origJointNodes.length);

  let vOffset = 0;
  const vTmp = new THREE.Vector3();
  const nTmp = new THREE.Vector3();
  const vSk = new THREE.Vector3();
  const nSk = new THREE.Vector3();
  const nMat = new THREE.Matrix3();

  // 为未蒙皮挂件网格（如 Stag_Horns 鹿角）寻找最近关节祖先
  const findNearestAncestorOrigJoint = (nodeObj) => {
    let cur = nodeObj;
    while (cur && cur !== sceneRoot) {
      const oi = origJointNodes.indexOf(cur);
      if (oi >= 0) return oi;
      cur = cur.parent;
    }
    return origNameMap.get('Head') ?? 0;
  };

  (gltf.nodes || []).forEach((nDef, nIdx) => {
    if (nDef.mesh === undefined) return;
    const meshDef = gltf.meshes[nDef.mesh];
    const objWorld = threeNodes[nIdx].matrixWorld;
    const objNormMat = new THREE.Matrix3().getNormalMatrix(objWorld);

    for (const prim of meshDef.primitives) {
      const pAcc = getAcc(prim.attributes.POSITION);
      const nAcc = prim.attributes.NORMAL !== undefined ? getAcc(prim.attributes.NORMAL) : null;
      const hasSkinAttrs = prim.attributes.JOINTS_0 !== undefined && prim.attributes.WEIGHTS_0 !== undefined;
      const jAcc = hasSkinAttrs ? getAcc(prim.attributes.JOINTS_0) : null;
      const wAcc = hasSkinAttrs ? getAcc(prim.attributes.WEIGHTS_0) : null;
      const fallbackJoint = hasSkinAttrs ? 0 : findNearestAncestorOrigJoint(threeNodes[nIdx]);
      const mIdx = prim.material ?? 0;
      const mCol = materials[mIdx]?.color || [0.8, 0.8, 0.8];

      for (let v = 0; v < pAcc.count; v++) {
        vTmp.set(pAcc.out[v * 3], pAcc.out[v * 3 + 1], pAcc.out[v * 3 + 2]);
        nTmp.set(nAcc ? nAcc.out[v * 3] : 0, nAcc ? nAcc.out[v * 3 + 1] : 1, nAcc ? nAcc.out[v * 3 + 2] : 0);

        if (hasSkinAttrs) {
          vSk.set(0, 0, 0);
          nSk.set(0, 0, 0);
          let wSum = 0;
          const vw = [];
          for (let k = 0; k < 4; k++) {
            const j = Math.round(jAcc.out[v * 4 + k]);
            const w = wAcc.out[v * 4 + k];
            if (w > 1e-5 && origBindSkinMats[j]) {
              wSum += w;
              vw.push([j, w]);
              weightSumPerOrigJoint[j] += w;
              vSk.addScaledVector(vTmp.clone().applyMatrix4(origBindSkinMats[j]), w);
              nMat.getNormalMatrix(origBindSkinMats[j]);
              nSk.addScaledVector(nTmp.clone().applyMatrix3(nMat), w);
            }
          }
          if (wSum > 1e-5) {
            vTmp.copy(vSk).divideScalar(wSum);
            nTmp.copy(nSk).normalize();
          } else {
            vTmp.applyMatrix4(objWorld);
            nTmp.applyMatrix3(objNormMat).normalize();
          }
          rawVertWeights.push(vw);
        } else {
          // 静态挂件（如皇鹿鹿角）变换至世界空间并刚性绑定至父骨骼 Head
          vTmp.applyMatrix4(objWorld);
          nTmp.applyMatrix3(objNormMat).normalize();
          rawVertWeights.push([[fallbackJoint, 1.0]]);
          weightSumPerOrigJoint[fallbackJoint] += 1.0;
        }

        rawPos.push(vTmp.x, vTmp.y, vTmp.z);
        rawNorm.push(nTmp.x, nTmp.y, nTmp.z);
        rawCol.push(mCol[0], mCol[1], mCol[2]);
      }

      if (prim.indices !== undefined) {
        const idxs = getAcc(prim.indices).out;
        for (let t = 0; t < idxs.length; t += 3) {
          rawIdx.push(vOffset + idxs[t], vOffset + idxs[t + 1], vOffset + idxs[t + 2]);
          rawMatIdx.push(mIdx);
        }
      } else {
        for (let t = 0; t < pAcc.count; t += 3) {
          rawIdx.push(vOffset + t, vOffset + t + 1, vOffset + t + 2);
          rawMatIdx.push(mIdx);
        }
      }
      vOffset += pAcc.count;
    }
  });

  // 在默认 Idle 第 0 帧测量脚底与绑定姿态高度差，确保播放时严密贴合 Y=0 地面
  const idleRef =
    rawClips.find((c) => /Idle$/i.test(c.name)) ||
    rawClips.find((c) => /Idle|Flying/i.test(c.name)) ||
    rawClips[0];
  let animFloorDeltaY = 0;
  if (idleRef && groundAtZero) {
    const mx = new THREE.AnimationMixer(sceneRoot);
    mx.clipAction(idleRef).play();
    mx.setTime(0);
    sceneRoot.updateMatrixWorld(true);
    let bindMinY = Infinity;
    let idleMinY = Infinity;
    for (const jn of origJointNodes) {
      if (/Foot|FF|FFB|Leg3/i.test(jn.name)) {
        const p = jn.getWorldPosition(new THREE.Vector3());
        if (p.y < idleMinY) idleMinY = p.y;
      }
    }
    mx.stopAllAction();
    mx.uncacheRoot(sceneRoot);
    resetToBindPose();
    for (const jn of origJointNodes) {
      if (/Foot|FF|FFB|Leg3/i.test(jn.name)) {
        const p = jn.getWorldPosition(new THREE.Vector3());
        if (p.y < bindMinY) bindMinY = p.y;
      }
    }
    if (Number.isFinite(bindMinY) && Number.isFinite(idleMinY)) {
      animFloorDeltaY = idleMinY - bindMinY;
    }
  }

  // 检测头尾朝向，统一旋转至 +Z 为正前方
  resetToBindPose();
  const headP = new THREE.Vector3();
  const tailP = new THREE.Vector3();
  let hCnt = 0;
  let tCnt = 0;
  origJointNodes.forEach((jn) => {
    const wp = jn.getWorldPosition(new THREE.Vector3());
    if (/^(Head|Mouth)$/i.test(jn.name)) {
      headP.add(wp);
      hCnt++;
    }
    if (/^(Tail1|Tail|Abdomen2|Abdomen|Back)$/i.test(jn.name)) {
      tailP.add(wp);
      tCnt++;
    }
  });
  let yawAlign = 0;
  if (hCnt > 0 && tCnt > 0) {
    headP.divideScalar(hCnt);
    tailP.divideScalar(tCnt);
    const dx = headP.x - tailP.x;
    const dz = headP.z - tailP.z;
    if (Math.abs(dx) > Math.abs(dz)) yawAlign = dx > 0 ? -Math.PI / 2 : Math.PI / 2;
    else if (dz < 0) yawAlign = Math.PI;
  }

  const rotMat = new THREE.Matrix4().makeRotationY(yawAlign);
  const rotNorm = new THREE.Matrix3().getNormalMatrix(rotMat);
  const vCount = rawPos.length / 3;
  let minX = Infinity, maxX = -Infinity;
  let minY = Infinity, maxY = -Infinity;
  let minZ = Infinity, maxZ = -Infinity;

  for (let i = 0; i < vCount; i++) {
    vTmp.set(rawPos[i * 3], rawPos[i * 3 + 1], rawPos[i * 3 + 2]).applyMatrix4(rotMat);
    nTmp.set(rawNorm[i * 3], rawNorm[i * 3 + 1], rawNorm[i * 3 + 2]).applyMatrix3(rotNorm).normalize();
    rawPos[i * 3] = vTmp.x;
    rawPos[i * 3 + 1] = vTmp.y;
    rawPos[i * 3 + 2] = vTmp.z;
    rawNorm[i * 3] = nTmp.x;
    rawNorm[i * 3 + 1] = nTmp.y;
    rawNorm[i * 3 + 2] = nTmp.z;
    if (vTmp.x < minX) minX = vTmp.x;
    if (vTmp.x > maxX) maxX = vTmp.x;
    if (vTmp.y < minY) minY = vTmp.y;
    if (vTmp.y > maxY) maxY = vTmp.y;
    if (vTmp.z < minZ) minZ = vTmp.z;
    if (vTmp.z > maxZ) maxZ = vTmp.z;
  }

  const maxDim = Math.max(maxX - minX, maxY - minY, maxZ - minZ, 1e-4);
  const normScale = targetSpan / maxDim;
  const cx = (minX + maxX) * 0.5;
  const cz = (minZ + maxZ) * 0.5;
  const floorY = groundAtZero ? minY + animFloorDeltaY : minY - 0.02 / normScale;

  for (let i = 0; i < vCount; i++) {
    rawPos[i * 3] = (rawPos[i * 3] - cx) * normScale;
    rawPos[i * 3 + 1] = (rawPos[i * 3 + 1] - floorY) * normScale;
    rawPos[i * 3 + 2] = (rawPos[i * 3 + 2] - cz) * normScale;
  }

  const toNormWorldPos = (wp) => {
    const p = wp.clone().applyMatrix4(rotMat);
    return new THREE.Vector3((p.x - cx) * normScale, (p.y - floorY) * normScale, (p.z - cz) * normScale);
  };
  const yawQuat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yawAlign);
  const toNormWorldQuat = (wq) => yawQuat.clone().multiply(wq).normalize();

  // 3. 净化骨骼树为标准 Rigify 结构
  resetToBindPose();
  const isDeletedBone = (name, oIdx) => {
    if (/PoleTarget|^root$|^Root$|_end$/i.test(name)) return true;
    // 耳朵仅在有耳物种保留根段 Ear1.L/R（重命名为 Ear.L/R），冗余耳尖段归并入耳根
    if (/^Ear/i.test(name)) {
      if (!hasEars) return true;
      if (/^Ear[2345]/i.test(name)) return true;
    }
    // 剔除无蒙皮权重的外部控制器骨 Body（如 Wolf 地面 Body、Triceratops 头顶高悬刺骨 Body）
    if (/^Body$/i.test(name) && weightSumPerOrigJoint[oIdx] < 10.0) return true;
    return false;
  };

  let cleanRootOrigIdx = origJointNodes.findIndex(
    (jn, idx) => !isDeletedBone(jn.name, idx) && /^(Hips|Back|Thorax)$/i.test(jn.name)
  );
  if (cleanRootOrigIdx < 0) {
    cleanRootOrigIdx = origJointNodes.findIndex(
      (jn, idx) => !isDeletedBone(jn.name, idx) && /^(Torso|Body)$/i.test(jn.name)
    );
  }
  if (cleanRootOrigIdx < 0) {
    cleanRootOrigIdx = origJointNodes.findIndex((jn, idx) => !isDeletedBone(jn.name, idx));
  }

  const keptOrigIndices = [];
  const origToCleanIdx = new Map();
  origJointNodes.forEach((jn, idx) => {
    if (isDeletedBone(jn.name, idx)) return;
    const cIdx = keptOrigIndices.length;
    keptOrigIndices.push(idx);
    origToCleanIdx.set(idx, cIdx);
  });

  // 统计每个原始关节所辖顶点的归一化世界几何质心（用于精准居中大腿与脊柱枢轴！）
  const jointMeshCentroids = origJointNodes.map(() => ({ sx: 0, sy: 0, sz: 0, sw: 0 }));
  for (let v = 0; v < vCount; v++) {
    const vx = rawPos[v * 3];
    const vy = rawPos[v * 3 + 1];
    const vz = rawPos[v * 3 + 2];
    for (const [j, w] of rawVertWeights[v]) {
      if (w > 0.1) {
        const st = jointMeshCentroids[j];
        st.sx += vx * w;
        st.sy += vy * w;
        st.sz += vz * w;
        st.sw += w;
      }
    }
  }

  const unsortedCleanBoneDefs = keptOrigIndices.map((origIdx, cIdx) => {
    const jn = origJointNodes[origIdx];
    const rawName = jn.name;
    let cleanName = rawName
      .replace(/^IKFrontLeg\.L$/i, 'FootFront.L')
      .replace(/^IKFrontLeg\.R$/i, 'FootFront.R')
      .replace(/^IKBackLeg\.L$/i, 'FootBack.L')
      .replace(/^IKBackLeg\.R$/i, 'FootBack.R')
      .replace(/^Ear1\.L$/i, 'Ear.L')
      .replace(/^Ear1\.R$/i, 'Ear.R')
      .replace(/^FrontLeg\.L\.001$/i, 'FrontLeg.R')
      .replace(/^FrontFoot2\.R$/i, 'FrontFoot.R')
      .replace(/^Body$/i, 'SpineCore');

    const findCleanByName = (...candidates) => {
      for (const cand of candidates) {
        const oi = origNameMap.get(cand);
        if (oi !== undefined && origToCleanIdx.has(oi) && origToCleanIdx.get(oi) !== cIdx) {
          return origToCleanIdx.get(oi);
        }
      }
      return -1;
    };

    let parentCleanIdx = -1;
    if (origIdx === cleanRootOrigIdx) {
      parentCleanIdx = -1;
    } else if (/^IKFrontLeg\.L$/i.test(rawName)) {
      parentCleanIdx = findCleanByName('FrontLowerLeg.L', 'FrontLowLeg.L');
    } else if (/^IKFrontLeg\.R$/i.test(rawName)) {
      parentCleanIdx = findCleanByName('FrontLowerLeg.R', 'FrontLowLeg.R');
    } else if (/^IKBackLeg\.L$/i.test(rawName)) {
      parentCleanIdx = findCleanByName('BackLowerLeg.L', 'BackLowLeg.L');
    } else if (/^IKBackLeg\.R$/i.test(rawName)) {
      parentCleanIdx = findCleanByName('BackLowerLeg.R', 'BackLowLeg.R');
    } else if (/^FF\.L$/i.test(rawName)) {
      parentCleanIdx = findCleanByName('IKFrontLeg.L', 'FrontLowerLeg.L');
    } else if (/^FF\.R$/i.test(rawName)) {
      parentCleanIdx = findCleanByName('IKFrontLeg.R', 'FrontLowerLeg.R');
    } else if (/^FFB\.L$/i.test(rawName)) {
      parentCleanIdx = findCleanByName('IKBackLeg.L', 'BackLowerLeg.L');
    } else if (/^FFB\.R$/i.test(rawName)) {
      parentCleanIdx = findCleanByName('IKBackLeg.R', 'BackLowerLeg.R');
    } else if (/^FrontFoot\.L$/i.test(rawName)) {
      parentCleanIdx = findCleanByName('FrontLowLeg.L', 'FrontLowerLeg.L', 'FrontLeg3.L');
    } else if (/^(FrontFoot\.R|FrontFoot2\.R)$/i.test(rawName)) {
      parentCleanIdx = findCleanByName('FrontLowLeg.R', 'FrontLowerLeg.R', 'FrontLeg3.R');
    } else if (/^MidFrontFoot\.L$/i.test(rawName)) {
      parentCleanIdx = findCleanByName('MidFrontLeg3.L');
    } else if (/^MidFrontFoot\.R$/i.test(rawName)) {
      parentCleanIdx = findCleanByName('MidFrontLeg3.R');
    } else if (/^BackFoot\.L$/i.test(rawName)) {
      parentCleanIdx = findCleanByName('BackLowLeg.L', 'BackLowerLeg.L', 'BackLeg3.L');
    } else if (/^BackFoot\.R$/i.test(rawName)) {
      parentCleanIdx = findCleanByName('BackLowLeg.R', 'BackLowerLeg.R', 'BackLeg3.R');
    } else if (/^MidBackFoot\.L$/i.test(rawName)) {
      parentCleanIdx = findCleanByName('MidBackLeg3.L');
    } else if (/^MidBackFoot\.R$/i.test(rawName)) {
      parentCleanIdx = findCleanByName('MidBackLeg3.R');
    } else if (/^Ear1\.(L|R)$/i.test(rawName)) {
      parentCleanIdx = findCleanByName('Head', 'Neck3', 'Neck');
    } else if (/^(FrontLeg\.L|FrontShoulder\.L)$/i.test(rawName)) {
      parentCleanIdx = findCleanByName('Shoulders', 'Torso3', 'Torso2', 'Thorax');
    } else if (/^(FrontLeg\.R|FrontShoulder\.R|FrontLeg\.L\.001)$/i.test(rawName)) {
      parentCleanIdx = findCleanByName('Shoulders', 'Torso3', 'Torso2', 'Thorax');
    } else if (/^(BackLeg\.L)$/i.test(rawName) && origNameMap.has('BackShoulder.L')) {
      parentCleanIdx = findCleanByName('BackShoulder.L');
    } else if (/^(BackLeg\.R)$/i.test(rawName) && origNameMap.has('BackShoulder.R')) {
      parentCleanIdx = findCleanByName('BackShoulder.R');
    } else if (/^(BackLeg\.L)$/i.test(rawName) && origNameMap.has('BackHip.L')) {
      parentCleanIdx = findCleanByName('BackHip.L');
    } else if (/^(BackLeg\.R)$/i.test(rawName) && origNameMap.has('BackHip.R')) {
      parentCleanIdx = findCleanByName('BackHip.R');
    } else if (/^(BackShoulder\.L|BackHip\.L|BackLeg\.L)$/i.test(rawName)) {
      parentCleanIdx = findCleanByName('Hips', 'Back', 'Thorax');
    } else if (/^(BackShoulder\.R|BackHip\.R|BackLeg\.R)$/i.test(rawName)) {
      parentCleanIdx = findCleanByName('Hips', 'Back', 'Thorax');
    } else if (/^Body$/i.test(rawName)) {
      parentCleanIdx = findCleanByName('Hips', 'Back');
    } else if (/^Back$/i.test(rawName) && origNameMap.has('Hips')) {
      parentCleanIdx = findCleanByName('Hips');
    } else {
      let p = jn.parent;
      while (p && p !== sceneRoot) {
        const pOrigIdx = origJointNodes.indexOf(p);
        if (pOrigIdx >= 0 && origToCleanIdx.has(pOrigIdx) && origToCleanIdx.get(pOrigIdx) !== cIdx) {
          parentCleanIdx = origToCleanIdx.get(pOrigIdx);
          break;
        }
        p = p.parent;
      }
      if (parentCleanIdx < 0 && origToCleanIdx.has(cleanRootOrigIdx) && origToCleanIdx.get(cleanRootOrigIdx) !== cIdx) {
        parentCleanIdx = origToCleanIdx.get(cleanRootOrigIdx);
      }
    }

    const rawBindWorldPos = toNormWorldPos(jn.getWorldPosition(new THREE.Vector3()));
    const bindWorldQuat = toNormWorldQuat(jn.getWorldQuaternion(new THREE.Quaternion()));

    // 刚体枢轴重定位定理 (Rigid Pivot Relocation Theorem)：
    // 1) 若为高悬外部刺骨 Body（如 Stegosaurus/Rat），将枢轴移至脊柱几何中心，消除高空绿线；
    // 2) 若为偏前的大腿骨 BackUpperLeg.L/R（如荒原苍狼 Wolf），将枢轴 Z 坐标向大腿真实网格截面中心拉回 50%，使骨骼严格居中！
    const centeredBindPos = rawBindWorldPos.clone();
    const mc = jointMeshCentroids[origIdx];

    if (/^Body$/i.test(rawName)) {
      const hipsOi = origNameMap.get('Hips') ?? origNameMap.get('Back');
      const torsoOi = origNameMap.get('Torso');
      if (hipsOi !== undefined && torsoOi !== undefined) {
        const pH = toNormWorldPos(origJointNodes[hipsOi].getWorldPosition(new THREE.Vector3()));
        const pT = toNormWorldPos(origJointNodes[torsoOi].getWorldPosition(new THREE.Vector3()));
        centeredBindPos.lerpVectors(pH, pT, 0.5);
      } else if (mc.sw > 0.1) {
        centeredBindPos.set(0, mc.sy / mc.sw, mc.sz / mc.sw);
      }
    } else if (/^(BackUpperLeg|BackUpLeg|FrontUpperLeg|FrontUpLeg)\.(L|R)$/i.test(rawName) && mc.sw > 0.5) {
      const meshCenterZ = mc.sz / mc.sw;
      centeredBindPos.z = rawBindWorldPos.z * 0.45 + meshCenterZ * 0.55;
    }

    const pivotDelta = centeredBindPos.clone().sub(rawBindWorldPos);

    return {
      name: cleanName,
      rawName,
      origIdx,
      parent: parentCleanIdx,
      rawBindWorldPos,
      bindWorldPos: centeredBindPos,
      pivotDelta,
      bindWorldQuat,
    };
  });

  // 对骨骼数组执行严格父先子后拓扑排序（修复 Rat/Trex 等原始关节乱序导致的 children 挂接与前向递推错序！）
  const cleanBoneDefs = [];
  {
    const oldToNew = new Int32Array(unsortedCleanBoneDefs.length).fill(-1);
    const childrenOf = new Map();
    unsortedCleanBoneDefs.forEach((b, idx) => {
      const p = b.parent >= 0 && b.parent !== idx ? b.parent : -1;
      if (!childrenOf.has(p)) childrenOf.set(p, []);
      childrenOf.get(p).push(idx);
    });
    const queue = [...(childrenOf.get(-1) || [])];
    const visited = new Set(queue);
    while (queue.length > 0) {
      const oldIdx = queue.shift();
      const newIdx = cleanBoneDefs.length;
      oldToNew[oldIdx] = newIdx;
      const oldB = unsortedCleanBoneDefs[oldIdx];
      cleanBoneDefs.push({
        ...oldB,
        parent: oldB.parent >= 0 && oldToNew[oldB.parent] >= 0 ? oldToNew[oldB.parent] : -1,
      });
      for (const ch of childrenOf.get(oldIdx) || []) {
        if (!visited.has(ch)) {
          visited.add(ch);
          queue.push(ch);
        }
      }
    }
    // 兜底防环：若有孤立环节点则挂至根下
    unsortedCleanBoneDefs.forEach((oldB, oldIdx) => {
      if (oldToNew[oldIdx] < 0) {
        oldToNew[oldIdx] = cleanBoneDefs.length;
        cleanBoneDefs.push({ ...oldB, parent: cleanBoneDefs.length > 0 ? 0 : -1 });
      }
    });
    origToCleanIdx.clear();
    cleanBoneDefs.forEach((cb, newIdx) => origToCleanIdx.set(cb.origIdx, newIdx));
  }

  // 重映射顶点蒙皮权重（保留 100% 有效骨骼权重；对于 root/PoleTarget 残留权重直接剔除并重归一化）
  const fallbackCleanRoot = origToCleanIdx.get(cleanRootOrigIdx) ?? 0;
  const mapDeletedOrigJoint = (oIdx) => {
    const nm = origJointNodes[oIdx].name;
    if (/^Ear.*\.L/i.test(nm)) {
      const eOi = origNameMap.get('Ear1.L');
      if (eOi !== undefined && origToCleanIdx.has(eOi)) return origToCleanIdx.get(eOi);
      const hOi = origNameMap.get('Head');
      if (hOi !== undefined && origToCleanIdx.has(hOi)) return origToCleanIdx.get(hOi);
    }
    if (/^Ear.*\.R/i.test(nm)) {
      const eOi = origNameMap.get('Ear1.R');
      if (eOi !== undefined && origToCleanIdx.has(eOi)) return origToCleanIdx.get(eOi);
      const hOi = origNameMap.get('Head');
      if (hOi !== undefined && origToCleanIdx.has(hOi)) return origToCleanIdx.get(hOi);
    }
    if (/^Body$/i.test(nm)) {
      const tOi = origNameMap.get('Torso') ?? origNameMap.get('Hips') ?? origNameMap.get('Back');
      if (tOi !== undefined && origToCleanIdx.has(tOi)) return origToCleanIdx.get(tOi);
    }
    // root / PoleTarget 等无效空控制器返回 -1，若顶点已有真实解剖骨骼权重则自动忽略它！
    return -1;
  };

  const skinIndices = new Uint16Array(vCount * 4);
  const skinWeights = new Float32Array(vCount * 4);
  for (let i = 0; i < vCount; i++) {
    const merged = new Map();
    for (const [oIdx, w] of rawVertWeights[i]) {
      if (origToCleanIdx.has(oIdx)) {
        const cIdx = origToCleanIdx.get(oIdx);
        merged.set(cIdx, (merged.get(cIdx) || 0) + w);
      } else {
        const mapped = mapDeletedOrigJoint(oIdx);
        if (mapped >= 0) merged.set(mapped, (merged.get(mapped) || 0) + w);
      }
    }
    if (merged.size === 0) merged.set(fallbackCleanRoot, 1.0);
    const sorted = Array.from(merged.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4);
    const sum = sorted.reduce((a, b) => a + b[1], 0) || 1;
    sorted.forEach((it, k) => {
      skinIndices[i * 4 + k] = it[0];
      skinWeights[i * 4 + k] = it[1] / sum;
    });
  }

  // 采样任意时刻 t 的无损等价世界矩阵：
  // wp_centered(t) = wp_raw(t) + eqQuat(t) * pivotDelta
  // 使得 eqQuat(t) * (v - bindWorldPos) + wp_centered(t) === eqQuat(t) * (v - rawBindWorldPos) + wp_raw(t) 100.000% 恒等！
  const unitScale = new THREE.Vector3(1, 1, 1);
  const computeCleanWorldFrames = (clip, timeSec) => {
    resetToBindPose();
    const mx = new THREE.AnimationMixer(sceneRoot);
    const act = mx.clipAction(clip);
    act.play();
    mx.setTime(Math.max(0, Math.min(clip.duration, timeSec)));
    sceneRoot.updateMatrixWorld(true);

    const worldMats = cleanBoneDefs.map((cb) => {
      const jn = origJointNodes[cb.origIdx];
      const wpRaw = toNormWorldPos(jn.getWorldPosition(new THREE.Vector3()));
      const wq = toNormWorldQuat(jn.getWorldQuaternion(new THREE.Quaternion()));
      const eqQuat = wq.clone().multiply(cb.bindWorldQuat.clone().invert()).normalize();
      const wpCentered = wpRaw.add(cb.pivotDelta.clone().applyQuaternion(eqQuat));
      return new THREE.Matrix4().compose(wpCentered, eqQuat, unitScale);
    });

    mx.stopAllAction();
    mx.uncacheRoot(sceneRoot);
    return worldMats;
  };

  // 烘焙世界矩阵序列为局部父子层级 AnimationClip（强制末帧 === 首帧无缝循环！）
  const bakeWorldFramesToClip = (outClipName, duration, frameMatsList) => {
    const nFrames = frameMatsList.length;
    const times = new Float32Array(nFrames);
    for (let f = 0; f < nFrames; f++) times[f] = (f / (nFrames - 1)) * duration;

    const tracks = [];
    const lPos = new THREE.Vector3();
    const lQuat = new THREE.Quaternion();
    const lScl = new THREE.Vector3();

    cleanBoneDefs.forEach((cb, cIdx) => {
      const posArr = new Float32Array(nFrames * 3);
      const quatArr = new Float32Array(nFrames * 4);

      for (let f = 0; f < nFrames; f++) {
        const mats = f === nFrames - 1 ? frameMatsList[0] : frameMatsList[f];
        const myW = mats[cIdx];
        const locM =
          cb.parent >= 0
            ? new THREE.Matrix4().multiplyMatrices(mats[cb.parent].clone().invert(), myW)
            : myW;
        locM.decompose(lPos, lQuat, lScl);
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

      tracks.push(new THREE.VectorKeyframeTrack(`${cb.name}.position`, times, posArr));
      tracks.push(new THREE.QuaternionKeyframeTrack(`${cb.name}.quaternion`, times, quatArr));
    });

    return new THREE.AnimationClip(outClipName, duration, tracks);
  };

  // 地面接触保护：防止重构组合步态中任何支撑脚穿入地面以下
  const footCleanIndices = [];
  cleanBoneDefs.forEach((cb, idx) => {
    if (/^(FF|FFB|FootFront|FootBack|FrontFoot|BackFoot|MidFrontFoot|MidBackFoot)\.(L|R)$/i.test(cb.name)) {
      footCleanIndices.push(idx);
    }
  });
  const idleRefMats0 = computeCleanWorldFrames(idleRef, 0);
  const minFootIdleY =
    footCleanIndices.length > 0
      ? Math.min(...footCleanIndices.map((fi) => idleRefMats0[fi].elements[13]))
      : 0.02;

  const clampFrameToGround = (mats, lockLowestFoot = false) => {
    if (!groundAtZero || footCleanIndices.length === 0) return mats;
    let curMinY = Infinity;
    for (const fi of footCleanIndices) {
      if (mats[fi].elements[13] < curMinY) curMinY = mats[fi].elements[13];
    }
    if (!Number.isFinite(curMinY)) return mats;
    let shiftY = 0;
    if (curMinY < minFootIdleY - 0.008) {
      shiftY = (minFootIdleY - 0.008) - curMinY;
    } else if (lockLowestFoot && curMinY > minFootIdleY + 0.03) {
      shiftY = minFootIdleY - curMinY;
    }
    if (Math.abs(shiftY) > 1e-5) {
      for (const m of mats) m.elements[13] += shiftY;
    }
    return mats;
  };

  const sampleSmoothLoopClip = (srcClip, outName, targetDuration, fps = 36) => {
    const steps = Math.max(20, Math.round(targetDuration * fps) + 1);
    const startMats = computeCleanWorldFrames(srcClip, 0);
    const frames = [];

    for (let s = 0; s < steps; s++) {
      const u = s / (steps - 1);
      if (s === steps - 1) {
        frames.push(startMats);
        continue;
      }
      const rawMat = computeCleanWorldFrames(srcClip, u * srcClip.duration);
      if (u > 0.86) {
        const blend = (u - 0.86) / 0.14;
        const smoothB = blend * blend * (3 - 2 * blend);
        frames.push(rawMat.map((m, idx) => lerpMatrix4(m, startMats[idx], smoothB)));
      } else {
        frames.push(rawMat);
      }
    }
    return bakeWorldFramesToClip(outName, targetDuration, frames);
  };

  // 弹道爆发力时间重映射
  const sampleExplosiveAttackClip = (srcClip, outName, outDur = 1.12, strikePeakRatio = 0.50) => {
    const steps = 42;
    const idleBase = computeCleanWorldFrames(idleRef, 0);
    const frames = [];

    for (let s = 0; s < steps; s++) {
      const u = s / (steps - 1);
      if (s === 0 || s === steps - 1) {
        frames.push(idleBase);
        continue;
      }
      let srcRatio = 0;
      if (u < 0.32) {
        const k = u / 0.32;
        srcRatio = k * k * (strikePeakRatio * 0.45);
      } else if (u < 0.42) {
        const k = (u - 0.32) / 0.10;
        const snap = 1 - Math.pow(1 - k, 3.2);
        srcRatio = strikePeakRatio * (0.45 + 0.55 * snap);
      } else if (u < 0.55) {
        const k = (u - 0.42) / 0.13;
        srcRatio = strikePeakRatio + k * 0.08;
      } else {
        const k = (u - 0.55) / 0.45;
        const ease = k * k * (3 - 2 * k);
        const tailMat = computeCleanWorldFrames(
          srcClip,
          Math.min(srcClip.duration, (strikePeakRatio + 0.08 + (1 - strikePeakRatio - 0.08) * ease) * srcClip.duration)
        );
        frames.push(tailMat.map((m, i) => lerpMatrix4(m, idleBase[i], ease)));
        continue;
      }
      frames.push(computeCleanWorldFrames(srcClip, Math.min(srcClip.duration, srcRatio * srcClip.duration)));
    }
    return bakeWorldFramesToClip(outName, outDur, frames);
  };

  // 查找原始剪辑池
  const findRaw = (re) => rawClips.find((c) => re.test(c.name));
  const rawIdle1 = findRaw(/Idle$/i) || findRaw(/Idle|Flying/i) || rawClips[0];
  const rawIdle2 = findRaw(/Idle_2$/i) || findRaw(/Headlow/i) || rawIdle1;
  const rawWalk = findRaw(/Walk$/i);
  const rawRun = findRaw(/Gallop$|Run$/i);
  const rawJump = findRaw(/Gallop_Jump|Jump$/i);
  const rawAtk1 = findRaw(/Attack$|Attack_Headbutt/i) || findRaw(/Attack/i) || rawRun || rawWalk || rawIdle1;
  const rawAtk2 = findRaw(/Attack_Kick/i);
  const rawDeath = findRaw(/Death/i);
  const rawHit = findRaw(/HitReact_Left/i);

  // ================= 肢体分组与插槽相对相位转换引擎 =================
  // 将每个肢体骨骼划归具体的腿组 (FL, FR, BL, BR, MFL, MFR, MBL, MBR)，并记录其躯干插槽父节点
  const getLimbGroup = (cb) => {
    const nm = cb.name;
    if (/^(MidFront).*\.(L)$/i.test(nm)) return 'MFL';
    if (/^(MidFront).*\.(R)$/i.test(nm)) return 'MFR';
    if (/^(MidBack).*\.(L)$/i.test(nm)) return 'MBL';
    if (/^(MidBack).*\.(R)$/i.test(nm)) return 'MBR';
    if (/^(Front|TopLeg|FF|FootFront).*\.(L)$/i.test(nm)) return 'FL';
    if (/^(Front|TopLeg|FF|FootFront).*\.(R)$/i.test(nm)) return 'FR';
    if (/^(Back|BottomLeg|MidLeg|FFB|FootBack).*\.(L)$/i.test(nm)) return 'BL';
    if (/^(Back|BottomLeg|MidLeg|FFB|FootBack).*\.(R)$/i.test(nm)) return 'BR';
    return null;
  };

  const boneLimbGroup = cleanBoneDefs.map(getLimbGroup);
  // 为每块肢体骨骼找到其挂接在躯干上的非肢体祖先插槽骨骼 (Torso2/3/Shoulders/Back/Hips/Thorax)
  const boneTorsoSocketIdx = cleanBoneDefs.map((cb, idx) => {
    if (!boneLimbGroup[idx]) return -1;
    let p = cb.parent;
    while (p >= 0) {
      if (!boneLimbGroup[p]) return p;
      p = cleanBoneDefs[p].parent;
    }
    return fallbackCleanRoot;
  });

  // 自动测量源步态剪辑中每个腿组末端脚掌相对于躯干插槽的最大前探相位 u_peak ∈ [0, 1)
  const measureLimbPeakPhases = (srcClip) => {
    const sampleN = 24;
    const matsAtU = [];
    for (let k = 0; k < sampleN; k++) {
      matsAtU.push(computeCleanWorldFrames(srcClip, (k / sampleN) * srcClip.duration));
    }
    const groups = ['FL', 'FR', 'BL', 'BR', 'MFL', 'MFR', 'MBL', 'MBR'];
    const peaks = {};
    for (const grp of groups) {
      // 找到该腿组最末端的脚掌或小腿骨骼
      let tipIdx = -1;
      cleanBoneDefs.forEach((cb, idx) => {
        if (boneLimbGroup[idx] === grp) {
          if (tipIdx < 0 || /Foot|FF|FFB|Leg3/i.test(cb.name)) tipIdx = idx;
        }
      });
      if (tipIdx < 0) continue;
      const sockIdx = boneTorsoSocketIdx[tipIdx];
      let bestZ = -Infinity;
      let bestU = 0;
      for (let k = 0; k < sampleN; k++) {
        const footZ = matsAtU[k][tipIdx].elements[14];
        const sockZ = sockIdx >= 0 ? matsAtU[k][sockIdx].elements[14] : 0;
        const relZ = footZ - sockZ;
        if (relZ > bestZ) {
          bestZ = relZ;
          bestU = k / sampleN;
        }
      }
      peaks[grp] = bestU;
    }
    return peaks;
  };

  // 基于目标相位表 targetPhaseByGroup（各腿组希望到达峰值前探的时刻 u ∈ [0,1)）合成插槽锁定的全身协调步态！
  const synthesizePhaseAlignedGaitClip = (
    srcClip,
    outName,
    outDuration,
    targetPhaseByGroup,
    optionsGait = {}
  ) => {
    const {
      torsoBobAmp = 0.025,
      torsoBobFreq = 2,
      attenLimbRot = 1.0,
      lockGround = true,
    } = optionsGait;

    const peaks = measureLimbPeakPhases(srcClip);
    const neutralTorsoMats = computeCleanWorldFrames(rawIdle1, 0);
    const steps = 32;
    const frames = [];
    const idQuat = new THREE.Quaternion();

    for (let s = 0; s < steps; s++) {
      const u = s === steps - 1 ? 0 : s / (steps - 1);
      const twoPiU = u * Math.PI * 2;

      // 采样对称双相躯干平均基底，消除跃跑原有的剧烈前后俯仰，代之以稳健协调的二拍弹性起伏
      const baseA = computeCleanWorldFrames(srcClip, u * srcClip.duration);
      const baseB = computeCleanWorldFrames(srcClip, ((u + 0.5) % 1.0) * srcClip.duration);
      const curMats = cleanBoneDefs.map((cb, idx) => {
        if (boneLimbGroup[idx]) return neutralTorsoMats[idx].clone();
        const avgM = lerpMatrix4(baseA[idx], baseB[idx], 0.5);
        const blended = lerpMatrix4(neutralTorsoMats[idx], avgM, 0.65);
        blended.elements[13] += Math.sin(twoPiU * torsoBobFreq) * torsoBobAmp;
        return blended;
      });

      // 按腿组逐条计算相对于躯干插槽的精确移相姿态
      const cacheSrcByGroup = {};
      for (const grp of Object.keys(targetPhaseByGroup)) {
        if (peaks[grp] === undefined) continue;
        const desiredPeakU = targetPhaseByGroup[grp];
        const srcU = (u - desiredPeakU + peaks[grp] + 4.0) % 1.0;
        cacheSrcByGroup[grp] = computeCleanWorldFrames(srcClip, srcU * srcClip.duration);
      }

      cleanBoneDefs.forEach((cb, idx) => {
        const grp = boneLimbGroup[idx];
        if (!grp || !cacheSrcByGroup[grp]) return;
        const srcMats = cacheSrcByGroup[grp];
        const sockIdx = boneTorsoSocketIdx[idx];
        const srcSockInv = srcMats[sockIdx].clone().invert();
        const relM = new THREE.Matrix4().multiplyMatrices(srcSockInv, srcMats[idx]);

        if (attenLimbRot < 0.999) {
          const idleSockInv = neutralTorsoMats[sockIdx].clone().invert();
          const idleRelM = new THREE.Matrix4().multiplyMatrices(idleSockInv, neutralTorsoMats[idx]);
          const blendedRel = lerpMatrix4(idleRelM, relM, attenLimbRot);
          curMats[idx] = new THREE.Matrix4().multiplyMatrices(curMats[sockIdx], blendedRel);
        } else {
          curMats[idx] = new THREE.Matrix4().multiplyMatrices(curMats[sockIdx], relM);
        }
      });

      clampFrameToGround(curMats, lockGround);
      frames.push(curMats);
    }

    return bakeWorldFramesToClip(outName, outDuration, frames);
  };

  const outClips = [];

  // 1 & 2: 待机动作
  outClips.push(sampleSmoothLoopClip(rawIdle1, 'Idle_Calm', Math.min(2.8, Math.max(1.4, rawIdle1.duration))));
  if (rawIdle2 !== rawIdle1) {
    outClips.push(sampleSmoothLoopClip(rawIdle2, 'Idle_Alert', Math.min(3.0, Math.max(1.6, rawIdle2.duration))));
  }

  // 3, 4, 5: 行走 + 【疾跑一：四肢交叉跑】 + 【疾跑二：同侧腾跃跑】
  if (isHornet) {
    // 金甲破风蜂：高帧率振翅悬停、巡航、交叉折线疾掠与破空突进
    const buildHornetFlightClip = (name, dur, wingCycles, dartX, dartY, pitchTilt) => {
      const steps = 33;
      const frames = [];
      for (let s = 0; s < steps; s++) {
        const u = s === steps - 1 ? 0 : s / (steps - 1);
        const p = u * Math.PI * 2;
        const base = computeCleanWorldFrames(rawIdle1, ((u * wingCycles) % 1.0) * rawIdle1.duration);
        const dx = Math.sin(p) * dartX;
        const dy = Math.sin(p * 2) * dartY;
        const tiltQ = new THREE.Quaternion().setFromEuler(
          new THREE.Euler(pitchTilt, Math.cos(p) * (dartX * 1.4), -Math.sin(p) * (dartX * 1.8))
        );
        const center = cleanBoneDefs[fallbackCleanRoot].bindWorldPos;
        const fMats = base.map((m) => {
          const pV = new THREE.Vector3(), qV = new THREE.Quaternion(), sV = new THREE.Vector3();
          m.decompose(pV, qV, sV);
          pV.sub(center).applyQuaternion(tiltQ).add(center);
          pV.x += dx;
          pV.y += dy;
          qV.premultiply(tiltQ).normalize();
          return new THREE.Matrix4().compose(pV, qV, unitScale);
        });
        frames.push(fMats);
      }
      return bakeWorldFramesToClip(name, dur, frames);
    };

    outClips.push(buildHornetFlightClip('Walk_Standard', 1.15, 2, 0.03, 0.025, 0.12));
    outClips.push(buildHornetFlightClip('Run_Cross', 0.68, 3, 0.11, 0.035, 0.28));
    outClips.push(buildHornetFlightClip('Run_Bound', 0.64, 3, 0.0, 0.075, 0.34));
  } else if (isBipedDino) {
    // 双足霸王龙 / 迅猛龙：原生交替狂奔 + 双后肢同相跃跑
    outClips.push(sampleSmoothLoopClip(rawWalk || rawIdle1, 'Walk_Standard', Math.min(1.45, (rawWalk || rawIdle1).duration)));
    const dinoRun = rawRun || rawWalk || rawIdle1;
    outClips.push(sampleSmoothLoopClip(dinoRun, 'Run_Cross', Math.max(0.68, Math.min(0.88, dinoRun.duration))));
    outClips.push(
      synthesizePhaseAlignedGaitClip(
        dinoRun,
        'Run_Bound',
        0.74,
        { BL: 0.28, BR: 0.32, FL: 0.28, FR: 0.32 },
        { torsoBobAmp: 0.055, torsoBobFreq: 1, lockGround: false }
      )
    );
  } else if (!rawWalk && rawJump) {
    // 碧渊鸣蛙（原文件无 Walk/Run，仅有 Frog_Jump）：由真实蛙腿轨迹相位分解出四拍交替爬行、对角疾行与双腿齐蹬弹射跃跑！
    outClips.push(
      synthesizePhaseAlignedGaitClip(
        rawJump,
        'Walk_Standard',
        1.15,
        { FL: 0.0, BR: 0.25, FR: 0.5, BL: 0.75 },
        { torsoBobAmp: 0.012, torsoBobFreq: 2, attenLimbRot: 0.58, lockGround: true }
      )
    );
    outClips.push(
      synthesizePhaseAlignedGaitClip(
        rawJump,
        'Run_Cross',
        0.68,
        { FL: 0.25, BR: 0.25, FR: 0.75, BL: 0.75 },
        { torsoBobAmp: 0.024, torsoBobFreq: 2, attenLimbRot: 0.78, lockGround: true }
      )
    );
    outClips.push(sampleSmoothLoopClip(rawJump, 'Run_Bound', 0.76));
  } else if (cleanBoneDefs.some((cb) => /^MidFrontFoot/i.test(cb.name))) {
    // 幽冥八目蛛：8 足真实交替步态 vs 8 足成对腾跃冲刺
    const spWalk = rawWalk || rawIdle1;
    outClips.push(sampleSmoothLoopClip(spWalk, 'Walk_Standard', Math.max(0.85, spWalk.duration)));
    outClips.push(sampleSmoothLoopClip(spWalk, 'Run_Cross', 0.56));
    outClips.push(
      synthesizePhaseAlignedGaitClip(
        rawJump || spWalk,
        'Run_Bound',
        0.64,
        { FL: 0.25, FR: 0.25, MFL: 0.30, MFR: 0.30, MBL: 0.72, MBR: 0.72, BL: 0.78, BR: 0.78 },
        { torsoBobAmp: 0.038, torsoBobFreq: 1, attenLimbRot: 0.85, lockGround: false }
      )
    );
  } else {
    // 所有四足哺乳掠食兽、有蹄兽与四足恐龙（Wolf/Fox/Husky/Rat/Stag/Horse/Bull/Alpaca/Donkey/Triceratops/Stego/Apato）：
    // 原生 Gallop/Run 经实测均为同侧跃跑 (Bound)！
    // 因此：
    // - Walk_Standard：采用平滑闭合的原生四拍真实行走（调优超慢恐龙步速至灵动区间）
    // - Run_Cross（四肢交叉跑）：从高抬腿奔跑剪辑提取单腿相对运动，严格锁定对角同相 (FL+BR @ 0.25, FR+BL @ 0.75)！
    // - Run_Bound（同侧腾跃跑）：保留 100% 原汁原味的原生跃跑 (Gallop/Run)！
    const wClip = rawWalk || rawIdle1;
    outClips.push(sampleSmoothLoopClip(wClip, 'Walk_Standard', Math.min(1.55, Math.max(0.95, wClip.duration))));

    const rClip = rawRun || wClip;
    outClips.push(
      synthesizePhaseAlignedGaitClip(
        rClip,
        'Run_Cross',
        Math.max(0.62, Math.min(0.76, rClip.duration * 1.05)),
        { FL: 0.25, BR: 0.25, FR: 0.75, BL: 0.75 },
        { torsoBobAmp: 0.026, torsoBobFreq: 2, attenLimbRot: 0.92, lockGround: true }
      )
    );
    outClips.push(sampleSmoothLoopClip(rClip, 'Run_Bound', Math.max(0.60, Math.min(0.82, rClip.duration))));
  }

  // ================= 6, 7, 8: 三套高爆发多样式攻击 =================
  // 辅助：构建脚掌稳踏地面、腰尾爆发横扫的千钧甩尾剪辑
  const buildGroundedTailWhipClip = (clipName, dur = 1.16) => {
    const idleBase = computeCleanWorldFrames(rawIdle1, 0);
    const steps = 40;
    const whipFrames = [];
    const pivRoot = cleanBoneDefs[fallbackCleanRoot].bindWorldPos;

    for (let s = 0; s < steps; s++) {
      const u = s === steps - 1 ? 0 : s / (steps - 1);
      let sw = 0;
      if (u < 0.30) sw = -0.38 * Math.sin((u / 0.30) * Math.PI * 0.5);
      else if (u < 0.42) sw = -0.38 + 1.56 * (1 - Math.pow(1 - (u - 0.30) / 0.12, 3.2));
      else if (u < 0.54) sw = 1.18 - ((u - 0.42) / 0.12) * 0.12;
      else {
        const k = (u - 0.54) / 0.46;
        sw = 1.06 * (1 - k * k * (3 - 2 * k));
      }

      // 自父向子递推刚性旋转尾部与后躯，同时四肢稳固抓地！
      const fMats = idleBase.map((m) => m.clone());
      const extraWorldRot = cleanBoneDefs.map(() => new THREE.Quaternion());

      cleanBoneDefs.forEach((cb, idx) => {
        let localDelta = null;
        if (/^Tail/i.test(cb.name) || /^Abdomen/i.test(cb.name)) {
          const tailNum = parseInt(cb.name.replace(/\D/g, '') || '1', 10);
          localDelta = new THREE.Quaternion().setFromEuler(
            new THREE.Euler(0.03 * sw, sw * (0.24 + Math.min(tailNum, 5) * 0.06), 0)
          );
        } else if (isBipedDino && /^(Hips|Back|Torso|Shoulders)$/i.test(cb.name)) {
          localDelta = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, sw * 0.22, 0));
        } else if (/^Neck/i.test(cb.name)) {
          localDelta = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, -sw * 0.18, 0));
        }

        const pRot = cb.parent >= 0 && !boneLimbGroup[idx] ? extraWorldRot[cb.parent] : new THREE.Quaternion();
        const myRot = localDelta ? pRot.clone().multiply(localDelta).normalize() : pRot.clone();
        extraWorldRot[idx].copy(myRot);

        if (!boneLimbGroup[idx] && myRot.angleTo(new THREE.Quaternion()) > 1e-4) {
          const p0 = new THREE.Vector3(), q0 = new THREE.Quaternion(), s0 = new THREE.Vector3();
          idleBase[idx].decompose(p0, q0, s0);
          const pParent0 =
            cb.parent >= 0
              ? new THREE.Vector3().setFromMatrixPosition(idleBase[cb.parent])
              : pivRoot;
          const pParentCur =
            cb.parent >= 0
              ? new THREE.Vector3().setFromMatrixPosition(fMats[cb.parent])
              : pivRoot;
          const relVec = p0.sub(pParent0).applyQuaternion(pRot);
          const newPos = pParentCur.clone().add(relVec);
          const newQuat = myRot.clone().multiply(q0).normalize();
          fMats[idx].compose(newPos, newQuat, unitScale);
        }
      });

      whipFrames.push(fMats);
    }
    return bakeWorldFramesToClip(clipName, dur, whipFrames);
  };

  if (isHornet) {
    outClips.push(sampleExplosiveAttackClip(rawAtk1, 'Attack_1_StingThrust', 1.02, 0.48));
    // 攻击二：双前足俯冲扑抓
    const idleBase = computeCleanWorldFrames(rawIdle1, 0);
    const atkPeak = computeCleanWorldFrames(rawAtk1, rawAtk1.duration * 0.45);
    const pounceFrames = [];
    for (let s = 0; s < 38; s++) {
      const u = s === 37 ? 0 : s / 37;
      let w = 0;
      if (u < 0.30) w = -0.3 * (u / 0.30);
      else if (u < 0.40) w = -0.3 + 1.3 * (1 - Math.pow(1 - (u - 0.30) / 0.10, 3));
      else {
        const k = (u - 0.40) / 0.60;
        w = 1 - k * k * (3 - 2 * k);
      }
      const mList = lerpMatList(idleBase, atkPeak, Math.max(0, w));
      mList.forEach((m) => {
        m.elements[14] += w * 0.32;
        m.elements[13] -= Math.max(0, w) * 0.08;
      });
      pounceFrames.push(mList);
    }
    outClips.push(bakeWorldFramesToClip('Attack_2_TwinClawPounce', 1.06, pounceFrames));
    // 攻击三：震翼旋冲破甲
    const spinFrames = [];
    const center = cleanBoneDefs[fallbackCleanRoot].bindWorldPos;
    for (let s = 0; s < 38; s++) {
      const u = s === 37 ? 0 : s / 37;
      const buzz = computeCleanWorldFrames(rawIdle1, ((u * 4) % 1.0) * rawIdle1.duration);
      const roll = u > 0.28 && u < 0.72 ? ((u - 0.28) / 0.44) * Math.PI * 2 : 0;
      const surge = u < 0.30 ? -0.15 * (u / 0.30) : u < 0.42 ? -0.15 + 0.55 * ((u - 0.30) / 0.12) : 0.40 * (1 - (u - 0.42) / 0.58);
      const rQ = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.22 * Math.sin(u * Math.PI), 0, roll));
      spinFrames.push(
        buzz.map((m) => {
          const pV = new THREE.Vector3(), qV = new THREE.Quaternion(), sV = new THREE.Vector3();
          m.decompose(pV, qV, sV);
          pV.sub(center).applyQuaternion(rQ).add(center);
          pV.z += surge;
          qV.premultiply(rQ).normalize();
          return new THREE.Matrix4().compose(pV, qV, unitScale);
        })
      );
    }
    outClips.push(bakeWorldFramesToClip('Attack_3_WingBuffet', 1.08, spinFrames));
  } else if (isBipedDino) {
    // 霸王龙 / 迅猛龙三连高爆发攻击：1. 碎颅狂噬  2. 千钧甩尾  3. 震地飞扑
    outClips.push(sampleExplosiveAttackClip(rawAtk1, 'Attack_1_CrushBite', 1.14, 0.48));
    outClips.push(buildGroundedTailWhipClip('Attack_2_TailWhip', 1.18));

    const idleBase = computeCleanWorldFrames(rawIdle1, 0);
    const jumpClip = rawJump || rawAtk1;
    const crouchM = computeCleanWorldFrames(jumpClip, jumpClip.duration * 0.14);
    const leapM = computeCleanWorldFrames(jumpClip, jumpClip.duration * 0.35);
    const biteM = computeCleanWorldFrames(rawAtk1, rawAtk1.duration * 0.48);

    const strikeM = cleanBoneDefs.map((cb, idx) => {
      const m = /Head|Neck|Front/i.test(cb.name) ? biteM[idx].clone() : leapM[idx].clone();
      m.elements[14] += 0.30;
      return m;
    });
    const landM = cleanBoneDefs.map((cb, idx) => {
      const m = biteM[idx].clone();
      m.elements[14] += 0.24;
      return m;
    });
    clampFrameToGround(crouchM, true);
    clampFrameToGround(landM, true);

    const pounceFrames = [];
    const steps = 42;
    for (let s = 0; s < steps; s++) {
      const u = s / (steps - 1);
      if (s === 0 || s === steps - 1) pounceFrames.push(idleBase);
      else if (u < 0.30) pounceFrames.push(clampFrameToGround(lerpMatList(idleBase, crouchM, (u / 0.30) ** 1.6), true));
      else if (u < 0.42) pounceFrames.push(lerpMatList(crouchM, strikeM, 1 - (1 - (u - 0.30) / 0.12) ** 3));
      else if (u < 0.56) pounceFrames.push(clampFrameToGround(lerpMatList(strikeM, landM, (u - 0.42) / 0.14), false));
      else {
        const k = (u - 0.56) / 0.44;
        pounceFrames.push(clampFrameToGround(lerpMatList(landM, idleBase, k * k * (3 - 2 * k)), true));
      }
    }
    outClips.push(bakeWorldFramesToClip('Attack_3_TwinClawPounce', 1.22, pounceFrames));
  } else {
    // 四足掠食兽 / 有蹄兽 / 四足恐龙 / 蛙 / 蛛：
    // 攻击一：采用解析法双骨骼刚性 IK 合成 100% 对称协调的【双前肢腾空猛扑 / 扬前蹄雷霆践踏】（彻底杜绝拼帧导致的肩颈错位或前爪上翻穿模！）
    {
      const idleBase = computeCleanWorldFrames(rawIdle1, 0);
      const idlePos = idleBase.map((m) => new THREE.Vector3().setFromMatrixPosition(m));
      const idleQuat = idleBase.map((m) => new THREE.Quaternion().setFromRotationMatrix(m));
      const ikChains = discoverLimbIKChains(cleanBoneDefs);
      const rootPos0 = idlePos[fallbackCleanRoot];

      const steps = 42;
      const pounceFrames = [];

      for (let s = 0; s < steps; s++) {
        const u = s === steps - 1 ? 0 : s / (steps - 1);
        // 0~0.28 蓄力深蹲 -> 0.28~0.42 爆发双前肢腾起猛扑 -> 0.42~0.56 双爪千钧砸地撕咬 -> 0.56~1.0 平稳收招
        const crouch = u < 0.28 ? Math.sin((u / 0.28) * Math.PI * 0.5) : u < 0.36 ? Math.cos(((u - 0.28) / 0.08) * Math.PI * 0.5) : 0;
        const air = u >= 0.24 && u <= 0.54 ? Math.sin(((u - 0.24) / 0.30) * Math.PI) : 0;
        const slam = u >= 0.38 && u <= 0.66 ? Math.sin(((u - 0.38) / 0.28) * Math.PI) : 0;
        const recovery = u > 0.54 ? 1 - ((u - 0.54) / 0.46) ** 2 * (3 - 2 * ((u - 0.54) / 0.46)) : 1;

        // 以原生攻击帧提供真实的头部张口/冲角神态，同时保持全身脊柱连贯自然
        const atkSampleT = Math.min(rawAtk1.duration, (0.15 * crouch + 0.38 * Math.max(air, slam)) * rawAtk1.duration);
        const atkMats = computeCleanWorldFrames(rawAtk1, atkSampleT);

        const curPos = idlePos.map((p) => p.clone());
        const curQuat = idleQuat.map((q) => q.clone());
        const extraRot = cleanBoneDefs.map(() => new THREE.Quaternion());

        // 躯干蓄力后坐 -> 腾空仰起前扑 -> 重砸压低
        curPos[fallbackCleanRoot].y += (-crouch * 0.08 + air * 0.18 - slam * 0.05) * recovery;
        curPos[fallbackCleanRoot].z += (-crouch * 0.10 + (air * 0.18 + slam * 0.22)) * recovery;

        const bodyPitch = (crouch * 0.06 - air * 0.28 + slam * 0.16) * recovery;
        const rootQ = new THREE.Quaternion().setFromEuler(new THREE.Euler(bodyPitch, 0, 0));
        extraRot[fallbackCleanRoot].copy(rootQ);
        curQuat[fallbackCleanRoot].copy(rootQ).multiply(idleQuat[fallbackCleanRoot]).normalize();

        cleanBoneDefs.forEach((cb, idx) => {
          if (idx === fallbackCleanRoot) return;
          const pIdx = cb.parent;
          if (pIdx < 0) return;

          const locDelta = new THREE.Quaternion();
          if (/^Neck/i.test(cb.name)) {
            locDelta.setFromEuler(new THREE.Euler((air * 0.14 + slam * 0.18 - crouch * 0.08) * recovery, 0, 0));
          } else if (/^(Head|Mouth)$/i.test(cb.name)) {
            // 融合原生撕咬头部旋转变化，避免生硬死板
            const atkQ = new THREE.Quaternion().setFromRotationMatrix(atkMats[idx]);
            const relAtkQ = atkQ.multiply(idleQuat[idx].clone().invert());
            locDelta.slerp(relAtkQ, Math.min(0.65, (air + slam) * 0.6) * recovery);
          } else if (/^Tail/i.test(cb.name)) {
            locDelta.setFromEuler(new THREE.Euler((-air * 0.08 + slam * 0.06) * recovery, 0, 0));
          }

          const pExtra = extraRot[pIdx];
          const myExtra = pExtra.clone().multiply(locDelta).normalize();
          extraRot[idx].copy(myExtra);

          const seg0 = idlePos[idx].clone().sub(idlePos[pIdx]);
          curPos[idx].copy(curPos[pIdx]).add(seg0.applyQuaternion(pExtra));
          curQuat[idx].copy(myExtra).multiply(idleQuat[idx]).normalize();
        });

        // 对前后肢施加解析法刚性双骨 IK：双前爪对称高举向前猛扑重砸，双后爪蓄力稳蹬地面！
        for (const ch of ikChains) {
          const S = curPos[ch.upperIdx].clone();
          const S0 = idlePos[ch.upperIdx];
          const K0 = idlePos[ch.lowerIdx];
          const F0 = idlePos[ch.footIdx];
          const sideSign = F0.x >= 0 ? 1 : -1;

          const restChord = F0.clone().sub(S0).normalize();
          const restPole = K0.clone().sub(S0);
          restPole.addScaledVector(restChord, -restPole.dot(restChord));
          if (restPole.lengthSq() < 1e-5) restPole.set(sideSign * 0.15, 0, ch.isFront ? -1 : -1);
          restPole.normalize();

          let targetF;
          let pawPitch = 0;
          if (ch.isFront) {
            targetF = new THREE.Vector3(
              F0.x * (1 + air * 0.22 * recovery),
              F0.y + air * Math.min(0.38, rootPos0.y * 0.52) * recovery,
              F0.z + (-crouch * 0.05 + air * 0.24 + slam * 0.22) * recovery
            );
            pawPitch = (-air * 0.35 + slam * 0.15) * recovery;
          } else {
            targetF = new THREE.Vector3(
              F0.x * (1 + crouch * 0.06),
              F0.y + Math.max(0, air - 0.45) * 0.08 * recovery,
              F0.z
            );
            pawPitch = 0;
          }

          const ik = solveTwoBoneIK(S, targetF, S0, K0, F0, restPole);
          curQuat[ch.upperIdx].copy(ik.qUpper).multiply(idleQuat[ch.upperIdx]).normalize();
          curPos[ch.lowerIdx].copy(ik.K);
          curQuat[ch.lowerIdx].copy(ik.qLower).multiply(idleQuat[ch.lowerIdx]).normalize();
          curPos[ch.footIdx].copy(ik.F);

          const footQ = new THREE.Quaternion().setFromEuler(new THREE.Euler(pawPitch, 0, 0));
          curQuat[ch.footIdx].copy(footQ).multiply(idleQuat[ch.footIdx]).normalize();
          for (const toeIdx of ch.toeIndices) {
            const toeSeg0 = idlePos[toeIdx].clone().sub(idlePos[ch.footIdx]);
            curPos[toeIdx].copy(curPos[ch.footIdx]).add(toeSeg0.applyQuaternion(footQ));
            if (curPos[toeIdx].y < 0.01) curPos[toeIdx].y = 0.01;
            curQuat[toeIdx].copy(footQ).multiply(idleQuat[toeIdx]).normalize();
          }
        }

        const fMats = cleanBoneDefs.map((_, idx) => new THREE.Matrix4().compose(curPos[idx], curQuat[idx], unitScale));
        clampFrameToGround(fMats, false);
        pounceFrames.push(fMats);
      }

      outClips.push(bakeWorldFramesToClip('Attack_1_TwinPounce', 1.18, pounceFrames));
    }

    // 攻击二：狂暴突进撕咬 / 冲角顶撞
    outClips.push(sampleExplosiveAttackClip(rawAtk1, 'Attack_2_FierceStrike', 1.12, 0.50));

    // 攻击三：双后蹄猛踹（有蹄兽原生 Attack_Kick）或 千钧甩尾横扫
    if (rawAtk2) {
      outClips.push(sampleExplosiveAttackClip(rawAtk2, 'Attack_3_SweepKick', 1.14, 0.52));
    } else {
      outClips.push(buildGroundedTailWhipClip('Attack_3_TailSweep', 1.16));
    }
  }

  // 9: 受击反馈
  if (rawHit) {
    outClips.push(sampleExplosiveAttackClip(rawHit, 'Hit_Recoil', 0.85, 0.45));
  }

  // ================= 10: 刚性双骨 IK 零拉伸【死亡一：四肢失力瘫趴】 =================
  {
    const idleBase = computeCleanWorldFrames(rawIdle1, 0);
    const idlePos = idleBase.map((m) => new THREE.Vector3().setFromMatrixPosition(m));
    const idleQuat = idleBase.map((m) => new THREE.Quaternion().setFromRotationMatrix(m));

    // 自动搜集所有三点式肢体 IK 链 (Upper -> Lower -> Foot)
    const ikChains = discoverLimbIKChains(cleanBoneDefs);
    const ikControlledSet = new Set();
    ikChains.forEach((ch) => {
      ikControlledSet.add(ch.upperIdx);
      ikControlledSet.add(ch.lowerIdx);
    });

    const rootPos0 = idlePos[fallbackCleanRoot];
    // 计算躯干安全瘫趴下沉量（胸腹落至地面上方 0.10m，胡蜂等悬空昆虫垂直坠落至 0.08m！）
    const targetBellyY = isHornet ? 0.08 : Math.max(0.09, rootPos0.y * 0.24);
    const maxDropY = Math.max(0.10, rootPos0.y - targetBellyY);

    const steps = 48;
    const limpFrames = [];

    for (let s = 0; s < steps; s++) {
      const u = s === steps - 1 ? 0 : s / (steps - 1);
      let c = 0;
      if (u < 0.08) c = 0;
      else if (u < 0.28) {
        const k = (u - 0.08) / 0.20;
        c = Math.min(1.0, k * k * 1.08 - (k > 0.86 ? (k - 0.86) * 0.55 : 0));
      } else if (u < 0.78) c = 1.0;
      else {
        const k = (u - 0.78) / 0.22;
        c = 1.0 - k * k * (3 - 2 * k);
      }

      const curPos = idlePos.map((p) => p.clone());
      const curQuat = idleQuat.map((q) => q.clone());
      const extraRot = cleanBoneDefs.map(() => new THREE.Quaternion());

      // 第一遍：自根向叶做纯旋转刚性前向递推（仅根骨盆垂直下降 -c * maxDropY，零向后漂移 dZ=0，零翻肚！）
      curPos[fallbackCleanRoot].y -= c * maxDropY;
      const rootRelaxQ = new THREE.Quaternion().setFromEuler(
        new THREE.Euler(c * (isBipedDino ? 0.26 : 0.06), 0, c * 0.06)
      );
      extraRot[fallbackCleanRoot].copy(rootRelaxQ);
      curQuat[fallbackCleanRoot].premultiply(rootRelaxQ).normalize();

      cleanBoneDefs.forEach((cb, idx) => {
        if (idx === fallbackCleanRoot) return;
        const pIdx = cb.parent;
        if (pIdx < 0) return;

        let locDelta = new THREE.Quaternion();
        if (/^Neck/i.test(cb.name)) {
          locDelta.setFromEuler(new THREE.Euler(c * 0.22, c * 0.05, 0));
        } else if (/^(Head|Mouth)$/i.test(cb.name)) {
          locDelta.setFromEuler(new THREE.Euler(c * 0.16, c * 0.08, c * 0.18));
        } else if (/^(Tail|Abdomen)/i.test(cb.name)) {
          locDelta.setFromEuler(new THREE.Euler(-c * 0.08, c * 0.06, 0));
        } else if (/^Wing/i.test(cb.name)) {
          const sx = cb.bindWorldPos.x >= 0 ? 1 : -1;
          locDelta.setFromEuler(new THREE.Euler(0, 0, -sx * c * 0.35));
        }

        const pExtra = extraRot[pIdx];
        const myExtra = pExtra.clone().multiply(locDelta).normalize();
        extraRot[idx].copy(myExtra);

        const seg0 = idlePos[idx].clone().sub(idlePos[pIdx]);
        curPos[idx].copy(curPos[pIdx]).add(seg0.applyQuaternion(pExtra));
        curQuat[idx].copy(myExtra).multiply(idleQuat[idx]).normalize();

        // 头颈触地防穿模保护：若下巴低于 Y = 0.06m，自动柔和抬平！
        if (/^(Head|Mouth|Neck)/i.test(cb.name) && curPos[idx].y < 0.07) {
          curPos[idx].y = 0.07;
        }
      });

      // 第二遍：对所有肢体执行解析法双骨骼刚性 IK，令四肢膝肘向外侧无力屈折瘫开，脚掌稳贴地面且骨长 100.000% 恒定！
      for (const ch of ikChains) {
        const S = curPos[ch.upperIdx].clone();
        const S0 = idlePos[ch.upperIdx];
        const K0 = idlePos[ch.lowerIdx];
        const F0 = idlePos[ch.footIdx];

        const sideSign = F0.x >= 0 ? 1 : -1;
        const targetF = new THREE.Vector3(
          F0.x * (1 + c * 0.24) + sideSign * c * 0.04,
          isHornet ? curPos[fallbackCleanRoot].y - 0.03 : Math.max(0.02, F0.y * (1 - c * 0.35)),
          F0.z + (ch.isFront ? c * 0.06 : -c * 0.05)
        );

        // 自然极向量 + 瘫软外撇分量，使双肘/双膝顺滑向外侧折下趴平
        const restChord = F0.clone().sub(S0).normalize();
        const restPole = K0.clone().sub(S0);
        restPole.addScaledVector(restChord, -restPole.dot(restChord));
        if (restPole.lengthSq() < 1e-5) restPole.set(sideSign * 0.5, 0, ch.isFront ? -1 : 1);
        restPole.normalize();
        const limpPole = restPole
          .clone()
          .add(new THREE.Vector3(sideSign * c * 0.85, 0.15 * c, 0))
          .normalize();

        const ik = solveTwoBoneIK(S, targetF, S0, K0, F0, limpPole);

        curQuat[ch.upperIdx].copy(ik.qUpper).multiply(idleQuat[ch.upperIdx]).normalize();
        curPos[ch.lowerIdx].copy(ik.K);
        curQuat[ch.lowerIdx].copy(ik.qLower).multiply(idleQuat[ch.lowerIdx]).normalize();
        curPos[ch.footIdx].copy(ik.F);

        // 脚掌与趾尖（如 FF.L / FFB.L）顺随踝部刚性连接并平贴地面
        const footFlatQ = new THREE.Quaternion().setFromEuler(new THREE.Euler(-c * 0.15, 0, sideSign * c * 0.20));
        curQuat[ch.footIdx].copy(footFlatQ).multiply(idleQuat[ch.footIdx]).normalize();

        for (const toeIdx of ch.toeIndices) {
          const toeSeg0 = idlePos[toeIdx].clone().sub(idlePos[ch.footIdx]);
          curPos[toeIdx].copy(curPos[ch.footIdx]).add(toeSeg0.applyQuaternion(footFlatQ));
          if (curPos[toeIdx].y < 0.015) curPos[toeIdx].y = 0.015;
          curQuat[toeIdx].copy(footFlatQ).multiply(idleQuat[toeIdx]).normalize();
        }
      }

      limpFrames.push(
        cleanBoneDefs.map((_, idx) => new THREE.Matrix4().compose(curPos[idx], curQuat[idx], unitScale))
      );
    }

    outClips.push(bakeWorldFramesToClip('Death_1_LimpCollapse', 2.3, limpFrames));
  }

  // 11: 若原模型自带自然侧倒死亡且未翻转朝天（蜘蛛/胡蜂除外），保留为循环闭合的死亡二
  if (rawDeath && !isHornet && !cleanBoneDefs.some((cb) => /^MidFrontFoot/i.test(cb.name))) {
    outClips.push(sampleExplosiveAttackClip(rawDeath, 'Death_2_SideFall', 2.2, 0.86));
  }

  return {
    meshData: {
      positions: new Float32Array(rawPos),
      normals: new Float32Array(rawNorm),
      colors: new Float32Array(rawCol),
      indices: new Uint32Array(rawIdx),
      matIndices: rawMatIdx,
      materials,
    },
    boneDefs: cleanBoneDefs.map((cb) => ({
      name: cb.name,
      parent: cb.parent,
      worldPivot: [
        +cb.bindWorldPos.x.toFixed(5),
        +cb.bindWorldPos.y.toFixed(5),
        +cb.bindWorldPos.z.toFixed(5),
      ],
    })),
    skinIndices,
    skinWeights,
    clips: outClips,
  };
}

function findHighestForefootTime(jumpClip, computeCleanWorldFrames, cleanBoneDefs, boneLimbGroup) {
  let bestT = jumpClip.duration * 0.42;
  let bestY = -Infinity;
  const fIdxs = [];
  cleanBoneDefs.forEach((cb, idx) => {
    if ((boneLimbGroup[idx] === 'FL' || boneLimbGroup[idx] === 'FR') && /Foot|FF|Leg3/i.test(cb.name)) {
      fIdxs.push(idx);
    }
  });
  if (fIdxs.length === 0) return bestT;
  for (let k = 2; k <= 18; k++) {
    const t = (k / 20) * jumpClip.duration;
    const mats = computeCleanWorldFrames(jumpClip, t);
    const avgY = fIdxs.reduce((s, fi) => s + mats[fi].elements[13], 0) / fIdxs.length;
    if (avgY > bestY) {
      bestY = avgY;
      bestT = t;
    }
  }
  return bestT;
}

/**
 * 在双前肢猛扑最高点强制对齐左右前肢（消除原跳跃剪辑单前腿领先造成的不对称单爪扑击感）
 */
function symmetrizeForelimbsAtPounce(mats, cleanBoneDefs, boneLimbGroup, boneTorsoSocketIdx) {
  const out = mats.map((m) => m.clone());
  let yL = -Infinity;
  let yR = -Infinity;
  cleanBoneDefs.forEach((cb, idx) => {
    if (boneLimbGroup[idx] === 'FL' && /Foot|FF|Leg3/i.test(cb.name)) yL = Math.max(yL, mats[idx].elements[13]);
    if (boneLimbGroup[idx] === 'FR' && /Foot|FF|Leg3/i.test(cb.name)) yR = Math.max(yR, mats[idx].elements[13]);
  });
  if (!Number.isFinite(yL) || !Number.isFinite(yR) || Math.abs(yL - yR) < 0.03) return out;

  const copyFromLToR = yL >= yR;
  const nameToIdx = new Map();
  cleanBoneDefs.forEach((cb, idx) => nameToIdx.set(cb.name, idx));

  cleanBoneDefs.forEach((cb, dstIdx) => {
    const targetGrp = copyFromLToR ? 'FR' : 'FL';
    if (boneLimbGroup[dstIdx] !== targetGrp) return;
    const mirrorName = copyFromLToR ? cb.name.replace(/\.R$/i, '.L') : cb.name.replace(/\.L$/i, '.R');
    const srcIdx = nameToIdx.get(mirrorName);
    if (srcIdx === undefined) return;

    const srcSock = boneTorsoSocketIdx[srcIdx];
    const dstSock = boneTorsoSocketIdx[dstIdx];
    const srcRel = new THREE.Matrix4().multiplyMatrices(mats[srcSock].clone().invert(), mats[srcIdx]);
    const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
    srcRel.decompose(p, q, s);
    // 沿 YZ 对称平面镜像局部变换 (x -> -x, qy -> -qy, qz -> -qz)
    p.x = -p.x;
    q.y = -q.y;
    q.z = -q.z;
    const mirroredRel = new THREE.Matrix4().compose(p, q.normalize(), new THREE.Vector3(1, 1, 1));
    out[dstIdx] = new THREE.Matrix4().multiplyMatrices(mats[dstSock], mirroredRel);
  });

  return out;
}

function discoverLimbIKChains(cleanBoneDefs) {
  const nameMap = new Map();
  cleanBoneDefs.forEach((cb, idx) => nameMap.set(cb.name, idx));

  const patterns = [
    // 犬科 / 有蹄兽
    ['FrontUpperLeg.L', 'FrontLowerLeg.L', 'FootFront.L', ['FF.L'], true],
    ['FrontUpperLeg.R', 'FrontLowerLeg.R', 'FootFront.R', ['FF.R'], true],
    ['BackUpperLeg.L', 'BackLowerLeg.L', 'FootBack.L', ['FFB.L'], false],
    ['BackUpperLeg.R', 'BackLowerLeg.R', 'FootBack.R', ['FFB.R'], false],
    // 恐龙 / 啮齿 / 蛙类
    ['FrontUpLeg.L', 'FrontLowLeg.L', 'FrontFoot.L', [], true],
    ['FrontUpLeg.R', 'FrontLowLeg.R', 'FrontFoot.R', [], true],
    ['BackUpLeg.L', 'BackLowLeg.L', 'BackFoot.L', [], false],
    ['BackUpLeg.R', 'BackLowLeg.R', 'BackFoot.R', [], false],
    // 八足蜘蛛
    ['FrontLeg2.L', 'FrontLeg3.L', 'FrontFoot.L', [], true],
    ['FrontLeg2.R', 'FrontLeg3.R', 'FrontFoot.R', [], true],
    ['MidFrontLeg2.L', 'MidFrontLeg3.L', 'MidFrontFoot.L', [], true],
    ['MidFrontLeg2.R', 'MidFrontLeg3.R', 'MidFrontFoot.R', [], true],
    ['MidBackLeg2.L', 'MidBackLeg3.L', 'MidBackFoot.L', [], false],
    ['MidBackLeg2.R', 'MidBackLeg3.R', 'MidBackFoot.R', [], false],
    ['BackLeg2.L', 'BackLeg3.L', 'BackFoot.L', [], false],
    ['BackLeg2.R', 'BackLeg3.R', 'BackFoot.R', [], false],
    // 六足胡蜂
    ['TopLeg1.L', 'TopLeg2.L', 'TopLeg3.L', [], true],
    ['TopLeg1.R', 'TopLeg2.R', 'TopLeg3.R', [], true],
    ['MidLeg1.L', 'MidLeg2.L', 'MidLeg3.L', [], true],
    ['MidLeg1.R', 'MidLeg2.R', 'MidLeg3.R', [], true],
    ['BottomLeg1.L', 'BottomLeg2.L', 'BottomLeg3.L', [], false],
    ['BottomLeg1.R', 'BottomLeg2.R', 'BottomLeg3.R', [], false],
  ];

  const chains = [];
  for (const [uName, lName, fName, toes, isFront] of patterns) {
    const upperIdx = nameMap.get(uName);
    const lowerIdx = nameMap.get(lName);
    const footIdx = nameMap.get(fName);
    if (upperIdx !== undefined && lowerIdx !== undefined && footIdx !== undefined) {
      // 双足恐龙的前爪悬在胸前不接地，不纳入地面 IK 链
      if (isFront && cleanBoneDefs[footIdx].bindWorldPos.y > 0.35) continue;
      const toeIndices = toes.map((tn) => nameMap.get(tn)).filter((i) => i !== undefined);
      chains.push({ upperIdx, lowerIdx, footIdx, toeIndices, isFront });
    }
  }
  return chains;
}

function lerpMatrix4(mA, mB, t) {
  const pA = new THREE.Vector3(), qA = new THREE.Quaternion(), sA = new THREE.Vector3();
  const pB = new THREE.Vector3(), qB = new THREE.Quaternion(), sB = new THREE.Vector3();
  mA.decompose(pA, qA, sA);
  mB.decompose(pB, qB, sB);
  if (qA.dot(qB) < 0) qB.set(-qB.x, -qB.y, -qB.z, -qB.w);
  pA.lerp(pB, t);
  qA.slerp(qB, t);
  return new THREE.Matrix4().compose(pA, qA, new THREE.Vector3(1, 1, 1));
}

function lerpMatList(listA, listB, t) {
  return listA.map((m, idx) => lerpMatrix4(m, listB[idx], t));
}
