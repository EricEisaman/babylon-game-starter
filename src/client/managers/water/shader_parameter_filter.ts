import { parseDeclaredShaderContract, type ShaderContractLanguage } from './shader_contract';
import { SHADER_DEFINITIONS } from './shader_definitions';
import {
  getWaterTypeById,
  SHADER_CONTROL_KEYS,
  type ShaderControlKey,
  type WaterTypeId
} from './water_type_registry';

export type { ShaderContractLanguage };

const supportedControlKeysCache = new Map<string, readonly ShaderControlKey[]>();

/**
 * Listed controls that the selected shader language actually declares,
 * plus controls consumed on CPU. Without a language, returns the listed
 * union across both languages.
 */
export function getSupportedShaderControlKeys(
  shaderId: WaterTypeId,
  language?: ShaderContractLanguage
): readonly ShaderControlKey[] {
  const water = getWaterTypeById(shaderId);

  if (!language) {
    return water.shaderControlKeys;
  }

  const cacheKey = `${shaderId}:${language}`;
  const cached = supportedControlKeysCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  const definition = SHADER_DEFINITIONS.find((candidate) => candidate.id === shaderId);
  if (!definition) {
    throw new Error(`${shaderId} is missing its shader definition`);
  }

  // Phase One: Lake is GLSL only. Try requested language, then fall back to GLSL if not available.
  let source = language === 'wgsl' ? definition.shader.fallback : definition.shader;
  let actualLanguage = language;

  if (!source && language === 'wgsl') {
    // WGSL not available; fall back to GLSL for Phase One
    source = definition.shader;
    actualLanguage = 'glsl';
  }

  if (!source) {
    throw new Error(`${shaderId} is missing both GLSL and WGSL shaders`);
  }

  const declared = new Set(
    parseDeclaredShaderContract(actualLanguage, source.vertex, source.fragment).uniforms
  );
  const cpuControlKeys = new Set(water.cpuControlKeys ?? []);
  const supported = water.shaderControlKeys.filter(
    (key) => declared.has(key) || cpuControlKeys.has(key)
  );

  supportedControlKeysCache.set(cacheKey, supported);
  return supported;
}

export function isShaderControlKey(key: string): boolean {
  return (SHADER_CONTROL_KEYS as readonly string[]).includes(key);
}

export function filterParameterStateForShader(
  parameterState: Record<string, number>,
  shaderId: WaterTypeId,
  language?: ShaderContractLanguage
): Record<string, number> {
  const supported = new Set(getSupportedShaderControlKeys(shaderId, language) as readonly string[]);
  const next: Record<string, number> = {};

  for (const [key, value] of Object.entries(parameterState)) {
    if (!isShaderControlKey(key) || supported.has(key)) {
      next[key] = value;
    }
  }

  return next;
}

export function isParameterSupportedForShader(
  key: string,
  shaderId: WaterTypeId,
  language?: ShaderContractLanguage
): boolean {
  if (!isShaderControlKey(key)) {
    return true;
  }

  return getSupportedShaderControlKeys(shaderId, language).includes(key as ShaderControlKey);
}
