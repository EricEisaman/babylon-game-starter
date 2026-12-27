# Babylon Game Starter Environment Systems Plan

## Status

- Branch: `feature/babylon-adaptation`.
- The single `water: 'lake'` environment kind is replaced with separate opt-in systems: terrain, scatter, water, underwater, vehicles.
- Absent config section means no runtime work for that system. Many environments will use none of them.
- Authored environments point at their model as usual and reference water geometry by mesh name. No procedural generation is required to add water to a model.
- Procedural terrain is its own system with its own config, seed, and texture links. It is not part of water.
- Beginner-facing config names stay clear and short. System defaults live in `src/client/config/assets.ts`.
- Forest uses explicit `terrain`, `scatter`, `water: [{ name: 'lake' }]`, and `underwater` sections. Phase 1 schema migration is complete.
- Managers in place: TerrainManager, ScatterManager, WaterManager, UnderwaterManager, VehiclesManager, PhysicsManager, LightingManager.
- Still open in code: multiple water bodies, autonomous vehicle schedule, full vehicle state reporting and sync, GLB normalization.
- Phase checkboxes below lag implementation. Unchecked does not mean not started; audit each item against code before closing it.
- Carried over and working: lake shader and surface mesh, terrain, mountains, forest, wake field, procedural launch and kayak, possession basics, lake audio basics.
- Character lighting: `directLight` defaults to `0.3`, is set per character in `assets.ts`, and applies whenever a character loads, fresh or cached. `1` is normal.

## Design rules

- Composition over kinds: model, splat, or procedural terrain, plus any of scatter, water, underwater, and vehicles.
- `water: 'lake'` was removed completely. No compatibility alias.
- Each system owns its meshes, materials, render targets, observers, and disposal.
- Fixed load order: clear old systems, load model or splat, sky, lighting, terrain, scatter, water, vehicles, underwater binding, environment physics binding, particles, items.
- Defaults in `assets.ts`: `TERRAIN_DEFAULTS`, `SCATTER_DEFAULTS`, `WATER_DEFAULTS`, `UNDERWATER_DEFAULTS`, `VEHICLE_DEFAULTS`, `LIGHTING_DEFAULTS`, `SKY_DEFAULTS`. Entries override only what differs.
- No magic numbers in lighting, shadow, sky, or effects code. Tunables live in named defaults; quality enums resolve through named settings tables.
- Advanced shader tuning stays in `config/water.ts`. Boat drive and buoyancy constants stay in `config/vehicles.ts`.
- No fakes, no fallbacks, no timeouts. Missing mesh names and unknown types throw with the environment and entry name.
- Same config and seed produce the same terrain and scatter on every client. Generated geometry is never sent over multiplayer.

## Beginner config

Optional environment sections:

- `terrain`: procedural terrain config, lake noise profile or user heightmap.
- `scatter`: trees, rocks, later grass.
- `water`: array of separate water bodies.
- `underwater`: submersion tracking and effects.
- `vehicles`: spawns grouped by type. Boat only now.

Naming rules:

- `meshes` is always an array of mesh names.
- A named node includes all descendant meshes.
- Omitting `material` means the water shader applies.
- `material: 'model'` keeps the authored material.
- `type` defaults to `'lake'`, the only water type now.
- Short fields: `y`, `bow`, `length`, `heading`, `skipper`.
- Short fields: `auto`, `seed`, `count`, `scale`.
- Texture slot: URL string, or `{ url, normal, scale }`.
- Defaults live in `assets.ts`.
- Environment entries override only what differs.

### Migrated Forest entry

Explicit sections. Defaults fill the rest:

```ts
{
  name: 'Forest',
  isDefault: true,
  model: '',
  lightmap: '',
  scale: 1,
  lightmappedMeshes: EMPTY_LIGHTMAPPED_MESHES,
  physicsObjects: [
    {
      name: 'lakeTerrain',
      mass: 0,
      scale: 1,
      role: OBJECT_ROLE.DYNAMIC,
      colliderType: 'MESH',
      friction: 0.9
    }
  ],
  terrain: { type: 'lake', seed: 1, mountains: true },
  scatter: { seed: 1, trees: {}, rocks: {} },
  // No meshes: surface generated from terrain profile.
  water: [{ name: 'lake', type: 'lake' }],
  underwater: {},
  vehicles: {
    boat: [
      {
        type: 'boat',
        name: 'lake-launch-1',
        model: 'lakeLaunch',
        position: { x: 11.2, z: 168.2 },
        heading: 0,
        length: 4.1,
        y: 0.05,
        bow: '+z',
        skipper: true,
        auto: { drive: 3, stop: 3 }
      },
      {
        type: 'boat',
        name: 'lake-kayak-1',
        model: 'lakeKayak',
        position: { x: 13, z: 175 },
        heading: 0,
        length: 2.76,
        y: 0.28,
        bow: '+z'
      }
    ]
  },
  spawnPoint: new BABYLON.Vector3(-10.19, -4.61, 167.49),
  spawnRotation: new BABYLON.Vector3(0, Math.PI / 2, 0)
}
```

### Authored model with water

No terrain generation. Mesh names select the water:

```ts
{
  name: 'Courtyard',
  model: 'https://.../courtyard.glb',
  water: [
    { name: 'pond', type: 'lake', meshes: ['PondSurface'] },
    { name: 'falls', type: 'lake', meshes: ['Waterfall'] },
    {
      name: 'fountain',
      type: 'lake',
      meshes: ['FountainWater'],
      material: 'model'
    }
  ],
  underwater: { camera: 'calm', character: 'waves' }
}
```

## Runtime ownership

Paths are under `src/client/`.

- Terrain: `types/terrain.ts`, `managers/terrain_manager.ts`.
  Lake profile, heightmap, mountains, textures, height/normal sampling.
  No lighting, sky, environment map, or shadow ownership.
- Sky: `types/sky.ts`, existing `managers/sky_manager.ts`.
  Authored sky, procedural skybox, environment source, atmosphere state.
  Publishes atmosphere state for LightingManager. Owns no lights.
