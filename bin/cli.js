#!/usr/bin/env node

import fs from "fs";
import path from "path";
import * as sveltekitPatch from "./patches/sveltekit.js";
import {
  readData,
  writeData,
  ensureOutputFile,
  emptyStore,
  countTotalClicks,
} from "../src/store.js";

const __dirname = import.meta.dirname;
const INSTRUCTIONS_DIR = path.resolve(__dirname, "..", "instructions");

const START_MARKER = "<!-- see-my-clicks:start -->";
const END_MARKER = "<!-- see-my-clicks:end -->";
const ACTION_START = "<!-- action:start -->";
const ACTION_END = "<!-- action:end -->";

// ── Action presets ──────────────────────────────────────────────────

const ACTIONS = {
  "suggest-fixes": `4. If comments are present, suggest concrete fixes based on the component, selector, and comment. Group related clicks (same component, same page, same concern) together. Respect session boundaries — each session is a separate batch of feedback.

5. If no comments are present on any click, present the element info and ask the user what they'd like to do with it.`,

  "github-issues": `4. For each captured click that has a comment, create a GitHub issue using \`gh issue create\`. Set the title from the comment and include in the body:
   - The element selector and tag
   - The component name and source file (if detected)
   - The page URL
   - The user's comment verbatim
   Group related clicks into a single issue where it makes sense. Respect session boundaries — each session is a separate batch of feedback.

5. If no comments are present on any click, present the element info and ask the user what they'd like to do with it.`,

  "just-report": `4. Present all captured click information clearly, grouped by session. Do not take any action — just report what was clicked and any comments the user left.`,
};

// ── Tool definitions ────────────────────────────────────────────────

const TOOLS = {
  claude: {
    label: "Claude Code",
    src: "claude.md",
    dest: ".claude/commands/clicked.md",
    mode: "copy",
  },
  codex: {
    label: "Codex CLI",
    src: "codex.md",
    dest: "AGENTS.md",
    mode: "append",
  },
  cursor: {
    label: "Cursor",
    src: "cursor.md",
    dest: ".cursor/rules/see-my-clicks.mdc",
    mode: "copy",
  },
  windsurf: {
    label: "Windsurf",
    src: "windsurf.md",
    dest: ".windsurfrules",
    mode: "append",
  },
  copilot: {
    label: "GitHub Copilot",
    src: "copilot.md",
    dest: ".github/copilot-instructions.md",
    mode: "append",
  },
  gemini: {
    label: "Gemini CLI",
    src: "gemini.md",
    dest: "GEMINI.md",
    mode: "append",
  },
};

// Maps a tool key to the config path(s) whose presence in the project signals
// that tool is in use. Used by init auto-detection when no tools are passed.
const TOOL_DETECTION = {
  claude: [".claude"],
  codex: ["AGENTS.md"],
  cursor: [".cursor"],
  windsurf: [".windsurfrules"],
  copilot: [".github/copilot-instructions.md"],
  gemini: ["GEMINI.md", ".gemini"],
};

function detectTools(cwd) {
  const found = [];
  for (const [key, paths] of Object.entries(TOOL_DETECTION)) {
    if (paths.some((p) => fs.existsSync(path.resolve(cwd, p)))) {
      found.push(key);
    }
  }
  return found;
}

// ── Helpers ─────────────────────────────────────────────────────────

function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function readTemplate(tool, actionKey) {
  const src = path.join(INSTRUCTIONS_DIR, tool.src);
  let content = fs.readFileSync(src, "utf-8");

  if (actionKey && ACTIONS[actionKey]) {
    const re = new RegExp(
      `${escapeRegex(ACTION_START)}[\\s\\S]*?${escapeRegex(ACTION_END)}`
    );
    content = content.replace(
      re,
      `${ACTION_START}\n${ACTIONS[actionKey]}\n${ACTION_END}`
    );
  }

  return content;
}

function installCopy(tool, actionKey) {
  const dest = path.resolve(process.cwd(), tool.dest);
  const destDir = path.dirname(dest);

  if (!fs.existsSync(destDir)) fs.mkdirSync(destDir, { recursive: true });

  if (fs.existsSync(dest)) {
    const existing = fs.readFileSync(dest, "utf-8");
    if (existing.includes(ACTION_START)) {
      // Update just the action section in an existing file
      const re = new RegExp(
        `${escapeRegex(ACTION_START)}[\\s\\S]*?${escapeRegex(ACTION_END)}`
      );
      const content = readTemplate(tool, actionKey);
      const actionMatch = content.match(re);
      if (actionMatch) {
        fs.writeFileSync(dest, existing.replace(re, actionMatch[0]));
        console.log(`  Updated action in ${tool.dest}`);
        return;
      }
    }
    console.log(`  ${tool.dest} already exists, skipping.`);
    return;
  }

  fs.writeFileSync(dest, readTemplate(tool, actionKey));
  console.log(`  Created ${tool.dest}`);
}

