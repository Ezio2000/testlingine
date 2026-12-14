import { type Object3D, PerspectiveCamera, PMREMGenerator, Scene, WebGLRenderer, type WebGLRendererParameters, type WebGLRenderTarget } from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';

/** 默认直绘，按需开启后处理。业务方拥有自行加入场景的几何体和材质。 */
export class RenderStage {
  readonly scene = new Scene();
  readonly renderer: WebGLRenderer;
  private pipeline?: EffectComposer;
  private environment?: WebGLRenderTarget;
  private pmrem?: PMREMGenerator;

  constructor(readonly canvas: HTMLCanvasElement, readonly camera = new PerspectiveCamera(),
    options: Omit<WebGLRendererParameters, 'canvas'> = {}) {
    this.renderer = new WebGLRenderer({ ...options, canvas });
  }

  /** 从未挂载的天空对象生成环境光，替换和销毁舞台时释放旧贴图。 */
  bakeEnvironment(sky: Object3D, blur = 0): void {
    if (sky.parent) throw new Error('环境贴图源已挂载');
    const scene = new Scene();
    scene.add(sky);
    try {
      this.pmrem ??= new PMREMGenerator(this.renderer);
      const map = this.pmrem.fromScene(scene, blur);
      this.environment?.dispose();
      this.environment = map;
      this.scene.environment = map.texture;
    } finally {
      scene.remove(sky);
    }
  }

  /** 仅首次创建管线时指定目标。管线接管目标和加入的 pass。 */
  postprocess(target?: WebGLRenderTarget): EffectComposer {
    if (!this.pipeline) {
      this.pipeline = new EffectComposer(this.renderer, target);
      this.pipeline.addPass(new RenderPass(this.scene, this.camera));
    }
    return this.pipeline;
  }

  resize(width: number, height: number, pixelRatio = 1): void {
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(width, height, false);
    this.pipeline?.setPixelRatio(pixelRatio);
    this.pipeline?.setSize(width, height);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  draw(dt = 0): void {
    if (this.pipeline) this.pipeline.render(dt);
    else this.renderer.render(this.scene, this.camera);
  }

  dispose(): void {
    if (this.pipeline) {
      for (const pass of this.pipeline.passes) pass.dispose();
      this.pipeline.dispose();
    }
    this.environment?.dispose();
    this.pmrem?.dispose();
    this.renderer.dispose();
  }
}

/** 按帧耗时平滑调整倍率。超过上限快速降级，持续低于下限后逐级恢复。 */
export class ResolutionScale {
  private frameMs = 16;
  private elapsed = 0;
  private value = 1;
  get scale(): number { return this.value; }

  constructor(private min: number, private slowMs: number, private fastMs: number) {
    if (!(min > 0 && min <= 1 && slowMs > fastMs && fastMs > 0)) throw new RangeError('分辨率调节范围无效');
  }

  /** dt 单位为秒，返回 true 时宿主按新倍率 resize。 */
  update(dt: number): boolean {
    this.frameMs += (dt * 1000 - this.frameMs) * 0.05;
    this.elapsed += dt;
    if (this.elapsed < 1.5) return false;
    if (this.frameMs > this.slowMs && this.value > this.min) this.value = Math.max(this.min, this.value * 0.85);
    else if (this.frameMs < this.fastMs && this.value < 1 && this.elapsed > 5) this.value = Math.min(1, this.value * 1.1);
    else return false;
    this.elapsed = 0;
    return true;
  }
}
