export type StageBackdropId = 'pure_light' | 'neutral_gray' | 'warm_ivory' | 'obsidian_dark' | 'moon_slate' | 'custom';
export type GroundMode = 'shadow' | 'grid' | 'pedestal';
export type ShadingInspectMode = 'standard' | 'clay' | 'wireframe';

export interface StageBackdropPreset {
  id: Exclude<StageBackdropId, 'custom'>;
  nameZh: string;
  nameEn: string;
  isDark: boolean;
  /** 径向无影墙中心高光色 */
  centerHex: string;
  /** 径向无影墙边缘过渡色 */
  edgeHex: string;
  gridPrimary: number;
  gridSecondary: number;
  pedestalHex: number;
}

export interface LightingPreset {
  id: string;
  nameZh: string;
  tag: string;
  /** 卡片预览渐变 CSS */
  previewGradient: string;
  keyColor: string;
  keyIntensity: number;
  /** 水平方位角（度，0 为正前方偏右） */
  keyAzimuth: number;
  /** 垂直仰角（度） */
  keyElevation: number;
  fillSkyColor: string;
  fillGroundColor: string;
  fillIntensity: number;
  rimColor: string;
  rimIntensity: number;
  exposure: number;
  shadowOpacity: number;
}

export const STAGE_BACKDROPS: StageBackdropPreset[] = [
  {
    id: 'pure_light',
    nameZh: '纯净浅白棚',
    nameEn: 'Pure Cyclorama',
    isDark: false,
    centerHex: '#f5f6f9',
    edgeHex: '#dcdfe7',
    gridPrimary: 0x94a3b8,
    gridSecondary: 0xcbd5e1,
    pedestalHex: 0xe9ecf2,
  },
  {
    id: 'neutral_gray',
    nameZh: '中性标准灰',
    nameEn: 'Neutral Studio',
    isDark: false,
    centerHex: '#e2e5ec',
    edgeHex: '#b8bfcc',
    gridPrimary: 0x64748b,
    gridSecondary: 0x94a3b8,
    pedestalHex: 0xd5dae3,
  },
  {
    id: 'warm_ivory',
    nameZh: '暖调米白棚',
    nameEn: 'Warm Ivory',
    isDark: false,
    centerHex: '#f8f3ec',
    edgeHex: '#e2d7c8',
    gridPrimary: 0xa89984,
    gridSecondary: 0xd6ccc2,
    pedestalHex: 0xede5da,
  },
  {
    id: 'obsidian_dark',
    nameZh: '深邃暗房棚',
    nameEn: 'Dark Room',
    isDark: true,
    centerHex: '#1f2430',
    edgeHex: '#0c0e14',
    gridPrimary: 0x334155,
    gridSecondary: 0x1e293b,
    pedestalHex: 0x181c26,
  },
  {
    id: 'moon_slate',
    nameZh: '冷调月夜棚',
    nameEn: 'Moonlit Slate',
    isDark: true,
    centerHex: '#192538',
    edgeHex: '#090e17',
    gridPrimary: 0x1e40af,
    gridSecondary: 0x172554,
    pedestalHex: 0x131d2e,
  },
];

