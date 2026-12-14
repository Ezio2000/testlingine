// 交互叠加层：规划阶段的装置虚影（按装置形状）、作用范围、已摆装置的范围圈、鼓风机的风区，
// 以及敌人此刻路线的流光提示（摆一块墙，路线立刻改道）。
import {
  AdditiveBlending, BoxGeometry, BufferGeometry, type CanvasTexture, Color, DoubleSide, FrontSide, Group, Mesh, MeshBasicMaterial,
  RingGeometry, type Scene, SphereGeometry, Sprite, SpriteMaterial,
} from 'three';
import { disposeOwned, geometry, InstanceLayer, pathGeometry, svgTexture } from '@ningine/renderer-three';
import { field, type Clock } from './field';
import { badges } from '../content/badges';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { gustWidth, type Placement, type Preview } from '../contracts';
import type { Picture } from '../picture';
import type { ToolId } from '../catalog';
import { make } from './shapes';
import { models } from './things';

function ghostGeometry(tool: ToolId): BufferGeometry {
  const shapes = badges[tool].outline.map(({ model, position, size, round }) => {
    const spec = model && models[model];
    const g = spec ? make(spec.form, spec.args) : round ? new SphereGeometry(1, 12, 8) : new BoxGeometry();
    return g.scale(...size).translate(...position);
  });
  return shapes.length === 1 ? shapes[0]! : mergeGeometries(shapes.map(geometry.plainGeometry));
}

export class Overlay {
  private readonly rings;
  private readonly ghost;
  private readonly fan;
  private wall = new Group();
  private marks = new Group();
  private routes: Mesh;
  private routeOpacity = { value: 0.55 };
  private version = -1;
  private geos = new Map<ToolId, BufferGeometry>();
  private blocks = new Map<ToolId, BoxGeometry>();
  private wedges = new Map<ToolId, BufferGeometry>();
  private ringGeo = new RingGeometry(0.94, 1, 64);
  /** 每件装置脚下的彩色底环：一眼分清哪些是你的装置、各是什么 */
  private feet: InstanceLayer;
  private footC = new Color();

  constructor(scene: Scene, private source: Picture, clock: Clock = { value: 0 }) {
    for (const tool of Object.keys(badges) as ToolId[]) {
      const spec = badges[tool];
      if (spec.mode === 'line') this.blocks.set(tool, new BoxGeometry(...spec.outline[0]!.size));
      else if (spec.mode === 'aim' && spec.halfWidth != null) this.wedges.set(tool, geometry.strip(source.range(tool), 12, z => gustWidth(spec, z)));
    }
    const base = { transparent: true, depthWrite: false, side: DoubleSide } as const;
    this.rings = [0.93, 0].map((inner, index) => {
      const ring = new Mesh(new RingGeometry(inner, 1, 72), new MeshBasicMaterial({ ...base, opacity: index ? 0.1 : 0.75 }));
      ring.rotation.x = -Math.PI / 2;
      ring.renderOrder = 30 - index;
      return ring;
    });
    const additive = { ...base, blending: AdditiveBlending } as const;
    this.ghost = new Mesh(new BufferGeometry(), new MeshBasicMaterial({ ...additive, side: FrontSide, color: '#bfe8ff', opacity: 0.42 }));
    this.ghost.renderOrder = 31;
    this.fan = new Mesh(this.ringGeo, new MeshBasicMaterial({ ...additive, color: '#f0f8ff', opacity: 0.16 }));
    this.fan.renderOrder = 28;
    for (const m of [...this.rings, this.ghost, this.fan]) { m.visible = false; scene.add(m); }
    scene.add(this.wall, this.marks);
    this.feet = new InstanceLayer(scene, new RingGeometry(0.56, 0.86, 40).rotateX(-Math.PI / 2),
      new MeshBasicMaterial({ ...additive, opacity: 0.95 }), 128, 9);
    const material = field('PATH', clock, { uAlpha: this.routeOpacity });
    this.routes = new Mesh(new BufferGeometry(), material);
    this.routes.renderOrder = 8;
    this.routes.frustumCulled = false;
    scene.add(this.routes);
  }

  bind(source: Picture): void {
    this.source = source;
    this.version = -1;
  }

  private aimWedge(mesh: Mesh, p: Placement, lift: number): void {
    mesh.position.set(p.x, p.y + lift, p.z);
    mesh.rotation.y = p.yaw;
    const { guide = p.tool, width = 1 } = badges[p.tool];
    mesh.geometry = this.wedges.get(guide)!;
    mesh.scale.set(width, 1, this.source.range(p.tool) / this.source.range(guide));
  }

