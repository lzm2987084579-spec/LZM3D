import fs from 'node:fs';
import * as THREE from 'three';

/**
 * 解析任意现有 .glb 文件，在静息姿态（或第 0 帧）下将网格完全烘焙到世界空间，
 * 消除 [100,100,100] 缩放与 -90° X 轴翻转，输出干净的 1:1 米制顶点、法线、材质色与原始骨骼分组归属。
 */
export function extractCleanWorldMeshFromGLB(glbPath, targetSpanMeters = 1.85, groundAtZero = true) {
  const buf = fs.readFileSync(glbPath);
  const jsonLen = buf.readUInt32LE(12);
  const gltf = JSON.parse(buf.toString('utf8', 20, 20 + jsonLen));
  const binStart = 20 + jsonLen + 8;

  const getAccessorData = (accIdx) => {
    const acc = gltf.accessors[accIdx];
    const bv = gltf.bufferViews[acc.bufferView];
    const byteOffset = binStart + (bv.byteOffset || 0) + (acc.byteOffset || 0);
    const numComp =
      acc.type === 'SCALAR' ? 1 : acc.type === 'VEC2' ? 2 : acc.type === 'VEC3' ? 3 : acc.type === 'VEC4' ? 4 : 16;
    const count = acc.count;
    const compType = acc.componentType;
    const byteStride = bv.byteStride || 0;

    const out = new Float32Array(count * numComp);
    const elemSize = compType === 5126 ? 4 : compType === 5123 || compType === 5122 ? 2 : compType === 5125 ? 4 : 1;
    const step = byteStride > 0 ? byteStride : elemSize * numComp;

    for (let i = 0; i < count; i++) {
      const base = byteOffset + i * step;
      for (let c = 0; c < numComp; c++) {
        const off = base + c * elemSize;
        let v = 0;
        if (compType === 5126) v = buf.readFloatLE(off);
        else if (compType === 5123) v = buf.readUInt16LE(off);
        else if (compType === 5122) v = buf.readInt16LE(off);
        else if (compType === 5125) v = buf.readUInt32LE(off);
        else if (compType === 5121) v = buf.readUInt8(off);
        else if (compType === 5120) v = buf.readInt8(off);
        if (acc.normalized) {
          if (compType === 5121) v /= 255;
          else if (compType === 5123) v /= 65535;
        }
        out[i * numComp + c] = v;
      }
    }
    return { out, count, numComp };
  };

  // 构建节点局部与世界矩阵
  const nodes = (gltf.nodes || []).map((n) => {
    const local = new THREE.Matrix4();
    if (n.matrix) {
      local.fromArray(n.matrix);
    } else {
      const t = n.translation ? new THREE.Vector3(...n.translation) : new THREE.Vector3();
      const r = n.rotation ? new THREE.Quaternion(...n.rotation) : new THREE.Quaternion();
      const s = n.scale ? new THREE.Vector3(...n.scale) : new THREE.Vector3(1, 1, 1);
      local.compose(t, r, s);
    }
    return { ...n, local, world: new THREE.Matrix4(), parentIdx: -1 };
  });

  nodes.forEach((n, idx) => {
    for (const c of n.children || []) nodes[c].parentIdx = idx;
  });

  const computeWorld = (idx) => {
    const n = nodes[idx];
    if (n.parentIdx >= 0) {
      computeWorld(n.parentIdx);
      n.world.multiplyMatrices(nodes[n.parentIdx].world, n.local);
    } else {
      n.world.copy(n.local);
    }
  };
  nodes.forEach((_, idx) => computeWorld(idx));

  // 读取蒙皮信息
  const skin = (gltf.skins || [])[0];
  let jointNames = [];
  let skinMats = [];
  if (skin) {
    jointNames = skin.joints.map((jIdx) => nodes[jIdx].name || `Bone_${jIdx}`);
    const ibmData = skin.inverseBindMatrices !== undefined ? getAccessorData(skin.inverseBindMatrices).out : null;
    skinMats = skin.joints.map((jIdx, i) => {
      const ibm = new THREE.Matrix4();
      if (ibmData) ibm.fromArray(ibmData, i * 16);
      else ibm.copy(nodes[jIdx].world).invert();
      return new THREE.Matrix4().multiplyMatrices(nodes[jIdx].world, ibm);
    });
  }

  const allPositions = [];
  const allNormals = [];
  const allColors = [];
  const allIndices = [];
  const allMatIndices = [];
  const allOrigBoneWeights = []; // Array<Map<string, number>> per vertex

  const materials = (gltf.materials || [{ name: 'Default', pbrMetallicRoughness: { baseColorFactor: [0.8, 0.8, 0.8, 1] } }]).map(
    (m, idx) => {
      const f = m.pbrMetallicRoughness?.baseColorFactor || [0.85, 0.85, 0.85, 1];
      return {
        name: (m.name || `Mat_${idx}`).replace(/[^\w\-]/g, '_'),
        color: [f[0], f[1], f[2]],
        roughness: m.pbrMetallicRoughness?.roughnessFactor ?? 0.65,
        metallic: m.pbrMetallicRoughness?.metallicFactor ?? 0.08,
      };
    }
  );

  let vertexOffset = 0;
  const vTemp = new THREE.Vector3();
  const nTemp = new THREE.Vector3();
  const vSkinned = new THREE.Vector3();
  const nSkinned = new THREE.Vector3();
  const normalMat = new THREE.Matrix3();

  nodes.forEach((node) => {
    if (node.mesh === undefined) return;
    const meshDef = gltf.meshes[node.mesh];
    const isSkinned = node.skin !== undefined && skinMats.length > 0;

    for (const prim of meshDef.primitives) {
      const posData = getAccessorData(prim.attributes.POSITION);
      const normData = prim.attributes.NORMAL !== undefined ? getAccessorData(prim.attributes.NORMAL) : null;
      const colData = prim.attributes.COLOR_0 !== undefined ? getAccessorData(prim.attributes.COLOR_0) : null;
      const jntData = prim.attributes.JOINTS_0 !== undefined ? getAccessorData(prim.attributes.JOINTS_0) : null;
      const wgtData = prim.attributes.WEIGHTS_0 !== undefined ? getAccessorData(prim.attributes.WEIGHTS_0) : null;

      // 若是飞禽变形网格 (Morph Targets)，混合少许巡航展翼姿态使静息翅膀自然舒展而非极端下折
      let morphDeltaPos = null;
      if (prim.targets && prim.targets.length > 2) {
        const midTarget = Math.floor(prim.targets.length * 0.35);
        if (prim.targets[midTarget]?.POSITION !== undefined) {
          morphDeltaPos = getAccessorData(prim.targets[midTarget].POSITION).out;
        }
      }

      const matIdx = prim.material ?? 0;
      const matColor = materials[matIdx]?.color || [0.85, 0.85, 0.85];
      const vCount = posData.count;

      for (let v = 0; v < vCount; v++) {
        let px = posData.out[v * 3];
        let py = posData.out[v * 3 + 1];
        let pz = posData.out[v * 3 + 2];
        if (morphDeltaPos) {
          px += morphDeltaPos[v * 3] * 0.85;
          py += morphDeltaPos[v * 3 + 1] * 0.85;
          pz += morphDeltaPos[v * 3 + 2] * 0.85;
        }

        vTemp.set(px, py, pz);
        nTemp.set(
          normData ? normData.out[v * 3] : 0,
          normData ? normData.out[v * 3 + 1] : 1,
          normData ? normData.out[v * 3 + 2] : 0
        );

        const weightMap = new Map();

        if (isSkinned && jntData && wgtData) {
          vSkinned.set(0, 0, 0);
          nSkinned.set(0, 0, 0);
          let wSum = 0;
          for (let k = 0; k < 4; k++) {
            const j = Math.round(jntData.out[v * 4 + k]);
            const w = wgtData.out[v * 4 + k];
            if (w > 1e-5 && skinMats[j]) {
              wSum += w;
              const bName = jointNames[j];
              weightMap.set(bName, (weightMap.get(bName) || 0) + w);
              const tv = vTemp.clone().applyMatrix4(skinMats[j]);
              vSkinned.addScaledVector(tv, w);
              normalMat.getNormalMatrix(skinMats[j]);
              const tn = nTemp.clone().applyMatrix3(normalMat);
              nSkinned.addScaledVector(tn, w);
            }
          }
          if (wSum > 1e-5) {
            vTemp.copy(vSkinned).divideScalar(wSum);
            nTemp.copy(nSkinned).normalize();
          } else {
            vTemp.applyMatrix4(node.world);
            normalMat.getNormalMatrix(node.world);
            nTemp.applyMatrix3(normalMat).normalize();
          }
        } else {
          vTemp.applyMatrix4(node.world);
          normalMat.getNormalMatrix(node.world);
          nTemp.applyMatrix3(normalMat).normalize();
        }

        allPositions.push(vTemp.x, vTemp.y, vTemp.z);
        allNormals.push(nTemp.x, nTemp.y, nTemp.z);

        if (colData) {
          const stride = colData.numComp;
          allColors.push(colData.out[v * stride], colData.out[v * stride + 1], colData.out[v * stride + 2]);
          // 将第一组顶点色彩平均同步至默认材质，方便 Blender 实体模式显示
        } else {
          allColors.push(matColor[0], matColor[1], matColor[2]);
        }

        allOrigBoneWeights.push(weightMap);
      }

      if (prim.indices !== undefined) {
        const idxData = getAccessorData(prim.indices).out;
        for (let t = 0; t < idxData.length; t += 3) {
          allIndices.push(vertexOffset + idxData[t], vertexOffset + idxData[t + 1], vertexOffset + idxData[t + 2]);
          allMatIndices.push(matIdx);
        }
      } else {
        for (let t = 0; t < vCount; t += 3) {
          allIndices.push(vertexOffset + t, vertexOffset + t + 1, vertexOffset + t + 2);
          allMatIndices.push(matIdx);
        }
      }

      vertexOffset += vCount;
    }
  });

  // 校正朝向（确保动物身体主轴朝向 +Z 前方）与规整为标准真实米制尺寸，四足/腹底严格贴合 Y = 0
  let minX = Infinity, maxX = -Infinity;
  let minY = Infinity, maxY = -Infinity;
  let minZ = Infinity, maxZ = -Infinity;
  const totalVerts = allPositions.length / 3;

  for (let i = 0; i < totalVerts; i++) {
    const x = allPositions[i * 3];
    const y = allPositions[i * 3 + 1];
    const z = allPositions[i * 3 + 2];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }

  // 检测原始头部骨骼所在方向，确保统一面朝 +Z（解决个别导出模型朝向 -Z 或 +X 的问题）
  const headCenter = new THREE.Vector3();
  const tailCenter = new THREE.Vector3();
  let headW = 0, tailW = 0;
  for (let i = 0; i < totalVerts; i++) {
    const wm = allOrigBoneWeights[i];
    for (const [bName, w] of wm.entries()) {
      if (/head|face|mouth|neck/i.test(bName)) {
        headCenter.x += allPositions[i * 3] * w;
        headCenter.z += allPositions[i * 3 + 2] * w;
        headW += w;
      }
      if (/tail|abdomen|sting/i.test(bName)) {
        tailCenter.x += allPositions[i * 3] * w;
        tailCenter.z += allPositions[i * 3 + 2] * w;
        tailW += w;
      }
    }
  }

  let yawSnap = 0;
  if (headW > 0.1 && tailW > 0.1) {
    headCenter.divideScalar(headW);
    tailCenter.divideScalar(tailW);
    const dirX = headCenter.x - tailCenter.x;
    const dirZ = headCenter.z - tailCenter.z;
    if (Math.abs(dirX) > Math.abs(dirZ)) {
      yawSnap = dirX > 0 ? Math.PI / 2 : -Math.PI / 2; // 旋至 +Z
    } else if (dirZ < 0) {
      yawSnap = Math.PI;
    }
  }

  if (yawSnap !== 0) {
    // 绕 Y 轴旋转使头朝 +Z，右半身在 -X，左半身在 +X（标准右手坐标系面朝 +Z）
    const rotY = new THREE.Matrix4().makeRotationY(-yawSnap);
    const rotN = new THREE.Matrix3().getNormalMatrix(rotY);
    minX = minY = minZ = Infinity;
    maxX = maxY = maxZ = -Infinity;
    for (let i = 0; i < totalVerts; i++) {
      vTemp.set(allPositions[i * 3], allPositions[i * 3 + 1], allPositions[i * 3 + 2]).applyMatrix4(rotY);
      nTemp.set(allNormals[i * 3], allNormals[i * 3 + 1], allNormals[i * 3 + 2]).applyMatrix3(rotN).normalize();
      allPositions[i * 3] = vTemp.x;
      allPositions[i * 3 + 1] = vTemp.y;
      allPositions[i * 3 + 2] = vTemp.z;
      allNormals[i * 3] = nTemp.x;
      allNormals[i * 3 + 1] = nTemp.y;
      allNormals[i * 3 + 2] = nTemp.z;
      if (vTemp.x < minX) minX = vTemp.x; if (vTemp.x > maxX) maxX = vTemp.x;
      if (vTemp.y < minY) minY = vTemp.y; if (vTemp.y > maxY) maxY = vTemp.y;
      if (vTemp.z < minZ) minZ = vTemp.z; if (vTemp.z > maxZ) maxZ = vTemp.z;
    }
  }

  const sizeX = maxX - minX;
  const sizeY = maxY - minY;
  const sizeZ = maxZ - minZ;
  const maxDim = Math.max(sizeX, sizeY, sizeZ, 1e-4);
  const scale = targetSpanMeters / maxDim;
  const cx = (minX + maxX) * 0.5;
  const cz = (minZ + maxZ) * 0.5;
  const baseY = groundAtZero ? minY : (minY + maxY) * 0.5 - (sizeY * 0.35);

  for (let i = 0; i < totalVerts; i++) {
    allPositions[i * 3] = (allPositions[i * 3] - cx) * scale;
    allPositions[i * 3 + 1] = (allPositions[i * 3 + 1] - baseY) * scale;
    allPositions[i * 3 + 2] = (allPositions[i * 3 + 2] - cz) * scale;
  }

  // 若是顶点色单材质模型（如 Parrot/Stork），根据顶点色聚类生成多材质槽以便 Blender 实体视图直接还原绚丽色彩
  let finalMaterials = materials;
  let finalMatIndices = allMatIndices;
  if (materials.length === 1 && gltf.meshes[0]?.primitives[0]?.attributes?.COLOR_0 !== undefined) {
    const palette = [];
    const quantMap = new Map();
    finalMatIndices = [];
    for (let t = 0; t < allIndices.length; t += 3) {
      const vi = allIndices[t];
      const r = allColors[vi * 3];
      const g = allColors[vi * 3 + 1];
      const b = allColors[vi * 3 + 2];
      const key = `${Math.round(r * 12)}_${Math.round(g * 12)}_${Math.round(b * 12)}`;
      if (!quantMap.has(key)) {
        quantMap.set(key, palette.length);
        palette.push({
          name: `Plumage_${palette.length}`,
          color: [r, g, b],
          roughness: 0.62,
          metallic: 0.05,
        });
      }
      finalMatIndices.push(quantMap.get(key));
    }
    if (palette.length > 0) finalMaterials = palette;
  }

  return {
    positions: new Float32Array(allPositions),
    normals: new Float32Array(allNormals),
    colors: new Float32Array(allColors),
    indices: new Uint32Array(allIndices),
    matIndices: finalMatIndices,
    materials: finalMaterials,
    origBoneWeights: allOrigBoneWeights,
    bounds: {
      width: sizeX * scale,
      height: sizeY * scale,
      length: sizeZ * scale,
    },
  };
}

