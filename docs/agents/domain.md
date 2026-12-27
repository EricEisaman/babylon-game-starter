# Domain Docs

How the engineering skills should consume domain documentation
for this repo when exploring the codebase.

## Before exploring, read these

- **`GLOSSARY.md`** at the repo root.
- **`docs/adr/`**: read ADRs that touch the area you are about
  to work in.

This is a single-context repo. There is no `GLOSSARY-MAP.md`
and no per-context glossary.

If `GLOSSARY.md` or `docs/adr/` do not exist yet, **proceed
silently**. Do not flag their absence or suggest creating them
upfront. The `domain-modeling` skill, reached via
`grill-with-docs` and `improve-codebase-architecture`, creates
them lazily when terms or decisions actually get resolved.

## File structure

```
/
|-- GLOSSARY.md
|-- docs/adr/
|   |-- 0001-example-decision.md
`-- src/
```

## Use glossary vocabulary

When output names a domain concept, in an issue title, a
refactor proposal, a hypothesis, or a test name, use the term
as defined in `GLOSSARY.md`. Do not drift to synonyms the
glossary explicitly avoids.

If the concept is not in the glossary yet, either the language
is invented and should be reconsidered, or there is a real gap
to note for `domain-modeling`.

## Flag ADR conflicts

If output contradicts an existing ADR, surface it explicitly
rather than silently overriding it, naming the ADR and why it
may be worth reopening.
