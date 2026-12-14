varying vec2 vCoord;
#ifdef PATH
attribute float aT, aS;
#endif
#ifdef CLOUD
#include <fog_pars_vertex>
#endif

void main() {
#ifdef CLOUD
  vec4 world = modelMatrix * vec4(position, 1.0);
  vCoord = world.xz;
  vec4 mvPosition = viewMatrix * world;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
#else
  #ifdef PATH
    vCoord = vec2(aT, aS);
  #else
    vCoord = uv;
  #endif
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
#endif
}
