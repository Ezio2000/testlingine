// 一局游戏的画面：把会话的只读状态交给各个绘制模块，把会话事件变成特效。
import { Color, Vector3 } from 'three';
import type { Defs } from '../core/defs';
import type { GameEvent, Session } from '../game/session';
import { KINDS } from '../game/kinds';
import type { EnemyKind } from '../levels/types';
import { THEMES, type Layer, type Theme } from '../levels/themes';
import { CameraRig } from './camera';
import { Creatures } from './creatures';
import { DecorView } from './decor';
import { Fx, P } from './fx';
import { Grass } from './grass';
import { HeartView, RiftsView } from './heart';
import { Liquids } from './liquids';
import { Overlay } from './overlay';
import type { Stage } from './stage';
import { StateTexture } from './state';
import { Terrain } from './terrain';
import { generateTextures, type TextureSet } from './texgen';
import { Things, type SharedUniforms } from './things';

const KILL_COLOR: Record<string, number> = {
  slime: 0x8aff6a, goblin: 0xc8ff6a, ogre: 0xd8a0ff, beetle: 0x8adcff, bat: 0xff7aa8, imp: 0xffa040, wisp: 0xbff4ff,
  drummer: 0xffb070, golem: 0xffc860, wyvern: 0x9aff8a, titan: 0xd0a0ff,
};

interface FoePreview { kind: EnemyKind; x: number; y: number; z: number; yaw: number; phase: number }

export class GameView {
  /** 当前绑定的那一局：规划沙盘、正式开战、回放之间切换时换成新的会话，画面资源沿用 */
  session: Session;
  readonly theme: Theme;
  readonly rig: CameraRig;
  readonly state = new StateTexture();
  readonly textures: TextureSet;
  readonly terrain: Terrain;
  readonly things: Things;
  readonly liquids: Liquids;
  readonly grass: Grass;
  readonly creatures: Creatures;
  readonly fx: Fx;
  readonly heart: HeartView;
  readonly rifts: RiftsView;
  readonly overlay: Overlay;
  readonly decor: DecorView;
  readonly shared: SharedUniforms;
  private stateTimer = 0;
  private lastTick = -1;
  private off: () => void;
  private pos = [0, 0, 0];
  private v = new Vector3();
  private v2 = new Vector3();
  private sunDir: Vector3;
  private weatherAcc = 0;
  private springs: number[] = [];
  private aimShown = new Map<number, number>();
  private previewList?: FoePreview[];

  /** 布置阶段：每个裂隙旁边站着从那里出来的几种敌人（数量最多的排在前面） */
  private foePreview() {
    if (this.previewList) return this.previewList;
    const s = this.session, L = s.level, h = L.heart;
    const byRift = L.rifts.map(() => new Map<EnemyKind, number>());
    for (const wave of L.spec.waves) {
      let cursor = 0;
      for (const g of wave.groups) {
        const air = KINDS[g.kind].gait === 'fly';
        const pool = L.rifts.map((r, i) => ({ r, i })).filter(({ r }) => r.air === air);
        const list = pool.length ? pool : L.rifts.map((r, i) => ({ r, i }));
        for (let k = 0; k < g.count; k++) {
          const i = g.rift ?? list[(cursor++) % list.length]!.i;
          byRift[i]!.set(g.kind, (byRift[i]!.get(g.kind) ?? 0) + 1);
        }
      }
    }
    const out: FoePreview[] = [];
    L.rifts.forEach((r, i) => {
      const kinds = [...byRift[i]!.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);
      const toward = Math.atan2(h.x - r.x, h.z - r.z);
      kinds.forEach(([kind], k) => {
        const a = toward + (k - (kinds.length - 1) / 2) * 0.62;
        const d = r.air ? 1.2 : 1.9;
        const x = r.x + Math.sin(a) * d, z = r.z + Math.cos(a) * d;
        const y = r.air ? r.y - 0.4 : (s.groundAt(x, z, r.y + 2) ?? r.y - 0.6);
        out.push({ kind, x, y, z, yaw: toward, phase: i * 1.7 + k * 2.3 });
      });
    });
    this.previewList = out;
    return out;
  }
  private springScan = -1;
  private thunder = 6;
  /** 给音效、提示等外部模块的事件转发 */
  onEvent?: (e: GameEvent) => void;

