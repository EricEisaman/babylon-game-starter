// ============================================================================
// UNDERWATER BUBBLES
// Velocity dependent bubble pool owned by UnderwaterManager. Emission rate,
// inherited velocity, and bubble size all respond to source speed. Bubbles
// rise at a size dependent terminal speed, wobble, grow as pressure drops,
// and pop at the surface. Rendered as one solid particle sphere mesh with a
// fresnel shader for rim light and specular glint.
// ============================================================================

// Uses the global BABYLON namespace like the other managers. Imported
// core types are a distinct declaration set in this project.

import { UNDERWATER_DEFAULTS } from '../config/assets';

import type { UnderwaterBubbleConfig, UnderwaterBubbleSource } from '../types/underwater';

export interface UnderwaterBubbleSettings {
  count: number;
  rate: number;
  speedRate: number;
  minSpeed: number;
  maxSpeed: number;
  size: number;
  sizeSpread: number;
  rise: number;
  inherit: number;
  spread: number;
  lifetime: number;
  opacity: number;
  color: readonly [number, number, number];
  wobble: number;
  source: UnderwaterBubbleSource;
}

export interface UnderwaterBubbleSourceState {
  kind: 'camera' | 'character';
  position: BABYLON.Vector3;
  velocity: BABYLON.Vector3;
  forward?: BABYLON.Vector3 | null;
  surfaceHeight: number | null;
  depth: number;
  factor: number;
}

interface BubbleState {
  alive: boolean;
  age: number;
  lifetime: number;
  position: BABYLON.Vector3;
  velocity: BABYLON.Vector3;
  baseRadius: number;
  spawnDepth: number;
  surfaceHeight: number | null;
  phase: number;
  spin: number;
}

export function resolveUnderwaterBubbles(
  config: boolean | UnderwaterBubbleConfig | undefined,
  environmentName: string
): UnderwaterBubbleSettings | null {
  if (config === false) {
    return null;
  }
  const defaults = UNDERWATER_DEFAULTS.bubbles;
  const overrides = config === true || config === undefined ? {} : config;
  const settings: UnderwaterBubbleSettings = {
    count: overrides.count ?? defaults.count,
    rate: overrides.rate ?? defaults.rate,
    speedRate: overrides.speedRate ?? defaults.speedRate,
    minSpeed: overrides.minSpeed ?? defaults.minSpeed,
    maxSpeed: overrides.maxSpeed ?? defaults.maxSpeed,
    size: overrides.size ?? defaults.size,
    sizeSpread: overrides.sizeSpread ?? defaults.sizeSpread,
    rise: overrides.rise ?? defaults.rise,
    inherit: overrides.inherit ?? defaults.inherit,
    spread: overrides.spread ?? defaults.spread,
    lifetime: overrides.lifetime ?? defaults.lifetime,
    opacity: overrides.opacity ?? defaults.opacity,
    color: overrides.color ?? defaults.color,
    wobble: overrides.wobble ?? defaults.wobble,
    source: overrides.source ?? defaults.source
  };
  const checkRange = (field: string, value: number, min: number, max: number): void => {
    if (!Number.isFinite(value) || value < min || value > max) {
      throw new Error(
        `Environment "${environmentName}" underwater bubbles ${field} must be between ${min} and ${max}, got ${value}`
      );
    }
  };
  checkRange('count', settings.count, 1, 800);
  if (!Number.isInteger(settings.count)) {
    throw new Error(
      `Environment "${environmentName}" underwater bubbles count must be an integer, got ${settings.count}`
    );
  }
  checkRange('rate', settings.rate, 0, 240);
  checkRange('speedRate', settings.speedRate, 0, 600);
  checkRange('minSpeed', settings.minSpeed, 0, 50);
  checkRange('maxSpeed', settings.maxSpeed, 0, 50);
  if (settings.maxSpeed <= settings.minSpeed) {
    throw new Error(
      `Environment "${environmentName}" underwater bubbles maxSpeed must exceed minSpeed`
    );
  }
  checkRange('size', settings.size, 0.005, 0.5);
  checkRange('sizeSpread', settings.sizeSpread, 0, 1);
  checkRange('rise', settings.rise, 0, 3);
  checkRange('inherit', settings.inherit, 0, 1.5);
  checkRange('spread', settings.spread, 0, 3);
  checkRange('lifetime', settings.lifetime, 0.1, 30);
  checkRange('opacity', settings.opacity, 0, 1);
  checkRange('wobble', settings.wobble, 0, 3);
  if (
    settings.color.length !== 3 ||
    settings.color.some((value) => !Number.isFinite(value) || value < 0 || value > 4)
  ) {
    throw new Error(
      `Environment "${environmentName}" underwater bubbles color must be three values between 0 and 4`
    );
  }
  if (!['camera', 'character', 'both'].includes(settings.source)) {
    throw new Error(
      `Environment "${environmentName}" underwater bubbles source must be camera, character, or both`
    );
  }
  return settings;
}