- Lighting: `types/lighting.ts`, `managers/lighting_manager.ts`.
  Default hemisphere, ambient fill, sun, authored lights, shadow map.
  Lightmap materials, character direct-light and image-based weights.
  Effects: image-based lighting, god-rays, volumetric fog, ambient
  occlusion, bloom, glow, tone mapping, exposure, contrast.
- Physics: `managers/physics_manager.ts`.
  Environment bodies, `physicsObjects`, joints, whole-model colliders,
  splat collider.
  Compound scatter colliders and the shared physics-ignore policy.
  Character, collectible, and vehicle managers keep their domain bodies.
  They use PhysicsManager for ignore marking and queries.
- Scatter: `types/scatter.ts`, `managers/scatter_manager.ts`.
  Trees, rocks, and later grass on terrain.
- Water: `types/water.ts`, `managers/water_manager.ts`.
  Bodies, shaders, targets, wake, foam, splashes, sampling.
- Underwater: `types/underwater.ts`,
  `managers/underwater_manager.ts`.
  Camera and character state, events, effects.
- Vehicles: `types/vehicles.ts`, `managers/vehicles_manager.ts`.
  Spawn, drive, buoyancy, possession, autonomy, audio.
- SceneManager: orchestration only.
  Apply/clear order, camera and character providers.

### Public APIs

- `TerrainManager.apply`, `clear`, `heightAt`, `normalAt`.
  `apply` is async for heightmap decode. Also `isApplied`.
- `SkyManager.initialize`, `apply`, `clear`, `isApplied`.
  `apply` returns atmosphere state: kind, mesh, environment source.
- `LightingManager.initialize`, `setCamera`, `apply`, `clear`, `isApplied`.
  Also `addShadowCaster`, `getSunDirection`, `getSunShadow`,
  `attachVolumetricDepth`, `applyCharacterLighting`, `setParameter`,
  `getParameter` for lighting-owned runtime tuning keys.
- `PhysicsManager.markIgnored`, `isIgnored`.
  Also environment setup/clear and static/compound collider creation.
- `ScatterManager.apply`, `clear`, `isApplied`.
- `WaterManager.apply(environment, importedMeshes)`, `clear`.
  Also `bodies`, `bodyAt`, `surfaceAt`, `isApplied`.
  Also `splash` and `stampWake`.
- `UnderwaterManager.apply`, `clear`, `setCamera`.
  Also `setCharacterHead`, `camera`, `character`.
  Also enter and exit observables.
- `VehiclesManager.applyEnvironmentVehicles`, `clearVehicles`.
  Possession and vehicle state reporting stay here.

### Lighting, sky, physics

- Procedural terrain brings sun, sky fill, shadow map.
  Also skybox and environment map.
  A terrain environment has no model to provide them.
  SkyManager owns sky and atmosphere. LightingManager owns lights.
  TerrainManager owns neither.
- Authored environments keep `sky` and `lights`.
  They route through SkyManager and LightingManager.
  Water adds neither lights nor sky.
- Beginner `lighting` section: `ambient`, `sun`, `shadows`, `effects`.
  Terrain brings the full rig by default; `lighting: false` opts out.
  Authored environments keep default hemisphere or authored `lights`
  when `lighting` is absent; `lighting: {}` opts into the full rig.
  Each part accepts `false` to disable only that part.
- Effects defaults preserve Forest: image-based lighting and volumetric
  fog on at current values; god-rays, ambient occlusion, bloom, and glow
  implemented but off until opted in; tone mapping `'none'`.
  Shadow and effect quality use `'low' | 'medium' | 'high'` enums.
- Authored sky and light fields use beginner names: sky `texture`,
  `rotationY`, `blur`, `type: 'sphere' | 'box'`; lights `type: 'ambient' |
'point' | 'sun' | 'spot' | 'area'`, `color`, `specular`.
  The multiplayer wire format is a separate contract and stays as is.
- Separation with integration: systems are interdependent, so covariance
  lives in named seams, never in reaching into another manager.
  SkyManager publishes atmosphere state; LightingManager consumes the
  environment source for image-based lighting. WaterManager consumes sun
  direction and shadow map from LightingManager and returns its depth
  map through `attachVolumetricDepth`. Scatter, vehicles, and characters
  register shadow casters through LightingManager.
- Underwater modifies and restores lights through LightingManager.
  It never creates permanent lights or touches lights directly.
- Physics-ignore is central policy, not a WaterManager helper.
  `PhysicsManager.markIgnored` sets `physicsIgnore`, `checkCollisions = false`,
  and `isPickable = false`, descendants included.
  Whole-model colliders, `physicsObjects`, lightmapped meshes, joints,
  and splat setup honor it.
  Explicitly naming an ignored mesh for physics throws with the mesh name.
- Water and sky meshes get no physics body.
  Visual scatter meshes are always physics-ignored.
  Scatter collision uses separate invisible proxy shapes.
- Procedural terrain gets an automatic static MESH collider.
  Lake terrain keeps the `lakeTerrain` name.
  An existing `physicsObjects` entry resolves that body, never duplicates it.
- Scatter collision is per kind: `collision?: boolean`.
  Defaults: trees `true`, rocks `true`, grass `false`.
  Trees collide by trunk proxy, never by canopy or merged forest mesh.
  Rocks collide by ellipsoid proxy. Tiny rocks below the size threshold ignore physics.
  One compound static body per colliding kind, not one body per instance.
  `rocks: { collision: false }` also removes boat rock obstacles.
- Vehicles keep kinematic hulls, no Havok body.

## Water bodies

Body config:

```ts
export interface WaterBodyConfig {
  readonly name: string;
  // Default 'lake', the only type now.
  readonly type?: WaterTypeId;
  // Authored mesh names, descendants included.
  readonly meshes?: readonly string[];
  // Default 'shader'. 'model' keeps authored material.
  readonly material?: 'shader' | 'model';
  // Calm water level override.
  readonly level?: number;
}
```

### Body rules

- `water` is an array of separate bodies.
  Each body owns name, meshes, level, bounds.
  Each shader body owns its material instance.
