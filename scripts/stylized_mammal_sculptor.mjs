import * as THREE from 'three';
import { loadParsedFBX, bakeTemplateOntoQuadrupedRig } from './fbx_motion_library.mjs';
import { solveTwoBoneIK } from './limb_ik_solver.mjs';

/**
 * 工作室级硬朗折面低多边形（Flat-Shaded Chiseled Low-Poly）原创生物雕刻器
 * - 100% 自研几何拓扑与多材质背腹分色（零第三方模型顶点复用！）
 * - 每个三角面均精确计算独立平面法线（Flat Shading），呈现凌厉肌肉切面与高级哑光质感
 * - 直接围绕净化后的标准 Rigify 关节空间原位生长网格与蒙皮权重，确保套用标准 FBX 动作时 100.00% 零滑步、零错位！
 */
class ChiseledCreatureSculptor {
  constructor(cleanBoneDefs) {
    this.bones = cleanBoneDefs;
    this.boneMap = new Map();
    cleanBoneDefs.forEach((b, i) => this.boneMap.set(b.name, i));

    this.positions = [];
    this.normals = [];
    this.colors = [];
    this.indices = [];
    this.matIndices = [];
    this.materials = [];
    this.matMap = new Map();
    this.vertWeights = [];
  }

  addMat(name, rgb, roughness = 0.74, metallic = 0.04) {
    if (this.matMap.has(name)) return this.matMap.get(name);
    const idx = this.materials.length;
    this.materials.push({ name, color: rgb, roughness, metallic });
    this.matMap.set(name, idx);
    return idx;
  }

  bPos(name) {
    const idx = this.boneMap.get(name);
    if (idx === undefined) return new THREE.Vector3();
    return new THREE.Vector3(...this.bones[idx].worldPivot);
  }

  wSingle(name) {
    return [[this.boneMap.get(name) ?? 0, 1.0]];
  }

  wBlend(nameA, nameB, t) {
    const ia = this.boneMap.get(nameA) ?? 0;
    const ib = this.boneMap.get(nameB) ?? ia;
    if (ia === ib || t <= 0.001) return [[ia, 1.0]];
    if (t >= 0.999) return [[ib, 1.0]];
    return [
      [ia, 1 - t],
      [ib, t],
    ];
  }

  /**
   * 发射单个独立平面法线三角面（赋予硬朗低多边形折面光影！）
   */
  emitFlatTri(pA, pB, pC, wA, wB, wC, matIdx) {
    const e1 = new THREE.Vector3().subVectors(pB, pA);
    const e2 = new THREE.Vector3().subVectors(pC, pA);
    const n = new THREE.Vector3().crossVectors(e1, e2);
    if (n.lengthSq() < 1e-12) return;
    n.normalize();

    const col = this.materials[matIdx].color;
    const base = this.positions.length / 3;

    for (const [p, w] of [
      [pA, wA],
      [pB, wB],
      [pC, wC],
    ]) {
      this.positions.push(p.x, p.y, p.z);
      this.normals.push(n.x, n.y, n.z);
      this.colors.push(col[0], col[1], col[2]);
      this.vertWeights.push(w);
    }
    this.indices.push(base, base + 1, base + 2);
    this.matIndices.push(matIdx);
  }

  emitFlatQuad(p0, p1, p2, p3, w0, w1, w2, w3, matIdx) {
    this.emitFlatTri(p0, p1, p2, w0, w1, w2, matIdx);
    this.emitFlatTri(p0, p2, p3, w0, w2, w3, matIdx);
  }

  emitOutwardTri(pA, pB, pC, insideRef, wA, wB, wC, matIdx) {
    const e1 = new THREE.Vector3().subVectors(pB, pA);
    const e2 = new THREE.Vector3().subVectors(pC, pA);
    const n = new THREE.Vector3().crossVectors(e1, e2);
    if (n.lengthSq() < 1e-12) return;
    const mid = pA.clone().add(pB).add(pC).multiplyScalar(1 / 3);
    const outVec = mid.sub(insideRef);
    if (n.dot(outVec) < 0) {
      this.emitFlatTri(pA, pC, pB, wA, wC, wB, matIdx);
    } else {
      this.emitFlatTri(pA, pB, pC, wA, wB, wC, matIdx);
    }
  }

  emitOutwardQuad(p0, p1, p2, p3, insideRef, w0, w1, w2, w3, matIdx) {
    this.emitOutwardTri(p0, p1, p2, insideRef, w0, w1, w2, matIdx);
    this.emitOutwardTri(p0, p2, p3, insideRef, w0, w2, w3, matIdx);
  }

  /**
   * 八棱解剖截面放样器（支持背部主色 dorsalMat + 胸腹浅色反阴影 bellyMat + 首尾封盖）
   * 每个截面环 ring: { center: Vector3|[x,y,z], rx, ryUp, ryDown, topTaper, botTaper, weights, upHint }
   */
  addChiseledLoft(rings, dorsalMat, bellyMat = dorsalMat, capStart = true, capEnd = true) {
    const ringPts = [];
    const ringWeights = [];
    const worldUp = new THREE.Vector3(0, 1, 0);
    const altUp = new THREE.Vector3(0, 0, 1);

    for (let i = 0; i < rings.length; i++) {
      const r = rings[i];
      const c = r.center instanceof THREE.Vector3 ? r.center.clone() : new THREE.Vector3(...r.center);
      const prevC =
        i > 0
          ? rings[i - 1].center instanceof THREE.Vector3
            ? rings[i - 1].center
            : new THREE.Vector3(...rings[i - 1].center)
          : c;
      const nextC =
        i < rings.length - 1
          ? rings[i + 1].center instanceof THREE.Vector3
            ? rings[i + 1].center
            : new THREE.Vector3(...rings[i + 1].center)
          : c;

      let tang = new THREE.Vector3().subVectors(nextC, prevC);
      if (tang.lengthSq() < 1e-6) tang.set(0, 0, 1);
      tang.normalize();

      const upRef = r.upHint || (Math.abs(tang.dot(worldUp)) > 0.92 ? altUp : worldUp);
      // 右轴 side = tang × upRef（当 tang = +Z, up = +Y 时 side = -X，统一校准至 +X 右侧一致）
      const right = new THREE.Vector3().crossVectors(upRef, tang).normalize();
      const up = new THREE.Vector3().crossVectors(tang, right).normalize();

      const rx = r.rx ?? 0.1;
      const ryU = r.ryUp ?? rx;
      const ryD = r.ryDown ?? rx;
      const topT = r.topTaper ?? 0.62;
      const botT = r.botTaper ?? 0.52;

      // 逆时针（从 +tang 前方回望）8 个解剖棱点：
      // 0: 背脊顶, 1: 左上背肩, 2: 左侧肋最宽处, 3: 左下胸腹, 4: 胸腹龙骨底, 5: 右下胸腹, 6: 右侧肋, 7: 右上背肩
      const profile = [
        [0, ryU],
        [rx * topT, ryU * 0.72],
        [rx, ryU * 0.08],
        [rx * botT, -ryD * 0.74],
        [0, -ryD],
        [-rx * botT, -ryD * 0.74],
        [-rx, ryU * 0.08],
        [-rx * topT, ryU * 0.72],
      ];

      const pts = profile.map(([px, py]) =>
        c.clone().addScaledVector(right, px).addScaledVector(up, py)
      );
      ringPts.push(pts);
      ringWeights.push(r.weights);
    }

    // 侧面折面连接（严格保证法线 100% 朝向截面中心外侧！）
    for (let i = 0; i < rings.length - 1; i++) {
      const A = ringPts[i];
      const B = ringPts[i + 1];
      const wA = ringWeights[i];
      const wB = ringWeights[i + 1];
      const cA = rings[i].center instanceof THREE.Vector3 ? rings[i].center : new THREE.Vector3(...rings[i].center);
      const cB = rings[i + 1].center instanceof THREE.Vector3 ? rings[i + 1].center : new THREE.Vector3(...rings[i + 1].center);
      const midCenter = cA.clone().add(cB).multiplyScalar(0.5);

      for (let k = 0; k < 8; k++) {
        const kn = (k + 1) % 8;
        const isBelly = k === 3 || k === 4;
        const m = isBelly ? bellyMat : dorsalMat;
        this.emitOutwardQuad(A[k], B[k], B[kn], A[kn], midCenter, wA, wB, wB, wA, m);
      }
    }

    if (capStart && rings.length > 1) {
      const c0 = rings[0].center instanceof THREE.Vector3 ? rings[0].center.clone() : new THREE.Vector3(...rings[0].center);
      const cNext = rings[1].center instanceof THREE.Vector3 ? rings[1].center : new THREE.Vector3(...rings[1].center);
      const A = ringPts[0];
      const w0 = ringWeights[0];
      for (let k = 0; k < 8; k++) {
        const kn = (k + 1) % 8;
        this.emitOutwardTri(c0, A[k], A[kn], cNext, w0, w0, w0, k === 3 || k === 4 ? bellyMat : dorsalMat);
      }
    }

    if (capEnd && rings.length > 1) {
      const last = rings.length - 1;
      const c1 = rings[last].center instanceof THREE.Vector3 ? rings[last].center.clone() : new THREE.Vector3(...rings[last].center);
      const cPrev = rings[last - 1].center instanceof THREE.Vector3 ? rings[last - 1].center : new THREE.Vector3(...rings[last - 1].center);
      const B = ringPts[last];
      const w1 = ringWeights[last];
      for (let k = 0; k < 8; k++) {
        const kn = (k + 1) % 8;
        this.emitOutwardTri(c1, B[kn], B[k], cPrev, w1, w1, w1, k === 3 || k === 4 ? bellyMat : dorsalMat);
      }
    }
  }

  /**
   * 雕刻带棱角立面的尖锥/角/獠牙/鬃刺（6 棱折面锥）
   */
  addChiseledHornOrTusk(pts, radii, boneName, matIdx, sides = 6) {
    const w = this.wSingle(boneName);
    const rings = [];
    const worldUp = new THREE.Vector3(0, 1, 0);
    const altUp = new THREE.Vector3(1, 0, 0);

    for (let i = 0; i < pts.length; i++) {
      const c = new THREE.Vector3(...pts[i]);
      const p0 = i > 0 ? new THREE.Vector3(...pts[i - 1]) : c;
      const p1 = i < pts.length - 1 ? new THREE.Vector3(...pts[i + 1]) : c;
      let t = new THREE.Vector3().subVectors(p1, p0);
      if (t.lengthSq() < 1e-6) t.set(0, 1, 0);
      t.normalize();
      const upRef = Math.abs(t.dot(worldUp)) > 0.9 ? altUp : worldUp;
      const right = new THREE.Vector3().crossVectors(upRef, t).normalize();
      const up = new THREE.Vector3().crossVectors(t, right).normalize();
      const rad = radii[i];
      const rPts = [];
      for (let s = 0; s < sides; s++) {
        const a = (s / sides) * Math.PI * 2;
        rPts.push(c.clone().addScaledVector(right, Math.sin(a) * rad).addScaledVector(up, Math.cos(a) * rad));
      }
      rings.push({ c, rPts });
    }

    for (let i = 0; i < rings.length - 1; i++) {
      const midC = rings[i].c.clone().add(rings[i + 1].c).multiplyScalar(0.5);
      for (let s = 0; s < sides; s++) {
        const sn = (s + 1) % sides;
        this.emitOutwardQuad(rings[i].rPts[s], rings[i + 1].rPts[s], rings[i + 1].rPts[sn], rings[i].rPts[sn], midC, w, w, w, w, matIdx);
      }
    }
    const last = rings[rings.length - 1];
    const prevC = rings.length > 1 ? rings[rings.length - 2].c : last.c;
    for (let s = 0; s < sides; s++) {
      const sn = (s + 1) % sides;
      this.emitOutwardTri(last.c, last.rPts[sn], last.rPts[s], prevC, w, w, w, matIdx);
    }
  }

