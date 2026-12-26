// Ported verbatim from sigma-water @ 833ee57
// packages/sigma-water-core/src/lib/lake/forest.fragment.glsl
export const forestFragmentShaderGLSL =
  'precision highp float;\n' +
  '\n' +
  'varying vec3 vNormal;\n' +
  'varying vec3 vColor;\n' +
  'varying vec2 vUV;\n' +
  'varying vec4 vSunPosition;\n' +
  'uniform sampler2D foliageAtlas;\n' +
  'uniform highp sampler2DShadow sunDepth;\n' +
  'uniform vec3 sunDirection;\n' +
  'uniform float ambientStrength;\n' +
  'uniform float sunStrength;\n' +
  '\n' +
  'float sunVisibility() {\n' +
  '#ifdef SM_DEPTHTEXTURE\n' +
  '  return 1.0;\n' +
  '#else\n' +
  '  vec3 p = 0.5 * (vSunPosition.xyz / vSunPosition.w) + 0.5;\n' +
  '  if (any(lessThan(p, vec3(0.0))) || any(greaterThan(p, vec3(1.0)))) return 1.0;\n' +
  '  vec2 texel = 1.0 / vec2(textureSize(sunDepth, 0));\n' +
  '  float sum = 0.0;\n' +
  '  for (int x = -1; x <= 1; x++) {\n' +
  '    for (int y = -1; y <= 1; y++) {\n' +
  '      sum += texture(sunDepth, vec3(p.xy + vec2(float(x), float(y)) * texel, p.z - 0.00016));\n' +
  '    }\n' +
  '  }\n' +
  '  return mix(0.12, 1.0, sum / 9.0);\n' +
  '#endif\n' +
  '}\n' +
  '\n' +
  'void main() {\n' +
  '  vec4 leaf = texture(foliageAtlas, vUV);\n' +
  '  if (leaf.a < 0.22) discard;\n' +
  '  vec3 n = normalize(vNormal);\n' +
  '  float light = 0.48 * ambientStrength\n' +
  '    + 0.52 * sunStrength * max(0.0, dot(n, normalize(sunDirection))) * sunVisibility();\n' +
  '  gl_FragColor = vec4(leaf.rgb * vColor * light, 1.0);\n' +
  '}\n';
