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
import { loadNormalizedBoarAndQuadTemplates, bakeTemplateOntoQuadrupedRig } from './fbx_motion_library.mjs';
import {
  buildOriginalBoarWithFBXClips,
  buildOriginalMammalFromFBX,
  buildCrossTrotTemplateFromWalk,
} from './stylized_mammal_sculptor.mjs';
import { solveTwoBoneIK, bakeWorldTransformsToClip } from './limb_ik_solver.mjs';
import * as THREE from 'three';

const rawDirArgIdx = process.argv.indexOf('--raw-dir');
const SRC_DIR =
  rawDirArgIdx >= 0 && process.argv[rawDirArgIdx + 1]
    ? process.argv[rawDirArgIdx + 1]
    : 'D:/Antigravity/LZM3D/public/models';

const fbxDirArgIdx = process.argv.indexOf('--fbx-dir');
const FBX_DIR =
  fbxDirArgIdx >= 0 && process.argv[fbxDirArgIdx + 1]
    ? process.argv[fbxDirArgIdx + 1]
    : process.env.LZM3D_FBX_DIR || 'D:/Antigravity/LZM3D/reference_fbx';

const OUT_DIR = 'D:/Antigravity/LZM3D/public/models/v3';
fs.mkdirSync(OUT_DIR, { recursive: true });

console.log('Loading standard FBX motion templates...');
const templates = loadNormalizedBoarAndQuadTemplates(FBX_DIR);
const crossTrotTpl = buildCrossTrotTemplateFromWalk(templates.bullWalk);

// ================= 1. 编译全新自研原创折面【裂牙狂猪】 + 8 款自研原创哺乳兽（100% 替换第三方模型并套用上传 FBX 标准动作！） =================
const boarBuilt = buildOriginalBoarWithFBXClips(templates, 1.75);
const boarKB = writeCleanRiggedGLB(
  `${OUT_DIR}/IronBoar.glb`,
  boarBuilt.meshData,
  boarBuilt.boneDefs,
  boarBuilt.skinIndices,
  boarBuilt.skinWeights,
  boarBuilt.clips
);
console.log(
  `[OrigMammal]  ${'IronBoar.glb'.padEnd(22)} | bones=${String(boarBuilt.boneDefs.length).padStart(2)} | clips=${String(boarBuilt.clips.length).padStart(2)} | ${boarKB} KB`
);

const mammalFBXJobs = [
  { fbx: 'media_1796475003747_d2945692.fbx', out: 'FrostfangWolf.glb', archetype: 'wolf', span: 1.74 },
  { fbx: 'media_1796474976143_193091cf.fbx', out: 'EmberFox.glb', archetype: 'fox', span: 1.48 },
  { fbx: 'media_1796475003744_fbd65fa3.fbx', out: 'GaleHound.glb', archetype: 'hound', span: 1.64 },
  { fbx: 'media_1796475003744_e87dcaa3.fbx', out: 'CrownHart.glb', archetype: 'stag', span: 1.88 },
  { fbx: 'media_1796475003744_3a1dca44.fbx', out: 'SunCharger.glb', archetype: 'horse', span: 1.84 },
  { fbx: 'media_1796474976119_070fea08.fbx', out: 'IronTaurus.glb', archetype: 'bull', span: 1.92 },
  { fbx: 'media_1796474976124_ce56a5c7.fbx', out: 'CloudCamelid.glb', archetype: 'alpaca', span: 1.72 },
  { fbx: 'media_1796474976143_9d056419.fbx', out: 'CragBurro.glb', archetype: 'burro', span: 1.70 },
];

for (const job of mammalFBXJobs) {
  const built = buildOriginalMammalFromFBX(`${FBX_DIR}/${job.fbx}`, job.archetype, templates, job.span);
  const kb = writeCleanRiggedGLB(
    `${OUT_DIR}/${job.out}`,
    built.meshData,
    built.boneDefs,
    built.skinIndices,
    built.skinWeights,
    built.clips
  );
  console.log(
    `[OrigMammal]  ${job.out.padEnd(22)} | bones=${String(built.boneDefs.length).padStart(2)} | clips=${String(built.clips.length).padStart(2)} | ${kb} KB`
  );
}

// ================= 2. 编译 3 款四足神话灵兽（烬翼魔龙 / 紫电瑞麟 / 苍穹狮鹫）—— 直接重定向标准 FBX 步态与野猪实采猛冲/人立重踏/退步受击！ =================
const mythicQuadJobs = [
  { out: 'WesternDragon.glb', fn: sculptWesternDragon, hasWings: true, isUngulate: false },
  { out: 'ThunderQilin.glb', fn: sculptThunderQilin, hasWings: false, isUngulate: true },
  { out: 'StormGryphon.glb', fn: sculptStormGryphon, hasWings: true, isUngulate: false },
];

