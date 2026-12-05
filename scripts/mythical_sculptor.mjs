import * as THREE from 'three';

/**
 * 程序化高精度有机管状/放样网格与 Rigify 骨骼联合生成器
 * 生成：九霄青龙、烬翼魔龙、丹穴赤凰、紫电瑞麟、苍穹狮鹫、3/4贴地碧鳞玄蛇、可动双腿绯羽涉水鹤
 */
class CreatureSculptBuilder {
  constructor() {
    this.positions = [];
    this.normals = [];
    this.colors = [];
    this.indices = [];
    this.matIndices = [];
    this.materials = [];
    this.matMap = new Map();
    this.bones = []; // { name, parent, worldPivot: [x,y,z], headPos: Vector3, tailPos: Vector3, radius: number }
    this.boneMap = new Map();
    this.vertBoneHints = []; // Array<Array<[boneIdx, weight]>>
  }

  addMaterial(name, rgb, roughness = 0.55, metallic = 0.1) {
    if (this.matMap.has(name)) return this.matMap.get(name);
    const idx = this.materials.length;
    this.materials.push({ name, color: rgb, roughness, metallic });
    this.matMap.set(name, idx);
    return idx;
  }

  addBone(name, parentName, worldPivot) {
    const parent = parentName ? (this.boneMap.get(parentName) ?? -1) : -1;
    const idx = this.bones.length;
    this.bones.push({ name, parent, worldPivot: [...worldPivot] });
    this.boneMap.set(name, idx);
    return idx;
  }

  /**
   * 沿三维空间样条曲线生成可变椭圆截面有机平滑管体，并自动按弧长分配对应的骨骼链蒙皮权重
   */
  addLoftedTube(points, radiiX, radiiY, matIdx, boneChainNames, radialSegs = 12, capEnds = true) {
    const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
    const rings = Math.max(points.length * 3, 14);
    const frames = curve.computeFrenetFrames(rings, false);
    const boneIdxs = boneChainNames.map((n) => this.boneMap.get(n) ?? 0);

    const sampleArray = (arr, u) => {
      if (typeof arr === 'number') return arr;
      const f = u * (arr.length - 1);
      const i0 = Math.floor(f);
      const i1 = Math.min(arr.length - 1, i0 + 1);
      return arr[i0] + (arr[i1] - arr[i0]) * (f - i0);
    };

    const computeWeightsAtU = (u) => {
      if (boneIdxs.length === 1) return [[boneIdxs[0], 1.0]];
      const f = u * (boneIdxs.length - 1);
      const i0 = Math.min(boneIdxs.length - 1, Math.floor(f));
      const i1 = Math.min(boneIdxs.length - 1, i0 + 1);
      const frac = f - i0;
      if (i0 === i1 || frac < 1e-4) return [[boneIdxs[i0], 1.0]];
      return [
        [boneIdxs[i0], 1 - frac],
        [boneIdxs[i1], frac],
      ];
    };

    const matCol = this.materials[matIdx].color;
    const baseVert = this.positions.length / 3;

    // 修正 Frenet 标架翻转，使用稳定上向量构造局部横截面
    const worldUp = new THREE.Vector3(0, 1, 0);
    const altUp = new THREE.Vector3(1, 0, 0);

    for (let r = 0; r <= rings; r++) {
      const u = r / rings;
      const pt = curve.getPointAt(u);
      const tang = frames.tangents[r].clone().normalize();
      const refUp = Math.abs(tang.dot(worldUp)) > 0.92 ? altUp : worldUp;
      const binorm = new THREE.Vector3().crossVectors(tang, refUp).normalize();
      const norm = new THREE.Vector3().crossVectors(binorm, tang).normalize();

      const rx = sampleArray(radiiX, u);
      const ry = sampleArray(radiiY, u);
      const wList = computeWeightsAtU(u);

      for (let s = 0; s < radialSegs; s++) {
        const theta = (s / radialSegs) * Math.PI * 2;
        const cosT = Math.cos(theta);
        const sinT = Math.sin(theta);

        const vx = pt.x + binorm.x * cosT * rx + norm.x * sinT * ry;
        const vy = pt.y + binorm.y * cosT * rx + norm.y * sinT * ry;
        const vz = pt.z + binorm.z * cosT * rx + norm.z * sinT * ry;

        const nx = binorm.x * cosT * (1 / Math.max(0.005, rx)) + norm.x * sinT * (1 / Math.max(0.005, ry));
        const ny = binorm.y * cosT * (1 / Math.max(0.005, rx)) + norm.y * sinT * (1 / Math.max(0.005, ry));
        const nz = binorm.z * cosT * (1 / Math.max(0.005, rx)) + norm.z * sinT * (1 / Math.max(0.005, ry));
        const nLen = Math.hypot(nx, ny, nz) || 1;

        this.positions.push(vx, vy, vz);
        this.normals.push(nx / nLen, ny / nLen, nz / nLen);
        this.colors.push(matCol[0], matCol[1], matCol[2]);
        this.vertBoneHints.push(wList);
      }
    }

    for (let r = 0; r < rings; r++) {
      for (let s = 0; s < radialSegs; s++) {
        const sNext = (s + 1) % radialSegs;
        const i0 = baseVert + r * radialSegs + s;
        const i1 = baseVert + r * radialSegs + sNext;
        const i2 = baseVert + (r + 1) * radialSegs + sNext;
        const i3 = baseVert + (r + 1) * radialSegs + s;
        this.indices.push(i0, i1, i2, i0, i2, i3);
        this.matIndices.push(matIdx, matIdx);
      }
    }

    if (capEnds) {
      // 首尾圆滑封盖顶点
      const pStart = curve.getPointAt(0);
      const tStart = frames.tangents[0];
      const startCenterIdx = this.positions.length / 3;
      this.positions.push(pStart.x, pStart.y, pStart.z);
      this.normals.push(-tStart.x, -tStart.y, -tStart.z);
      this.colors.push(matCol[0], matCol[1], matCol[2]);
      this.vertBoneHints.push(computeWeightsAtU(0));
      for (let s = 0; s < radialSegs; s++) {
        const sNext = (s + 1) % radialSegs;
        this.indices.push(startCenterIdx, baseVert + sNext, baseVert + s);
        this.matIndices.push(matIdx);
      }

      const pEnd = curve.getPointAt(1);
      const tEnd = frames.tangents[rings];
      const endCenterIdx = this.positions.length / 3;
      this.positions.push(pEnd.x, pEnd.y, pEnd.z);
      this.normals.push(tEnd.x, tEnd.y, tEnd.z);
      this.colors.push(matCol[0], matCol[1], matCol[2]);
      this.vertBoneHints.push(computeWeightsAtU(1));
      const lastRingBase = baseVert + rings * radialSegs;
      for (let s = 0; s < radialSegs; s++) {
        const sNext = (s + 1) % radialSegs;
        this.indices.push(endCenterIdx, lastRingBase + s, lastRingBase + sNext);
        this.matIndices.push(matIdx);
      }
    }
  }

