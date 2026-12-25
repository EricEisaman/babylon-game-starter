---
name: babylon-game-starter
description: Working rules for the Babylon game starter environment systems. Read before changing terrain, water, scatter, underwater, lighting, or state event code.
---

# Babylon Game Starter Skill

## Compute burden pattern (must)

- Exposing excessive compute burdens behind config flags is a must.
  Any effect with heavy CPU, GPU, memory, or bandwidth cost ships
  behind a named config flag in the owning system.
- Default off. Opt in per environment. Beginner config names stay
  short and clear, for example `lensEffect`.
- Document the cost class at the flag: CPU, GPU, memory, or
  bandwidth. Steady per frame, or spike per event.
- Off means no work: no observers, render targets, post-processes,
  or shader computation beyond one coherent uniform check.
  No hidden fallback strategy runs instead.
- Design flags so a performance monitor can adjust them later:
  degrade steps, restore steps, and visual loss rank belong to the
  owning system. See PLAN.md performance monitoring section.
- Absent config section means the system does no work at all.

## System design

- Systems stay decoupled and individually configurable, with
  underlying integrations. Never couple a system to the current
  Forest design. Forest and Redrock Canyon are test environments.
- Adapt to serendipitous design insights. Do not expect everything
  to be known up front, and do not lock config shape early.
- Ask before choosing between config shape alternatives.
  Ask before choosing between runtime behavior alternatives.
- No fakes, no fallbacks, no timeouts. Event driven, top tier,
  authentic results only.
- Visual artifacts such as banding are unacceptable. Underwater
  camera effects behave like a camera lens, including droplet and
  drip fade in and out at the surface.

## Working rules

- Work only in GitHub Codespaces, branch `dec26`.
- One paste-ready command block at a time. Wait for output before
  advancing. A whole document is not one block.
- Verify with the narrowest proving check after each step.
  Format, lint, typecheck at phase boundaries.
- Preserve full files. No truncation. No unrelated edits.
- Commit after every file change. One file, one commit, before
  touching the next file. Message names what changed and why.
  Never batch files into one commit.
- Raw GitHub links are required for fetched assets and code.
  Blob links fail. Use raw.githubusercontent.com URLs.
- Do not expect PIL in Codespaces. For image decoding, check for
  an existing decoder in package.json first, otherwise install a
  lightweight one. Heightmaps need exact 16-bit PNG decoding.