  /**
   * 雕刻棱面宝石眼（双四棱锥晶面眼）
   */
  addFacetedEye(center, radius, matIdx, boneName) {
    const w = this.wSingle(boneName);
    const c = new THREE.Vector3(...center);
    const geo = new THREE.OctahedronGeometry(radius, 1);
    const pos = geo.getAttribute('position');
    const nonIdx = geo.index ? geo.toNonIndexed() : geo;
    const gp = nonIdx.getAttribute('position');
    for (let i = 0; i < gp.count; i += 3) {
      const pA = new THREE.Vector3(gp.getX(i), gp.getY(i), gp.getZ(i)).add(c);
      const pB = new THREE.Vector3(gp.getX(i + 1), gp.getY(i + 1), gp.getZ(i + 1)).add(c);
      const pC = new THREE.Vector3(gp.getX(i + 2), gp.getY(i + 2), gp.getZ(i + 2)).add(c);
      this.emitFlatTri(pA, pB, pC, w, w, w, matIdx);
    }
  }

  /**
   * 雕刻硬朗立体外耳廓 + 浅色内耳窝（双材质立体三角耳）
   */
  addSculptedEar(basePos, sideSign, length, width, tiltOut, tiltBack, boneName, outerMat, innerMat) {
    const w = this.wSingle(boneName);
    const b = basePos instanceof THREE.Vector3 ? basePos.clone() : new THREE.Vector3(...basePos);
    const tip = b.clone().add(new THREE.Vector3(sideSign * tiltOut, length, tiltBack));
    const pOuter = b.clone().add(new THREE.Vector3(sideSign * width, length * 0.18, -width * 0.35));
    const pInner = b.clone().add(new THREE.Vector3(-sideSign * width * 0.35, length * 0.20, width * 0.35));
    const pBack = b.clone().add(new THREE.Vector3(sideSign * width * 0.35, length * 0.12, -width * 0.85));
    const pFront = b.clone().add(new THREE.Vector3(sideSign * width * 0.30, length * 0.24, width * 0.55));

    const earCenter = b
      .clone()
      .add(tip)
      .add(pOuter)
      .add(pInner)
      .add(pBack)
      .add(pFront)
      .multiplyScalar(1 / 6);
    this.emitOutwardTri(pInner, pFront, tip, earCenter, w, w, w, innerMat);
    this.emitOutwardTri(pFront, pOuter, tip, earCenter, w, w, w, innerMat);
    this.emitOutwardTri(pOuter, pBack, tip, earCenter, w, w, w, outerMat);
    this.emitOutwardTri(pBack, pInner, tip, earCenter, w, w, w, outerMat);
    this.emitOutwardQuad(pInner, pOuter, pFront, pBack, tip, w, w, w, w, outerMat);
  }

  /**
   * 雕刻背脊棱刺 / 战马飘逸鬃毛片
   */
  addDorsalCrestBlades(spinePoints, boneNames, heightArr, thickness, matIdx) {
    for (let i = 0; i < spinePoints.length - 1; i++) {
      const p0 = spinePoints[i].clone();
      const p1 = spinePoints[i + 1].clone();
      const h0 = heightArr[Math.min(i, heightArr.length - 1)];
      const h1 = heightArr[Math.min(i + 1, heightArr.length - 1)];
      const w0 = this.wSingle(boneNames[Math.min(i, boneNames.length - 1)]);
      const w1 = this.wSingle(boneNames[Math.min(i + 1, boneNames.length - 1)]);

      const t0 = p0.clone().add(new THREE.Vector3(0, h0, -h0 * 0.22));
      const t1 = p1.clone().add(new THREE.Vector3(0, h1, -h1 * 0.22));
      const l0 = p0.clone().add(new THREE.Vector3(thickness, 0, 0));
      const l1 = p1.clone().add(new THREE.Vector3(thickness, 0, 0));
      const r0 = p0.clone().add(new THREE.Vector3(-thickness, 0, 0));
      const r1 = p1.clone().add(new THREE.Vector3(-thickness, 0, 0));

      const midBase = p0.clone().add(p1).multiplyScalar(0.5);
      this.emitOutwardQuad(l1, l0, t0, t1, midBase, w1, w0, w0, w1, matIdx);
      this.emitOutwardQuad(t1, t0, r0, r1, midBase, w1, w0, w0, w1, matIdx);
    }
  }

  finalize() {
    const vCount = this.positions.length / 3;
    // 确保最低顶点严密贴合 Y = 0.000m 地面！
    let minY = Infinity;
    for (let i = 0; i < vCount; i++) {
      if (this.positions[i * 3 + 1] < minY) minY = this.positions[i * 3 + 1];
    }
    if (Number.isFinite(minY) && Math.abs(minY) > 1e-4) {
      for (let i = 0; i < vCount; i++) this.positions[i * 3 + 1] -= minY;
    }

    const skinIndices = new Uint16Array(vCount * 4);
    const skinWeights = new Float32Array(vCount * 4);
    for (let i = 0; i < vCount; i++) {
      const list = (this.vertWeights[i] || [[0, 1]]).slice(0, 4).sort((a, b) => b[1] - a[1]);
      const sum = list.reduce((a, b) => a + b[1], 0) || 1;
      list.forEach((it, k) => {
        skinIndices[i * 4 + k] = it[0];
        skinWeights[i * 4 + k] = it[1] / sum;
      });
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
      skinIndices,
      skinWeights,
    };
  }
}

/**
 * ================= 1. 全新原创【裂牙狂猪 IronBoar.glb】 =================
 * 基于购买的野猪三套商业 Bip001 动作骨架净化为 28 根标准 Rigify 骨骼，
 * 100% 原创雕刻硬派折面装甲野猪外观，并无损绑定野猪动画4（猛冲挑顶）、动画5（人立重踏）、动画6（退步硬直）+ 公牛标准步态！
 */
