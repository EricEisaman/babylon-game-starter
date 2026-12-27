#!/usr/bin/env node
// Documentation maintenance helpers for the categorized docs layout.
// Usage:
//   node scripts/docs.mjs links
//   node scripts/docs.mjs refs <name-or-path>
//   node scripts/docs.mjs move <old-path> <new-path> [--dry-run]
// links reports broken local Markdown links and exits 1 when any are
// not allowlisted. refs lists references grouped by file. move renames
// a doc and rewrites references to it, reporting bare-filename mentions
// for manual review instead of guessing at them.
import { promises as fs, existsSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const repoRoot = path.resolve(process.cwd());
const skipDirs = new Set([".git", "node_modules", "dist", ".vite", "coverage"]);
const textExts = new Set([
  ".md", ".ts", ".tsx", ".js", ".mjs", ".json", ".yml", ".yaml",
  ".html", ".css", ".go", ".sh", ".toml", ".txt"
]);
const allowlist = [
  { segment: "chat-slayer", reason: "sibling repo, not part of this tree" }
];

async function walk(dir, out = []) {
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    if (entry.isDirectory() && skipDirs.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) await walk(full, out);
    else if (entry.isFile()) out.push(path.relative(repoRoot, full));
  }
  return out;
}

const generated = new Set(["playground.json", "playground-wgpu.json", "package-lock.json"]);

async function readTextFiles() {
  const files = [];
  for (const rel of await walk(repoRoot)) {
    const posix = rel.split(path.sep).join("/");
    if (!textExts.has(path.posix.extname(posix))) continue;
    if (generated.has(path.posix.basename(posix))) continue;
    files.push({ rel: posix, content: await fs.readFile(path.join(repoRoot, rel), "utf8") });
  }
  return files;
}

const linkRe = /!?\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;

function visibleLines(content) {
  let fenced = false;
  return content.split("\n").map((line) => {
    if (/^\s*```/.test(line)) { fenced = !fenced; return ""; }
    return fenced ? "" : line.replace(/`[^`]*`/g, "");
  });
}

function extractLinks(content) {
  const links = [];
  visibleLines(content).forEach((line, i) => {
    for (const m of line.matchAll(linkRe)) {
      links.push({ line: i + 1, text: m[1], target: m[2] });
    }
  });
  return links;
}

function resolveTarget(fromRel, target) {
  if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith("//")) return null;
  const clean = decodeURIComponent(target.split("#")[0].split("?")[0]);
  if (!clean) return null;
  if (clean.startsWith("/")) return path.posix.normalize(clean.slice(1));
  return path.posix.normalize(path.posix.join(path.posix.dirname(fromRel), clean));
}

async function checkLinks() {
  const broken = [];
  const allowed = [];
  for (const file of await readTextFiles()) {
    if (!file.rel.endsWith(".md")) continue;
    for (const link of extractLinks(file.content)) {
      const resolved = resolveTarget(file.rel, link.target);
      if (!resolved) continue;
      if (existsSync(path.join(repoRoot, resolved))) continue;
      const entry = { file: file.rel, line: link.line, target: link.target };
      const allow = allowlist.find((a) => link.target.split("/").includes(a.segment));
      (allow ? allowed : broken).push(allow ? { ...entry, reason: allow.reason } : entry);
    }
  }
  for (const b of broken) console.log(`${b.file}:${b.line} -> ${b.target}`);
  for (const a of allowed) console.log(`allowlisted ${a.file}:${a.line} -> ${a.target} (${a.reason})`);
  console.log(`broken local links: ${broken.length}, allowlisted: ${allowed.length}`);
  return broken.length;
}

async function findRefs(needle) {
  let total = 0;
  for (const file of await readTextFiles()) {
    const hits = [];
    file.content.split("\n").forEach((line, i) => {
      if (line.includes(needle)) hits.push({ line: i + 1, text: line.trim() });
    });
    if (!hits.length) continue;
    total += hits.length;
    console.log(`${file.rel} (${hits.length})`);
    for (const hit of hits.slice(0, 3)) {
      console.log(`  ${hit.line}: ${hit.text.slice(0, 160)}`);
    }
  }
  console.log(`references to ${needle}: ${total}`);
  return total;
}

function relativeFrom(fromRel, toRel) {
  const rel = path.posix.relative(path.posix.dirname(fromRel), toRel);
  return rel || path.posix.basename(toRel);
}

function rewriteLinks(file, oldRel, newRel, effectiveRel) {
  let edits = 0;
  const content = file.content.replace(linkRe, (whole, text, target) => {
    if (resolveTarget(file.rel, target) !== oldRel) return whole;
    edits += 1;
    const bang = whole.startsWith("!") ? "!" : "";
    const anchor = target.includes("#") ? `#${target.split("#")[1]}` : "";
    const title = whole.match(/\s+"[^"]*"(?=\)$)/)?.[0] ?? "";
    const newText = text === oldRel ? newRel : text;
    return `${bang}[${newText}](${relativeFrom(effectiveRel, newRel)}${anchor}${title})`;
  });
  return { content, edits };
}

