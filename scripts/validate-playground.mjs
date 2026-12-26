#!/usr/bin/env node
// Static validation of generated Babylon Playground manifests.
// Catches the failure class where ESM imports from '@babylonjs/core' survive
// export: the converter must turn them into ambient BABYLON.* references.
// Usage: npm run playground:validator [-- path/to/playground.json ...]
import { promises as fs } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const repoRoot = path.resolve(process.cwd());
const defaultManifests = [
  'src/client/public/playground.json',
  'src/client/public/playground-wgpu.json'
];
const args = process.argv.slice(2);
const manifestPaths = (args.length > 0 ? args : defaultManifests).map((p) =>
  path.resolve(repoRoot, p)
);

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function resolveRelative(fromFile, specifier) {
  if (!specifier.startsWith('.')) {
    return null;
  }
  return path.posix.normalize(path.posix.join(path.posix.dirname(fromFile), specifier));
}

function pickManifestKey(files, resolved) {
  const candidates = [resolved, `${resolved}.ts`, path.posix.join(resolved, 'index.ts')];
  if (resolved.endsWith('.js')) {
    candidates.push(`${resolved.slice(0, -3)}.ts`);
  }
  return candidates.find((candidate) => Object.hasOwn(files, candidate)) ?? null;
}

function validateManifest(manifestPath, raw) {
  const errors = [];
  const warnings = [];
  const rel = path.relative(repoRoot, manifestPath);

  let outer;
  try {
    outer = JSON.parse(raw);
  } catch (err) {
    return { errors: [`${rel}: outer JSON does not parse: ${err.message}`], warnings, summary: null };
  }
  for (const key of ['payload', 'name', 'description', 'tags']) {
    if (typeof outer[key] !== 'string' || outer[key].length === 0) {
      errors.push(`${rel}: outer "${key}" must be a non-empty string`);
    }
  }
  if (errors.length > 0) {
    return { errors, warnings, summary: null };
  }

  let payload;
  try {
    payload = JSON.parse(outer.payload);
  } catch (err) {
    return { errors: [`${rel}: payload does not parse: ${err.message}`], warnings, summary: null };
  }
  const expectedEngine = path.basename(manifestPath).includes('wgpu') ? 'WebGPU' : 'WebGL2';
  if (payload.engine !== expectedEngine) {
    errors.push(`${rel}: payload.engine is "${payload.engine}", expected "${expectedEngine}"`);
  }
  if (payload.version !== 2) {
    errors.push(`${rel}: payload.version is ${payload.version}, expected 2`);
  }
  if (typeof payload.code !== 'string' || typeof payload.unicode !== 'string') {
    errors.push(`${rel}: payload.code and payload.unicode must be strings`);
    return { errors, warnings, summary: null };
  }
  if (Buffer.from(payload.code, 'utf8').toString('base64') !== payload.unicode) {
    errors.push(`${rel}: payload.unicode is not the base64 of payload.code`);
  }

  let code;
  try {
    code = JSON.parse(payload.code);
  } catch (err) {
    errors.push(`${rel}: payload.code does not parse: ${err.message}`);
    return { errors, warnings, summary: null };
  }
  if (code.v !== 2) {
    errors.push(`${rel}: code.v is ${code.v}, expected 2`);
  }
  if (code.language !== 'TS') {
    errors.push(`${rel}: code.language is "${code.language}", expected "TS"`);
  }
  if (!isPlainObject(code.imports)) {
    errors.push(`${rel}: code.imports must be an object`);
    code.imports = {};
  }
  if (Object.hasOwn(code.imports, '@babylonjs/core')) {
    errors.push(
      `${rel}: import map pins '@babylonjs/core'; pinning it breaks Playground type ` +
        'acquisition. The converter must emit BABYLON.* references instead.'
    );
  }
  for (const [specifier, url] of Object.entries(code.imports)) {
    if (typeof url !== 'string' || !url.startsWith('https://')) {
      errors.push(`${rel}: import map entry "${specifier}" is not an https URL`);
    }
  }
  if (!isPlainObject(code.files)) {
    errors.push(`${rel}: code.files must be an object`);
    return { errors, warnings, summary: null };
  }
  const files = code.files;
  if (typeof code.entry !== 'string' || !Object.hasOwn(files, code.entry)) {
    errors.push(`${rel}: entry "${code.entry}" is missing from code.files`);
  }

  const graph = new Map();
  let babylonRefs = 0;
  let deepCoreImports = 0;

  for (const [fileName, source] of Object.entries(files)) {
    if (!fileName.endsWith('.ts') || fileName.includes('\\') || fileName.startsWith('/')) {
      errors.push(`${rel}: file key "${fileName}" is not a POSIX .ts path`);
    }
    if (typeof source !== 'string' || source.length === 0) {
      errors.push(`${rel}: file "${fileName}" has no source text`);
      continue;
    }
    const sourceFile = ts.createSourceFile(
      fileName,
      source,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TS
    );
    for (const diagnostic of sourceFile.parseDiagnostics ?? []) {
      const pos =
        diagnostic.start !== undefined
          ? sourceFile.getLineAndCharacterOfPosition(diagnostic.start)
          : null;
      const where = pos ? `${fileName}:${pos.line + 1}:${pos.character + 1}` : fileName;
      errors.push(
        `${rel}: ${where} parse error: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, ' ')}`
      );
    }

    const edges = new Set();
    graph.set(fileName, edges);

    const checkSpecifier = (specifier, kind) => {
      if (specifier === '@babylonjs/core') {
        errors.push(
          `${rel}: ${fileName} still has a ${kind} from '@babylonjs/core'; ` +
            'the converter must turn it into BABYLON.* references'
        );
        return;
      }
      if (specifier.startsWith('@babylonjs/core/')) {
        deepCoreImports += 1;
        return;
      }
      const resolved = resolveRelative(fileName, specifier);
      if (resolved !== null) {
        const key = pickManifestKey(files, resolved);
        if (!key) {
          errors.push(
            `${rel}: ${fileName} imports "${specifier}" which resolves to "${resolved}", ` +
              'not in the manifest'
          );
        } else {
          edges.add(key);
        }
        return;
      }
      if (!Object.hasOwn(code.imports, specifier)) {
        errors.push(
          `${rel}: ${fileName} imports bare specifier "${specifier}" which is not in the import map`
        );
      }
    };

    const visit = (node) => {
      if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
        const bindings = node.importClause?.namedBindings;
        if (bindings && ts.isNamespaceImport(bindings) && bindings.name.text === 'BABYLON') {
          errors.push(
            `${rel}: ${fileName} has \`import * as BABYLON\` which shadows the ambient global`
          );
        }
        checkSpecifier(node.moduleSpecifier.text, 'import');
      } else if (
        ts.isExportDeclaration(node) &&
        node.moduleSpecifier &&
        ts.isStringLiteral(node.moduleSpecifier)
      ) {
        checkSpecifier(node.moduleSpecifier.text, 're-export');
      } else if (
        ts.isImportTypeNode(node) &&
        ts.isLiteralTypeNode(node.argument) &&
        ts.isStringLiteral(node.argument.literal)
      ) {
        checkSpecifier(node.argument.literal.text, 'import type');
      } else if (
        ts.isCallExpression(node) &&
        node.expression.kind === ts.SyntaxKind.ImportKeyword &&
        node.arguments.length > 0 &&
        ts.isStringLiteral(node.arguments[0])
      ) {
        const specifier = node.arguments[0].text;
        if (specifier.startsWith('.')) {
          errors.push(`${rel}: ${fileName} has a dynamic relative import "${specifier}"`);
        } else {
          checkSpecifier(specifier, 'dynamic import');
        }
      }

      if (
        ts.isPropertyAccessExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        ts.isIdentifier(node.expression.expression) &&
        node.expression.expression.text === 'BABYLON' &&
        node.expression.name.text === 'BABYLON'
      ) {
        errors.push(`${rel}: ${fileName} has a BABYLON.BABYLON. double prefix`);
      }
      if (
        ts.isIdentifier(node) &&
        node.text === 'BABYLON' &&
        !ts.isImportSpecifier(node.parent) &&
        !ts.isNamespaceImport(node.parent) &&
        !(ts.isPropertyAccessExpression(node.parent) && node.parent.name === node)
      ) {
        babylonRefs += 1;
      }
      ts.forEachChild(node, visit);
    };
    visit(sourceFile);
  }

  const reachable = new Set();
  if (typeof code.entry === 'string' && Object.hasOwn(files, code.entry)) {
    const queue = [code.entry];
    while (queue.length > 0) {
      const current = queue.shift();
      if (reachable.has(current)) {
        continue;
      }
      reachable.add(current);
      for (const next of graph.get(current) ?? []) {
        if (!reachable.has(next)) {
          queue.push(next);
        }
      }
    }
  }
  const unreachable = Object.keys(files).filter((fileName) => !reachable.has(fileName));
  if (unreachable.length > 0) {
    warnings.push(
      `${rel}: ${unreachable.length} file(s) unreachable from ${code.entry}: ` +
        unreachable.slice(0, 10).join(', ') +
        (unreachable.length > 10 ? ', ...' : '')
    );
  }

  return {
    errors,
    warnings,
    summary:
      `${rel}: ${Object.keys(files).length} files, ${reachable.size} reachable, ` +
      `${babylonRefs} BABYLON refs, ${deepCoreImports} deep @babylonjs/core/* imports`
  };
}

let totalErrors = 0;
for (const manifestPath of manifestPaths) {
  const rel = path.relative(repoRoot, manifestPath);
  let raw;
  try {
    raw = await fs.readFile(manifestPath, 'utf8');
  } catch (err) {
    console.error(`${rel}: cannot read manifest: ${err.message}`);
    totalErrors += 1;
    continue;
  }
  const { errors, warnings, summary } = validateManifest(manifestPath, raw);
  for (const warning of warnings) {
    console.warn(`warning: ${warning}`);
  }
  if (errors.length > 0) {
    console.error(`${rel}: ${errors.length} problem(s):`);
    for (const error of errors) {
      console.error(`  - ${error}`);
    }
    totalErrors += errors.length;
  } else {
    console.log(`${summary} — OK`);
  }
}

if (totalErrors > 0) {
  console.error(`\nplayground validation failed (${totalErrors} problem(s)).`);
  process.exit(1);
}