const VERTEX_SHADER = `
attribute vec3 position;
attribute vec3 normal;
uniform mat4 worldViewProjection;
uniform mat4 world;
varying vec3 vNormal;
varying vec3 vWorldPosition;
void main(void) {
  vec4 worldPosition = world * vec4(position, 1.0);
  vWorldPosition = worldPosition.xyz;
  vNormal = normalize(mat3(world) * normal);
  gl_Position = worldViewProjection * vec4(position, 1.0);
}
`;

const FRAGMENT_SHADER = `
precision highp float;
varying vec3 vNormal;
varying vec3 vWorldPosition;
uniform vec3 bubbleCameraPosition;
uniform vec3 bubbleColor;
uniform float opacity;
uniform vec3 sunDirection;
uniform vec3 fogColor;
uniform float fogDensity;
void main(void) {
  vec3 viewVector = bubbleCameraPosition - vWorldPosition;
  float distanceToCamera = length(viewVector);
  vec3 viewDirection = viewVector / max(distanceToCamera, 0.0001);
  vec3 normal = normalize(vNormal);
  float ndv = abs(dot(normal, viewDirection));
  float fresnel = pow(1.0 - ndv, 2.4);
  vec3 reflected = reflect(-sunDirection, normal);
  float specular = pow(max(dot(reflected, viewDirection), 0.0), 90.0);
  float lowerGlint = pow(max(dot(reflect(vec3(0.2, -0.8, -0.3), normal), viewDirection), 0.0), 40.0);
  float alpha = opacity * (0.05 + 0.62 * fresnel) + specular * 0.75 + lowerGlint * 0.12;
  alpha *= smoothstep(0.08, 0.35, distanceToCamera);
  vec3 color = bubbleColor * (0.55 + 0.65 * fresnel) + vec3(specular + lowerGlint * 0.25);
  float fogFactor = 1.0 - exp(-fogDensity * fogDensity * distanceToCamera * distanceToCamera);
  color = mix(color, fogColor, fogFactor);
  alpha = mix(alpha, opacity * 0.35, fogFactor);
  gl_FragColor = vec4(color, clamp(alpha, 0.0, 0.92));
}
`;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function lerp(start: number, end: number, amount: number): number {
  return start + (end - start) * amount;
}

