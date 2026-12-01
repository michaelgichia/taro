import type { ReportData } from "#report/build-data.ts";

// The renderer embeds this compiled function in the report. It only uses
// browser globals and functions declared inside its body.
export function mountReport(): void {
  const data: ReportData = JSON.parse(
    document.getElementById("taro-data")!.textContent!
  );
  const root = document.getElementById("report")!;
  const packageLabel = document.getElementById("package")!;
  const links = document.querySelectorAll<HTMLAnchorElement>("nav a");
  const names = new Map(data.files.map((file) => [file.fileId, file.testFile]));
  const reasonTitles = new Map(
    data.blockers.map(({ code, title }) => [code, title])
  );
  const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
  const dimensions = {
    queries: "Queries",
    assertions: "Assertions",
    structure: "Structure",
    boundaries: "Boundaries",
  };

  if (data.meta.packageName) {
    packageLabel.textContent = data.meta.packageName;
    packageLabel.hidden = false;
  }

  function node<Tag extends keyof HTMLElementTagNameMap>(
    tag: Tag,
    text?: string,
    className?: string
  ): HTMLElementTagNameMap[Tag] {
    const element = document.createElement(tag);
    if (text !== undefined) element.textContent = text;
    if (className) element.className = className;
    return element;
  }

  function section(title: string): HTMLElement {
    const panel = node("section", undefined, "surface");
    panel.append(node("h3", title));
    return panel;
  }

  function signed(value: number | null): string {
    if (value === null) return "—";
    return value > 0 ? "+" + number.format(value) : number.format(value);
  }

  function textScore(value: number | null): string {
    return value === null ? "—" : number.format(value);
  }

  function gradeLabel(file: ReportData["files"][number]): string {
    const { grade, gradeCappedBy } = file;
    if (!gradeCappedBy) return grade;
    return `${grade} (capped: ${reasonTitles.get(gradeCappedBy) ?? gradeCappedBy})`;
  }

  function bar(
    label: string,
    value: number,
    max: number,
    fileCount?: number
  ): HTMLElement {
    const row = node("div", undefined, "bar-row");
    const meter = node("meter");
    meter.max = Math.max(max, 1);
    meter.value = value;
    meter.setAttribute("aria-label", label);
    const reading =
      fileCount === undefined
        ? number.format(value)
        : `${number.format(value)} · ${number.format(fileCount)} ${fileCount === 1 ? "file" : "files"}`;
    row.append(node("span", label), meter, node("span", reading));
    return row;
  }

  function weeklyTrend(trend: ReportData["summary"]["trend"]): HTMLElement {
    const weekly = section("Weekly mean scores");
    if (!trend.length) weekly.append(node("p", "No score history yet."));

    const firstDates = new Map<number, string>();
    for (const file of data.files) {
      for (const point of file.history) {
        const date = point.createdAt.slice(0, 10);
        const first = firstDates.get(point.rubricVersion);
        if (!first || date < first) firstDates.set(point.rubricVersion, date);
      }
    }
    const seriesByRubric = new Map<number, HTMLElement>();
    for (const point of trend) {
      const version = point.rubricVersion;
      let series = seriesByRubric.get(version);
      if (!series) {
        const label = `Rubric v${version}`;
        const firstDate = firstDates.get(version) ?? point.week;
        series = node("section", undefined, "trend-series");
        series.setAttribute("aria-label", label);
        const heading =
          seriesByRubric.size === 0
            ? label
            : `${label} from ${firstDate}: scores are not comparable with earlier weeks`;
        series.append(node("h4", heading));
        seriesByRubric.set(version, series);
        weekly.append(series);
      }
      series.append(bar(point.week, point.mean, 100, point.fileCount));
    }
    return weekly;
  }

  function overview(): void {
    const { gradedCount, rtlTestCount, mean, median, gradeCounts, trend } =
      data.summary;
    const metrics = node("div", undefined, "grid");
    for (const [label, value] of [
      ["RTL tests graded", gradedCount + " of " + rtlTestCount],
      ["Mean score", textScore(mean)],
      ["Median score", textScore(median)],
    ] as const) {
      const panel = section(label);
      panel.append(node("strong", value, "metric"));
      metrics.append(panel);
    }
    const distribution = section("Grade distribution");
    for (const [grade, count] of Object.entries(gradeCounts)) {
      distribution.append(bar(grade, count, gradedCount));
    }
    root.append(metrics, distribution, weeklyTrend(trend));
  }

  function worklist(): void {
    if (!data.blockers.length)
      root.append(node("p", "No issues in the latest scores."));
    for (const blocker of data.blockers) {
      const group = node("details", undefined, "surface");
      group.append(
        node(
          "summary",
          blocker.title +
            " · " +
            blocker.fileIds.length +
            " " +
            (blocker.fileIds.length === 1 ? "file" : "files")
        ),
        node("p", blocker.fix)
      );
      const items = node("ul");
      for (const id of blocker.fileIds) {
        items.append(node("li", names.get(id)));
      }
      group.append(items);
      root.append(group);
    }
  }

  function folderFilter(onChange: () => void): HTMLInputElement {
    const input = node("input");
    input.type = "search";
    input.placeholder = "e.g. src/components";
    input.addEventListener("input", onChange);
    return input;
  }

  function labeled(label: string, input: HTMLElement): HTMLLabelElement {
    const wrapper = node("label", label);
    wrapper.append(input);
    return wrapper;
  }

  function inFolder(folder: string, prefix: string): boolean {
    const path = prefix.trim().replace(/^\.\//u, "").replace(/\/+$/u, "");
    return !path || folder === path || folder.startsWith(path + "/");
  }

  function fileDetail(
    file: ReportData["files"][number],
    panel: HTMLElement
  ): void {
    panel.hidden = false;
    panel.replaceChildren(node("h3", file.testFile));
    panel.append(node("p", `${textScore(file.overall)} ${gradeLabel(file)}`));
    if (file.requiresReview)
      panel.append(node("p", "Requires review", "review"));
    if (file.baseline !== null)
      panel.append(node("p", "Baseline " + file.baseline + "/100"));
    panel.append(node("h4", "Score history"));
    const history = node("ol");
    history.setAttribute("aria-label", "Score history");
    file.history.forEach((point, index) => {
      const previous = file.history[index - 1];
      const changed =
        previous && previous.rubricVersion !== point.rubricVersion;
      history.append(
        node(
          "li",
          point.createdAt +
            " · " +
            point.overall +
            "/100 · Rubric v" +
            point.rubricVersion +
            (changed ? " · Rubric changed" : "")
        )
      );
    });
    panel.append(history, node("h4", "Dimensions"));
    const breakdown = node("dl");
    for (const [key, label] of Object.entries(dimensions)) {
      breakdown.append(
        node("dt", label),
        node("dd", textScore(file.dimensions[key as keyof typeof dimensions]))
      );
    }
    panel.append(breakdown, node("h4", "Scoring reasons"));
    const reasons = node("ul");
    for (const reason of file.reasons) {
      const sign =
        reason.impact === "negative"
          ? "−"
          : reason.impact === "positive"
            ? "+"
            : "";
      reasons.append(
        node(
          "li",
          dimensions[reason.dimension] +
            " · " +
            sign +
            reason.weight +
            " · " +
            reason.message
        )
      );
    }
    panel.append(
      reasons.childElementCount
        ? reasons
        : node("p", "No reasons recorded for this score.")
    );
    panel.focus();
  }

  function files(): void {
    const filters = node("div", undefined, "filters");
    const folder = folderFilter(update);
    const reason = node("select");
    const all = node("option", "All reasons");
    all.value = "";
    reason.append(all);
    const codes = new Set(
      data.files.flatMap((file) => file.reasons.map((entry) => entry.code))
    );
    const titles = new Map(
      data.blockers.map((entry) => [entry.code, entry.title])
    );
    for (const code of [...codes].sort()) {
      const option = node("option", titles.get(code) ?? code);
      option.value = code;
      reason.append(option);
    }
    reason.addEventListener("change", update);
    filters.append(labeled("Folder prefix", folder), labeled("Reason", reason));
    const outer = node("div", undefined, "surface table-wrap");
    const table = node("table");
    const head = table.createTHead().insertRow();
    const fileHeading = node("th", "Test file");
    fileHeading.scope = "col";
    head.append(fileHeading);
    const sortable = [
      ["overall", "Score"],
      ["grade", "Grade"],
      ["delta", "Delta"],
      ["lastGradedAt", "Last graded"],
    ] as const;
    type SortKey = (typeof sortable)[number][0];
    let sortKey: SortKey = "overall";
    let ascending = false;
    const headings = new Map<SortKey, HTMLTableCellElement>();
    for (const [key, title] of sortable) {
      const header = node("th");
      header.scope = "col";
      headings.set(key, header);
      const button = node("button", title);
      button.addEventListener("click", () => {
        ascending = key === sortKey ? !ascending : key === "grade";
        sortKey = key;
        update();
      });
      header.append(button);
      head.append(header);
    }
    const rows = table.createTBody();
    const status = node("p");
    status.setAttribute("role", "status");
    const detail = node("section", undefined, "surface");
    detail.tabIndex = -1;
    detail.hidden = true;
    detail.setAttribute("aria-label", "File details");
    outer.append(table);
    root.append(filters, status, detail, outer);
    update();

    function update(): void {
      detail.hidden = true;
      for (const [key, heading] of headings) {
        if (key === sortKey)
          heading.setAttribute(
            "aria-sort",
            ascending ? "ascending" : "descending"
          );
        else heading.removeAttribute("aria-sort");
      }
      const visible = data.files
        .filter(
          (file) =>
            inFolder(file.folder, folder.value) &&
            (!reason.value ||
              file.reasons.some((entry) => entry.code === reason.value))
        )
        .sort((left, right) => {
          const a = left[sortKey];
          const b = right[sortKey];
          if (a === null || b === null) {
            return (
              Number(a === null) - Number(b === null) ||
              left.testFile.localeCompare(right.testFile)
            );
          }
          const difference =
            typeof a === "number" && typeof b === "number"
              ? a - b
              : String(a).localeCompare(String(b));
          return (
            difference * (ascending ? 1 : -1) ||
            left.testFile.localeCompare(right.testFile)
          );
        });
      rows.replaceChildren();
      for (const file of visible) {
        const row = rows.insertRow();
        const open = node("button", file.testFile, "file-link");
        row.addEventListener("click", () => fileDetail(file, detail));
        row.insertCell().append(open);
        for (const value of [
          textScore(file.overall),
          gradeLabel(file),
          signed(file.delta),
          file.lastGradedAt,
        ]) {
          row.insertCell().textContent = value;
        }
      }
      status.textContent =
        visible.length + " of " + data.files.length + " graded files";
    }
  }

  function ungraded(): void {
    const filters = node("div", undefined, "filters");
    const folder = folderFilter(update);
    filters.append(labeled("Folder prefix", folder));
    const status = node("p");
    status.setAttribute("role", "status");
    const content = node("div");
    root.append(filters, status, content);
    update();

    function update(): void {
      const groups = new Map<string, string[]>();
      let count = 0;
      for (const file of data.ungraded) {
        if (!inFolder(file.folder, folder.value)) continue;
        const group = groups.get(file.folder) ?? [];
        group.push(file.testFile);
        groups.set(file.folder, group);
        count++;
      }
      status.textContent =
        count + " of " + data.ungraded.length + " ungraded files";
      content.replaceChildren();
      for (const [path, tests] of groups) {
        const panel = section(path);
        const command = node("div", undefined, "command");
        const target = path === "." ? "." : "./" + path;
        const safeTarget = /^[\w./-]+$/u.test(target)
          ? target
          : "'" + target.replaceAll("'", "'\\''") + "'";
        const code = node("code", "taro grade " + safeTarget);
        const copy = node("button", "Copy command");
        copy.addEventListener("click", async () => {
          try {
            await navigator.clipboard.writeText(code.textContent!);
            copy.textContent = "Copied";
          } catch {
            const selection = window.getSelection();
            const range = document.createRange();
            range.selectNodeContents(code);
            selection?.removeAllRanges();
            selection?.addRange(range);
            copy.textContent = "Command selected";
          }
        });
        command.append(code, copy);
        const items = node("ul");
        for (const test of tests) items.append(node("li", test));
        panel.append(command, items);
        content.append(panel);
      }
    }
  }

  const sections = { overview, worklist, files, ungraded };
  function navigate(): void {
    const hash = window.location.hash.slice(1);
    const key = Object.hasOwn(sections, hash)
      ? (hash as keyof typeof sections)
      : "overview";
    const title = node("h2", key[0]!.toUpperCase() + key.slice(1));
    root.replaceChildren(title);
    for (const link of links) {
      if (link.hash === "#" + key) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    }
    sections[key]();
  }
  window.addEventListener("hashchange", navigate);
  navigate();
}
