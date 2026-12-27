#!/usr/bin/env node
import { promises as fs } from 'node:fs';
import path from 'node:path';
import deploymentSettings from '../settings/settings.mjs';
import { validateChatProxyConfig } from '../chat-proxy/validate.mjs';

const repoRoot = path.resolve(process.cwd());

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function validateSettings(settings) {
  const allowedHosts = new Set(['github.io', 'netlify', 'render.com']);
  const allowedTypes = new Set(['web-service', 'static']);
  const allowedServiceTypes = new Set(['node', 'rust', 'go', 'python']);
  const allowedPythonFrameworks = new Set(['flask', 'falcon', 'bottle']);

  assert(allowedHosts.has(settings.host), `Unsupported host: ${settings.host}`);
  assert(allowedTypes.has(settings.type), `Unsupported deployment type: ${settings.type}`);

  if (settings.host === 'github.io' || settings.host === 'netlify') {
    assert(
      settings.type === 'static',
      `${settings.host} only supports static deployment type in this project.`
    );
  }

  const nameSet = new Set();
  for (const service of settings.services ?? []) {
    assert(service && typeof service === 'object', 'Each service entry must be an object.');
    assert(typeof service.name === 'string' && service.name.length > 0, 'Service name is required.');
    assert(!nameSet.has(service.name), `Duplicate service name: ${service.name}`);
    nameSet.add(service.name);
    assert(allowedServiceTypes.has(service.type), `Unsupported service type for ${service.name}.`);
    assert(
      typeof service.routePrefix === 'string' && service.routePrefix.startsWith('/'),
      `Service routePrefix must start with '/': ${service.name}`
    );
    if (service.localPort !== undefined) {
      assert(Number.isInteger(service.localPort) && service.localPort > 0, `Invalid localPort for ${service.name}.`);
    }

    if (service.type === 'python') {
      assert(
        typeof service.pythonFramework === 'string' && allowedPythonFrameworks.has(service.pythonFramework),
        `Python service ${service.name} requires pythonFramework: flask | falcon | bottle.`
      );
    } else {
      assert(
        service.pythonFramework === undefined,
        `pythonFramework is only valid for python services: ${service.name}`
      );
    }
  }

  if (settings.host === 'github.io' && settings.type === 'static') {
    const gp = settings.static?.githubPages;
    if (gp && typeof gp === 'object') {
      if (gp.deployBranch !== undefined) {
        assert(typeof gp.deployBranch === 'string', 'static.githubPages.deployBranch must be a string.');
        assert(gp.deployBranch.length > 0, 'static.githubPages.deployBranch must be non-empty.');
        assert(
          /^[A-Za-z0-9._/-]+$/.test(gp.deployBranch),
          'static.githubPages.deployBranch contains unsupported characters (use letters, digits, ._-/).'
        );
      }
      if (gp.environmentName !== undefined) {
        assert(typeof gp.environmentName === 'string', 'static.githubPages.environmentName must be a string.');
        assert(gp.environmentName.length > 0, 'static.githubPages.environmentName must be non-empty.');
        assert(
          /^[A-Za-z0-9._-]+$/.test(gp.environmentName),
          'static.githubPages.environmentName contains unsupported characters (use letters, digits, ._-).'
        );
      }
    }
  }
}

async function ensureDir(absPath) {
  await fs.mkdir(absPath, { recursive: true });
}

async function fileExists(absPath) {
  try {
    await fs.access(absPath);
    return true;
  } catch {
    return false;
  }
}

async function writeFile(absPath, content) {
  await ensureDir(path.dirname(absPath));
  await fs.writeFile(absPath, content, 'utf8');
}