export function buildOriginalBoarWithFBXClips(templates, targetSpan = 1.75) {
  const fbx4 = templates.boar4Raw;
  const fbx5 = templates.boar5Raw;
  const fbx6 = templates.boar6Raw;

  const samplePose0 = (fbx) => {
    const mx = new THREE.AnimationMixer(fbx.group);
    mx.clipAction(fbx.animations[0]).play();
    mx.setTime(0);
    fbx.group.updateMatrixWorld(true);
    mx.stopAllAction();
    mx.uncacheRoot(fbx.group);
  };
  samplePose0(fbx4);

  // 精选 28 根纯净 Rigify 解剖骨骼（剔除 Root、Bip001 重复节点与 Eye/Nose/Tongue 杂骨）
  const keepSpec = [
    ['Bip001-Pelvis', 'Pelvis', null],
    ['Bip001-Spine', 'Spine', 'Pelvis'],
    ['Bip001-Spine1', 'Chest', 'Spine'],
    ['Bip001-Neck', 'Neck', 'Chest'],
    ['Bip001-Head', 'Head', 'Neck'],
    ['Bip001-Jaw', 'Jaw', 'Head'],
    ['Bone001-L-Ear', 'Ear.L', 'Head'],
    ['Bone001-R-Ear', 'Ear.R', 'Head'],
    ['Bip001-Tail', 'Tail.001', 'Pelvis'],
    ['Bip001-Tail1', 'Tail.002', 'Tail.001'],
    ['Bip001-Tail2', 'Tail.003', 'Tail.002'],
    ['Bip001-Tail3', 'Tail.004', 'Tail.003'],
    ['Bip001-L-Clavicle', 'Shoulder.L', 'Chest'],
    ['Bip001-L-UpperArm', 'UpperArm.L', 'Shoulder.L'],
    ['Bip001-L-Forearm', 'Forearm.L', 'UpperArm.L'],
    ['Bip001-L-Hand', 'Hand.L', 'Forearm.L'],
    ['Bip001-L-Finger0', 'ToeFront.L', 'Hand.L'],
    ['Bip001-R-Clavicle', 'Shoulder.R', 'Chest'],
    ['Bip001-R-UpperArm', 'UpperArm.R', 'Shoulder.R'],
    ['Bip001-R-Forearm', 'Forearm.R', 'UpperArm.R'],
    ['Bip001-R-Hand', 'Hand.R', 'Forearm.R'],
    ['Bip001-R-Finger0', 'ToeFront.R', 'Hand.R'],
    ['Bip001-L-Thigh', 'Thigh.L', 'Pelvis'],
    ['Bip001-L-Calf', 'Shin.L', 'Thigh.L'],
    ['Bip001-L-HorseLink', 'Hock.L', 'Shin.L'],
    ['Bip001-L-Foot', 'Foot.L', 'Hock.L'],
    ['Bip001-L-Toe0', 'ToeBack.L', 'Foot.L'],
    ['Bip001-R-Thigh', 'Thigh.R', 'Pelvis'],
    ['Bip001-R-Calf', 'Shin.R', 'Thigh.R'],
    ['Bip001-R-HorseLink', 'Hock.R', 'Shin.R'],
    ['Bip001-R-Foot', 'Foot.R', 'Hock.R'],
    ['Bip001-R-Toe0', 'ToeBack.R', 'Foot.R'],
  ];

  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const [srcN] of keepSpec) {
    const b = fbx4.boneByName.get(srcN);
    const p = b.getWorldPosition(new THREE.Vector3());
    if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y;
    if (p.z < minZ) minZ = p.z; if (p.z > maxZ) maxZ = p.z;
  }
  const spanRaw = Math.max(maxX - minX, maxY - minY, maxZ - minZ, 1e-3);
  const normScale = (targetSpan * 0.86) / spanRaw;
  const cx = (minX + maxX) * 0.5;
  const cz = (minZ + maxZ) * 0.5;
  const floorRawY = minY - 0.03 / normScale;

  const toNormPos = (wp) =>
    new THREE.Vector3((wp.x - cx) * normScale, (wp.y - floorRawY) * normScale, (wp.z - cz) * normScale);

  const nameToCleanIdx = new Map();
  const cleanDefs = keepSpec.map(([srcName, cleanName, parentCleanName], idx) => {
    nameToCleanIdx.set(cleanName, idx);
    const b = fbx4.boneByName.get(srcName);
    const bindPos = toNormPos(b.getWorldPosition(new THREE.Vector3()));
    const bindQuat = b.getWorldQuaternion(new THREE.Quaternion()).normalize();
    return {
      srcName,
      name: cleanName,
      parent: parentCleanName ? nameToCleanIdx.get(parentCleanName) : -1,
      bindPos,
      bindQuat,
      worldPivot: [+bindPos.x.toFixed(5), +bindPos.y.toFixed(5), +bindPos.z.toFixed(5)],
    };
  });

  // 围绕净化后的真实关节原位雕刻 100% 原创折面【裂牙狂猪】模型！
  const sc = new ChiseledCreatureSculptor(cleanDefs);
  const mHide = sc.addMat('BoarIronHide', [0.30, 0.22, 0.19], 0.76, 0.05);
  const mBelly = sc.addMat('BoarWarmBelly', [0.48, 0.37, 0.31], 0.78, 0.03);
  const mMane = sc.addMat('BoarRazorMane', [0.14, 0.10, 0.09], 0.80, 0.04);
  const mSnout = sc.addMat('BoarSnoutDisc', [0.58, 0.38, 0.36], 0.68, 0.04);
  const mTusk = sc.addMat('BoarIvoryTusk', [0.95, 0.91, 0.78], 0.36, 0.15);
  const mHoof = sc.addMat('BoarObsidianHoof', [0.15, 0.13, 0.12], 0.60, 0.10);
  const mEye = sc.addMat('BoarFuryEye', [0.98, 0.56, 0.10], 0.20, 0.20);

  const pPel = sc.bPos('Pelvis');
  const pSp = sc.bPos('Spine');
  const pCh = sc.bPos('Chest');
  const pNk = sc.bPos('Neck');
  const pHd = sc.bPos('Head');
  const pJw = sc.bPos('Jaw');

  // 1a. 魁梧高耸肩峰与厚重躯干（水平胸腹腔独立放样，杜绝颈折皱）
  sc.addChiseledLoft(
    [
      { center: pPel.clone().add(new THREE.Vector3(0, 0.02, -0.14)), rx: 0.12, ryUp: 0.13, ryDown: 0.12, weights: sc.wSingle('Pelvis') },
      { center: pPel, rx: 0.21, ryUp: 0.22, ryDown: 0.21, weights: sc.wSingle('Pelvis') },
      { center: pSp, rx: 0.26, ryUp: 0.27, ryDown: 0.26, weights: sc.wSingle('Spine') },
      { center: pCh, rx: 0.30, ryUp: 0.34, ryDown: 0.30, weights: sc.wSingle('Chest') },
      { center: pCh.clone().add(new THREE.Vector3(0, -0.02, 0.16)), rx: 0.19, ryUp: 0.21, ryDown: 0.21, weights: sc.wBlend('Chest', 'Neck', 0.45) },
    ],
    mHide,
    mBelly
  );

  // 1b. 粗壮脖颈、颅骨与楔形吻部一体化衔接
  sc.addChiseledLoft(
    [
      { center: pCh.clone().add(new THREE.Vector3(0, 0.01, 0.04)), rx: 0.25, ryUp: 0.28, ryDown: 0.24, weights: sc.wBlend('Chest', 'Neck', 0.45) },
      { center: pNk, rx: 0.23, ryUp: 0.26, ryDown: 0.22, weights: sc.wSingle('Neck') },
      { center: pHd, rx: 0.185, ryUp: 0.195, ryDown: 0.15, weights: sc.wSingle('Head') },
      { center: pHd.clone().add(new THREE.Vector3(0, -0.055, 0.19)), rx: 0.125, ryUp: 0.115, ryDown: 0.088, weights: sc.wSingle('Head') },
      { center: pHd.clone().add(new THREE.Vector3(0, -0.092, 0.35)), rx: 0.090, ryUp: 0.080, ryDown: 0.068, weights: sc.wSingle('Head') },
    ],
    mHide,
    mBelly,
    true,
    false
  );

  // 标志性豚鼻圆盘（与鼻梁末端无缝咬合）
  sc.addChiseledLoft(
    [
      { center: pHd.clone().add(new THREE.Vector3(0, -0.090, 0.335)), rx: 0.091, ryUp: 0.081, ryDown: 0.069, weights: sc.wSingle('Head') },
      { center: pHd.clone().add(new THREE.Vector3(0, -0.094, 0.395)), rx: 0.094, ryUp: 0.084, ryDown: 0.072, weights: sc.wSingle('Head') },
    ],
    mSnout,
    mSnout,
    false,
    true
  );

  // 可动凶悍下颚（紧凑内收贴合上吻下方）
  sc.addChiseledLoft(
    [
      { center: pJw.clone().add(new THREE.Vector3(0, 0.015, -0.02)), rx: 0.088, ryUp: 0.042, ryDown: 0.048, weights: sc.wSingle('Jaw') },
      { center: pJw.clone().add(new THREE.Vector3(0, -0.015, 0.165)), rx: 0.048, ryUp: 0.032, ryDown: 0.036, weights: sc.wSingle('Jaw') },
    ],
    mBelly,
    mBelly
  );

  // 左右成对上翘巨型象牙白獠牙 + 双耳 + 嵌合颧侧怒目
  for (const sx of [1, -1]) {
    const side = sx > 0 ? 'L' : 'R';
    sc.addChiseledHornOrTusk(
      [
        [pHd.x + sx * 0.075, pHd.y - 0.115, pHd.z + 0.23],
        [pHd.x + sx * 0.145, pHd.y - 0.045, pHd.z + 0.29],
        [pHd.x + sx * 0.185, pHd.y + 0.075, pHd.z + 0.26],
      ],
      [0.030, 0.020, 0.005],
      'Head',
      mTusk,
      6
    );
    sc.addChiseledHornOrTusk(
      [
        [pJw.x + sx * 0.048, pJw.y + 0.005, pJw.z + 0.13],
        [pJw.x + sx * 0.098, pJw.y + 0.068, pJw.z + 0.18],
      ],
      [0.016, 0.004],
      'Jaw',
      mTusk,
      5
    );
    sc.addSculptedEar(sc.bPos(`Ear.${side}`), sx, 0.15, 0.075, 0.09, -0.05, `Ear.${side}`, mHide, mSnout);
    sc.addFacetedEye([pHd.x + sx * 0.116, pHd.y + 0.018, pHd.z + 0.105], 0.020, mEye, 'Head');
  }

  // 背部高耸黑曜刚鬃锯齿脊
  sc.addDorsalCrestBlades(
    [
      pHd.clone().add(new THREE.Vector3(0, 0.18, 0.04)),
      pNk.clone().add(new THREE.Vector3(0, 0.25, 0)),
      pCh.clone().add(new THREE.Vector3(0, 0.32, 0)),
      pSp.clone().add(new THREE.Vector3(0, 0.25, 0)),
      pPel.clone().add(new THREE.Vector3(0, 0.20, 0)),
    ],
    ['Head', 'Neck', 'Chest', 'Spine', 'Pelvis'],
    [0.09, 0.14, 0.16, 0.11, 0.06],
    0.035,
    mMane
  );

  // 4 节野猪刚尾 + 尾端毛簇
  const t1 = sc.bPos('Tail.001'), t2 = sc.bPos('Tail.002'), t3 = sc.bPos('Tail.003'), t4 = sc.bPos('Tail.004');
  sc.addChiseledLoft(
    [
      { center: t1, rx: 0.045, weights: sc.wSingle('Tail.001') },
      { center: t2, rx: 0.030, weights: sc.wSingle('Tail.002') },
      { center: t3, rx: 0.022, weights: sc.wSingle('Tail.003') },
      { center: t4, rx: 0.042, weights: sc.wSingle('Tail.004') },
      { center: t4.clone().add(new THREE.Vector3(0, -0.07, -0.04)), rx: 0.012, weights: sc.wSingle('Tail.004') },
    ],
    mMane,
    mMane
  );

  // 粗壮四肢与黑曜偶蹄（肩部竖向嵌合胸廓，杜绝 90 度横折缝）
  for (const side of ['L', 'R']) {
    const sx = side === 'L' ? 1 : -1;
    const ua = sc.bPos(`UpperArm.${side}`);
    const fa = sc.bPos(`Forearm.${side}`);
    const hd = sc.bPos(`Hand.${side}`);
    const tf = sc.bPos(`ToeFront.${side}`);

    sc.addChiseledLoft(
      [
        { center: ua.clone().add(new THREE.Vector3(-sx * 0.025, 0.11, 0.01)), rx: 0.125, weights: sc.wBlend(`Shoulder.${side}`, `UpperArm.${side}`, 0.65) },
        { center: ua, rx: 0.125, weights: sc.wSingle(`UpperArm.${side}`) },
        { center: fa, rx: 0.085, weights: sc.wSingle(`Forearm.${side}`) },
        { center: hd, rx: 0.065, weights: sc.wSingle(`Hand.${side}`) },
      ],
      mHide,
      mHide
    );
    sc.addChiseledLoft(
      [
        { center: hd, rx: 0.066, weights: sc.wSingle(`Hand.${side}`) },
        { center: new THREE.Vector3(tf.x, 0.002, tf.z + 0.03), rx: 0.074, weights: sc.wSingle(`ToeFront.${side}`) },
      ],
      mHoof,
      mHoof
    );

    const th = sc.bPos(`Thigh.${side}`);
    const sn = sc.bPos(`Shin.${side}`);
    const hk = sc.bPos(`Hock.${side}`);
    const ft = sc.bPos(`Foot.${side}`);
    const tb = sc.bPos(`ToeBack.${side}`);

    sc.addChiseledLoft(
      [
        { center: th.clone().add(new THREE.Vector3(0, 0.04, 0)), rx: 0.155, weights: sc.wSingle(`Thigh.${side}`) },
        { center: sn, rx: 0.105, weights: sc.wSingle(`Shin.${side}`) },
        { center: hk, rx: 0.075, weights: sc.wSingle(`Hock.${side}`) },
        { center: ft, rx: 0.062, weights: sc.wSingle(`Foot.${side}`) },
      ],
      mHide,
      mHide
    );
    sc.addChiseledLoft(
      [
        { center: ft, rx: 0.064, weights: sc.wSingle(`Foot.${side}`) },
        { center: new THREE.Vector3(tb.x, 0.002, tb.z + 0.03), rx: 0.072, weights: sc.wSingle(`ToeBack.${side}`) },
      ],
      mHoof,
      mHoof
    );
  }

  const sculpted = sc.finalize();

  // 无损直出 3 套商业野猪 FBX 动作（1:1 帧率原汁原味！）
  const sampleNativeBoarFBX = (fbx, outName) => {
    const clip = fbx.animations[0];
    const mx = new THREE.AnimationMixer(fbx.group);
    mx.clipAction(clip).play();
    const nFrames = Math.max(32, Math.round(clip.duration * 36) + 1);
    const frameMats = [];
    const unit = new THREE.Vector3(1, 1, 1);

    for (let f = 0; f < nFrames; f++) {
      const u = f === nFrames - 1 ? 0 : f / (nFrames - 1);
      mx.setTime(u * clip.duration);
      fbx.group.updateMatrixWorld(true);

      const mats = cleanDefs.map((cd) => {
        const b = fbx.boneByName.get(cd.srcName);
        const wp = toNormPos(b.getWorldPosition(new THREE.Vector3()));
        const wq = b.getWorldQuaternion(new THREE.Quaternion()).normalize();
        const eqQ = wq.multiply(cd.bindQuat.clone().invert()).normalize();
        return new THREE.Matrix4().compose(wp, eqQ, unit);
      });
      frameMats.push(mats);
    }
    mx.stopAllAction();
    mx.uncacheRoot(fbx.group);
    return bakeCleanMatrixFrames(outName, clip.duration, cleanDefs, frameMats);
  };

  const boarLimbMap = {
    FL: { upper: nameToCleanIdx.get('UpperArm.L'), lower: nameToCleanIdx.get('Forearm.L'), foot: nameToCleanIdx.get('Hand.L'), toes: [nameToCleanIdx.get('ToeFront.L')] },
    FR: { upper: nameToCleanIdx.get('UpperArm.R'), lower: nameToCleanIdx.get('Forearm.R'), foot: nameToCleanIdx.get('Hand.R'), toes: [nameToCleanIdx.get('ToeFront.R')] },
    BL: { upper: nameToCleanIdx.get('Thigh.L'), lower: nameToCleanIdx.get('Hock.L'), foot: nameToCleanIdx.get('Foot.L'), toes: [nameToCleanIdx.get('ToeBack.L')] },
    BR: { upper: nameToCleanIdx.get('Thigh.R'), lower: nameToCleanIdx.get('Hock.R'), foot: nameToCleanIdx.get('Foot.R'), toes: [nameToCleanIdx.get('ToeBack.R')] },
  };

  // 构建四肢交叉跑模板（基于公牛四拍 Walk 相位对齐对角 FL+BR / FR+BL）
  const crossTrotTemplate = buildCrossTrotTemplateFromWalk(templates.bullWalk);

  const clips = [
    bakeTemplateOntoQuadrupedRig('Idle_Calm', templates.bullIdle1, cleanDefs, boarLimbMap, { durationScale: 0.85 }),
    bakeTemplateOntoQuadrupedRig('Idle_Alert', templates.bullIdle2, cleanDefs, boarLimbMap, { durationScale: 0.85 }),
    bakeTemplateOntoQuadrupedRig('Walk_Standard', templates.bullWalk, cleanDefs, boarLimbMap, { strideScale: 0.95 }),
    bakeTemplateOntoQuadrupedRig('Run_Cross', crossTrotTemplate, cleanDefs, boarLimbMap, { durationScale: 0.58, strideScale: 1.25 }),
    bakeTemplateOntoQuadrupedRig('Run_Bound', templates.bullGallop, cleanDefs, boarLimbMap, { strideScale: 1.05 }),
    // 商业野猪 FBX 原生动作 4 / 5 / 6 100% 原速直出！
    sampleNativeBoarFBX(fbx5, 'Attack_1_TwinPounce'),
    sampleNativeBoarFBX(fbx4, 'Attack_2_FierceStrike'),
    bakeTemplateOntoQuadrupedRig('Attack_3_SweepKick', templates.bullKick, cleanDefs, boarLimbMap),
    sampleNativeBoarFBX(fbx6, 'Hit_Recoil'),
    buildRigidIKLimpDeathClip('Death_1_LimpCollapse', cleanDefs, boarLimbMap),
  ];

  return {
    meshData: sculpted.meshData,
    boneDefs: cleanDefs.map((c) => ({ name: c.name, parent: c.parent, worldPivot: c.worldPivot })),
    skinIndices: sculpted.skinIndices,
    skinWeights: sculpted.skinWeights,
    clips,
  };
}

