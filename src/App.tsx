import { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import * as THREE from 'three';
import {
  Search,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Bone,
  Download,
  FolderArchive,
  Share2,
  Upload,
  HelpCircle,
  X,
  Eye,
  EyeOff,
  Sun,
  Moon,
  Palette,
  Lightbulb,
  Compass,
  Camera,
  RotateCcw,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Check,
  Layers,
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

type LeftPanelMode = 'bestiary' | 'stage' | 'lighting';

const SPEED_OPTIONS = [0.5, 1.0, 1.5, 2.0];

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

  const [customAnimals, setCustomAnimals] = useState<AnimalEntry[]>([]);
  const allAnimals = useMemo(() => [...customAnimals, ...ANIMAL_CATALOG], [customAnimals]);

  // 默认展示全新东方神兽“九霄青龙”或 URL 指定灵兽
  const initialAnimalId = useMemo(() => {
    const params = new URLSearchParams(window.location.search);
    const q = params.get('animal');
    return q && ANIMAL_CATALOG.some((a) => a.id === q) ? q : 'frostwolf';
  }, []);

  const [selectedAnimalId, setSelectedAnimalId] = useState<string>(initialAnimalId);
  const [speciesFilter, setSpeciesFilter] = useState<SpeciesCategory>('all');
  const [animalSearch, setAnimalSearch] = useState<string>('');
  const [actionSearch, setActionSearch] = useState<string>('');

  // LZM3D 3.0 原创左右悬浮双刃工作台开关（大屏默认优雅展开，亦可一键收起享 100% 纯净舞台）
  const [leftBladeOpen, setLeftBladeOpen] = useState<boolean>(true);
  const [leftMode, setLeftMode] = useState<LeftPanelMode>('bestiary');
  const [rightBladeOpen, setRightBladeOpen] = useState<boolean>(true);
  const [hideAllUi, setHideAllUi] = useState<boolean>(false);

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
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [duration, setDuration] = useState<number>(1);

  // 舞台画面与检视配置
  const [backdropId, setBackdropId] = useState<StageBackdropId>('pure_light');
  const [customBackdropHex, setCustomBackdropHex] = useState<string>('#e8ecf2');
  const [groundMode, setGroundMode] = useState<GroundMode>('shadow');
  const [shadingMode, setShadingMode] = useState<ShadingInspectMode>('standard');
  const [showSkeleton, setShowSkeleton] = useState<boolean>(false);
  const [showMesh, setShowMesh] = useState<boolean>(true);
  const [autoRotate, setAutoRotate] = useState<boolean>(false);
  const [focalLengthMm, setFocalLengthMm] = useState<number>(50);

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

  const [photoScale, setPhotoScale] = useState<1 | 2 | 4>(2);
  const [photoTransparent, setPhotoTransparent] = useState<boolean>(false);

  const [exportWithSkin, setExportWithSkin] = useState<boolean>(true);
  const [exportFps, setExportFps] = useState<30 | 60>(30);
  const [zipProgress, setZipProgress] = useState<{ current: number; total: number } | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState<boolean>(false);

  const [showBoneModal, setShowBoneModal] = useState<boolean>(false);
  const [showGuideModal, setShowGuideModal] = useState<boolean>(false);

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
  const mutedTextClass = isDarkUi ? 'text-zinc-400' : 'text-slate-500';
  const hairlineClass = isDarkUi ? 'border-white/10' : 'border-slate-900/8';

  // 严格区分可交互按钮与纯展示文本！所有可点击按钮具备明确的实体边框、指针手型与悬停高光
  const btnSecondaryClass = isDarkUi
    ? 'bg-white/9 hover:bg-white/16 active:scale-[0.98] border border-white/14 text-zinc-100 cursor-pointer shadow-2xs'
    : 'bg-white/95 hover:bg-slate-100 active:scale-[0.98] border border-slate-300/85 text-slate-800 cursor-pointer shadow-2xs';

  const btnActiveClass = isDarkUi
    ? 'bg-amber-400 text-zinc-950 font-bold border border-amber-300 shadow-[0_2px_12px_rgba(251,191,36,0.35)] cursor-pointer'
    : 'bg-slate-900 text-white font-semibold border border-slate-900 shadow-[0_3px_12px_rgba(15,23,42,0.22)] cursor-pointer';

  const selectedAnimal = useMemo(
    () => allAnimals.find((a) => a.id === selectedAnimalId) || allAnimals[0],
    [allAnimals, selectedAnimalId]
  );

  const isFloatingSpecies = !!selectedAnimal.isFloating;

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

  // 底部快捷状态矩阵：涵盖待机、行走、交叉跑、同侧跑、攻击1~3、瘫趴死亡！
  const quickActionPills = useMemo(() => {
    const findIdx = (re: RegExp) => categorizedClips.findIndex((c) => re.test(c.rawName));
    const slots = [
      { key: '1', label: '待机', idx: findIdx(/^Idle_Calm$/i) >= 0 ? findIdx(/^Idle_Calm$/i) : 0 },
      { key: '2', label: '行走', idx: findIdx(/^Walk_Standard$/i) },
      { key: '3', label: '交叉跑', idx: findIdx(/^Run_Cross$/i) },
      { key: '4', label: '同侧跑', idx: findIdx(/^Run_Bound$/i) },
      { key: '5', label: '攻击一', idx: findIdx(/^Attack_1/i) },
      { key: '6', label: '攻击二', idx: findIdx(/^Attack_2/i) },
      { key: '7', label: '攻击三', idx: findIdx(/^Attack_3/i) },
      { key: '8', label: '瘫趴死亡', idx: findIdx(/^Death_1/i) },
    ];
    return slots.filter((s) => s.idx >= 0);
  }, [categorizedClips]);

  const filteredAnimals = useMemo(() => {
    const q = animalSearch.trim().toLowerCase();
    return allAnimals.filter((item) => {
      if (speciesFilter !== 'all' && item.category !== speciesFilter) return false;
      if (!q) return true;
      return (
        item.nameZh.toLowerCase().includes(q) ||
        item.nameEn.toLowerCase().includes(q) ||
        item.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [allAnimals, speciesFilter, animalSearch]);

  const groupedClips = useMemo(() => {
    const q = actionSearch.trim().toLowerCase();
    const filtered = categorizedClips.filter((clip) => {
      if (!q) return true;
      return (
        clip.labelZh.toLowerCase().includes(q) ||
        clip.cleanEn.toLowerCase().includes(q) ||
        clip.rawName.toLowerCase().includes(q)
      );
    });

    const order: ActionStateGroup[] = ['idle', 'locomotion', 'combat', 'reaction'];
    return order
      .map((grp) => ({
        group: grp,
        meta: ACTION_GROUP_META[grp],
        items: filtered.filter((c) => c.group === grp),
      }))
      .filter((sec) => sec.items.length > 0);
  }, [categorizedClips, actionSearch]);

  const handleModelLoaded = useCallback((clips: THREE.AnimationClip[], stats: ModelStats) => {
    setRawClips(clips);
    setModelStats(stats);
    const calmIdx = clips.findIndex((c) => /^Idle_Calm$/i.test(c.name));
    setActiveClipIndex(calmIdx >= 0 ? calmIdx : 0);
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
        inPlace: true,
        fps: exportFps,
      });
      showToast(`已导出洁净 FBX（兼容 Blender 5.2）：${res.filename} (${res.sizeKB} KB)`);
    },
    [activeClipIndex, categorizedClips, selectedAnimal, exportWithSkin, exportFps, showToast]
  );

  const handleDownloadFullPack = useCallback(async () => {
    if (zipProgress) return;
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
          inPlace: true,
          fps: exportFps,
        },
        (done, total) => setZipProgress({ current: done, total })
      );
      showToast(`已打包全套 ${res.count} 个循环 FBX 动作包：${res.filename}`);
    } catch (e) {
      console.error(e);
      showToast('压缩打包失败，请重试。');
    } finally {
      setZipProgress(null);
    }
  }, [zipProgress, selectedAnimal, categorizedClips, exportWithSkin, exportFps, showToast]);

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
        rigType: 'Custom Imported GLB',
        file: objectUrl,
        accent: '#f59e0b',
        badge: '外部导入',
        tags: ['custom', baseName],
        description: '本地导入的自定义 3D 模型资产，支持实时检视并导出二进制 FBX 骨骼动画。',
      };
      setCustomAnimals((prev) => [newEntry, ...prev]);
      setSpeciesFilter('all');
      setSelectedAnimalId(customId);
      showToast(`已载入 "${file.name}"！`);
    },
    [showToast]
  );

  const handleShutterCapture = useCallback(() => {
    const activeMeta = categorizedClips[activeClipIndex];
    const tag = photoTransparent ? 'Transparent' : `${photoScale}K`;
    const filename = `LZM3D_${selectedAnimal.nameEn.replace(/\s+/g, '_')}_${
      activeMeta?.cleanEn.replace(/\s+/g, '_') || 'Shot'
    }_${tag}.png`;
    viewportRef.current?.capturePhoto({
      filename,
      scale: photoScale,
      transparent: photoTransparent,
    });
    showToast(`已保存 ${photoScale}K ${photoTransparent ? '透明底 ' : ''}渲染快照！`);
  }, [categorizedClips, activeClipIndex, photoTransparent, photoScale, selectedAnimal.nameEn, showToast]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;

      if (e.code === 'Space') {
        e.preventDefault();
        setIsPlaying((p) => !p);
      } else if (e.key === 'h' || e.key === 'H') {
        setHideAllUi((v) => !v);
      } else if (e.key === 's' || e.key === 'S') {
        setShowSkeleton((v) => !v);
      } else if (e.key === 'w' || e.key === 'W') {
        setShadingMode((m) => (m === 'wireframe' ? 'standard' : 'wireframe'));
      } else if (e.key === 'r' || e.key === 'R') {
        viewportRef.current?.resetCamera();
      } else if (e.key === 'Escape') {
        setHideAllUi(false);
        setShowBoneModal(false);
        setShowGuideModal(false);
      } else {
        const slot = quickActionPills.find((s) => s.key === e.key);
        if (slot) {
          setActiveClipIndex(slot.idx);
          setIsPlaying(true);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [quickActionPills]);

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
      {/* 底层 100% 全屏无影棚 3D 视口（强制所有动作默认无缝循环 Loop） */}
      <div className="absolute inset-0 z-0">
        <AnimalViewport
          ref={viewportRef}
          modelUrl={selectedAnimal.file}
          isFloatingSpecies={isFloatingSpecies}
          activeClipIndex={activeClipIndex}
          isPlaying={isPlaying}
          playbackSpeed={playbackSpeed}
          loopMode="loop"
          showSkeleton={showSkeleton}
          shadingMode={shadingMode}
          showMesh={showMesh}
          groundMode={groundMode}
          inPlace={false}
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

      {isLoading && (
        <div className="absolute inset-0 z-30 pointer-events-none flex items-center justify-center">
          <div className={`${glassClass} px-5 py-2.5 rounded-2xl flex items-center gap-3`}>
            <div className="w-4 h-4 rounded-full border-2 border-amber-500/30 border-t-amber-500 animate-spin" />
            <span className="text-xs font-semibold">正在载入灵兽 {selectedAnimal.nameZh}…</span>
          </div>
        </div>
      )}

      {loadError && (
        <div className="absolute inset-0 z-30 pointer-events-none flex items-center justify-center p-4">
          <div className={`${glassClass} px-5 py-3 rounded-2xl text-xs text-rose-500 font-semibold`}>
            {loadError}
          </div>
        </div>
      )}

      {hideAllUi && (
        <button
          onClick={() => setHideAllUi(false)}
          className={`fixed top-4 right-4 z-40 ${glassClass} px-3.5 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer`}
        >
          <Eye className="w-3.5 h-3.5" />
          <span>唤醒工坊界面 (H)</span>
        </button>
      )}

      {/* ================= LZM3D 3.0 原创“星轨灵枢”悬浮工坊层 ================= */}
      {!hideAllUi && (
        <>
          {/* 1. 顶部原创“星轨境界主岛 (Horizon Command Bar)” */}
          <header
            className={`fixed top-3 left-3 right-3 z-30 ${glassClass} rounded-2xl px-3 py-2 flex flex-wrap items-center justify-between gap-2`}
          >
            {/* 左翼：LZM3D 六边形琥珀龙鳞印记 + 左刃折叠钮 */}
            <div className="flex items-center gap-2.5">
              <button
                onClick={() => setLeftBladeOpen((v) => !v)}
                className={`p-1.5 rounded-xl transition ${btnSecondaryClass}`}
                title={leftBladeOpen ? '收起左侧灵兽图鉴面板' : '展开左侧灵兽图鉴面板'}
              >
                {leftBladeOpen ? <PanelLeftClose className="w-4 h-4" /> : <PanelLeftOpen className="w-4 h-4" />}
              </button>

              <div className="flex items-center gap-2 pr-1">
                <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-amber-500 to-orange-600 flex items-center justify-center text-white font-black text-xs shadow-sm">
                  L
                </div>
                <div className="leading-tight">
                  <div className="text-xs font-black tracking-wide">LZM3D · 万物灵枢</div>
                  <div className={`text-[10px] ${mutedTextClass} hidden sm:block`}>
                    Rigify 洁净骨骼 · 双跑姿 · FBX 7.4
                  </div>
                </div>
              </div>
            </div>

            {/* 中枢：六大灵兽界一触切换星轨栏 */}
            <nav className="hidden xl:flex items-center gap-1">
              {SPECIES_CATEGORIES.map((cat) => {
                const active = speciesFilter === cat.id;
                return (
                  <button
                    key={cat.id}
                    onClick={() => {
                      setSpeciesFilter(cat.id);
                      setLeftBladeOpen(true);
                      setLeftMode('bestiary');
                      if (cat.id !== 'all') {
                        const firstInCat = allAnimals.find((a) => a.category === cat.id);
                        if (firstInCat) setSelectedAnimalId(firstInCat.id);
                      }
                    }}
                    className={`px-3 py-1.5 rounded-xl text-xs transition ${
                      active ? btnActiveClass : btnSecondaryClass
                    }`}
                  >
                    {cat.labelZh}
                  </button>
                );
              })}
            </nav>

            {/* 右翼：严格区分【纯只读遥测参数（无底框、纯虚线分隔文字）】与【可点击功能按钮】！ */}
            <div className="flex items-center gap-2">
              {/* 只读遥测状态区：绝不使用按钮底色，直观标明仅供浏览参数 */}
              <div
                className={`hidden md:flex items-center gap-2.5 px-2.5 py-1 border-r border-dashed ${hairlineClass} text-[11px] font-mono ${mutedTextClass} cursor-default select-none`}
                title="当前角色网格与骨骼统计参数（只读信息）"
              >
                <span>{modelStats.bones} 净骨</span>
                <span>·</span>
                <span>{modelStats.triangles.toLocaleString()} 三角面</span>
              </div>

              {/* 以下全部为明确带边框、悬停态与手型光标的可点击交互按钮 */}
              <button
                onClick={() => setShowSkeleton((v) => !v)}
                className={`px-2.5 py-1.5 rounded-xl text-xs flex items-center gap-1.5 transition ${
                  showSkeleton ? btnActiveClass : btnSecondaryClass
                }`}
                title="显示/隐藏 Rigify 洁净骨骼透视 (快捷键 S)"
              >
                <Bone className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">骨骼透视</span>
              </button>

              <button
                onClick={() => {
                  const next = !showMesh;
                  setShowMesh(next);
                  if (!next) setShowSkeleton(true);
                }}
                className={`hidden sm:flex px-2.5 py-1.5 rounded-xl text-xs items-center gap-1 transition ${
                  !showMesh ? btnActiveClass : btnSecondaryClass
                }`}
                title="隐藏模型蒙皮，单独检视纯净骨架运动"
              >
                <span>{showMesh ? '纯骨架态' : '恢复蒙皮'}</span>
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
                className={`hidden sm:flex px-2.5 py-1.5 rounded-xl text-xs items-center gap-1 transition ${btnSecondaryClass}`}
                title="导入本地 .glb 模型并转换导出为洁净 .fbx"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>导入</span>
              </button>

              <button
                onClick={() =>
                  setBackdropId((prev) => (prev === 'obsidian_dark' ? 'pure_light' : 'obsidian_dark'))
                }
                className={`p-1.5 rounded-xl transition ${btnSecondaryClass}`}
                title="一键切换浅色/深色无影棚"
              >
                {isDarkUi ? <Sun className="w-3.5 h-3.5 text-amber-400" /> : <Moon className="w-3.5 h-3.5" />}
              </button>

              <button
                onClick={() => setHideAllUi(true)}
                className={`p-1.5 rounded-xl transition ${btnSecondaryClass}`}
                title="纯净全屏观赏 (快捷键 H)"
              >
                <EyeOff className="w-3.5 h-3.5" />
              </button>

              <button
                onClick={() => setShowGuideModal(true)}
                className={`p-1.5 rounded-xl transition ${btnSecondaryClass}`}
                title="查看 Blender / Unity / UE5 导入指南"
              >
                <HelpCircle className="w-3.5 h-3.5" />
              </button>

              <button
                onClick={() => setRightBladeOpen((v) => !v)}
                className={`p-1.5 rounded-xl transition ${btnSecondaryClass}`}
                title={rightBladeOpen ? '收起右侧动作与 FBX 面板' : '展开右侧动作与 FBX 面板'}
              >
                {rightBladeOpen ? <PanelRightClose className="w-4 h-4" /> : <PanelRightOpen className="w-4 h-4" />}
              </button>
            </div>
          </header>

          {/* 2. 左侧可折叠“灵兽图鉴 & 光影舞台浮刃 (Bestiary & Optics Blade)” */}
          {leftBladeOpen && (
            <aside
              className={`fixed left-3 top-[66px] bottom-[104px] w-[286px] z-20 ${glassClass} nx-drawer-enter rounded-2xl flex flex-col overflow-hidden`}
            >
              {/* 左侧三页签切换：灵兽图鉴 / 舞台环境 / 棚拍灯光 */}
              <div className={`p-2 border-b ${hairlineClass} grid grid-cols-3 gap-1 shrink-0`}>
                {(
                  [
                    { id: 'bestiary', label: `图鉴 (${allAnimals.length})`, icon: Layers },
                    { id: 'stage', label: '舞台', icon: Palette },
                    { id: 'lighting', label: '布光', icon: Lightbulb },
                  ] as const
                ).map((tab) => {
                  const Icon = tab.icon;
                  const active = leftMode === tab.id;
                  return (
                    <button
                      key={tab.id}
                      onClick={() => setLeftMode(tab.id)}
                      className={`py-1.5 px-2 rounded-xl text-xs flex items-center justify-center gap-1 transition ${
                        active ? btnActiveClass : btnSecondaryClass
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      <span>{tab.label}</span>
                    </button>
                  );
                })}
              </div>

              {/* 页签 A：六界原创灵兽图鉴 */}
              {leftMode === 'bestiary' && (
                <>
                  <div className={`p-2.5 border-b ${hairlineClass} space-y-2 shrink-0`}>
                    <div className="relative">
                      <Search
                        className={`w-3.5 h-3.5 ${mutedTextClass} absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none`}
                      />
                      <input
                        type="text"
                        value={animalSearch}
                        onChange={(e) => setAnimalSearch(e.target.value)}
                        placeholder="搜索：青龙 / 魔龙 / 苍狼 / 暴君龙…"
                        className={`w-full rounded-xl pl-8.5 pr-7 py-1.5 text-xs outline-none border ${hairlineClass} ${
                          isDarkUi ? 'bg-white/6 text-white' : 'bg-white/90 text-slate-900'
                        }`}
                      />
                      {animalSearch && (
                        <button
                          onClick={() => setAnimalSearch('')}
                          className={`absolute right-2 top-1/2 -translate-y-1/2 ${mutedTextClass} cursor-pointer`}
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>

                    <div className="flex xl:hidden flex-wrap gap-1">
                      {SPECIES_CATEGORIES.map((cat) => (
                        <button
                          key={cat.id}
                          onClick={() => setSpeciesFilter(cat.id)}
                          className={`px-2 py-0.5 rounded-lg text-[11px] transition ${
                            speciesFilter === cat.id ? btnActiveClass : btnSecondaryClass
                          }`}
                        >
                          {cat.labelZh}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className={`flex-1 overflow-y-auto ${scrollClass} p-2 space-y-1.5`}>
                    {filteredAnimals.map((animal) => {
                      const isSelected = animal.id === selectedAnimal.id;
                      return (
                        <button
                          key={animal.id}
                          onClick={() => setSelectedAnimalId(animal.id)}
                          className={`w-full p-2 rounded-xl text-left transition flex items-center gap-2.5 cursor-pointer border ${
                            isSelected
                              ? isDarkUi
                                ? 'bg-amber-400/18 border-amber-400 shadow-xs'
                                : 'bg-slate-900 text-white border-slate-900 shadow-sm'
                              : isDarkUi
                              ? 'bg-white/4 hover:bg-white/10 border-white/8'
                              : 'bg-white/75 hover:bg-white border-slate-200/80'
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
                            <div className="flex items-center justify-between gap-1">
                              <span className="text-xs font-bold truncate">{animal.nameZh}</span>
                              {animal.badge && (
                                <span
                                  className={`text-[9px] px-1.5 py-0.2 rounded font-semibold shrink-0 ${
                                    isSelected && !isDarkUi
                                      ? 'bg-amber-400 text-zinc-950'
                                      : 'bg-amber-500/15 text-amber-600 dark:text-amber-300'
                                  }`}
                                >
                                  {animal.badge}
                                </span>
                              )}
                            </div>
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

              {/* 页签 B：无影棚舞台、地面与检视材质 */}
              {leftMode === 'stage' && (
                <div className={`flex-1 overflow-y-auto ${scrollClass} p-3.5 space-y-4`}>
                  <div className="space-y-2">
                    <div className="text-xs font-bold">无影棚背景色</div>
                    <div className="grid grid-cols-2 gap-1.5">
                      {STAGE_BACKDROPS.map((bg) => (
                        <button
                          key={bg.id}
                          onClick={() => setBackdropId(bg.id)}
                          className={`p-2 rounded-xl flex items-center gap-2 text-left text-xs transition ${
                            backdropId === bg.id ? btnActiveClass : btnSecondaryClass
                          }`}
                        >
                          <span
                            className="w-5 h-5 rounded-full shrink-0 border border-black/15"
                            style={{ background: `radial-gradient(circle, ${bg.centerHex}, ${bg.edgeHex})` }}
                          />
                          <span className="truncate">{bg.nameZh}</span>
                        </button>
                      ))}
                      <label className={`p-2 rounded-xl flex items-center gap-2 text-xs ${btnSecondaryClass}`}>
                        <input
                          type="color"
                          value={customBackdropHex}
                          onChange={(e) => {
                            setCustomBackdropHex(e.target.value);
                            setBackdropId('custom');
                          }}
                          className="w-5 h-5 rounded-full border-0 cursor-pointer bg-transparent"
                        />
                        <span>自选色</span>
                      </label>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div className="text-xs font-bold">地面承托</div>
                    <div className="grid grid-cols-3 gap-1.5 text-xs">
                      {(
                        [
                          { id: 'shadow', label: '纯阴影' },
                          { id: 'grid', label: '坐标格' },
                          { id: 'pedestal', label: '展台' },
                        ] as Array<{ id: GroundMode; label: string }>
                      ).map((g) => (
                        <button
                          key={g.id}
                          onClick={() => setGroundMode(g.id)}
                          className={`py-1.5 rounded-xl transition ${
                            groundMode === g.id ? btnActiveClass : btnSecondaryClass
                          }`}
                        >
                          {g.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div className="text-xs font-bold">表面检视模式</div>
                    <div className="grid grid-cols-3 gap-1.5 text-xs">
                      {(
                        [
                          { id: 'standard', label: '标准色' },
                          { id: 'clay', label: '雕塑白模' },
                          { id: 'wireframe', label: '线框' },
                        ] as Array<{ id: ShadingInspectMode; label: string }>
                      ).map((m) => (
                        <button
                          key={m.id}
                          onClick={() => setShadingMode(m.id)}
                          className={`py-1.5 rounded-xl transition ${
                            shadingMode === m.id ? btnActiveClass : btnSecondaryClass
                          }`}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex justify-between text-xs">
                      <span className="font-bold">摄影机焦距</span>
                      <span className={`font-mono ${mutedTextClass}`}>{focalLengthMm}mm</span>
                    </div>
                    <input
                      type="range"
                      min={24}
                      max={85}
                      value={focalLengthMm}
                      onChange={(e) => setFocalLengthMm(Number(e.target.value))}
                      className={`${sliderClass} w-full`}
                    />
                  </div>

                  <div className="space-y-2">
                    <div className="text-xs font-bold">快照画质规格</div>
                    <div className="grid grid-cols-3 gap-1.5 text-xs">
                      {([1, 2, 4] as const).map((sc) => (
                        <button
                          key={sc}
                          onClick={() => setPhotoScale(sc)}
                          className={`py-1.5 rounded-xl font-mono transition ${
                            photoScale === sc ? btnActiveClass : btnSecondaryClass
                          }`}
                        >
                          {sc}K 拍照
                        </button>
                      ))}
                    </div>
                  </div>

                  <button
                    onClick={() => setShowBoneModal(true)}
                    className={`w-full py-2 rounded-xl text-xs font-semibold transition ${btnSecondaryClass}`}
                  >
                    检视 Rigify 骨骼节点清单 ({modelStats.bones} 根)
                  </button>
                </div>
              )}

              {/* 页签 C：8 套棚拍布光预设与角度微调 */}
              {leftMode === 'lighting' && (
                <div className={`flex-1 overflow-y-auto ${scrollClass} p-3.5 space-y-4`}>
                  <div className="grid grid-cols-2 gap-1.5">
                    {LIGHTING_PRESETS.map((preset) => (
                      <button
                        key={preset.id}
                        onClick={() => applyLightingPreset(preset.id)}
                        className={`p-2 rounded-xl flex items-center gap-2 text-left text-xs transition ${
                          activeLightingPresetId === preset.id ? btnActiveClass : btnSecondaryClass
                        }`}
                      >
                        <span
                          className="w-5 h-5 rounded-full shrink-0 border border-black/15"
                          style={{ background: preset.previewGradient }}
                        />
                        <span className="truncate">{preset.nameZh}</span>
                      </button>
                    ))}
                  </div>

                  <div className={`pt-3 border-t ${hairlineClass} space-y-2.5 text-xs`}>
                    <div>
                      <div className="flex justify-between mb-1">
                        <span>主光旋转角</span>
                        <span className={`font-mono ${mutedTextClass}`}>{lighting.keyAzimuth}°</span>
                      </div>
                      <input
                        type="range"
                        min={-180}
                        max={180}
                        value={lighting.keyAzimuth}
                        onChange={(e) => setLighting((p) => ({ ...p, keyAzimuth: Number(e.target.value) }))}
                        className={`${sliderClass} w-full`}
                      />
                    </div>
                    <div>
                      <div className="flex justify-between mb-1">
                        <span>主光强度</span>
                        <span className={`font-mono ${mutedTextClass}`}>{Math.round(lighting.keyIntensity * 100)}%</span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={3.5}
                        step={0.05}
                        value={lighting.keyIntensity}
                        onChange={(e) => setLighting((p) => ({ ...p, keyIntensity: Number(e.target.value) }))}
                        className={`${sliderClass} w-full`}
                      />
                    </div>
                    <div>
                      <div className="flex justify-between mb-1">
                        <span>轮廓光强度</span>
                        <span className={`font-mono ${mutedTextClass}`}>{Math.round(lighting.rimIntensity * 100)}%</span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={3.5}
                        step={0.05}
                        value={lighting.rimIntensity}
                        onChange={(e) => setLighting((p) => ({ ...p, rimIntensity: Number(e.target.value) }))}
                        className={`${sliderClass} w-full`}
                      />
                    </div>
                  </div>
                </div>
              )}
            </aside>
          )}

          {/* 3. 右侧可折叠“双跑姿与爆发攻击动作矩阵 + FBX 导出浮刃 (Action & FBX Blade)” */}
          {rightBladeOpen && (
            <aside
              className={`fixed right-3 top-[66px] bottom-[104px] w-[308px] z-20 hidden md:flex ${glassClass} nx-drawer-enter rounded-2xl flex-col overflow-hidden`}
            >
              {/* 顶部当前角色简介（只读文字信息区，无按钮灰框混淆） */}
              <div className={`px-3.5 py-2.5 border-b ${hairlineClass} shrink-0`}>
                <div className="flex items-center justify-between">
                  <span className="text-xs font-extrabold">{selectedAnimal.nameZh} · 动作矩阵</span>
                  <span className={`text-[10px] font-mono ${mutedTextClass} select-none`}>
                    全循环 · {categorizedClips.length} 组
                  </span>
                </div>
                <p className={`text-[11px] ${mutedTextClass} mt-0.5 line-clamp-2 leading-snug select-none`}>
                  {selectedAnimal.description}
                </p>
              </div>

              {/* 动作过滤框 */}
              <div className={`px-3 py-2 border-b ${hairlineClass} shrink-0`}>
                <div className="relative">
                  <Search
                    className={`w-3.5 h-3.5 ${mutedTextClass} absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none`}
                  />
                  <input
                    type="text"
                    value={actionSearch}
                    onChange={(e) => setActionSearch(e.target.value)}
                    placeholder="检索：交叉跑 / 同侧跑 / 攻击 / 瘫趴…"
                    className={`w-full rounded-xl pl-8 pr-7 py-1.5 text-xs outline-none border ${hairlineClass} ${
                      isDarkUi ? 'bg-white/6 text-white' : 'bg-white/90 text-slate-900'
                    }`}
                  />
                </div>
              </div>

              {/* 分组循环动作列表 */}
              <div className={`flex-1 overflow-y-auto ${scrollClass} p-2.5 space-y-3`}>
                {groupedClips.map(({ group, meta, items }) => (
                  <div key={group} className="space-y-1">
                    <div className="flex items-center justify-between px-1 select-none">
                      <div className="flex items-center gap-1.5">
                        <span className={`w-2 h-2 rounded-full ${meta.dotClass}`} />
                        <span className="text-[11px] font-bold">{meta.labelZh}</span>
                      </div>
                      <span className={`text-[10px] font-mono ${mutedTextClass}`}>{items.length}</span>
                    </div>

                    {items.map((clip) => {
                      const active = clip.index === activeClipIndex;
                      return (
                        <div
                          key={clip.index}
                          onClick={() => {
                            setActiveClipIndex(clip.index);
                            setIsPlaying(true);
                          }}
                          className={`px-2.5 py-2 rounded-xl flex items-center justify-between gap-2 transition cursor-pointer border ${
                            active
                              ? isDarkUi
                                ? 'bg-amber-400/20 border-amber-400 shadow-xs'
                                : 'bg-slate-900 text-white border-slate-900 shadow-sm'
                              : isDarkUi
                              ? 'bg-white/4 hover:bg-white/10 border-white/8'
                              : 'bg-white/80 hover:bg-white border-slate-200/80'
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-semibold truncate">{clip.labelZh}</div>
                            <div
                              className={`text-[10px] font-mono truncate ${
                                active && !isDarkUi ? 'text-slate-300' : mutedTextClass
                              }`}
                            >
                              {clip.cleanEn} · {clip.duration.toFixed(2)}s
                            </div>
                          </div>

                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDownloadSingleFBX(clip.index);
                            }}
                            title={`单独下载 ${clip.cleanEn}.fbx`}
                            className={`p-1.5 rounded-lg border transition cursor-pointer ${
                              active && !isDarkUi
                                ? 'bg-white/15 hover:bg-amber-400 hover:text-zinc-950 border-white/20 text-white'
                                : 'bg-amber-500/12 hover:bg-amber-500 hover:text-zinc-950 border-amber-500/30 text-amber-600 dark:text-amber-300'
                            }`}
                          >
                            <Download className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                ))}
              </div>

              {/* 底部常驻：Blender 5.2 / Unity / UE5 洁净 FBX 导出坞 */}
              <div className={`p-3 border-t ${hairlineClass} space-y-2 shrink-0`}>
                <div className="flex items-center justify-between select-none">
                  <span className="text-[11px] font-bold">洁净二进制 FBX 7.4 导出</span>
                  <span className={`text-[10px] font-mono ${mutedTextClass}`}>厘米制 · 零乱线</span>
                </div>

                <div className="grid grid-cols-4 gap-1 text-[11px]">
                  <button
                    onClick={() => setExportWithSkin(true)}
                    className={`col-span-2 py-1 rounded-lg transition ${
                      exportWithSkin ? btnActiveClass : btnSecondaryClass
                    }`}
                  >
                    带蒙皮网格
                  </button>
                  <button
                    onClick={() => setExportWithSkin(false)}
                    className={`py-1 rounded-lg transition ${
                      !exportWithSkin ? btnActiveClass : btnSecondaryClass
                    }`}
                  >
                    纯骨架
                  </button>
                  <button
                    onClick={() => setExportFps((f) => (f === 30 ? 60 : 30))}
                    className={`py-1 rounded-lg font-mono transition ${btnSecondaryClass}`}
                    title="切换导出采样帧率"
                  >
                    {exportFps}F
                  </button>
                </div>

                <button
                  onClick={() => handleDownloadSingleFBX()}
                  disabled={isLoading || rawClips.length === 0}
                  className="w-full py-2.5 px-3 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-white font-bold text-xs flex items-center justify-center gap-1.5 shadow-[0_4px_16px_rgba(245,158,11,0.38)] transition cursor-pointer disabled:opacity-50"
                >
                  <Download className="w-4 h-4 stroke-[2.4]" />
                  <span className="truncate">下载当前 .FBX（{activeClipMeta?.labelZh}）</span>
                </button>

                <div className="grid grid-cols-3 gap-1.5 text-[11px]">
                  <button
                    onClick={handleDownloadFullPack}
                    disabled={isLoading || !!zipProgress}
                    className={`col-span-2 py-1.5 px-2 rounded-xl font-semibold flex items-center justify-center gap-1 transition ${btnSecondaryClass}`}
                  >
                    <FolderArchive className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                    <span className="truncate">
                      {zipProgress
                        ? `打包 ${zipProgress.current}/${zipProgress.total}`
                        : `整套 ${rawClips.length} 动作 .ZIP`}
                    </span>
                  </button>

                  <a
                    href={selectedAnimal.file}
                    download={`LZM3D_${selectedAnimal.nameEn.replace(/\s+/g, '_')}.glb`}
                    className={`py-1.5 px-2 rounded-xl font-medium flex items-center justify-center transition ${btnSecondaryClass}`}
                  >
                    原始 GLB
                  </a>
                </div>
              </div>
            </aside>
          )}

          {/* 4. 底部居中原创“双跑姿与多段攻击快切条 + 帧级时间轴控制台” */}
          <div className="fixed bottom-3 left-1/2 -translate-x-1/2 z-30 w-[calc(100vw-24px)] max-w-[760px] flex flex-col items-center gap-1.5 pointer-events-none">
            {/* 上排：双跑姿 & 三段爆发攻击一键直达矩阵条 */}
            <div
              className={`${glassClass} pointer-events-auto rounded-xl px-2 py-1 flex items-center gap-1 overflow-x-auto max-w-full`}
            >
              {quickActionPills.map((slot) => {
                const active = activeClipIndex === slot.idx;
                return (
                  <button
                    key={slot.key}
                    onClick={() => {
                      setActiveClipIndex(slot.idx);
                      setIsPlaying(true);
                    }}
                    className={`px-2.5 py-1 rounded-lg text-xs whitespace-nowrap transition flex items-center gap-1 ${
                      active ? btnActiveClass : btnSecondaryClass
                    }`}
                  >
                    <span className="opacity-60 font-mono text-[10px]">{slot.key}</span>
                    <span>{slot.label}</span>
                  </button>
                );
              })}
            </div>

            {/* 下排：高精度逐帧时间轴与相机快照台 */}
            <div
              className={`${glassClass} pointer-events-auto w-full rounded-2xl px-3 py-2 flex items-center gap-2.5`}
            >
              <button
                onClick={() => {
                  setIsPlaying(false);
                  viewportRef.current?.stepFrame(-1);
                }}
                className={`p-1.5 rounded-lg transition ${btnSecondaryClass}`}
                title="上一帧"
              >
                <SkipBack className="w-3.5 h-3.5" />
              </button>

              <button
                onClick={() => setIsPlaying((p) => !p)}
                className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 transition ${btnActiveClass}`}
                title="播放 / 暂停 (Space)"
              >
                {isPlaying ? (
                  <Pause className="w-3.5 h-3.5 fill-current" />
                ) : (
                  <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                )}
              </button>

              <button
                onClick={() => {
                  setIsPlaying(false);
                  viewportRef.current?.stepFrame(1);
                }}
                className={`p-1.5 rounded-lg transition ${btnSecondaryClass}`}
                title="下一帧"
              >
                <SkipForward className="w-3.5 h-3.5" />
              </button>

              <div className="flex-1 min-w-0 flex flex-col gap-1 px-1">
                <div className="flex items-center justify-between text-[11px] select-none">
                  <span className="font-bold truncate">{activeClipMeta?.labelZh || '加载中…'}</span>
                  <span className={`font-mono tabular-nums shrink-0 ${mutedTextClass}`}>
                    {formatTimecode(currentTime)} / {formatTimecode(duration)} · {currentFrame}/{totalFrames}F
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

              <div className="hidden sm:flex items-center gap-1">
                {SPEED_OPTIONS.map((spd) => (
                  <button
                    key={spd}
                    onClick={() => setPlaybackSpeed(spd)}
                    className={`px-2 py-1 rounded-lg text-[11px] font-mono transition ${
                      playbackSpeed === spd ? btnActiveClass : btnSecondaryClass
                    }`}
                  >
                    {spd}×
                  </button>
                ))}
              </div>

              <div className={`h-5 w-px ${isDarkUi ? 'bg-white/12' : 'bg-slate-900/10'} hidden sm:block`} />

              {/* 镜头复位、环绕、分享与超清快照按钮 */}
              <button
                onClick={() => setAutoRotate((v) => !v)}
                className={`hidden sm:flex p-1.5 rounded-lg transition ${
                  autoRotate ? btnActiveClass : btnSecondaryClass
                }`}
                title="镜头自动环绕"
              >
                <Compass className="w-3.5 h-3.5" />
              </button>

              <button
                onClick={() => viewportRef.current?.resetCamera()}
                className={`p-1.5 rounded-lg transition ${btnSecondaryClass}`}
                title="重置最佳镜头视角 (R)"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>

              <button
                onClick={handleShutterCapture}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setPhotoTransparent((v) => !v);
                }}
                className={`px-2.5 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1 transition ${btnSecondaryClass}`}
                title="点击保存 2K 高清截图（右键切换透明底 PNG）"
              >
                <Camera className="w-3.5 h-3.5 text-amber-500" />
                <span className="hidden md:inline">{photoTransparent ? '透明拍' : `${photoScale}K拍`}</span>
              </button>

              <button
                onClick={() => {
                  navigator.clipboard?.writeText(window.location.href);
                  setCopiedLink(true);
                  showToast('已复制当前灵兽分享直链！');
                  setTimeout(() => setCopiedLink(false), 2000);
                }}
                className={`hidden sm:flex p-1.5 rounded-lg transition ${btnSecondaryClass}`}
                title="复制当前灵兽链接"
              >
                {copiedLink ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Share2 className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>

          {/* 5. 左下角 3D XYZ 实时方向球（与右侧面板错落对称，点击对齐视角） */}
          <div className="fixed left-3.5 bottom-3 z-20 hidden xl:block">
            <AxisGizmo
              cameraQuatRef={cameraQuatRef}
              isDarkUi={isDarkUi}
              onSnapView={(dir: SnapViewDirection) => viewportRef.current?.snapCameraView(dir)}
            />
          </div>
        </>
      )}

      {toastMsg && (
        <div
          className={`fixed top-18 left-1/2 -translate-x-1/2 z-50 ${glassClass} px-4 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 shadow-xl`}
        >
          <Check className="w-4 h-4 text-emerald-500 shrink-0" />
          <span>{toastMsg}</span>
        </div>
      )}

      {/* 弹窗 1：Rigify 洁净骨骼节点清单 */}
      {showBoneModal && (
        <div
          className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setShowBoneModal(false)}
        >
          <div
            className={`${glassClass} rounded-2xl max-w-lg w-full max-h-[78vh] flex flex-col overflow-hidden`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className={`px-5 py-3.5 border-b ${hairlineClass} flex items-center justify-between`}>
              <div className="flex items-center gap-2">
                <Bone className="w-4 h-4 text-amber-500" />
                <h2 className="text-sm font-bold">
                  {selectedAnimal.nameZh} · Rigify 标准骨骼树 ({modelStats.bones} 净骨)
                </h2>
              </div>
              <button onClick={() => setShowBoneModal(false)} className={`p-1 rounded-lg ${btnSecondaryClass}`}>
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className={`p-4 overflow-y-auto ${scrollClass} grid grid-cols-2 gap-1.5 text-xs font-mono`}>
              {modelStats.boneNames.map((bName, i) => (
                <div key={`${bName}_${i}`} className={`px-2.5 py-1.5 rounded-xl border ${hairlineClass}`}>
                  <span className="text-amber-500 font-semibold mr-1.5">{String(i + 1).padStart(2, '0')}.</span>
                  {bName}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 弹窗 2：Blender 5.2 / Unity / UE5 引擎导入说明 */}
      {showGuideModal && (
        <div
          className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setShowGuideModal(false)}
        >
          <div
            className={`${glassClass} rounded-2xl max-w-xl w-full max-h-[82vh] flex flex-col overflow-hidden`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className={`px-5 py-3.5 border-b ${hairlineClass} flex items-center justify-between`}>
              <h2 className="text-sm font-bold">LZM3D 3.0 · 洁净骨骼规范与 Blender / 游戏引擎导入指南</h2>
              <button onClick={() => setShowGuideModal(false)} className={`p-1 rounded-lg ${btnSecondaryClass}`}>
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className={`p-5 overflow-y-auto ${scrollClass} space-y-4 text-xs leading-relaxed`}>
              <div>
                <h3 className="font-bold mb-1">1. Blender 5.2 LTS / 4.x 完美导入说明</h3>
                <ul className={`list-disc pl-4 space-y-1 ${mutedTextClass}`}>
                  <li>
                    执行 <code>文件 → 导入 → FBX (.fbx)</code>，可勾选右侧骨骼面板中的 <strong>自动骨骼朝向 (Automatic Bone Orientation)</strong> 以获得最佳八面体骨骼观感。
                  </li>
                  <li>
                    全站模型已统一规整为 <strong>1~2.6 米真实物理尺寸</strong>、端正站立于世界地面 <code>Z = 0</code>，且自动合并为单一网格 + 多材质槽（Outliner 仅 1 个骨架 + 1 个网格，无任何杂乱关系虚线或极点乱骨）。
                  </li>
                </ul>
              </div>
              <div>
                <h3 className="font-bold mb-1">2. Unity / Unreal Engine 5 导入说明</h3>
                <ul className={`list-disc pl-4 space-y-1 ${mutedTextClass}`}>
                  <li>
                    <strong>Unity</strong>：将 <code>.fbx</code> 拖入工程，Rig 页签选择 <code>Generic</code>，Animation 页签勾选 <code>Loop Time</code> 即可无缝循环驱动双跑姿与多段爆发攻击。
                  </li>
                  <li>
                    <strong>Unreal Engine 5</strong>：首次导入勾选 <code>Skeletal Mesh</code> 与 <code>Import Animations</code>，后续纯骨架动作直接指定同一 Skeleton 复用。
                  </li>
                </ul>
              </div>
              <div>
                <h3 className="font-bold mb-1">3. 快捷键速查</h3>
                <p className={mutedTextClass}>
                  <code>Space</code> 播放/暂停 · <code>1~8</code> 秒切待机/走/交叉跑/同侧跑/攻击一~三/瘫趴死亡 · <code>S</code> 骨骼透视 · <code>R</code> 重置视角 · <code>H</code> 纯净全屏。
                </p>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
