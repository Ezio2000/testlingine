// 十个世界的视觉主题：天空、光照、雾、调色、天气、水色、贴图配方与配色。
// 贴图由 GPU 按配方程序化生成（见 render/texgen.ts），同一配方在不同主题下换色。

export type ThemeName = 'vale' | 'canyon' | 'frost' | 'swamp' | 'sky' | 'forge' | 'citadel' | 'caverns' | 'sakura' | 'summit';
export type Weather = 'leaves' | 'dust' | 'snow' | 'rain' | 'motes' | 'embers' | 'sunbeams' | 'spores' | 'petals' | 'stardust';
export type Recipe =
  | 'grass' | 'drygrass' | 'moss' | 'sand' | 'snow' | 'cobble' | 'ash'
  | 'dirt' | 'rock' | 'sandstone' | 'basalt' | 'marble' | 'cavestone' | 'starstone' | 'cloudstone'
  | 'plank' | 'bark' | 'metal' | 'brick' | 'ice' | 'crystal' | 'lava' | 'leaves' | 'bamboo' | 'roof';

/** 一个贴图层：配方 + 三个颜色参数（深、中、亮）+ 一个变化参数 */
export interface Layer { recipe: Recipe; colors: [string, string, string]; param?: number }

export interface Theme {
  name: ThemeName;
  /** 天空：天顶、中段、地平线 */
  sky: [string, string, string];
  fog: { color: string; density: number };
  sun: { color: string; intensity: number; elevation: number; azimuth: number };
  hemi: { sky: string; ground: string; intensity: number };
  exposure: number;
  bloom: { strength: number; radius: number; threshold: number };
  grade: { saturation: number; contrast: number; vignette: number; tint: string; lift: number };
  weather: Weather;
  /** 夜景：点光源与自发光更重要 */
  night?: boolean;
  stars?: boolean;
  aurora?: boolean;
  /** 云海在脚下（空岛、星巅） */
  cloudSea?: string;
  lightning?: boolean;
  water: { shallow: string; deep: string; foam: string };
  /** 地表与基座的贴图（按材料名） */
  layers: Partial<Record<string, Layer>>;
  /** 树冠的颜色与形状 */
  foliage: { a: string; b: string; style: 'round' | 'pine' | 'sakura' | 'autumn' | 'mushroom' | 'crystal' };
  /** 立体沙盘四周的剖面底色 */
  slab: string;
  /** 屏幕空间背景渐变：上、下 */
  backdrop: [string, string];
  /** 环境音色基调（Hz）与情绪 */
  music: { root: number; mode: 'major' | 'minor' | 'dorian' | 'lydian' | 'phrygian'; pace: number };
}

const common: Partial<Record<string, Layer>> = {
  Plank: { recipe: 'plank', colors: ['#5a3a22', '#94643c', '#c69a64'] },
  Beam: { recipe: 'plank', colors: ['#3d2716', '#6b4528', '#94643c'], param: 1 },
  Crate: { recipe: 'plank', colors: ['#6b4a2a', '#a87a4a', '#d8b27a'], param: 2 },
  Trunk: { recipe: 'bark', colors: ['#2e1f14', '#5a3d27', '#7d5a3c'] },
  Root: { recipe: 'bark', colors: ['#2e1f14', '#5a3d27', '#7d5a3c'] },
  Metal: { recipe: 'metal', colors: ['#3b4248', '#79858c', '#b9c4c9'] },
  Stone: { recipe: 'brick', colors: ['#5d5a55', '#8f8a82', '#c2bcb2'] },
  Masonry: { recipe: 'brick', colors: ['#6a6259', '#a0968a', '#d2c8ba'] },
  Sandrock: { recipe: 'sandstone', colors: ['#9b4f2c', '#c97b4a', '#efb27c'] },
  Bamboo: { recipe: 'bamboo', colors: ['#4d6b22', '#8fb04a', '#d2e08a'] },
  ThinIce: { recipe: 'ice', colors: ['#5f9fc2', '#a8dcef', '#f2fbff'] },
  Lava: { recipe: 'lava', colors: ['#1a0d0a', '#ff4a10', '#ffd45a'] },
  Granite: { recipe: 'rock', colors: ['#45474d', '#74767c', '#a7a8ac'] },
  Crystal: { recipe: 'crystal', colors: ['#3a1a6e', '#b066ff', '#ffd2ff'] },
  Roof: { recipe: 'roof', colors: ['#3a2a3e', '#6d4a5c', '#a57a86'] },
  Clay: { recipe: 'sandstone', colors: ['#5a2414', '#9c4a26', '#d88a52'] },
  Beacon: { recipe: 'crystal', colors: ['#5a3a0e', '#e0a040', '#fff0b0'] },
};