- Omitting `meshes` generates the surface.
  Generation reads the procedural terrain profile.
  Valid only with procedural terrain.
  Forest keeps its exact current lake shape.
- Authored water geometry is flat.
  Horizontal planes are surfaces.
  Vertical planes are waterfalls.
  Orientation comes from bounds and normals.
  No config flag selects fall versus surface.
- Authored transforms, UVs, hierarchy are preserved.
  Original materials are stored and restored.
- `material: 'model'` skips only shader replacement.
  Bounds and level still register.
  Underwater, splash, vehicle sampling still work.
- Unknown mesh names throw.
  A body resolving to zero meshes throws.

### Water types and shader sets

- A water type maps to one shader set.
  Surface vertex and fragment shaders.
  Fall vertex and fragment shaders.
  Uniform defaults and CPU displacement sampler.
- Only `lake` is registered now.
  Adding a type registers one shader set.
  Adding a type adds one `WaterTypeId`.
  No scene or config plumbing changes.
- Displacement runs along the mesh normal.
  Flat vertical falls animate correctly.
  Falls do not displace in world Y.
- Per-body uniforms: time, level, bounds.
  Also flow direction, camera, underwater factor.
- Animated CPU sampling uses shader uniform values.
  Same time, amplitude, and frequency.

### Runtime body and sampling

- Runtime body holds bounds and calm level.
  Triangle containment handles irregular flat meshes.
  Barycentric height handles sloped flat meshes.
- `surfaceAt(x, z)` returns body, height, normal.
  Outside every body returns null.
  Overlap resolves to smallest containing body.
- Refraction color and depth targets are shared.
  Every water mesh is excluded from them.
- Reflection is per shader body.
  Clip plane sits at that body level.
  Separate bodies may sit at different heights.
- Wake stamps route to the containing body.
  Character and vehicle wakes share its field.
- Intersection, crest, shoreline foam are shader-side.
  Each body drives foam from its own uniforms.
- Calm sampling: level or triangle height. Default.
- Waves sampling: calm plus shader displacement.
  Waves sampling also adds wake displacement.

## Underwater

Opt-in and declarative. `underwater: {}` enables defaults.
No section means no tracking and no effects.

```ts
export interface UnderwaterConfig {
  // Default 'calm'. False disables this tracker.
  readonly camera?: 'calm' | 'waves' | false;
  // Default 'calm'. False disables this tracker.
  readonly character?: 'calm' | 'waves' | false;
  readonly fog?:
    | {
        readonly color?: readonly [number, number, number];
        readonly density?: number;
      }
    | false;
  readonly tint?:
    | {
        readonly color?: readonly [number, number, number];
        readonly strength?: number;
      }
    | false;
  readonly blur?: number | false;
  readonly sound?: { readonly muffle?: number } | false;
  readonly bubbles?: boolean;
  readonly light?: number | false;
}
```

### Tracking

- Camera state follows the active camera.
  Camera switches update the provider at once.
- Character state follows the character head.
  Head node or bone wins when present.
  Otherwise the capsule top is the head point.
- Camera and character track independently.
  Each chooses `calm`, `waves`, or `false`.
  Both default to calm water level.
- State per tracker: `under`, `depth`, `body`, `factor`.
  `body` is the body name or null.
  `factor` runs from 0 above to 1 under.
- Events: `onCameraEnter`, `onCameraExit`.
  Events: `onCharacterEnter`, `onCharacterExit`.
  Each event carries body name and depth.
- Hysteresis prevents surface flicker.
  Enter and exit use separate depth thresholds.
  `factor` damps smoothly toward its target.
  Effects read `factor`, never a raw boolean.
- Water shader underwater uniforms read camera state.

### Effects

All effects read camera `factor` unless noted.

- Fog and background blend to underwater values.
  Fog mode, color, density, clear color included.
  Exact restore on exit and on clear.
- Tint and blur use one camera post-process.
  Strength scales with `factor`.
  Post-process is removed on clear.
- Audio muffling uses a lowpass filter.
  Background music, ambient sounds, effects included.
  Frequency scales with `factor` and `muffle`.
  Vehicle lake audio receives the same state.
- Bubbles emit around the camera under water.
  Bubbles also emit around the character head.
  Each emitter follows its own tracker.
- Light intensity and color scale underwater.
  Directional and hemispheric lights included.
  Exact restore on exit and on clear.
- Each effect disables individually with `false`.
  Defaults live in `UNDERWATER_DEFAULTS` in `assets.ts`.

## Procedural terrain

```ts
export interface TerrainTextureConfig {
  readonly url?: string;
  readonly normal?: string;
  // Tiling scale. Default 1.
  readonly scale?: number;
}

interface TerrainTextures {
  readonly ground?: string | TerrainTextureConfig;
  readonly rock?: string | TerrainTextureConfig;
  readonly sand?: string | TerrainTextureConfig;
  readonly snow?: string | TerrainTextureConfig;
}

export interface LakeTerrainConfig {
  readonly type: 'lake';
  // Default seed reproduces the current valley.
  readonly seed?: number;
  readonly mountains?: boolean;
  readonly textures?: TerrainTextures;
}

export interface HeightmapTerrainConfig {
  readonly type: 'heightmap';
  // User image URL. Luminance is elevation: black low, white high.
  readonly heightmap: string;
  // Square world size in meters. Default in HEIGHTMAP_TERRAIN_DEFAULTS.
  readonly size?: number;
  // White-pixel elevation in meters. Default in HEIGHTMAP_TERRAIN_DEFAULTS.
  readonly height?: number;
  readonly textures?: TerrainTextures;
}

export type TerrainConfig = LakeTerrainConfig | HeightmapTerrainConfig;
```

### Terrain rules

- Generation is deterministic from config and seed.
  Default seed reproduces the current valley exactly.
- Noise and profile move to terrain ownership.
  Centerline, width, level, height included.
  Source today: `water/lake_world.ts`.
  Water and scatter read through TerrainManager.