  /**
   * 添加翼膜/鳍片三角扇面网格（如西方巨龙蝠翼膜、凤凰层叠飞羽、青龙背鳍）
   */
  addWingMembraneQuadStrip(upperCurvePts, lowerCurvePts, matIdx, boneChainNames, thickness = 0.012) {
    const steps = upperCurvePts.length;
    const boneIdxs = boneChainNames.map((n) => this.boneMap.get(n) ?? 0);
    const matCol = this.materials[matIdx].color;

    const addSide = (normalSign, offset) => {
      const base = this.positions.length / 3;
      for (let i = 0; i < steps; i++) {
        const u = i / Math.max(1, steps - 1);
        const f = u * (boneIdxs.length - 1);
        const b0 = Math.floor(f);
        const b1 = Math.min(boneIdxs.length - 1, b0 + 1);
        const w =
          b0 === b1
            ? [[boneIdxs[b0], 1.0]]
            : [
                [boneIdxs[b0], 1 - (f - b0)],
                [boneIdxs[b1], f - b0],
              ];

        const up = upperCurvePts[i];
        const dn = lowerCurvePts[i];
        this.positions.push(up[0], up[1] + offset, up[2]);
        this.normals.push(0, normalSign, 0);
        this.colors.push(matCol[0], matCol[1], matCol[2]);
        this.vertBoneHints.push(w);

        this.positions.push(dn[0], dn[1] + offset, dn[2]);
        this.normals.push(0, normalSign, 0);
        this.colors.push(matCol[0], matCol[1], matCol[2]);
        this.vertBoneHints.push(w);
      }

      for (let i = 0; i < steps - 1; i++) {
        const a = base + i * 2;
        const b = base + i * 2 + 1;
        const c = base + (i + 1) * 2 + 1;
        const d = base + (i + 1) * 2;
        if (normalSign > 0) {
          this.indices.push(a, b, c, a, c, d);
        } else {
          this.indices.push(a, c, b, a, d, c);
        }
        this.matIndices.push(matIdx, matIdx);
      }
    };

    addSide(1, thickness * 0.5);
    addSide(-1, -thickness * 0.5);
  }

  addSphereEye(center, radius, matIdx, boneName) {
    const geo = new THREE.SphereGeometry(radius, 8, 6);
    const pos = geo.getAttribute('position');
    const norm = geo.getAttribute('normal');
    const idx = geo.getIndex();
    const base = this.positions.length / 3;
    const bIdx = this.boneMap.get(boneName) ?? 0;
    const matCol = this.materials[matIdx].color;

    for (let i = 0; i < pos.count; i++) {
      this.positions.push(pos.getX(i) + center[0], pos.getY(i) + center[1], pos.getZ(i) + center[2]);
      this.normals.push(norm.getX(i), norm.getY(i), norm.getZ(i));
      this.colors.push(matCol[0], matCol[1], matCol[2]);
      this.vertBoneHints.push([[bIdx, 1.0]]);
    }
    for (let t = 0; t < idx.count; t += 3) {
      this.indices.push(base + idx.getX(t), base + idx.getX(t + 1), base + idx.getX(t + 2));
      this.matIndices.push(matIdx);
    }
  }

  finalize(groundAtZero = true) {
    const vCount = this.positions.length / 3;
    if (groundAtZero) {
      let minY = Infinity;
      for (let i = 0; i < vCount; i++) {
        if (this.positions[i * 3 + 1] < minY) minY = this.positions[i * 3 + 1];
      }
      if (Math.abs(minY) > 1e-5) {
        for (let i = 0; i < vCount; i++) this.positions[i * 3 + 1] -= minY;
        for (const b of this.bones) b.worldPivot[1] -= minY;
      }
    }

    const skinIndices = new Uint16Array(vCount * 4);
    const skinWeights = new Float32Array(vCount * 4);
    for (let i = 0; i < vCount; i++) {
      const list = (this.vertBoneHints[i] || [[0, 1]])
        .slice(0, 4)
        .sort((a, b) => b[1] - a[1]);
      let sum = list.reduce((acc, it) => acc + it[1], 0) || 1;
      for (let k = 0; k < list.length; k++) {
        skinIndices[i * 4 + k] = list[k][0];
        skinWeights[i * 4 + k] = list[k][1] / sum;
      }
    }

    return {
      meshData: {
        positions: new Float32Array(this.positions),
        normals: new Float32Array(this.normals),
        colors: new Float32Array(this.colors),
        indices: new Uint32Array(this.indices),
        matIndices: this.matIndices,
        materials: this.materials,
      },
      boneDefs: this.bones,
      skinIndices,
      skinWeights,
    };
  }
}

/**
 * 1. 九霄青龙 (东方五爪神龙 Chinese Azure Loong)
 */
