# Babylon Game Starter Sigma Water Upgrade Plan

## Status

- Target repo: `EricEisaman/babylon-game-starter`
- Target branch: `dec26`
- Target commit at plan creation: `af4e694`
- Source repo: `EricEisaman/sigma-water`
- Source branch: `main`
- Source commit locked for the port: `833ee57`
- Source note: `lake-shader-refactor` is an ancestor of source `main`; `main` is 3 commits ahead. The old `foamy` branch is not the source.
- Execution environment: GitHub Codespaces only.
- Working method: one paste-ready action at a time, verify output, then advance.

<!-- STATUS:START -->
- Last updated: 2026-12-21
- Current phase: D (vehicles manager). C1-C7 lake world ported and verified live; D1 procedural boat spawn landed. I1 and I2 pulled forward into D1 per section 18. Every phase item carries files, dependencies, and a done condition per section 20.
- Code changes so far: src/client/config/water.ts (B2), src/client/config/vehicles.ts (B3), src/client/config/input_keys.ts (B4), src/client/config/assets.ts (Forest environment entry, H2 default, vehicles section), src/client/types/environment.ts (water + vehicles fields), src/client/types/vehicles.ts (section 18 spawn shape), src/client/managers/water_manager.ts plus 18 modules under src/client/managers/water/ (C1, C6), src/client/managers/vehicles_manager.ts plus src/client/managers/vehicles/lake_launch.ts and lake_kayak.ts (D1), and src/client/managers/scene_manager.ts (water + vehicles lifecycle branches). Committed and pushed on dec26 as 6cb5f2d (C1+C6) and the D1 commit; verify branch state before new work.
- Checklist: 23 of 61 phase items done (A1 to A9, A10, A11, B1, B2, B3, B4, B5, J1, C1, C6, H2, D1, I1, I2). E0 FSM infrastructure added 2026-12-21.
- Next unblocked items: C2, C4, I3, E0. D2 depends on C4; J2 remains blocked on D4; F1 blocked on D2. H1 stays open for sky/ambience/behaviors and observer-order verification (terrain collider, vehicles section, and world geometry now landed).
- Handoff: D1 completed and verified live on 2026-12-21 — lake-launch-1 and lake-kayak-1 spawn from the Forest vehicles section at sampled water height, unparented roots at scale 1. Section 20 records the C1 module layout and lifecycle wiring; the D1 progress notes carry the vehicle details.
<!-- STATUS:END -->

## Contents

- Status (snapshot, marker-delimited for injection)
- 1. Goal
- 2. Confirmed inventory
- 3. Architecture and ownership
- 4. Asset plan
- 5. Water config plan
- 6. Vehicles config plan
- 7. Water manager exact port
- 8. Vehicles manager and boat
- 9. Character becomes the vehicle
- 10. Autonomous boat driving
- 11. Sound plan
- 12. Underwater detection and effects
- 13. Environment and lifecycle
- 14. Implementation sequence (phases A to J with checklists)
- 15. Verification matrix
- 16. Acceptance criteria
- 17. Decisions: resolved and open
- 18. Vehicles section by type with swappable GLB models
- 19. Multiplayer kinematic authority, identical transform and wake
- 20. Agent handoff protocol and master checklist status

## How to edit this plan

- One topic per numbered section. Append new topics as new numbered
  sections; never renumber existing sections.
- The Status snapshot sits between HTML comment markers so it can be
  replaced wholesale by script.
- Tick phase checklists in section 14 as work completes, and refresh the
  Status snapshot and section 20 counts at every milestone. Any agent
  picking up an item follows the section 20 handoff protocol.
- When ticking a checklist item, reflect on the general accuracy of the
  plan details that item touches and update the affected sections and
  dependent items in the same edit. Findings that invalidate an earlier
  assumption are corrected where the assumption lives, not only recorded
  in section 17.
- Move each item in section 17 from open to resolved with the deciding
  code fact, instead of deleting it.

## 1. Goal

Upgrade the starter so the sigma-water lake becomes a first-class game environment:

1. Create a new environment in `src/client/config/assets.ts` using the sigma-water lake scene assets.
2. Make the lake environment the default environment.
3. Add `src/client/config/water.ts` exposing the relevant sigma-water UI parameters.
4. Add a water manager in `src/client/managers/` patterned exactly after the sigma-water lake implementation.
5. Add `src/client/config/vehicles.ts` and a vehicles manager in `src/client/managers/`.
6. Add `boat` as the first vehicle type.
7. Preserve all lake wake and foam functionality.
8. Let the character essentially become the vehicle through keyboard or UI panel interaction when inside the vehicle proximity radius, using the existing proximity effects system.
9. Let the boat drive autonomously on a configurable periodic schedule: drive for several minutes, stop for several minutes, repeat.
10. Wire all related sound effects into the starter audio system.
11. Handle underwater detection accurately, including underwater visual effects and underwater sound state.
12. Declare vehicles in the lake environment config broken down by type, and let users swap in their own boat GLB model by GitHub URL with identical behavior to the default boat and kayak (section 18).
13. In multiplayer, every client observes the same boat transform and the same wake and foam trail, through a kinematic version of the existing authority model (section 19).

## 2. Confirmed inventory

### Target starter

- [x] Clean tree verified on `dec26`.
- [x] Config directory: `src/client/config/`
- [x] Existing config files include `assets.ts`, `game_config.ts`, `input_keys.ts`, and `mobile_controls.ts`.
- [x] Managers directory: `src/client/managers/`
- [x] Existing managers include `scene_manager.ts`, `behavior_manager.ts`, `camera_manager.ts`, `audio_manager.ts`, `hud_manager.ts`, `sky_manager.ts`, `collectibles_manager.ts`, and `fall_respawn_hooks.ts`.
- [x] Package manager: npm, with `package-lock.json`.
- [x] Existing verification scripts include `format:check`, `lint`, `typecheck`, `build`, and `export:playground`.
- [x] Inspect `assets.ts` environment schema and default-environment selection. Finding: 982 lines; Tropical Compound has isDefault true at line 918; splat model is empty string. types/water.ts (169 lines) and types/vehicles.ts (70 lines) are committed but unused.
- [x] Inspect `game_config.ts` for the actual default environment source. Finding: 386 lines; default selection is the isDefault flag in assets.ts. input_keys.ts is 22 lines; INTERACT is bound to f and also used by simulation.
- [x] Inspect `behavior_manager.ts` and the behavior schema for proximity enter and exit effects. Finding: BehaviorManager supports proximity enter and leave effects.
- [x] Inspect character controller and input keys. Finding: CharacterController exposes pausePhysics, setPosition, setRotation, setVelocity; no visibility or input-suppression API exists yet.
- [x] Inspect camera manager, mobile controls, HUD, and settings panel extension points. (item A6) Finding: no camera setTarget and no HUD prompt system; see section 17.
- [x] Inspect audio manager and sound catalog structure. (item A6) Finding: CONFIG.EFFECTS.SOUND_EFFECTS catalog plus static AudioManager registry; see section 17.
- [x] Inspect scene lifecycle and environment switching disposal. (item A6) Finding: SettingsUI.changeEnvironment chokepoint, name-based clearing; see section 17.
- [x] Inspect Vite public asset paths and Playground export asset handling. (item A6) Finding: remote GitHub raw URLs for assets; Playground bundles only .ts under fixed roots; see section 17.

### Sigma-water source

- [x] Default boat model is procedural `lakeLaunch`, labelled Cedar Runabout.
- [x] Alternate boat model is procedural `lakeKayak`.
- [x] Legacy diving boat and zodiac GLBs are normalized to `lakeLaunch` and are not live boat assets.
- [x] Lake runtime center: `packages/sigma-water-core/src/lib/SigmaWater.ts`, 1850 lines.
- [x] UI controls: `client/src/components/WaterControls.tsx`, 2771 lines.
- [x] Lake world: `LakeWorld.ts`, 239 lines.
- [x] Lake water mesh: `LakeWaterMesh.ts`, 106 lines.
- [x] Wake: `LakeWake.ts`, 166 lines.
- [x] Boat drive: `LakeBoatDrive.ts`, 97 lines.
- [x] Foam particles: `FoamParticles.ts`, 130 lines.
- [x] Intersection foam: `IntersectionFoamField.ts`, 348 lines.
- [x] Lake surface atlas: `LakeSurfaceAtlas.ts`, 117 lines.
- [x] Water mesh factory: `WaterMeshFactory.ts`, 236 lines.
- [x] Lake shader definition: `definitions/lake.ts`, 127 lines.
- [x] Lake vertex shader: 65 lines.
- [x] Lake fragment shader: 406 lines.
- [x] Procedural launch model: `LakeLaunch.ts`, 1059 lines.
- [x] Terrain, forest, mountains, audio, sky dome, and underwater post-process modules are separate source files.
- [x] Inspect `SigmaWater.ts` public API, constructor config, parameter setter, update loop, and disposal. (item A7)
- [x] Inspect every `WaterControls.tsx` default, range, step, label, and runtime consumer. (item A8)
- [x] Inspect `LakeAudio.ts` for every synthesized or file-based sound. Finding: 231 lines; procedural motor and paddle synthesis; underwater lowpass filtering.
- [x] Inspect underwater detection and `UnderwaterPostProcess.ts` state transitions. Finding: post-process is 71 lines; surface sampling includes wake displacement, so detection follows the dynamic surface.

## 3. Architecture and ownership

The port must fit the starter architecture instead of embedding a second standalone demo app.

### Declarative config

- `src/client/config/assets.ts`
    - Declares the lake environment, scene assets, spawn, camera behavior, sky, music or ambience references, behaviors, and the by-type vehicles section of section 18.
    - Remains declarative; it does not contain lake simulation code.
- `src/client/config/water.ts`
    - Owns lake water, foam, ripple, wind, underwater, sky preset, lighting, fog, SSAO, and related scene-effect parameters exposed by sigma-water.
- `src/client/config/vehicles.ts`
    - Owns vehicle definitions, procedural model scale, drive behavior, possession proximity, autonomous schedule, route, camera follow values, and vehicle-specific wake emission values. Per-instance model selection, position, and Y offset live in the assets.ts vehicles section per section 18 and the A9 matrix.
- `src/client/config/input_keys.ts`
    - INTERACT already exists and is bound to f.
    - The prompt displays f; possession input gates on proximity state because simulation also uses f.
- `src/client/config/game_config.ts`
    - Inventory proved it does not own the default environment; the isDefault flag in assets.ts does.
    - It does own EFFECTS.SOUND_EFFECTS, the sound catalog registered once by SceneManager.setupEffects, and EFFECTS.OVERLAY_SNIPPETS. Lake and vehicle sounds register there in G1 (section 11).

### Runtime managers

- `src/client/managers/water_manager.ts`
    - Public water manager used by the starter.
    - Owns the lake water mesh, shader material, uniforms, wake field, foam systems, ripple state, surface height and normal sampling, underwater detection, underwater post-process state, sky preset, lighting, volumetric fog, and SSAO scene-effect state.
    - Pulls all tunable values from `src/client/config/water.ts`.
- Water surface and helper meshes are visual and simulation only and are excluded from the physics system.
- `src/client/managers/vehicles_manager.ts`
    - Public vehicles manager used by the starter.
    - Owns vehicle spawning, boat model creation, buoyancy, drive input, possession state, autonomous drive state, wake emission, and vehicle sound state.
    - Pulls all tunable values from `src/client/config/vehicles.ts`.
- Supporting exact-port modules may live under `src/client/managers/water/` and `src/client/managers/vehicles/` if a single manager file would become unmaintainable.
    - The public manager entry points remain directly in `src/client/managers/`.
    - Supporting modules are copied and adapted by script from sigma-water; shader and model code are not manually retyped. managers/ is a Playground export root walked recursively for .ts files only, so shaders ship as .ts string modules, never .glsl or .wgsl files.
- Existing `behavior_manager.ts`
    - Owns proximity detection and proximity effect dispatch.
    - Vehicle possession availability must be driven by this system.
- Existing `audio_manager.ts`
    - Owns actual playback through the starter AudioV2 system.
    - Water and vehicles managers emit state changes and request catalog sounds; they do not create a competing audio engine.
- Existing camera and character systems
    - A6 found no camera setTarget API: SmoothFollowCameraController target is private readonly. Possession either keeps the helm-pinned character mesh as the follow target or adds setTarget; E3 decides and records it.
    - Character controller and capsule are disabled while possessed.
- Existing HUD and settings UI
    - A6 found no prompt or button system in HUDManager. The prompt is built from Notification.create in utils/notification.ts, the vehicle panel is a new OverlayPanelId reusing ui/overlay_button_utils.ts helpers, and mobile gains a drive action button in MobileInputManager.
    - Shows proximity prompt, vehicle panel state, drive or exit action, and disabled reasons.
    - Keyboard, desktop UI, and mobile touch UI call the same possession command.

## 4. Asset plan

Reference only live sigma-water scene assets, at absolute GitHub raw URLs. A6 confirmed the starter convention: models, sounds, and skies in assets.ts and game_config.ts are raw.githubusercontent.com URLs, not local public files.

### Planned live assets

- Environment and sky preset images:
    - `citrus_orchard_road_puresky_1k.exr`
    - `citrus_orchard_road_puresky_1k.hdr`
    - `golden_gate_hills_1k.hdr`
    - `kiara_1_dawn_1k.exr`
    - `overcast_soil_puresky_1k.hdr`
- Lake terrain textures:
    - `dry_river_pebbles_diff.webp`
    - `forest.webp`
    - `gravelly_sand_diff.webp`
    - `rock_boulder_dry_diff.webp`
- Lake ambience:
    - `lake-sounds.mp3`

### Hosting decision and recorded URLs (B1)

Decision: no copying. Every live asset is referenced from the
sigma-water repository pinned to the locked source commit, not the
moving main branch. Final URL per asset is this base plus the asset
path in the table:

`https://raw.githubusercontent.com/EricEisaman/sigma-water/833ee574a4a68d1f1ee8380aaec42204384fde54/client/public/assets/`

Verified 2026-12-21: each pinned URL returns HTTP 200 with
access-control-allow-origin *, and each downloaded SHA-256 equals the
source clone checksum below. Absolute URLs are independent of Vite dev,
production base path, and Playground export; final in-context load is
rechecked per section 15. No legacy GLB or icon file is hosted or
referenced for the lake.

| Asset path | Bytes | SHA-256 |
| --- | --- | --- |
| images/citrus_orchard_road_puresky_1k.exr | 5141864 | 2d228caa87c31909e9efd16bf9d0b7e5f0043736e5f00aa7b21577078650c6ec |
| images/citrus_orchard_road_puresky_1k.hdr | 1317344 | 1dd1cc7c2d9c8efb63b86bd196039b69445411d4a5543426418a03a34133ab4c |
| images/golden_gate_hills_1k.hdr | 1629114 | 46231ea2016c1b203233ea68f9cd1651c209b2972d928b41aec05ee23e981af0 |
| images/kiara_1_dawn_1k.exr | 1296516 | f111c387cfe4be12313357680cdca7cfade88b1066823d9ef8aecdfa4d006881 |
| images/overcast_soil_puresky_1k.hdr | 1195816 | 2dbbbbb1323a8e8989db2e8306bd13099b215539e5adba41b85738a250a7904e |
| lake-terrain/dry_river_pebbles_diff.webp | 215676 | 9d8997c793541ad90ddef9f86fbab55dfde810c80128ab0a7535820d4f222458 |
| lake-terrain/forest.webp | 1744478 | 153e8aef1db16a1314c25a404446d0f3be4a498aaae648737a213eba9021b188 |
| lake-terrain/gravelly_sand_diff.webp | 324930 | 85846d801587470c45b143cbd6dafbe4facee8eccbc842a82a55f3980108d900 |
| lake-terrain/rock_boulder_dry_diff.webp | 229386 | 108456b7374eef4af603b080dd49c013e31187c7ba13526ea5abfb4d9ec99911 |
| lake-sounds.mp3 | 575212 | 8811a7cb0716c1d7a4ee33e8f4715f0fcded54c07d9ba10739104923e01ccece |