function installAppend(tool, actionKey) {
  const content = readTemplate(tool, actionKey);
  const dest = path.resolve(process.cwd(), tool.dest);
  const destDir = path.dirname(dest);

  if (!fs.existsSync(destDir)) fs.mkdirSync(destDir, { recursive: true });

  if (fs.existsSync(dest)) {
    const existing = fs.readFileSync(dest, "utf-8");
    if (existing.includes(START_MARKER)) {
      const re = new RegExp(
        `${escapeRegex(START_MARKER)}[\\s\\S]*?${escapeRegex(END_MARKER)}`
      );
      fs.writeFileSync(dest, existing.replace(re, content.trim()));
      console.log(`  Updated see-my-clicks section in ${tool.dest}`);
      return;
    }
    fs.appendFileSync(dest, "\n\n" + content.trim() + "\n");
    console.log(`  Appended to ${tool.dest}`);
  } else {
    fs.writeFileSync(dest, content.trim() + "\n");
    console.log(`  Created ${tool.dest}`);
  }
}

function install(key, actionKey) {
  const tool = TOOLS[key];
  if (tool.mode === "copy") installCopy(tool, actionKey);
  else installAppend(tool, actionKey);
}

// ── SSR framework patching ──────────────────────────────────────────

// Framework patch modules live in bin/patches/. Each exports detect() and patch().
const frameworkPatches = [sveltekitPatch];

function detectSSRFramework() {
  for (const mod of frameworkPatches) {
    const result = mod.detect();
    if (result) return result;
  }
  return null;
}

// ── Retrieve & Purge ────────────────────────────────────────────────

const OUTPUT_FILE = path.resolve(process.cwd(), ".see-my-clicks/clicked.json");

// Returns sessions containing only the clicks that should be retrieved.
// With { all: true } the read marker is ignored and every click is returned.
function selectNewClicks(store, { all } = {}) {
  const marker = all ? null : store.lastRetrievedAt || null;
  const filtered = [];
  for (const session of store.sessions) {
    const newClicks = marker
      ? session.clicks.filter((c) => c.timestamp > marker)
      : session.clicks;
    if (newClicks.length > 0) {
      filtered.push({ ...session, clicks: newClicks });
    }
  }
  return filtered;
}

// Renders retrieved sessions as human-readable Markdown.
function formatMarkdown(sessions) {
  if (sessions.length === 0) return "_No new clicks._\n";
  let out = "";
  for (const session of sessions) {
    out += `## ${session.name || session.id}\n\n`;
    for (const click of session.clicks) {
      out += `- **<${click.tagName}>** \`${click.selector}\`\n`;
      if (click.component) out += `  - Component: ${click.component}\n`;
      if (click.url) out += `  - URL: ${click.url}\n`;
      if (click.comment) out += `  - Comment: ${click.comment}\n`;
    }
    out += "\n";
  }
  return out;
}

function handleRetrieve(options = {}) {
  ensureOutputFile(OUTPUT_FILE);
  const store = readData(OUTPUT_FILE);
  const filtered = selectNewClicks(store, options);

  // Update the read marker (advances even with --all, matching prior behavior)
  store.lastRetrievedAt = new Date().toISOString();
  writeData(OUTPUT_FILE, store);

  if (options.format === "md") {
    process.stdout.write(formatMarkdown(filtered));
  } else {
    // Default JSON output — kept byte-identical for instruction templates.
    process.stdout.write(
      JSON.stringify({ sessions: filtered }, null, 2) + "\n"
    );
  }
}

function handleStatus() {
  ensureOutputFile(OUTPUT_FILE);
  const store = readData(OUTPUT_FILE);
  const marker = store.lastRetrievedAt || null;
  const total = countTotalClicks(store);
  let newCount = 0;
  for (const session of store.sessions) {
    newCount += marker
      ? session.clicks.filter((c) => c.timestamp > marker).length
      : session.clicks.length;
  }

  const lines = [
    "see-my-clicks status",
    `  Sessions:            ${store.sessions.length}`,
    `  Total clicks:        ${total}`,
    `  New since retrieve:  ${newCount}`,
    `  Last retrieved:      ${marker || "never"}`,
  ];
  process.stdout.write(lines.join("\n") + "\n");
}

function handlePurge() {
  ensureOutputFile(OUTPUT_FILE);
  writeData(OUTPUT_FILE, emptyStore());
  process.stderr.write("Purged all click data.\n");
}

// ── Main ────────────────────────────────────────────────────────────

const args = process.argv.slice(2);

if (args[0] === "--version" || args[0] === "-v") {
  const pkg = JSON.parse(
    fs.readFileSync(path.resolve(__dirname, "..", "package.json"), "utf-8")
  );
  console.log(pkg.version);
  process.exit(0);
}

if (args[0] === "status") {
  handleStatus();
  process.exit(0);
}