async function scaffoldService(service) {
  const serviceRoot = path.join(repoRoot, 'src', 'server', service.name);
  await ensureDir(serviceRoot);

  const readmePath = path.join(serviceRoot, 'README.md');
  if (!(await fileExists(readmePath))) {
    await writeFile(
      readmePath,
      `# ${service.name}\n\nRuntime: ${service.type}\nRoute prefix: ${service.routePrefix}\n\nThis folder is scaffolded from deployment settings.\n`
    );
  }

  if (service.type === 'node') {
    const entry = path.join(serviceRoot, 'index.ts');
    if (!(await fileExists(entry))) {
      await writeFile(
        entry,
        `export function healthcheck() {\n  return { ok: true, service: '${service.name}' };\n}\n`
      );
    }
  }

  if (service.type === 'rust') {
    const cargo = path.join(serviceRoot, 'Cargo.toml');
    const srcMain = path.join(serviceRoot, 'src', 'main.rs');
    if (!(await fileExists(cargo))) {
      await writeFile(
        cargo,
        `[package]\nname = "${service.name}"\nversion = "0.1.0"\nedition = "2021"\n\n[dependencies]\n`
      );
    }
    if (!(await fileExists(srcMain))) {
      await writeFile(srcMain, 'fn main() {\n    println!("service starting");\n}\n');
    }
  }

  if (service.type === 'go') {
    const goMod = path.join(serviceRoot, 'go.mod');
    const mainGo = path.join(serviceRoot, 'main.go');
    if (!(await fileExists(goMod))) {
      await writeFile(goMod, `module ${service.name}\n\ngo 1.22\n`);
    }
    if (!(await fileExists(mainGo))) {
      await writeFile(mainGo, 'package main\n\nimport "fmt"\n\nfunc main() {\n\tfmt.Println("service starting")\n}\n');
    }
  }

  if (service.type === 'python') {
    const requirementsPath = path.join(serviceRoot, 'requirements.txt');
    const appPath = path.join(serviceRoot, 'app.py');
    const framework = service.pythonFramework;

    if (!(await fileExists(requirementsPath))) {
      await writeFile(requirementsPath, `${framework}\n`);
    }

    if (!(await fileExists(appPath))) {
      if (framework === 'flask') {
        await writeFile(
          appPath,
          `from flask import Flask\n\napp = Flask(__name__)\n\n@app.get('/health')\ndef health():\n    return {'ok': True, 'service': '${service.name}'}\n`
        );
      }

      if (framework === 'falcon') {
        await writeFile(
          appPath,
          `import falcon\n\nclass HealthResource:\n    def on_get(self, req, resp):\n        resp.media = {'ok': True, 'service': '${service.name}'}\n\napp = falcon.App()\napp.add_route('/health', HealthResource())\n`
        );
      }

      if (framework === 'bottle') {
        await writeFile(
          appPath,
          `from bottle import Bottle\n\napp = Bottle()\n\n@app.get('/health')\ndef health():\n    return {'ok': True, 'service': '${service.name}'}\n`
        );
      }
    }
  }
}

function createRenderYaml(settings) {
  if (settings.type === 'static') {
    return `services:\n  - type: static_site\n    name: babylon-game-starter\n    buildCommand: npm ci && npm run build\n    staticPublishPath: ./dist\n    pullRequestPreviewsEnabled: false\n    envVars:\n      - key: NODE_VERSION\n        value: 24\n`;
  }

  return `services:\n  - type: web\n    name: babylon-game-starter\n    env: docker\n    plan: free\n    region: oregon\n    dockerfilePath: ./Dockerfile\n    dockerContext: .\n    healthCheckPath: /\n    autoDeploy: true\n    envVars:\n      - key: NODE_ENV\n        value: production\n      - key: PORT\n        value: 10000\n      # Optional: override Chat Slayer upstream (https origin). Defaults from deploy/chat-proxy.env.defaults.\n      # - key: CHAT_UPSTREAM_URL\n      #   value: https://chat-slayer.onrender.com\n`;
}

function createNetlifyToml(resolved) {
  const chatRedirect =
    resolved.mode === 'same-origin-proxy' && resolved.materializer === 'netlify-redirect'
      ? `
[[redirects]]
from = "${resolved.proxyPrefix}/*"
to = "${resolved.upstreamUrl}/:splat"
status = 200
force = true
`
      : '';

  return `[build]
command = "npm ci && npm run deploy:prepare && npm run build"
publish = "dist"

[build.environment]
NODE_VERSION = "24"
NODE_OPTIONS = "--max-old-space-size=4096"
${chatRedirect}
[[redirects]]
from = "/*"
to = "/index.html"
status = 200
`;
}

async function writeChatProxyArtifacts(resolved) {
  const deployDir = path.join(repoRoot, 'deploy');
  await writeFile(
    path.join(deployDir, 'chat-proxy.env.defaults'),
    [
      '# Defaults for nginx chat proxy. Regenerate: npm run deploy:prepare',
      '# Override at runtime: CHAT_UPSTREAM_URL (https origin only)',
      `CHAT_UPSTREAM_URL=${resolved.upstreamUrl}`,
      `CHAT_PROXY_PREFIX=${resolved.proxyPrefix}`,
      `CHAT_PROXY_HOST=${resolved.upstreamHost}`,
      ''
    ].join('\n')
  );
}

