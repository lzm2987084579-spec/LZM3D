import { useEffect, useRef, useImperativeHandle, forwardRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { enhanceAnimalRigAndClips } from '../utils/animationEnhancer';
import {
  STAGE_BACKDROPS,
  type StageBackdropId,
  type GroundMode,
  type ShadingInspectMode,
} from '../data/studioPresets';
import type { SnapViewDirection } from './AxisGizmo';

export interface LightingConfig {
  keyColor: string;
  keyIntensity: number;
  keyAzimuth: number;
  keyElevation: number;
  fillSkyColor: string;
  fillGroundColor: string;
  fillIntensity: number;
  rimColor: string;
  rimIntensity: number;
  exposure: number;
  shadowOpacity: number;
}

export interface ModelStats {
  triangles: number;
  vertices: number;
  bones: number;
  meshes: number;
  boneNames: string[];
}

export interface ViewportHandle {
  resetCamera: () => void;
  snapCameraView: (dir: SnapViewDirection) => void;
  seekToTime: (timeSec: number) => void;
  stepFrame: (deltaFrames: number) => void;
  capturePhoto: (options: { filename: string; scale: 1 | 2 | 4; transparent: boolean }) => void;
  getExportableData: () => {
    exportRoot: THREE.Object3D | null;
    clips: THREE.AnimationClip[];
  };
}

interface AnimalViewportProps {
  modelUrl: string;
  isFloatingSpecies: boolean;
  activeClipIndex: number;
  isPlaying: boolean;
  playbackSpeed: number;
  loopMode: 'loop' | 'once';
  showSkeleton: boolean;
  shadingMode: ShadingInspectMode;
  showMesh: boolean;
  groundMode: GroundMode;
  inPlace: boolean;
  autoRotate: boolean;
  focalLengthMm: number;
  backdropId: StageBackdropId;
  customBackdropHex: string;
  lighting: LightingConfig;
  cameraQuatRef: React.MutableRefObject<THREE.Quaternion>;
  onModelLoaded: (clips: THREE.AnimationClip[], stats: ModelStats) => void;
  onLoadStateChange: (loading: boolean, error: string | null) => void;
  onTimeUpdate: (currentTime: number, duration: number) => void;
}

/**
 * 生成高平滑度摄影棚径向渐变无影背景贴图（消除硬地平线，复刻 Resonance Studio 棚拍质感）
 */
function createCycloramaTexture(centerHex: string, edgeHex: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 1024;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(512, 460, 60, 512, 512, 680);
  grad.addColorStop(0, centerHex);
  grad.addColorStop(1, edgeHex);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1024, 1024);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** 35mm 全画幅等效焦距转垂直视场角 (FOV) */
function focalLengthToFov(mm: number): number {
  const clamped = Math.max(20, Math.min(100, mm));
  return (2 * Math.atan(24 / (2 * clamped)) * 180) / Math.PI;
}

export const AnimalViewport = forwardRef<ViewportHandle, AnimalViewportProps>((props, ref) => {
  const {
    modelUrl,
    isFloatingSpecies,
    activeClipIndex,
    isPlaying,
    playbackSpeed,
    loopMode,
    showSkeleton,
    shadingMode,
    showMesh,
    groundMode,
    inPlace,
    autoRotate,
    focalLengthMm,
    backdropId,
    customBackdropHex,
    lighting,
    cameraQuatRef,
    onModelLoaded,
    onLoadStateChange,
    onTimeUpdate,
  } = props;

  const containerRef = useRef<HTMLDivElement | null>(null);

  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const bgTextureRef = useRef<THREE.CanvasTexture | null>(null);

  // 灯光与地面引用
  const hemiLightRef = useRef<THREE.HemisphereLight | null>(null);
  const keyLightRef = useRef<THREE.DirectionalLight | null>(null);
  const rimLightRef = useRef<THREE.DirectionalLight | null>(null);
  const shadowPlaneRef = useRef<THREE.Mesh | null>(null);
  const gridHelperRef = useRef<THREE.GridHelper | null>(null);
  const pedestalGroupRef = useRef<THREE.Group | null>(null);

  // 模型与动画引用
  const modelStageRef = useRef<THREE.Group | null>(null);
  const currentDisplaySceneRef = useRef<THREE.Group | null>(null);
  const pristineExportSceneRef = useRef<THREE.Object3D | null>(null);
  const skeletonHelperRef = useRef<THREE.SkeletonHelper | null>(null);
  const mixerRef = useRef<THREE.AnimationMixer | null>(null);
  const activeActionRef = useRef<THREE.AnimationAction | null>(null);
  const clipsRef = useRef<THREE.AnimationClip[]>([]);
  const rootBoneRef = useRef<THREE.Bone | null>(null);
  const canLockRootDriftRef = useRef<boolean>(false);
  const rootWorldStartXZRef = useRef<{ x: number; z: number }>({ x: 0, z: 0 });
  const stageBaseXZRef = useRef<{ x: number; z: number }>({ x: 0, z: 0 });

  // 保存原始材质以支持一键切换白模 (Clay) 并无损还原
  const originalMaterialsMapRef = useRef<WeakMap<THREE.Mesh, THREE.Material | THREE.Material[]>>(new WeakMap());
  const clayMaterialRef = useRef<THREE.MeshStandardMaterial>(
    new THREE.MeshStandardMaterial({
      color: 0xe6e8ec,
      roughness: 0.58,
      metalness: 0.06,
    })
  );

  const runtimeFlagsRef = useRef({
    isPlaying,
    playbackSpeed,
    inPlace,
    showSkeleton,
    shadingMode,
    showMesh,
    autoRotate,
  });
  runtimeFlagsRef.current = {
    isPlaying,
    playbackSpeed,
    inPlace,
    showSkeleton,
    shadingMode,
    showMesh,
    autoRotate,
  };

  const defaultCamPosRef = useRef(new THREE.Vector3(3.1, 2.0, 3.7));
  const defaultTargetRef = useRef(new THREE.Vector3(0, 0.9, 0));

  useImperativeHandle(ref, () => ({
    resetCamera: () => {
      if (!cameraRef.current || !controlsRef.current) return;
      cameraRef.current.position.copy(defaultCamPosRef.current);
      controlsRef.current.target.copy(defaultTargetRef.current);
      controlsRef.current.update();
    },
    snapCameraView: (dir: SnapViewDirection) => {
      const cam = cameraRef.current;
      const ctrl = controlsRef.current;
      if (!cam || !ctrl) return;
      const target = defaultTargetRef.current.clone();
      const dist = defaultCamPosRef.current.distanceTo(target);
      ctrl.target.copy(target);

      switch (dir) {
        case 'front':
          cam.position.set(0, target.y + 0.2, dist);
          break;
        case 'side':
          cam.position.set(dist, target.y + 0.2, 0);
          break;
        case 'back':
          cam.position.set(0, target.y + 0.2, -dist);
          break;
        case 'top':
          cam.position.set(0.01, target.y + dist * 1.08, 0.25);
          break;
        case 'quarter':
        default:
          cam.position.copy(defaultCamPosRef.current);
          break;
      }
      ctrl.update();
    },
    seekToTime: (timeSec: number) => {
      const action = activeActionRef.current;
      const mixer = mixerRef.current;
      if (!action || !mixer) return;
      const clip = action.getClip();
      const clamped = Math.max(0, Math.min(clip.duration, timeSec));
      const wasPaused = action.paused;
      action.paused = false;
      action.time = clamped;
      mixer.update(0);
      action.paused = wasPaused || !runtimeFlagsRef.current.isPlaying;
      if (runtimeFlagsRef.current.inPlace && canLockRootDriftRef.current && currentDisplaySceneRef.current && rootBoneRef.current) {
        lockWorldHorizontalDrift(currentDisplaySceneRef.current, rootBoneRef.current, rootWorldStartXZRef.current);
      }
      onTimeUpdate(clamped, clip.duration);
    },
    stepFrame: (deltaFrames: number) => {
      const action = activeActionRef.current;
      const mixer = mixerRef.current;
      if (!action || !mixer) return;
      const clip = action.getClip();
      const dt = deltaFrames / 30;
      let nextTime = action.time + dt;
      if (nextTime < 0) nextTime = clip.duration + (nextTime % clip.duration);
      if (nextTime > clip.duration) nextTime = nextTime % clip.duration;
      action.paused = false;
      action.time = nextTime;
      mixer.update(0);
      action.paused = true;
      onTimeUpdate(nextTime, clip.duration);
    },
    capturePhoto: ({ filename, scale, transparent }) => {
      const renderer = rendererRef.current;
      const scene = sceneRef.current;
      const camera = cameraRef.current;
      const container = containerRef.current;
      if (!renderer || !scene || !camera || !container) return;

      const prevBg = scene.background;
      const prevGridVis = gridHelperRef.current ? gridHelperRef.current.visible : false;
      const prevPedestalVis = pedestalGroupRef.current ? pedestalGroupRef.current.visible : false;
      const prevShadowVis = shadowPlaneRef.current ? shadowPlaneRef.current.visible : false;
      const prevPixelRatio = renderer.getPixelRatio();

      const w = container.clientWidth || 1280;
      const h = container.clientHeight || 720;

      if (transparent) {
        scene.background = null;
        renderer.setClearColor(0x000000, 0);
        if (gridHelperRef.current) gridHelperRef.current.visible = false;
        if (pedestalGroupRef.current) pedestalGroupRef.current.visible = false;
        if (shadowPlaneRef.current) shadowPlaneRef.current.visible = false;
      }

      // 超采样导出支持 1K / 2K / 4K 清晰度
      renderer.setPixelRatio(Math.min(4, scale));
      renderer.setSize(w, h, false);
      renderer.render(scene, camera);

      const dataUrl = renderer.domElement.toDataURL('image/png');

      // 恢复原始渲染器参数
      if (transparent) {
        scene.background = prevBg;
        if (gridHelperRef.current) gridHelperRef.current.visible = prevGridVis;
        if (pedestalGroupRef.current) pedestalGroupRef.current.visible = prevPedestalVis;
        if (shadowPlaneRef.current) shadowPlaneRef.current.visible = prevShadowVis;
      }
      renderer.setPixelRatio(prevPixelRatio);
      renderer.setSize(w, h);

      const a = document.createElement('a');
      a.href = dataUrl;
      a.download = filename;
      a.click();
    },
    getExportableData: () => ({
      exportRoot: pristineExportSceneRef.current
        ? SkeletonUtils.clone(pristineExportSceneRef.current)
        : null,
      clips: clipsRef.current,
    }),
  }));

  // 1. 初始化全屏 WebGL 摄影棚舞台
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2.25));
    renderer.setSize(container.clientWidth || 1280, container.clientHeight || 800);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = lighting.exposure;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);
    rendererRef.current = renderer;

    const scene = new THREE.Scene();
    sceneRef.current = scene;

    // Studio IBL 环境反射
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    pmrem.dispose();

    const camera = new THREE.PerspectiveCamera(
      focalLengthToFov(focalLengthMm),
      (container.clientWidth || 1280) / (container.clientHeight || 800),
      0.05,
      160
    );
    camera.position.copy(defaultCamPosRef.current);
    cameraRef.current = camera;

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.06;
    controls.minDistance = 0.85;
    controls.maxDistance = 22;
    controls.maxPolarAngle = Math.PI * 0.515;
    controls.target.copy(defaultTargetRef.current);
    controls.update();
    controlsRef.current = controls;

    // 三点专业棚拍灯光实例
    const hemiLight = new THREE.HemisphereLight(0xffffff, 0xcbd5e1, 0.95);
    scene.add(hemiLight);
    hemiLightRef.current = hemiLight;

    const keyLight = new THREE.DirectionalLight(0xfffdf8, 1.75);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(2048, 2048);
    keyLight.shadow.camera.near = 0.5;
    keyLight.shadow.camera.far = 25;
    const d = 4.2;
    keyLight.shadow.camera.left = -d;
    keyLight.shadow.camera.right = d;
    keyLight.shadow.camera.top = d;
    keyLight.shadow.camera.bottom = -d;
    keyLight.shadow.bias = -0.0004;
    keyLight.shadow.radius = 3.2;
    scene.add(keyLight);
    keyLightRef.current = keyLight;

    const rimLight = new THREE.DirectionalLight(0xe0f2fe, 0.9);
    scene.add(rimLight);
    rimLightRef.current = rimLight;

    // 地面组件 1：柔和无影墙地面接触阴影层 (Shadow Catcher)
    const shadowGeo = new THREE.CircleGeometry(10, 64);
    const shadowMat = new THREE.ShadowMaterial({ opacity: lighting.shadowOpacity });
    const shadowPlane = new THREE.Mesh(shadowGeo, shadowMat);
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.position.y = 0.001;
    shadowPlane.receiveShadow = true;
    scene.add(shadowPlane);
    shadowPlaneRef.current = shadowPlane;

    // 地面组件 2：展厅级圆形承托圆台 (Pedestal)
    const pedestalGroup = new THREE.Group();
    const discGeo = new THREE.CylinderGeometry(1.85, 1.98, 0.06, 72);
    const discMat = new THREE.MeshStandardMaterial({
      color: 0xe9ecf2,
      roughness: 0.25,
      metalness: 0.12,
    });
    const discMesh = new THREE.Mesh(discGeo, discMat);
    discMesh.position.y = -0.03;
    discMesh.receiveShadow = true;
    pedestalGroup.add(discMesh);

    const ringGeo = new THREE.RingGeometry(1.86, 1.9, 72);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xf59e0b,
      transparent: true,
      opacity: 0.45,
      side: THREE.DoubleSide,
    });
    const ringMesh = new THREE.Mesh(ringGeo, ringMat);
    ringMesh.rotation.x = -Math.PI / 2;
    ringMesh.position.y = 0.002;
    pedestalGroup.add(ringMesh);
    pedestalGroup.visible = false;
    scene.add(pedestalGroup);
    pedestalGroupRef.current = pedestalGroup;

    const modelStage = new THREE.Group();
    scene.add(modelStage);
    modelStageRef.current = modelStage;

    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (width > 0 && height > 0) {
          camera.aspect = width / height;
          camera.updateProjectionMatrix();
          renderer.setSize(width, height);
        }
      }
    });
    resizeObserver.observe(container);

    let animFrameId = 0;
    const clock = new THREE.Clock();
    let uiThrottle = 0;

    const tick = () => {
      animFrameId = requestAnimationFrame(tick);
      const dt = Math.min(clock.getDelta(), 0.1);
      const flags = runtimeFlagsRef.current;

      if (controlsRef.current) {
        controlsRef.current.autoRotate = flags.autoRotate;
        controlsRef.current.autoRotateSpeed = 1.5;
        controlsRef.current.update();
      }

      if (cameraRef.current) {
        cameraQuatRef.current.copy(cameraRef.current.quaternion);
      }

      const mixer = mixerRef.current;
      const action = activeActionRef.current;
      if (mixer && action) {
        action.paused = !flags.isPlaying;
        mixer.timeScale = flags.playbackSpeed;
        if (flags.isPlaying) {
          if (currentDisplaySceneRef.current) {
            currentDisplaySceneRef.current.position.x = stageBaseXZRef.current.x;
            currentDisplaySceneRef.current.position.z = stageBaseXZRef.current.z;
          }
          mixer.update(dt);
        }
        if (flags.inPlace && canLockRootDriftRef.current && currentDisplaySceneRef.current && rootBoneRef.current) {
          lockWorldHorizontalDrift(currentDisplaySceneRef.current, rootBoneRef.current, rootWorldStartXZRef.current);
        }
        uiThrottle += dt;
        if (uiThrottle >= 0.04) {
          uiThrottle = 0;
          const clip = action.getClip();
          onTimeUpdate(action.time, clip.duration);
        }
      }

      renderer.render(scene, camera);
    };
    tick();

    return () => {
      cancelAnimationFrame(animFrameId);
      resizeObserver.disconnect();
      controls.dispose();
      envTex.dispose();
      if (bgTextureRef.current) bgTextureRef.current.dispose();
      renderer.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 2. 响应无影墙背景色与地面模式 (只留阴影 / 柔和网格 / 镜面圆台)
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;

    let centerHex = '#f5f6f9';
    let edgeHex = '#dcdfe7';
    let grid1 = 0x94a3b8;
    let grid2 = 0xcbd5e1;
    let pedestalHex = 0xe9ecf2;

    if (backdropId === 'custom') {
      centerHex = customBackdropHex;
      const col = new THREE.Color(customBackdropHex);
      const darker = col.clone().multiplyScalar(0.76);
      edgeHex = `#${darker.getHexString()}`;
      const lum = col.r * 0.299 + col.g * 0.587 + col.b * 0.114;
      grid1 = lum > 0.5 ? 0x64748b : 0x475569;
      grid2 = lum > 0.5 ? 0xcbd5e1 : 0x1e293b;
      pedestalHex = col.clone().multiplyScalar(0.92).getHex();
    } else {
      const preset = STAGE_BACKDROPS.find((b) => b.id === backdropId) || STAGE_BACKDROPS[0];
      centerHex = preset.centerHex;
      edgeHex = preset.edgeHex;
      grid1 = preset.gridPrimary;
      grid2 = preset.gridSecondary;
      pedestalHex = preset.pedestalHex;
    }

    if (bgTextureRef.current) bgTextureRef.current.dispose();
    const nextTex = createCycloramaTexture(centerHex, edgeHex);
    bgTextureRef.current = nextTex;
    scene.background = nextTex;

    if (gridHelperRef.current) {
      scene.remove(gridHelperRef.current);
      gridHelperRef.current.geometry.dispose();
    }
    const grid = new THREE.GridHelper(18, 36, grid1, grid2);
    (grid.material as THREE.Material).transparent = true;
    (grid.material as THREE.Material).opacity = 0.38;
    grid.visible = groundMode === 'grid';
    scene.add(grid);
    gridHelperRef.current = grid;

    if (pedestalGroupRef.current) {
      pedestalGroupRef.current.visible = groundMode === 'pedestal';
      const disc = pedestalGroupRef.current.children[0] as THREE.Mesh;
      if (disc && disc.material) {
        (disc.material as THREE.MeshStandardMaterial).color.setHex(pedestalHex);
      }
    }
  }, [backdropId, customBackdropHex, groundMode]);

  // 3. 响应实时棚拍灯光预设与角度/曝光参数调整
  useEffect(() => {
    const renderer = rendererRef.current;
    const hemi = hemiLightRef.current;
    const key = keyLightRef.current;
    const rim = rimLightRef.current;
    const shadowPlane = shadowPlaneRef.current;
    if (!renderer || !hemi || !key || !rim || !shadowPlane) return;

    renderer.toneMappingExposure = lighting.exposure;

    hemi.color.set(lighting.fillSkyColor);
    hemi.groundColor.set(lighting.fillGroundColor);
    hemi.intensity = lighting.fillIntensity;

    key.color.set(lighting.keyColor);
    key.intensity = lighting.keyIntensity;

    const radius = 8.5;
    const azimRad = (lighting.keyAzimuth * Math.PI) / 180;
    const elevRad = (lighting.keyElevation * Math.PI) / 180;
    key.position.set(
      radius * Math.cos(elevRad) * Math.sin(azimRad),
      Math.max(1.2, radius * Math.sin(elevRad)),
      radius * Math.cos(elevRad) * Math.cos(azimRad)
    );

    rim.color.set(lighting.rimColor);
    rim.intensity = lighting.rimIntensity;
    // 轮廓光自动置于主光斜对侧后方形成通透边缘高光
    rim.position.set(
      -key.position.x * 0.85,
      Math.max(2.5, key.position.y * 0.65),
      -key.position.z * 0.85
    );

    (shadowPlane.material as THREE.ShadowMaterial).opacity = lighting.shadowOpacity;
  }, [lighting]);

  // 4. 响应相机焦距滑条 (28mm - 85mm)
  useEffect(() => {
    if (!cameraRef.current) return;
    cameraRef.current.fov = focalLengthToFov(focalLengthMm);
    cameraRef.current.updateProjectionMatrix();
  }, [focalLengthMm]);

  // 5. 加载动物 GLB 模型与骨骼增强
  useEffect(() => {
    if (!modelUrl || !modelStageRef.current || !sceneRef.current) return;
    let cancelled = false;

    onLoadStateChange(true, null);

    const loader = new GLTFLoader();
    loader.load(
      modelUrl,
      (gltf) => {
        if (cancelled || !modelStageRef.current || !sceneRef.current) return;

        if (mixerRef.current && currentDisplaySceneRef.current) {
          mixerRef.current.stopAllAction();
          mixerRef.current.uncacheRoot(currentDisplaySceneRef.current);
        }
        if (skeletonHelperRef.current) {
          sceneRef.current.remove(skeletonHelperRef.current);
          skeletonHelperRef.current.dispose();
          skeletonHelperRef.current = null;
        }
        modelStageRef.current.clear();

        const rawScene = gltf.scene;
        const enhancedClips = enhanceAnimalRigAndClips(rawScene, gltf.animations || []);

        pristineExportSceneRef.current = SkeletonUtils.clone(rawScene);

        let triangles = 0;
        let vertices = 0;
        let meshes = 0;
        const boneSet = new Set<THREE.Bone>();
        const topLevelBones: THREE.Bone[] = [];
        rawScene.traverse((obj) => {
          if ((obj as THREE.Bone).isBone) {
            const b = obj as THREE.Bone;
            boneSet.add(b);
            if (!(b.parent && (b.parent as THREE.Bone).isBone)) {
              topLevelBones.push(b);
            }
          }
          if ((obj as THREE.Mesh).isMesh) {
            const mesh = obj as THREE.Mesh;
            meshes++;
            mesh.castShadow = true;
            mesh.receiveShadow = true;
            mesh.frustumCulled = false;
            originalMaterialsMapRef.current.set(mesh, mesh.material);

            const geom = mesh.geometry;
            const pos = geom.getAttribute('position');
            if (pos) vertices += pos.count;
            const idx = geom.getIndex();
            triangles += idx ? Math.floor(idx.count / 3) : pos ? Math.floor(pos.count / 3) : 0;
          }
        });

        // 仅对单一根骨骼体系允许水平位移补偿；多根 IK 骨骼体系（Body + 四肢 IKLeg）已是原生原地动画，绝不锁死单根骨骼以免破坏奔跑与扑击解算
        rootBoneRef.current = topLevelBones.length === 1 ? topLevelBones[0] : null;
        canLockRootDriftRef.current = false;

        rawScene.updateMatrixWorld(true);
        // 严格仅对实际网格顶点计算贴地包围盒，彻底排除辅助骨骼影响，确保所有陆行/爬行动物脚底 100% 严丝合缝贴合 Y=0 地面！
        const box = new THREE.Box3();
        rawScene.traverse((obj) => {
          if ((obj as THREE.Mesh).isMesh) {
            const m = obj as THREE.Mesh;
            m.geometry.computeBoundingBox();
            if (m.geometry.boundingBox) {
              const mb = m.geometry.boundingBox.clone().applyMatrix4(m.matrixWorld);
              box.union(mb);
            }
          }
        });
        if (box.isEmpty()) box.setFromObject(rawScene);

        const size = new THREE.Vector3();
        const center = new THREE.Vector3();
        box.getSize(size);
        box.getCenter(center);

        const maxDim = Math.max(size.x, size.y, size.z, 0.001);
        const targetSpan = 1.80;
        const normScale = targetSpan / maxDim;

        const wrapper = new THREE.Group();
        wrapper.scale.setScalar(normScale);
        const groundY = isFloatingSpecies ? Math.max(0.38, -box.min.y * normScale + 0.32) : -box.min.y * normScale;
        const baseStageX = -center.x * normScale;
        const baseStageZ = -center.z * normScale;
        stageBaseXZRef.current = { x: baseStageX, z: baseStageZ };
        wrapper.position.set(baseStageX, groundY, baseStageZ);
        wrapper.add(rawScene);
        modelStageRef.current.add(wrapper);
        currentDisplaySceneRef.current = wrapper;

        wrapper.updateMatrixWorld(true);

        const skelHelper = new THREE.SkeletonHelper(wrapper);
        const skelMat = skelHelper.material as THREE.LineBasicMaterial;
        skelMat.depthTest = false;
        skelMat.depthWrite = false;
        skelMat.transparent = true;
        skelMat.opacity = 0.92;
        skelMat.color.setHex(0xf59e0b);
        skelHelper.renderOrder = 999;
        skelHelper.visible = runtimeFlagsRef.current.showSkeleton;
        sceneRef.current.add(skelHelper);
        skeletonHelperRef.current = skelHelper;

        applyShadingMode(
          wrapper,
          runtimeFlagsRef.current.shadingMode,
          runtimeFlagsRef.current.showMesh,
          originalMaterialsMapRef.current,
          clayMaterialRef.current
        );

        const visualHeight = Math.max(0.75, size.y * normScale);
        const baseFloorY = isFloatingSpecies ? 0.35 : 0.0;
        const targetY = baseFloorY + visualHeight * 0.52;
        defaultTargetRef.current.set(0, targetY, 0);
        defaultCamPosRef.current.set(3.68, targetY + 1.05, 4.68);

        if (cameraRef.current && controlsRef.current) {
          cameraRef.current.position.copy(defaultCamPosRef.current);
          controlsRef.current.target.copy(defaultTargetRef.current);
          controlsRef.current.update();
        }

        const mixer = new THREE.AnimationMixer(rawScene);
        mixerRef.current = mixer;
        clipsRef.current = enhancedClips;
        activeActionRef.current = null;

        const boneNames = Array.from(boneSet).map((b) => b.name || 'Bone');
        onModelLoaded(enhancedClips, {
          triangles,
          vertices,
          bones: boneSet.size,
          meshes,
          boneNames,
        });
        onLoadStateChange(false, null);
      },
      undefined,
      (err) => {
        if (cancelled) return;
        console.error('Failed to load GLB:', err);
        onLoadStateChange(false, '模型资产加载失败，请重试。');
      }
    );

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modelUrl, isFloatingSpecies]);

  // 6. 动作平滑过渡切换
  useEffect(() => {
    const mixer = mixerRef.current;
    const clips = clipsRef.current;
    if (!mixer || clips.length === 0) return;

    const safeIdx = Math.max(0, Math.min(clips.length - 1, activeClipIndex));
    const targetClip = clips[safeIdx];
    if (!targetClip) return;

    const nextAction = mixer.clipAction(targetClip);
    nextAction.reset();
    if (loopMode === 'once') {
      nextAction.setLoop(THREE.LoopOnce, 1);
      nextAction.clampWhenFinished = true;
    } else {
      nextAction.setLoop(THREE.LoopRepeat, Infinity);
      nextAction.clampWhenFinished = false;
    }

    const prevAction = activeActionRef.current;
    if (prevAction && prevAction !== nextAction) {
      nextAction.play();
      prevAction.crossFadeTo(nextAction, 0.2, false);
    } else {
      nextAction.fadeIn(0.15).play();
    }

    // 检测当前剪辑是否为真正产生跨场位移的 Root-Motion 动画（首尾世界水平位移 > 0.45 单位）；原生原地动作（如扑击前冲回位）绝不干预骨骼曲线
    canLockRootDriftRef.current = false;
    if (currentDisplaySceneRef.current) {
      currentDisplaySceneRef.current.position.x = stageBaseXZRef.current.x;
      currentDisplaySceneRef.current.position.z = stageBaseXZRef.current.z;
    }
    if (rootBoneRef.current && currentDisplaySceneRef.current && targetClip.duration > 0.05) {
      const rb = rootBoneRef.current;
      const savedTime = nextAction.time;
      mixer.update(0);
      currentDisplaySceneRef.current.updateMatrixWorld(true);
      const pStart = new THREE.Vector3();
      rb.getWorldPosition(pStart);

      nextAction.time = targetClip.duration * 0.98;
      mixer.update(0);
      currentDisplaySceneRef.current.updateMatrixWorld(true);
      const pEnd = new THREE.Vector3();
      rb.getWorldPosition(pEnd);

      nextAction.time = savedTime;
      mixer.update(0);

      const netHorizDrift = Math.hypot(pEnd.x - pStart.x, pEnd.z - pStart.z);
      if (netHorizDrift > 0.45) {
        canLockRootDriftRef.current = true;
        rootWorldStartXZRef.current = { x: pStart.x, z: pStart.z };
      }
    }

    nextAction.paused = !isPlaying;
    activeActionRef.current = nextAction;
    onTimeUpdate(0, targetClip.duration);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeClipIndex, loopMode, modelUrl]);

  // 7. 响应骨骼透视、白模/线框着色模式与蒙皮显隐
  useEffect(() => {
    if (skeletonHelperRef.current) {
      skeletonHelperRef.current.visible = showSkeleton;
    }
    if (currentDisplaySceneRef.current) {
      applyShadingMode(
        currentDisplaySceneRef.current,
        shadingMode,
        showMesh,
        originalMaterialsMapRef.current,
        clayMaterialRef.current
      );
    }
  }, [showSkeleton, shadingMode, showMesh]);

  return <div ref={containerRef} className="w-full h-full relative select-none cursor-grab active:cursor-grabbing" />;
});

function lockWorldHorizontalDrift(
  wrapper: THREE.Group,
  rootBone: THREE.Bone,
  startXZ: { x: number; z: number }
) {
  wrapper.updateMatrixWorld(true);
  const cur = new THREE.Vector3();
  rootBone.getWorldPosition(cur);
  wrapper.position.x -= cur.x - startXZ.x;
  wrapper.position.z -= cur.z - startXZ.z;
}

function applyShadingMode(
  root: THREE.Object3D,
  mode: ShadingInspectMode,
  showMesh: boolean,
  origMap: WeakMap<THREE.Mesh, THREE.Material | THREE.Material[]>,
  clayMat: THREE.MeshStandardMaterial
) {
  root.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      const mesh = obj as THREE.Mesh;
      mesh.visible = showMesh;

      const orig = origMap.get(mesh);
      if (mode === 'clay') {
        mesh.material = clayMat;
        clayMat.wireframe = false;
      } else if (orig) {
        mesh.material = orig;
        const mats = Array.isArray(orig) ? orig : [orig];
        for (const m of mats) {
          if (m && 'wireframe' in m) {
            (m as THREE.MeshStandardMaterial).wireframe = mode === 'wireframe';
          }
        }
      }
    }
  });
}