function theme(t: Theme): Theme {
  return { ...t, layers: { ...common, ...t.layers } };
}

export const THEMES: Record<ThemeName, Theme> = {
  vale: theme({
    name: 'vale',
    backdrop: ['#9fd0ec', '#d9e6c4'],
    sky: ['#3f8fdc', '#8cc4ee', '#e4f3f8'],
    fog: { color: '#cfe6ee', density: 0.0035 },
    sun: { color: '#fff0d4', intensity: 3.1, elevation: 50, azimuth: 140 },
    hemi: { sky: '#bfe0ff', ground: '#5d7d34', intensity: 1.05 },
    exposure: 1.0,
    bloom: { strength: 0.35, radius: 0.4, threshold: 2.2 },
    grade: { saturation: 1.12, contrast: 1.06, vignette: 0.3, tint: '#fff6ea', lift: 0 },
    weather: 'leaves',
    water: { shallow: '#4fc0c8', deep: '#1d6f97', foam: '#f2fbff' },
    layers: {
      Grass: { recipe: 'grass', colors: ['#2f6b1f', '#5fa83a', '#b6dc6a'] },
      DryGrass: { recipe: 'drygrass', colors: ['#7c6a2a', '#b9a24c', '#e6d58a'] },
      Moss: { recipe: 'moss', colors: ['#29502a', '#4f8040', '#8fbf62'] },
      Sand: { recipe: 'sand', colors: ['#b89a68', '#dcc595', '#f3e6c4'] },
      Cobble: { recipe: 'cobble', colors: ['#5c5a55', '#8e8a82', '#c4bfb4'] },
      Bedrock: { recipe: 'dirt', colors: ['#4a3324', '#7a5a3e', '#a88560'] },
      Sandstone: { recipe: 'rock', colors: ['#5c574f', '#8a8478', '#b8b2a4'] },
    },
    foliage: { a: '#3f8a2c', b: '#8ccf4e', style: 'round' },
    slab: '#5a4330',
    music: { root: 196, mode: 'lydian', pace: 1 },
  }),
  canyon: theme({
    name: 'canyon',
    backdrop: ['#f6d8b8', '#8a5238'],
    sky: ['#4f86c6', '#e8b383', '#ffe1b4'],
    fog: { color: '#f0d2b0', density: 0.0055 },
    sun: { color: '#fff0d8', intensity: 3.3, elevation: 40, azimuth: 225 },
    hemi: { sky: '#e8e0d8', ground: '#7a5a44', intensity: 0.95 },
    exposure: 1.02,
    bloom: { strength: 0.35, radius: 0.4, threshold: 2.2 },
    grade: { saturation: 1.08, contrast: 1.1, vignette: 0.3, tint: '#fff4ea', lift: 0 },
    weather: 'dust',
    water: { shallow: '#5ab7b0', deep: '#2a7d8a', foam: '#fff4e0' },
    layers: {
      DryGrass: { recipe: 'drygrass', colors: ['#8a6a2a', '#c9a24a', '#f0d68a'] },
      Grass: { recipe: 'grass', colors: ['#5a6a24', '#8f9a3a', '#c9c86a'] },
      Sand: { recipe: 'sand', colors: ['#a89070', '#d8c4a0', '#f6ecd6'] },
      Cobble: { recipe: 'cobble', colors: ['#5e5450', '#8e847c', '#c8beb2'] },
      Bedrock: { recipe: 'sandstone', colors: ['#4e1e10', '#8a3620', '#c8603a'] },
      Sandstone: { recipe: 'sandstone', colors: ['#62281a', '#a84a2c', '#e07e50'] },
    },
    foliage: { a: '#6b7a2c', b: '#a8b04a', style: 'round' },
    slab: '#6d331b',
    music: { root: 174.6, mode: 'phrygian', pace: 0.9 },
  }),
  frost: theme({
    name: 'frost',
    backdrop: ['#d8e6f4', '#8aa0bc'],
    sky: ['#4c74b8', '#a9c6e8', '#eef4fb'],
    fog: { color: '#dbe7f3', density: 0.005 },
    sun: { color: '#fff0dc', intensity: 2.8, elevation: 30, azimuth: 205 },
    hemi: { sky: '#c8dcff', ground: '#6a7e98', intensity: 1.0 },
    exposure: 1.05,
    bloom: { strength: 0.35, radius: 0.4, threshold: 2.8 },
    grade: { saturation: 1.08, contrast: 1.1, vignette: 0.3, tint: '#f4f8ff', lift: 0 },
    weather: 'snow',
    water: { shallow: '#2f8ab8', deep: '#0f3c66', foam: '#ffffff' },
    layers: {
      Snow: { recipe: 'snow', colors: ['#98acc8', '#dde6f2', '#ffffff'] },
      Grass: { recipe: 'snow', colors: ['#94a8c6', '#d8e2f0', '#ffffff'] },
      Sand: { recipe: 'sand', colors: ['#7d7a76', '#a5a29c', '#cecac2'] },
      Cobble: { recipe: 'cobble', colors: ['#3e444c', '#6a727c', '#a4acb6'] },
      Bedrock: { recipe: 'rock', colors: ['#1a202a', '#363e4c', '#626c7c'] },
      Sandstone: { recipe: 'rock', colors: ['#20262f', '#3e4654', '#6e7888'] },
      ThinIce: { recipe: 'ice', colors: ['#2a7aa8', '#7cc8e8', '#e0f6ff'] },
    },
    foliage: { a: '#1a4232', b: '#4e8064', style: 'pine' },
    slab: '#3a4250',
    music: { root: 164.8, mode: 'minor', pace: 0.75 },
  }),
  swamp: theme({
    name: 'swamp',
    backdrop: ['#18323a', '#05090c'],
    sky: ['#05101a', '#0f2730', '#2a4a4a'],
    fog: { color: '#16303a', density: 0.011 },
    sun: { color: '#a8d4ec', intensity: 2.2, elevation: 52, azimuth: 300 },
    hemi: { sky: '#5a90a0', ground: '#24382c', intensity: 1.3 },
    exposure: 1.3,
    bloom: { strength: 0.55, radius: 0.45, threshold: 1.0 },
    grade: { saturation: 1.05, contrast: 1.1, vignette: 0.42, tint: '#d8fff4', lift: 0 },
    weather: 'rain',
    night: true,
    lightning: true,
    water: { shallow: '#3a8a7a', deep: '#1a5050', foam: '#c0f0e0' },
    layers: {
      Moss: { recipe: 'moss', colors: ['#1a2a1c', '#36563a', '#6a9a60'] },
      Grass: { recipe: 'moss', colors: ['#26301a', '#4c6a30', '#8aac5a'] },
      Sand: { recipe: 'dirt', colors: ['#2e2418', '#5a4630', '#8a7050'] },
      Cobble: { recipe: 'cobble', colors: ['#2e3634', '#4f5c58', '#7a8a84'] },
      Bedrock: { recipe: 'dirt', colors: ['#1e1a16', '#3a3128', '#5a4c3c'] },
      Sandstone: { recipe: 'rock', colors: ['#262c2a', '#46504c', '#6c7a74'] },
      Metal: { recipe: 'metal', colors: ['#2a3a3a', '#5a7068', '#8fa8a0'], param: 1 },
    },
    foliage: { a: '#1d3a2a', b: '#4a7a4a', style: 'round' },
    slab: '#1a1612',
    music: { root: 146.8, mode: 'dorian', pace: 0.7 },
  }),
  sky: theme({
    name: 'sky',
    backdrop: ['#8cc8ff', '#fde8ee'],
    sky: ['#4aa2f0', '#a6d6ff', '#fff3e6'],
    fog: { color: '#f2ecf2', density: 0.004 },
    sun: { color: '#fff4dc', intensity: 3.3, elevation: 58, azimuth: 120 },
    hemi: { sky: '#cfe8ff', ground: '#f0d8e8', intensity: 1.2 },
    exposure: 1.02,
    bloom: { strength: 0.35, radius: 0.4, threshold: 2.2 },
    grade: { saturation: 1.1, contrast: 1.02, vignette: 0.25, tint: '#fff8f4', lift: 0 },
    weather: 'motes',
    cloudSea: '#ffffff',
    water: { shallow: '#5fd0e0', deep: '#2a8ab8', foam: '#ffffff' },
    layers: {
      Grass: { recipe: 'grass', colors: ['#3e8a3a', '#78c050', '#cdee8a'] },
      Moss: { recipe: 'moss', colors: ['#3a7a4a', '#62a86a', '#a6dc96'] },
      Cobble: { recipe: 'cobble', colors: ['#8a8494', '#b4aec0', '#e4def0'] },
      Bedrock: { recipe: 'cloudstone', colors: ['#6e6a86', '#a49cbc', '#e2dcf2'] },
      Sandstone: { recipe: 'cloudstone', colors: ['#7a6a8a', '#b09cc0', '#eadcf6'] },
    },
    foliage: { a: '#3f9a4a', b: '#ffe08a', style: 'round' },
    slab: '#8a82a6',
    music: { root: 220, mode: 'major', pace: 1.1 },
  }),
  forge: theme({
    name: 'forge',
    backdrop: ['#4a1a10', '#0a0404'],
    sky: ['#0b0606', '#3a120a', '#8a3214'],
    fog: { color: '#3a160e', density: 0.01 },
    sun: { color: '#ffa070', intensity: 2.4, elevation: 34, azimuth: 250 },
    hemi: { sky: '#ffa070', ground: '#3a2018', intensity: 1.2 },
    exposure: 1.25,
    bloom: { strength: 0.55, radius: 0.45, threshold: 1.0 },
    grade: { saturation: 1.12, contrast: 1.1, vignette: 0.42, tint: '#ffe6d6', lift: 0 },
    weather: 'embers',
    night: true,
    water: { shallow: '#3a5a5a', deep: '#1a2a2a', foam: '#c0c0c0' },
    layers: {
      Ash: { recipe: 'ash', colors: ['#2e2a28', '#56504c', '#86807a'] },
      Cobble: { recipe: 'basalt', colors: ['#24201e', '#4a4442', '#76706c'] },
      Sand: { recipe: 'ash', colors: ['#3a322e', '#625650', '#8e8078'] },
      Bedrock: { recipe: 'basalt', colors: ['#161212', '#342e2c', '#5a5250'] },
      Sandstone: { recipe: 'basalt', colors: ['#241c1a', '#4a3a34', '#76625a'] },
      Metal: { recipe: 'metal', colors: ['#2a2422', '#5c5048', '#9a8470'], param: 2 },
    },
    foliage: { a: '#2a2420', b: '#5a3a2a', style: 'mushroom' },
    slab: '#120c0a',
    music: { root: 110, mode: 'phrygian', pace: 0.85 },
  }),
  citadel: theme({
    name: 'citadel',
    backdrop: ['#f6c890', '#7a5a6a'],
    sky: ['#5f78b8', '#e8a87c', '#ffd9a4'],
    fog: { color: '#f2c9a0', density: 0.008 },
    sun: { color: '#ffc480', intensity: 3.2, elevation: 20, azimuth: 255 },
    hemi: { sky: '#ffd6b0', ground: '#7a5a3a', intensity: 0.95 },
    exposure: 1.0,
    bloom: { strength: 0.35, radius: 0.4, threshold: 2.2 },
    grade: { saturation: 1.12, contrast: 1.08, vignette: 0.3, tint: '#ffeedd', lift: 0 },
    weather: 'sunbeams',
    water: { shallow: '#4ab0b8', deep: '#2a6e8a', foam: '#fff6e8' },
    layers: {
      Cobble: { recipe: 'cobble', colors: ['#7a6248', '#b8986e', '#ead0a0'] },
      Grass: { recipe: 'grass', colors: ['#4a6a24', '#7a9a3a', '#bccf6a'] },
      Sand: { recipe: 'sand', colors: ['#b89060', '#dcbc88', '#f6e0b4'] },
      Bedrock: { recipe: 'marble', colors: ['#a08a6a', '#d6c4a4', '#fff4dc'] },
      Sandstone: { recipe: 'sandstone', colors: ['#9a6a3a', '#cc9a62', '#f2cc94'] },
      Stone: { recipe: 'brick', colors: ['#8a7458', '#c4aa84', '#f2dcb4'] },
    },
    foliage: { a: '#4a7a2a', b: '#9aba4a', style: 'round' },
    slab: '#7a5e40',
    music: { root: 185, mode: 'major', pace: 0.95 },
  }),
  caverns: theme({
    name: 'caverns',
    backdrop: ['#141a36', '#020205'],
    sky: ['#020208', '#080a1a', '#12162e'],
    fog: { color: '#0c1228', density: 0.012 },
    sun: { color: '#8ab4ff', intensity: 1.7, elevation: 66, azimuth: 160 },
    hemi: { sky: '#5a6ac0', ground: '#24183a', intensity: 1.3 },
    exposure: 1.3,
    bloom: { strength: 0.55, radius: 0.45, threshold: 1.0 },
    grade: { saturation: 1.2, contrast: 1.1, vignette: 0.42, tint: '#e8f0ff', lift: 0 },
    weather: 'spores',
    night: true,
    water: { shallow: '#1a5a7a', deep: '#0a2a4a', foam: '#7ae0ff' },
    layers: {
      Moss: { recipe: 'moss', colors: ['#0e3a40', '#1e7a7a', '#5ae0d0'], param: 1 },
      Grass: { recipe: 'moss', colors: ['#0e3a40', '#1e7a7a', '#5ae0d0'], param: 1 },
      Cobble: { recipe: 'cobble', colors: ['#1e1a2a', '#3a3450', '#5e5678'] },
      Sand: { recipe: 'sand', colors: ['#2a2638', '#4a4460', '#6e6888'] },
      Bedrock: { recipe: 'cavestone', colors: ['#141220', '#342c4a', '#5c5078'] },
      Sandstone: { recipe: 'cavestone', colors: ['#1c1628', '#3e3252', '#685a86'] },
    },
    foliage: { a: '#2a1a4a', b: '#ff7ad8', style: 'mushroom' },
    slab: '#0c0a12',
    music: { root: 130.8, mode: 'dorian', pace: 0.65 },
  }),
  sakura: theme({
    name: 'sakura',
    backdrop: ['#ffd6dc', '#c8a0b4'],
    sky: ['#7a9ad8', '#f4b8c8', '#ffe8d8'],
    fog: { color: '#f8dcd8', density: 0.008 },
    sun: { color: '#ffdcb8', intensity: 3.0, elevation: 32, azimuth: 235 },
    hemi: { sky: '#ffe0ea', ground: '#6a7a4a', intensity: 1.05 },
    exposure: 1.0,
    bloom: { strength: 0.35, radius: 0.4, threshold: 2.2 },
    grade: { saturation: 1.1, contrast: 1.04, vignette: 0.3, tint: '#fff0f2', lift: 0 },
    weather: 'petals',
    water: { shallow: '#5ac8c0', deep: '#2a8a96', foam: '#fff8f8' },
    layers: {
      Moss: { recipe: 'moss', colors: ['#3a5a2a', '#6a8a42', '#b8c87a'], param: 2 },
      Grass: { recipe: 'grass', colors: ['#3a6a2a', '#72a048', '#c4dc84'], param: 1 },
      Cobble: { recipe: 'cobble', colors: ['#6a6a6a', '#9a9894', '#d0ccc4'] },
      Sand: { recipe: 'sand', colors: ['#b8a888', '#ddd0b0', '#f4ecd8'] },
      Bedrock: { recipe: 'rock', colors: ['#4a4842', '#7a766c', '#aca696'] },
      Sandstone: { recipe: 'rock', colors: ['#545048', '#868074', '#bab2a2'] },
    },
    foliage: { a: '#e88aa8', b: '#ffd6e4', style: 'sakura' },
    slab: '#4a3e34',
    music: { root: 220, mode: 'major', pace: 0.8 },
  }),
  summit: theme({
    name: 'summit',
    backdrop: ['#2a1c66', '#04030c'],
    sky: ['#03020c', '#140c38', '#3a2a72'],
    fog: { color: '#1a1240', density: 0.006 },
    sun: { color: '#c4ceff', intensity: 2.2, elevation: 52, azimuth: 150 },
    hemi: { sky: '#8a7ae8', ground: '#2a1e4a', intensity: 1.25 },
    exposure: 1.25,
    bloom: { strength: 0.55, radius: 0.45, threshold: 1.0 },
    grade: { saturation: 1.18, contrast: 1.1, vignette: 0.42, tint: '#eee8ff', lift: 0 },
    weather: 'stardust',
    night: true,
    stars: true,
    aurora: true,
    cloudSea: '#3a2a7a',
    water: { shallow: '#4a7ae0', deep: '#1a2a7a', foam: '#d8e4ff' },
    layers: {
      Snow: { recipe: 'snow', colors: ['#8a96d0', '#d4daf8', '#ffffff'], param: 1 },
      Grass: { recipe: 'snow', colors: ['#7a86c8', '#c8d0f4', '#ffffff'], param: 1 },
      Cobble: { recipe: 'starstone', colors: ['#1a1840', '#3a3878', '#8a8ad8'] },
      Bedrock: { recipe: 'starstone', colors: ['#0c0a22', '#242050', '#4a46a0'] },
      Sandstone: { recipe: 'starstone', colors: ['#14102a', '#2e2660', '#5a50b0'] },
    },
    foliage: { a: '#3a3a8a', b: '#9adcff', style: 'crystal' },
    slab: '#0c0a1e',
    music: { root: 155.6, mode: 'lydian', pace: 0.7 },
  }),
};
