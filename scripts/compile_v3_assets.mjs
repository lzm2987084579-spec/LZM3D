import fs from 'node:fs';
import { extractCleanWorldMeshFromGLB, writeCleanRiggedGLB } from './glb_io_and_sculptor.mjs';
import {
  sculptChineseLoong,
  sculptWesternDragon,
  sculptMythicPhoenix,
  sculptThunderQilin,
  sculptStormGryphon,
  sculptGroundCoiledSnake,
  sculptStandingFlamingo,
} from './mythical_sculptor.mjs';
import { fitCleanRigifySkeleton } from './rigify_fitter_and_animator.mjs';
import { generateIKAndWaveAnimations } from './procedural_ik_animator.mjs';
import { compileRetargetedRigifyGLB } from './retarget_clean_rig.mjs';

const rawDirArgIdx = process.argv.indexOf('--raw-dir');
const SRC_DIR =
  rawDirArgIdx >= 0 && process.argv[rawDirArgIdx + 1]
    ? process.argv[rawDirArgIdx + 1]
    : 'D:/Antigravity/LZM3D/public/models';
const OUT_DIR = 'D:/Antigravity/LZM3D/public/models/v3';

fs.mkdirSync(OUT_DIR, { recursive: true });

// 1. 编译 7 款神话灵兽、站立涉禽与 3/4 伏地玄蛇（解析法双骨骼锁地 IK + 全脊连贯行波）
const sculptedJobs = [
  { out: 'ChineseLoong.glb', fn: sculptChineseLoong, profile: 'loong' },
  { out: 'WesternDragon.glb', fn: sculptWesternDragon, profile: 'quadruped_ik' },
  { out: 'MythicPhoenix.glb', fn: sculptMythicPhoenix, profile: 'avian_ground' },
  { out: 'ThunderQilin.glb', fn: sculptThunderQilin, profile: 'quadruped_ik' },
  { out: 'StormGryphon.glb', fn: sculptStormGryphon, profile: 'quadruped_ik' },
  { out: 'JadeSerpent.glb', fn: sculptGroundCoiledSnake, profile: 'serpent' },
  { out: 'RosetideWader.glb', fn: sculptStandingFlamingo, profile: 'avian_ground' },
];

for (const job of sculptedJobs) {
  const rigged = job.fn();
  const clips = generateIKAndWaveAnimations(rigged.boneDefs, job.profile);
  const sizeKB = writeCleanRiggedGLB(
    `${OUT_DIR}/${job.out}`,
    rigged.meshData,
    rigged.boneDefs,
    rigged.skinIndices,
    rigged.skinWeights,
    clips
  );
  console.log(
    `[Sculpted+IK] ${job.out.padEnd(22)} | bones=${String(rigged.boneDefs.length).padStart(2)} | clips=${String(clips.length).padStart(2)} | ${sizeKB} KB`
  );
}

// 2. 编译 2 款悬停飞鸟（三段羽翼相位滞后仿生扇动 + 可动双爪 + 明快节奏零慢动作）
const flightBirdJobs = [
  { src: 'Parrot.glb', out: 'PrismMacaw.glb', span: 1.45 },
  { src: 'Stork.glb', out: 'SkydriftStork.glb', span: 1.75 },
];

for (const job of flightBirdJobs) {
  const rawMesh = extractCleanWorldMeshFromGLB(`${SRC_DIR}/${job.src}`, job.span, false);
  const rigged = fitCleanRigifySkeleton(rawMesh, 'morph_bird', { hasEars: false });
  const clips = generateIKAndWaveAnimations(rigged.boneDefs, 'avian_flight');
  const sizeKB = writeCleanRiggedGLB(
    `${OUT_DIR}/${job.out}`,
    rigged.meshData,
    rigged.boneDefs,
    rigged.skinIndices,
    rigged.skinWeights,
    clips
  );
  console.log(
    `[FlightAvian] ${job.out.padEnd(22)} | bones=${String(rigged.boneDefs.length).padStart(2)} | clips=${String(clips.length).padStart(2)} | ${sizeKB} KB`
  );
}

