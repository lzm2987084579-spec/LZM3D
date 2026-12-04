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
import { fitCleanRigifySkeleton, generateRigifyAnimations } from './rigify_fitter_and_animator.mjs';

const SRC_DIR = 'D:/Antigravity/LZM3D/public/models';
const OUT_DIR = 'D:/Antigravity/LZM3D/public/models/v3';

fs.mkdirSync(OUT_DIR, { recursive: true });

// 1. 编译 7 款全新建模/重构骨骼的神话与特殊生态生物
const sculptedJobs = [
  { out: 'ChineseLoong.glb', fn: sculptChineseLoong, profile: 'loong' },
  { out: 'WesternDragon.glb', fn: sculptWesternDragon, profile: 'quadruped' },
  { out: 'MythicPhoenix.glb', fn: sculptMythicPhoenix, profile: 'avian' },
  { out: 'ThunderQilin.glb', fn: sculptThunderQilin, profile: 'quadruped' },
  { out: 'StormGryphon.glb', fn: sculptStormGryphon, profile: 'quadruped' },
  { out: 'JadeSerpent.glb', fn: sculptGroundCoiledSnake, profile: 'serpent' },
  { out: 'RosetideWader.glb', fn: sculptStandingFlamingo, profile: 'avian' },
];

for (const job of sculptedJobs) {
  const rigged = job.fn();
  const clips = generateRigifyAnimations(rigged.boneDefs, job.profile);
  const sizeKB = writeCleanRiggedGLB(
    `${OUT_DIR}/${job.out}`,
    rigged.meshData,
    rigged.boneDefs,
    rigged.skinIndices,
    rigged.skinWeights,
    clips
  );
  console.log(`[Sculpted] ${job.out.padEnd(22)} | bones=${String(rigged.boneDefs.length).padStart(2)} | clips=${String(clips.length).padStart(2)} | ${sizeKB} KB`);
}

// 2. 重构并净化 23 款去重自然/太古物种为标准 Rigify 简洁骨骼 + 100% 循环双跑姿与三连爆发攻击
const convertJobs = [
  // 荒野掠食
  { src: 'Wolf.glb', out: 'FrostfangWolf.glb', fit: 'quadruped', profile: 'quadruped', span: 1.75, ground: true, hasEars: true },
  { src: 'Fox.glb', out: 'EmberFox.glb', fit: 'quadruped', profile: 'quadruped', span: 1.45, ground: true, hasEars: true },
  { src: 'Husky.glb', out: 'GaleHound.glb', fit: 'quadruped', profile: 'quadruped', span: 1.65, ground: true, hasEars: true },
  { src: 'Rat.glb', out: 'NightRat.glb', fit: 'quadruped', profile: 'quadruped', span: 1.15, ground: true, hasEars: true },

  // 山林有蹄（已剔除重复的白马、奶牛、母鹿、柴犬）
  { src: 'Stag.glb', out: 'CrownHart.glb', fit: 'quadruped', profile: 'quadruped', span: 2.05, ground: true, hasEars: true },
  { src: 'Horse.glb', out: 'SunCharger.glb', fit: 'quadruped', profile: 'quadruped', span: 2.05, ground: true, hasEars: true },
  { src: 'Bull.glb', out: 'IronTaurus.glb', fit: 'quadruped', profile: 'quadruped', span: 1.95, ground: true, hasEars: true },
  { src: 'Alpaca.glb', out: 'CloudCamelid.glb', fit: 'quadruped', profile: 'quadruped', span: 1.80, ground: true, hasEars: true },
  { src: 'Donkey.glb', out: 'CragBurro.glb', fit: 'quadruped', profile: 'quadruped', span: 1.75, ground: true, hasEars: true },

  // 太古爬行（全部严格接地 Y=0，零悬空）
  { src: 'Trex.glb', out: 'CinderRex.glb', fit: 'dino_biped', profile: 'biped_dino', span: 2.45, ground: true, hasEars: false },
  { src: 'Velociraptor.glb', out: 'RazorRaptor.glb', fit: 'dino_biped', profile: 'biped_dino', span: 1.85, ground: true, hasEars: false },
  { src: 'Triceratops.glb', out: 'BastionTricorn.glb', fit: 'dino_quad', profile: 'quadruped', span: 2.25, ground: true, hasEars: false },
  { src: 'Stegosaurus.glb', out: 'BladeStego.glb', fit: 'dino_quad', profile: 'quadruped', span: 2.25, ground: true, hasEars: false },
  { src: 'Apatosaurus.glb', out: 'TremorSauropod.glb', fit: 'dino_quad', profile: 'quadruped', span: 2.65, ground: true, hasEars: false },
  { src: 'Frog.glb', out: 'MossFrog.glb', fit: 'amphibian', profile: 'quadruped', span: 1.05, ground: true, hasEars: false },

  // 苍穹节肢
  { src: 'Parrot.glb', out: 'PrismMacaw.glb', fit: 'morph_bird', profile: 'avian', span: 1.45, ground: false, hasEars: false },
  { src: 'Stork.glb', out: 'SkydriftStork.glb', fit: 'morph_bird', profile: 'avian', span: 1.75, ground: false, hasEars: false },
  { src: 'Spider.glb', out: 'AbyssSpider.glb', fit: 'arachnid', profile: 'quadruped', span: 1.55, ground: true, hasEars: false },
  { src: 'Wasp.glb', out: 'GildedHornet.glb', fit: 'hornet', profile: 'hornet', span: 1.35, ground: false, hasEars: false },

  // 沧溟深海
  { src: 'Shark.glb', out: 'RiptideShark.glb', fit: 'marine', profile: 'marine', span: 2.20, ground: false, hasEars: false },
  { src: 'Whale.glb', out: 'TideWhale.glb', fit: 'marine', profile: 'marine', span: 2.60, ground: false, hasEars: false },
  { src: 'Dolphin.glb', out: 'CrestDolphin.glb', fit: 'marine', profile: 'marine', span: 1.95, ground: false, hasEars: false },
  { src: 'Manta_ray.glb', out: 'AstralManta.glb', fit: 'marine', profile: 'marine', span: 2.15, ground: false, hasEars: false },
];

for (const job of convertJobs) {
  const rawMesh = extractCleanWorldMeshFromGLB(`${SRC_DIR}/${job.src}`, job.span, job.ground);
  const rigged = fitCleanRigifySkeleton(rawMesh, job.fit, { hasEars: job.hasEars });
  const clips = generateRigifyAnimations(rigged.boneDefs, job.profile);
  const sizeKB = writeCleanRiggedGLB(
    `${OUT_DIR}/${job.out}`,
    rigged.meshData,
    rigged.boneDefs,
    rigged.skinIndices,
    rigged.skinWeights,
    clips
  );
  console.log(`[Rigified] ${job.out.padEnd(22)} | bones=${String(rigged.boneDefs.length).padStart(2)} | clips=${String(clips.length).padStart(2)} | ${sizeKB} KB`);
}
