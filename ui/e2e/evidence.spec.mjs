import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  cp,
  mkdir,
  readFile,
  readdir,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { readExport, visitReport } from "./browser.mjs";

const repo = fileURLToPath(new URL("../../", import.meta.url));
const run = promisify(execFile);
const screens = [
  ["overview", "Where are we?"],
  ["patterns", "What costs us most?"],
  ["files", "What do I fix today?"],
  ["rules", "What stops it coming back?"],
  ["trend", "Is it working?"],
];
const num = (value) =>
  new Intl.NumberFormat("en", { maximumFractionDigits: 1 }).format(value);
const jsonl = async (path) =>
  (await readFile(path, "utf8"))
    .trim()
    .split("\n")
    .filter(Boolean)
    .map(JSON.parse);
const jsonlText = (rows) =>
  rows.map((row) => JSON.stringify(row)).join("\n") + "\n";
const runCli = (root, ...args) =>
  run(process.execPath, [join(repo, "dist/index.js"), ...args], { cwd: root });

async function writeScaleStore(source, root) {
  await mkdir(join(root, ".taro", "grades"), { recursive: true });
  await cp(join(source, "package.json"), join(root, "package.json"));
  const grades = join(root, ".taro", "grades");
  const from = join(source, ".taro", "grades");
  const originalFiles = await jsonl(join(from, "files.jsonl"));
  const originalRuns = await jsonl(join(from, "runs.jsonl"));
  const originalSnapshots = await jsonl(join(from, "snapshots.jsonl"));
  const files = [];
  const snapshots = [];
  const sampleCode = new Map(
    await Promise.all(
      originalFiles.map(async (file) => [
        file.testFile,
        await readFile(join(source, file.testFile)),
      ])
    )
  );
  for (let offset = 0; offset < 1500; offset += 100) {
    await Promise.all(
      Array.from({ length: 100 }, async (_, index) => {
        const i = offset + index;
        const original = originalFiles[i % originalFiles.length];
        const fileId = i.toString(16).padStart(12, "0");
        const folder = `src/group-${Math.floor(i / 50)}`;
        const testFile = `${folder}/test-${i}.test.tsx`;
        await mkdir(join(root, folder), { recursive: true });
        await writeFile(
          join(root, testFile),
          sampleCode.get(original.testFile)
        );
        files.push({ ...original, fileId, testFile });
        const history = originalSnapshots.filter(
          (snapshot) => snapshot.fileId === original.fileId
        );
        for (const [j, snapshot] of history.entries()) {
          snapshots.push({
            ...snapshot,
            fileId,
            snapshotId: (i * 5 + j).toString(16).padStart(16, "0"),
          });
        }
      })
    );
  }
  const runs = Array.from({ length: 60 }, (_, i) => {
    const entry = originalRuns[i % originalRuns.length];
    return {
      ...entry,
      files: 1500,
      runId: randomUUID(),
      createdAt: new Date(Date.UTC(2026, 0, 1 + i)).toISOString(),
    };
  });
  await Promise.all([
    cp(
      join(source, ".taro", "manifest.json"),
      join(root, ".taro", "manifest.json")
    ),
    writeFile(join(grades, "files.jsonl"), jsonlText(files)),
    writeFile(join(grades, "snapshots.jsonl"), jsonlText(snapshots)),
    writeFile(join(grades, "runs.jsonl"), jsonlText(runs)),
  ]);
}

function panel(page) {
  return page.getByRole("tabpanel");
}

async function tabTo(page, target) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await target.evaluate((node) => node === document.activeElement))
      return;
    await page.keyboard.press("Tab");
  }
  throw new Error(`Keyboard did not reach ${await target.innerText()}`);
}

