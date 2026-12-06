import * as THREE from 'three';

/**
 * LZM3D Blender-5.2 / Unity / UE5 认证级 Kaydara FBX 7.4 Binary (v7400) 导出引擎 v3.0
 * 核心特性：
 * 1. 自动将多材质子图元合并为单一纯净 Mesh 对象 + ByPolygon 多材质槽（导入 Blender 仅 1 个 Armature + 1 个 Mesh，彻底消除放射状黑色关系虚线！）
 * 2. 统一采用标准厘米制 (1m = 100cm, UnitScaleFactor = 1.0) 烘焙世界顶点与骨骼位移，所有节点 Scale 严格恒为 (1,1,1)，彻底根除导入体型过大与蒙皮破面拉伸！
 * 3. 标准 +Y Up / +Z Front 轴向声明，Blender 默认导入自动端正站立于地面 Z=0。
 */

export interface FBXExportOptions {
  modelName: string;
  includeMesh?: boolean;
  inPlace?: boolean;
  fps?: number;
}

type FBXProp =
  | { type: 'C'; value: boolean }
  | { type: 'Y'; value: number }
  | { type: 'I'; value: number }
  | { type: 'F'; value: number }
  | { type: 'D'; value: number }
  | { type: 'L'; value: bigint }
  | { type: 'S'; value: string }
  | { type: 'R'; value: Uint8Array }
  | { type: 'i'; value: Int32Array }
  | { type: 'l'; value: BigInt64Array }
  | { type: 'f'; value: Float32Array }
  | { type: 'd'; value: Float64Array };

interface FBXNode {
  name: string;
  props: FBXProp[];
  children: FBXNode[];
  forceBlock?: boolean;
}

const FBX_SECOND_TICKS = 46186158000n;
const CM_SCALE = 100.0; // 1 Three.js meter = 100 FBX centimeters
const textEncoder = new TextEncoder();

const P = {
  C: (value: boolean): FBXProp => ({ type: 'C', value }),
  Y: (value: number): FBXProp => ({ type: 'Y', value }),
  I: (value: number): FBXProp => ({ type: 'I', value }),
  F: (value: number): FBXProp => ({ type: 'F', value }),
  D: (value: number): FBXProp => ({ type: 'D', value }),
  L: (value: number | bigint): FBXProp => ({ type: 'L', value: typeof value === 'bigint' ? value : BigInt(Math.trunc(value)) }),
  S: (value: string): FBXProp => ({ type: 'S', value }),
  ObjName: (name: string, cls: string): FBXProp => ({ type: 'S', value: `${name}\x00\x01${cls}` }),
  R: (value: Uint8Array): FBXProp => ({ type: 'R', value }),
  i: (value: number[] | Int32Array): FBXProp => ({ type: 'i', value: value instanceof Int32Array ? value : new Int32Array(value) }),
  l: (value: bigint[] | BigInt64Array): FBXProp => ({
    type: 'l',
    value: value instanceof BigInt64Array ? value : BigInt64Array.from(value),
  }),
  f: (value: number[] | Float32Array): FBXProp => ({ type: 'f', value: value instanceof Float32Array ? value : new Float32Array(value) }),
  d: (value: number[] | Float64Array): FBXProp => ({ type: 'd', value: value instanceof Float64Array ? value : new Float64Array(value) }),
};

function N(name: string, props: FBXProp[] = [], children: FBXNode[] = [], forceBlock = false): FBXNode {
  return { name, props, children, forceBlock };
}

class BinaryWriter {
  private buf: Uint8Array;
  private view: DataView;
  public pos = 0;

  constructor(initialCapacity = 512 * 1024) {
    this.buf = new Uint8Array(initialCapacity);
    this.view = new DataView(this.buf.buffer);
  }

  private ensure(extra: number) {
    if (this.pos + extra <= this.buf.length) return;
    let next = this.buf.length * 2;
    while (next < this.pos + extra) next *= 2;
    const nb = new Uint8Array(next);
    nb.set(this.buf);
    this.buf = nb;
    this.view = new DataView(this.buf.buffer);
  }

  writeU8(v: number) {
    this.ensure(1);
    this.view.setUint8(this.pos, v);
    this.pos += 1;
  }
  writeI16(v: number) {
    this.ensure(2);
    this.view.setInt16(this.pos, v, true);
    this.pos += 2;
  }
  writeI32(v: number) {
    this.ensure(4);
    this.view.setInt32(this.pos, v, true);
    this.pos += 4;
  }
  writeU32(v: number) {
    this.ensure(4);
    this.view.setUint32(this.pos, v, true);
    this.pos += 4;
  }
  writeU32At(offset: number, v: number) {
    this.view.setUint32(offset, v, true);
  }
  writeF32(v: number) {
    this.ensure(4);
    this.view.setFloat32(this.pos, v, true);
    this.pos += 4;
  }
  writeF64(v: number) {
    this.ensure(8);
    this.view.setFloat64(this.pos, v, true);
    this.pos += 8;
  }
  writeI64(v: bigint) {
    this.ensure(8);
    this.view.setBigInt64(this.pos, v, true);
    this.pos += 8;
  }
  writeBytes(bytes: Uint8Array) {
    this.ensure(bytes.byteLength);
    this.buf.set(bytes, this.pos);
    this.pos += bytes.byteLength;
  }
  writeZeros(count: number) {
    this.ensure(count);
    this.buf.fill(0, this.pos, this.pos + count);
    this.pos += count;
  }
  toUint8Array(): Uint8Array {
    return this.buf.slice(0, this.pos);
  }
}

