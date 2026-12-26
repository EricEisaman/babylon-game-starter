// Ported verbatim from sigma-water @ 833ee57
// packages/sigma-water-core/src/lib/lake/forest.vertex.glsl
export const forestVertexShaderGLSL =
  'precision highp float;\n' +
  '\n' +
  'attribute vec3 position;\n' +
  'attribute vec3 normal;\n' +
  'attribute vec4 color;\n' +
  'attribute vec2 uv;\n' +
  'attribute float flutter;\n' +
  'attribute float billboard;\n' +
  '\n' +
  'uniform mat4 worldViewProjection;\n' +
  'uniform mat4 sunMatrix;\n' +
  'uniform vec3 cameraPosition;\n' +
  'uniform float gustTime;\n' +
  '\n' +
  'varying vec3 vNormal;\n' +
  'varying vec3 vColor;\n' +
  'varying vec2 vUV;\n' +
  'varying vec4 vSunPosition;\n' +
  '\n' +
  'void main() {\n' +
  '  vec3 transformed = position;\n' +
  '  if (billboard != 0.0) {\n' +
  '    vec2 axis = position.xz - normalize(normal.xz) * abs(billboard);\n' +
  '    vec2 toward = normalize(cameraPosition.xz - axis);\n' +
  '    transformed.xz = axis + billboard * vec2(toward.y, -toward.x);\n' +
  '  }\n' +
  '  float breeze = sin(position.z * 0.23 + position.x * 0.21 - gustTime * 1.48);\n' +
  '  float ripple = sin(position.y * 1.41 + position.x * 2.17 - gustTime * 3.83);\n' +
  '  float gust = 0.68 + 0.29 * sin(0.06 * position.z + 0.14 * position.x - 0.64 * gustTime);\n' +
  '  transformed.xz += flutter * vec2(breeze + ripple * 0.35, ripple * 0.44) * gust;\n' +
  '  vec4 worldPos = vec4(transformed, 1.0);\n' +
  '  vec3 vNormalW = normal;\n' +
  '  #define SHADOWDEPTH_NORMALBIAS\n' +
  '  vNormal = normal;\n' +
  '  vColor = color.rgb;\n' +
  '  vUV = uv;\n' +
  '  vSunPosition = sunMatrix * worldPos;\n' +
  '  gl_Position = worldViewProjection * worldPos;\n' +
  '}\n';
