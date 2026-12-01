import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { chromium } from "playwright";

import { validateReportData } from "../../dist/report/schema.js";
import { reportAssets, serveReport } from "../../dist/report/server.js";

export async function readExport(output) {
  return validateReportData(
    JSON.parse(await readFile(join(output, "data.json"), "utf8"))
  );
}

export async function visitReport(
  output,
  inspect,
  { base = "/", hash = "" } = {}
) {
  const assets = await reportAssets(output);
  const { server, url } = await serveReport(output, assets, 0, base);
  let browser;
  try {
    browser = await chromium.launch();
    const page = await browser.newPage({
      permissions: ["clipboard-read", "clipboard-write"],
      viewport: { width: 1360, height: 1024 },
      reducedMotion: "reduce",
    });
    page.setDefaultTimeout(5_000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      if (
        message.type() === "error" &&
        !message.text().includes("Failed to load resource")
      )
        errors.push(message.text());
    });
    await page.route("**/*", async (route) => {
      const request = new URL(route.request().url());
      if (
        request.origin !== new URL(url).origin ||
        !request.pathname.startsWith(base)
      ) {
        errors.push(`Request outside report folder: ${request}`);
        await route.abort();
      } else {
        await route.continue();
      }
    });
    const started = performance.now();
    await page.goto(url + hash);
    await inspect(page, { url, started });
    assert.deepEqual(errors, [], "Unexpected browser errors or requests");
  } finally {
    try {
      await browser?.close();
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  }
}