/**
 * ================= 2. 8 款原创哺乳兽自研模型雕刻 + 标准上传 FBX 动作 1:1 绑定 =================
 * 物种 archetype: 'wolf' | 'fox' | 'hound' | 'stag' | 'horse' | 'bull' | 'alpaca' | 'burro'
 */
export function buildOriginalMammalFromFBX(fbxPath, archetype, templates, targetSpan = 1.85) {
  const fbx = loadParsedFBX(fbxPath);
  const idleClip = fbx.animations.find((a) => /\|Idle$/i.test(a.name)) || fbx.animations[0];

  const mx0 = new THREE.AnimationMixer(fbx.group);
  mx0.clipAction(idleClip).play();
  mx0.setTime(0);
  fbx.group.updateMatrixWorld(true);

  const hasEarBones = fbx.boneByName.has('Ear1L');

  // 构建标准纯净 Rigify 骨骼（100% 剔除 PoleTarget、_end、Body、Ear2..4 杂骨；踝爪重挂接至小腿末端）
  const spec = [
    ['Back', 'Back', null],
    ['Torso', 'Torso', 'Back'],
    ['Torso2', 'Torso2', 'Torso'],
    ['Torso3', 'Torso3', 'Torso2'],
    ['Neck1', 'Neck1', 'Torso3'],
    ['Neck2', 'Neck2', 'Neck1'],
    ['Neck3', 'Neck3', 'Neck2'],
    ['Head', 'Head', 'Neck3'],
  ];
  if (hasEarBones) {
    spec.push(['Ear1L', 'Ear.L', 'Head'], ['Ear1R', 'Ear.R', 'Head']);
  }
  for (let t = 1; t <= 8; t++) {
    if (fbx.boneByName.has(`Tail${t}`)) {
      spec.push([`Tail${t}`, `Tail.${String(t).padStart(3, '0')}`, t === 1 ? 'Back' : `Tail.${String(t - 1).padStart(3, '0')}`]);
    }
  }
  spec.push(
    ['FrontShoulderL', 'Shoulder.L', 'Torso2'],
    ['FrontUpperLegL', 'UpperArm.L', 'Shoulder.L'],
    ['FrontLowerLegL', 'Forearm.L', 'UpperArm.L'],
    ['IKFrontLegL', 'FootFront.L', 'Forearm.L'],
    ['FFL', 'ToeFront.L', 'FootFront.L'],
    ['FrontShoulderR', 'Shoulder.R', 'Torso2'],
    ['FrontUpperLegR', 'UpperArm.R', 'Shoulder.R'],
    ['FrontLowerLegR', 'Forearm.R', 'UpperArm.R'],
    ['IKFrontLegR', 'FootFront.R', 'Forearm.R'],
    ['FFR', 'ToeFront.R', 'FootFront.R'],
    ['BackShoulderL', 'Hip.L', 'Back'],
    ['BackLegL', 'Thigh.L', 'Hip.L'],
    ['BackUpperLegL', 'Stifle.L', 'Thigh.L'],
    ['BackLowerLegL', 'Hock.L', 'Stifle.L'],
    ['IKBackLegL', 'FootBack.L', 'Hock.L'],
    ['FFBL', 'ToeBack.L', 'FootBack.L'],
    ['BackShoulderR', 'Hip.R', 'Back'],
    ['BackLegR', 'Thigh.R', 'Hip.R'],
    ['BackUpperLegR', 'Stifle.R', 'Thigh.R'],
    ['BackLowerLegR', 'Hock.R', 'Stifle.R'],
    ['IKBackLegR', 'FootBack.R', 'Hock.R'],
    ['FFBR', 'ToeBack.R', 'FootBack.R']
  );

  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const [srcN] of spec) {
    const b = fbx.boneByName.get(srcN);
    if (!b) continue;
    const p = b.getWorldPosition(new THREE.Vector3());
    if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y;
    if (p.z < minZ) minZ = p.z; if (p.z > maxZ) maxZ = p.z;
  }

  const spanRaw = Math.max(maxX - minX, maxY - minY, maxZ - minZ, 1e-3);
  const normScale = (targetSpan * 0.86) / spanRaw;
  const cx = (minX + maxX) * 0.5;
  const cz = (minZ + maxZ) * 0.5;
  const floorRawY = minY - 0.028 / normScale;

  const toNormPos = (wp) =>
    new THREE.Vector3((wp.x - cx) * normScale, (wp.y - floorRawY) * normScale, (wp.z - cz) * normScale);

  const nameToCleanIdx = new Map();
  const cleanDefs = [];
  for (const [srcName, cleanName, parentCleanName] of spec) {
    const b = fbx.boneByName.get(srcName);
    if (!b) continue;
    const idx = cleanDefs.length;
    nameToCleanIdx.set(cleanName, idx);
    const rawBindPos = toNormPos(b.getWorldPosition(new THREE.Vector3()));
    const bindQuat = b.getWorldQuaternion(new THREE.Quaternion()).normalize();

    // 大腿前膝关节 Stifle 刚体居中校准（消除大腿骨靠前问题，且蒙皮矩阵 100% 恒等！）
    const centeredPos = rawBindPos.clone();
    if (/^Stifle\.(L|R)$/i.test(cleanName)) {
      const side = cleanName.endsWith('.L') ? 'L' : 'R';
      const hipP = toNormPos(fbx.boneByName.get(`BackLeg${side}`).getWorldPosition(new THREE.Vector3()));
      const hockP = toNormPos(fbx.boneByName.get(`BackLowerLeg${side}`).getWorldPosition(new THREE.Vector3()));
      centeredPos.z = rawBindPos.z * 0.55 + ((hipP.z + hockP.z) * 0.5) * 0.45;
    }
    const pivotDelta = centeredPos.clone().sub(rawBindPos);

    cleanDefs.push({
      srcName,
      name: cleanName,
      parent: parentCleanName !== null ? (nameToCleanIdx.get(parentCleanName) ?? -1) : -1,
      rawBindPos,
      bindPos: centeredPos,
      pivotDelta,
      bindQuat,
      worldPivot: [+centeredPos.x.toFixed(5), +centeredPos.y.toFixed(5), +centeredPos.z.toFixed(5)],
    });
  }

  mx0.stopAllAction();
  mx0.uncacheRoot(fbx.group);

  // 原创雕刻该物种的专属硬派折面 3D 模型！
  const sculpted = sculptArchetypeMammalMesh(cleanDefs, archetype);

  const unit = new THREE.Vector3(1, 1, 1);
  const evalCleanMatsAt = (clip, timeSec) => {
    const mx = new THREE.AnimationMixer(fbx.group);
    mx.clipAction(clip).play();
    mx.setTime(Math.max(0, Math.min(clip.duration - 1e-4, timeSec)));
    fbx.group.updateMatrixWorld(true);

    const mats = cleanDefs.map((cd) => {
      const b = fbx.boneByName.get(cd.srcName);
      const wpRaw = toNormPos(b.getWorldPosition(new THREE.Vector3()));
      const wq = b.getWorldQuaternion(new THREE.Quaternion()).normalize();
      const eqQ = wq.multiply(cd.bindQuat.clone().invert()).normalize();
      const wpCentered = wpRaw.add(cd.pivotDelta.clone().applyQuaternion(eqQ));
      return new THREE.Matrix4().compose(wpCentered, eqQ, unit);
    });

    mx.stopAllAction();
    mx.uncacheRoot(fbx.group);
    return mats;
  };

  // 1:1 真实艺术家原速采样（零时间扭曲、零冰面滑步！）
  const sampleAuthenticFBXClip = (srcClip, outName, holdEndSec = 0) => {
    const totalDur = srcClip.duration + holdEndSec;
    const nFrames = Math.max(24, Math.round(totalDur * 36) + 1);
    const frame0 = evalCleanMatsAt(idleClip, 0);
    const frames = [];

    for (let f = 0; f < nFrames; f++) {
      if (f === nFrames - 1) {
        frames.push(frame0);
        continue;
      }
      const t = (f / (nFrames - 1)) * totalDur;
      if (holdEndSec > 0 && t > srcClip.duration) {
        const k = (t - srcClip.duration) / holdEndSec;
        const endMat = evalCleanMatsAt(srcClip, srcClip.duration - 0.01);
        const blend = k > 0.65 ? ((k - 0.65) / 0.35) : 0;
        const ease = blend * blend * (3 - 2 * blend);
        frames.push(endMat.map((m, i) => lerpMat4(m, frame0[i], ease)));
      } else {
        const u = t / srcClip.duration;
        const mRaw = evalCleanMatsAt(srcClip, t);
        if (holdEndSec === 0 && u > 0.90) {
          const b = (u - 0.90) / 0.10;
          const ease = b * b * (3 - 2 * b);
          frames.push(mRaw.map((m, i) => lerpMat4(m, frame0[i], ease)));
        } else {
          frames.push(mRaw);
        }
      }
    }
    return bakeCleanMatrixFrames(outName, totalDur, cleanDefs, frames);
  };

  // 基于平滑四拍 Walk 步态精准合成教科书级【疾跑一：四肢交叉跑】（对角同相 + 明快小跑节奏，绝无跃跑俯仰违和感！）
  const buildDiagonalTrotFromWalk = (walkClip, outName, trotDur = 0.64) => {
    const sampleN = 24;
    const walkSamples = [];
    for (let k = 0; k < sampleN; k++) {
      walkSamples.push(evalCleanMatsAt(walkClip, (k / sampleN) * walkClip.duration));
    }

    const getLimbGrp = (nm) => {
      if (/^(Shoulder|UpperArm|Forearm|FootFront|ToeFront)\.L$/i.test(nm)) return 'FL';
      if (/^(Shoulder|UpperArm|Forearm|FootFront|ToeFront)\.R$/i.test(nm)) return 'FR';
      if (/^(Hip|Thigh|Stifle|Hock|FootBack|ToeBack)\.L$/i.test(nm)) return 'BL';
      if (/^(Hip|Thigh|Stifle|Hock|FootBack|ToeBack)\.R$/i.test(nm)) return 'BR';
      return null;
    };
    const limbGrps = cleanDefs.map((c) => getLimbGrp(c.name));
    const socketIdxs = cleanDefs.map((c, idx) => {
      if (!limbGrps[idx]) return -1;
      let p = c.parent;
      while (p >= 0 && limbGrps[p]) p = cleanDefs[p].parent;
      return Math.max(0, p);
    });

    // 测量四足在 Walk 中各自最前伸的相位
    const tipNames = { FL: 'ToeFront.L', FR: 'ToeFront.R', BL: 'ToeBack.L', BR: 'ToeBack.R' };
    const peakU = {};
    for (const [grp, tName] of Object.entries(tipNames)) {
      const ti = nameToCleanIdx.get(tName);
      const si = socketIdxs[ti];
      let bestZ = -Infinity, best = 0;
      for (let k = 0; k < sampleN; k++) {
        const dz = walkSamples[k][ti].elements[14] - walkSamples[k][si].elements[14];
        if (dz > bestZ) {
          bestZ = dz;
          best = k / sampleN;
        }
      }
      peakU[grp] = best;
    }

    const idle0 = evalCleanMatsAt(idleClip, 0);
    const footIdxs = ['ToeFront.L', 'ToeFront.R', 'ToeBack.L', 'ToeBack.R'].map((n) => nameToCleanIdx.get(n));
    const restFloorY = Math.min(...footIdxs.map((fi) => idle0[fi].elements[13]));

    const steps = 32;
    const frames = [];
    const targetPeaks = { FL: 0.25, BR: 0.25, FR: 0.75, BL: 0.75 };

    for (let s = 0; s < steps; s++) {
      const u = s === steps - 1 ? 0 : s / (steps - 1);
      const p = u * Math.PI * 2;
      const mA = evalCleanMatsAt(walkClip, u * walkClip.duration);
      const mB = evalCleanMatsAt(walkClip, ((u + 0.5) % 1) * walkClip.duration);

      // 二拍轻快弹性躯干基底
      const curMats = cleanDefs.map((_, idx) => {
        if (limbGrps[idx]) return idle0[idx].clone();
        const avg = lerpMat4(mA[idx], mB[idx], 0.5);
        avg.elements[13] += Math.sin(p * 2 - 0.5) * 0.022;
        return avg;
      });

      const grpMats = {};
      for (const grp of ['FL', 'FR', 'BL', 'BR']) {
        const srcU = (u - targetPeaks[grp] + peakU[grp] + 4.0) % 1.0;
        grpMats[grp] = evalCleanMatsAt(walkClip, srcU * walkClip.duration);
      }

      cleanDefs.forEach((_, idx) => {
        const grp = limbGrps[idx];
        if (!grp) return;
        const sock = socketIdxs[idx];
        const srcM = grpMats[grp];
        const relWalk = new THREE.Matrix4().multiplyMatrices(srcM[sock].clone().invert(), srcM[idx]);
        const relIdle = new THREE.Matrix4().multiplyMatrices(idle0[sock].clone().invert(), idle0[idx]);
        // 适度放大 1.32 倍摆幅与抬腿高度，形成矫健轻快的标准对角小跑！
        const amplified = extrapolateMat4(relIdle, relWalk, 1.32);
        curMats[idx] = new THREE.Matrix4().multiplyMatrices(curMats[sock], amplified);
      });

      // 防止放大摆幅后支撑脚微穿地面
      const minFY = Math.min(...footIdxs.map((fi) => curMats[fi].elements[13]));
      if (minFY < restFloorY - 0.005) {
        const lift = restFloorY - 0.005 - minFY;
        curMats.forEach((m) => (m.elements[13] += lift));
      }
      frames.push(curMats);
    }

    return bakeCleanMatrixFrames(outName, trotDur, cleanDefs, frames);
  };

  const findClip = (re) => fbx.animations.find((a) => re.test(a.name));
  const cIdle1 = findClip(/\|Idle$/i) || fbx.animations[0];
  const cIdle2 = findClip(/\|Idle_2$/i) || findClip(/Headlow/i) || cIdle1;
  const cWalk = findClip(/\|Walk$/i) || cIdle1;
  const cGallop = findClip(/\|Gallop$/i) || cWalk;
  const cJump = findClip(/\|Gallop_Jump$/i);
  const cAtk = findClip(/\|Attack$/i);
  const cHeadbutt = findClip(/\|Attack_Headbutt$/i);
  const cKick = findClip(/\|Attack_Kick$/i);
  const cHit = findClip(/\|Idle_HitReact_Left$/i) || findClip(/HitReact/i);
  const cDeath = findClip(/\|Death$/i);

  const limbMap = {
    FL: { upper: nameToCleanIdx.get('UpperArm.L'), lower: nameToCleanIdx.get('Forearm.L'), foot: nameToCleanIdx.get('FootFront.L'), toes: [nameToCleanIdx.get('ToeFront.L')] },
    FR: { upper: nameToCleanIdx.get('UpperArm.R'), lower: nameToCleanIdx.get('Forearm.R'), foot: nameToCleanIdx.get('FootFront.R'), toes: [nameToCleanIdx.get('ToeFront.R')] },
    BL: { upper: nameToCleanIdx.get('Thigh.L'), lower: nameToCleanIdx.get('Hock.L'), foot: nameToCleanIdx.get('FootBack.L'), toes: [nameToCleanIdx.get('ToeBack.L')] },
    BR: { upper: nameToCleanIdx.get('Thigh.R'), lower: nameToCleanIdx.get('Hock.R'), foot: nameToCleanIdx.get('FootBack.R'), toes: [nameToCleanIdx.get('ToeBack.R')] },
  };

  const clips = [
    sampleAuthenticFBXClip(cIdle1, 'Idle_Calm'),
    sampleAuthenticFBXClip(cIdle2, 'Idle_Alert'),
    sampleAuthenticFBXClip(cWalk, 'Walk_Standard'),
    buildDiagonalTrotFromWalk(cWalk, 'Run_Cross', 0.64),
    sampleAuthenticFBXClip(cGallop, 'Run_Bound'),
  ];

  // 三套标准高质感实战攻击（融合原包真实艺术家关键帧 + 野猪商业动作库迈步猛冲与人立双蹄重踏！）
  const isTallLongNeck = ['stag', 'horse', 'alpaca'].includes(archetype);
  if (cHeadbutt && cKick) {
    // 有蹄兽（皇鹿 / 烈驹 / 重犇 / 绒驼 / 驮兽）
    clips.push(
      bakeTemplateOntoQuadrupedRig('Attack_1_TwinPounce', templates.rearStomp, cleanDefs, limbMap, {
        strideScale: 0.88,
        poseScale: isTallLongNeck ? 0.64 : 0.78,
      })
    );
    if (archetype === 'bull') {
      clips.push(bakeTemplateOntoQuadrupedRig('Attack_2_FierceStrike', templates.chargeGore, cleanDefs, limbMap, { strideScale: 0.92 }));
    } else {
      clips.push(sampleAuthenticFBXClip(cHeadbutt, 'Attack_2_FierceStrike'));
    }
    clips.push(sampleAuthenticFBXClip(cKick, 'Attack_3_SweepKick'));
  } else {
    // 犬科掠食兽（苍狼 / 灵狐 / 猎犬）
    clips.push(bakeTemplateOntoQuadrupedRig('Attack_1_TwinPounce', templates.rearStomp, cleanDefs, limbMap, { strideScale: 0.90, poseScale: 0.82 }));
    clips.push(sampleAuthenticFBXClip(cAtk || cJump || cGallop, 'Attack_2_FierceStrike'));
    clips.push(bakeTemplateOntoQuadrupedRig('Attack_3_TailSweep', templates.chargeGore, cleanDefs, limbMap, { strideScale: 0.92 }));
  }

  if (cHit) {
    clips.push(sampleAuthenticFBXClip(cHit, 'Hit_Recoil'));
  } else {
    clips.push(bakeTemplateOntoQuadrupedRig('Hit_Recoil', templates.hitStagger, cleanDefs, limbMap));
  }

  clips.push(buildRigidIKLimpDeathClip('Death_1_LimpCollapse', cleanDefs, limbMap));
  if (cDeath) {
    clips.push(sampleAuthenticFBXClip(cDeath, 'Death_2_SideFall', 0.85));
  }

  return {
    meshData: sculpted.meshData,
    boneDefs: cleanDefs.map((c) => ({ name: c.name, parent: c.parent, worldPivot: c.worldPivot })),
    skinIndices: sculpted.skinIndices,
    skinWeights: sculpted.skinWeights,
    clips,
  };
}

