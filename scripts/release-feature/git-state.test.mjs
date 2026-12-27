import assert from "node:assert/strict";
import test from "node:test";

import {
  classifySourceSync,
  derivedTagPrefix,
  missingTargets,
  parseGitStatusZ,
  parseHeadRef,
  selectTag,
  sourceBranchError
} from "./git-state.mjs";
import { ReleaseFailure } from "./output.mjs";

const HEAD = "a".repeat(40);
const OTHER = "b".repeat(40);
const config = {
  version: 1,
  targets: {
    main: { branch: "trunk" },
    gh: { branch: "pages-live", urls: ["https://example.com/"] },
    render: { branch: "render-live", urls: ["https://example.org/"] }
  }
};

test("parseGitStatusZ enforces strict clean including untracked", () => {
  assert.equal(parseGitStatusZ("").clean, true);
  const status = parseGitStatusZ(
    " M src/app.ts\0?? notes.txt\0A  staged.txt\0R  new.txt\0old.txt\0"
  );
  assert.equal(status.clean, false);
  assert.deepEqual(status.untracked, ["notes.txt"]);
  assert.deepEqual(status.staged, ["staged.txt", "new.txt"]);
  assert.deepEqual(status.unstaged, ["src/app.ts"]);
  assert.equal(status.entries[3].originalPath, "old.txt");
});

test("parseHeadRef and sourceBranchError reject detached and targets", () => {
  assert.equal(parseHeadRef("feature/foo\n"), "feature/foo");
  assert.equal(parseHeadRef(""), null);
  assert.equal(sourceBranchError("feature/foo", config), null);
  assert.match(sourceBranchError("trunk", config), /main target/);
  assert.match(sourceBranchError("sync/gh/foo-1", config), /sync branch/);
});

test("classifySourceSync allows only absent or fast-forward push", () => {
  assert.deepEqual(classifySourceSync({ headSha: HEAD, remoteSha: null }), {
    action: "push",
    reason: "absent"
  });
  assert.equal(
    classifySourceSync({ headSha: HEAD, remoteSha: HEAD }).action,
    "none"
  );
  assert.equal(
    classifySourceSync({
      headSha: HEAD,
      remoteSha: OTHER,
      remoteIsAncestor: true
    }).reason,
    "fast-forward"
  );
  assert.equal(
    classifySourceSync({
      headSha: HEAD,
      remoteSha: OTHER,
      headIsAncestor: true
    }).reason,
    "behind"
  );
  assert.equal(
    classifySourceSync({ headSha: HEAD, remoteSha: OTHER }).reason,
    "diverged"
  );
});

test("missingTargets separates main from bootstrap deployment branches", () => {
  assert.deepEqual(missingTargets(config, { trunk: HEAD }), {
    mainMissing: false,
    deployment: [
      { role: "gh", branch: "pages-live" },
      { role: "render", branch: "render-live" }
    ]
  });
  assert.equal(missingTargets(config, {}).mainMissing, true);
});

test("selectTag derives next number and reuses tag at HEAD", () => {
  assert.equal(
    derivedTagPrefix("feature/release-orchestration"),
    "feature/release-orchestration-"
  );
  assert.deepEqual(
    selectTag({
      branch: "feature/release-orchestration",
      headSha: HEAD,
      existingTags: {
        "feature/release-orchestration-1": { sha: OTHER, peeledSha: OTHER },
        "feature/release-orchestration-3": { sha: OTHER, peeledSha: OTHER }
      }
    }),
    {
      tag: "feature/release-orchestration-4",
      reused: false,
      number: 4
    }
  );
  assert.deepEqual(
    selectTag({
      branch: "feature/release-orchestration",
      headSha: HEAD,
      existingTags: {
        "feature/release-orchestration-2": { sha: OTHER, peeledSha: HEAD }
      }
    }),
    {
      tag: "feature/release-orchestration-2",
      reused: true,
      number: 2
    }
  );
});

test("selectTag explicit tag reuses only at HEAD", () => {
  assert.equal(
    selectTag({
      branch: "feature/foo",
      headSha: HEAD,
      existingTags: { "release-1": HEAD },
      explicitTag: "release-1"
    }).reused,
    true
  );
  assert.throws(
    () =>
      selectTag({
        branch: "feature/foo",
        headSha: HEAD,
        existingTags: { "release-1": OTHER },
        explicitTag: "release-1"
      }),
    (error) =>
      error instanceof ReleaseFailure && error.code === "TAG_EXISTS_ELSEWHERE"
  );
});
