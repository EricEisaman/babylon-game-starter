import assert from "node:assert/strict";
import test from "node:test";

import {
  RepositoryError,
  pagesBasePath,
  parseRemoteBranchRefs,
  parseRemoteTagRefs,
  parseRepositoryRemote
} from "./repository.mjs";

const HOST = "git" + "hub.com";
const PAGES_HOST = "github.io";
const SHA_A = "a".repeat(40);
const SHA_B = "b".repeat(40);
const SHA_C = "c".repeat(40);

test("renamed fork identity drives slug and Pages base path", () => {
  assert.deepEqual(
    parseRepositoryRemote(`https://${HOST}/Some-Maintainer/renamed-fork.git`),
    {
      host: HOST,
      owner: "Some-Maintainer",
      repo: "renamed-fork",
      slug: "Some-Maintainer/renamed-fork",
      httpsUrl: `https://${HOST}/Some-Maintainer/renamed-fork`,
      isUserSite: false,
      pagesBasePath: "/renamed-fork/"
    }
  );
});

test("user site repository uses root Pages base path", () => {
  const identity = parseRepositoryRemote(
    `git@${HOST}:ExampleOwner/exampleowner.${PAGES_HOST}.git`
  );
  assert.equal(identity.isUserSite, true);
  assert.equal(identity.pagesBasePath, "/");
  assert.equal(pagesBasePath("ExampleOwner", `exampleowner.${PAGES_HOST}`), "/");
  assert.equal(pagesBasePath("ExampleOwner", "project"), "/project/");
});

test("SSH and git remote forms parse to the same identity", () => {
  const expected = "owner/project";
  assert.equal(
    parseRepositoryRemote(`ssh://git@${HOST}/owner/project.git`).slug,
    expected
  );
  assert.equal(
    parseRepositoryRemote(`git://${HOST}/owner/project/`).slug,
    expected
  );
});

test("remote parser rejects unsafe or unsupported remotes", () => {
  for (const remote of [
    `https://token@${HOST}/owner/project.git`,
    `https://example.com/owner/project.git`,
    `https://${HOST}/owner/project/extra`,
    `https://${HOST}/-owner/project.git`,
    `https://${HOST}/owner/project.git?token=secret`,
    "owner/project"
  ]) {
    assert.throws(() => parseRepositoryRemote(remote), RepositoryError, remote);
  }
});

test("remote branch refs include custom and sync branches", () => {
  assert.deepEqual(
    parseRemoteBranchRefs(
      `${SHA_B}\trefs/heads/sync/gh/feature-foo-1\n` +
        `${SHA_A}\trefs/heads/trunk\n`
    ),
    {
      "sync/gh/feature-foo-1": SHA_B,
      trunk: SHA_A
    }
  );
  assert.throws(
    () => parseRemoteBranchRefs(`${SHA_A} refs/heads/main\n`),
    RepositoryError
  );
  assert.throws(
    () =>
      parseRemoteBranchRefs(
        `${SHA_A}\trefs/heads/main\n${SHA_B}\trefs/heads/main\n`
      ),
    /Conflicting remote branch/
  );
});

test("remote tag refs distinguish annotated tag and peeled commit", () => {
  assert.deepEqual(
    parseRemoteTagRefs(
      `${SHA_A}\trefs/tags/feature/foo-1\n` +
        `${SHA_B}\trefs/tags/feature/foo-1^{}\n` +
        `${SHA_C}\trefs/tags/lightweight\n`
    ),
    {
      "feature/foo-1": { sha: SHA_A, peeledSha: SHA_B },
      lightweight: { sha: SHA_C, peeledSha: null }
    }
  );
});
