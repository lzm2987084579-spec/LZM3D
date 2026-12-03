export type SpeciesCategory =
  | 'all'
  | 'predator'
  | 'herbivore'
  | 'prehistoric'
  | 'avian_arthropod'
  | 'marine';

export type ActionStateGroup = 'idle' | 'locomotion' | 'combat' | 'reaction' | 'special';

export interface AnimalEntry {
  id: string;
  nameZh: string;
  nameEn: string;
  category: Exclude<SpeciesCategory, 'all'>;
  rigType: string;
  file: string;
  accent: string;
  badge?: string;
  tags: string[];
  description: string;
  /** 若提供外部同仓库 GitHub Releases 直链，可覆盖动态导出的静态预打包 FBX 地址 */
  staticFbxPackUrl?: string;
}

export interface CategorizedClip {
  index: number;
  rawName: string;
  cleanEn: string;
  labelZh: string;
  group: ActionStateGroup;
  duration: number;
  frameCount: number;
}

export const SPECIES_CATEGORIES: Array<{
  id: SpeciesCategory;
  labelZh: string;
  labelEn: string;
}> = [
  { id: 'all', labelZh: '全部物种', labelEn: 'All' },
  { id: 'predator', labelZh: '掠食猛兽', labelEn: 'Predators' },
  { id: 'herbivore', labelZh: '食草蹄类', labelEn: 'Herbivores' },
  { id: 'prehistoric', labelZh: '远古爬行', labelEn: 'Reptiles & Dino' },
  { id: 'avian_arthropod', labelZh: '飞禽节肢', labelEn: 'Avian & Bugs' },
  { id: 'marine', labelZh: '海洋水生', labelEn: 'Marine' },
];

export const ACTION_GROUP_META: Record<
  ActionStateGroup,
  { labelZh: string; labelEn: string; colorClass: string; dotClass: string }
> = {
  idle: {
    labelZh: '待机状态',
    labelEn: 'Idle',
    colorClass: 'text-emerald-400 border-emerald-500/30 bg-emerald-500/10',
    dotClass: 'bg-emerald-400',
  },
  locomotion: {
    labelZh: '移动步态',
    labelEn: 'Walk & Run',
    colorClass: 'text-sky-400 border-sky-500/30 bg-sky-500/10',
    dotClass: 'bg-sky-400',
  },
  combat: {
    labelZh: '攻击战斗',
    labelEn: 'Attack',
    colorClass: 'text-amber-400 border-amber-500/30 bg-amber-500/10',
    dotClass: 'bg-amber-400',
  },
  reaction: {
    labelZh: '受击死亡',
    labelEn: 'Hit & Death',
    colorClass: 'text-rose-400 border-rose-500/30 bg-rose-500/10',
    dotClass: 'bg-rose-400',
  },
  special: {
    labelZh: '生态交互',
    labelEn: 'Special',
    colorClass: 'text-violet-400 border-violet-500/30 bg-violet-500/10',
    dotClass: 'bg-violet-400',
  },
};