export function sculptChineseLoong() {
  const b = new CreatureSculptBuilder();
  const mAzure = b.addMaterial('AzureScale', [0.07, 0.52, 0.58], 0.35, 0.25);
  const mBelly = b.addMaterial('PearlBelly', [0.88, 0.82, 0.62], 0.45, 0.18);
  const mGold = b.addMaterial('ImperialGold', [0.92, 0.68, 0.16], 0.28, 0.65);
  const mMane = b.addMaterial('FlameMane', [0.88, 0.26, 0.14], 0.5, 0.1);
  const mEye = b.addMaterial('AmberEye', [0.98, 0.82, 0.18], 0.15, 0.2);

  // 14 节腾云流线龙脊：腰腹微沉、前胸昂起、长尾舒展
  const spinePts = [];
  const spineNames = [];
  const segCount = 12;
  for (let i = 0; i < segCount; i++) {
    const u = i / (segCount - 1);
    const z = -1.25 + u * 2.15; // -1.25 (臀尾交界) -> +0.90 (胸颈)
    const y = 0.58 + Math.sin(u * Math.PI * 1.65) * 0.24 + (u > 0.65 ? (u - 0.65) * 0.72 : 0);
    const x = Math.sin(u * Math.PI * 2.0) * 0.12;
    const name = i === 0 ? 'spine' : `spine.${String(i).padStart(3, '0')}`;
    b.addBone(name, i === 0 ? null : spineNames[i - 1], [x, y, z]);
    spinePts.push([x, y, z]);
    spineNames.push(name);
  }

  // 颈与威严东方龙首
  const lastSpine = spineNames[spineNames.length - 1];
  b.addBone('neck.001', lastSpine, [0, 1.02, 1.06]);
  b.addBone('neck.002', 'neck.001', [0, 1.14, 1.22]);
  b.addBone('head', 'neck.002', [0, 1.18, 1.38]);
  b.addBone('jaw', 'head', [0, 1.11, 1.42]);
  b.addBone('ear.L', 'head', [0.09, 1.28, 1.32]);
  b.addBone('ear.R', 'head', [-0.09, 1.28, 1.32]);

  // 6 节修长龙尾
  const tailNames = [];
  const tailPts = [spinePts[0]];
  for (let t = 1; t <= 6; t++) {
    const u = t / 6;
    const tz = -1.25 - u * 0.95;
    const ty = 0.58 - Math.sin(u * Math.PI) * 0.14 + u * 0.18;
    const tx = -Math.sin(u * Math.PI * 1.3) * 0.14;
    const tName = `tail.${String(t).padStart(3, '0')}`;
    b.addBone(tName, t === 1 ? 'spine' : tailNames[t - 2], [tx, ty, tz]);
    tailNames.push(tName);
    tailPts.push([tx, ty, tz]);
  }

  // 前后四只矫健龙爪骨骼（符合 Rigify 标准命名）
  const addLoongLimb = (side, isFront, parentBone, attachPt) => {
    const sx = side === 'L' ? 1 : -1;
    const [ax, ay, az] = attachPt;
    if (isFront) {
      b.addBone(`shoulder.${side}`, parentBone, [ax + sx * 0.08, ay - 0.04, az]);
      b.addBone(`upper_arm.${side}`, `shoulder.${side}`, [ax + sx * 0.17, ay - 0.14, az + 0.04]);
      b.addBone(`forearm.${side}`, `upper_arm.${side}`, [ax + sx * 0.22, ay - 0.30, az + 0.12]);
      b.addBone(`hand.${side}`, `forearm.${side}`, [ax + sx * 0.20, ay - 0.42, az + 0.22]);
      b.addLoftedTube(
        [
          [ax + sx * 0.06, ay - 0.02, az],
          [ax + sx * 0.17, ay - 0.14, az + 0.04],
          [ax + sx * 0.22, ay - 0.30, az + 0.12],
          [ax + sx * 0.20, ay - 0.42, az + 0.22],
        ],
        [0.075, 0.062, 0.048, 0.042],
        [0.075, 0.062, 0.048, 0.042],
        mAzure,
        [`shoulder.${side}`, `upper_arm.${side}`, `forearm.${side}`, `hand.${side}`],
        10
      );
      // 五爪金钩
      for (const cOff of [-0.045, -0.015, 0.015, 0.045]) {
        b.addLoftedTube(
          [
            [ax + sx * 0.20 + cOff, ay - 0.42, az + 0.21],
            [ax + sx * 0.21 + cOff * 1.3, ay - 0.46, az + 0.29],
            [ax + sx * 0.21 + cOff * 1.4, ay - 0.50, az + 0.33],
          ],
          [0.018, 0.012, 0.004],
          [0.018, 0.012, 0.004],
          mGold,
          [`hand.${side}`],
          6
        );
      }
    } else {
      b.addBone(`thigh.${side}`, parentBone, [ax + sx * 0.10, ay - 0.06, az]);
      b.addBone(`shin.${side}`, `thigh.${side}`, [ax + sx * 0.19, ay - 0.24, az - 0.06]);
      b.addBone(`foot.${side}`, `shin.${side}`, [ax + sx * 0.18, ay - 0.39, az + 0.06]);
      b.addLoftedTube(
        [
          [ax + sx * 0.07, ay - 0.03, az],
          [ax + sx * 0.19, ay - 0.24, az - 0.06],
          [ax + sx * 0.18, ay - 0.39, az + 0.06],
        ],
        [0.082, 0.058, 0.045],
        [0.082, 0.058, 0.045],
        mAzure,
        [`thigh.${side}`, `shin.${side}`, `foot.${side}`],
        10
      );
      for (const cOff of [-0.04, 0, 0.04]) {
        b.addLoftedTube(
          [
            [ax + sx * 0.18 + cOff, ay - 0.39, az + 0.05],
            [ax + sx * 0.19 + cOff * 1.3, ay - 0.44, az + 0.15],
          ],
          [0.018, 0.004],
          [0.018, 0.004],
          mGold,
          [`foot.${side}`],
          6
        );
      }
    }
  };

  addLoongLimb('L', true, 'spine.009', spinePts[9]);
  addLoongLimb('R', true, 'spine.009', spinePts[9]);
  addLoongLimb('L', false, 'spine.002', spinePts[2]);
  addLoongLimb('R', false, 'spine.002', spinePts[2]);

  // 合成完整青龙主躯干与金色腹鳞护甲
  const fullBodyPts = [
    ...tailPts.slice().reverse(),
    ...spinePts.slice(1),
    [0, 1.02, 1.06],
    [0, 1.14, 1.22],
    [0, 1.18, 1.38],
  ];
  const fullBoneChain = [
    ...tailNames.slice().reverse(),
    ...spineNames,
    'neck.001',
    'neck.002',
    'head',
  ];
  b.addLoftedTube(
    fullBodyPts,
    [0.015, 0.045, 0.075, 0.105, 0.125, 0.135, 0.14, 0.135, 0.125, 0.115, 0.13, 0.11],
    [0.015, 0.05, 0.08, 0.11, 0.13, 0.14, 0.145, 0.14, 0.13, 0.12, 0.13, 0.10],
    mAzure,
    fullBoneChain,
    14
  );

  // 腹部金玉龙鳞条
  const bellyPts = fullBodyPts.map((p) => [p[0], p[1] - 0.065, p[2] + 0.01]);
  b.addLoftedTube(
    bellyPts,
    [0.008, 0.035, 0.075, 0.095, 0.098, 0.095, 0.075, 0.025],
    [0.006, 0.025, 0.045, 0.052, 0.055, 0.052, 0.038, 0.015],
    mBelly,
    fullBoneChain,
    10
  );

  // 背部赤焰龙鬃背鳍与尾端火焰羽簇
  const dorsalUpper = fullBodyPts.map((p, idx) => [p[0], p[1] + (idx < 3 ? 0.16 : 0.19), p[2] - 0.03]);
  const dorsalLower = fullBodyPts.map((p) => [p[0], p[1] + 0.07, p[2]]);
  b.addWingMembraneQuadStrip(dorsalUpper, dorsalLower, mMane, fullBoneChain, 0.024);

  // 上下龙吻、鹿角、飘逸龙须与琥珀龙睛
  b.addLoftedTube(
    [
      [0, 1.19, 1.34],
      [0, 1.20, 1.54],
      [0, 1.18, 1.68],
    ],
    [0.12, 0.095, 0.065],
    [0.085, 0.065, 0.045],
    mAzure,
    ['head'],
    12
  );
  b.addLoftedTube(
    [
      [0, 1.11, 1.36],
      [0, 1.08, 1.52],
      [0, 1.07, 1.64],
    ],
    [0.095, 0.075, 0.05],
    [0.045, 0.035, 0.025],
    mBelly,
    ['jaw'],
    10
  );

  for (const sx of [1, -1]) {
    const side = sx > 0 ? 'L' : 'R';
    // 分叉金鹿角
    b.addLoftedTube(
      [
        [sx * 0.06, 1.24, 1.36],
        [sx * 0.14, 1.40, 1.22],
        [sx * 0.20, 1.54, 1.04],
      ],
      [0.026, 0.018, 0.005],
      [0.026, 0.018, 0.005],
      mGold,
      [`ear.${side}`],
      8
    );
    b.addLoftedTube(
      [
        [sx * 0.13, 1.38, 1.24],
        [sx * 0.11, 1.50, 1.30],
      ],
      [0.014, 0.004],
      [0.014, 0.004],
      mGold,
      [`ear.${side}`],
      6
    );
    // 飘逸龙须
    b.addLoftedTube(
      [
        [sx * 0.06, 1.18, 1.62],
        [sx * 0.18, 1.12, 1.54],
        [sx * 0.26, 1.04, 1.36],
      ],
      [0.012, 0.007, 0.002],
      [0.012, 0.007, 0.002],
      mGold,
      ['head'],
      6
    );
    b.addSphereEye([sx * 0.095, 1.22, 1.46], 0.028, mEye, 'head');
  }

  return b.finalize(false); // 青龙默认悬浮盘踞于云端高度 y ~ 0.15m 以上
}