/**
 * 针对 8 种哺乳兽不同物种解剖特征雕刻高辨识度原创折面 3D 外观
 */
function sculptArchetypeMammalMesh(cleanDefs, archetype) {
  const sc = new ChiseledCreatureSculptor(cleanDefs);

  const PALETTES = {
    wolf: {
      coat: [0.34, 0.39, 0.46],
      belly: [0.82, 0.86, 0.90],
      accent: [0.18, 0.22, 0.28],
      paw: [0.22, 0.25, 0.30],
      eye: [0.98, 0.78, 0.16],
      horn: [0.94, 0.92, 0.86],
      bodyBulk: 1.0,
      snoutLen: 0.26,
      snoutW: 0.068,
      earLen: 0.16,
      tailRad: [0.065, 0.088, 0.075, 0.032],
    },
    fox: {
      coat: [0.88, 0.34, 0.12],
      belly: [0.96, 0.93, 0.88],
      accent: [0.16, 0.13, 0.12],
      paw: [0.15, 0.12, 0.12],
      eye: [0.96, 0.68, 0.12],
      horn: [0.97, 0.96, 0.94],
      bodyBulk: 0.86,
      snoutLen: 0.27,
      snoutW: 0.048,
      earLen: 0.20,
      tailRad: [0.065, 0.125, 0.115, 0.042],
    },
    hound: {
      coat: [0.18, 0.26, 0.38],
      belly: [0.93, 0.95, 0.97],
      accent: [0.11, 0.15, 0.22],
      paw: [0.88, 0.90, 0.93],
      eye: [0.28, 0.82, 0.98],
      horn: [0.92, 0.92, 0.92],
      bodyBulk: 0.98,
      snoutLen: 0.24,
      snoutW: 0.066,
      earLen: 0.15,
      tailRad: [0.062, 0.078, 0.065, 0.030],
    },
    stag: {
      coat: [0.58, 0.34, 0.16],
      belly: [0.90, 0.82, 0.68],
      accent: [0.34, 0.19, 0.09],
      paw: [0.16, 0.13, 0.11],
      eye: [0.14, 0.11, 0.09],
      horn: [0.93, 0.82, 0.56],
      bodyBulk: 0.96,
      snoutLen: 0.26,
      snoutW: 0.056,
      earLen: 0.16,
      tailRad: [0.052, 0.045, 0.020],
    },
    horse: {
      coat: [0.56, 0.26, 0.13],
      belly: [0.68, 0.38, 0.22],
      accent: [0.14, 0.10, 0.09],
      paw: [0.15, 0.13, 0.12],
      eye: [0.14, 0.10, 0.08],
      horn: [0.96, 0.95, 0.92],
      bodyBulk: 1.08,
      snoutLen: 0.30,
      snoutW: 0.068,
      earLen: 0.13,
      tailRad: [0.060, 0.085, 0.092, 0.045],
    },
    bull: {
      coat: [0.44, 0.13, 0.11],
      belly: [0.32, 0.10, 0.09],
      accent: [0.16, 0.08, 0.08],
      paw: [0.14, 0.12, 0.11],
      eye: [0.98, 0.62, 0.12],
      horn: [0.92, 0.87, 0.72],
      bodyBulk: 1.28,
      snoutLen: 0.24,
      snoutW: 0.095,
      earLen: 0.13,
      tailRad: [0.048, 0.036, 0.058, 0.018],
    },
    alpaca: {
      coat: [0.88, 0.72, 0.42],
      belly: [0.96, 0.91, 0.78],
      accent: [0.62, 0.45, 0.24],
      paw: [0.24, 0.18, 0.14],
      eye: [0.12, 0.10, 0.09],
      horn: [0.96, 0.91, 0.78],
      bodyBulk: 1.18,
      snoutLen: 0.19,
      snoutW: 0.058,
      earLen: 0.16,
      tailRad: [0.085, 0.095, 0.045],
    },
    burro: {
      coat: [0.46, 0.44, 0.42],
      belly: [0.88, 0.86, 0.82],
      accent: [0.20, 0.18, 0.17],
      paw: [0.16, 0.14, 0.13],
      eye: [0.14, 0.11, 0.10],
      horn: [0.92, 0.90, 0.86],
      bodyBulk: 1.02,
      snoutLen: 0.27,
      snoutW: 0.068,
      earLen: 0.28,
      tailRad: [0.045, 0.036, 0.055, 0.020],
    },
  };

  const pal = PALETTES[archetype] || PALETTES.wolf;
  const mCoat = sc.addMat(`${archetype}_Coat`, pal.coat, 0.74, 0.04);
  const mBelly = sc.addMat(`${archetype}_Belly`, pal.belly, 0.76, 0.03);
  const mAccent = sc.addMat(`${archetype}_Accent`, pal.accent, 0.76, 0.05);
  const mPaw = sc.addMat(`${archetype}_HoofPaw`, pal.paw, 0.62, 0.08);
  const mEye = sc.addMat(`${archetype}_Eye`, pal.eye, 0.18, 0.20);
  const mHorn = sc.addMat(`${archetype}_HornIvory`, pal.horn, 0.36, 0.22);

  const pBack = sc.bPos('Back');
  const pT1 = sc.bPos('Torso');
  const pT2 = sc.bPos('Torso2');
  const pT3 = sc.bPos('Torso3');
  const pN1 = sc.bPos('Neck1');
  const pN2 = sc.bPos('Neck2');
  const pN3 = sc.bPos('Neck3');
  const pHd = sc.bPos('Head');

  const bulk = pal.bodyBulk;
  const humpBoost = archetype === 'bull' ? 0.09 : 0;
  const woolWave = archetype === 'alpaca' ? 0.025 : 0;

  // 1a. 水平躯干胸腹腔独立折面放样（前胸圆润收口，杜绝与竖直长颈发生 90 度切向跳变）
  sc.addChiseledLoft(
    [
      { center: pBack.clone().add(new THREE.Vector3(0, -0.02, -0.12)), rx: 0.11 * bulk, ryUp: 0.12 * bulk, ryDown: 0.11 * bulk, weights: sc.wSingle('Back') },
      { center: pBack, rx: 0.18 * bulk, ryUp: 0.19 * bulk, ryDown: 0.19 * bulk, weights: sc.wSingle('Back') },
      { center: pT1, rx: (0.20 + woolWave) * bulk, ryUp: 0.20 * bulk, ryDown: 0.21 * bulk, weights: sc.wSingle('Torso') },
      { center: pT2, rx: 0.22 * bulk, ryUp: (0.23 + humpBoost * 0.6) * bulk, ryDown: 0.26 * bulk, weights: sc.wSingle('Torso2') },
      { center: pT3, rx: (0.225 + woolWave) * bulk, ryUp: (0.235 + humpBoost) * bulk, ryDown: (0.265 + humpBoost * 0.4) * bulk, weights: sc.wSingle('Torso3') },
      { center: pT3.clone().add(new THREE.Vector3(0, -0.03 * bulk, 0.135 * bulk)), rx: 0.135 * bulk, ryUp: 0.14 * bulk, ryDown: 0.155 * bulk, weights: sc.wSingle('Torso3') },
    ],
    mCoat,
    mBelly
  );

  // 1b. 修长/雄浑颈柱独立放样（采用恒定后上方参考轴 neckUpHint，彻底消除羊驼/烈驹竖直颈部奇点翻转与断阶！）
  const neckUpHint = new THREE.Vector3(0, 0.52, -0.854).normalize();
  const nScale = archetype === 'alpaca' ? 1.06 : 1.0;
  sc.addChiseledLoft(
    [
      { center: pT3.clone().add(new THREE.Vector3(0, 0.005 * bulk, 0.015 * bulk)), rx: 0.175 * bulk, ryUp: 0.18 * bulk, ryDown: 0.18 * bulk, weights: sc.wBlend('Torso3', 'Neck1', 0.45), upHint: neckUpHint },
      { center: pN1, rx: 0.156 * bulk * nScale, ryUp: 0.165 * bulk * nScale, ryDown: 0.16 * bulk * nScale, weights: sc.wSingle('Neck1'), upHint: neckUpHint },
      { center: pN2, rx: 0.138 * bulk * nScale, ryUp: 0.148 * bulk * nScale, ryDown: 0.14 * bulk * nScale, weights: sc.wSingle('Neck2'), upHint: neckUpHint },
      { center: pN3, rx: 0.122 * bulk * nScale, ryUp: 0.128 * bulk * nScale, ryDown: 0.12 * bulk * nScale, weights: sc.wSingle('Neck3'), upHint: neckUpHint },
      { center: pHd.clone().add(new THREE.Vector3(0, -0.012, -0.005)), rx: 0.104, ryUp: 0.104, ryDown: 0.096, weights: sc.wBlend('Neck3', 'Head', 0.78), upHint: neckUpHint },
    ],
    mCoat,
    mBelly
  );

  // 1c. 颅骨脑匣与楔形吻部水平独立放样（后脑圆润包裹颈顶，吻部利落收窄）
  sc.addChiseledLoft(
    [
      { center: pHd.clone().add(new THREE.Vector3(0, 0.010, -0.072)), rx: 0.096, ryUp: 0.098, ryDown: 0.084, weights: sc.wSingle('Head') },
      { center: pHd.clone().add(new THREE.Vector3(0, 0.006, 0.018)), rx: 0.128, ryUp: 0.118, ryDown: 0.104, weights: sc.wSingle('Head') },
      { center: pHd.clone().add(new THREE.Vector3(0, -0.022, pal.snoutLen * 0.36)), rx: pal.snoutW * 1.36, ryUp: pal.snoutW * 1.06, ryDown: pal.snoutW * 0.94, weights: sc.wSingle('Head') },
      { center: pHd.clone().add(new THREE.Vector3(0, -0.044, pal.snoutLen * 0.78)), rx: pal.snoutW * 1.00, ryUp: pal.snoutW * 0.80, ryDown: pal.snoutW * 0.72, weights: sc.wSingle('Head') },
      { center: pHd.clone().add(new THREE.Vector3(0, -0.052, pal.snoutLen)), rx: pal.snoutW * 0.76, ryUp: pal.snoutW * 0.64, ryDown: pal.snoutW * 0.58, weights: sc.wSingle('Head') },
    ],
    mCoat,
    mBelly,
    true,
    false
  );

  // 鼻端深色鼻镜无缝封口
  sc.addChiseledLoft(
    [
      { center: pHd.clone().add(new THREE.Vector3(0, -0.052, pal.snoutLen * 0.96)), rx: pal.snoutW * 0.75, ryUp: pal.snoutW * 0.63, ryDown: pal.snoutW * 0.57, weights: sc.wSingle('Head') },
      { center: pHd.clone().add(new THREE.Vector3(0, -0.054, pal.snoutLen * 1.07)), rx: pal.snoutW * 0.46, ryUp: pal.snoutW * 0.42, ryDown: pal.snoutW * 0.38, weights: sc.wSingle('Head') },
    ],
    archetype === 'burro' ? mBelly : mAccent,
    mBelly,
    false,
    true
  );

  if (archetype === 'horse') {
    // 战马额心贴面菱形白星（严密贴合鼻梁斜面，不凸起成球）+ 飘逸黑色颈鬃片
    const wHead = sc.wSingle('Head');
    const starTop = pHd.clone().add(new THREE.Vector3(0, 0.112, 0.045));
    const starBot = pHd.clone().add(new THREE.Vector3(0, 0.045, 0.145));
    const starL = pHd.clone().add(new THREE.Vector3(0.028, 0.078, 0.095));
    const starR = pHd.clone().add(new THREE.Vector3(-0.028, 0.078, 0.095));
    sc.emitOutwardQuad(starTop, starL, starBot, starR, pHd, wHead, wHead, wHead, wHead, mHorn);
    sc.addDorsalCrestBlades(
      [
        pHd.clone().add(new THREE.Vector3(0, 0.12, 0.02)),
        pN3.clone().add(new THREE.Vector3(0, 0.12, -0.02)),
        pN2.clone().add(new THREE.Vector3(0, 0.14, -0.03)),
        pN1.clone().add(new THREE.Vector3(0, 0.16, -0.02)),
        pT3.clone().add(new THREE.Vector3(0, 0.22, 0)),
      ],
      ['Head', 'Neck3', 'Neck2', 'Neck1', 'Torso3'],
      [0.08, 0.13, 0.15, 0.14, 0.08],
      0.026,
      mAccent
    );
  } else if (archetype === 'burro') {
    // 山地驮兽黑色直立短鬃
    sc.addDorsalCrestBlades(
      [
        pHd.clone().add(new THREE.Vector3(0, 0.11, 0)),
        pN3.clone().add(new THREE.Vector3(0, 0.11, 0)),
        pN2.clone().add(new THREE.Vector3(0, 0.12, 0)),
        pN1.clone().add(new THREE.Vector3(0, 0.14, 0)),
      ],
      ['Head', 'Neck3', 'Neck2', 'Neck1'],
      [0.06, 0.09, 0.09, 0.07],
      0.022,
      mAccent
    );
  } else if (archetype === 'wolf') {
    // 冰原苍狼颈肩厚实银白狼鬃领
    sc.addChiseledLoft(
      [
        { center: pT3.clone().add(new THREE.Vector3(0, -0.02, 0.02)), rx: 0.25, ryUp: 0.24, ryDown: 0.28, weights: sc.wSingle('Torso3') },
        { center: pN1.clone().add(new THREE.Vector3(0, -0.02, 0.03)), rx: 0.21, ryUp: 0.20, ryDown: 0.24, weights: sc.wSingle('Neck1') },
      ],
      mCoat,
      mBelly,
      false,
      false
    );
  } else if (archetype === 'alpaca') {
    // 羊驼蓬松额顶绒毛帽
    sc.addChiseledLoft(
      [
        { center: pHd.clone().add(new THREE.Vector3(0, 0.09, -0.05)), rx: 0.13, ryUp: 0.09, ryDown: 0.05, weights: sc.wSingle('Head') },
        { center: pHd.clone().add(new THREE.Vector3(0, 0.10, 0.09)), rx: 0.11, ryUp: 0.08, ryDown: 0.04, weights: sc.wSingle('Head') },
      ],
      mBelly,
      mBelly
    );
  }

  // 双眼（半嵌于太阳穴颧侧斜面，绝不外凸）、双耳与专属皇鹿十叉金角 / 重犇弯刀牛角
  for (const sx of [1, -1]) {
    const side = sx > 0 ? 'L' : 'R';
    sc.addFacetedEye([pHd.x + sx * 0.096, pHd.y + 0.015, pHd.z + 0.042], 0.017, mEye, 'Head');

    const earBone = cleanDefs.some((b) => b.name === `Ear.${side}`) ? `Ear.${side}` : 'Head';
    const earBase = earBone.startsWith('Ear')
      ? sc.bPos(earBone)
      : pHd.clone().add(new THREE.Vector3(sx * 0.085, 0.09, -0.02));
    const earTiltOut = archetype === 'stag' || archetype === 'bull' ? 0.14 : archetype === 'burro' ? 0.08 : 0.05;
    sc.addSculptedEar(
      earBase,
      sx,
      pal.earLen,
      0.062,
      earTiltOut,
      -0.03,
      earBone,
      archetype === 'fox' ? mAccent : mCoat,
      mBelly
    );

    if (archetype === 'stag') {
      // 皇鹿十叉分枝黄金皇冠巨角
      sc.addChiseledHornOrTusk(
        [
          [pHd.x + sx * 0.055, pHd.y + 0.11, pHd.z - 0.01],
          [pHd.x + sx * 0.18, pHd.y + 0.30, pHd.z - 0.08],
          [pHd.x + sx * 0.28, pHd.y + 0.50, pHd.z - 0.04],
          [pHd.x + sx * 0.24, pHd.y + 0.68, pHd.z + 0.06],
        ],
        [0.032, 0.024, 0.018, 0.005],
        'Head',
        mHorn,
        6
      );
      // 眉枝 + 中枝 + 冠叉
      sc.addChiseledHornOrTusk(
        [
          [pHd.x + sx * 0.14, pHd.y + 0.24, pHd.z - 0.05],
          [pHd.x + sx * 0.15, pHd.y + 0.33, pHd.z + 0.12],
        ],
        [0.018, 0.004],
        'Head',
        mHorn,
        5
      );
      sc.addChiseledHornOrTusk(
        [
          [pHd.x + sx * 0.25, pHd.y + 0.44, pHd.z - 0.06],
          [pHd.x + sx * 0.32, pHd.y + 0.58, pHd.z + 0.10],
        ],
        [0.016, 0.004],
        'Head',
        mHorn,
        5
      );
      sc.addChiseledHornOrTusk(
        [
          [pHd.x + sx * 0.26, pHd.y + 0.56, pHd.z - 0.02],
          [pHd.x + sx * 0.18, pHd.y + 0.69, pHd.z - 0.10],
        ],
        [0.015, 0.004],
        'Head',
        mHorn,
        5
      );
    } else if (archetype === 'bull') {
      // 裂地重犇横展前弯巨角 + 霸气鼻环
      sc.addChiseledHornOrTusk(
        [
          [pHd.x + sx * 0.09, pHd.y + 0.09, pHd.z + 0.01],
          [pHd.x + sx * 0.28, pHd.y + 0.14, pHd.z + 0.06],
          [pHd.x + sx * 0.36, pHd.y + 0.26, pHd.z + 0.20],
          [pHd.x + sx * 0.30, pHd.y + 0.36, pHd.z + 0.30],
        ],
        [0.048, 0.036, 0.022, 0.005],
        'Head',
        mHorn,
        6
      );
    }
  }

  if (archetype === 'bull') {
    // 金色牛鼻环
    sc.addChiseledHornOrTusk(
      [
        [-0.045, pHd.y - 0.08, pHd.z + pal.snoutLen * 1.05],
        [0, pHd.y - 0.125, pHd.z + pal.snoutLen * 1.08],
        [0.045, pHd.y - 0.08, pHd.z + pal.snoutLen * 1.05],
      ],
      [0.012, 0.014, 0.012],
      'Head',
      sc.addMat('BullGoldRing', [0.95, 0.74, 0.18], 0.28, 0.68),
      6
    );
  }

  // 2. 尾部多段折面放样（灵狐雪白尾尖、战马垂地长尾、苍狼蓬松狼尾、重犇尾穗）
  const tailBones = cleanDefs.filter((b) => b.name.startsWith('Tail.'));
  if (tailBones.length >= 2) {
    const tRings = tailBones.map((tb, idx) => {
      const u = idx / (tailBones.length - 1);
      const rSample = pal.tailRad[Math.min(pal.tailRad.length - 1, Math.floor(u * pal.tailRad.length))];
      const pos = sc.bPos(tb.name);
      if (archetype === 'hound') {
        pos.y += Math.sin(u * Math.PI * 0.85) * 0.12;
      }
      return {
        center: pos,
        rx: rSample,
        ryUp: rSample * 1.08,
        ryDown: rSample * 1.08,
        weights: sc.wSingle(tb.name),
      };
    });
    const lastTB = tailBones[tailBones.length - 1].name;
    const tipPos = tRings[tRings.length - 1].center.clone().add(new THREE.Vector3(0, -0.05, -0.09));
    tRings.push({ center: tipPos, rx: 0.012, weights: sc.wSingle(lastTB) });

    if (archetype === 'fox' && tRings.length >= 4) {
      const split = Math.floor(tRings.length * 0.65);
      sc.addChiseledLoft(tRings.slice(0, split + 1), mCoat, mCoat, true, false);
      sc.addChiseledLoft(tRings.slice(split), mHorn, mHorn, false, true);
    } else if (archetype === 'horse') {
      sc.addChiseledLoft(tRings, mAccent, mAccent, true, true);
    } else {
      sc.addChiseledLoft(tRings, mCoat, mBelly, true, true);
    }
  }

  // 3. 四肢解剖肌肉折面放样与蹄/爪细节
  const isUngulate = ['stag', 'horse', 'bull', 'alpaca', 'burro'].includes(archetype);
  const legScale = isUngulate ? (archetype === 'bull' ? 1.15 : 0.88) : 0.96;
  const lowerMat = archetype === 'fox' || archetype === 'horse' ? mAccent : mCoat;

  for (const side of ['L', 'R']) {
    const sx = side === 'L' ? 1 : -1;
    const ua = sc.bPos(`UpperArm.${side}`);
    const fa = sc.bPos(`Forearm.${side}`);
    const ff = sc.bPos(`FootFront.${side}`);
    const tf = sc.bPos(`ToeFront.${side}`);

    sc.addChiseledLoft(
      [
        { center: ua.clone().add(new THREE.Vector3(-sx * 0.025, 0.105 * bulk, 0.01)), rx: 0.096 * legScale, weights: sc.wBlend(`Shoulder.${side}`, `UpperArm.${side}`, 0.65) },
        { center: ua, rx: 0.092 * legScale, weights: sc.wSingle(`UpperArm.${side}`) },
        { center: fa, rx: 0.062 * legScale, weights: sc.wSingle(`Forearm.${side}`) },
      ],
      mCoat,
      mCoat
    );
    sc.addChiseledLoft(
      [
        { center: fa, rx: 0.060 * legScale, weights: sc.wSingle(`Forearm.${side}`) },
        { center: ff, rx: 0.046 * legScale, weights: sc.wSingle(`FootFront.${side}`) },
      ],
      lowerMat,
      lowerMat
    );
    sc.addChiseledLoft(
      [
        { center: ff, rx: 0.048 * legScale, weights: sc.wSingle(`FootFront.${side}`) },
        { center: new THREE.Vector3(tf.x, 0.002, tf.z + (isUngulate ? 0.025 : 0.045)), rx: 0.056 * legScale, weights: sc.wSingle(`ToeFront.${side}`) },
      ],
      mPaw,
      mPaw
    );

    const th = sc.bPos(`Thigh.${side}`);
    const st = sc.bPos(`Stifle.${side}`);
    const hk = sc.bPos(`Hock.${side}`);
    const fb = sc.bPos(`FootBack.${side}`);
    const tb = sc.bPos(`ToeBack.${side}`);

    sc.addChiseledLoft(
      [
        { center: th.clone().add(new THREE.Vector3(-sx * 0.035, 0.10 * bulk, -0.015)), rx: 0.120 * bulk, weights: sc.wBlend(`Hip.${side}`, `Thigh.${side}`, 0.65) },
        { center: th, rx: 0.125 * bulk, weights: sc.wSingle(`Thigh.${side}`) },
        { center: st, rx: 0.092 * legScale, weights: sc.wSingle(`Stifle.${side}`) },
        { center: hk, rx: 0.058 * legScale, weights: sc.wSingle(`Hock.${side}`) },
      ],
      mCoat,
      mCoat
    );
    sc.addChiseledLoft(
      [
        { center: hk, rx: 0.056 * legScale, weights: sc.wSingle(`Hock.${side}`) },
        { center: fb, rx: 0.045 * legScale, weights: sc.wSingle(`FootBack.${side}`) },
      ],
      lowerMat,
      lowerMat
    );
    sc.addChiseledLoft(
      [
        { center: fb, rx: 0.048 * legScale, weights: sc.wSingle(`FootBack.${side}`) },
        { center: new THREE.Vector3(tb.x, 0.002, tb.z + (isUngulate ? 0.025 : 0.045)), rx: 0.056 * legScale, weights: sc.wSingle(`ToeBack.${side}`) },
      ],
      mPaw,
      mPaw
    );
  }

  return sc.finalize();
}

