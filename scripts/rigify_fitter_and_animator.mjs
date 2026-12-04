import * as THREE from 'three';

/**
 * 将提取出的世界空间纯净网格智能拟合并重映射为 Blender Rigify (metarig) 标准简洁解剖骨骼树：
 * - 零 PoleTarget 乱骨、零顶上高悬刺骨、零连向中心原点的脚掌蜘蛛网线
 * - 大腿与上臂骨骼严格取自真实肢体网格横截面几何中心
 * - 尾部统一加密为 6 节顺滑骨骼 (tail.001 ~ tail.006)
 * - 按物种真实解剖决定是否生成双耳骨骼 (ear.L / ear.R)
 */
export function fitCleanRigifySkeleton(meshData, archetype, options = {}) {
  const { positions, origBoneWeights } = meshData;
  const vCount = positions.length / 3;
  const hasEars = !!options.hasEars;

  // 计算几何体整体包围盒
  let minX = Infinity, maxX = -Infinity;
  let minY = Infinity, maxY = -Infinity;
  let minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < vCount; i++) {
    const x = positions[i * 3], y = positions[i * 3 + 1], z = positions[i * 3 + 2];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  const W = maxX - minX;
  const H = maxY - minY;
  const L = maxZ - minZ;

  // 针对无骨骼飞禽网格（Parrot / Stork），补充可动双爪几何体并建立完整飞禽+双腿 Rigify 骨架
  if (archetype === 'morph_bird') {
    return buildBirdRigForStaticMesh(meshData, minX, maxX, minY, maxY, minZ, maxZ);
  }

  // 针对水生脊椎生物（Shark / Whale / Dolphin / Manta）
  if (archetype === 'marine') {
    return buildMarineCleanRig(meshData, minX, maxX, minY, maxY, minZ, maxZ);
  }

  // 针对六足双翅虎头蜂（Wasp）
  if (archetype === 'hornet') {
    return buildHornetCleanRig(meshData, minX, maxX, minY, maxY, minZ, maxZ);
  }

  // 针对八足蛛类（Spider）
  if (archetype === 'arachnid') {
    return buildArachnidCleanRig(meshData, minX, maxX, minY, maxY, minZ, maxZ);
  }

  // 四足兽类 / 双足恐龙 / 四足恐龙 / 两栖蛙类 统一解剖分组质心提取
  const matchCentroid = (regex, filterFn = null) => {
    let sx = 0, sy = 0, sz = 0, sw = 0;
    let yMin = Infinity, yMax = -Infinity, zMin = Infinity, zMax = -Infinity;
    for (let i = 0; i < vCount; i++) {
      const x = positions[i * 3], y = positions[i * 3 + 1], z = positions[i * 3 + 2];
      if (filterFn && !filterFn(x, y, z)) continue;
      const wm = origBoneWeights[i];
      let w = 0;
      for (const [bn, bw] of wm.entries()) {
        if (regex.test(bn)) w += bw;
      }
      if (w > 0.02) {
        sx += x * w; sy += y * w; sz += z * w; sw += w;
        if (y < yMin) yMin = y; if (y > yMax) yMax = y;
        if (z < zMin) zMin = z; if (z > zMax) zMax = z;
      }
    }
    if (sw < 1e-4) return null;
    return {
      center: [sx / sw, sy / sw, sz / sw],
      yMin, yMax, zMin, zMax, weightSum: sw,
    };
  };

  const headStat = matchCentroid(/^(Head|Mouth|Face)$/i) || { center: [0, H * 0.72, maxZ - L * 0.14] };
  const neckStat = matchCentroid(/Neck/i) || { center: [0, H * 0.64, maxZ - L * 0.28] };
  const chestStat = matchCentroid(/^(Torso3|Torso2|Shoulders|Chest)$/i) || { center: [0, H * 0.56, minZ + L * 0.62] };
  const midTorsoStat = matchCentroid(/^(Torso)$/i) || { center: [0, H * 0.55, minZ + L * 0.46] };
  const hipStat = matchCentroid(/^(Back|Hips|Body)$/i, (_, __, z) => z < (minZ + maxZ) * 0.55) || {
    center: [0, H * 0.54, minZ + L * 0.30],
  };

  // 提取后肢大腿、小腿、后脚掌真实网格中心（确保大腿骨骼位于大腿正中间，绝不偏前！）
  const getLimbJoints = (side, isFront) => {
    const sgn = side === 'L' ? 1 : -1;
    const sideFilter = (x) => (sgn > 0 ? x >= -0.02 : x <= 0.02);
    const upRegex = isFront
      ? new RegExp(`^(FrontUpperLeg|FrontUpLeg|FrontLeg)\\.${side}`, 'i')
      : new RegExp(`^(BackUpperLeg|BackUpLeg|BackLeg)\\.${side}`, 'i');
    const lowRegex = isFront
      ? new RegExp(`^(FrontLowerLeg|FrontLowLeg)\\.${side}`, 'i')
      : new RegExp(`^(BackLowerLeg|BackLowLeg)\\.${side}`, 'i');
    const footRegex = isFront
      ? new RegExp(`^(FF|IKFrontLeg|FrontFoot)\\.${side}`, 'i')
      : new RegExp(`^(FFB|IKBackLeg|BackFoot)\\.${side}`, 'i');

    const upS = matchCentroid(upRegex, sideFilter);
    const lowS = matchCentroid(lowRegex, sideFilter);
    const footS = matchCentroid(footRegex, sideFilter);

    const defX = sgn * W * 0.24;
    const defZ = isFront ? chestStat.center[2] : hipStat.center[2];

    // 髋/肩枢纽位于上肢段顶部 78% 高度且水平严格取自上肢全截面几何中心！
    const upperPivot = upS
      ? [upS.center[0], upS.yMin + (upS.yMax - upS.yMin) * 0.78, upS.center[2]]
      : [defX, H * 0.48, defZ];

    const kneePivot =
      upS && lowS
        ? [(upS.center[0] + lowS.center[0]) * 0.5, (upS.yMin + lowS.yMax) * 0.5, (upS.center[2] + lowS.center[2]) * 0.5]
        : lowS
        ? [lowS.center[0], lowS.yMax, lowS.center[2]]
        : [upperPivot[0], H * 0.26, defZ];

    const anklePivot = footS
      ? [footS.center[0], Math.max(0.03, footS.yMax * 0.75), footS.center[2]]
      : lowS
      ? [lowS.center[0], Math.max(0.03, lowS.yMin + 0.03), lowS.center[2]]
      : [kneePivot[0], 0.04, defZ];

    return { upperPivot, kneePivot, anklePivot };
  };

  const fl = getLimbJoints('L', true);
  const fr = getLimbJoints('R', true);
  const bl = getLimbJoints('L', false);
  const br = getLimbJoints('R', false);

  // 强制左右对称对齐 X 绝对值与 Y/Z 基准，使骨架如同 Rigify 模板般规整对称
  const symPair = (LJoint, RJoint) => {
    const avgX = Math.max(0.05, (Math.abs(LJoint[0]) + Math.abs(RJoint[0])) * 0.5);
    const avgY = (LJoint[1] + RJoint[1]) * 0.5;
    const avgZ = (LJoint[2] + RJoint[2]) * 0.5;
    return [
      [avgX, avgY, avgZ],
      [-avgX, avgY, avgZ],
    ];
  };

  const [fuL, fuR] = symPair(fl.upperPivot, fr.upperPivot);
  const [fkL, fkR] = symPair(fl.kneePivot, fr.kneePivot);
  const [faL, faR] = symPair(fl.anklePivot, fr.anklePivot);

  const [buL, buR] = symPair(bl.upperPivot, br.upperPivot);
  const [bkL, bkR] = symPair(bl.kneePivot, br.kneePivot);
  const [baL, baR] = symPair(bl.anklePivot, br.anklePivot);

  // 骨盆 spine 严格取在两侧大腿根部连线中点略上方，消除天空悬空刺骨！
  const pelvisPos = [0, Math.max(buL[1] + 0.04, hipStat.center[1]), (buL[2] + hipStat.center[2]) * 0.5];
  const chestPos = [0, Math.max(fuL[1] + 0.04, chestStat.center[1]), (fuL[2] + chestStat.center[2]) * 0.5];
  const s1Pos = [
    0,
    pelvisPos[1] + (chestPos[1] - pelvisPos[1]) * 0.34,
    pelvisPos[2] + (chestPos[2] - pelvisPos[2]) * 0.34,
  ];
  const s2Pos = [
    0,
    pelvisPos[1] + (chestPos[1] - pelvisPos[1]) * 0.68,
    pelvisPos[2] + (chestPos[2] - pelvisPos[2]) * 0.68,
  ];
  const neck1Pos = [
    0,
    chestPos[1] + (neckStat.center[1] - chestPos[1]) * 0.55,
    chestPos[2] + (neckStat.center[2] - chestPos[2]) * 0.55,
  ];
  const neck2Pos = [0, neckStat.center[1], neckStat.center[2]];
  const headPos = [0, headStat.center[1], headStat.center[2]];

  const boneDefs = [];
  const boneMap = new Map();
  const addB = (name, parentName, pt) => {
    const p = parentName ? (boneMap.get(parentName) ?? -1) : -1;
    const idx = boneDefs.length;
    boneDefs.push({ name, parent: p, worldPivot: pt.map((v) => +v.toFixed(5)) });
    boneMap.set(name, idx);
    return idx;
  };

  addB('spine', null, pelvisPos);
  addB('spine.001', 'spine', s1Pos);
  addB('spine.002', 'spine.001', s2Pos);
  addB('spine.003', 'spine.002', chestPos);
  addB('neck.001', 'spine.003', neck1Pos);
  addB('neck.002', 'neck.001', neck2Pos);
  addB('head', 'neck.002', headPos);

  if (hasEars) {
    const earL = matchCentroid(/Ear.*\.L/i);
    const earR = matchCentroid(/Ear.*\.R/i);
    const eX = earL ? Math.max(0.05, Math.abs(earL.center[0])) : W * 0.14;
    const eY = earL ? earL.yMin + (earL.yMax - earL.yMin) * 0.3 : headPos[1] + H * 0.08;
    const eZ = earL ? earL.center[2] : headPos[2] - 0.04;
    addB('ear.L', 'head', [eX, eY, eZ]);
    addB('ear.R', 'head', [earR ? -Math.max(0.05, Math.abs(earR.center[0])) : -eX, eY, eZ]);
  }

  // 前肢树
  addB('shoulder.L', 'spine.003', [fuL[0] * 0.55, chestPos[1], chestPos[2]]);
  addB('upper_arm.L', 'shoulder.L', fuL);
  addB('forearm.L', 'upper_arm.L', fkL);
  addB('hand.L', 'forearm.L', faL);

  addB('shoulder.R', 'spine.003', [fuR[0] * 0.55, chestPos[1], chestPos[2]]);
  addB('upper_arm.R', 'shoulder.R', fuR);
  addB('forearm.R', 'upper_arm.R', fkR);
  addB('hand.R', 'forearm.R', faR);

  // 后肢树
  addB('thigh.L', 'spine', buL);
  addB('shin.L', 'thigh.L', bkL);
  addB('foot.L', 'shin.L', baL);

  addB('thigh.R', 'spine', buR);
  addB('shin.R', 'thigh.R', bkR);
  addB('foot.R', 'shin.R', baR);

  // 6 节加密顺滑尾骨链（沿真实尾部网格中心线均匀切片！）
  const tailStat = matchCentroid(/Tail/i);
  const hasTail = tailStat && tailStat.weightSum > 0.5;
  if (hasTail) {
    const tStartZ = Math.min(pelvisPos[2] - 0.04, tailStat.zMax);
    const tEndZ = minZ + 0.02;
    for (let s = 1; s <= 6; s++) {
      const u0 = (s - 1) / 6;
      const u1 = s / 6;
      const zHi = tStartZ + (tEndZ - tStartZ) * u0;
      const zLo = tStartZ + (tEndZ - tStartZ) * u1;
      const slice = matchCentroid(/Tail/i, (_, __, z) => z <= zHi + 0.04 && z >= zLo - 0.04);
      const ty = slice ? slice.center[1] : pelvisPos[1] * (1 - u0 * 0.25);
      const tz = tStartZ + (tEndZ - tStartZ) * ((u0 + u1) * 0.42);
      const tName = `tail.${String(s).padStart(3, '0')}`;
      addB(tName, s === 1 ? 'spine' : `tail.${String(s - 1).padStart(3, '0')}`, [0, ty, tz]);
    }
  }

  // 精确重映射每个顶点的骨骼权重（100% 保留左右肢体隔离度，并对尾部 6 节骨骼平滑插值）
  const skinIndices = new Uint16Array(vCount * 4);
  const skinWeights = new Float32Array(vCount * 4);

  const tailStartZ = hasTail ? boneDefs[boneMap.get('tail.001')].worldPivot[2] : 0;
  const tailTipZ = hasTail ? minZ : 0;

  for (let i = 0; i < vCount; i++) {
    const wm = origBoneWeights[i];
    const vz = positions[i * 3 + 2];
    const newW = new Map();
    const addW = (bName, w) => {
      const idx = boneMap.get(bName);
      if (idx !== undefined && w > 1e-5) {
        newW.set(idx, (newW.get(idx) || 0) + w);
      }
    };

    for (const [rawName, w] of wm.entries()) {
      if (/^Ear.*\.L/i.test(rawName)) addW(hasEars ? 'ear.L' : 'head', w);
      else if (/^Ear.*\.R/i.test(rawName)) addW(hasEars ? 'ear.R' : 'head', w);
      else if (/^(Head|Mouth|LowerMouth|Face|Tongue)/i.test(rawName)) addW('head', w);
      else if (/^(Neck2|Neck3)$/i.test(rawName)) addW('neck.002', w);
      else if (/^Neck/i.test(rawName)) addW('neck.001', w);
      else if (/^(Shoulders|Torso3)$/i.test(rawName)) addW('spine.003', w);
      else if (/^(Torso2|Chest)$/i.test(rawName)) addW('spine.002', w);
      else if (/^Torso$/i.test(rawName)) addW('spine.001', w);
      else if (/^FrontShoulder\.L/i.test(rawName)) addW('shoulder.L', w);
      else if (/^FrontShoulder\.R/i.test(rawName)) addW('shoulder.R', w);
      else if (/^(FrontUpperLeg|FrontUpLeg|FrontLeg)\.L$/i.test(rawName)) addW('upper_arm.L', w);
      else if (/^(FrontUpperLeg|FrontUpLeg|FrontLeg|FrontLeg\.L\.001)\.R$|^FrontLeg\.L\.001$/i.test(rawName))
        addW('upper_arm.R', w);
      else if (/^(FrontLowerLeg|FrontLowLeg)\.L/i.test(rawName)) addW('forearm.L', w);
      else if (/^(FrontLowerLeg|FrontLowLeg)\.R/i.test(rawName)) addW('forearm.R', w);
      else if (/^(FF|IKFrontLeg|FrontFoot)\.L/i.test(rawName)) addW('hand.L', w);
      else if (/^(FF|IKFrontLeg|FrontFoot)\.R/i.test(rawName)) addW('hand.R', w);
      else if (/^(BackShoulder|BackHip|BackLeg|BackUpperLeg|BackUpLeg)\.L/i.test(rawName)) addW('thigh.L', w);
      else if (/^(BackShoulder|BackHip|BackLeg|BackUpperLeg|BackUpLeg)\.R/i.test(rawName)) addW('thigh.R', w);
      else if (/^(BackLowerLeg|BackLowLeg)\.L/i.test(rawName)) addW('shin.L', w);
      else if (/^(BackLowerLeg|BackLowLeg)\.R/i.test(rawName)) addW('shin.R', w);
      else if (/^(FFB|IKBackLeg|BackFoot)\.L/i.test(rawName)) addW('foot.L', w);
      else if (/^(FFB|IKBackLeg|BackFoot)\.R/i.test(rawName)) addW('foot.R', w);
      else if (/^Tail/i.test(rawName) && hasTail) {
        const span = Math.max(0.05, Math.abs(tailStartZ - tailTipZ));
        const u = Math.max(0, Math.min(0.999, (tailStartZ - vz) / span));
        const f = u * 5;
        const s0 = Math.floor(f) + 1;
        const s1 = Math.min(6, s0 + 1);
        const frac = f - (s0 - 1);
        addW(`tail.${String(s0).padStart(3, '0')}`, w * (1 - frac));
        addW(`tail.${String(s1).padStart(3, '0')}`, w * frac);
      } else {
        // 躯干按前后 Z 坐标平滑分配至 spine ~ spine.003，弯曲更柔顺
        const u = Math.max(0, Math.min(1, (vz - pelvisPos[2]) / Math.max(0.1, chestPos[2] - pelvisPos[2])));
        if (u < 0.33) {
          const f = u / 0.33;
          addW('spine', w * (1 - f));
          addW('spine.001', w * f);
        } else if (u < 0.66) {
          const f = (u - 0.33) / 0.33;
          addW('spine.001', w * (1 - f));
          addW('spine.002', w * f);
        } else {
          const f = (u - 0.66) / 0.34;
          addW('spine.002', w * (1 - f));
          addW('spine.003', w * f);
        }
      }
    }

    if (newW.size === 0) addW('spine', 1.0);
    const sorted = Array.from(newW.entries()).sort((a, b) => b[1] - a[1]).slice(0, 4);
    const wTotal = sorted.reduce((acc, it) => acc + it[1], 0) || 1;
    for (let k = 0; k < sorted.length; k++) {
      skinIndices[i * 4 + k] = sorted[k][0];
      skinWeights[i * 4 + k] = sorted[k][1] / wTotal;
    }
  }

  return { meshData, boneDefs, skinIndices, skinWeights };
}