/**
 * 2. 烬翼魔龙 (西方四足双翼巨龙 Western Dragon)
 */
export function sculptWesternDragon() {
  const b = new CreatureSculptBuilder();
  const mCrimson = b.addMaterial('CrimsonHide', [0.56, 0.11, 0.12], 0.52, 0.14);
  const mBelly = b.addMaterial('CharcoalPlate', [0.22, 0.18, 0.17], 0.45, 0.22);
  const mMembrane = b.addMaterial('EmberMembrane', [0.78, 0.24, 0.14], 0.58, 0.06);
  const mHorn = b.addMaterial('ObsidianHorn', [0.85, 0.76, 0.58], 0.35, 0.3);
  const mEye = b.addMaterial('MoltenEye', [1.0, 0.65, 0.08], 0.15, 0.2);

  // 强壮四足脊柱
  b.addBone('spine', null, [0, 0.66, -0.36]);
  b.addBone('spine.001', 'spine', [0, 0.70, -0.10]);
  b.addBone('spine.002', 'spine.001', [0, 0.76, 0.18]);
  b.addBone('spine.003', 'spine.002', [0, 0.82, 0.42]);
  b.addBone('neck.001', 'spine.003', [0, 0.98, 0.62]);
  b.addBone('neck.002', 'neck.001', [0, 1.16, 0.80]);
  b.addBone('head', 'neck.002', [0, 1.24, 0.98]);
  b.addBone('jaw', 'head', [0, 1.16, 1.02]);

  // 6 节重甲棘尾
  const tailNames = [];
  const tailPts = [[0, 0.66, -0.36]];
  for (let t = 1; t <= 6; t++) {
    const u = t / 6;
    const tz = -0.36 - u * 1.15;
    const ty = Math.max(0.10, 0.66 - u * 0.48 + Math.sin(u * Math.PI) * 0.06);
    const name = `tail.${String(t).padStart(3, '0')}`;
    b.addBone(name, t === 1 ? 'spine' : tailNames[t - 2], [0, ty, tz]);
    tailNames.push(name);
    tailPts.push([0, ty, tz]);
  }

  // 四肢着地重爪 (Y = 0)
  for (const sx of [1, -1]) {
    const side = sx > 0 ? 'L' : 'R';
    // 前肢（肘关节自然朝向后方 -Z，腕掌向前 +Z 稳踏地面）
    b.addBone(`shoulder.${side}`, 'spine.003', [sx * 0.18, 0.78, 0.40]);
    b.addBone(`upper_arm.${side}`, `shoulder.${side}`, [sx * 0.25, 0.56, 0.40]);
    b.addBone(`forearm.${side}`, `upper_arm.${side}`, [sx * 0.25, 0.29, 0.30]);
    b.addBone(`hand.${side}`, `forearm.${side}`, [sx * 0.25, 0.05, 0.44]);

    b.addLoftedTube(
      [
        [sx * 0.16, 0.78, 0.40],
        [sx * 0.25, 0.56, 0.40],
        [sx * 0.25, 0.29, 0.30],
        [sx * 0.25, 0.05, 0.44],
      ],
      [0.12, 0.095, 0.072, 0.08],
      [0.12, 0.095, 0.072, 0.06],
      mCrimson,
      [`shoulder.${side}`, `upper_arm.${side}`, `forearm.${side}`, `hand.${side}`],
      10
    );

    // 后肢
    b.addBone(`thigh.${side}`, 'spine', [sx * 0.20, 0.64, -0.34]);
    b.addBone(`shin.${side}`, `thigh.${side}`, [sx * 0.25, 0.32, -0.46]);
    b.addBone(`foot.${side}`, `shin.${side}`, [sx * 0.24, 0.05, -0.32]);

    b.addLoftedTube(
      [
        [sx * 0.17, 0.64, -0.34],
        [sx * 0.25, 0.32, -0.46],
        [sx * 0.24, 0.05, -0.32],
      ],
      [0.14, 0.092, 0.085],
      [0.14, 0.092, 0.06],
      mCrimson,
      [`thigh.${side}`, `shin.${side}`, `foot.${side}`],
      10
    );

    // 巨大三段式西方龙翼与蝠膜
    b.addBone(`wing_upper.${side}`, 'spine.002', [sx * 0.16, 0.88, 0.24]);
    b.addBone(`wing_forearm.${side}`, `wing_upper.${side}`, [sx * 0.68, 1.24, 0.14]);
    b.addBone(`wing_tip.${side}`, `wing_forearm.${side}`, [sx * 1.38, 1.36, -0.12]);

    const wingChain = [`wing_upper.${side}`, `wing_forearm.${side}`, `wing_tip.${side}`];
    const leadPts = [
      [sx * 0.14, 0.88, 0.26],
      [sx * 0.68, 1.25, 0.16],
      [sx * 1.12, 1.34, 0.02],
      [sx * 1.46, 1.36, -0.16],
    ];
    const trailPts = [
      [sx * 0.16, 0.74, -0.16],
      [sx * 0.58, 0.86, -0.36],
      [sx * 1.02, 0.94, -0.48],
      [sx * 1.38, 1.08, -0.42],
    ];
    b.addLoftedTube(leadPts, [0.055, 0.042, 0.028, 0.014], [0.055, 0.042, 0.028, 0.014], mCrimson, wingChain, 8);
    b.addWingMembraneQuadStrip(leadPts, trailPts, mMembrane, wingChain, 0.016);

    // 龙首双巨角与熔岩眼
    b.addLoftedTube(
      [
        [sx * 0.08, 1.30, 0.96],
        [sx * 0.16, 1.44, 0.78],
        [sx * 0.22, 1.56, 0.58],
      ],
      [0.038, 0.024, 0.005],
      [0.038, 0.024, 0.005],
      mHorn,
      ['head'],
      8
    );
    b.addSphereEye([sx * 0.095, 1.27, 1.08], 0.028, mEye, 'head');
  }

  // 主躯干、颈部、龙吻与棘尾
  const bodyChain = [...tailNames.slice().reverse(), 'spine', 'spine.001', 'spine.002', 'spine.003', 'neck.001', 'neck.002', 'head'];
  const bodyPts = [
    ...tailPts.slice().reverse(),
    [0, 0.70, -0.10],
    [0, 0.76, 0.18],
    [0, 0.82, 0.42],
    [0, 0.98, 0.62],
    [0, 1.16, 0.80],
    [0, 1.24, 0.98],
  ];
  b.addLoftedTube(
    bodyPts,
    [0.016, 0.05, 0.09, 0.13, 0.17, 0.22, 0.25, 0.26, 0.24, 0.16, 0.13, 0.14],
    [0.016, 0.05, 0.09, 0.13, 0.18, 0.23, 0.26, 0.27, 0.24, 0.16, 0.13, 0.13],
    mCrimson,
    bodyChain,
    14
  );

  // 胸腹碳黑护甲
  b.addLoftedTube(
    [
      [0, 0.56, -0.32],
      [0, 0.60, 0.08],
      [0, 0.68, 0.44],
      [0, 0.90, 0.68],
    ],
    [0.15, 0.19, 0.18, 0.11],
    [0.08, 0.10, 0.10, 0.07],
    mBelly,
    ['spine', 'spine.001', 'spine.003', 'neck.001'],
    10
  );

  // 上下龙颚
  b.addLoftedTube(
    [
      [0, 1.25, 0.96],
      [0, 1.23, 1.18],
      [0, 1.20, 1.32],
    ],
    [0.13, 0.095, 0.06],
    [0.09, 0.065, 0.04],
    mCrimson,
    ['head'],
    10
  );
  b.addLoftedTube(
    [
      [0, 1.16, 0.98],
      [0, 1.12, 1.16],
      [0, 1.11, 1.28],
    ],
    [0.10, 0.075, 0.045],
    [0.045, 0.035, 0.022],
    mBelly,
    ['jaw'],
    10
  );

  return b.finalize(true);
}

