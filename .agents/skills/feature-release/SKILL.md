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

1. Run the local pre-deploy gate in the Codespace: `npm run predeploy`. It checks workflow and generator template action pins, Node version across CI and host templates, settings declaration consistency, tracked build output, docs links, Playground export, typecheck, lint, and format. Do not tag on a red gate.
2. Commit, then push the feature branch: `git push -u origin feature/my-feature`.
3. Tag the tip: `git tag feature/my-feature`, verify with `git log -1 --oneline refs/tags/feature/my-feature`.
4. Push the tag: `git push origin refs/tags/feature/my-feature`.
5. Watch the **Sync feature ref to main and deployment branches** workflow. It runs four matrix jobs and opens or updates sync PRs into `main`, `render-deploy`, `netlify-deployment`, and `gh-deploy`, from branches named `sync/<target>/feature-<slug>`.
6. Merge the four sync PRs after the sync workflow succeeds. There is no pull_request Typecheck run by design: each sync job already ran the workflow gate, export, typecheck, lint, and format on the merged sync tree, and predeploy gated the feature tip locally. Do not wait for PR checks and do not re-add a pull_request trigger. Bot sync PR runs queue behind merges or require approval when workflow files change.
7. Merge with merge commits: `gh pr merge <number> --merge`. Do not squash; ancestry is the point.
8. Verify the merges landed on all four target branches. Merging into `gh-deploy` publishes GitHub Pages.

## Rules

- Deployment branch sync PRs restore only `src/deployment/settings/settings.mjs`, the sole branch-owned deployment file. Its type declarations are regenerated from its `host`, never preserved. The `main` PR does not strip settings. Do not use a feature tag to change a deployment branch host or type settings.
- Canonical files are restored from the feature ref on every branch: workflows, `package.json`, `package-lock.json`, `.gitignore`, `netlify.toml`, `render.yaml`, `deploy/chat-proxy.env.defaults`, `scripts/check-workflows.mjs`, and `src/deployment/scripts/prepare-deployment.mjs`. Tracked build output under `dist/` is untracked on every sync. A sync merge conflict limited to canonical files auto-resolves to the feature version. Any other conflict outside the preserved `settings.mjs` fails the affected matrix job and is resolved manually, not by force-pushing sync branches by hand.
- A manual PR into `main` is optional early review only. The sync workflow opens its own `sync/main/...` PR; do not merge both paths for the same commit.
- Manual dispatch alternative: Actions, Sync feature ref to main and deployment branches, Run workflow, with `feature_ref` set to a branch, tag, or SHA.