function buildMythicQuadFBXClips(boneDefs, hasWings, isUngulate) {
  const idxMap = new Map();
  boneDefs.forEach((b, i) => idxMap.set(b.name, i));
  const limbMap = {
    FL: { upper: idxMap.get('upper_arm.L'), lower: idxMap.get('forearm.L'), foot: idxMap.get('hand.L'), toes: [] },
    FR: { upper: idxMap.get('upper_arm.R'), lower: idxMap.get('forearm.R'), foot: idxMap.get('hand.R'), toes: [] },
    BL: { upper: idxMap.get('thigh.L'), lower: idxMap.get('shin.L'), foot: idxMap.get('foot.L'), toes: [] },
    BR: { upper: idxMap.get('thigh.R'), lower: idxMap.get('shin.R'), foot: idxMap.get('foot.R'), toes: [] },
  };

  // 生成刚性双骨 IK 瘫趴死亡
  const procClips = generateIKAndWaveAnimations(boneDefs, 'quadruped_ik');
  const deathClip = procClips.find((c) => c.name === 'Death_1_LimpCollapse');
  const tailSweepClip = procClips.find((c) => c.name === 'Attack_3_SweepKick');

  return [
    bakeTemplateOntoQuadrupedRig('Idle_Calm', templates.bullIdle1, boneDefs, limbMap, {
      durationScale: 0.85,
      wingFlapAmp: hasWings ? 0.06 : 0,
      wingBaseFold: -0.16,
    }),
    bakeTemplateOntoQuadrupedRig('Idle_Alert', templates.bullIdle2, boneDefs, limbMap, {
      durationScale: 0.85,
      wingFlapAmp: hasWings ? 0.12 : 0,
      wingBaseFold: -0.06,
    }),
    bakeTemplateOntoQuadrupedRig('Walk_Standard', templates.bullWalk, boneDefs, limbMap, {
      strideScale: 0.92,
      wingFlapAmp: hasWings ? 0.09 : 0,
      wingBaseFold: -0.18,
    }),
    bakeTemplateOntoQuadrupedRig('Run_Cross', crossTrotTpl, boneDefs, limbMap, {
      durationScale: 0.58,
      strideScale: 1.22,
      wingFlapAmp: hasWings ? 0.38 : 0,
      wingBaseFold: 0.04,
    }),
    bakeTemplateOntoQuadrupedRig('Run_Bound', templates.bullGallop, boneDefs, limbMap, {
      strideScale: 1.05,
      wingFlapAmp: hasWings ? 0.56 : 0,
      wingBaseFold: 0.10,
    }),
    bakeTemplateOntoQuadrupedRig('Attack_1_TwinPounce', templates.rearStomp, boneDefs, limbMap, {
      strideScale: 0.90,
      wingFlapAmp: hasWings ? 0.45 : 0,
      wingBaseFold: 0.18,
      jawOpenOnPeak: 0.28,
    }),
    bakeTemplateOntoQuadrupedRig('Attack_2_FierceStrike', templates.chargeGore, boneDefs, limbMap, {
      strideScale: 0.92,
      wingFlapAmp: hasWings ? 0.35 : 0,
      wingBaseFold: 0.12,
      jawOpenOnPeak: 0.30,
    }),
    isUngulate
      ? bakeTemplateOntoQuadrupedRig('Attack_3_SweepKick', templates.bullKick, boneDefs, limbMap)
      : tailSweepClip,
    bakeTemplateOntoQuadrupedRig('Hit_Recoil', templates.hitStagger, boneDefs, limbMap, {
      strideScale: 0.88,
      wingFlapAmp: hasWings ? 0.22 : 0,
      wingBaseFold: 0.05,
    }),
    deathClip,
  ];
}

for (const job of mythicQuadJobs) {
  const rigged = job.fn();
  const clips = buildMythicQuadFBXClips(rigged.boneDefs, job.hasWings, job.isUngulate);
  const kb = writeCleanRiggedGLB(
    `${OUT_DIR}/${job.out}`,
    rigged.meshData,
    rigged.boneDefs,
    rigged.skinIndices,
    rigged.skinWeights,
    clips
  );
  console.log(
    `[MythicFBX]   ${job.out.padEnd(22)} | bones=${String(rigged.boneDefs.length).padStart(2)} | clips=${String(clips.length).padStart(2)} | ${kb} KB`
  );
}

