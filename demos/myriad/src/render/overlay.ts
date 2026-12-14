// 交互叠加层：规划阶段的装置虚影（按装置形状）、作用范围、已摆装置的范围圈、鼓风机的风区，
// 以及敌人此刻路线的流光提示（摆一块墙，路线立刻改道）。
import {
  AdditiveBlending, BoxGeometry, BufferAttribute, BufferGeometry, CanvasTexture, Color, DoubleSide, Group, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial,
  RingGeometry, type Scene, ShaderMaterial, SphereGeometry, Sprite, SpriteMaterial, SRGBColorSpace, Vector3,
} from 'three';
import { TRANSFORM_STRIDE } from '@ningine/core';
import { TOOL_ICONS } from '../ui/icons';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Session } from '../game/session';
import type { ToolId } from '../levels/types';
import { mainPart } from '../game/devices';
import { TOOLS } from '../game/kinds';
import * as S from './shapes';

/** 每种装置作用范围的颜色 */
const TINT: Record<ToolId, string> = {
  wall: '#e8dcc8', keg: '#ff8a4a', ember: '#ffb04a', boulder: '#d8cbb8', frost: '#8ae8ff',
  tesla: '#9ad8ff', water: '#5ac8ff', bramble: '#9ae07a', gust: '#f0f8ff', meteor: '#ffd27a',
  ballista: '#ffe0a0', mortar: '#ff9a6a', flamer: '#ff7a3a', pad: '#ffd040', well: '#c08aff',
};

/** 装置顶上的图标徽章离地多高 */
const BADGE_Y: Record<ToolId, number> = {
  wall: 1.4, keg: 1.25, ember: 1.15, boulder: 1.6, frost: 1.65, tesla: 2.3, water: 1.3, bramble: 1.2, gust: 1.45, meteor: 2.05,
  ballista: 2.0, mortar: 1.95, flamer: 2.05, pad: 0.75, well: 1.8,
};

/** 装置虚影的几何体（原点在地面） */
function ghostGeometry(tool: ToolId): BufferGeometry {
  const at = (g: BufferGeometry, sx: number, sy: number, sz: number, y: number) => { g.scale(sx, sy, sz); g.translate(0, y, 0); return g; };
  switch (tool) {
    case 'wall': return at(new BoxGeometry(1, 1, 1), 0.96, 0.96, 0.96, 0.48);
    case 'keg': return at(S.barrel(), 0.54, 0.72, 0.54, 0.36);
    case 'ember': return at(S.pot(), 0.5, 0.6, 0.5, 0.3);
    case 'boulder': return at(S.boulder(3), 0.55, 0.55, 0.55, 0.56);
    case 'frost': return at(S.crystals(4, 6), 0.78, 1.19, 0.78, 0.55);
    case 'tesla': return mergeGeometries([
      at(new BoxGeometry(1, 1, 1), 0.84, 0.3, 0.84, 0.15), at(new BoxGeometry(1, 1, 1), 0.2, 1, 0.2, 0.8), at(new SphereGeometry(1, 12, 8), 0.26, 0.26, 0.26, 1.5),
    ].map(g => g.toNonIndexed()));
    case 'water': return mergeGeometries([at(S.basin(), 0.88, 0.44, 0.88, 0.22), at(new SphereGeometry(1, 12, 8).toNonIndexed(), 0.24, 0.24, 0.24, 0.5)]
      .map(g => { for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k); return g; }));
    case 'bramble': return at(S.bramble(3), 0.42, 0.36, 0.42, 0.34);
    case 'gust': {
      const base = at(new BoxGeometry(1, 1, 1), 0.84, 0.4, 0.84, 0.2).toNonIndexed();
      const horn = S.horn(); horn.scale(0.6, 0.52, 0.76); horn.translate(0, 0.66, 0.08);
      for (const g of [base, horn]) for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
      return mergeGeometries([base, horn]);
    }
    case 'meteor': return at(S.crystals(17, 6), 0.72, 1.5, 0.72, 0.75);
    case 'ballista': case 'mortar': case 'flamer': {
      const base = tool === 'mortar' ? at(new BoxGeometry(1, 1, 1), 1.08, 0.64, 1.08, 0.32).toNonIndexed()
        : at(new BoxGeometry(1, 1, 1), 0.92, tool === 'ballista' ? 1.1 : 0.88, 0.92, tool === 'ballista' ? 0.55 : 0.44).toNonIndexed();
      const head = tool === 'ballista' ? at(S.crossbow(), 1, 0.36, 1.16, 1.3) : tool === 'mortar' ? at(S.mortarBarrel(), 0.76, 0.76, 0.76, 1.02) : at(S.tank(), 0.76, 0.72, 1, 1.24);
      for (const g of [base, head]) for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
      return mergeGeometries([base, head]);
    }
    case 'pad': return at(S.pad(), 1, 0.14, 1, 0.07);
    case 'well': return at(S.crystals(29, 4), 0.9, 1.24, 0.9, 0.62);
  }
}

