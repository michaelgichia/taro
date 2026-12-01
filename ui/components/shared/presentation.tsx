import type { ReactNode } from "react";

const number = new Intl.NumberFormat("en", { maximumFractionDigits: 1 });
const percent = new Intl.NumberFormat("en", {
  style: "percent",
  maximumFractionDigits: 1,
});
export const numeric = (value: number | null | undefined) =>
  value == null ? "—" : number.format(value);
export const fileCount = (value: number) =>
  `${numeric(value)} ${value === 1 ? "file" : "files"}`;
export const percentage = (value: number | null) =>
  value === null ? "—" : percent.format(value);
export const dateLabel = (value: string) => value.slice(0, 10);

export function StatCard({
  label,
  value,
  detail,
}: {
  label: string;
  value: ReactNode;
  detail?: ReactNode;
}) {
  return (
    <div className="card">
      <dt className="eyebrow">{label}</dt>
      <dd className="mt-1 font-display text-3xl tabular-nums">{value}</dd>
      {detail && <dd className="mt-1 text-xs text-muted">{detail}</dd>}
    </div>
  );
}

export function Empty({
  title,
  children,
}: {
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="rounded-md border border-dashed border-line bg-paper p-4 text-sm">
      <p className="font-medium">{title}</p>
      {children && <p className="mt-1 text-muted">{children}</p>}
    </div>
  );
}

export function DataTable({
  caption,
  headers,
  children,
  hidden,
}: {
  caption: string;
  headers: { label: ReactNode; sort?: "ascending" | "descending" | "none" }[];
  children: ReactNode;
  hidden?: boolean;
}) {
  const table = (
    <table className="data-table">
      <caption className="sr-only">{caption}</caption>
      <thead>
        <tr>
          {headers.map(({ label, sort }, index) => (
            <th key={index} scope="col" aria-sort={sort}>
              {label}
            </th>
          ))}
        </tr>
      </thead>
      {children}
    </table>
  );
  return <div className={hidden ? "sr-only" : "table-frame"}>{table}</div>;
}