  constructor(readonly stage: Stage, session: Session, readonly defs: Defs) {
    this.session = session;
    const level = session.level;
    this.theme = THEMES[level.spec.theme];
    const theme = this.theme;
    const layers: [string, Layer][] = Object.entries(theme.layers).filter((e): e is [string, Layer] => !!e[1]);
    layers.push(['Leaves', { recipe: 'leaves', colors: [darken(theme.foliage.a), theme.foliage.a, theme.foliage.b] }]);
    this.textures = generateTextures(stage.renderer, layers, stage.quality === 'low' ? 256 : 512);
    const [albedo, normal] = this.textures.target.textures;
    this.shared = {
      uAlbedo: { value: albedo! }, uNormal: { value: normal! }, uState: { value: this.state.texture }, uTime: { value: 0 },
    };
    this.state.onResize = t => { this.shared.uState.value = t; };
    this.state.update(session.view, defs, 0);
    let minY = Infinity, maxY = -Infinity;
    for (const s of level.surfaces) { minY = Math.min(minY, s.y); maxY = Math.max(maxY, s.y); }
    const center = new Vector3(level.width / 2, (minY + maxY) / 2, level.depth / 2);
    stage.setTheme(theme, center, Math.max(level.width, level.depth));
    const el = theme.sun.elevation * Math.PI / 180, az = theme.sun.azimuth * Math.PI / 180;
    this.sunDir = new Vector3(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az));
    const scene = stage.scene;
    this.terrain = new Terrain(level, this.textures, theme, scene, {
      ...this.shared, uGlow: { value: new Color(theme.night ? '#7ad8ff' : '#ff7a2a') },
      uBed: { value: new Color(theme.water.deep).lerp(new Color('#ffffff'), 0.35) },
    } as never);
    this.things = new Things(scene, level, theme, this.textures, this.shared, session.pointMat);
    for (const k of ['SlimeGel', 'GoblinHide', 'OgreHide', 'BeetleShell', 'BatWing', 'ImpFlame', 'WispFrost', 'DrummerHide', 'GolemCore', 'WyvernBody', 'TitanCore']) this.things.skip.add(k);
    this.liquids = new Liquids(level, theme, scene, this.shared.uState, this.shared.uTime, this.sunDir);
    this.grass = new Grass(level, scene, this.shared, { a: theme.foliage.a, b: theme.layers.Grass?.colors[2] ?? theme.foliage.b },
      stage.quality === 'low' ? 2 : stage.quality === 'medium' ? 4 : 6, session.pointMat);
    this.creatures = new Creatures(scene, this.shared);
    this.fx = new Fx(scene, stage.quality, stage.camera);
    this.heart = new HeartView(scene, level, theme.night ? '#7affe0' : '#5ff0d8');
    this.rifts = new RiftsView(scene, level);
    this.overlay = new Overlay(scene, session);
    this.decor = new DecorView(scene, level, theme);
    this.rig = new CameraRig(stage.camera);
    const cam = level.spec.camera ?? {};
    this.rig.fit(level.width, level.depth, Math.min(minY, 0), maxY + 1.5, cam.yaw ?? -0.62, cam.pitch ?? 0.98, cam.zoom ?? 0.84);
    this.off = session.on(e => this.event(e));
  }

  /** 换绑到同一关卡的另一局（贴图、地形网格、草丛都沿用） */
  bind(session: Session): void {
    this.off();
    this.session = session;
    this.things.rebind(session.pointMat);
    this.creatures.reset();
    this.overlay.bind(session);
    this.state.update(session.view, this.defs, 0);
    this.terrain.sync(session.view);
    this.lastTick = -1;
    this.springScan = -1;
    this.aimShown.clear();
    this.off = session.on(e => this.event(e));
  }

  private event(e: GameEvent): void {
    const fx = this.fx;
    switch (e.type) {
      case 'explosion':
        fx.explosion(e.x, e.y, e.z, e.radius, e.big);
        this.rig.shake(e.big ? 1.1 : 0.6);
        this.stage.flash = Math.max(this.stage.flash, e.big ? 0.6 : 0.25);
        break;
      case 'kill': {
        const c = KILL_COLOR[e.kind] ?? 0xffffff;
        fx.burst(P.Star, e.x, e.y, e.z, 10, 2.5, 0.8, 0.22, c, 0xffffff, true, { drag: 2 });
        fx.burst(P.Smoke, e.x, e.y, e.z, 5, 0.8, 1.4, 0.35, 0x5a5560, 0x8a8890, false, { up: 0.6, alpha: 0.5 });
        const h = this.session.level.heart;
        for (let i = 0; i < 4; i++) {
          const dx = h.x - e.x, dy = h.y + 1.4 - e.y, dz = h.z - e.z;
          const t = 1.1 + Math.random() * 0.4;
          fx.spawn(P.Glow, e.x, e.y + 0.3, e.z, dx / t + (Math.random() - 0.5), dy / t + 2, dz / t + (Math.random() - 0.5), t, 0.18, 0.08, c, 0x9affea, 1, true, { drag: 0, grav: 2.4 });
        }
        break;
      }
      case 'devoured':
        fx.burst(P.Glow, e.x, e.y, e.z, 14, 2, 0.6, 0.3, 0xa040ff, 0xff4060, true);
        break;
      case 'heartHit': {
        this.heart.hit();
        this.rig.shake(0.45);
        const h = this.session.level.heart;
        fx.ring(h.x, h.y + 0.1, h.z, 2.4, 0.5, 0xff5060);
        fx.flash(h.x, h.y + 1.4, h.z, 0xff4050, 20, 7, 0.4);
        break;
      }
      case 'removed': this.removed(e); break;
      case 'split':
        fx.burst(P.Smoke, e.x, e.y, e.z, 4, 0.6, 1, 0.25, 0x8a8070, 0xb0a898, false, { alpha: 0.5 });
        fx.burst(P.Chip, e.x, e.y, e.z, 6, 2.5, 0.9, 0.07, 0x5a4a3a, 0x3a2a1a, false, { grav: 10 });
        break;
      case 'splash': {
        const c0 = e.lava ? 0xffa040 : 0xd8f4ff, c1 = e.lava ? 0xff3a10 : 0x7ac8f0;
        fx.burst(P.Drop, e.x, e.y + 0.1, e.z, 18, 3.5, 0.8, 0.09, c0, c1, e.lava, { grav: 12, up: 3 });
        fx.ring(e.x, e.y + 0.03, e.z, 1.2, 0.6, e.lava ? 0xff6020 : 0xbfe8ff);
        break;
      }
      case 'spawn':
        fx.burst(P.Glow, e.x, e.y, e.z, 12, 2.2, 0.6, 0.25, 0xc060ff, 0x4010a0, true, { drag: 3 });
        break;
      case 'gust': {
        // 鼓风机：一道扇形的风，带着草屑和尘土冲出去
        const sx = -e.dz, sz = e.dx;
        for (let i = 0; i < 46; i++) {
          const along = Math.random() * 0.6, side = (Math.random() - 0.5) * 1.2;
          const sp = 7 + Math.random() * 5;
          fx.spawn(P.Spark, e.x + e.dx * along + sx * side * 0.5, e.y - 0.2 + Math.random() * 0.9, e.z + e.dz * along + sz * side * 0.5,
            e.dx * sp + sx * side * 3, 0.6 + Math.random() * 1.6, e.dz * sp + sz * side * 3,
            0.55 + Math.random() * 0.35, 0.07, 0.03, 0xffffff, 0xcfeeff, 0.6, false, { drag: 1.6, stretch: 0.14 });
        }
        for (let i = 0; i < 8; i++) {
          const sp = 3 + Math.random() * 3;
          fx.spawn(P.Smoke, e.x + e.dx * 0.6, e.y - 0.3, e.z + e.dz * 0.6, e.dx * sp + sx * (Math.random() - 0.5) * 2, 0.4, e.dz * sp + sz * (Math.random() - 0.5) * 2,
            1.1, 0.25, 0.9, 0xe8e2d4, 0xffffff, 0.28, false, { drag: 1.2 });
        }
        this.rig.shake(0.08);
        break;
      }
      case 'shot': this.shot(e); break;
      case 'launch': {
        fx.burst(P.Smoke, e.x, e.y + 0.1, e.z, 8, 1.6, 0.8, 0.3, 0xc8b8a0, 0xe8e0d0, false, { alpha: 0.45 });
        for (let i = 0; i < 14; i++) {
          fx.spawn(P.Spark, e.x + (Math.random() - 0.5) * 0.8, e.y + 0.2, e.z + (Math.random() - 0.5) * 0.8, e.dx * 2 + (Math.random() - 0.5), 7 + Math.random() * 3, e.dz * 2 + (Math.random() - 0.5),
            0.45, 0.06, 0.03, 0xffe8a0, 0xffb040, 0.8, true, { drag: 2, stretch: 0.1 });
        }
        break;
      }
      case 'pull': {
        for (let i = 0; i < 36; i++) {
          const a = (i / 36) * Math.PI * 2, r = e.radius * (0.8 + Math.random() * 0.25);
          const px = e.x + Math.cos(a) * r, pz = e.z + Math.sin(a) * r;
          fx.spawn(P.Glow, px, e.y + 0.3 + Math.random() * 0.8, pz, (e.x - px) * 1.6, 0.3, (e.z - pz) * 1.6, 0.6, 0.1, 0.04, 0xd8b0ff, 0x8a4aff, 0.9, true, { drag: 0.2 });
        }
        fx.flash(e.x, e.y + 1.2, e.z, 0xa060ff, 18, 6, 0.5);
        break;
      }
      case 'fuse':
        fx.burst(P.Spark, e.x, e.y + 0.4, e.z, 16, 2.6, 0.5, 0.05, 0xffe0a0, 0xff7a20, true, { up: 1.5, stretch: 0.05 });
        fx.flash(e.x, e.y + 0.8, e.z, 0xffa040, 12, 4, 0.5);
        break;
      case 'roll':
        fx.burst(P.Chip, e.x, e.y - 0.4, e.z, 8, 2, 0.7, 0.07, 0x7a6a58, 0x4a3e32, false, { grav: 10, up: 1.5 });
        fx.burst(P.Smoke, e.x, e.y - 0.4, e.z, 4, 0.8, 1, 0.3, 0x9a9080, 0xc0b8a8, false, { alpha: 0.4 });
        break;
      case 'beacon': {
        this.v.set(e.x, e.y + 0.8, e.z);
        this.v2.set(e.x, e.y + 22, e.z);
        fx.bolt(this.v, this.v2, 0.6, 0.12, 0xffe6a0);
        fx.burst(P.Star, e.x, e.y + 0.8, e.z, 30, 4, 1, 0.16, 0xffffff, 0xffc860, true, { grav: 2 });
        fx.ring(e.tx, e.ty + 0.06, e.tz, 4.6, 1.3, 0xffb060);
        fx.flash(e.x, e.y + 1, e.z, 0xffd080, 40, 10, 0.6);
        this.stage.flash = Math.max(this.stage.flash, 0.3);
        break;
      }
      case 'arc': {
        this.v.set(e.x, e.y, e.z);
        for (const [x, y, z] of e.targets.slice(0, 14)) {
          this.v2.set(x, y, z);
          fx.bolt(this.v, this.v2, 0.25, 0.05);
          fx.burst(P.Spark, x, y, z, 5, 4, 0.3, 0.04, 0xe8f8ff, 0x6ab8ff, true, { stretch: 0.06, drag: 3 });
        }
        fx.flash(e.x, e.y, e.z, 0x8ad0ff, 25, 8, 0.25);
        break;
      }
      case 'lightning': {
        this.v.set(e.x + (Math.random() - 0.5) * 3, e.y + 18, e.z + (Math.random() - 0.5) * 3);
        this.v2.set(e.x, e.y + 0.2, e.z);
        fx.bolt(this.v, this.v2, 0.35, 0.14, 0xd8ecff);
        fx.bolt(this.v, this.v2, 0.3, 0.07, 0xd8ecff);
        fx.burst(P.Spark, e.x, e.y + 0.2, e.z, 24, 7, 0.4, 0.05, 0xffffff, 0x8ad0ff, true, { stretch: 0.08, grav: 6 });
        fx.flash(e.x, e.y + 3, e.z, 0xbfe0ff, 90, 16, 0.35);
        this.stage.flash = Math.max(this.stage.flash, 0.45);
        this.rig.shake(0.4);
        break;
      }
      case 'ignite':
        fx.burst(P.Glow, e.x, e.y + 0.1, e.z, 3, 1, 0.4, 0.25, 0xffc060, 0xff4010, true, { up: 1 });
        break;
      case 'freeze':
        fx.burst(P.Snow, e.x, e.y + 0.2, e.z, 10, 1.4, 0.9, 0.09, 0xffffff, 0xa8e8ff, true, { drag: 2 });
        break;
      default: break;
    }
    this.onEvent?.(e);
  }

  private removed(e: Extract<GameEvent, { type: 'removed' }>): void {
    const fx = this.fx;
    const m = e.material;
    if (/Plank|Beam|Trunk|Root|Crate|Bamboo|Bramble/.test(m)) {
      if (e.burned) {
        fx.burst(P.Smoke, e.x, e.y, e.z, 6, 0.6, 1.8, 0.35, 0x2a2420, 0x4a4440, false, { up: 1, alpha: 0.6 });
        fx.burst(P.Glow, e.x, e.y, e.z, 10, 1.6, 1, 0.07, 0xffa040, 0xff3a10, true, { up: 1.5, grav: -0.5 });
      } else fx.burst(P.Chip, e.x, e.y, e.z, 10, 3, 1.1, 0.09, 0x8a6a42, 0x5a4024, false, { grav: 11, up: 2 });
    } else if (m === 'Leaves') {
      fx.burst(P.Leaf, e.x, e.y, e.z, 12, 1.5, 1.6, 0.14, e.burned ? 0x3a2a1a : 0x5aa040, e.burned ? 0x1a120a : 0x9ad060, false, { grav: 1.5, drag: 1.5 });
      if (e.burned) fx.burst(P.Glow, e.x, e.y, e.z, 12, 1.4, 1.2, 0.07, 0xffa040, 0xff3a10, true, { up: 1.5 });
    } else if (m === 'ThinIce' || m === 'FrostCore') {
      fx.burst(P.Star, e.x, e.y, e.z, 10, 2, 0.7, 0.12, 0xffffff, 0x9ae0ff, true);
      fx.burst(P.Smoke, e.x, e.y, e.z, 4, 0.5, 1.5, 0.3, 0xe8f4ff, 0xffffff, false, { alpha: 0.35, up: 0.4 });
    } else if (m === 'WaterOrb') {
      fx.burst(P.Drop, e.x, e.y, e.z, 30, 4.5, 0.9, 0.1, 0xe0f6ff, 0x6ac0f0, false, { grav: 12, up: 2 });
      fx.ring(e.x, e.y - 0.2, e.z, 2.3, 0.6, 0x9adcff);
    } else if (m === 'Granite' || m === 'GolemStone' || m === 'TitanStone' || m === 'Sandrock' || m === 'Stone' || m === 'Masonry' || m === 'Sandstone') {
      fx.burst(P.Chip, e.x, e.y, e.z, 12, 2.5, 1.2, 0.1, 0x6a645c, 0x3a3630, false, { grav: 12, up: 2 });
      fx.burst(P.Smoke, e.x, e.y, e.z, 5, 0.7, 1.6, 0.4, 0x8a8478, 0xb0a898, false, { alpha: 0.45 });
    } else if (m === 'Levistone' || m === 'Crystal') {
      const c = m === 'Levistone' ? 0x8ae8ff : 0xd08aff;
      fx.burst(P.Star, e.x, e.y, e.z, 26, 4, 1, 0.16, 0xffffff, c, true, { grav: 4 });
      fx.flash(e.x, e.y, e.z, c, 30, 8, 0.4);
      this.rig.shake(0.3);
    } else if (m === 'Grass' || m === 'DryGrass' || m === 'Moss' || m === 'Sand' || m === 'Snow') {
      fx.burst(P.Chip, e.x, e.y + 0.1, e.z, 4, 2, 0.8, 0.08, 0x5a4a30, 0x3a2a18, false, { grav: 10, up: 2 });
    } else if (m === 'Ember' || m === 'FirePot') {
      fx.burst(P.Glow, e.x, e.y, e.z, 8, 1.5, 0.6, 0.08, 0xffb040, 0xff3a10, true, { up: 1 });
    } else if (m === 'Beacon') {
      fx.burst(P.Star, e.x, e.y, e.z, 18, 3, 0.9, 0.12, 0xffffff, 0xffd27a, true, { grav: 6 });
    } else if (m === 'FanBase' || m === 'FanHorn' || m === 'Spring') {
      fx.burst(P.Chip, e.x, e.y, e.z, 10, 2.5, 1.1, 0.09, 0x6a645c, 0x3a3630, false, { grav: 12, up: 2 });
    }
  }

  /** 塔开火：炮口、弩弦、喷嘴 */
  private shot(e: Extract<GameEvent, { type: 'shot' }>): void {
    const fx = this.fx;
    if (e.tool === 'mortar') {
      fx.burst(P.Smoke, e.x, e.y, e.z, 10, 1.4, 1.2, 0.35, 0x8a8478, 0xd0c8bc, false, { up: 1.5, alpha: 0.55 });
      fx.burst(P.Glow, e.x, e.y, e.z, 10, 2.5, 0.25, 0.12, 0xffe0a0, 0xff7a20, true, { up: 2 });
      fx.flash(e.x, e.y + 0.4, e.z, 0xffb060, 25, 6, 0.25);
      this.rig.shake(0.12);
    } else if (e.tool === 'ballista') {
      const dx = e.tx - e.x, dz = e.tz - e.z, len = Math.hypot(dx, dz) || 1;
      fx.burst(P.Spark, e.x, e.y, e.z, 5, 1.2, 0.18, 0.03, 0xfff4e0, 0xc8a070, true, { drag: 4 });
      fx.spawn(P.Spark, e.x, e.y, e.z, (dx / len) * 20, 0, (dz / len) * 20, 0.12, 0.05, 0.02, 0xffffff, 0xffe8c0, 0.7, true, { drag: 0, stretch: 0.25 });
    } else if (e.tool === 'flamer') {
      const dx = e.tx - e.x, dz = e.tz - e.z, len = Math.hypot(dx, dz) || 1;
      for (let i = 0; i < 6; i++) {
        const sp = 4 + Math.random() * 4;
        fx.spawn(P.Glow, e.x + (dx / len) * 0.6, e.y, e.z + (dz / len) * 0.6, (dx / len) * sp + (Math.random() - 0.5), 0.8 + Math.random(), (dz / len) * sp + (Math.random() - 0.5),
          0.35, 0.18, 0.06, 0xffe08a, 0xff4a10, 1, true, { drag: 1.5 });
      }
    }
  }

  /** 持续特效：燃烧点的火焰、带电点的电火花、霜晶的寒气、熔岩、心核与裂隙 */
  private emitters(dt: number, time: number): void {
    const v = this.session.view, fx = this.fx, pm = this.session.pointMat;
    const burning = this.state.burning;
    const step = burning.length > 90 ? burning.length / 90 : 1;
    const cells = new Map<number, { x: number; y: number; z: number; n: number }>();
    for (let f = 0; f < burning.length; f += step) {
      const p = burning[Math.floor(f)]!;
      if (!v.pointAlive[p]) continue;
      v.pointPosition(p, this.pos);
      const shape = v.pointShape(p);
      const mat = pm[p] ?? '';
      let x = this.pos[0]!, y = this.pos[1]!, z = this.pos[2]!;
      let scale = 1, spread = 0.4;
      if (shape.kind === 'box') { y += shape.hy; spread = Math.min(1.0, Math.max(shape.hx, shape.hz) * 1.6); scale = Math.min(1.6, 0.35 + (shape.hx + shape.hz) * 0.6); }
      else { scale = Math.min(2.4, shape.radius * 2.6); spread = shape.radius; y += shape.radius * 0.3; }
      if (mat === 'MeteorRock') scale = 3;
      fx.fire(x, y, z, scale * step, dt, spread);
      const key = Math.floor(x / 2.5) * 1000 + Math.floor(z / 2.5);
      const c = cells.get(key);
      if (c) { c.n++; c.x += x; c.y = Math.max(c.y, y); c.z += z; } else cells.set(key, { x, y, z, n: 1 });
    }
    // 每个格子一盏火光：放在火堆重心、最高火苗上方，避免贴着表面把木构照成白色
    for (const c of cells.values()) fx.light(c.x / c.n, c.y + 1.5, c.z / c.n, FIRE, Math.min(5, 1.4 + c.n * 0.6), 3.5 + Math.min(3, c.n * 0.5));
    for (const p of this.state.charged) {
      if (Math.random() > dt * 6) continue;
      v.pointPosition(p, this.pos);
      fx.burst(P.Spark, this.pos[0]!, this.pos[1]! + 0.1, this.pos[2]!, 2, 3, 0.18, 0.035, 0xffffff, 0x7ac8ff, true, { stretch: 0.05, drag: 4 });
    }
    // 泉眼：水珠从石盆里不停地涌出、落下
    if (v.pointCount !== this.springScan) {
      this.springScan = v.pointCount;
      this.springs.length = 0;
      for (let p = this.session.level.pointCount; p < v.pointCount; p++) if (pm[p] === 'SpringWater') this.springs.push(p);
    }
    for (const p of this.springs) {
      if (!v.pointAlive[p] || Math.random() > dt * 26) continue;
      v.pointPosition(p, this.pos);
      const a = Math.random() * 6.28, sp = 0.6 + Math.random() * 0.9;
      fx.spawn(P.Drop, this.pos[0]!, this.pos[1]! + 0.15, this.pos[2]!, Math.cos(a) * sp, 2.2 + Math.random() * 1.2, Math.sin(a) * sp,
        0.75, 0.05, 0.04, 0xe8f8ff, 0x7ac8f0, 0.8, false, { grav: 9 });
      if (Math.random() < 0.15) fx.ring(this.pos[0]!, this.pos[1]! - 0.28, this.pos[2]!, 2.3, 1.4, 0x7ac8ff);
    }
    // 熔岩
    const lava = this.session.level.liquids;
    if (this.theme.name === 'forge') {
      for (let i = 0; i < 3; i++) {
        const l = lava[Math.floor(Math.random() * lava.length)];
        if (!l || l.kind !== 'lava' || Math.random() > dt * 18) continue;
        fx.spawn(P.Glow, l.x + Math.random(), l.level + 0.05, l.z + Math.random(), 0, 0.8 + Math.random(), 0, 1.4, 0.07, 0.02, 0xffa040, 0xff3a10, 1, true, { drag: 0.2 });
      }
    }
    // 心核
    const h = this.session.level.heart;
    if (Math.random() < dt * 8) {
      const a = Math.random() * 6.28;
      fx.spawn(P.Glow, h.x + Math.cos(a) * 0.9, h.y + 0.6, h.z + Math.sin(a) * 0.9, -Math.cos(a) * 0.2, 0.7, -Math.sin(a) * 0.2, 1.6, 0.08, 0.02, 0x9affea, 0x40c0ff, 0.9, true, { drag: 0.2 });
    }
    fx.light(h.x, h.y + 1.6, h.z, HEART, 10 + Math.sin(time * 3) * 2, 7);
    // 裂隙
    for (const r of this.session.level.rifts) {
      if (Math.random() < dt * 14) {
        const a = Math.random() * 6.28, rad = 1.6 + Math.random();
        const px = r.x + Math.cos(a) * rad, pz = r.z + Math.sin(a) * rad;
        fx.spawn(P.Glow, px, r.y - 0.3 + Math.random() * 0.6, pz, (r.x - px) * 1.2 - Math.sin(a) * 1.5, 0.3, (r.z - pz) * 1.2 + Math.cos(a) * 1.5, 0.9, 0.09, 0.03, 0xc070ff, 0x5020c0, 1, true, { drag: 0.4 });
      }
      fx.light(r.x, r.y + 0.5, r.z, RIFT, 7, 6);
    }
    // 火山口冒烟
    for (const vent of this.decor.vents) {
      if (Math.random() < dt * 5) fx.spawn(P.Smoke, vent.x + (Math.random() - 0.5) * 0.5, vent.y + 1, vent.z + (Math.random() - 0.5) * 0.5, 0.3, 1.6, 0.1, 4, 0.4, 1.6, 0x3a2a24, 0x5a4a44, 0.5, false, { drag: 0.3 });
      if (Math.random() < dt * 9) fx.spawn(P.Glow, vent.x, vent.y + 0.9, vent.z, (Math.random() - 0.5) * 2, 3 + Math.random() * 3, (Math.random() - 0.5) * 2, 1.2, 0.08, 0.03, 0xffb04a, 0xff3a10, 1, true, { grav: 6, drag: 0.2 });
      fx.light(vent.x, vent.y + 1.5, vent.z, FIRE, 8, 7);
    }
    // 雷雨夜的闪电
    if (this.theme.lightning) {
      this.thunder -= dt;
      if (this.thunder <= 0) { this.thunder = 7 + Math.random() * 9; this.stage.flash = Math.max(this.stage.flash, 0.3); this.onEvent?.({ type: 'discovery', key: '__thunder' }); }
    }
    this.weather(dt);
  }

  private weather(dt: number): void {
    const fx = this.fx, t = this.rig.target, w = this.theme.weather;
    const rate = { leaves: 6, dust: 14, snow: 60, rain: 140, motes: 14, embers: 30, sunbeams: 10, spores: 18, petals: 16, stardust: 22 }[w];
    this.weatherAcc += rate * dt;
    const span = this.rig.dist * 0.9;
    while (this.weatherAcc >= 1) {
      this.weatherAcc -= 1;
      const x = t.x + (Math.random() - 0.5) * span * 1.6, z = t.z + (Math.random() - 0.5) * span;
      const y = t.y + 6 + Math.random() * 6;
      switch (w) {
        case 'leaves': fx.spawn(P.Leaf, x, y, z, 1.2, -0.7, 0.3, 9, 0.12, 0.12, 0x8ac050, 0xd8b04a, 0.9, false, { drag: 0.05, spin: 3 }); break;
        case 'petals': fx.spawn(P.Petal, x, y, z, 1.0, -0.6, 0.5, 10, 0.1, 0.1, 0xffb8cc, 0xffe0ea, 0.95, false, { drag: 0.05, spin: 4 }); break;
        case 'snow': fx.spawn(P.Snow, x, y, z, 0.3, -1.1, 0.1, 9, 0.06, 0.06, 0xffffff, 0xe8f4ff, 0.9, false, { drag: 0.02 }); break;
        case 'rain':
          fx.spawn(P.Rain, x, y + 4, z, -1.5, -16, -0.8, 1.1, 0.025, 0.025, 0xa8c8d8, 0xa8c8d8, 0.35, false, { drag: 0, stretch: 0.06 });
          // 萤火虫：贴着水面慢慢飘
          if (Math.random() < 0.06) fx.spawn(P.Glow, x, t.y + 0.4 + Math.random() * 1.2, z, (Math.random() - 0.5) * 0.4, 0.05, (Math.random() - 0.5) * 0.4, 5, 0.06, 0.05, 0xd8ff7a, 0x9aff6a, 1, true, { drag: 0 });
          break;
        case 'dust': fx.spawn(P.Glow, x, t.y + Math.random() * 3, z, 1.4, 0.1, 0.4, 6, 0.05, 0.05, 0xffe0b0, 0xffc890, 0.5, true, { drag: 0.02 }); break;
        case 'motes': fx.spawn(P.Glow, x, t.y + Math.random() * 4, z, 0.2, 0.25, 0.1, 7, 0.05, 0.04, 0xfff6d0, 0xffd8f0, 0.8, true, { drag: 0.02 }); break;
        case 'sunbeams': fx.spawn(P.Glow, x, t.y + Math.random() * 4, z, 0.25, 0.1, 0.15, 8, 0.045, 0.045, 0xffe4a8, 0xffc880, 0.7, true, { drag: 0.01 }); break;
        case 'embers': fx.spawn(P.Glow, x, t.y - 2 + Math.random() * 2, z, 0.3, 1.2, 0.1, 6, 0.05, 0.02, 0xffa040, 0xff3a10, 1, true, { drag: 0.02 }); break;
        case 'spores': fx.spawn(P.Glow, x, t.y + Math.random() * 3, z, 0.1, 0.2, 0.1, 9, 0.05, 0.05, Math.random() < 0.5 ? 0x6ae8ff : 0xff7ad8, 0xffffff, 0.9, true, { drag: 0.01 }); break;
        case 'stardust': fx.spawn(P.Star, x, t.y + Math.random() * 6, z, 0, 0.1, 0, 3, 0.1, 0.02, 0xffffff, 0xb8c8ff, 0.9, true, { drag: 0 }); break;
      }
    }
  }

  frame(dt: number, time: number): void {
    const s = this.session;
    this.shared.uTime.value = time;
    this.stateTimer += dt;
    if (s.tick !== this.lastTick && this.stateTimer > 0.05) {
      this.stateTimer = 0;
      this.lastTick = s.tick;
      this.state.update(s.view, this.defs, dt);
      this.terrain.sync(s.view);
    }
    // 炮塔类部位平滑地转向目标
    for (const d of s.devices) {
      if (d.head === d.point && d.tool !== 'gust') continue;
      const cur = this.aimShown.get(d.head) ?? d.yaw;
      let delta = d.aim - cur;
      delta = Math.atan2(Math.sin(delta), Math.cos(delta));
      const next = cur + delta * Math.min(1, dt * 9);
      this.aimShown.set(d.head, next);
      if (d.tool !== 'gust') this.things.aim.set(d.head, next);
    }
    this.things.update(s.view, s.driver.prev, s.alpha);
    if (s.planning) this.creatures.preview(this.foePreview(), time, s.level.heart.pedestal);
    else this.creatures.update(s, time, this.state.hit);
    this.heart.hp = s.heartHp / s.heartMax;
    this.heart.update(time, dt);
    this.rifts.update(time);
    this.decor.update(time);
    this.overlay.update(time);
    this.emitters(dt, time);
    this.fx.update(dt);
    this.rig.update(dt);
    this.stage.render(time, dt);
  }

  dispose(): void {
    this.off();
    for (const d of [this.terrain, this.things, this.liquids, this.grass, this.creatures, this.fx, this.heart, this.rifts, this.overlay, this.decor]) d.dispose();
    this.textures.dispose();
    this.state.texture.dispose();
  }
}

const FIRE = new Color('#ff8a3a');
const HEART = new Color('#6affe0');
const RIFT = new Color('#a050ff');

function darken(hex: string): string {
  return '#' + new Color(hex).multiplyScalar(0.45).getHexString();
}
