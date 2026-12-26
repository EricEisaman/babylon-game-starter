#!/usr/bin/env node
import { promises as fs } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const repoRoot = path.resolve(process.cwd());
const srcRoot = path.join(repoRoot, 'src', 'client');

/** @typedef {'WebGL2' | 'WebGPU'} PlaygroundEngine */

/**
 * Parse `--engine=WebGL2|WebGPU` (default WebGL2).
 * @returns {PlaygroundEngine}
 */
function parseEngineArg() {
  const raw = process.argv.find((arg) => arg.startsWith('--engine='));
  if (!raw) {
    return 'WebGL2';
  }
  const value = raw.slice('--engine='.length).trim();
  if (value === 'WebGL2' || value === 'WebGPU') {
    return value;
  }
  console.error(`Invalid --engine=${value}. Use WebGL2 or WebGPU.`);
  process.exit(1);
}

// Every folder under src/client/ whose *.ts files must be bundled into the
// playground snippet. Keep this in sync with the transitive imports of the
// entry file below: if `managers/multiplayer_bootstrap.ts` imports
// `../sync/item_sync`, then `sync` must be listed here or the pasted snippet
// will fail to resolve the import inside https://playground.babylonjs.com.
// `scripts/check-playground-export.mjs` catches missing folders after export.
// `pwa/` is intentionally excluded — service worker code is Vite-only; playground
// uses utils/pwa_runtime.ts stubs wired from main.ts.
const exportRoots = [
  'config',
  'controllers',
  'datastar',
  'input',
  'managers',
  'simulation',
  'state',
  'sync',
  'types',
  'ui',
  'utils'
];

const entryFile = 'index.ts';

/**
 * @param {PlaygroundEngine} engine
 * @returns {string[]}
 */
function resolveOutputFiles(engine) {
  const fileName = engine === 'WebGPU' ? 'playground-wgpu.json' : 'playground.json';
  return [path.join(srcRoot, 'public', fileName), path.join(srcRoot, 'playground', fileName)];
}

async function walkTsFiles(absDir, relPrefix) {
  const entries = await fs.readdir(absDir, { withFileTypes: true });
  const files = [];

  for (const entry of entries) {
    const abs = path.join(absDir, entry.name);
    const rel = path.posix.join(relPrefix, entry.name);

    if (entry.isDirectory()) {
      files.push(...(await walkTsFiles(abs, rel)));
    } else if (entry.isFile() && entry.name.endsWith('.ts')) {
      files.push(rel);
    }
  }

  return files;
}

async function collectSourceFiles() {
  const files = [];

  for (const root of exportRoots) {
    const absRoot = path.join(srcRoot, root);
    try {
      const stat = await fs.stat(absRoot);
      if (stat.isDirectory()) {
        files.push(...(await walkTsFiles(absRoot, root)));
      }
    } catch {
      // Optional folder; ignore if missing.
    }
  }

  const absEntry = path.join(srcRoot, entryFile);
  await fs.access(absEntry);
  files.push(entryFile);

  files.sort((a, b) => a.localeCompare(b));
  return files;
}


/**
 * Convert ESM imports from '@babylonjs/core' to the ambient BABYLON global.
 * The playground resolves bare BABYLON.* through its bundled types, while a
 * root '@babylonjs/core' import makes type acquisition report classes and
 * enums as values only. Deep subpath imports (AudioV2, Misc/sceneOptimizer)
 * are left alone, matching the last valid exported manifest.
 */
function isBindingDeclarationName(node, parent) {
  return (
    (ts.isVariableDeclaration(parent) ||
      ts.isFunctionDeclaration(parent) ||
      ts.isClassDeclaration(parent) ||
      ts.isInterfaceDeclaration(parent) ||
      ts.isTypeAliasDeclaration(parent) ||
      ts.isEnumDeclaration(parent) ||
      ts.isParameter(parent) ||
      ts.isBindingElement(parent) ||
      ts.isTypeParameterDeclaration(parent) ||
      ts.isModuleDeclaration(parent)) &&
    parent.name === node
  );
}