### Assets not copied unless a live reference is found

- `diving-boat.glb`
- `zodiac-boat.glb`
- `island.glb`
- `lighthouse-island.glb`
- Sigma-water icons, screenshots, service worker, manifest, and debug collector files.

### Asset rules

- Reference every asset by absolute raw.githubusercontent.com URL. The starter public directory is not the asset root: it copies to dist, but the Playground snippet cannot resolve relative public files.
- B1 decided hosting: sigma-water raw paths pinned to the locked commit, no copying into another assets repository. Config references only the recorded final URLs in section 4.
- B1 verified every hosted file size and checksum against the source clone and confirmed CORS. Absolute URLs do not depend on Vite dev, production base path, or Playground export; final in-context load is rechecked per section 15.
- Do not silently substitute a different sky, terrain texture, boat, or sound.

## 5. Water config plan

Created in B2: `src/client/config/water.ts` with typed sections. Exact defaults, ranges, and steps are extracted from `WaterControls.tsx` `ControlValues`, `DEFAULT_VALUES`, `PARAM_KEYS`, and the rendered controls.

Planned sections:

- `waterType`: fixed lake type for this environment, while preserving the source lake identity.
- `mesh`: water mesh scale and mesh type, including source `groundAdaptive`.
- `waves`: wave amplitude and wave frequency.
- `color`: water red, green, blue, and alpha.
- `ripple`: ripple radius, strength, damping, and propagation.
- `wind`: wind direction and wind speed.
- `crestFoam`: enabled state and threshold.
- `foam`: intensity, width, noise factor, cell scale, shred slope, and fizz weight.
- `intersectionFoam`: enabled state, intensity, width, falloff, noise, and vertical range.
- `shorelineFoam`: island shoreline band width and foam gain. No UI default, range, or step exists for either key; A9 recorded both as no-consumer in the ownership matrix.
- `surface`: specular intensity, sky reflection mix, normal detail strength, normal distance falloff, depth fade distance, and depth fade exponent.
- `toon`: shadow, mid, and light colors exposed by the source UI, preserved pass-through per A9.
- `caustics`: caustic intensity.
- `underwater`: enabled state, transition depth, fog density, horizon mix, and underwater color.
- `sky`: sky preset file and recorded `images/` path prefix. A9 assigns only skyPresetFile to water.ts; environment declaration belongs to assets.ts, and no sky dome or environment intensity UI row exists to preserve.
- `lighting`: ambient and directional light intensity.
- `fog`: volumetric fog enabled state, density, noise seed, noise intensity, and color.
- `postProcess`: SSAO enabled state and amount.
- `audio`: deferred to G3 for underwater gains, filter values, and crossfade durations from the `LakeAudio.ts` audit A10; catalog registration is G1 in game_config.ts and assets.ts. B2 adds no invented audio values.

Parameter parity rules:

- Build a parameter matrix before writing the config: UI label, key, type, default, min, max, step, source runtime consumer, destination config, and destination manager.
- The registry union contains 53 shader control keys. The lake registry entry declares 14 shader keys, and its 5 CPU keys are the underwater subset of those 14. WaterControls exposes 73 values: 51 shader keys and 22 non-shader values. The 2 union keys with no UI control are islandShorelineBandWidth and islandShorelineFoamGain.
- `WaterControls.tsx` exposes more values than the lake registry entry, including CPU, scene, boat, camera, lighting, fog, and post-process values.
- Every relevant UI value gets exactly one owning config file.
- Values consumed by the source parameter state are passed through exactly, even when the lake shader filters which uniforms are declared.
- No parameter is dropped silently. If a source UI value has no live consumer, the matrix records that fact and the port preserves or wires it deliberately.


### WaterControls extraction (A8)

Extracted from `WaterControls.tsx` at the locked source commit. Defaults
are `DEFAULT_VALUES` with imported constants resolved. Lake column:
visible means the control renders for the lake water type, hidden means
its `supportsShaderControl` gate is off for lake, always means ungated
non-shader control. Hidden values are still pushed to the runtime on
startup, reset, and share-link apply.

| Label | Key | Type | Default | Min | Max | Step | URL | Lake |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Mesh Scale | waterMeshScale | slider | 1.0 | 0.1 | 2.0 | 0.01 | wms | always |
| Wave Amplitude | waveAmplitude | slider | 1.8 | 0.2 | 4.0 | 0.1 | wa | visible |
| Wave Frequency | waveFrequency | slider | 1.2 | 0.5 | 3.0 | 0.1 | wf | visible |
| Water Color R | waterColorR | slider | 0.17 | 0 | 1.5 | 0.01 | wcr | visible |
| Water Color G | waterColorG | slider | 0.84 | 0 | 1.5 | 0.01 | wcg | visible |
| Water Color B | waterColorB | slider | 0.73 | 0 | 1.5 | 0.01 | wcb | visible |
| Water Color A | waterColorA | slider | 0.91 | 0 | 1 | 0.01 | wca | visible |
| Disturbance Radius | rippleRadius | slider | 3.2 | 0.5 | 8.0 | 0.1 | rr | hidden |
| Disturbance Strength | rippleStrength | slider | 0.35 | 0.05 | 1.0 | 0.01 | rs | hidden |
| Energy Damping | rippleDamping | slider | 0.965 | 0.85 | 0.999 | 0.001 | rd | hidden |
| Propagation Rate | ripplePropagation | slider | 0.9 | 0.1 | 1.3 | 0.01 | rp | hidden |
| Boat Wake Strength | boatWakeStrength | slider | 0.24 | 0 | 1.0 | 0.01 | bws | hidden |
| Boat Wake Radius | boatWakeRadius | slider | 2.4 | 0.4 | 6.0 | 0.1 | bwr | hidden |
| Wind Direction | windDirection | slider | 45 | 0 | 360 | 5 | wd | hidden |
| Wind Speed | windSpeed | slider | 0.6 | 0.1 | 2.0 | 0.1 | ws | hidden |
| Crest Foam | crestFoamEnabled | toggle | 1 | - | - | - | cfe | hidden |
| Crest Foam Threshold | crestFoamThreshold | slider | 0.45 | 0 | 1.0 | 0.01 | cft | hidden |
| Foam Intensity | foamIntensity | slider | 0.6 | 0 | 1.5 | 0.1 | fi | visible |
| Foam Width | foamWidth | slider | 2.1 | 0.2 | 3.0 | 0.05 | fw | visible |
| Foam Noise Blend | foamNoiseFactor | slider | 0.45 | 0 | 1.0 | 0.05 | fn | hidden |
| Cell Size | foamCellScale | slider | 0.115 | 0.02 | 0.5 | 0.005 | fcs | hidden |
| Foam Shred | foamShredSlope | slider | 0.56 | 0 | 1.2 | 0.05 | fss | hidden |
| Foam Fizz | foamFizzWeight | slider | 0.28 | 0 | 1.0 | 0.05 | ffz | hidden |
| Mesh-Water Intersection Foam | intersectionFoamEnabled | toggle | 1 | - | - | - | ife | hidden |
| Intersection Intensity | intersectionFoamIntensity | slider | 1 | 0 | 2.0 | 0.05 | ifi | hidden |
| Intersection Width | intersectionFoamWidth | slider | 1 | 0.1 | 3.0 | 0.05 | ifw | hidden |
| Intersection Falloff | intersectionFoamFalloff | slider | 1 | 0.1 | 3.0 | 0.05 | iff | hidden |
| Intersection Noise | intersectionFoamNoise | slider | 0.45 | 0 | 1.0 | 0.05 | ifn | hidden |
| Vertical Range | intersectionFoamVerticalRange | slider | 1.8 | 0.2 | 4.0 | 0.05 | ifv | hidden |
| Underwater | underwaterEnabled | toggle | 1 | - | - | - | uwe | visible |
| Screen-space ambient occlusion | ssaoEnabled | toggle | 0 | - | - | - | sao | always |
| Occlusion Amount | ssaoAmount | slider | 0.8 | 0 | 2 | 0.05 | saa | always |
| Ambient Lighting | ambientLightIntensity | slider | 0.45 | 0 | 2.5 | 0.05 | ali | always |
| Directional Lighting | directionalLightIntensity | slider | 4.4 | 0 | 8 | 0.05 | dli | always |
| Volumetric Fog | volumetricFogEnabled | toggle | 1 | - | - | - | vfe | always |
| Fog Density | volumetricFogDensity | slider | 0.012 | 0 | 0.1 | 0.001 | vfd | always |
| Fog Noise Seed | volumetricFogNoiseSeed | slider | 4522 | 0 | 9999 | 1 | vfs | always |
| Fog Noise Intensity | volumetricFogNoiseIntensity | slider | 0.25 | 0 | 1 | 0.05 | vfi | always |
| Fog Color R | volumetricFogColorR | slider | 0.4 | 0 | 1 | 0.01 | vfr | always |
| Fog Color G | volumetricFogColorG | slider | 0.4 | 0 | 1 | 0.01 | vfg | always |
| Fog Color B | volumetricFogColorB | slider | 0.4 | 0 | 1 | 0.01 | vfb | always |
| Underwater Transition Depth | underwaterTransitionDepth | slider | 8 | 0 | 30.0 | 0.5 | utd | hidden |
| Underwater Fog Density | underwaterFogDensity | slider | 0.32 | 0 | 1.0 | 0.01 | ufd | visible |
| Underwater Horizon Mix | underwaterHorizonMix | slider | 0.38 | 0 | 1.0 | 0.01 | uhm | hidden |
| Underwater Color R | underwaterColorR | slider | 0.03 | 0 | 1.0 | 0.01 | ucr | visible |
| Underwater Color G | underwaterColorG | slider | 0.16 | 0 | 1.0 | 0.01 | ucg | visible |
| Underwater Color B | underwaterColorB | slider | 0.24 | 0 | 1.0 | 0.01 | ucb | visible |
| Toon Shadow Color R | toonShadowColorR | slider | 0.04 | 0 | 1.0 | 0.01 | tsr | hidden |
| Toon Shadow Color G | toonShadowColorG | slider | 0.18 | 0 | 1.0 | 0.01 | tsg | hidden |
| Toon Shadow Color B | toonShadowColorB | slider | 0.32 | 0 | 1.0 | 0.01 | tsb | hidden |
| Toon Mid Color R | toonMidColorR | slider | 0.10 | 0 | 1.0 | 0.01 | tmr | hidden |
| Toon Mid Color G | toonMidColorG | slider | 0.42 | 0 | 1.0 | 0.01 | tmg | hidden |
| Toon Mid Color B | toonMidColorB | slider | 0.62 | 0 | 1.0 | 0.01 | tmb | hidden |
| Toon Light Color R | toonLightColorR | slider | 0.40 | 0 | 1.0 | 0.01 | tlr | hidden |
| Toon Light Color G | toonLightColorG | slider | 0.82 | 0 | 1.0 | 0.01 | tlg | hidden |
| Toon Light Color B | toonLightColorB | slider | 0.95 | 0 | 1.0 | 0.01 | tlb | hidden |
| Caustic Intensity | causticIntensity | slider | 0.85 | 0 | 1.5 | 0.1 | ci | hidden |
| Sky Reflection Mix | skyReflectionMix | slider | 0.72 | 0 | 1.0 | 0.05 | srm | hidden |
| Normal Detail | normalDetailStrength | slider | 0.55 | 0 | 1.0 | 0.05 | nds | hidden |
| Normal Distance Falloff | normalDistanceFalloff | slider | 0.03 | 0.005 | 0.08 | 0.0025 | ndf | hidden |
| Depth Fade Width | depthFadeDistance | slider | 1.15 | 0.35 | 3.0 | 0.05 | dfd | hidden |
| Depth Fade Curve | depthFadeExponent | slider | 1.65 | 0.7 | 3.0 | 0.05 | dfe | hidden |
| Specular Intensity | specularIntensity | slider | 1.3 | 0 | 2.0 | 0.05 | si | visible |
| Sky Preset | skyPresetFile | select | citrus_orchard_road_puresky_1k.exr | - | - | - | spf | always |
| Boat Model | boatModel | select | lakeLaunch | - | - | - | bm | always |
| Boat X Position | boatX | slider | 11.2 | -200.0 | 200.0 | 0.1 | bx | always |
| Boat Z Position | boatZ | slider | 168.2 | -200.0 | 200.0 | 0.1 | bz | always |
| Boat Scale | boatScale | slider | 1 | 0.01 | 2.0 | 0.01 | bs | always |
| Boat Y Position | boatYOffset | slider | 0.05 | -10.0 | 10.0 | 0.05 | by | always |
| Distance | cameraDistance | slider | 12 | 2 | 300 | 1 | cd | always |
| Height | cameraHeight | slider | -3 | -30 | 600 | 1 | ch | always |
| Angle | cameraAngle | slider | 225 | 0 | 360 | 5 | ca | always |
| Shader Material | waterType | select | lake | - | - | - | wt | always |

Reconciliation: 73 rows total, 14 visible, 37 hidden, 22 always.
Select options are data-driven. Water type offers lake only at the
locked commit. Boat model offers lakeLaunch and lakeKayak, and the
boatYOffset default depends on the model: lakeLaunch 0.05, lakeKayak
0.28. The 2 registry union keys with no row here are
islandShorelineBandWidth and islandShorelineFoamGain.


### Parameter ownership matrix (A9)

Grouped by destination. Every one of the 73 UI keys is named exactly
once; defaults, ranges, steps, labels, and URL keys are in the A8 table
above. Totals: water.ts 63, vehicles.ts 6, assets.ts 4. Boat instance
identity and placement belong to the assets.ts vehicles section of
section 18; vehicles.ts owns model definition values, wake, and camera
follow values. No-consumer means no live lake consumer at the locked
commit; the value is preserved in config and parameter state, filtered
exactly as the source filters it, and not wired to an invented effect.