export const LIGHTING_PRESETS: LightingPreset[] = [
  {
    id: 'soft_studio',
    nameZh: '棚拍柔光',
    tag: '默认推荐',
    previewGradient: 'linear-gradient(135deg, #ffffff 0%, #e2e8f0 55%, #94a3b8 100%)',
    keyColor: '#fffdf8',
    keyIntensity: 1.75,
    keyAzimuth: 38,
    keyElevation: 52,
    fillSkyColor: '#f8fafc',
    fillGroundColor: '#cbd5e1',
    fillIntensity: 0.95,
    rimColor: '#e0f2fe',
    rimIntensity: 0.9,
    exposure: 1.12,
    shadowOpacity: 0.24,
  },
  {
    id: 'neutral_daylight',
    nameZh: '中性标准光',
    tag: '还原固有色',
    previewGradient: 'linear-gradient(135deg, #f8fafc 0%, #cbd5e1 100%)',
    keyColor: '#ffffff',
    keyIntensity: 1.5,
    keyAzimuth: 25,
    keyElevation: 48,
    fillSkyColor: '#ffffff',
    fillGroundColor: '#d4d4d8',
    fillIntensity: 1.15,
    rimColor: '#ffffff',
    rimIntensity: 0.55,
    exposure: 1.08,
    shadowOpacity: 0.18,
  },
  {
    id: 'rembrandt_side',
    nameZh: '伦勃朗侧光',
    tag: '立体雕塑感',
    previewGradient: 'linear-gradient(135deg, #fde68a 0%, #78350f 55%, #1e293b 100%)',
    keyColor: '#ffedd5',
    keyIntensity: 2.35,
    keyAzimuth: 68,
    keyElevation: 42,
    fillSkyColor: '#94a3b8',
    fillGroundColor: '#1e293b',
    fillIntensity: 0.42,
    rimColor: '#cbd5e1',
    rimIntensity: 0.75,
    exposure: 1.1,
    shadowOpacity: 0.42,
  },
  {
    id: 'golden_rim',
    nameZh: '逆光轮廓',
    tag: '金色毛发边',
    previewGradient: 'linear-gradient(135deg, #fbbf24 0%, #b45309 45%, #0f172a 100%)',
    keyColor: '#e2e8f0',
    keyIntensity: 1.05,
    keyAzimuth: -30,
    keyElevation: 38,
    fillSkyColor: '#cbd5e1',
    fillGroundColor: '#334155',
    fillIntensity: 0.65,
    rimColor: '#fbbf24',
    rimIntensity: 2.6,
    exposure: 1.15,
    shadowOpacity: 0.32,
  },
  {
    id: 'teal_orange',
    nameZh: '冷暖棚拍',
    tag: '电影级对比',
    previewGradient: 'linear-gradient(135deg, #fb923c 0%, #f43f5e 45%, #0284c7 100%)',
    keyColor: '#ffedd5',
    keyIntensity: 2.05,
    keyAzimuth: 52,
    keyElevation: 45,
    fillSkyColor: '#bae6fd',
    fillGroundColor: '#0c4a6e',
    fillIntensity: 0.78,
    rimColor: '#38bdf8',
    rimIntensity: 2.1,
    exposure: 1.12,
    shadowOpacity: 0.3,
  },
  {
    id: 'cyber_neon',
    nameZh: '赛博霓虹',
    tag: '双色科幻光',
    previewGradient: 'linear-gradient(135deg, #f43f5e 0%, #9333ea 50%, #06b6d4 100%)',
    keyColor: '#fda4af',
    keyIntensity: 1.95,
    keyAzimuth: 58,
    keyElevation: 36,
    fillSkyColor: '#c084fc',
    fillGroundColor: '#1e1b4b',
    fillIntensity: 0.62,
    rimColor: '#22d3ee',
    rimIntensity: 2.5,
    exposure: 1.16,
    shadowOpacity: 0.36,
  },
  {
    id: 'sunset_glow',
    nameZh: '日落余晖',
    tag: '低角度长影',
    previewGradient: 'linear-gradient(135deg, #fdba74 0%, #ea580c 55%, #4c1d95 100%)',
    keyColor: '#fed7aa',
    keyIntensity: 2.25,
    keyAzimuth: 74,
    keyElevation: 22,
    fillSkyColor: '#ddd6fe',
    fillGroundColor: '#431407',
    fillIntensity: 0.72,
    rimColor: '#fb923c',
    rimIntensity: 1.65,
    exposure: 1.14,
    shadowOpacity: 0.38,
  },
  {
    id: 'cold_moonlight',
    nameZh: '清冷月夜',
    tag: '静谧银蓝光',
    previewGradient: 'linear-gradient(135deg, #bfdbfe 0%, #3b82f6 50%, #0f172a 100%)',
    keyColor: '#dbeafe',
    keyIntensity: 1.75,
    keyAzimuth: -42,
    keyElevation: 58,
    fillSkyColor: '#93c5fd',
    fillGroundColor: '#0f172a',
    fillIntensity: 0.55,
    rimColor: '#60a5fa',
    rimIntensity: 1.85,
    exposure: 1.06,
    shadowOpacity: 0.32,
  },
];