// ================= 3. 编译东方青龙、丹穴赤凰（空中轻拍双翼巡航，双爪静收不跑脚！）、3/4 伏地玄蛇与涉水鹤 =================
const sculptedWaveJobs = [
  { out: 'ChineseLoong.glb', fn: sculptChineseLoong, profile: 'loong' },
  { out: 'MythicPhoenix.glb', fn: sculptMythicPhoenix, profile: 'avian_flight' },
  { out: 'JadeSerpent.glb', fn: sculptGroundCoiledSnake, profile: 'serpent' },
  { out: 'RosetideWader.glb', fn: sculptStandingFlamingo, profile: 'avian_ground' },
];

for (const job of sculptedWaveJobs) {
  const rigged = job.fn();
  const clips = generateIKAndWaveAnimations(rigged.boneDefs, job.profile);
  const kb = writeCleanRiggedGLB(
    `${OUT_DIR}/${job.out}`,
    rigged.meshData,
    rigged.boneDefs,
    rigged.skinIndices,
    rigged.skinWeights,
    clips
  );
  console.log(
    `[SculptWave]  ${job.out.padEnd(22)} | bones=${String(rigged.boneDefs.length).padStart(2)} | clips=${String(clips.length).padStart(2)} | ${kb} KB`
  );
}

// ================= 4. 编译 2 款天空飞禽（轻拍双翼巡航、强振疾飞，双脚 100% 静收贴腹绝不空跑！） =================
const flightBirdJobs = [
  { src: 'Parrot.glb', out: 'PrismMacaw.glb', span: 1.45 },
  { src: 'Stork.glb', out: 'SkydriftStork.glb', span: 1.75 },
];

for (const job of flightBirdJobs) {
  const rawMesh = extractCleanWorldMeshFromGLB(`${SRC_DIR}/${job.src}`, job.span, false);
  const rigged = fitCleanRigifySkeleton(rawMesh, 'morph_bird', { hasEars: false });
  const clips = generateIKAndWaveAnimations(rigged.boneDefs, 'avian_flight');
  const kb = writeCleanRiggedGLB(
    `${OUT_DIR}/${job.out}`,
    rigged.meshData,
    rigged.boneDefs,
    rigged.skinIndices,
    rigged.skinWeights,
    clips
  );
  console.log(
    `[FlightAvian] ${job.out.padEnd(22)} | bones=${String(rigged.boneDefs.length).padStart(2)} | clips=${String(clips.length).padStart(2)} | ${kb} KB`
  );
}

// ================= 5. 编译其余 9 款太古爬行、两栖与节肢昆虫（1:1 原速无扭曲 + 蜜蜂六足对称静收零横摆！） =================
const retargetJobs = [
  { src: 'Rat.glb', out: 'NightRat.glb', targetSpan: 1.15, groundAtZero: true, hasEars: false },
  { src: 'Trex.glb', out: 'CinderRex.glb', targetSpan: 2.45, groundAtZero: true, hasEars: false, isBipedDino: true },
  { src: 'Velociraptor.glb', out: 'RazorRaptor.glb', targetSpan: 1.85, groundAtZero: true, hasEars: false, isBipedDino: true },
  { src: 'Triceratops.glb', out: 'BastionTricorn.glb', targetSpan: 2.25, groundAtZero: true, hasEars: false },
  { src: 'Stegosaurus.glb', out: 'BladeStego.glb', targetSpan: 2.25, groundAtZero: true, hasEars: false },
  { src: 'Apatosaurus.glb', out: 'TremorSauropod.glb', targetSpan: 2.65, groundAtZero: true, hasEars: false },
  { src: 'Frog.glb', out: 'MossFrog.glb', targetSpan: 1.05, groundAtZero: true, hasEars: false },
  { src: 'Spider.glb', out: 'AbyssSpider.glb', targetSpan: 1.55, groundAtZero: true, hasEars: false },
  { src: 'Wasp.glb', out: 'GildedHornet.glb', targetSpan: 1.22, groundAtZero: false, hasEars: false, isHornet: true },
];

for (const job of retargetJobs) {
  const rigged = compileRetargetedRigifyGLB(`${SRC_DIR}/${job.src}`, job);
  const kb = writeCleanRiggedGLB(
    `${OUT_DIR}/${job.out}`,
    rigged.meshData,
    rigged.boneDefs,
    rigged.skinIndices,
    rigged.skinWeights,
    rigged.clips
  );
  console.log(
    `[Retargeted]  ${job.out.padEnd(22)} | bones=${String(rigged.boneDefs.length).padStart(2)} | clips=${String(rigged.clips.length).padStart(2)} | ${kb} KB`
  );
}

console.log('[Preserved]   Marine 4 assets kept 100% untouched.');