function writeProperty(w: BinaryWriter, prop: FBXProp) {
  w.writeU8(prop.type.charCodeAt(0));
  switch (prop.type) {
    case 'C':
      w.writeU8(prop.value ? 1 : 0);
      break;
    case 'Y':
      w.writeI16(prop.value);
      break;
    case 'I':
      w.writeI32(prop.value);
      break;
    case 'F':
      w.writeF32(prop.value);
      break;
    case 'D':
      w.writeF64(prop.value);
      break;
    case 'L':
      w.writeI64(prop.value);
      break;
    case 'S': {
      const bytes = textEncoder.encode(prop.value);
      w.writeU32(bytes.byteLength);
      w.writeBytes(bytes);
      break;
    }
    case 'R': {
      w.writeU32(prop.value.byteLength);
      w.writeBytes(prop.value);
      break;
    }
    case 'i': {
      w.writeU32(prop.value.length);
      w.writeU32(0);
      w.writeU32(prop.value.byteLength);
      for (let i = 0; i < prop.value.length; i++) w.writeI32(prop.value[i]);
      break;
    }
    case 'l': {
      w.writeU32(prop.value.length);
      w.writeU32(0);
      w.writeU32(prop.value.byteLength);
      for (let i = 0; i < prop.value.length; i++) w.writeI64(prop.value[i]);
      break;
    }
    case 'f': {
      w.writeU32(prop.value.length);
      w.writeU32(0);
      w.writeU32(prop.value.byteLength);
      for (let i = 0; i < prop.value.length; i++) w.writeF32(prop.value[i]);
      break;
    }
    case 'd': {
      w.writeU32(prop.value.length);
      w.writeU32(0);
      w.writeU32(prop.value.byteLength);
      for (let i = 0; i < prop.value.length; i++) w.writeF64(prop.value[i]);
      break;
    }
  }
}

function writeNode(w: BinaryWriter, node: FBXNode) {
  const startOffset = w.pos;
  w.writeU32(0);
  w.writeU32(node.props.length);
  const propLenOffset = w.pos;
  w.writeU32(0);

  const nameBytes = textEncoder.encode(node.name);
  w.writeU8(nameBytes.byteLength);
  w.writeBytes(nameBytes);

  const propsStart = w.pos;
  for (const p of node.props) writeProperty(w, p);
  w.writeU32At(propLenOffset, w.pos - propsStart);

  if (node.children.length > 0 || node.forceBlock || node.props.length === 0) {
    for (const child of node.children) writeNode(w, child);
    w.writeZeros(13);
  }

  w.writeU32At(startOffset, w.pos);
}

function serializeFBXBinary(rootNodes: FBXNode[]): Uint8Array {
  const w = new BinaryWriter(1024 * 1024);
  const magic = [
    75, 97, 121, 100, 97, 114, 97, 32, 70, 66, 88, 32, 66, 105, 110, 97, 114, 121, 32, 32, 0x00, 0x1a, 0x00,
  ];
  w.writeBytes(new Uint8Array(magic));
  w.writeU32(7400);

  for (const node of rootNodes) writeNode(w, node);
  w.writeZeros(13);

  const footerId = new Uint8Array([
    0xfa, 0xbc, 0xab, 0x09, 0xd0, 0xc8, 0xd4, 0x66, 0xb1, 0x76, 0xfb, 0x83, 0x1c, 0xf7, 0x26, 0x7e,
  ]);
  w.writeBytes(footerId);
  const pad = 16 - (w.pos % 16);
  if (pad > 0 && pad <= 16) w.writeZeros(pad);
  w.writeU32(0);
  w.writeU32(7400);
  w.writeZeros(120);
  const footerMagic = new Uint8Array([
    0xf8, 0x5a, 0x8c, 0x6a, 0xde, 0xf5, 0xd9, 0x7e, 0xec, 0xe9, 0x0c, 0xe3, 0x75, 0x8f, 0x29, 0x0b,
  ]);
  w.writeBytes(footerMagic);

  return w.toUint8Array();
}

function radToDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

function unwrapAngleDeg(prev: number, current: number): number {
  let diff = current - prev;
  while (diff > 180) {
    current -= 360;
    diff -= 360;
  }
  while (diff < -180) {
    current += 360;
    diff += 360;
  }
  return current;
}

function makeProp70Vec3(name: string, typeStr: string, subType: string, flags: string, x: number, y: number, z: number): FBXNode {
  return N('P', [P.S(name), P.S(typeStr), P.S(subType), P.S(flags), P.D(x), P.D(y), P.D(z)]);
}

function makeProp70Int(name: string, typeStr: string, subType: string, flags: string, val: number): FBXNode {
  return N('P', [P.S(name), P.S(typeStr), P.S(subType), P.S(flags), P.I(val)]);
}

function makeProp70Double(name: string, typeStr: string, subType: string, flags: string, val: number): FBXNode {
  return N('P', [P.S(name), P.S(typeStr), P.S(subType), P.S(flags), P.D(val)]);
}