// 3. 无损世界矩阵重定向编译 17 款原生绑定动物（剔除乱骨、居中大腿枢轴、真实锁地步态 + 双跑姿 + 三连爆发攻 + 刚性 IK 瘫趴）
const retargetJobs = [
  // 荒野掠食兽
  { src: 'Wolf.glb', out: 'FrostfangWolf.glb', targetSpan: 1.75, groundAtZero: true, hasEars: true },
  { src: 'Fox.glb', out: 'EmberFox.glb', targetSpan: 1.45, groundAtZero: true, hasEars: true },
  { src: 'Husky.glb', out: 'GaleHound.glb', targetSpan: 1.65, groundAtZero: true, hasEars: true },
  { src: 'Rat.glb', out: 'NightRat.glb', targetSpan: 1.15, groundAtZero: true, hasEars: false },

  // 山林有蹄兽
  { src: 'Stag.glb', out: 'CrownHart.glb', targetSpan: 2.05, groundAtZero: true, hasEars: false },
  { src: 'Horse.glb', out: 'SunCharger.glb', targetSpan: 2.05, groundAtZero: true, hasEars: true },
  { src: 'Bull.glb', out: 'IronTaurus.glb', targetSpan: 1.95, groundAtZero: true, hasEars: false },
  { src: 'Alpaca.glb', out: 'CloudCamelid.glb', targetSpan: 1.80, groundAtZero: true, hasEars: true },
  { src: 'Donkey.glb', out: 'CragBurro.glb', targetSpan: 1.75, groundAtZero: true, hasEars: true },

  // 太古爬行与两栖界
  { src: 'Trex.glb', out: 'CinderRex.glb', targetSpan: 2.45, groundAtZero: true, hasEars: false, isBipedDino: true },
  { src: 'Velociraptor.glb', out: 'RazorRaptor.glb', targetSpan: 1.85, groundAtZero: true, hasEars: false, isBipedDino: true },
  { src: 'Triceratops.glb', out: 'BastionTricorn.glb', targetSpan: 2.25, groundAtZero: true, hasEars: false },
  { src: 'Stegosaurus.glb', out: 'BladeStego.glb', targetSpan: 2.25, groundAtZero: true, hasEars: false },
  { src: 'Apatosaurus.glb', out: 'TremorSauropod.glb', targetSpan: 2.65, groundAtZero: true, hasEars: false },
  { src: 'Frog.glb', out: 'MossFrog.glb', targetSpan: 1.05, groundAtZero: true, hasEars: false },

  // 节肢昆虫界
  { src: 'Spider.glb', out: 'AbyssSpider.glb', targetSpan: 1.55, groundAtZero: true, hasEars: false },
  { src: 'Wasp.glb', out: 'GildedHornet.glb', targetSpan: 1.22, groundAtZero: false, hasEars: false, isHornet: true },
];

for (const job of retargetJobs) {
  const rigged = compileRetargetedRigifyGLB(`${SRC_DIR}/${job.src}`, job);
  const sizeKB = writeCleanRiggedGLB(
    `${OUT_DIR}/${job.out}`,
    rigged.meshData,
    rigged.boneDefs,
    rigged.skinIndices,
    rigged.skinWeights,
    rigged.clips
  );
  console.log(
    `[Retargeted]  ${job.out.padEnd(22)} | bones=${String(rigged.boneDefs.length).padStart(2)} | clips=${String(rigged.clips.length).padStart(2)} | ${sizeKB} KB`
  );
}

// 注：沧溟深海界 4 款资产（RiptideShark.glb, TideWhale.glb, CrestDolphin.glb, AstralManta.glb）已获用户验收确认，保持原文件不做任何改动！
console.log('[Preserved]   Marine 4 assets kept 100% untouched.');
