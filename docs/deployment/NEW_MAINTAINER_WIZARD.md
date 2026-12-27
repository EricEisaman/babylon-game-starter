# New Maintainer Wizard

The New Maintainer Wizard is the supported starting point for maintaining your own fork. It detects the clone, guides you through the deployment targets, writes `.github/deployment-targets.json` only after review, then waits at the manual steps that belong in GitHub, Netlify, Render, or your own Git workflow. Each checkpoint is rechecked automatically. You can retry, skip a checkpoint for now, edit the config, or quit and resume without losing completed work.

<p align="center">
  <img src="../../resources/wizard.png" alt="New Maintainer Wizard" width="420" />
</p>

The wizard writes the deployment target config and local checkpoint progress inside `.git`. It does not create branches, provider sites, repository settings, or commits. Those actions stay under your control and appear as manual checkpoints with exact instructions.

## Prerequisites

- A clone of your fork.
- Node `>=20.19.0` or `>=22.12.0`.
- Dependencies installed with `npm install`.
- A real terminal for interactive mode.
- Optional: GitHub CLI (`gh`) installed and authenticated. The GitHub Pages checkpoint uses it for automatic rechecks when available. Without it, that checkpoint can be inconclusive and you may mark it done only after confirming the settings yourself.

Start the wizard with the package script:

    npm install
    npm run setup:maintainer

## Interactive flow

The wizard first reports the detected repository, repository root, current branch, and whether an existing deployment config is present and valid. It then walks through five steps:

1. **Deployment targets.** Choose any combination of GitHub Pages, Netlify, and Render. At least one deployment target is required.
2. **Branches.** Confirm the main branch and one deployment branch per selected target. The upstream defaults are `main`, `gh-deploy`, `netlify-deployment`, and `render-deploy`, but your fork may use different branch names.
3. **Public URLs.** Enter the public `https` root for each selected target. The path must end with `/`. The release system checks `version.json` under that root after deployment.
4. **Deploy workflows.** Name a workflow file only when the release should wait for that workflow. Enter `none` when the provider auto-deploys the branch. GitHub Pages normally uses `deploy-github-pages.yml`.
5. **Review.** Inspect the target summary, the change summary, and the canonical JSON. Choose done, edit, or cancel. Nothing is written before this review is accepted.

Invalid answers are rejected with a reason and asked again. Cancelling leaves the existing config unchanged. If input ends before the config is accepted, the wizard aborts without writing the config.

An example canonical config looks like this:

    {
      "version": 1,
      "targets": {
        "main": {
          "branch": "main"
        },
        "gh": {
          "branch": "gh-deploy",
          "urls": [
            "https://owner.github.io/repo/"
          ],
          "deployWorkflow": "deploy-github-pages.yml"
        },
        "netlify": {
          "branch": "netlify-deployment",
          "urls": [
            "https://repo.netlify.app/"
          ]
        },
        "render": {
          "branch": "render-deploy",
          "urls": [
            "https://repo.onrender.com/"
          ]
        }
      }
    }

Roles are fixed: `main`, `gh`, `netlify`, and `render`. Branch names must be unique. URLs must be unique public `https` roots ending with `/`. A deploy workflow, when present, must be a workflow filename. Omitted roles are simply not configured.

## Manual checkpoints

After the config is written, the wizard runs checkpoints in this order, including only the providers you configured:

| Order | Checkpoint | What you do | Automatic recheck |
| --- | --- | --- | --- |
| 1 | Configure GitHub Actions and Pages | Allow Actions, set the Pages source, and allow the Pages deployment branch in the `github-pages` environment | Uses `gh api` when available to inspect Actions, Pages, and environment branch policy |
| 2 | Connect the Netlify site | Import the fork, set the production branch, confirm build settings, and make the public root exact | Requests each configured URL and checks for a valid `version.json` marker |
| 3 | Create the Render service | Create the Blueprint service from the fork, select the deployment branch, review `render.yaml`, and make the public root exact | Requests each configured URL and checks for a valid `version.json` marker |
| Last | Commit and push the deployment config | Review, stage only `.github/deployment-targets.json`, commit, push, and merge into the main branch before the first release | Inspects Git state and the fetched main branch for the committed matching config |

### GitHub Actions and Pages

Repository settings are not copied by a fork. In your fork:

1. Open **Settings**, **Actions**, **General**, and allow GitHub Actions.
2. Open **Settings**, **Pages**. When a Pages deploy workflow is configured, set **Build and deployment Source** to **GitHub Actions**. When no Pages deploy workflow is configured, set the source to deploy from the configured Pages branch, folder `/ (root)`, and make sure that branch contains the publishable site root.
3. Open **Settings**, **Environments**, open or create `github-pages`, and allow the configured Pages deployment branch.
4. Do not allow the main branch to deploy to `github-pages` unless you intentionally publish from main.
5. When a deploy workflow is configured, confirm it is present on the main branch. The release runs it from the Pages deployment branch.
6. Confirm the public Pages root exactly matches the configured URL.

See [FORK_GITHUB_SETUP.md](FORK_GITHUB_SETUP.md) for the Pages failure modes this prevents, including the built-in `pages build and deployment` workflow running from the wrong source.

### Netlify

Netlify site creation and repository authorization happen in Netlify:

1. Choose **Add new site**, then **Import an existing project**.
2. Connect GitHub and select your fork.
3. Set the production branch to the configured Netlify branch.
4. Confirm the build command is `npm ci && npm run deploy:prepare && npm run build` and the publish directory is `dist`. The committed `netlify.toml` already carries these values.
5. Name the site or attach a custom domain so the public root exactly matches the configured URL.
6. Leave auto publishing enabled.

If the Netlify branch is not selectable yet, finish the import from the main branch, skip this checkpoint for now, run the first release to bootstrap the branch, then resume the wizard and change the production branch.

### Render

Render service creation and repository authorization happen in Render:

1. Open **Render Blueprints** and choose **New Blueprint**.
2. Connect GitHub and select your fork.
3. Select the configured Render branch for the Blueprint.
4. Review `render.yaml` before applying it: Docker web service, Dockerfile at `./Dockerfile`, health check path `/`, and autoDeploy enabled.
5. Name the service or attach a custom domain so the public root exactly matches the configured URL.
6. Confirm auto-deploy is enabled for the configured branch.

If the Render branch is not selectable yet, skip this checkpoint for now, run the first release to bootstrap the branch, then resume the wizard.

### Commit and push the config

The release orchestrator reads the committed config from the source branch. The wizard gives the exact commands for your current branch. In general:

    git status --short -- .github/deployment-targets.json
    git diff -- .github/deployment-targets.json
    git add -- .github/deployment-targets.json
    git commit -m "Configure deployment targets"

Then push the current branch and merge it into the main branch before the first release. If you are already on the main branch, push main.

## Checkpoint controls

Every checkpoint is rechecked before you are asked to do anything. If the recheck passes, the checkpoint completes automatically and the wizard moves on.

When a checkpoint does not pass, the wizard shows the numbered instructions, any settings links, and the recheck result. The controls depend on that result:

- **Recheck:** press Enter or choose `r`. This is the default. Do the manual step, then recheck.
- **Mark done:** choose `d`. This is offered only when the recheck is inconclusive, meaning the wizard could not prove the state either way. A failed recheck cannot be marked done. Fix it, recheck, skip it, edit the config, or quit.
- **Skip for now:** choose `s`. The checkpoint is recorded as skipped and the wizard continues. Resume later to return to it.
- **Edit config:** choose `e`. Progress is saved, the config flow reopens, and checkpoints are rebuilt from the edited config.
- **Quit and resume later:** choose `q`. Progress is saved and the wizard exits without discarding completed work.

If input ends at a checkpoint, progress is saved and the wizard pauses.

## Resume, skip, and restart

Resume saved checkpoints with:

    npm run setup:maintainer -- --resume

`--checkpoints` is an alias for `--resume`. If the deployment config file is missing but saved progress exists, resume reopens setup from the saved config so the file can be restored through the normal review flow.

Progress is stored locally at `.git/babylon-game-starter/setup-maintainer-state.json`. It is not committed. It is tied to the exact config by fingerprint. If the config changes, checkpoint statuses reset for the new config. When every checkpoint completes, saved progress is cleared. Skipped or pending checkpoints keep progress so resume can return to them.

Use config-only setup when you intentionally do not want checkpoints in that run:

    npm run setup:maintainer -- --skip-checkpoints

Discard saved checkpoint progress and start checkpoints over with:

    npm run setup:maintainer -- --resume --restart-checkpoints

If saved progress is invalid, the wizard reports the problem and tells you to fix the progress file or rerun with `--restart-checkpoints`. It does not silently discard it.

## Check, print, and probe

Validate the committed config, workflow files, and branch presence:

    npm run setup:maintainer -- --check

Warnings do not fail `--check`. Add `--probe` to request each public URL and fail if any response is not successful:

    npm run setup:maintainer -- --check --probe