- Texture slots: `ground`, `rock`, `sand`, `snow`.
  Each slot has a default URL in `TERRAIN_DEFAULTS`.
  Each slot accepts optional `normal` and `scale`.
  User URLs replace defaults per slot only.
- Current mapping is preserved.
  Ground: dry river pebbles. Sand: gravelly bed.
  Rock: dry boulder rock on mountains.
  Snow blends by altitude and slope.
  No snow URL means default tint, no fetch.
- Terrain mesh keeps the name `lakeTerrain`.
  `mountains: false` turns mountains off.
- Heightmap terrain replaces the noise profile, not just its texture.
  No seed or mountains fields. Image decode is async and awaited before scatter.
  Load or CORS failure throws with the environment and URL. No fallback terrain.
  Square terrain is centered at the origin.
  Image left/right map to -x/+x. Image top/bottom map to -z/+z.
  Luminance maps black to 0 and white to `height`. Alpha is ignored.
  Defaults live in `HEIGHTMAP_TERRAIN_DEFAULTS`: `size: 400`, `height: 60`.
  Mesh resolution is capped for physics and memory; sampling stays bilinear.
- `heightAt` and `normalAt` match the mesh for lake and heightmap terrain.
  Scatter, spawn checks, gameplay use them.
- Terrain without water is valid.
  Water without terrain is valid.
  Generated lake water requires lake terrain.
  Heightmap water uses authored meshes or a Phase 4 level/bounds body.

## Scatter

Placement uses the **Sigma Scattering Algorithm**: deterministic, seeded,
per-kind placement driven by terrain height and normal sampling, with
lake-specific stands and shoreline rules preserved where they define the
Forest look. Visual meshes, proxy colliders, and live obstacles are
separate outputs of the same placement data.

```ts
export interface ScatterKindConfig {
  readonly count?: number;
  readonly minHeight?: number;
  readonly maxHeight?: number;
  readonly maxSlope?: number;
  readonly scale?: number;
  // Default by kind in SCATTER_DEFAULTS.
  readonly collision?: boolean;
}

export interface BoulderConfig extends ScatterKindConfig {
  // Rigid bodies that can wake, roll, and settle. Default false.
  readonly dynamic?: boolean;
  // Cap on simultaneously awake dynamic boulders. Default by kind.
  readonly maxDynamic?: number;
  // Wake and simulate only near players and vehicles. Default by kind.
  readonly activationDistance?: number;
}

export interface ScatterConfig {
  // Default seed reproduces current placement.
  readonly seed?: number;
  readonly trees?: ScatterKindConfig | false;
  readonly rocks?: ScatterKindConfig | false;
  readonly boulders?: BoulderConfig | false;
  readonly grass?: ScatterKindConfig | false;
}
```

### Scatter rules

- Placement reads TerrainManager height and normal.
- Placement is deterministic from config and seed.
  Default seed and counts reproduce current placement.
  Current forest and rocks are the parity target.
- Trees keep the instanced forest renderer and atlas.
- Rocks keep current placement.
  Rocks remain drive obstacles where they are today.
- Each kind accepts count, height, slope, scale, collision.
  Each kind turns off with `false`.
  Defaults: trees and rocks collide, grass does not.
  Visual placement and Forest look stay at parity.
  Collision is the intentional behavior change, disableable per kind.
- Heightmap scatter placement is generic height/normal sampling.
  Lake scatter placement keeps the current stands and shoreline rules.
- Scatter owns its instanced meshes and materials.
  Terrain clear does not dispose scatter.
  Scatter clear does not dispose terrain.
  SceneManager clears scatter before terrain.
- Grass is config-ready only.
  Grass ships when a grass renderer exists.
  No placeholder renderer.
- Dynamic boulders are a separate opt-in kind, default off, so Forest
  parity holds until an environment enables them.
  Generation is seeded: a small set of displaced icosahedron variants
  with shared geometry and rock material, per-boulder nonuniform scale
  and rotation. Same seed and index produce the same boulder on every
  client; geometry is never sent over multiplayer.
  Placement scatters on slopes above the waterline using height and
  normal sampling, honoring count, height, slope, and scale. Boulders
  start asleep, settled into the slope.
  Each dynamic boulder registers a rigid body through PhysicsManager:
  mass from volume, friction, restitution, linear and angular damping,
  sleep thresholds, and continuous collision detection for fast rolls.
  Shape is a scaled sphere by default; convex hull from the generated
  vertices is a config flag because hull cost is excessive compute.
  Terrain and mountain colliders must both be registered or boulders
  fall through slopes. Visual mesh follows the body; scatter visuals
  stay physics-ignored, the body is the only physics presence.
  Wake on impulse, collision, nearby player or vehicle, or slope
  disturbance. Excessive compute stays behind config flags:
  maxDynamic caps awake bodies, activationDistance limits simulation
  to the relevant area, sleeping boulders cost no solver time.
  In water, submerged fraction drives buoyancy, linear and angular
  drag, and downstream flow force. Entry above a velocity threshold
  emits a splash event for particles and ripples. Settled boulders
  remain as obstacles; a kill plane removes or respawns any boulder
  that leaves the world, behind a config flag.
  ScatterManager publishes a live obstacle registry: static rocks plus
  dynamic boulders intersecting the waterline, updated only when a
  boulder moves. LakeBoatDrive reads the registry per update; the
  module-load obstacle list is removed because it goes stale when
  terrain seed rebuilds rocks. Rock or boulder collision off removes
  its registry entries and boat obstacles.
  Multiplayer registration: dynamic boulders use the environment
  physics item model in docs/multiplayer/MULTIPLAYER_SYNCH.md, not CollectiblesManager
  and not a parallel scatter sync path. ScatterManager maintains a
  live descriptor registry for applied dynamic boulders. Each
  descriptor has a deterministic mesh name, `scatter-boulder-<index>`,
  derived from seed order and index, plus the live mesh and mass.
  The wire instance ID is `<environment>::scatter-boulder-<index>`
  and every row uses itemName `__env_physics__`. Geometry, scale,
  and spawn pose are deterministic from the same seed and config on
  every client; only pose rows cross the network.
  Sample, motion seeding, and proximity enumeration consume the
  descriptor registry alongside configured massful `physicsObjects`.
  Clear unregisters descriptors before bodies and meshes dispose.
  Reapplying the same environment rebinds the same IDs. Registry
  changes emit one event; bootstrap consumes it to reseed motion
  types, rebuild proximity items, and reapply accumulated known
  poses for the current loaded environment. No polling or timeout.
  Ownership resolves through ItemAuthorityTracker. An explicit
  proximity claim wins. Unclaimed boulders resolve to the
  environment authority. With no environment authority, the base
  synchronizer may publish unclaimed rows only after the authority
  snapshot has applied; that fallback does not make its body
  DYNAMIC. No client publishes before snapshot application, and
  rows are evicted from ItemSync as soon as publish authority is
  lost so stale poses are not replayed.
  With multiplayer inactive, the local client simulates, still
  subject to caps. With multiplayer active, only the resolved
  owner simulates with a DYNAMIC body. Every non-owner body is
  ANIMATED, including before authority resolves and after an
  environment switch until reseeding completes. The owner publishes
  `pos` and `rot` only. Velocity, angular velocity, sleep state,
  buoyancy state, and wake state stay local to the owner.
  Receivers drop self-authored and self-owned rows, then write pose
  directly to mesh position and rotationQuaternion; Havok pre-step
  copies that pose to the ANIMATED body. No remote interpolation,
  velocity replay, or non-owner simulation. The live obstacle
  registry follows the simulated pose on the owner and the applied
  pose on non-owners.
  Proximity claiming uses the existing claim radius and grace
  config and the local character position. Entering the bubble
  claims before contact; leaving starts grace release. Optimistic
  local ownership is allowed only for explicitly unowned boulders;
  contested claims wait for server resolution. Authority changes
  flip motion type immediately. A client losing ownership reapplies
  the last known remote pose so a resting boulder cannot remain at
  a diverged local pose. `applyMotionTypeForInstance` must dispatch
  environment-physics IDs to `setEnvironmentPhysicsMeshKinematic`;
  the current env-scoped CollectiblesManager branch must not
  swallow them.
  `maxDynamic` and `activationDistance` limit owner work only.
  They never authorize non-owner simulation. If the owner keeps a
  boulder asleep or ANIMATED under those caps, peers keep applying
  its published resting pose. Vehicle proximity does not claim
  under the current observer; adding vehicle claim sources is a
  separate multiplayer change, not scatter-local behavior.
