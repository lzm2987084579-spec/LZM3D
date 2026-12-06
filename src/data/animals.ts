export type SpeciesCategory =
  | 'all'
  | 'mythic'
  | 'predator'
  | 'ungulate'
  | 'prehistoric'
  | 'avian_bug'
  | 'marine';

export type ActionStateGroup = 'idle' | 'locomotion' | 'combat' | 'reaction';

export interface AnimalEntry {
  id: string;
  nameZh: string;
  nameEn: string;
  category: Exclude<SpeciesCategory, 'all'>;
  rigType: string;
  file: string;
  accent: string;
  badge?: string;
  isFloating?: boolean;
  tags: string[];
  description: string;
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
  { id: 'all', labelZh: '万象总览', labelEn: 'All' },
  { id: 'mythic', labelZh: '神话灵兽', labelEn: 'Mythic' },
  { id: 'predator', labelZh: '荒野掠食', labelEn: 'Predators' },
  { id: 'ungulate', labelZh: '山林有蹄', labelEn: 'Ungulates' },
  { id: 'prehistoric', labelZh: '太古爬行', labelEn: 'Prehistoric' },
  { id: 'avian_bug', labelZh: '苍穹节肢', labelEn: 'Avian & Bugs' },
  { id: 'marine', labelZh: '沧溟深海', labelEn: 'Marine' },
];

export const ACTION_GROUP_META: Record<
  ActionStateGroup,
  { labelZh: string; labelEn: string; dotClass: string }
> = {
  idle: {
    labelZh: '待机呼吸系',
    labelEn: 'Idle Loop',
    dotClass: 'bg-emerald-500',
  },
  locomotion: {
    labelZh: '行走与双跑姿系',
    labelEn: 'Walk · Cross & Bound Run',
    dotClass: 'bg-sky-500',
  },
  combat: {
    labelZh: '多段爆发攻击系',
    labelEn: 'Explosive Attacks 1-3',
    dotClass: 'bg-amber-500',
  },
  reaction: {
    labelZh: '受击与失力瘫趴系',
    labelEn: 'Hit & Limp Collapse',
    dotClass: 'bg-rose-500',
  },
};

