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

// ---------------------------------------------------------------------------
// retrieve --all / --format=md / byte-stable default
// ---------------------------------------------------------------------------

function storeWithOneClick(extra = {}) {
  return {
    sessions: [
      {
        id: "s1",
        name: "Homepage feedback",
        startedAt: "2024-01-01T00:00:00.000Z",
        clicks: [
          {
            clickId: "c1",
            tagName: "button",
            selector: "button.cta",
            component: "CtaButton",
            comment: "make this bigger",
            url: "http://localhost/",
            timestamp: "2024-01-01T00:00:01.000Z",
          },
        ],
      },
    ],
    lastRetrievedAt: null,
    ...extra,
  };
}

test("default retrieve output is byte-stable JSON for an empty store", () => {
  const cwd = tmpProject();
  const r = runCli(["retrieve"], cwd);
  expect(r.stdout).toBe('{\n  "sessions": []\n}\n');
});

test("retrieve --all ignores the read marker and returns all clicks", () => {
  const cwd = tmpProject();
  // Marker set after the click, so a plain retrieve would return nothing.
  seedStore(
    cwd,
    storeWithOneClick({ lastRetrievedAt: "2024-06-01T00:00:00.000Z" })
  );

  const plain = runCli(["retrieve"], cwd);
  expect(JSON.parse(plain.stdout)).toEqual({ sessions: [] });

  // Re-seed the marker (the plain retrieve advanced it) and use --all.
  seedStore(
    cwd,
    storeWithOneClick({ lastRetrievedAt: "2024-06-01T00:00:00.000Z" })
  );
  const all = runCli(["retrieve", "--all"], cwd);
  const out = JSON.parse(all.stdout);
  expect(out.sessions).toHaveLength(1);
  expect(out.sessions[0].clicks[0].clickId).toBe("c1");
});

test("retrieve --all still advances the read marker", () => {
  const cwd = tmpProject();
  seedStore(cwd, storeWithOneClick());
  runCli(["retrieve", "--all"], cwd);
  expect(readStore(cwd).lastRetrievedAt).not.toBe(null);
});

test("retrieve --format=md renders session name and click details", () => {
  const cwd = tmpProject();
  seedStore(cwd, storeWithOneClick());
  const r = runCli(["retrieve", "--format=md"], cwd);
  expect(r.status).toBe(0);
  expect(r.stdout).toContain("## Homepage feedback");
  expect(r.stdout).toContain("<button>");
  expect(r.stdout).toContain("button.cta");
  expect(r.stdout).toContain("make this bigger");
});

test("retrieve with an unknown format exits 1", () => {
  const cwd = tmpProject();
  const r = runCli(["retrieve", "--format=xml"], cwd);
  expect(r.status).toBe(1);
  expect(r.stderr).toContain("Unknown format");
});

// ---------------------------------------------------------------------------
// status
// ---------------------------------------------------------------------------

test("status on an empty store reports zeroes and never retrieved", () => {
  const cwd = tmpProject();
  const r = runCli(["status"], cwd);
  expect(r.status).toBe(0);
  expect(r.stdout).toContain("Sessions:            0");
  expect(r.stdout).toContain("Total clicks:        0");
  expect(r.stdout).toContain("New since retrieve:  0");
  expect(r.stdout).toContain("Last retrieved:      never");
});

test("status counts all clicks as new when never retrieved", () => {
  const cwd = tmpProject();
  seedStore(cwd, storeWithOneClick());
  const r = runCli(["status"], cwd);
  expect(r.stdout).toContain("Total clicks:        1");
  expect(r.stdout).toContain("New since retrieve:  1");
});

test("status counts only clicks after the read marker as new", () => {
  const cwd = tmpProject();
  // The single click's timestamp is before this marker → 0 new.
  seedStore(
    cwd,
    storeWithOneClick({ lastRetrievedAt: "2024-06-01T00:00:00.000Z" })
  );
  const r = runCli(["status"], cwd);
  expect(r.stdout).toContain("Total clicks:        1");
  expect(r.stdout).toContain("New since retrieve:  0");
  expect(r.stdout).toContain("Last retrieved:      2024-06-01T00:00:00.000Z");
});

// ---------------------------------------------------------------------------
// init auto-detection + gemini target
// ---------------------------------------------------------------------------

test("init with no tools suggests the detected tools and exits 1", () => {
  const cwd = tmpProject();
  fs.mkdirSync(path.join(cwd, ".claude"));
  fs.mkdirSync(path.join(cwd, ".cursor"));
  const r = runCli(["init"], cwd);
  expect(r.status).toBe(1);
  expect(r.stderr).toContain("Detected:");
  expect(r.stderr).toContain("claude");
  expect(r.stderr).toContain("cursor");
  expect(r.stderr).toContain("npx see-my-clicks init");
});

test("init with no tools and nothing detected shows the generic hint and exits 1", () => {
  const cwd = tmpProject();
  const r = runCli(["init"], cwd);
  expect(r.status).toBe(1);
  expect(r.stderr).toContain("Specify which tools");
});

test("init gemini creates GEMINI.md with see-my-clicks markers", () => {
  const cwd = tmpProject();
  const r = runCli(["init", "gemini"], cwd);
  expect(r.status).toBe(0);
  const content = fs.readFileSync(path.join(cwd, "GEMINI.md"), "utf-8");
  expect(content).toContain("<!-- see-my-clicks:start -->");
  expect(content).toContain("<!-- see-my-clicks:end -->");
});

test("init gemini twice replaces the section instead of appending a duplicate", () => {
  const cwd = tmpProject();
  runCli(["init", "gemini"], cwd);
  runCli(["init", "gemini"], cwd);
  const content = fs.readFileSync(path.join(cwd, "GEMINI.md"), "utf-8");
  const starts = content.split("<!-- see-my-clicks:start -->").length - 1;
  expect(starts).toBe(1);
});