/**
 * 为静态飞鸟网格（Parrot / Stork）自动雕刻补充可动双腿金爪并建立完整飞禽 Rigify 骨架
 */
function buildBirdRigForStaticMesh(meshData, minX, maxX, minY, maxY, minZ, maxZ) {
  const W = maxX - minX, H = maxY - minY, L = maxZ - minZ;
  const bodyY = (minY + maxY) * 0.5;
  const liftY = 0.52 - bodyY;
  const origVertCount = meshData.positions.length / 3;
  const posList = Array.from(meshData.positions);
  const normList = Array.from(meshData.normals);
  const colList = Array.from(meshData.colors);
  const idxList = Array.from(meshData.indices);
  const matIdxList = [...meshData.matIndices];
  const materials = [...meshData.materials];

  let bellyMinY = Infinity;
  for (let i = 0; i < origVertCount; i++) {
    posList[i * 3 + 1] += liftY;
    if (Math.abs(posList[i * 3]) < W * 0.14 && Math.abs(posList[i * 3 + 2]) < L * 0.22) {
      if (posList[i * 3 + 1] < bellyMinY) bellyMinY = posList[i * 3 + 1];
    }
  }
  if (!Number.isFinite(bellyMinY)) bellyMinY = 0.42;

  const clawMatIdx = materials.length;
  materials.push({ name: 'AvianTalon', color: [0.28, 0.26, 0.25], roughness: 0.5, metallic: 0.12 });

  const cy = 0.52;
  const boneDefs = [];
  const boneMap = new Map();
  const addB = (name, pName, pt) => {
    const p = pName ? boneMap.get(pName) : -1;
    const idx = boneDefs.length;
    boneDefs.push({ name, parent: p, worldPivot: pt.map((v) => +v.toFixed(5)) });
    boneMap.set(name, idx);
    return idx;
  };

  addB('spine', null, [0, cy, -L * 0.06]);
  addB('spine.001', 'spine', [0, cy + H * 0.02, L * 0.08]);
  addB('neck.001', 'spine.001', [0, cy + H * 0.06, L * 0.20]);
  addB('head', 'neck.001', [0, cy + H * 0.09, L * 0.32]);
  addB('tail.001', 'spine', [0, cy - H * 0.02, -L * 0.20]);
  addB('tail.002', 'tail.001', [0, cy - H * 0.03, -L * 0.34]);
  addB('tail.003', 'tail.002', [0, cy - H * 0.04, -L * 0.46]);

  const legTopY = bellyMinY + 0.02;
  const legMidY = bellyMinY - 0.06;
  const legBotY = bellyMinY - 0.13;

  for (const sx of [1, -1]) {
    const side = sx > 0 ? 'L' : 'R';
    addB(`wing_upper.${side}`, 'spine.001', [sx * W * 0.09, cy + H * 0.04, L * 0.03]);
    addB(`wing_forearm.${side}`, `wing_upper.${side}`, [sx * W * 0.24, cy + H * 0.05, 0]);
    addB(`wing_tip.${side}`, `wing_forearm.${side}`, [sx * W * 0.39, cy + H * 0.05, -L * 0.05]);

    addB(`thigh.${side}`, 'spine', [sx * 0.055, legTopY, -0.02]);
    addB(`shin.${side}`, `thigh.${side}`, [sx * 0.055, legMidY, -0.04]);
    addB(`foot.${side}`, `shin.${side}`, [sx * 0.055, legBotY, 0.01]);
  }

  // 在鸟腹正下方雕刻精巧比例的收拢鸟爪（绝不越过背部或尾部穿模！）
  const legVertBones = [];
  for (const sx of [1, -1]) {
    const side = sx > 0 ? 'L' : 'R';
    const segs = [
      { p0: [sx * 0.055, legTopY, -0.02], p1: [sx * 0.055, legMidY, -0.04], r0: 0.016, r1: 0.011, b: `thigh.${side}` },
      { p0: [sx * 0.055, legMidY, -0.04], p1: [sx * 0.055, legBotY, 0.01], r0: 0.011, r1: 0.009, b: `shin.${side}` },
      { p0: [sx * 0.055, legBotY, -0.01], p1: [sx * 0.055, legBotY - 0.01, 0.06], r0: 0.011, r1: 0.005, b: `foot.${side}` },
    ];
    for (const sg of segs) {
      const baseV = posList.length / 3;
      const bIdx = boneMap.get(sg.b);
      const dir = new THREE.Vector3(sg.p1[0] - sg.p0[0], sg.p1[1] - sg.p0[1], sg.p1[2] - sg.p0[2]);
      const len = dir.length() || 0.05;
      const geo = new THREE.CylinderGeometry(sg.r0, sg.r1, len, 6, 1);
      const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
      const mid = [(sg.p0[0] + sg.p1[0]) * 0.5, (sg.p0[1] + sg.p1[1]) * 0.5, (sg.p0[2] + sg.p1[2]) * 0.5];
      const gp = geo.getAttribute('position');
      const gn = geo.getAttribute('normal');
      const gi = geo.getIndex();
      const v = new THREE.Vector3(), n = new THREE.Vector3();
      for (let k = 0; k < gp.count; k++) {
        v.set(gp.getX(k), gp.getY(k), gp.getZ(k)).applyQuaternion(q);
        n.set(gn.getX(k), gn.getY(k), gn.getZ(k)).applyQuaternion(q);
        posList.push(v.x + mid[0], v.y + mid[1], v.z + mid[2]);
        normList.push(n.x, n.y, n.z);
        colList.push(0.28, 0.26, 0.25);
        legVertBones.push([[bIdx, 1.0]]);
      }
      for (let t = 0; t < gi.count; t += 3) {
        idxList.push(baseV + gi.getX(t), baseV + gi.getX(t + 1), baseV + gi.getX(t + 2));
        matIdxList.push(clawMatIdx);
      }
    }
  }

  const totalV = posList.length / 3;
  const skinIndices = new Uint16Array(totalV * 4);
  const skinWeights = new Float32Array(totalV * 4);
  const halfSpan = Math.max(0.1, W * 0.5);
  const halfLen = Math.max(0.1, L * 0.5);

  for (let i = 0; i < totalV; i++) {
    if (i >= origVertCount) {
      const bPair = legVertBones[i - origVertCount][0];
      skinIndices[i * 4] = bPair[0];
      skinWeights[i * 4] = bPair[1];
      continue;
    }
    const vx = posList[i * 3];
    const vz = posList[i * 3 + 2];
    const absX = Math.abs(vx);
    const side = vx >= 0 ? 'L' : 'R';

    const list = [];
    if (absX > halfSpan * 0.16) {
      const ratio = (absX - halfSpan * 0.16) / (halfSpan * 0.84);
      if (ratio < 0.42) {
        const f = ratio / 0.42;
        list.push([boneMap.get(`wing_upper.${side}`), 1 - f * 0.5], [boneMap.get(`wing_forearm.${side}`), f * 0.5]);
      } else {
        const f = (ratio - 0.42) / 0.58;
        list.push([boneMap.get(`wing_forearm.${side}`), 1 - f], [boneMap.get(`wing_tip.${side}`), f]);
      }
    } else if (vz > halfLen * 0.28) {
      const f = Math.min(1, (vz - halfLen * 0.28) / (halfLen * 0.72));
      list.push([boneMap.get('neck.001'), 1 - f], [boneMap.get('head'), f]);
    } else if (vz < -halfLen * 0.24) {
      const f = Math.min(0.999, (-vz - halfLen * 0.24) / (halfLen * 0.76));
      const tIdx = Math.min(3, Math.floor(f * 3) + 1);
      list.push([boneMap.get(`tail.${String(tIdx).padStart(3, '0')}`), 1.0]);
    } else {
      list.push([boneMap.get(vz >= 0 ? 'spine.001' : 'spine'), 1.0]);
    }

    const sum = list.reduce((a, b) => a + b[1], 0) || 1;
    list.forEach((it, k) => {
      skinIndices[i * 4 + k] = it[0];
      skinWeights[i * 4 + k] = it[1] / sum;
    });
  }

  return {
    meshData: {
      positions: new Float32Array(posList),
      normals: new Float32Array(normList),
      colors: new Float32Array(colList),
      indices: new Uint32Array(idxList),
      matIndices: matIdxList,
      materials,
    },
    boneDefs,
    skinIndices,
    skinWeights,
  };
}

