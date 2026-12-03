import * as THREE from 'three';

/**
 * LZM3D 原生 Kaydara FBX 7.4 Binary (v7400) 导出引擎
 * 支持将任意 Three.js 动物骨骼层级 (Skeleton/Bones)、蒙皮网格 (SkinnedMesh) 与动作剪辑 (AnimationClip)
 * 实时编译为标准二进制 .fbx 文件，兼容 Blender、Unity、Unreal Engine 与 Maya 导入。
 */

export interface FBXExportOptions {
  /** 导出文件名标识（不含后缀） */
  modelName: string;
  /** 是否包含蒙皮模型网格（With Skin vs Without Skin 纯骨骼动画） */
  includeMesh?: boolean;
  /** 是否锁定根骨骼水平位移（In-Place 原地动作 vs Root Motion） */
  inPlace?: boolean;
  /** 动作采样帧率（默认 30 FPS） */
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
      w.writeU32(0); // raw uncompressed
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
  w.writeU32(0); // placeholder for endOffset
  w.writeU32(node.props.length);
  const propLenOffset = w.pos;
  w.writeU32(0); // placeholder for propertyListLen

  const nameBytes = textEncoder.encode(node.name);
  w.writeU8(nameBytes.byteLength);
  w.writeBytes(nameBytes);

  const propsStart = w.pos;
  for (const p of node.props) {
    writeProperty(w, p);
  }
  const propsEnd = w.pos;
  w.writeU32At(propLenOffset, propsEnd - propsStart);

  if (node.children.length > 0 || node.forceBlock || node.props.length === 0) {
    for (const child of node.children) {
      writeNode(w, child);
    }
    // 13-byte NULL sentinel record
    w.writeZeros(13);
  }

  w.writeU32At(startOffset, w.pos);
}