  /** 只绘制已经求解的落点，库存不足或位置非法时显示红色。 */
  preview(result: Preview | null): void {
    for (const ring of this.rings) ring.visible = false;
    this.ghost.visible = this.fan.visible = false;
    this.wall.clear();
    if (!result) return;
    const { placements, blocked } = result;
    const base = placements[0] ?? blocked[0];
    if (!base) return;
    const { tool, x, y, z, yaw } = base;
    const ok = placements.length > 0;
    this.ghost.material.color.set(ok ? '#bff0ff' : '#ff7a6a');
    if (badges[tool].mode === 'line') {
      for (const list of [placements, blocked]) for (const p of list) {
        const b = new Mesh(this.blocks.get(tool)!, list === placements ? this.ghost.material : this.badMat);
        b.position.set(p.x, p.y + 0.02 + b.geometry.parameters.height / 2, p.z);
        b.rotation.y = p.yaw;
        this.wall.add(b);
      }
      return;
    }
    if (!this.geos.has(tool)) this.geos.set(tool, ghostGeometry(tool));
    this.ghost.geometry = this.geos.get(tool)!;
    this.ghost.visible = true;
    this.ghost.position.set(x, y + 0.02, z);
    this.ghost.rotation.y = yaw;
    if (badges[tool].mode === 'aim') {
      this.fan.visible = true;
      this.fan.material.color.set(ok ? '#f0f8ff' : '#ff7a6a');
      this.aimWedge(this.fan, base, badges[tool].lift ?? 0.08);
      return;
    }
    const radius = Math.max(0.5, this.source.range(tool));
    for (const ring of this.rings) {
      ring.visible = true;
      ring.material.color.set(ok ? badges[tool].tint : '#ff7a6a');
      ring.position.set(x, y + 0.06, z);
      ring.scale.setScalar(radius);
    }
  }
  private badMat = new MeshBasicMaterial({ color: '#ff6a5a', transparent: true, opacity: 0.32, depthWrite: false, blending: AdditiveBlending });

  private badges = new Map<ToolId, CanvasTexture>();
  /** 布置阶段每件装置头顶的图标（和装置栏同一套图标），一眼看出哪儿摆了什么 */
  private badge(tool: ToolId): CanvasTexture {
    const cached = this.badges.get(tool);
    if (cached) return cached;
    const { icon, tint } = badges[tool];
    const svg = icon.replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" ');
    const tex = svgTexture(svg, 96, (g, img) => {
      g.beginPath(); g.arc(48, 48, 43, 0, Math.PI * 2);
      g.fillStyle = 'rgba(18, 16, 24, 0.82)'; g.fill();
      g.lineWidth = 6; g.strokeStyle = tint; g.stroke();
      if (img) g.drawImage(img, 18, 18, 60, 60);
    });
    this.badges.set(tool, tex);
    return tex;
  }

  /** 已摆装置的范围圈：布置变化时重建 */
  private updateMarks(): void {
    const s = this.source;
    for (const c of this.marks.children) ((c as Mesh).material as MeshBasicMaterial | SpriteMaterial).dispose();
    this.marks.clear();
    if (!s.planning) return;
    for (const p of s.placements) {
      if (badges[p.tool].mode === 'line') continue;
      const icon = new Sprite(new SpriteMaterial({ map: this.badge(p.tool), sizeAttenuation: false, depthTest: false, transparent: true }));
      icon.position.set(p.x, p.y + badges[p.tool].badge, p.z);
      icon.scale.setScalar(0.034);
      icon.renderOrder = 40;
      this.marks.add(icon);
      const aimed = badges[p.tool].mode === 'aim';
      const mat = new MeshBasicMaterial({ color: badges[p.tool].tint, transparent: true, opacity: aimed ? 0.1 : 0.32, depthWrite: false, side: DoubleSide, blending: AdditiveBlending });
      const m = new Mesh(this.ringGeo, mat);
      if (aimed) {
        this.aimWedge(m, p, 0.07);
      } else {
        m.rotation.x = -Math.PI / 2;
        m.position.set(p.x, p.y + 0.05, p.z);
        m.scale.setScalar(this.source.range(p.tool));
      }
      this.marks.add(m);
    }
  }

  /** 底环：布置阶段按布置画，开战后跟着装置走（被炸飞、被砸毁的就不画了） */
  private updateFeet(time: number): void {
    let n = 0;
    this.source.feet((tool, x, y, z, footprint) => {
      const size = footprint + 0.25;
      if (n >= 128) return;
      const pulse = 1 + Math.sin(time * 2.4 + n * 0.7) * 0.04;
      this.feet.stamp(x, y + 0.04, z, size * pulse, this.footC.set(badges[tool].tint));
      n++;
    });
    this.feet.finish();
  }

  update(time: number): void {
    if (this.source.version !== this.version && (this.source.planning || this.version < 0)) this.updateMarks();
    this.updateFeet(time);
    if (this.source.version === this.version) return;
    this.version = this.source.version;
    const g = pathGeometry(this.source.routes(), 0.22, { lift: 0.08, step: 0.08, miterLimit: 0.6 });
    this.routes.geometry.dispose();
    this.routes.geometry = g;
  }

  set routeAlpha(a: number) { this.routeOpacity.value = a; }

  dispose(): void {
    disposeOwned(...this.rings, this.routes, this.ghost, this.fan, this.wall, this.marks, this.feet,
      this.badMat, this.ringGeo, ...this.blocks.values(), ...this.wedges.values(), ...this.geos.values(), ...this.badges.values());
  }
}
