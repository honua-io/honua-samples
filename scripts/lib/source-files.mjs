import { readdir } from "node:fs/promises";
import path from "node:path";

/** Files under `directory` with one of `extensions`, skipping the named directories; a missing directory has none. */
export async function listSourceFiles(directory, { extensions, skippedDirectories = new Set(["node_modules"]) }) {
  const found = [];
  const entries = await readdir(directory, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (skippedDirectories.has(entry.name)) continue;
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) found.push(...(await listSourceFiles(fullPath, { extensions, skippedDirectories })));
    else if (extensions.has(path.extname(entry.name))) found.push(fullPath);
  }
  return found;
}