export const ANIMAL_CATALOG: AnimalEntry[] = [
  // ================= 一、神话传说灵兽 (5) =================
  {
    id: 'loong',
    nameZh: '九霄青龙',
    nameEn: 'Celestial Azure Loong',
    category: 'mythic',
    rigType: 'Rigify Loong · 30 Bones · 2K PBR',
    file: './models/v3/ChineseLoong.glb',
    accent: '#0d9488',
    badge: '东方神兽 · 高清贴图',
    isFloating: false,
    tags: ['中国龙', '青龙', '神龙', '东方龙', '盘龙', '贴图', '神话', 'loong', 'dragon'],
    description: '2K PBR 青玉龙鳞贴图立式盘龙（头部高清细鳞精修），搭载 30 根纯净 Rigify 测地线骨骼与 10 套腾云巡航、双跑姿、双爪裂空、苍龙怒噬及神龙摆尾动作。',
  },
  {
    id: 'wyrm',
    nameZh: '烬翼魔龙',
    nameEn: 'Cinderwing Elder Wyrm',
    category: 'mythic',
    rigType: 'Rigify Wyrm · 34 Bones',
    file: './models/v3/WesternDragon.glb',
    accent: '#dc2626',
    badge: '西方巨龙',
    isFloating: false,
    tags: ['西方龙', '巨龙', '魔龙', '双翼龙', '神话', 'dragon', 'wyrm'],
    description: '西方四足双翼巨龙标准绑定，四爪稳踏地面，双侧三段蝠翼舒展，含交叉狂奔、展翼腾跃跑、双爪扑裂、炼狱龙息与重尾横扫。',
  },
  {
    id: 'phoenix',
    nameZh: '丹穴赤凰',
    nameEn: 'Solaris Crown Phoenix',
    category: 'mythic',
    rigType: 'Rigify Phoenix · 22 Bones',
    file: './models/v3/MythicPhoenix.glb',
    accent: '#ea580c',
    badge: '神话瑞禽',
    isFloating: true,
    tags: ['凤凰', '火凤', '朱雀', '神鸟', '神话', 'phoenix'],
    description: '三羽金冠与五节流火长翎尾悬翔骨架，巡航轻扇双翼、疾飞强振滑翔（双凤爪全程贴腹静收不空跑），含凌空疾啄、俯冲双爪扑抓与折翼坠落。',
  },
  {
    id: 'qilin',
    nameZh: '紫电瑞麟',
    nameEn: 'Thunderhoof Qilin',
    category: 'mythic',
    rigType: 'Rigify Qilin · 30 Bones',
    file: './models/v3/ThunderQilin.glb',
    accent: '#7c3aed',
    badge: '东方瑞兽',
    isFloating: false,
    tags: ['麒麟', '瑞兽', '雷麟', '神话', 'qilin', 'kirin'],
    description: '龙首瑞角、紫金鳞躯与黄金偶蹄四足绑定，含对角踏云跑、同侧奔雷跃跑、扬蹄践踏与瑞角冲顶。',
  },
  {
    id: 'gryphon',
    nameZh: '苍穹狮鹫',
    nameEn: 'Tempest Talongryph',
    category: 'mythic',
    rigType: 'Rigify Gryphon · 35 Bones',
    file: './models/v3/StormGryphon.glb',
    accent: '#d97706',
    isFloating: false,
    tags: ['狮鹫', '翼兽', '西方神话', 'gryphon', 'griffin'],
    description: '金喙鹰首、圣白双翼与雄狮四足融合骨架，支持四肢交叉疾奔、振翼腾跃跑与双鹰爪腾空猛扑。',
  },

  // ================= 二、荒野掠食兽 (5 — 自研原创折面模型 + 实采标准动作) =================
  {
    id: 'ironboar',
    nameZh: '裂牙狂猪',
    nameEn: 'Ironhide Tuskboar',
    category: 'predator',
    rigType: 'Rigify Boar · 32 Bones',
    file: './models/v3/IronBoar.glb',
    accent: '#92400e',
    badge: '原创模型·实采攻',
    isFloating: false,
    tags: ['野猪', '狂猪', '山猪', '獠牙', '四足', 'boar', 'tuskboar', 'pig'],
    description: '全新自研原创硬派折面装甲野猪模型（上翘象牙白双獠牙、黑曜背鬃脊与偶蹄），无损直出商业实采迈步蓄力猛冲挑顶、人立扬双蹄重踏与退步受击硬直。',
  },
  {
    id: 'frostwolf',
    nameZh: '凛霜苍狼',
    nameEn: 'Frostfang Lupine',
    category: 'predator',
    rigType: 'Rigify Canid · 40 Bones',
    file: './models/v3/FrostfangWolf.glb',
    accent: '#64748b',
    badge: '原创折面模型',
    isFloating: false,
    tags: ['狼', '苍狼', '冰原狼', '四足', 'wolf', 'lupine'],
    description: '全新自研原创冰原银灰折面巨狼模型（立体颈鬃领、双色狼耳与八节蓬松狼尾），绑定标准 FBX 原速步态、对角小跑、人立重踏与扑咬。',
  },
  {
    id: 'emberfox',
    nameZh: '赤霞灵狐',
    nameEn: 'Emberbrush Vulpine',
    category: 'predator',
    rigType: 'Rigify Canid · 40 Bones',
    file: './models/v3/EmberFox.glb',
    accent: '#f97316',
    isFloating: false,
    tags: ['狐', '灵狐', '火狐', 'fox', 'vulpine'],
    description: '全新自研原创赤橙白腹折面灵狐模型（黑袜细腿与雪白尾尖蓬松狐尾），绑定标准 FBX 原速步态、对角交叉跑与扑击。',
  },
  {
    id: 'galehound',
    nameZh: '啸风猎犬',
    nameEn: 'Galehound Tracker',
    category: 'predator',
    rigType: 'Rigify Canid · 38 Bones',
    file: './models/v3/GaleHound.glb',
    accent: '#0284c7',
    isFloating: false,
    tags: ['猎犬', '战犬', '雪橇犬', '狗', 'hound', 'dog'],
    description: '全新自研原创深蓝雪白面罩折面猎犬模型（上卷镰刀犬尾），完整搭载标准 FBX 原速行走、双跑姿、三段实战扑咬与失力瘫趴。',
  },
  {
    id: 'nightrat',
    nameZh: '夜影噬鼠',
    nameEn: 'Gloomtooth Skulker',
    category: 'predator',
    rigType: 'Rigify Rodent · 30 Bones',
    file: './models/v3/NightRat.glb',
    accent: '#78716c',
    isFloating: false,
    tags: ['鼠', '噬鼠', '啮齿类', 'rat', 'rodent'],
    description: '配备双圆耳与 6 节细长鼠尾的啮齿兽清洁骨架，消除全部冗余控制器连线。',
  },

  // ================= 三、山林有蹄兽 (5 — 全系自研原创折面模型 + 标准 FBX 动作) =================
  {
    id: 'crownhart',
    nameZh: '金冕皇鹿',
    nameEn: 'Goldencrown Hart',
    category: 'ungulate',
    rigType: 'Rigify Cervid · 33 Bones',
    file: './models/v3/CrownHart.glb',
    accent: '#b45309',
    badge: '原创十叉金角',
    isFloating: false,
    tags: ['鹿', '皇鹿', '麋鹿', 'stag', 'hart', 'deer'],
    description: '全新自研原创十叉黄金鹿角折面皇鹿模型（栗棕背毛与暖白胸腹），搭载标准 FBX 原速步态、人立双蹄重踏、冲角顶击与双后蹄飞踹。',
  },
  {
    id: 'suncharger',
    nameZh: '追风烈驹',
    nameEn: 'Sunstride Charger',
    category: 'ungulate',
    rigType: 'Rigify Equine · 39 Bones',
    file: './models/v3/SunCharger.glb',
    accent: '#9a3412',
    isFloating: false,
    tags: ['马', '烈驹', '骏马', '坐骑', 'horse', 'charger'],
    description: '全新自研原创赤铜战马折面模型（额心白星、立体黑鬃与垂地长尾），搭载标准 FBX 原速快步、跃跑、人立扬前蹄重踏与后蹄猛踹。',
  },
  {
    id: 'irontaurus',
    nameZh: '裂地重犇',
    nameEn: 'Earthbreaker Taurus',
    category: 'ungulate',
    rigType: 'Rigify Bovine · 37 Bones',
    file: './models/v3/IronTaurus.glb',
    accent: '#b91c1c',
    isFloating: false,
    tags: ['牛', '公牛', '巨牛', 'bull', 'taurus'],
    description: '全新自研原创暗红重装巨牛模型（雄浑肩峰、前弯象牙巨角与纯金鼻环），搭载标准 FBX 迈步蓄力狂飙冲顶、扬蹄重踏与双后蹄蹬击。',
  },
  {
    id: 'cloudcamelid',
    nameZh: '云岭绒驼',
    nameEn: 'Cloudpeak Camelid',
    category: 'ungulate',
    rigType: 'Rigify Camelid · 35 Bones',
    file: './models/v3/CloudCamelid.glb',
    accent: '#ca8a04',
    isFloating: false,
    tags: ['羊驼', '绒驼', '骆驼科', 'alpaca', 'camelid'],
    description: '全新自研原创金绒云朵羊驼折面模型（蓬松额顶绒帽与修长绒颈），搭载标准 FBX 原速弹性步态与实战动作。',
  },
  {
    id: 'cragburro',
    nameZh: '岩途驮兽',
    nameEn: 'Cragtrail Burro',
    category: 'ungulate',
    rigType: 'Rigify Equine · 39 Bones',
    file: './models/v3/CragBurro.glb',
    accent: '#57534e',
    isFloating: false,
    tags: ['驴', '驮兽', '山地兽', 'donkey', 'burro'],
    description: '全新自研原创岩灰白腹山地驮兽模型（标志性修长双耳与直立黑鬃），搭载标准 FBX 原速稳健步态与后蹄蹬击。',
  },

  // ================= 四、太古与爬行界 (7 — 全接地零悬空) =================
  {
    id: 'cinderrex',
    nameZh: '烬灭暴君龙',
    nameEn: 'Cinderjaw Rex',
    category: 'prehistoric',
    rigType: 'Rigify Theropod · 27 Bones',
    file: './models/v3/CinderRex.glb',
    accent: '#dc2626',
    badge: '三连爆发攻',
    isFloating: false,
    tags: ['霸王龙', '暴君龙', '恐龙', 'trex', 'dinosaur'],
    description: '双足巨兽简洁 Rigify 骨架（无耳骨、6 节重尾、双足稳踏地面），重做交替狂奔、双足跃跑、碎颅撕咬、千钧甩尾与飞扑震地。',
  },
  {
    id: 'razorraptor',
    nameZh: '疾风镰爪龙',
    nameEn: 'Razorclaw Raptor',
    category: 'prehistoric',
    rigType: 'Rigify Theropod · 27 Bones',
    file: './models/v3/RazorRaptor.glb',
    accent: '#ea580c',
    isFloating: false,
    tags: ['迅猛龙', '镰爪龙', '恐龙', 'raptor', 'dinosaur'],
    description: '高速敏捷型双足猎龙，低重心破风奔袭，具备撕咬、回旋甩尾与双爪飞跃扑杀三套凌厉攻击。',
  },
  {
    id: 'bastiontricorn',
    nameZh: '磐石三戟龙',
    nameEn: 'Bastion Tricorn',
    category: 'prehistoric',
    rigType: 'Rigify QuadDino · 27 Bones',
    file: './models/v3/BastionTricorn.glb',
    accent: '#4d7c0f',
    isFloating: false,
    tags: ['三角龙', '角龙', '恐龙', 'triceratops'],
    description: '彻底清除原模型头顶高悬刺骨与脚底中心乱线，四足严密贴地，含重装冲角、扬足践踏与扫尾。',
  },
  {
    id: 'bladestego',
    nameZh: '剑脊裂尾龙',
    nameEn: 'Bladeplate Stego',
    category: 'prehistoric',
    rigType: 'Rigify QuadDino · 28 Bones',
    file: './models/v3/BladeStego.glb',
    accent: '#15803d',
    isFloating: false,
    tags: ['剑龙', '骨板龙', '恐龙', 'stegosaurus'],
    description: '背生剑板、尾带骨锤的重甲四足恐龙，6 节尾骨展现强劲钉锤横扫威力。',
  },
  {
    id: 'tremorsauropod',
    nameZh: '撼岳长颈龙',
    nameEn: 'Tremorneck Sauropod',
    category: 'prehistoric',
    rigType: 'Rigify Sauropod · 27 Bones',
    file: './models/v3/TremorSauropod.glb',
    accent: '#0f766e',
    isFloating: false,
    tags: ['雷龙', '腕龙', '长颈龙', '恐龙', 'sauropod'],
    description: '超长颈与 6 节长尾巨型蜥脚类恐龙，四柱巨足稳踏地面，支持扬前肢雷霆震地踏击。',
  },
  {
    id: 'jadeserpent',
    nameZh: '碧鳞玄蛇',
    nameEn: 'Jadescale Serpent',
    category: 'prehistoric',
    rigType: 'Rigify Serpent · 15 Bones',
    file: './models/v3/JadeSerpent.glb',
    accent: '#16a34a',
    badge: '3/4贴地重塑',
    isFloating: false,
    tags: ['蛇', '玄蛇', '眼镜王蛇', '爬行', 'snake', 'serpent'],
    description: '全新重塑符合真实蛇类力学的 15 节脊椎：后 3/4 蛇腹严密贴地蜿蜒支撑，前 1/4 颈兜威严昂起，含闪电毒牙扑咬、旋尾抽击与连环噬咬。',
  },
  {
    id: 'mossfrog',
    nameZh: '碧渊鸣蛙',
    nameEn: 'Mossleap Croaker',
    category: 'prehistoric',
    rigType: 'Rigify Amphibian · 24 Bones',
    file: './models/v3/MossFrog.glb',
    accent: '#22c55e',
    isFloating: false,
    tags: ['蛙', '青蛙', '两栖', 'frog', 'amphibian'],
    description: '四肢贴地蹲伏的两栖跳跃骨架，无耳骨无冗余极点，含交叉爬行、弹射跃跑与猛扑重压。',
  },

  // ================= 五、苍穹与节肢界 (5 — 补齐鸟腿与清晰胡蜂) =================
  {
    id: 'rosetidewader',
    nameZh: '绯羽涉水鹤',
    nameEn: 'Rosetide Wader',
    category: 'avian_bug',
    rigType: 'Rigify Avian · 19 Bones',
    file: './models/v3/RosetideWader.glb',
    accent: '#f43f5e',
    badge: '双腿精修',
    isFloating: false,
    tags: ['火烈鸟', '涉水鹤', '水鸟', '飞禽', 'flamingo', 'wader'],
    description: '配备完整三段式可动修长双腿与三段双翼骨骼：平稳呼吸待机（脚爪微动）、稳健直线迈步、疾步与振翅双跑姿、利喙前啄+双爪前抓、原地垂直瘫落。',
  },
  {
    id: 'prismmacaw',
    nameZh: '虹羽灵鹦',
    nameEn: 'Prismplume Macaw',
    category: 'avian_bug',
    rigType: 'Rigify Avian · 19 Bones',
    file: './models/v3/PrismMacaw.glb',
    accent: '#ec4899',
    isFloating: true,
    tags: ['鹦鹉', '灵鹦', '飞鸟', 'parrot', 'macaw'],
    description: '补齐可动双腿利爪并调快灵动节奏（消除慢动作与上下乱晃），具备疾喙前啄、腾跃双爪前抓与双翼拍击三套干脆攻击。',
  },
  {
    id: 'skydriftstork',
    nameZh: '云霄白鹳',
    nameEn: 'Skydrift Stork',
    category: 'avian_bug',
    rigType: 'Rigify Avian · 19 Bones',
    file: './models/v3/SkydriftStork.glb',
    accent: '#64748b',
    isFloating: true,
    tags: ['白鹳', '仙鹤', '候鸟', 'stork', 'crane'],
    description: '宽翼展候鸟洁净骨架（含双腿利爪与三段翼骨），动作稳健协调，原地垂直落羽失力。',
  },
  {
    id: 'abyssspider',
    nameZh: '幽冥八目蛛',
    nameEn: 'Abyssal Arachnid',
    category: 'avian_bug',
    rigType: 'Rigify Arachnid · 35 Bones',
    file: './models/v3/AbyssSpider.glb',
    accent: '#9333ea',
    isFloating: false,
    tags: ['蜘蛛', '八目蛛', '节肢', 'spider', 'arachnid'],
    description: '彻底清除外部悬空极点，步足严密接地，涵盖交叉急行、腾跃冲刺、双前鳌腾空猛扑与蜷缩瘫伏。',
  },
  {
    id: 'gildedhornet',
    nameZh: '金甲破风蜂',
    nameEn: 'Gilded Hornet',
    category: 'avian_bug',
    rigType: 'Rigify Insect · 27 Bones',
    file: './models/v3/GildedHornet.glb',
    accent: '#eab308',
    badge: '比例校准',
    isFloating: true,
    tags: ['虎头蜂', '胡蜂', '蜜蜂', '昆虫', 'hornet', 'wasp'],
    description: '修复 100x 缩放隐身问题，黑金甲壳、碧蓝双翅、六足与四节尾针清晰居中呈现，含闪电尾针突刺、双足扑抓与震翼冲击。',
  },

  // ================= 六、沧溟深海界 (4 — 修复折头 + 三连海战攻击) =================
  {
    id: 'riptideshark',
    nameZh: '碎浪狂鲨',
    nameEn: 'Riptide Carcharodon',
    category: 'marine',
    rigType: 'Rigify Aquatic · 11 Bones',
    file: './models/v3/RiptideShark.glb',
    accent: '#0284c7',
    badge: '尾拍+旋撞',
    isFloating: true,
    tags: ['鲨鱼', '狂鲨', '海洋', '鱼', 'shark'],
    description: '深海掠食者水平流线脊柱，包含流线摆尾疾游、破浪跃游，以及破浪噬咬、巨尾排浪拍击、旋身破甲冲撞三套爆发攻击。',
  },
  {
    id: 'tidewhale',
    nameZh: '沧溟巨鲸',
    nameEn: 'Tidebreaker Cetacean',
    category: 'marine',
    rigType: 'Rigify Aquatic · 11 Bones',
    file: './models/v3/TideWhale.glb',
    accent: '#1d4ed8',
    isFloating: true,
    tags: ['鲸', '蓝鲸', '巨鲸', '海洋', 'whale'],
    description: '彻底修复待机头部折断问题（头脊 0° 自然平顺衔接），具备水平尾鳍上下击水冲刺、巨尾拍浪重击与旋身冲撞。',
  },
  {
    id: 'crestdolphin',
    nameZh: '碧波灵豚',
    nameEn: 'Crestleap Spinner',
    category: 'marine',
    rigType: 'Rigify Aquatic · 11 Bones',
    file: './models/v3/CrestDolphin.glb',
    accent: '#06b6d4',
    isFloating: true,
    tags: ['海豚', '灵豚', '海洋', 'dolphin'],
    description: '头颈流线平顺衔接无折痕，支持摆尾疾游、破浪跃水冲刺、突袭冲顶、巨尾拍击与回旋冲撞。',
  },
  {
    id: 'astralmanta',
    nameZh: '星海幻鳐',
    nameEn: 'Astral Glidefin',
    category: 'marine',
    rigType: 'Rigify Aquatic · 11 Bones',
    file: './models/v3/AstralManta.glb',
    accent: '#4f46e5',
    isFloating: true,
    tags: ['蝠鲼', '魔鬼鱼', '幻鳐', '海洋', 'manta'],
    description: '双翼胸鳍与长尾流线骨架，展现深海滑翔、双频振翼疾游、旋翼拍击与破浪旋撞。',
  },
];