/**
 * 3. 丹穴赤凰 (东方九天火凤 Mythic Phoenix)
 */
export function sculptMythicPhoenix() {
  const b = new CreatureSculptBuilder();
  const mFlame = b.addMaterial('PhoenixCrimson', [0.88, 0.22, 0.12], 0.42, 0.15);
  const mGold = b.addMaterial('SolarGold', [0.98, 0.72, 0.15], 0.32, 0.48);
  const mPlume = b.addMaterial('AmberPlume', [0.96, 0.45, 0.08], 0.45, 0.2);
  const mEye = b.addMaterial('SunEye', [1.0, 0.94, 0.55], 0.1, 0.2);

  b.addBone('spine', null, [0, 0.68, -0.14]);
  b.addBone('spine.001', 'spine', [0, 0.76, 0.12]);
  b.addBone('neck.001', 'spine.001', [0, 0.94, 0.28]);
  b.addBone('neck.002', 'neck.001', [0, 1.12, 0.36]);
  b.addBone('head', 'neck.002', [0, 1.22, 0.46]);

  // 5 节华丽飘逸凤尾长翎
  const tailNames = [];
  for (let t = 1; t <= 5; t++) {
    const u = t / 5;
    const name = `tail.${String(t).padStart(3, '0')}`;
    b.addBone(name, t === 1 ? 'spine' : tailNames[t - 2], [0, 0.66 - u * 0.12, -0.18 - u * 1.05]);
    tailNames.push(name);
  }

  for (const sx of [1, -1]) {
    const side = sx > 0 ? 'L' : 'R';
    // 完整可动黄金凤爪双腿
    b.addBone(`thigh.${side}`, 'spine', [sx * 0.11, 0.60, -0.06]);
    b.addBone(`shin.${side}`, `thigh.${side}`, [sx * 0.12, 0.32, -0.12]);
    b.addBone(`foot.${side}`, `shin.${side}`, [sx * 0.12, 0.04, 0.02]);

    b.addLoftedTube(
      [
        [sx * 0.10, 0.60, -0.06],
        [sx * 0.12, 0.32, -0.12],
        [sx * 0.12, 0.04, 0.02],
        [sx * 0.12, 0.02, 0.14],
      ],
      [0.055, 0.032, 0.024, 0.014],
      [0.055, 0.032, 0.024, 0.012],
      mGold,
      [`thigh.${side}`, `shin.${side}`, `foot.${side}`],
      8
    );

    // 三段式流火宽翼
    b.addBone(`wing_upper.${side}`, 'spine.001', [sx * 0.14, 0.82, 0.12]);
    b.addBone(`wing_forearm.${side}`, `wing_upper.${side}`, [sx * 0.62, 1.02, 0.06]);
    b.addBone(`wing_tip.${side}`, `wing_forearm.${side}`, [sx * 1.28, 1.14, -0.18]);

    const wChain = [`wing_upper.${side}`, `wing_forearm.${side}`, `wing_tip.${side}`];
    const wLead = [
      [sx * 0.13, 0.82, 0.14],
      [sx * 0.62, 1.04, 0.08],
      [sx * 1.04, 1.12, -0.04],
      [sx * 1.38, 1.16, -0.22],
    ];
    const wMid = [
      [sx * 0.14, 0.74, -0.12],
      [sx * 0.58, 0.84, -0.26],
      [sx * 0.98, 0.92, -0.38],
      [sx * 1.30, 1.02, -0.44],
    ];
    const wGoldTip = [
      [sx * 0.15, 0.70, -0.22],
      [sx * 0.56, 0.76, -0.42],
      [sx * 0.94, 0.84, -0.56],
      [sx * 1.22, 0.96, -0.60],
    ];
    b.addLoftedTube(wLead, [0.045, 0.034, 0.022, 0.01], [0.045, 0.034, 0.022, 0.01], mFlame, wChain, 8);
    b.addWingMembraneQuadStrip(wLead, wMid, mPlume, wChain, 0.018);
    b.addWingMembraneQuadStrip(wMid, wGoldTip, mGold, wChain, 0.014);

    b.addSphereEye([sx * 0.062, 1.24, 0.51], 0.02, mEye, 'head');
  }

  // 凤躯、修颈、金喙与三羽凤冠
  b.addLoftedTube(
    [
      [0, 0.64, -0.24],
      [0, 0.68, -0.06],
      [0, 0.78, 0.16],
      [0, 0.96, 0.30],
      [0, 1.14, 0.38],
      [0, 1.22, 0.48],
    ],
    [0.10, 0.17, 0.18, 0.10, 0.075, 0.08],
    [0.10, 0.16, 0.19, 0.10, 0.075, 0.08],
    mFlame,
    ['spine', 'spine.001', 'neck.001', 'neck.002', 'head'],
    12
  );
  b.addLoftedTube(
    [
      [0, 1.21, 0.50],
      [0, 1.19, 0.66],
    ],
    [0.042, 0.005],
    [0.038, 0.005],
    mGold,
    ['head'],
    8
  );
  // 凤冠三翎
  for (const cx of [-0.04, 0, 0.04]) {
    b.addLoftedTube(
      [
        [cx * 0.5, 1.27, 0.44],
        [cx * 1.4, 1.42 + (cx === 0 ? 0.06 : 0), 0.24],
      ],
      [0.015, 0.004],
      [0.022, 0.006],
      mGold,
      ['head'],
      6
    );
  }
  // 三束飘带凤尾长羽
  for (const ox of [-0.14, 0, 0.14]) {
    const pts = [
      [ox * 0.3, 0.65, -0.20],
      [ox * 0.7, 0.62, -0.58],
      [ox * 1.1, 0.56, -0.98],
      [ox * 1.3, 0.52, -1.32],
    ];
    const ptsLow = pts.map((p) => [p[0] * 1.18, p[1] - 0.07, p[2] - 0.04]);
    b.addWingMembraneQuadStrip(pts, ptsLow, ox === 0 ? mGold : mPlume, tailNames, 0.012);
  }

  return b.finalize(true);
}

/**
 * 4. 紫电瑞麟 (东方瑞兽麒麟 Thunder Qilin)
 */
