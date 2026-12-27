# Serialization quick reference

> [!TIP]
> For the full reference (pipeline diagrams, server-side validation rules, rationale), see [`docs/multiplayer/SERIALIZATION_GUIDE.md`](SERIALIZATION_GUIDE.md). This page is a cheat-sheet for the common import + call patterns.

> [!IMPORTANT]
> **Item paths are pose-only.** Per Invariants P and E in [`MULTIPLAYER_SYNCH.md §5.2`](MULTIPLAYER_SYNCH.md#52-item-state), every `ItemInstanceState` row carries exactly two transform fields, `pos: readonly [number, number, number]` (world-space position) and `rot: readonly [number, number, number, number]` (unit quaternion `[x,y,z,w]`). No `matrix`, no Euler `rotation`, no `velocity`, and no `scale` on item paths. Item sync uses `sampleMeshPose` and `applyPoseToMesh` in [`src/client/utils/multiplayer_serialization.ts`](../../src/client/utils/multiplayer_serialization.ts).

## Contents

- [Quick start](#quick-start)
- [Wire formats](#wire-formats)
- [Import paths](#import-paths)
- [Bandwidth rough order](#bandwidth-rough-order)
- [Validation at a glance](#validation-at-a-glance)

## Quick start

### Character state

```typescript
// Current character replication is wired in multiplayer_bootstrap.ts.
// Remote avatar transforms are applied by remote_peer_proxy.ts.
const state = {
  clientId,
  environmentName,
  characterModelId,
  position: [mesh.position.x, mesh.position.y, mesh.position.z],
  rotation: yawRadiansToWireQuaternion(characterController.getFacingYawRadians()),
  velocity: [velocity.x, velocity.y, velocity.z],
  animationState: 'idle', // idle | walk | run | jump | fall
  animationFrame: 0, // normalized clip phase in [0, 1]
  isJumping: false,
  isBoosting: false,
  // boostType is optional; omit it when no boost is active.
  boostTimeRemaining: 0,
  timestamp: Date.now(),
};
```

### Item state (pose-only, Invariant P)

```typescript
const pose = sampleMeshPose(presentMesh); // { pos: [x,y,z], rot: [x,y,z,w] }
itemSync.updateItemState({
  instanceId: 'rv-life:present-1',
  itemName: 'present',
  pos: pose.pos,
  rot: pose.rot,
  isCollected: false,
  timestamp: Date.now(),
});

ItemSync.applyRemoteItemState(itemMesh, itemState);
```

### Effects, light, and sky state

The server and `MultiplayerManager` still expose effects/light/sky channels, but no
client-side sampler currently publishes those channels. Add a focused sync module and
wire it through `multiplayer_bootstrap.ts` before treating them as active paths.

## Wire formats

| Type | Format | Example | Used by |
|------|--------|---------|---------|
| Vector3 | `[x, y, z]` | `[10.5, 5.2, -15.3]` | characters, items (`pos`), dormant effects/lights |
| Quaternion | `[x, y, z, w]` | `[0.1, 0.2, 0.3, 0.92]` | characters, items (`rot`) |
| Euler (radians) | `[x, y, z]` | `[0.1, 1.5, -0.2]` | authoring/local control only; not on the wire |
| Item pose | `{ pos: [x,y,z], rot: [x,y,z,w] }` | `{ pos: [10.5, 5.2, -15.3], rot: [0, 0.707, 0, 0.707] }` | **items / physics objects only** (Invariant P) |
| Color3 | `[r, g, b]` | `[1.0, 0.5, 0.2]` | dormant light/effect/sky channels |
| Color4 | `[r, g, b, a]` | `[1.0, 0.5, 0.2, 0.8]` | dormant light/effect/sky channels |

## Import paths

The repository does not configure a `@/` path alias; imports are always relative to the importing file. Examples below assume a caller in `src/client/**`.

### Serialization and pose helpers

```typescript
import {
  deserializeQuaternion,
  sampleMeshPose,
  applyPoseToMesh,
} from '../utils/multiplayer_serialization';
```

### Wire guards

```typescript
import { coerceCharacterState, coerceItemInstanceState } from '../sync/multiplayer_wire_guards';
```

### Mesh application entry points

```typescript
import { ItemSync } from '../sync/item_sync';
import { applyRemotePeerState } from '../managers/remote_peer_proxy';

applyRemotePeerState(scene, characterState, currentEnvironmentName);
ItemSync.applyRemoteItemState(mesh, itemState);
```

## Bandwidth rough order

| Entity | Update size | Frequency | Bandwidth per entity |
|--------|-------------|-----------|----------------------|
| Character | ~300 bytes | Every 80 ms (12.5 Hz) | ~3.8 KB/s |
| Item row | ~150 bytes | Snapshot at most every 120 ms (~8.3 Hz) | ~1.25 KB/s per resent row |
| Light | Dormant channel | No client sampler wired | 0 |
| Effect | Dormant channel | No client sampler wired | 0 |
| Sky | Dormant channel | No client sampler wired | 0 |

Character publishing uses `SYNC_INTERVAL_MS = 80`. Item publishing uses the 120 ms `ItemSync` throttle and resends the current snapshot; there is no significant-change detection on either path.

## Validation at a glance

| Stage | Check |
|-------|-------|
| Sampling (client) | Item pose components clamped to ±5e6, non-finite mapped to 0; character state not bounds-clamped before send |
| Receipt guards (client) | Non-finite vectors rejected; coordinates clamped to ±5e6; quaternions normalized; `animationFrame` clamped to [0, 1] |
| Server validation ([`src/server/multiplayer/utils.go`](../../src/server/multiplayer/utils.go)) | NaN / Infinity rejection; vector distance at most 10000; quaternion length near 1.0; enum validation; timestamp age in [0, 30 s), future rejected |
| Mesh application | Direct pose write to `mesh.position` and `mesh.rotationQuaternion`, no interpolation and no Euler on item paths; collected items hidden and disabled; rows for locally owned DYNAMIC item bodies ignored and logged |

See [`docs/multiplayer/SERIALIZATION_GUIDE.md`](SERIALIZATION_GUIDE.md) for the full rules, including error-scenario handling and direct-apply behavior.