function serializeFBXBinary(rootNodes: FBXNode[]): Uint8Array {
  const w = new BinaryWriter(1024 * 1024);

  // 27-byte Kaydara FBX Binary Header (v7400)
  const magic = [
    75, 97, 121, 100, 97, 114, 97, 32, 70, 66, 88, 32, 66, 105, 110, 97, 114, 121, 32, 32, 0x00, 0x1a, 0x00,
  ];
  w.writeBytes(new Uint8Array(magic));
  w.writeU32(7400);

  for (const node of rootNodes) {
    writeNode(w, node);
  }

  // File-level 13-byte NULL sentinel
  w.writeZeros(13);

  // Standard FBX 7.4 footer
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

function matrix4ToArray(m: THREE.Matrix4): number[] {
  // Three.js Matrix4.elements is column-major, matching FBX 4x4 matrix storage order
  return Array.from(m.elements);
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

/**
 * 将已克隆或原始的 Three.js 模型根节点与指定动作导出为二进制 FBX 字节流
 */
export function exportClipToFBXBinary(
  sourceRoot: THREE.Object3D,
  clip: THREE.AnimationClip | null,
  options: FBXExportOptions
): Uint8Array {
  const includeMesh = options.includeMesh ?? true;
  const inPlace = options.inPlace ?? false;
  const fps = options.fps ?? 30;

  // 递增唯一 64-bit ID 生成器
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

  // 更新初始世界矩阵（Bind Pose）
  sourceRoot.updateMatrixWorld(true);

  // 收集层级中所有需要的节点（排除纯视觉辅助对象，如果 !includeMesh 则跳过 Mesh 但保留其父级骨骼变换节点）
  const nodeToModelId = new Map<THREE.Object3D, bigint>();
  const allHierarchyNodes: THREE.Object3D[] = [];
  const skinnedMeshes: THREE.SkinnedMesh[] = [];
  const staticMeshes: THREE.Mesh[] = [];

  sourceRoot.traverse((obj) => {
    if ((obj as THREE.SkinnedMesh).isSkinnedMesh) {
      if (includeMesh) skinnedMeshes.push(obj as THREE.SkinnedMesh);
    } else if ((obj as THREE.Mesh).isMesh) {
      if (includeMesh) staticMeshes.push(obj as THREE.Mesh);
    }
    allHierarchyNodes.push(obj);
  });

  // 找出所有顶层根骨骼：若存在多个并列 IK 根关节（如 Body + IKBackLeg + IKFrontLeg），已是原生原地动画，绝不单独篡改单根骨骼坐标
  const topBones = allHierarchyNodes.filter(
    (obj) => (obj as THREE.Bone).isBone && !(obj.parent && (obj.parent as THREE.Bone).isBone)
  ) as THREE.Bone[];
  const primaryRootBone: THREE.Bone | null = topBones.length === 1 ? topBones[0] : null;

  let modelCount = 0;
  let nodeAttrCount = 0;
  let geomCount = 0;
  let matCount = 0;
  let deformerCount = 0;
  let animStackCount = 0;
  let animLayerCount = 0;
  let animCurveNodeCount = 0;
  let animCurveCount = 0;

  // 1. 构建所有层级节点（Null / LimbNode / Mesh Model）
  const usedNames = new Map<string, number>();
  const uniqueNodeName = (raw: string, fallback: string) => {
    const clean = (raw || fallback).replace(/[^\w\-_.]/g, '_');
    const c = usedNames.get(clean) ?? 0;
    usedNames.set(clean, c + 1);
    return c === 0 ? clean : `${clean}_${c}`;
  };

  const objCleanNames = new Map<THREE.Object3D, string>();

  for (const obj of allHierarchyNodes) {
    const isMesh = (obj as THREE.Mesh).isMesh;
    if (isMesh && !includeMesh) continue;

    const isBone = (obj as THREE.Bone).isBone;
    const modelId = allocId();
    nodeToModelId.set(obj, modelId);
    modelCount++;

    const name = uniqueNodeName(obj.name, isBone ? 'Bone' : isMesh ? 'Mesh' : 'Node');
    objCleanNames.set(obj, name);

    const modelSubType = isBone ? 'LimbNode' : isMesh ? 'Mesh' : 'Null';
    const euler = new THREE.Euler().setFromQuaternion(obj.quaternion, 'XYZ');

    const props70Children: FBXNode[] = [
      makeProp70Int('RotationOrder', 'enum', '', '', 0),
      makeProp70Int('RotationActive', 'bool', '', '', 1),
      makeProp70Int('InheritType', 'enum', '', '', 1),
      makeProp70Vec3('Lcl Translation', 'Lcl Translation', '', 'A', obj.position.x, obj.position.y, obj.position.z),
      makeProp70Vec3(
        'Lcl Rotation',
        'Lcl Rotation',
        '',
        'A',
        radToDeg(euler.x),
        radToDeg(euler.y),
        radToDeg(euler.z)
      ),
      makeProp70Vec3('Lcl Scaling', 'Lcl Scaling', '', 'A', obj.scale.x, obj.scale.y, obj.scale.z),
    ];

    objectsChildren.push(
      N('Model', [P.L(modelId), P.ObjName(name, 'Model'), P.S(modelSubType)], [
        N('Version', [P.I(232)]),
        N('Properties70', [], props70Children, true),
        N('Shading', [P.C(true)]),
        N('Culling', [P.S('CullingOff')]),
      ])
    );

    if (isBone || (!isMesh && obj !== sourceRoot)) {
      const attrId = allocId();
      nodeAttrCount++;
      const attrType = isBone ? 'LimbNode' : 'Null';
      objectsChildren.push(
        N('NodeAttribute', [P.L(attrId), P.ObjName(name, 'NodeAttribute'), P.S(attrType)], [
          N('TypeFlags', [P.S(isBone ? 'Skeleton' : 'Null')]),
        ])
      );
      connectOO(attrId, modelId);
    }
  }

  // 连接父子层级关系（根节点连接到 0n Document Root）
  for (const [obj, modelId] of nodeToModelId.entries()) {
    if (obj === sourceRoot || !obj.parent) {
      connectOO(modelId, 0n);
    } else {
      // 向上查找最近已导出的父节点
      let p: THREE.Object3D | null = obj.parent;
      while (p && !nodeToModelId.has(p)) {
        p = p.parent;
      }
      connectOO(modelId, p ? nodeToModelId.get(p)! : 0n);
    }
  }

  // 2. 构建材质、网格几何体 (Geometry) 与蒙皮变形器 (Skin & Cluster Deformer)
  if (includeMesh) {
    const allExportMeshes: THREE.Mesh[] = [...skinnedMeshes, ...staticMeshes];

    for (const mesh of allExportMeshes) {
      const meshModelId = nodeToModelId.get(mesh);
      if (!meshModelId) continue;

      const geom = mesh.geometry;
      const posAttr = geom.getAttribute('position');
      if (!posAttr || posAttr.count === 0) continue;

      const meshName = objCleanNames.get(mesh) || 'AnimalMesh';
      const geomId = allocId();
      geomCount++;

      // 顶点数组 (x, y, z)
      const vertexCount = posAttr.count;
      const vertices = new Float64Array(vertexCount * 3);
      for (let i = 0; i < vertexCount; i++) {
        vertices[i * 3] = posAttr.getX(i);
        vertices[i * 3 + 1] = posAttr.getY(i);
        vertices[i * 3 + 2] = posAttr.getZ(i);
      }

      // 三角面索引数组 (FBX 规定每个多边形最后一个顶点用按位取反 ~idx 标记结束)
      const indexAttr = geom.getIndex();
      const triCount = indexAttr ? Math.floor(indexAttr.count / 3) : Math.floor(vertexCount / 3);
      const polyIndices = new Int32Array(triCount * 3);
      for (let t = 0; t < triCount; t++) {
        const i0 = indexAttr ? indexAttr.getX(t * 3) : t * 3;
        const i1 = indexAttr ? indexAttr.getX(t * 3 + 1) : t * 3 + 1;
        const i2 = indexAttr ? indexAttr.getX(t * 3 + 2) : t * 3 + 2;
        polyIndices[t * 3] = i0;
        polyIndices[t * 3 + 1] = i1;
        polyIndices[t * 3 + 2] = ~i2;
      }

      const geomChildren: FBXNode[] = [
        N('GeometryVersion', [P.I(124)]),
        N('Vertices', [P.d(vertices)]),
        N('PolygonVertexIndex', [P.i(polyIndices)]),
      ];

      // 法线层
      const normAttr = geom.getAttribute('normal');
      if (normAttr && normAttr.count === vertexCount) {
        const normals = new Float64Array(triCount * 9);
        for (let t = 0; t < triCount; t++) {
          const idxs = [
            indexAttr ? indexAttr.getX(t * 3) : t * 3,
            indexAttr ? indexAttr.getX(t * 3 + 1) : t * 3 + 1,
            indexAttr ? indexAttr.getX(t * 3 + 2) : t * 3 + 2,
          ];
          for (let k = 0; k < 3; k++) {
            const vi = idxs[k];
            const base = (t * 3 + k) * 3;
            normals[base] = normAttr.getX(vi);
            normals[base + 1] = normAttr.getY(vi);
            normals[base + 2] = normAttr.getZ(vi);
          }
        }
        geomChildren.push(
          N('LayerElementNormal', [P.I(0)], [
            N('Version', [P.I(101)]),
            N('Name', [P.S('')]),
            N('MappingInformationType', [P.S('ByPolygonVertex')]),
            N('ReferenceInformationType', [P.S('Direct')]),
            N('Normals', [P.d(normals)]),
          ])
        );
      }

      // UV 层
      const uvAttr = geom.getAttribute('uv');
      if (uvAttr && uvAttr.count === vertexCount) {
        const uvs = new Float64Array(vertexCount * 2);
        for (let i = 0; i < vertexCount; i++) {
          uvs[i * 2] = uvAttr.getX(i);
          uvs[i * 2 + 1] = uvAttr.getY(i);
        }
        const uvIndex = new Int32Array(triCount * 3);
        for (let t = 0; t < triCount; t++) {
          uvIndex[t * 3] = indexAttr ? indexAttr.getX(t * 3) : t * 3;
          uvIndex[t * 3 + 1] = indexAttr ? indexAttr.getX(t * 3 + 1) : t * 3 + 1;
          uvIndex[t * 3 + 2] = indexAttr ? indexAttr.getX(t * 3 + 2) : t * 3 + 2;
        }
        geomChildren.push(
          N('LayerElementUV', [P.I(0)], [
            N('Version', [P.I(101)]),
            N('Name', [P.S('UVMap')]),
            N('MappingInformationType', [P.S('ByPolygonVertex')]),
            N('ReferenceInformationType', [P.S('IndexToDirect')]),
            N('UV', [P.d(uvs)]),
            N('UVIndex', [P.i(uvIndex)]),
          ])
        );
      }

      // 顶点色层（支持低多边形调色盘动物模型色彩还原）
      const colorAttr = geom.getAttribute('color');
      if (colorAttr && colorAttr.count === vertexCount) {
        const colors = new Float64Array(triCount * 12);
        for (let t = 0; t < triCount; t++) {
          const idxs = [
            indexAttr ? indexAttr.getX(t * 3) : t * 3,
            indexAttr ? indexAttr.getX(t * 3 + 1) : t * 3 + 1,
            indexAttr ? indexAttr.getX(t * 3 + 2) : t * 3 + 2,
          ];
          for (let k = 0; k < 3; k++) {
            const vi = idxs[k];
            const base = (t * 3 + k) * 4;
            colors[base] = colorAttr.getX(vi);
            colors[base + 1] = colorAttr.getY(vi);
            colors[base + 2] = colorAttr.getZ(vi);
            colors[base + 3] = colorAttr.itemSize >= 4 ? colorAttr.getW(vi) : 1.0;
          }
        }
        geomChildren.push(
          N('LayerElementColor', [P.I(0)], [
            N('Version', [P.I(101)]),
            N('Name', [P.S('Col')]),
            N('MappingInformationType', [P.S('ByPolygonVertex')]),
            N('ReferenceInformationType', [P.S('Direct')]),
            N('Colors', [P.d(colors)]),
          ])
        );
      }

      // 材质层
      geomChildren.push(
        N('LayerElementMaterial', [P.I(0)], [
          N('Version', [P.I(101)]),
          N('Name', [P.S('')]),
          N('MappingInformationType', [P.S('AllSame')]),
          N('ReferenceInformationType', [P.S('IndexToDirect')]),
          N('Materials', [P.i([0])]),
        ])
      );

      // Layer 汇总表
      const layerElements: FBXNode[] = [];
      if (normAttr) {
        layerElements.push(N('LayerElement', [], [N('Type', [P.S('LayerElementNormal')]), N('TypedIndex', [P.I(0)])]));
      }
      if (uvAttr) {
        layerElements.push(N('LayerElement', [], [N('Type', [P.S('LayerElementUV')]), N('TypedIndex', [P.I(0)])]));
      }
      if (colorAttr) {
        layerElements.push(N('LayerElement', [], [N('Type', [P.S('LayerElementColor')]), N('TypedIndex', [P.I(0)])]));
      }
      layerElements.push(
        N('LayerElement', [], [N('Type', [P.S('LayerElementMaterial')]), N('TypedIndex', [P.I(0)])])
      );
      geomChildren.push(N('Layer', [P.I(0)], [N('Version', [P.I(100)]), ...layerElements]));

      objectsChildren.push(N('Geometry', [P.L(geomId), P.ObjName(meshName, 'Geometry'), P.S('Mesh')], geomChildren));
      connectOO(geomId, meshModelId);

      // 导出基础 Lambert/Phong 材质供 DCC 识别颜色
      const rawMat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
      const stdColor =
        rawMat && 'color' in rawMat && (rawMat as THREE.MeshStandardMaterial).color
          ? (rawMat as THREE.MeshStandardMaterial).color
          : new THREE.Color(0.8, 0.8, 0.8);

      const matId = allocId();
      matCount++;
      objectsChildren.push(
        N('Material', [P.L(matId), P.ObjName(`${meshName}_Mat`, 'Material'), P.S('')], [
          N('Version', [P.I(102)]),
          N('ShadingModel', [P.S('phong')]),
          N('MultiLayer', [P.I(0)]),
          N('Properties70', [], [
            makeProp70Vec3('DiffuseColor', 'Color', '', 'A', stdColor.r, stdColor.g, stdColor.b),
            makeProp70Double('Shininess', 'double', 'Number', '', 16.0),
          ]),
        ])
      );
      connectOO(matId, meshModelId);

      // 如果为 SkinnedMesh，构建 Skin 与每个骨骼对应的 SubDeformer Cluster 权重绑定
      if ((mesh as THREE.SkinnedMesh).isSkinnedMesh) {
        const skinned = mesh as THREE.SkinnedMesh;
        const skeleton = skinned.skeleton;
        const skinIndexAttr = geom.getAttribute('skinIndex');
        const skinWeightAttr = geom.getAttribute('skinWeight');

        if (skeleton && skinIndexAttr && skinWeightAttr) {
          const skinDeformerId = allocId();
          deformerCount++;
          objectsChildren.push(
            N('Deformer', [P.L(skinDeformerId), P.ObjName(`${meshName}_Skin`, 'Deformer'), P.S('Skin')], [
              N('Version', [P.I(101)]),
              N('Link_DeformAcuracy', [P.D(50.0)]),
            ])
          );
          connectOO(skinDeformerId, geomId);

          // 汇总每个骨骼受影响的顶点索引与非零权重
          const boneVertIndices: number[][] = skeleton.bones.map(() => []);
          const boneVertWeights: number[][] = skeleton.bones.map(() => []);

          for (let v = 0; v < vertexCount; v++) {
            const bi = [
              skinIndexAttr.getX(v),
              skinIndexAttr.getY(v),
              skinIndexAttr.getZ(v),
              skinIndexAttr.getW(v),
            ];
            const bw = [
              skinWeightAttr.getX(v),
              skinWeightAttr.getY(v),
              skinWeightAttr.getZ(v),
              skinWeightAttr.getW(v),
            ];
            for (let k = 0; k < 4; k++) {
              const boneIdx = Math.round(bi[k]);
              const weight = bw[k];
              if (weight > 1e-5 && boneIdx >= 0 && boneIdx < skeleton.bones.length) {
                boneVertIndices[boneIdx].push(v);
                boneVertWeights[boneIdx].push(weight);
              }
            }
          }

          const meshBindMatrix = skinned.bindMatrix.clone();
          for (let bIdx = 0; bIdx < skeleton.bones.length; bIdx++) {
            const bone = skeleton.bones[bIdx];
            const boneModelId = nodeToModelId.get(bone);
            if (!boneModelId) continue;

            const clusterId = allocId();
            deformerCount++;

            // Transform = mesh.bindMatrix, TransformLink = inverse(boneInverses[bIdx])
            const boneInverse = skeleton.boneInverses[bIdx] || new THREE.Matrix4();
            const transformLink = boneInverse.clone().invert();

            const clusterChildren: FBXNode[] = [
              N('Version', [P.I(100)]),
              N('UserData', [P.S(''), P.S('')]),
            ];
            if (boneVertIndices[bIdx].length > 0) {
              clusterChildren.push(N('Indexes', [P.i(boneVertIndices[bIdx])]));
              clusterChildren.push(N('Weights', [P.d(boneVertWeights[bIdx])]));
            }
            clusterChildren.push(N('Transform', [P.d(matrix4ToArray(meshBindMatrix))]));
            clusterChildren.push(N('TransformLink', [P.d(matrix4ToArray(transformLink))]));

            const boneLabel = objCleanNames.get(bone) || `Bone_${bIdx}`;
            objectsChildren.push(
              N(
                'Deformer',
                [P.L(clusterId), P.ObjName(`Cluster_${boneLabel}`, 'SubDeformer'), P.S('Cluster')],
                clusterChildren
              )
            );
            connectOO(clusterId, skinDeformerId);
            connectOO(boneModelId, clusterId);
          }
        }
      }
    }
  }

  // 3. 烘焙并导出当前骨骼动画剪辑 (AnimationStack / AnimationLayer / AnimCurveNode / AnimCurve)
  let durationSec = 0;
  let clipCleanName = 'Take_001';

  if (clip && clip.duration > 0) {
    durationSec = clip.duration;
    clipCleanName = (clip.name || 'Animation').replace(/[^\w\-_.]/g, '_');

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

    // 使用独立 AnimationMixer 在离屏采样时间轴，确保与各种轨道插值（Step/Linear/CubicSpline）完全一致
    const totalFrames = Math.max(2, Math.ceil(durationSec * fps) + 1);
    const sampleTimes: number[] = [];
    const keyTimeTicks = new BigInt64Array(totalFrames);

    for (let f = 0; f < totalFrames; f++) {
      const t = Math.min(durationSec, (f / (totalFrames - 1)) * durationSec);
      sampleTimes.push(t);
      keyTimeTicks[f] = BigInt(Math.round(t * Number(FBX_SECOND_TICKS)));
    }

    // 保存采样前原始姿态以便导出完成后无损还原
    const savedTransforms = new Map<
      THREE.Object3D,
      { pos: THREE.Vector3; quat: THREE.Quaternion; scale: THREE.Vector3 }
    >();
    for (const obj of allHierarchyNodes) {
      savedTransforms.set(obj, {
        pos: obj.position.clone(),
        quat: obj.quaternion.clone(),
        scale: obj.scale.clone(),
      });
    }

    // 找出剪辑实际驱动的目标节点名称或 UUID，仅对有动画变化的节点写入关键帧曲线，大幅精简文件体积
    const animatedObjects = new Set<THREE.Object3D>();
    for (const track of clip.tracks) {
      const binding = THREE.PropertyBinding.parseTrackName(track.name);
      const target = THREE.PropertyBinding.findNode(sourceRoot, binding.nodeName);
      if (target && nodeToModelId.has(target as THREE.Object3D)) {
        animatedObjects.add(target as THREE.Object3D);
      }
    }
    // 兜底：若 PropertyBinding 名称未直接命中，则对所有骨骼采样
    if (animatedObjects.size === 0) {
      for (const obj of allHierarchyNodes) {
        if ((obj as THREE.Bone).isBone && nodeToModelId.has(obj)) animatedObjects.add(obj);
      }
    }

    const sampledPos = new Map<THREE.Object3D, { x: Float32Array; y: Float32Array; z: Float32Array }>();
    const sampledRot = new Map<THREE.Object3D, { x: Float32Array; y: Float32Array; z: Float32Array }>();
    const sampledScl = new Map<THREE.Object3D, { x: Float32Array; y: Float32Array; z: Float32Array }>();

    for (const obj of animatedObjects) {
      sampledPos.set(obj, {
        x: new Float32Array(totalFrames),
        y: new Float32Array(totalFrames),
        z: new Float32Array(totalFrames),
      });
      sampledRot.set(obj, {
        x: new Float32Array(totalFrames),
        y: new Float32Array(totalFrames),
        z: new Float32Array(totalFrames),
      });
      sampledScl.set(obj, {
        x: new Float32Array(totalFrames),
        y: new Float32Array(totalFrames),
        z: new Float32Array(totalFrames),
      });
    }

    const tempMixer = new THREE.AnimationMixer(sourceRoot);
    const action = tempMixer.clipAction(clip);
    action.play();

    // 检测是否为真正发生跨场水平位移的 Root-Motion 剪辑，并支持在任意骨骼轴向约定（Y-up 或 Blender Z-up）下精准扣除水平世界位移
    tempMixer.setTime(0);
    sourceRoot.updateMatrixWorld(true);
    const rootStartWorld = new THREE.Vector3();
    if (primaryRootBone) primaryRootBone.getWorldPosition(rootStartWorld);

    let shouldStripWorldDrift = false;
    if (inPlace && primaryRootBone && durationSec > 0.05) {
      tempMixer.setTime(durationSec * 0.98);
      sourceRoot.updateMatrixWorld(true);
      const rootEndWorld = new THREE.Vector3();
      primaryRootBone.getWorldPosition(rootEndWorld);
      const bbox = new THREE.Box3().setFromObject(sourceRoot);
      const span = bbox.getSize(new THREE.Vector3()).length() || 1;
      const horizDist = Math.hypot(rootEndWorld.x - rootStartWorld.x, rootEndWorld.z - rootStartWorld.z);
      if (horizDist > span * 0.25) {
        shouldStripWorldDrift = true;
      }
    }

    const tempEuler = new THREE.Euler(0, 0, 0, 'XYZ');
    const curWorld = new THREE.Vector3();
    const targetWorld = new THREE.Vector3();
    const invParentMat = new THREE.Matrix4();

    for (let f = 0; f < totalFrames; f++) {
      // 重置基准姿态再驱动 mixer 评估，防止未覆盖通道残留
      for (const [obj, st] of savedTransforms.entries()) {
        obj.position.copy(st.pos);
        obj.quaternion.copy(st.quat);
        obj.scale.copy(st.scale);
      }
      tempMixer.setTime(sampleTimes[f]);

      if (shouldStripWorldDrift && primaryRootBone && primaryRootBone.parent) {
        sourceRoot.updateMatrixWorld(true);
        primaryRootBone.getWorldPosition(curWorld);
        targetWorld.set(rootStartWorld.x, curWorld.y, rootStartWorld.z);
        invParentMat.copy(primaryRootBone.parent.matrixWorld).invert();
        primaryRootBone.position.copy(targetWorld.applyMatrix4(invParentMat));
      }

      for (const obj of animatedObjects) {
        const pRec = sampledPos.get(obj)!;
        const rRec = sampledRot.get(obj)!;
        const sRec = sampledScl.get(obj)!;

        pRec.x[f] = obj.position.x;
        pRec.y[f] = obj.position.y;
        pRec.z[f] = obj.position.z;

        tempEuler.setFromQuaternion(obj.quaternion, 'XYZ');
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

        sRec.x[f] = obj.scale.x;
        sRec.y[f] = obj.scale.y;
        sRec.z[f] = obj.scale.z;
      }
    }

    tempMixer.stopAllAction();
    tempMixer.uncacheRoot(sourceRoot);

    // 还原原始姿态
    for (const [obj, st] of savedTransforms.entries()) {
      obj.position.copy(st.pos);
      obj.quaternion.copy(st.quat);
      obj.scale.copy(st.scale);
    }
    sourceRoot.updateMatrixWorld(true);

    // 辅助函数：创建三通道曲线节点 (T / R / S) 及其三条 AnimCurve
    const emitTRSChannel = (
      targetModelId: bigint,
      channelTag: 'T' | 'R' | 'S',
      propBindingName: 'Lcl Translation' | 'Lcl Rotation' | 'Lcl Scaling',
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

      const axes: Array<['d|X' | 'd|Y' | 'd|Z', Float32Array]> = [
        ['d|X', curves.x],
        ['d|Y', curves.y],
        ['d|Z', curves.z],
      ];

      for (const [axisProp, values] of axes) {
        const curveId = allocId();
        animCurveCount++;
        objectsChildren.push(
          N('AnimationCurve', [P.L(curveId), P.ObjName('', 'AnimCurve'), P.S('')], [
            N('Default', [P.D(values[0])]),
            N('KeyVer', [P.I(4008)]),
            N('KeyTime', [P.l(keyTimeTicks)]),
            N('KeyValueFloat', [P.f(values)]),
            // 线性关键帧插值标志 264 (eInterpolationLinear)
            N('KeyAttrFlags', [P.i([264])]),
            N('KeyAttrDataFloat', [P.f([0, 0, 0, 0])]),
            N('KeyAttrRefCount', [P.i([totalFrames])]),
          ])
        );
        connectOP(curveId, cnId, axisProp);
      }
    };

    for (const obj of animatedObjects) {
      const targetModelId = nodeToModelId.get(obj)!;
      emitTRSChannel(targetModelId, 'T', 'Lcl Translation', sampledPos.get(obj)!);
      emitTRSChannel(targetModelId, 'R', 'Lcl Rotation', sampledRot.get(obj)!);
      emitTRSChannel(targetModelId, 'S', 'Lcl Scaling', sampledScl.get(obj)!);
    }
  }

  // 4. 组装完整 FBX 7.4 文档树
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
    N('Creator', [P.S('LZM3D Skeletal Animation Exporter (FBX 7.4 Binary)')]),
  ]);

  const globalSettings = N('GlobalSettings', [], [
    N('Version', [P.I(1000)]),
    N('Properties70', [], [
      makeProp70Int('UpAxis', 'int', 'Integer', '', 1), // +Y Up
      makeProp70Int('UpAxisSign', 'int', 'Integer', '', 1),
      makeProp70Int('FrontAxis', 'int', 'Integer', '', 2), // +Z Front
      makeProp70Int('FrontAxisSign', 'int', 'Integer', '', 1),
      makeProp70Int('CoordAxis', 'int', 'Integer', '', 0), // +X Right
      makeProp70Int('CoordAxisSign', 'int', 'Integer', '', 1),
      makeProp70Int('OriginalUpAxis', 'int', 'Integer', '', 1),
      makeProp70Int('OriginalUpAxisSign', 'int', 'Integer', '', 1),
      makeProp70Double('UnitScaleFactor', 'double', 'Number', '', 100.0), // 1.0 = 1m = 100cm
      makeProp70Double('OriginalUnitScaleFactor', 'double', 'Number', '', 100.0),
      makeProp70Int('TimeMode', 'enum', '', '', fps === 60 ? 6 : 11), // 30fps / 60fps
      N('P', [
        P.S('TimeSpanStart'),
        P.S('KTime'),
        P.S('Time'),
        P.S(''),
        P.L(0n),
      ]),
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
  if (deformerCount > 0) defNodes.push(N('ObjectType', [P.S('Deformer')], [N('Count', [P.I(deformerCount)])]));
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
    deformerCount +
    animStackCount +
    animLayerCount +
    animCurveNodeCount +
    animCurveCount;

  const definitions = N('Definitions', [], [
    N('Version', [P.I(100)]),
    N('Count', [P.I(totalObjCount)]),
    ...defNodes,
  ]);

  const objects = N('Objects', [], objectsChildren, true);
  const connections = N('Connections', [], connectionsChildren, true);

  return serializeFBXBinary([headerExt, globalSettings, documents, references, definitions, objects, connections]);
}

/**
 * 触发浏览器下载二进制字节流
 */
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