- Pinned: foliage close-up artifact walking through cards, interacting
  with water shading. Both water and alpha-test foliage write depth, so
  mesh-center sort order cannot cause it and no per-fragment sort is
  wanted. Candidates: billboard cameraPosition uniform during
  reflection/refraction passes, near-plane card intersection. Revisit
  with render group separation for water if parity holds.

## Vehicles

Separate by-type section. Boat is the only type now.

```ts
export interface VehicleSpawnConfig {
  readonly type: 'boat';
  readonly name: string;
  // Built-in model id or model URL link.
  readonly model: BoatModelId | string;
  // Contiguous moving roots, descendants included.
  readonly meshes?: readonly string[];
  readonly position: {
    readonly x: number;
    readonly z: number;
    readonly y?: number;
  };
  readonly heading?: number; // Degrees.
  readonly length?: number; // Meters, normalized.
  readonly y?: number; // Waterline offset.
  readonly bow?: BowAxis; // Normalized to +Z.
  readonly skipper?: boolean;
  // Drive and stop are minutes. False disables auto.
  readonly auto?:
    | {
        readonly drive?: number;
        readonly stop?: number;
      }
    | false;
}
```

### Vehicle rules

- Multiple vehicles per environment.
  Names are unique. Duplicate names throw.
- `model` accepts a built-in id or URL link.
  Built-ins: `lakeLaunch`, `lakeKayak`.
  Supported: raw GitHub and jsDelivr GitHub CDN.
  GitHub blob page URLs throw a clear error.
- `meshes` lists contiguous moving roots.
  Descendants of each root are included.
  The listed parts move as one vehicle.
- URL model names resolve inside the loaded model.
- Authored vehicle names resolve in the environment.
  Parts reparent under the vehicle root.
  World transforms are preserved.
- URL and authored vehicles require `meshes`.
  Built-in procedural models ignore `meshes`.

### Vehicle runtime

- Normalization is deterministic.
  Combined bounds of the listed meshes.
  Bow rotated to +Z, scaled to `length`.
  Waterline set by `y`.
  Same config, same hull, every client.
- Hull samples the body under it.
  Height, pitch, roll read `surfaceAt`.
  Outside every body, hull floats at spawn height.
  Spawn height is `y` or `position.y`.
  No other body is sampled.
- Wake and foam stamp at the stern.
  Stamps route to the body under the stern.
- Possession, drive, buoyancy keep current behavior.
  Autonomy and vehicle audio keep current behavior.
  `auto: false` disables autonomy per vehicle.
- Defaults live in `VEHICLE_DEFAULTS` in `assets.ts`.
  Tuning constants stay in `config/vehicles.ts`.

## Character water interaction

- Entering a body emits a splash.
  Splash strength scales with entry speed.
  Exiting emits a smaller splash.
- Moving at the surface stamps wake and foam.
  Stamps use the same wake field as vehicles.
- Wading depth reads character underwater state.
  Splash and wake scale with depth and speed.
  Both stop when the character leaves the body.
- Works in authored and generated bodies.
  Works for shader and `material: 'model'` bodies.
- No swimming controller change is implied.
  Movement physics stay as they are.
  Swimming needs its own explicit phase.

## Multiplayer

- Underwater state is local only.
  Camera and character state never synchronize.
- Terrain and scatter are deterministic.
  Shared config and seed rebuild them per client.
  No geometry is sent.
  No placement lists or heightfields are sent.
- Water bodies come from shared config and models.
  Surface animation is local and time-based.
- Vehicles keep kinematic authority.
  Owner simulates, replicas interpolate pose.
  Possession claim and failover stay owner-based.
  Wake stamps derive from replicated pose.
