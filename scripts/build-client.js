#!/usr/bin/env node
import fs from "fs";
import path from "path";
import { fileURLToPath, pathToFileURL } from "url";
import prettier from "prettier";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

export const clientDir = path.join(ROOT, "src/client");
export const outputFile = path.join(ROOT, "src/client-source.js");

const banner =
  "// Style: ES5-compatible — no const/let/template literals/arrow functions.\n" +
  "// This file is injected raw into the browser via transformIndexHtml.\n" +
  "// AUTO-GENERATED from src/client/ — do not edit directly.\n" +
  "// Run: npm run build:client\n";

/**
 * Concatenates every module in src/client/ (sorted) into a single
 * IIFE-wrapped source string and formats it with Prettier so the result
 * matches the committed src/client-source.js byte-for-byte.
 *
 * Returns the formatted string; writes nothing. Use writeClientSource() to
 * persist it. Async because Prettier v3's format() is async.
 */
export async function buildClientSource() {
  const files = fs
    .readdirSync(clientDir)
    .filter((f) => f.endsWith(".js"))
    .sort();

  const content = files
    .map((f) => {
      const code = fs.readFileSync(path.join(clientDir, f), "utf-8");
      return (
        "  // ── " +
        f +
        " " +
        "─".repeat(Math.max(0, 60 - f.length)) +
        "\n\n" +
        code
          .split("\n")
          .map((line) => (line ? "  " + line : line))
          .join("\n")
      );
    })
    .join("\n\n");

  const raw = banner + "(function () {\n" + content + "\n})();\n";

  // Format with Prettier using the same config CI uses, so buildClientSource()
  // output is comparable to the committed file. filepath drives config + parser
  // resolution exactly like `prettier --write src/client-source.js`.
  const config = await prettier.resolveConfig(outputFile);
  const formatted = await prettier.format(raw, {
    ...config,
    filepath: outputFile,
  });

  return { source: formatted, fileCount: files.length };
}

/** Builds and writes src/client-source.js, returning the file count. */
export async function writeClientSource() {
  const { source, fileCount } = await buildClientSource();
  fs.writeFileSync(outputFile, source);
  return fileCount;
}

// CLI entry: only run when invoked directly, not when imported by tests.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const fileCount = await writeClientSource();
  console.log("Built client-source.js from " + fileCount + " files");
}