const TRANSLATION_RULES: Array<{
  pattern: RegExp;
  zh: string;
  en: string;
  group: ActionStateGroup;
}> = [
  { pattern: /^Idle_Calm$/i, zh: '静息呼吸待机', en: 'Calm Idle', group: 'idle' },
  { pattern: /^Idle_Alert$/i, zh: '警觉环顾待机', en: 'Alert Idle', group: 'idle' },
  { pattern: /idle/i, zh: '标准循环待机', en: 'Idle Loop', group: 'idle' },

  { pattern: /^Walk_Standard$/i, zh: '稳健巡行步态', en: 'Standard Walk', group: 'locomotion' },
  { pattern: /^Run_Cross$/i, zh: '疾跑一：四肢交叉跑', en: 'Cross-Gait Run', group: 'locomotion' },
  { pattern: /^Run_Bound$/i, zh: '疾跑二：同侧腾跃跑', en: 'Bound-Gait Run', group: 'locomotion' },
  { pattern: /walk|glide|cruise/i, zh: '巡行移动', en: 'Walk', group: 'locomotion' },
  { pattern: /run|gallop|sprint|swim|fly/i, zh: '高速疾驰', en: 'Sprint Run', group: 'locomotion' },

  { pattern: /^Attack_1_TwinPounce$/i, zh: '攻击一：双肢腾空猛扑', en: 'Atk 1 · Twin-Limb Pounce', group: 'combat' },
  { pattern: /^Attack_1_CrushBite$/i, zh: '攻击一：蓄力碎颅狂噬', en: 'Atk 1 · Crushing Bite', group: 'combat' },
  { pattern: /^Attack_1_FangStrike$/i, zh: '攻击一：昂首闪电毒咬', en: 'Atk 1 · Fang Strike', group: 'combat' },
  { pattern: /^Attack_1_BeakPeck$/i, zh: '攻击一：疾风利喙前啄', en: 'Atk 1 · Rapid Beak Peck', group: 'combat' },
  { pattern: /^Attack_1_BreachBite$/i, zh: '攻击一：破浪突袭噬咬', en: 'Atk 1 · Breach Strike', group: 'combat' },
  { pattern: /^Attack_1_StingThrust$/i, zh: '攻击一：金针闪电突刺', en: 'Atk 1 · Stinger Thrust', group: 'combat' },

  { pattern: /^Attack_2_DragonBreath$/i, zh: '攻击二：九霄龙息狂喷', en: 'Atk 2 · Dragon Breath', group: 'combat' },
  { pattern: /^Attack_2_FierceStrike$/i, zh: '攻击二：狂暴突进撕咬/冲顶', en: 'Atk 2 · Fierce Charge', group: 'combat' },
  { pattern: /^Attack_2_TailWhip$/i, zh: '攻击二：千钧重尾横扫', en: 'Atk 2 · Heavy Tail Whip', group: 'combat' },
  { pattern: /^Attack_2_TailLash$/i, zh: '攻击二：盘身旋尾抽击', en: 'Atk 2 · Coiled Tail Lash', group: 'combat' },
  { pattern: /^Attack_2_TwinTalonGrab$/i, zh: '攻击二：腾空双爪前抓', en: 'Atk 2 · Twin-Talon Grab', group: 'combat' },
  { pattern: /^Attack_2_TailSlap$/i, zh: '攻击二：巨尾排浪拍击', en: 'Atk 2 · Giant Tail Slap', group: 'combat' },
  { pattern: /^Attack_2_TwinClawPounce$/i, zh: '攻击二：双前足扑抓噬咬', en: 'Atk 2 · Forelimb Grab', group: 'combat' },

  { pattern: /^Attack_3_SweepKick$/i, zh: '攻击三：旋身扫尾猛踹', en: 'Atk 3 · Sweep & Kick', group: 'combat' },
  { pattern: /^Attack_3_TailSweep$/i, zh: '攻击三：旋身裂空扫尾', en: 'Atk 3 · Whirling Tail Sweep', group: 'combat' },
  { pattern: /^Attack_3_TwinClawPounce$/i, zh: '攻击三：震地双爪飞扑', en: 'Atk 3 · Leaping Maul', group: 'combat' },
  { pattern: /^Attack_3_DoubleSnap$/i, zh: '攻击三：狂暴连环噬咬', en: 'Atk 3 · Double Fang Snap', group: 'combat' },
  { pattern: /^Attack_3_WingBuffet$/i, zh: '攻击三：双翼劲风拍击', en: 'Atk 3 · Wing Buffet', group: 'combat' },
  { pattern: /^Attack_3_SpinRam$/i, zh: '攻击三：旋身破甲冲撞', en: 'Atk 3 · Spinning Ram', group: 'combat' },
  { pattern: /attack/i, zh: '爆发近战攻击', en: 'Primary Attack', group: 'combat' },

  { pattern: /^Hit_Recoil$/i, zh: '受击震退硬直', en: 'Hit Stagger', group: 'reaction' },
  { pattern: /^Death_1_LimpCollapse$/i, zh: '死亡一：四肢失力瘫趴', en: 'Death 1 · Limp Collapse', group: 'reaction' },
  { pattern: /^Death_2_SideFall$/i, zh: '死亡二：重创侧倾倒地', en: 'Death 2 · Side Collapse', group: 'reaction' },
  { pattern: /death|fall/i, zh: '力竭倒地', en: 'Collapse', group: 'reaction' },
  { pattern: /hit/i, zh: '受击反馈', en: 'Hit React', group: 'reaction' },
];

export function classifyAnimationClip(rawName: string, index: number, duration: number, fps = 30): CategorizedClip {
  const stripped = (rawName.includes('|') ? rawName.split('|').pop()! : rawName).trim();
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
  const pretty = stripped.replace(/_/g, ' ');
  return {
    index,
    rawName,
    cleanEn: pretty || `Clip ${index + 1}`,
    labelZh: pretty || `动作片段 ${index + 1}`,
    group: 'locomotion',
    duration,
    frameCount: Math.max(1, Math.round(duration * fps)),
  };
}
