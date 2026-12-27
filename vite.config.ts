import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

import {
  buildSocialMetaTags,
  buildWebManifest,
  loadBrandingConfigJson,
  renderSocialMetaHtml,
  resolveBrandingConfig
} from './src/deployment/branding/load_branding_config.mjs';
import { resolveChatProxy } from './src/deployment/chat-proxy/resolve.mjs';
import { validateChatProxyConfig } from './src/deployment/chat-proxy/validate.mjs';
import deploymentSettings from './src/deployment/settings/settings';

import type { EndpointService } from './src/deployment/types/settings';

// Use fileURLToPath so spaces in the repo path (e.g. "SIGMA PRODUCTIONS") are
// decoded. URL.pathname keeps "%20", which points at a different directory than
// the real workspace and breaks the HTML entry / dev server.
const clientRoot = fileURLToPath(new URL('./src/client/', import.meta.url));
const distOutDir = fileURLToPath(new URL('./dist/', import.meta.url));
const repoRoot = fileURLToPath(new URL('.', import.meta.url));

const COMMIT_SHA_PATTERN = /^[0-9a-f]{40}$/i;

function normalizeCommitSha(value: string | undefined): string | null {
  const candidate = value?.trim();
  return candidate && COMMIT_SHA_PATTERN.test(candidate) ? candidate.toLowerCase() : null;
}

function resolveBuildCommit(): string {
  const hostCommit =
    normalizeCommitSha(process.env.GITHUB_SHA) ??
    normalizeCommitSha(process.env.COMMIT_REF) ??
    normalizeCommitSha(process.env.RENDER_GIT_COMMIT);
  if (hostCommit) {
    return hostCommit;
  }

  try {
    const localCommit = normalizeCommitSha(
      execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoRoot, encoding: 'utf8' })
    );
    if (localCommit) {
      return localCommit;
    }
  } catch {
    // Use the explicit failure below when no commit source is available.
  }

  throw new Error(
    'Unable to determine build commit for version.json. Set GITHUB_SHA, COMMIT_REF, or RENDER_GIT_COMMIT, or build from a Git checkout.'
  );
}

const isStaticGithub =
  deploymentSettings.host === 'github.io' && deploymentSettings.type === 'static';

const base = isStaticGithub ? (deploymentSettings.static?.basePath ?? '/') : '/';

const brandingResolved = resolveBrandingConfig(loadBrandingConfigJson());
const webManifest = buildWebManifest(brandingResolved, base);
const publicUrl = deploymentSettings.static?.publicUrl;
const socialMetaTags = buildSocialMetaTags(brandingResolved, { base, publicUrl });
const socialMetaHtml = renderSocialMetaHtml(socialMetaTags);

const chatProxy = resolveChatProxy(deploymentSettings, process.env);
const escapedChatProxyPrefix = chatProxy.proxyPrefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const chatDevProxy =
  chatProxy.mode === 'same-origin-proxy'
    ? {
        [chatProxy.proxyPrefix]: {
          target: chatProxy.upstreamUrl,
          changeOrigin: true,
          rewrite: (path: string) => path.replace(new RegExp(`^${chatProxy.proxyPrefix}`), '')
        }
      }
    : {};

// Longer prefixes must win: `/api` matches `/api/multiplayer/*` if registered first,
// sending multiplayer traffic to the wrong backend (Node :8787 vs Go :5000).
const proxiedServices = deploymentSettings.services
  .filter((service: EndpointService) => typeof service.localPort === 'number')
  .slice()
  .sort((a, b) => b.routePrefix.length - a.routePrefix.length);

const serviceProxy = Object.fromEntries(
  proxiedServices.map((service: EndpointService) => [
    service.routePrefix,
    {
      target: `http://127.0.0.1:${service.localPort}`,
      changeOrigin: true
    }
  ])
) as Record<
  string,
  { target: string; changeOrigin: boolean; timeout?: number; proxyTimeout?: number }
>;

