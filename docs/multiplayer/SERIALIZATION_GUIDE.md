# Multiplayer serialization and deserialization

This document is the complete reference for serialization, deserialization, and mesh-transform application in the multiplayer client.

> [!IMPORTANT]
> **Item paths are pose-only.** Every `ItemInstanceState` row on the wire carries exactly two transform fields, `pos` (3 floats, world-space position) and `rot` (4 floats, unit quaternion `[x,y,z,w]`), per Invariants P and E in [`MULTIPLAYER_SYNCH.md §5.2`](MULTIPLAYER_SYNCH.md#52-item-state). Owners sample via `sampleMeshPose(mesh)`; non-owners apply via `applyPoseToMesh(mesh, pose)`. There is no `matrix`, spelled-out `position`, Euler `rotation`, `velocity`, or `scale` field on item paths. Quaternion pose data is used by both character and item sync. Euler triples are authoring/local-control only and do not cross the wire.

## Contents

- [Overview](#overview)
- [Serialization formats](#serialization-formats)
- [Client-side pipeline](#client-side-pipeline)
- [Server-side validation](#server-side-validation)
- [Mesh application methods](#mesh-application-methods)
- [Common issues and solutions](#common-issues--solutions)
- [Checklist](#checklist)

---

## Overview

The multiplayer serialization system handles conversion between Babylon.js native types and network-friendly JSON primitives. The architecture ensures:

- **Type Safety:** Full TypeScript type coverage
- **Validation:** Multi-layer client + server validation
- **Efficiency:** Minimal bandwidth (arrays instead of objects)
- **Robustness:** Receipt guards reject non-finite vectors, clamp coordinates, and normalize quaternions
- **Direct apply:** Latest received pose is written to the mesh; current apply paths do not LERP/SLERP interpolate

### Key Files Involved

| File | Purpose |
|------|---------|
| `src/client/utils/multiplayer_serialization.ts` | Serialization utilities & validation |
| `src/client/types/multiplayer.ts` | TypeScript interfaces & types |
| `src/client/managers/multiplayer_bootstrap.ts` | Character/item sampling and SSE routing |
| `src/client/managers/remote_peer_proxy.ts` | Remote character loading and mesh application |
| `src/client/sync/item_sync.ts` | Item state tracking & mesh application |
| `src/client/sync/configured_items_sync.ts` | Configured collectible/item sampling and apply routing |
| `src/client/sync/environment_physics_sync.ts` | Environment physics-object sampling and apply routing |
| `src/server/multiplayer/utils.go` | Server-side validation |

---

## Serialization Formats

### Vector3: [x, y, z]

**Native Type:** `BABYLON.Vector3`  
**Serializable:** `Vector3Serializable = [number, number, number]`  
**Network Size:** 3 numbers (JSON text length varies with number formatting)

```typescript
const pos = new BABYLON.Vector3(1.5, 2.3, -4.2);
const serialized = [pos.x, pos.y, pos.z];  // [1.5, 2.3, -4.2]

// Deserialization
const deserialized = new BABYLON.Vector3(serialized[0], serialized[1], serialized[2]);
// BABYLON.Vector3 { x: 1.5, y: 2.3, z: -4.2 }

// Receipt guards reject non-finite vectors and clamp components to ±5e6;
// the server separately rejects vectors farther than 10000 units from origin.
```

### Quaternion: [x, y, z, w]

**Native Type:** `BABYLON.Quaternion`  
**Serializable:** `QuaternionSerializable = [number, number, number, number]`  
**Network Size:** 4 numbers (JSON text length varies with number formatting)  
**Convention:** [x, y, z, w] (not w, x, y, z)

```typescript
const quat = new BABYLON.Quaternion(0.1, 0.2, 0.3, 0.95);
const serialized = [quat.x, quat.y, quat.z, quat.w];  // [0.1, 0.2, 0.3, 0.95]

// Deserialization
const deserialized = deserializeQuaternion(serialized);
// BABYLON.Quaternion { x: 0.1, y: 0.2, z: 0.3, w: 0.95 }

// Normalization (if needed)
const normalized = normalizeQuaternion([0.1, 0.2, 0.3, 0.95]);
```

### Euler Angles: [x, y, z] (radians)

**Native Type:** `BABYLON.Vector3` (used as rotation)  
**Serializable:** `Vector3Serializable = [number, number, number]`  
**Status:** Authoring/local-control representation only; multiplayer payloads use quaternions.

```typescript
// Local-only authoring/control representation
const rotation = mesh.rotation;  // BABYLON.Vector3 with Euler angles
const localEuler = [rotation.x, rotation.y, rotation.z];  // [0.1, 1.5, -0.2]

// Character/item wire paths send quaternion [x, y, z, w], not Euler triples.
```

### Color3: [r, g, b]

**Native Type:** `BABYLON.Color3`  
**Serializable:** `ColorSerializable = [number, number, number]`  
**Range:** [0, 1] per component  
**Network Size:** 3 numbers (JSON text length varies with number formatting)

```typescript
const color = new BABYLON.Color3(1.0, 0.5, 0.2);
const serialized = [color.r, color.g, color.b];  // [1.0, 0.5, 0.2]

// Server guards require each component to be finite and in [0, 1].
```

### Color4: [r, g, b, a]

**Native Type:** `BABYLON.Color4`  
**Serializable:** `ColorSerializable = [number, number, number, number]`  
**Range:** [0, 1] per component  
**Network Size:** 4 numbers (JSON text length varies with number formatting)

```typescript
const color = new BABYLON.Color4(1.0, 0.5, 0.2, 0.8);
const serialized = [color.r, color.g, color.b, color.a];  // [1.0, 0.5, 0.2, 0.8]

const deserialized = new BABYLON.Color4(serialized[0], serialized[1], serialized[2], serialized[3]);
```

---

## Client-Side Pipeline

### Phase 1: State Sampling

**Module:** `src/client/managers/multiplayer_bootstrap.ts`

```typescript
function sampleLocalState(clientId, ctrl, environmentName): CharacterState | null {
  const mesh = ctrl.getPlayerMesh();
  if (!mesh || mesh.isDisposed()) return null;

  return {
    clientId,
    environmentName,
    characterModelId: ctrl.getCharacterModelId(),
    position: [mesh.position.x, mesh.position.y, mesh.position.z],
    rotation: yawRadiansToWireQuaternion(ctrl.getFacingYawRadians()),
    velocity: [ctrl.getVelocity().x, ctrl.getVelocity().y, ctrl.getVelocity().z],
    animationState: deriveWireAnimToken(ctrl),
    animationFrame: ctrl.animationController.getNormalizedPlaybackPhase(),
    isJumping: ctrl.animationController.getCurrentRole() === 'jump',
    isBoosting: ctrl.isBoosting() || ctrl.getBoostStatus() !== 'Ready',
    boostType: deriveBoostType(ctrl),
    boostTimeRemaining: ctrl.getBoostTimeRemainingMs(),
    timestamp: Date.now()
  };
}
```

### Phase 2: Network Transfer

**Message Format:** StateUpdate (bulk updates from synchronizer)

```json
{
  "updates": [
    {
      "clientId": "client-1234567890-abc123",
      "environmentName": "Forest",
      "characterModelId": "example-character",
      "position": [10.5, 5.2, -15.3],
      "rotation": [0, 0.707, 0, 0.707],
      "velocity": [2.1, 0.0, -1.5],
      "animationState": "walk",
      "animationFrame": 0.45,
      "isJumping": false,
      "isBoosting": false,
      "boostTimeRemaining": 0,
      "timestamp": 1713607420000
    }
  ],
  "timestamp": 1713607420000
}
```

**Bandwidth:** ~300 bytes per character update  
**Frequency:** `SYNC_INTERVAL_MS = 80` in `multiplayer_bootstrap.ts` (12.5 updates/second)  
**Expected BW:** ~3.8 KB/s per character at that size

**Item snapshots:** `ItemSync` throttle is 120 ms (at most ~8.3 publishes/second). `boostType` is optional and omitted from JSON when inactive because `deriveBoostType` returns `undefined`.

### Phase 3: Reception & Application

**Module:** `src/client/managers/multiplayer_manager.ts`

```typescript
// Subscribe to signals
this.datastarClient.onSignal<CharacterStateUpdate>(
  'character-state-update',
  (data) => {
    // Broadcast to listeners
    this.emit('character-state-update', data);
  }
);

// Listeners apply to meshes
multiplayerManager.on('character-state-update', (update: CharacterStateUpdate) => {
  for (const charState of update.updates) {
    applyRemotePeerState(scene, charState, sceneManager.getCurrentEnvironment());
  }
});
```

### Phase 4: Mesh Application

**Module:** `src/client/managers/remote_peer_proxy.ts`

```typescript
function applyRemotePeerState(scene, state, currentEnvironmentName): void {
  if (state.environmentName !== currentEnvironmentName) {
    return;
  }
  // Ensures the remote avatar exists, then writes position plus quaternion rotation.
}
```

---

## Server-Side Validation

**Module:** `src/server/multiplayer/utils.go`

### Vector3 Validation

```go
// Checks: finite numbers, within 10000 unit bounds
func validateVector3(x, y, z float64) bool {
  const maxDistance = 10000.0
  distSq := x*x + y*y + z*z
  return !math.IsNaN(x) && !math.IsNaN(y) && !math.IsNaN(z) &&
    !math.IsInf(x, 0) && !math.IsInf(y, 0) && !math.IsInf(z, 0) &&
    distSq <= maxDistance*maxDistance
}
```

### Euler Angles Validation

```go
// Checks: finite numbers, within [-2π, 2π] range
func validateEulerAngles(x, y, z float64) bool {
  const maxAngle = 2 * math.Pi
  return !math.IsNaN(x) && !math.IsNaN(y) && !math.IsNaN(z) &&
    !math.IsInf(x, 0) && !math.IsInf(y, 0) && !math.IsInf(z, 0) &&
    math.Abs(x) <= maxAngle && math.Abs(y) <= maxAngle && math.Abs(z) <= maxAngle
}
```

### Quaternion Validation

```go
// Checks: finite numbers, normalized to length ≈ 1.0 (tolerance ±0.01)
func validateQuaternion(x, y, z, w float64) bool {
  if math.IsNaN(x) || math.IsNaN(y) || math.IsNaN(z) || math.IsNaN(w) {
    return false
  }
  if math.IsInf(x, 0) || math.IsInf(y, 0) || math.IsInf(z, 0) || math.IsInf(w, 0) {
    return false
  }

  lengthSq := x*x + y*y + z*z + w*w
  const tolerance = 0.01
  return math.Abs(lengthSq-1.0) < tolerance
}
```

### Color Validation

```go
// Checks: 3-4 components, all in [0, 1], finite
func validateColor(components []float64) bool {
  if len(components) < 3 || len(components) > 4 {
    return false
  }
  for _, c := range components {
    if math.IsNaN(c) || math.IsInf(c, 0) || c < 0 || c > 1 {
      return false
    }
  }
  return true
}
```

### Timestamp Validation

```go
// Checks: timestamp age is in [0, 30000) ms; future timestamps are rejected
func validateTimestamp(timestamp int64) bool {
  now := time.Now().UnixMilli()
  diff := now - timestamp
  return diff >= 0 && diff < 30000
}
```

---

## Mesh Application Methods

### Character Mesh Application

**File:** `src/client/managers/remote_peer_proxy.ts`

```typescript
/**
 * Complete character state application
 * 
 * What gets applied:
 * - Position (direct)
 * - Rotation (quaternion)
 * - Remote avatar visibility scoped by environment
 * - Animation state token (selects the remote locomotion clip)
 * 
 * What doesn't get applied directly:
 * - Velocity (carried on the wire, not written to the mesh)
 * - Animation frame (sampled and coerced, not used to seek the clip)
 */
function applyRemotePeerState(
  scene: BABYLON.Scene,
  state: CharacterState,
  currentEnvironmentName: string
): void {
  // Ensures the peer mesh exists, then applies `position` plus quaternion `rotation`.
}
```

**Expected Result:**

```text
Before: remoteMesh.position = [0, 0, 0], remoteMesh.rotationQuaternion = identity
After:  remoteMesh.position = [10.5, 5.2, -15.3], remoteMesh.rotationQuaternion = state.rotation
```

### Item Mesh Application

**File:** `src/client/sync/item_sync.ts`

```typescript
/**
 * Complete item state application (Invariants P and E).
 *
 * Transform application is pose-only: the row carries two fields, `pos`
 * (3-float world-space position) and `rot` (4-float unit quaternion
 * `[x,y,z,w]`). We write them directly onto `mesh.position` and
 * `mesh.rotationQuaternion`; Havok's pre-step (`disablePreStep = false`,
 * the Babylon default) copies mesh → body on the next tick for kinematic
 * replicas. We NEVER write to `mesh.rotation` (Euler), never replicate
 * velocity, and never replicate `mesh.scaling` — the receiver's local
 * scale (including the negative-axis flips applied in
 * `createCollectibleInstance` for GLB re-orientation) is the single
 * source of truth for scale.
 *
 * Rows for locally owned DYNAMIC bodies are ignored and logged.
 *
 * Collection status:
 * - isCollected: true  → mesh.isVisible = false, mesh.setEnabled(false)
 * - isCollected: false → mesh.isVisible = true, mesh.setEnabled(true)
 */
public static applyRemoteItemState(
  itemMesh: BABYLON.AbstractMesh,
  state: ItemInstanceState,
  body?: BABYLON.PhysicsAggregate | null
): void {
  if (!itemMesh) return;

  if (!state.isCollected) {
    // Pose-only apply — write directly onto the mesh.
    //   - Position: mesh.position.set(pos[0], pos[1], pos[2])
    //   - Rotation: mesh.rotationQuaternion.set(rot[0..3])
    //   - Scale:    untouched (local config value on every client).
    applyPoseToMesh(itemMesh, { pos: state.pos, rot: state.rot });
  }

  try {
    if (state.isCollected) {
      itemMesh.isVisible = false;
      itemMesh.setEnabled(false);
    } else {
      itemMesh.isVisible = true;
      itemMesh.setEnabled(true);
    }
  } catch (e) {
    console.warn('[ItemSync] Failed to apply collection status:', e);
  }
}
```

### Light / Effect / Sky Channels

The Go server and `MultiplayerManager` still expose effects, lights, and sky SSE channels.
The current client does not publish or apply those channels. Treat them as extension points:
add a focused sampler/apply module and wire it through `multiplayer_bootstrap.ts` before
documenting them as active runtime behavior.

---

## Common Issues & Solutions

### Issue 1: NaN/Infinity Values in Transforms

**Symptom:** Mesh disappears or renders at world origin

**Cause:** 
```javascript
// Bad: Physics calculations produce NaN
velocity.y += Infinity;
position.x = 0 / 0;  // NaN

// Network sent these invalid values
```

**Solution:**
```typescript
// Receipt guards in src/client/sync/multiplayer_wire_guards.ts reject
// vectors with non-finite components and clamp each finite component
// to ±5e6 (MAX_ABS_WORLD_COORD). Item pose sampling maps a non-finite
// component to 0 in clampPoseComponent before the same clamp.

// Server-side validation
if (!validateVector3(x, y, z)) {
  http.Error(w, "Invalid position", http.StatusBadRequest);
  return;
}
```

### Issue 2: Gimbal Lock in Euler Angles

**Symptom:** Character rotation jerks or spins unexpectedly

**Cause:**
```javascript
// Euler angles can flip 180° discontinuously
rotation = [Math.PI/2, angle, 0];  // Lock! X=90° causes gimbal lock
```

**Solution:**
```typescript
// Illustrative only: current apply paths write the latest pose directly
// and do not interpolate. Quaternion SLERP avoids Euler discontinuities
// if interpolation is added later.
const from = yawRadiansToWireQuaternion(0.1);
const to = yawRadiansToWireQuaternion(0.15);
const interpolated = BABYLON.Quaternion.Slerp(
  deserializeQuaternion(from),
  deserializeQuaternion(to),
  0.5
);

```

### Issue 3: Out-of-Bounds Positions

**Symptom:** Object thrown to world edge (10000+ units)

**Cause:**
```javascript
// Physics calculation error sends mesh far away
position.x = 999999.123;

// Network sent without validation
```

**Solution:**
```typescript
// Client receipt guards clamp each component to ±5e6
// (MAX_ABS_WORLD_COORD in multiplayer_wire_guards.ts). That clamp is
// far looser than the server bound below, so it does not guarantee
// server acceptance.

// Server-side rejection
if !validateVector3(state.Position.X, state.Position.Y, state.Position.Z) {
  return fmt.Errorf("position out of bounds")
}
```

### Issue 4: Denormalized Quaternions

**Symptom:** Rotations accumulate error over time

**Cause:**
```javascript
// Multiple interpolations without renormalization
let q = [0.1, 0.2, 0.3, 0.9];  // length ≈ 0.999
q = slerp(q, other, 0.5);      // length ≈ 0.998
q = slerp(q, other2, 0.5);     // length ≈ 0.997
// Eventually length drifts significantly
```

**Solution:**
```typescript
// deserializeQuaternion itself does not normalize. Receipt guards
// normalize first with normalizeQuaternion(q), then deserialize.
const quat = deserializeQuaternion(normalizeQuaternion(q));

// If a stored quaternion is kept across frames, renormalize when drift is detected:
const lengthSq = storedQuat[0] ** 2 + storedQuat[1] ** 2 + storedQuat[2] ** 2 + storedQuat[3] ** 2;
if (Math.abs(lengthSq - 1) >= 0.01) {
  storedQuat = normalizeQuaternion(storedQuat);
}
```

### Issue 5: Animation Frame Mismatch

**Symptom:** Remote characters animation out of sync

**Cause:**
```javascript
// Client sends animationFrame: 0.45
// Remote clip is selected from animationState, but phase is not seeked
```

**Solution:**
```typescript
// remote_peer_proxy.ts applies position, quaternion rotation, environment
// visibility, and the animationState token (clip selection).
// animationFrame is sampled by the sender and clamped to [0, 1] by the
// receipt guard, but no current code uses it to seek the remote clip,
// so clip phase can differ between clients.
```

---

## Checklist

### Serialization completeness

- [x] Vector3 serialization: `[x, y, z]`
- [x] Quaternion serialization: `[x, y, z, w]`
- [x] Color3 serialization: `[r, g, b]`
- [x] Color4 serialization: `[r, g, b, a]`
- [x] CharacterState includes all fields
- [x] ItemInstanceState includes all fields
- [x] LightState includes all fields (dormant channel)
- [x] ParticleEffectState includes all fields (dormant channel)
- [x] SkyEffectState includes all fields (dormant channel)

### Deserialization safety

- [x] Vector3 receipt guard: non-finite rejected, components clamped to ±5e6; server distance bound 10000
- [x] Quaternion normalization in receipt guards before deserialization
- [x] Color deserialization with component validation
- [x] Timestamp validation on server: age in [0, 30000) ms, future rejected
- [x] Animation state validation
- [x] Boost type validation

### Mesh application

- [x] Character position application
- [x] Character rotation application (quaternion support)
- [x] Item position application
- [x] Item rotation application
- [x] Item collection status application
- [ ] Light intensity application (dormant channel, not wired)
- [ ] Light color application (dormant channel, not wired)
- [ ] Light position/direction application (dormant channel, not wired)
- [ ] Light type-specific properties applied (dormant channel, not wired)

### Error handling

- [x] Try-catch around item collection visibility changes
- [x] Item pose components clamped during sampling; character state is not bounds-clamped before send
- [x] Server-side validation with error responses
- [x] Logging for failed applications
- [x] Invalid vectors rejected by receipt guards; item pose sampling maps non-finite components to 0

### Validation layers

**Client-Side (Sampling and Receipt):**
- [x] Item pose sampling clamps components to ±5e6 and maps non-finite components to 0
- [x] Receipt guards reject non-finite vectors, clamp coordinates to ±5e6, and clamp `animationFrame` to [0, 1]
- [x] Dormant color channels have no client sampler wired
- [x] Quaternion normalization in receipt guards through `normalizeQuaternion()`

**Server-Side (Post-Network):**
- [x] `validateVector3()` - Finite + bounds
- [x] `validateEulerAngles()` - Range + finite
- [x] `validateQuaternion()` - Normalization + finite
- [x] `validateColor()` - Component + range
- [x] `validateTimestamp()` - Recency check
- [x] `validateAnimationState()` - Enum check
- [x] `validateLightType()` - Enum check
- [x] `validateBoostType()` - Enum check

### Performance optimization

- [x] Throttled publishing (character 80 ms, item snapshots 120 ms)
- [ ] Significant change detection: not implemented; character state is sampled each 80 ms window and the item snapshot is resent each 120 ms window
- [x] Bulk update messages (not per-entity)
- [x] Array serialization (minimal JSON overhead)
- [x] Direct mesh assignment (no intermediate objects)

### Type safety

- [x] `Vector3Serializable` type defined
- [x] `QuaternionSerializable` type defined
- [x] `ColorSerializable` type defined
- [x] All state interfaces readonly
- [x] TypeScript strict mode compatible
- [x] No `any` types in serialization code

---

## Integration

Multiplayer integration is wired in [`src/client/managers/multiplayer_bootstrap.ts`](../../src/client/managers/multiplayer_bootstrap.ts), which subscribes to SSE signals and routes remote state into active sync/apply helpers. Extending multiplayer state typically means adding a focused `src/client/sync/` module with its own `sampleState` / `applyRemoteState` pair, or extending an existing module and adding a listener inside the bootstrap. See [`docs/multiplayer/MULTIPLAYER.md`](MULTIPLAYER.md#how-the-client-is-wired) for the end-to-end picture.

## References

- [Babylon.js `Quaternion` API](https://doc.babylonjs.com/typedoc/classes/BABYLON.Quaternion)
- [Euler angles](https://en.wikipedia.org/wiki/Euler_angles)
- [Gimbal lock](https://en.wikipedia.org/wiki/Gimbal_lock)
- [SLERP](https://en.wikipedia.org/wiki/Slerp)
- [Snapshot compression (Gaffer on Games)](https://gafferongames.com/post/snapshot_compression/)

## Troubleshooting

For issues with serialization or deserialization:

1. Check server logs for validation failures ([`src/server/multiplayer/utils.go`](../../src/server/multiplayer/utils.go)).
2. Check the browser console for application failures: the `[ItemSync]`, `[RemotePeerProxy]`, and multiplayer manager prefixes are the relevant ones.
3. Confirm timestamps are not in the future and are less than 30 seconds old; the server rejects both future and older payloads.
4. Confirm wire rotations are quaternions `[x, y, z, w]`. Euler radians appear only in authoring/local control.
5. Confirm item payloads carry exactly two transform fields, `pos` and `rot`, with no `matrix`, `rotation` (Euler), `velocity`, or `scale` on the item wire (Invariant P).
