// 交互叠加层：工具落点预览（范围圈、虚影、筑墙线）与敌人当前路线的流光提示。
import {
  AdditiveBlending, BufferAttribute, BufferGeometry, Color, DoubleSide, Group, Mesh, MeshBasicMaterial, RingGeometry,
  type Scene, ShaderMaterial, BoxGeometry, SphereGeometry, Vector3,
} from 'three';
import type { Session } from '../game/session';
import type { ToolId } from '../levels/types';
import { TOOLS } from '../game/kinds';

export class Overlay {
  private ring: Mesh;
  private inner: Mesh;
  private ghost: Mesh;
  private wall = new Group();
  private routes: Mesh;
  private routeMat: ShaderMaterial;
  private version = -1;
  private ghostMat: MeshBasicMaterial;

  constructor(private scene: Scene, private session: Session) {
    this.ring = new Mesh(new RingGeometry(0.9, 1, 64), new MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.7, depthWrite: false, side: DoubleSide }));
    this.ring.rotation.x = -Math.PI / 2;
    this.ring.renderOrder = 30;
    this.inner = new Mesh(new RingGeometry(0, 1, 64), new MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.12, depthWrite: false, side: DoubleSide }));
    this.inner.rotation.x = -Math.PI / 2;
    this.inner.renderOrder = 29;
    this.ghostMat = new MeshBasicMaterial({ color: '#bfe8ff', transparent: true, opacity: 0.35, depthWrite: false, blending: AdditiveBlending });
    this.ghost = new Mesh(new SphereGeometry(0.5, 16, 12), this.ghostMat);
    this.ghost.renderOrder = 31;
    for (const m of [this.ring, this.inner, this.ghost]) { m.visible = false; scene.add(m); }
    scene.add(this.wall);
    this.routeMat = new ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uAlpha: { value: 0.55 } },
      vertexShader: 'attribute float aT; varying float vT; varying float vS; attribute float aS; void main(){ vT = aT; vS = aS; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `uniform float uTime; uniform float uAlpha; varying float vT; varying float vS;
        void main(){
          float dash = smoothstep(0.35, 0.5, fract(vT * 0.9 - uTime * 1.2)) * smoothstep(0.95, 0.7, fract(vT * 0.9 - uTime * 1.2));
          float edge = 1.0 - abs(vS);
          vec3 c = mix(vec3(1.0, 0.35, 0.45), vec3(1.0, 0.75, 0.4), dash);
          gl_FragColor = vec4(c, (0.18 + dash * 0.8) * edge * uAlpha);
        }`,
      transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide,
    });
    this.routes = new Mesh(new BufferGeometry(), this.routeMat);
    this.routes.renderOrder = 8;
    this.routes.frustumCulled = false;
    scene.add(this.routes);
  }

  /** 预览：tool 为空时隐藏 */
  preview(tool: ToolId | null, at: Vector3 | null, ok: boolean, wallFrom?: Vector3 | null): void {
    const show = !!tool && !!at;
    this.ring.visible = this.inner.visible = this.ghost.visible = show;
    this.wall.clear();
    if (!show) return;
    const info = TOOLS[tool!];
    const r = info.radius;
    const color = ok ? new Color('#bff0ff') : new Color('#ff7a6a');
    (this.ring.material as MeshBasicMaterial).color.copy(color);
    (this.inner.material as MeshBasicMaterial).color.copy(color);
    this.ghostMat.color.copy(color);
    this.ring.position.set(at!.x, at!.y + 0.06, at!.z);
    this.ring.scale.setScalar(Math.max(0.5, r));
    this.inner.position.copy(this.ring.position);
    this.inner.scale.copy(this.ring.scale);
    this.ghost.position.set(at!.x, at!.y + 0.5, at!.z);
    const scale = tool === 'meteor' ? 1.8 : tool === 'boulder' ? 1.1 : tool === 'tesla' ? 0.9 : 0.8;
    this.ghost.scale.setScalar(scale);
    if (tool === 'wall' && wallFrom) {
      this.ghost.visible = false;
      const cells = this.session.wallCells(wallFrom.x, wallFrom.z, at!.x, at!.z);
      const yaw = Math.atan2(at!.x - wallFrom.x, at!.z - wallFrom.z);
      for (const [x, z] of cells) {
        const y = this.session.groundAt(x, z, at!.y + 6) ?? at!.y;
        const b = new Mesh(new BoxGeometry(0.96, 0.96, 0.96), this.ghostMat);
        b.position.set(x, y + 0.48, z);
        b.rotation.y = yaw;
        this.wall.add(b);
      }
    }
  }

  update(time: number): void {
    this.routeMat.uniforms.uTime!.value = time;
    const nav = this.session.nav;
    if (nav.version === this.version) return;
    this.version = nav.version;
    // 从每个地面裂隙沿流场画一条带状路线
    const pos: number[] = [], ts: number[] = [], ss: number[] = [];
    for (const rift of this.session.level.rifts) {
      if (rift.air) continue;
      const route = nav.route(Math.floor(rift.x), Math.floor(rift.z), rift.y - 0.6);
      if (route.length < 2) continue;
      const pts = route.map(n => new Vector3(n.x + 0.5, n.y + 0.08, n.z + 0.5));
      // 平滑
      for (let it = 0; it < 2; it++) {
        for (let i = 1; i + 1 < pts.length; i++) pts[i]!.lerp(pts[i - 1]!.clone().add(pts[i + 1]!).multiplyScalar(0.5), 0.5);
      }
      let dist = 0;
      const w = 0.16;
      for (let i = 0; i + 1 < pts.length; i++) {
        const a = pts[i]!, b = pts[i + 1]!;
        const d = new Vector3().subVectors(b, a);
        const len = d.length();
        if (len < 1e-3) continue;
        const side = new Vector3(-d.z, 0, d.x).normalize().multiplyScalar(w);
        const t0 = dist, t1 = dist + len;
        dist = t1;
        const quad = [[a, -1, t0], [b, -1, t1], [b, 1, t1], [a, -1, t0], [b, 1, t1], [a, 1, t0]] as const;
        for (const [p, s, t] of quad) {
          pos.push(p.x + side.x * s, p.y, p.z + side.z * s);
          ts.push(t); ss.push(s);
        }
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
    for (const m of [this.ring, this.inner, this.ghost, this.routes]) { m.removeFromParent(); m.geometry.dispose(); }
    this.wall.removeFromParent();
    void this.scene;
  }
}