function convertBabylonEsmImports(source, relPath) {
  const sourceFile = ts.createSourceFile(
    relPath,
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS
  );
  const imported = new Map();
  const edits = [];

  for (const statement of sourceFile.statements) {
    if (ts.isExportDeclaration(statement) && statement.moduleSpecifier) {
      if (statement.moduleSpecifier.text === '@babylonjs/core') {
        throw new Error(
          `${relPath}: re-export from '@babylonjs/core' cannot convert to the BABYLON global`
        );
      }
      continue;
    }
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) {
      continue;
    }
    if (statement.moduleSpecifier.text !== '@babylonjs/core') {
      continue;
    }
    const clause = statement.importClause;
    if (clause?.name) {
      throw new Error(
        `${relPath}: default import from '@babylonjs/core' cannot convert to the BABYLON global`
      );
    }
    const bindings = clause?.namedBindings;
    if (bindings && ts.isNamespaceImport(bindings)) {
      if (bindings.name.text !== 'BABYLON') {
        throw new Error(
          `${relPath}: namespace import "${bindings.name.text}" from '@babylonjs/core' ` +
            'cannot convert to the BABYLON global; name it BABYLON or use named imports'
        );
      }
    } else if (bindings && ts.isNamedImports(bindings)) {
      for (const element of bindings.elements) {
        const exportedName = (element.propertyName ?? element.name).text;
        const localName = element.name.text;
        if (imported.has(localName)) {
          throw new Error(`${relPath}: duplicate '@babylonjs/core' import of "${localName}"`);
        }
        imported.set(localName, exportedName);
      }
    }
    let end = statement.end;
    if (source[end] === '\r' && source[end + 1] === '\n') {
      end += 2;
    } else if (source[end] === '\n') {
      end += 1;
    }
    edits.push({ start: statement.getStart(sourceFile), end, text: '' });
  }

  if (edits.length === 0) {
    return source;
  }

  const visit = (node) => {
    if (
      ts.isImportTypeNode(node) &&
      ts.isLiteralTypeNode(node.argument) &&
      ts.isStringLiteral(node.argument.literal) &&
      node.argument.literal.text === '@babylonjs/core'
    ) {
      if (!node.qualifier) {
        throw new Error(`${relPath}: bare import('@babylonjs/core') type cannot convert`);
      }
      edits.push({
        start: node.getStart(sourceFile),
        end: node.end,
        text: `BABYLON.${node.qualifier.getText(sourceFile)}`
      });
      return;
    }
    if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments.length > 0 &&
      ts.isStringLiteral(node.arguments[0]) &&
      node.arguments[0].text === '@babylonjs/core'
    ) {
      throw new Error(`${relPath}: dynamic import('@babylonjs/core') cannot convert`);
    }
    if (ts.isIdentifier(node) && imported.has(node.text)) {
      const parent = node.parent;
      const replacement = `BABYLON.${imported.get(node.text)}`;
      if (ts.isImportSpecifier(parent) || ts.isNamespaceImport(parent)) {
        // Removed together with the import statement.
      } else if (ts.isPropertyAccessExpression(parent) && parent.name === node) {
        // Property name, not a reference to the import.
      } else if (ts.isQualifiedName(parent) && parent.right === node) {
        // Right side of a qualified name, not a reference to the import.
      } else if (
        (ts.isPropertyAssignment(parent) ||
          ts.isPropertySignature(parent) ||
          ts.isMethodSignature(parent) ||
          ts.isMethodDeclaration(parent) ||
          ts.isPropertyDeclaration(parent) ||
          ts.isGetAccessorDeclaration(parent) ||
          ts.isSetAccessorDeclaration(parent) ||
          ts.isEnumMember(parent)) &&
        parent.name === node
      ) {
        // Member name, not a reference to the import.
      } else if (ts.isShorthandPropertyAssignment(parent) && parent.name === node) {
        if (parent.objectAssignmentInitializer) {
          throw new Error(
            `${relPath}: shorthand "${node.text}" with a default cannot convert to ${replacement}`
          );
        }
        edits.push({
          start: node.getStart(sourceFile),
          end: node.end,
          text: `${node.text}: ${replacement}`
        });
      } else if (isBindingDeclarationName(node, parent)) {
        throw new Error(
          `${relPath}: "${node.text}" is imported from '@babylonjs/core' and also declared ` +
            `locally; rename the local declaration so conversion to ${replacement} is unambiguous`
        );
      } else if (ts.isExportSpecifier(parent)) {
        throw new Error(
          `${relPath}: exporting imported "${node.text}" cannot convert; ` +
            `export a const bound to ${replacement} in source instead`
        );
      } else if (
        (ts.isLabeledStatement(parent) ||
          ts.isBreakStatement(parent) ||
          ts.isContinueStatement(parent)) &&
        parent.label === node
      ) {
        // Label, not a reference to the import.
      } else {
        edits.push({ start: node.getStart(sourceFile), end: node.end, text: replacement });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);

  edits.sort((a, b) => b.start - a.start);
  let converted = source;
  for (const edit of edits) {
    converted = converted.slice(0, edit.start) + edit.text + converted.slice(edit.end);
  }
  return converted;
}