if (args[0] === "retrieve") {
  const all = args.includes("--all");
  const formatArg = args.find((a) => a.startsWith("--format="));
  const format = formatArg ? formatArg.split("=")[1] : "json";
  if (format !== "json" && format !== "md") {
    console.error(`Unknown format: ${format}\nAvailable: json, md`);
    process.exit(1);
  }
  handleRetrieve({ all, format });
  process.exit(0);
}

if (args[0] === "purge") {
  handlePurge();
  process.exit(0);
}

if (args[0] !== "init") {
  console.log(`see-my-clicks — Alt+Click elements to capture info for AI coding assistants

Usage:
  npx see-my-clicks init [tools...] [--action=<preset>]
  npx see-my-clicks retrieve [--all] [--format=md]
  npx see-my-clicks status
  npx see-my-clicks purge

Commands:
  init        Install AI tool instructions
  retrieve    Get new clicks since last retrieve (JSON to stdout)
  status      Show a summary of captured and new clicks
  purge       Delete all click data and reset read marker

Retrieve flags:
  --all           Return all clicks, ignoring the read marker
  --format=md     Human-readable Markdown instead of JSON

Tools:
  claude      Claude Code (.claude/commands/clicked.md)
  codex       Codex CLI (appends to AGENTS.md)
  cursor      Cursor (.cursor/rules/see-my-clicks.mdc)
  windsurf    Windsurf (appends to .windsurfrules)
  copilot     GitHub Copilot (appends to .github/copilot-instructions.md)
  gemini      Gemini CLI (appends to GEMINI.md)
  all         All of the above

Actions:
  --action=suggest-fixes    Suggest code fixes (default)
  --action=github-issues    Create GitHub issues
  --action=just-report      Just report clicks, no action

Examples:
  npx see-my-clicks init claude
  npx see-my-clicks init claude cursor --action=github-issues
  npx see-my-clicks init all --action=github-issues

Setup:
  1. npm install -D see-my-clicks
  2. Add to vite.config:
     import { seeMyClicks } from 'see-my-clicks'
     export default defineConfig({ plugins: [seeMyClicks()] })
  3. npx see-my-clicks init claude   (or whichever tool you use)
  4. Alt+Click elements in the browser, then say "check my clicks"
`);
  process.exit(0);
}

// Parse --action flag
const actionArg = args.find((a) => a.startsWith("--action="));
const actionKey = actionArg ? actionArg.split("=")[1] : "suggest-fixes";
const toolArgs = args.slice(1).filter((a) => !a.startsWith("--"));

if (toolArgs.length === 0) {
  const detected = detectTools(process.cwd());
  if (detected.length > 0) {
    console.error(
      `Detected: ${detected.join(", ")} — run: npx see-my-clicks init ${detected.join(" ")}`
    );
  } else {
    console.error(
      "Specify which tools to install for, e.g.: npx see-my-clicks init claude\n" +
        "Run `npx see-my-clicks` for the full list."
    );
  }
  process.exit(1);
}

if (!ACTIONS[actionKey]) {
  console.error(
    `Unknown action: ${actionKey}\n` +
      "Available: " +
      Object.keys(ACTIONS).join(", ")
  );
  process.exit(1);
}

const invalid = toolArgs.filter((t) => t !== "all" && !TOOLS[t]);
if (invalid.length) {
  console.error(`Unknown tool(s): ${invalid.join(", ")}\n`);
  console.error("Available: " + Object.keys(TOOLS).join(", ") + ", all");
  process.exit(1);
}

const keys = toolArgs.includes("all")
  ? Object.keys(TOOLS)
  : toolArgs.filter((t) => TOOLS[t]);

console.log(`Installing see-my-clicks instructions (action: ${actionKey}):\n`);
for (const key of keys) {
  install(key, actionKey);
}

// Auto-patch SSR frameworks that bypass transformIndexHtml
const framework = detectSSRFramework();
if (framework === "sveltekit") {
  console.log();
  sveltekitPatch.patch();
}

// Advisory: check if .see-my-clicks/ is in the consumer's .gitignore
const gitignorePath = path.resolve(process.cwd(), ".gitignore");
const smcPattern = ".see-my-clicks/";

try {
  if (fs.existsSync(gitignorePath)) {
    const content = fs.readFileSync(gitignorePath, "utf-8");
    if (!content.includes(smcPattern) && !content.includes(".see-my-clicks")) {
      console.log(
        "\nNote: Consider adding '.see-my-clicks/' to your .gitignore " +
          "to prevent captured click data from being committed."
      );
    }
  } else {
    console.log(
      "\nNote: No .gitignore found. Consider creating one with " +
        "'.see-my-clicks/' to prevent captured click data from being committed."
    );
  }
} catch (_err) {
  // Best-effort check; don't fail init over gitignore
}

console.log(
  '\nDone! Alt+Click elements in the browser, then say "check my clicks".'
);
