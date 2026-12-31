"use client";

/** Read-only label/value list used by the Launch and Approved screens. */
import type { SummaryRowData } from "./wizard-model";
import ui from "./amo-ui.module.css";

export type { SummaryRowData } from "./wizard-model";

export function SummaryList({ rows }: { rows: ReadonlyArray<SummaryRowData> }) {
  return (
    <dl className={ui.createList}>
      {rows.map((row) => (
        <div key={row.label} className={ui.createRow}>
          <dt>{row.label}</dt>
          <dd>{row.value}</dd>
        </div>
      ))}
    </dl>
  );
}