- Character splash and wake are local effects.
  They derive from replicated character position.
  No new network messages.

## Implementation phases

Phase 0: Plan rewrite.

- [x] 0.1 Swap this plan in as `PLAN.md`.
      Verify the diff before implementation.

Phase 1: Schema, defaults, orchestration.

- [x] 1.1 Add terrain, scatter, underwater types.
      Rewrite water body and vehicle spawn types.
      Remove `WaterEnvironmentKind` from types.
      Remove `rippleFlux` from beginner types.
- [x] 1.2 Add system defaults to `assets.ts`.
      Terrain, scatter, water, underwater, vehicle.
- [x] 1.3 Migrate Forest to explicit sections.
      Terrain, scatter, water, underwater, vehicles.
      Remove `water: 'lake'` everywhere.
- [x] 1.4 SceneManager applies by section presence.
      Fixed clear and apply order.
      Model and splat loading ignore water.
      `WaterManager.apply` replaces `applyLakeEnvironment`.
      Migrated Forest behavior stays identical.
- [x] 1.5 Verify format, lint, typecheck.
      Manual: Forest identical to current lake.
      Manual: authored environment, no system work.

Phase 2: Terrain, sky, lighting, physics extraction.

- [x] 2.1 Extract PhysicsManager.
      Shared physics-ignore marking and queries.
      Environment bodies, joints, and splat collider move out of SceneManager.
      No fallback physics: whole-model colliders are explicit opt-in via
      `physics: { model: true }`, migrated onto the 9 authored environments that
      relied on the fallback. Model colliders skip `physicsIgnore` meshes.
- [x] 2.2 Extract LightingManager.
      Procedural sky moves into existing SkyManager.
      WaterManager and TerrainManager own neither lights nor sky.
      Beginner `lighting` config with named defaults, no magic numbers.
      Effects included: image-based lighting, god-rays, volumetric fog,
      ambient occlusion, bloom, glow, tone mapping, exposure, contrast.
      Authored sky and light fields renamed to beginner names, migrated.
      Integration seams: atmosphere state, sun direction, shadow map,
      volumetric depth, shadow caster registration, runtime parameters.
      Verified: format, lint, typecheck, build pass.
      Manual: Forest parity, Mushroom Village and The Cave authored lights,
      switch back to Forest with no leaked or doubled lights, no console errors.
- [ ] 2.3 Move terrain and mountains to TerrainManager.
      Add seeded noise, legacy default seed.
      Texture slots: ground, rock, sand, snow.
      Optional normal maps and tiling scale.
      Add heightmap terrain: async decode, `size`, `height`, bilinear sampling.
- [ ] 2.4 Add `heightAt` and `normalAt`.
      Water, scatter, and vehicles consume TerrainManager APIs.
      Automatic terrain collider, no duplicate from `physicsObjects`.
- [ ] 2.5 Verify lake terrain-only and heightmap-only environments.
      Verify Forest visual and placement parity with terrain plus water.
      Verify authored environment with no sections does no system work.
      Verify disposal on switch away and back.

Phase 3: ScatterManager extraction and the Sigma Scattering Algorithm.

- [ ] 3.1 Move forest and rocks to ScatterManager.
      Water and terrain stop owning them.
- [ ] 3.2 Add seed and per-kind config for the Sigma Scattering Algorithm.
      Count, height, slope, scale, collision per kind, boulders included.
      Placement defaults reproduce current placement.
      Collision defaults: trees and rocks on, grass off.
      Boulders and URL models default static; dynamic is opt-in.
- [ ] 3.3 Add compound proxy colliders through PhysicsManager.
      Chunked static compounds: tree trunk capsules and rock ellipsoids
      from shared unit shapes. Visual meshes stay physics-ignored.
      Tiny rocks ignore physics. Rock collision off removes boat obstacles.
      Tree/rock collision off removes their proxies on reapply.
      Character capsules and dynamic items collide with proxies.
      Live obstacle registry replaces module-load boat obstacles.
      Generic placement works on heightmap terrain.
- [ ] 3.4 Verify deterministic placement on reload.
      Verify seed change changes placement.
      Verify collision on/off per kind.
      Verify disposal order: scatter before terrain.
- [ ] 3.5 Scatter objects: boulders and URL models.
      Shared config: mode static/dynamic, colliderType, density,
      friction, penetration range, vertical or terrain-normal alignment.
      Static objects register immovable bodies; dynamic objects register
      through PhysicsManager with volume-based mass from density.
      Character capsules and other physics objects interact with both.
      Seeded boulder generation and slope scattering, asleep at spawn.
      Wake, roll down mountain slopes, settle, and sleep.
      Water entry: buoyancy, drag, flow, splash event.
      Live boat and vehicle obstacles from current transforms.
      maxDynamic and activationDistance caps verified in Mansion-scale
      scenes.
      Environment-physics descriptor registry wired into sample,
      motion seeding, proximity claims, and authority flips.
      Verify explicit claim, environment-authority ownership,
      base-synchronizer fallback, grace release, authority-loss
      pose reapply, and environment-switch reseed.
      Verify non-owners stay ANIMATED and only pos/rot rows publish.

- [ ] 3.6 Scatter collectibles.
      Same ItemConfig and ItemInstance params as authored items, minus
      instances, position, and rotation: the engine owns placement and
      orientation. Count, height, slope, alignment, penetration, and
      floatHeight (bottom above ground, default 0) are scatter params.
      Deterministic per seed and item name; identical instance ids and
      poses on every client. Spawning reuses the authored-item path.
      Verify Forest crystals hover, spin, collect, and credit.

Phase 4: Water bodies.

- [ ] 4.1 Add body registry and config parsing.
      Authored mesh resolution, descendants included.
      Material store and restore, `material: 'model'`.
      Physics exclusion for every water mesh.
- [ ] 4.2 Add shader set registry by water type.
      Lake surface and fall variants.
      Normal-direction displacement for flat falls.
- [ ] 4.3 Per-body level, bounds, containment.
      Calm and waves sampling per body.
      Shared refraction, per-body reflection.