/**
 * 从四拍 Walk 模板重构对角交叉跑模板（左前+右后同相，右前+左后反相）
 */
export function buildCrossTrotTemplateFromWalk(walkTemplate) {
  const n = walkTemplate.samples.length;
  const findPeakIdx = (key) => {
    let bestZ = -Infinity, bi = 0;
    for (let i = 0; i < n - 1; i++) {
      if (walkTemplate.samples[i][key][2] > bestZ) {
        bestZ = walkTemplate.samples[i][key][2];
        bi = i;
      }
    }
    return bi / (n - 1);
  };
  const pFL = findPeakIdx('flNormDp');
  const pFR = findPeakIdx('frNormDp');
  const pBL = findPeakIdx('blNormDp');
  const pBR = findPeakIdx('brNormDp');

  const sampleAt = (u) => {
    const f = (((u % 1) + 1) % 1) * (n - 1);
    const i0 = Math.min(n - 2, Math.floor(f));
    return walkTemplate.samples[i0];
  };

  const outSamples = [];
  for (let i = 0; i < n; i++) {
    const u = i === n - 1 ? 0 : i / (n - 1);
    const base = sampleAt(u);
    const sFL = sampleAt(u - 0.25 + pFL);
    const sBR = sampleAt(u - 0.25 + pBR);
    const sFR = sampleAt(u - 0.75 + pFR);
    const sBL = sampleAt(u - 0.75 + pBL);

    outSamples.push({
      ...base,
      pelvisNormDp: [0, Math.sin(u * Math.PI * 4 - 0.5) * 0.045, 0],
      flNormDp: [sFL.flNormDp[0], sFL.flNormDp[1] * 1.45, sFL.flNormDp[2] * 1.25],
      brNormDp: [sBR.brNormDp[0], sBR.brNormDp[1] * 1.45, sBR.brNormDp[2] * 1.25],
      frNormDp: [sFR.frNormDp[0], sFR.frNormDp[1] * 1.45, sFR.frNormDp[2] * 1.25],
      blNormDp: [sBL.blNormDp[0], sBL.blNormDp[1] * 1.45, sBL.blNormDp[2] * 1.25],
    });
  }

  return { duration: walkTemplate.duration, samples: outSamples };
}

