import fs from 'node:fs';
import * as THREE from 'three';
import { writeCleanRiggedGLB } from './glb_io_and_sculptor.mjs';

/**
 * 专门针对用户上传的带 PBR 贴图【九霄青龙】盘龙模型：
 * 1. 修复原模型头部及盘身局部 2,758 个坍缩 UV 三角面（无缝重映射至高清青玉龙鳞区，同时保留金角、银鬃、白腹甲）
 * 2. 嵌入调色去红斑后的 2K 高清 BaseColor + MetallicRoughness + NormalMap 三通道 PBR 贴图
 * 3. 基于网格表面测地线最短路径（Surface Geodesic Dijkstra）提取 30 根纯净 Rigify 骨骼并分配零串权重蒙皮（杜绝龙须、盘身跨圈粘连拉伸！）
 * 4. 编译全套 10 组 100% 严密闭环的东方盘龙腾云、双跑姿、三连实战神龙攻击与受击/瘫趴动作
 */
export function compileTexturedChineseLoong({
  srcGlbPath,
  baseTexPath,
  ormTexPath,
  normTexPath,
  outGlbPath,
  targetSpan = 1.92,
}) {
  const buf = fs.readFileSync(srcGlbPath);
  const jsonLen = buf.readUInt32LE(12);
  const gltf = JSON.parse(buf.toString('utf8', 20, 20 + jsonLen));
  const binStart = 20 + jsonLen + 8;

  const readAcc = (accIdx) => {
    const acc = gltf.accessors[accIdx];
    const bv = gltf.bufferViews[acc.bufferView];
    const off = binStart + (bv.byteOffset || 0) + (acc.byteOffset || 0);
    const nComp = acc.type === 'SCALAR' ? 1 : acc.type === 'VEC2' ? 2 : 3;
    const stride = bv.byteStride || (acc.componentType === 5126 ? 4 * nComp : acc.componentType === 5125 ? 4 : 2);
    const out = acc.componentType === 5126 ? new Float32Array(acc.count * nComp) : new Uint32Array(acc.count * nComp);
    for (let i = 0; i < acc.count; i++) {
      const base = off + i * stride;
      for (let c = 0; c < nComp; c++) {
        if (acc.componentType === 5126) out[i * nComp + c] = buf.readFloatLE(base + c * 4);
        else if (acc.componentType === 5125) out[i * nComp + c] = buf.readUInt32LE(base + c * 4);
        else if (acc.componentType === 5123) out[i * nComp + c] = buf.readUInt16LE(base + c * 2);
      }
    }
    return out;
  };

  const prim = gltf.meshes[0].primitives[0];
  const rawPos = readAcc(prim.attributes.POSITION);
  const rawNorm = readAcc(prim.attributes.NORMAL);
  const rawUv = readAcc(prim.attributes.TEXCOORD_0);
  const rawIdx = readAcc(prim.indices);
  const vCount0 = rawPos.length / 3;
  const triCount = rawIdx.length / 3;

  // 1. 在原始单位空间构建焊接空间图并运行测地线 Dijkstra，精准定位盘龙中轴与四肢关节！
  const weldMap = new Map();
  const vToNode = new Int32Array(vCount0);
  const spatialNodes = [];
  for (let i = 0; i < vCount0; i++) {
    const k = `${Math.round(rawPos[i * 3] * 4000)}_${Math.round(rawPos[i * 3 + 1] * 4000)}_${Math.round(rawPos[i * 3 + 2] * 4000)}`;
    if (!weldMap.has(k)) {
      weldMap.set(k, spatialNodes.length);
      spatialNodes.push([rawPos[i * 3], rawPos[i * 3 + 1], rawPos[i * 3 + 2]]);
    }
    vToNode[i] = weldMap.get(k);
  }

  const nNodes = spatialNodes.length;
  const adj = Array.from({ length: nNodes }, () => []);
  const addEdge = (a, b) => {
    if (a === b) return;
    const dx = spatialNodes[a][0] - spatialNodes[b][0];
    const dy = spatialNodes[a][1] - spatialNodes[b][1];
    const dz = spatialNodes[a][2] - spatialNodes[b][2];
    const w = Math.sqrt(dx * dx + dy * dy + dz * dz);
    adj[a].push([b, w]);
    adj[b].push([a, w]);
  };
  for (let t = 0; t < triCount; t++) {
    const a = vToNode[rawIdx[t * 3]];
    const b = vToNode[rawIdx[t * 3 + 1]];
    const c = vToNode[rawIdx[t * 3 + 2]];
    addEdge(a, b);
    addEdge(b, c);
    addEdge(c, a);
  }

  const dijkstra = (starts) => {
    const dist = new Float64Array(nNodes).fill(Infinity);
    const parent = new Int32Array(nNodes).fill(-1);
    const heap = [];
    const push = (d, u) => {
      heap.push([d, u]);
      let i = heap.length - 1;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (heap[p][0] <= heap[i][0]) break;
        [heap[p], heap[i]] = [heap[i], heap[p]];
        i = p;
      }
    };
    const pop = () => {
      const top = heap[0];
      const last = heap.pop();
      if (heap.length > 0) {
        heap[0] = last;
        let i = 0;
        while (true) {
          let l = i * 2 + 1, r = l + 1, s = i;
          if (l < heap.length && heap[l][0] < heap[s][0]) s = l;
          if (r < heap.length && heap[r][0] < heap[s][0]) s = r;
          if (s === i) break;
          [heap[i], heap[s]] = [heap[s], heap[i]];
          i = s;
        }
      }
      return top;
    };
    for (const s of starts) {
      dist[s] = 0;
      push(0, s);
    }
    while (heap.length > 0) {
      const [d, u] = pop();
      if (d > dist[u]) continue;
      for (const [v, w] of adj[u]) {
        if (d + w < dist[v]) {
          dist[v] = d + w;
          parent[v] = u;
          push(dist[v], v);
        }
      }
    }
    return { dist, parent };
  };

  let tailNode = 0, minZ = 999, snoutNode = 0, maxZ = -999;
  for (let u = 0; u < nNodes; u++) {
    const [x, y, z] = spatialNodes[u];
    if (z < minZ) {
      minZ = z;
      tailNode = u;
    }
    if (y > 0.79 && y < 0.86 && Math.abs(x + 0.02) < 0.05 && z > maxZ) {
      maxZ = z;
      snoutNode = u;
    }
  }

  const fromTail = dijkstra([tailNode]);
  const fromSnout = dijkstra([snoutNode]);
  const totalGeoLen = fromTail.dist[snoutNode];

  // 提取 24 个中轴截面质心（0 = 龙尾尖 -> 23 = 龙吻端）
  const nStations = 24;
  const stationsRaw = [];
  for (let k = 0; k < nStations; k++) {
    const targetS = (k / (nStations - 1)) * totalGeoLen;
    let sx = 0, sy = 0, sz = 0, cnt = 0;
    for (let u = 0; u < nNodes; u++) {
      const slack = fromTail.dist[u] + fromSnout.dist[u] - totalGeoLen;
      if (slack < 0.24 && Math.abs(fromTail.dist[u] - targetS) < totalGeoLen / (nStations * 1.45)) {
        sx += spatialNodes[u][0];
        sy += spatialNodes[u][1];
        sz += spatialNodes[u][2];
        cnt++;
      }
    }
    stationsRaw.push(cnt > 0 ? [sx / cnt, sy / cnt, sz / cnt] : [0, 0.5, 0]);
  }

  // 主脊柱路径节点集合用于追踪四肢分支中心线
  const spineCorridor = [];
  for (let c = snoutNode; c >= 0; c = fromTail.parent[c]) spineCorridor.push(c);
  const fromSpine = dijkstra(spineCorridor);

  const traceLimbRaw = (pred) => {
    let bestU = 0, bestD = -1;
    for (let u = 0; u < nNodes; u++) {
      if (pred(spatialNodes[u]) && fromSpine.dist[u] > bestD) {
        bestD = fromSpine.dist[u];
        bestU = u;
      }
    }
    const path = [];
    for (let c = bestU; c >= 0; c = fromSpine.parent[c]) path.push(spatialNodes[c]);
    const samplePath = (t0, t1) => {
      let sx = 0, sy = 0, sz = 0, cnt = 0;
      const iStart = Math.floor(t0 * (path.length - 1));
      const iEnd = Math.max(iStart, Math.floor(t1 * (path.length - 1)));
      for (let i = iStart; i <= iEnd; i++) {
        sx += path[i][0]; sy += path[i][1]; sz += path[i][2]; cnt++;
      }
      return [sx / cnt, sy / cnt, sz / cnt];
    };
    // path[0] = 爪尖, path[last] = 躯干根部
    return {
      upper: samplePath(0.76, 0.90),
      mid: samplePath(0.42, 0.56),
      tip: samplePath(0.08, 0.22),
    };
  };

  const armR = traceLimbRaw(([x, y]) => x < -0.20 && y > 0.42 && y < 0.65);
  const armL = traceLimbRaw(([x, y, z]) => x > -0.15 && x < 0.05 && y > 0.32 && y < 0.46 && z > 0.15);
  const legL = traceLimbRaw(([x, y, z]) => x > 0.15 && y < 0.12 && z > 0.10);
  const legR = traceLimbRaw(([x, y, z]) => x > -0.05 && x < 0.12 && y < 0.04 && z > -0.10 && z < 0.08);

  // 2. 归一化缩放坐标至标准米制舞台尺度（Y=0.000 严密贴地！）
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ0 = Infinity, maxZ0 = -Infinity;
  for (let i = 0; i < vCount0; i++) {
    const x = rawPos[i * 3], y = rawPos[i * 3 + 1], z = rawPos[i * 3 + 2];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ0) minZ0 = z; if (z > maxZ0) maxZ0 = z;
  }
  const maxSpanRaw = Math.max(maxX - minX, maxY - minY, maxZ0 - minZ0, 1e-4);
  const normScale = targetSpan / maxSpanRaw;
  const cx0 = (minX + maxX) * 0.5;
  const cz0 = (minZ0 + maxZ0) * 0.5;

  const toWorld = ([x, y, z]) => [
    +((x - cx0) * normScale).toFixed(5),
    +((y - minY) * normScale).toFixed(5),
    +((z - cz0) * normScale).toFixed(5),
  ];

  // 3. 构建 30 根纯净解剖级 Rigify 盘龙骨骼（无任何悬空杂骨、无原点连线！）
  // 以盘龙底部接地环中心 (Station 14) 为根骨 Pelvis，向上沿 S 盘身生长 Spine.001..004 -> Chest -> Neck.001..002 -> Head -> Jaw，向下沿盘尾生长 Tail.001..008！
  const boneSpec = [
    ['Pelvis', null, stationsRaw[14]],
    ['Spine.001', 'Pelvis', stationsRaw[15]],
    ['Spine.002', 'Spine.001', stationsRaw[16]],
    ['Spine.003', 'Spine.002', stationsRaw[17]],
    ['Spine.004', 'Spine.003', stationsRaw[18]],
    ['Chest', 'Spine.004', stationsRaw[19]],
    ['Neck.001', 'Chest', stationsRaw[20]],
    ['Neck.002', 'Neck.001', stationsRaw[21]],
    ['Head', 'Neck.002', stationsRaw[22]],
    ['Jaw', 'Head', [0.005, 0.795, 0.118]],
    // 8 节流畅盘尾链（从接地环逆向延伸至火焰龙尾尖）
    ['Tail.001', 'Pelvis', stationsRaw[13]],
    ['Tail.002', 'Tail.001', stationsRaw[11]],
    ['Tail.003', 'Tail.002', stationsRaw[9]],
    ['Tail.004', 'Tail.003', stationsRaw[7]],
    ['Tail.005', 'Tail.004', stationsRaw[5]],
    ['Tail.006', 'Tail.005', stationsRaw[3]],
    ['Tail.007', 'Tail.006', stationsRaw[1]],
    ['Tail.008', 'Tail.007', stationsRaw[0]],
    // 左右前龙爪（挂接于 Chest）
    ['UpperArm.L', 'Chest', armL.upper],
    ['Forearm.L', 'UpperArm.L', armL.mid],
    ['Hand.L', 'Forearm.L', armL.tip],
    ['UpperArm.R', 'Chest', armR.upper],
    ['Forearm.R', 'UpperArm.R', armR.mid],
    ['Hand.R', 'Forearm.R', armR.tip],
    // 左右后龙爪（挂接于 Pelvis）
    ['Thigh.L', 'Pelvis', legL.upper],
    ['Shin.L', 'Thigh.L', legL.mid],
    ['Foot.L', 'Shin.L', legL.tip],
    ['Thigh.R', 'Pelvis', legR.upper],
    ['Shin.R', 'Thigh.R', legR.mid],
    ['Foot.R', 'Shin.R', legR.tip],
  ];

  const nameToBoneIdx = new Map();
  const boneDefs = boneSpec.map(([name, parentName, rawP], idx) => {
    nameToBoneIdx.set(name, idx);
    return {
      name,
      parent: parentName ? nameToBoneIdx.get(parentName) : -1,
      rawPivot: rawP,
      worldPivot: toWorld(rawP),
    };
  });

  // 4. 计算【表面测地线多源蒙皮权重】：为每根骨骼找到最近的表面锚点运行测地线距离，彻底杜绝跨圈/龙须拉丝！
  const jawIdx = nameToBoneIdx.get('Jaw');
  const headIdx = nameToBoneIdx.get('Head');

  const boneGeoDists = boneDefs.map((b, bIdx) => {
    if (bIdx === jawIdx) return new Float64Array(nNodes).fill(Infinity); // Jaw 单独精准匹配下颌区
    // 找到离该骨骼中心最近的 4 个网格表面锚点
    const cands = [];
    for (let u = 0; u < nNodes; u++) {
      const dx = spatialNodes[u][0] - b.rawPivot[0];
      const dy = spatialNodes[u][1] - b.rawPivot[1];
      const dz = spatialNodes[u][2] - b.rawPivot[2];
      cands.push([dx * dx + dy * dy + dz * dz, u]);
    }
    cands.sort((a, c) => a[0] - c[0]);
    const seeds = cands.slice(0, 4).map((x) => x[1]);
    return dijkstra(seeds).dist;
  });

  const nodeWeights = Array.from({ length: nNodes }, (_, u) => {
    const [nx, ny, nz] = spatialNodes[u];
    // 检测是否属于可动下颚（位于龙吻正下方且测地线紧邻龙吻，排除两侧长龙须）
    if (ny > 0.725 && ny < 0.798 && nz > 0.085 && Math.abs(nx) < 0.065 && fromSnout.dist[u] < 0.16) {
      return [
        [jawIdx, 0.78],
        [headIdx, 0.22],
      ];
    }

    const dists = [];
    for (let bIdx = 0; bIdx < boneDefs.length; bIdx++) {
      if (bIdx === jawIdx) continue;
      dists.push([boneGeoDists[bIdx][u], bIdx]);
    }
    dists.sort((a, b) => a[0] - b[0]);

    const top = dists.slice(0, 3);
    const d0 = Math.max(0.012, top[0][0]);
    const sigma = 0.065;
    const rawW = top.map(([d, bi]) => [bi, Math.exp(-Math.pow(Math.max(0, d - d0 * 0.65) / sigma, 2))]);
    const sum = rawW.reduce((acc, x) => acc + x[1], 0) || 1;
    return rawW.map(([bi, w]) => [bi, w / sum]);
  });

  // 5. 修复坍缩 UV 三角面（无缝映射至高清青玉龙鳞区）并组装最终顶点缓冲！
  const outPos = [];
  const outNorm = [];
  const outUv = [];
  const outVertNode = [];
  const outIndices = [];

  for (let i = 0; i < vCount0; i++) {
    const wp = toWorld([rawPos[i * 3], rawPos[i * 3 + 1], rawPos[i * 3 + 2]]);
    outPos.push(wp[0], wp[1], wp[2]);
    outNorm.push(rawNorm[i * 3], rawNorm[i * 3 + 1], rawNorm[i * 3 + 2]);
    outUv.push(rawUv[i * 2], rawUv[i * 2 + 1]);
    outVertNode.push(vToNode[i]);
  }

  const pingPong = (val) => {
    const m = ((val % 2) + 2) % 2;
    return m <= 1 ? m : 2 - m;
  };

  let repairedTris = 0;
  for (let t = 0; t < triCount; t++) {
    const i0 = rawIdx[t * 3], i1 = rawIdx[t * 3 + 1], i2 = rawIdx[t * 3 + 2];
    const u0 = rawUv[i0 * 2], v0 = rawUv[i0 * 2 + 1];
    const u1 = rawUv[i1 * 2], v1 = rawUv[i1 * 2 + 1];
    const u2 = rawUv[i2 * 2], v2 = rawUv[i2 * 2 + 1];

    const ax = rawPos[i1 * 3] - rawPos[i0 * 3], ay = rawPos[i1 * 3 + 1] - rawPos[i0 * 3 + 1], az = rawPos[i1 * 3 + 2] - rawPos[i0 * 3 + 2];
    const bx = rawPos[i2 * 3] - rawPos[i0 * 3], by = rawPos[i2 * 3 + 1] - rawPos[i0 * 3 + 1], bz = rawPos[i2 * 3 + 2] - rawPos[i0 * 3 + 2];
    const cx3 = ay * bz - az * by, cy3 = az * bx - ax * bz, cz3 = ax * by - ay * bx;
    const lenN = Math.sqrt(cx3 * cx3 + cy3 * cy3 + cz3 * cz3);
    const area3d = 0.5 * lenN;

    const uvAreaPx = Math.abs((u1 - u0) * (v2 - v0) - (u2 - u0) * (v1 - v0)) * 0.5 * 4096 * 4096;
    const texelRatio = area3d > 1e-8 ? uvAreaPx / (area3d * 1e6) : 999;
    const cy = (rawPos[i0 * 3 + 1] + rawPos[i1 * 3 + 1] + rawPos[i2 * 3 + 1]) / 3;

    if (uvAreaPx < 22.0 || texelRatio < 0.42) {
      repairedTris++;
      const fnx = Math.abs(cx3 / (lenN || 1));
      const fny = Math.abs(cy3 / (lenN || 1));
      const fnz = Math.abs(cz3 / (lenN || 1));
      // 头部采用更细腻紧密的青玉细鳞频率 (2.65)，盘身采用标准大鳞频率 (1.50)
      const freq = cy > 0.72 ? 2.65 : 1.50;

      const baseV = outPos.length / 3;
      for (const vi of [i0, i1, i2]) {
        const px = rawPos[vi * 3], py = rawPos[vi * 3 + 1], pz = rawPos[vi * 3 + 2];
        let s = 0, tt = 0;
        if (fnx >= fny && fnx >= fnz) {
          s = pz * freq;
          tt = py * freq * 2.35;
        } else if (fny >= fnx && fny >= fnz) {
          s = px * freq;
          tt = pz * freq * 2.35;
        } else {
          s = px * freq;
          tt = py * freq * 2.35;
        }
        const uu = 0.36 + pingPong(s + 10.3) * 0.26;
        const vv = 0.478 + pingPong(tt + 10.7) * 0.094;

        const wp = toWorld([px, py, pz]);
        outPos.push(wp[0], wp[1], wp[2]);
        outNorm.push(rawNorm[vi * 3], rawNorm[vi * 3 + 1], rawNorm[vi * 3 + 2]);
        outUv.push(uu, vv);
        outVertNode.push(vToNode[vi]);
      }
      outIndices.push(baseV, baseV + 1, baseV + 2);
    } else {
      outIndices.push(i0, i1, i2);
    }
  }

  const finalVCount = outPos.length / 3;
  const skinIndices = new Uint16Array(finalVCount * 4);
  const skinWeights = new Float32Array(finalVCount * 4);
  for (let i = 0; i < finalVCount; i++) {
    const nw = nodeWeights[outVertNode[i]];
    for (let k = 0; k < nw.length && k < 4; k++) {
      skinIndices[i * 4 + k] = nw[k][0];
      skinWeights[i * 4 + k] = nw[k][1];
    }
  }

  const matIndices = new Array(outIndices.length / 3).fill(0);
  const embeddedImages = [
    { bytes: fs.readFileSync(baseTexPath), mimeType: 'image/jpeg' },
    { bytes: fs.readFileSync(ormTexPath), mimeType: 'image/jpeg' },
    { bytes: fs.readFileSync(normTexPath), mimeType: 'image/jpeg' },
  ];

  const meshData = {
    positions: new Float32Array(outPos),
    normals: new Float32Array(outNorm),
    uvs: new Float32Array(outUv),
    omitVertexColors: true,
    indices: new Uint32Array(outIndices),
    matIndices,
    embeddedImages,
    materials: [
      {
        name: 'CelestialAzureLoong_JadePBR',
        color: [1.0, 1.0, 1.0],
        metallic: 1.0,
        roughness: 1.0,
        doubleSided: false,
        baseColorTexIdx: 0,
        ormTexIdx: 1,
        normalTexIdx: 2,
        normalScale: 0.85,
      },
    ],
  };

  // 6. 生成 10 套专为立式盘龙量身定制的东方神龙动作集（100% 骨长恒定、首尾闭环！）
  const clips = buildCoiledLoongAnimations(boneDefs);

  const sizeKB = writeCleanRiggedGLB(
    outGlbPath,
    meshData,
    boneDefs.map((b) => ({ name: b.name, parent: b.parent, worldPivot: b.worldPivot })),
    skinIndices,
    skinWeights,
    clips
  );

  return {
    bones: boneDefs.length,
    clips: clips.length,
    repairedTris,
    sizeKB,
  };
}