function rebaseLinks(content, oldRel, newRel) {
  let edits = 0;
  const out = content.replace(linkRe, (whole, text, target) => {
    const resolved = resolveTarget(oldRel, target);
    if (!resolved || resolved === oldRel) return whole;
    const rebased = relativeFrom(newRel, resolved);
    const anchor = target.includes("#") ? `#${target.split("#")[1]}` : "";
    if (`${rebased}${anchor}` === target) return whole;
    edits += 1;
    const bang = whole.startsWith("!") ? "!" : "";
    const title = whole.match(/\s+"[^"]*"(?=\)$)/)?.[0] ?? "";
    return `${bang}[${text}](${rebased}${anchor}${title})`;
  });
  return { content: out, edits };
}

function rewriteContent(file, oldRel, newRel) {
  const self = file.rel === oldRel;
  const effectiveRel = self ? newRel : file.rel;
  let content = file.content;
  let edits = 0;
  if (file.rel.endsWith(".md")) {
    const linked = rewriteLinks(file, oldRel, newRel, effectiveRel);
    content = linked.content; edits += linked.edits;
    if (self) {
      const rebased = rebaseLinks(content, oldRel, newRel);
      content = rebased.content; edits += rebased.edits;
    }
  }
  const forms = [];
  if (oldRel.includes("/")) forms.push([oldRel, newRel], [`./${oldRel}`, `./${newRel}`]);
  const relForm = relativeFrom(file.rel, oldRel);
  if (relForm.includes("/") && relForm !== oldRel) {
    forms.push([relForm, relativeFrom(effectiveRel, newRel)]);
  }
  forms.sort((a, b) => b[0].length - a[0].length);
  for (const [from, to] of forms) {
    const count = content.split(from).length - 1;
    if (count) { content = content.split(from).join(to); edits += count; }
  }
  return { content, edits, self };
}

function normalizeRel(arg) {
  return path.posix.normalize(arg.split(path.sep).join("/")).replace(/^\.\//, "");
}

async function moveDoc(oldArg, newArg, dryRun) {
  const oldRel = normalizeRel(oldArg);
  const newRel = normalizeRel(newArg);
  if (oldRel.startsWith("../") || newRel.startsWith("../")) {
    throw new Error("paths must stay inside the repo");
  }
  if (!existsSync(path.join(repoRoot, oldRel))) throw new Error(`missing ${oldRel}`);
  if (existsSync(path.join(repoRoot, newRel))) throw new Error(`exists ${newRel}`);
  const plan = [];
  const warnings = [];
  const base = path.posix.basename(oldRel);
  for (const file of await readTextFiles()) {
    const r = rewriteContent(file, oldRel, newRel);
    if (r.content !== file.content) plan.push({ rel: file.rel, ...r });
    if (!r.self) {
      const relNew = relativeFrom(file.rel, newRel);
      const bare = r.content.split("\n").filter((line) =>
        line.includes(base) && !line.includes(newRel) && !line.includes(relNew)).length;
      if (bare) warnings.push({ rel: file.rel, bare });
    }
  }
  console.log(`${dryRun ? "would move" : "move"} ${oldRel} -> ${newRel}`);
  for (const p of plan) console.log(`  edit ${p.rel} (${p.edits})`);
  for (const w of warnings) {
    console.log(`  bare-filename mentions to review: ${w.rel} (${w.bare})`);
  }
  if (dryRun) return;
  await fs.mkdir(path.dirname(path.join(repoRoot, newRel)), { recursive: true });
  await fs.rename(path.join(repoRoot, oldRel), path.join(repoRoot, newRel));
  for (const p of plan) {
    await fs.writeFile(path.join(repoRoot, p.self ? newRel : p.rel), p.content);
  }
  if (plan.some((p) => p.rel.startsWith("src/client/") && p.rel.endsWith(".ts"))) {
    console.log("client code strings changed: regenerate playground exports and run the validator");
  }
  console.log("next: npm run docs:links, then review git diff");
}

async function main(argv) {
  const [cmd, ...args] = argv;
  if (cmd === "links") process.exitCode = (await checkLinks()) ? 1 : 0;
  else if (cmd === "refs" && args[0]) await findRefs(args[0]);
  else if (cmd === "move" && args.length >= 2) {
    await moveDoc(args[0], args[1], args.includes("--dry-run"));
  } else {
    console.log("usage: docs.mjs links | refs <name-or-path> | move <old> <new> [--dry-run]");
    process.exitCode = 2;
  }
}

export { checkLinks, findRefs, moveDoc, extractLinks, resolveTarget, rewriteContent };

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  });
}