export function sculptThunderQilin() {
  const b = new CreatureSculptBuilder();
  const mIndigo = b.addMaterial('QilinScale', [0.24, 0.18, 0.56], 0.38, 0.28);
  const mGold = b.addMaterial('SacredGold', [0.95, 0.74, 0.22], 0.28, 0.62);
  const mMane = b.addMaterial('VioletFlame', [0.62, 0.32, 0.92], 0.45, 0.15);
  const mEye = b.addMaterial('CyanEye', [0.28, 0.95, 0.98], 0.12, 0.2);

  b.addBone('spine', null, [0, 0.74, -0.36]);
  b.addBone('spine.001', 'spine', [0, 0.76, -0.10]);
  b.addBone('spine.002', 'spine.001', [0, 0.80, 0.16]);
  b.addBone('spine.003', 'spine.002', [0, 0.86, 0.38]);
  b.addBone('neck.001', 'spine.003', [0, 1.06, 0.50]);
  b.addBone('neck.002', 'neck.001', [0, 1.26, 0.58]);
  b.addBone('head', 'neck.002', [0, 1.36, 0.72]);
  b.addBone('jaw', 'head', [0, 1.29, 0.76]);
  b.addBone('ear.L', 'head', [0.08, 1.44, 0.66]);
  b.addBone('ear.R', 'head', [-0.08, 1.44, 0.66]);

  const tailNames = [];
  const tailPts = [[0, 0.74, -0.36]];
  for (let t = 1; t <= 6; t++) {
    const u = t / 6;
    const name = `tail.${String(t).padStart(3, '0')}`;
    const pt = [0, 0.74 + Math.sin(u * Math.PI * 1.2) * 0.16, -0.36 - u * 0.68];
    b.addBone(name, t === 1 ? 'spine' : tailNames[t - 2], pt);
    tailNames.push(name);
    tailPts.push(pt);
  }

  for (const sx of [1, -1]) {
    const side = sx > 0 ? 'L' : 'R';
    b.addBone(`shoulder.${side}`, 'spine.003', [sx * 0.14, 0.80, 0.36]);
    b.addBone(`upper_arm.${side}`, `shoulder.${side}`, [sx * 0.16, 0.56, 0.36]);
    b.addBone(`forearm.${side}`, `upper_arm.${side}`, [sx * 0.16, 0.29, 0.28]);
    b.addBone(`hand.${side}`, `forearm.${side}`, [sx * 0.16, 0.04, 0.38]);

    b.addLoftedTube(
      [
        [sx * 0.13, 0.80, 0.36],
        [sx * 0.16, 0.56, 0.36],
        [sx * 0.16, 0.29, 0.28],
        [sx * 0.16, 0.03, 0.39],
      ],
      [0.095, 0.068, 0.048, 0.058],
      [0.095, 0.068, 0.048, 0.052],
      mIndigo,
      [`shoulder.${side}`, `upper_arm.${side}`, `forearm.${side}`, `hand.${side}`],
      10
    );
    // 金色偶蹄
    b.addLoftedTube(
      [
        [sx * 0.16, 0.09, 0.37],
        [sx * 0.16, 0.0, 0.41],
      ],
      [0.055, 0.062],
      [0.055, 0.062],
      mGold,
      [`hand.${side}`],
      8
    );

    b.addBone(`thigh.${side}`, 'spine', [sx * 0.15, 0.72, -0.34]);
    b.addBone(`shin.${side}`, `thigh.${side}`, [sx * 0.16, 0.36, -0.42]);
    b.addBone(`foot.${side}`, `shin.${side}`, [sx * 0.16, 0.04, -0.34]);

    b.addLoftedTube(
      [
        [sx * 0.14, 0.72, -0.34],
        [sx * 0.16, 0.36, -0.42],
        [sx * 0.16, 0.03, -0.34],
      ],
      [0.115, 0.068, 0.056],
      [0.115, 0.068, 0.052],
      mIndigo,
      [`thigh.${side}`, `shin.${side}`, `foot.${side}`],
      10
    );
    b.addLoftedTube(
      [
        [sx * 0.16, 0.09, -0.35],
        [sx * 0.16, 0.0, -0.32],
      ],
      [0.055, 0.062],
      [0.055, 0.062],
      mGold,
      [`foot.${side}`],
      8
    );

    // 麒麟瑞角与双耳
    b.addLoftedTube(
      [
        [sx * 0.05, 1.42, 0.70],
        [sx * 0.12, 1.58, 0.52],
        [sx * 0.15, 1.70, 0.38],
      ],
      [0.028, 0.018, 0.005],
      [0.028, 0.018, 0.005],
      mGold,
      [`ear.${side}`],
      8
    );
    b.addSphereEye([sx * 0.08, 1.38, 0.78], 0.024, mEye, 'head');
  }

  b.addLoftedTube(
    [
      ...tailPts.slice().reverse(),
      [0, 0.76, -0.10],
      [0, 0.80, 0.16],
      [0, 0.86, 0.38],
      [0, 1.06, 0.50],
      [0, 1.26, 0.58],
      [0, 1.36, 0.72],
      [0, 1.34, 0.94],
    ],
    [0.08, 0.05, 0.04, 0.16, 0.18, 0.21, 0.22, 0.13, 0.11, 0.12, 0.075],
    [0.08, 0.05, 0.04, 0.16, 0.19, 0.22, 0.23, 0.13, 0.11, 0.11, 0.065],
    mIndigo,
    [...tailNames.slice().reverse(), 'spine', 'spine.001', 'spine.002', 'spine.003', 'neck.001', 'neck.002', 'head'],
    12
  );

  // 颈背紫焰鬃毛
  b.addWingMembraneQuadStrip(
    [
      [0, 1.44, 0.64],
      [0, 1.34, 0.44],
      [0, 1.12, 0.34],
      [0, 0.96, 0.18],
    ],
    [
      [0, 1.32, 0.68],
      [0, 1.20, 0.52],
      [0, 0.98, 0.44],
      [0, 0.84, 0.26],
    ],
    mMane,
    ['head', 'neck.002', 'neck.001', 'spine.003'],
    0.032
  );

  return b.finalize(true);
}

/**
 * 5. 苍穹狮鹫 (西方圣域翼兽 Storm Gryphon)
 */