| Owning config | Section | Keys | Source consumer | Destination manager | Disposition |
| --- | --- | --- | --- | --- | --- |
| water.ts | waterType | waterType (1) | Shader registry, lake only | water_manager | Fixed lake identity preserved |
| water.ts | mesh | waterMeshScale (1) | No-consumer, no-op for lake | water_manager | Preserved pass-through |
| water.ts | waves | waveAmplitude, waveFrequency (2) | Collision simulation and lake uniforms | water_manager | Live, A8 defaults are parity source |
| water.ts | color | waterColorR, waterColorG, waterColorB, waterColorA (4) | Lake uniforms | water_manager | Live |
| water.ts | ripple | rippleRadius, rippleStrength, rippleDamping, ripplePropagation (4) | No-consumer, RippleFlux inactive for lake | water_manager | Preserved pass-through, RippleFlux not ported |
| water.ts | wind | windDirection, windSpeed (2) | Collision simulation CPU, shader filtered | water_manager | Live CPU despite hidden UI |
| water.ts | crestFoam | crestFoamEnabled, crestFoamThreshold (2) | No-consumer | water_manager | Preserved pass-through |
| water.ts | foam | foamIntensity, foamWidth (2) | Lake uniforms | water_manager | Live |
| water.ts | foam | foamNoiseFactor, foamCellScale, foamShredSlope, foamFizzWeight (4) | No-consumer | water_manager | Preserved pass-through |
| water.ts | intersectionFoam | intersectionFoamEnabled, intersectionFoamIntensity, intersectionFoamWidth, intersectionFoamFalloff, intersectionFoamNoise, intersectionFoamVerticalRange (6) | No-consumer tuning; boat transform rebuilds the field | water_manager | Preserved pass-through, field ported as implemented |
| water.ts | underwater | underwaterEnabled, underwaterFogDensity, underwaterColorR, underwaterColorG, underwaterColorB (5) | CPU underwater state and lake uniforms | water_manager | Live |
| water.ts | underwater | underwaterTransitionDepth, underwaterHorizonMix (2) | CPU underwater state only | water_manager | Live CPU despite hidden UI |
| water.ts | toon | toonShadowColorR, toonShadowColorG, toonShadowColorB, toonMidColorR, toonMidColorG, toonMidColorB, toonLightColorR, toonLightColorG, toonLightColorB (9) | No-consumer | water_manager | Preserved pass-through |
| water.ts | caustics | causticIntensity (1) | No-consumer | water_manager | Preserved pass-through |
| water.ts | surface | specularIntensity (1) | Lake uniform | water_manager | Live |
| water.ts | surface | skyReflectionMix, normalDetailStrength, normalDistanceFalloff, depthFadeDistance, depthFadeExponent (5) | No-consumer | water_manager | Preserved pass-through |
| water.ts | sky | skyPresetFile (1) | switchSky environment preset | water_manager | Live; assets.ts declares the environment, water.ts owns the preset value |
| water.ts | lighting | ambientLightIntensity, directionalLightIntensity (2) | Scene lights direct | water_manager | Live scene effect |
| water.ts | fog | volumetricFogEnabled, volumetricFogDensity, volumetricFogNoiseSeed, volumetricFogNoiseIntensity, volumetricFogColorR, volumetricFogColorG, volumetricFogColorB (7) | VolumetricFog plus scene fogMode | water_manager | Live scene effect |
| water.ts | postProcess | ssaoEnabled, ssaoAmount (2) | SSAO2 pipeline | water_manager | Live scene effect |
| water.ts | shorelineFoam | islandShorelineBandWidth, islandShorelineFoamGain (2, non-UI) | No-consumer, no UI default | water_manager | Registry keys preserved only; no invented default |
| vehicles.ts | wake | boatWakeStrength, boatWakeRadius (2) | No-consumer in source lake path | vehicles_manager | Preserved; wake emission tuning only, verified against source wake in C3 |
| vehicles.ts | model | boatScale (1) | Boat reposition and intersection foam rebuild | vehicles_manager | Procedural model scale; GLB instances normalize by lengthMeters per section 18 |
| vehicles.ts | camera | cameraDistance, cameraHeight, cameraAngle (3) | Lake camera state via updateCamera | vehicles_manager | Follow values; cameraAngle is not boat heading |
| assets.ts | vehicles.boat[0] | boatModel, boatX, boatZ, boatYOffset (4) | setBoatModel; boat reposition and intersection foam rebuild | vehicles_manager | Default instance carries A8 defaults: lakeLaunch, x 11.2, z 168.2, yOffset 0.05 |

Reconciliation: water.ts 63 plus vehicles.ts 6 plus assets.ts 4 equals
73 UI keys, each named once. The shorelineFoam row is non-UI and sits
outside the 73. B2 creates only water.ts rows, B3 creates only
vehicles.ts rows, and the assets.ts row lands with the lake environment
entry and section 18 instance shape.

## 6. Vehicles config plan

Create `src/client/config/vehicles.ts` with a vehicle registry and `boat` as the first vehicle type.

Planned boat fields:

- `type`: `boat`
- `model`: model definitions for `lakeLaunch` by default, with `lakeKayak` preserved; per-instance selection is the assets.ts model field per section 18.
- `spawn`: heading and procedural scale from source `boatScale`; per-instance model, position, and Y offset from source `boatModel`, `boatX`, `boatZ`, and `boatYOffset` live in assets.ts per sections 5 and 18.
- `drive`: acceleration, brake, reverse if supported by source drive logic, maximum speed, steering rate, steering speed falloff, damping, and idle drift behavior.
- `buoyancy`: draft, sample points, pitch response, roll response, heave response, and smoothing.
- `wake`: wake strength, wake radius, emitter offsets, emission rate, and foam interaction values not owned by water config.
- `camera`: follow distance, height, angle, smoothing, and top-down behavior if retained.
- `possession`: interaction radius, exit radius, boarding maximum speed, exit maximum speed, prompt text, and re-entry cooldown.
- `autonomous`: schedule, route, speed, steering, and resume behavior.
- `audio`: engine or paddle, water movement, wake, bump, start, stop, enter, and exit sound references and gains.

Planned autonomous defaults:

    autonomous: {
      enabled: true,
      initialMode: 'stopped',
      initialStopMinutes: 2,
      driveMinutes: 3,
      stopMinutes: 3,
      resumeMode: 'restartStoppedPeriod',
      holdDepartureWhenPlayerNear: true,
      targetSpeed: '<from LakeBoatDrive audit>',
      routeMode: 'loop',
      waypoints: ['<open-water lake route from LakeWorld audit>'],
    }

The minute values are config values, not constants buried in the manager.
Drive and stop phase derives from wall-clock epoch modulo driveMinutes
plus stopMinutes so every multiplayer client and any inheriting authority
computes the same phase (section 19, item 8).

## 7. Water manager exact port

Pattern `water_manager.ts` exactly after the sigma-water lake:

- Port the lake shader definition and GLSL vertex and fragment shaders without simplifying the effect.
- Port lake mesh creation and adaptive mesh behavior.
- Port parameter state and uniform updates.
- RippleFlux is dead code in the lake path: isRippleFluxActive requires shader name rippleFlux, which is not a WaterTypeId. Do not port it. Pointer ripples and the rippleRadius, rippleStrength, rippleDamping, ripplePropagation, boatWakeStrength, and boatWakeRadius parameters have no live lake consumer.
- Port boat wake behavior.
- Port surface foam, the boat intersection foam field, and shoreline foam as implemented in the lake GLSL and IntersectionFoamField. Crest foam, toon, caustic, sky reflection, normal detail, depth fade, and island shoreline parameters exist in SHADER_CONTROL_KEYS but have no lake consumer and are dropped by isParameterSupportedForShader; A9 recorded them as no-consumer instead of inventing effects.
- Port lake surface atlas behavior if used by the live lake path.
- Port terrain, forest, mountains, island or boathouse structures, sky dome, and environment map behavior through the environment scene builder path chosen after starter lifecycle inventory.
- Port surface height and normal sampling used by buoyancy and underwater detection.
- Port underwater post-process and fog or horizon blending.
- Preserve source update order and elapsed-time behavior.
- Dispose meshes, materials, textures, render targets, post-processes, observers, and event listeners on environment switch.
- Source forces WebGL2 and GLSL in createBestAvailableEngine. Starter default ENGINE is webgl (game_config.ts line 73) with WebGPU opt-in via VITE_ENGINE or config, so the lake works by default; C1 explicitly confirms behavior under the WebGPU option and records WGSL port versus documented WebGL requirement.
- Do not replace the lake with Babylon `WaterMaterial` or another simplified water effect.

### Water mesh physics exclusion

- The water surface mesh, wake mesh, foam meshes and particles, intersection foam field, surface atlas helpers, and sky dome must be ignored by the physics system.
- Do not create a Havok physics body or `PhysicsAggregate` for the water mesh or its helper meshes.
- Do not register the water mesh with environment physics setup or any equivalent collision-mesh collection.
- Mark the water mesh and helper meshes with the starter explicit physics-ignore metadata or flag once inventory confirms the existing mechanism, and make physics setup honor that flag before creating any aggregate.
- Set `checkCollisions` to `false` on the water mesh and helper meshes.
- Exclude the water mesh from ground, navigation, click-to-move, collectible placement, and fall-respawn raycasts and picks.
- Set gameplay picking off for the water mesh. If source pointer ripples are retained, use ray-plane math or a dedicated pick proxy that is also physics-ignored and excluded from navigation and ground checks.
- Buoyancy, wake emission, foam interaction, and underwater detection use analytic surface height and normal sampling, never physics contact with the water mesh.
- The character cannot stand on the water surface. Boat hull, terrain, island, boathouse, and dock collision remain separate from the water mesh.

## 8. Vehicles manager and boat

- Spawn the procedural Cedar Runabout through the exact `LakeLaunch.ts` port.
- Preserve the kayak model path if included in the vehicle config.
- Drive through the same throttle and steering interface for player possession and autonomous driving.
- Sample water height and normal at multiple hull points for buoyancy, pitch, and roll.
- Register the boat as a wake and foam emitter with the water manager.
- Wake and foam intensity must follow actual boat speed, acceleration, turning, and hull position.
- Wake stamps are keyed to stern travel distance, not frame count or wall time, so owner and replica trails match (section 19, item 7).
- Handle shoreline, island, terrain, and dock collision according to the starter physics pattern found during inventory.
- Expose vehicle state for HUD, audio, camera, behavior, and multiplayer audit:
    - position, heading, speed, throttle, steering
    - occupied or unoccupied
    - autonomous stopped or driving
    - proximity available or unavailable
    - submerged or underwater-related state where relevant

## 9. Character becomes the vehicle

### Proximity rule

- Use the existing proximity effects system in `behavior_manager.ts`.
- Add or reuse a proximity effect for the boat interaction anchor.
- Planned default enter radius: 6 meters.
- Planned default exit radius: 7.5 meters.
- Enter and exit radii are separate config values to provide hysteresis and prevent prompt flicker.
- Proximity is measured to the boat interaction anchor, not only to the boat origin.
- Entering proximity enables possession only when all boarding conditions pass:
    - character is on foot
    - boat is not already possessed
    - boat speed is at or below `boardingMaxSpeed`
    - environment and vehicle are active
- Leaving proximity disables the keyboard action and UI button.
- The UI panel must show the disabled state and reason, such as too far away or boat moving.
- Proximity events drive state changes; the UI does not run its own separate distance check.

### Possession transition

Keyboard, UI panel, and mobile touch controls call one shared `toggleVehiclePossession` command. Mobile has no interact button today; E2 adds a drive action button to MobileInputManager.

When possession starts:

1. Character control authority transfers to the boat.
2. Character controller input is disabled.
3. Character physics capsule is disabled.
4. Local character mesh is hidden so the character essentially becomes the vehicle and is not left standing behind; character state is pinned to the helm seat offset so multiplayer peers see the driver aboard (section 19, item 9).
5. Camera follows the boat using vehicle camera config. There is no existing camera setTarget API (A6): either the helm-pinned character mesh remains the follow target, or E3 adds setTarget to SmoothFollowCameraController. Decide and record in E3.
6. Boat drive input becomes active.
7. Autonomous driving pauses and its schedule state is preserved or reset according to config.
8. Prompt and vehicle panel change from drive action to exit action. HUDManager has no prompt system (A6); E2 builds it from Notification.create plus a new overlay panel id.
9. Enter-vehicle sound plays through the starter audio manager.
10. Fall respawn, collectible, inventory, and behavior interactions are explicitly audited for possessed mode.

When possession ends:

1. Exit is enabled only at or below `exitMaxSpeed`; otherwise HUD shows that the player must slow down.
2. Boat throttle and steering input are released.
3. Character is placed at the configured disembark anchor beside the boat or at the nearest safe dock or shore position found during implementation.
4. Character mesh, capsule, controller, and camera follow are restored by the same E3 mechanism.
5. Proximity re-entry cooldown starts so the same key press does not immediately re-possess the boat.
6. Exit-vehicle sound plays.
7. Autonomous schedule resumes according to `resumeMode` after the configured delay.

### Possession states

| State | Meaning | Allowed action |
| --- | --- | --- |
| `onFoot` | Character controlled normally | None until proximity enables boarding |
| `nearVehicle` | Character inside proximity radius | Drive boat if speed condition passes |
| `possessed` | Character has become the vehicle | Drive, brake, steer, exit when slow enough |
| `exiting` | Control is transferring back to character | No duplicate possession command |
| `cooldown` | Character just exited | Wait for cooldown and proximity re-evaluation |

These five states are implemented by the E0 FSM manager; transitions are config-declared, never ad-hoc flag flips in VehiclesManager, and every transition or rejection emits a typed event that subscribers use to effectuate the character, camera, HUD, and audio changes listed above.

## 10. Autonomous boat driving

The boat can drive independently of user interaction.

### Schedule

- Autonomous behavior is controlled only by `src/client/config/vehicles.ts`.
- Default cycle: stopped for 2 minutes after environment load, drive for 3 minutes, stop for 3 minutes, repeat.
- Drive and stop durations are configured in minutes and converted to seconds by the manager.
- Schedule phase derives from wall-clock epoch modulo the configured cycle (section 19, item 8); scene delta time drives only local transitions such as resume delay.
- No detached timers are left running after environment switch or disposal.
- Schedule pauses while the player possesses the boat.
- After player exit, schedule resumes according to config.
- If `holdDepartureWhenPlayerNear` is true, a stopped boat does not depart while the character is inside the possession proximity radius.
- If the boat is already driving and passes near the character, proximity is reported accurately, but boarding remains disabled until boat speed is at or below `boardingMaxSpeed`.

### Driving behavior

- Autonomous mode uses the same boat drive interface as player mode: throttle and steering.
- Route waypoints are defined in vehicle or environment config from open-water lake coordinates.
- Steering targets the active waypoint, slows for sharp turns, and advances when inside the waypoint arrival radius.
- Route mode supports loop behavior first; ping-pong may be added only if config and tests cover it.
- Shoreline and island avoidance uses route placement plus terrain or water-depth sampling if the source lake exposes a reliable sample.
- Stop mode sets throttle to idle, steering to neutral, applies source damping, and lets wake and foam decay naturally.
- Autonomous start and stop trigger the same engine, paddle, water, and wake sound state changes as player driving, with positional volume based on camera distance.

### Autonomous states

| State | Meaning |
| --- | --- |
| `disabled` | Config disables autonomous behavior |
| `stopped` | Boat is parked or drifting at idle for the stop period |
| `driving` | Boat follows route under throttle and steering |
| `heldForPlayer` | Departure is held because the character is near |
| `pausedByPossession` | Player has become the vehicle |
| `resuming` | Player exited and resume delay is counting down |

## 11. Sound plan

Audit `LakeAudio.ts`, `SigmaWater.ts`, `Home.tsx`, and the starter audio catalog, then map every live sound into the starter audio system.

Sound categories to wire:

