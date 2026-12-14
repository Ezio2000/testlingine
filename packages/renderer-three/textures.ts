import {
  ClampToEdgeWrapping, Color, GLSL3, LinearMipmapLinearFilter, LinearFilter, Mesh, NoColorSpace, OrthographicCamera, PlaneGeometry,
  RawShaderMaterial, RepeatWrapping, Scene, SRGBColorSpace, WebGLArrayRenderTarget, type WebGLRenderer,
} from 'three';

export interface TextureLayer<R extends string> {
  recipe: R;
  colors: [string, string, string];
  param?: number;
}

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

/** 生成一组纹理层。layers 的键是名字（通常是材料名）。 */
export function bakeTextures<R extends string>(
  renderer: WebGLRenderer, layers: readonly [string, TextureLayer<R>][], size: number,
  recipes: readonly R[], strength: Partial<Record<R, number>>, fragmentShader: string,
): TextureSet {
  if (!layers.length) throw new Error('至少需要一层纹理');
  type Layer = TextureLayer<R>;
  // 相同配方与颜色的层合并
  const unique: Layer[] = [];
  const keyOf = (l: Layer) => `${l.recipe}|${l.colors.join()}|${l.param ?? 0}`;
  const keys = new Map<string, number>();
  const index = new Map<string, number>();
  for (const [name, layer] of layers) {
    const k = keyOf(layer);
    if (!keys.has(k)) { keys.set(k, unique.length); unique.push(layer); }
    index.set(name, keys.get(k)!);
  }
  const target = new WebGLArrayRenderTarget(size, size, unique.length, { count: 2, depthBuffer: false });
  const [albedo, normal] = target.textures as [typeof target.texture, typeof target.texture];
  for (const t of target.textures) {
    t.wrapS = t.wrapT = RepeatWrapping;
    // 多附件数组纹理的后续附件可能缺失 wrapR，需显式设置 WebGL 的第三个方向。
    Object.assign(t, { wrapR: ClampToEdgeWrapping });
    t.minFilter = LinearMipmapLinearFilter;
    t.magFilter = LinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  }
  albedo.colorSpace = SRGBColorSpace;
  normal.colorSpace = NoColorSpace;
  const material = new RawShaderMaterial({
    glslVersion: GLSL3, vertexShader: VERT, fragmentShader, depthTest: false, depthWrite: false,
    uniforms: {
      uRecipe: { value: 0 }, uC0: { value: new Color() }, uC1: { value: new Color() }, uC2: { value: new Color() },
      uP: { value: 0 }, uSize: { value: size }, uStrength: { value: 6 },
    },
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
      const u = material.uniforms;
      u.uRecipe!.value = Math.max(0, recipes.indexOf(layer.recipe));
      // 颜色按 sRGB 数值传入，配方内部再转线性
      (u.uC0!.value as Color).set(layer.colors[0]).convertLinearToSRGB();
      (u.uC1!.value as Color).set(layer.colors[1]).convertLinearToSRGB();
      (u.uC2!.value as Color).set(layer.colors[2]).convertLinearToSRGB();
      u.uP!.value = layer.param ?? 0;
      u.uStrength!.value = strength[layer.recipe] ?? 6;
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