async function readFileMap(files) {
  const map = {};
  for (const relPath of files) {
    const absPath = path.join(srcRoot, relPath);
    map[relPath] = convertBabylonEsmImports(await fs.readFile(absPath, 'utf8'), relPath);
  }
  return map;
}

async function readImportMap() {
  // The Babylon Playground V2 manifest resolves bare specifiers through this import map
  // (specifier -> esm.sh URL). `recast-navigation` must be pinned to our installed version;
  // otherwise the Playground falls back to the older copy bundled by Babylon's navigation
  // plugin, which predates `importNavMesh` and breaks compilation.
  const pkgRaw = await fs.readFile(path.join(repoRoot, 'package.json'), 'utf8');
  const pkg = JSON.parse(pkgRaw);
  const recastRange = pkg.dependencies?.['recast-navigation'] ?? '0.43.1';
  const recastVersion = recastRange.replace(/^[^0-9]*/, '');
  // Deliberately no @babylonjs/core pin: pinning it in the import map makes
  // Playground type acquisition resolve core through esm.sh, whose incomplete
  // types report classes and enums as values only (BaseTexture, Matrix,
  // ShaderLanguage). Unpinned, the Playground uses its bundled types.
  return {
    'recast-navigation': `https://esm.sh/recast-navigation@${recastVersion}`
  };
}

/**
 * @param {PlaygroundEngine} engine
 */
function buildEnvelopeMeta(engine) {
  if (engine === 'WebGPU') {
    return {
      name: 'Babylon Game Starter (WebGPU)',
      description:
        'Generated from local source via npm run export:playground:webgpu (WebGPU engine)',
      tags: 'babylon-game-starter,webgpu'
    };
  }
  return {
    name: 'Babylon Game Starter',
    description: 'Generated from local source via npm run export:playground',
    tags: 'babylon-game-starter'
  };
}

async function generate() {
  const engine = parseEngineArg();
  const outputFiles = resolveOutputFiles(engine);
  const files = await collectSourceFiles();
  const fileMap = await readFileMap(files);
  const imports = await readImportMap();
  const meta = buildEnvelopeMeta(engine);

  const codeManifest = {
    v: 2,
    language: 'TS',
    entry: entryFile,
    imports,
    files: fileMap
  };

  const codeString = JSON.stringify(codeManifest);
  const payload = {
    code: codeString,
    unicode: Buffer.from(codeString, 'utf8').toString('base64'),
    engine,
    version: 2
  };

  const output = {
    payload: JSON.stringify(payload),
    name: meta.name,
    description: meta.description,
    tags: meta.tags
  };

  const serialized = JSON.stringify(output);

  for (const outPath of outputFiles) {
    await fs.mkdir(path.dirname(outPath), { recursive: true });
    await fs.writeFile(outPath, serialized, 'utf8');
  }

  console.log(`Generated playground JSON (${engine}) with ${files.length} TS files.`);
  for (const outPath of outputFiles) {
    console.log(`Wrote ${path.relative(repoRoot, outPath)}`);
  }
}

generate().catch((error) => {
  console.error('Failed to generate playground JSON:', error);
  process.exit(1);
});