/**
 * 刚性双骨 IK 零拉伸【死亡一：四肢失力瘫趴】
 */
function buildRigidIKLimpDeathClip(clipName, cleanDefs, limbMap) {
  const restPos = cleanDefs.map((c) => new THREE.Vector3(...c.worldPivot));
  const rootPos0 = restPos[0];
  const dropMax = Math.max(0.12, rootPos0.y * 0.74);
  const steps = 48;
  const frames = [];
  const unit = new THREE.Vector3(1, 1, 1);

  for (let s = 0; s < steps; s++) {
    const u = s === steps - 1 ? 0 : s / (steps - 1);
    let c = 0;
    if (u < 0.08) c = 0;
    else if (u < 0.28) {
      const k = (u - 0.08) / 0.20;
      c = Math.min(1, k * k * 1.08 - (k > 0.85 ? (k - 0.85) * 0.5 : 0));
    } else if (u < 0.78) c = 1;
    else {
      const k = (u - 0.78) / 0.22;
      c = 1 - k * k * (3 - 2 * k);
    }

    const curPos = restPos.map((p) => p.clone());
    const curQuat = cleanDefs.map(() => new THREE.Quaternion());
    curPos[0].y -= c * dropMax;
    curQuat[0].setFromEuler(new THREE.Euler(c * 0.06, 0, c * 0.05));

    cleanDefs.forEach((b, idx) => {
      if (idx === 0 || b.parent < 0) return;
      const pIdx = b.parent;
      const locQ = new THREE.Quaternion();
      if (/^Neck/i.test(b.name)) locQ.setFromEuler(new THREE.Euler(c * 0.18, c * 0.04, 0));
      else if (/^Head$/i.test(b.name)) locQ.setFromEuler(new THREE.Euler(c * 0.12, c * 0.08, c * 0.18));
      else if (/^Tail/i.test(b.name)) locQ.setFromEuler(new THREE.Euler(-c * 0.08, c * 0.05, 0));

      const seg0 = restPos[idx].clone().sub(restPos[pIdx]);
      curPos[idx].copy(curPos[pIdx]).add(seg0.applyQuaternion(curQuat[pIdx]));
      curQuat[idx].copy(curQuat[pIdx]).multiply(locQ).normalize();
      if (/^(Head|Neck|Jaw)/i.test(b.name) && curPos[idx].y < 0.07) curPos[idx].y = 0.07;
    });

    for (const [key, lm] of Object.entries(limbMap)) {
      const S = curPos[lm.upper].clone();
      const S0 = restPos[lm.upper];
      const K0 = restPos[lm.lower];
      const F0 = restPos[lm.foot];
      const sx = F0.x >= 0 ? 1 : -1;
      const tgtF = new THREE.Vector3(F0.x * (1 + c * 0.26) + sx * c * 0.04, Math.max(0.02, F0.y * (1 - c * 0.35)), F0.z);
      const pole = new THREE.Vector3(sx * (0.15 + c * 0.85), 0.15 * c, -1).normalize();
      const ik = solveTwoBoneIK(S, tgtF, S0, K0, F0, pole);
      curQuat[lm.upper].copy(ik.qUpper);
      curPos[lm.lower].copy(ik.K);
      curQuat[lm.lower].copy(ik.qLower);
      curPos[lm.foot].copy(ik.F);
      const fq = new THREE.Quaternion().setFromEuler(new THREE.Euler(-c * 0.15, 0, sx * c * 0.2));
      curQuat[lm.foot].copy(fq);
      for (const ti of lm.toes || []) {
        const segT = restPos[ti].clone().sub(F0);
        curPos[ti].copy(curPos[lm.foot]).add(segT.applyQuaternion(fq));
        if (curPos[ti].y < 0.015) curPos[ti].y = 0.015;
        curQuat[ti].copy(fq);
      }
    }

    frames.push(cleanDefs.map((_, i) => new THREE.Matrix4().compose(curPos[i], curQuat[i], unit)));
  }

  return bakeCleanMatrixFrames(clipName, 2.3, cleanDefs, frames);
}