export const ANIMAL_CATALOG: AnimalEntry[] = [
  // === 掠食猛兽与犬科 ===
  {
    id: 'wolf',
    nameZh: '荒原灰狼',
    nameEn: 'Gray Wolf',
    category: 'predator',
    rigType: 'Quadruped Canid (51 Bones)',
    file: './models/Wolf.glb',
    accent: '#94a3b8',
    badge: 'HOT',
    tags: ['狼', '四足', '掠食者', '犬科', 'wolf', 'canine'],
    description: '标准四足掠食动物骨骼，完整包含待机警觉、行走、疾驰飞扑、撕咬攻击、左右受击与倒地死亡 12 套状态机动作。',
  },
  {
    id: 'fox',
    nameZh: '林间赤狐',
    nameEn: 'Red Fox',
    category: 'predator',
    rigType: 'Quadruped Canid (51 Bones)',
    file: './models/Fox.glb',
    accent: '#f97316',
    badge: '精选',
    tags: ['狐狸', '赤狐', '四足', 'fox', 'agile'],
    description: '敏捷型中小型四足兽骨骼，配备蓬松尾部关节链，适合RPG宠物、野生生态与潜行扑击动作开发。',
  },
  {
    id: 'husky',
    nameZh: '西伯利亚雪橇犬',
    nameEn: 'Siberian Husky',
    category: 'predator',
    rigType: 'Quadruped Canid (49 Bones)',
    file: './models/Husky.glb',
    accent: '#38bdf8',
    tags: ['哈士奇', '狗', '狼犬', '宠物', 'husky', 'dog'],
    description: '高通用性大型犬科绑定，可与狼、猎犬等角色共享状态机逻辑，涵盖进食、跳跃、奔跑与扑咬。',
  },
  {
    id: 'shiba',
    nameZh: '敏捷柴犬',
    nameEn: 'Shiba Inu',
    category: 'predator',
    rigType: 'Quadruped Canid (46 Bones)',
    file: './models/ShibaInu.glb',
    accent: '#fbbf24',
    tags: ['柴犬', '狗', '宠物', '伴侣动物', 'shiba', 'dog'],
    description: '紧凑型犬科骨骼构型，卷尾关节独立受控，包含丰富的低头嗅探、跳跃落地与攻击受击反馈。',
  },
  {
    id: 'rat',
    nameZh: '暗影巨鼠',
    nameEn: 'Giant Rat',
    category: 'predator',
    rigType: 'Rodent Quadruped (31 Bones)',
    file: './models/Rat.glb',
    accent: '#a8a29e',
    tags: ['老鼠', '巨鼠', '啮齿类', '怪物', 'rat', 'rodent'],
    description: '地牢与奇幻游戏常用啮齿类长尾骨骼，包含待机、爬行、疾跑、跃起撕咬与死亡全流程动作。',
  },

  // === 食草与有蹄兽类 ===
  {
    id: 'stag',
    nameZh: '皇冠雄鹿',
    nameEn: 'Royal Stag',
    category: 'herbivore',
    rigType: 'Quadruped Cervid (38 Bones)',
    file: './models/Stag.glb',
    accent: '#d97706',
    badge: '旗舰',
    tags: ['雄鹿', '麋鹿', '食草', 'stag', 'elk', 'deer'],
    description: '大型鹿角有蹄类标准骨骼，具备顶角冲撞（Headbutt）、后蹄踢击（Kick）、受惊疾驰与低头吃草 13 套动作。',
  },
  {
    id: 'deer',
    nameZh: '森林梅花鹿',
    nameEn: 'Forest Deer',
    category: 'herbivore',
    rigType: 'Quadruped Cervid (46 Bones)',
    file: './models/Deer.glb',
    accent: '#f59e0b',
    tags: ['鹿', '梅花鹿', '母鹿', 'deer', 'fawn'],
    description: '轻盈型食草偶蹄类绑定，步态轻快自然，涵盖多段待机呼吸、觅食、跨越跳与双向受击。',
  },
  {
    id: 'horse',
    nameZh: '栗色战马',
    nameEn: 'Chestnut Horse',
    category: 'herbivore',
    rigType: 'Quadruped Equine (50 Bones)',
    file: './models/Horse.glb',
    accent: '#b45309',
    badge: 'HOT',
    tags: ['马', '战马', '坐骑', 'horse', 'mount', 'equine'],
    description: '50 骨骼高精度骑乘马匹绑定，含鬃毛与马尾骨骼链，覆盖慢走、疾驰（Gallop）、跨栏跳与后撩蹄攻击。',
  },
  {
    id: 'horse_white',
    nameZh: '纯白骏马',
    nameEn: 'White Stallion',
    category: 'herbivore',
    rigType: 'Quadruped Equine (50 Bones)',
    file: './models/Horse_White.glb',
    accent: '#e2e8f0',
    tags: ['白马', '独角兽基底', '坐骑', 'white horse', 'stallion'],
    description: '与战马同构型的皇家白马资产，适合奇幻坐骑、开放世界交通载具及骨骼重定向基准模型。',
  },
  {
    id: 'bull',
    nameZh: '狂暴公牛',
    nameEn: 'Charging Bull',
    category: 'herbivore',
    rigType: 'Heavy Bovine (42 Bones)',
    file: './models/Bull.glb',
    accent: '#ef4444',
    tags: ['公牛', '野牛', '重型四足', 'bull', 'bison', 'ox'],
    description: '重装有角四足兽骨骼，强化肩颈冲撞力量感，包含猛烈牛角顶撞、后蹬踢与奔袭动作。',
  },
  {
    id: 'cow',
    nameZh: '牧场奶牛',
    nameEn: 'Dairy Cow',
    category: 'herbivore',
    rigType: 'Heavy Bovine (42 Bones)',
    file: './models/Cow.glb',
    accent: '#cbd5e1',
    tags: ['奶牛', '牧场', '农场模拟', 'cow', 'cattle'],
    description: '模拟经营与沙盒生态必备家畜模型，包含悠闲吃草、慢步、奔跑与受惊交互动作。',
  },
  {
    id: 'alpaca',
    nameZh: '安第斯羊驼',
    nameEn: 'Andean Alpaca',
    category: 'herbivore',
    rigType: 'Long-Neck Quadruped (46 Bones)',
    file: './models/Alpaca.glb',
    accent: '#fde68a',
    tags: ['羊驼', '骆驼科', '长颈四足', 'alpaca', 'llama'],
    description: '长颈四足食草构型（多段颈椎骨骼），适合骆驼、羊驼等颈部摆动明显动物的动画参考与直接使用。',
  },
  {
    id: 'donkey',
    nameZh: '山地野驴',
    nameEn: 'Mountain Donkey',
    category: 'herbivore',
    rigType: 'Quadruped Equine (50 Bones)',
    file: './models/Donkey.glb',
    accent: '#78716c',
    tags: ['驴', '驮兽', '马科', 'donkey', 'mule'],
    description: '配备独立长耳摆动骨骼的马科模型，具备完整的负重行走、疾跑、踢击与休息动作。',
  },

  // === 远古恐龙与爬行两栖 ===
  {
    id: 'trex',
    nameZh: '霸王龙',
    nameEn: 'Tyrannosaurus Rex',
    category: 'prehistoric',
    rigType: 'Biped Theropod (29 Bones)',
    file: './models/Trex.glb',
    accent: '#dc2626',
    badge: 'BOSS',
    tags: ['霸王龙', '恐龙', '双足巨兽', 'trex', 'dinosaur'],
    description: '重型双足掠食恐龙骨骼（含上下颚咬合关节与多段平衡尾椎），覆盖待机咆哮、重步、追击奔跑与撕咬。',
  },
  {
    id: 'velociraptor',
    nameZh: '迅猛龙',
    nameEn: 'Velociraptor',
    category: 'prehistoric',
    rigType: 'Agile Theropod (29 Bones)',
    file: './models/Velociraptor.glb',
    accent: '#ea580c',
    tags: ['迅猛龙', '恐龙', '敏捷双足', 'raptor', 'dinosaur'],
    description: '高速敏捷型双足猎手骨骼，低重心前倾姿态，具备流畅的高速奔袭、跳跃扑杀与利爪攻击动画。',
  },
  {
    id: 'triceratops',
    nameZh: '三角龙',
    nameEn: 'Triceratops',
    category: 'prehistoric',
    rigType: 'Heavy Ceratopsian (29 Bones)',
    file: './models/Triceratops.glb',
    accent: '#65a30d',
    tags: ['三角龙', '恐龙', '重甲四足', 'triceratops', 'dinosaur'],
    description: '重甲头盾四足恐龙构型，可复用于犀牛、河马等重型短肢巨兽，含冲锋与角顶攻击。',
  },
  {
    id: 'stegosaurus',
    nameZh: '骨板剑龙',
    nameEn: 'Stegosaurus',
    category: 'prehistoric',
    rigType: 'Armored Quadruped (29 Bones)',
    file: './models/Stegosaurus.glb',
    accent: '#16a34a',
    tags: ['剑龙', '恐龙', '尾锤', 'stegosaurus', 'dinosaur'],
    description: '背板尾刺四足巨兽骨骼，拥有厚重的步伐节奏与摆尾攻击表现。',
  },
  {
    id: 'apatosaurus',
    nameZh: '巨型雷龙',
    nameEn: 'Apatosaurus',
    category: 'prehistoric',
    rigType: 'Sauropod Giant (29 Bones)',
    file: './models/Apatosaurus.glb',
    accent: '#0d9488',
    tags: ['雷龙', '腕龙', '长颈巨兽', 'apatosaurus', 'brachiosaurus'],
    description: '超长颈与长尾蜥脚类巨兽骨骼，展示多节颈椎与尾椎的惯性延迟摆动。',
  },
  {
    id: 'snake',
    nameZh: '剧毒眼镜蛇',
    nameEn: 'King Cobra Snake',
    category: 'prehistoric',
    rigType: 'Serpentine Spine (15 Bones)',
    file: './models/Snake.glb',
    accent: '#84cc16',
    tags: ['蛇', '眼镜蛇', '无足爬行', 'snake', 'cobra', 'reptile'],
    description: '典型无肢多节脊椎蜿蜒骨骼（S 型正弦波推进），包含盘踞待机、蜿蜒游走、弹射扑咬等核心动作。',
  },
  {
    id: 'frog',
    nameZh: '森林树蛙',
    nameEn: 'Forest Frog',
    category: 'prehistoric',
    rigType: 'Amphibian Hopper (28 Bones)',
    file: './models/Frog.glb',
    accent: '#22c55e',
    tags: ['青蛙', '两栖类', '跳跃', 'frog', 'toad', 'amphibian'],
    description: '强力后肢折叠蓄力骨骼构型，具备鼓腮呼吸待机、高抛物线跳跃、吐舌攻击与倒地动作。',
  },

  // === 飞禽与昆虫节肢 ===
  {
    id: 'flamingo',
    nameZh: '红羽火烈鸟',
    nameEn: 'Greater Flamingo',
    category: 'avian_arthropod',
    rigType: 'Avian Wing Rig (6 Bones + Morph)',
    file: './models/Flamingo.glb',
    accent: '#f43f5e',
    badge: '飞禽',
    tags: ['火烈鸟', '鸟', '飞禽', '飞行', 'flamingo', 'bird'],
    description: '长翼展涉禽飞行模型，内置完整翼骨绑定与五态飞行动作（悬停、巡弋滑翔、振翅冲刺、俯冲啄击、受击坠落）。',
  },
  {
    id: 'parrot',
    nameZh: '绯红金刚鹦鹉',
    nameEn: 'Scarlet Macaw',
    category: 'avian_arthropod',
    rigType: 'Avian Wing Rig (6 Bones + Morph)',
    file: './models/Parrot.glb',
    accent: '#ec4899',
    tags: ['鹦鹉', '鸟', '热带飞禽', '宠物鸟', 'parrot', 'macaw', 'bird'],
    description: '色彩鲜明的林间飞禽模型，高频振翅节奏，支持全套飞行状态机切换与二进制 FBX 骨骼导出。',
  },
  {
    id: 'stork',
    nameZh: '苍穹白鹳',
    nameEn: 'White Stork',
    category: 'avian_arthropod',
    rigType: 'Avian Wing Rig (6 Bones + Morph)',
    file: './models/Stork.glb',
    accent: '#e2e8f0',
    tags: ['白鹳', '仙鹤', '大型飞鸟', 'stork', 'crane', 'bird'],
    description: '宽翼展大型候鸟构型，振翅幅度舒展有力，适合开放世界天空生态群落与飞行坐骑原型。',
  },
  {
    id: 'spider',
    nameZh: '深渊狼蛛',
    nameEn: 'Tarantula Spider',
    category: 'avian_arthropod',
    rigType: 'Octopod Arachnid (39 Bones)',
    file: './models/Spider.glb',
    accent: '#a855f7',
    badge: '8足骨骼',
    tags: ['蜘蛛', '狼蛛', '节肢动物', '多足', 'spider', 'arachnid'],
    description: '39 骨骼完整八足协调步态绑定，包含螯肢攻击、八足交替爬行、跳扑与蜷缩死亡动画。',
  },
  {
    id: 'wasp',
    nameZh: '巨型虎头蜂',
    nameEn: 'Giant Hornet Wasp',
    category: 'avian_arthropod',
    rigType: 'Flying Insect (29 Bones)',
    file: './models/Wasp.glb',
    accent: '#eab308',
    tags: ['胡蜂', '蜜蜂', '昆虫', '飞行怪物', 'wasp', 'hornet', 'insect'],
    description: '带高频半透明翅骨、六足与尾针腹部的飞行昆虫绑定，含空中悬停飞行、尾针刺击与坠亡动画。',
  },

  // === 海洋与水生动物 ===
  {
    id: 'shark',
    nameZh: '深海大白鲨',
    nameEn: 'Great White Shark',
    category: 'marine',
    rigType: 'Aquatic Spine Rig (8 Bones)',
    file: './models/Shark.glb',
    accent: '#0ea5e9',
    badge: '海洋掠食',
    tags: ['鲨鱼', '大白鲨', '鱼类', '海洋', 'shark', 'fish'],
    description: '流线型海洋顶级掠食者脊椎骨骼，覆盖悬停待机、巡航摆尾、极速冲刺、突袭撕咬与翻肚沉没全套水下状态机。',
  },
  {
    id: 'whale',
    nameZh: '沧溟蓝鲸',
    nameEn: 'Blue Whale',
    category: 'marine',
    rigType: 'Cetacean Spine Rig (13 Bones)',
    file: './models/Whale.glb',
    accent: '#2563eb',
    tags: ['鲸鱼', '蓝鲸', '海洋巨兽', 'whale', 'ocean'],
    description: '水平尾鳍上下击水推进的鲸类骨骼构型（区别于鱼类左右摆尾），还原真实海洋哺乳动物游动韵律。',
  },
  {
    id: 'dolphin',
    nameZh: '宽吻海豚',
    nameEn: 'Bottlenose Dolphin',
    category: 'marine',
    rigType: 'Cetacean Spine Rig (13 Bones)',
    file: './models/Dolphin.glb',
    accent: '#06b6d4',
    tags: ['海豚', '海洋哺乳类', '水生', 'dolphin'],
    description: '灵巧高速海洋哺乳类骨骼，支持轻盈巡游、破浪冲刺与顶撞交互动作。',
  },
  {
    id: 'manta',
    nameZh: '深海鬼蝠鲼',
    nameEn: 'Giant Manta Ray',
    category: 'marine',
    rigType: 'Winged Aquatic Rig (13 Bones)',
    file: './models/Manta_ray.glb',
    accent: '#6366f1',
    tags: ['魔鬼鱼', '蝠鲼', '海洋', 'manta', 'ray'],
    description: '双翼胸鳍波浪式扇动推进骨骼，呈现优雅的水下飞行姿态与滑翔冲刺动画。',
  },
];