function createGithubPagesWorkflow(settings) {
  const deployBranch = settings.static?.githubPages?.deployBranch ?? 'gh-deploy';
  const environmentName = settings.static?.githubPages?.environmentName ?? 'github-pages';
  const branchesYaml = JSON.stringify(deployBranch);
  const environmentYaml = JSON.stringify(environmentName);
  return `name: Deploy GitHub Pages

on:
  push:
    branches: [${branchesYaml}]
  # Push to ${deployBranch}, or workflow_dispatch with Use workflow from = ${deployBranch}.
  workflow_dispatch:

permissions:
  contents: read
  pages: write
  id-token: write

concurrency:
  group: "pages"
  cancel-in-progress: true

jobs:
  assert_deploy_branch:
    runs-on: ubuntu-latest
    steps:
      - name: Only deploy branch may reach the ${environmentName} environment
        run: |
          if [ "\${GITHUB_REF}" != "refs/heads/${deployBranch}" ]; then
            echo "::error::Pages deploy must use ref refs/heads/${deployBranch} (push to that branch, or Run workflow with Use workflow from = ${deployBranch}). Current: \${GITHUB_REF}"
            exit 1
          fi

  build:
    runs-on: ubuntu-latest
    needs: assert_deploy_branch
    steps:
      - uses: actions/checkout@v7
      - uses: actions/setup-node@v7
        with:
          node-version: 24
          cache: npm
      - run: npm ci
      - run: npm run build
      - uses: actions/upload-pages-artifact@v5
        with:
          path: dist

  deploy:
    if: \${{ github.ref == 'refs/heads/${deployBranch}' }}
    environment:
      name: ${environmentYaml}
      url: \${{ steps.deployment.outputs.page_url }}
    runs-on: ubuntu-latest
    needs: build
    steps:
      - id: deployment
        uses: actions/deploy-pages@v5
`;
}

async function writeHostArtifacts(settings, resolved) {
  if (settings.host === 'render.com') {
    await writeFile(path.join(repoRoot, 'render.yaml'), createRenderYaml(settings));
  }

  if (settings.host === 'netlify' && settings.type === 'static') {
    await writeFile(path.join(repoRoot, 'netlify.toml'), createNetlifyToml(resolved));
  }

  if (settings.host === 'github.io' && settings.type === 'static') {
    await writeFile(
      path.join(repoRoot, '.github', 'workflows', 'deploy-github-pages.yml'),
      createGithubPagesWorkflow(settings)
    );
  }
}

async function writeSettingsDeclarations(settings) {
  const settingsDir = path.join(repoRoot, 'src', 'deployment', 'settings');
  const declaration = `declare const deploymentSettings: import('../types/settings').DeploymentSettings<'${settings.host}'>;\n\nexport default deploymentSettings;\n`;

  await writeFile(path.join(settingsDir, 'settings.mjs.d.ts'), declaration);
  await writeFile(path.join(settingsDir, 'settings.d.mts'), declaration);

  const settingsPath = path.join(settingsDir, 'settings.mjs');
  const source = await fs.readFile(settingsPath, 'utf8');
  const pattern = /DeploymentSettings<'[^']+'>/;
  assert(pattern.test(source), 'settings.mjs must declare DeploymentSettings<host> in its JSDoc type.');
  const updated = source.replace(pattern, `DeploymentSettings<'${settings.host}'>`);
  if (updated !== source) {
    await fs.writeFile(settingsPath, updated, 'utf8');
  }
}

async function main() {
  const args = process.argv.slice(2);
  assert(
    args.every((arg) => arg === '--declarations-only'),
    `Unsupported argument: ${args.find((arg) => arg !== '--declarations-only')}`
  );

  validateSettings(deploymentSettings);
  await writeSettingsDeclarations(deploymentSettings);

  if (args.includes('--declarations-only')) {
    console.log(`Wrote settings declarations for host=${deploymentSettings.host}`);
    return;
  }

  const resolved = await validateChatProxyConfig(repoRoot, deploymentSettings);

  for (const service of deploymentSettings.services ?? []) {
    await scaffoldService(service);
  }

  await writeChatProxyArtifacts(resolved);
  await writeHostArtifacts(deploymentSettings, resolved);

  console.log(`Prepared deployment for host=${deploymentSettings.host} type=${deploymentSettings.type}`);
  console.log(`Services: ${(deploymentSettings.services ?? []).map((s) => s.name).join(', ') || '(none)'}`);
  console.log(
    `Chat proxy: mode=${resolved.mode} materializer=${resolved.materializer} prefix=${resolved.proxyPrefix} upstream=${resolved.upstreamUrl}`
  );
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