export function sculptStormGryphon() {
  const b = new CreatureSculptBuilder();
  const mLion = b.addMaterial('TawnyLion', [0.76, 0.52, 0.24], 0.6, 0.08);
  const mFeather = b.addMaterial('SnowPlume', [0.93, 0.91, 0.86], 0.52, 0.06);
  const mBeak = b.addMaterial('TalonGold', [0.94, 0.68, 0.14], 0.35, 0.32);
  const mEye = b.addMaterial('SkyEye', [0.98, 0.78, 0.12], 0.15, 0.2);

  b.addBone('spine', null, [0, 0.70, -0.36]);
  b.addBone('spine.001', 'spine', [0, 0.73, -0.10]);
  b.addBone('spine.002', 'spine.001', [0, 0.78, 0.16]);
  b.addBone('spine.003', 'spine.002', [0, 0.84, 0.38]);
  b.addBone('neck.001', 'spine.003', [0, 1.02, 0.50]);
  b.addBone('neck.002', 'neck.001', [0, 1.18, 0.58]);
  b.addBone('head', 'neck.002', [0, 1.28, 0.70]);
  b.addBone('ear.L', 'head', [0.08, 1.36, 0.64]);
  b.addBone('ear.R', 'head', [-0.08, 1.36, 0.64]);

  const tailNames = [];
  const tailPts = [[0, 0.70, -0.36]];
  for (let t = 1; t <= 6; t++) {
    const u = t / 6;
    const name = `tail.${String(t).padStart(3, '0')}`;
    const pt = [0, 0.70 - u * 0.26 + Math.sin(u * Math.PI) * 0.08, -0.36 - u * 0.74];
    b.addBone(name, t === 1 ? 'spine' : tailNames[t - 2], pt);
    tailNames.push(name);
    tailPts.push(pt);
  }

  for (const sx of [1, -1]) {
    const side = sx > 0 ? 'L' : 'R';
    // 前鹰爪（肘关节朝后 -Z，鹰爪向前稳抓地面）
    b.addBone(`shoulder.${side}`, 'spine.003', [sx * 0.15, 0.78, 0.38]);
    b.addBone(`upper_arm.${side}`, `shoulder.${side}`, [sx * 0.18, 0.54, 0.38]);
    b.addBone(`forearm.${side}`, `upper_arm.${side}`, [sx * 0.18, 0.27, 0.30]);
    b.addBone(`hand.${side}`, `forearm.${side}`, [sx * 0.18, 0.03, 0.42]);

    b.addLoftedTube(
      [
        [sx * 0.14, 0.78, 0.38],
        [sx * 0.18, 0.54, 0.38],
        [sx * 0.18, 0.27, 0.30],
      ],
      [0.10, 0.075, 0.048],
      [0.10, 0.075, 0.048],
      mFeather,
      [`shoulder.${side}`, `upper_arm.${side}`, `forearm.${side}`],
      10
    );
    b.addLoftedTube(
      [
        [sx * 0.18, 0.28, 0.30],
        [sx * 0.18, 0.03, 0.42],
        [sx * 0.18, 0.01, 0.52],
      ],
      [0.046, 0.042, 0.016],
      [0.046, 0.032, 0.014],
      mBeak,
      [`forearm.${side}`, `hand.${side}`],
      8
    );

    // 后狮腿
    b.addBone(`thigh.${side}`, 'spine', [sx * 0.16, 0.68, -0.34]);
    b.addBone(`shin.${side}`, `thigh.${side}`, [sx * 0.17, 0.34, -0.44]);
    b.addBone(`foot.${side}`, `shin.${side}`, [sx * 0.17, 0.04, -0.32]);

    b.addLoftedTube(
      [
        [sx * 0.15, 0.68, -0.34],
        [sx * 0.17, 0.34, -0.44],
        [sx * 0.17, 0.03, -0.30],
      ],
      [0.125, 0.075, 0.068],
      [0.125, 0.075, 0.055],
      mLion,
      [`thigh.${side}`, `shin.${side}`, `foot.${side}`],
      10
    );

    // 圣白巨翼
    b.addBone(`wing_upper.${side}`, 'spine.002', [sx * 0.16, 0.86, 0.22]);
    b.addBone(`wing_forearm.${side}`, `wing_upper.${side}`, [sx * 0.66, 1.14, 0.12]);
    b.addBone(`wing_tip.${side}`, `wing_forearm.${side}`, [sx * 1.32, 1.24, -0.14]);
    const wChain = [`wing_upper.${side}`, `wing_forearm.${side}`, `wing_tip.${side}`];
    const wLead = [
      [sx * 0.15, 0.86, 0.24],
      [sx * 0.66, 1.16, 0.14],
      [sx * 1.08, 1.22, -0.02],
      [sx * 1.40, 1.24, -0.18],
    ];
    const wTrail = [
      [sx * 0.16, 0.74, -0.14],
      [sx * 0.62, 0.84, -0.30],
      [sx * 1.02, 0.94, -0.42],
      [sx * 1.32, 1.06, -0.40],
    ];
    b.addLoftedTube(wLead, [0.05, 0.038, 0.024, 0.01], [0.05, 0.038, 0.024, 0.01], mFeather, wChain, 8);
    b.addWingMembraneQuadStrip(wLead, wTrail, mFeather, wChain, 0.022);

    // 鹰耳羽簇
    b.addLoftedTube(
      [
        [sx * 0.06, 1.33, 0.68],
        [sx * 0.13, 1.44, 0.54],
      ],
      [0.024, 0.005],
      [0.024, 0.005],
      mFeather,
      [`ear.${side}`],
      6
    );
    b.addSphereEye([sx * 0.075, 1.30, 0.76], 0.022, mEye, 'head');
  }

  // 后半狮身 + 前半白羽鹰胸
  b.addLoftedTube(
    [...tailPts.slice().reverse(), [0, 0.73, -0.10], [0, 0.78, 0.16]],
    [0.055, 0.026, 0.03, 0.16, 0.20, 0.22],
    [0.055, 0.026, 0.03, 0.16, 0.20, 0.22],
    mLion,
    [...tailNames.slice().reverse(), 'spine', 'spine.001', 'spine.002'],
    12
  );
  b.addLoftedTube(
    [
      [0, 0.78, 0.10],
      [0, 0.85, 0.38],
      [0, 1.04, 0.50],
      [0, 1.20, 0.60],
      [0, 1.28, 0.72],
    ],
    [0.22, 0.23, 0.15, 0.12, 0.11],
    [0.22, 0.24, 0.15, 0.12, 0.11],
    mFeather,
    ['spine.002', 'spine.003', 'neck.001', 'neck.002', 'head'],
    12
  );
  // 钩曲黄金鹰喙
  b.addLoftedTube(
    [
      [0, 1.27, 0.76],
      [0, 1.25, 0.90],
      [0, 1.19, 0.95],
    ],
    [0.06, 0.035, 0.006],
    [0.06, 0.04, 0.006],
    mBeak,
    ['head'],
    8
  );

  return b.finalize(true);
}

/**
 * 6. 碧鳞玄蛇 (严格遵守：后 3/4 蛇身完全贴地蜿蜒趴伏于 Y=0，仅前 1/4 颈首威严昂起！)
 */
