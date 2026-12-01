"use client";

import { Tabs, TabsList, TabsPanel, TabsTab } from "@ui-sdk/react/tabs";
import { useActorRef, useSelector } from "@xstate/react";

import type { ReportData } from "../../src/report/schema";
import { Files, filesTitle } from "../components/screens/files";
import { Overview, overviewTitle } from "../components/screens/overview";
import { Patterns, patternsTitle } from "../components/screens/patterns";
import { Rules, rulesTitle } from "../components/screens/rules";
import { Trend, trendTitle } from "../components/screens/trend";
import { CopyNotices } from "../components/shared/copy-button";
import { appMachine } from "../machines/app";
import { appEventSchema, dispatch, type Screen } from "../schemas/events";

const input = {
  fetchData: (...args: Parameters<typeof fetch>) => fetch(...args),
  navigation: {
    read: () => window.location.hash,
    write: (screen: Screen) => {
      const hash = `#screen-${screen}`;
      if (window.location.hash !== hash) window.location.hash = hash;
    },
    subscribe: (listen: () => void) => {
      window.addEventListener("hashchange", listen);
      return () => window.removeEventListener("hashchange", listen);
    },
  },
};

export default function Page() {
  const actor = useActorRef(appMachine, { input });
  const state = useSelector(actor, (snapshot) => snapshot);
  const { ready, screen } = state.context;
  const send = (event: unknown) => dispatch(actor, appEventSchema, event);
  const go = (screen: Screen) =>
    send({ type: "NAVIGATE", screen, focus: true });
  const patterns = new Map(
    ready?.data.patterns.map((pattern) => [pattern.code, pattern])
  );
  const panels = ready
    ? [
        {
          id: "overview",
          label: overviewTitle,
          content: (
            <Overview
              data={ready.data}
              onPatterns={() => send({ type: "OPEN_PATTERNS" })}
              onGrade={(grade: ReportData["files"][number]["grade"]) =>
                send({ type: "SHOW_GRADE", grade })
              }
            />
          ),
        },
        {
          id: "patterns",
          label: patternsTitle,
          content: (
            <Patterns
              actor={ready.patterns}
              sheet={ready.ruleSheet}
              lookup={patterns}
              total={ready.data.summary.gradedCount}
              onFiles={(code) => send({ type: "SHOW_FILES", code })}
            />
          ),
        },
        {
          id: "files",
          label: filesTitle,
          content: (
            <Files actor={ready.files} data={ready.data} patterns={patterns} />
          ),
        },
        {
          id: "rules",
          label: rulesTitle,
          content: <Rules data={ready.data} patterns={patterns} />,
        },
        {
          id: "trend",
          label: trendTitle,
          content: (
            <Trend
              actor={ready.trend}
              data={ready.data}
              patterns={patterns}
              onRules={() => go("rules")}
            />
          ),
        },
      ]
    : [];

  return (
    <main className="mx-auto max-w-6xl px-4 py-8 sm:px-8 sm:py-12">
      <header className="mb-7 flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="eyebrow text-taro">Taro</p>
          <h1 className="mt-1 text-4xl sm:text-5xl">Evidence UI</h1>
        </div>
        {ready && (
          <div className="text-sm sm:text-right">
            <p className="break-all font-mono font-semibold">
              {ready.data.meta.packageName ?? "Current package"}
            </p>
            <p className="mt-1 font-mono text-xs text-muted">
              Taro {ready.data.meta.taroVersion} · Rubric v
              {ready.data.meta.rubricVersion}
            </p>
          </div>
        )}
      </header>
      {ready ? (
        <Tabs
          value={screen}
          onValueChange={(next) => send({ type: "NAVIGATE", screen: next })}
          loop
          className="rounded-card border border-line bg-surface"
        >
          <TabsList
            className="no-print flex gap-1 overflow-x-auto border-b border-line px-2 sm:px-5"
            aria-label="Evidence screens"
          >
            {panels.map(({ id, label }) => (
              <TabsTab key={id} value={id} className="tab">
                {label}
              </TabsTab>
            ))}
          </TabsList>
          {panels.map(({ id, content }) => (
            <TabsPanel
              key={id}
              value={id}
              keepMounted
              className="report-panel p-4 sm:p-6"
              ref={
                state.context.focusPanel && id === screen
                  ? (element) => {
                      if (element) send({ type: "FOCUS_PANEL", element });
                    }
                  : undefined
              }
            >
              {content}
            </TabsPanel>
          ))}
        </Tabs>
      ) : state.matches("failed") ? (
        <section className="card" role="alert">
          <h2 className="text-2xl">Could not open the report</h2>
          <p className="mt-2 text-sm">{state.context.error}</p>
        </section>
      ) : (
        <p role="status" className="card text-muted">
          Loading package evidence…
        </p>
      )}
      <CopyNotices />
    </main>
  );
}
