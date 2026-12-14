// 舞台：WebGL 渲染器、相机、光照、环境贴图、后期（泛光 → 色调映射 → 移轴、调色、暗角、颗粒）。
import {
  NeutralToneMapping, BackSide, Color, DirectionalLight, HalfFloatType, HemisphereLight, Mesh, PCFShadowMap,
  PerspectiveCamera, PMREMGenerator, Scene, ShaderMaterial, SphereGeometry, Vector2, Vector3, WebGLRenderer,
  WebGLRenderTarget, Fog, type Texture,
} from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';

export interface StageTheme {
  /** 天空：天顶、中段、地平线 */
  sky: [string, string, string];
  fog: { color: string; density: number };
  sun: { color: string; intensity: number; elevation: number; azimuth: number };
  hemi: { sky: string; ground: string; intensity: number };
  exposure: number;
  bloom: { strength: number; radius: number; threshold: number };
  grade: { saturation: number; contrast: number; vignette: number; tint: string; lift: number };
  night?: boolean;
  stars?: boolean;
  backdrop: [string, string];
}

export type Quality = 'low' | 'medium' | 'high';

export function detectQuality(): Quality {
  const mobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && innerWidth < 900);
  const cores = navigator.hardwareConcurrency || 4;
  if (mobile) return cores >= 8 ? 'medium' : 'low';
  return cores >= 4 ? 'high' : 'medium';
}