export function sculptGroundCoiledSnake() {
  const b = new CreatureSculptBuilder();
  const mJade = b.addMaterial('JadeScale', [0.14, 0.52, 0.24], 0.42, 0.15);
  const mBelly = b.addMaterial('GoldBelly', [0.84, 0.80, 0.52], 0.5, 0.1);
  const mTongue = b.addMaterial('CrimsonTongue', [0.86, 0.14, 0.18], 0.4, 0.05);
  const mEye = b.addMaterial('ViperEye', [0.98, 0.76, 0.10], 0.12, 0.2);

  // 总共 14 节脊椎骨：前 10 节 (75% 长度) 的中心高度严格等于该处蛇腹半径 ry，实现 3/4 蛇腹 100% 贴地！最后 4 节 (25% 长度) 昂起眼镜王蛇颈兜与蛇头！
  const totalSegs = 14;
  const pts = [];
  const rxs = [];
  const rys = [];
  const boneNames = [];

  for (let i = 0; i < totalSegs; i++) {
    const u = i / (totalSegs - 1); // 0 = 尾尖, 0.75 = 前胸贴地转折点, 1.0 = 昂起蛇首
    let x, y, z, rx, ry;
    if (u <= 0.75) {
      const gu = u / 0.75; // 0..1 地面蜿蜒段
      z = -1.15 + gu * 1.65; // -1.15 -> +0.50 (占全长 3/4)
      x = Math.sin(gu * Math.PI * 2.15) * 0.34;
      ry = 0.016 + Math.sin(gu * Math.PI * 0.88) * 0.058;
      rx = ry * 1.15;
      y = ry; // 蛇腹底边 y - ry === 0.000 严密贴地！
    } else {
      const hu = (u - 0.75) / 0.25; // 0..1 前 1/4 昂首段
      z = 0.50 + hu * 0.36;
      x = Math.sin(2.15 * Math.PI) * 0.34 * (1 - hu);
      ry = 0.062 - hu * 0.012;
      // 眼镜王蛇扁平颈兜加宽
      rx = hu > 0.15 && hu < 0.85 ? 0.125 : 0.072;
      y = ry + Math.pow(hu, 1.15) * 0.46; // 仅前 1/4 优雅昂起至约 0.52m 高度！
    }

    const name =
      i === 0
        ? 'spine'
        : i < 10
        ? `spine.${String(i).padStart(3, '0')}`
        : i < 13
        ? `neck.${String(i - 9).padStart(3, '0')}`
        : 'head';

    b.addBone(name, i === 0 ? null : boneNames[i - 1], [x, y, z]);
    boneNames.push(name);
    pts.push([x, y, z]);
    rxs.push(rx);
    rys.push(ry);
  }

  const headPt = pts[pts.length - 1];
  b.addBone('jaw', 'head', [headPt[0], headPt[1] - 0.03, headPt[2] + 0.02]);

  b.addLoftedTube(pts, rxs, rys, mJade, boneNames, 14);

  // 蛇吻、下颚与分叉蛇信
  b.addLoftedTube(
    [
      [headPt[0], headPt[1] + 0.01, headPt[2] - 0.02],
      [headPt[0], headPt[1] + 0.005, headPt[2] + 0.16],
    ],
    [0.082, 0.045],
    [0.052, 0.032],
    mJade,
    ['head'],
    10
  );
  b.addLoftedTube(
    [
      [headPt[0], headPt[1] - 0.03, headPt[2]],
      [headPt[0], headPt[1] - 0.035, headPt[2] + 0.14],
    ],
    [0.065, 0.035],
    [0.025, 0.016],
    mBelly,
    ['jaw'],
    8
  );
  for (const sx of [-1, 1]) {
    b.addLoftedTube(
      [
        [headPt[0], headPt[1] - 0.02, headPt[2] + 0.13],
        [headPt[0] + sx * 0.025, headPt[1] - 0.025, headPt[2] + 0.23],
      ],
      [0.006, 0.002],
      [0.004, 0.002],
      mTongue,
      ['jaw'],
      6
    );
    b.addSphereEye([headPt[0] + sx * 0.058, headPt[1] + 0.028, headPt[2] + 0.06], 0.018, mEye, 'head');
  }

  return b.finalize(true);
}

/**
 * 7. 绯羽涉水鹤 (带完整可动双腿骨骼、修长 S 颈、珊瑚粉双翼的站立涉水火烈鸟)
 */
export function sculptStandingFlamingo() {
  const b = new CreatureSculptBuilder();
  const mCoral = b.addMaterial('CoralPink', [0.96, 0.44, 0.54], 0.48, 0.06);
  const mDeepWing = b.addMaterial('CrimsonWing', [0.88, 0.18, 0.34], 0.48, 0.08);
  const mLeg = b.addMaterial('RoseLeg', [0.92, 0.56, 0.62], 0.5, 0.06);
  const mBeakTip = b.addMaterial('ObsidianBeak', [0.14, 0.14, 0.16], 0.35, 0.15);
  const mPaleBeak = b.addMaterial('IvoryBeak', [0.96, 0.88, 0.86], 0.4, 0.1);

  b.addBone('spine', null, [0, 0.92, -0.08]);
  b.addBone('spine.001', 'spine', [0, 0.96, 0.12]);
  b.addBone('neck.001', 'spine.001', [0, 1.12, 0.24]);
  b.addBone('neck.002', 'neck.001', [0, 1.38, 0.18]);
  b.addBone('head', 'neck.002', [0, 1.56, 0.28]);
  b.addBone('tail.001', 'spine', [0, 0.90, -0.24]);
  b.addBone('tail.002', 'tail.001', [0, 0.84, -0.38]);

  for (const sx of [1, -1]) {
    const side = sx > 0 ? 'L' : 'R';
    // 完整三段式细长涉水双腿与脚掌 (站立贴地 Y=0！)
    b.addBone(`thigh.${side}`, 'spine', [sx * 0.085, 0.84, -0.02]);
    b.addBone(`shin.${side}`, `thigh.${side}`, [sx * 0.085, 0.46, -0.06]);
    b.addBone(`foot.${side}`, `shin.${side}`, [sx * 0.085, 0.03, 0.0]);

    b.addLoftedTube(
      [
        [sx * 0.085, 0.86, -0.02],
        [sx * 0.085, 0.46, -0.06],
        [sx * 0.085, 0.03, 0.0],
        [sx * 0.085, 0.015, 0.13],
      ],
      [0.034, 0.020, 0.016, 0.032],
      [0.034, 0.020, 0.016, 0.012],
      mLeg,
      [`thigh.${side}`, `shin.${side}`, `foot.${side}`],
      8
    );

    // 舒展双翼
    b.addBone(`wing_upper.${side}`, 'spine.001', [sx * 0.13, 0.98, 0.08]);
    b.addBone(`wing_forearm.${side}`, `wing_upper.${side}`, [sx * 0.34, 0.96, -0.04]);
    b.addBone(`wing_tip.${side}`, `wing_forearm.${side}`, [sx * 0.56, 0.92, -0.22]);

    const wChain = [`wing_upper.${side}`, `wing_forearm.${side}`, `wing_tip.${side}`];
    b.addWingMembraneQuadStrip(
      [
        [sx * 0.13, 1.00, 0.10],
        [sx * 0.34, 0.98, -0.02],
        [sx * 0.58, 0.94, -0.20],
      ],
      [
        [sx * 0.14, 0.88, -0.14],
        [sx * 0.32, 0.86, -0.24],
        [sx * 0.52, 0.84, -0.36],
      ],
      mDeepWing,
      wChain,
      0.024
    );

    b.addSphereEye([sx * 0.042, 1.58, 0.31], 0.014, mBeakTip, 'head');
  }

  // 优雅 S 型长颈与饱满涉禽躯干
  b.addLoftedTube(
    [
      [0, 0.84, -0.38],
      [0, 0.90, -0.22],
      [0, 0.93, -0.04],
      [0, 0.97, 0.14],
      [0, 1.12, 0.25],
      [0, 1.38, 0.18],
      [0, 1.56, 0.28],
    ],
    [0.03, 0.11, 0.16, 0.15, 0.048, 0.042, 0.055],
    [0.03, 0.10, 0.15, 0.15, 0.048, 0.042, 0.055],
    mCoral,
    ['tail.002', 'tail.001', 'spine', 'spine.001', 'neck.001', 'neck.002', 'head'],
    12
  );
  // 火烈鸟标志性下弯双色喙
  b.addLoftedTube(
    [
      [0, 1.56, 0.32],
      [0, 1.54, 0.41],
    ],
    [0.032, 0.026],
    [0.032, 0.028],
    mPaleBeak,
    ['head'],
    8
  );
  b.addLoftedTube(
    [
      [0, 1.54, 0.40],
      [0, 1.46, 0.46],
    ],
    [0.025, 0.006],
    [0.026, 0.006],
    mBeakTip,
    ['head'],
    8
  );

  return b.finalize(true);
}
