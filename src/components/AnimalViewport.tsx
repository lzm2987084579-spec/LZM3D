import { useEffect, useRef, useImperativeHandle, forwardRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { enhanceAnimalRigAndClips } from '../utils/animationEnhancer';

export type BackdropTheme = 'obsidian' | 'blueprint' | 'dusk';

export interface ModelStats {
  triangles: number;
  vertices: number;
  bones: number;
  meshes: number;
  boneNames: string[];
}

export interface ViewportHandle {
  resetCamera: () => void;
  seekToTime: (timeSec: number) => void;
  stepFrame: (deltaFrames: number) => void;
  captureScreenshot: (filename: string) => void;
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
  showWireframe: boolean;
  showMesh: boolean;
  showGrid: boolean;
  inPlace: boolean;
  autoRotate: boolean;
  backdrop: BackdropTheme;
  onModelLoaded: (clips: THREE.AnimationClip[], stats: ModelStats) => void;
  onLoadStateChange: (loading: boolean, error: string | null) => void;
  onTimeUpdate: (currentTime: number, duration: number) => void;
}

const BACKDROP_COLORS: Record<BackdropTheme, { bg: number; fog: number; grid1: number; grid2: number }> = {
  obsidian: { bg: 0x11141c, fog: 0x11141c, grid1: 0x334155, grid2: 0x1e293b },
  blueprint: { bg: 0x0d1b2a, fog: 0x0d1b2a, grid1: 0x1d4ed8, grid2: 0x172554 },
  dusk: { bg: 0x1c1614, fog: 0x1c1614, grid1: 0x78350f, grid2: 0x29201b },
};

export const AnimalViewport = forwardRef<ViewportHandle, AnimalViewportProps>((props, ref) => {
  const {
    modelUrl,
    isFloatingSpecies,
    activeClipIndex,
    isPlaying,
    playbackSpeed,
    loopMode,
    showSkeleton,
    showWireframe,
    showMesh,
    showGrid,
    inPlace,
    autoRotate,
    backdrop,
    onModelLoaded,
    onLoadStateChange,
    onTimeUpdate,
  } = props;

  const containerRef = useRef<HTMLDivElement | null>(null);

  // 核心 Three.js 引用池
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const gridHelperRef = useRef<THREE.GridHelper | null>(null);
  const shadowPlaneRef = useRef<THREE.Mesh | null>(null);

  // 模型与骨骼动画状态
  const modelStageRef = useRef<THREE.Group | null>(null);
  const currentDisplaySceneRef = useRef<THREE.Group | null>(null);
  const pristineExportSceneRef = useRef<THREE.Object3D | null>(null);
  const skeletonHelperRef = useRef<THREE.SkeletonHelper | null>(null);
  const mixerRef = useRef<THREE.AnimationMixer | null>(null);
  const activeActionRef = useRef<THREE.AnimationAction | null>(null);
  const clipsRef = useRef<THREE.AnimationClip[]>([]);
  const rootBoneRef = useRef<THREE.Bone | null>(null);
  const rootBoneBaseXZRef = useRef<{ x: number; z: number }>({ x: 0, z: 0 });

  // 实时可变参数同步到渲染循环，避免重建 WebGL 上下文
  const runtimeFlagsRef = useRef({
    isPlaying,
    playbackSpeed,
    inPlace,
    showSkeleton,
    showWireframe,
    showMesh,
    autoRotate,
  });
  runtimeFlagsRef.current = {
    isPlaying,
    playbackSpeed,
    inPlace,
    showSkeleton,
    showWireframe,
    showMesh,
    autoRotate,
  };

  const defaultCamPosRef = useRef(new THREE.Vector3(3.2, 2.1, 3.8));
  const defaultTargetRef = useRef(new THREE.Vector3(0, 0.9, 0));

  useImperativeHandle(ref, () => ({
    resetCamera: () => {
      if (!cameraRef.current || !controlsRef.current) return;
      cameraRef.current.position.copy(defaultCamPosRef.current);
      controlsRef.current.target.copy(defaultTargetRef.current);
      controlsRef.current.update();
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
      if (runtimeFlagsRef.current.inPlace && rootBoneRef.current) {
        rootBoneRef.current.position.x = rootBoneBaseXZRef.current.x;
        rootBoneRef.current.position.z = rootBoneBaseXZRef.current.z;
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
    captureScreenshot: (filename: string) => {
      const renderer = rendererRef.current;
      const scene = sceneRef.current;
      const camera = cameraRef.current;
      if (!renderer || !scene || !camera) return;
      renderer.render(scene, camera);
      const dataUrl = renderer.domElement.toDataURL('image/png');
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

  // 1. 初始化 WebGL 场景、PBR 环境光与渲染循环
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(container.clientWidth || 800, container.clientHeight || 600);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);
    rendererRef.current = renderer;

    const scene = new THREE.Scene();
    const theme = BACKDROP_COLORS[backdrop];
    scene.background = new THREE.Color(theme.bg);
    scene.fog = new THREE.FogExp2(theme.fog, 0.045);
    sceneRef.current = scene;

    // Studio IBL 环境贴图
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    pmrem.dispose();

    const camera = new THREE.PerspectiveCamera(
      40,
      (container.clientWidth || 800) / (container.clientHeight || 600),
      0.05,
      150
    );
    camera.position.copy(defaultCamPosRef.current);
    cameraRef.current = camera;

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.065;
    controls.minDistance = 0.8;
    controls.maxDistance = 24;
    controls.maxPolarAngle = Math.PI * 0.52;
    controls.target.copy(defaultTargetRef.current);
    controls.update();
    controlsRef.current = controls;

    // 专业三点布光系统 (主光阴影 + 冷调补光 + 金色轮廓逆光)
    const hemiLight = new THREE.HemisphereLight(0xf8fafc, 0x1e293b, 0.75);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfffbeb, 1.85);
    keyLight.position.set(4.5, 7.5, 5.0);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(2048, 2048);
    keyLight.shadow.camera.near = 0.5;
    keyLight.shadow.camera.far = 25;
    const d = 4.5;
    keyLight.shadow.camera.left = -d;
    keyLight.shadow.camera.right = d;
    keyLight.shadow.camera.top = d;
    keyLight.shadow.camera.bottom = -d;
    keyLight.shadow.bias = -0.0005;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x60a5fa, 0.85);
    rimLight.position.set(-5.0, 3.5, -4.5);
    scene.add(rimLight);

    // 地面阴影接收圆盘 + 工作室坐标参考网格
    const shadowGeo = new THREE.CircleGeometry(9, 64);
    const shadowMat = new THREE.ShadowMaterial({ opacity: 0.38 });
    const shadowPlane = new THREE.Mesh(shadowGeo, shadowMat);
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.position.y = 0.001;
    shadowPlane.receiveShadow = true;
    scene.add(shadowPlane);
    shadowPlaneRef.current = shadowPlane;

    const grid = new THREE.GridHelper(18, 36, theme.grid1, theme.grid2);
    (grid.material as THREE.Material).transparent = true;
    (grid.material as THREE.Material).opacity = 0.55;
    scene.add(grid);
    gridHelperRef.current = grid;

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
        controlsRef.current.autoRotateSpeed = 1.6;
        controlsRef.current.update();
      }

      const mixer = mixerRef.current;
      const action = activeActionRef.current;
      if (mixer && action) {
        action.paused = !flags.isPlaying;
        mixer.timeScale = flags.playbackSpeed;
        if (flags.isPlaying) {
          mixer.update(dt);
        }
        if (flags.inPlace && rootBoneRef.current) {
          rootBoneRef.current.position.x = rootBoneBaseXZRef.current.x;
          rootBoneRef.current.position.z = rootBoneBaseXZRef.current.z;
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
      renderer.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 2. 响应背景主题与地面网格显隐切换
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    const theme = BACKDROP_COLORS[backdrop];
    scene.background = new THREE.Color(theme.bg);
    scene.fog = new THREE.FogExp2(theme.fog, 0.045);

    if (gridHelperRef.current) {
      scene.remove(gridHelperRef.current);
      gridHelperRef.current.geometry.dispose();
    }
    const grid = new THREE.GridHelper(18, 36, theme.grid1, theme.grid2);
    (grid.material as THREE.Material).transparent = true;
    (grid.material as THREE.Material).opacity = 0.55;
    grid.visible = showGrid;
    scene.add(grid);
    gridHelperRef.current = grid;
  }, [backdrop, showGrid]);

  // 3. 异步加载指定动物 GLB 资产、自动构建骨架增强与相机自适应取景
  useEffect(() => {
    if (!modelUrl || !modelStageRef.current || !sceneRef.current) return;
    let cancelled = false;

    onLoadStateChange(true, null);

    const loader = new GLTFLoader();
    loader.load(
      modelUrl,
      (gltf) => {
        if (cancelled || !modelStageRef.current || !sceneRef.current) return;

        // 清理旧模型与旧 SkeletonHelper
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

        // 保存一份 1:1 原始比例的纯净克隆，专门用于高精度二进制 FBX 导出
        pristineExportSceneRef.current = SkeletonUtils.clone(rawScene);

        // 开启投射/接收阴影，统计面数、顶点数与骨骼清单
        let triangles = 0;
        let vertices = 0;
        let meshes = 0;
        const boneSet = new Set<THREE.Bone>();
        let detectedRootBone: THREE.Bone | null = null;

        rawScene.traverse((obj) => {
          if ((obj as THREE.Bone).isBone) {
            const b = obj as THREE.Bone;
            boneSet.add(b);
            if (!detectedRootBone && !(b.parent && (b.parent as THREE.Bone).isBone)) {
              detectedRootBone = b;
            }
          }
          if ((obj as THREE.Mesh).isMesh) {
            const mesh = obj as THREE.Mesh;
            meshes++;
            mesh.castShadow = true;
            mesh.receiveShadow = true;
            mesh.frustumCulled = false;

            const geom = mesh.geometry;
            const pos = geom.getAttribute('position');
            if (pos) vertices += pos.count;
            const idx = geom.getIndex();
            triangles += idx ? Math.floor(idx.count / 3) : pos ? Math.floor(pos.count / 3) : 0;
          }
        });

        rootBoneRef.current = detectedRootBone;
        if (detectedRootBone) {
          rootBoneBaseXZRef.current = {
            x: (detectedRootBone as THREE.Bone).position.x,
            z: (detectedRootBone as THREE.Bone).position.z,
          };
        }

        // 计算精确包围盒并将模型规整到标准 2.2 单位视觉尺寸，消除不同物种原始导出尺寸差异
        rawScene.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(rawScene);
        const size = new THREE.Vector3();
        const center = new THREE.Vector3();
        box.getSize(size);
        box.getCenter(center);

        const maxDim = Math.max(size.x, size.y, size.z, 0.001);
        const targetSpan = 2.35;
        const normScale = targetSpan / maxDim;

        const wrapper = new THREE.Group();
        wrapper.scale.setScalar(normScale);
        const hoverOffset = isFloatingSpecies ? 0.65 : 0.0;
        wrapper.position.set(
          -center.x * normScale,
          -box.min.y * normScale + hoverOffset,
          -center.z * normScale
        );
        wrapper.add(rawScene);
        modelStageRef.current.add(wrapper);
        currentDisplaySceneRef.current = wrapper;

        wrapper.updateMatrixWorld(true);

        // 构建 X-Ray 透视发光骨骼辅助器 (SkeletonHelper)
        const skelHelper = new THREE.SkeletonHelper(wrapper);
        const skelMat = skelHelper.material as THREE.LineBasicMaterial;
        skelMat.depthTest = false;
        skelMat.depthWrite = false;
        skelMat.transparent = true;
        skelMat.opacity = 0.92;
        skelMat.color.setHex(0xfbbf24);
        skelHelper.renderOrder = 999;
        skelHelper.visible = runtimeFlagsRef.current.showSkeleton;
        sceneRef.current.add(skelHelper);
        skeletonHelperRef.current = skelHelper;

        // 同步初始 Wireframe 与 Mesh 显隐开关
        applyMaterialOverrides(wrapper, runtimeFlagsRef.current.showWireframe, runtimeFlagsRef.current.showMesh);

        // 自适应设置理想观察机位 (3/4 侧前斜向黄金展示角)
        const visualHeight = Math.max(0.9, size.y * normScale);
        const targetY = hoverOffset + visualHeight * 0.45;
        defaultTargetRef.current.set(0, targetY, 0);
        defaultCamPosRef.current.set(2.85, targetY + 1.05, 3.45);

        if (cameraRef.current && controlsRef.current) {
          cameraRef.current.position.copy(defaultCamPosRef.current);
          controlsRef.current.target.copy(defaultTargetRef.current);
          controlsRef.current.update();
        }

        // 初始化 AnimationMixer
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
        onLoadStateChange(false, '模型文件加载失败，请检查文件路径或网络连接。');
      }
    );

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modelUrl, isFloatingSpecies]);

  // 4. 响应动作剪辑切换（使用 crossFadeTo 实现丝滑骨骼姿态过渡）与循环模式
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
      prevAction.crossFadeTo(nextAction, 0.22, false);
    } else {
      nextAction.fadeIn(0.15).play();
    }

    nextAction.paused = !isPlaying;
    activeActionRef.current = nextAction;
    onTimeUpdate(0, targetClip.duration);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeClipIndex, loopMode, modelUrl]);

  // 5. 响应骨骼、线框与蒙皮显隐开关
  useEffect(() => {
    if (skeletonHelperRef.current) {
      skeletonHelperRef.current.visible = showSkeleton;
    }
    if (currentDisplaySceneRef.current) {
      applyMaterialOverrides(currentDisplaySceneRef.current, showWireframe, showMesh);
    }
  }, [showSkeleton, showWireframe, showMesh]);

  return <div ref={containerRef} className="w-full h-full relative select-none cursor-grab active:cursor-grabbing" />;
});

function applyMaterialOverrides(root: THREE.Object3D, wireframe: boolean, showMesh: boolean) {
  root.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      const mesh = obj as THREE.Mesh;
      mesh.visible = showMesh;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of mats) {
        if (m && 'wireframe' in m) {
          (m as THREE.MeshStandardMaterial).wireframe = wireframe;
        }
      }
    }
  });
}
