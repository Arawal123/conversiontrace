import { type Row, type Snapshot, problem, safe } from "./core";
export const reason: Record<string, string> = {
  "Lost acknowledgement":
    "The receiver committed, but the sender never recorded success. Confirm the matching receipt without resending.",
  Missing:
    "The retry time and lateness threshold have passed. No receipt exists. Resend the original value under the same key.",
  Pending:
    "Delivery is queued or the lateness window is open. Calling this lost would overstate the gap.",
  "Unknown outcome":
    "A timeout proves neither rejection nor success. The receipt may be late. Hold for independent verification.",
  Conflict:
    "Two payloads used one identity. The original receipt was retained. Check the producer before replay.",
  Rejected:
    "Validation failed or the retry budget ran out. Correct the producer before any further submission.",
  "Value mismatch":
    "The accepted amount differs from the ledger. An automatic replay could conceal a revenue error.",
  "Currency mismatch":
    "The amount was accepted in a different currency. Verify the mapping manually.",
  "Duplicate attempt":
    "Several requests produced a single accepted effect. Do not count requests as sales.",
  Matched: "The accepted receipt matches the source amount and currency.",
  Excluded: "This transaction is outside the declared measurement scope.",
  Recovered: "The original source and receipt now agree after recovery.",
  Unexpected:
    "There is no corresponding eligible purchase. Investigate the destination.",
  "Insufficient evidence":
    "The recorded state lacks corroborating evidence. Inspect both ledgers.",
};
export const money = (amount: number | null, currency: string | null) =>
  amount === null
    ? "—"
    : (amount / 100).toLocaleString("en-US", {
        style: "currency",
        currency: currency || "USD",
      });
export const stages = [
  "Source",
  "Eligibility",
  "Outbox",
  "Transport",
  "Destination",
  "Reconciliation",
];
export const notes = [
  "Purchase → merchant row. Integer minor units preserve the original sale amount.",
  "Merchant row → eligible identity. Excluded purchases do not enter the delivery queue.",
  "Eligible purchase → queued event. One SQL transaction writes both records or neither.",
  "Queue → serialized request. A request is evidence of an attempt, not proof of receipt.",
  "Request → receipt. One unique key per merchant, action and order prevents double counting.",
  "Two independent ledgers → findings. A full join preserves missing and unexpected rows.",
];
export function counts(s: Snapshot) {
  const r = s.findings;
  return [
    r.filter((x) => x.amount !== null),
    r.filter((x) => x.eligible),
    r.filter((x) => x.state),
    r.filter((x) => x.tries),
    r.filter((x) => x.observed !== null),
    r.filter(problem),
  ];
}
export function invariants(s: Snapshot) {
  const accepted = s.findings.filter((r) => r.observed !== null);
  return [
    ["Source unchanged since ingestion", s.sourceIntact],
    [
      "One receipt per accepted identity",
      new Set(accepted.map((r) => r.k)).size === accepted.length,
    ],
    [
      "Recovered amounts and currencies match",
      s.findings.every(
        (r) =>
          r.status !== "Recovered" ||
          (r.observed === r.amount && r.seen === r.currency),
      ),
    ],
    [
      "Missing events past watermark",
      s.findings.every(
        (r) =>
          r.status !== "Missing" ||
          (r.clock >= r.created + r.watermark && r.clock >= r.due),
      ),
    ],
    [
      "Rejected requests within budget",
      s.findings.every((r) => r.status !== "Rejected" || r.tries <= 4),
    ],
  ] as const;
}
export function download(name: string, content: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob([content], {
      type: name.endsWith("html")
        ? "text/html"
        : name.endsWith("csv")
          ? "text/csv"
          : "application/json",
    }),
  );
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
export function incident(s: Snapshot) {
  const escape = (value: unknown) =>
    String(value)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;");
  const [ledger, eligible, , , accepted, open] = counts(s);
  return `<!doctype html><html lang="en"><meta charset="utf-8"><title>ConversionTrace incident</title><style>body{max-width:900px;margin:5% auto;padding:0 20px;color:#152d37;font:16px/1.6 system-ui}article{border-top:1px solid #cad8db;break-inside:avoid}pre{white-space:pre-wrap;overflow-wrap:anywhere}b{color:#006b5c}</style><b>ConversionTrace / Synthetic incident · T+${s.clock}s</b><h1>Conversion delivery investigation</h1>
 <p>${ledger.length} purchases · ${eligible.length} eligible · ${accepted.length} independent receipts · ${open.length} open findings · ${open.filter(safe).length} safe recovery actions.</p>
 <p>Resolve known missing requests first. Check receiver evidence before retrying timeouts. Investigate conflicting values with the producer. Receipts establish ingestion only. Attribution and external connectivity are outside this simulation.</p>
 <pre>${escape(JSON.stringify(s.config))}</pre><h2>Integrity checks</h2>${invariants(
   s,
 )
   .map(([name, ok]) => "<p>" + name + " · " + (ok ? "Pass" : "Fail") + "</p>")
   .join("")}
 <h2>Exceptions and recovered transactions</h2>${s.findings
   .filter((r) => problem(r) || r.status === "Recovered")
   .map(
     (r) =>
       "<article><h3>" +
       escape(r.k) +
       " · " +
       r.status +
       "</h3><b>" +
       r.decision +
       "</b> · " +
       r.fault +
       " · " +
       money(r.amount, r.currency) +
       " → " +
       money(r.observed, r.seen) +
       "<p>" +
       reason[r.status] +
       "</p></article>",
   )
   .join("")}
 <details><summary>Delivery and recovery evidence</summary><pre>${escape(JSON.stringify(s, null, 2))}</pre></details></html>`;
}
export function csv(r: Row[]) {
  return r.length
    ? [
        Object.keys(r[0]).join(","),
        ...r.map((row) =>
          Object.values(row)
            .map((v) => '"' + String(v ?? "").replaceAll('"', '""') + '"')
            .join(","),
        ),
      ].join("\r\n")
    : "";
}