- [ ] 4.4 Wake, foam, splash routing per body.
      Remove legacy single-lake sampling methods.
      Vehicles and underwater use body APIs.
- [ ] 4.5 Verify authored pond and waterfall.
      Verify model-material body.
      Verify two bodies at different levels.
      Verify generated Forest lake parity.

Phase 5: UnderwaterManager.

- [ ] 5.1 Camera and character head tracking.
      Independent calm or waves mode per tracker.
      Hysteresis, depth, body, factor, events.
- [ ] 5.2 Effects: fog, background, tint, blur.
      Audio muffling, bubbles, light changes.
      Each disableable, all restored on clear.
- [ ] 5.3 Feed shader underwater uniforms.
      Camera state drives shader uniforms.
      Vehicle lake audio reads the same state.
- [ ] 5.4 Verify surface flicker resistance.
      Verify camera-only and character-only modes.
      Verify switch away while under water.
      Scene, lights, and audio restore exactly.

Phase 6: Character water interaction.

- [ ] 6.1 Splash on enter and exit.
      Strength scales with speed and depth.
- [ ] 6.2 Wake and foam while moving at surface.
      Stamps route to the containing body.
- [ ] 6.3 Verify in authored pond and Forest lake.
      Verify shader and model-material bodies.

Phase 7: Vehicles completion.

- [ ] 7.1 Flatten spawn field names.
      Heading, length, y, bow, skipper, auto.
      Defaults from `VEHICLE_DEFAULTS`.
- [ ] 7.2 URL model loading.
      Contiguous `meshes` roots, descendants included.
      Deterministic normalization to length and bow.
- [ ] 7.3 Authored environment vehicle parts.
      Reparent under vehicle root, transforms preserved.
- [ ] 7.4 Hull, wake, foam through body APIs.
      Multiple boats in separate bodies.
- [ ] 7.5 Verify built-in launch and kayak parity.
      Verify one URL boat and one authored boat.
      Drive, wake, sound, possess, exit for each.

Phase 8: Autonomy and audio completion.

- [ ] 8.1 Autonomous schedule state machine.
      Drive and stop minutes per vehicle.
      Hold departure when player is near.
      Pause and resume around possession.
- [ ] 8.2 Register remaining lake and vehicle sounds.
      Ambience, motor, paddle, wake, bump.
      Enter and exit sounds included.
- [ ] 8.3 Verify no duplicate loops after switching.
      Shortened durations via temporary override.
      Minute-based defaults stay unchanged.

Phase 9: Multiplayer and final verification.

- [ ] 9.1 Vehicle sync and replica interpolation.
      Possession claim, denial, release, failover.
      Exclusion from dynamic promotion paths.
- [ ] 9.2 Two-client verification.
      Terrain and scatter match across clients.
      Autonomy, possession, denial, late join.
      Disconnect failover included.
      Underwater state stays local.
- [ ] 9.3 Production build and Playground export.
      Full diff review.
- [ ] 9.4 Commit and push the working branch.

### Carried over, already done

- [x] Lake shader, surface mesh, surface atlas.
- [x] Wake field ported.
- [x] Lake terrain, mountains, forest modules.
- [x] Procedural launch and kayak models.
- [x] Possession basics, vehicle state reporting.
- [x] Lake audio basics.
      Underwater lowpass for vehicle sounds included.
- [x] Character `directLight`, `0.3` default.
      Applied whenever a character loads.
- [x] Water and vehicle tuning config files.
      Exact source values recorded.

## Gravity (deferred)

- Top-level `gravityType` config, default `planar`.
- `spheroid` may come later for planet-scale environments.
- Recorded only. Do not address soon.

## Performance monitoring and adaptive compute

Goal: hold a target frame rate on each device without hand tuning
every environment, by adjusting named compute strategies only.
Gameplay, physics, and network state never change for performance.

### Compute flag pattern

- Excessive compute burden ships behind a named config flag in the
  owning system. Default off. Opt in per environment.
- Flag names stay short and clear to beginners, for example
  `lensEffect` in the underwater config.
- Each flag documents its cost class: CPU, GPU, memory, or bandwidth.
  Steady per frame, or spike per event.
- Off means no work: no observers, render targets, post-processes,
  or shader computation beyond one coherent uniform check.
  No hidden fallback strategy runs instead.
- Each system registers its strategies with the monitor: flag name,
  cost class, degrade steps, restore steps, visual loss rank.
  The owning system applies changes. The monitor never reaches
  inside a system.

### Per device

- First run capability probe: renderer type, GPU name where exposed,
  max texture size, pixel ratio, core count, device memory and
  battery or thermal signals where the browser exposes them.
  iPad Safari is a named target profile.
- Probe result persists as a versioned device profile in local
  storage. User can view and reset it.
- Profile selects the starting tier only: `low`, `balanced`,
  `high`, or `ultra`. Explicit config always wins over the profile.

### Per session

- Session budget: target frame rate, power saver on or off,
  and user locks on individual flags.
- Environment declares desired flags. The session may cap expensive
  flags for this run. A user lock wins over auto adjustment.
- Session summary stays local and opt in. No telemetry upload
  by default.

### Per moment

- Frame time tracked as exponential average plus a percentile
  window. CPU update, render, and GPU timer queries where available.
- Degrade only after sustained over-budget frames. Restore only
  after a longer under-budget window. Cooldown between steps.
  One strategy step at a time, cheapest visual loss first.
  No oscillation at the boundary.
- Scene load and surface crossing spikes get grace windows.
- Candidate strategies, in visual loss order: lens droplets and
  drips, volumetric fog step count, bubble count, scatter density
  and LOD distance, shadow map size and update rate, reflection
  resolution and update rate, water detail, pixel ratio last.

### Config shape (draft, confirm before building)

- `performance: { mode: 'auto', targetFps: 60, tier: 'balanced',
overlay: false, lock: ['lensEffect'] }`
- `mode: 'fixed'` disables auto adjustment entirely.
- `overlay: true` shows frame time, tier, and active strategies.
  Overlay itself is behind the flag and costs nothing when off.

### Verification