Print the canonical committed config:

    npm run setup:maintainer -- --print

## Non-interactive setup

Automation can preview or write the same config with target flags. Preview first with `--dry-run`:

    npm run setup:maintainer -- --gh-branch gh-deploy --gh-url https://owner.github.io/repo/ --gh-deploy-workflow deploy-github-pages.yml --dry-run

Write it with `--yes`:

    npm run setup:maintainer -- --gh-branch gh-deploy --gh-url https://owner.github.io/repo/ --gh-deploy-workflow deploy-github-pages.yml --yes

Target flags are `--main-branch`, `--gh-branch`, `--gh-url`, `--gh-deploy-workflow`, `--no-gh`, `--netlify-branch`, `--netlify-url`, `--netlify-deploy-workflow`, `--no-netlify`, `--render-branch`, `--render-url`, `--render-deploy-workflow`, and `--no-render`. URL flags are repeatable for targets served from more than one public root.

`--force` replaces an existing different config. Use it only after reviewing the dry-run diff. Non-interactive mode does not run manual checkpoints. Run the interactive wizard or `--resume` when you want the checkpoint flow.

Add `--json` to supported modes to emit one versioned JSON result object on stdout:

    npm run setup:maintainer -- --check --probe --json

Run `npm run setup:maintainer -- --help` for the exact flag reference.

## Exit codes

| Code | Meaning |
| --- | --- |
| `0` | Success, including a finished run with skipped checkpoints or a paused run with saved progress |
| `2` | Invalid input or failed check |
| `1` | Unexpected setup failure |
| `130` | Interrupted |

## After setup

Confirm the config and live roots:

    npm run setup:maintainer -- --check --probe

Then preview a release. The `--deployment-branches` value must match `.github/deployment-targets.json` exactly, role by role:

    npm run release:feature -- --deployment-branches main=main,gh=gh-deploy,netlify=netlify-deployment,render=render-deploy --dry-run

Use only the roles you configured. When the dry-run plan is correct, run the same command without `--dry-run`. The release lock is held through failures. Rerun the same release command to resume the same release. Use `--unlock` only for an abandoned lock.

## Troubleshooting

- **Interactive mode refuses to start:** run it in a real terminal, or use target flags with `--dry-run` or `--yes`.
- **Existing config differs:** review the diff first. In interactive mode, edit or cancel. In non-interactive mode, add `--force` only when replacement is intentional.
- **Pages recheck is inconclusive:** install and authenticate `gh`, or confirm Actions, Pages source, and the `github-pages` environment yourself and mark the checkpoint done.
- **Pages recheck fails:** a failed recheck cannot be marked done. Fix the named setting, then recheck, or skip and resume later.
- **Provider URL is live but `version.json` is not verified:** the checkpoint is inconclusive. Confirm the production branch is the configured deployment branch, wait for the first deploy, then recheck. Mark done only when you have confirmed the provider setup yourself.
- **Deployment branch is not selectable in Netlify or Render:** skip that checkpoint, run the first release to bootstrap the branch, then resume the wizard.
- **Config checkpoint fails:** the config is uncommitted, untracked, different from the wizard config, or not merged into the fetched main branch yet. Follow the checkpoint commands, then recheck.
- **Saved progress is invalid:** fix `.git/babylon-game-starter/setup-maintainer-state.json` or discard it with `--resume --restart-checkpoints`.

## Limits

The wizard configures deployment targets and guides manual provider setup. It does not create branches, provider sites, repository settings, or commits, and it does not replace the branch-owned deployment settings model. Keep `src/deployment/settings/settings.mjs` correct for each deployment branch as described in [DEPLOYMENT.md](../../src/deployment/DEPLOYMENT.md) and the host guides.

## Related docs

- [FORK_GITHUB_SETUP.md](FORK_GITHUB_SETUP.md): one-time GitHub settings and Pages failure modes for forks
- [FEATURE_RELEASE.md](../features/FEATURE_RELEASE.md): feature branch, release, and sync workflow
- [GITHUB_PAGES_STATIC_SITE_DEPLOYMENT.md](GITHUB_PAGES_STATIC_SITE_DEPLOYMENT.md): GitHub Pages deployment
- [NETLIFY_STATIC_SITE_DEPLOYMENT.md](NETLIFY_STATIC_SITE_DEPLOYMENT.md): Netlify deployment
- [RENDER_DEPLOYMENT.md](RENDER_DEPLOYMENT.md): Render deployment
- [DEPLOYMENT.md](../../src/deployment/DEPLOYMENT.md): settings-driven deployment system
