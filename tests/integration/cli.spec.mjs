import { expect, test } from "@playwright/test";
import { spawnSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "../..");
const CLI = path.join(ROOT, "bin/cli.js");
const PKG_VERSION = JSON.parse(
  fs.readFileSync(path.join(ROOT, "package.json"), "utf-8")
).version;

/** Runs bin/cli.js as a child process in `cwd`, capturing stdout/stderr/status. */
function runCli(args, cwd) {
  return spawnSync(process.execPath, [CLI, ...args], {
    cwd,
    encoding: "utf-8",
  });
}

function tmpProject() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "smc-cli-"));
}

function seedStore(cwd, store) {
  const dir = path.join(cwd, ".see-my-clicks");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "clicked.json"), JSON.stringify(store));
}

function readStore(cwd) {
  return JSON.parse(
    fs.readFileSync(path.join(cwd, ".see-my-clicks", "clicked.json"), "utf-8")
  );
}

// ---------------------------------------------------------------------------
// --version / usage
// ---------------------------------------------------------------------------

test("--version prints the package version and exits 0", () => {
  const cwd = tmpProject();
  const r = runCli(["--version"], cwd);
  expect(r.status).toBe(0);
  expect(r.stdout.trim()).toBe(PKG_VERSION);
});

test("no arguments prints usage and exits 0", () => {
  const cwd = tmpProject();
  const r = runCli([], cwd);
  expect(r.status).toBe(0);
  expect(r.stdout).toContain("Usage:");
  expect(r.stdout).toContain("init");
  expect(r.stdout).toContain("retrieve");
});

// ---------------------------------------------------------------------------
// init claude (copy mode)
// ---------------------------------------------------------------------------

test("init claude creates .claude/commands/clicked.md", () => {
  const cwd = tmpProject();
  const r = runCli(["init", "claude"], cwd);
  expect(r.status).toBe(0);
  const dest = path.join(cwd, ".claude/commands/clicked.md");
  expect(fs.existsSync(dest)).toBe(true);
});

test("init claude is idempotent (second run leaves file content unchanged)", () => {
  const cwd = tmpProject();
  runCli(["init", "claude"], cwd);
  const dest = path.join(cwd, ".claude/commands/clicked.md");
  const after1 = fs.readFileSync(dest, "utf-8");

  const r2 = runCli(["init", "claude"], cwd);
  expect(r2.status).toBe(0);
  const after2 = fs.readFileSync(dest, "utf-8");
  expect(after2).toBe(after1);
});

test("init claude --action=github-issues writes the github-issues action block", () => {
  const cwd = tmpProject();
  const r = runCli(["init", "claude", "--action=github-issues"], cwd);
  expect(r.status).toBe(0);
  const content = fs.readFileSync(
    path.join(cwd, ".claude/commands/clicked.md"),
    "utf-8"
  );
  expect(content).toContain("gh issue create");
});

test("init claude with an existing file swaps the action block in place", () => {
  const cwd = tmpProject();
  runCli(["init", "claude"], cwd); // default: suggest-fixes
  const r = runCli(["init", "claude", "--action=github-issues"], cwd);
  expect(r.status).toBe(0);
  const content = fs.readFileSync(
    path.join(cwd, ".claude/commands/clicked.md"),
    "utf-8"
  );
  expect(content).toContain("gh issue create");
});

// ---------------------------------------------------------------------------
// init codex (append mode with markers)
// ---------------------------------------------------------------------------

test("init codex creates AGENTS.md with see-my-clicks markers", () => {
  const cwd = tmpProject();
  const r = runCli(["init", "codex"], cwd);
  expect(r.status).toBe(0);
  const content = fs.readFileSync(path.join(cwd, "AGENTS.md"), "utf-8");
  expect(content).toContain("<!-- see-my-clicks:start -->");
  expect(content).toContain("<!-- see-my-clicks:end -->");
});

test("init codex twice replaces the section instead of appending a duplicate", () => {
  const cwd = tmpProject();
  runCli(["init", "codex"], cwd);
  runCli(["init", "codex"], cwd);
  const content = fs.readFileSync(path.join(cwd, "AGENTS.md"), "utf-8");
  const starts = content.split("<!-- see-my-clicks:start -->").length - 1;
  expect(starts).toBe(1);
});