- Lake ambience from `lake-sounds.mp3`.
- Boat engine or motor sound for `lakeLaunch`.
- Paddle sound for `lakeKayak` if kayak remains selectable.
- Water movement and hull lap sound tied to boat speed.
- Wake and foam sound if present in source audio logic.
- Autonomous start, drive, idle, and stop transitions.
- Player enter-vehicle and exit-vehicle sounds.
- Proximity prompt sound only if the starter behavior system already has an appropriate UI sound pattern.
- Collision or bump sound if source or starter physics provides a reliable impact event.
- Underwater ambience or filtered surface sound.
- Surface transition sound when the camera crosses the water surface.
- UI panel drive and exit action sounds only if the source has them; A6 found no existing HUD audio pattern.

Audio rules:

- Use starter AudioV2 and catalog registration: CONFIG.EFFECTS.SOUND_EFFECTS in game_config.ts, registered once by SceneManager.setupEffects; lake ambience rides environment.ambientSounds spatial loops or environment.backgroundMusic.
- Verify mute, volume, settings, and user-gesture unlock behavior in G1; A6 did not confirm them, so do not assume.
- Positional boat sounds follow the boat. The only proven spatial pattern is static position in setupAmbientSounds; G1 verifies the ManagedAudioSound spatial update API in types/audio.ts before G2 relies on it.
- Fix the removeAmbientSounds cleanup bug found in A6 as part of G1, or ambience disposal on switch is unreliable.
- Ambience does not duplicate on possession, autonomous transitions, or environment re-entry.
- Engine or paddle gain and rate follow throttle and actual speed.
- Underwater state crossfades or filters surface, ambience, and boat sounds according to config.
- All loops and positional emitters dispose on environment switch.

## 12. Underwater detection and effects

Underwater state must be based on the dynamic lake surface, not a fixed Y value.

### Detection

- Primary detector: active camera position.
- Sample lake surface height at the camera X and Z position using the same displacement logic used for buoyancy.
- Compare camera Y with sampled surface height and configured transition depth.
- Use separate enter and exit thresholds or hysteresis derived from config to prevent flicker on wave crests.
- Smooth only enough to prevent visual and audio chatter; state must still respond promptly when crossing the surface.
- Track character head submersion and boat hull submersion separately only where gameplay or audio needs those states.
- Reset detector state cleanly on environment switch, camera mode switch, possession, and exit.

### Effects controlled by underwater state

- Underwater post-process.
- Underwater fog density and color.
- Horizon mix.
- Surface sky, fog, and lighting restoration when leaving water.
- Underwater ambience and low-pass filtering.
- Muffling of lake ambience, boat engine or paddle, wake, and UI-adjacent world sounds as configured.
- HUD or overlay effect only through existing starter overlay patterns.

### Underwater states

| State | Meaning |
| --- | --- |
| `aboveWater` | Camera is above the dynamic surface and exit threshold |
| `enteringWater` | Camera crossed the enter threshold and effects are transitioning in |
| `underwater` | Camera is below the dynamic surface and enter threshold |
| `leavingWater` | Camera crossed the exit threshold and effects are transitioning out |

State change events drive visual and audio transitions once; per-frame code updates intensity without restarting sounds or post-processes.

## 13. Environment and lifecycle

- Add the lake environment to `assets.ts` with a clear environment id and display name after inspecting existing naming.
- Make it the default environment at the actual default source.
- Wire water and vehicles managers into the existing scene lifecycle. A6 resolved the pattern: static managers initialize once from SceneManager.setupCharacter or setupEffects, then apply and clear per environment like OverlayManager. Water and vehicles managers follow that pattern with explicit clear on environment switch and dispose from SceneManager.dispose; name-based clearEnvironment alone is not sufficient.
- loadEnvironment currently imports environment.model as a GLB unless the environment is a splat. The lake is procedural, so H1 adds a lake branch beside the splat branch that builds through the water and vehicles managers and skips ImportMeshAsync and the setupEnvironmentPhysics fallback. The lake entry keeps physicsObjects or lightmappedMeshes non-empty with named terrain and dock colliders so fallback aggregates never land on water, wake, foam, or sky meshes.
- Update order per frame:
    1. Behavior proximity evaluation.
    2. Possession or autonomous input decision.
    3. Boat drive and buoyancy.
    4. Water time, wake, foam, and ripple update.
    5. Camera follow.
    6. Underwater detection.
    7. Audio state update.
    8. HUD and UI panel state update.
- Dispose in reverse ownership order on environment switch. Frame update runs through onBeforeRenderObservable observers, including the camera controller's own observer, so H1 verifies observer registration order matches the list above instead of assuming a central tick.
- Switching away and back must not duplicate water meshes, boats, wake emitters, audio loops, observers, or proximity effects.
- Multiplayer vehicle synchronization is designed in section 19; implement it in Phase J before final verification.
- Audit fall respawn while on foot, possessed, autonomous driving, and underwater.

## 14. Implementation sequence

### Phase A: Inventory and parameter matrix

- [x] A1. Verify target branch and clean tree.
- [x] A2. Clone sigma-water reference and lock source commit.
- [x] A3. Inventory source assets and key lake files.
- [x] A4. Confirm procedural boat models and legacy GLB status.
- [x] A5. Inspect target assets, game config, behavior, input, and character files.
- [x] A6. Inspect target camera, HUD, settings, audio catalog, and scene lifecycle files.
    - Files: locate camera manager, HUD, settings panel, audio catalog, and environment lifecycle under src/client; record exact paths in section 17.
    - Depends on: nothing. Read sections 3, 9, 11, 13, 17 first.
    - Done when: camera follow API, HUD and settings extension point, audio catalog registration pattern, public asset destination and Playground URL pattern, environment physics registration, and manager create/dispose pattern are each named with file and symbol in section 17, moving them from Still open to Resolved.
- [x] A7. Inspect source `SigmaWater.ts` API and parameter consumers. Finding recorded in section 17: class owns engine, scene, and camera so the port extracts internals; lake shaderControlKeys are 14; ripple, crest foam, toon, caustic, and related keys have no live lake consumer; parameterState starts empty with divergent fallback defaults, so A8 UI defaults are the parity source.
    - Files: sigma-water clone SigmaWater.ts plus lake modules it imports.
    - Depends on: nothing. Read sections 5 and 7 first.
    - Done when: constructor config, parameter setter, update loop, surface sampling entry points, and disposal are listed, and every parameter has a named runtime consumer or a recorded no-consumer note for A9.
- [x] A8. Extract exact `WaterControls.tsx` defaults, ranges, steps, and labels. Finding recorded in section 5: 73 UI values in a complete table with URL keys and lake visibility; registry union is 53 shader keys, lake declares 14, CPU keys are the 5 underwater keys; 37 gated controls are hidden for lake and island shoreline keys have no UI control.
    - Files: sigma-water clone WaterControls.tsx; extract by script, not by eye.
    - Depends on: nothing. Read section 5 first, including the 53/14/5 key counts.
    - Done when: a complete table of label, key, type, default, min, max, step exists and reconciles with the registry counts, ready to feed A9.
- [x] A9. Build the parameter ownership matrix. Finding recorded in section 5: water.ts 63 keys, vehicles.ts 6, assets.ts 4, each UI key named once, no-consumer values preserved pass-through, shoreline keys recorded no-consumer.
    - Files: record the matrix in this plan or a linked file named in section 5.
    - Depends on: A7 and A8.
    - Done when: every sigma-water UI value has exactly one owning config (water.ts, vehicles.ts, or assets.ts), a destination manager, and no value is dropped silently, per section 5 parity rules.
- [x] A10. Audit `LakeAudio.ts` and underwater state logic.
- [x] A11. Record baseline format, lint, typecheck, and build results. Finding: on dec26 af4e694, lint, typecheck, and build pass; format:check fails pre-existing on collectibles_manager.ts, visual_effects_manager.ts, types/behaviors.ts, types/multiplayer.ts, deployment/types/settings.ts.
    - Files: package.json scripts; record exact commands in section 20.
    - Depends on: nothing.
    - Done when: the exact verify commands are written verbatim in section 20 with baseline pass or fail, so later phases never chase pre-existing failures.

### Phase B: Assets and config

- [x] B1. Publish live scene assets at GitHub raw URLs and verify checksums. Finding recorded in section 4: no copying, 10 live assets pinned to locked sigma-water commit raw URLs, sizes and SHA-256 verified remote equals clone, CORS *, no legacy GLB or icon hosted.
    - Files: section 4 asset list; hosting decision and final URL per asset recorded in section 4. No starter public directory reliance (A6).
    - Depends on: A6 URL pattern, recorded in section 17.
    - Done when: every section 4 live asset has a recorded raw.githubusercontent.com URL with matching size and checksum against the source clone, CORS is confirmed, no legacy GLB or icon files are hosted, and absolute URL resolution is context independent with final in-context load checked per section 15.
- [x] B2. Create `src/client/config/water.ts`. Finding: 63 water-owned A9 keys with exact defaults, ranges, steps, labels, and URL keys; shorelineFoam keys preserved as null with no invented default; pinned B1 asset base recorded; typecheck passes.
    - Files: new src/client/config/water.ts; typed sections per section 5.
    - Depends on: A9 matrix.
    - Done when: every matrix row owned by water config exists with exact default, range, and step, and typecheck passes.
- [x] B3. Create `src/client/config/vehicles.ts`. Finding: 6 vehicles-owned A9 keys with exact defaults, ranges, steps, labels, and URL keys; lakeLaunch and lakeKayak model definitions carry modelUrl null, lengthMeters, and bowAxis; exact source drive and buoyancy constants recorded; deferred possession speeds and cooldown, autonomous target speed and route, and audio references and gains preserved as null; typecheck passes.
    - Files: new src/client/config/vehicles.ts; fields per sections 6 and 18, boat first type.
    - Depends on: A9 for boat, camera, and wake values.
    - Done when: drive, buoyancy, wake, camera, possession, autonomous minute schedule, audio, modelUrl, lengthMeters, and bowAxis fields exist typed, and typecheck passes.
- [x] B4. Confirm interact binding and prompt label source. Finding: INTERACT remains f with no new binding; inputPromptLabel in input_keys.ts derives the prompt label from the binding; the shared simulation hold-F label-urge conflict is noted on the binding with possession input gating on lake environment plus proximity state in E2; typecheck passes.
    - Files: src/client/config/input_keys.ts; INTERACT is f and shared with simulation.
    - Depends on: nothing. Gating itself is implemented in E2.
    - Done when: no new binding is added, the prompt label reads from the binding, and the simulation conflict is noted where possession input will gate.
- [x] B5. Run format, lint, and typecheck. Finding: lint and typecheck pass; format:check fails only on the 5 A11 baseline files collectibles_manager.ts, visual_effects_manager.ts, types/behaviors.ts, types/multiplayer.ts, and deployment/types/settings.ts, with no phase B file listed.
    - Depends on: B1 to B4. Use the exact A11 commands.
    - Done when: all three pass, or failures are shown to match the A11 baseline.

### Phase C: Water manager

- [x] C1. Port lake shader and water mesh.
    - Files: src/client/managers/water_manager.ts plus supporting modules under src/client/managers/water/; GLSL copied by script from the sigma-water clone into .ts string modules, never retyped and never as .glsl or .wgsl files the Playground export would miss.
    - Depends on: A7 and B2. Read sections 3 and 7 first.
    - Done when: the lake renders with source defaults, no Babylon WaterMaterial substitute exists, water and helper meshes carry the section 7 physics exclusion, and WebGL2 versus WebGPU behavior is explicitly confirmed and recorded in section 17.
    - Finding (2026-12-21): ported as static WaterManager (initialize once, applyLakeEnvironment/clearLakeEnvironment per environment, setParameter, surface sampling) plus 14 modules under src/client/managers/water/. GLSL embedded verbatim in lake_vertex_shader.ts and lake_fragment_shader.ts string modules; lake_definition.ts carries the full uniform/sampler/attribute/default contract. Verified live in the real app flow: fresh load opened env "Forest" with lake shader registered, activated, and the onAfterRender health check passing; lakeWater mesh reports ShaderMaterial (no WaterMaterial), checkCollisions false, isPickable false, metadata.physicsIgnore true, 82659 vertices, 4 custom render targets, lights lakeSunLight + lakeSkyFill. parameterState is seeded by flattening numeric leaves of config/water.ts (waveAmplitude 1.8, waveFrequency 1.2 — the WaterControls defaults; lakeDefinition.defaults remain only as pre-apply fallback). Uniform declaration gap resolved: ShaderContext.supportedUniforms silently drops undeclared uniforms, so boat*/underwater* keys are stored in parameterState but never reach the material until their phase declares them. RippleFlux, collision uniforms, intersection foam field, underwater post-process, adaptive retier, boat drive, and wake emission intentionally absent (C2-C6, D phases). WebGL2 confirmed working; WebGPU deferred per user direction, recorded in section 17. The C1 verification path became the real app flow when the user directed the Forest environment entry early (H1/H2 scope pulled forward); see section 17 and the section 20 handoff.
- [ ] C2. Port parameter application.
    - Files: water_manager.ts parameter state and uniform updates, pulling only from config/water.ts.
    - Depends on: C1 and the A9 matrix.
    - Done when: every water-owned matrix row reaches its named runtime consumer, verified row by row against the matrix.
- [ ] C3. Port wake, intersection foam, and shoreline foam. RippleFlux and crest foam are not ported; A7 proved they have no live lake consumer.
    - Files: managers/water/ wake and foam modules; wake stamp interface keyed to stern travel distance per section 19 item 7.
    - Depends on: C1 and C2.
    - Done when: each effect is visible, parameter-driven from water.ts, and wake stamps can be emitted by distance and speed from D3 and J5.
- [ ] C4. Port surface height and normal sampling.
    - Files: water_manager.ts sampling API used by buoyancy and underwater detection.
    - Depends on: C1. Sampling must include wake displacement.
    - Done when: sampled height and normal match the shader displacement at the same X and Z, with spot-check values recorded in the status snapshot.
- [ ] C5. Port underwater detection and post-process.
    - Files: water_manager.ts detector plus underwater post-process module; state machine per section 12.
    - Depends on: C4 and B2 underwater section.
    - Done when: camera crossing the dynamic surface transitions aboveWater, enteringWater, underwater, leavingWater with hysteresis and no crest flicker, and state resets on environment switch.
    - Concern (2026-12-21, user-reported): as of the C6 world port there is no underwater state at all — when the camera goes below the lake surface nothing invokes the underwater shader state or the underwater post-process, so the view does not transition. This is expected until C5 lands; do not treat it as a C6 regression.
- [x] C6. Port lake world scene elements through the chosen environment builder path.
    - Files: terrain, forest, mountains, island or boathouse, sky dome, environment map; procedural builder under src/client/managers/water/; assets from B1 URLs.
    - Depends on: B1, C1, and the A6 lifecycle pattern in section 13.
    - Done when: scene composition matches the sigma-water lake, terrain and structure collision register as named static colliders separately from the physics-ignored water mesh, and disposal removes every created mesh, texture, and observer without relying on name-based clearEnvironment.
    - Progress (2026-12-21): ported lake_terrain.ts (incl. LakeBedTexture plugin + createTerrainSampler), lake_mountains.ts, lake_forest.ts (returns { meshes, dispose } so the two onBeforeRenderObservable observers — gust time and grass strip culling — are removable), forest_vertex/fragment_shader.ts GLSL string modules, plus applyEnvironmentMap in WaterManager (EXRCubeTexture puresky + createDefaultSkybox). applyLakeEnvironment runs before setupEnvironmentPhysics so the named 'lakeTerrain' MESH collider in assets.ts resolves; the fallback aggregate is gated off for water envs. Verified live: lakeTerrain, lakeGraniteMountains, ~50 lakeForest/lakeUnderstory ShaderMaterial meshes, hdrSkyBox, lakeWater, environmentTexture all present. Underwater detection/post-process remains C5 (concern recorded under C5).