function buildCoiledLoongAnimations(boneDefs) {
  const bakePoseLoop = (clipName, duration, steps, poseFn) => {
    const times = new Float32Array(steps);
    for (let s = 0; s < steps; s++) times[s] = (s / (steps - 1)) * duration;

    const posTracks = boneDefs.map(() => new Float32Array(steps * 3));
    const quatTracks = boneDefs.map(() => new Float32Array(steps * 4));
    const qTmp = new THREE.Quaternion();
    const eTmp = new THREE.Euler();

    for (let s = 0; s < steps; s++) {
      const u = s === steps - 1 ? 0 : s / (steps - 1);
      const state = poseFn(u);

      boneDefs.forEach((b, idx) => {
        const pPivot = b.parent >= 0 ? boneDefs[b.parent].worldPivot : [0, 0, 0];
        let lx = b.worldPivot[0] - pPivot[0];
        let ly = b.worldPivot[1] - pPivot[1];
        let lz = b.worldPivot[2] - pPivot[2];
        if (idx === 0 && state.rootOffset) {
          lx += state.rootOffset[0];
          ly += state.rootOffset[1];
          lz += state.rootOffset[2];
        }
        posTracks[idx][s * 3] = lx;
        posTracks[idx][s * 3 + 1] = ly;
        posTracks[idx][s * 3 + 2] = lz;

        const rot = state.rot[b.name] || [0, 0, 0];
        eTmp.set(rot[0], rot[1], rot[2], 'XYZ');
        qTmp.setFromEuler(eTmp).normalize();
        if (s > 0) {
          const prevDot =
            quatTracks[idx][(s - 1) * 4] * qTmp.x +
            quatTracks[idx][(s - 1) * 4 + 1] * qTmp.y +
            quatTracks[idx][(s - 1) * 4 + 2] * qTmp.z +
            quatTracks[idx][(s - 1) * 4 + 3] * qTmp.w;
          if (prevDot < 0) qTmp.set(-qTmp.x, -qTmp.y, -qTmp.z, -qTmp.w);
        }
        quatTracks[idx][s * 4] = qTmp.x;
        quatTracks[idx][s * 4 + 1] = qTmp.y;
        quatTracks[idx][s * 4 + 2] = qTmp.z;
        quatTracks[idx][s * 4 + 3] = qTmp.w;
      });
    }

    const tracks = [];
    boneDefs.forEach((b, idx) => {
      tracks.push(new THREE.VectorKeyframeTrack(`${b.name}.position`, times, posTracks[idx]));
      tracks.push(new THREE.QuaternionKeyframeTrack(`${b.name}.quaternion`, times, quatTracks[idx]));
    });
    return new THREE.AnimationClip(clipName, duration, tracks);
  };

  const spineChain = ['Spine.001', 'Spine.002', 'Spine.003', 'Spine.004', 'Chest', 'Neck.001', 'Neck.002'];
  const tailChain = ['Tail.001', 'Tail.002', 'Tail.003', 'Tail.004', 'Tail.005', 'Tail.006', 'Tail.007', 'Tail.008'];

  // 1. 静息呼吸待机（盘龙御气悬浮呼吸 + 龙尾轻柔流云游弋）
  const idleCalm = bakePoseLoop('Idle_Calm', 2.60, 56, (u) => {
    const p = u * Math.PI * 2;
    const rot = {};
    spineChain.forEach((nm, i) => {
      rot[nm] = [Math.sin(p - i * 0.42) * 0.022, Math.cos(p - i * 0.38) * 0.026, Math.sin(p - i * 0.45) * 0.015];
    });
    rot['Head'] = [-Math.sin(p - 1.2) * 0.045, -Math.cos(p - 1.0) * 0.055, 0];
    rot['Jaw'] = [Math.max(0, Math.sin(p - 0.5)) * 0.06, 0, 0];
    tailChain.forEach((nm, i) => {
      const amp = 0.028 + i * 0.010;
      rot[nm] = [Math.cos(p - i * 0.52) * amp * 0.55, Math.sin(p - i * 0.55) * amp, 0];
    });
    rot['UpperArm.L'] = [Math.sin(p) * 0.05, 0, Math.cos(p) * 0.04];
    rot['Forearm.L'] = [Math.sin(p - 0.6) * 0.06, 0, 0];
    rot['UpperArm.R'] = [Math.sin(p + 0.8) * 0.05, 0, -Math.cos(p + 0.8) * 0.04];
    rot['Forearm.R'] = [Math.sin(p + 0.2) * 0.06, 0, 0];
    return { rootOffset: [0, Math.sin(p) * 0.024, 0], rot };
  });

  // 2. 警觉环顾待机（神龙昂首左右审视 + 龙口微张威慑）
  const idleAlert = bakePoseLoop('Idle_Alert', 2.80, 60, (u) => {
    const p = u * Math.PI * 2;
    const rot = {};
    spineChain.forEach((nm, i) => {
      rot[nm] = [-0.015 * Math.sin(p), Math.sin(p - i * 0.25) * 0.055, 0];
    });
    rot['Head'] = [-0.04 + Math.cos(p * 2) * 0.04, Math.sin(p) * 0.22, Math.sin(p) * 0.06];
    rot['Jaw'] = [Math.max(0, Math.sin(p * 2 - 0.4)) * 0.16, 0, 0];
    tailChain.forEach((nm, i) => {
      rot[nm] = [Math.cos(p - i * 0.5) * 0.035, Math.sin(p - i * 0.55) * (0.04 + i * 0.012), 0];
    });
    rot['UpperArm.L'] = [-0.08 + Math.sin(p) * 0.07, 0, 0.06];
    rot['UpperArm.R'] = [-0.08 - Math.sin(p) * 0.07, 0, -0.06];
    return { rootOffset: [0, Math.sin(p * 2) * 0.022 + 0.015, 0], rot };
  });

  // 3. 稳健巡行步态（腾云游龙巡航：连贯三维行波贯穿十八节龙躯，龙首稳健领航，四爪划云）
  const walkStandard = bakePoseLoop('Walk_Standard', 1.48, 48, (u) => {
    const p = u * Math.PI * 2;
    const rot = {};
    spineChain.forEach((nm, i) => {
      rot[nm] = [Math.cos(p - i * 0.48) * 0.042, Math.sin(p - i * 0.48) * 0.068, Math.sin(p - i * 0.48) * 0.025];
    });
    // 头部反向稳定补偿，体现东方神龙游动时龙首沉稳凝视前方的威仪
    rot['Head'] = [-Math.cos(p - 2.2) * 0.05, -Math.sin(p - 2.2) * 0.11, 0];
    rot['Jaw'] = [0.04 + Math.max(0, Math.sin(p)) * 0.06, 0, 0];
    tailChain.forEach((nm, i) => {
      const amp = 0.055 + i * 0.014;
      rot[nm] = [Math.cos(p + i * 0.52) * amp * 0.5, Math.sin(p + i * 0.52) * amp, 0];
    });
    rot['UpperArm.L'] = [Math.sin(p) * 0.16, 0, 0.05];
    rot['Forearm.L'] = [Math.max(0, Math.cos(p)) * 0.14, 0, 0];
    rot['UpperArm.R'] = [-Math.sin(p) * 0.16, 0, -0.05];
    rot['Forearm.R'] = [Math.max(0, -Math.cos(p)) * 0.14, 0, 0];
    rot['Thigh.L'] = [-Math.sin(p) * 0.12, 0, 0];
    rot['Thigh.R'] = [Math.sin(p) * 0.12, 0, 0];
    return {
      rootOffset: [Math.sin(p) * 0.035, Math.cos(p * 2) * 0.028 + 0.02, 0],
      rot,
    };
  });

  // 4. 疾跑一：四肢交叉跑（破云疾游冲刺：高频行波 + 对角龙爪交替划破罡风）
  const runCross = bakePoseLoop('Run_Cross', 0.82, 36, (u) => {
    const p = u * Math.PI * 2;
    const rot = {};
    spineChain.forEach((nm, i) => {
      rot[nm] = [0.03 + Math.cos(p - i * 0.52) * 0.06, Math.sin(p - i * 0.52) * 0.095, Math.sin(p - i * 0.52) * 0.035];
    });
    rot['Head'] = [-0.08 - Math.cos(p - 2.4) * 0.06, -Math.sin(p - 2.4) * 0.14, 0];
    rot['Jaw'] = [0.10 + Math.max(0, Math.sin(p)) * 0.08, 0, 0];
    tailChain.forEach((nm, i) => {
      const amp = 0.075 + i * 0.018;
      rot[nm] = [Math.cos(p + i * 0.58) * amp * 0.55, Math.sin(p + i * 0.58) * amp, 0];
    });
    rot['UpperArm.L'] = [Math.sin(p) * 0.28, 0, 0.08];
    rot['Forearm.L'] = [Math.cos(p) * 0.18, 0, 0];
    rot['Thigh.R'] = [Math.sin(p) * 0.22, 0, 0];
    rot['UpperArm.R'] = [-Math.sin(p) * 0.28, 0, -0.08];
    rot['Forearm.R'] = [-Math.cos(p) * 0.18, 0, 0];
    rot['Thigh.L'] = [-Math.sin(p) * 0.22, 0, 0];
    return {
      rootOffset: [Math.sin(p) * 0.05, Math.sin(p * 2) * 0.038 + 0.035, Math.cos(p) * 0.03],
      rot,
    };
  });

  // 5. 疾跑二：同侧腾跃跑（九霄升龙纵跃：宏大起伏腾跃波 + 双前爪同相搏浪）
  const runBound = bakePoseLoop('Run_Bound', 1.04, 42, (u) => {
    const p = u * Math.PI * 2;
    const rot = {};
    spineChain.forEach((nm, i) => {
      rot[nm] = [Math.sin(p - i * 0.44) * 0.085, Math.cos(p - i * 0.40) * 0.04, 0];
    });
    rot['Head'] = [-Math.sin(p - 2.1) * 0.14, 0, 0];
    rot['Jaw'] = [0.08 + Math.max(0, Math.sin(p)) * 0.12, 0, 0];
    tailChain.forEach((nm, i) => {
      const amp = 0.068 + i * 0.016;
      rot[nm] = [Math.sin(p + i * 0.52) * amp, Math.cos(p + i * 0.45) * amp * 0.45, 0];
    });
    const clawSwing = Math.sin(p - 0.4) * 0.32;
    rot['UpperArm.L'] = [clawSwing, 0, 0.10];
    rot['UpperArm.R'] = [clawSwing, 0, -0.10];
    rot['Forearm.L'] = [Math.max(0, -clawSwing) * 0.45, 0, 0];
    rot['Forearm.R'] = [Math.max(0, -clawSwing) * 0.45, 0, 0];
    rot['Thigh.L'] = [-clawSwing * 0.65, 0, 0];
    rot['Thigh.R'] = [-clawSwing * 0.65, 0, 0];
    return {
      rootOffset: [0, Math.sin(p) * 0.085 + 0.06, Math.cos(p) * 0.045],
      rot,
    };
  });

  // 6. 攻击一：双爪裂空扑抓（上身蓄势后仰 -> 怒吼腾起双前龙爪猛烈撕裂扑击 -> 自然回盘）
  const atk1 = bakePoseLoop('Attack_1_TwinPounce', 1.12, 45, (u) => {
    let env = 0;
    if (u < 0.28) env = -0.55 * Math.sin((u / 0.28) * Math.PI * 0.5); // 蓄力后仰高举双爪
    else if (u < 0.54) env = -0.55 + 1.55 * Math.sin(((u - 0.28) / 0.26) * Math.PI * 0.5); // 爆发下扑撕裂
    else env = Math.cos(((u - 0.54) / 0.46) * Math.PI * 0.5); // 柔顺收势回盘

    const roar = u > 0.20 && u < 0.68 ? Math.sin(((u - 0.20) / 0.48) * Math.PI) : 0;
    const rot = {};
    spineChain.forEach((nm, i) => {
      rot[nm] = [env * (0.045 + i * 0.008), 0, 0];
    });
    rot['Head'] = [env * 0.12 - 0.05 * roar, 0, 0];
    rot['Jaw'] = [roar * 0.32, 0, 0];
    rot['UpperArm.L'] = [env * 0.52, -env * 0.18, -0.15 * env];
    rot['Forearm.L'] = [env * 0.36, 0, 0];
    rot['Hand.L'] = [env * 0.28, 0, 0];
    rot['UpperArm.R'] = [env * 0.52, env * 0.18, 0.15 * env];
    rot['Forearm.R'] = [env * 0.36, 0, 0];
    rot['Hand.R'] = [env * 0.28, 0, 0];
    tailChain.forEach((nm, i) => {
      rot[nm] = [-env * 0.04, Math.sin(u * Math.PI * 2 + i * 0.5) * 0.06, 0];
    });
    return {
      rootOffset: [0, Math.max(0, -env) * 0.06 + Math.max(0, env) * 0.03, env * 0.09],
      rot,
    };
  });

  // 7. 攻击二：苍龙怒噬突袭（S 形颈躯蓄力后缩 -> 张口雷霆前噬突击 -> 盘身卸力回位）
  const atk2 = bakePoseLoop('Attack_2_FierceStrike', 1.15, 46, (u) => {
    let strike = 0;
    if (u < 0.30) strike = -0.65 * Math.sin((u / 0.30) * Math.PI * 0.5);
    else if (u < 0.52) strike = -0.65 + 1.65 * Math.sin(((u - 0.30) / 0.22) * Math.PI * 0.5);
    else strike = Math.cos(((u - 0.52) / 0.48) * Math.PI * 0.5);

    const bite = u > 0.22 && u < 0.58 ? Math.sin(((u - 0.22) / 0.36) * Math.PI) : 0;
    const rot = {};
    spineChain.forEach((nm, i) => {
      const f = i < 3 ? -strike * 0.03 : strike * 0.075;
      rot[nm] = [f, strike * 0.03, 0];
    });
    rot['Neck.001'] = [strike * 0.14, 0, 0];
    rot['Neck.002'] = [strike * 0.16, 0, 0];
    rot['Head'] = [-strike * 0.18, 0, 0];
    rot['Jaw'] = [bite * 0.36, 0, 0];
    tailChain.forEach((nm, i) => {
      rot[nm] = [0, -strike * (0.045 + i * 0.01), 0];
    });
    rot['UpperArm.L'] = [-strike * 0.22, 0, 0.08];
    rot['UpperArm.R'] = [-strike * 0.22, 0, -0.08];
    return {
      rootOffset: [0, Math.max(0, -strike) * 0.05, strike * 0.14],
      rot,
    };
  });

  // 8. 攻击三：神龙摆尾横扫（拧身蓄劲 -> 盘尾劲扫千军 -> 昂首回正）
  const atk3 = bakePoseLoop('Attack_3_SweepKick', 1.22, 48, (u) => {
    let whip = 0;
    if (u < 0.26) whip = -0.6 * Math.sin((u / 0.26) * Math.PI * 0.5);
    else if (u < 0.58) whip = -0.6 + 1.6 * Math.sin(((u - 0.26) / 0.32) * Math.PI * 0.5);
    else whip = Math.cos(((u - 0.58) / 0.42) * Math.PI * 0.5);

    const rot = {};
    rot['Pelvis'] = [0, whip * 0.42, 0];
    spineChain.forEach((nm, i) => {
      rot[nm] = [0, -whip * (0.045 + i * 0.006), 0];
    });
    rot['Head'] = [0, -whip * 0.15, 0];
    tailChain.forEach((nm, i) => {
      const lagU = Math.max(0, u - i * 0.025);
      const localWhip = Math.sin(lagU * Math.PI * 2) * (0.12 + i * 0.028);
      rot[nm] = [0.03 * whip, whip * (0.10 + i * 0.022) + localWhip * 0.4, 0];
    });
    return {
      rootOffset: [whip * 0.06, Math.abs(whip) * 0.03, 0],
      rot,
    };
  });

  // 9. 受击震退硬直（迎面受创仰首后震 + 甩首怒吟稳住阵脚）
  const hitRecoil = bakePoseLoop('Hit_Recoil', 0.92, 38, (u) => {
    const jolt = u < 0.22 ? Math.sin((u / 0.22) * Math.PI * 0.5) : Math.cos(((u - 0.22) / 0.78) * Math.PI * 0.5);
    const shake = u > 0.20 && u < 0.75 ? Math.sin(((u - 0.20) / 0.55) * Math.PI * 3) * (1 - u) : 0;
    const rot = {};
    spineChain.forEach((nm, i) => {
      rot[nm] = [-jolt * (0.05 + i * 0.008), shake * 0.06, 0];
    });
    rot['Head'] = [-jolt * 0.22, shake * 0.24, shake * 0.12];
    rot['Jaw'] = [jolt * 0.26, 0, 0];
    rot['UpperArm.L'] = [-jolt * 0.30, 0, 0.16 * jolt];
    rot['UpperArm.R'] = [-jolt * 0.30, 0, -0.16 * jolt];
    tailChain.forEach((nm, i) => {
      rot[nm] = [jolt * 0.03, -shake * (0.04 + i * 0.01), 0];
    });
    return {
      rootOffset: [0, jolt * 0.03, -jolt * 0.11],
      rot,
    };
  });

  // 10. 死亡一：灵力溃散伏地瘫趴（盘身失力沉降伏地，双爪垂落，尾端平铺收束）
  const deathCollapse = bakePoseLoop('Death_1_LimpCollapse', 2.30, 56, (u) => {
    let c = 0;
    if (u < 0.08) c = 0;
    else if (u < 0.34) {
      const k = (u - 0.08) / 0.26;
      c = k * k * (3 - 2 * k);
    } else if (u < 0.78) c = 1;
    else {
      const k = (u - 0.78) / 0.22;
      c = 1 - k * k * (3 - 2 * k);
    }

    const rot = {};
    rot['Pelvis'] = [c * 0.22, 0, c * 0.16];
    spineChain.forEach((nm, i) => {
      rot[nm] = [c * (0.09 + i * 0.012), c * 0.04, c * 0.03];
    });
    rot['Head'] = [c * 0.24, c * 0.15, c * 0.22];
    rot['Jaw'] = [c * 0.12, 0, 0];
    rot['UpperArm.L'] = [c * 0.38, 0, c * 0.22];
    rot['Forearm.L'] = [c * 0.28, 0, 0];
    rot['UpperArm.R'] = [c * 0.38, 0, -c * 0.22];
    rot['Forearm.R'] = [c * 0.28, 0, 0];
    tailChain.forEach((nm, i) => {
      rot[nm] = [-c * 0.035, c * 0.04 * (i % 2 === 0 ? 1 : -1), 0];
    });
    return {
      rootOffset: [0, -c * 0.24, 0],
      rot,
    };
  });

  return [
    idleCalm,
    idleAlert,
    walkStandard,
    runCross,
    runBound,
    atk1,
    atk2,
    atk3,
    hitRecoil,
    deathCollapse,
  ];
}