/**
 * 将模型内部杂乱的导出工程前缀（如 AnimalArmature|Idle_HitReact_Left）
 * 自动清洗并归类为标准游戏状态机分组与中英双语友好名称（彻底解决参考站原始命名截断痛点）
 */
const TRANSLATION_RULES: Array<{
  pattern: RegExp;
  zh: string;
  en: string;
  group: ActionStateGroup;
}> = [
  { pattern: /hitreact_left/i, zh: '左侧受击硬直', en: 'Hit React (Left)', group: 'reaction' },
  { pattern: /hitreact_right/i, zh: '右侧受击硬直', en: 'Hit React (Right)', group: 'reaction' },
  { pattern: /hit_fall/i, zh: '受击失衡坠落', en: 'Hit Fall', group: 'reaction' },
  { pattern: /death_sink/i, zh: '力竭翻滚沉没', en: 'Death Roll', group: 'reaction' },
  { pattern: /death/i, zh: '倒地死亡', en: 'Death', group: 'reaction' },
  { pattern: /hit/i, zh: '受击反馈', en: 'Hit Reaction', group: 'reaction' },

  { pattern: /jump_toidle/i, zh: '原地起跳落地', en: 'Jump to Idle', group: 'locomotion' },
  { pattern: /^idle$/i, zh: '标准待机', en: 'Idle', group: 'idle' },
  { pattern: /^idle_2$/i, zh: '警觉环顾待机', en: 'Idle Alert', group: 'idle' },
  { pattern: /idle.*headlow/i, zh: '低头嗅探待机', en: 'Idle Head Low', group: 'idle' },
  { pattern: /idle_hover|hover/i, zh: '悬停呼吸待机', en: 'Idle Hover', group: 'idle' },
  { pattern: /idle/i, zh: '待机姿态', en: 'Idle', group: 'idle' },

  { pattern: /^walk$/i, zh: '标准行走', en: 'Walk', group: 'locomotion' },
  { pattern: /glide_walk/i, zh: '巡弋滑翔', en: 'Cruise Glide', group: 'locomotion' },
  { pattern: /swim_cruise|^swim$/i, zh: '巡航游动', en: 'Cruise Swim', group: 'locomotion' },
  { pattern: /walk/i, zh: '行走移动', en: 'Walk', group: 'locomotion' },
  { pattern: /^gallop$/i, zh: '全速疾驰奔跑', en: 'Gallop Run', group: 'locomotion' },
  { pattern: /gallop_jump/i, zh: '疾驰飞跃', en: 'Gallop Leap', group: 'locomotion' },
  { pattern: /fast_swim|swim_sprint/i, zh: '极速冲刺游动', en: 'Sprint Swim', group: 'locomotion' },
  { pattern: /fly_sprint|flying|fly/i, zh: '振翅高速飞行', en: 'Fast Flight', group: 'locomotion' },
  { pattern: /^run$|_run$/i, zh: '快速奔跑', en: 'Run', group: 'locomotion' },
  { pattern: /jump/i, zh: '蓄力跳跃', en: 'Jump', group: 'locomotion' },

  { pattern: /attack_headbutt/i, zh: '头槌/顶角冲撞', en: 'Headbutt Attack', group: 'combat' },
  { pattern: /attack_kick/i, zh: '后蹄猛踢攻击', en: 'Rear Kick Attack', group: 'combat' },
  { pattern: /dive_attack/i, zh: '俯冲掠袭啄击', en: 'Dive Strike', group: 'combat' },
  { pattern: /attack_lunge/i, zh: '突袭撕咬攻击', en: 'Lunge Bite', group: 'combat' },
  { pattern: /attack/i, zh: '近战撕咬/扑击', en: 'Primary Attack', group: 'combat' },

  { pattern: /eating|eat|grazing/i, zh: '低头进食/觅食', en: 'Eating / Foraging', group: 'special' },
];