/**
 * 将编译完成的纯净单网格多材质角色 + Rigify 标准骨骼树 + 全部循环动作序列打包输出为标准二进制 .glb 文件
 */
export function writeCleanRiggedGLB(outPath, meshData, boneDefs, skinIndices, skinWeights, clips) {
  // boneDefs: Array<{ name: string, parent: number (-1 for root), worldPivot: [x,y,z] }>
  // 按材质索引将三角面归组为 primitives（共享同一组 POSITION/NORMAL/COLOR_0/JOINTS_0/WEIGHTS_0 顶点缓冲，零冗余体积！）
  const matBuckets = new Map();
  for (let t = 0; t < meshData.matIndices.length; t++) {
    const mIdx = meshData.matIndices[t];
    if (!matBuckets.has(mIdx)) matBuckets.set(mIdx, []);
    matBuckets.get(mIdx).push(
      meshData.indices[t * 3],
      meshData.indices[t * 3 + 1],
      meshData.indices[t * 3 + 2]
    );
  }

  const chunks = [];
  let byteOffset = 0;
  const bufferViews = [];
  const accessors = [];

  const appendBuffer = (typedArr, target = undefined) => {
    const u8 = new Uint8Array(typedArr.buffer, typedArr.byteOffset, typedArr.byteLength);
    const pad = (4 - (u8.byteLength % 4)) % 4;
    chunks.push(u8);
    if (pad > 0) chunks.push(new Uint8Array(pad));
    const bvIdx = bufferViews.length;
    const bv = { buffer: 0, byteOffset, byteLength: u8.byteLength };
    if (target) bv.target = target;
    bufferViews.push(bv);
    byteOffset += u8.byteLength + pad;
    return bvIdx;
  };

  const vCount = meshData.positions.length / 3;
  const posMin = [Infinity, Infinity, Infinity];
  const posMax = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < vCount; i++) {
    for (let k = 0; k < 3; k++) {
      const v = meshData.positions[i * 3 + k];
      if (v < posMin[k]) posMin[k] = v;
      if (v > posMax[k]) posMax[k] = v;
    }
  }

  const posBv = appendBuffer(meshData.positions, 34962);
  const posAcc = accessors.length;
  accessors.push({ bufferView: posBv, componentType: 5126, count: vCount, type: 'VEC3', min: posMin, max: posMax });

  const normBv = appendBuffer(meshData.normals, 34962);
  const normAcc = accessors.length;
  accessors.push({ bufferView: normBv, componentType: 5126, count: vCount, type: 'VEC3' });

  let uvAcc = -1;
  if (meshData.uvs && meshData.uvs.length === vCount * 2) {
    const uvBv = appendBuffer(meshData.uvs, 34962);
    uvAcc = accessors.length;
    accessors.push({ bufferView: uvBv, componentType: 5126, count: vCount, type: 'VEC2' });
  }

  let colAcc = -1;
  if (!meshData.omitVertexColors && meshData.colors && meshData.colors.length === vCount * 3) {
    const colBv = appendBuffer(meshData.colors, 34962);
    colAcc = accessors.length;
    accessors.push({ bufferView: colBv, componentType: 5126, count: vCount, type: 'VEC3' });
  }

  const jntBv = appendBuffer(skinIndices, 34962);
  const jntAcc = accessors.length;
  accessors.push({ bufferView: jntBv, componentType: 5123, count: vCount, type: 'VEC4' });

  const wgtBv = appendBuffer(skinWeights, 34962);
  const wgtAcc = accessors.length;
  accessors.push({ bufferView: wgtBv, componentType: 5126, count: vCount, type: 'VEC4' });

  const primitives = [];
  for (const [mIdx, triList] of matBuckets.entries()) {
    const idxArr = vCount > 65535 ? new Uint32Array(triList) : new Uint16Array(triList);
    const idxBv = appendBuffer(idxArr, 34963);
    const idxAcc = accessors.length;
    accessors.push({
      bufferView: idxBv,
      componentType: vCount > 65535 ? 5125 : 5123,
      count: idxArr.length,
      type: 'SCALAR',
    });
    const primAttrs = {
      POSITION: posAcc,
      NORMAL: normAcc,
      JOINTS_0: jntAcc,
      WEIGHTS_0: wgtAcc,
    };
    if (uvAcc >= 0) primAttrs.TEXCOORD_0 = uvAcc;
    if (colAcc >= 0) primAttrs.COLOR_0 = colAcc;

    primitives.push({
      attributes: primAttrs,
      indices: idxAcc,
      material: mIdx,
    });
  }

  // 构建节点列表：Node 0 = RigRoot (Armature container at [0,0,0]), Node 1 = MeshNode (at [0,0,0]), Node 2..2+B-1 = Clean Rigify Bones!
  const gltfNodes = [
    { name: 'Armature', children: [1] },
    { name: 'CreatureMesh', mesh: 0, skin: 0 },
  ];

  const boneNodeOffset = 2;
  const ibmArray = new Float32Array(boneDefs.length * 16);
  const mTemp = new THREE.Matrix4();

  boneDefs.forEach((b, bIdx) => {
    const nodeIdx = boneNodeOffset + bIdx;
    const pPivot = b.parent >= 0 ? boneDefs[b.parent].worldPivot : [0, 0, 0];
    const localTrans = [
      +(b.worldPivot[0] - pPivot[0]).toFixed(6),
      +(b.worldPivot[1] - pPivot[1]).toFixed(6),
      +(b.worldPivot[2] - pPivot[2]).toFixed(6),
    ];
    gltfNodes.push({
      name: b.name,
      translation: localTrans,
    });

    if (b.parent >= 0) {
      const pNode = gltfNodes[boneNodeOffset + b.parent];
      if (!pNode.children) pNode.children = [];
      pNode.children.push(nodeIdx);
    } else {
      gltfNodes[0].children.push(nodeIdx);
    }

    // 静息旋转均为恒等四元数 [0,0,0,1]，因此 inverseBindMatrix 严格等于平移 (-worldPivot)！
    mTemp.makeTranslation(-b.worldPivot[0], -b.worldPivot[1], -b.worldPivot[2]);
    mTemp.toArray(ibmArray, bIdx * 16);
  });

  const ibmBv = appendBuffer(ibmArray);
  const ibmAcc = accessors.length;
  accessors.push({ bufferView: ibmBv, componentType: 5126, count: boneDefs.length, type: 'MAT4' });

  const boneNameToNodeIdx = new Map();
  boneDefs.forEach((b, bIdx) => boneNameToNodeIdx.set(b.name, boneNodeOffset + bIdx));

  // 序列化全部动作剪辑
  const gltfAnimations = [];
  for (const clip of clips) {
    const samplers = [];
    const channels = [];

    for (const track of clip.tracks) {
      const dotIdx = track.name.lastIndexOf('.');
      const bName = track.name.slice(0, dotIdx);
      const prop = track.name.slice(dotIdx + 1);
      const targetNode = boneNameToNodeIdx.get(bName);
      if (targetNode === undefined) continue;

      const tArr = track.times instanceof Float32Array ? track.times : new Float32Array(track.times);
      const vArr = track.values instanceof Float32Array ? track.values : new Float32Array(track.values);

      let minT = Infinity, maxT = -Infinity;
      for (let i = 0; i < tArr.length; i++) {
        if (tArr[i] < minT) minT = tArr[i];
        if (tArr[i] > maxT) maxT = tArr[i];
      }

      const inBv = appendBuffer(tArr);
      const inAcc = accessors.length;
      accessors.push({
        bufferView: inBv,
        componentType: 5126,
        count: tArr.length,
        type: 'SCALAR',
        min: [minT],
        max: [maxT],
      });

      const outBv = appendBuffer(vArr);
      const outAcc = accessors.length;
      const isRot = prop === 'quaternion';
      accessors.push({
        bufferView: outBv,
        componentType: 5126,
        count: tArr.length,
        type: isRot ? 'VEC4' : 'VEC3',
      });

      const sampIdx = samplers.length;
      samplers.push({ input: inAcc, output: outAcc, interpolation: 'LINEAR' });
      channels.push({
        sampler: sampIdx,
        target: {
          node: targetNode,
          path: isRot ? 'rotation' : prop === 'scale' ? 'scale' : 'translation',
        },
      });
    }

    if (channels.length > 0) {
      gltfAnimations.push({ name: clip.name, samplers, channels });
    }
  }

  let gltfImages = undefined;
  let gltfSamplers = undefined;
  let gltfTextures = undefined;
  if (meshData.embeddedImages && meshData.embeddedImages.length > 0) {
    gltfSamplers = [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }];
    gltfImages = [];
    gltfTextures = [];
    for (const img of meshData.embeddedImages) {
      const imgBv = appendBuffer(img.bytes);
      const imgIdx = gltfImages.length;
      gltfImages.push({ bufferView: imgBv, mimeType: img.mimeType || 'image/jpeg' });
      gltfTextures.push({ sampler: 0, source: imgIdx });
    }
  }

  const gltfJson = {
    asset: { version: '2.0', generator: 'LZM3D Rigify Clean Compiler v3.0' },
    scene: 0,
    scenes: [{ name: 'Scene', nodes: [0] }],
    nodes: gltfNodes,
    meshes: [{ name: 'CreatureMesh', primitives }],
    materials: meshData.materials.map((m) => {
      const pbr = {
        baseColorFactor: [m.color[0], m.color[1], m.color[2], 1.0],
        metallicFactor: m.metallic ?? 0.08,
        roughnessFactor: m.roughness ?? 0.62,
      };
      if (m.baseColorTexIdx !== undefined) pbr.baseColorTexture = { index: m.baseColorTexIdx, texCoord: 0 };
      if (m.ormTexIdx !== undefined) pbr.metallicRoughnessTexture = { index: m.ormTexIdx, texCoord: 0 };
      const matObj = {
        name: m.name,
        doubleSided: m.doubleSided ?? true,
        pbrMetallicRoughness: pbr,
      };
      if (m.normalTexIdx !== undefined) matObj.normalTexture = { index: m.normalTexIdx, texCoord: 0, scale: m.normalScale ?? 0.85 };
      return matObj;
    }),
    ...(gltfSamplers ? { samplers: gltfSamplers } : {}),
    ...(gltfImages ? { images: gltfImages } : {}),
    ...(gltfTextures ? { textures: gltfTextures } : {}),
    skins: [
      {
        name: 'RigifySkeleton',
        inverseBindMatrices: ibmAcc,
        skeleton: boneNodeOffset,
        joints: boneDefs.map((_, i) => boneNodeOffset + i),
      },
    ],
    accessors,
    bufferViews,
    buffers: [{ byteLength: byteOffset }],
    animations: gltfAnimations,
  };

  const jsonStr = JSON.stringify(gltfJson);
  const jsonBytes = Buffer.from(jsonStr, 'utf8');
  const jsonPad = (4 - (jsonBytes.length % 4)) % 4;
  const jsonPaddedLen = jsonBytes.length + jsonPad;

  const totalLen = 12 + 8 + jsonPaddedLen + 8 + byteOffset;
  const outBuf = Buffer.alloc(totalLen);

  // GLB Header
  outBuf.write('glTF', 0, 4, 'utf8');
  outBuf.writeUInt32LE(2, 4);
  outBuf.writeUInt32LE(totalLen, 8);

  // JSON Chunk
  outBuf.writeUInt32LE(jsonPaddedLen, 12);
  outBuf.writeUInt32LE(0x4e4f534a, 16); // 'JSON'
  jsonBytes.copy(outBuf, 20);
  for (let p = 0; p < jsonPad; p++) outBuf[20 + jsonBytes.length + p] = 0x20;

  // BIN Chunk
  const binHeaderPos = 20 + jsonPaddedLen;
  outBuf.writeUInt32LE(byteOffset, binHeaderPos);
  outBuf.writeUInt32LE(0x004e4942, binHeaderPos + 4); // 'BIN\0'

  let cursor = binHeaderPos + 8;
  for (const ch of chunks) {
    Buffer.from(ch.buffer, ch.byteOffset, ch.byteLength).copy(outBuf, cursor);
    cursor += ch.byteLength;
  }

  fs.mkdirSync(outPath.slice(0, outPath.lastIndexOf('/')), { recursive: true });
  fs.writeFileSync(outPath, outBuf);
  return Math.round(outBuf.length / 1024);
}
