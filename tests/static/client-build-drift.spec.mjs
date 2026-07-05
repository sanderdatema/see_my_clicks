import { expect, test } from "@playwright/test";
import fs from "fs";
import {
  buildClientSource,
  outputFile,
} from "../../scripts/build-client.js";

/**
 * Guards against drift between the generated src/client-source.js and its
 * source modules in src/client/. Fails when someone edits the generated file
 * directly or forgets to run `npm run build:client` after changing a module.
 *
 * Reads nothing but the committed file and rebuilds in-memory — writes nothing.
 */
test("committed client-source.js matches the build output of src/client/", async () => {
  const committed = fs.readFileSync(outputFile, "utf-8");
  const { source: rebuilt } = await buildClientSource();

  expect(rebuilt).toBe(committed);
});
