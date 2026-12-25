export const volumetricFogFragmentShader = `
precision highp float;

varying vec2 vUV;
uniform sampler2D textureSampler;
uniform sampler2D sceneDepth;
uniform vec2 clipPlanes;
uniform vec2 projectionScale;
uniform mat4 inverseView;
uniform vec3 cameraPosition;
uniform vec3 fogColor;
uniform float fogDensity;
uniform float noiseSeed;
uniform float noiseIntensity;
uniform float fogEnabled;
uniform float fogHeight;
uniform float fogTime;
uniform vec3 underwaterColor;
uniform float underwaterDensity;
uniform float underwaterFactor;
uniform float waterLevel;
uniform sampler2D waterProfile;
uniform vec3 waterProfileRange;
uniform float waterProfileEnabled;
uniform float lensEffect;
uniform float lensWetness;
uniform float lensStrength;
uniform float lensDrops;
uniform float lensAspect;

float hash3(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}

vec2 hash2(vec2 p) {
  p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
  return fract(sin(p) * 43758.5453);
}

float noise3(vec3 p) {
  vec3 cell = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float z0 = mix(mix(hash3(cell), hash3(cell + vec3(1, 0, 0)), f.x),
                 mix(hash3(cell + vec3(0, 1, 0)), hash3(cell + vec3(1, 1, 0)), f.x), f.y);
  float z1 = mix(mix(hash3(cell + vec3(0, 0, 1)), hash3(cell + vec3(1, 0, 1)), f.x),
                 mix(hash3(cell + vec3(0, 1, 1)), hash3(cell + vec3(1, 1, 1)), f.x), f.y);
  return mix(z0, z1, f.z);
}

// One droplet layer. Returns refraction offset, mask, highlight.
// Distribution is clustered and domain warped so drops never read
// as a grid. Runners accelerate downward with a wobbling path,
// elongate as they fall, and leave a fading trail.
vec4 dropLayer(vec2 uv, float scale, float seed, float speed, float travel) {
  vec2 warped = uv + 0.035 * vec2(sin(uv.y * 8.0 + seed * 3.0),
                                   cos(uv.x * 6.0 - seed * 2.0));
  vec2 grid = warped * scale;
  vec2 id = floor(grid);
  vec2 f = fract(grid) - 0.5;
  vec2 rnd = hash2(id + seed);
  float cluster = noise3(vec3(id * 0.32, seed));
  float present = step(1.0 - lensDrops * (0.15 + 0.85 * cluster), rnd.x);
  float cycle = fract(rnd.y + fogTime * speed * (0.55 + 1.1 * rnd.x));
  float fade = smoothstep(0.0, 0.12, cycle) * (1.0 - smoothstep(0.82, 1.0, cycle));
  float run = cycle * cycle * (3.0 - 2.0 * cycle);
  vec2 center = vec2((rnd.x - 0.5) * 0.8 + sin(cycle * 14.0 + rnd.y * 40.0) * 0.045,
                     0.42 - run * travel);
  vec2 d = f - center;
  float radius = 0.045 + 0.12 * pow(rnd.y, 1.6);
  vec2 shape = vec2(d.x, d.y * (1.0 - 0.35 * travel * run));
  float dist = length(shape);
  float body = 1.0 - smoothstep(radius * 0.55, radius, dist);
  float trail = (1.0 - smoothstep(0.0, radius * 0.45, abs(d.x)))
    * (1.0 - smoothstep(0.0, travel * 0.7, d.y)) * step(0.0, d.y);
  float mask = max(body, trail * 0.3) * fade * present;
  vec2 offset = (d / max(dist, 0.001)) * body * 0.02 * present;
  float highlight = (1.0 - smoothstep(0.0, radius * 0.45,
    length(d - vec2(-radius * 0.35, radius * 0.35)))) * fade * present;
  return vec4(offset, mask, highlight);
}

// Profile texels along z: r surface level, g channel center,
// b half width. Manual linear interpolation between nearest texels.
vec3 waterProfileAt(float z) {
  float count = waterProfileRange.z;
  float t = clamp((z - waterProfileRange.x)
    / (waterProfileRange.y - waterProfileRange.x), 0.0, 1.0) * (count - 1.0);
  float i = floor(t);
  float f = t - i;
  vec3 a = texture2D(waterProfile, vec2((i + 0.5) / count, 0.5)).rgb;
  vec3 b = texture2D(waterProfile,
    vec2((min(i + 1.0, count - 1.0) + 0.5) / count, 0.5)).rgb;
  return mix(a, b, f);
}

// Signed margin to the water volume in meters: positive inside,
// negative outside. With a profile this follows the channel level,
// center, and width at the point's z, upstream of the falls included,
// instead of one plane at the camera's local surface height. Without
// a profile (floodfill) it falls back to that plane.
float waterMargin(vec3 p) {
  if (waterProfileEnabled < 0.5) {
    return waterLevel - p.y;
  }
  if (p.z < waterProfileRange.x) {
    return p.z - waterProfileRange.x;
  }
  if (p.z > waterProfileRange.y) {
    return waterProfileRange.y - p.z;
  }
  vec3 profile = waterProfileAt(p.z);
  float side = profile.z - abs(p.x - profile.y);
  return min(profile.x - p.y, side);
}

void main(void) {
  vec4 source = texture2D(textureSampler, vUV);
  if (fogEnabled < 0.5) {
    gl_FragColor = source;
    return;
  }

  float depth = texture2D(sceneDepth, vUV).r;
  float viewDistance = clipPlanes.x * clipPlanes.y
    / max(0.00001, clipPlanes.y - depth * (clipPlanes.y - clipPlanes.x));
  vec3 viewRay = vec3((vUV * 2.0 - 1.0) / projectionScale, 1.0);
  float actualDistance = viewDistance * length(viewRay);
  float distanceToScene = min(250.0, actualDistance);
  vec3 direction = normalize((inverseView * vec4(viewRay, 0.0)).xyz);
  vec3 fragmentPosition = cameraPosition + direction * actualDistance;

  // Camera lens split: the water volume intersecting the near clip
  // plane draws the line across the frame. Rays crossing the near
  // plane inside the volume look through the submerged part of the
  // lens, whatever the fragment world height is. Gated by
  // lensEffect because of the per frame GPU cost. Off keeps the
  // cheap fragment margin test.
  bool lensActive = lensEffect > 0.5;
  float underwaterMask = 0.0;
  if (lensActive) {
    vec3 forward = normalize((inverseView * vec4(0.0, 0.0, 1.0, 0.0)).xyz);
    float nearDistance = clipPlanes.x / max(0.0001, dot(direction, forward));
    vec3 lensPoint = cameraPosition + direction * nearDistance;
    underwaterMask = smoothstep(-0.012, 0.012, waterMargin(lensPoint));
  } else if (underwaterFactor > 0.0 && waterMargin(fragmentPosition) >= 0.05) {
    underwaterMask = 1.0;
  }
  bool aboveWaterLine = underwaterMask <= 0.001;

  // Droplets and drips on the lens. Wetness fades in on emergence
  // and out over the configured drip time, driven from the CPU.
  float dropletMask = 0.0;
  float dropletHighlight = 0.0;
  if (lensActive && lensWetness > 0.001) {
    vec2 lensUv = vec2(vUV.x * lensAspect, vUV.y);
    vec4 dropsA = dropLayer(lensUv, 4.5, 3.1, 0.16, 0.95);
    vec4 dropsB = dropLayer(lensUv, 13.0, 17.7, 0.035, 0.3);
    vec2 offset = (dropsA.xy + dropsB.xy) * lensStrength * lensWetness
      * (1.0 - underwaterMask);
    source = texture2D(textureSampler, clamp(vUV + offset, 0.001, 0.999));
    dropletMask = max(dropsA.z, dropsB.z);
    dropletHighlight = max(dropsA.w, dropsB.w);
  }

  if (fogDensity <= 0.0 && aboveWaterLine && dropletMask <= 0.001
      && !(underwaterDensity > 0.0 && underwaterFactor > 0.0)) {
    gl_FragColor = source;
    return;
  }

  float stepLength = distanceToScene / 16.0;
  // Underwater segment of this ray against the water volume. Steps
  // contribute the fraction between their end margins instead of a
  // binary inside/outside test at a jittered sample point. The
  // binary test flipped whole steps per pixel on long rays looking
  // up from below, which read as grain across the surface underside.
  // Exiting the water looking up still accumulates fog up to the
  // surface. A dry camera looking at distant water gets none: the
  // water shader shades that body, and fogging the depth behind
  // the falls sheet read as underwater shading on the falls top.
  // Submerged lens rays still accumulate, so the split view at the
  // surface stays continuous.
  bool accumulateUnderwater = underwaterDensity > 0.0
    && (underwaterFactor > 0.0 || underwaterMask > 0.001
      || waterMargin(cameraPosition) > 0.0);
  float marginStart = accumulateUnderwater ? waterMargin(cameraPosition) : 0.0;
  float atmosphericAccumulated = 0.0;
  float underwaterAccumulated = 0.0;
  for (int i = 0; i < 16; i++) {
    float stepStart = float(i) * stepLength;
    float stepEnd = stepStart + stepLength;
    vec3 position = cameraPosition + direction * (stepStart + stepLength * 0.5);
    vec3 drift = vec3(-0.12, 0.0, 0.08) * fogTime;
    vec3 seed = vec3(noiseSeed * 0.137);
    float coarse = noise3((position + drift) * vec3(0.025, 0.055, 0.025) + seed);
    float detail = noise3((position - drift * 0.4) * vec3(0.055, 0.09, 0.055) + seed + 17.0);
    float fogPatch = smoothstep(0.38, 0.65, coarse * 0.75 + detail * 0.25);
    float underwaterLength = 0.0;
    if (accumulateUnderwater) {
      float marginEnd = waterMargin(cameraPosition + direction * stepEnd);
      float fraction = 0.0;
      if (marginStart > 0.0 && marginEnd > 0.0) {
        fraction = 1.0;
      } else if (marginStart > 0.0 || marginEnd > 0.0) {
        float crossing = marginStart / (marginStart - marginEnd);
        fraction = marginStart > 0.0 ? crossing : 1.0 - crossing;
      }
      underwaterLength = fraction * stepLength;
      marginStart = marginEnd;
    }
    float atmosphericLength = stepLength - underwaterLength;
    if (underwaterLength > 0.0) {
      underwaterAccumulated += mix(1.0, 0.12 + 2.6 * fogPatch, noiseIntensity * 0.25) * underwaterLength;
    }
    if (atmosphericLength > 0.0) {
      float altitude = exp(-0.045 * max(0.0, position.y - fogHeight));
      atmosphericAccumulated += mix(1.0, 0.12 + 2.6 * fogPatch, noiseIntensity * (1.0 - underwaterMask)) * altitude * atmosphericLength;
    }
  }
  float atmosphericFog = 1.0 - exp(-fogDensity * atmosphericAccumulated);
  // Analytic segment length already fades to zero at the surface,
  // so no mask or factor scaling with the lens effect on. With it
  // off, accumulated stays zero above the water line.
  float effectiveFactor = lensActive ? 1.0 : underwaterFactor;
  float underwaterFog = 1.0
    - exp(-underwaterDensity * effectiveFactor * underwaterAccumulated);
  // Composite with the segment nearest the camera on top. Depth
  // behind a surface fragment is the bed, so its underwater segment
  // is long; applying it last would erase atmospheric fog over the
  // surface when viewed from above.
  vec3 color = source.rgb;
  if (waterMargin(cameraPosition) > 0.0) {
    color = mix(color, fogColor, clamp(atmosphericFog, 0.0, 1.0));
    color = mix(color, underwaterColor, clamp(underwaterFog, 0.0, 1.0));
  } else {
    color = mix(color, underwaterColor, clamp(underwaterFog, 0.0, 1.0));
    color = mix(color, fogColor, clamp(atmosphericFog, 0.0, 1.0));
  }
  color = mix(color, underwaterColor * 1.4 + 0.08,
    dropletMask * lensWetness * 0.12 * (1.0 - underwaterMask));
  color += dropletHighlight * lensWetness * lensStrength * 0.18
    * (1.0 - underwaterMask);
  gl_FragColor = vec4(color, source.a);
}
`;