- [ ] C7. Run format, lint, typecheck, and dev smoke check.
    - Depends on: C1 to C6. Use the exact A11 commands.
    - Done when: all pass and the lake scene loads in dev without console errors.

### Phase D: Vehicles manager

- [x] D1. Port procedural boat model.
    - Files: src/client/managers/vehicles_manager.ts plus supporting modules under src/client/managers/vehicles/; LakeLaunch and LakeKayak copied by script.
    - Depends on: B3. Read sections 8 and 18 first.
    - Done when: lakeLaunch and lakeKayak spawn from config, vehicle root is unparented at scale 1 with bow facing +Z, and default lengths match section 18.
    - Progress (2026-12-21): LakeLaunch.ts and LakeKayak.ts script-copied verbatim to src/client/managers/vehicles/lake_launch.ts and lake_kayak.ts (only noUncheckedIndexedAccess/lint adaptations: LaunchMaterials interface replaces Record<string, StandardMaterial>, override modifier, non-null assertions, dead `b` local removed, Array.from→keys().map for unused-param lint). VehiclesManager follows the WaterManager static lifecycle: initialize once, applyEnvironmentVehicles per environment after applyLakeEnvironment, clearVehicles on switch, dispose. Spawn samples WaterManager.sampleWaterSurface for hull height plus per-model defaultYOffset, sets headingDegrees→rotation.y, registers meshes as lake shadow casters and non-pickable. assets.ts Forest vehicles.boat declares lake-launch-1 (11.2, 168.2, heading 0, 4.1 m, yOffset 0.05, autonomous 3/3 min) and lake-kayak-1 (6, 2, 2.76 m, yOffset 0.28) per the section 18 example. Verified live: both roots unparented at scale 1, launch Y = sampled surface −6.186 + 0.05, kayak Y = 0.275. GLB modelUrl path deferred to I3; drive/buoyancy/wake/possession/autonomy remain D2-D4, E, F.
- [ ] D2. Port boat drive and buoyancy.
    - Files: vehicles_manager.ts drive model; hull sample points use C4 sampling.
    - Depends on: C4 and D1.
    - Done when: one throttle and steering interface serves player and autonomous input, pitch, roll, and heave follow sampled surface, shoreline and dock collision use named static colliders, and the hull body is ANIMATED kinematic without touching the water mesh.
    - Progress (2026-12-21, uncommitted): LakeBoatDrive.ts and LakeAudio.ts ported verbatim to src/client/managers/vehicles/ (same noUncheckedIndexedAccess adaptations). VehiclesManager runs drive.update plus five-point flotation (heave spring, pitch, roll slerp) per frame; drive is gated on possession matching SigmaWater.updateBoatDrive's boatDriving gate so idle hulls hold position. Possession prototype verified live: F within 5 m hides the player mesh, pauses physics, pins the capsule to the helm via controller.setPosition (displayCapsule is overwritten by updatePosition each frame, so the physics body is the pin target), and the smooth-follow camera tracks the boat. Shift boost added per user request: VEHICLES_CONFIG.boat.boost speedMultiplier 1.5 scales LakeBoatDrive target speed, motorVolumeMultiplier 1.6 scales LakeAudio motor gain. Open issues: WASD drive input registered but boat motion not yet confirmed live; Shift still triggers the character boost sound while possessed (E0 control-owner gating addresses); only the default model spawns — lakeKayak moved to (13, 175) inside the z 166-246 drive corridor since LakeBoatDrive clamps every hull to the route; model switching deferred. Proximity enter radius set to 5 m per user direction (was planned 6 m).
- [ ] D3. Connect wake and foam emission.
    - Files: vehicles_manager.ts emitter registration with water_manager.ts.
    - Depends on: C3 and D2.
    - Done when: stamps emit every configured stern travel distance with strength from actual speed and turning, and the trail decays naturally at idle.
- [ ] D4. Add vehicle state reporting.
    - Files: vehicles_manager.ts public state per section 8 list.
    - Depends on: D2.
    - Done when: position, heading, speed, throttle, steering, occupied, autonomous mode, proximity availability, and submersion state are readable by HUD, audio, camera, and multiplayer code without reaching into internals.
- [ ] D5. Run format, lint, typecheck, and dev smoke check.
    - Depends on: D1 to D4. Use the exact A11 commands.
    - Done when: all pass and the boat floats and drives in dev without console errors.

### Phase E: Proximity possession

- [ ] E0. Add finite state machine manager and FSM config.
    - Files: src/client/managers/fsm_manager.ts (generic typed FSM following the static manager lifecycle: initialize once, registerMachine per domain, one shared onBeforeRenderObservable tick, dispose on teardown); src/client/types/fsm.ts (machine/state/transition/guard types); domain machines declared inside their own config sections per the A9 single-owner rule — VEHICLES_CONFIG.boat.possession.states first, autonomous.states for F1 — not a grab-bag config/fsm.ts; src/client/config/character_states.ts is the existing precedent for state declarations living in config.
    - Design: domain managers keep their sensors and effectors (VehiclesManager keeps proximity measurement, drive, flotation, audio) but send events into machines and subscribe to transition events rather than calling each other. Every transition emits typed events (stateExited, stateEntered, transitioned, transitionRejected with guard reason) on a central FsmManager dispatcher; subscribers perform the actual changes — character controller suspends input and physics on possessed, camera follow target transfers, HUD swaps prompt to exit action, LakeAudio enables, notifications fire. Guards that reject a command (tooFar, boatMoving, alreadyPossessed, cooldownActive) surface as transitionRejected events so HUD can show the reason. Machines never touch the scene directly, so transitions, guards, and emitted events are unit-testable without Babylon. Derived readouts such as driveInputActive, boostActive, and occupied come from machine.currentState so exclusive modes cannot coexist. Character locomotion CHARACTER_STATES is a later optional consumer, out of scope here.
    - Depends on: nothing; may be pulled forward ahead of D2 verification. Informs E1 to E5 and F1 to F4.
    - Done when: possession states onFoot, nearVehicle, possessed, exiting, and cooldown are explicit FSM states with config-declared transitions and guards (proximity hysteresis, boardingMaxSpeed, exitMaxSpeed, cooldown timer); every transition and rejection emits a typed event that subscribers use to effectuate character, camera, HUD, audio, and notification changes with no direct manager-to-manager calls; no implicit boolean flags drive possession behavior; exclusive states cannot be entered simultaneously; character-side boost and jump inputs cannot fire while possessed; and the same manager backs the F-phase autonomous schedule with no detached timers surviving environment switch.
- [ ] E1. Add boat proximity effect through existing behavior system.
    - Files: behavior_manager.ts effect registration for the boat interaction anchor; radii from config/vehicles.ts, planned enter 6 m and exit 7.5 m.
    - Depends on: D4. Read section 9 proximity rule first.
    - Done when: proximity enter and leave events drive possession availability with hysteresis, measured to the anchor, and no UI code runs its own distance check.
- [ ] E2. Add shared keyboard, UI panel, and mobile possession command.
    - Files: one toggleVehiclePossession command; INTERACT f gated on proximity state per B4; prompt from Notification.create, vehicle panel as a new OverlayPanelId reusing overlay_button_utils.ts, and a new mobile drive action button in MobileInputManager. HUDManager has no prompt system to reuse (A6).
    - Depends on: E1 and B4.
    - Done when: keyboard, desktop UI, and mobile touch all call the same command, and the panel shows disabled state with reason such as too far away or boat moving.
- [ ] E3. Transfer character, camera, input, physics, and HUD state.
    - Files: vehicles_manager.ts possession transition per section 9 steps; CharacterController pausePhysics, setPosition, setRotation, setVelocity; camera follow by helm-pinned character target or a new SmoothFollowCameraController.setTarget, decided and recorded here since A6 found no existing transfer API.
    - Depends on: E2.
    - Done when: local capsule is hidden and physics-paused, character state pins to the helm seat for peers, camera follows the boat, drive input is active, HUD shows exit action, and fall respawn, collectible, inventory, and behavior interactions in possessed mode are audited and recorded.
- [ ] E4. Add safe exit and cooldown.
    - Files: vehicles_manager.ts exit path; disembark anchor from config or nearest safe dock or shore position.
    - Depends on: E3.
    - Done when: exit is blocked above exitMaxSpeed with HUD feedback, character mesh, capsule, controller, and camera restore at a safe anchor, and cooldown prevents immediate re-possession from the same key press.
- [ ] E5. Verify prompt enables only inside proximity and boarding speed limits.
    - Depends on: E1 to E4.
    - Done when: prompt and panel enable only inside the enter radius at or below boardingMaxSpeed, disable on leave, and show correct reasons for too far, boat moving, and already possessed.

### Phase F: Autonomous driving

- [ ] F1. Add autonomous schedule state machine.
    - Files: vehicles_manager.ts states per section 10 table; phase from wall-clock epoch modulo driveMinutes plus stopMinutes per section 19 item 8; durations only from config/vehicles.ts.
    - Depends on: D2 and B3.
    - Done when: disabled, stopped, driving, heldForPlayer, pausedByPossession, and resuming transitions follow config, with no detached timers surviving environment switch.
- [ ] F2. Add open-water route and waypoint steering.
    - Files: route waypoints in config from open-water lake coordinates audited in the sigma-water clone; steering through the D2 throttle and steering interface.
    - Depends on: F1.
    - Done when: the boat loops the route, slows for sharp turns, advances inside the arrival radius, and never grounds on shoreline or island.
- [ ] F3. Add hold-departure-when-player-near behavior.
    - Files: vehicles_manager.ts departure gate reading E1 proximity state.
    - Depends on: E1 and F1.
    - Done when: a stopped boat does not depart while the character is inside the possession radius when holdDepartureWhenPlayerNear is true, and a passing driving boat still reports proximity with boarding disabled above boardingMaxSpeed.
- [ ] F4. Pause and resume correctly around possession.
    - Files: vehicles_manager.ts schedule interaction with E3 and E4.
    - Depends on: E3, E4, and F1.
    - Done when: possession pauses autonomy, exit resumes per resumeMode after the configured delay, and stop mode idles throttle and steering so wake and foam decay naturally.
- [ ] F5. Verify shortened test durations through temporary config override, while keeping minute-based defaults.
    - Depends on: F1 to F4.
    - Done when: a full stop, drive, stop cycle is observed with shortened override values, the override is removed, and committed defaults remain initial stop 2, drive 3, stop 3 minutes.

### Phase G: Sound and underwater integration

- [ ] G1. Register all lake and vehicle sounds in starter audio catalog.
    - Files: CONFIG.EFFECTS.SOUND_EFFECTS in game_config.ts plus environment.ambientSounds and backgroundMusic in assets.ts; sound list per section 11 mapped from the LakeAudio audit A10; managers request catalog sounds and never create a competing audio engine. Includes verifying ManagedAudioSound spatial update in types/audio.ts, mute, volume, and gesture unlock behavior, and fixing the removeAmbientSounds cleanup bug from A6.
    - Depends on: A6 and A10.
    - Done when: lake ambience, motor, paddle, hull lap, wake, autonomous transitions, enter, exit, bump, underwater, surface transition, and UI sounds each have a catalog entry or a recorded not-applicable note.
- [ ] G2. Wire ambience, boat, wake, enter, exit, autonomous, and UI sounds.
    - Files: water_manager.ts and vehicles_manager.ts state emission into audio_manager.ts; positional boat emitter follows the boat.
    - Depends on: G1, E3, and F1.
    - Done when: engine or paddle gain and rate follow throttle and actual speed, autonomous start and stop sound positional by camera distance, mute, volume, and gesture unlock are respected, and ambience never duplicates on possession or re-entry.
- [ ] G3. Wire underwater audio filtering and crossfades.
    - Files: C5 underwater state driving audio_manager.ts filters and gains; adds the deferred audio section to config/water.ts with A10 values.
    - Depends on: C5 and G1.
    - Done when: crossing the surface crossfades or low-passes ambience, boat, and wake sounds once per state change, with no per-frame restarts.
- [ ] G4. Verify no duplicate loops after environment switching.
    - Depends on: G2, G3, and H3.
    - Done when: switching away and back leaves exactly one ambience loop, one boat emitter set, and no orphaned positional sounds.

### Phase H: Default environment and final verification

H1 and H2 can land once C and D work. H3 to H7 are the final gate and run
after Phases I and J.

- [ ] H1. Add lake environment to `assets.ts`.
    - Files: src/client/config/assets.ts lake entry with spawn, camera, sky, ambience, behaviors, named terrain colliders, and the by-type vehicles section of section 18; SceneManager.loadEnvironment lake branch beside the splat branch.
    - Depends on: C6 and D1. Read section 13 first.
    - Done when: the lake loads through the existing scene lifecycle with the procedural branch skipping ImportMeshAsync and physics fallback, managers initialized once with per-environment apply and clear per section 13, and observer registration order verified against the section 13 update list.
    - Progress (2026-12-21, user-directed early landing): environment "Forest" added to assets.ts with `water: 'lake'`, isDefault true; Environment type gained `water?: WaterEnvironmentKind`; SceneManager gained the water branch beside the splat branch, WaterManager.initialize in initializeScene, clearLakeEnvironment at the top of loadEnvironment, applyLakeEnvironment after overlays, setupEnvironmentPhysics skipped for water envs, and WaterManager.dispose in dispose. Still open: named terrain and dock colliders (C6), sky/ambience/behaviors, the section 18 vehicles section (D1), and observer-order verification against the section 13 update list.
- [x] H2. Make lake environment the default.
    - Files: assets.ts isDefault flag moves from Tropical Compound at line 918 to the lake entry; game_config.ts does not own the default (its catalog changes land in G1, not here).
    - Depends on: H1.
    - Done when: a fresh load opens the lake and exactly one environment carries isDefault.
    - Finding (2026-12-21): landed early per user direction alongside the H1 progress above. Tropical Compound isDefault flipped to false, Forest carries isDefault true (the only one), and a fresh `npm run dev` load opened env "Forest" with the lake applied — verified in the browser console log (`env="Forest"`, shader=lake health check passed).
- [ ] H3. Verify environment switching away and back.
    - Depends on: H2, and run again after I and J.
    - Done when: no duplicated water meshes, boats, wake emitters, audio loops, observers, or proximity effects after a round trip.
- [ ] H4. Verify production build.
    - Depends on: I and J complete. Use the exact A11 build command.
    - Done when: build passes and the built site loads the lake with resolving asset URLs under the GitHub Pages base path.
- [ ] H5. Verify Playground export.
    - Depends on: H4 and the A6 Playground pattern: npm run export:playground regenerated, new code under existing exportRoots as .ts only, assets at absolute GitHub raw URLs.
    - Done when: exported Playground scene loads lake, boat, and sounds with no missing asset requests and check-playground-export passes.
