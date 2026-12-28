<p align="center">
  <img src="resources/banner.webp" alt="Babylon Game Starter" width="100%" />
</p>

<p align="center"><em>A modular, configuration-driven 3D game framework built with Babylon.js v9, TypeScript, and Vite.</em></p>

<p align="center">

[![Release](https://img.shields.io/badge/release-v1.8.0-blue)](https://github.com/EricEisaman/babylon-game-starter/releases)
[![Live demo](https://img.shields.io/badge/Live_demo-GitHub_Pages-2ea44f)](https://ericeisaman.github.io/babylon-game-starter/)
[![CI](https://github.com/EricEisaman/babylon-game-starter/actions/workflows/typecheck.yml/badge.svg)](https://github.com/EricEisaman/babylon-game-starter/actions/workflows/typecheck.yml)
[![Babylon.js](https://img.shields.io/badge/Babylon.js-v9-BB464B?logo=babylon.js&logoColor=white)](https://www.babylonjs.com)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![Node](https://img.shields.io/badge/Node-%E2%89%A520.19-339933?logo=node.js&logoColor=white)](https://nodejs.org)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

</p>

Babylon Game Starter provides a complete, ready-to-run foundation for building interactive 3D browser games. It ships with physics-based character movement, an environment system, collectibles, inventory, a behavior trigger system (proximity and fall-out-of-map), particle effects, an AudioV2-powered sound engine, and full mobile control support — all driven by configuration files. The same client can be bundled for the **Babylon.js Playground** via `playground.json`.

**Current release: [v1.8.0](#v180)** — Tropical Compound collision shell, iPad hybrid input UX, Vite-only multiplayer against production, playground `ImportMeta` fix.

---

## Maintain your own fork

<p align="center">
  <img src="resources/wizard.png" alt="New Maintainer Wizard" width="420" />
</p>

Forking is a first-class path, not an afterthought. Clone your fork, install dependencies, and run the **New Maintainer Wizard**:

    npm install
    npm run setup:maintainer

The wizard inspects the clone, detects existing deployment configuration, walks you through the GitHub Pages, Netlify, and Render targets, validates branches, URLs, and workflows, previews every change, and writes configuration only after your review. When a step belongs in a provider dashboard or another place automation should not reach, it pauses at a clear manual checkpoint, tells you exactly what to do, waits while you do it, and rechecks the result before continuing. You can retry, skip for now, or quit and resume without losing completed work.

See [New Maintainer Wizard](docs/deployment/NEW_MAINTAINER_WIZARD.md).

---

## Features

- **Modular manager architecture** — Scene, camera, audio, HUD, collectibles, inventory, behaviors, visual effects, sky, cutscenes, character loading, and more
- **Configuration-driven design** — Characters, environments, items, sounds, and rules through typed config under `src/client/config/`
- **Babylon.js v9 AudioV2** — Background music with crossfading, ambient positional sounds, and SFX; playground export passes an explicit audio engine (see [PLAYGROUND.md](docs/development/PLAYGROUND.md))
- **Optional state simulation** — SynapticLab demo with `?sim=1`, behavior-driven meter updates, and DOM overlays
- **Physics-based movement** — Havok integration for character movement, jumping, and boost
- **Environment system** — Switchable 3D worlds with music, particles, items, sky, overlays, optional fall-respawn hooks
- **Gaussian-splat environments + click-to-move** — Optional splat worlds (e.g. Tropical Compound): visible `.ply` splat, dedicated `*.collision.glb` for Havok/picks (not the splat), prebaked Recast `.nav`, hybrid tap-to-walk beside WASD/jump/boost; see [MILESTONES.md](docs/project/MILESTONES.md) and [USERS_GUIDE.md](docs/guides/USERS_GUIDE.md#environments)
- **Camera modes** — Per-environment third-person follow, top-down, or user-cyclable (`2` key / Settings "Camera View")
- **Collectibles and inventory** — Pickup, credits, inventory, and temporary item effects
- **Behavior system** — Proximity triggers, fall-out-of-world respawn, glow, `adjustCredits`, and environment `portal` actions
- **HUD** — Device-adaptive layout (desktop / mobile / iPad + keyboard) from `game_config.ts`
- **Mobile controls** — Virtual joystick, jump, and boost
- **Playground export** — `npm run export:playground` produces `playground.json` for the Babylon.js web editor, **including multiplayer**. The export is smoke-checked by `scripts/check-playground-export.mjs` before it is written. See [*Running in the Babylon playground*](docs/multiplayer/MULTIPLAYER.md#running-in-the-babylon-playground) for the classroom walkthrough, including the `?mp=host` runtime override.
- **Installable PWA** — Offline-first asset caching, unified branding config, and install screenshots; see [BRANDING.md](docs/development/BRANDING.md). Validate with `npm run pwa:test`.

---

## Tech stack

Babylon.js is the 3D runtime, not the whole platform. The repository also includes a Go multiplayer service, deployment tooling for three hosts, a PWA pipeline, Playground export, release orchestration, and the checks that keep those pieces honest.

| Layer | Technology | Role |
| --- | --- | --- |
| 3D runtime | Babylon.js 9.18 (`@babylonjs/core`, `gui`, `loaders`, `materials`), WebGL and WebGPU | Rendering, scene graph, GUI, asset loading, materials, AudioV2 |
| Physics and navigation | Havok (`@babylonjs/havok` ^1.3.13), Recast Navigation ^0.43.1 | Character physics, collision, navmesh pathfinding |
| Language and build | TypeScript ^5.9.3, Vite 8.1.5, Node >=20.19 or >=22.12 | Typed client, dev server, production bundle, proxy configuration |
| PWA | `vite-plugin-pwa` ^1.3.0, Workbox Window ^7.4.1, Sharp ^0.34.5 | Installable app, offline caching, icons, screenshots, update flow |
| Multiplayer | Go 1.24, Datastar Go v1.2.1, Server-Sent Events, `httpcompression` v0.0.9 | Authoritative multiplayer service, signal patches, compression, CORS |
| API and deployment services | TypeScript API entrypoint under `src/server/api/`, deployment settings and proxy generators under `src/deployment/` | Host-specific service routing, chat proxy, generated deployment artifacts |
| Hosting | GitHub Pages, Netlify, Render | Static and full-stack deployment targets with separate deploy branches |
| Container runtime | Docker multi-stage build, Node 22 Alpine, Go 1.24 Alpine, Nginx Alpine | Render image with built client, static Go binary, and reverse proxy |
| Automation | GitHub Actions, Node built-in test runner, tracked Git hooks | Typecheck CI, Pages deployment, feature-tag sync, release orchestration tests, pre-push test predicate |
| Maintainer tooling | New Maintainer Wizard, feature-release orchestrator, deployment-target config | Fork onboarding, manual checkpoints, resumable setup, verified multi-host releases |
| Quality checks | ESLint ^9.39.4, typescript-eslint ^8.58.2, Prettier ^3.8.3, Playwright ^1.52.0, Lighthouse ^13.3.0, chrome-launcher ^1.2.1 | Lint, formatting, browser checks, PWA and social metadata validation |
| Developer workflow | Concurrently ^9.1.2, Nodemon ^3.1.9, Babylon.js Inspector ^9.18.0 | Full-stack dev process, Go restart on change, in-scene inspection |
| Playground export | Babylon.js UMD packages ^9.18.0 (`babylonjs`, `babylonjs-loaders`, `babylonjs-materials`) | Self-contained WebGL2 and WebGPU Playground bundles |

---

## Quick start

```sh
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) in your browser.

For local **WebGPU** testing (Chromium with WebGPU enabled; falls back to WebGL if unsupported):

```sh
npm run dev:wgpu
```

That sets `VITE_ENGINE=webgpu` for the Vite process only — it does not change the default `CONFIG.PERFORMANCE.ENGINE` (`'webgl'`). See `.env.example`.

### Optional extensions (dev)

The default game is unchanged. To try the optional **SynapticLab** simulation demo (ported from [circuit-hijack](https://github.com/EricEisaman/circuit-hijack)):

| URL | Effect |
|-----|--------|
| [`http://localhost:3000/?sim=1`](http://localhost:3000/?sim=1) | Enables state simulation, loads **SynapticLab**, HUD meters, DOM hunger vignette — see [docs/features/SYNAPTIC_LAB.md](docs/features/SYNAPTIC_LAB.md) |
| [`http://localhost:3000/?chatui=true`](http://localhost:3000/?chatui=true) | Dev: chat overlay UI with mock data (no Chat Slayer service) — see [CHAT.md](docs/features/CHAT.md) |
| `?overlay=Drug%20Hunger%20Vignette` | Dev: force an overlay catalog entry (use with `?sim=1`) |

Or set `CONFIG.SIMULATION.ENABLED: true` in [`src/client/config/game_config.ts`](src/client/config/game_config.ts) and switch to **SynapticLab** in Settings.

See [docs/features/SYNAPTIC_LAB.md](docs/features/SYNAPTIC_LAB.md), [docs/guides/AUTHORING_SNIPPETS.md](docs/guides/AUTHORING_SNIPPETS.md), and [docs/archive/evaluation/README.md](docs/archive/evaluation/README.md).

**Multiplayer:** `npm run dev` alone joins the shared production backend (`CONFIG.MULTIPLAYER.PRODUCTION_SERVER`). To develop against local Go, set `VITE_MULTIPLAYER_HOST=localhost:5000` in `.env.local` and run `npm run dev:fullstack` (or `dev:multiplayer` + `dev`). See `.env.example`.

---

## Scripts

| Command                     | Description                                                                 |
| --------------------------- | ----------------------------------------------------------------------------- |
| `npm run dev`               | Vite dev server (client root `src/client/`; default WebGL via `CONFIG.PERFORMANCE.ENGINE`) |
| `npm run dev:wgpu`          | Same as `dev` with `VITE_ENGINE=webgpu` (Chromium + WebGPU; falls back to WebGL) |
| `npm run dev:multiplayer`   | Go multiplayer on `:5000`, **restarts on `.go` / `go.mod` / `go.sum` changes** (nodemon) |
| `npm run dev:multiplayer:once` | One-shot `go run` (no file watcher)                                    |
| `npm run dev:fullstack`     | Watched Go API + Vite (`-k` stops both if one exits)                         |
| `npm run build`             | Production build to `dist/`                                                 |
| `npm run preview`           | Preview the production build                                                  |
| `npm run format`            | Prettier write on `src/**/*.ts`, `eslint.config.js`, `vite.config.ts`         |
| `npm run format:check`      | Prettier check (runs in CI)                                                   |
| `npm run lint`              | ESLint (runs in CI)                                                           |
| `npm run lint:fix`          | ESLint with `--fix`                                                           |
| `npm run typecheck`         | `tsc --noEmit` for app and Node configs (runs in CI)                        |
| `npm run export:playground` | Generate `playground.json` (WebGL2) for the Babylon.js editor and smoke-check it |
| `npm run export:playground:webgpu` | Generate `playground-wgpu.json` (WebGPU engine) and smoke-check it |
| `npm run check:playground`  | Re-run the export smoke check standalone (walks every import from the entry)|
| `npm run playground:validator` | Static Playground manifest validation |
| `npm run generate:icons` | Regenerate `logo.png` and PWA icons from `resources/icon-basis.png` |
| `npm run generate:pwa-assets` | Regenerate logo, PWA icons, install screenshots, and OG card from branding source art |
| `npm run social:test` | Build and validate social metadata |
| `npm run pwa:test`          | Build and validate full PWA installability (manifest + Lighthouse audits) |
| `npm run deploy:prepare`    | Validate deployment settings and scaffold host artifacts / `src/server/*`   |
| `npm run setup:maintainer`  | New Maintainer Wizard for fork onboarding and deployment-target setup |
| `npm run release:feature`   | Orchestrate a verified feature release across configured deployment targets |
| `npm run test:release`      | Run release orchestration and wizard tests with the Node test runner |
| `npm run test:release:coverage` | Run the same tests with coverage floors |
| `npm run hooks:install`     | Point Git at the tracked `.githooks/` directory |
| `npm run check:workflows`   | Validate GitHub Actions workflow structure and references |
| `npm run docs:links`        | Validate documentation links |
| `npm run predeploy`         | Run workflow, docs, Playground, typecheck, lint, and format gates |

CI (`.github/workflows/typecheck.yml`) runs **`format:check` → `lint` → `typecheck`**.

---

## Project structure

```text
src/client/
  config/              # assets.ts, game_config.ts, input_keys.ts, mobile_controls.ts,
                       # character_states.ts, local_dev.ts
  controllers/         # Character, camera, animation
  datastar/            # Datastar client integration
  input/               # Mobile touch input
  managers/            # scene_manager, audio_manager, overlay_manager,
                       # visual_effects_manager, behavior_manager, fall_respawn_hooks,
                       # collectibles_manager, inventory_manager, hud_manager, …
  playground/          # Playground bundle shell and manifests
  public/              # Branding, chat, playground manifests
  pwa/                 # PWA client and install handling
  simulation/          # simulation_bootstrap, state_simulation_manager (optional ?sim=1 demo)
  state/               # Finite state machine
  sync/                # Multiplayer item, environment, authority sync
  types/               # Shared TypeScript types
  ui/                  # Settings, inventory, HUD-related UI
  utils/               # switch_environment.ts, dev helpers, notifications, …
  index.ts             # Playground-style entry (CreateScene)
  main.ts              # Vite bootstrap (engine, audio globals, Havok)
  index.html
src/deployment/        # Typed settings, prepare-deployment, runtime install plan
src/server/            # Per-service folders (scaffolded from deployment settings)
scripts/               # Playground, PWA, social meta, deployment
  generate-playground-json.mjs
src/client/public/playground.json   # Written by export:playground
src/client/playground/playground.json   # Second copy for playground bundle
vite.config.ts         # Reads deployment settings; dev proxy to local services
eslint.config.js
.agents/skills/        # 27 vendored and local agent skills
docs/                  # Categorized documentation (see docs/README.md)
resources/             # Banner art and RESOURCES.md
```

---

## Documentation

Categorized index: [docs/README.md](docs/README.md).

- **[BRANDING.md](docs/development/BRANDING.md)** — Loading screen, favicon, PWA manifest, and [social link previews](docs/development/BRANDING.md#social-link-previews) via `public/branding/config.json` and `static.publicUrl`
- **[docs/features/SYNAPTIC_LAB.md](docs/features/SYNAPTIC_LAB.md)** — `?sim=1`, SynapticLab gameplay, overlays, and playground testing
- **[docs/guides/AUTHORING_SNIPPETS.md](docs/guides/AUTHORING_SNIPPETS.md)** — Particle, NME, and overlay catalog authoring
- **[USERS_GUIDE.md](docs/guides/USERS_GUIDE.md)** — Architecture, configuration, splat vs mesh environments, behaviors, fall respawn
- **[MILESTONES.md](docs/project/MILESTONES.md)** — Splat navmesh / click-to-move / NPC roadmap (Tropical Compound showcase)
- **[PLAN.md](docs/project/PLAN.md)** — Environment systems plan and implementation status
- **[MULTIPLAYER.md](docs/multiplayer/MULTIPLAYER.md)** — Multiplayer onboarding, configuration, testing, and troubleshooting
- **[MULTIPLAYER_SYNCH.md](docs/multiplayer/MULTIPLAYER_SYNCH.md)** — Normative wire contract, authority rules, and item-sync spec
- **[CHAT.md](docs/features/CHAT.md)** — Chat Slayer integration and configuration
- **[PLAYGROUND.md](docs/development/PLAYGROUND.md)** — Contributor guide for code that ships inside `playground.json` (ambient `BABYLON` global, static-imports-only rule, smoke-checker guardrails, export pipeline)
- **[SERIALIZATION_GUIDE.md](docs/multiplayer/SERIALIZATION_GUIDE.md)** — State serialization, deserialization, and mesh application
- **[SERIALIZATION_QUICK_REF.md](docs/multiplayer/SERIALIZATION_QUICK_REF.md)** — Cheat-sheet for the serialization helpers
- **[src/deployment/DEPLOYMENT.md](src/deployment/DEPLOYMENT.md)** — Settings-driven deploy, Docker, host artifacts
- **[NETLIFY_STATIC_SITE_DEPLOYMENT.md](docs/deployment/NETLIFY_STATIC_SITE_DEPLOYMENT.md)** — Static Netlify deployment and multiplayer configuration
- **[GITHUB_PAGES_STATIC_SITE_DEPLOYMENT.md](docs/deployment/GITHUB_PAGES_STATIC_SITE_DEPLOYMENT.md)** — Static GitHub Pages deployment and multiplayer configuration
- **[FORK_GITHUB_SETUP.md](docs/deployment/FORK_GITHUB_SETUP.md)** — One-time GitHub settings after you fork (Pages, Actions, `gh-deploy`)
- **[FEATURE_RELEASE.md](docs/features/FEATURE_RELEASE.md)** — Example: `assets.ts` change, feature branch, `feature/**` tag, and sync PRs to `main` plus deployment branches
- **[RENDER_DEPLOYMENT.md](docs/deployment/RENDER_DEPLOYMENT.md)** — Production deploy on Render.com
- **[STYLE.md](docs/development/STYLE.md)** — TypeScript / ESLint / Prettier expectations for contributors
- **[CONTRIBUTING.md](CONTRIBUTING.md)** — Dev setup, PR workflow, commit conventions, and SemVer policy
- **[AGENTS.md](AGENTS.md)** — Agent skills, issue tracker, triage labels, domain docs
- **[docs/archive/README.md](docs/archive/README.md)** — Archived documentation index

---

## Agent skills

27 skills live in [`.agents/skills/`](.agents/skills/):
25 vendored from `mattpocock/skills`, plus local
`codespaces-safe-command-blocks` and
`babylon-environment-systems`. Start with
[AGENTS.md](AGENTS.md) for the issue tracker,
triage labels, and domain docs conventions.

---

## Bootstrap (high level)

```mermaid
flowchart TD
  viteMain["main.ts"] --> playgroundClass["index.ts (Playground)"]
  playgroundClass --> sceneMgr["SceneManager"]
  playgroundClass --> settingsUI["SettingsUI"]
  playgroundClass --> charLoad["CharacterLoader"]
  playgroundClass --> mpBoot["multiplayer_bootstrap"]

  subgraph Managers [Managers and controllers]
    direction LR
    audio["AudioManager"]
    hud["HUDManager"]
    coll["CollectiblesManager"]
    inv["InventoryManager"]
    vfx["VisualEffectsManager"]
    sky["SkyManager"]
    cam["CameraManager"]
    charCtl["CharacterController"]
  end

  subgraph Sync [Multiplayer sync modules]
    direction LR
    mpMgr["MultiplayerManager"]
    peerProxy["remote_peer_proxy"]
    itemSync["item_sync / configured_items_sync"]
    auth["item_authority_tracker"]
    env["environment_physics_sync"]
  end

  sceneMgr --> Managers
  settingsUI --> switchEnv["switchToEnvironment"]
  switchEnv --> sceneMgr
  switchEnv --> mpBoot
  mpBoot --> Sync
  Sync --> Managers
```

---

## Release history

### v1.8.0

Released **July 2026**. Minor version: splat-environment physics and local/playground multiplayer DX; default mesh-environment APIs and multiplayer wire format are unchanged.

#### Added

- **Tropical Compound `*.collision.glb`** — splat-env `colliderMesh` points at the dedicated SplatWalk collision shell for Havok + click picks (Gaussian `.ply` visual unchanged). See [MILESTONES.md](docs/project/MILESTONES.md) / [USERS_GUIDE.md](docs/guides/USERS_GUIDE.md#environments).
- **Reactive iPad + keyboard hybrid detection** — live `DeviceDetector` heuristics + key latch; Settings **Screen Controls** can appear when hybrid becomes true; HUD presets follow the same source of truth.

#### Changed

- **`npm run dev` multiplayer** — with `VITE_MULTIPLAYER_HOST` unset, the client probes `CONFIG.MULTIPLAYER.PRODUCTION_SERVER` first (no local Go required). Use `VITE_MULTIPLAYER_HOST=localhost:5000` for local fullstack.
- **Splat vs mesh env docs** — [USERS_GUIDE.md](docs/guides/USERS_GUIDE.md) and [MILESTONES.md](docs/project/MILESTONES.md) document the separate `loadSplatEnvironment` vs `setupEnvironmentPhysics` control flows.

#### Fixed

- **Playground TypeScript** — `ImportMeta.env` ambient augmentation in [`vite_env.ts`](src/client/utils/vite_env.ts) so Monaco no longer fails on `Property 'env' does not exist` (keeps bare `import.meta.env` for Vite inlining).

To ship this line of work to deployment branches, follow [FEATURE_RELEASE.md](docs/features/FEATURE_RELEASE.md) (`feature/**` tag or manual sync workflow).

---

### v1.7.0

Released **May 2026**. Minor version: platform branding now drives social link previews (Discord, Slack, iMessage, and similar crawlers); default game behavior is unchanged unless you customize branding or deployment URLs.

#### Added

- **Open Graph / Twitter Card metadata** — `social` block in [`public/branding/config.json`](src/client/public/branding/config.json); tags injected into `dist/index.html` at build time (crawler-safe, no JavaScript required).
- **`static.publicUrl`** — Per-deployment canonical URL in [`src/deployment/settings/settings.mjs`](src/deployment/settings/settings.mjs) for absolute `og:url` and `og:image`.
- **OG card asset** — `og-card.png` (1200×630) generated via `npm run generate:pwa-assets`.
- **`npm run social:test`** — Static HTML + Playwright validation of social meta tags ([`scripts/check-social-meta.mjs`](scripts/check-social-meta.mjs)).

#### Changed

- [BRANDING.md](docs/development/BRANDING.md) documents the social metadata schema and validation workflow.

To ship this line of work to deployment branches, follow [FEATURE_RELEASE.md](docs/features/FEATURE_RELEASE.md) (`feature/**` tag or manual sync workflow).

---

### v1.6.0

Released **May 2026**. Minor version: installable PWA, unified branding config, and Vite 8 upgrade; default game behavior is unchanged unless you use PWA or branding features.

#### Added

- **Installable PWA** — `vite-plugin-pwa` with CacheFirst service worker, versioned updates, and offline asset caching via [`public/branding/config.json`](src/client/public/branding/config.json).
- **Settings PWA controls** — **Update App**, **Install App** (context-aware: native prompt on Chromium, Share → Add to Home Screen coach on iPad Safari), and **Purge Cache**.
- **Branding docs and scripts** — [BRANDING.md](docs/development/BRANDING.md), `npm run generate:pwa-assets`, and `npm run pwa:test` (manifest + preview installability validation).
- **Playground-safe PWA bridge** — [`src/client/utils/pwa_runtime.ts`](src/client/utils/pwa_runtime.ts) keeps `playground.json` free of service-worker imports.

#### Fixed

- **Install UX** — Modal copy and behavior adapt to device context (iPad Safari coach vs Chromium native install prompt).

#### Changed

- **Vite 8** — Build toolchain on Vite 8.1.5; Node engines `>=20.19.0 || >=22.12.0`; CI uses Node 22.

To ship this line of work to deployment branches, follow [FEATURE_RELEASE.md](docs/features/FEATURE_RELEASE.md) (`feature/**` tag or manual sync workflow).

---

### v1.5.0

Released **May 2026**. Minor version: new optional simulation content and playground fixes; default worlds and multiplayer wire format are unchanged unless you opt in.

#### Added

- **SynapticLab** — Optional simulation environment ported from [circuit-hijack](https://github.com/EricEisaman/circuit-hijack): HUD meters (D1, D2, RPE, hunger, coupling, habit), volume zones, and collectibles (Dopamine Proxy crystals, PFC Exercise crate). Enable with [`?sim=1`](http://localhost:3000/?sim=1) or `CONFIG.SIMULATION.ENABLED`. See [docs/features/SYNAPTIC_LAB.md](docs/features/SYNAPTIC_LAB.md).
- **`OverlayManager`** — Catalog-driven **DOM/CSS overlays** (e.g. Drug Hunger Vignette on SynapticLab). Dev override: `?overlay=<catalog name>`.
- **`simulation/` modules** — `simulation_bootstrap`, `StateSimulationManager`, and typed simulation config wired from behaviors and HUD.
- **Docs** — [docs/features/SYNAPTIC_LAB.md](docs/features/SYNAPTIC_LAB.md), [docs/guides/AUTHORING_SNIPPETS.md](docs/guides/AUTHORING_SNIPPETS.md), and [docs/archive/evaluation/](docs/archive/evaluation/) (circuit-hijack evaluation notes).

#### Fixed

- **Playground export** — AudioV2 uses explicit `audioEngine` imports (no `No audio engine` from dual-module `BABYLON.CreateSoundAsync`). Draco decoder URLs and audio pre-init in `index.ts` `CreateScene`. Particle catalog `snippetId` values point at real Babylon snippets (no 404s for Smoke Trail / Nebula Cloud). Collectibles spawn even when collection audio is unavailable.
- **Settings UI** — Environment dropdown stays in sync after programmatic env switches (`?sim=1`, portals, multiplayer).
- **Playground TypeScript** — `import.meta.env` reads are playground-safe in `dev_log` and `datastar_client` (no `ImportMetaEnv` compile errors in the web editor).

#### Changed

- **CI** — Typecheck workflow also runs on pushes to `feature/**` branches (in addition to `main` and pull requests).

To ship this line of work to deployment branches, follow [FEATURE_RELEASE.md](docs/features/FEATURE_RELEASE.md) (`feature/**` tag or manual sync workflow).

---

## License

MIT. See [LICENSE](LICENSE).