export function classifyAnimationClip(rawName: string, index: number, duration: number, fps = 30): CategorizedClip {
  // 剥离 Armature| 或物种前缀，例如 "AnimalArmature|Attack_Headbutt" -> "Attack_Headbutt", "Armature|TRex_Run" -> "Run"
  let stripped = rawName.includes('|') ? rawName.split('|').pop()! : rawName;
  stripped = stripped
    .replace(/^(Apatosaurus|Stegosaurus|TRex|Triceratops|Velociraptor|Frog|Rat|Snake|Spider|Wasp)_/i, '')
    .replace(/_+$/, '')
    .trim();

  for (const rule of TRANSLATION_RULES) {
    if (rule.pattern.test(stripped)) {
      return {
        index,
        rawName,
        cleanEn: rule.en,
        labelZh: rule.zh,
        group: rule.group,
        duration,
        frameCount: Math.max(1, Math.round(duration * fps)),
      };
    }
  }

  const prettyEn = stripped.replace(/_/g, ' ');
  return {
    index,
    rawName,
    cleanEn: prettyEn || `Action ${index + 1}`,
    labelZh: prettyEn || `动作片段 ${index + 1}`,
    group: 'special',
    duration,
    frameCount: Math.max(1, Math.round(duration * fps)),
  };
}
