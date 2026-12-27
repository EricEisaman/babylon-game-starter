import { spawn } from "node:child_process";
import { readdirSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

export const COVERAGE_FLOORS = Object.freeze({
  lines: 78,
  branches: 68,
  functions: 90
});

const DEFAULT_TEST_DIRECTORY = fileURLToPath(new URL(".", import.meta.url));

export function parseTestRunnerArgs(args = []) {
  const parsed = {
    coverage: false,
    help: false,
    filters: [],
    error: null
  };
  for (const arg of args) {
    if (arg === "--coverage") {
      parsed.coverage = true;
    } else if (arg === "--help" || arg === "-h") {
      parsed.help = true;
    } else if (arg.startsWith("-")) {
      parsed.error = `Unknown test runner option: ${arg}`;
      return Object.freeze({ ...parsed, filters: Object.freeze(parsed.filters) });
    } else {
      parsed.filters.push(arg);
    }
  }
  return Object.freeze({ ...parsed, filters: Object.freeze(parsed.filters) });
}

export function discoverTestFiles(directory = DEFAULT_TEST_DIRECTORY) {
  return Object.freeze(
    readdirSync(directory)
      .filter((name) => name.endsWith(".test.mjs"))
      .sort((left, right) => left.localeCompare(right))
  );
}

export function selectTestFiles(names, filters = []) {
  if (filters.length === 0) {
    return Object.freeze([...names]);
  }
  return Object.freeze(
    names.filter((name) => filters.some((filter) => name.includes(filter)))
  );
}

export function buildTestCommand({ coverage = false, files }) {
  if (!Array.isArray(files) || files.length === 0) {
    throw new TypeError("At least one release test file is required.");
  }
  return Object.freeze({
    command: process.execPath,
    args: Object.freeze([
      ...(coverage ? ["--experimental-test-coverage"] : []),
      "--test",
      ...files.map((name) => `scripts/release-feature/${name}`)
    ])
  });
}

export function parseCoverageSummary(output) {
  if (typeof output !== "string") {
    throw new TypeError("Coverage output must be a string.");
  }
  const summaryMatch =
    /all files\s*\|\s*([\d.]+)\s*\|\s*([\d.]+)\s*\|\s*([\d.]+)/.exec(output);
  if (!summaryMatch) {
    return null;
  }
  const files = [];
  const rowPattern =
    /^\S?\s*([A-Za-z0-9._-]+\.mjs)\s*\|\s*([\d.]+)\s*\|\s*([\d.]+)\s*\|\s*([\d.]+)/gm;
  for (const match of output.matchAll(rowPattern)) {
    files.push(
      Object.freeze({
        file: match[1],
        lines: Number(match[2]),
        branches: Number(match[3]),
        functions: Number(match[4])
      })
    );
  }
  return Object.freeze({
    lines: Number(summaryMatch[1]),
    branches: Number(summaryMatch[2]),
    functions: Number(summaryMatch[3]),
    files: Object.freeze(files)
  });
}

export function coverageFailures(summary, floors = COVERAGE_FLOORS) {
  if (summary === null) {
    return Object.freeze(["coverage summary was not found"]);
  }
  const failures = [];
  for (const metric of ["lines", "branches", "functions"]) {
    if (summary[metric] < floors[metric]) {
      failures.push(
        `${metric} coverage ${summary[metric].toFixed(2)}% is below ${floors[metric]}%`
      );
    }
  }
  return Object.freeze(failures);
}

function usage() {
  return [
    "Usage: npm run test:release -- [--coverage] [test-name-filter ...]",
    "",
    "Examples:",
    "  npm run test:release",
    "  npm run test:release -- sync-prs",
    "  npm run test:release:coverage",
    ""
  ].join("\n");
}

export async function runTestRunner(options = {}) {
  const stdout = options.stdout ?? process.stdout;
  const stderr = options.stderr ?? process.stderr;
  const spawnImpl = options.spawnImpl ?? spawn;
  const parsed = parseTestRunnerArgs(options.args ?? []);

  if (parsed.help) {
    stdout.write(usage());
    return 0;
  }
  if (parsed.error) {
    stderr.write(`${parsed.error}\n${usage()}`);
    return 2;
  }

  const discovered = discoverTestFiles(options.directory);
  const selected = selectTestFiles(discovered, parsed.filters);
  if (selected.length === 0) {
    stderr.write(
      `No release test files matched: ${parsed.filters.join(", ")}\n`
    );
    return 2;
  }

  const { command, args } = buildTestCommand({
    coverage: parsed.coverage,
    files: selected
  });

  const result = await new Promise((resolve) => {
    let output = "";
    let settled = false;
    const finish = (value) => {
      if (!settled) {
        settled = true;
        resolve(value);
      }
    };
    let child;
    try {
      const env = { ...process.env };
      delete env.NODE_TEST_CONTEXT;
      child = spawnImpl(command, args, {
        cwd: options.cwd ?? process.cwd(),
        env,
        shell: false,
        stdio: ["ignore", "pipe", "pipe"]
      });
    } catch (error) {
      finish({ code: 1, output, error });
      return;
    }
    child.stdout.on("data", (chunk) => {
      const text = chunk.toString();
      output += text;
      stdout.write(text);
    });
    child.stderr.on("data", (chunk) => {
      const text = chunk.toString();
      output += text;
      stderr.write(text);
    });
    child.on("error", (error) => finish({ code: 1, output, error }));
    child.on("close", (code) => finish({ code: code ?? 1, output }));
  });

  if (result.error) {
    stderr.write(`Unable to start release tests: ${result.error.message}\n`);
    return 1;
  }
  if (result.code !== 0) {
    return result.code;
  }
  if (!parsed.coverage) {
    return 0;
  }

  const summary = parseCoverageSummary(result.output);
  const failures = coverageFailures(summary);
  if (summary !== null) {
    stdout.write(
      `Release coverage gate: lines ${summary.lines.toFixed(2)}% >= ${COVERAGE_FLOORS.lines}%, ` +
        `branches ${summary.branches.toFixed(2)}% >= ${COVERAGE_FLOORS.branches}%, ` +
        `functions ${summary.functions.toFixed(2)}% >= ${COVERAGE_FLOORS.functions}%\n`
    );
    const weakest = [...summary.files]
      .sort((left, right) => left.lines - right.lines)
      .slice(0, 5);
    if (weakest.length > 0) {
      stdout.write(
        `Weakest line coverage: ${weakest
          .map((file) => `${file.file} ${file.lines.toFixed(2)}%`)
          .join(", ")}\n`
      );
    }
  }
  if (failures.length > 0) {
    stderr.write(`Release coverage gate failed: ${failures.join("; ")}\n`);
    return 1;
  }
  return 0;
}

const invokedPath = process.argv[1]
  ? pathToFileURL(process.argv[1]).href
  : null;
if (invokedPath === import.meta.url) {
  process.exitCode = await runTestRunner({ args: process.argv.slice(2) });
}