function bakeCleanMatrixFrames(clipName, duration, cleanDefs, frameMatsList) {
  const nFrames = frameMatsList.length;
  const times = new Float32Array(nFrames);
  for (let f = 0; f < nFrames; f++) times[f] = (f / (nFrames - 1)) * duration;

  const tracks = [];
  const lPos = new THREE.Vector3(), lQuat = new THREE.Quaternion(), lScl = new THREE.Vector3();

  cleanDefs.forEach((cb, cIdx) => {
    const posArr = new Float32Array(nFrames * 3);
    const quatArr = new Float32Array(nFrames * 4);
    for (let f = 0; f < nFrames; f++) {
      const mats = f === nFrames - 1 ? frameMatsList[0] : frameMatsList[f];
      const myW = mats[cIdx];
      const locM = cb.parent >= 0 ? new THREE.Matrix4().multiplyMatrices(mats[cb.parent].clone().invert(), myW) : myW;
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
      posArr[f * 3] = lPos.x; posArr[f * 3 + 1] = lPos.y; posArr[f * 3 + 2] = lPos.z;
      quatArr[f * 4] = lQuat.x; quatArr[f * 4 + 1] = lQuat.y; quatArr[f * 4 + 2] = lQuat.z; quatArr[f * 4 + 3] = lQuat.w;
    }
    tracks.push(new THREE.VectorKeyframeTrack(`${cb.name}.position`, times, posArr));
    tracks.push(new THREE.QuaternionKeyframeTrack(`${cb.name}.quaternion`, times, quatArr));
  });

  return new THREE.AnimationClip(clipName, duration, tracks);
}

function lerpMat4(mA, mB, t) {
  const pA = new THREE.Vector3(), qA = new THREE.Quaternion(), sA = new THREE.Vector3();
  const pB = new THREE.Vector3(), qB = new THREE.Quaternion(), sB = new THREE.Vector3();
  mA.decompose(pA, qA, sA);
  mB.decompose(pB, qB, sB);
  if (qA.dot(qB) < 0) qB.set(-qB.x, -qB.y, -qB.z, -qB.w);
  pA.lerp(pB, t);
  qA.slerp(qB, t);
  return new THREE.Matrix4().compose(pA, qA, new THREE.Vector3(1, 1, 1));
}

function extrapolateMat4(mIdle, mWalk, factor) {
  const p0 = new THREE.Vector3(), q0 = new THREE.Quaternion(), s0 = new THREE.Vector3();
  const p1 = new THREE.Vector3(), q1 = new THREE.Quaternion(), s1 = new THREE.Vector3();
  mIdle.decompose(p0, q0, s0);
  mWalk.decompose(p1, q1, s1);
  if (q0.dot(q1) < 0) q1.set(-q1.x, -q1.y, -q1.z, -q1.w);

  const pOut = p0.clone().addScaledVector(p1.clone().sub(p0), factor);
  const dq = q0.clone().invert().multiply(q1).normalize();
  const angle = 2 * Math.acos(Math.min(1, Math.max(-1, dq.w)));
  let qOut = q1.clone();
  if (angle > 1e-4) {
    const axis = new THREE.Vector3(dq.x, dq.y, dq.z).normalize();
    const scaledDq = new THREE.Quaternion().setFromAxisAngle(axis, Math.min(Math.PI * 0.85, angle * factor));
    qOut = q0.clone().multiply(scaledDq).normalize();
  }
  return new THREE.Matrix4().compose(pOut, qOut, new THREE.Vector3(1, 1, 1));
}
