#!/usr/bin/env node

import { findReadableStatePath, findStateManifest } from "./state-paths.js";

const projectRoot = process.cwd();
const hasState = (await findStateManifest(projectRoot)) !== null;
const hasVisualState =
  (await findReadableStatePath(projectRoot, "visual")) !== null;

console.log(
  `Taro | state:${hasState ? "yes" : "no"} | visual:${hasVisualState ? "yes" : "no"}`
);