/** 鼓风机的风区：从风口往前张开的扇形（局部 +z） */
function wedge(length: number): BufferGeometry {
  const pos: number[] = [];
  const n = 12;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * length, b = ((i + 1) / n) * length;
    const wa = 0.7 + a * 0.32, wb = 0.7 + b * 0.32;
    pos.push(-wa, 0, a, wa, 0, a, wb, 0, b, -wa, 0, a, wb, 0, b, -wb, 0, b);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  return g;
}

export class Overlay {
  private ring: Mesh;
  private inner: Mesh;
  private ghost: Mesh;
  private ghostTool: ToolId | null = null;
  private fan: Mesh;
  private wall = new Group();
  private marks = new Group();
  private marksVersion = -1;
  private routes: Mesh;
  private routeMat: ShaderMaterial;
  private version = -1;
  private ghostMat: MeshBasicMaterial;
  private fanMat: MeshBasicMaterial;
  private geos = new Map<ToolId, BufferGeometry>();
  private wallGeo = new BoxGeometry(0.96, 0.96, 0.96);
  private wedgeGeo: BufferGeometry;
  private range(tool: ToolId): number {
    const { range, prefab: name } = TOOLS[tool], defs = this.session.defs;
    if (range !== undefined) return typeof range === 'number' ? range : defs.nearbyRule(range).radius;
    const prefab = defs.project.prefabs[name]!;
    return prefab.points[mainPart(prefab.parts)]!.initial!.values[defs.attr.TriggerRadius]!;
  }
  private ringGeo = new RingGeometry(0.94, 1, 64);
  /** 是否显示已摆装置的范围圈（规划阶段） */
  showMarks = false;
  /** 每件装置脚下的彩色底环：一眼分清哪些是你的装置、各是什么 */
  private feet: InstancedMesh;
  private footM = new Matrix4();
  private footC = new Color();

