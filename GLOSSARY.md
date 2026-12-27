# Babylon Game Starter

A multiplayer 3D game starter built on Babylon.js, with switchable environments, replicated items, and a Go multiplayer server. This glossary fixes the project language; normative multiplayer definitions live in [MULTIPLAYER_SYNCH.md](docs/multiplayer/MULTIPLAYER_SYNCH.md) section 2.

## World

**Environment**:
A named, switchable world definition in `assets.ts`: model or splat, spawn, sky, items, physics objects, lights, and music. Only one environment is loaded at a time.

**Splat environment**:
An **Environment** whose visible world is a Gaussian splat. The splat has no physics and is not pickable; a **Collision shell** provides both.

**Collision shell**:
The invisible triangle mesh (`colliderMesh`, preferably a `*.collision.glb`) that gives a **Splat environment** Havok physics and click picks.

**Collectible**:
An item defined on an **Environment** that spawns with physics and grants credits when collected, through CollectiblesManager.

**Inventory item**:
An item that applies an effect for a duration per config when collected.

## Multiplayer

**Client**:
A browser or runtime instance that has completed join and holds a valid `session_id`.

**Session**:
The `(client_id, session_id)` pair bound by the server after join; it authorizes the SSE stream.

**Item**:
A replicated instance from environment `items` or `physicsObjects` with mass above 0, identified by `instanceId` and subject to **Item authority**.

**Base synchronizer**:
The single **Client** allowed to publish **Global world state**. Scoped to global world state only; it confers no authority over items.
_Avoid_: Synchronizer

**Environment item authority** (env-authority):
The single **Client** that is default owner of every **Item** in one **Environment**, assigned to the earliest remaining arrival there. Independent of the **Base synchronizer**.

**Item owner**:
The **Client** holding an explicit per-`instanceId` claim on an **Item**, overriding **Environment item authority** for that one item.

**Resolved owner**:
The owner of an **Item** at evaluation time: the explicit **Item owner** if any, else the **Environment item authority**, else none.

**Item authority**:
The right to publish `ItemInstanceState` rows for one `instanceId`, held by its **Resolved owner**.

**Proximity claim**:
A request to become **Item owner**, emitted when a character enters a configured radius around the **Item**. Issued before collision, it is a pre-claim.

**Global world state**:
Effects and environment particles, lights, and sky effects. Published exclusively by the **Base synchronizer**; never subject to **Item authority**.

**Item world state**:
`ItemInstanceState` rows, published by each **Resolved owner**, plus collection events, which are first-write-wins and may come from any **Client**.

**Signal**:
A named Datastar patch-signal event delivered to every connected SSE **Client**, with a JSON object payload.

## Delivery

**Playground export**:
The generated `playground.json` manifest packaging client TypeScript as the snippet students paste into the Babylon playground. The WebGPU variant is `playground-wgpu.json`.

**Feature tag**:
A `feature/**` tag whose push opens sync pull requests into `main` and the **Deployment branches**.

**Deployment branch**:
One of `gh-deploy`, `netlify-deployment`, and `render-deploy`, kept current by sync pull requests from **Feature tags**.