function smoothstep(edge0: number, edge1: number, value: number): number {
  const t = clamp((value - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export class UnderwaterBubbles {
  private readonly system: BABYLON.SolidParticleSystem;
  private readonly mesh: BABYLON.Mesh;
  private readonly material: BABYLON.ShaderMaterial;
  private readonly bubbles: BubbleState[];
  private readonly accumulators: Record<'camera' | 'character', number> = {
    camera: 0,
    character: 0
  };
  private readonly previousDepth: Record<'camera' | 'character', number | null> = {
    camera: null,
    character: null
  };
  private readonly tempVector = new BABYLON.Vector3();
  private cursor = 0;
  private time = 0;
  private wasAlive = false;

  constructor(
    private readonly scene: BABYLON.Scene,
    private readonly settings: UnderwaterBubbleSettings
  ) {
    this.bubbles = Array.from({ length: settings.count }, () => ({
      alive: false,
      age: 0,
      lifetime: 1,
      position: new BABYLON.Vector3(),
      velocity: new BABYLON.Vector3(),
      baseRadius: settings.size * 0.5,
      spawnDepth: 0,
      surfaceHeight: null,
      phase: 0,
      spin: 0
    }));
    this.material = new BABYLON.ShaderMaterial(
      'underwaterBubbles',
      scene,
      { vertexSource: VERTEX_SHADER, fragmentSource: FRAGMENT_SHADER },
      {
        attributes: ['position', 'normal'],
        uniforms: [
          'worldViewProjection',
          'world',
          'bubbleCameraPosition',
          'bubbleColor',
          'opacity',
          'sunDirection',
          'fogColor',
          'fogDensity'
        ],
        needAlphaBlending: true
      }
    );
    this.material.backFaceCulling = false;
    this.material.disableDepthWrite = true;
    this.material.setColor3('bubbleColor', new BABYLON.Color3(...settings.color));
    this.material.setFloat('opacity', settings.opacity);
    this.material.setVector3('sunDirection', new BABYLON.Vector3(-0.45, 0.8, 0.35).normalize());
    this.material.setVector3('bubbleCameraPosition', BABYLON.Vector3.Zero());
    this.material.setColor3('fogColor', scene.fogColor);
    this.material.setFloat('fogDensity', 0);

    this.system = new BABYLON.SolidParticleSystem('underwaterBubbles', scene, {
      updatable: true,
      isPickable: false,
      enableDepthSort: true
    });
    const shape = BABYLON.MeshBuilder.CreateSphere(
      'underwaterBubbleShape',
      { diameter: 1, segments: 12 },
      scene
    );
    this.system.addShape(shape, settings.count);
    shape.dispose();
    this.mesh = this.system.buildMesh();
    this.mesh.material = this.material;
    this.mesh.isPickable = false;
    this.mesh.alwaysSelectAsActiveMesh = true;
    this.mesh.alphaIndex = 20;
    for (const particle of this.system.particles) {
      particle.scaling.setAll(0);
    }
    this.system.setParticles();
  }

  update(dt: number, sources: readonly UnderwaterBubbleSourceState[]): void {
    if (dt <= 0) {
      return;
    }
    this.time += dt;
    const cameraPosition =
      this.scene.activeCamera?.globalPosition ?? sources[0]?.position ?? BABYLON.Vector3.Zero();
    this.material.setVector3('bubbleCameraPosition', cameraPosition);
    const sceneFogActive = this.scene.fogMode === BABYLON.Scene.FOGMODE_EXP2;
    this.material.setColor3('fogColor', this.scene.fogColor);
    this.material.setFloat('fogDensity', sceneFogActive ? this.scene.fogDensity : 0);

    const cameraSource = sources.find((source) => source.kind === 'camera');
    const characterSource = sources.find((source) => source.kind === 'character');
    const sourcesClose =
      cameraSource !== undefined &&
      characterSource !== undefined &&
      BABYLON.Vector3.Distance(cameraSource.position, characterSource.position) < 1.6;

    for (const source of sources) {
      if (this.settings.source !== 'both' && this.settings.source !== source.kind) {
        continue;
      }
      const speed = source.velocity.length();
      const speedFactor = smoothstep(this.settings.minSpeed, this.settings.maxSpeed, speed);
      const weight = source.kind === 'character' ? 1 : sourcesClose ? 0.18 : 0.55;

      const previousDepth = this.previousDepth[source.kind];
      if (previousDepth !== null && previousDepth <= 0 && source.depth > 0) {
        const impact = clamp(-source.velocity.y / 5, 0, 1);
        const burst = Math.round((10 + 34 * speedFactor + 20 * impact) * weight);
        for (let index = 0; index < burst; index += 1) {
          this.spawn(source, speedFactor, true);
        }
      }
      this.previousDepth[source.kind] = source.depth;

      const factor = clamp(source.factor, 0, 1);
      if (factor <= 0.01 || source.depth <= 0) {
        continue;
      }
      const breathing =
        source.kind === 'character'
          ? 0.3 + 0.7 * Math.pow(Math.max(0, Math.sin(this.time * 1.35)), 3)
          : 0.45;
      const rate =
        factor * weight * (this.settings.rate * breathing + this.settings.speedRate * speedFactor);
      this.accumulators[source.kind] += rate * dt;
      const spawnCount = Math.floor(this.accumulators[source.kind]);
      this.accumulators[source.kind] -= spawnCount;
      const capped = Math.min(spawnCount, this.settings.count);
      for (let index = 0; index < capped; index += 1) {
        this.spawn(source, speedFactor, false);
      }
    }

    this.updateBubbles(dt);
  }

  dispose(): void {
    this.mesh.material = null;
    this.system.dispose();
    this.material.dispose();
  }

  private spawn(source: UnderwaterBubbleSourceState, speedFactor: number, burst: boolean): void {
    const settings = this.settings;
    const bubble = this.bubbles[this.cursor]!;
    this.cursor = (this.cursor + 1) % this.bubbles.length;

    const meanRadius = settings.size * 0.5;
    const gaussian = (Math.random() + Math.random() + Math.random() - 1.5) / 1.5;
    let radius = meanRadius * Math.exp(gaussian * settings.sizeSpread * 0.9);
    radius = clamp(radius, meanRadius * 0.22, meanRadius * 3);
    radius *= lerp(1.12, 0.62, speedFactor);
    if (Math.random() < 0.03 + 0.05 * speedFactor) {
      radius *= 1.9;
    }

    const position = bubble.position;
    if (source.kind === 'camera') {
      this.randomUnitVector(this.tempVector);
      if (source.forward) {
        this.tempVector.addInPlace(source.forward.scale(0.85)).normalize();
      }
      const distance = (0.6 + Math.random() * 0.85) * (burst ? 0.8 : 1);
      position.copyFrom(source.position).addInPlace(this.tempVector.scale(distance));
    } else {
      this.randomUnitVector(this.tempVector);
      const spread = settings.spread * (burst ? 1.6 : 1) * Math.sqrt(Math.random());
      position.copyFrom(source.position).addInPlace(this.tempVector.scale(spread));
      const speed = source.velocity.length();
      if (speed > 0.1) {
        const wake = Math.min(0.55, speed * 0.09) * Math.random();
        position.addInPlace(source.velocity.scale(-wake / speed));
      }
      position.y += Math.random() * 0.1;
    }

    if (source.surfaceHeight !== null && position.y > source.surfaceHeight - radius - 0.02) {
      position.y = source.surfaceHeight - radius - 0.02 - Math.random() * 0.12;
    }
    if (source.surfaceHeight !== null && source.surfaceHeight - position.y < 0.04) {
      bubble.alive = false;
      return;
    }

    bubble.velocity.copyFrom(source.velocity).scaleInPlace(settings.inherit * (burst ? 1.25 : 1));
    this.randomUnitVector(this.tempVector);
    bubble.velocity.addInPlace(
      this.tempVector.scale(0.04 + 0.16 * speedFactor + (burst ? 0.08 : 0))
    );
    bubble.velocity.y += 0.03 + Math.random() * 0.1;

    bubble.alive = true;
    bubble.age = 0;
    bubble.lifetime = settings.lifetime * (0.65 + Math.random() * 0.6);
    bubble.baseRadius = radius;
    bubble.surfaceHeight = source.surfaceHeight;
    bubble.spawnDepth =
      source.surfaceHeight === null ? 1 : Math.max(0, source.surfaceHeight - position.y);
    bubble.phase = Math.random() * Math.PI * 2;
    bubble.spin = (Math.random() - 0.5) * 2;
  }

  private updateBubbles(dt: number): void {
    const settings = this.settings;
    const meanRadius = settings.size * 0.5;
    let anyAlive = false;

    for (let index = 0; index < this.bubbles.length; index += 1) {
      const bubble = this.bubbles[index]!;
      const particle = this.system.particles[index]!;
      if (!bubble.alive) {
        particle.scaling.setAll(0);
        continue;
      }
      bubble.age += dt;
      const sizeRatio = bubble.baseRadius / meanRadius;
      const radiusEstimate = bubble.baseRadius;
      if (
        bubble.age >= bubble.lifetime ||
        (bubble.surfaceHeight !== null &&
          bubble.position.y + radiusEstimate >= bubble.surfaceHeight - 0.005)
      ) {
        bubble.alive = false;
        particle.scaling.setAll(0);
        continue;
      }

      const terminal = settings.rise * clamp(Math.sqrt(sizeRatio), 0.35, 1.8);
      bubble.velocity.y += (terminal - bubble.velocity.y) * (1 - Math.exp(-dt * 2.4));
      const drag = Math.exp(-dt * (1.5 + 0.5 / Math.max(sizeRatio, 0.25)));
      bubble.velocity.x *= drag;
      bubble.velocity.z *= drag;

      const wobbleFrequency = 5 + 7 * clamp(1 / sizeRatio, 0.4, 2);
      const wobbleAccel = settings.wobble * 0.55 * clamp(sizeRatio, 0.4, 2);
      bubble.velocity.x += Math.sin(bubble.age * wobbleFrequency + bubble.phase) * wobbleAccel * dt;
      bubble.velocity.z +=
        Math.cos(bubble.age * wobbleFrequency * 0.92 + bubble.phase) * wobbleAccel * dt;

      bubble.position.x += bubble.velocity.x * dt;
      bubble.position.y += bubble.velocity.y * dt;
      bubble.position.z += bubble.velocity.z * dt;

      const currentDepth =
        bubble.surfaceHeight === null
          ? Math.max(0, bubble.spawnDepth - bubble.age * settings.rise)
          : Math.max(0, bubble.surfaceHeight - bubble.position.y);
      const pressureGrowth = Math.cbrt((1 + bubble.spawnDepth / 10.3) / (1 + currentDepth / 10.3));
      const radius = bubble.baseRadius * pressureGrowth;
      const envelope = Math.min(
        smoothstep(0, 0.12, bubble.age),
        smoothstep(0, 0.22, bubble.lifetime - bubble.age)
      );
      const deform =
        clamp(sizeRatio, 0.5, 2) *
        0.055 *
        Math.sin(bubble.age * wobbleFrequency * 1.7 + bubble.phase);
      const diameter = radius * 2 * envelope;
      particle.position.copyFrom(bubble.position);
      particle.scaling.set(
        diameter * (1 + deform),
        diameter * (1 - deform * 0.75),
        diameter * (1 - deform * 0.35)
      );
      particle.rotation.set(0, bubble.phase + bubble.age * bubble.spin, 0);
      anyAlive = true;
    }

    if (anyAlive || this.wasAlive) {
      this.system.setParticles();
    }
    this.wasAlive = anyAlive;
  }

  private randomUnitVector(target: BABYLON.Vector3): BABYLON.Vector3 {
    const z = Math.random() * 2 - 1;
    const angle = Math.random() * Math.PI * 2;
    const ring = Math.sqrt(Math.max(0, 1 - z * z));
    target.set(ring * Math.cos(angle), z, ring * Math.sin(angle));
    return target;
  }
}
