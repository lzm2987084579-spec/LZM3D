import { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import * as THREE from 'three';
import {
  Search,
  Play,
  Pause,
  RotateCcw,
  Bone,
  Grid3x3,
  Box,
  Download,
  FolderArchive,
  Share2,
  Upload,
  Camera,
  SkipBack,
  SkipForward,
  Repeat,
  Compass,
  Sparkles,
  Check,
  HelpCircle,
  X,
  Layers,
  Eye,
  EyeOff,
  Crosshair,
  ChevronRight,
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
  AnimalViewport,
  type ViewportHandle,
  type ModelStats,
  type BackdropTheme,
} from './components/AnimalViewport';
import { SpeciesGlyph } from './components/SpeciesGlyph';
import { downloadSingleClipFBX, downloadFullPackZip } from './utils/exportService';

const SPEED_OPTIONS = [0.25, 0.5, 1.0, 1.5, 2.0];

export function App() {
  const viewportRef = useRef<ViewportHandle | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // 支持用户临时导入本地 GLB 模型并实时转换下载 FBX
  const [customAnimals, setCustomAnimals] = useState<AnimalEntry[]>([]);
  const allAnimals = useMemo(() => [...customAnimals, ...ANIMAL_CATALOG], [customAnimals]);

  // 解析 URL 参数实现单动物深度分享链接
  const initialAnimalId = useMemo(() => {
    const params = new URLSearchParams(window.location.search);
    const q = params.get('animal');
    return q && ANIMAL_CATALOG.some((a) => a.id === q) ? q : ANIMAL_CATALOG[0].id;
  }, []);

  const [selectedAnimalId, setSelectedAnimalId] = useState<string>(initialAnimalId);
  const [speciesFilter, setSpeciesFilter] = useState<SpeciesCategory>('all');
  const [animalSearch, setAnimalSearch] = useState<string>('');

  // 右侧动作筛选
  const [actionGroupFilter, setActionGroupFilter] = useState<'all' | ActionStateGroup>('all');
  const [actionSearch, setActionSearch] = useState<string>('');

  // 移动端底栏切换
  const [mobileTab, setMobileTab] = useState<'animals' | 'actions'>('actions');

  // 3D 视口检视状态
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

  // 播放与可视化开关
  const [isPlaying, setIsPlaying] = useState<boolean>(true);
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(1.0);
  const [loopMode, setLoopMode] = useState<'loop' | 'once'>('loop');
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [duration, setDuration] = useState<number>(1);

  const [showSkeleton, setShowSkeleton] = useState<boolean>(false);
  const [showWireframe, setShowWireframe] = useState<boolean>(false);
  const [showMesh, setShowMesh] = useState<boolean>(true);
  const [showGrid, setShowGrid] = useState<boolean>(true);
  const [inPlace, setInPlace] = useState<boolean>(true);
  const [autoRotate, setAutoRotate] = useState<boolean>(false);
  const [backdrop, setBackdrop] = useState<BackdropTheme>('obsidian');

  // FBX 导出选项与反馈状态
  const [exportWithSkin, setExportWithSkin] = useState<boolean>(true);
  const [exportFps, setExportFps] = useState<30 | 60>(30);
  const [zipProgress, setZipProgress] = useState<{ current: number; total: number } | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState<boolean>(false);

  // 弹窗状态（骨骼关节树 / 引擎导入与部署说明）
  const [showBoneModal, setShowBoneModal] = useState<boolean>(false);
  const [showGuideModal, setShowGuideModal] = useState<boolean>(false);

  const selectedAnimal = useMemo(
    () => allAnimals.find((a) => a.id === selectedAnimalId) || allAnimals[0],
    [allAnimals, selectedAnimalId]
  );

  const isFloatingSpecies = useMemo(() => {
    if (!selectedAnimal) return false;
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
    const timer = setTimeout(() => setToastMsg(null), 3800);
    return () => clearTimeout(timer);
  }, [toastMsg]);

  // 同步当前动物到浏览器地址栏参数（不触发页面跳动）
  useEffect(() => {
    if (selectedAnimalId.startsWith('custom_')) return;
    const url = new URL(window.location.href);
    url.searchParams.set('animal', selectedAnimalId);
    window.history.replaceState({}, '', url.toString());
  }, [selectedAnimalId]);

  // 分类归档当前动物的所有动作片段
  const categorizedClips: CategorizedClip[] = useMemo(() => {
    return rawClips.map((clip, idx) => classifyAnimationClip(clip.name, idx, clip.duration, exportFps));
  }, [rawClips, exportFps]);

  // 提取五大快捷状态机槽位（待机 / 行走 / 奔跑 / 攻击 / 死亡）
  const quickStateSlots = useMemo(() => {
    const findIdx = (matcher: (c: CategorizedClip) => boolean) =>
      categorizedClips.findIndex(matcher);

    const idleIdx = findIdx((c) => c.group === 'idle');
    const walkIdx = findIdx(
      (c) => c.group === 'locomotion' && /walk|glide|cruise/i.test(c.cleanEn)
    );
    const runIdx = findIdx(
      (c) =>
        c.group === 'locomotion' &&
        /gallop|run|sprint|flight/i.test(c.cleanEn) &&
        !/leap|jump/i.test(c.cleanEn)
    );
    const attackIdx = findIdx((c) => c.group === 'combat');
    const deathIdx = findIdx((c) => c.group === 'reaction' && /death|fall|roll/i.test(c.cleanEn));

    return [
      { key: '1', label: '待机 Idle', idx: idleIdx },
      { key: '2', label: '行走 Walk', idx: walkIdx },
      { key: '3', label: '奔跑 Run', idx: runIdx },
      { key: '4', label: '攻击 Attack', idx: attackIdx },
      { key: '5', label: '死亡 Death', idx: deathIdx },
    ].filter((s) => s.idx >= 0);
  }, [categorizedClips]);

  // 左侧动物筛选过滤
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

  // 右侧动作筛选并按状态机顺序分组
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
      .filter((section) => section.items.length > 0);
  }, [categorizedClips, actionGroupFilter, actionSearch]);

  // 模型加载完毕回调：默认自动选中“标准待机 (Idle)”动作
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

  // 单动作二进制 FBX 下载
  const handleDownloadSingleFBX = useCallback(
    (targetIdx?: number) => {
      const vp = viewportRef.current;
      if (!vp) return;
      const { exportRoot, clips } = vp.getExportableData();
      const idx = targetIdx ?? activeClipIndex;
      const clip = clips[idx];
      const meta = categorizedClips[idx];
      if (!exportRoot || !clip || !meta) {
        showToast('当前模型尚未加载完成，请稍候再试。');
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

  // 全套角色 FBX ZIP 打包下载
  const handleDownloadFullPack = useCallback(async () => {
    if (zipProgress) return;
    if (selectedAnimal.staticFbxPackUrl) {
      window.open(selectedAnimal.staticFbxPackUrl, '_blank', 'noopener');
      return;
    }
    const vp = viewportRef.current;
    if (!vp) return;
    const { exportRoot, clips } = vp.getExportableData();
    if (!exportRoot || clips.length === 0) {
      showToast('当前模型暂无可导出的动作序列。');
      return;
    }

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
      showToast(`全套 ${res.count} 个 FBX 动作包已生成：${res.filename}`);
    } catch (e) {
      console.error(e);
      showToast('打包生成失败，请重试。');
    } finally {
      setZipProgress(null);
    }
  }, [zipProgress, selectedAnimal, categorizedClips, exportWithSkin, inPlace, exportFps, showToast]);

  // 本地自定义 GLB 导入预览与转 FBX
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
        badge: '本地导入',
        tags: ['custom', baseName],
        description: '用户本地导入的自定义 3D 模型资产，支持实时检视骨骼层级并直接转换导出为标准二进制 FBX 动画文件。',
      };
      setCustomAnimals((prev) => [newEntry, ...prev]);
      setSpeciesFilter('all');
      setSelectedAnimalId(customId);
      showToast(`已载入本地模型 "${file.name}"，可直接预览或导出为 FBX！`);
    },
    [showToast]
  );

  // 全局快捷键支持（排除输入框聚焦态）
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;

      if (e.code === 'Space') {
        e.preventDefault();
        setIsPlaying((p) => !p);
      } else if (e.key === 's' || e.key === 'S') {
        setShowSkeleton((v) => !v);
      } else if (e.key === 'w' || e.key === 'W') {
        setShowWireframe((v) => !v);
      } else if (e.key === 'i' || e.key === 'I') {
        setInPlace((v) => !v);
      } else if (e.key === 'r' || e.key === 'R') {
        setAutoRotate((v) => !v);
      } else {
        const matchedSlot = quickStateSlots.find((s) => s.key === e.key);
        if (matchedSlot) {
          setActiveClipIndex(matchedSlot.idx);
          setIsPlaying(true);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [quickStateSlots]);

  const handleCopyShareLink = () => {
    navigator.clipboard?.writeText(window.location.href);
    setCopiedLink(true);
    showToast('已复制当前动物的专属预览链接！');
    setTimeout(() => setCopiedLink(false), 2000);
  };

  const activeClipMeta = categorizedClips[activeClipIndex];
  const currentFrame = Math.max(0, Math.round(currentTime * exportFps));
  const totalFrames = Math.max(1, Math.round(duration * exportFps));

  return (
    <div
      className="h-dvh w-screen flex flex-col bg-[#0b0d12] text-zinc-100 overflow-hidden select-none"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        const dropped = e.dataTransfer.files?.[0];
        if (dropped && /\.(glb|gltf)$/i.test(dropped.name)) {
          handleImportLocalGlb(dropped);
        }
      }}
    >
      {/* 顶部专业导航栏 */}
      <header className="h-14 shrink-0 border-b border-white/8 bg-[#0f1219]/95 backdrop-blur-md px-4 flex items-center justify-between gap-3 z-20">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-amber-500/25 to-amber-700/20 border border-amber-500/40 flex items-center justify-center shadow-[0_0_18px_rgba(245,158,11,0.2)] shrink-0">
            <Sparkles className="w-4.5 h-4.5 text-amber-400" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="font-extrabold tracking-tight text-base text-white">LZM3D</span>
              <span className="hidden sm:inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-amber-500/15 text-amber-300 border border-amber-500/30">
                全动物骨骼动作库 · FBX 引擎直出
              </span>
            </div>
            <p className="text-[11px] text-zinc-400 truncate hidden md:block">
              收录 {allAnimals.length} 款动物角色 · 实时骨骼透视 · 兼容 Unity / Unreal Engine 5 / Blender
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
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
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white/5 hover:bg-white/10 text-zinc-200 border border-white/10 transition cursor-pointer"
            title="支持拖入或选择本地 .glb 模型实时预览并导出为 .fbx"
          >
            <Upload className="w-3.5 h-3.5 text-amber-400" />
            <span className="hidden sm:inline">导入 GLB 转 FBX</span>
          </button>

          <button
            onClick={() => setShowBoneModal(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white/5 hover:bg-white/10 text-zinc-200 border border-white/10 transition cursor-pointer"
          >
            <Bone className="w-3.5 h-3.5 text-sky-400" />
            <span className="hidden md:inline">骨骼树 ({modelStats.bones})</span>
          </button>

          <button
            onClick={handleCopyShareLink}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white/5 hover:bg-white/10 text-zinc-200 border border-white/10 transition cursor-pointer"
          >
            {copiedLink ? (
              <Check className="w-3.5 h-3.5 text-emerald-400" />
            ) : (
              <Share2 className="w-3.5 h-3.5 text-zinc-300" />
            )}
            <span className="hidden sm:inline">{copiedLink ? '已复制' : '分享'}</span>
          </button>

          <button
            onClick={() => setShowGuideModal(true)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/30 transition cursor-pointer"
            title="查看游戏引擎导入与自定义资产扩展指南"
          >
            <HelpCircle className="w-3.5 h-3.5" />
            <span className="hidden lg:inline">引擎指南</span>
          </button>
        </div>
      </header>

      {/* 主体三栏无死区自适应工作区 */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
        {/* ================= 左栏：动物物种检索与目录 (桌面端常驻 / 移动端按需切换) ================= */}
        <aside
          className={`${
            mobileTab === 'animals' ? 'flex' : 'hidden'
          } lg:flex flex-col w-full lg:w-[310px] xl:w-[332px] shrink-0 border-r border-white/8 bg-[#0e1118] min-h-0 order-2 lg:order-1 h-[46%] lg:h-full`}
        >
          {/* 搜索框 + 物种分类胶囊 */}
          <div className="p-3 border-b border-white/8 space-y-2.5 shrink-0">
            <div className="relative">
              <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={animalSearch}
                onChange={(e) => setAnimalSearch(e.target.value)}
                placeholder="搜索动物：狼 / 鹿 / 战马 / 恐龙 / 鲨鱼..."
                className="w-full bg-[#161b26] border border-white/10 focus:border-amber-500/60 rounded-lg pl-9 pr-8 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 outline-none transition"
              />
              {animalSearch && (
                <button
                  onClick={() => setAnimalSearch('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-white cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="flex flex-wrap gap-1.5">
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
                    className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition cursor-pointer flex items-center gap-1 ${
                      active
                        ? 'bg-amber-500 text-zinc-950 font-semibold shadow-[0_0_12px_rgba(245,158,11,0.35)]'
                        : 'bg-[#161b26] text-zinc-400 hover:text-zinc-200 border border-white/6'
                    }`}
                  >
                    <span>{cat.labelZh}</span>
                    <span className={`text-[10px] ${active ? 'text-zinc-900/80' : 'text-zinc-500'}`}>
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 动物列表 */}
          <div className="flex-1 overflow-y-auto custom-scrollbar p-2.5 space-y-1.5">
            {filteredAnimals.length === 0 ? (
              <div className="py-12 text-center text-xs text-zinc-500">
                未找到匹配的动物，请尝试其他关键词。
              </div>
            ) : (
              filteredAnimals.map((animal) => {
                const isSelected = animal.id === selectedAnimal.id;
                return (
                  <button
                    key={animal.id}
                    onClick={() => setSelectedAnimalId(animal.id)}
                    className={`w-full text-left p-2.5 rounded-xl border transition-all flex items-center gap-3 cursor-pointer group ${
                      isSelected
                        ? 'bg-gradient-to-r from-amber-500/16 to-amber-500/4 border-amber-400/80 shadow-[0_0_18px_rgba(245,158,11,0.16)]'
                        : 'bg-[#131722]/80 hover:bg-[#191f2e] border-white/6 hover:border-white/15'
                    }`}
                  >
                    <SpeciesGlyph
                      animalId={animal.id}
                      category={animal.category}
                      accent={isSelected ? '#fbbf24' : animal.accent}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-1.5">
                        <span
                          className={`text-xs font-semibold truncate ${
                            isSelected ? 'text-amber-300' : 'text-zinc-100 group-hover:text-white'
                          }`}
                        >
                          {animal.nameZh}
                        </span>
                        {animal.badge && (
                          <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded bg-amber-500/20 text-amber-300 border border-amber-500/30 shrink-0">
                            {animal.badge}
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-zinc-400 truncate">{animal.nameEn}</div>
                      <div className="text-[10px] text-zinc-500 truncate mt-0.5">{animal.rigType}</div>
                    </div>
                    <ChevronRight
                      className={`w-4 h-4 shrink-0 transition-transform ${
                        isSelected ? 'text-amber-400 translate-x-0.5' : 'text-zinc-600 group-hover:text-zinc-400'
                      }`}
                    />
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* ================= 中栏：自研原生 Three.js 实时骨骼检视台 ================= */}
        <main className="flex-1 min-w-0 min-h-0 relative flex flex-col bg-[#11141c] order-1 lg:order-2 h-[54%] lg:h-full">
          {/* 顶部悬浮模型参数遥测面板 + 检视工具开关 */}
          <div className="absolute top-3 left-3 right-3 z-10 flex flex-wrap items-start justify-between gap-2 pointer-events-none">
            {/* 左上角动物名与实时网格骨骼统计 */}
            <div className="pointer-events-auto bg-[#0b0e15]/82 backdrop-blur-md border border-white/10 rounded-xl px-3.5 py-2.5 max-w-md shadow-xl">
              <div className="flex items-center gap-2">
                <h1 className="text-sm sm:text-base font-bold text-white">{selectedAnimal.nameZh}</h1>
                <span className="text-xs text-amber-400/90 font-medium">{selectedAnimal.nameEn}</span>
              </div>
              <p className="text-[11px] text-zinc-400 mt-0.5 line-clamp-1 hidden sm:block">
                {selectedAnimal.description}
              </p>
              <div className="flex flex-wrap items-center gap-3 mt-2 pt-1.5 border-t border-white/8 text-[11px] text-zinc-300">
                <span>
                  骨骼 <strong className="text-amber-300 font-semibold">{modelStats.bones}</strong>
                </span>
                <span>
                  三角面{' '}
                  <strong className="text-sky-300 font-semibold">
                    {modelStats.triangles.toLocaleString()}
                  </strong>
                </span>
                <span>
                  顶点{' '}
                  <strong className="text-emerald-300 font-semibold">
                    {modelStats.vertices.toLocaleString()}
                  </strong>
                </span>
                <span>
                  动作集 <strong className="text-violet-300 font-semibold">{rawClips.length}</strong>
                </span>
              </div>
            </div>

            {/* 右上角可视化检视器工具条 */}
            <div className="pointer-events-auto flex flex-wrap items-center gap-1.5 bg-[#0b0e15]/82 backdrop-blur-md border border-white/10 rounded-xl p-1.5 shadow-xl">
              <button
                onClick={() => setShowSkeleton((v) => !v)}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium transition cursor-pointer ${
                  showSkeleton
                    ? 'bg-amber-500 text-zinc-950 font-semibold'
                    : 'text-zinc-300 hover:bg-white/8'
                }`}
                title="快捷键 S：X-Ray 骨骼透视显示"
              >
                <Bone className="w-3.5 h-3.5" />
                <span>骨骼</span>
              </button>

              <button
                onClick={() => setShowWireframe((v) => !v)}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium transition cursor-pointer ${
                  showWireframe
                    ? 'bg-sky-500 text-zinc-950 font-semibold'
                    : 'text-zinc-300 hover:bg-white/8'
                }`}
                title="快捷键 W：拓扑网格线框显示"
              >
                <Box className="w-3.5 h-3.5" />
                <span>线框</span>
              </button>

              <button
                onClick={() => {
                  const next = !showMesh;
                  setShowMesh(next);
                  if (!next) setShowSkeleton(true);
                }}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium transition cursor-pointer ${
                  !showMesh
                    ? 'bg-violet-500 text-white font-semibold'
                    : 'text-zinc-300 hover:bg-white/8'
                }`}
                title="隐藏蒙皮模型，仅查看纯骨骼动画"
              >
                {showMesh ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                <span className="hidden sm:inline">{showMesh ? '蒙皮' : '纯骨骼'}</span>
              </button>

              <button
                onClick={() => setInPlace((v) => !v)}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium transition cursor-pointer ${
                  inPlace
                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                    : 'text-zinc-300 hover:bg-white/8'
                }`}
                title="快捷键 I：切换原地动作 (In-Place) 与带位移 (Root Motion)"
              >
                <Crosshair className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{inPlace ? '原地' : '位移'}</span>
              </button>

              <button
                onClick={() => setShowGrid((v) => !v)}
                className={`p-1.5 rounded-lg transition cursor-pointer ${
                  showGrid ? 'text-amber-300 bg-white/8' : 'text-zinc-500 hover:text-zinc-300'
                }`}
                title="显示/隐藏参考地面网格"
              >
                <Grid3x3 className="w-3.5 h-3.5" />
              </button>

              <button
                onClick={() => setAutoRotate((v) => !v)}
                className={`p-1.5 rounded-lg transition cursor-pointer ${
                  autoRotate ? 'text-amber-300 bg-white/8' : 'text-zinc-500 hover:text-zinc-300'
                }`}
                title="快捷键 R：自动环绕展示镜头"
              >
                <Compass className="w-3.5 h-3.5" />
              </button>

              <div className="h-4 w-px bg-white/10 mx-0.5" />

              {/* 背景主题色板切换 */}
              {(
                [
                  { id: 'obsidian', label: '暗夜黑', dot: 'bg-[#1c2230]' },
                  { id: 'blueprint', label: '工程蓝', dot: 'bg-[#1d4ed8]' },
                  { id: 'dusk', label: '暖暮棕', dot: 'bg-[#92400e]' },
                ] as const
              ).map((b) => (
                <button
                  key={b.id}
                  onClick={() => setBackdrop(b.id)}
                  title={`背景环境：${b.label}`}
                  className={`w-5 h-5 rounded-full flex items-center justify-center cursor-pointer transition ${
                    backdrop === b.id ? 'ring-2 ring-amber-400 scale-110' : 'opacity-65 hover:opacity-100'
                  }`}
                >
                  <span className={`w-3.5 h-3.5 rounded-full ${b.dot} border border-white/25`} />
                </button>
              ))}

              <div className="h-4 w-px bg-white/10 mx-0.5" />

              <button
                onClick={() => viewportRef.current?.resetCamera()}
                className="p-1.5 rounded-lg text-zinc-300 hover:bg-white/10 transition cursor-pointer"
                title="重置最佳观察视角"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>

              <button
                onClick={() =>
                  viewportRef.current?.captureScreenshot(
                    `LZM3D_${selectedAnimal.nameEn}_${activeClipMeta?.cleanEn || 'Preview'}.png`
                  )
                }
                className="p-1.5 rounded-lg text-zinc-300 hover:bg-white/10 transition cursor-pointer"
                title="保存当前 3D 视口高清透明/渲染截图"
              >
                <Camera className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* 3D 画布主体 */}
          <div className="flex-1 min-h-0 relative">
            <AnimalViewport
              ref={viewportRef}
              modelUrl={selectedAnimal.file}
              isFloatingSpecies={isFloatingSpecies}
              activeClipIndex={activeClipIndex}
              isPlaying={isPlaying}
              playbackSpeed={playbackSpeed}
              loopMode={loopMode}
              showSkeleton={showSkeleton}
              showWireframe={showWireframe}
              showMesh={showMesh}
              showGrid={showGrid}
              inPlace={inPlace}
              autoRotate={autoRotate}
              backdrop={backdrop}
              onModelLoaded={handleModelLoaded}
              onLoadStateChange={handleLoadStateChange}
              onTimeUpdate={handleTimeUpdate}
            />

            {/* 加载指示遮罩 */}
            {isLoading && (
              <div className="absolute inset-0 bg-[#0b0d12]/65 backdrop-blur-xs flex flex-col items-center justify-center gap-3 z-20">
                <div className="w-10 h-10 rounded-full border-2 border-amber-500/30 border-t-amber-400 animate-spin" />
                <span className="text-xs text-amber-200 font-medium tracking-wide">
                  正在载入 {selectedAnimal.nameZh} 骨骼与网格...
                </span>
              </div>
            )}

            {loadError && (
              <div className="absolute inset-0 bg-[#0b0d12]/80 flex items-center justify-center p-6 z-20">
                <div className="bg-rose-950/60 border border-rose-500/40 rounded-xl p-4 text-xs text-rose-200 max-w-sm text-center">
                  {loadError}
                </div>
              </div>
            )}

            {/* 悬浮核心状态机快捷切换胶囊条（一键体验待机/行走/奔跑/攻击/死亡过渡） */}
            {quickStateSlots.length > 0 && (
              <div className="hidden sm:flex absolute bottom-3 left-1/2 -translate-x-1/2 z-10 items-center gap-1.5 px-2.5 py-1.5 rounded-full bg-[#0b0e15]/88 backdrop-blur-md border border-white/12 shadow-2xl whitespace-nowrap max-w-[96%]">
                {quickStateSlots.map((slot) => {
                  const active = activeClipIndex === slot.idx;
                  return (
                    <button
                      key={slot.key}
                      onClick={() => {
                        setActiveClipIndex(slot.idx);
                        setIsPlaying(true);
                      }}
                      className={`px-2.5 py-1 rounded-full text-xs font-medium transition cursor-pointer flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                        active
                          ? 'bg-amber-500 text-zinc-950 font-bold shadow-[0_0_14px_rgba(245,158,11,0.45)]'
                          : 'text-zinc-300 hover:bg-white/10'
                      }`}
                    >
                      <kbd
                        className={`text-[10px] px-1 rounded ${
                          active ? 'bg-black/20 text-zinc-950' : 'bg-white/10 text-zinc-400'
                        }`}
                      >
                        {slot.key}
                      </kbd>
                      <span>{slot.label}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* 底部专业逐帧时间轴与倍速控制坞 */}
          <div className="shrink-0 bg-[#0d1017] border-t border-white/8 px-3 sm:px-4 py-2.5 flex flex-wrap items-center gap-3 z-10">
            <div className="flex items-center gap-1">
              <button
                onClick={() => {
                  setIsPlaying(false);
                  viewportRef.current?.stepFrame(-1);
                }}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/8 transition cursor-pointer"
                title="后退一帧"
              >
                <SkipBack className="w-4 h-4" />
              </button>

              <button
                onClick={() => setIsPlaying((p) => !p)}
                className="w-8 h-8 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 flex items-center justify-center transition shadow-[0_0_12px_rgba(245,158,11,0.35)] cursor-pointer"
                title="播放 / 暂停 (Space)"
              >
                {isPlaying ? <Pause className="w-4 h-4 fill-current" /> : <Play className="w-4 h-4 fill-current ml-0.5" />}
              </button>

              <button
                onClick={() => {
                  setIsPlaying(false);
                  viewportRef.current?.stepFrame(1);
                }}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/8 transition cursor-pointer"
                title="前进一帧"
              >
                <SkipForward className="w-4 h-4" />
              </button>
            </div>

            {/* 当前动作名与关键帧进度条 */}
            <div className="flex-1 min-w-[160px] flex items-center gap-3">
              <div className="hidden xl:block min-w-[120px] max-w-[160px]">
                <div className="text-xs font-semibold text-zinc-200 truncate">
                  {activeClipMeta?.labelZh || '加载中'}
                </div>
                <div className="text-[10px] text-zinc-500 truncate">{activeClipMeta?.cleanEn}</div>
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
                className="timeline-slider flex-1"
              />

              <div className="text-[11px] font-mono text-zinc-400 tabular-nums shrink-0">
                <span className="text-amber-300 font-semibold">{String(currentFrame).padStart(2, '0')}</span>
                /{String(totalFrames).padStart(2, '0')}F
                <span className="hidden sm:inline text-zinc-500 ml-1.5">
                  ({currentTime.toFixed(2)}s)
                </span>
              </div>
            </div>

            {/* 循环与倍速切换 */}
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => setLoopMode((m) => (m === 'loop' ? 'once' : 'loop'))}
                className={`px-2 py-1 rounded-md text-[11px] font-medium flex items-center gap-1 transition cursor-pointer ${
                  loopMode === 'loop'
                    ? 'bg-white/10 text-amber-300 border border-amber-500/30'
                    : 'bg-white/5 text-zinc-400 border border-white/8'
                }`}
                title="切换循环播放 / 单次播放"
              >
                <Repeat className="w-3 h-3" />
                <span>{loopMode === 'loop' ? '循环' : '单次'}</span>
              </button>

              <div className="hidden sm:flex items-center bg-[#161b26] rounded-lg p-0.5 border border-white/8">
                {SPEED_OPTIONS.map((spd) => (
                  <button
                    key={spd}
                    onClick={() => setPlaybackSpeed(spd)}
                    className={`px-1.5 py-0.5 rounded text-[11px] font-mono transition cursor-pointer ${
                      playbackSpeed === spd
                        ? 'bg-amber-500 text-zinc-950 font-bold'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {spd}x
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* 移动端底栏切换页签（仅在 < lg 屏幕显示） */}
          <div className="flex lg:hidden shrink-0 border-t border-white/10 bg-[#0b0e15]">
            <button
              onClick={() => setMobileTab('animals')}
              className={`flex-1 py-2 text-xs font-semibold text-center cursor-pointer border-b-2 transition ${
                mobileTab === 'animals'
                  ? 'border-amber-400 text-amber-300 bg-amber-500/8'
                  : 'border-transparent text-zinc-400'
              }`}
            >
              动物物种库 ({allAnimals.length})
            </button>
            <button
              onClick={() => setMobileTab('actions')}
              className={`flex-1 py-2 text-xs font-semibold text-center cursor-pointer border-b-2 transition ${
                mobileTab === 'actions'
                  ? 'border-amber-400 text-amber-300 bg-amber-500/8'
                  : 'border-transparent text-zinc-400'
              }`}
            >
              动作切换与 FBX 下载 ({rawClips.length})
            </button>
          </div>
        </main>

        {/* ================= 右栏：游戏状态机分组列表 & 二进制 FBX 导出中心 ================= */}
        <aside
          className={`${
            mobileTab === 'actions' ? 'flex' : 'hidden'
          } lg:flex flex-col w-full lg:w-[336px] xl:w-[360px] shrink-0 border-l border-white/8 bg-[#0e1118] min-h-0 order-3 h-[46%] lg:h-full`}
        >
          {/* 状态机分类过滤头 */}
          <div className="p-3 border-b border-white/8 space-y-2 shrink-0">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <Layers className="w-4 h-4 text-amber-400" />
                <span className="text-xs font-bold text-white">状态机动作列表</span>
              </div>
              <span className="text-[11px] text-zinc-400">共 {categorizedClips.length} 个骨骼动作</span>
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={actionSearch}
                onChange={(e) => setActionSearch(e.target.value)}
                placeholder="筛选动作：待机 / 奔跑 / 攻击 / Death..."
                className="w-full bg-[#161b26] border border-white/10 focus:border-amber-500/60 rounded-lg pl-8 pr-7 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500 outline-none transition"
              />
              {actionSearch && (
                <button
                  onClick={() => setActionSearch('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-white cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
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
              ).map((tab) => (
                <button
                  key={tab.id}
                  onClick={() => setActionGroupFilter(tab.id)}
                  className={`px-2 py-1 rounded text-[11px] font-medium transition cursor-pointer ${
                    actionGroupFilter === tab.id
                      ? 'bg-amber-500 text-zinc-950 font-semibold'
                      : 'bg-[#161b26] text-zinc-400 hover:text-zinc-200 border border-white/6'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {/* 动作分组滚动列表 */}
          <div className="flex-1 overflow-y-auto custom-scrollbar p-2.5 space-y-3">
            {groupedClips.length === 0 ? (
              <div className="py-10 text-center text-xs text-zinc-500">暂无符合筛选条件的动作片段</div>
            ) : (
              groupedClips.map(({ group, meta, items }) => (
                <div key={group} className="space-y-1.5">
                  <div className="flex items-center justify-between px-1">
                    <div className="flex items-center gap-1.5">
                      <span className={`w-2 h-2 rounded-full ${meta.dotClass}`} />
                      <span className="text-[11px] font-semibold text-zinc-300">{meta.labelZh}</span>
                      <span className="text-[10px] text-zinc-500">{meta.labelEn}</span>
                    </div>
                    <span className="text-[10px] text-zinc-500">{items.length}</span>
                  </div>

                  <div className="space-y-1">
                    {items.map((clip) => {
                      const isActive = clip.index === activeClipIndex;
                      return (
                        <div
                          key={clip.index}
                          onClick={() => {
                            setActiveClipIndex(clip.index);
                            setIsPlaying(true);
                          }}
                          className={`group flex items-center justify-between gap-2 px-3 py-2 rounded-lg border transition cursor-pointer ${
                            isActive
                              ? 'bg-amber-500/15 border-amber-400/80 text-amber-200 shadow-[0_0_14px_rgba(245,158,11,0.14)]'
                              : 'bg-[#141824] hover:bg-[#1a2030] border-white/6 text-zinc-200'
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              {isActive && (
                                <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse shrink-0" />
                              )}
                              <span className="text-xs font-semibold truncate">{clip.labelZh}</span>
                            </div>
                            <div className="flex items-center gap-2 text-[11px] text-zinc-400 mt-0.5">
                              <span className="truncate">{clip.cleanEn}</span>
                              <span className="text-zinc-600">·</span>
                              <span className="font-mono text-[10px] text-zinc-400 shrink-0">
                                {clip.duration.toFixed(2)}s / {clip.frameCount}F
                              </span>
                            </div>
                          </div>

                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDownloadSingleFBX(clip.index);
                            }}
                            title={`单独下载 ${clip.cleanEn}.fbx`}
                            className="p-1.5 rounded-md bg-white/5 hover:bg-amber-500 hover:text-zinc-950 text-zinc-300 border border-white/10 transition shrink-0 cursor-pointer"
                          >
                            <Download className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))
            )}
          </div>

          {/* 底部常驻：FBX 骨骼动画导出配置坞 */}
          <div className="shrink-0 p-3 border-t border-white/10 bg-[#121621] space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-white flex items-center gap-1.5">
                <Download className="w-3.5 h-3.5 text-amber-400" />
                导出 FBX 骨骼动画配置
              </span>
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                FBX 7.4 Binary
              </span>
            </div>

            {/* 导出参数双栏选择 */}
            <div className="grid grid-cols-2 gap-1.5 text-[11px]">
              <button
                onClick={() => setExportWithSkin(true)}
                className={`py-1.5 px-2 rounded-lg border text-center font-medium transition cursor-pointer ${
                  exportWithSkin
                    ? 'bg-amber-500/15 border-amber-400/70 text-amber-200'
                    : 'bg-[#171c29] border-white/8 text-zinc-400 hover:text-zinc-200'
                }`}
              >
                带蒙皮 (With Skin)
              </button>
              <button
                onClick={() => setExportWithSkin(false)}
                className={`py-1.5 px-2 rounded-lg border text-center font-medium transition cursor-pointer ${
                  !exportWithSkin
                    ? 'bg-amber-500/15 border-amber-400/70 text-amber-200'
                    : 'bg-[#171c29] border-white/8 text-zinc-400 hover:text-zinc-200'
                }`}
              >
                纯骨骼 (No Skin)
              </button>
            </div>

            <div className="flex items-center justify-between gap-2 text-[11px]">
              <label className="flex items-center gap-1.5 text-zinc-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={inPlace}
                  onChange={(e) => setInPlace(e.target.checked)}
                  className="accent-amber-500 rounded cursor-pointer"
                />
                <span>锁定原地 (In-Place)</span>
              </label>

              <div className="flex items-center gap-1 bg-[#171c29] p-0.5 rounded-md border border-white/8">
                {([30, 60] as const).map((fpsVal) => (
                  <button
                    key={fpsVal}
                    onClick={() => setExportFps(fpsVal)}
                    className={`px-2 py-0.5 rounded text-[10px] font-mono cursor-pointer transition ${
                      exportFps === fpsVal
                        ? 'bg-amber-500 text-zinc-950 font-bold'
                        : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    {fpsVal}FPS
                  </button>
                ))}
              </div>
            </div>

            {/* 主下载按钮：下载当前动作 .fbx */}
            <button
              onClick={() => handleDownloadSingleFBX()}
              disabled={isLoading || rawClips.length === 0}
              className="w-full py-2.5 px-3 rounded-xl bg-gradient-to-r from-amber-500 to-amber-400 hover:from-amber-400 hover:to-amber-300 disabled:opacity-50 text-zinc-950 font-bold text-xs flex items-center justify-center gap-2 shadow-[0_4px_20px_rgba(245,158,11,0.35)] transition cursor-pointer"
            >
              <Download className="w-4 h-4 stroke-[2.5]" />
              <span className="truncate">
                下载当前动作 .FBX（{activeClipMeta?.labelZh || '当前片段'}）
              </span>
            </button>

            {/* 副下载按钮组：整套打包 .zip + 原始 .glb */}
            <div className="grid grid-cols-3 gap-1.5">
              <button
                onClick={handleDownloadFullPack}
                disabled={isLoading || !!zipProgress}
                className="col-span-2 py-2 px-2.5 rounded-lg bg-[#192030] hover:bg-[#222b40] border border-white/12 text-zinc-100 text-[11px] font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer"
              >
                <FolderArchive className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                <span className="truncate">
                  {zipProgress
                    ? `正在烘焙 ${zipProgress.current}/${zipProgress.total}...`
                    : `打包全部 ${rawClips.length} 套 FBX (.zip)`}
                </span>
              </button>

              <a
                href={selectedAnimal.file}
                download={`LZM3D_${selectedAnimal.nameEn.replace(/\s+/g, '_')}.glb`}
                className="py-2 px-2 rounded-lg bg-[#192030] hover:bg-[#222b40] border border-white/12 text-zinc-300 hover:text-white text-[11px] font-medium flex items-center justify-center gap-1 transition"
                title="下载原始轻量化 GLB 模型包"
              >
                <span>原始 GLB</span>
              </a>
            </div>
          </div>
        </aside>
      </div>

      {/* 底部轻提示 Toast */}
      {toastMsg && (
        <div className="fixed bottom-16 left-1/2 -translate-x-1/2 z-50 bg-[#131824]/95 border border-amber-400/50 text-amber-200 px-4 py-2.5 rounded-xl shadow-2xl text-xs font-medium flex items-center gap-2 backdrop-blur-md">
          <Check className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{toastMsg}</span>
        </div>
      )}

      {/* 弹窗 1：骨骼关节层级树检视器 */}
      {showBoneModal && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setShowBoneModal(false)}
        >
          <div
            className="bg-[#121622] border border-white/15 rounded-2xl max-w-lg w-full max-h-[80vh] flex flex-col shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Bone className="w-4 h-4 text-amber-400" />
                <h2 className="text-sm font-bold text-white">
                  {selectedAnimal.nameZh} — 骨骼关节清单 ({modelStats.bones} Bones)
                </h2>
              </div>
              <button
                onClick={() => setShowBoneModal(false)}
                className="text-zinc-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 overflow-y-auto custom-scrollbar grid grid-cols-2 gap-1.5 text-xs font-mono">
              {modelStats.boneNames.map((bName, i) => (
                <div
                  key={`${bName}_${i}`}
                  className="px-2.5 py-1.5 rounded bg-[#181e2e] border border-white/6 text-zinc-300 truncate"
                >
                  <span className="text-amber-400/80 mr-1.5">{String(i + 1).padStart(2, '0')}.</span>
                  {bName}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 弹窗 2：游戏引擎导入与资产扩展说明 */}
      {showGuideModal && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setShowGuideModal(false)}
        >
          <div
            className="bg-[#121622] border border-white/15 rounded-2xl max-w-xl w-full max-h-[84vh] flex flex-col shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-white/10 flex items-center justify-between">
              <h2 className="text-sm font-bold text-white flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-amber-400" />
                LZM3D 引擎导入说明与新动物扩展指南
              </h2>
              <button
                onClick={() => setShowGuideModal(false)}
                className="text-zinc-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto custom-scrollbar space-y-4 text-xs text-zinc-300 leading-relaxed">
              <div>
                <h3 className="font-bold text-amber-300 mb-1">1. Unity / Unreal Engine 5 / Blender 导入方式</h3>
                <ul className="list-disc pl-4 space-y-1 text-zinc-300">
                  <li>
                    <strong>Unity</strong>：将下载的 <code>.fbx</code> 拖入工程后，在 Inspector 的 <code>Rig</code> 页签选择{' '}
                    <code>Animation Type: Generic</code>（四足、鸟类与水生动物骨骼请使用 Generic 而非人形 Humanoid）。
                  </li>
                  <li>
                    <strong>Unreal Engine 5</strong>：首次导入勾选 <code>Skeletal Mesh</code> 与{' '}
                    <code>Import Animations</code>；后续追加单动作 <code>Without Skin</code> 的 FBX 时直接复用该 Skeleton 即可。
                  </li>
                  <li>
                    <strong>Blender</strong>：通过 <code>File → Import → FBX (.fbx)</code> 直接导入，支持完整骨骼层级、权重蒙皮与关键帧曲线编辑。
                  </li>
                </ul>
              </div>

              <div>
                <h3 className="font-bold text-amber-300 mb-1">2. 快捷键一览</h3>
                <div className="grid grid-cols-2 gap-2 text-[11px]">
                  <div className="bg-[#181e2e] p-2 rounded border border-white/6">
                    <kbd className="px-1.5 py-0.5 bg-white/10 rounded mr-1.5">Space</kbd> 播放 / 暂停动作
                  </div>
                  <div className="bg-[#181e2e] p-2 rounded border border-white/6">
                    <kbd className="px-1.5 py-0.5 bg-white/10 rounded mr-1.5">1 ~ 5</kbd> 秒切待机/走/跑/攻/死
                  </div>
                  <div className="bg-[#181e2e] p-2 rounded border border-white/6">
                    <kbd className="px-1.5 py-0.5 bg-white/10 rounded mr-1.5">S</kbd> 切换骨骼 X-Ray 透视
                  </div>
                  <div className="bg-[#181e2e] p-2 rounded border border-white/6">
                    <kbd className="px-1.5 py-0.5 bg-white/10 rounded mr-1.5">W / I</kbd> 切换线框 / 原地锁定
                  </div>
                </div>
              </div>

              <div>
                <h3 className="font-bold text-amber-300 mb-1">3. 如何在你的 GitHub 仓库中添加更多新动物？</h3>
                <p className="text-zinc-400">
                  只需将新的动物 <code>.glb</code> 模型放入仓库 <code>public/models/</code> 目录，并在{' '}
                  <code>src/data/animals.ts</code> 的 <code>ANIMAL_CATALOG</code> 中新增一条记录，推送到 GitHub 后即会自动构建上线并支持在线导出二进制{' '}
                  <code>.fbx</code>！如果单个超清动物资产包超过 100MB，也可上传至同仓库的 GitHub Releases 并配置{' '}
                  <code>staticFbxPackUrl</code> 直链。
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