function extractTextureJpegBytes(tex: THREE.Texture | null | undefined): Uint8Array | null {
  if (!tex || !tex.image || typeof document === 'undefined') return null;
  try {
    const img = tex.image as { naturalWidth?: number; naturalHeight?: number; width?: number; height?: number };
    const w = img.naturalWidth || img.width || 0;
    const h = img.naturalHeight || img.height || 0;
    if (w <= 0 || h <= 0) return null;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(tex.image as CanvasImageSource, 0, 0, w, h);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.90);
    const base64 = dataUrl.split(',')[1];
    if (!base64) return null;
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

/**
 * 将 Three.js 模型与指定动作编译为干净标准的 FBX 7.4 Binary
 */
export function exportClipToFBXBinary(
  sourceRoot: THREE.Object3D,
  clip: THREE.AnimationClip | null,
  options: FBXExportOptions
): Uint8Array {
  const includeMesh = options.includeMesh ?? true;
  const fps = options.fps ?? 30;
  const safeBaseName = (options.modelName || 'Creature').replace(/[^\w\-]/g, '_');

  let nextId = 1000000n;
  const allocId = () => nextId++;

  const objectsChildren: FBXNode[] = [];
  const connectionsChildren: FBXNode[] = [];

  const connectOO = (childId: bigint, parentId: bigint) => {
    connectionsChildren.push(N('C', [P.S('OO'), P.L(childId), P.L(parentId)]));
  };
  const connectOP = (childId: bigint, parentId: bigint, propName: string) => {
    connectionsChildren.push(N('C', [P.S('OP'), P.L(childId), P.L(parentId), P.S(propName)]));
  };

  sourceRoot.updateMatrixWorld(true);

  // 收集骨骼列表与网格列表
  const bones: THREE.Bone[] = [];
  const meshes: THREE.Mesh[] = [];
  sourceRoot.traverse((obj) => {
    if ((obj as THREE.Bone).isBone) bones.push(obj as THREE.Bone);
    else if ((obj as THREE.Mesh).isMesh) meshes.push(obj as THREE.Mesh);
  });

  let modelCount = 0;
  let nodeAttrCount = 0;
  let geomCount = 0;
  let matCount = 0;
  let texCount = 0;
  let videoCount = 0;
  let deformerCount = 0;
  let poseCount = 0;
  let animStackCount = 0;
  let animLayerCount = 0;
  let animCurveNodeCount = 0;
  let animCurveCount = 0;

  // 1. 建立唯一干净的顶层 Armature 容器节点（位于原点 [0,0,0]，Scale = [1,1,1]）
  const armatureId = allocId();
  modelCount++;
  objectsChildren.push(
    N('Model', [P.L(armatureId), P.ObjName(`${safeBaseName}_Armature`, 'Model'), P.S('Null')], [
      N('Version', [P.I(232)]),
      N('Properties70', [], [
        makeProp70Int('RotationActive', 'bool', '', '', 1),
        makeProp70Int('InheritType', 'enum', '', '', 1),
        makeProp70Vec3('Lcl Translation', 'Lcl Translation', '', 'A', 0, 0, 0),
        makeProp70Vec3('Lcl Rotation', 'Lcl Rotation', '', 'A', 0, 0, 0),
        makeProp70Vec3('Lcl Scaling', 'Lcl Scaling', '', 'A', 1, 1, 1),
      ]),
      N('Shading', [P.C(true)]),
      N('Culling', [P.S('CullingOff')]),
    ])
  );
  const armAttrId = allocId();
  nodeAttrCount++;
  objectsChildren.push(
    N('NodeAttribute', [P.L(armAttrId), P.ObjName(`${safeBaseName}_Armature`, 'NodeAttribute'), P.S('Null')], [
      N('TypeFlags', [P.S('Null')]),
    ])
  );
  connectOO(armAttrId, armatureId);
  connectOO(armatureId, 0n);

  // 2. 建立纯净骨骼节点树（全部使用世界厘米位移烘焙，消除任何非均匀或 100x 父级缩放污染！）
  const boneSet = new Set(bones);
  const boneToId = new Map<THREE.Bone, bigint>();
  const boneBindWorldMatCm = new Map<THREE.Bone, THREE.Matrix4>();

  // 计算每根骨骼在静息世界空间（厘米单位，无缩放）下的纯净矩阵
  const getBoneWorldPosCm = (b: THREE.Bone): THREE.Vector3 => {
    const wp = new THREE.Vector3();
    b.getWorldPosition(wp);
    return wp.multiplyScalar(CM_SCALE);
  };
  const getBoneWorldQuat = (b: THREE.Bone): THREE.Quaternion => {
    const wq = new THREE.Quaternion();
    b.getWorldQuaternion(wq);
    return wq.normalize();
  };

  for (const b of bones) {
    const wpCm = getBoneWorldPosCm(b);
    const wq = getBoneWorldQuat(b);
    const matCm = new THREE.Matrix4().compose(wpCm, wq, new THREE.Vector3(1, 1, 1));
    boneBindWorldMatCm.set(b, matCm);
  }

  for (const b of bones) {
    const bId = allocId();
    boneToId.set(b, bId);
    modelCount++;

    const parentBone = b.parent && boneSet.has(b.parent as THREE.Bone) ? (b.parent as THREE.Bone) : null;
    const myMatCm = boneBindWorldMatCm.get(b)!;
    const localMatCm = parentBone
      ? new THREE.Matrix4().multiplyMatrices(boneBindWorldMatCm.get(parentBone)!.clone().invert(), myMatCm)
      : myMatCm.clone();

    const lPos = new THREE.Vector3();
    const lQuat = new THREE.Quaternion();
    const lScl = new THREE.Vector3();
    localMatCm.decompose(lPos, lQuat, lScl);
    const euler = new THREE.Euler().setFromQuaternion(lQuat, 'XYZ');

    const bCleanName = (b.name || 'Bone').replace(/[^\w\-.]/g, '_');

    objectsChildren.push(
      N('Model', [P.L(bId), P.ObjName(bCleanName, 'Model'), P.S('LimbNode')], [
        N('Version', [P.I(232)]),
        N('Properties70', [], [
          makeProp70Int('RotationOrder', 'enum', '', '', 0),
          makeProp70Int('RotationActive', 'bool', '', '', 1),
          makeProp70Int('InheritType', 'enum', '', '', 1),
          makeProp70Vec3('Lcl Translation', 'Lcl Translation', '', 'A', lPos.x, lPos.y, lPos.z),
          makeProp70Vec3(
            'Lcl Rotation',
            'Lcl Rotation',
            '',
            'A',
            radToDeg(euler.x),
            radToDeg(euler.y),
            radToDeg(euler.z)
          ),
          makeProp70Vec3('Lcl Scaling', 'Lcl Scaling', '', 'A', 1, 1, 1),
        ]),
        N('Shading', [P.C(true)]),
        N('Culling', [P.S('CullingOff')]),
      ])
    );

    const attrId = allocId();
    nodeAttrCount++;
    objectsChildren.push(
      N('NodeAttribute', [P.L(attrId), P.ObjName(bCleanName, 'NodeAttribute'), P.S('LimbNode')], [
        N('Properties70', [], [makeProp70Double('Size', 'double', 'Number', '', 3.5)]),
        N('TypeFlags', [P.S('Skeleton')]),
      ])
    );
    connectOO(attrId, bId);

    if (parentBone) {
      connectOO(bId, boneToId.get(parentBone)!);
    } else {
      connectOO(bId, armatureId);
    }
  }

  // 3. 将所有子网格合并为唯一一个纯净 Mesh 节点 + ByPolygon 多材质槽（杜绝 Blender 出现 20+ 碎片物体和黑色虚线！）
  let mergedMeshModelId: bigint | null = null;

  if (includeMesh && meshes.length > 0 && bones.length > 0) {
    const meshModelId = allocId();
    mergedMeshModelId = meshModelId;
    modelCount++;

    objectsChildren.push(
      N('Model', [P.L(meshModelId), P.ObjName(`${safeBaseName}_Mesh`, 'Model'), P.S('Mesh')], [
        N('Version', [P.I(232)]),
        N('Properties70', [], [
          makeProp70Int('RotationActive', 'bool', '', '', 1),
          makeProp70Int('InheritType', 'enum', '', '', 1),
          makeProp70Vec3('Lcl Translation', 'Lcl Translation', '', 'A', 0, 0, 0),
          makeProp70Vec3('Lcl Rotation', 'Lcl Rotation', '', 'A', 0, 0, 0),
          makeProp70Vec3('Lcl Scaling', 'Lcl Scaling', '', 'A', 1, 1, 1),
        ]),
        N('Shading', [P.C(true)]),
        N('Culling', [P.S('CullingOff')]),
      ])
    );
    // Mesh 直接挂在文档根节点 0n 下且原点一致，Blender 导入无多余父子虚线！
    connectOO(meshModelId, 0n);

    const combinedVertsCm: number[] = [];
    const combinedPolyIndices: number[] = [];
    const combinedNormals: number[] = [];
    const combinedUVs: number[] = [];
    let hasAnyUV = false;
    const combinedMatPerTri: number[] = [];
    const boneWeightsPerGlobalBone: Array<{ idxs: number[]; wgts: number[] }> = bones.map(() => ({
      idxs: [],
      wgts: [],
    }));

    const uniqueMaterials: Array<{
      name: string;
      color: THREE.Color;
      diffuseMap?: THREE.Texture | null;
      normalMap?: THREE.Texture | null;
    }> = [];
    const matKeyToSlot = new Map<string, number>();

    const registerMaterial = (mat: THREE.Material | undefined, fallbackIdx: number): number => {
      const stdMat = mat as THREE.MeshStandardMaterial | undefined;
      const col = stdMat?.color ? stdMat.color.clone() : new THREE.Color(0.82, 0.82, 0.82);
      const srgb = col.clone().convertLinearToSRGB();
      const mapUuid = stdMat?.map ? stdMat.map.uuid : 'nomap';
      const key = `${srgb.r.toFixed(3)}_${srgb.g.toFixed(3)}_${srgb.b.toFixed(3)}_${mapUuid}`;
      if (matKeyToSlot.has(key)) return matKeyToSlot.get(key)!;
      const slot = uniqueMaterials.length;
      const cleanMatName = (mat?.name || `Mat_${fallbackIdx}`).replace(/[^\w\-]/g, '_');
      uniqueMaterials.push({
        name: `${cleanMatName}_${slot}`,
        color: srgb,
        diffuseMap: stdMat?.map ?? null,
        normalMap: stdMat?.normalMap ?? null,
      });
      matKeyToSlot.set(key, slot);
      return slot;
    };

    const boneIndexLookup = new Map<THREE.Bone, number>();
    bones.forEach((b, idx) => boneIndexLookup.set(b, idx));

    let globalVertOffset = 0;
    const vTmp = new THREE.Vector3();
    const nTmp = new THREE.Vector3();
    const normMat = new THREE.Matrix3();

    for (let mIdx = 0; mIdx < meshes.length; mIdx++) {
      const mesh = meshes[mIdx];
      const geom = mesh.geometry;
      const posAttr = geom.getAttribute('position');
      if (!posAttr || posAttr.count === 0) continue;

      const normAttr = geom.getAttribute('normal');
      const uvAttr = geom.getAttribute('uv');
      if (uvAttr) hasAnyUV = true;
      const skinIdxAttr = geom.getAttribute('skinIndex');
      const skinWgtAttr = geom.getAttribute('skinWeight');
      const indexAttr = geom.getIndex();

      const isSkinned = (mesh as THREE.SkinnedMesh).isSkinnedMesh && !!(mesh as THREE.SkinnedMesh).skeleton;
      const skel = isSkinned ? (mesh as THREE.SkinnedMesh).skeleton : null;

      // 计算网格在静息绑定态下的世界矩阵（厘米）
      normMat.getNormalMatrix(mesh.matrixWorld);

      const vCount = posAttr.count;
      for (let v = 0; v < vCount; v++) {
        vTmp.set(posAttr.getX(v), posAttr.getY(v), posAttr.getZ(v)).applyMatrix4(mesh.matrixWorld).multiplyScalar(CM_SCALE);
        combinedVertsCm.push(vTmp.x, vTmp.y, vTmp.z);

        if (isSkinned && skel && skinIdxAttr && skinWgtAttr) {
          const bIdxs = [skinIdxAttr.getX(v), skinIdxAttr.getY(v), skinIdxAttr.getZ(v), skinIdxAttr.getW(v)];
          const bWgts = [skinWgtAttr.getX(v), skinWgtAttr.getY(v), skinWgtAttr.getZ(v), skinWgtAttr.getW(v)];
          let wSum = 0;
          for (let k = 0; k < 4; k++) if (bWgts[k] > 1e-5) wSum += bWgts[k];
          if (wSum > 1e-5) {
            for (let k = 0; k < 4; k++) {
              const w = bWgts[k] / wSum;
              const localBone = skel.bones[Math.round(bIdxs[k])];
              const gBoneIdx = localBone ? boneIndexLookup.get(localBone) : undefined;
              if (w > 1e-5 && gBoneIdx !== undefined) {
                boneWeightsPerGlobalBone[gBoneIdx].idxs.push(globalVertOffset + v);
                boneWeightsPerGlobalBone[gBoneIdx].wgts.push(w);
              }
            }
          } else {
            boneWeightsPerGlobalBone[0].idxs.push(globalVertOffset + v);
            boneWeightsPerGlobalBone[0].wgts.push(1.0);
          }
        } else {
          boneWeightsPerGlobalBone[0].idxs.push(globalVertOffset + v);
          boneWeightsPerGlobalBone[0].wgts.push(1.0);
        }
      }

      const matArray = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      const defaultMatSlot = registerMaterial(matArray[0], mIdx);
      const triCount = indexAttr ? Math.floor(indexAttr.count / 3) : Math.floor(vCount / 3);

      for (let t = 0; t < triCount; t++) {
        const i0 = indexAttr ? indexAttr.getX(t * 3) : t * 3;
        const i1 = indexAttr ? indexAttr.getX(t * 3 + 1) : t * 3 + 1;
        const i2 = indexAttr ? indexAttr.getX(t * 3 + 2) : t * 3 + 2;

        const gi0 = globalVertOffset + i0;
        const gi1 = globalVertOffset + i1;
        const gi2 = globalVertOffset + i2;
        combinedPolyIndices.push(gi0, gi1, ~gi2);

        // 查找该三角面所属 geometry group 材质槽
        let matSlot = defaultMatSlot;
        if (geom.groups && geom.groups.length > 0) {
          const idxPos = t * 3;
          const grp = geom.groups.find((g) => idxPos >= g.start && idxPos < g.start + g.count);
          if (grp && grp.materialIndex !== undefined) {
            matSlot = registerMaterial(matArray[grp.materialIndex], grp.materialIndex);
          }
        }
        combinedMatPerTri.push(matSlot);

        const triMat = uniqueMaterials[matSlot];
        const flipUvY = !!(triMat?.diffuseMap && triMat.diffuseMap.flipY === false);

        for (const vi of [i0, i1, i2]) {
          if (normAttr) {
            nTmp.set(normAttr.getX(vi), normAttr.getY(vi), normAttr.getZ(vi)).applyMatrix3(normMat).normalize();
            combinedNormals.push(nTmp.x, nTmp.y, nTmp.z);
          } else {
            combinedNormals.push(0, 1, 0);
          }
          if (uvAttr) {
            const uVal = uvAttr.getX(vi);
            const vVal = flipUvY ? 1.0 - uvAttr.getY(vi) : uvAttr.getY(vi);
            combinedUVs.push(uVal, vVal);
          } else {
            combinedUVs.push(0, 0);
          }
        }
      }

      globalVertOffset += vCount;
    }

    const geomId = allocId();
    geomCount++;
    const layerElementsList: FBXNode[] = [
      N('Version', [P.I(100)]),
      N('LayerElement', [], [N('Type', [P.S('LayerElementNormal')]), N('TypedIndex', [P.I(0)])]),
    ];
    if (hasAnyUV) {
      layerElementsList.push(N('LayerElement', [], [N('Type', [P.S('LayerElementUV')]), N('TypedIndex', [P.I(0)])]));
    }
    layerElementsList.push(N('LayerElement', [], [N('Type', [P.S('LayerElementMaterial')]), N('TypedIndex', [P.I(0)])]));

    const geomChildren: FBXNode[] = [
      N('GeometryVersion', [P.I(124)]),
      N('Vertices', [P.d(combinedVertsCm)]),
      N('PolygonVertexIndex', [P.i(combinedPolyIndices)]),
      N('LayerElementNormal', [P.I(0)], [
        N('Version', [P.I(101)]),
        N('Name', [P.S('')]),
        N('MappingInformationType', [P.S('ByPolygonVertex')]),
        N('ReferenceInformationType', [P.S('Direct')]),
        N('Normals', [P.d(combinedNormals)]),
      ]),
    ];
    if (hasAnyUV) {
      geomChildren.push(
        N('LayerElementUV', [P.I(0)], [
          N('Version', [P.I(101)]),
          N('Name', [P.S('UVMap')]),
          N('MappingInformationType', [P.S('ByPolygonVertex')]),
          N('ReferenceInformationType', [P.S('Direct')]),
          N('UV', [P.d(combinedUVs)]),
        ])
      );
    }
    geomChildren.push(
      N('LayerElementMaterial', [P.I(0)], [
        N('Version', [P.I(101)]),
        N('Name', [P.S('')]),
        N('MappingInformationType', [P.S(uniqueMaterials.length > 1 ? 'ByPolygon' : 'AllSame')]),
        N('ReferenceInformationType', [P.S('IndexToDirect')]),
        N('Materials', [P.i(uniqueMaterials.length > 1 ? combinedMatPerTri : [0])]),
      ]),
      N('Layer', [P.I(0)], layerElementsList)
    );

    objectsChildren.push(
      N('Geometry', [P.L(geomId), P.ObjName(`${safeBaseName}_Geom`, 'Geometry'), P.S('Mesh')], geomChildren)
    );
    connectOO(geomId, meshModelId);

    // 连接所有材质节点（若材质含贴图，自动内嵌二进制 Video + Texture 节点，Blender / UE5 / Unity 导入即自动挂接高清贴图！）
    const emitEmbeddedFBXTexture = (tex: THREE.Texture, matId: bigint, propSlot: string, suffix: string) => {
      const jpgBytes = extractTextureJpegBytes(tex);
      if (!jpgBytes) return;

      const fileName = `${safeBaseName}_${suffix}.jpg`;
      const videoId = allocId();
      videoCount++;
      objectsChildren.push(
        N('Video', [P.L(videoId), P.ObjName(fileName, 'Video'), P.S('Clip')], [
          N('Type', [P.S('Clip')]),
          N('Properties70', [], [
            N('P', [P.S('Path'), P.S('KString'), P.S('XRefUrl'), P.S(''), P.S(fileName)]),
          ]),
          N('UseMipMap', [P.I(0)]),
          N('Filename', [P.S(fileName)]),
          N('RelativeFilename', [P.S(fileName)]),
          N('Content', [P.R(jpgBytes)]),
        ])
      );

      const texObjName = `${safeBaseName}_${suffix}_Tex`;
      const texId = allocId();
      texCount++;
      objectsChildren.push(
        N('Texture', [P.L(texId), P.ObjName(texObjName, 'Texture'), P.S('')], [
          N('Type', [P.S('TextureVideoClip')]),
          N('Version', [P.I(202)]),
          N('TextureName', [P.ObjName(texObjName, 'Texture')]),
          N('Media', [P.ObjName(fileName, 'Video')]),
          N('FileName', [P.S(fileName)]),
          N('RelativeFilename', [P.S(fileName)]),
          N('ModelUVTranslation', [P.D(0), P.D(0)]),
          N('ModelUVScaling', [P.D(1), P.D(1)]),
          N('Texture_Alpha_Source', [P.S('None')]),
          N('Cropping', [P.I(0), P.I(0), P.I(0), P.I(0)]),
          N('Properties70', [], [
            makeProp70Int('UseMaterial', 'bool', '', '', 1),
            N('P', [P.S('UVSet'), P.S('KString'), P.S(''), P.S(''), P.S('UVMap')]),
          ]),
        ])
      );

      connectOO(videoId, texId);
      connectOP(texId, matId, propSlot);
    };

    for (const uMat of uniqueMaterials) {
      const matId = allocId();
      matCount++;
      objectsChildren.push(
        N('Material', [P.L(matId), P.ObjName(uMat.name, 'Material'), P.S('')], [
          N('Version', [P.I(102)]),
          N('ShadingModel', [P.S('phong')]),
          N('MultiLayer', [P.I(0)]),
          N('Properties70', [], [
            makeProp70Vec3('DiffuseColor', 'Color', '', 'A', uMat.color.r, uMat.color.g, uMat.color.b),
            makeProp70Double('Shininess', 'double', 'Number', '', 12.0),
          ]),
        ])
      );
      connectOO(matId, meshModelId);

      if (uMat.diffuseMap) {
        emitEmbeddedFBXTexture(uMat.diffuseMap, matId, 'DiffuseColor', 'BaseColor');
      }
      if (uMat.normalMap) {
        emitEmbeddedFBXTexture(uMat.normalMap, matId, 'NormalMap', 'Normal');
      }
    }

    // 构建无缩放污染的纯净 Skin Deformer 与骨骼 Cluster（Mesh 位于恒等世界矩阵，Transform = Identity，TransformLink = boneBindWorldMatCm！）
    const skinDeformerId = allocId();
    deformerCount++;
    objectsChildren.push(
      N('Deformer', [P.L(skinDeformerId), P.ObjName(`${safeBaseName}_Skin`, 'Deformer'), P.S('Skin')], [
        N('Version', [P.I(101)]),
        N('Link_DeformAcuracy', [P.D(50.0)]),
      ])
    );
    connectOO(skinDeformerId, geomId);

    const identityArr = Array.from(new THREE.Matrix4().elements);

    for (let bIdx = 0; bIdx < bones.length; bIdx++) {
      const b = bones[bIdx];
      const bModelId = boneToId.get(b)!;
      const bw = boneWeightsPerGlobalBone[bIdx];
      const clusterId = allocId();
      deformerCount++;

      const tLinkArr = Array.from(boneBindWorldMatCm.get(b)!.elements);
      const clusterChildren: FBXNode[] = [
        N('Version', [P.I(100)]),
        N('UserData', [P.S(''), P.S('')]),
      ];
      if (bw.idxs.length > 0) {
        clusterChildren.push(N('Indexes', [P.i(bw.idxs)]));
        clusterChildren.push(N('Weights', [P.d(bw.wgts)]));
      }
      clusterChildren.push(N('Transform', [P.d(identityArr)]));
      clusterChildren.push(N('TransformLink', [P.d(tLinkArr)]));

      objectsChildren.push(
        N('Deformer', [P.L(clusterId), P.ObjName(`Cluster_${b.name}`, 'SubDeformer'), P.S('Cluster')], clusterChildren)
      );
      connectOO(clusterId, skinDeformerId);
      connectOO(bModelId, clusterId);
    }

    // 写入标准 BindPose 节点供 Blender / Unreal 严格校验绑定静息矩阵
    const poseId = allocId();
    poseCount++;
    const poseNodes: FBXNode[] = [
      N('PoseNode', [], [N('Node', [P.L(meshModelId)]), N('Matrix', [P.d(identityArr)])]),
      N('PoseNode', [], [N('Node', [P.L(armatureId)]), N('Matrix', [P.d(identityArr)])]),
    ];
    for (const b of bones) {
      poseNodes.push(
        N('PoseNode', [], [
          N('Node', [P.L(boneToId.get(b)!)]),
          N('Matrix', [P.d(Array.from(boneBindWorldMatCm.get(b)!.elements))]),
        ])
      );
    }
    objectsChildren.push(
      N('Pose', [P.L(poseId), P.ObjName('BindPose', 'Pose'), P.S('BindPose')], [
        N('Type', [P.S('BindPose')]),
        N('Version', [P.I(100)]),
        N('NbPoseNodes', [P.I(poseNodes.length)]),
        ...poseNodes,
      ])
    );
  }

  // 4. 采样并导出骨骼动画关键帧（位移严格换算为厘米 * CM_SCALE）
  let durationSec = 0;
  let clipCleanName = 'Take_001';

  if (clip && clip.duration > 0 && bones.length > 0) {
    durationSec = clip.duration;
    clipCleanName = (clip.name || 'Animation').replace(/[^\w\-.]/g, '_');

    const stackId = allocId();
    const layerId = allocId();
    animStackCount++;
    animLayerCount++;

    const stopTicks = BigInt(Math.round(durationSec * Number(FBX_SECOND_TICKS)));
    objectsChildren.push(
      N('AnimationStack', [P.L(stackId), P.ObjName(clipCleanName, 'AnimStack'), P.S('')], [
        N('Properties70', [], [
          N('P', [P.S('LocalStop'), P.S('KTime'), P.S('Time'), P.S(''), P.L(stopTicks)]),
          N('P', [P.S('ReferenceStop'), P.S('KTime'), P.S('Time'), P.S(''), P.L(stopTicks)]),
        ]),
      ])
    );
    objectsChildren.push(N('AnimationLayer', [P.L(layerId), P.ObjName('BaseLayer', 'AnimLayer'), P.S('')], [], true));
    connectOO(layerId, stackId);

    const totalFrames = Math.max(2, Math.ceil(durationSec * fps) + 1);
    const sampleTimes: number[] = [];
    const keyTimeTicks = new BigInt64Array(totalFrames);
    for (let f = 0; f < totalFrames; f++) {
      const t = Math.min(durationSec, (f / (totalFrames - 1)) * durationSec);
      sampleTimes.push(t);
      keyTimeTicks[f] = BigInt(Math.round(t * Number(FBX_SECOND_TICKS)));
    }

    const savedState = new Map<THREE.Bone, { pos: THREE.Vector3; quat: THREE.Quaternion; scl: THREE.Vector3 }>();
    for (const b of bones) {
      savedState.set(b, { pos: b.position.clone(), quat: b.quaternion.clone(), scl: b.scale.clone() });
    }

    const sampledPos = new Map<THREE.Bone, { x: Float32Array; y: Float32Array; z: Float32Array }>();
    const sampledRot = new Map<THREE.Bone, { x: Float32Array; y: Float32Array; z: Float32Array }>();

    for (const b of bones) {
      sampledPos.set(b, {
        x: new Float32Array(totalFrames),
        y: new Float32Array(totalFrames),
        z: new Float32Array(totalFrames),
      });
      sampledRot.set(b, {
        x: new Float32Array(totalFrames),
        y: new Float32Array(totalFrames),
        z: new Float32Array(totalFrames),
      });
    }

    const tempMixer = new THREE.AnimationMixer(sourceRoot);
    const action = tempMixer.clipAction(clip);
    action.play();

    const tempEuler = new THREE.Euler(0, 0, 0, 'XYZ');
    const lPos = new THREE.Vector3();
    const lQuat = new THREE.Quaternion();
    const lScl = new THREE.Vector3();

    for (let f = 0; f < totalFrames; f++) {
      for (const [b, st] of savedState.entries()) {
        b.position.copy(st.pos);
        b.quaternion.copy(st.quat);
        b.scale.copy(st.scl);
      }
      // 末帧严格采样 t=0 姿态，确保导出至 Blender 的 FBX 动画帧首尾 100% 闭合无缝循环！
      tempMixer.setTime(f === totalFrames - 1 ? 0 : sampleTimes[f]);
      sourceRoot.updateMatrixWorld(true);

      const frameWorldCm = new Map<THREE.Bone, THREE.Matrix4>();
      for (const b of bones) {
        const wp = getBoneWorldPosCm(b);
        const wq = getBoneWorldQuat(b);
        frameWorldCm.set(b, new THREE.Matrix4().compose(wp, wq, new THREE.Vector3(1, 1, 1)));
      }

      for (const b of bones) {
        const parentBone = b.parent && boneSet.has(b.parent as THREE.Bone) ? (b.parent as THREE.Bone) : null;
        const myW = frameWorldCm.get(b)!;
        const locM = parentBone
          ? new THREE.Matrix4().multiplyMatrices(frameWorldCm.get(parentBone)!.clone().invert(), myW)
          : myW;
        locM.decompose(lPos, lQuat, lScl);

        const pRec = sampledPos.get(b)!;
        const rRec = sampledRot.get(b)!;
        pRec.x[f] = lPos.x;
        pRec.y[f] = lPos.y;
        pRec.z[f] = lPos.z;

        tempEuler.setFromQuaternion(lQuat, 'XYZ');
        let rx = radToDeg(tempEuler.x);
        let ry = radToDeg(tempEuler.y);
        let rz = radToDeg(tempEuler.z);
        if (f > 0) {
          rx = unwrapAngleDeg(rRec.x[f - 1], rx);
          ry = unwrapAngleDeg(rRec.y[f - 1], ry);
          rz = unwrapAngleDeg(rRec.z[f - 1], rz);
        }
        rRec.x[f] = rx;
        rRec.y[f] = ry;
        rRec.z[f] = rz;
      }
    }

    tempMixer.stopAllAction();
    tempMixer.uncacheRoot(sourceRoot);
    for (const [b, st] of savedState.entries()) {
      b.position.copy(st.pos);
      b.quaternion.copy(st.quat);
      b.scale.copy(st.scl);
    }
    sourceRoot.updateMatrixWorld(true);

    const emitTRSChannel = (
      targetModelId: bigint,
      channelTag: 'T' | 'R',
      propBindingName: 'Lcl Translation' | 'Lcl Rotation',
      curves: { x: Float32Array; y: Float32Array; z: Float32Array }
    ) => {
      const cnId = allocId();
      animCurveNodeCount++;
      objectsChildren.push(
        N('AnimationCurveNode', [P.L(cnId), P.ObjName(channelTag, 'AnimCurveNode'), P.S('')], [
          N('Properties70', [], [
            makeProp70Double('d|X', 'Number', '', 'A', curves.x[0]),
            makeProp70Double('d|Y', 'Number', '', 'A', curves.y[0]),
            makeProp70Double('d|Z', 'Number', '', 'A', curves.z[0]),
          ]),
        ])
      );
      connectOO(cnId, layerId);
      connectOP(cnId, targetModelId, propBindingName);

      for (const [axisProp, values] of [
        ['d|X', curves.x],
        ['d|Y', curves.y],
        ['d|Z', curves.z],
      ] as const) {
        const curveId = allocId();
        animCurveCount++;
        objectsChildren.push(
          N('AnimationCurve', [P.L(curveId), P.ObjName('', 'AnimCurve'), P.S('')], [
            N('Default', [P.D(values[0])]),
            N('KeyVer', [P.I(4008)]),
            N('KeyTime', [P.l(keyTimeTicks)]),
            N('KeyValueFloat', [P.f(values)]),
            N('KeyAttrFlags', [P.i([264])]),
            N('KeyAttrDataFloat', [P.f([0, 0, 0, 0])]),
            N('KeyAttrRefCount', [P.i([totalFrames])]),
          ])
        );
        connectOP(curveId, cnId, axisProp);
      }
    };

    for (const b of bones) {
      const targetId = boneToId.get(b)!;
      emitTRSChannel(targetId, 'T', 'Lcl Translation', sampledPos.get(b)!);
      emitTRSChannel(targetId, 'R', 'Lcl Rotation', sampledRot.get(b)!);
    }
  }

  // 5. 文档头与全局厘米制标准轴向设置 (UnitScaleFactor = 1.0)
  const now = new Date();
  const headerExt = N('FBXHeaderExtension', [], [
    N('FBXHeaderVersion', [P.I(1003)]),
    N('FBXVersion', [P.I(7400)]),
    N('EncryptionType', [P.I(0)]),
    N('CreationTimeStamp', [], [
      N('Version', [P.I(1000)]),
      N('Year', [P.I(now.getUTCFullYear())]),
      N('Month', [P.I(now.getUTCMonth() + 1)]),
      N('Day', [P.I(now.getUTCDate())]),
      N('Hour', [P.I(now.getUTCHours())]),
      N('Minute', [P.I(now.getUTCMinutes())]),
      N('Second', [P.I(now.getUTCSeconds())]),
      N('Millisecond', [P.I(now.getUTCMilliseconds())]),
    ]),
    N('Creator', [P.S('LZM3D Clean Rigify FBX 7.4 Exporter v3.0')]),
  ]);

  const globalSettings = N('GlobalSettings', [], [
    N('Version', [P.I(1000)]),
    N('Properties70', [], [
      makeProp70Int('UpAxis', 'int', 'Integer', '', 1),
      makeProp70Int('UpAxisSign', 'int', 'Integer', '', 1),
      makeProp70Int('FrontAxis', 'int', 'Integer', '', 2),
      makeProp70Int('FrontAxisSign', 'int', 'Integer', '', 1),
      makeProp70Int('CoordAxis', 'int', 'Integer', '', 0),
      makeProp70Int('CoordAxisSign', 'int', 'Integer', '', 1),
      makeProp70Int('OriginalUpAxis', 'int', 'Integer', '', 1),
      makeProp70Int('OriginalUpAxisSign', 'int', 'Integer', '', 1),
      makeProp70Double('UnitScaleFactor', 'double', 'Number', '', 1.0),
      makeProp70Double('OriginalUnitScaleFactor', 'double', 'Number', '', 1.0),
      makeProp70Int('TimeMode', 'enum', '', '', fps === 60 ? 6 : 11),
      N('P', [P.S('TimeSpanStart'), P.S('KTime'), P.S('Time'), P.S(''), P.L(0n)]),
      N('P', [
        P.S('TimeSpanStop'),
        P.S('KTime'),
        P.S('Time'),
        P.S(''),
        P.L(BigInt(Math.round(durationSec * Number(FBX_SECOND_TICKS)))),
      ]),
    ]),
  ]);

  const documents = N('Documents', [], [
    N('Count', [P.I(1)]),
    N('Document', [P.L(900000n), P.S('Scene'), P.S('Scene')], [
      N('Properties70', [], [
        N('P', [P.S('SourceObject'), P.S('object'), P.S(''), P.S('')]),
        N('P', [P.S('ActiveAnimStackName'), P.S('KString'), P.S(''), P.S(''), P.S(clip ? clipCleanName : '')]),
      ]),
      N('RootNode', [P.L(0n)]),
    ]),
  ]);

  const references = N('References', [], [], true);

  const defNodes: FBXNode[] = [
    N('ObjectType', [P.S('GlobalSettings')], [N('Count', [P.I(1)])]),
    N('ObjectType', [P.S('Model')], [N('Count', [P.I(modelCount)])]),
  ];
  if (nodeAttrCount > 0) defNodes.push(N('ObjectType', [P.S('NodeAttribute')], [N('Count', [P.I(nodeAttrCount)])]));
  if (geomCount > 0) defNodes.push(N('ObjectType', [P.S('Geometry')], [N('Count', [P.I(geomCount)])]));
  if (matCount > 0) defNodes.push(N('ObjectType', [P.S('Material')], [N('Count', [P.I(matCount)])]));
  if (texCount > 0) defNodes.push(N('ObjectType', [P.S('Texture')], [N('Count', [P.I(texCount)])]));
  if (videoCount > 0) defNodes.push(N('ObjectType', [P.S('Video')], [N('Count', [P.I(videoCount)])]));
  if (deformerCount > 0) defNodes.push(N('ObjectType', [P.S('Deformer')], [N('Count', [P.I(deformerCount)])]));
  if (poseCount > 0) defNodes.push(N('ObjectType', [P.S('Pose')], [N('Count', [P.I(poseCount)])]));
  if (animStackCount > 0) defNodes.push(N('ObjectType', [P.S('AnimationStack')], [N('Count', [P.I(animStackCount)])]));
  if (animLayerCount > 0) defNodes.push(N('ObjectType', [P.S('AnimationLayer')], [N('Count', [P.I(animLayerCount)])]));
  if (animCurveNodeCount > 0)
    defNodes.push(N('ObjectType', [P.S('AnimationCurveNode')], [N('Count', [P.I(animCurveNodeCount)])]));
  if (animCurveCount > 0) defNodes.push(N('ObjectType', [P.S('AnimationCurve')], [N('Count', [P.I(animCurveCount)])]));

  const totalObjCount =
    1 +
    modelCount +
    nodeAttrCount +
    geomCount +
    matCount +
    texCount +
    videoCount +
    deformerCount +
    poseCount +
    animStackCount +
    animLayerCount +
    animCurveNodeCount +
    animCurveCount;

  const definitions = N('Definitions', [], [
    N('Version', [P.I(100)]),
    N('Count', [P.I(totalObjCount)]),
    ...defNodes,
  ]);

  void mergedMeshModelId;

  const objects = N('Objects', [], objectsChildren, true);
  const connections = N('Connections', [], connectionsChildren, true);

  return serializeFBXBinary([headerExt, globalSettings, documents, references, definitions, objects, connections]);
}

export function triggerBlobDownload(bytes: Uint8Array | Blob, filename: string) {
  const blob = bytes instanceof Blob ? bytes : new Blob([bytes as BlobPart], { type: 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
