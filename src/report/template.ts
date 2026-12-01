import type { ReportData } from "#report/build-data.ts";
import { mountReport } from "#report/views.ts";

export function renderReport(data: ReportData): string {
  const json = JSON.stringify(data).replaceAll("<", "\\u003c");
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
  <title>Taro grading report</title>
  <style>
    :root {
      color-scheme: light;
      --canvas: #f6f7f3;
      --surface: #fff;
      --ink: #182724;
      --muted: #4e605a;
      --border: #d1dbd4;
      --accent: #17624b;
      --tint: #e4f2eb;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      background: var(--canvas);
      color: var(--ink);
      font: 1rem/1.55 system-ui, sans-serif;
    }
    header { background: var(--surface); border-bottom: 1px solid var(--border); }
    .frame { max-width: 70rem; margin: auto; padding: 0 clamp(1rem, 4vw, 3rem); }
    header .frame { padding-top: 2rem; }
    h1, h2, h3 { margin: 0; line-height: 1.2; }
    h1 { font-size: clamp(1.5rem, 4vw, 2.25rem); }
    h2 { margin-bottom: 1rem; font-size: 1.5rem; }
    h3 { margin-bottom: .65rem; font-size: 1.1rem; }
    p { margin: .5rem 0; }
    #package { color: var(--muted); }
    nav { display: flex; flex-wrap: wrap; gap: 0 1.1rem; margin-top: 1rem; }
    nav a { color: var(--muted); padding: .65rem .2rem; text-decoration: none; }
    nav a[aria-current="page"] { color: var(--accent); box-shadow: inset 0 -3px var(--accent); font-weight: 650; }
    main.frame { padding-top: 1.5rem; padding-bottom: 2rem; }
    a { color: var(--accent); }
    button, input, select { font: inherit; color: inherit; }
    button, input, select {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: .35rem;
      padding: .3rem .55rem;
    }
    button, summary { cursor: pointer; }
    :focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr)); gap: .75rem; }
    .surface { margin: 0 0 .8rem; padding: 1rem; background: var(--surface); border: 1px solid var(--border); border-radius: .6rem; }
    .metric { display: block; color: var(--accent); font-size: clamp(1.5rem, 3vw, 2rem); font-weight: 720; }
    .bar-row { display: grid; grid-template-columns: minmax(2rem, auto) 1fr 4rem; align-items: center; gap: .75rem; margin: .55rem 0; }
    .bar-row span:last-child { text-align: right; font-variant-numeric: tabular-nums; }
    .trend-series h4 { margin: .4rem 0; font-size: 1rem; }
    .trend-series + .trend-series { margin-top: 1rem; padding-top: .65rem; border-top: 2px dashed var(--border); }
    .trend-series .bar-row { grid-template-columns: auto minmax(2rem, 1fr) auto; }
    meter { width: 100%; accent-color: var(--accent); }
    .filters { display: flex; flex-wrap: wrap; gap: .75rem; margin-bottom: 1rem; }
    .filters label { display: grid; gap: .25rem; max-width: 100%; }
    .table-wrap { overflow: auto; }
    table { width: 100%; border-collapse: collapse; }
    th, td { text-align: left; border-bottom: 1px solid var(--border); padding: .65rem .55rem; }
    td:not(:first-child), th { white-space: nowrap; }
    th button, .file-link { padding: 0; color: var(--accent); border: 0; text-align: left; text-decoration: underline; }
    tbody tr:hover, tbody tr:focus-within { background: var(--tint); }
    tbody tr:hover button, tbody tr:focus-within button { background: transparent; }
    .file-link, code, li { overflow-wrap: anywhere; }
    summary { font-weight: 650; }
    dl { display: grid; grid-template-columns: auto 1fr; margin: .3rem 0; gap: .2rem 1rem; }
    dd { margin: 0; font-variant-numeric: tabular-nums; }
    ul, ol { margin: .4rem 0; padding-left: 1.5rem; }
    .command { display: flex; align-items: center; flex-wrap: wrap; gap: .75rem; }
    .review { font-weight: 650; }
  </style>
</head>
<body>
  <header>
    <div class="frame">
      <h1>Taro grading report</h1>
      <p id="package" hidden></p>
      <nav aria-label="Report">
        <a href="#overview">Overview</a>
        <a href="#worklist">Worklist</a>
        <a href="#files">Files</a>
        <a href="#ungraded">Ungraded</a>
      </nav>
    </div>
  </header>
  <main id="report" class="frame"></main>
  <noscript>This report needs JavaScript to show grading results.</noscript>
  <script type="application/json" id="taro-data">${json}</script>
  <script>(${mountReport.toString()})();</script>
</body>
</html>
`;
}