- [ ] H6. Review full diff.
    - Depends on: H3 to H5.
    - Done when: git diff contains only planned files, no simplified substitute implementations, no silent parameter drops, and PLAN.md checklist and status snapshot match reality.
- [ ] H7. Commit and push `dec26`.
    - Depends on: H6 and explicit user go-ahead.
    - Done when: commit lands on dec26 and push succeeds; never push partial phase work without the user asking.

### Phase I: Swappable GLB boat models (section 18)

- [x] I1. Add by-type vehicles section to the lake environment in assets.ts.
    - Files: assets.ts lake entry vehicles record keyed by type, boat first, per section 18 example shape.
    - Depends on: H1 and B3.
    - Done when: lakeLaunch and lakeKayak instances are declared by type with position, heading, lengthMeters, yOffset, bowAxis, and autonomous schedule, and spawn from that declaration alone.
    - Progress (2026-12-21): landed early inside D1 — Forest entry carries vehicles.boat with both instances per the section 18 example; VehiclesManager.spawnBoat resolves each spawn purely from the declaration plus VEHICLES_CONFIG model definitions.
- [x] I2. Extend vehicle spawn types with modelUrl, lengthMeters, bowAxis.
    - Files: src/client/types/vehicles.ts, extended not replaced; VehicleModelOption already carries externalModelUrl and defaultYOffset.
    - Depends on: B3.
    - Done when: a spawn entry can name a procedural model or a modelUrl with length and bow axis, fully typed, and typecheck passes.
    - Progress (2026-12-21): VehicleSpawnConfig reshaped to the section 18 per-instance shape (name, model, position{x,z}, headingDegrees, lengthMeters, yOffset, bowAxis, modelUrl, showSkipper, autonomous{enabled,driveMinutes,stopMinutes}); BowAxis moved to types/vehicles.ts and re-exported from config/vehicles.ts; VehicleEnvironmentSection added and Environment.vehicles field added. modelUrl is typed but inert until I3.
- [ ] I3. Implement deterministic GLB normalization on an inner wrapper node.
    - Files: vehicles_manager.ts model loading; bounds scale to lengthMeters, XZ recenter, bow rotation to +Z, yOffset waterline, all on the inner wrapper so the replicated root stays unparented at scale 1.
    - Depends on: D1 and I2.
    - Done when: the same GLB normalizes identically on every client and stern offset for wake emission derives from normalized bounds.
- [ ] I4. Verify a GitHub raw URL boat drives, wakes, sounds, and possesses identically to lakeLaunch and lakeKayak.
    - Depends on: I3, E3, and G2.
    - Done when: swapping only modelUrl in config yields identical drive, buoyancy, wake, foam, audio selection, possession, and autonomy with no code change.
- [ ] I5. Document supported and unsupported GitHub URL forms in config comments.
    - Files: config/vehicles.ts and assets.ts comments beside modelUrl.
    - Depends on: I3.
    - Done when: raw.githubusercontent.com and jsDelivr GitHub CDN forms are documented as supported and github.com blob page URLs as unsupported, with the CORS reason stated.

### Phase J: Multiplayer kinematic authority (section 19)

- [x] J1. Amend MULTIPLAYER_SYNCH.md sections 4.7 and 4.8 scope and vehicle exception.
    - Files: MULTIPLAYER_SYNCH.md on dec26; vehicle identity envName::vehicle::type::name and kinematic exception per section 19 items 1 and 3.
    - Depends on: nothing. Read section 19 and the synch doc invariants first.
    - Done when: scope includes environment vehicles, the flip-to-DYNAMIC exception and receiver interpolation amendment are written, and no server change is required or made.
    - Finding (2026-12-21): section 4.7 rule 7 now forbids proximity auto-claims for vehicle instanceIds, rule 8 scope adds vehicles, and the flip-to-DYNAMIC timing invariant and non-owner kinematic invariant carry the vehicle exception pointer. Section 4.8 rule 5 scope adds vehicles and new rule 9 "Vehicle-class items" records single-simulator ownership, the ANIMATED-on-every-client kinematic exception including the ItemSync DYNAMIC short-circuit and motion-type seeding carve-outs, no proximity auto-claim with explicit possess claim and denied feedback, the 50 ms dedicated ItemSync publish, the 120 ms pose-buffer lerp/slerp receiver amendment with snap and extrapolation cap, distance-keyed wake stamps, and epoch-modulo autonomy continuity. No server change made or required; the doc states the server derives environment from the instanceId prefix and keeps no item registry.
- [ ] J2. Add vehicles sync sampling and replica apply with pose buffer interpolation.
    - Files: vehicles sync sampling from D4 state; dedicated ItemSync publish at config throttle, default 50 ms; replica pose buffer rendering at now minus replicaRenderDelayMs, default 120 ms, lerp and slerp, snap on large gaps, capped extrapolation.
    - Depends on: D4 and J1.
    - Done when: only the resolved owner publishes pos and rot rows, replicas move smoothly at render delay, and handover or teleport snaps instead of sliding.
- [ ] J3. Wire possession claim, denial, release, and failover through ItemAuthorityTracker.
    - Files: E2 possession command claims before possessing; rejection naming a current owner shows denied feedback; exit releases; disconnect, env-switch, and 1500 ms idle timeout fail over to env-authority autonomy seeded from last two poses.
    - Depends on: E2 and J2.
    - Done when: exactly one client simulates each vehicle at all times, possession is denied while another player drives, and failover resumes without a pose jump.
- [ ] J4. Exclude vehicles from ProximityClaimObserver and DYNAMIC promotion paths.
    - Files: bootstrap motion-type seeding and applyMotionTypeForInstance recognize vehicle instanceIds; hull body ANIMATED on every client including owner; ItemSync.applyRemoteItemState DYNAMIC short-circuit must not swallow vehicle rows.
    - Depends on: J1 and D2.
    - Done when: approaching a boat never auto-claims it, autonomy never halts from proximity claims, and no client ever promotes a hull to DYNAMIC.
- [ ] J5. Distance-keyed wake stamping on owner and replicas.
    - Files: C3 stamp interface fed by owner drive path and replica interpolated path; replica speed from pose deltas for stamp strength and spatialized motor or paddle audio.
    - Depends on: C3, D3, and J2.
    - Done when: wake and foam trail geometry matches across clients, differing only by render-buffer foam age.
- [ ] J6. Two-client verification: autonomy, possession, denial, disconnect failover, late join.
    - Depends on: F1, J3, J4, and J5. Script per section 19 item 10.
    - Done when: both clients observe identical transform and wake through autonomy and possession, denial works, disconnect hands autonomy over without a jump, and a late joiner receives current pose with wake resuming from that point.

## 15. Verification matrix

- Default load opens the lake environment.
- Lake assets load from the recorded pinned raw URLs in Vite dev, production build, and Playground export.
- Lake water matches sigma-water lake appearance and parameter defaults.
- Every relevant sigma-water UI parameter is present in config with correct default and range.
- Boat floats with correct draft, pitch, roll, and heave.
- Scene physics inspection shows no physics body or aggregate for the water mesh, wake mesh, foam meshes, or sky dome.
- Ground and fall-respawn raycasts pass through the water surface and resolve against terrain or other valid ground below.
- Click-to-move and navigation do not treat the water surface as walkable ground.
- Boat buoyancy and underwater detection still work through surface sampling with the water mesh excluded from physics.
- Player drive creates wake and foam proportional to movement.
- Autonomous drive creates the same wake and foam through the same drive path.
- Proximity prompt is disabled outside radius.
- Proximity prompt enables inside radius.
- Keyboard possession works.
- UI panel possession works.
- Mobile touch possession works if mobile controls are active.
- Character does not remain standing behind after possession.
- Camera follows boat while possessed.
- Exit restores character, camera, capsule, and controller.
- Exit is blocked or clearly messaged while boat is too fast.
- Autonomous boat stops for the configured stop period.
- Autonomous boat drives for the configured drive period.
- Autonomous departure holds while player is near if configured.
- Possession pauses autonomous schedule.
- Exit resumes autonomous schedule according to config.
- Lake ambience starts once and respects mute and volume.
- Boat sound follows throttle, speed, distance, possession, and autonomous state.
- Underwater effects activate when camera crosses dynamic surface.
- Underwater sound activates with the same state transition.
- Surface effects and sound restore when camera leaves water.
- Repeated surface crossing does not flicker, restart loops, or leak post-processes.
- Environment switch away and back does not duplicate managers, meshes, boats, sounds, or proximity effects.
- Format check passes.
- Lint passes.
- Typecheck passes.
- Production build passes.
- Playground export check passes.
- A swapped-in GitHub GLB boat matches the default boat in drive, wake, foam, audio, and possession.
- Two multiplayer clients observe identical boat transform and wake trail during autonomy and possession.
- Possession is denied while another player drives; disconnect hands autonomy to the next client without a pose jump.
- A late joiner receives the current boat pose and wake resumes from that point.

## 16. Acceptance criteria

- The lake is the default environment.
- `water.ts` and `vehicles.ts` expose the relevant sigma-water parameters with source defaults.
- Water manager behavior is recognizably the sigma-water lake, including wake and foam.
- The water mesh is ignored by the physics system and participates in no collision, ground, navigation, or fall-respawn checks.
- Boat is the first vehicle type and is drivable only through the intended possession flow or autonomous schedule.
- Character becomes the vehicle through proximity-gated keyboard or UI interaction.
- Autonomous periodic driving is config-driven in minutes.
- All live lake and vehicle sounds are wired through starter audio.
- Underwater visual and audio state follows dynamic surface detection accurately.
- No simplified substitute water, boat, proximity, autonomous, audio, or underwater implementation is introduced.
- Vehicles are declared by type in the lake environment config, and a user GLB boat URL works perfectly in place of the default boat or kayak.
- Multiplayer boat transform and wake are identical on every client under the kinematic authority model of section 19.
- The final diff is reviewed and pushed on `dec26`.

## 17. Decisions: resolved and open

### Resolved by inventory

- Default-environment source: the isDefault flag in assets.ts; Tropical
  Compound currently holds it at line 918. The lake entry takes the flag.
- Proximity effect schema: BehaviorManager supports proximity enter and
  leave effects; possession prompt rides that lifecycle.
- Interact key: INTERACT is bound to f in input_keys.ts and is also used by
  simulation, so possession input must gate on proximity state.
- Character presentation: local capsule hidden and physics-paused while
  possessed; character state pinned to the helm seat so peers see the
  driver aboard (section 19, item 9). Feasibility verified in Phase E.
- Multiplayer vehicle synchronization scope: fully designed in section 19.
  The Go server derives environment from the instanceId prefix and keeps
  no item registry, so vehicles need no server change.
- Water mesh physics: the water, wake, foam, and sky meshes get no physics
  body or aggregate at all (section 7). Buoyancy and underwater detection
  use surface sampling, which includes wake displacement.

- Camera follow API: CameraManager (managers/camera_manager.ts, 40 lines)
  exposes only initialize(controller), setOffset, and dispose, and is
  published on globalThis. SmoothFollowCameraController
  (controllers/smooth_follow_camera_controller.ts, 448 lines) holds the
  target as a private readonly AbstractMesh set in the constructor; there
  is no setTarget. Public API: setOffset, resetCameraToDefaultOffset,
  configureTopDown, setCyclingEnabled, isCyclingEnabled, getViewMode,
  setViewMode, toggleViewMode, forceActivateSmoothFollow,
  checkForWalkActivation, dispose. Follow math reads target.position and
  target.rotation.y. Possession either pins the character mesh to the
  helm so the camera needs no change, or adds a setTarget method; decide
  in E3. SceneManager.loadEnvironment applies
  CameraManager.setOffset(environment.cameraOffset ?? CONFIG.CAMERA.OFFSET)
  and applyEnvironmentCameraMode for top-down and cycle modes.
- HUD and settings extension point: HUDManager (managers/hud_manager.ts,
  643 lines) is static with initialize(scene, characterController),
  enableSimulationMeters, disableSimulationMeters, triggerFadeIn,
  dispose, and cleanup. It has no prompt or button system. The prompt
  pattern is Notification.create in utils/notification.ts. Overlay panels
  are settings, inventory, and chat only: OverlayPanelId plus button
  layout, style, toggle, and outside-close helpers live in
  ui/overlay_button_utils.ts (384 lines); a vehicle panel adds a panel id
  and reuses those helpers. SettingsUI (ui/settings_ui.ts, 2111 lines) is
  static; changeEnvironment is the environment switch chokepoint.
  MobileInputManager (input/mobile_input_manager.ts, 752 lines) is static
  with initialize(canvas), getInputDirection, getWantJump, getWantBoost,
  isMobileActive, and setVisibility; layout constants live in
  config/mobile_controls.ts. There is no mobile interact button; vehicle
  controls extend the action buttons. INTERACT (f) is consumed only by
  simulation/state_simulation_manager.ts as a hold-F label urge, so
  possession input gates on lake environment plus proximity state.
- Audio catalog registration: CONFIG.EFFECTS.SOUND_EFFECTS in
  config/game_config.ts is the catalog (currently one entry, Thruster,
  raw GitHub URL, volume, loop). SceneManager.setupEffects registers each
  entry through AudioManager.createSound(name, url, { volume, loop }).
  AudioManager (managers/audio_manager.ts, 273 lines) is a static AudioV2
  registry: activeSounds Map keyed by name, getSound, createSound,
  createStreamingSound, crossfadeBackgroundMusic,
  stopAndDisposeBackgroundMusic, setupAmbientSounds (spatial loops from
  environment.ambientSounds named ambient_<index>, maxDistance default
  40, rolloff default 2), removeAmbientSounds, and removeAllSounds. The
  engine is a singleton on globalThis.__babylonAudioEngine via
  ensurePlaygroundAudioReady and getSharedAudioEngine; no competing
  engine. Known bug to fix in the sound phase: removeAmbientSounds
  empties ambientSounds before the membership check, so disposed ambient
  sounds linger in activeSounds until the name is overwritten.
- Public asset destination and Playground URL pattern: vite.config.ts
  sets root to src/client with no publicDir override and outDir to dist,
  so src/client/public is copied to the dist root. Models, sounds, and
  skies in assets.ts and game_config.ts are absolute
  raw.githubusercontent.com URLs, not local public files; lake and boat
  assets follow the URL pattern, which is also the user GLB swap pattern
  in section 18. scripts/generate-playground-json.mjs bundles only .ts
  files under exportRoots (config, controllers, datastar, input,
  managers, simulation, sync, types, ui, utils) plus index.ts into
  public/playground.json and playground/playground.json, with a
  WebGPU variant; the import map pins only recast-navigation to esm.sh.
  New water and vehicles code must live under an existing root or add
  one, and shaders must be .ts string modules because .glsl and .wgsl
  files are not bundled. npm run export:playground and
  export:playground:webgpu regenerate; check-playground-export catches
  missing folders.
- Environment physics registration: SceneManager.loadEnvironment loads
  splat environments through loadSplatEnvironment with their own collider
  aggregates and skips setupEnvironmentPhysics. Otherwise it imports
  environment.model, renames the root mesh to environment, applies the
  X-invert scale, hides meshes until the character is ready, then runs
  setupEnvironmentPhysics: setupLightmappedMeshes (MESH aggregate, mass
  0, friction 0.9, on named lightmapped meshes), setupPhysicsObjects
  (named mesh, PhysicsAggregate with shape from colliderType, default
  BOX, configured mass and friction; mass above 0 spawns ANIMATED and
  authority promotes later; behavior registration; static meshes frozen),
  setupJoints (PIVOT_BEAM hinge), and setupFallbackPhysics only when both
  physicsObjects and lightmappedMeshes are empty, which puts a MESH
  aggregate on every geometry mesh under the root. The lake environment
  must keep those lists non-empty and never name water, wake, foam, or
  sky meshes, or fallback bodies land on them. The hull body is ANIMATED
  kinematic on every client per section 19, never DYNAMIC.
