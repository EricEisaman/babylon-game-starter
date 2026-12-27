---
name: feature-release
description: Ship a feature branch to main and the deployment branches. Use when promoting, releasing, or tagging feature work, pushing a feature tag, or merging sync pull requests.
---

# Feature Release

Normative docs: `docs/features/FEATURE_RELEASE.md` and the feature tag section of `src/deployment/DEPLOYMENT.md`. This skill is the runbook.

## The feature tag

- Promotion is triggered by pushing a **lightweight** tag matching `feature/**` at the exact commit to promote, normally the feature branch tip.
- Tag slug matches the branch slug: branch `feature/my-feature`, tag `feature/my-feature`.
- Because branch and tag share a name, push the tag as `git push origin refs/tags/feature/my-feature`. A bare name push can fail with refspec matches more than one.
- Never move or reuse a pushed feature tag. For a later promotion, use a new tag slug or manual workflow dispatch with `feature_ref`.

## Steps

1. Verify locally with the workflow gates: `npm run export:playground`, `npm run typecheck`, `npm run lint`, `npm run format:check`. Add `npm run docs:links` when docs changed.
2. Commit, then push the feature branch: `git push -u origin feature/my-feature`.
3. Tag the tip: `git tag feature/my-feature`, verify with `git log -1 --oneline refs/tags/feature/my-feature`.
4. Push the tag: `git push origin refs/tags/feature/my-feature`.
5. Watch the **Sync feature ref to main and deployment branches** workflow. It runs four matrix jobs and opens or updates sync PRs into `main`, `render-deploy`, `netlify-deployment`, and `gh-deploy`, from branches named `sync/<target>/feature-<slug>`.
6. Merge all four sync PRs once checks pass, with merge commits: `gh pr checks <number> --watch --fail-fast`, then `gh pr merge <number> --merge`. Do not squash; ancestry is the point.
7. Verify the merges landed on all four target branches. Merging into `gh-deploy` publishes GitHub Pages.

## Rules

- Deployment branch sync PRs restore branch-owned deployment settings files. The `main` PR does not strip them. Do not use a feature tag to change a deployment branch host or type settings.
- Merge conflicts outside the preserved settings files fail the affected matrix job and are resolved manually, not by force-pushing sync branches by hand.
- A manual PR into `main` is optional early review only. The sync workflow opens its own `sync/main/...` PR; do not merge both paths for the same commit.
- Manual dispatch alternative: Actions, Sync feature ref to main and deployment branches, Run workflow, with `feature_ref` set to a branch, tag, or SHA.
