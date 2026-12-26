import { lakeDefinition } from './lake_definition';

/**
 * Shader definitions registry batch. Only the lake GLSL shader is ported
 * (sigma-water Phase One is GLSL/WebGL2 only; WebGPU is out of scope).
 */
export const SHADER_DEFINITIONS = [lakeDefinition];