const FINAL = {
  uniforms: {
    tDiffuse: { value: null as Texture | null },
    uRes: { value: new Vector2(1, 1) },
    uTime: { value: 0 },
    uTilt: { value: 1 },
    uFocus: { value: 0.5 },
    uSat: { value: 1.1 },
    uContrast: { value: 1.05 },
    uVignette: { value: 0.35 },
    uTint: { value: new Color(1, 1, 1) },
    uLift: { value: 0 },
    uFlash: { value: 0 },
    uFlashColor: { value: new Color(1, 1, 1) },
    uFade: { value: 0 },
  },
  vertexShader: /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse; uniform vec2 uRes; uniform float uTime, uTilt, uFocus, uSat, uContrast, uVignette, uLift, uFlash, uFade;
    uniform vec3 uTint, uFlashColor;
    varying vec2 vUv;
    float h(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    void main() {
      // 移轴：离画面中央的水平焦带越远越模糊
      float band = abs(vUv.y - uFocus);
      float blur = smoothstep(0.3, 0.8, band) * uTilt * 1.2;
      vec3 col = texture2D(tDiffuse, vUv).rgb;
      if (blur > 0.05) {
        vec3 acc = col; float wsum = 1.0;
        float ang = h(vUv * uRes) * 6.2831;
        for (int i = 0; i < 12; i++) {
          float fi = float(i);
          float r = sqrt((fi + 0.5) / 12.0) * blur;
          float a = ang + fi * 2.39996;
          vec2 off = vec2(cos(a), sin(a)) * r / uRes * 2.2;
          acc += texture2D(tDiffuse, vUv + off).rgb; wsum += 1.0;
        }
        col = acc / wsum;
      }
      // 调色
      col = col * uTint + uLift;
      float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(l), col, uSat);
      col = (col - 0.5) * uContrast + 0.5;
      // 暗角与颗粒
      vec2 q = vUv - 0.5;
      col *= 1.0 - uVignette * smoothstep(0.25, 0.85, length(q * vec2(1.05, 1.25)));
      col += (h(vUv * uRes + uTime * 61.0) - 0.5) * 0.018;
      col = mix(col, uFlashColor, uFlash);
      col = mix(col, vec3(0.02, 0.02, 0.03), uFade);
      gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
    }`,
};

const SKY_VERT = /* glsl */ `varying vec3 vDir; void main() { vDir = normalize(position); vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position = p.xyww; }`;
const SKY_FRAG = /* glsl */ `
  uniform vec3 uTop, uMid, uHorizon, uSunDir, uSunColor; uniform float uStars, uTime;
  varying vec3 vDir;
  float h3(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
  void main() {
    vec3 d = normalize(vDir);
    float t = d.y;
    vec3 col = t > 0.0 ? mix(uMid, uTop, smoothstep(0.0, 0.85, t)) : mix(uMid, uHorizon, smoothstep(0.0, -0.6, t));
    col = mix(col, uHorizon, exp(-abs(t) * 7.0) * 0.6);
    float sun = max(dot(d, uSunDir), 0.0);
    col += uSunColor * (pow(sun, 600.0) * 4.0 + pow(sun, 12.0) * 0.18);
    if (uStars > 0.0) {
      vec3 g = floor(d * 220.0);
      float s = h3(g);
      float tw = 0.6 + 0.4 * sin(uTime * 2.0 + s * 40.0);
      col += vec3(step(0.9965, s) * tw * uStars * smoothstep(-0.2, 0.3, t));
    }
    gl_FragColor = vec4(col, 1.0);
  }`;

const BACK_FRAG = /* glsl */ `
  uniform vec3 uTop, uBottom, uGlow; uniform vec2 uRes; uniform float uStars, uTime;
  varying vec3 vDir;
  float h3(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
  void main() {
    vec2 uv = gl_FragCoord.xy / uRes;
    vec3 col = mix(uBottom, uTop, smoothstep(-0.1, 1.05, uv.y));
    vec2 q = (uv - vec2(0.5, 0.52)) * vec2(uRes.x / uRes.y, 1.0);
    col += uGlow * exp(-dot(q, q) * 3.0) * 0.22;
    if (uStars > 0.0) {
      vec3 d = normalize(vDir);
      vec3 gp = d * 520.0;
      vec3 cell = floor(gp);
      vec3 f = fract(gp) - 0.5;
      float s = h3(cell);
      float tw = 0.55 + 0.45 * sin(uTime * 2.0 + s * 40.0);
      col += vec3(0.9, 0.92, 1.0) * step(0.985, s) * exp(-dot(f, f) * 26.0) * tw * uStars * (1.0 + step(0.997, s) * 2.0);
      col += vec3(0.6, 0.5, 1.0) * pow(max(0.0, 1.0 - abs(uv.y - 0.7 - sin(uv.x * 5.0 + uTime * 0.1) * 0.06) * 6.0), 3.0) * 0.12 * uStars;
    }
    gl_FragColor = vec4(col, 1.0);
  }`;

export class Stage {
  readonly renderer: WebGLRenderer;
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(30, 1, 0.5, 400);
  readonly sunDirection = new Vector3();
  readonly sun = new DirectionalLight(0xffffff, 3);
  readonly hemi = new HemisphereLight(0xffffff, 0x444444, 1);
  readonly sky: Mesh<SphereGeometry, ShaderMaterial>;
  readonly back: Mesh<SphereGeometry, ShaderMaterial>;
  readonly composer: EffectComposer;
  readonly bloom: UnrealBloomPass;
  readonly final: ShaderPass;
  private pmrem: PMREMGenerator;
  private envTarget?: WebGLRenderTarget;
  private size = new Vector2();
  flash = 0;
  fade = 0;
  private fogCenter = new Vector3();
  private fogSpan = 30;
  private fogReach = 2.8;
  private tiltValue = 0.55;
  /** 移轴模糊强度，低画质时固定关闭 */
  get tilt(): number { return this.tiltValue; }
  set tilt(v: number) { this.tiltValue = v; this.final.uniforms.uTilt!.value = this.quality === 'low' ? 0 : v; }

  constructor(readonly canvas: HTMLCanvasElement, readonly quality: Quality) {
    this.renderer = new WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false });
    const r = this.renderer;
    r.toneMapping = NeutralToneMapping;
    r.shadowMap.enabled = quality !== 'low';
    r.shadowMap.type = PCFShadowMap;
    this.pmrem = new PMREMGenerator(r);
    this.scene.add(this.sun, this.sun.target, this.hemi);
    this.sun.castShadow = quality !== 'low';
    const map = quality === 'high' ? 4096 : 2048;
    this.sun.shadow.mapSize.set(map, map);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.025;
    this.sun.shadow.radius = 3;
    this.sky = new Mesh(new SphereGeometry(300, 32, 16), new ShaderMaterial({
      vertexShader: SKY_VERT, fragmentShader: SKY_FRAG, side: BackSide, depthWrite: false,
      uniforms: {
        uTop: { value: new Color() }, uMid: { value: new Color() }, uHorizon: { value: new Color() },
        uSunDir: { value: new Vector3(0, 1, 0) }, uSunColor: { value: new Color() }, uStars: { value: 0 }, uTime: { value: 0 },
      },
    }));
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -10;
    // 画面背景用屏幕空间渐变；方向渐变的天空只用来生成环境贴图
    this.back = new Mesh(new SphereGeometry(300, 16, 8), new ShaderMaterial({
      vertexShader: SKY_VERT, fragmentShader: BACK_FRAG, side: BackSide, depthWrite: false,
      uniforms: { uTop: { value: new Color() }, uBottom: { value: new Color() }, uGlow: { value: new Color() }, uRes: { value: new Vector2(1, 1) }, uStars: { value: 0 }, uTime: { value: 0 } },
    }));
    this.back.frustumCulled = false;
    this.back.renderOrder = -10;
    this.scene.add(this.back);

    const samples = quality === 'high' ? 4 : quality === 'medium' ? 2 : 0;
    const rt = new WebGLRenderTarget(1, 1, { type: HalfFloatType, samples });
    this.composer = new EffectComposer(r, rt);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new Vector2(256, 256), 0.4, 0.6, 0.9);
    if (quality !== 'low') this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.final = new ShaderPass(FINAL);
    this.composer.addPass(this.final);
  }

  setTheme(theme: StageTheme, center: Vector3, span: number): void {
    const s = this.sky.material.uniforms;
    (s.uTop!.value as Color).set(theme.sky[0]);
    (s.uMid!.value as Color).set(theme.sky[1]);
    (s.uHorizon!.value as Color).set(theme.sky[2]);
    s.uStars!.value = theme.stars ? 1 : 0;
    const b = this.back.material.uniforms;
    (b.uTop!.value as Color).set(theme.backdrop[0]);
    (b.uBottom!.value as Color).set(theme.backdrop[1]);
    (b.uGlow!.value as Color).set(theme.sun.color);
    b.uStars!.value = theme.stars ? 1 : 0;
    const el = theme.sun.elevation * Math.PI / 180, az = theme.sun.azimuth * Math.PI / 180;
    const dir = this.sunDirection.set(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az));
    (s.uSunDir!.value as Vector3).copy(dir);
    (s.uSunColor!.value as Color).set(theme.sun.color);
    this.sun.color.set(theme.sun.color);
    this.sun.intensity = theme.sun.intensity;
    this.sun.position.copy(center).addScaledVector(dir, span * 1.5);
    this.sun.target.position.copy(center);
    const cam = this.sun.shadow.camera;
    cam.left = -span * 0.75; cam.right = span * 0.75; cam.top = span * 0.75; cam.bottom = -span * 0.75;
    cam.near = 1; cam.far = span * 3.2;
    cam.updateProjectionMatrix();
    this.hemi.color.set(theme.hemi.sky);
    this.hemi.groundColor.set(theme.hemi.ground);
    this.hemi.intensity = theme.hemi.intensity;
    // 线性雾：起点在镜头与沙盘之间，沙盘本身几乎不受影响，只给远处一点空气感（每帧按镜头距离更新）
    this.scene.fog = new Fog(new Color(theme.fog.color), 10, 100);
    this.fogCenter.copy(center);
    this.fogSpan = span;
    this.fogReach = 2.8 / Math.sqrt(Math.max(0.4, theme.fog.density / 0.006));
    this.renderer.toneMappingExposure = theme.exposure;
    this.bloom.strength = theme.bloom.strength;
    this.bloom.radius = theme.bloom.radius;
    this.bloom.threshold = theme.bloom.threshold;
    const f = this.final.uniforms;
    f.uSat!.value = theme.grade.saturation;
    f.uContrast!.value = theme.grade.contrast;
    f.uVignette!.value = theme.grade.vignette;
    (f.uTint!.value as Color).set(theme.grade.tint);
    f.uLift!.value = theme.grade.lift;
    f.uTilt!.value = this.quality === 'low' ? 0 : this.tilt;
    // 环境贴图：用天空本身生成
    this.envTarget?.dispose();
    const envScene = new Scene();
    envScene.add(this.sky);
    this.envTarget = this.pmrem.fromScene(envScene, 0.04);
    envScene.remove(this.sky);
    this.scene.environment = this.envTarget.texture;
    this.scene.environmentIntensity = theme.night ? 0.35 : 0.6;
  }

  /** 动态分辨率：帧时间长时降低渲染倍率，有余量时再升回来 */
  private scale = 1;
  private frameAvg = 16;
  private calm = 0;
  private w = 1;
  private h = 1;
  adaptive = true;
  adapt(dt: number): void {
    if (!this.adaptive) return;
    this.frameAvg += (dt * 1000 - this.frameAvg) * 0.05;
    this.calm += dt;
    if (this.calm < 1.5) return;
    if (this.frameAvg > 30 && this.scale > 0.55) {
      this.scale = Math.max(0.55, this.scale * 0.85);
      this.calm = 0;
      this.resize(this.w, this.h);
    } else if (this.frameAvg < 17 && this.scale < 1 && this.calm > 5) {
      this.scale = Math.min(1, this.scale * 1.1);
      this.calm = 0;
      this.resize(this.w, this.h);
    }
  }

  resize(width: number, height: number): void {
    this.w = width; this.h = height;
    const dpr = Math.min(devicePixelRatio || 1, this.quality === 'high' ? 1.75 : this.quality === 'medium' ? 1.3 : 1) * this.scale;
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(width, height, false);
    this.composer.setPixelRatio(dpr);
    this.composer.setSize(width, height);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.size.set(width * dpr, height * dpr);
    (this.final.uniforms.uRes!.value as Vector2).copy(this.size);
    (this.back.material.uniforms.uRes!.value as Vector2).copy(this.size);
    this.bloom.resolution.set(width * dpr / 2, height * dpr / 2);
  }

  render(time: number, dt: number): void {
    this.adapt(dt);
    const fog = this.scene.fog;
    if (fog && 'near' in fog) {
      const d = this.camera.position.distanceTo(this.fogCenter);
      fog.near = d - this.fogSpan * 0.25;
      fog.far = d + this.fogSpan * this.fogReach;
    }
    this.back.material.uniforms.uTime!.value = time;
    this.back.position.copy(this.camera.position);
    const f = this.final.uniforms;
    f.uTime!.value = time;
    this.flash = Math.max(0, this.flash - dt * 3.5);
    f.uFlash!.value = this.flash * 0.55;
    f.uFade!.value = this.fade;
    this.composer.render(dt);
  }

  dispose(): void {
    this.envTarget?.dispose();
    this.pmrem.dispose();
    for (const mesh of [this.sky, this.back]) {
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
    this.sun.dispose();
    for (const pass of this.composer.passes) pass.dispose();
    if (this.quality === 'low') this.bloom.dispose();
    this.composer.dispose();
    this.renderer.dispose();
  }
}
