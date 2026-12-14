import {
  CanvasTexture, ClampToEdgeWrapping, SRGBColorSpace, type IUniform, GLSL3, LinearMipmapLinearFilter, LinearFilter, Mesh, OrthographicCamera, PlaneGeometry,
  RawShaderMaterial, RepeatWrapping, Scene, WebGLArrayRenderTarget, type WebGLRenderer,
} from 'three';

const VERT = /* glsl */ `
precision highp float;
in vec3 position;
in vec2 uv;
out vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

export interface TextureSet {
  target: WebGLArrayRenderTarget;
  /** 层名（材料名或特殊名）→ 层号 */
  index: Map<string, number>;
  size: number;
  dispose(): void;
}

export interface BakeOptions<T> {
  fragmentShader: string;
  uniforms: Record<string, IUniform>;
  colorSpaces: readonly string[];
  keyOf(layer: T): string;
  prepare(layer: T): void;
}

/** 把命名层合并到纹理数组。附件数量和通道由着色器及 colorSpaces 决定。 */
export function bakeTextures<T>(renderer: WebGLRenderer, layers: readonly [string, T][], size: number,
  { fragmentShader, uniforms, colorSpaces, keyOf, prepare }: BakeOptions<T>): TextureSet {
  if (!layers.length || !colorSpaces.length) throw new Error('至少需要一层纹理和一个颜色附件');
  const unique: T[] = [];
  const keys = new Map<string, number>();
  const index = new Map<string, number>();
  for (const [name, layer] of layers) {
    const k = keyOf(layer);
    if (!keys.has(k)) { keys.set(k, unique.length); unique.push(layer); }
    index.set(name, keys.get(k)!);
  }
  const target = new WebGLArrayRenderTarget(size, size, unique.length, { count: colorSpaces.length, depthBuffer: false });
  for (const [i, t] of target.textures.entries()) {
    t.colorSpace = colorSpaces[i]!;
    t.wrapS = t.wrapT = RepeatWrapping;
    // 多附件数组纹理的后续附件可能缺失 wrapR，需显式设置 WebGL 的第三个方向。
    Object.assign(t, { wrapR: ClampToEdgeWrapping });
    t.minFilter = LinearMipmapLinearFilter;
    t.magFilter = LinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  }
  const material = new RawShaderMaterial({
    glslVersion: GLSL3, vertexShader: VERT, fragmentShader, uniforms, depthTest: false, depthWrite: false,
  });
  const quad = new Mesh(new PlaneGeometry(2, 2), material);
  quad.frustumCulled = false;
  const scene = new Scene();
  scene.add(quad);
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const prev = renderer.getRenderTarget();
  const face = renderer.getActiveCubeFace(), mip = renderer.getActiveMipmapLevel();
  try {
    unique.forEach((layer, i) => {
      prepare(layer);
      renderer.setRenderTarget(target, i);
      renderer.render(scene, camera);
    });
  } catch (error) {
    target.dispose();
    throw error;
  } finally {
    renderer.setRenderTarget(prev, face, mip);
    material.dispose();
    quad.geometry.dispose();
  }
  return { target, index, size, dispose: () => target.dispose() };
}

/** 立即绘制底图，SVG 解码后重绘。纹理提前释放时取消回调。 */
export function svgTexture(svg: string, size: number, paint: (ctx: CanvasRenderingContext2D, image?: HTMLImageElement) => void) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const context = canvas.getContext('2d')!;
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  paint(context);
  const image = new Image();
  image.onload = () => {
    context.clearRect(0, 0, size, size);
    paint(context, image);
    texture.needsUpdate = true;
  };
  texture.addEventListener('dispose', () => { image.onload = null; });
  image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  return texture;
}