export async function auditEvidence(root, directory) {
  const output = join(directory, "evidence");
  const scale = join(directory, "scale");
  const largeOutput = join(directory, "large-report");
  const history = join(root, ".taro", "grades");
  const runLog = join(history, "runs.jsonl");
  const rows = await jsonl(runLog);
  const screenshots = process.env.TARO_EVIDENCE_SCREENSHOTS;
  if (screenshots) await mkdir(screenshots, { recursive: true });

  // Capture the unmodified history export first. Use a temporary variation to
  // exercise a rubric boundary that the fixed-rubric fixture cannot emit.
  await runCli(root, "report", "--output", output);
  const data = await readExport(output);
  const counters = { A: 0, B: 0, C: 0, D: 0, F: 0 };
  const snapshots = await jsonl(join(history, "snapshots.jsonl"));
  snapshots.sort(
    (a, b) =>
      a.createdAt.localeCompare(b.createdAt) ||
      a.snapshotId.localeCompare(b.snapshotId)
  );
  const latest = [
    ...new Map(snapshots.map((row) => [row.fileId, row])).values(),
  ];
  for (const row of latest) ++counters[row.grade];
  const scores = latest.map((row) => row.overall).sort((a, b) => a - b);
  const clean = latest.filter((row) =>
    row.reasons.every((reason) => reason.impact !== "negative")
  ).length;
  assert.equal(data.summary.gradedCount, latest.length);
  assert.equal(
    data.summary.mean,
    scores.reduce((sum, score) => sum + score, 0) / scores.length
  );
  assert.equal(
    data.summary.median,
    (scores[Math.floor((scores.length - 1) / 2)] +
      scores[Math.floor(scores.length / 2)]) /
      2
  );
  assert.equal(data.summary.cleanCount, clean);
  assert.deepEqual(data.summary.gradeCounts, counters);
  assert.equal(data.summary.sourceLines, rows.at(-1).sourceLines);
  assert.deepEqual(
    data.runs.map(({ mean, files }) => ({ mean, files })),
    rows.map(({ mean, files }) => ({ mean, files }))
  );
  const evidence = await readFile(join(output, "index.html"), "utf8");
  assert.doesNotMatch(evidence, /\b(?:src|href)\s*=\s*["'](?:https?:)?\/\//iu);
  const legacy = await runCli(
    root,
    "report",
    "--output",
    join(directory, "report.html")
  ).then(
    () => null,
    (error) => error
  );
  assert.equal(legacy?.code, 2);
  assert.match(legacy.stderr, /now writes a folder/u);

  for (const base of ["/", "/some/nested/path/"]) {
    await visitReport(
      output,
      async (page, { url }) => {
        await panel(page)
          .getByRole("heading", { name: screens[0][1], exact: true })
          .waitFor();
        for (const [id, title] of screens) {
          await page.goto(`${url}#screen-${id}`);
          await panel(page)
            .getByRole("heading", { name: title, exact: true })
            .waitFor();
          await page.reload();
          await panel(page)
            .getByRole("heading", { name: title, exact: true })
            .waitFor();
          assert.equal(new URL(page.url()).hash, `#screen-${id}`);
          if (base === "/" && screenshots)
            await page.screenshot({
              path: join(screenshots, id + ".png"),
              fullPage: true,
            });
        }
        await page.goto(url + "#screen-overview");
        for (const [title, value] of [
          ["Tests graded", latest.length],
          ["Mean score", data.summary.mean],
          ["Median score", data.summary.median],
          ["Files at A", counters.A],
          ["Clean files", clean],
        ]) {
          assert.equal(
            await panel(page)
              .locator("dt")
              .getByText(title, { exact: true })
              .locator("..")
              .locator("dd")
              .first()
              .textContent(),
            num(value)
          );
        }
        const tabs = page.getByRole("tablist");
        const overview = tabs.getByRole("tab", { name: screens[0][1] });
        await overview.focus();
        await page.keyboard.press("ArrowRight");
        const patterns = panel(page);
        await patterns.getByRole("heading", { name: screens[1][1] }).waitFor();
        const ranked = patterns.getByRole("listbox", {
          name: "Ranked patterns",
        });
        const order = () =>
          ranked
            .getByRole("option")
            .evaluateAll((nodes) => nodes.map((node) => node.dataset.pattern));
        const byPoints = await order();
        const expected = (by, other) =>
          [...data.patterns]
            .filter(({ files }) => files > 0)
            .sort(
              (a, b) =>
                b[by] - a[by] ||
                b[other] - a[other] ||
                a.code.localeCompare(b.code)
            )
            .map(({ code }) => code);
        assert.deepEqual(byPoints, expected("points", "files"));
        await patterns
          .getByRole("radio", { name: "Files", exact: true })
          .click();
        const byFiles = await order();
        assert.deepEqual(byFiles, expected("files", "points"));
        assert.notDeepEqual(byFiles, byPoints);
        const preview = patterns.getByRole("button", {
          name: "Preview the rule",
        });
        await tabTo(page, preview);
        await page.keyboard.press("Enter");
        const dialog = page.getByRole("dialog", { name: "Rule for agents" });
        await dialog.waitFor();
        assert.match(
          await dialog.locator("pre").innerText(),
          /Found in \d+ of \d+ test files/u
        );
        for (const key of ["Tab", "Tab", "Shift+Tab"]) {
          await page.keyboard.press(key);
          assert.equal(
            await dialog.evaluate((node) =>
              node.contains(document.activeElement)
            ),
            true
          );
        }
        await page.keyboard.press("Escape");
        await dialog.waitFor({ state: "hidden" });
        assert.equal(
          await preview.evaluate((node) => node === document.activeElement),
          true
        );
        const selected = byPoints[0];
        const expectedFiles = data.files
          .filter((file) =>
            file.reasons.some(
              (reason) =>
                reason.code === selected && reason.impact === "negative"
            )
          )
          .sort(
            (a, b) =>
              b.points - a.points || a.testFile.localeCompare(b.testFile)
          );
        await page.keyboard.press("Tab");
        await page.keyboard.press("Enter");
        await panel(page)
          .getByRole("heading", { name: screens[2][1] })
          .waitFor();
        assert.equal(new URL(page.url()).hash, "#screen-files");
        const fileTable = panel(page).getByRole("table", {
          name: "Graded test files",
        });
        assert.equal(
          await fileTable.locator("tbody").count(),
          expectedFiles.length
        );
        const top = expectedFiles[0];
        await fileTable
          .getByRole("button", { name: top.testFile, exact: true })
          .click();
        const detail = panel(page).getByRole("region", {
          name: "File details",
        });
        await detail
          .getByRole("heading", { name: "Scoring reasons" })
          .waitFor();
        await detail
          .getByText(/\d+ of \d+/u)
          .first()
          .waitFor();
        const primaryCopy = panel(page).getByRole("button", {
          name: "Copy fix brief for the top file",
        });
        await tabTo(page, primaryCopy);
        await page.keyboard.press("Enter");
        await page.getByText("Copied to clipboard").first().waitFor();
        const brief = await page.evaluate(() => navigator.clipboard.readText());
        assert.ok(brief.includes(top.testFile));
        assert.ok(brief.includes(`taro grade ./${top.testFile}`));
        for (const reason of top.reasons.filter(
          ({ impact }) => impact === "negative"
        )) {
          assert.ok(
            brief.includes(
              data.patterns.find(({ code }) => code === reason.code).title
            ),
            reason.code
          );
          if (reason.affected !== undefined)
            assert.ok(brief.includes(`${reason.affected} of ${reason.total}`));
          if (reason.lines?.length)
            assert.ok(brief.includes(`Lines ${reason.lines.join(", ")}`));
        }
        const grade = panel(page).getByRole("combobox", { name: "Grade" });
        await grade.focus();
        await page.keyboard.press("Enter");
        await page.getByRole("listbox").waitFor();
        await page.keyboard.press("ArrowDown");
        await page.keyboard.press("Enter");
        assert.notEqual(await grade.textContent(), "All grades⌄");
        await panel(page)
          .getByRole("searchbox", { name: "Path" })
          .fill("no-matching-path");
        await panel(page).getByText("No files match your filters").waitFor();
        await page.goto(url + "#screen-trend");
        const review = panel(page).getByRole("button", {
          name: "Review rules",
        });
        await tabTo(page, review);
        await page.keyboard.press("Enter");
        const copyRules = panel(page).getByRole("button", {
          name: "Copy taro rules command",
        });
        await copyRules.waitFor();
        await tabTo(page, copyRules);
        await page.keyboard.press("Enter");
        assert.equal(
          await page.evaluate(() => navigator.clipboard.readText()),
          "taro rules"
        );
        await page.goto(url + "#screen-overview");
        const start = panel(page).getByRole("button", {
          name: "Show what to fix first",
        });
        await tabTo(page, start);
        await page.keyboard.press("Enter");
        await panel(page)
          .getByRole("heading", { name: screens[1][1] })
          .waitFor();
        const contrast = await page.evaluate(() => {
          const styles = getComputedStyle(document.documentElement);
          const luminance = (name) => {
            const hex = styles
              .getPropertyValue("--color-" + name)
              .trim()
              .slice(1);
            const rgb = (
              hex.length === 3 ? [...hex].map((c) => c + c) : hex.match(/../g)
            )
              .map((c) => parseInt(c, 16) / 255)
              .map((c) =>
                c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
              );
            return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
          };
          return [
            ["ink", "paper", 4.5],
            ["muted", "paper", 4.5],
            ["muted", "surface", 4.5],
            ["taro", "surface", 4.5],
            ["was", "surface", 4.5],
            ["surface", "taro", 4.5],
            ["control", "surface", 3],
          ].map(([a, b, minimum]) => {
            const values = [luminance(a), luminance(b)];
            return {
              a,
              b,
              minimum,
              ratio:
                (Math.max(...values) + 0.05) / (Math.min(...values) + 0.05),
            };
          });
        });
        for (const { a, b, minimum, ratio } of contrast) {
          assert.ok(
            ratio >= minimum,
            `Contrast ${a} against ${b} is ${ratio}, expected ${minimum}`
          );
        }
        if (base === "/") {
          for (const width of [390, 768, 1920]) {
            await page.setViewportSize({ width, height: 900 });
            const viewportWidth = await page.evaluate(
              () => document.documentElement.clientWidth
            );
            for (const role of ["banner", "tablist"]) {
              const bounds = await page.getByRole(role).boundingBox();
              assert.deepEqual(
                [bounds?.x, bounds?.width],
                [0, viewportWidth],
                `${role} should span the viewport at ${width}px`
              );
            }
            for (const [id, title] of screens) {
              await page.goto(url + "#screen-" + id);
              const activePanel = page.getByRole("tabpanel", {
                name: title,
                exact: true,
              });
              await activePanel
                .getByRole("heading", { name: title, exact: true })
                .waitFor();
              const bounds = await activePanel.boundingBox();
              assert.deepEqual(
                [bounds?.x, bounds?.width],
                [0, viewportWidth],
                `${id} should span the viewport at ${width}px`
              );
              const overflow = await page.evaluate(
                () =>
                  document.documentElement.scrollWidth >
                  document.documentElement.clientWidth
              );
              assert.equal(overflow, false, `${id} overflows at ${width}px`);
            }
          }
        }
        await page.emulateMedia({ media: "print" });
        for (const title of screens.map(([, label]) => label)) {
          assert.equal(
            await page.locator("h2").filter({ hasText: title }).isVisible(),
            true
          );
        }
      },
      { base }
    );
  }

  const boundary = join(directory, "rubric-change");
  try {
    await writeFile(
      runLog,
      jsonlText(
        rows.map((row, index) => ({
          ...row,
          rubricVersion: index < 2 ? 2 : row.rubricVersion,
        }))
      )
    );
    await runCli(root, "report", "--output", boundary);
  } finally {
    await writeFile(runLog, jsonlText(rows));
  }
  await visitReport(
    boundary,
    async (page) => {
      await panel(page).getByRole("heading", { name: screens[4][1] }).waitFor();
      const segments = await panel(page)
        .locator("[data-score-segment]")
        .evaluateAll((nodes) =>
          nodes.map((el) => [el.dataset.fromRubric, el.dataset.toRubric])
        );
      assert.deepEqual(segments, [
        ["2", "2"],
        ["3", "3"],
      ]);
      assert.equal(await panel(page).locator("[data-rubric-break]").count(), 1);
    },
    { hash: "#screen-trend" }
  );

  const older = join(directory, "legacy-store");
  await cp(root, older, {
    recursive: true,
    filter: (path) => !path.endsWith("/.git"),
  });
  await Promise.all(
    ["runs", "rules", "sources"].map((name) =>
      rm(join(older, ".taro", "grades", name + ".jsonl"))
    )
  );
  const noData = join(directory, "legacy-report");
  await runCli(older, "report", "--output", noData);
  await visitReport(noData, async (page, { url }) => {
    await panel(page).getByText("No suite runs yet").waitFor();
    await panel(page).getByText("No coverage file recorded").waitFor();
    await page.goto(url + "#screen-files");
    await panel(page)
      .getByText(/No Git repository/u)
      .waitFor();
    await page.goto(url + "#screen-rules");
    await panel(page).getByText("No rules in force").waitFor();
  });
  await writeFile(
    join(older, ".taro", "grades", "runs.jsonl"),
    jsonlText([rows[0]])
  );
  await runCli(older, "report", "--output", noData);
  await visitReport(
    noData,
    async (page) => {
      await panel(page).getByText("Only one suite run").waitFor();
      assert.equal(
        await panel(page).locator("[data-score-segment]").count(),
        0
      );
    },
    { hash: "#screen-trend" }
  );

  await writeScaleStore(root, scale);
  await runCli(scale, "report", "--output", largeOutput);
  const bytes = (await stat(join(largeOutput, "data.json"))).size;
  const large = await readExport(largeOutput);
  assert.equal(large.files.length, 1500);
  assert.equal(large.runs.length, 60);
  assert.ok(
    bytes < 5_000_000,
    `Scale data.json is ${bytes} bytes (limit 5,000,000)`
  );
  const samples = [];
  for (let sample = 0; sample < 3; sample++) {
    await visitReport(
      largeOutput,
      async (page, { started }) => {
        const table = panel(page).getByRole("table", {
          name: "Graded test files",
        });
        await table.locator("tbody").first().waitFor();
        samples.push(performance.now() - started);
        assert.ok((await table.locator("tr").count()) <= 100);
        await panel(page)
          .getByRole("button", { name: "Next", exact: true })
          .click();
        await panel(page).getByText("Page 2 of 32").waitFor();
        assert.ok((await table.locator("tr").count()) <= 100);
      },
      { hash: "#screen-files" }
    );
  }
  const staticDir = join(output, "_next", "static");
  const entries = await readdir(staticDir, {
    recursive: true,
    withFileTypes: true,
  });
  const weights = await Promise.all(
    entries
      .filter((entry) => entry.isFile() && /\.(?:css|js)$/u.test(entry.name))
      .map((entry) =>
        stat(join(entry.parentPath ?? entry.path, entry.name)).then(
          (stats) => stats.size
        )
      )
  );
  console.log(
    `Evidence scale: ${bytes} data bytes; ${weights.reduce((a, b) => a + b, 0)} static JS/CSS bytes; ${samples.map((ms) => Math.round(ms)).join(", ")} ms to first rendered file rows`
  );
}

export async function auditState(root, directory) {
  const output = join(directory, "state-report");
  await runCli(root, "report", "--output", output);
  const data = await readExport(output);
  const ui = join(repo, "ui");
  const names = ["Effect", "LayoutEffect", "InsertionEffect"].map(
    (part) => "use" + part
  );
  for (const folder of [
    "app",
    "components",
    "machines",
    "schemas",
    "lib",
    "e2e",
  ]) {
    for (const entry of await readdir(join(ui, folder), {
      recursive: true,
      withFileTypes: true,
    })) {
      if (!entry.isFile()) continue;
      const path = join(entry.parentPath ?? entry.path, entry.name);
      const code = await readFile(path, "utf8");
      for (const name of names)
        assert.ok(!code.includes(name), `${path} contains ${name}`);
    }
  }
  for (const name of names) {
    for (const code of [
      `import { ${name} } from "react";`,
      `import React from "react"; React.${name}(() => {});`,
    ]) {
      const child = execFile(
        "pnpm",
        ["exec", "eslint", "--stdin", "--stdin-filename", "seed.tsx"],
        { cwd: ui }
      );
      const result = new Promise((resolve) => child.on("close", resolve));
      let stdout = "";
      child.stdout.on("data", (chunk) => {
        stdout += chunk;
      });
      child.stdin.end(code);
      assert.equal(await result, 1, `Lint accepted ${name}`);
      assert.match(stdout, /Use machine actions and actors/u);
    }
  }
  await run("pnpm", ["--dir", "ui", "test:run"], { cwd: repo });
  const markup = "<em>History fixture name</em>";
  await writeFile(
    join(output, "data.json"),
    JSON.stringify({ ...data, meta: { ...data.meta, packageName: markup } })
  );
  await visitReport(
    output,
    async (page) => {
      await panel(page)
        .getByRole("heading", { name: "Where are we?" })
        .waitFor();
      assert.equal(new URL(page.url()).hash, "#unknown");
      await page.getByText(markup, { exact: true }).waitFor();
      assert.equal(await page.locator("header em").count(), 0);
    },
    { hash: "#unknown" }
  );
  const { gradedCount, ...summary } = data.summary;
  assert.ok(gradedCount >= 0);
  await writeFile(
    join(output, "data.json"),
    JSON.stringify({ ...data, summary })
  );
  await visitReport(output, async (page) => {
    await page
      .getByRole("alert")
      .getByText(/summary\.gradedCount/u)
      .waitFor();
  });
  await rm(join(output, "data.json"));
  await visitReport(output, async (page) => {
    await page
      .getByRole("alert")
      .getByText(/data\.json is missing/u)
      .waitFor();
  });
}
