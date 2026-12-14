import { PerspectiveCamera, Scene, WebGLRenderer, type WebGLRendererParameters, type WebGLRenderTarget } from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';

/** 默认直绘，按需开启后处理。业务方拥有自行加入场景的几何体和材质。 */
export class RenderStage {
  readonly scene = new Scene();
  readonly renderer: WebGLRenderer;
  private pipeline?: EffectComposer;

  constructor(readonly canvas: HTMLCanvasElement, readonly camera = new PerspectiveCamera(),
    options: Omit<WebGLRendererParameters, 'canvas'> = {}) {
    this.renderer = new WebGLRenderer({ ...options, canvas });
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
    this.renderer.dispose();
  }
}
