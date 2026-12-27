import { ReleaseFailure } from "./output.mjs";
import { mergeSyncPullRequests } from "./sync-prs.mjs";
import { waitForSyncWorkflow } from "./sync-run.mjs";

export async function runSyncStage(options = {}) {
  const waitWorkflow = options.waitForSyncWorkflow ?? waitForSyncWorkflow;
  const mergePullRequests =
    options.mergeSyncPullRequests ?? mergeSyncPullRequests;
  const emit = options.emit ?? (() => {});
  if (typeof waitWorkflow !== "function" || typeof mergePullRequests !== "function") {
    throw new TypeError("Sync stage requires workflow and merge functions.");
  }
  if (typeof emit !== "function") {
    throw new TypeError("Sync stage emit must be a function.");
  }
  if (
    options.stateChanged !== undefined &&
    !Array.isArray(options.stateChanged)
  ) {
    throw new TypeError("Sync stage stateChanged must be an array.");
  }

  const baseOptions = {
    run: options.run,
    cwd: options.cwd,
    plan: options.plan,
    targets: options.targets,
    policy: options.policy,
    now: options.now,
    sleep: options.sleep,
    emit,
    resumeCommand: options.resumeCommand,
    inspectTargetState: options.inspectTargetState
  };

  let workflow = await waitWorkflow({
    ...baseOptions,
    stateChanged: [...(options.stateChanged ?? [])]
  });
  let retried = false;

  try {
    const merged = await mergePullRequests({
      ...baseOptions,
      stateChanged: [...workflow.stateChanged]
    });
    return Object.freeze({
      workflow,
      retried,
      targets: merged.targets,
      stateChanged: Object.freeze([...merged.stateChanged])
    });
  } catch (error) {
    if (
      !(error instanceof ReleaseFailure) ||
      error.code !== "SYNC_PR_NOT_FOUND"
    ) {
      throw error;
    }
    retried = true;
    emit({
      stage: "workflow",
      type: "sync-stage:dispatch-retry",
      message:
        "Sync workflow succeeded but a sync pull request is missing; dispatching the workflow once more.",
      evidence: {
        repository: options.plan?.repository?.slug ?? null,
        tag: options.plan?.tag ?? null,
        sourceSha: options.plan?.source?.sha ?? null
      }
    });
    workflow = await waitWorkflow({
      ...baseOptions,
      forceDispatch: true,
      stateChanged: [...(error.stateChanged ?? workflow.stateChanged)]
    });
    const merged = await mergePullRequests({
      ...baseOptions,
      stateChanged: [...workflow.stateChanged]
    });
    return Object.freeze({
      workflow,
      retried,
      targets: merged.targets,
      stateChanged: Object.freeze([...merged.stateChanged])
    });
  }
}
