import JSZip from 'jszip';
import * as THREE from 'three';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { exportClipToFBXBinary, triggerBlobDownload } from './fbxBinaryExporter';
import type { CategorizedClip } from '../data/animals';

export interface DownloadConfig {
  animalId: string;
  animalNameEn: string;
  animalNameZh: string;
  includeMesh: boolean;
  inPlace: boolean;
  fps: 30 | 60;
}

function sanitizeFilePart(text: string): string {
  return text.replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'Clip';
}

/**
 * 导出并下载单个动作的标准二进制 .fbx 文件
 */
export function downloadSingleClipFBX(
  exportRoot: THREE.Object3D,
  clip: THREE.AnimationClip,
  clipMeta: CategorizedClip,
  cfg: DownloadConfig
): { filename: string; sizeKB: number } {
  const cloned = SkeletonUtils.clone(exportRoot);
  const skinSuffix = cfg.includeMesh ? 'WithSkin' : 'WithoutSkin';
  const motionSuffix = cfg.inPlace ? 'InPlace' : 'RootMotion';
  const safeAnimal = sanitizeFilePart(cfg.animalNameEn);
  const safeClip = sanitizeFilePart(clipMeta.cleanEn);

  // 将导出内嵌剪辑名设为干净规范的英文名，便于引擎自动识别状态名
  const namedClip = clip.clone();
  namedClip.name = `${safeAnimal}_${safeClip}`;

  const fbxBytes = exportClipToFBXBinary(cloned, namedClip, {
    modelName: safeAnimal,
    includeMesh: cfg.includeMesh,
    inPlace: cfg.inPlace,
    fps: cfg.fps,
  });

  const filename = `LZM3D_${safeAnimal}_${safeClip}_${skinSuffix}_${motionSuffix}.fbx`;
  triggerBlobDownload(fbxBytes, filename);

  return {
    filename,
    sizeKB: Math.max(1, Math.round(fbxBytes.byteLength / 1024)),
  };
}

/**
 * 将当前动物的所有骨骼动画批量编译为独立 .fbx 文件并压缩为 .zip 全套资产包
 */
export async function downloadFullPackZip(
  exportRoot: THREE.Object3D,
  clips: THREE.AnimationClip[],
  clipMetas: CategorizedClip[],
  cfg: DownloadConfig,
  onProgress?: (done: number, total: number) => void
): Promise<{ filename: string; count: number }> {
  const zip = new JSZip();
  const safeAnimal = sanitizeFilePart(cfg.animalNameEn);
  const folderName = `LZM3D_${safeAnimal}_FBX_Pack`;
  const folder = zip.folder(folderName)!;

  // 若用户选择 Without Skin，额外附赠一份独立的 T-Pose/Bind-Pose 带蒙皮基础网格文件，完全对齐 Mixamo 工程标准工作流！
  const baseSkinClone = SkeletonUtils.clone(exportRoot);
  const basePoseBytes = exportClipToFBXBinary(baseSkinClone, null, {
    modelName: `${safeAnimal}_BaseMesh`,
    includeMesh: true,
    inPlace: false,
    fps: cfg.fps,
  });
  folder.file(`00_${safeAnimal}_BaseRig_WithSkin.fbx`, basePoseBytes);

  for (let i = 0; i < clips.length; i++) {
    const clip = clips[i];
    const meta = clipMetas[i];
    const safeClip = sanitizeFilePart(meta?.cleanEn || clip.name || `Action_${i + 1}`);
    const cloned = SkeletonUtils.clone(exportRoot);
    const namedClip = clip.clone();
    namedClip.name = `${safeAnimal}_${safeClip}`;

    const bytes = exportClipToFBXBinary(cloned, namedClip, {
      modelName: safeAnimal,
      includeMesh: cfg.includeMesh,
      inPlace: cfg.inPlace,
      fps: cfg.fps,
    });

    const idxStr = String(i + 1).padStart(2, '0');
    const skinTag = cfg.includeMesh ? 'WithSkin' : 'AnimOnly';
    folder.file(`${idxStr}_${safeAnimal}_${safeClip}_${skinTag}.fbx`, bytes);

    if (onProgress) onProgress(i + 1, clips.length);
    // 让出主线程一帧以保持 UI 进度条流畅刷新
    await new Promise((r) => setTimeout(r, 10));
  }

  // 生成配套游戏引擎导入说明文档
  const readme = `# LZM3D 3D 动物骨骼动作资产包 — ${cfg.animalNameZh} (${cfg.animalNameEn})

- **导出平台**: LZM3D 在线动物骨骼动作库
- **文件格式**: Autodesk FBX 7.4 Binary (v7400)
- **采样帧率**: ${cfg.fps} FPS
- **蒙皮配置**: ${cfg.includeMesh ? '每个动作均含完整蒙皮网格 (With Skin)' : '00 号文件含基础蒙皮角色，其余为纯骨骼动画 (Without Skin)'}
- **位移模式**: ${cfg.inPlace ? '原地锁定 (In-Place)' : '保留原始根骨骼位移 (Root Motion)'}
- **动作总数**: ${clips.length} 个

## 包含动作清单
${clipMetas
  .map(
    (m, idx) =>
      `${idx + 1}. **${m.labelZh} (${m.cleanEn})** — 时长 ${m.duration.toFixed(2)}s / 约 ${m.frameCount} 帧`
  )
  .join('\n')}

## 游戏引擎与三维软件导入指引
1. **Unity (2020 / Unity 6+)**:
   - 将 \`.fbx\` 拖入 \`Assets\` 目录，在 Inspector -> **Rig** 标签页将 \`Animation Type\` 设为 **Generic**（动物非人形骨骼请勿选 Humanoid）。
   - 若使用纯骨骼动作包，可将 \`Avatar Definition\` 指向 \`00_${safeAnimal}_BaseRig_WithSkin\` 的 Avatar 实现多动作复用同一套网格。
2. **Unreal Engine 5**:
   - 先导入 \`00_${safeAnimal}_BaseRig_WithSkin.fbx\` 勾选 **Skeletal Mesh** 生成 Skeleton；导入其余动作文件时取消勾选 \`Import Mesh\` 并指定该 Skeleton 即可。
3. **Blender (3.6 / 4.x+)**:
   - 执行 \`File -> Import -> FBX (.fbx)\`，勾选 \`Automatic Bone Orientation\` 可获得更直观的骨骼朝向显示。
`;

  folder.file('README_引擎导入说明.md', readme);

  const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } });
  const zipFilename = `${folderName}_${cfg.fps}fps.zip`;
  triggerBlobDownload(blob, zipFilename);

  return { filename: zipFilename, count: clips.length };
}