- Forced slow frames degrade one step at a time, in rank order.
- Locked flag never degrades. Fixed mode never adjusts.
- Restore waits out the hysteresis window. No oscillation.
- Every flag off measures zero added cost.
- Device profile reset returns to probe defaults.
- Overlay numbers match the monitor decisions.

## JSON config and generator package

Authored config moves to JSON files under `src/client/config/json/`, one file
per system plus a `manifest.json` carrying `schemaVersion` and the file set.
Each environment manager owns one config section and its schema; the
`EnvironmentManager` interface enforces initialize, apply, clear, dispose,
and SceneManager clears and disposes in reverse registry order.

- JSON holds plain data only: tuples instead of `Vector3`, numbers instead
  of expressions, no functions. A loader validates against the schema and
  converts to runtime types, preserving the existing `ASSETS` and `CONFIG`
  surfaces so managers do not change when a section migrates.
- Validation errors name the file, section, and key. Unknown keys fail.
  Defaults merge in the loader, never by mutating imported JSON.
- Extensions and other apps generate whole config sets into the json folder.
  Game jam and beginner flow: generate or edit JSON, never edit manager code.
- Publish `bgs-config-generator` as an npm package exporting the schema,
  TypeScript types, section builders, validator, presets, and a CLI that
  writes a complete config set. The starter consumes the same schema the
  package publishes, so generated sets cannot drift from the runtime.
- Migration is section by section behind the loader, starting with defaults
  blocks, then environments. Each migrated section keeps a parity check
  against the previous TypeScript values before the old source is deleted.

### Playground generation rewrite

The playground export currently walks a hand-maintained folder list and
bundles only `.ts` files into the Playground V2 file map. JSON config breaks
that in three places: `.json` files are not collected, the checker resolves
only TS imports, and the loader must not use dynamic imports or
`import.meta.glob`, both already rejected for the playground.

- Spike first: a minimal Playground V2 snippet importing a `.json` file from
  the file map. If Monaco TS resolves it, config JSON ships verbatim at
  `config/json/*.json` paths. If not, the generator embeds the config set as
  one generated TS data module and rewrites only the loader import specifier
  inside the file map. The spike picks one path; runtime code gets no
  fallback branch.
- Generator derives the file set from the transitive import graph of the
  entry file instead of the hand-maintained folder list, includes `.json`
  config, sorts deterministically, and logs file count plus config
  `schemaVersion` for both engines from the same graph.
- Checker resolves `.json` imports, parses every bundled config file,
  validates it with the `bgs-config-generator` validator, and proves bundled
  config deep-equals the source files under `src/client/config/json/`.
  Unknown keys, schema drift, or a config import bypassing the loader fail
  the export.
- Schema and validator stay build-time only. The runtime loader is
  dependency-free, so the playground import map gains no new bare specifier
  to pin.
- `docs/development/PLAYGROUND.md` documents the config flow for jam participants: edit or
  generate JSON, run export, paste snippet. No manager code in the loop.

## Verification matrix

- No sections: loads exactly as before.
  No render targets, observers, or tracking.
- Authored pond: shader on named meshes only.
  Descendants included, materials restored after switch.
- Waterfall plane: fall shader variant.
  Flow animation, no world-Y displacement artifacts.
- Model-material body: authored material kept.
  Underwater and splash still work.
- Two bodies, different levels: correct selection.
  Reflection clip per body, wake stays in body.
- Terrain only: valley, mountains, lighting, sky.
  Collider present, no water resources.
- Terrain, scatter, water: Forest parity.
  Look, boat spawn, drive corridor preserved.
- Scatter seed: change alters placement.
  Same seed reload gives identical placement.
- Texture override: one slot changes alone.
  URL, normal, and scale included.
- Underwater modes: camera and character independent.
  Calm and waves in both directions.
  Depth, body, and events correct per tracker.
- Surface bobbing: no enter or exit flicker.
  Factor moves smoothly both ways.
- Effect toggles: each off alone, all off.
  Defaults on with `underwater: {}`.
- Character splash and wake: authored body.
  Character splash and wake: generated body.
- Vehicles: built-in, URL, and authored boats.
  Drive, wake, sound, possess, exit identical.
- Switch away and back: every combination.
  No leaked meshes, targets, or observers.
  No leaked post-processes or audio filters.
  Fog and lights unchanged after clear.
- Format, lint, typecheck, build, Playground export.
  Pre-existing baseline failures named separately.

## Acceptance criteria

- `water: 'lake'` exists nowhere.
  Not in config, types, or scene loading.
- Forest is explicit in every section.
  Terrain, scatter, water, underwater, vehicles.
  Look and play match the current lake.
- Beginner adds water by listing mesh names.
  `material: 'model'` keeps authored material.
  Waterfall is a named vertical plane.
- Beginner changes terrain seed from config.
  Any texture slot URL, normal, scale changes.
  Defaults or one entry, either works.
- `underwater: {}` turns effects on.
  Each effect turns off individually.
- Underwater state reads from UnderwaterManager.
  State, depth, body, events, no water internals.
- Boats spawn three ways, several per environment.
  Built-in id, URL link, authored mesh list.
  Separate bodies included.
- No sections means no runtime cost.
  Behavior exactly as before.
- Multiplayer sends no terrain geometry.
  Multiplayer sends no underwater state.

## Working rules

- Work only in GitHub Codespaces, on the branch named in Status.
- One paste-ready command block at a time.
  Wait for output before advancing.
  A whole document is not one block.
- Verify with the narrowest proving check.
  Format, lint, typecheck at phase boundaries.
- Preserve full files. No truncation.
  No unrelated edits.
  No functional changes during layout polish.
- Ask before config shape alternatives.
  Ask before runtime behavior alternatives.
- Done means code in place and checks run.
  Output pasted and read.
  Checklist updated in this file.
- Commit after every file change.
  One file, one commit, before touching the next file.
  Message names what changed and why.
  Closely packed commits let HEAD move back step by step
  to isolate the exact diff that introduced a regression.
  Never batch files into one commit.
  Never leave a change uncommitted while starting the next.
