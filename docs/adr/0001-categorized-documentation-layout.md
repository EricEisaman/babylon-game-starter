# Categorized documentation layout

Documentation had accumulated at the repo root and in a flat `docs/` folder, so finding a guide meant scanning filenames. We moved every doc into a category folder under `docs/` (`guides`, `features`, `multiplayer`, `deployment`, `development`, `project`, plus the existing `agents` and `archive`), keeping filenames unchanged and leaving only `README.md`, `AGENTS.md`, `CONTRIBUTING.md`, and `GLOSSARY.md` at the root, with `docs/README.md` as the categorized index.

## Considered Options

- **Index only**: keep files in place and add a categorized index. Rejected because the root stays cluttered and the index drifts from the layout it describes.
- **Hybrid**: categorize everything except the multiplayer docs, which stay at the root for visibility. Rejected because one exempt category teaches readers that placement is negotiable.

## Consequences

- External deep links to moved files break; filenames were kept unchanged so search and memory still resolve.
- Internal references, including code comments and playground-exported strings, were rewritten to the new paths and verified with the docs link checker.
- New docs go in their category folder and get a `docs/README.md` index entry in the same change.
