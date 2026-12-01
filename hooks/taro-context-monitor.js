#!/usr/bin/env node

import { readdir, readFile } from "node:fs/promises";

import { findReadableStatePath, findStateManifest } from "./state-paths.js";

async function readJson(path) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch {
    return null;
  }
}

async function readDirectory(path) {
  try {
    return await readdir(path);
  } catch {
    return [];
  }
}

const projectRoot = process.cwd();
const manifest = await findStateManifest(projectRoot);
const profiles = await readJson(
  (await findReadableStatePath(projectRoot, "profile", "packages.json")) ?? ""
);
const legacyConventions =
  manifest || profiles
    ? null
    : await readJson(
        (await findReadableStatePath(projectRoot, "conventions.json")) ?? ""
      );
const visualArtifacts = await readDirectory(
  (await findReadableStatePath(projectRoot, "visual")) ?? ""
);

const packageCount =
  profiles?.packages && typeof profiles.packages === "object"
    ? Object.keys(profiles.packages).length
    : 0;
const importStyle =
  typeof profiles?.packages?.["."]?.importStyle?.value === "string"
    ? profiles.packages["."].importStyle.value
    : typeof legacyConventions?.importStyle === "string"
      ? legacyConventions.importStyle
      : "unlearned";

console.log(
  `[taro] context: packages=${packageCount}; importStyle=${importStyle}; visualArtifacts=${visualArtifacts.length}`
);