  constructor(private scene: Scene, private session: Session) {
    this.wedgeGeo = wedge(this.range('gust'));
    this.ring = new Mesh(new RingGeometry(0.93, 1, 72), new MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.75, depthWrite: false, side: DoubleSide }));
    this.ring.rotation.x = -Math.PI / 2;
    this.ring.renderOrder = 30;
    this.inner = new Mesh(new RingGeometry(0, 1, 72), new MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.1, depthWrite: false, side: DoubleSide }));
    this.inner.rotation.x = -Math.PI / 2;
    this.inner.renderOrder = 29;
    this.ghostMat = new MeshBasicMaterial({ color: '#bfe8ff', transparent: true, opacity: 0.42, depthWrite: false, blending: AdditiveBlending });
    this.ghost = new Mesh(new BufferGeometry(), this.ghostMat);
    this.ghost.renderOrder = 31;
    this.fanMat = new MeshBasicMaterial({ color: '#f0f8ff', transparent: true, opacity: 0.16, depthWrite: false, side: DoubleSide, blending: AdditiveBlending });
    this.fan = new Mesh(this.wedgeGeo, this.fanMat);
    this.fan.renderOrder = 28;
    for (const m of [this.ring, this.inner, this.ghost, this.fan]) { m.visible = false; scene.add(m); }
    scene.add(this.wall, this.marks);
    this.feet = new InstancedMesh(new RingGeometry(0.56, 0.86, 40).rotateX(-Math.PI / 2),
      new MeshBasicMaterial({ transparent: true, opacity: 0.95, depthWrite: false, side: DoubleSide, blending: AdditiveBlending }), 128);
    this.feet.frustumCulled = false;
    this.feet.renderOrder = 9;
    this.feet.count = 0;
    scene.add(this.feet);
    this.routeMat = new ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uAlpha: { value: 0.55 } },
      vertexShader: 'attribute float aT; varying float vT; varying float vS; attribute float aS; void main(){ vT = aT; vS = aS; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `uniform float uTime; uniform float uAlpha; varying float vT; varying float vS;
        void main(){
          float lane = abs(vS);
          float phase = fract(vT * 0.78 - uTime * 0.85 + lane * 0.24);
          float arrow = smoothstep(0.36, 0.42, phase) * (1.0 - smoothstep(0.59, 0.65, phase));
          vec3 fill = mix(vec3(0.94, 0.24, 0.16), vec3(1.0, 0.96, 0.71), arrow);
          vec3 color = mix(fill, vec3(0.19, 0.045, 0.08), smoothstep(0.68, 0.82, lane));
          gl_FragColor = vec4(color, (1.0 - smoothstep(0.88, 1.0, lane)) * uAlpha);
        }`,
      transparent: true, depthWrite: false, side: DoubleSide,
    });
    this.routes = new Mesh(new BufferGeometry(), this.routeMat);
    this.routes.renderOrder = 8;
    this.routes.frustumCulled = false;
    scene.add(this.routes);
  }

  bind(session: Session): void {
    this.session = session;
    this.version = -1;
    this.marksVersion = -1;
  }

  private geometry(tool: ToolId): BufferGeometry {
    let g = this.geos.get(tool);
    if (!g) { g = ghostGeometry(tool); this.geos.set(tool, g); }
    return g;
  }

  /**
   * 摆放预览：tool 为空时隐藏。from 是拖动的起点（石垒的起点、鼓风机的位置），at 是指针所在。
   * 鼓风机：from 处是机身，朝 at 的方向吹。
   */
  preview(tool: ToolId | null, at: Vector3 | null, ok: boolean, from?: Vector3 | null): void {
    const show = !!tool && !!at;
    this.ring.visible = this.inner.visible = this.ghost.visible = show;
    this.fan.visible = false;
    this.wall.clear();
    if (!show) return;
    const info = TOOLS[tool!];
    const color = new Color(ok ? '#bff0ff' : '#ff7a6a');
    (this.ring.material as MeshBasicMaterial).color.copy(ok ? new Color(TINT[tool!]) : color);
    (this.inner.material as MeshBasicMaterial).color.copy(ok ? new Color(TINT[tool!]) : color);
    this.ghostMat.color.copy(color);
    this.fanMat.color.copy(ok ? new Color('#f0f8ff') : color);
    if (this.ghostTool !== tool) { this.ghost.geometry = this.geometry(tool!); this.ghostTool = tool; }
    const base = info.mode === 'aim' && from ? from : at!;
    this.ghost.position.set(base.x, base.y + 0.02, base.z);
    this.ghost.rotation.set(0, 0, 0);
    this.ring.position.set(base.x, base.y + 0.06, base.z);
    this.ring.scale.setScalar(Math.max(0.5, this.range(tool!)));
    this.inner.position.copy(this.ring.position);
    this.inner.scale.copy(this.ring.scale);
    if (tool === 'pad') {
      this.ring.visible = this.inner.visible = false;
      const yaw = from ? Math.atan2(at!.x - from.x, at!.z - from.z) : this.defaultYaw;
      this.ghost.rotation.y = yaw;
      this.fan.visible = true;
      this.fan.position.set(base.x, base.y + 0.1, base.z);
      this.fan.rotation.set(0, yaw, 0);
      this.fan.scale.set(0.45, 1, this.range('pad') / this.range('gust'));
    }
    if (tool === 'gust') {
      this.ring.visible = this.inner.visible = false;
      const yaw = from ? Math.atan2(at!.x - from.x, at!.z - from.z) : this.defaultYaw;
      this.ghost.rotation.y = yaw;
      this.fan.visible = true;
      this.fan.position.set(base.x, base.y + 0.08, base.z);
      this.fan.rotation.set(0, yaw, 0);
      this.fan.scale.set(1, 1, 1);
    }
    if (tool === 'wall' && from) {
      this.ghost.visible = false;
      this.ring.visible = this.inner.visible = false;
      const cells = this.session.wallCells(from.x, from.z, at!.x, at!.z);
      const yaw = Math.atan2(at!.x - from.x, at!.z - from.z);
      for (const [x, z] of cells) {
        const y = this.session.groundAt(x, z, at!.y + 6) ?? at!.y;
        const good = this.session.canPlace('wall', x, y, z);
        const b = new Mesh(this.wallGeo, good ? this.ghostMat : this.badMat);
        b.position.set(x, y + 0.5, z);
        b.rotation.y = yaw;
        this.wall.add(b);
      }
    }
  }
  private badMat = new MeshBasicMaterial({ color: '#ff6a5a', transparent: true, opacity: 0.32, depthWrite: false, blending: AdditiveBlending });
  /** 点按放下鼓风机时的默认朝向（由界面按镜头方向设定） */
  defaultYaw = 0;

  private badges = new Map<ToolId, CanvasTexture>();
  /** 布置阶段每件装置头顶的图标（和装置栏同一套图标），一眼看出哪儿摆了什么 */
  private badge(tool: ToolId): CanvasTexture {
    let t = this.badges.get(tool);
    if (t) return t;
    const c = document.createElement('canvas');
    c.width = c.height = 96;
    const g = c.getContext('2d')!;
    const tex = new CanvasTexture(c);
    tex.colorSpace = SRGBColorSpace;
    const draw = (img?: HTMLImageElement) => {
      g.clearRect(0, 0, 96, 96);
      g.beginPath(); g.arc(48, 48, 43, 0, Math.PI * 2);
      g.fillStyle = 'rgba(18, 16, 24, 0.82)'; g.fill();
      g.lineWidth = 6; g.strokeStyle = TINT[tool]; g.stroke();
      if (img) g.drawImage(img, 18, 18, 60, 60);
      tex.needsUpdate = true;
    };
    draw();
    const img = new Image();
    img.onload = () => draw(img);
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(TOOL_ICONS[tool].replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" '));
    this.badges.set(tool, tex);
    return tex;
  }

  /** 已摆装置的范围圈：布置变化时重建 */
  private updateMarks(): void {
    const s = this.session;
    const version = this.showMarks ? s.planVersion : -2;
    if (version === this.marksVersion) return;
    this.marksVersion = version;
    for (const c of this.marks.children) ((c as Mesh).material as MeshBasicMaterial | SpriteMaterial).dispose();
    this.marks.clear();
    if (!this.showMarks) return;
    for (const p of s.placements) {
      if (p.tool === 'wall') continue;
      const icon = new Sprite(new SpriteMaterial({ map: this.badge(p.tool), sizeAttenuation: false, depthTest: false, transparent: true }));
      icon.position.set(p.x, p.y + BADGE_Y[p.tool], p.z);
      icon.scale.setScalar(0.034);
      icon.renderOrder = 40;
      this.marks.add(icon);
      const mat = new MeshBasicMaterial({ color: TINT[p.tool], transparent: true, opacity: p.tool === 'gust' || p.tool === 'pad' ? 0.1 : 0.32, depthWrite: false, side: DoubleSide, blending: AdditiveBlending });
      if (p.tool === 'gust' || p.tool === 'pad') {
        const m = new Mesh(this.wedgeGeo, mat);
        m.position.set(p.x, p.y + 0.07, p.z);
        m.rotation.y = p.yaw;
        if (p.tool === 'pad') m.scale.set(0.45, 1, this.range('pad') / this.range('gust'));
        this.marks.add(m);
        continue;
      }
      const m = new Mesh(this.ringGeo, mat);
      m.rotation.x = -Math.PI / 2;
      m.position.set(p.x, p.y + 0.05, p.z);
      m.scale.setScalar(this.range(p.tool));
      this.marks.add(m);
    }
  }

  /** 底环：布置阶段按布置画，开战后跟着装置走（被炸飞、被砸毁的就不画了） */
  private updateFeet(time: number): void {
    const s = this.session, v = s.view, t = v.transforms;
    let n = 0;
    const put = (tool: ToolId, x: number, y: number, z: number, size: number) => {
      if (n >= 128) return;
      const pulse = 1 + Math.sin(time * 2.4 + n * 0.7) * 0.04;
      this.footM.makeScale(size * pulse, 1, size * pulse).setPosition(x, y + 0.04, z);
      this.feet.setMatrixAt(n, this.footM);
      this.feet.setColorAt(n, this.footC.set(TINT[tool]));
      n++;
    };
    if (s.planning) {
      for (const p of s.placements) if (p.tool !== 'wall') put(p.tool, p.x, p.y, p.z, TOOLS[p.tool].size + 0.25);
    } else {
      for (const d of s.devices) {
        if (d.tool === 'wall' || d.spent || !v.pointAlive[d.point]) continue;
        const i = v.pointObject[d.point]! * TRANSFORM_STRIDE;
        put(d.tool, t[i]!, t[i + 1]!, t[i + 2]!, TOOLS[d.tool].size + 0.25);
      }
    }
    this.feet.count = n;
    this.feet.instanceMatrix.needsUpdate = true;
    if (this.feet.instanceColor) this.feet.instanceColor.needsUpdate = true;
  }

  update(time: number): void {
    this.routeMat.uniforms.uTime!.value = time;
    this.updateMarks();
    this.updateFeet(time);
    const nav = this.session.nav;
    if (nav.version === this.version) return;
    this.version = nav.version;
    // 从每个地面裂隙沿流场画一条带状路线
    const pos: number[] = [], ts: number[] = [], ss: number[] = [];
    for (const rift of this.session.level.rifts) {
      if (rift.air) continue;
      const route = nav.route(Math.floor(rift.x), Math.floor(rift.z), rift.y - 0.6);
      if (route.length < 2) continue;
      // 在台阶边缘升到较高表面，转弯处两段共用同一对边顶点。
      const pts: Vector3[] = [];
      for (const node of route) {
        const p = new Vector3(node.x + 0.5, node.y + 0.08, node.z + 0.5);
        const prev = pts.at(-1);
        if (prev && Math.abs(prev.y - p.y) > 0.08) {
          const edge = prev.clone().lerp(p, 0.5);
          edge.y = Math.max(prev.y, p.y);
          pts.push(edge);
        }
        pts.push(p);
      }
      const sides = pts.slice(1).map((b, i) => {
        const a = pts[i]!;
        return new Vector3(a.z - b.z, 0, b.x - a.x).normalize();
      });
      const offsets = pts.map((_, i) => {
        const before = sides[i - 1] ?? sides[0]!, after = sides[i] ?? before;
        const normal = before.clone().add(after).normalize();
        return normal.multiplyScalar(0.22 / Math.max(0.6, normal.dot(after)));
      });
      let dist = 0;
      for (let i = 0; i + 1 < pts.length; i++) {
        const end = dist + pts[i]!.distanceTo(pts[i + 1]!);
        for (const [index, side] of [[i, -1], [i + 1, -1], [i + 1, 1], [i, -1], [i + 1, 1], [i, 1]] as const) {
          const p = pts[index]!, offset = offsets[index]!;
          pos.push(p.x + offset.x * side, p.y, p.z + offset.z * side);
          ts.push(index === i ? dist : end);
          ss.push(side);
        }
        dist = end;
      }
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
    g.setAttribute('aT', new BufferAttribute(new Float32Array(ts), 1));
    g.setAttribute('aS', new BufferAttribute(new Float32Array(ss), 1));
    this.routes.geometry.dispose();
    this.routes.geometry = g;
  }

  set routeAlpha(a: number) { this.routeMat.uniforms.uAlpha!.value = a; }

  dispose(): void {
    for (const m of [this.ring, this.inner, this.routes]) { m.removeFromParent(); m.geometry.dispose(); }
    this.ghost.removeFromParent();
    this.fan.removeFromParent();
    for (const g of this.geos.values()) g.dispose();
    for (const t of this.badges.values()) t.dispose();
    this.wallGeo.dispose(); this.wedgeGeo.dispose(); this.ringGeo.dispose();
    this.wall.removeFromParent();
    this.marks.removeFromParent();
    this.feet.removeFromParent();
    this.feet.geometry.dispose();
    (this.feet.material as MeshBasicMaterial).dispose();
    void this.scene;
  }
}
