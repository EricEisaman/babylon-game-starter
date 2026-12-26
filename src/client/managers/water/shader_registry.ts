/**
 * ShaderRegistry - Scalable Shader Declaration System
 *
 * Declarative registry for managing 20+ water type shaders.
 * Each shader is defined once with all its properties and logic.
 *
 * Adding a new shader is as simple as:
 * ```
 * registry.register({
 *   id: 'tropicalWaves',
 *   displayName: 'Tropical Waves',
 *   ...
 * })
 * ```
 */

import { ShaderLanguage } from '@babylonjs/core';

import { ShaderContext } from './shader_context';
import { parseDeclaredShaderContract } from './shader_contract';
import { ShaderManager } from './shader_manager';

import type { ShaderContextConfig, ShaderUniformValue } from './shader_context';
import type { Mesh, Scene } from '../../types/babylon_types';

export interface ShaderRegistryOptions {
  shaderLanguage: BABYLON.ShaderLanguage;
  preferFallbackShader?: boolean;
}

export interface ShaderRegistryEntry {
  /** Unique shader ID */
  id: string;

  /** Display name for UI */
  displayName: string;

  /** Shader description */
  description: string;

  /** Feature flags */
  features: {
    supportsFoam: boolean;
    supportsCaustics: boolean;
    supportsCollisions: boolean;
    supportsWake: boolean;
  };

  /** Shader code */
  shader: {
    vertex: string;
    fragment: string;
    fallback?: {
      vertex: string;
      fragment: string;
    };
  };

  /**
   * Babylon.js metadata.
   * Uniforms and samplers list the union declared by the WGSL and GLSL sources.
   * Registration filters them to the selected shader language.
   */
  babylon: {
    uniforms: string[];
    attributes: string[];
    samplers?: string[];
    uniformBuffers?: string[];
  };

  /** Setup function (called on initialization) */
  setup?: (context: ShaderContext) => void;

  /** Update function (called per frame) */
  update?: (context: ShaderContext, deltaTime: number) => void;

  /** Cleanup function (called on disposal) */
  cleanup?: () => void;

  /** Default uniform values */
  defaults?: Record<string, ShaderUniformValue>;
}

export class ShaderRegistry {
  private entries = new Map<string, ShaderRegistryEntry>();
  private manager: ShaderManager;
  private scene: Scene;
  private options: ShaderRegistryOptions;

  constructor(scene: Scene, options: ShaderRegistryOptions) {
    this.scene = scene;
    this.manager = new ShaderManager();
    this.options = options;
  }

  private resolveShaderSource(
    source: unknown,
    shaderId: string,
    stage: 'vertex' | 'fragment'
  ): string {
    let current = source;

    for (let i = 0; i < 5; i += 1) {
      if (typeof current === 'string') {
        const normalized = current.trim();
        if (!normalized) {
          throw new Error(`Empty ${stage} shader source for ${shaderId}`);
        }
        return normalized;
      }

      if (!current || typeof current !== 'object' || !('default' in current)) {
        break;
      }

      current = (current as { default?: unknown }).default;
    }

    throw new Error(`Invalid ${stage} shader source for ${shaderId}: expected shader string`);
  }

  private resolveEntryShader(entry: ShaderRegistryEntry): {
    vertex: string;
    fragment: string;
    language: BABYLON.ShaderLanguage;
  } {
    const useFallback =
      this.options.preferFallbackShader === true ||
      this.options.shaderLanguage === ShaderLanguage.GLSL;

    // Phase One: GLSL-only shaders have shader code directly (no fallback property)
    // Phase Two: Multi-language shaders have fallback as GLSL when main is WGSL
    if (useFallback && entry.shader.fallback) {
      // Phase Two multi-language shader: use the fallback
      return {
        vertex: this.resolveShaderSource(entry.shader.fallback.vertex, entry.id, 'vertex'),
        fragment: this.resolveShaderSource(entry.shader.fallback.fragment, entry.id, 'fragment'),
        language: ShaderLanguage.GLSL
      };
    } else if (useFallback) {
      // Phase One GLSL-only shader: use the main shader directly
      return {
        vertex: this.resolveShaderSource(entry.shader.vertex, entry.id, 'vertex'),
        fragment: this.resolveShaderSource(entry.shader.fragment, entry.id, 'fragment'),
        language: ShaderLanguage.GLSL
      };
    } else {
      // Using primary shader (Phase Two WGSL)
      return {
        vertex: this.resolveShaderSource(entry.shader.vertex, entry.id, 'vertex'),
        fragment: this.resolveShaderSource(entry.shader.fragment, entry.id, 'fragment'),
        language: this.options.shaderLanguage
      };
    }
  }