/**
 * 海洋水生流线脊柱与胸鳍清洁骨架（彻底杜绝蓝鲸/海豚待机头部折断，自然水平衔接）
 */
function buildMarineCleanRig(meshData, minX, maxX, minY, maxY, minZ, maxZ) {
  const { positions } = meshData;
  const vCount = positions.length / 3;
  const W = maxX - minX, H = maxY - minY, L = maxZ - minZ;

  // 将水生生物中心置于舒适悬浮高度 Y ~ 0.65m
  const midY = (minY + maxY) * 0.5;
  const liftY = 0.68 - midY;
  for (let i = 0; i < vCount; i++) positions[i * 3 + 1] += liftY;
  const cy = 0.68;

  const boneDefs = [];
  const boneMap = new Map();
  const addB = (name, pName, pt) => {
    const p = pName ? boneMap.get(pName) : -1;
    const idx = boneDefs.length;
    boneDefs.push({ name, parent: p, worldPivot: pt.map((v) => +v.toFixed(5)) });
    boneMap.set(name, idx);
    return idx;
  };

  addB('spine', null, [0, cy, 0]);
  addB('spine.001', 'spine', [0, cy, L * 0.16]);
  addB('head', 'spine.001', [0, cy, L * 0.32]);
  addB('tail.001', 'spine', [0, cy, -L * 0.14]);
  addB('tail.002', 'tail.001', [0, cy, -L * 0.27]);
  addB('tail.003', 'tail.002', [0, cy, -L * 0.38]);
  addB('tail.004', 'tail.003', [0, cy, -L * 0.46]);
  addB('wing_upper.L', 'spine.001', [W * 0.16, cy - H * 0.06, L * 0.06]);
  addB('wing_tip.L', 'wing_upper.L', [W * 0.36, cy - H * 0.08, -L * 0.04]);
  addB('wing_upper.R', 'spine.001', [-W * 0.16, cy - H * 0.06, L * 0.06]);
  addB('wing_tip.R', 'wing_upper.R', [-W * 0.36, cy - H * 0.08, -L * 0.04]);

  const skinIndices = new Uint16Array(vCount * 4);
  const skinWeights = new Float32Array(vCount * 4);

  for (let i = 0; i < vCount; i++) {
    const vx = positions[i * 3], vz = positions[i * 3 + 2];
    const absX = Math.abs(vx);
    const side = vx >= 0 ? 'L' : 'R';
    const list = [];

    if (absX > W * 0.20 && vz > -L * 0.22 && vz < L * 0.25) {
      const f = Math.min(1, (absX - W * 0.20) / Math.max(0.05, W * 0.30));
      list.push([boneMap.get(`wing_upper.${side}`), 1 - f], [boneMap.get(`wing_tip.${side}`), f]);
    } else if (vz >= 0) {
      const u = Math.min(1, vz / Math.max(0.05, maxZ));
      if (u < 0.45) {
        const f = u / 0.45;
        list.push([boneMap.get('spine'), 1 - f], [boneMap.get('spine.001'), f]);
      } else {
        const f = (u - 0.45) / 0.55;
        list.push([boneMap.get('spine.001'), 1 - f], [boneMap.get('head'), f]);
      }
    } else {
      const u = Math.min(0.999, -vz / Math.max(0.05, -minZ));
      const f = u * 4;
      const s0 = Math.floor(f);
      const frac = f - s0;
      const b0 = s0 === 0 ? 'spine' : `tail.${String(s0).padStart(3, '0')}`;
      const b1 = `tail.${String(Math.min(4, s0 + 1)).padStart(3, '0')}`;
      list.push([boneMap.get(b0), 1 - frac], [boneMap.get(b1), frac]);
    }

    const sum = list.reduce((a, b) => a + b[1], 0) || 1;
    list.forEach((it, k) => {
      skinIndices[i * 4 + k] = it[0];
      skinWeights[i * 4 + k] = it[1] / sum;
    });
  }

  return { meshData, boneDefs, skinIndices, skinWeights };
}

/**
 * 巨型虎头蜂清洁骨架（胸、头、四节蜂腹+尾针、双翅、六足）
 */
function buildHornetCleanRig(meshData, minX, maxX, minY, maxY, minZ, maxZ) {
  const { positions, origBoneWeights } = meshData;
  const vCount = positions.length / 3;
  const W = maxX - minX, H = maxY - minY, L = maxZ - minZ;

  // 悬浮高度 Y ~ 0.45m，清晰饱满居中展示
  const liftY = 0.42;
  for (let i = 0; i < vCount; i++) positions[i * 3 + 1] += liftY;

  const cy = liftY + H * 0.52;
  const boneDefs = [];
  const boneMap = new Map();
  const addB = (name, pName, pt) => {
    const p = pName ? boneMap.get(pName) : -1;
    const idx = boneDefs.length;
    boneDefs.push({ name, parent: p, worldPivot: pt.map((v) => +v.toFixed(5)) });
    boneMap.set(name, idx);
    return idx;
  };

  addB('spine', null, [0, cy, 0.05]);
  addB('head', 'spine', [0, cy + 0.02, maxZ * 0.68]);
  addB('tail.001', 'spine', [0, cy - 0.04, -0.12]);
  addB('tail.002', 'tail.001', [0, cy - 0.10, -0.34]);
  addB('tail.003', 'tail.002', [0, cy - 0.16, -0.56]);
  addB('tail.004', 'tail.003', [0, cy - 0.20, minZ * 0.88]);
  addB('wing_upper.L', 'spine', [W * 0.10, cy + H * 0.16, 0.02]);
  addB('wing_tip.L', 'wing_upper.L', [W * 0.44, cy + H * 0.28, -0.14]);
  addB('wing_upper.R', 'spine', [-W * 0.10, cy + H * 0.16, 0.02]);
  addB('wing_tip.R', 'wing_upper.R', [-W * 0.44, cy + H * 0.28, -0.14]);
  addB('upper_arm.L', 'spine', [W * 0.14, cy - 0.08, 0.16]);
  addB('hand.L', 'upper_arm.L', [W * 0.22, cy - 0.34, 0.24]);
  addB('upper_arm.R', 'spine', [-W * 0.14, cy - 0.08, 0.16]);
  addB('hand.R', 'upper_arm.R', [-W * 0.22, cy - 0.34, 0.24]);
  addB('thigh.L', 'spine', [W * 0.15, cy - 0.10, -0.08]);
  addB('foot.L', 'thigh.L', [W * 0.24, cy - 0.38, -0.14]);
  addB('thigh.R', 'spine', [-W * 0.15, cy - 0.10, -0.08]);
  addB('foot.R', 'thigh.R', [-W * 0.24, cy - 0.38, -0.14]);

  const skinIndices = new Uint16Array(vCount * 4);
  const skinWeights = new Float32Array(vCount * 4);

  for (let i = 0; i < vCount; i++) {
    const wm = origBoneWeights[i];
    const vx = positions[i * 3];
    const side = vx >= 0 ? 'L' : 'R';
    const newW = new Map();
    const addW = (n, w) => {
      const idx = boneMap.get(n);
      if (idx !== undefined) newW.set(idx, (newW.get(idx) || 0) + w);
    };

    for (const [rn, w] of wm.entries()) {
      if (/Wing/i.test(rn)) addW(`wing_upper.${side}`, w * 0.4), addW(`wing_tip.${side}`, w * 0.6);
      else if (/Head/i.test(rn)) addW('head', w);
      else if (/Sting/i.test(rn)) addW('tail.004', w);
      else if (/Abdomen3/i.test(rn)) addW('tail.003', w);
      else if (/Abdomen2/i.test(rn)) addW('tail.002', w);
      else if (/Abdomen/i.test(rn)) addW('tail.001', w);
      else if (/TopLeg/i.test(rn)) addW(`upper_arm.${side}`, w * 0.5), addW(`hand.${side}`, w * 0.5);
      else if (/MidLeg|BottomLeg/i.test(rn)) addW(`thigh.${side}`, w * 0.5), addW(`foot.${side}`, w * 0.5);
      else addW('spine', w);
    }
    if (newW.size === 0) addW('spine', 1.0);
    const sorted = Array.from(newW.entries()).sort((a, b) => b[1] - a[1]).slice(0, 4);
    const tot = sorted.reduce((a, b) => a + b[1], 0) || 1;
    sorted.forEach((it, k) => {
      skinIndices[i * 4 + k] = it[0];
      skinWeights[i * 4 + k] = it[1] / tot;
    });
  }

  return { meshData, boneDefs, skinIndices, skinWeights };
}

/**
 * 八足蛛类清洁骨架（彻底移除 PoleTarget 与中心连线，保留简洁头胸腹与协调步足）
 */
function buildArachnidCleanRig(meshData, minX, maxX, minY, maxY, minZ, maxZ) {
  const { positions, origBoneWeights } = meshData;
  const vCount = positions.length / 3;
  const W = maxX - minX, H = maxY - minY, L = maxZ - minZ;

  const boneDefs = [];
  const boneMap = new Map();
  const addB = (name, pName, pt) => {
    const p = pName ? boneMap.get(pName) : -1;
    const idx = boneDefs.length;
    boneDefs.push({ name, parent: p, worldPivot: pt.map((v) => +v.toFixed(5)) });
    boneMap.set(name, idx);
    return idx;
  };

  const cy = H * 0.44;
  addB('spine', null, [0, cy, 0.04]);
  addB('head', 'spine', [0, cy - 0.02, maxZ * 0.62]);
  addB('tail.001', 'spine', [0, cy + 0.05, -0.18]);
  addB('tail.002', 'tail.001', [0, cy + 0.08, minZ * 0.72]);

  for (const sx of [1, -1]) {
    const side = sx > 0 ? 'L' : 'R';
    addB(`upper_arm.${side}`, 'spine', [sx * W * 0.16, cy, 0.16]);
    addB(`forearm.${side}`, `upper_arm.${side}`, [sx * W * 0.34, cy + 0.12, 0.28]);
    addB(`hand.${side}`, `forearm.${side}`, [sx * W * 0.44, 0.03, 0.36]);

    addB(`thigh.${side}`, 'spine', [sx * W * 0.16, cy, -0.10]);
    addB(`shin.${side}`, `thigh.${side}`, [sx * W * 0.36, cy + 0.12, -0.22]);
    addB(`foot.${side}`, `shin.${side}`, [sx * W * 0.44, 0.03, -0.30]);
  }

  const skinIndices = new Uint16Array(vCount * 4);
  const skinWeights = new Float32Array(vCount * 4);
  for (let i = 0; i < vCount; i++) {
    const wm = origBoneWeights[i];
    const vx = positions[i * 3];
    const side = vx >= 0 ? 'L' : 'R';
    const newW = new Map();
    const addW = (n, w) => {
      const idx = boneMap.get(n);
      if (idx !== undefined) newW.set(idx, (newW.get(idx) || 0) + w);
    };
    for (const [rn, w] of wm.entries()) {
      if (/Head/i.test(rn)) addW('head', w);
      else if (/Abdomen/i.test(rn)) addW('tail.001', w * 0.5), addW('tail.002', w * 0.5);
      else if (/^(FrontLeg3|MidFrontLeg3|FrontFoot|MidFrontFoot)/i.test(rn)) addW(`hand.${side}`, w);
      else if (/^(FrontLeg2|MidFrontLeg2)/i.test(rn)) addW(`forearm.${side}`, w);
      else if (/^(FrontLeg|MidFrontLeg)/i.test(rn)) addW(`upper_arm.${side}`, w);
      else if (/^(BackLeg3|MidBackLeg3|BackFoot|MidBackFoot)/i.test(rn)) addW(`foot.${side}`, w);
      else if (/^(BackLeg2|MidBackLeg2)/i.test(rn)) addW(`shin.${side}`, w);
      else if (/^(BackLeg|MidBackLeg)/i.test(rn)) addW(`thigh.${side}`, w);
      else addW('spine', w);
    }
    if (newW.size === 0) addW('spine', 1.0);
    const sorted = Array.from(newW.entries()).sort((a, b) => b[1] - a[1]).slice(0, 4);
    const tot = sorted.reduce((a, b) => a + b[1], 0) || 1;
    sorted.forEach((it, k) => {
      skinIndices[i * 4 + k] = it[0];
      skinWeights[i * 4 + k] = it[1] / tot;
    });
  }

  return { meshData, boneDefs, skinIndices, skinWeights };
}

