const HOST = "git" + "hub.com";
const PAGES_HOST = "github.io";

export class RepositoryError extends Error {
  constructor(message) {
    super(message);
    this.name = "RepositoryError";
    this.code = "REPOSITORY_INVALID";
  }
}

function validateOwner(owner) {
  if (
    typeof owner !== "string" ||
    owner.length > 39 ||
    owner.includes("--") ||
    !/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/.test(owner)
  ) {
    throw new RepositoryError("Remote owner is not a valid account name.");
  }
}

function validateRepo(repo) {
  if (
    typeof repo !== "string" ||
    repo === "." ||
    repo === ".." ||
    !/^[A-Za-z0-9._-]{1,100}$/.test(repo)
  ) {
    throw new RepositoryError("Remote repository name is invalid.");
  }
}

export function pagesBasePath(owner, repo) {
  validateOwner(owner);
  validateRepo(repo);
  return repo.toLowerCase() === `${owner.toLowerCase()}.${PAGES_HOST}`
    ? "/"
    : `/${repo}/`;
}

export function parseRepositoryRemote(value) {
  if (typeof value !== "string" || value.trim() === "" || /\s/.test(value)) {
    throw new RepositoryError("Remote URL must be a non-empty string.");
  }

  let host;
  let path;
  const scpMatch = /^git@([^:\s]+):([^\s]+)$/.exec(value);
  if (scpMatch) {
    host = scpMatch[1].toLowerCase();
    path = scpMatch[2];
  } else {
    let url;
    try {
      url = new URL(value);
    } catch {
      throw new RepositoryError("Remote URL is not a supported git remote.");
    }
    if (!["https:", "ssh:", "git:"].includes(url.protocol)) {
      throw new RepositoryError("Remote URL protocol is not supported.");
    }
    if (url.protocol === "https:" && (url.username || url.password)) {
      throw new RepositoryError("Remote URL must not contain credentials.");
    }
    if (url.protocol === "ssh:" && (url.username !== "git" || url.password)) {
      throw new RepositoryError("SSH remote URL must use the git user.");
    }
    if (url.protocol === "git:" && (url.username || url.password)) {
      throw new RepositoryError("Remote URL must not contain credentials.");
    }
    if (url.search || url.hash) {
      throw new RepositoryError("Remote URL must not contain query or fragment.");
    }
    host = url.hostname.toLowerCase();
    path = url.pathname;
  }

  if (host !== HOST) {
    throw new RepositoryError(`Remote host must be ${HOST}.`);
  }
  const segments = path.replace(/^\/+|\/+$/g, "").split("/");
  if (segments.length !== 2) {
    throw new RepositoryError("Remote URL must contain owner and repository.");
  }
  const [owner, rawRepo] = segments;
  const repo = rawRepo.replace(/\.git$/i, "");
  validateOwner(owner);
  validateRepo(repo);

  const isUserSite = repo.toLowerCase() === `${owner.toLowerCase()}.${PAGES_HOST}`;
  return Object.freeze({
    host,
    owner,
    repo,
    slug: `${owner}/${repo}`,
    httpsUrl: `https://${HOST}/${owner}/${repo}`,
    isUserSite,
    pagesBasePath: isUserSite ? "/" : `/${repo}/`
  });
}

function assertSafeRefName(name, label) {
  if (
    typeof name !== "string" ||
    name === "" ||
    name.length > 255 ||
    !/^[A-Za-z0-9._/-]+$/.test(name) ||
    name.startsWith("/") ||
    name.endsWith("/") ||
    name.endsWith(".") ||
    name.includes("//") ||
    name.includes("..") ||
    name.split("/").some((part) => part.startsWith(".") || part.endsWith(".lock"))
  ) {
    throw new RepositoryError(`Invalid ${label} ref name.`);
  }
}

function parseRefLine(line, kind) {
  const match = new RegExp(
    `^([0-9a-f]{40}|[0-9a-f]{64})\\trefs/${kind}/(.+)$`,
    "i"
  ).exec(line);
  if (!match) {
    throw new RepositoryError(`Malformed remote ${kind} ref line.`);
  }
  return { sha: match[1].toLowerCase(), name: match[2] };
}

export function parseRemoteBranchRefs(text) {
  if (typeof text !== "string") {
    throw new RepositoryError("Remote branch refs must be text.");
  }
  const branches = new Map();
  for (const line of text.split(/\r?\n/)) {
    if (line === "") {
      continue;
    }
    const { sha, name } = parseRefLine(line, "heads");
    assertSafeRefName(name, "branch");
    if (branches.has(name) && branches.get(name) !== sha) {
      throw new RepositoryError(`Conflicting remote branch ref: ${name}.`);
    }
    branches.set(name, sha);
  }
  return Object.freeze(
    Object.fromEntries([...branches.entries()].sort(([a], [b]) => a.localeCompare(b)))
  );
}

export function parseRemoteTagRefs(text) {
  if (typeof text !== "string") {
    throw new RepositoryError("Remote tag refs must be text.");
  }
  const tags = new Map();
  for (const line of text.split(/\r?\n/)) {
    if (line === "") {
      continue;
    }
    const { sha, name: rawName } = parseRefLine(line, "tags");
    const peeled = rawName.endsWith("^{}");
    const name = peeled ? rawName.slice(0, -3) : rawName;
    assertSafeRefName(name, "tag");
    const existing = tags.get(name) ?? { sha: null, peeledSha: null };
    const field = peeled ? "peeledSha" : "sha";
    if (existing[field] !== null && existing[field] !== sha) {
      throw new RepositoryError(`Conflicting remote tag ref: ${name}.`);
    }
    existing[field] = sha;
    tags.set(name, existing);
  }
  return Object.freeze(
    Object.fromEntries(
      [...tags.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([name, value]) => [name, Object.freeze(value)])
    )
  );
}