  /**
   * Register a new shader
   */
  public register(entry: ShaderRegistryEntry): void {
    try {
      console.log(`📝 Registering shader: ${entry.id}`);

      // Validate entry
      const selectedShader = this.resolveEntryShader(entry);

      if (!entry.id || !selectedShader.vertex || !selectedShader.fragment) {
        throw new Error('Invalid shader entry: missing required fields');
      }

      // Store entry
      this.entries.set(entry.id, entry);

      const contract = parseDeclaredShaderContract(
        selectedShader.language === ShaderLanguage.GLSL ? 'glsl' : 'wgsl',
        selectedShader.vertex,
        selectedShader.fragment
      );
      const declaredUniforms = new Set(contract.uniforms);
      const declaredAttributes = new Set(contract.attributes);
      const declaredSamplers = new Set(contract.samplers);

      // Create and register context
      const config: ShaderContextConfig = {
        id: entry.id,
        displayName: entry.displayName,
        description: entry.description,
        vertexCode: selectedShader.vertex,
        fragmentCode: selectedShader.fragment,
        shaderLanguage: selectedShader.language,
        uniforms: entry.babylon.uniforms.filter((name) => declaredUniforms.has(name)),
        attributes:
          selectedShader.language === ShaderLanguage.WGSL
            ? entry.babylon.attributes.filter((name) => declaredAttributes.has(name))
            : entry.babylon.attributes,
        samplers: entry.babylon.samplers?.filter((name) => declaredSamplers.has(name)),
        uniformBuffers: entry.babylon.uniformBuffers
      };

      const context = new ShaderContext(
        this.scene,
        config,
        entry.setup,
        entry.update,
        entry.cleanup
      );

      // Initialize shader context immediately
      context.initialize();

      this.manager.registerContext(context);

      // Set default uniforms if provided
      if (entry.defaults) {
        context.setUniforms(entry.defaults);
      }

      console.log(`✅ Shader registered and initialized: ${entry.id}`);
    } catch (error) {
      console.error(`❌ Failed to register shader: ${error}`);
      throw error;
    }
  }

  /**
   * Register multiple shaders at once
   */
  public registerBatch(entries: ShaderRegistryEntry[]): void {
    entries.forEach((entry) => {
      this.register(entry);
    });
  }

  /**
   * Get shader entry by ID
   */
  public getEntry(id: string): ShaderRegistryEntry | undefined {
    return this.entries.get(id);
  }

  /**
   * Get all registered shaders
   */
  public getAllEntries(): ShaderRegistryEntry[] {
    return Array.from(this.entries.values());
  }

  /**
   * Get shaders with specific feature
   */
  public getByFeature(feature: keyof ShaderRegistryEntry['features']): ShaderRegistryEntry[] {
    return Array.from(this.entries.values()).filter((entry) => entry.features[feature]);
  }

  /**
   * Switch to a shader
   */
  public switchTo(
    shaderId: string,
    mesh: Mesh,
    options?: { fadeDuration?: number; preserveUniforms?: boolean }
  ): void {
    const entry = this.entries.get(shaderId);
    if (!entry) {
      console.error(`❌ Shader not found: ${shaderId}`);
      return;
    }

    console.log(`🌊 Switching to shader: ${shaderId}`);

    this.manager.switchTo(shaderId, mesh, {
      fadeDuration: options?.fadeDuration,
      preserveUniforms: options?.preserveUniforms,
      onTransition: (fromId, toId) => {
        console.log(`🔄 Transitioned from ${fromId} to ${toId}`);
      }
    });
  }

  /**
   * Update active shader
   */
  public update(deltaTime: number): void {
    this.manager.update(deltaTime);
  }

  /**
   * Set uniform on active shader
   */
  public setUniform(name: string, value: ShaderUniformValue): void {
    this.manager.setUniform(name, value);
  }

  /**
   * Set multiple uniforms
   */
  public setUniforms(uniforms: Record<string, ShaderUniformValue>): void {
    this.manager.setUniforms(uniforms);
  }

  /**
   * Get uniform from active shader
   */
  public getUniform(name: string): ShaderUniformValue | undefined {
    return this.manager.getUniform(name);
  }

  /**
   * Get active shader ID
   */
  public getActiveId(): string | null {
    return this.manager.getActiveContextId();
  }

  /**
   * Get active shader entry
   */
  public getActiveEntry(): ShaderRegistryEntry | null {
    const activeId = this.manager.getActiveContextId();
    if (!activeId) return null;
    return this.entries.get(activeId) ?? null;
  }

  /**
   * Check if shader exists
   */
  public has(id: string): boolean {
    return this.entries.has(id);
  }

  /**
   * Get all shader IDs
   */
  public getAllIds(): string[] {
    return Array.from(this.entries.keys());
  }

  /**
   * Get shader count
   */
  public getCount(): number {
    return this.entries.size;
  }

  /**
   * Dispose the active shader material while leaving the context registered.
   */
  public disposeActiveMaterial(): void {
    this.manager.disposeActiveMaterial();
  }

  /**
   * Cleanup
   */
  public dispose(): void {
    this.manager.dispose();
    this.entries.clear();
  }

  /**
   * Get underlying manager (for advanced use)
   */
  public getManager(): ShaderManager {
    return this.manager;
  }
}