/**
 * ================= 全物种生物运动力学循环动画生成器 =================
 * 严格遵循：
 * 1. 100% 全部动作首尾严密闭合无缝循环 (Loopable)
 * 2. 所有生物具备两种跑姿：四肢交叉跑 (Cross_Run) + 同手同脚跃跑 (Bound_Run)
 * 3. 所有生物具备 3 套高爆发力攻击（蓄力 -> 3~4帧雷霆出击 -> 命中顿帧 -> 缓冲复位）
 * 4. 所有生物具备“四肢失力瘫趴死亡 (Limp_Collapse_Death)”与“重创侧倾死亡”
 */
export function generateRigifyAnimations(boneDefs, motionProfile) {
  const boneMap = new Map();
  boneDefs.forEach((b, idx) => {
    const pPivot = b.parent >= 0 ? boneDefs[b.parent].worldPivot : [0, 0, 0];
    boneMap.set(b.name, {
      ...b,
      idx,
      restLocalPos: [
        b.worldPivot[0] - pPivot[0],
        b.worldPivot[1] - pPivot[1],
        b.worldPivot[2] - pPivot[2],
      ],
    });
  });

  const spineH = boneMap.get('spine')?.worldPivot[1] ?? 0.65;

  // 真实爆发力曲线（0~0.34 慢蓄力回拉 -> 0.34~0.43 瞬间雷霆爆发前击 -> 0.43~0.56 命中震颤顿帧 -> 0.56~1.0 平顺回位）
  const strikeCurve = (u) => {
    if (u < 0.34) {
      const k = u / 0.34;
      return -0.38 * Math.sin(k * Math.PI * 0.5);
    }
    if (u < 0.43) {
      const k = (u - 0.34) / 0.09;
      const snap = 1 - Math.pow(1 - k, 3.2);
      return -0.38 + 1.46 * snap; // 瞬间飙至 +1.08 爆发过冲！
    }
    if (u < 0.56) {
      const k = (u - 0.43) / 0.13;
      return 1.08 - 0.16 * k + Math.sin(k * Math.PI * 3) * 0.04 * (1 - k);
    }
    const k = (u - 0.56) / 0.44;
    const ease = k * k * (3 - 2 * k);
    return 0.92 * (1 - ease);
  };

  // 力竭瘫趴曲线（0~0.08 短暂脱力前兆 -> 0.08~0.28 四肢瞬间失力重力下坠趴地 -> 0.28~0.78 瘫软伏地保持 -> 0.78~1.0 平稳循环复位）
  const collapseCurve = (u) => {
    if (u < 0.08) return -0.06 * Math.sin((u / 0.08) * Math.PI);
    if (u < 0.28) {
      const k = (u - 0.08) / 0.20;
      return Math.min(1.0, k * k * 1.12 - (k > 0.85 ? (k - 0.85) * 0.5 : 0));
    }
    if (u < 0.78) return 1.0;
    const k = (u - 0.78) / 0.22;
    const ease = k * k * (3 - 2 * k);
    return 1.0 - ease;
  };

  const sampleClip = (clipName, duration, evalFn, fps = 36) => {
    const steps = Math.max(16, Math.round(duration * fps) + 1);
    const times = new Float32Array(steps);
    for (let s = 0; s < steps; s++) times[s] = (s / (steps - 1)) * duration;

    const posAcc = new Map();
    const rotAcc = new Map();

    const q = new THREE.Quaternion();
    const e = new THREE.Euler(0, 0, 0, 'XYZ');

    for (let s = 0; s < steps; s++) {
      // 强制首帧 u=0 与末帧 u=1 完全等价，确保 100.00% 完美无缝循环！
      const u = s === steps - 1 ? 0.0 : s / (steps - 1);
      const state = evalFn(u) || {};

      for (const [bName, tr] of Object.entries(state)) {
        const bInfo = boneMap.get(bName);
        if (!bInfo) continue;

        if (tr.dp) {
          if (!posAcc.has(bName)) posAcc.set(bName, new Float32Array(steps * 3));
          const arr = posAcc.get(bName);
          arr[s * 3] = bInfo.restLocalPos[0] + tr.dp[0];
          arr[s * 3 + 1] = bInfo.restLocalPos[1] + tr.dp[1];
          arr[s * 3 + 2] = bInfo.restLocalPos[2] + tr.dp[2];
        }

        if (tr.rot) {
          if (!rotAcc.has(bName)) rotAcc.set(bName, new Float32Array(steps * 4));
          const arr = rotAcc.get(bName);
          e.set(tr.rot[0] || 0, tr.rot[1] || 0, tr.rot[2] || 0, 'XYZ');
          q.setFromEuler(e);
          if (s > 0) {
            const dot =
              arr[(s - 1) * 4] * q.x +
              arr[(s - 1) * 4 + 1] * q.y +
              arr[(s - 1) * 4 + 2] * q.z +
              arr[(s - 1) * 4 + 3] * q.w;
            if (dot < 0) q.set(-q.x, -q.y, -q.z, -q.w);
          }
          arr[s * 4] = q.x;
          arr[s * 4 + 1] = q.y;
          arr[s * 4 + 2] = q.z;
          arr[s * 4 + 3] = q.w;
        }
      }
    }

    const tracks = [];
    for (const [bName, arr] of posAcc.entries()) {
      tracks.push(new THREE.VectorKeyframeTrack(`${bName}.position`, times, arr));
    }
    for (const [bName, arr] of rotAcc.entries()) {
      tracks.push(new THREE.QuaternionKeyframeTrack(`${bName}.quaternion`, times, arr));
    }
    return new THREE.AnimationClip(clipName, duration, tracks);
  };

  if (motionProfile === 'loong') return buildLoongClips(sampleClip, strikeCurve, collapseCurve);
  if (motionProfile === 'serpent') return buildSerpentClips(sampleClip, strikeCurve, collapseCurve);
  if (motionProfile === 'avian') return buildAvianClips(sampleClip, strikeCurve, collapseCurve, spineH);
  if (motionProfile === 'marine') return buildMarineClips(sampleClip, strikeCurve, collapseCurve);
  if (motionProfile === 'hornet') return buildHornetClips(sampleClip, strikeCurve, collapseCurve, spineH);
  if (motionProfile === 'biped_dino') return buildBipedDinoClips(sampleClip, strikeCurve, collapseCurve, spineH);

  // 默认通用四足/双翼巨龙/狮鹫/蛛类生物运动力学全动作组（10 套精细循环动作）
  const hasWings = boneMap.has('wing_upper.L');
  const hasEars = boneMap.has('ear.L');

  const addTailWave = (out, phase, ampYaw = 0.14, ampPitch = 0.05) => {
    for (let t = 1; t <= 6; t++) {
      const tn = `tail.${String(t).padStart(3, '0')}`;
      if (boneMap.has(tn)) {
        out[tn] = {
          rot: [
            Math.cos(phase - t * 0.55) * ampPitch,
            Math.sin(phase - t * 0.55) * ampYaw,
            0,
          ],
        };
      }
    }
  };

  const addWingBeat = (out, phase, flapAmp = 0.55, foldOffset = 0) => {
    if (!hasWings) return;
    const flap = Math.sin(phase) * flapAmp + foldOffset;
    const wrist = Math.sin(phase - 0.65) * (flapAmp * 0.65);
    out['wing_upper.L'] = { rot: [0, 0, flap] };
    out['wing_forearm.L'] = { rot: [0, 0, wrist] };
    out['wing_tip.L'] = { rot: [0, 0, wrist * 0.6] };
    out['wing_upper.R'] = { rot: [0, 0, -flap] };
    out['wing_forearm.R'] = { rot: [0, 0, -wrist] };
    out['wing_tip.R'] = { rot: [0, 0, -wrist * 0.6] };
  };

  // 单条腿摆动与提膝折踝自然步态函数（绕 X 轴负向为向前迈腿，正向为向后蹬地）
  const evalLegStride = (phase, swingAmp, kneeLift) => {
    const swing = -Math.sin(phase) * swingAmp; // phase ∈ (0, π) 向前迈步
    const lift = Math.max(0, Math.sin(phase)); // 仅在向前悬空摆腿半周期屈膝抬脚！
    return {
      hipPitch: swing,
      kneePitch: lift * kneeLift,
      footPitch: -swing * 0.45 - lift * kneeLift * 0.35,
    };
  };

  // 1. 标准静息待机
  const clipIdle1 = sampleClip('Idle_Calm', 2.6, (u) => {
    const p = u * Math.PI * 2;
    const out = {
      spine: { dp: [0, Math.sin(p) * 0.012, 0] },
      'spine.002': { rot: [Math.sin(p) * 0.025, 0, 0] },
      'neck.001': { rot: [Math.sin(p - 0.5) * 0.035, 0, 0] },
      head: { rot: [Math.cos(p) * 0.03, Math.sin(p * 0.5) * 0.02, 0] },
    };
    if (hasEars) {
      out['ear.L'] = { rot: [Math.sin(p * 2) * 0.06, 0, 0] };
      out['ear.R'] = { rot: [Math.cos(p * 2) * 0.06, 0, 0] };
    }
    addTailWave(out, p, 0.10, 0.03);
    if (hasWings) addWingBeat(out, p, 0.06, -0.18);
    return out;
  });

  // 2. 警觉环顾待机
  const clipIdle2 = sampleClip('Idle_Alert', 3.0, (u) => {
    const p = u * Math.PI * 2;
    const look = Math.sin(p) * 0.28;
    const out = {
      spine: { dp: [0, Math.sin(p * 2) * 0.014, 0] },
      'neck.001': { rot: [-0.08, look * 0.45, 0] },
      'neck.002': { rot: [-0.06, look * 0.55, 0] },
      head: { rot: [0.05, look * 0.65, Math.sin(p) * 0.06] },
    };
    if (hasEars) {
      out['ear.L'] = { rot: [-0.12, look * 0.2, 0] };
      out['ear.R'] = { rot: [-0.12, look * 0.2, 0] };
    }
    addTailWave(out, p * 2, 0.16, 0.05);
    if (hasWings) addWingBeat(out, p, 0.12, -0.1);
    return out;
  });

  // 3. 标准四拍协调行走 (Walk_Standard)
  const clipWalk = sampleClip('Walk_Standard', 1.25, (u) => {
    const p = u * Math.PI * 2;
    const lf = evalLegStride(p, 0.36, 0.42);
    const rh = evalLegStride(p + Math.PI * 0.5, 0.36, -0.40);
    const rf = evalLegStride(p + Math.PI, 0.36, 0.42);
    const lh = evalLegStride(p + Math.PI * 1.5, 0.36, -0.40);

    const out = {
      spine: {
        dp: [0, Math.abs(Math.sin(p)) * 0.022, 0],
        rot: [0, Math.sin(p) * 0.025, Math.cos(p) * 0.02],
      },
      'neck.001': { rot: [Math.sin(p * 2) * 0.04, 0, 0] },
      head: { rot: [-Math.sin(p * 2) * 0.035, 0, 0] },
      'upper_arm.L': { rot: [lf.hipPitch, 0, 0] },
      'forearm.L': { rot: [lf.kneePitch, 0, 0] },
      'hand.L': { rot: [lf.footPitch, 0, 0] },
      'upper_arm.R': { rot: [rf.hipPitch, 0, 0] },
      'forearm.R': { rot: [rf.kneePitch, 0, 0] },
      'hand.R': { rot: [rf.footPitch, 0, 0] },
      'thigh.L': { rot: [lh.hipPitch, 0, 0] },
      'shin.L': { rot: [lh.kneePitch, 0, 0] },
      'foot.L': { rot: [lh.footPitch, 0, 0] },
      'thigh.R': { rot: [rh.hipPitch, 0, 0] },
      'shin.R': { rot: [rh.kneePitch, 0, 0] },
      'foot.R': { rot: [rh.footPitch, 0, 0] },
    };
    addTailWave(out, p, 0.15, 0.06);
    if (hasWings) addWingBeat(out, p, 0.1, -0.22);
    return out;
  });

  // 4. 疾跑一：四肢对角交叉奔跑 (Run_Cross — 左前+右后同步，右前+左后同步！)
  const clipRunCross = sampleClip('Run_Cross', 0.68, (u) => {
    const p = u * Math.PI * 2;
    const lf = evalLegStride(p, 0.64, 0.68);
    const rh = evalLegStride(p, 0.64, -0.62); // 右后腿与左前腿同相对角发力！
    const rf = evalLegStride(p + Math.PI, 0.64, 0.68);
    const lh = evalLegStride(p + Math.PI, 0.64, -0.62); // 左后腿与右前腿同相对角发力！

    const out = {
      spine: {
        dp: [0, Math.abs(Math.sin(p)) * 0.055 - 0.015, Math.sin(p * 2) * 0.018],
        rot: [Math.cos(p * 2) * 0.05, Math.sin(p) * 0.04, 0],
      },
      'spine.002': { rot: [-Math.cos(p * 2) * 0.06, 0, 0] },
      'neck.001': { rot: [0.08 + Math.cos(p * 2) * 0.06, 0, 0] },
      head: { rot: [-0.06 - Math.cos(p * 2) * 0.04, 0, 0] },
      'upper_arm.L': { rot: [lf.hipPitch, 0, 0] },
      'forearm.L': { rot: [lf.kneePitch, 0, 0] },
      'hand.L': { rot: [lf.footPitch, 0, 0] },
      'upper_arm.R': { rot: [rf.hipPitch, 0, 0] },
      'forearm.R': { rot: [rf.kneePitch, 0, 0] },
      'hand.R': { rot: [rf.footPitch, 0, 0] },
      'thigh.L': { rot: [lh.hipPitch, 0, 0] },
      'shin.L': { rot: [lh.kneePitch, 0, 0] },
      'foot.L': { rot: [lh.footPitch, 0, 0] },
      'thigh.R': { rot: [rh.hipPitch, 0, 0] },
      'shin.R': { rot: [rh.kneePitch, 0, 0] },
      'foot.R': { rot: [rh.footPitch, 0, 0] },
    };
    addTailWave(out, p * 2, 0.14, 0.14);
    if (hasWings) addWingBeat(out, p, 0.45, 0.05);
    return out;
  });

  // 5. 疾跑二：同手同脚腾跃奔跑 (Run_Bound — 双前肢齐伸、双后肢齐蹬弓背腾跃！)
  const clipRunBound = sampleClip('Run_Bound', 0.66, (u) => {
    const p = u * Math.PI * 2;
    const lf = evalLegStride(p, 0.68, 0.65);
    const rf = evalLegStride(p + 0.14, 0.68, 0.65); // 双前肢几乎同相前伸
    const lh = evalLegStride(p + Math.PI, 0.68, -0.62); // 双后肢反向收腹猛蹬
    const rh = evalLegStride(p + Math.PI + 0.14, 0.68, -0.62);

    const spineFlex = Math.sin(p) * 0.14;
    const out = {
      spine: {
        dp: [0, Math.sin(p - 0.6) * 0.068 + 0.02, Math.cos(p) * 0.03],
        rot: [-spineFlex * 0.85, 0, 0],
      },
      'spine.002': { rot: [spineFlex * 1.15, 0, 0] },
      'spine.003': { rot: [spineFlex * 0.65, 0, 0] },
      'neck.001': { rot: [-spineFlex * 0.75 + 0.08, 0, 0] },
      head: { rot: [-0.06, 0, 0] },
      'upper_arm.L': { rot: [lf.hipPitch, 0, 0] },
      'forearm.L': { rot: [lf.kneePitch, 0, 0] },
      'hand.L': { rot: [lf.footPitch, 0, 0] },
      'upper_arm.R': { rot: [rf.hipPitch, 0, 0] },
      'forearm.R': { rot: [rf.kneePitch, 0, 0] },
      'hand.R': { rot: [rf.footPitch, 0, 0] },
      'thigh.L': { rot: [lh.hipPitch, 0, 0] },
      'shin.L': { rot: [lh.kneePitch, 0, 0] },
      'foot.L': { rot: [lh.footPitch, 0, 0] },
      'thigh.R': { rot: [rh.hipPitch, 0, 0] },
      'shin.R': { rot: [rh.kneePitch, 0, 0] },
      'foot.R': { rot: [rh.footPitch, 0, 0] },
    };
    addTailWave(out, p, 0.08, 0.22);
    if (hasWings) addWingBeat(out, p, 0.58, 0.10);
    return out;
  });

  // 6. 攻击一：双前肢腾空猛扑 / 扬蹄践踏 (Attack_1_TwinPounce — 双腿齐扑爆发！)
  const clipAtk1 = sampleClip('Attack_1_TwinPounce', 1.22, (u) => {
    const s = strikeCurve(u); // -0.38 (蓄力深蹲) -> +1.08 (瞬间爆发猛扑)
    const leap = u > 0.28 && u < 0.58 ? Math.sin(((u - 0.28) / 0.30) * Math.PI) : 0;
    const out = {
      spine: {
        dp: [0, leap * spineH * 0.36 + (s < 0 ? s * 0.14 : -Math.max(0, s - 0.7) * 0.08), s * spineH * 0.48],
        rot: [-leap * 0.38 + Math.max(0, s) * 0.22, 0, 0],
      },
      'spine.002': { rot: [s * 0.18, 0, 0] },
      'neck.001': { rot: [s * 0.28, 0, 0] },
      head: { rot: [s * 0.32, 0, 0] },
      jaw: { rot: [Math.max(0, leap) * 0.48, 0, 0] },
      // 双前肢 100% 同步腾空高举张开并向前猛扑重砸！
      'upper_arm.L': { rot: [-leap * 1.15 - Math.max(0, s) * 0.35, 0, leap * 0.18] },
      'forearm.L': { rot: [leap * 0.65 + (s < 0 ? -s * 0.8 : 0), 0, 0] },
      'hand.L': { rot: [leap * 0.35, 0, 0] },
      'upper_arm.R': { rot: [-leap * 1.15 - Math.max(0, s) * 0.35, 0, -leap * 0.18] },
      'forearm.R': { rot: [leap * 0.65 + (s < 0 ? -s * 0.8 : 0), 0, 0] },
      'hand.R': { rot: [leap * 0.35, 0, 0] },
      // 双后肢蓄力屈膝随后全力后蹬发射！
      'thigh.L': { rot: [s * 0.55, 0, 0] },
      'shin.L': { rot: [s < 0 ? s * 0.9 : -s * 0.25, 0, 0] },
      'thigh.R': { rot: [s * 0.55, 0, 0] },
      'shin.R': { rot: [s < 0 ? s * 0.9 : -s * 0.25, 0, 0] },
    };
    addTailWave(out, u * Math.PI * 2, 0.12, 0.24 * s);
    if (hasWings) addWingBeat(out, u * Math.PI * 2, 0.65 * Math.max(0, leap), 0.15);
    return out;
  });

  // 7. 攻击二：蓄力突进撕咬 / 冲角顶击 (Attack_2_FierceStrike)
  const clipAtk2 = sampleClip('Attack_2_FierceStrike', 1.15, (u) => {
    const s = strikeCurve(u);
    const thrash = u > 0.40 && u < 0.68 ? Math.sin(((u - 0.40) / 0.28) * Math.PI * 4) * 0.32 : 0;
    const out = {
      spine: {
        dp: [0, -Math.abs(s) * 0.05, s * spineH * 0.52],
        rot: [s * 0.12, thrash * 0.25, 0],
      },
      'neck.001': { rot: [s * 0.36, thrash * 0.65, 0] },
      'neck.002': { rot: [s * 0.25, thrash * 0.75, 0] },
      head: { rot: [-s * 0.18, thrash * 0.85, thrash * 0.35] },
      jaw: { rot: [Math.max(0, s) * 0.52, 0, 0] },
      // 双前肢稳踏发力前撑
      'upper_arm.L': { rot: [-s * 0.45, 0, 0] },
      'forearm.L': { rot: [Math.max(0, -s) * 0.65, 0, 0] },
      'upper_arm.R': { rot: [-s * 0.45, 0, 0] },
      'forearm.R': { rot: [Math.max(0, -s) * 0.65, 0, 0] },
      'thigh.L': { rot: [s * 0.42, 0, 0] },
      'thigh.R': { rot: [s * 0.42, 0, 0] },
    };
    addTailWave(out, u * Math.PI * 4, 0.22, 0.12);
    if (hasWings) addWingBeat(out, u * Math.PI * 2, 0.45, 0.22);
    return out;
  });

  // 8. 攻击三：旋身扫尾 / 后蹬猛击 (Attack_3_SweepKick)
  const clipAtk3 = sampleClip('Attack_3_SweepKick', 1.18, (u) => {
    const s = strikeCurve(u);
    const out = {
      spine: {
        dp: [0, Math.max(0, s) * 0.06, -s * 0.12],
        rot: [Math.max(0, s) * 0.28, s * 0.68, 0],
      },
      'neck.001': { rot: [0.12, -s * 0.42, 0] },
      head: { rot: [0, -s * 0.35, 0] },
      'upper_arm.L': { rot: [Math.max(0, s) * 0.25, 0, 0] },
      'upper_arm.R': { rot: [Math.max(0, s) * 0.25, 0, 0] },
      // 双后肢凌空猛踹 + 6 节长尾狂扫！
      'thigh.L': { rot: [Math.max(0, s) * 0.92, 0, 0] },
      'shin.L': { rot: [-Math.max(0, s) * 0.45, 0, 0] },
      'thigh.R': { rot: [Math.max(0, s) * 0.92, 0, 0] },
      'shin.R': { rot: [-Math.max(0, s) * 0.45, 0, 0] },
    };
    for (let t = 1; t <= 6; t++) {
      const tn = `tail.${String(t).padStart(3, '0')}`;
      if (boneMap.has(tn)) {
        out[tn] = { rot: [0.06, s * 0.42, 0] };
      }
    }
    if (hasWings) addWingBeat(out, u * Math.PI * 2, 0.5, 0.1);
    return out;
  });

  // 9. 受击震退硬直 (Hit_Recoil)
  const clipHit = sampleClip('Hit_Recoil', 0.88, (u) => {
    const hit = Math.sin(u * Math.PI) * Math.pow(1 - u, 0.8);
    const out = {
      spine: { dp: [0, -hit * 0.06, -hit * 0.22], rot: [-hit * 0.22, hit * 0.18, 0] },
      'neck.001': { rot: [-hit * 0.35, -hit * 0.28, 0] },
      head: { rot: [-hit * 0.28, -hit * 0.25, hit * 0.2] },
      'upper_arm.L': { rot: [hit * 0.28, 0, 0] },
      'upper_arm.R': { rot: [hit * 0.28, 0, 0] },
    };
    return out;
  });

  // 10. 死亡一：全身四肢突然失去力气原地瘫趴下去 (Death_1_LimpCollapse)
  const clipDeath1 = sampleClip('Death_1_LimpCollapse', 2.4, (u) => {
    const c = collapseCurve(u);
    const dropY = -c * (spineH * 0.72); // 胸腹直接失去支撑垂直落向地面趴平！
    const out = {
      spine: { dp: [0, dropY, 0], rot: [c * 0.08, 0, 0] },
      'neck.001': { rot: [c * 0.42, c * 0.12, 0] },
      'neck.002': { rot: [c * 0.28, 0, 0] },
      head: { rot: [-c * 0.36, c * 0.18, c * 0.22] }, // 下巴贴地无力垂落
      // 四肢突然屈折外撇瘫软！
      'upper_arm.L': { rot: [-c * 1.15, 0, c * 0.32] },
      'forearm.L': { rot: [c * 1.65, 0, 0] },
      'hand.L': { rot: [-c * 0.45, 0, 0] },
      'upper_arm.R': { rot: [-c * 1.15, 0, -c * 0.32] },
      'forearm.R': { rot: [c * 1.65, 0, 0] },
      'hand.R': { rot: [-c * 0.45, 0, 0] },
      'thigh.L': { rot: [c * 1.05, 0, c * 0.32] },
      'shin.L': { rot: [-c * 1.55, 0, 0] },
      'foot.L': { rot: [c * 0.45, 0, 0] },
      'thigh.R': { rot: [c * 1.05, 0, -c * 0.32] },
      'shin.R': { rot: [-c * 1.55, 0, 0] },
      'foot.R': { rot: [c * 0.45, 0, 0] },
    };
    for (let t = 1; t <= 6; t++) {
      const tn = `tail.${String(t).padStart(3, '0')}`;
      if (boneMap.has(tn)) out[tn] = { rot: [-c * 0.10, c * 0.08, 0] };
    }
    if (hasWings) {
      out['wing_upper.L'] = { rot: [0, 0, -c * 0.55] };
      out['wing_upper.R'] = { rot: [0, 0, c * 0.55] };
    }
    return out;
  });

  // 11. 死亡二：重创侧倾倒地（控制侧倒 82°，绝不 180° 四脚朝天翻肚！）
  const clipDeath2 = sampleClip('Death_2_SideFall', 2.4, (u) => {
    const c = collapseCurve(u);
    const out = {
      spine: { dp: [c * 0.18, -c * (spineH * 0.68), 0], rot: [0, 0, c * 1.38] },
      'neck.001': { rot: [c * 0.22, 0, c * 0.25] },
      head: { rot: [0, c * 0.2, c * 0.18] },
      'upper_arm.L': { rot: [-c * 0.45, 0, 0] },
      'forearm.L': { rot: [c * 0.85, 0, 0] },
      'upper_arm.R': { rot: [-c * 0.35, 0, 0] },
      'thigh.L': { rot: [c * 0.45, 0, 0] },
      'shin.L': { rot: [-c * 0.75, 0, 0] },
    };
    return out;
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
    clipDeath2,
  ];
}

/**
 * 东方九霄青龙专属动作组（游龙交叉步、腾云破浪跃飞、双龙爪扑杀、九霄龙息、神龙摆尾、失力坠云）
 */
function buildLoongClips(sampleClip, strikeCurve, collapseCurve) {
  const waveSpine = (out, phase, yawAmp, pitchAmp, waveFreq = 0.52) => {
    for (let i = 0; i < 12; i++) {
      const name = i === 0 ? 'spine' : `spine.${String(i).padStart(3, '0')}`;
      out[name] = {
        rot: [
          Math.cos(phase - i * waveFreq) * pitchAmp,
          Math.sin(phase - i * waveFreq) * yawAmp,
          0,
        ],
      };
    }
    for (let t = 1; t <= 6; t++) {
      out[`tail.${String(t).padStart(3, '0')}`] = {
        rot: [
          Math.cos(phase + t * 0.48) * pitchAmp * 1.2,
          Math.sin(phase + t * 0.48) * yawAmp * 1.3,
          0,
        ],
      };
    }
  };

  return [
    sampleClip('Idle_Calm', 2.8, (u) => {
      const p = u * Math.PI * 2;
      const out = {};
      waveSpine(out, p, 0.06, 0.04, 0.45);
      out.spine.dp = [0, Math.sin(p) * 0.04, 0];
      out.head = { rot: [-Math.cos(p) * 0.05, -Math.sin(p) * 0.06, 0] };
      return out;
    }),
    sampleClip('Walk_Standard', 1.8, (u) => {
      const p = u * Math.PI * 2;
      const out = {};
      waveSpine(out, p, 0.14, 0.06, 0.55);
      out['upper_arm.L'] = { rot: [-Math.sin(p) * 0.35, 0, 0] };
      out['upper_arm.R'] = { rot: [Math.sin(p) * 0.35, 0, 0] };
      out['thigh.L'] = { rot: [Math.sin(p) * 0.35, 0, 0] };
      out['thigh.R'] = { rot: [-Math.sin(p) * 0.35, 0, 0] };
      return out;
    }),
    sampleClip('Run_Cross', 0.92, (u) => {
      const p = u * Math.PI * 2;
      const out = {};
      waveSpine(out, p, 0.22, 0.09, 0.6);
      out['upper_arm.L'] = { rot: [-Math.sin(p) * 0.58, 0, 0] };
      out['thigh.R'] = { rot: [-Math.sin(p) * 0.58, 0, 0] };
      out['upper_arm.R'] = { rot: [Math.sin(p) * 0.58, 0, 0] };
      out['thigh.L'] = { rot: [Math.sin(p) * 0.58, 0, 0] };
      return out;
    }),
    sampleClip('Run_Bound', 0.88, (u) => {
      const p = u * Math.PI * 2;
      const out = {};
      waveSpine(out, p, 0.06, 0.22, 0.55);
      out.spine.dp = [0, Math.sin(p) * 0.12, Math.cos(p) * 0.08];
      out['upper_arm.L'] = { rot: [-Math.sin(p) * 0.62, 0, 0] };
      out['upper_arm.R'] = { rot: [-Math.sin(p) * 0.62, 0, 0] };
      out['thigh.L'] = { rot: [Math.sin(p) * 0.62, 0, 0] };
      out['thigh.R'] = { rot: [Math.sin(p) * 0.62, 0, 0] };
      return out;
    }),
    sampleClip('Attack_1_TwinPounce', 1.25, (u) => {
      const s = strikeCurve(u);
      return {
        spine: { dp: [0, Math.max(0, -s) * 0.18, s * 0.55] },
        'spine.008': { rot: [s * 0.25, 0, 0] },
        'neck.001': { rot: [s * 0.32, 0, 0] },
        head: { rot: [-s * 0.15, 0, 0] },
        jaw: { rot: [Math.max(0, s) * 0.58, 0, 0] },
        'upper_arm.L': { rot: [-Math.max(-0.3, s) * 1.05, 0, Math.max(0, s) * 0.25] },
        'forearm.L': { rot: [Math.max(0, s) * 0.45, 0, 0] },
        'upper_arm.R': { rot: [-Math.max(-0.3, s) * 1.05, 0, -Math.max(0, s) * 0.25] },
        'forearm.R': { rot: [Math.max(0, s) * 0.45, 0, 0] },
      };
    }),
    sampleClip('Attack_2_DragonBreath', 1.5, (u) => {
      const s = strikeCurve(u);
      const sweep = u > 0.36 && u < 0.72 ? Math.sin(((u - 0.36) / 0.36) * Math.PI * 2) * 0.48 : 0;
      return {
        spine: { dp: [0, 0.08 * Math.max(0, s), s * 0.28] },
        'neck.001': { rot: [s * 0.28, sweep * 0.55, 0] },
        'neck.002': { rot: [s * 0.22, sweep * 0.65, 0] },
        head: { rot: [-0.08, sweep * 0.75, 0] },
        jaw: { rot: [Math.max(0, s) * 0.68, 0, 0] },
      };
    }),
    sampleClip('Attack_3_TailSweep', 1.22, (u) => {
      const s = strikeCurve(u);
      const out = { spine: { rot: [0, s * 0.85, 0] } };
      for (let t = 1; t <= 6; t++) out[`tail.${String(t).padStart(3, '0')}`] = { rot: [0, s * 0.45, 0] };
      return out;
    }),
    sampleClip('Death_1_LimpCollapse', 2.4, (u) => {
      const c = collapseCurve(u);
      const out = {
        spine: { dp: [0, -c * 0.52, 0] },
        'neck.001': { rot: [c * 0.42, 0, 0] },
        head: { rot: [-c * 0.32, 0, c * 0.25] },
        'upper_arm.L': { rot: [-c * 0.85, 0, c * 0.35] },
        'upper_arm.R': { rot: [-c * 0.85, 0, -c * 0.35] },
        'thigh.L': { rot: [c * 0.85, 0, c * 0.35] },
        'thigh.R': { rot: [c * 0.85, 0, -c * 0.35] },
      };
      return out;
    }),
  ];
}

/**
 * 双足霸王龙/镰爪龙专属动作组（消除生硬折角，具备交叉狂奔 + 双足腾跃跑 + 碎颅撕咬 + 千钧甩尾 + 震地扑爪）
 */
function buildBipedDinoClips(sampleClip, strikeCurve, collapseCurve, spineH) {
  const evalLeg = (phase, amp, knee) => {
    const sw = -Math.sin(phase) * amp;
    const lift = Math.max(0, Math.sin(phase));
    return { hip: sw, shin: -lift * knee, foot: -sw * 0.4 + lift * knee * 0.35 };
  };

  return [
    sampleClip('Idle_Calm', 2.4, (u) => {
      const p = u * Math.PI * 2;
      const out = {
        spine: { dp: [0, Math.sin(p) * 0.016, 0], rot: [Math.sin(p) * 0.03, 0, 0] },
        'neck.001': { rot: [Math.cos(p) * 0.04, Math.sin(p) * 0.06, 0] },
        head: { rot: [-Math.cos(p) * 0.04, Math.sin(p) * 0.08, 0] },
      };
      for (let t = 1; t <= 6; t++) out[`tail.${String(t).padStart(3, '0')}`] = { rot: [0, Math.sin(p - t * 0.5) * 0.08, 0] };
      return out;
    }),
    sampleClip('Walk_Standard', 1.28, (u) => {
      const p = u * Math.PI * 2;
      const l = evalLeg(p, 0.44, 0.52);
      const r = evalLeg(p + Math.PI, 0.44, 0.52);
      const out = {
        spine: { dp: [Math.sin(p) * 0.025, Math.abs(Math.cos(p)) * 0.032, 0], rot: [0.05, Math.sin(p) * 0.05, Math.sin(p) * 0.04] },
        'neck.001': { rot: [Math.sin(p * 2) * 0.05, -Math.sin(p) * 0.05, 0] },
        'thigh.L': { rot: [l.hip, 0, 0] }, 'shin.L': { rot: [l.shin, 0, 0] }, 'foot.L': { rot: [l.foot, 0, 0] },
        'thigh.R': { rot: [r.hip, 0, 0] }, 'shin.R': { rot: [r.shin, 0, 0] }, 'foot.R': { rot: [r.foot, 0, 0] },
        'upper_arm.L': { rot: [Math.sin(p) * 0.22, 0, 0] },
        'upper_arm.R': { rot: [-Math.sin(p) * 0.22, 0, 0] },
      };
      for (let t = 1; t <= 6; t++) out[`tail.${String(t).padStart(3, '0')}`] = { rot: [0, -Math.sin(p - t * 0.45) * 0.12, 0] };
      return out;
    }),
    sampleClip('Run_Cross', 0.72, (u) => {
      const p = u * Math.PI * 2;
      const l = evalLeg(p, 0.68, 0.72);
      const r = evalLeg(p + Math.PI, 0.68, 0.72);
      const out = {
        spine: { dp: [0, Math.abs(Math.cos(p)) * 0.065 - 0.02, 0], rot: [0.16 + Math.cos(p * 2) * 0.05, Math.sin(p) * 0.06, 0] },
        'neck.001': { rot: [-0.08 + Math.cos(p * 2) * 0.06, 0, 0] },
        'thigh.L': { rot: [l.hip, 0, 0] }, 'shin.L': { rot: [l.shin, 0, 0] }, 'foot.L': { rot: [l.foot, 0, 0] },
        'thigh.R': { rot: [r.hip, 0, 0] }, 'shin.R': { rot: [r.shin, 0, 0] }, 'foot.R': { rot: [r.foot, 0, 0] },
        'upper_arm.L': { rot: [Math.sin(p) * 0.38, 0, 0] },
        'upper_arm.R': { rot: [-Math.sin(p) * 0.38, 0, 0] },
      };
      for (let t = 1; t <= 6; t++) out[`tail.${String(t).padStart(3, '0')}`] = { rot: [-0.03, -Math.sin(p - t * 0.4) * 0.15, 0] };
      return out;
    }),
    sampleClip('Run_Bound', 0.74, (u) => {
      const p = u * Math.PI * 2;
      const l = evalLeg(p, 0.62, 0.68);
      const r = evalLeg(p + 0.15, 0.62, 0.68);
      const out = {
        spine: { dp: [0, Math.sin(p - 0.5) * 0.085 + 0.03, Math.cos(p) * 0.04], rot: [0.14 - Math.sin(p) * 0.12, 0, 0] },
        'thigh.L': { rot: [l.hip, 0, 0] }, 'shin.L': { rot: [l.shin, 0, 0] }, 'foot.L': { rot: [l.foot, 0, 0] },
        'thigh.R': { rot: [r.hip, 0, 0] }, 'shin.R': { rot: [r.shin, 0, 0] }, 'foot.R': { rot: [r.foot, 0, 0] },
        'upper_arm.L': { rot: [-Math.sin(p) * 0.45, 0, 0] },
        'upper_arm.R': { rot: [-Math.sin(p) * 0.45, 0, 0] },
      };
      for (let t = 1; t <= 6; t++) out[`tail.${String(t).padStart(3, '0')}`] = { rot: [Math.sin(p - t * 0.4) * 0.12, 0, 0] };
      return out;
    }),
    sampleClip('Attack_1_CrushBite', 1.18, (u) => {
      const s = strikeCurve(u);
      return {
        spine: { dp: [0, -Math.abs(s) * 0.05, s * spineH * 0.52], rot: [s * 0.26, 0, 0] },
        'neck.001': { rot: [s * 0.34, 0, 0] },
        head: { rot: [-s * 0.18, Math.sin(u * Math.PI * 4) * Math.max(0, s) * 0.16, 0] },
        'upper_arm.L': { rot: [-s * 0.65, 0, 0] },
        'upper_arm.R': { rot: [-s * 0.65, 0, 0] },
        'thigh.L': { rot: [-s * 0.22, 0, 0] },
        'thigh.R': { rot: [s * 0.25, 0, 0] },
      };
    }),
    sampleClip('Attack_2_TailWhip', 1.22, (u) => {
      const s = strikeCurve(u);
      const out = {
        spine: { rot: [0.08, s * 0.95, 0] },
        'neck.001': { rot: [0, -s * 0.45, 0] },
      };
      for (let t = 1; t <= 6; t++) out[`tail.${String(t).padStart(3, '0')}`] = { rot: [0, s * 0.44, 0] };
      return out;
    }),
    sampleClip('Attack_3_TwinClawPounce', 1.24, (u) => {
      const s = strikeCurve(u);
      const leap = u > 0.28 && u < 0.58 ? Math.sin(((u - 0.28) / 0.30) * Math.PI) : 0;
      return {
        spine: { dp: [0, leap * spineH * 0.38, s * spineH * 0.46], rot: [s * 0.28 - leap * 0.22, 0, 0] },
        'upper_arm.L': { rot: [-leap * 1.1 - Math.max(0, s) * 0.45, 0, 0.2] },
        'upper_arm.R': { rot: [-leap * 1.1 - Math.max(0, s) * 0.45, 0, -0.2] },
        'thigh.L': { rot: [-leap * 0.65, 0, 0] },
        'thigh.R': { rot: [-leap * 0.65, 0, 0] },
      };
    }),
    sampleClip('Death_1_LimpCollapse', 2.4, (u) => {
      const c = collapseCurve(u);
      return {
        spine: { dp: [0, -c * (spineH * 0.68), 0], rot: [c * 0.35, 0, 0] },
        'neck.001': { rot: [c * 0.45, 0, 0] },
        head: { rot: [-c * 0.35, 0, c * 0.25] },
        'thigh.L': { rot: [-c * 0.95, 0, c * 0.25] },
        'shin.L': { rot: [c * 1.45, 0, 0] },
        'thigh.R': { rot: [-c * 0.95, 0, -c * 0.25] },
        'shin.R': { rot: [c * 1.45, 0, 0] },
      };
    }),
  ];
}

/**
 * 3/4 伏地眼镜王蛇专属动作组（后 3/4 紧贴地面蜿蜒推进，前 1/4 昂首毒牙闪电扑击！）
 */
function buildSerpentClips(sampleClip, strikeCurve, collapseCurve) {
  return [
    sampleClip('Idle_Calm', 2.4, (u) => {
      const p = u * Math.PI * 2;
      return {
        'neck.001': { rot: [Math.sin(p) * 0.04, Math.cos(p) * 0.08, 0] },
        'neck.002': { rot: [-Math.sin(p) * 0.03, Math.cos(p) * 0.10, 0] },
        head: { rot: [0, -Math.cos(p) * 0.12, 0] },
        jaw: { rot: [Math.max(0, Math.sin(p * 2)) * 0.12, 0, 0] },
      };
    }),
    sampleClip('Walk_Standard', 1.4, (u) => {
      const p = u * Math.PI * 2;
      const out = {};
      for (let i = 1; i <= 9; i++) {
        out[`spine.${String(i).padStart(3, '0')}`] = { rot: [0, Math.sin(p - i * 0.65) * 0.16, 0] };
      }
      out['neck.001'] = { rot: [0, Math.sin(p) * 0.08, 0] };
      out.head = { rot: [0, -Math.sin(p) * 0.08, 0] };
      return out;
    }),
    sampleClip('Run_Cross', 0.78, (u) => {
      const p = u * Math.PI * 2;
      const out = {};
      for (let i = 1; i <= 9; i++) {
        out[`spine.${String(i).padStart(3, '0')}`] = { rot: [0, Math.sin(p - i * 0.7) * 0.26, 0] };
      }
      out['neck.001'] = { rot: [0.08, Math.sin(p) * 0.12, 0] };
      return out;
    }),
    sampleClip('Run_Bound', 0.82, (u) => {
      const p = u * Math.PI * 2;
      const out = { spine: { dp: [0, 0, Math.sin(p) * 0.08] } };
      for (let i = 2; i <= 8; i += 2) {
        out[`spine.${String(i).padStart(3, '0')}`] = { rot: [Math.sin(p) * 0.08, Math.cos(p) * 0.18, 0] };
      }
      return out;
    }),
    sampleClip('Attack_1_FangStrike', 1.08, (u) => {
      const s = strikeCurve(u);
      return {
        'spine.008': { rot: [s * 0.16, 0, 0] },
        'spine.009': { rot: [s * 0.24, 0, 0] },
        'neck.001': { rot: [s * 0.38, 0, 0] },
        'neck.002': { rot: [-s * 0.22, 0, 0] },
        head: { rot: [-s * 0.18, 0, 0] },
        jaw: { rot: [Math.max(0, s) * 0.65, 0, 0] },
      };
    }),
    sampleClip('Attack_2_TailLash', 1.15, (u) => {
      const s = strikeCurve(u);
      return {
        spine: { rot: [0, s * 0.85, 0] },
        'spine.001': { rot: [0, s * 0.45, 0] },
        'spine.002': { rot: [0, s * 0.35, 0] },
      };
    }),
    sampleClip('Attack_3_DoubleSnap', 1.25, (u) => {
      const s1 = strikeCurve((u * 2) % 1);
      return {
        'neck.001': { rot: [s1 * 0.32, Math.sin(u * Math.PI * 2) * 0.25, 0] },
        head: { rot: [-s1 * 0.22, 0, 0] },
        jaw: { rot: [Math.max(0, s1) * 0.58, 0, 0] },
      };
    }),
    sampleClip('Death_1_LimpCollapse', 2.2, (u) => {
      const c = collapseCurve(u);
      return {
        'neck.001': { rot: [c * 0.52, 0, 0] },
        'neck.002': { rot: [c * 0.48, 0, 0] },
        head: { rot: [-c * 0.45, c * 0.22, c * 0.35] },
      };
    }),
  ];
}

/**
 * 飞禽与涉水鹤/鹦鹉/凤凰专属动作组：
 * - 待机：零大幅上下晃动，灵动自然节奏 + 脚爪微动
 * - 行走：零左右乱飘偏移，双腿稳健交替迈步
 * - 奔跑：疾步交替奔跑 + 贴地振翅疾掠（脚爪动态协同，无夸张上下乱蹿）
 * - 攻击：攻击1 利喙迅猛前啄 + 攻击2 双爪前抓 + 攻击3 双翼劲风拍击
 * - 死亡：原地垂直失力瘫落（零向后瞬移！）
 */
function buildAvianClips(sampleClip, strikeCurve, collapseCurve, spineH) {
  const legStep = (p, amp, knee) => {
    const sw = -Math.sin(p) * amp;
    const lift = Math.max(0, Math.sin(p));
    return { th: sw, sh: lift * knee, ft: -sw * 0.4 };
  };

  return [
    sampleClip('Idle_Calm', 1.8, (u) => {
      const p = u * Math.PI * 2;
      return {
        spine: { dp: [0, Math.sin(p) * 0.006, 0] }, // 极轻微胸腔呼吸，绝不夸张上下晃动！
        'neck.001': { rot: [Math.sin(p) * 0.04, Math.sin(p * 2) * 0.08, 0] },
        head: { rot: [-Math.sin(p) * 0.04, Math.cos(p * 2) * 0.12, 0] },
        'thigh.L': { rot: [Math.sin(p) * 0.04, 0, 0] },
        'foot.L': { rot: [-Math.sin(p) * 0.08, 0, 0] },
        'thigh.R': { rot: [-Math.sin(p) * 0.04, 0, 0] },
        'foot.R': { rot: [Math.sin(p) * 0.08, 0, 0] },
        'wing_upper.L': { rot: [0, 0, Math.sin(p) * 0.04] },
        'wing_upper.R': { rot: [0, 0, -Math.sin(p) * 0.04] },
      };
    }),
    sampleClip('Walk_Standard', 1.05, (u) => {
      const p = u * Math.PI * 2;
      const l = legStep(p, 0.42, 0.48);
      const r = legStep(p + Math.PI, 0.42, 0.48);
      return {
        spine: { dp: [0, Math.abs(Math.cos(p)) * 0.018, 0] }, // 零左右乱飘偏移！
        'neck.001': { rot: [Math.sin(p * 2) * 0.06, 0, 0] },
        head: { rot: [-Math.sin(p * 2) * 0.06, 0, 0] },
        'thigh.L': { rot: [l.th, 0, 0] }, 'shin.L': { rot: [l.sh, 0, 0] }, 'foot.L': { rot: [l.ft, 0, 0] },
        'thigh.R': { rot: [r.th, 0, 0] }, 'shin.R': { rot: [r.sh, 0, 0] }, 'foot.R': { rot: [r.ft, 0, 0] },
      };
    }),
    sampleClip('Run_Cross', 0.64, (u) => {
      const p = u * Math.PI * 2;
      const l = legStep(p, 0.65, 0.68);
      const r = legStep(p + Math.PI, 0.65, 0.68);
      return {
        spine: { dp: [0, Math.abs(Math.cos(p)) * 0.028, 0], rot: [0.12, 0, 0] },
        'neck.001': { rot: [0.10 + Math.cos(p * 2) * 0.05, 0, 0] },
        'thigh.L': { rot: [l.th, 0, 0] }, 'shin.L': { rot: [l.sh, 0, 0] }, 'foot.L': { rot: [l.ft, 0, 0] },
        'thigh.R': { rot: [r.th, 0, 0] }, 'shin.R': { rot: [r.sh, 0, 0] }, 'foot.R': { rot: [r.ft, 0, 0] },
        'wing_upper.L': { rot: [0, 0, Math.sin(p) * 0.25 + 0.12] },
        'wing_upper.R': { rot: [0, 0, -Math.sin(p) * 0.25 - 0.12] },
      };
    }),
    sampleClip('Run_Bound', 0.68, (u) => {
      const p = u * Math.PI * 2;
      const flap = Math.sin(p) * 0.58;
      return {
        spine: { dp: [0, Math.sin(p - 0.5) * 0.032 + 0.06, 0], rot: [0.14, 0, 0] },
        'wing_upper.L': { rot: [0, 0, flap] },
        'wing_forearm.L': { rot: [0, 0, Math.sin(p - 0.5) * 0.35] },
        'wing_upper.R': { rot: [0, 0, -flap] },
        'wing_forearm.R': { rot: [0, 0, -Math.sin(p - 0.5) * 0.35] },
        'thigh.L': { rot: [0.35 + Math.sin(p) * 0.22, 0, 0] },
        'shin.L': { rot: [0.25, 0, 0] },
        'foot.L': { rot: [Math.cos(p) * 0.25, 0, 0] },
        'thigh.R': { rot: [0.35 + Math.sin(p) * 0.22, 0, 0] },
        'shin.R': { rot: [0.25, 0, 0] },
        'foot.R': { rot: [Math.cos(p) * 0.25, 0, 0] },
      };
    }),
    sampleClip('Attack_1_BeakPeck', 0.92, (u) => {
      const s = strikeCurve(u);
      return {
        spine: { dp: [0, 0, s * 0.18], rot: [s * 0.22, 0, 0] },
        'neck.001': { rot: [s * 0.48, 0, 0] },
        'neck.002': { rot: [s * 0.32, 0, 0] },
        head: { rot: [-s * 0.18, 0, 0] },
        'wing_upper.L': { rot: [0, -Math.max(0, s) * 0.25, Math.max(0, s) * 0.32] },
        'wing_upper.R': { rot: [0, Math.max(0, s) * 0.25, -Math.max(0, s) * 0.32] },
      };
    }),
    sampleClip('Attack_2_TwinTalonGrab', 1.05, (u) => {
      const s = strikeCurve(u);
      const hop = u > 0.26 && u < 0.62 ? Math.sin(((u - 0.26) / 0.36) * Math.PI) : 0;
      return {
        spine: { dp: [0, hop * 0.22, s * 0.20], rot: [-hop * 0.28, 0, 0] },
        // 双爪腾起向前凌厉抓击！
        'thigh.L': { rot: [-hop * 1.05 - Math.max(0, s) * 0.25, 0, 0] },
        'shin.L': { rot: [hop * 0.45, 0, 0] },
        'foot.L': { rot: [Math.max(0, s) * 0.65, 0, 0] },
        'thigh.R': { rot: [-hop * 1.05 - Math.max(0, s) * 0.25, 0, 0] },
        'shin.R': { rot: [hop * 0.45, 0, 0] },
        'foot.R': { rot: [Math.max(0, s) * 0.65, 0, 0] },
        'wing_upper.L': { rot: [0, 0, hop * 0.55] },
        'wing_upper.R': { rot: [0, 0, -hop * 0.55] },
      };
    }),
    sampleClip('Attack_3_WingBuffet', 1.08, (u) => {
      const s = strikeCurve(u);
      return {
        spine: { rot: [-s * 0.12, 0, 0] },
        'wing_upper.L': { rot: [0, s * 0.72, Math.abs(s) * 0.35] },
        'wing_forearm.L': { rot: [0, s * 0.45, 0] },
        'wing_upper.R': { rot: [0, -s * 0.72, -Math.abs(s) * 0.35] },
        'wing_forearm.R': { rot: [0, -s * 0.45, 0] },
      };
    }),
    sampleClip('Death_1_LimpCollapse', 2.2, (u) => {
      const c = collapseCurve(u);
      return {
        // 原地垂直失力落下趴平，绝不往后长距离漂移！
        spine: { dp: [0, -c * (spineH * 0.74), 0], rot: [c * 0.16, 0, 0] },
        'neck.001': { rot: [c * 0.55, 0, 0] },
        head: { rot: [-c * 0.25, 0, c * 0.32] },
        'thigh.L': { rot: [-c * 1.15, 0, c * 0.22] },
        'shin.L': { rot: [c * 1.65, 0, 0] },
        'thigh.R': { rot: [-c * 1.15, 0, -c * 0.22] },
        'shin.R': { rot: [c * 1.65, 0, 0] },
        'wing_upper.L': { rot: [0, 0, -c * 0.35] },
        'wing_upper.R': { rot: [0, 0, c * 0.35] },
      };
    }),
  ];
}

/**
 * 海洋水生专属动作组（修复蓝鲸/海豚待机折头，新增破浪噬咬 + 巨尾拍击 + 旋身冲撞三套爆发攻击）
 */
function buildMarineClips(sampleClip, strikeCurve, collapseCurve) {
  return [
    sampleClip('Idle_Calm', 2.4, (u) => {
      const p = u * Math.PI * 2;
      return {
        spine: { dp: [0, Math.sin(p) * 0.025, 0] },
        // 头部与前脊自然平顺微动，0° 折角！
        'spine.001': { rot: [0, Math.sin(p) * 0.025, 0] },
        head: { rot: [0, Math.sin(p + 0.4) * 0.025, 0] },
        'tail.001': { rot: [0, Math.sin(p - 0.5) * 0.08, 0] },
        'tail.002': { rot: [0, Math.sin(p - 1.0) * 0.12, 0] },
        'tail.003': { rot: [0, Math.sin(p - 1.5) * 0.16, 0] },
        'tail.004': { rot: [0, Math.sin(p - 2.0) * 0.20, 0] },
        'wing_upper.L': { rot: [0, 0, Math.sin(p) * 0.08] },
        'wing_upper.R': { rot: [0, 0, -Math.sin(p) * 0.08] },
      };
    }),
    sampleClip('Walk_Standard', 1.4, (u) => {
      const p = u * Math.PI * 2;
      return {
        spine: { rot: [0, Math.sin(p) * 0.06, 0] },
        'tail.001': { rot: [0, Math.sin(p - 0.6) * 0.18, 0] },
        'tail.002': { rot: [0, Math.sin(p - 1.2) * 0.24, 0] },
        'tail.003': { rot: [0, Math.sin(p - 1.8) * 0.28, 0] },
        'tail.004': { rot: [0, Math.sin(p - 2.4) * 0.32, 0] },
      };
    }),
    sampleClip('Run_Cross', 0.72, (u) => {
      const p = u * Math.PI * 2;
      return {
        spine: { dp: [Math.sin(p) * 0.03, 0, 0], rot: [0, Math.sin(p) * 0.12, 0] },
        'tail.001': { rot: [0, Math.sin(p - 0.6) * 0.28, 0] },
        'tail.002': { rot: [0, Math.sin(p - 1.2) * 0.36, 0] },
        'tail.003': { rot: [0, Math.sin(p - 1.8) * 0.42, 0] },
        'tail.004': { rot: [0, Math.sin(p - 2.4) * 0.46, 0] },
      };
    }),
    sampleClip('Run_Bound', 0.78, (u) => {
      const p = u * Math.PI * 2;
      return {
        spine: { dp: [0, Math.sin(p) * 0.08, 0], rot: [-Math.cos(p) * 0.16, 0, 0] },
        'tail.001': { rot: [Math.sin(p - 0.6) * 0.24, 0, 0] },
        'tail.002': { rot: [Math.sin(p - 1.2) * 0.32, 0, 0] },
        'tail.003': { rot: [Math.sin(p - 1.8) * 0.38, 0, 0] },
        'tail.004': { rot: [Math.sin(p - 2.4) * 0.42, 0, 0] },
        'wing_upper.L': { rot: [0, 0, Math.sin(p) * 0.35] },
        'wing_upper.R': { rot: [0, 0, -Math.sin(p) * 0.35] },
      };
    }),
    sampleClip('Attack_1_BreachBite', 1.12, (u) => {
      const s = strikeCurve(u);
      return {
        spine: { dp: [0, Math.max(0, s) * 0.08, s * 0.58], rot: [-s * 0.14, 0, 0] },
        head: { rot: [-s * 0.22, Math.sin(u * Math.PI * 4) * Math.max(0, s) * 0.18, 0] },
        'tail.002': { rot: [0, Math.sin(u * Math.PI * 6) * 0.35, 0] },
        'tail.004': { rot: [0, Math.cos(u * Math.PI * 6) * 0.42, 0] },
      };
    }),
    sampleClip('Attack_2_TailSlap', 1.18, (u) => {
      const s = strikeCurve(u);
      return {
        spine: { dp: [0, 0, -s * 0.12], rot: [s * 0.32, s * 0.85, 0] },
        'tail.001': { rot: [-s * 0.25, s * 0.42, 0] },
        'tail.002': { rot: [-s * 0.28, s * 0.45, 0] },
        'tail.003': { rot: [-s * 0.32, s * 0.48, 0] },
        'tail.004': { rot: [-s * 0.35, s * 0.50, 0] },
      };
    }),
    sampleClip('Attack_3_SpinRam', 1.15, (u) => {
      const s = strikeCurve(u);
      const roll = u > 0.30 && u < 0.72 ? ((u - 0.30) / 0.42) * Math.PI * 2 : 0;
      return {
        spine: { dp: [0, 0, s * 0.52], rot: [0, 0, roll] },
        'wing_upper.L': { rot: [0, 0, -0.25] },
        'wing_upper.R': { rot: [0, 0, 0.25] },
      };
    }),
    sampleClip('Death_1_LimpCollapse', 2.2, (u) => {
      const c = collapseCurve(u);
      return {
        spine: { dp: [0, -c * 0.48, 0], rot: [c * 0.08, 0, c * 0.35] },
        'tail.002': { rot: [c * 0.18, 0, 0] },
        'tail.004': { rot: [c * 0.22, 0, 0] },
      };
    }),
  ];
}

/**
 * 金甲破风蜂专属动作组
 */
function buildHornetClips(sampleClip, strikeCurve, collapseCurve, spineH) {
  return [
    sampleClip('Idle_Calm', 1.2, (u) => {
      const p = u * Math.PI * 2;
      const buzz = Math.sin(p * 4) * 0.48;
      return {
        spine: { dp: [0, Math.sin(p) * 0.03, 0] },
        'wing_upper.L': { rot: [0, 0, buzz] },
        'wing_upper.R': { rot: [0, 0, -buzz] },
        'tail.001': { rot: [Math.sin(p) * 0.08, 0, 0] },
      };
    }),
    sampleClip('Walk_Standard', 1.1, (u) => {
      const p = u * Math.PI * 2;
      return {
        spine: { dp: [0, Math.sin(p) * 0.02, 0], rot: [0.08, 0, 0] },
        'wing_upper.L': { rot: [0, 0, Math.sin(p * 4) * 0.52] },
        'wing_upper.R': { rot: [0, 0, -Math.sin(p * 4) * 0.52] },
        'upper_arm.L': { rot: [0.2 + Math.sin(p) * 0.18, 0, 0] },
        'upper_arm.R': { rot: [0.2 - Math.sin(p) * 0.18, 0, 0] },
      };
    }),
    sampleClip('Run_Cross', 0.68, (u) => {
      const p = u * Math.PI * 2;
      return {
        spine: { dp: [Math.sin(p) * 0.04, 0, 0], rot: [0.22, 0, -Math.sin(p) * 0.12] },
        'wing_upper.L': { rot: [0, 0, Math.sin(p * 5) * 0.65] },
        'wing_upper.R': { rot: [0, 0, -Math.sin(p * 5) * 0.65] },
        'upper_arm.L': { rot: [0.35 + Math.sin(p) * 0.25, 0, 0] },
        'thigh.R': { rot: [0.35 + Math.sin(p) * 0.25, 0, 0] },
      };
    }),
    sampleClip('Run_Bound', 0.68, (u) => {
      const p = u * Math.PI * 2;
      return {
        spine: { dp: [0, Math.sin(p) * 0.05, Math.cos(p) * 0.04], rot: [0.26, 0, 0] },
        'wing_upper.L': { rot: [0, 0, Math.sin(p * 5) * 0.68] },
        'wing_upper.R': { rot: [0, 0, -Math.sin(p * 5) * 0.68] },
      };
    }),
    sampleClip('Attack_1_StingThrust', 1.02, (u) => {
      const s = strikeCurve(u);
      return {
        spine: { dp: [0, Math.max(0, s) * 0.08, s * 0.42], rot: [-s * 0.35, 0, 0] },
        'tail.001': { rot: [-s * 0.48, 0, 0] },
        'tail.002': { rot: [-s * 0.52, 0, 0] },
        'tail.003': { rot: [-s * 0.45, 0, 0] },
        'wing_upper.L': { rot: [0, 0, Math.sin(u * Math.PI * 10) * 0.62] },
        'wing_upper.R': { rot: [0, 0, -Math.sin(u * Math.PI * 10) * 0.62] },
      };
    }),
    sampleClip('Attack_2_TwinClawPounce', 1.05, (u) => {
      const s = strikeCurve(u);
      return {
        spine: { dp: [0, 0, s * 0.38], rot: [s * 0.18, 0, 0] },
        'upper_arm.L': { rot: [-s * 0.85, 0, 0] },
        'upper_arm.R': { rot: [-s * 0.85, 0, 0] },
      };
    }),
    sampleClip('Attack_3_WingBuffet', 1.08, (u) => {
      const s = strikeCurve(u);
      return {
        spine: { dp: [0, Math.max(0, s) * 0.10, -s * 0.08], rot: [-s * 0.22, s * 0.35, 0] },
        'wing_upper.L': { rot: [0, s * 0.65, Math.sin(u * Math.PI * 12) * 0.72] },
        'wing_upper.R': { rot: [0, -s * 0.65, -Math.sin(u * Math.PI * 12) * 0.72] },
      };
    }),
    sampleClip('Death_1_LimpCollapse', 2.1, (u) => {
      const c = collapseCurve(u);
      return {
        spine: { dp: [0, -c * (spineH * 0.78), 0], rot: [c * 0.18, 0, 0] },
        'upper_arm.L': { rot: [-c * 0.65, 0, c * 0.4] },
        'upper_arm.R': { rot: [-c * 0.65, 0, -c * 0.4] },
        'thigh.L': { rot: [c * 0.65, 0, c * 0.4] },
        'thigh.R': { rot: [c * 0.65, 0, -c * 0.4] },
      };
    }),
  ];
}
