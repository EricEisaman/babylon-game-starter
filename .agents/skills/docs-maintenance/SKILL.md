---
name: docs-maintenance
description: Categorized documentation layout and docs tooling. Use when adding, moving, renaming, or auditing documentation, fixing doc links, or editing GLOSSARY.md, ADRs, or the docs/README.md index.
---

# Docs Maintenance

## Layout

- Root Markdown is only `README.md`, `AGENTS.md`, `CONTRIBUTING.md`, and `GLOSSARY.md`.
- Docs live in category folders under `docs/`: `guides`, `features`, `multiplayer`, `deployment`, `development`, `project`, `agents`, `adr`, `archive`. See `docs/adr/0001-categorized-documentation-layout.md`.
- A new doc goes in its category folder and gets a `docs/README.md` index entry in the same change.
- Keep filenames stable when moving. Paths change, names do not, so search and memory still resolve.

## Tools

- `npm run docs:links`: broken local Markdown link check. The bar is 0 broken; sibling-repo links are allowlisted in `scripts/docs.mjs` with a reason.
- `npm run docs:refs -- <name-or-path>`: references grouped by file, before any move or rename.
- `npm run docs:move -- <old-path> <new-path> [--dry-run]`: rename a doc and rewrite references, including code comments and the outgoing links of the moved file.

## Moving a doc

1. Run `docs:refs` on the filename to see every reference first.
2. Run `docs:move` with `--dry-run` and read the edit plan.
3. Review bare-filename warnings by hand. The mover rewrites links and path mentions only; a bare filename may be a generic mention that must stay, or a real reference that needs the new path. The warning list is a heuristic, not proof.
4. Apply the move, then run `docs:links` and review `git diff`.
5. If client code strings changed, the mover prints a reminder: regenerate both playground exports and run the validator before committing.
6. External deep links to the old path break. Say so in the commit message when the doc is linked from outside the repo.

## Glossary and ADRs

- `GLOSSARY.md` and `docs/adr/` follow the formats in the `domain-modeling` skill.
- Harvest glossary definitions from source docs. Do not invent definitions; if no source defines a term, leave it out.
- Number ADRs by scanning `docs/adr/` for the highest existing number and incrementing.
- After editing either, run `npm run docs:links`.