test("init codex preserves pre-existing AGENTS.md content", () => {
  const cwd = tmpProject();
  fs.writeFileSync(path.join(cwd, "AGENTS.md"), "# My project rules\n");
  runCli(["init", "codex"], cwd);
  const content = fs.readFileSync(path.join(cwd, "AGENTS.md"), "utf-8");
  expect(content).toContain("# My project rules");
  expect(content).toContain("<!-- see-my-clicks:start -->");
});

// ---------------------------------------------------------------------------
// init error paths
// ---------------------------------------------------------------------------

test("init without tools exits 1", () => {
  const cwd = tmpProject();
  const r = runCli(["init"], cwd);
  expect(r.status).toBe(1);
});

test("init with an unknown tool exits 1", () => {
  const cwd = tmpProject();
  const r = runCli(["init", "notatool"], cwd);
  expect(r.status).toBe(1);
  expect(r.stderr).toContain("Unknown tool");
});

test("init with an unknown action exits 1", () => {
  const cwd = tmpProject();
  const r = runCli(["init", "claude", "--action=bogus"], cwd);
  expect(r.status).toBe(1);
  expect(r.stderr).toContain("Unknown action");
});

// ---------------------------------------------------------------------------
// retrieve
// ---------------------------------------------------------------------------

test("retrieve on an empty store returns { sessions: [] }", () => {
  const cwd = tmpProject();
  const r = runCli(["retrieve"], cwd);
  expect(r.status).toBe(0);
  expect(JSON.parse(r.stdout)).toEqual({ sessions: [] });
});

test("retrieve returns new clicks, and a second retrieve is empty (read marker)", () => {
  const cwd = tmpProject();
  seedStore(cwd, {
    sessions: [
      {
        id: "s1",
        name: "Session 1",
        startedAt: "2024-01-01T00:00:00.000Z",
        clicks: [
          {
            clickId: "c1",
            tagName: "button",
            timestamp: "2024-01-01T00:00:01.000Z",
          },
        ],
      },
    ],
    lastRetrievedAt: null,
  });

  const first = runCli(["retrieve"], cwd);
  expect(first.status).toBe(0);
  const firstOut = JSON.parse(first.stdout);
  expect(firstOut.sessions).toHaveLength(1);
  expect(firstOut.sessions[0].clicks[0].clickId).toBe("c1");

  const second = runCli(["retrieve"], cwd);
  expect(second.status).toBe(0);
  expect(JSON.parse(second.stdout)).toEqual({ sessions: [] });
});

// ---------------------------------------------------------------------------
// purge
// ---------------------------------------------------------------------------

test("purge empties the store and resets the read marker", () => {
  const cwd = tmpProject();
  seedStore(cwd, {
    sessions: [
      {
        id: "s1",
        name: "Session 1",
        startedAt: "2024-01-01T00:00:00.000Z",
        clicks: [
          {
            clickId: "c1",
            tagName: "div",
            timestamp: "2024-01-01T00:00:01.000Z",
          },
        ],
      },
    ],
    lastRetrievedAt: "2024-01-02T00:00:00.000Z",
  });

  const r = runCli(["purge"], cwd);
  expect(r.status).toBe(0);
  expect(readStore(cwd)).toEqual({ sessions: [], lastRetrievedAt: null });
});

// ---------------------------------------------------------------------------
// gitignore advisory
// ---------------------------------------------------------------------------

test("gitignore advisory appears when .see-my-clicks/ is not ignored", () => {
  const cwd = tmpProject();
  fs.writeFileSync(path.join(cwd, ".gitignore"), "node_modules/\n");
  const r = runCli(["init", "claude"], cwd);
  expect(r.stdout).toContain(".see-my-clicks/");
  expect(r.stdout).toContain(".gitignore");
});

test("gitignore advisory is absent when .see-my-clicks/ is already ignored", () => {
  const cwd = tmpProject();
  fs.writeFileSync(
    path.join(cwd, ".gitignore"),
    "node_modules/\n.see-my-clicks/\n"
  );
  const r = runCli(["init", "claude"], cwd);
  expect(r.stdout).not.toContain("Consider adding");
});