// Long-lived SSE streams must not inherit http-proxy default timeouts (can drop ~10s in dev).
const multiplayerPrefix = proxiedServices.find((s) => s.name === 'multiplayer')?.routePrefix;
if (multiplayerPrefix && serviceProxy[multiplayerPrefix]) {
  serviceProxy[multiplayerPrefix] = {
    ...serviceProxy[multiplayerPrefix],
    timeout: 0,
    proxyTimeout: 0
  };
}

const cacheFirstRuntime = [
  {
    urlPattern: new RegExp(`^${escapedChatProxyPrefix}/`),
    handler: 'NetworkOnly' as const
  },
  {
    urlPattern: /^\/api\//,
    handler: 'NetworkOnly' as const
  },
  {
    urlPattern: ({ request, sameOrigin }: { request: Request; sameOrigin: boolean }) =>
      sameOrigin &&
      (request.destination === 'image' ||
        request.destination === 'font' ||
        request.destination === 'style' ||
        request.destination === 'script' ||
        request.url.includes('/branding/')),
    handler: 'CacheFirst' as const,
    options: {
      cacheName: 'local-assets',
      expiration: {
        maxEntries: 256,
        maxAgeSeconds: 60 * 60 * 24 * 30
      }
    }
  },
  {
    urlPattern: /^https:\/\/raw\.githubusercontent\.com\/.*/i,
    handler: 'CacheFirst' as const,
    options: {
      cacheName: 'game-models',
      expiration: {
        maxEntries: 128,
        maxAgeSeconds: 60 * 60 * 24 * 30
      },
      cacheableResponse: {
        statuses: [0, 200]
      }
    }
  },
  {
    urlPattern: /^https:\/\/cdn\.babylonjs\.com\/.*/i,
    handler: 'CacheFirst' as const,
    options: {
      cacheName: 'babylon-cdn',
      expiration: {
        maxEntries: 64,
        maxAgeSeconds: 60 * 60 * 24 * 30
      },
      cacheableResponse: {
        statuses: [0, 200]
      }
    }
  }
];

export default defineConfig(async () => {
  await validateChatProxyConfig(repoRoot, deploymentSettings);

  return {
    root: clientRoot,
    base,
    define: {
      'import.meta.env.VITE_CHAT_UPSTREAM_URL': JSON.stringify(chatProxy.upstreamUrl)
    },
    server: {
      port: 3000,
      open: false,
      host: '0.0.0.0',
      strictPort: false,
      proxy: {
        ...serviceProxy,
        ...chatDevProxy
      }
    },
    build: {
      target: 'ES2020',
      outDir: distOutDir,
      sourcemap: true,
      emptyOutDir: true
    },
    plugins: [
      {
        name: 'version-marker',
        generateBundle() {
          this.emitFile({
            type: 'asset',
            fileName: 'version.json',
            source: `${JSON.stringify({ version: 1, commit: resolveBuildCommit() }, null, 2)}\n`
          });
        }
      },
      {
        name: 'branding-social-meta',
        transformIndexHtml(html: string) {
          const withTitle = html.replace(
            /<title>[^<]*<\/title>/,
            `<title>${socialMetaTags.title.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</title>`
          );
          return withTitle.replace('</head>', `    ${socialMetaHtml}\n</head>`);
        }
      },
      ...(brandingResolved.pwa.enabled
        ? [
            VitePWA({
              registerType: 'prompt',
              injectRegister: false,
              includeAssets: ['branding/**/*'],
              manifest: webManifest,
              workbox: {
                globPatterns: ['**/*.{js,css,html,ico,png,svg,webp,woff2,json}'],
                globIgnores: ['**/playground.json', '**/playground/**', '**/version.json'],
                navigateFallback: 'index.html',
                navigateFallbackDenylist: [/^\/api\//, new RegExp(`^${escapedChatProxyPrefix}/`)],
                maximumFileSizeToCacheInBytes: 10 * 1024 * 1024,
                cleanupOutdatedCaches: true,
                runtimeCaching: cacheFirstRuntime
              },
              devOptions: {
                enabled: true,
                type: 'module'
              }
            })
          ]
        : [])
    ]
  };
});