- Scene lifecycle and manager pattern: SettingsUI.changeEnvironment is
  the single switch chokepoint. It awaits multiplayer switchEnvironment
  first (Invariant P), handles cutscene, then
  runEnvironmentSwitchAfterCutscene hides remote peers, pauses physics,
  calls clearEnvironment, clearItems, and clearParticles, loads the new
  environment, sets up items, repositions the character, force-activates
  smooth follow, resumes physics and reveals the environment, and fires
  the environment-changed event; failure restores the previous
  environment. loadEnvironment teardown unregisters fall-out-of-world,
  clears overlays, stops background music, prepares the character
  (pause, transition position and rotation, hide mesh), removes
  environment particles and ambient sounds, disposes environment lights,
  and disposes navigation features. Clearing is name based:
  clearEnvironment disposes only meshes whose name includes environment,
  ground, or terrain; clearItems matches item name prefixes;
  clearParticles preserves player, thruster, and boost systems. Lake
  meshes must follow the naming or WaterManager and VehiclesManager
  dispose explicitly on switch; never rely on the name filter alone.
  Manager pattern is a static class with initialize(scene, optionally
  characterController) and dispose removing observers and clearing maps;
  OverlayManager is the template (onBeforeRenderObservable observer,
  activeOverlays Map, clearAllOverlays on switch, applyEnvironmentOverlays
  per environment from the CONFIG catalog). SceneManager.setupCharacter
  and setupEffects initialize managers; SceneManager.dispose disposes
  character, camera controller, CameraManager, BehaviorManager, the
  CharacterLoader cache, all sounds, and the scene, but not every
  manager, so water and vehicles disposal hooks both environment switch
  and scene dispose explicitly.

- SigmaWater.ts API and parameter consumers (A7): 1850 lines; owns engine,
  scene, camera, lights, boat, wake, and audio, so the port extracts
  internals into starter managers and never embeds the class. Constructor
  config: assetBaseUrl (default /assets), environmentMapPath,
  modelsBasePath, enableGlobalListeners, enableSkyDome. Public API:
  initialize, updateParameter, setBoatModel, switchSky, updateCamera,
  setSpeedBoostActive, setSoundEnabled, setBoatDriving, setBoatDriveInput,
  setTopDownView, resize, getCurrentShader, getCurrentBoatModel,
  getCurrentEnvironmentMapPath, getRendererInfo, getDebugParameterValue,
  dispose. initialize forces WebGL2 and GLSL, then builds terrain,
  mountains, forest, ocean mesh, and boat at DEFAULT_BOAT_X 11.2,
  DEFAULT_BOAT_Z 168.2. Update loop order in updateRuntimeUniforms:
  rippleFlux (inactive), boat drive, collision simulation, LakeWake update,
  flotation, boat animate, collision simulation again, shader registry
  update, time and sun uniforms, lake camera state, collision uniforms,
  adaptive retier check, underwater state, LakeAudio update. Sampling entry
  points: sampleWaterSurface (height plus finite-difference normal at 0.6
  m), sampleLakeWaterHeight and sampleVisibleLakeWaterHeight via surface
  atlas displacement plus 0.61 times wake sample with level(z) fallback.
  Parameter consumers: ambient and directional light intensity direct;
  volumetricFog prefix to VolumetricFog plus scene fogMode; ssaoEnabled and
  ssaoAmount to the SSAO2 pipeline; boatScale, boatX, boatZ, and boatYOffset
  reposition the boat and rebuild the intersection foam field;
  waveAmplitude, waveFrequency, windDirection, and windSpeed feed collision
  simulation and fall through to the shader uniform filter; underwater keys
  are consumed on CPU in updateUnderwaterState. Lake shaderControlKeys are
  only waveAmplitude, waveFrequency, waterColorR, waterColorG, waterColorB,
  waterColorA, foamIntensity, foamWidth, specularIntensity,
  underwaterEnabled, underwaterFogDensity, underwaterColorR,
  underwaterColorG, underwaterColorB. No live lake consumer: ripple and
  boatWake keys, waterMeshScale (no-op for lake), crest foam, intersection
  foam tuning, toon, caustic, skyReflectionMix, normal detail, depth fade,
  and island shoreline keys; A9 recorded each as no-consumer or CPU-only in the
  section 5 matrix. parameterState starts empty and fallback defaults differ per
  consumer (waveAmplitude 1, 1.2, and 1.8 scaled by 0.42), so A8 UI defaults
  are the parity source and B2 and B3 must not copy fallbacks blindly.
  Disposal covers fog, SSAO, audio, underwater post-process, wake, ripple
  simulation, foam texture, depth renderers, render targets, atlas,
  reflection camera, boat model, skybox, environment texture, listeners,
  scene, and engine; starter managers dispose their subset on environment
  switch and scene dispose, never the shared engine or scene.

- Water environment declaration: `Environment.water?: WaterEnvironmentKind`
  ('lake') in types/environment.ts selects the WaterManager branch in
  SceneManager.loadEnvironment, ordered water → splat → GLB import.
  setupEnvironmentPhysics is skipped for water environments so the empty
  physicsObjects/lightmappedMeshes fallback can never aggregate the water
  mesh; named terrain and dock colliders arrive with C6.
- C1 defaults boundary resolved: WaterManager.parameterState is seeded by
  flattening numeric leaves of config/water.ts, so runtime values are the
  WaterControls defaults (waveAmplitude 1.8, waveFrequency 1.2). The
  lakeDefinition.defaults block is only a pre-apply fallback; the source
  CPU sampling fallback waveAmplitude ?? 1.2 is preserved verbatim.
- Uniform declaration gap resolved: ShaderContext.supportedUniforms is
  built from the declared contract, so boat*, underwater*, and collision
  uniforms are stored in parameterState but silently dropped at the
  material until their owning phase declares them — matching source
  behavior, nothing invented.
- Starter physics-ignore mechanism: none existed; C1 sets
  checkCollisions=false, isPickable=false, and metadata.physicsIgnore=true
  on the water mesh (children included). scene.pick, navigation,
  click-to-move, collectible, and fall-respawn raycasts all respect
  isPickable, and no Havok body or PhysicsAggregate is ever created for
  water. Helper meshes (wake, foam, sky) must repeat the same marking in
  their phases.
- BABYLON global is the @babylonjs/core ESM namespace: Legacy/legacy.js
  assigns the ESM classes onto globalThis.BABYLON, so ported
  managers/water modules (named ESM imports) share class identity with
  starter BABYLON.* usage; water_manager.ts bridges the two type
  declarations with casts only.
- Lake environment naming: the default environment is named "Forest" per
  user direction (2026-12-21); it carries water: 'lake' and isDefault,
  taking the flag from Tropical Compound. H1 world content (terrain,
  forest, mountains, sky, colliders, vehicles section) remains open.

### Still open

- WebGPU behavior for the GLSL lake shader: deferred per user direction
  (2026-12-21, "focus on webgl for now"). The lake is GLSL/WebGL2-only
  (ShaderLanguage.GLSL with preferFallbackShader); VITE_ENGINE=webgpu will
  not render it correctly until a WGSL port decision is made. Revisit when
  WebGPU becomes a target.
- Safe disembark anchor placement.

## 18. Vehicles section by type with swappable GLB models

The lake environment entry in assets.ts carries a vehicles section broken
down by vehicle type. Boat is the first type; the shape admits future
types without restructuring. Example shape:

    vehicles: {
      boat: [
        {
          name: 'lake-launch-1',
          model: 'lakeLaunch',
          position: { x: 11.2, z: 168.2 },
          headingDegrees: 0,
          lengthMeters: 4.1,
          yOffset: 0.05,
          bowAxis: '+z',
          showSkipper: true,
          autonomous: { enabled: true, driveMinutes: 3, stopMinutes: 3 }
        },
        { name: 'lake-kayak-1', model: 'lakeKayak', position: { x: 6, z: 2 } }
      ]
    }

Rules:

- A user swaps in their own boat by setting modelUrl to a GitHub-hosted
  GLB link in place of model. raw.githubusercontent.com and jsDelivr
  GitHub CDN URLs serve CORS headers and load directly; github.com blob
  page URLs do not and are documented as unsupported in config comments.
- GLB normalization is deterministic and identical on every client: load,
  compute bounds, scale uniformly to lengthMeters along the bow axis,
  recenter XZ on the vehicle root origin, rotate so the bow faces +Z
  (bowAxis declares the model forward axis: +z, -z, +x, or -x), then apply
  yOffset for the waterline. Normalization lives on an inner wrapper
  node; the replicated vehicle root stays unparented at scale 1.
- Procedural and GLB boats are indistinguishable to the rest of the
  system: same kinematic drive model, same wake and foam emission with
  stern offset derived from normalized bounds, same motor or paddle
  audio selection, same possession, same multiplayer replication.
- types/vehicles.ts is extended, not replaced: per-instance modelUrl,
  lengthMeters, and bowAxis join VehicleSpawnConfig, and the environment
  config gains the by-type vehicles record. VehicleModelOption already
  carries externalModelUrl and defaultYOffset.
- Default lengths match the procedural models: lakeLaunch about 4.1 m,
  lakeKayak about 2.76 m, bow +Z.

## 19. Multiplayer kinematic authority, identical transform and wake

All multiplayer clients observe the same boat transform and the same wake
and foam trail. This reuses the hybrid authority model in
MULTIPLAYER_SYNCH.md instead of inventing a second system.

Inventory facts that lock the design:

- The Go server derives environment from the instanceId prefix and keeps
  no item registry, so vehicle instanceIds claim, publish, dirty-filter,
  and broadcast with zero server changes.
- Item rows are pose-only pos and rot (Invariants P and E); fan-out is
  immediate on PATCH; the world publish throttle is 120 ms, too coarse
  for a driven boat. Dirty thresholds are 5 mm and about 0.5 degrees.
- ItemAuthorityTracker resolves ownership generically by instanceId with
  an envName prefix: explicit claim first, env-authority fallback second,
  nobody third. No-authority-means-non-owner applies unchanged.
- Claim acceptance: unowned claims succeed; claims against a live owner
  succeed only after the 1500 ms idle timeout or owner disconnect.

Design:

1. Identity. Each vehicle instance gets wire instanceId
   envName::vehicle::type::name, env-scoped exactly like configured
   items, so isOwnedBySelf resolves it unchanged.
2. Single simulator. Exactly one client simulates each vehicle: the
   resolved owner. Explicit claim means a possessor is driving; no
   explicit claim means the env-authority runs the autonomous schedule.
   Every other client is a pure replica. Offline single-player is the
   degenerate case: the local client is the simulator.
3. Kinematic exception. MULTIPLAYER_SYNCH.md sections 4.7 and 4.8 scope
   is amended to include environment vehicles, with a vehicle-class
   exception to the flip-to-DYNAMIC rule: the hull body is ANIMATED
   (kinematic) on every client including the owner, driven by mesh-direct
   writes from the kinematic drive model. Bootstrap motion-type seeding
   and applyMotionTypeForInstance must recognize vehicle instanceIds and
   never promote them to DYNAMIC, and the DYNAMIC short-circuit in
   ItemSync.applyRemoteItemState must not swallow vehicle rows.
4. Possession is the claim. Vehicles are excluded from
   ProximityClaimObserver: auto-claim on approach would halt autonomy and
   block possession, because a stationary owner keeps refreshing
   activity. Interact or UI possess first calls claimItemAuthority;
   possession starts only on acceptance. Rejection naming a current
   owner means another player is driving: show denied feedback, do not
   possess. Exit possession releases the claim, returning the boat to
   env-authority autonomy. Disconnect, env-switch, and idle timeout fail
   over per existing rules; the new resolved owner resumes from the last
   cached pose.
5. Publish rate. Vehicles publish through a dedicated ItemSync on the
   same item-state endpoint with throttle from vehicles config, default
   50 ms (20 Hz), gated by the same includeRow resolved-owner rule. Rows
   carry only pos and rot sampled from the vehicle root.
6. Receiver interpolation amendment. Verbatim writes at 20 Hz still
   step. Vehicle replicas keep a timestamped pose buffer and render at
   now minus replicaRenderDelayMs (vehicles config, default 120 ms) with
   lerp and slerp between bracketing rows, written mesh-direct each
   frame. Snap on gaps beyond a config threshold: teleport, env entry,
   authority handover. Cap extrapolation. This is a documented
   vehicle-class amendment to the verbatim-apply rule; physics items
   keep verbatim apply.
7. Identical wake. Wake and foam stamps are keyed to stern travel
   distance, never to frame count or wall time: stamp every
   wakeStampSpacingMeters of stern movement, strength from current
   speed. The owner stamps along its drive path; replicas stamp along
   their interpolated path, which is the same path delayed by the render
   buffer. Trail geometry matches across clients; only foam age differs
   by the buffer delay. Replica speed for stamp strength and motor or
   paddle audio is derived from pose deltas, spatialized at the replica
   boat position.
8. Autonomy continuity. Drive and stop phase derives from wall-clock
   epoch modulo driveMinutes plus stopMinutes from config, so any
   authority inheriting the boat computes the same phase. On handover
   the new simulator seeds drive state, speed and heading, from the
   last two received poses, retained per vehicle for this purpose.
9. Driver visibility. While possessed, the possessor character state is
   pinned to the helm seat offset so peers see the driver aboard; the
   local capsule is hidden and physics-paused and the camera follows
   the vehicle.
10. Verification. Two-client checklist: autonomous boat identical on
    both screens including wake trail; possess on client B while A
    watches; B drives and A sees identical transform, wake, and
    spatialized motor audio; A possession attempt denied while B
    drives; B disconnects mid-drive and A inherits autonomy without a
    pose jump; late joiner receives current pose and wake resumes from
    that point.

## 20. Agent handoff protocol and master checklist status

Any agent can chip in on a single checklist item from section 14. Each
item is self-contained: files to touch, dependencies, and a verifiable
done condition. This section is the contract for picking one up.

### Read order before starting an item

1. The status snapshot near the top of this file.
2. This section.
3. The item itself plus every section it references.
4. Section 17, so resolved findings are reused and open questions are
   not re-litigated or silently assumed.

### Claiming an item

- Pick an item whose Depends on items are all ticked. Phase order is the
  default path; H3 to H7 are the final gate after Phases I and J.
- Claim by changing its checkbox to [~] and appending the start date.
  One agent per item. If blocked, write the blocker as a sub-bullet
  under the item, restore [ ], and stop rather than improvising around
  a design decision in sections 18 or 19.
- Finish by ticking [x], moving any new findings into section 17, and
  refreshing the status snapshot, all in the same change as the code.

### Working rules

- GitHub Codespaces only, branch dec26. When guiding the user, give one
  paste-ready command block at a time and wait for the pasted output
  before advancing.
- Source locks: target babylon-game-starter dec26 at af4e694 before this
  plan; sigma-water main at 833ee57. Re-verify before relying on them.
