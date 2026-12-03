import { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import * as THREE from 'three';
import {
  Search,
  Play,
  Pause,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  Bone,
  Download,
  FolderArchive,
  Share2,
  Upload,
  Repeat,
  Sparkles,
  Check,
  HelpCircle,
  X,
  Eye,
  EyeOff,
  Maximize2,
  Sun,
  Moon,
  SlidersHorizontal,
  Palette,
  Lightbulb,
  Film,
  Cat,
  Focus,
  RotateCcw,
} from 'lucide-react';
import {
  ANIMAL_CATALOG,
  SPECIES_CATEGORIES,
  ACTION_GROUP_META,
  classifyAnimationClip,
  type AnimalEntry,
  type SpeciesCategory,
  type ActionStateGroup,
  type CategorizedClip,
} from './data/animals';
import {
  STAGE_BACKDROPS,
  LIGHTING_PRESETS,
  type StageBackdropId,
  type GroundMode,
  type ShadingInspectMode,
} from './data/studioPresets';
import {
  AnimalViewport,
  type ViewportHandle,
  type ModelStats,
  type LightingConfig,
} from './components/AnimalViewport';
import { AxisGizmo, type SnapViewDirection } from './components/AxisGizmo';
import { SpeciesGlyph } from './components/SpeciesGlyph';
import { downloadSingleClipFBX, downloadFullPackZip } from './utils/exportService';

type DockDrawerTab = 'models' | 'actions' | 'export' | 'stage' | 'lighting' | null;

const SPEED_CYCLE = [1.0, 1.5, 2.0, 0.25, 0.5];

function formatTimecode(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00.0';
  const mins = Math.floor(sec / 60);
  const rem = sec - mins * 60;
  return `${mins}:${rem.toFixed(1).padStart(4, '0')}`;
}

export function App() {
  const viewportRef = useRef<ViewportHandle | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraQuatRef = useRef<THREE.Quaternion>(new THREE.Quaternion());

  // 支持拖入或上传本地 GLB
  const [customAnimals, setCustomAnimals] = useState<AnimalEntry[]>([]);
  const allAnimals = useMemo(() => [...customAnimals, ...ANIMAL_CATALOG], [customAnimals]);

  const initialAnimalId = useMemo(() => {
    const params = new URLSearchParams(window.location.search);
    const q = params.get('animal');
    return q && ANIMAL_CATALOG.some((a) => a.id === q) ? q : ANIMAL_CATALOG[0].id;
  }, []);

  const [selectedAnimalId, setSelectedAnimalId] = useState<string>(initialAnimalId);
  const [speciesFilter, setSpeciesFilter] = useState<SpeciesCategory>('all');
  const [animalSearch, setAnimalSearch] = useState<string>('');

  const [actionGroupFilter, setActionGroupFilter] = useState<'all' | ActionStateGroup>('all');
  const [actionSearch, setActionSearch] = useState<string>('');

  // Resonance Studio 风格悬浮抽屉与气泡菜单状态（默认收起抽屉，100% 展现全屏无影棚舞台）
  const [activeDrawer, setActiveDrawer] = useState<DockDrawerTab>(null);
  const [showDisplayPopover, setShowDisplayPopover] = useState<boolean>(false);
  const [showSnapPopover, setShowSnapPopover] = useState<boolean>(false);
  const [hideAllUi, setHideAllUi] = useState<boolean>(false);
  const [collapsePlaybar, setCollapsePlaybar] = useState<boolean>(false);

  // 3D 模型与播放状态
  const [rawClips, setRawClips] = useState<THREE.AnimationClip[]>([]);
  const [activeClipIndex, setActiveClipIndex] = useState<number>(0);
  const [modelStats, setModelStats] = useState<ModelStats>({
    triangles: 0,
    vertices: 0,
    bones: 0,
    meshes: 0,
    boneNames: [],
  });
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [isPlaying, setIsPlaying] = useState<boolean>(true);
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(1.0);
  const [loopMode, setLoopMode] = useState<'loop' | 'once'>('loop');
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [duration, setDuration] = useState<number>(1);

  // 舞台画面与检视状态（默认采用 Resonance 标志性纯净浅白无影棚 + 棚拍柔光 + 只留地面阴影）
  const [backdropId, setBackdropId] = useState<StageBackdropId>('pure_light');
  const [customBackdropHex, setCustomBackdropHex] = useState<string>('#e8ecf2');
  const [groundMode, setGroundMode] = useState<GroundMode>('shadow');
  const [shadingMode, setShadingMode] = useState<ShadingInspectMode>('standard');
  const [showSkeleton, setShowSkeleton] = useState<boolean>(false);
  const [showMesh, setShowMesh] = useState<boolean>(true);
  const [inPlace, setInPlace] = useState<boolean>(true);
  const [autoRotate, setAutoRotate] = useState<boolean>(false);
  const [focalLengthMm, setFocalLengthMm] = useState<number>(50);

  // 灯光预设与实时微调状态
  const [activeLightingPresetId, setActiveLightingPresetId] = useState<string>(LIGHTING_PRESETS[0].id);
  const [lighting, setLighting] = useState<LightingConfig>(() => ({
    keyColor: LIGHTING_PRESETS[0].keyColor,
    keyIntensity: LIGHTING_PRESETS[0].keyIntensity,
    keyAzimuth: LIGHTING_PRESETS[0].keyAzimuth,
    keyElevation: LIGHTING_PRESETS[0].keyElevation,
    fillSkyColor: LIGHTING_PRESETS[0].fillSkyColor,
    fillGroundColor: LIGHTING_PRESETS[0].fillGroundColor,
    fillIntensity: LIGHTING_PRESETS[0].fillIntensity,
    rimColor: LIGHTING_PRESETS[0].rimColor,
    rimIntensity: LIGHTING_PRESETS[0].rimIntensity,
    exposure: LIGHTING_PRESETS[0].exposure,
    shadowOpacity: LIGHTING_PRESETS[0].shadowOpacity,
  }));

  // 摄影快门画质设置
  const [photoScale, setPhotoScale] = useState<1 | 2 | 4>(2);
  const [photoTransparent, setPhotoTransparent] = useState<boolean>(false);

  // FBX 导出配置
  const [exportWithSkin, setExportWithSkin] = useState<boolean>(true);
  const [exportFps, setExportFps] = useState<30 | 60>(30);
  const [zipProgress, setZipProgress] = useState<{ current: number; total: number } | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState<boolean>(false);

  const [showBoneModal, setShowBoneModal] = useState<boolean>(false);
  const [showGuideModal, setShowGuideModal] = useState<boolean>(false);

  // 自动根据当前无影棚背景亮度自适应毛玻璃浅色/深色主题
  const isDarkUi = useMemo(() => {
    if (backdropId === 'custom') {
      const c = new THREE.Color(customBackdropHex);
      return c.r * 0.299 + c.g * 0.587 + c.b * 0.114 < 0.48;
    }
    const preset = STAGE_BACKDROPS.find((b) => b.id === backdropId);
    return preset ? preset.isDark : false;
  }, [backdropId, customBackdropHex]);

  const glassClass = isDarkUi ? 'nx-glass-dark' : 'nx-glass-light';
  const scrollClass = isDarkUi ? 'nx-scroll nx-scroll-dark' : 'nx-scroll nx-scroll-light';
  const sliderClass = isDarkUi ? 'nx-slider-dark' : 'nx-slider-light';
  const inkActiveClass = isDarkUi
    ? 'bg-[#f5f5f7] text-[#14161f] font-semibold shadow-sm'
    : 'bg-[#1d1d1f] text-white font-semibold shadow-sm';
  const mutedTextClass = isDarkUi ? 'text-zinc-400' : 'text-slate-500';
  const subtleBgClass = isDarkUi ? 'bg-white/7 hover:bg-white/12' : 'bg-slate-900/5 hover:bg-slate-900/9';
  const hairlineClass = isDarkUi ? 'border-white/10' : 'border-slate-900/8';

  const selectedAnimal = useMemo(
    () => allAnimals.find((a) => a.id === selectedAnimalId) || allAnimals[0],
    [allAnimals, selectedAnimalId]
  );

  const isFloatingSpecies = useMemo(() => {
    return (
      selectedAnimal.category === 'marine' ||
      selectedAnimal.id === 'flamingo' ||
      selectedAnimal.id === 'parrot' ||
      selectedAnimal.id === 'stork' ||
      selectedAnimal.id === 'wasp'
    );
  }, [selectedAnimal]);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
  }, []);

  useEffect(() => {
    if (!toastMsg) return;
    const t = setTimeout(() => setToastMsg(null), 3500);
    return () => clearTimeout(t);
  }, [toastMsg]);

  useEffect(() => {
    if (selectedAnimalId.startsWith('custom_')) return;
    const url = new URL(window.location.href);
    url.searchParams.set('animal', selectedAnimalId);
    window.history.replaceState({}, '', url.toString());
  }, [selectedAnimalId]);

  const categorizedClips: CategorizedClip[] = useMemo(() => {
    return rawClips.map((clip, idx) => classifyAnimationClip(clip.name, idx, clip.duration, exportFps));
  }, [rawClips, exportFps]);

  const quickStateSlots = useMemo(() => {
    const findIdx = (matcher: (c: CategorizedClip) => boolean) => categorizedClips.findIndex(matcher);
    const idleIdx = findIdx((c) => c.group === 'idle');
    const walkIdx = findIdx((c) => c.group === 'locomotion' && /walk|glide|cruise/i.test(c.cleanEn));
    const runIdx = findIdx(
      (c) =>
        c.group === 'locomotion' &&
        /gallop|run|sprint|flight/i.test(c.cleanEn) &&
        !/leap|jump/i.test(c.cleanEn)
    );
    const attackIdx = findIdx((c) => c.group === 'combat');
    const deathIdx = findIdx((c) => c.group === 'reaction' && /death|fall|roll/i.test(c.cleanEn));

    return [
      { key: '1', short: '待机', idx: idleIdx },
      { key: '2', short: '行走', idx: walkIdx },
      { key: '3', short: '奔跑', idx: runIdx },
      { key: '4', short: '攻击', idx: attackIdx },
      { key: '5', short: '死亡', idx: deathIdx },
    ].filter((s) => s.idx >= 0);
  }, [categorizedClips]);

  const filteredAnimals = useMemo(() => {
    const q = animalSearch.trim().toLowerCase();
    return allAnimals.filter((item) => {
      if (speciesFilter !== 'all' && item.category !== speciesFilter) return false;
      if (!q) return true;
      return (
        item.nameZh.toLowerCase().includes(q) ||
        item.nameEn.toLowerCase().includes(q) ||
        item.rigType.toLowerCase().includes(q) ||
        item.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [allAnimals, speciesFilter, animalSearch]);

  const groupedClips = useMemo(() => {
    const q = actionSearch.trim().toLowerCase();
    const filtered = categorizedClips.filter((clip) => {
      if (actionGroupFilter !== 'all' && clip.group !== actionGroupFilter) return false;
      if (!q) return true;
      return (
        clip.labelZh.toLowerCase().includes(q) ||
        clip.cleanEn.toLowerCase().includes(q) ||
        clip.rawName.toLowerCase().includes(q)
      );
    });

    const order: ActionStateGroup[] = ['idle', 'locomotion', 'combat', 'reaction', 'special'];
    return order
      .map((grp) => ({
        group: grp,
        meta: ACTION_GROUP_META[grp],
        items: filtered.filter((c) => c.group === grp),
      }))
      .filter((sec) => sec.items.length > 0);
  }, [categorizedClips, actionGroupFilter, actionSearch]);

  const handleModelLoaded = useCallback((clips: THREE.AnimationClip[], stats: ModelStats) => {
    setRawClips(clips);
    setModelStats(stats);
    const classified = clips.map((c, idx) => classifyAnimationClip(c.name, idx, c.duration));
    const defaultIdle = classified.findIndex((c) => /^Idle$/i.test(c.cleanEn));
    const anyIdle = classified.findIndex((c) => c.group === 'idle');
    setActiveClipIndex(defaultIdle >= 0 ? defaultIdle : anyIdle >= 0 ? anyIdle : 0);
    setIsPlaying(true);
  }, []);

  const handleLoadStateChange = useCallback((loading: boolean, error: string | null) => {
    setIsLoading(loading);
    setLoadError(error);
  }, []);

  const handleTimeUpdate = useCallback((t: number, dur: number) => {
    setCurrentTime(t);
    setDuration(Math.max(0.01, dur));
  }, []);

  const applyLightingPreset = useCallback((presetId: string) => {
    const p = LIGHTING_PRESETS.find((item) => item.id === presetId);
    if (!p) return;
    setActiveLightingPresetId(p.id);
    setLighting({
      keyColor: p.keyColor,
      keyIntensity: p.keyIntensity,
      keyAzimuth: p.keyAzimuth,
      keyElevation: p.keyElevation,
      fillSkyColor: p.fillSkyColor,
      fillGroundColor: p.fillGroundColor,
      fillIntensity: p.fillIntensity,
      rimColor: p.rimColor,
      rimIntensity: p.rimIntensity,
      exposure: p.exposure,
      shadowOpacity: p.shadowOpacity,
    });
  }, []);

  const handleDownloadSingleFBX = useCallback(
    (targetIdx?: number) => {
      const vp = viewportRef.current;
      if (!vp) return;
      const { exportRoot, clips } = vp.getExportableData();
      const idx = targetIdx ?? activeClipIndex;
      const clip = clips[idx];
      const meta = categorizedClips[idx];
      if (!exportRoot || !clip || !meta) {
        showToast('模型正在准备中，请稍候。');
        return;
      }

      const res = downloadSingleClipFBX(exportRoot, clip, meta, {
        animalId: selectedAnimal.id,
        animalNameEn: selectedAnimal.nameEn,
        animalNameZh: selectedAnimal.nameZh,
        includeMesh: exportWithSkin,
        inPlace,
        fps: exportFps,
      });
      showToast(`已导出二进制 FBX：${res.filename} (${res.sizeKB} KB)`);
    },
    [activeClipIndex, categorizedClips, selectedAnimal, exportWithSkin, inPlace, exportFps, showToast]
  );

  const handleDownloadFullPack = useCallback(async () => {
    if (zipProgress) return;
    if (selectedAnimal.staticFbxPackUrl) {
      window.open(selectedAnimal.staticFbxPackUrl, '_blank', 'noopener');
      return;
    }
    const vp = viewportRef.current;
    if (!vp) return;
    const { exportRoot, clips } = vp.getExportableData();
    if (!exportRoot || clips.length === 0) return;

    try {
      setZipProgress({ current: 0, total: clips.length });
      const res = await downloadFullPackZip(
        exportRoot,
        clips,
        categorizedClips,
        {
          animalId: selectedAnimal.id,
          animalNameEn: selectedAnimal.nameEn,
          animalNameZh: selectedAnimal.nameZh,
          includeMesh: exportWithSkin,
          inPlace,
          fps: exportFps,
        },
        (done, total) => setZipProgress({ current: done, total })
      );
      showToast(`已生成全套 ${res.count} 个 FBX 资产包：${res.filename}`);
    } catch (e) {
      console.error(e);
      showToast('压缩打包失败，请重试。');
    } finally {
      setZipProgress(null);
    }
  }, [zipProgress, selectedAnimal, categorizedClips, exportWithSkin, inPlace, exportFps, showToast]);

  const handleImportLocalGlb = useCallback(
    (file: File) => {
      const objectUrl = URL.createObjectURL(file);
      const baseName = file.name.replace(/\.(glb|gltf)$/i, '');
      const customId = `custom_${Date.now()}`;
      const newEntry: AnimalEntry = {
        id: customId,
        nameZh: baseName,
        nameEn: baseName,
        category: 'predator',
        rigType: 'Custom GLB Asset',
        file: objectUrl,
        accent: '#f59e0b',
        badge: '导入',
        tags: ['custom', baseName],
        description: '本地导入的 3D 模型资产，支持实时检视并导出二进制 FBX 骨骼动画。',
      };
      setCustomAnimals((prev) => [newEntry, ...prev]);
      setSpeciesFilter('all');
      setSelectedAnimalId(customId);
      showToast(`已载入 "${file.name}"，可预览或一键导出 FBX！`);
    },
    [showToast]
  );

  const handleShutterCapture = useCallback(() => {
    const activeMeta = categorizedClips[activeClipIndex];
    const tag = photoTransparent ? 'Transparent' : `${photoScale}K`;
    const filename = `LZM3D_${selectedAnimal.nameEn.replace(/\s+/g, '_')}_${
      activeMeta?.cleanEn.replace(/\s+/g, '_') || 'Pose'
    }_${tag}.png`;
    viewportRef.current?.capturePhoto({
      filename,
      scale: photoScale,
      transparent: photoTransparent,
    });
    showToast(`已拍摄保存 ${photoScale}K ${photoTransparent ? '透明通道 ' : ''}高清快照！`);
  }, [categorizedClips, activeClipIndex, photoTransparent, photoScale, selectedAnimal.nameEn, showToast]);

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.();
    } else {
      document.exitFullscreen?.();
    }
  };

  // 全局快捷键支持 (Space 播放暂停 / H 隐藏界面 / T 收起播放条 / S 骨骼 / R 重置视角 / [ ] 切动作 / 1~5 切状态机)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;

      if (e.code === 'Space') {
        e.preventDefault();
        setIsPlaying((p) => !p);
      } else if (e.key === 'h' || e.key === 'H') {
        setHideAllUi((v) => !v);
      } else if (e.key === 't' || e.key === 'T') {
        setCollapsePlaybar((v) => !v);
      } else if (e.key === 's' || e.key === 'S') {
        setShowSkeleton((v) => !v);
      } else if (e.key === 'w' || e.key === 'W') {
        setShadingMode((m) => (m === 'wireframe' ? 'standard' : 'wireframe'));
      } else if (e.key === 'r' || e.key === 'R') {
        viewportRef.current?.resetCamera();
      } else if (e.key === '[') {
        setActiveClipIndex((idx) => (rawClips.length > 0 ? (idx - 1 + rawClips.length) % rawClips.length : 0));
      } else if (e.key === ']') {
        setActiveClipIndex((idx) => (rawClips.length > 0 ? (idx + 1) % rawClips.length : 0));
      } else if (e.key === 'Escape') {
        setHideAllUi(false);
        setActiveDrawer(null);
        setShowDisplayPopover(false);
        setShowSnapPopover(false);
      } else {
        const slot = quickStateSlots.find((s) => s.key === e.key);
        if (slot) {
          setActiveClipIndex(slot.idx);
          setIsPlaying(true);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [quickStateSlots, rawClips.length]);

  const toggleDrawer = (tab: Exclude<DockDrawerTab, null>) => {
    setShowDisplayPopover(false);
    setShowSnapPopover(false);
    setActiveDrawer((prev) => (prev === tab ? null : tab));
  };

  const activeClipMeta = categorizedClips[activeClipIndex];
  const currentFrame = Math.max(0, Math.round(currentTime * exportFps));
  const totalFrames = Math.max(1, Math.round(duration * exportFps));

  return (
    <div
      className="relative w-screen h-dvh overflow-hidden select-none"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        const dropped = e.dataTransfer.files?.[0];
        if (dropped && /\.(glb|gltf)$/i.test(dropped.name)) {
          handleImportLocalGlb(dropped);
        }
      }}
    >
      {/* ================= 底层：100% 全屏无边 3D 摄影棚画布 ================= */}
      <div
        className="absolute inset-0 z-0"
        onPointerDown={() => {
          if (showDisplayPopover) setShowDisplayPopover(false);
          if (showSnapPopover) setShowSnapPopover(false);
        }}
      >
        <AnimalViewport
          ref={viewportRef}
          modelUrl={selectedAnimal.file}
          isFloatingSpecies={isFloatingSpecies}
          activeClipIndex={activeClipIndex}
          isPlaying={isPlaying}
          playbackSpeed={playbackSpeed}
          loopMode={loopMode}
          showSkeleton={showSkeleton}
          shadingMode={shadingMode}
          showMesh={showMesh}
          groundMode={groundMode}
          inPlace={inPlace}
          autoRotate={autoRotate}
          focalLengthMm={focalLengthMm}
          backdropId={backdropId}
          customBackdropHex={customBackdropHex}
          lighting={lighting}
          cameraQuatRef={cameraQuatRef}
          onModelLoaded={handleModelLoaded}
          onLoadStateChange={handleLoadStateChange}
          onTimeUpdate={handleTimeUpdate}
        />
      </div>

      {/* 优雅加载胶囊 */}
      {isLoading && (
        <div className="absolute inset-0 z-30 pointer-events-none flex items-center justify-center">
          <div className={`${glassClass} px-5 py-3 rounded-full flex items-center gap-3`}>
            <div className="w-4 h-4 rounded-full border-2 border-amber-500/30 border-t-amber-500 animate-spin" />
            <span className="text-xs font-semibold tracking-wide">
              正在准备 {selectedAnimal.nameZh} ({selectedAnimal.nameEn})…
            </span>
          </div>
        </div>
      )}

      {loadError && (
        <div className="absolute inset-0 z-30 pointer-events-none flex items-center justify-center p-4">
          <div className={`${glassClass} px-5 py-3 rounded-2xl text-xs text-rose-500 font-medium`}>
            {loadError}
          </div>
        </div>
      )}

      {/* 隐藏全部 UI 时的右上角极简唤醒胶囊 */}
      {hideAllUi && (
        <button
          onClick={() => setHideAllUi(false)}
          className={`fixed top-4 right-4 z-40 ${glassClass} px-3.5 py-1.5 rounded-full text-xs font-medium flex items-center gap-1.5 cursor-pointer opacity-65 hover:opacity-100 transition`}
        >
          <Eye className="w-3.5 h-3.5" />
          <span>显示界面 (H)</span>
        </button>
      )}

      {/* ================= 悬浮毛玻璃 UI 层 ================= */}
      {!hideAllUi && (
        <>
          {/* 1. 左上角悬浮胶囊（品牌 · 当前动物切换 · 3D 标签 · 一键导 FBX · 导入 GLB） */}
          <div className={`fixed top-3.5 left-3.5 z-30 ${glassClass} rounded-full p-1.5 flex items-center gap-1`}>
            <div className="flex items-center gap-1.5 pl-2.5 pr-2 py-1">
              <Sparkles className="w-3.5 h-3.5 text-amber-500" />
              <span className="text-xs font-extrabold tracking-tight">LZM3D</span>
            </div>

            <div className={`h-4 w-px ${isDarkUi ? 'bg-white/12' : 'bg-slate-900/10'}`} />

            <button
              onClick={() => toggleDrawer('models')}
              className={`flex items-center gap-2 pl-1.5 pr-2.5 py-1 rounded-full text-xs font-semibold transition cursor-pointer ${subtleBgClass}`}
              title="切换动物角色"
            >
              <SpeciesGlyph
                animalId={selectedAnimal.id}
                category={selectedAnimal.category}
                accent={selectedAnimal.accent}
                isDark={isDarkUi}
                sizeClass="w-6 h-6"
              />
              <span className="max-w-[110px] truncate">{selectedAnimal.nameZh}</span>
              <ChevronDown className={`w-3.5 h-3.5 ${mutedTextClass}`} />
            </button>

            <span
              className={`hidden sm:inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-semibold ${subtleBgClass}`}
            >
              3D · {modelStats.bones}骨
            </span>

            <button
              onClick={() => handleDownloadSingleFBX()}
              disabled={isLoading || rawClips.length === 0}
              className={`inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs transition cursor-pointer disabled:opacity-50 ${inkActiveClass}`}
              title="立即将当前播放动作导出为二进制 .fbx 文件"
            >
              <Download className="w-3 h-3 stroke-[2.2]" />
              <span>下载 FBX</span>
            </button>

            <input
              ref={fileInputRef}
              type="file"
              accept=".glb,.gltf"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleImportLocalGlb(f);
                e.target.value = '';
              }}
            />
            <button
              onClick={() => fileInputRef.current?.click()}
              className={`hidden md:inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium transition cursor-pointer ${subtleBgClass}`}
              title="导入本地 .glb 模型预览并转换 FBX"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>导入</span>
            </button>
          </div>

          {/* 2. 右上角悬浮胶囊（显示检视菜单 · 浅/深棚切换 · 全屏 · 隐藏界面 H · 分享与指南） */}
          <div className="fixed top-3.5 right-3.5 z-30 flex flex-col items-end gap-2">
            <div className={`${glassClass} rounded-full p-1.5 flex items-center gap-1`}>
              <button
                onClick={() => {
                  setShowDisplayPopover((v) => !v);
                  setShowSnapPopover(false);
                }}
                className={`px-2.5 py-1 rounded-full text-xs font-medium flex items-center gap-1.5 transition cursor-pointer ${
                  showDisplayPopover || showSkeleton || shadingMode !== 'standard'
                    ? inkActiveClass
                    : subtleBgClass
                }`}
                title="显示与骨骼检视开关"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">显示</span>
              </button>

              <button
                onClick={() =>
                  setBackdropId((prev) => (prev === 'obsidian_dark' ? 'pure_light' : 'obsidian_dark'))
                }
                className={`p-1.5 rounded-full transition cursor-pointer ${subtleBgClass}`}
                title={isDarkUi ? '切换为纯净浅白无影棚' : '切换为深邃暗房无影棚'}
              >
                {isDarkUi ? <Sun className="w-3.5 h-3.5 text-amber-400" /> : <Moon className="w-3.5 h-3.5" />}
              </button>

              <button
                onClick={toggleFullscreen}
                className={`hidden sm:flex p-1.5 rounded-full transition cursor-pointer ${subtleBgClass}`}
                title="全屏预览"
              >
                <Maximize2 className="w-3.5 h-3.5" />
              </button>

              <button
                onClick={() => setHideAllUi(true)}
                className={`p-1.5 rounded-full transition cursor-pointer ${subtleBgClass}`}
                title="隐藏界面 (快捷键 H)"
              >
                <EyeOff className="w-3.5 h-3.5" />
              </button>

              <button
                onClick={() => {
                  navigator.clipboard?.writeText(window.location.href);
                  setCopiedLink(true);
                  showToast('已复制当前动物专属链接！');
                  setTimeout(() => setCopiedLink(false), 2000);
                }}
                className={`p-1.5 rounded-full transition cursor-pointer ${subtleBgClass}`}
                title="复制当前动物分享链接"
              >
                {copiedLink ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Share2 className="w-3.5 h-3.5" />}
              </button>

              <button
                onClick={() => setShowGuideModal(true)}
                className={`p-1.5 rounded-full transition cursor-pointer ${subtleBgClass}`}
                title="游戏引擎导入说明与快捷键"
              >
                <HelpCircle className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* 右上角展开的“显示与检视细节”毛玻璃浮层 */}
            {showDisplayPopover && (
              <div className={`${glassClass} nx-drawer-enter rounded-2xl p-3.5 w-64 space-y-3`}>
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold">渲染与骨骼检视</span>
                  <span className={`text-[11px] ${mutedTextClass}`}>
                    {modelStats.triangles.toLocaleString()} 面
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-1.5 text-xs">
                  <button
                    onClick={() => setShowSkeleton((v) => !v)}
                    className={`py-1.5 px-2.5 rounded-xl flex items-center justify-center gap-1.5 transition cursor-pointer ${
                      showSkeleton ? inkActiveClass : subtleBgClass
                    }`}
                  >
                    <Bone className="w-3.5 h-3.5" />
                    <span>骨骼 (S)</span>
                  </button>

                  <button
                    onClick={() => {
                      const next = !showMesh;
                      setShowMesh(next);
                      if (!next) setShowSkeleton(true);
                    }}
                    className={`py-1.5 px-2.5 rounded-xl flex items-center justify-center gap-1.5 transition cursor-pointer ${
                      !showMesh ? inkActiveClass : subtleBgClass
                    }`}
                  >
                    <span>{showMesh ? '显示蒙皮' : '纯骨骼态'}</span>
                  </button>

                  <button
                    onClick={() => setShadingMode((m) => (m === 'clay' ? 'standard' : 'clay'))}
                    className={`py-1.5 px-2.5 rounded-xl transition cursor-pointer ${
                      shadingMode === 'clay' ? inkActiveClass : subtleBgClass
                    }`}
                  >
                    雕塑白模
                  </button>

                  <button
                    onClick={() => setShadingMode((m) => (m === 'wireframe' ? 'standard' : 'wireframe'))}
                    className={`py-1.5 px-2.5 rounded-xl transition cursor-pointer ${
                      shadingMode === 'wireframe' ? inkActiveClass : subtleBgClass
                    }`}
                  >
                    拓扑线框
                  </button>

                  <button
                    onClick={() => setInPlace((v) => !v)}
                    className={`py-1.5 px-2.5 rounded-xl transition cursor-pointer ${
                      inPlace ? inkActiveClass : subtleBgClass
                    }`}
                  >
                    原地锁定
                  </button>

                  <button
                    onClick={() => setAutoRotate((v) => !v)}
                    className={`py-1.5 px-2.5 rounded-xl transition cursor-pointer ${
                      autoRotate ? inkActiveClass : subtleBgClass
                    }`}
                  >
                    自动环绕
                  </button>
                </div>

                <button
                  onClick={() => {
                    setShowDisplayPopover(false);
                    setShowBoneModal(true);
                  }}
                  className={`w-full py-1.5 rounded-xl text-xs font-medium transition cursor-pointer ${subtleBgClass}`}
                >
                  查看完整骨骼关节树 ({modelStats.bones} Bones)
                </button>
              </div>
            )}
          </div>

          {/* 3. 右侧边缘垂直摄影胶囊（快捷机位 · 金色双环拍照快门 · 1K/2K/4K 画质切换） */}
          <div className="fixed right-3.5 top-1/2 -translate-y-1/2 z-30 hidden sm:flex flex-col items-center gap-2.5">
            <div className="relative flex items-center">
              {showSnapPopover && (
                <div
                  className={`${glassClass} nx-drawer-enter absolute right-13 top-0 rounded-2xl p-2.5 w-44 space-y-2`}
                >
                  <div className={`text-[11px] font-semibold px-1 ${mutedTextClass}`}>快捷棚拍机位</div>
                  <div className="grid grid-cols-2 gap-1 text-xs">
                    {(
                      [
                        { id: 'quarter', label: '3/4 黄金角' },
                        { id: 'front', label: '正面平视' },
                        { id: 'side', label: '标准侧面' },
                        { id: 'back', label: '背面视角' },
                        { id: 'top', label: '顶部俯视' },
                      ] as Array<{ id: SnapViewDirection; label: string }>
                    ).map((v) => (
                      <button
                        key={v.id}
                        onClick={() => viewportRef.current?.snapCameraView(v.id)}
                        className={`py-1.5 px-2 rounded-lg text-xs font-medium transition cursor-pointer ${subtleBgClass}`}
                      >
                        {v.label}
                      </button>
                    ))}
                  </div>
                  <label className="flex items-center justify-between px-1 pt-1 border-t border-current/10 text-xs cursor-pointer">
                    <span>透明底抠图 PNG</span>
                    <input
                      type="checkbox"
                      checked={photoTransparent}
                      onChange={(e) => setPhotoTransparent(e.target.checked)}
                      className="accent-amber-500 rounded cursor-pointer"
                    />
                  </label>
                </div>
              )}

              <div className={`${glassClass} rounded-full p-1.5 flex flex-col items-center gap-1.5`}>
                <button
                  onClick={() => {
                    setShowSnapPopover((v) => !v);
                    setShowDisplayPopover(false);
                  }}
                  className={`w-8 h-8 rounded-full flex items-center justify-center transition cursor-pointer ${
                    showSnapPopover ? inkActiveClass : subtleBgClass
                  }`}
                  title="快捷机位与透明底拍照设置"
                >
                  <Focus className="w-4 h-4" />
                </button>
                <button
                  onClick={() => viewportRef.current?.resetCamera()}
                  className={`w-8 h-8 rounded-full flex items-center justify-center transition cursor-pointer ${subtleBgClass}`}
                  title="重置默认镜头 (R)"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* 标志性金色双环相机快门 */}
            <button
              onClick={handleShutterCapture}
              title={`拍摄 ${photoScale}K 高清剧照`}
              className="w-11 h-11 rounded-full bg-gradient-to-b from-[#ebb343] to-[#d89620] p-1 shadow-[0_8px_22px_rgba(217,150,32,0.42)] hover:scale-105 active:scale-95 transition cursor-pointer flex items-center justify-center"
            >
              <span className="w-full h-full rounded-full border-2 border-white/90 bg-[#e4a632] block" />
            </button>

            <button
              onClick={() => setPhotoScale((s) => (s === 1 ? 2 : s === 2 ? 4 : 1))}
              title="点击切换拍照超采样分辨率 (1K / 2K / 4K)"
              className={`${glassClass} px-2.5 py-0.5 rounded-full text-[11px] font-bold tracking-tight cursor-pointer hover:scale-105 transition`}
            >
              {photoTransparent ? `${photoScale}K·透` : `${photoScale}K`}
            </button>
          </div>

          {/* 4. 右下角交互式 3D XYZ 方向球 */}
          <div className="fixed right-3.5 bottom-3.5 z-30 hidden sm:block">
            <AxisGizmo
              cameraQuatRef={cameraQuatRef}
              isDarkUi={isDarkUi}
              onSnapView={(dir) => viewportRef.current?.snapCameraView(dir)}
            />
          </div>

          {/* 5. 左锚定悬浮毛玻璃功能抽屉（点击底部任一标签滑出，再次点击关闭） */}
          {activeDrawer && (
            <aside
              className={`fixed left-3.5 right-3.5 sm:right-auto sm:w-[372px] top-18 bottom-30 z-30 ${glassClass} nx-drawer-enter rounded-3xl flex flex-col overflow-hidden`}
            >
              {/* 抽屉公共顶栏 */}
              <div className={`px-4 py-3 border-b ${hairlineClass} flex items-center justify-between shrink-0`}>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-bold">
                    {activeDrawer === 'models' && `动物模型库 (${allAnimals.length})`}
                    {activeDrawer === 'actions' && `${selectedAnimal.nameZh} · 动作集 (${rawClips.length})`}
                    {activeDrawer === 'export' && '二进制 FBX 骨骼动画导出'}
                    {activeDrawer === 'stage' && '画面 · 无影棚与镜头设置'}
                    {activeDrawer === 'lighting' && '灯光 · 专业棚拍布光预设'}
                  </span>
                </div>
                <button
                  onClick={() => setActiveDrawer(null)}
                  className={`w-7 h-7 rounded-full flex items-center justify-center transition cursor-pointer ${subtleBgClass}`}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* ---------- 抽屉 A：动物物种选择 ---------- */}
              {activeDrawer === 'models' && (
                <>
                  <div className={`p-3 border-b ${hairlineClass} space-y-2.5 shrink-0`}>
                    <div className="relative">
                      <Search
                        className={`w-3.5 h-3.5 ${mutedTextClass} absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none`}
                      />
                      <input
                        type="text"
                        value={animalSearch}
                        onChange={(e) => setAnimalSearch(e.target.value)}
                        placeholder="搜索动物：狼 / 雄鹿 / 战马 / 霸王龙 / 鲨鱼…"
                        className={`w-full rounded-full pl-8.5 pr-8 py-1.5 text-xs outline-none border ${hairlineClass} ${subtleBgClass}`}
                      />
                      {animalSearch && (
                        <button
                          onClick={() => setAnimalSearch('')}
                          className={`absolute right-2.5 top-1/2 -translate-y-1/2 ${mutedTextClass} cursor-pointer`}
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>

                    <div className="flex flex-wrap gap-1">
                      {SPECIES_CATEGORIES.map((cat) => {
                        const active = speciesFilter === cat.id;
                        const count =
                          cat.id === 'all'
                            ? allAnimals.length
                            : allAnimals.filter((a) => a.category === cat.id).length;
                        return (
                          <button
                            key={cat.id}
                            onClick={() => setSpeciesFilter(cat.id)}
                            className={`px-2.5 py-1 rounded-full text-[11px] transition cursor-pointer ${
                              active ? inkActiveClass : subtleBgClass
                            }`}
                          >
                            {cat.labelZh} {count}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className={`flex-1 overflow-y-auto ${scrollClass} p-3 grid grid-cols-2 gap-2 content-start`}>
                    {filteredAnimals.map((animal) => {
                      const isSelected = animal.id === selectedAnimal.id;
                      return (
                        <button
                          key={animal.id}
                          onClick={() => setSelectedAnimalId(animal.id)}
                          className={`p-2.5 rounded-2xl text-left transition flex items-center gap-2.5 cursor-pointer border ${
                            isSelected
                              ? isDarkUi
                                ? 'bg-white/15 border-amber-400 shadow-sm'
                                : 'bg-slate-900 text-white border-slate-900 shadow-md'
                              : `${subtleBgClass} ${hairlineClass}`
                          }`}
                        >
                          <SpeciesGlyph
                            animalId={animal.id}
                            category={animal.category}
                            accent={animal.accent}
                            isDark={isDarkUi || isSelected}
                            sizeClass="w-9 h-9"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-bold truncate">{animal.nameZh}</div>
                            <div
                              className={`text-[10px] truncate ${
                                isSelected && !isDarkUi ? 'text-slate-300' : mutedTextClass
                              }`}
                            >
                              {animal.nameEn}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </>
              )}

              {/* ---------- 抽屉 B：游戏状态机动作列表 ---------- */}
              {activeDrawer === 'actions' && (
                <>
                  <div className={`p-3 border-b ${hairlineClass} space-y-2 shrink-0`}>
                    <div className="relative">
                      <Search
                        className={`w-3.5 h-3.5 ${mutedTextClass} absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none`}
                      />
                      <input
                        type="text"
                        value={actionSearch}
                        onChange={(e) => setActionSearch(e.target.value)}
                        placeholder="筛选动作：待机 / 行走 / 奔跑 / 攻击 / 死亡…"
                        className={`w-full rounded-full pl-8.5 pr-7 py-1.5 text-xs outline-none border ${hairlineClass} ${subtleBgClass}`}
                      />
                    </div>

                    <div className="flex flex-wrap gap-1">
                      {(
                        [
                          { id: 'all', label: '全部' },
                          { id: 'idle', label: '待机' },
                          { id: 'locomotion', label: '移动' },
                          { id: 'combat', label: '攻击' },
                          { id: 'reaction', label: '受击/死亡' },
                          { id: 'special', label: '生态' },
                        ] as const
                      ).map((t) => (
                        <button
                          key={t.id}
                          onClick={() => setActionGroupFilter(t.id)}
                          className={`px-2.5 py-1 rounded-full text-[11px] transition cursor-pointer ${
                            actionGroupFilter === t.id ? inkActiveClass : subtleBgClass
                          }`}
                        >
                          {t.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className={`flex-1 overflow-y-auto ${scrollClass} p-3 space-y-3`}>
                    {groupedClips.map(({ group, meta, items }) => (
                      <div key={group} className="space-y-1.5">
                        <div className="flex items-center justify-between px-1">
                          <div className="flex items-center gap-1.5">
                            <span className={`w-2 h-2 rounded-full ${meta.dotClass}`} />
                            <span className="text-xs font-bold">{meta.labelZh}</span>
                            <span className={`text-[10px] ${mutedTextClass}`}>{meta.labelEn}</span>
                          </div>
                          <span className={`text-[10px] ${mutedTextClass}`}>{items.length}</span>
                        </div>

                        <div className="space-y-1">
                          {items.map((clip) => {
                            const active = clip.index === activeClipIndex;
                            return (
                              <div
                                key={clip.index}
                                onClick={() => {
                                  setActiveClipIndex(clip.index);
                                  setIsPlaying(true);
                                }}
                                className={`px-3 py-2 rounded-2xl flex items-center justify-between gap-2 transition cursor-pointer border ${
                                  active
                                    ? isDarkUi
                                      ? 'bg-white/16 border-amber-400/80'
                                      : 'bg-slate-900 text-white border-slate-900 shadow-sm'
                                    : `${subtleBgClass} border-transparent`
                                }`}
                              >
                                <div className="min-w-0 flex-1">
                                  <div className="text-xs font-semibold truncate">{clip.labelZh}</div>
                                  <div
                                    className={`text-[10px] truncate ${
                                      active && !isDarkUi ? 'text-slate-300' : mutedTextClass
                                    }`}
                                  >
                                    {clip.cleanEn} · {clip.duration.toFixed(2)}s / {clip.frameCount}F
                                  </div>
                                </div>

                                <button
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleDownloadSingleFBX(clip.index);
                                  }}
                                  title={`下载 ${clip.cleanEn}.fbx`}
                                  className={`p-1.5 rounded-full transition cursor-pointer ${
                                    active && !isDarkUi
                                      ? 'bg-white/15 hover:bg-amber-400 hover:text-zinc-950 text-white'
                                      : `${subtleBgClass} hover:bg-amber-500 hover:text-zinc-950`
                                  }`}
                                >
                                  <Download className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}

              {/* ---------- 抽屉 C：FBX 骨骼动画导出中心 ---------- */}
              {activeDrawer === 'export' && (
                <div className={`flex-1 overflow-y-auto ${scrollClass} p-4 space-y-4`}>
                  <div className={`p-3.5 rounded-2xl border ${hairlineClass} ${subtleBgClass} space-y-1`}>
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold">{selectedAnimal.nameZh}</span>
                      <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-500 font-semibold">
                        Kaydara FBX 7.4 Binary
                      </span>
                    </div>
                    <p className={`text-[11px] ${mutedTextClass}`}>
                      当前选中动作：<strong>{activeClipMeta?.labelZh || '待机'}</strong>（{activeClipMeta?.cleanEn}）
                    </p>
                  </div>

                  <div className="space-y-2">
                    <div className="text-xs font-bold">1. 模型蒙皮选项</div>
                    <div className="grid grid-cols-2 gap-2 text-xs">
                      <button
                        onClick={() => setExportWithSkin(true)}
                        className={`py-2 px-3 rounded-xl transition cursor-pointer ${
                          exportWithSkin ? inkActiveClass : subtleBgClass
                        }`}
                      >
                        带蒙皮 (With Skin)
                      </button>
                      <button
                        onClick={() => setExportWithSkin(false)}
                        className={`py-2 px-3 rounded-xl transition cursor-pointer ${
                          !exportWithSkin ? inkActiveClass : subtleBgClass
                        }`}
                      >
                        纯骨骼 (Without Skin)
                      </button>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div className="text-xs font-bold">2. 根骨骼运动与采样帧率</div>
                    <div className="grid grid-cols-2 gap-2 text-xs">
                      <button
                        onClick={() => setInPlace(true)}
                        className={`py-2 px-3 rounded-xl transition cursor-pointer ${
                          inPlace ? inkActiveClass : subtleBgClass
                        }`}
                      >
                        原地锁定 (In-Place)
                      </button>
                      <button
                        onClick={() => setInPlace(false)}
                        className={`py-2 px-3 rounded-xl transition cursor-pointer ${
                          !inPlace ? inkActiveClass : subtleBgClass
                        }`}
                      >
                        保留位移 (Root Motion)
                      </button>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-xs pt-1">
                      {([30, 60] as const).map((fpsVal) => (
                        <button
                          key={fpsVal}
                          onClick={() => setExportFps(fpsVal)}
                          className={`py-1.5 px-3 rounded-xl font-mono transition cursor-pointer ${
                            exportFps === fpsVal ? inkActiveClass : subtleBgClass
                          }`}
                        >
                          {fpsVal} FPS 关键帧采样
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="pt-2 space-y-2">
                    <button
                      onClick={() => handleDownloadSingleFBX()}
                      disabled={isLoading || rawClips.length === 0}
                      className="w-full py-3 px-4 rounded-2xl bg-gradient-to-r from-amber-500 to-amber-400 hover:from-amber-400 hover:to-amber-300 text-zinc-950 font-bold text-xs flex items-center justify-center gap-2 shadow-[0_6px_20px_rgba(245,158,11,0.35)] transition cursor-pointer"
                    >
                      <Download className="w-4 h-4 stroke-[2.4]" />
                      <span>下载当前动作 .FBX（{activeClipMeta?.labelZh}）</span>
                    </button>

                    <button
                      onClick={handleDownloadFullPack}
                      disabled={isLoading || !!zipProgress}
                      className={`w-full py-2.5 px-4 rounded-2xl text-xs font-semibold flex items-center justify-center gap-2 transition cursor-pointer border ${hairlineClass} ${subtleBgClass}`}
                    >
                      <FolderArchive className="w-4 h-4 text-amber-500" />
                      <span>
                        {zipProgress
                          ? `正在烘焙打包 ${zipProgress.current}/${zipProgress.total}…`
                          : `打包下载该角色全部 ${rawClips.length} 套 FBX (.zip)`}
                      </span>
                    </button>

                    <a
                      href={selectedAnimal.file}
                      download={`LZM3D_${selectedAnimal.nameEn.replace(/\s+/g, '_')}.glb`}
                      className={`w-full py-2 px-4 rounded-2xl text-xs font-medium flex items-center justify-center gap-1.5 transition border ${hairlineClass} ${subtleBgClass}`}
                    >
                      <span>下载原始轻量化 .GLB 模型</span>
                    </a>
                  </div>
                </div>
              )}

              {/* ---------- 抽屉 D：画面 · 无影墙舞台与镜头设置 ---------- */}
              {activeDrawer === 'stage' && (
                <div className={`flex-1 overflow-y-auto ${scrollClass} p-4 space-y-5`}>
                  <div className="space-y-2.5">
                    <div className="text-xs font-bold">摄影棚无影墙背景</div>
                    <div className="grid grid-cols-2 gap-2">
                      {STAGE_BACKDROPS.map((bg) => {
                        const active = backdropId === bg.id;
                        return (
                          <button
                            key={bg.id}
                            onClick={() => setBackdropId(bg.id)}
                            className={`p-2.5 rounded-2xl flex items-center gap-2.5 text-left transition cursor-pointer border ${
                              active ? 'border-amber-500 ring-2 ring-amber-500/25' : `${hairlineClass} ${subtleBgClass}`
                            }`}
                          >
                            <span
                              className="w-7 h-7 rounded-full shrink-0 border border-black/15 shadow-inner"
                              style={{
                                background: `radial-gradient(circle, ${bg.centerHex} 20%, ${bg.edgeHex} 100%)`,
                              }}
                            />
                            <div className="min-w-0">
                              <div className="text-xs font-semibold truncate">{bg.nameZh}</div>
                              <div className={`text-[10px] truncate ${mutedTextClass}`}>{bg.nameEn}</div>
                            </div>
                          </button>
                        );
                      })}

                      {/* 自选背景色 */}
                      <label
                        className={`p-2.5 rounded-2xl flex items-center gap-2.5 text-left transition cursor-pointer border ${
                          backdropId === 'custom'
                            ? 'border-amber-500 ring-2 ring-amber-500/25'
                            : `${hairlineClass} ${subtleBgClass}`
                        }`}
                      >
                        <input
                          type="color"
                          value={customBackdropHex}
                          onChange={(e) => {
                            setCustomBackdropHex(e.target.value);
                            setBackdropId('custom');
                          }}
                          className="w-7 h-7 rounded-full border-0 cursor-pointer bg-transparent"
                        />
                        <div className="min-w-0">
                          <div className="text-xs font-semibold">自选颜色</div>
                          <div className={`text-[10px] font-mono ${mutedTextClass}`}>{customBackdropHex}</div>
                        </div>
                      </label>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div className="text-xs font-bold">地面模式</div>
                    <div className="grid grid-cols-3 gap-1.5 text-xs">
                      {(
                        [
                          { id: 'shadow', label: '只留阴影' },
                          { id: 'grid', label: '柔和网格' },
                          { id: 'pedestal', label: '展厅圆台' },
                        ] as Array<{ id: GroundMode; label: string }>
                      ).map((g) => (
                        <button
                          key={g.id}
                          onClick={() => setGroundMode(g.id)}
                          className={`py-2 rounded-xl transition cursor-pointer ${
                            groundMode === g.id ? inkActiveClass : subtleBgClass
                          }`}
                        >
                          {g.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div className="text-xs font-bold">模型检视模式</div>
                    <div className="grid grid-cols-3 gap-1.5 text-xs">
                      {(
                        [
                          { id: 'standard', label: '标准着色' },
                          { id: 'clay', label: '雕塑白模' },
                          { id: 'wireframe', label: '拓扑线框' },
                        ] as Array<{ id: ShadingInspectMode; label: string }>
                      ).map((m) => (
                        <button
                          key={m.id}
                          onClick={() => setShadingMode(m.id)}
                          className={`py-2 rounded-xl transition cursor-pointer ${
                            shadingMode === m.id ? inkActiveClass : subtleBgClass
                          }`}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold">镜头等效焦距</span>
                      <span className={`font-mono ${mutedTextClass}`}>{focalLengthMm} mm</span>
                    </div>
                    <input
                      type="range"
                      min={24}
                      max={85}
                      step={1}
                      value={focalLengthMm}
                      onChange={(e) => setFocalLengthMm(Number(e.target.value))}
                      className={`${sliderClass} w-full`}
                    />
                    <div className={`flex justify-between text-[10px] ${mutedTextClass}`}>
                      <span>24mm 广角张力</span>
                      <span>50mm 标准人眼</span>
                      <span>85mm 肖像特写</span>
                    </div>
                  </div>
                </div>
              )}

              {/* ---------- 抽屉 E：灯光 · 8 套专业棚拍预设与实时微调 ---------- */}
              {activeDrawer === 'lighting' && (
                <div className={`flex-1 overflow-y-auto ${scrollClass} p-4 space-y-5`}>
                  <div className="space-y-2.5">
                    <div className="text-xs font-bold">棚拍风格预设</div>
                    <div className="grid grid-cols-2 gap-2">
                      {LIGHTING_PRESETS.map((preset) => {
                        const active = activeLightingPresetId === preset.id;
                        return (
                          <button
                            key={preset.id}
                            onClick={() => applyLightingPreset(preset.id)}
                            className={`p-2.5 rounded-2xl flex items-center gap-2.5 text-left transition cursor-pointer border ${
                              active ? 'border-amber-500 ring-2 ring-amber-500/25' : `${hairlineClass} ${subtleBgClass}`
                            }`}
                          >
                            <span
                              className="w-7 h-7 rounded-full shrink-0 border border-black/10 shadow-xs"
                              style={{ background: preset.previewGradient }}
                            />
                            <div className="min-w-0">
                              <div className="text-xs font-semibold truncate">{preset.nameZh}</div>
                              <div className={`text-[10px] truncate ${mutedTextClass}`}>{preset.tag}</div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className={`pt-3 border-t ${hairlineClass} space-y-3`}>
                    <div className="text-xs font-bold">手动灯光微调</div>

                    <div className="space-y-1">
                      <div className="flex justify-between text-xs">
                        <span>主光水平角度</span>
                        <span className={`font-mono ${mutedTextClass}`}>{lighting.keyAzimuth}°</span>
                      </div>
                      <input
                        type="range"
                        min={-180}
                        max={180}
                        step={1}
                        value={lighting.keyAzimuth}
                        onChange={(e) =>
                          setLighting((prev) => ({ ...prev, keyAzimuth: Number(e.target.value) }))
                        }
                        className={`${sliderClass} w-full`}
                      />
                    </div>

                    <div className="space-y-1">
                      <div className="flex justify-between text-xs">
                        <span>主光高度仰角</span>
                        <span className={`font-mono ${mutedTextClass}`}>{lighting.keyElevation}°</span>
                      </div>
                      <input
                        type="range"
                        min={8}
                        max={85}
                        step={1}
                        value={lighting.keyElevation}
                        onChange={(e) =>
                          setLighting((prev) => ({ ...prev, keyElevation: Number(e.target.value) }))
                        }
                        className={`${sliderClass} w-full`}
                      />
                    </div>

                    <div className="space-y-1">
                      <div className="flex justify-between text-xs">
                        <span>主光强度</span>
                        <span className={`font-mono ${mutedTextClass}`}>
                          {Math.round(lighting.keyIntensity * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={3.5}
                        step={0.05}
                        value={lighting.keyIntensity}
                        onChange={(e) =>
                          setLighting((prev) => ({ ...prev, keyIntensity: Number(e.target.value) }))
                        }
                        className={`${sliderClass} w-full`}
                      />
                    </div>

                    <div className="space-y-1">
                      <div className="flex justify-between text-xs">
                        <span>逆光轮廓强度</span>
                        <span className={`font-mono ${mutedTextClass}`}>
                          {Math.round(lighting.rimIntensity * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={3.5}
                        step={0.05}
                        value={lighting.rimIntensity}
                        onChange={(e) =>
                          setLighting((prev) => ({ ...prev, rimIntensity: Number(e.target.value) }))
                        }
                        className={`${sliderClass} w-full`}
                      />
                    </div>

                    <div className="space-y-1">
                      <div className="flex justify-between text-xs">
                        <span>整体画面曝光</span>
                        <span className={`font-mono ${mutedTextClass}`}>
                          {Math.round(lighting.exposure * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0.55}
                        max={1.75}
                        step={0.02}
                        value={lighting.exposure}
                        onChange={(e) =>
                          setLighting((prev) => ({ ...prev, exposure: Number(e.target.value) }))
                        }
                        className={`${sliderClass} w-full`}
                      />
                    </div>

                    <div className="space-y-1">
                      <div className="flex justify-between text-xs">
                        <span>地面阴影浓度</span>
                        <span className={`font-mono ${mutedTextClass}`}>
                          {Math.round(lighting.shadowOpacity * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={0.75}
                        step={0.02}
                        value={lighting.shadowOpacity}
                        onChange={(e) =>
                          setLighting((prev) => ({ ...prev, shadowOpacity: Number(e.target.value) }))
                        }
                        className={`${sliderClass} w-full`}
                      />
                    </div>
                  </div>
                </div>
              )}
            </aside>
          )}

          {/* 6. 底部居中双层悬浮胶囊堆栈（上层：播放进度条 / 下层：5 大功能 Dock） */}
          <div className="fixed bottom-3.5 left-1/2 -translate-x-1/2 z-30 w-[calc(100vw-24px)] max-w-[660px] flex flex-col items-center gap-2 pointer-events-none">
            {/* 上层：Resonance 同款纤薄圆角播放条 */}
            {!collapsePlaybar ? (
              <div
                className={`${glassClass} pointer-events-auto w-full rounded-2xl px-3.5 py-2.5 flex items-center gap-2.5`}
              >
                <button
                  onClick={() =>
                    setActiveClipIndex((idx) =>
                      rawClips.length > 0 ? (idx - 1 + rawClips.length) % rawClips.length : 0
                    )
                  }
                  className={`p-1 rounded-full transition cursor-pointer ${subtleBgClass}`}
                  title="上一个动作 ([)"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>

                <button
                  onClick={() => setIsPlaying((p) => !p)}
                  className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 transition cursor-pointer ${
                    isDarkUi
                      ? 'bg-[#f5f5f7] text-[#14161f] hover:bg-white'
                      : 'bg-[#1d1d1f] text-white hover:bg-black'
                  } shadow-md`}
                  title="播放 / 暂停 (Space)"
                >
                  {isPlaying ? (
                    <Pause className="w-4 h-4 fill-current" />
                  ) : (
                    <Play className="w-4 h-4 fill-current ml-0.5" />
                  )}
                </button>

                <button
                  onClick={() =>
                    setActiveClipIndex((idx) => (rawClips.length > 0 ? (idx + 1) % rawClips.length : 0))
                  }
                  className={`p-1 rounded-full transition cursor-pointer ${subtleBgClass}`}
                  title="下一个动作 (])"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>

                {/* 动作标题 + 状态快切 + 进度滑条 */}
                <div className="flex-1 min-w-0 flex flex-col gap-1 px-1">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-xs font-bold truncate">
                        {activeClipMeta?.labelZh || '准备动作…'}
                      </span>
                      <div className="hidden md:flex items-center gap-1 ml-1">
                        {quickStateSlots.map((s) => {
                          const isCur = activeClipIndex === s.idx;
                          return (
                            <button
                              key={s.key}
                              onClick={() => {
                                setActiveClipIndex(s.idx);
                                setIsPlaying(true);
                              }}
                              className={`px-1.5 py-0.5 rounded-full text-[10px] font-medium transition cursor-pointer ${
                                isCur ? inkActiveClass : subtleBgClass
                              }`}
                            >
                              {s.short}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <span className={`text-[11px] font-mono tabular-nums shrink-0 ${mutedTextClass}`}>
                      {formatTimecode(currentTime)} / {formatTimecode(duration)}
                      <span className="hidden sm:inline"> · {currentFrame}/{totalFrames}F</span>
                    </span>
                  </div>

                  <input
                    type="range"
                    min={0}
                    max={duration}
                    step={0.005}
                    value={Math.min(currentTime, duration)}
                    onChange={(e) => {
                      const t = parseFloat(e.target.value);
                      setCurrentTime(t);
                      viewportRef.current?.seekToTime(t);
                    }}
                    className={`${sliderClass} w-full`}
                  />
                </div>

                {/* 倍速循环与折叠按钮 */}
                <button
                  onClick={() => {
                    const nextIdx = (SPEED_CYCLE.indexOf(playbackSpeed) + 1) % SPEED_CYCLE.length;
                    setPlaybackSpeed(SPEED_CYCLE[nextIdx]);
                  }}
                  className={`px-2 py-1 rounded-full text-[11px] font-semibold tabular-nums transition cursor-pointer ${subtleBgClass}`}
                  title="点击切换播放倍速"
                >
                  {playbackSpeed}×
                </button>

                <button
                  onClick={() => setLoopMode((m) => (m === 'loop' ? 'once' : 'loop'))}
                  className={`p-1.5 rounded-full transition cursor-pointer ${
                    loopMode === 'loop' ? subtleBgClass : 'opacity-45 hover:opacity-80'
                  }`}
                  title={loopMode === 'loop' ? '当前：循环播放' : '当前：单次播放'}
                >
                  <Repeat className="w-3.5 h-3.5" />
                </button>

                <button
                  onClick={() => setCollapsePlaybar(true)}
                  className={`p-1 rounded-full transition cursor-pointer ${mutedTextClass} hover:opacity-100`}
                  title="收起播放条 (T)"
                >
                  <ChevronDown className="w-4 h-4" />
                </button>
              </div>
            ) : (
              <button
                onClick={() => setCollapsePlaybar(false)}
                className={`${glassClass} pointer-events-auto px-3 py-1 rounded-full text-[11px] font-medium flex items-center gap-1 cursor-pointer`}
              >
                <ChevronUp className="w-3.5 h-3.5" />
                <span>{activeClipMeta?.labelZh || '展开播放条'}</span>
              </button>
            )}

            {/* 下层：5 枚核心工作台胶囊 Dock */}
            <div className={`${glassClass} pointer-events-auto rounded-full p-1.5 flex items-center gap-1`}>
              {(
                [
                  { id: 'models', label: '动物', icon: Cat },
                  { id: 'actions', label: '动作', icon: Film },
                  { id: 'export', label: '导出 FBX', icon: Download },
                  { id: 'stage', label: '画面', icon: Palette },
                  { id: 'lighting', label: '灯光', icon: Lightbulb },
                ] as const
              ).map((item) => {
                const Icon = item.icon;
                const active = activeDrawer === item.id;
                return (
                  <button
                    key={item.id}
                    onClick={() => toggleDrawer(item.id)}
                    className={`px-3.5 py-1.5 rounded-full text-xs font-medium flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap ${
                      active ? inkActiveClass : `hover:opacity-100 ${subtleBgClass}`
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </>
      )}

      {/* 顶部居中优雅轻提示胶囊 */}
      {toastMsg && (
        <div
          className={`fixed top-16 left-1/2 -translate-x-1/2 z-50 ${glassClass} px-4 py-2 rounded-full text-xs font-semibold flex items-center gap-2 shadow-xl`}
        >
          <Check className="w-4 h-4 text-emerald-500 shrink-0" />
          <span>{toastMsg}</span>
        </div>
      )}

      {/* 弹窗 1：骨骼关节层级树 */}
      {showBoneModal && (
        <div
          className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setShowBoneModal(false)}
        >
          <div
            className={`${glassClass} rounded-3xl max-w-lg w-full max-h-[78vh] flex flex-col overflow-hidden`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className={`px-5 py-3.5 border-b ${hairlineClass} flex items-center justify-between`}>
              <div className="flex items-center gap-2">
                <Bone className="w-4 h-4 text-amber-500" />
                <h2 className="text-sm font-bold">
                  {selectedAnimal.nameZh} · 骨骼关节树 ({modelStats.bones} Bones)
                </h2>
              </div>
              <button
                onClick={() => setShowBoneModal(false)}
                className={`w-7 h-7 rounded-full flex items-center justify-center cursor-pointer ${subtleBgClass}`}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className={`p-4 overflow-y-auto ${scrollClass} grid grid-cols-2 gap-1.5 text-xs font-mono`}>
              {modelStats.boneNames.map((bName, i) => (
                <div
                  key={`${bName}_${i}`}
                  className={`px-2.5 py-1.5 rounded-xl border ${hairlineClass} ${subtleBgClass} truncate`}
                >
                  <span className="text-amber-500 font-semibold mr-1.5">
                    {String(i + 1).padStart(2, '0')}.
                  </span>
                  {bName}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 弹窗 2：引擎导入指南与快捷键 */}
      {showGuideModal && (
        <div
          className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setShowGuideModal(false)}
        >
          <div
            className={`${glassClass} rounded-3xl max-w-xl w-full max-h-[82vh] flex flex-col overflow-hidden`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className={`px-5 py-3.5 border-b ${hairlineClass} flex items-center justify-between`}>
              <h2 className="text-sm font-bold flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-amber-500" />
                LZM3D 摄影棚快捷键与游戏引擎导入指南
              </h2>
              <button
                onClick={() => setShowGuideModal(false)}
                className={`w-7 h-7 rounded-full flex items-center justify-center cursor-pointer ${subtleBgClass}`}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className={`p-5 overflow-y-auto ${scrollClass} space-y-4 text-xs leading-relaxed`}>
              <div>
                <h3 className="font-bold mb-1.5">1. 摄影棚全局快捷键</h3>
                <div className="grid grid-cols-2 gap-2 text-[11px]">
                  <div className={`p-2 rounded-xl border ${hairlineClass} ${subtleBgClass}`}>
                    <strong>Space</strong>：播放 / 暂停骨骼动作
                  </div>
                  <div className={`p-2 rounded-xl border ${hairlineClass} ${subtleBgClass}`}>
                    <strong>H</strong>：一键隐藏 / 唤醒全部界面
                  </div>
                  <div className={`p-2 rounded-xl border ${hairlineClass} ${subtleBgClass}`}>
                    <strong>1 ~ 5</strong>：秒切待机/走/跑/攻击/死亡
                  </div>
                  <div className={`p-2 rounded-xl border ${hairlineClass} ${subtleBgClass}`}>
                    <strong>[ / ]</strong>：切换上一个 / 下一个动作
                  </div>
                  <div className={`p-2 rounded-xl border ${hairlineClass} ${subtleBgClass}`}>
                    <strong>S / W</strong>：切换 X-Ray 骨骼 / 线框
                  </div>
                  <div className={`p-2 rounded-xl border ${hairlineClass} ${subtleBgClass}`}>
                    <strong>R / T</strong>：重置视角 / 折叠播放条
                  </div>
                </div>
              </div>

              <div>
                <h3 className="font-bold mb-1">2. Unity / Unreal Engine 5 / Blender 导入说明</h3>
                <ul className={`list-disc pl-4 space-y-1 ${mutedTextClass}`}>
                  <li>
                    <strong>Unity</strong>：拖入导出的 <code>.fbx</code> 后，在 Inspector 的 <code>Rig</code> 页签将{' '}
                    <code>Animation Type</code> 设为 <code>Generic</code> 即可完整读取四足、飞禽或水生动物骨骼动画。
                  </li>
                  <li>
                    <strong>Unreal Engine 5</strong>：首次导入 <code>With Skin</code>（或整包内的{' '}
                    <code>00_BaseRig_WithSkin.fbx</code>）生成 Skeleton，其余动作指定同一套骨架即可。
                  </li>
                  <li>
                    <strong>Blender</strong>：执行 <code>File → Import → FBX (.fbx)</code> 直接导入编辑骨骼与关键帧曲线。
                  </li>
                </ul>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
