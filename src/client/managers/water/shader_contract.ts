export interface DeclaredShaderContract {
  uniforms: string[];
  attributes: string[];
  samplers: string[];
}

export type ShaderContractLanguage = 'wgsl' | 'glsl';

const BABYLON_BUILTIN_UNIFORMS = new Set([
  'world',
  'worldView',
  'worldViewProjection',
  'view',
  'projection',
  'viewProjection',
  'worldInverseTranspose'
]);

function collect(source: string, pattern: RegExp): string[] {
  const values: string[] = [];
  let match = pattern.exec(source);

  while (match !== null) {
    values.push(match[1]!);
    match = pattern.exec(source);
  }

  return values;
}

function sortedUnique(values: Iterable<string>): string[] {
  return Array.from(new Set(values)).sort();
}

function parseWgsl(vertexSource: string, fragmentSource: string): DeclaredShaderContract {
  const source = `${vertexSource}\n${fragmentSource}`;

  return {
    uniforms: sortedUnique(collect(source, /^uniform\s+([A-Za-z_]\w*)\s*:/gm)),
    attributes: sortedUnique(collect(source, /^attribute\s+([A-Za-z_]\w*)\s*:/gm)),
    samplers: sortedUnique(collect(source, /^var\s+([A-Za-z_]\w*)\s*:\s*texture_/gm))
  };
}

function parseGlsl(vertexSource: string, fragmentSource: string): DeclaredShaderContract {
  const source = `${vertexSource}\n${fragmentSource}`;
  const uniforms: string[] = [];
  const samplers: string[] = [];
  const pattern =
    /^uniform\s+(?:(?:highp|mediump|lowp)\s+)?([A-Za-z_]\w*)\s+([A-Za-z_]\w*)(?:\s*\[[^\]]*\])?\s*;/gm;
  let match = pattern.exec(source);

  while (match !== null) {
    if (match[1]!.startsWith('sampler')) {
      samplers.push(match[2]!);
    } else {
      uniforms.push(match[2]!);
    }
    match = pattern.exec(source);
  }

  // Attributes come from vertex shader only
  const attributes = sortedUnique(
    collect(vertexSource, /^attribute\s+[A-Za-z_]\w*\s+([A-Za-z_]\w*)\s*;/gm).concat(
      collect(vertexSource, /^in\s+[A-Za-z_]\w*\s+([A-Za-z_]\w*)\s*;/gm)
    )
  );

  return {
    uniforms: sortedUnique(uniforms.filter((name) => !BABYLON_BUILTIN_UNIFORMS.has(name))),
    attributes,
    samplers: sortedUnique(samplers)
  };
}

export function parseDeclaredShaderContract(
  language: ShaderContractLanguage,
  vertexSource: string,
  fragmentSource: string
): DeclaredShaderContract {
  return language === 'wgsl'
    ? parseWgsl(vertexSource, fragmentSource)
    : parseGlsl(vertexSource, fragmentSource);
}