- Exact port, never a simplified substitute: shader and model code are
  copied and adapted by script from the sigma-water clone, never
  manually retyped. No fakes, no fallbacks, no timeouts masking missing
  events; event-driven only.
- Config ownership is single-owner per the A9 matrix: water values in
  config/water.ts, vehicle values in config/vehicles.ts, environment
  declaration in assets.ts. Managers live in src/client/managers/ and
  pull every tunable from config; no magic numbers in manager code.
- The water mesh and helpers stay physics-ignored per section 7 in
  every item that touches scene, physics, picking, or navigation.
- Multiplayer items follow section 19 exactly: one simulator per
  vehicle, kinematic hull on every client, distance-keyed wake stamps.
  No server changes.
- Never push partial work. Commit messages name the item ID, for
  example C3. Push only on explicit user go-ahead (item H7).

### Verify commands (filled in by item A11)

- Format: npm run format:check
- Lint: npm run lint
- Typecheck: npm run typecheck
- Build: npm run build
- Playground export: npm run export:playground
- Baseline result (2026-12-21, dec26 af4e694): lint pass, typecheck pass, build pass. format:check fails pre-existing on 5 files: src/client/managers/collectibles_manager.ts, src/client/managers/visual_effects_manager.ts, src/client/types/behaviors.ts, src/client/types/multiplayer.ts, src/deployment/types/settings.ts. Update (2026-12-21): those 5 files were prettier-formatted during the C1/C6 work and format:check now passes clean; the baseline failure list is empty.

### Definition of done for every item

- The item Done when condition is met and demonstrable, not assumed.
- Format, lint, and typecheck pass, or failures match the A11 baseline.
- The diff touches only files the item names, plus PLAN.md updates.
- Checklist tick, section 17 findings, and status snapshot are current.

### Stop and ask the user when

- A sigma-water UI parameter has no live consumer and the matrix cannot
  decide its owner.
- The GLSL lake shader misbehaves under WebGPU.
- No safe disembark anchor exists for a spawn position.
- Any step seems to require a simplified substitute, a fallback, or a
  server change. Those are design decisions, not implementation details.

### Current handoff: C1 investigation (2026-12-21)

- Handoff scope: the user explicitly requested final PLAN.md updates, then add, commit, and push because another agent will take over. Before that commit, the target working tree on dec26 contained exactly one modified file, src/client/config/input_keys.ts, and three untracked files, PLAN.md, src/client/config/vehicles.ts, and src/client/config/water.ts. The handoff commit should contain only those four files. The next agent must verify branch dec26, the latest commit, and a clean status before starting. This explicit user go-ahead is the push authorization for this handoff; it does not change the H7 final gate.
- Completion state: B1 to B5 are done. B5 verification passed lint and typecheck; format:check failed only on the five A11 baseline files. C1 is not implemented, not ticked, and not claimed. No src/client/managers/water_manager.ts and no src/client/managers/water modules exist from this session. J1 is untouched.
- Source lock re-verified during C1 investigation: sigma-water main HEAD is 833ee574a4a68d1f1ee8380aaec42204384fde54. C1 source candidates and line counts: shaders/definitions/lake.ts 127, shaders/glsl/lake.vertex.glsl 65, shaders/glsl/lake.fragment.glsl 406, lake/LakeWaterMesh.ts 106, shaders/ShaderRegistry.ts 355, shaders/ShaderManager.ts 250, shaders/ShaderContext.ts 368, shaders/ShaderContract.ts 84, water/LakeSurfaceAtlas.ts 117, lake/LakeWorld.ts 239, and water/WaterMeshFactory.ts 236, all under packages/sigma-water-core/src/lib.
- Source module shape: lake.ts imports ShaderRegistryEntry and lakeVertexShaderGLSL plus lakeFragmentShaderGLSL from shaders/glsl/index.ts, which uses Vite raw imports of the .glsl files. SHADER_DEFINITIONS contains only lakeDefinition. LakeWaterMesh imports center, clamp, level, smooth, width, ZMAX, and ZMIN from LakeWorld. LakeSurfaceAtlas exports buildLakeSurfaceAtlasData, sampleLakeAtlasBlue, sampleLakeDisplacement, and createLakeSurfaceAtlas. WaterMeshFactory imports the water type registry and createLakeWaterMesh; its lake branch still needs a full read before adaptation.
- Lake definition contract: id lake; features supportsFoam, supportsCollisions, and supportsWake true, supportsCaustics false; attributes position, normal, uv; uniform buffers Scene and Mesh; samplers surfaceAtlas, refractionTexture, refractionDepth, reflectionTexture, reflectionDepth, wakeMap, and sunShadowMap. Declared uniforms cover time, cameraPosition, clipPlanes, viewMatrix, projectionMatrix, waveAmplitude, waveFrequency, foamColor, absorptionCoefficients, beamLoss, diffuseLoss, refractiveIndex, specularIntensity, sunDirection, sunColor, foamIntensity, foamWidth, foamEdgeDistance, underwaterFactor, submerged, climate, sunWater, reflectionMatrix, mirrorInverse, terrainScale, wakeRegion, sunShadowMatrix, and waterColorR, waterColorG, waterColorB, waterColorA.
- Defaults boundary is unresolved and must not be guessed: lakeDefinition defaults include waveAmplitude 1.2 and waveFrequency 0.8, while config/water.ts records WaterControls defaults waveAmplitude 1.8 and waveFrequency 1.2. SigmaWater parameterState starts as an empty record, switchShader applies filterParameterStateForShader(parameterState, nextWaterType, language), and SigmaWater sampling fallbacks are mixed: one height path uses waveAmplitude 1.8 and waveFrequency 1.2, while lake displacement sampling falls back to waveAmplitude 1.2. Before ticking C1, trace whether source UI controls populate parameterState before or after createOceanMesh, then record which values are C1 source defaults and which arrive through C2 parameter application from config/water.ts. Do not silently pick one set.
- SigmaWater createOceanMesh order: WaterMeshFactory.createWaterMesh for lake with scene, camera position when present, and getWaterMeshScale; ShaderRegistry with active shader language or GLSL and preferFallbackShader when activeRenderer is webgl; registerBatch(SHADER_DEFINITIONS); createLakeRenderTargets; VolumetricFog and UnderwaterPostProcess creation; buildLakeSurfaceAtlasData and createLakeSurfaceAtlas; LakeWake creation; ensureIntersectionFoamFieldTextures; switchShader lake; bindLakeRenderResources; one-time onAfterRenderObservable health check. Volumetric fog and underwater belong to later phase work, and wake plus intersection foam belong to C3, so C1 must define the sampler and phase boundary explicitly instead of pulling later systems forward silently or faking their textures.
- SwitchShader behavior: parse the water type, check WaterMeshFactory.needsMeshRecreation with getWaterMeshScale, dispose the active material, replace the mesh only when recreation is required, registry switchTo, set current shader name, apply filtered parameterState, set time from elapsedTime, bind lake render resources, apply collision uniforms, and throw inside the try block if no material was assigned. getWaterMeshScale reads parameterState.waterMeshScale with fallback 1 and clamps to 0.1 through 2.0; config ownership for that value is already in config/water.ts.
- Render target wiring to preserve: refraction target lakeRefractionColor at engine render size with constructor values scene, false, true, TEXTURETYPE_UNSIGNED_BYTE, false, BILINEAR_SAMPLINGMODE, true; reflection target lakeReflectionColor at 768 by 512 with true, true, TEXTURETYPE_UNSIGNED_BYTE, false, TRILINEAR_SAMPLINGMODE, true. Both renderListPredicate functions exclude only oceanMesh. Reflection camera starts at Vector3(0, -50, 0), copies camera minZ and maxZ, and is the reflection target active camera. Refraction and reflection DepthRenderer instances use TEXTURETYPE_FLOAT, true, NEAREST_SAMPLINGMODE, false, and names lakeRefractionDepth and lakeReflectionDepth; their depth maps also exclude oceanMesh. Reflection clip plane is Plane(0, 1, 0, -LAKE_LEVEL + 0.12), applied by swapping scene.clipPlane in onBeforeRenderObservable and restoring it in onAfterRenderObservable for the reflection color and depth targets. customRenderTargets order is refraction depth, refraction color, reflection depth, reflection color. Resize sets refraction color and depth to engine render size and keeps reflection color and depth at 768 by 512. LAKE_LEVEL is level(DEFAULT_BOAT_Z); resolve DEFAULT_BOAT_Z and level before adapting constants into config ownership.
- Bind and per-frame camera wiring to preserve: bindLakeRenderResources binds surfaceAtlas, wakeMap from LakeWake, refractionTexture, refractionDepth, reflectionTexture, reflectionDepth, clipPlanes from camera minZ and maxZ with fallbacks 0.1 and 1400, terrainScale 1, absorptionCoefficients [0.298, 0.058, 0.044], beamLoss 0.22, diffuseLoss 0.03, refractiveIndex 1.333, and sunDirection [0.035, 0.41, -0.94]. It also adds a material onBindObservable once per material to set sunShadowMatrix and sunShadowMap from the shadow generator. updateLakeCameraState mirrors reflection camera position, up vector, and target around LAKE_LEVEL, copies fov, minZ, and maxZ, scales projection matrix entries m[0] by 0.805 and m[5] by 0.72 before freezing it, then sets reflectionMatrix, mirrorInverse, viewMatrix, projectionMatrix, clipPlanes, and submerged from underwaterFactor greater than 0.5.
- Uniform declaration gap to trace: SigmaWater also sets uniforms absent from lakeDefinition, including boatIntersectionFoamField, boatIntersectionFoamFieldBounds, boatIntersectionFoamFieldMaxDistance, boatIntersectionFoamFieldValid, boatIntersectionFactor, boatCollisionCenter, boatCollisionRadius, underwaterEnabled, underwaterTransitionDepth, underwaterFogDensity, underwaterHorizonMix, and underwaterColorR, underwaterColorG, underwaterColorB. Read ShaderContext, ShaderManager, ShaderRegistry, ShaderContract, and both GLSL files fully to learn whether these are dynamically declared, stored, ignored, or supplied through another contract path. Do not drop or invent them during adaptation.
- Starter lifecycle facts: OverlayManager is the static pattern with initialize(scene), dispose, clearAllOverlays, applyEnvironmentOverlays, and update. SceneManager initializeScene runs lighting, physics, NavigationManager, sky placeholder, setupCharacter, then setupEffects. setupEffects initializes VisualEffectsManager, registers catalog sounds, initializes NodeMaterialManager, then OverlayManager. loadEnvironment clears overlays near the start and applies environment overlays after load. Section 13 says WaterManager follows initialize once plus per-environment apply and clear, with explicit clear on switch and dispose from SceneManager.dispose. H1 still depends on C6 and D1, so the lake environment entry is not available as the C1 verification path yet. The next agent must choose and record a C1 verification path that renders the lake without prematurely doing H1 or adding a fake environment.
- Starter import style: scene_manager.ts and overlay_manager.ts use the global BABYLON namespace for scene and manager types, while scene_manager.ts also imports selected symbols from @babylonjs/core subpaths. Sigma-water modules use named imports from @babylonjs/core. Before script adaptation, inspect node_material_manager.ts, visual_effects_manager.ts, sky_manager.ts, tsconfig, and the Playground export rules to choose the exact import transform. GLSL must be copied by script into .ts string modules under managers/water, never retyped and never left as .glsl or .wgsl.
- Physics and renderer gates remain open: section 7 requires checkCollisions false, gameplay picking off, no Havok body or PhysicsAggregate, and exclusion from ground, navigation, click-to-move, collectible, and fall-respawn raycasts for water and helpers. The starter explicit physics-ignore mechanism still needs confirmation in code before C1 can tick. WebGPU behavior is still unresolved in section 17: source forces WebGL2 and GLSL, starter default ENGINE is webgl with WebGPU opt-in, and C1 must explicitly confirm and record WGSL port versus documented WebGL requirement. If GLSL misbehaves under WebGPU, stop and ask the user per section 20.
- Exact next steps for C1: verify target and source locks; read sections 3, 7, 13, 17, and 20 plus C1 through C7 boundaries; finish reading ShaderContext, ShaderManager, ShaderRegistry, ShaderContract, LakeWaterMesh, LakeSurfaceAtlas, LakeWorld dependencies, WaterMeshFactory lake branch, SigmaWater initialization and update loop, time and sun uniform updates, shadow generator ownership, dispose paths, DEFAULT_BOAT_Z, and parameterState population; inspect starter physics-ignore, picking, navigation, shader import, and Playground export mechanisms; decide the managers/water module layout and C1 verification path; script-copy and adapt the exact lake shader, definition, mesh, atlas, registry context, render targets, reflection camera, and bind/update wiring with tunables pulled from config/water.ts; implement WaterManager initialize, apply, clear, update, and dispose boundaries without stealing C2 to C6; verify render with resolved source defaults, no WaterMaterial, physics exclusion, format, lint, typecheck, build as applicable, and WebGL2 versus WebGPU behavior; then update section 17, status snapshot, section 20 counts, and tick C1 only when its Done when condition is demonstrable.

### Current handoff: D1 vehicles spawn (2026-12-21)

- State: C6 world port and D1 procedural boat spawn are committed on dec26 (C1+C6 as 6cb5f2d; D1 in the following commit). Verify branch and clean status before new work.
- VehiclesManager is static like WaterManager: initialize(scene) once in SceneManager.initializeScene, applyEnvironmentVehicles(environment) after applyLakeEnvironment inside loadEnvironment, clearVehicles at the top of loadEnvironment beside clearLakeEnvironment, dispose beside WaterManager.dispose.
- Spawn contract verified live: lake-launch-1 root at (11.2, -6.136, 168.2) = sampled surface + 0.05; lake-kayak-1 at (6, 0.275, 2) = level + 0.28; both unparented TransformNode roots at scale 1, bow +Z at headingDegrees 0, meshes registered as lake shadow casters and isPickable false.
- Type notes: BABYLON.* and @babylonjs/core are distinct type declarations — VehiclesManager.initialize takes BABYLON.Scene and casts internally like WaterManager. VehicleSpawnConfig uses the section 18 shape; modelUrl/lengthMeters/bowAxis are typed but modelUrl is inert until I3.
- Known open issue (user-reported, deferred): the Red amongUs character still renders blown out in the lake environment after environmentIntensity=0, specular damping, metallic=0, and emissive=0 live tests. Suspects remaining: diffuse overexposure from lakeSunLight intensity 4.4 or the astronaut emissive textures. Tech Girl renders fine. Revisit after D-phase or on user request.
- Exact next steps: C2 (water parameter plumbing), C4 spot-check values for the status snapshot, then D2 boat drive and buoyancy (depends on C4 sampling, which WaterManager.sampleWaterSurface already provides including wake displacement), or I3 GLB normalization.

### Master checklist status

- Total phase items: 61. Done: 23 (A1 to A9, A10, A11, B1, B2, B3, B4, B5, J1, C1, C6, H2, D1, I1, I2). Open: 38.
- Next unblocked items: C2, C4, I3, E0. D2 depends on C4; J2 still depends on D4; F1 depends on D2. H1 remains partially landed per its progress note; sky/ambience/behaviors and observer-order verification remain.
- Refresh these counts whenever an item is claimed or ticked; the
  section 14 checkboxes are the source of truth.
