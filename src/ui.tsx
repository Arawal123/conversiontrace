import { createRoot } from "react-dom/client";
import { useState, useEffect, useRef } from "react";
import {
  Activity,
  ArrowRight,
  Database,
  Filter,
  Layers,
  Radio,
  Inbox,
  ScanSearch,
  Play,
  SlidersHorizontal,
  ArrowUpRight,
  Search,
  CheckCircle2,
  Clock3,
  Plus,
  Pause,
  Download,
  X,
  ChevronRight,
  RotateCcw,
  ShieldCheck,
  GitCompare,
  Terminal,
  Workflow,
  LifeBuoy,
} from "lucide-react";
import {
  Lab,
  dataset,
  defaults,
  faults,
  safe,
  problem,
  type Config,
  type Fault,
  type Snapshot,
  type Row,
  type Purchase,
  stamp,
} from "./core";
import {
  reason,
  stages,
  notes,
  money,
  counts,
  download,
  incident,
  csv,
  invariants,
} from "./evidence";
import { queries, migration } from "./sql";
const lab = new Lab();
const repo = "https://github.com/Arawal123/conversiontrace";
const tabs = ["Pipeline lab", "Recovery", "SQL inspector", "Retry comparison"];
const icons = [Database, Filter, Layers, Radio, Inbox, ScanSearch];
const navigation = [Workflow, LifeBuoy, Terminal, GitCompare];
type Query = keyof typeof queries;
const rank = (r: Row) =>
  r.status === "Lost acknowledgement" && r.fault === "Lost ACK"
    ? -2
    : [
        "Lost acknowledgement",
        "Missing",
        "Conflict",
        "Value mismatch",
        "Unknown outcome",
        "Currency mismatch",
        "Rejected",
        "Pending",
        "Duplicate attempt",
        "Recovered",
        "Matched",
        "Excluded",
      ].indexOf(r.status);
const color = (r: Row) =>
  safe(r)
    ? r.observed === null
      ? "red"
      : "amber"
    : r.status === "Pending"
      ? "blue"
      : problem(r)
        ? "red"
        : "green";
const id = (r: Row) => r.k.split("/").at(-1);
function Raw({ value }: { value: unknown }) {
  return <pre>{JSON.stringify(value, null, 2)}</pre>;
}
function Trace({
  s,
  r,
  change,
}: {
  s: Snapshot;
  r: Row;
  change: (c: boolean) => void;
}) {
  const history = s.attempts.filter((a) => a.k === r.k);
  const events: [string, number, string, boolean][] = [];
  if (r.amount !== null)
    events.push(
      [
        "Purchase recorded",
        r.created,
        money(r.amount, r.currency) + " · " + r.k.split("/")[0],
        false,
      ],
      [
        "Eligibility evaluated",
        r.created,
        r.eligible ? "Eligible · " + r.k.split("/")[1] : "Excluded by merchant",
        false,
      ],
    );
  if (r.state)
    events.push([
      "Outbox persisted",
      r.created,
      "Source and queue committed together",
      false,
    ]);
  if (r.fault === "Delayed" || (r.state === "Queued" && r.due > r.created))
    events.push([
      "Delivery deferred",
      r.created,
      "Scheduled for T+" + r.due + "s",
      true,
    ]);
  for (const a of history) {
    events.push([
      a.recovery ? "Recovery replay" : "Payload serialized",
      a.tick,
      "REQ-" + a.seq + " · " + money(a.payload.amount, a.payload.currency),
      a.fault.startsWith("Wrong"),
    ]);
    events.push([
      a.payload.amount > 0 ? "Validation passed" : "Validation failed",
      a.tick,
      a.payload.amount > 0
        ? "Positive minor units · supported currency"
        : "Amount must be positive",
      a.payload.amount <= 0,
    ]);
    events.push([
      "Transport attempt",
      a.tick,
      a.fault === "Healthy"
        ? "Submitted to simulated receiver"
        : "Injected · " + a.fault,
      ["Drop", "HTTP 429", "HTTP 503", "Unknown"].includes(a.fault),
    ]);
    if (["201 accepted", "ACK lost", "Worker interrupted"].includes(a.result))
      events.push([
        "Destination committed",
        a.tick,
        "Unique receipt · " + money(r.observed, r.seen),
        false,
      ]);
    events.push([
      "Sender outcome",
      a.tick,
      a.result,
      !a.result.startsWith("20"),
    ]);
  }
  for (const a of s.audits.filter((x) => x.k === r.k))
    events.push([
      "Recovery decision",
      Number(a.tick),
      a.prior + " → " + a.decision + " → " + a.final,
      false,
    ]);
  events.push([
    "SQL reconciliation",
    r.clock,
    r.status + " · " + r.decision,
    false,
  ]);
  const first = events.findIndex((e) => e[3]);
  return (
    <section className="panel trace">
      <div className="head">
        <h2>Event lineage</h2>
        <code>{id(r)}</code>
      </div>
      <div className="pair">
        <div>
          Expected<strong>{money(r.amount, r.currency)}</strong>
        </div>
        <ArrowRight size={16} />
        <div>
          Received<strong>{money(r.observed, r.seen)}</strong>
        </div>
      </div>
      <div className={"explain " + color(r)}>
        <b>{r.status}</b> · {reason[r.status]}
      </div>
      <div className="timeline">
        {events.map(([name, t, desc, bad], i) => (
          <div className={bad ? "diverge" : ""} key={i}>
            <time>+{t}s</time>
            <b>{name}</b>
            {i === first && <small>First divergence</small>}
            <p>{desc}</p>
          </div>
        ))}
      </div>
      <details>
        <summary>Raw records & request IDs</summary>
        <Raw
          value={{
            row: r,
            history,
            at: stamp(s.clock),
            reviews: s.audits.filter((x) => x.k === r.k),
          }}
        />
      </details>
      {["Matched", "Duplicate attempt", "Recovered"].includes(r.status) && (
        <div className="actions">
          <button onClick={() => change(false)}>Resubmit</button>
          <button onClick={() => change(true)}>Send conflict</button>
        </div>
      )}
    </section>
  );
}
function Importer({ add }: { add: (rows: Purchase[], f: Fault) => void }) {
  const [text, set] = useState(
      JSON.stringify({ ...dataset(1, 83)[0], id: "CUSTOM-1" }, null, 2),
    ),
    [fault, choose] = useState<Fault>("Healthy"),
    [error, warn] = useState("");
  function parse() {
    try {
      const raw = text.trim();
      if (raw.startsWith("{") || raw.startsWith("[")) {
        const value = JSON.parse(raw);
        add(Array.isArray(value) ? value : [value], fault);
      } else {
        const [header, ...rows] = raw.split(/\r?\n/);
        if (header !== "merchant,action,id,amount,currency,eligible")
          throw Error("Use the exact CSV header below.");
        add(
          rows.map((row) => {
            const [merchant, action, id, amount, currency, eligible, ...rest] =
              row.split(",");
            if (
              rest.length ||
              !["true", "false"].includes(eligible) ||
              !/^\d+$/.test(amount)
            )
              throw Error("Invalid CSV row");
            return {
              merchant,
              action,
              id,
              amount: Number(amount),
              currency,
              eligible: eligible === "true",
            };
          }),
          fault,
        );
      }
    } catch (e) {
      warn((e as Error).message);
    }
  }
  return (
    <>
      <p>
        Fictional records only. Edit one purchase or paste a JSON array. Amounts
        are integer cents or paise.
      </p>
      <textarea
        aria-label="Transaction JSON"
        value={text}
        onChange={(e) => set(e.target.value)}
      />
      <small>CSV · merchant,action,id,amount,currency,eligible</small>
      <input
        type="file"
        accept=".csv,.json"
        onChange={async (e) => {
          const file = e.target.files?.[0];
          if (file && file.size <= 300000) set(await file.text());
          else warn("Choose a file under 300 KB.");
        }}
      />
      <select
        aria-label="Submission fault"
        value={fault}
        onChange={(e) => choose(e.target.value as Fault)}
      >
        {faults.map((f) => (
          <option key={f}>{f}</option>
        ))}
      </select>
      <button className="primary" onClick={parse}>
        Submit transactions
      </button>
      {error && <p role="alert">{error}</p>}
    </>
  );
}
function App() {
  const [s, set] = useState<Snapshot>(),
    [tab, view] = useState(0),
    [modal, show] = useState(""),
    [config, configure] = useState(defaults),
    [size, resize] = useState(120);
  const [search, find] = useState(""),
    [filter, select] = useState("Open"),
    [chosen, focus] = useState(""),
    [stage, inspect] = useState(-1);
  const [selected, tick] = useState<string[]>([]),
    [error, warn] = useState(""),
    [busy, wait] = useState(false),
    [running, run] = useState(false),
    [paused, pause] = useState(false);
  const [duration, measure] = useState(0),
    [before, remember] = useState<Snapshot>(),
    [previous, save] = useState<Snapshot>(),
    [proof, prove] = useState(false);
  const [query, pick] = useState<Query>("Missing receipts"),
    [results, display] = useState<Record<string, unknown>[]>([]),
    [ms, latency] = useState(0);
  const [inject, queue] = useState<Fault>("Drop"),
    [guide, tour] = useState(false);
  const pausedRef = useRef(false),
    next = useRef<Fault | undefined>(undefined),
    lock = useRef(false);
  async function task(fn: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    wait(true);
    warn("");
    try {
      await fn();
    } catch (e) {
      warn((e as Error).message.slice(0, 200));
    } finally {
      wait(false);
      lock.current = false;
      run(false);
    }
  }
  async function refresh() {
    const snap = await lab.evidence();
    set(snap);
    tick(snap.findings.filter(safe).map((r) => r.k));
    return snap;
  }
  function navigate(i: number) {
    view(i);
    inspect(-1);
    select(i === 1 ? "Open" : "Open");
    find("");
    focus("");
    if (i === 2) void sql(query);
    if (i === 3) void lab.compare().then(display);
  }
  function start(c = config, animate = true) {
    void task(async () => {
      if (size < 1 || size > 2000 || !Number.isInteger(size))
        throw Error("Choose 1–2000 purchases");
      const data = dataset(size, c.seed);
      await lab.start(data, c);
      save(s);
      show("");
      navigate(0);
      remember(undefined);
      prove(false);
      pause(false);
      pausedRef.current = false;
      next.current = undefined;
      run(animate);
      let total = 0;
      if (animate) await refresh();
      for (let i = 0; i < (animate ? 12 : 1); i++) {
        if (animate) {
          await new Promise((res) => setTimeout(res, 250));
          while (pausedRef.current)
            await new Promise((res) => setTimeout(res, 100));
        }
        const t = performance.now();
        await lab.deliver(animate ? Math.ceil(size / 12) : size, next.current);
        next.current = undefined;
        total += performance.now() - t;
        measure(total);
        if (animate) await refresh();
      }
      await lab.advance(c.watermark);
      if (c.watermark >= 60) await lab.deliver();
      await refresh();
    });
  }
  useEffect(() => {
    start(defaults, false);
  }, []);
  async function sql(q: Query) {
    const t = performance.now();
    const response = await lab.db.query<Record<string, unknown>>(queries[q]);
    display(response.rows);
    latency(performance.now() - t);
    pick(q);
  }
  function recover() {
    void task(async () => {
      remember(s);
      await lab.recover(selected);
      const post = await lab.evidence();
      await lab.recover(selected);
      const checked = await refresh();
      prove(
        JSON.stringify(post.findings) === JSON.stringify(checked.findings) &&
          post.attempts.length === checked.attempts.length,
      );
      select("All");
      focus(selected[0]);
      show("");
    });
  }
  if (!s)
    return (
      <div className="loading">
        <Activity size={36} />
        <h1>ConversionTrace</h1>
        <p>
          {error || "Opening local PostgreSQL and reconciling the first batch…"}
        </p>
      </div>
    );
  const groups = counts(s),
    issues = groups[5],
    recoverable = s.findings.filter(safe);
  const names = [
    "Purchases",
    "Eligible",
    "Queued identities",
    "Attempted",
    "Receipts",
    "Open issues",
  ];
  const rows = (stage >= 0 ? groups[stage] : s.findings)
    .filter(
      (r) =>
        (filter === "All" ||
          (filter === "Open" && problem(r)) ||
          (filter === "Safe" && safe(r)) ||
          r.status === filter) &&
        r.k.toLowerCase().includes(search.toLowerCase()),
    )
    .sort((a, b) => rank(a) - rank(b));
  const current = rows.find((r) => r.k === chosen) || rows[0];
  function subset(i: number) {
    navigate(0);
    inspect(i);
    select("All");
  }
  function lookup(k: string) {
    navigate(0);
    focus(k);
    select("All");
    find(k);
  }
  const menu = [
    "Open",
    "Safe",
    "All",
    ...new Set(s.findings.map((r) => r.status)),
  ];
  const process = async (fn: () => Promise<void>) =>
    task(async () => {
      await fn();
      prove(false);
      remember(undefined);
      await refresh();
      show("");
      navigate(0);
    });
  const review = tab === 1;
  const fields = Object.keys(results[0] || {});
  const stageFail = [
    0,
    groups[0].length - groups[1].length,
    groups[2].length - groups[3].length,
    groups[3].filter((r) =>
      ["Retry", "Unknown", "Dead", "Lost"].includes(r.state),
    ).length,
    groups[1].length - groups[4].length,
    issues.length,
  ];
  return (
    <>
      <header>
        <div className="wrap bar">
          <div className="logo">
            <span>
              <Activity size={23} />
            </span>
            ConversionTrace
          </div>
          <nav>
            {tabs.map((t, i) => {
              const Icon = navigation[i];
              return (
                <button
                  key={t}
                  disabled={busy}
                  className={tab === i ? "active" : ""}
                  onClick={() => navigate(i)}
                >
                  <Icon size={16} />
                  {t}
                  {i === 1 && <em>{recoverable.length}</em>}
                </button>
              );
            })}
          </nav>
          <div className="right">
            <button onClick={() => tour(!guide)}>90s guide</button>
            <a href={repo} target="_blank" rel="noreferrer">
              GitHub <ArrowUpRight size={14} />
            </a>
          </div>
        </div>
      </header>
      <main className="wrap">
        {guide && (
          <div className="notice">
            Run the investigation → open a lost acknowledgement → preview
            Recovery → replay safe events → inspect Retry comparison → export
            the incident. <button onClick={() => tour(false)}>Dismiss</button>
          </div>
        )}
        {error && (
          <div role="alert" className="notice bad">
            {error}
            <button onClick={() => warn("")}>Dismiss</button>
          </div>
        )}
        <div className="headline">
          <div>
            <div className="eyebrow">
              <i /> Synthetic sandbox <span>/</span> Local PostgreSQL
            </div>
            <h1>
              {
                [
                  "Measurement investigation",
                  "Selective recovery",
                  "SQL inspector",
                  "One timeout, two outcomes",
                ][tab]
              }
            </h1>
            <p>
              {
                [
                  "Trace purchases to conversion receipts and recover missing events safely.",
                  "Check receiver evidence before sending another request.",
                  "Run read-only queries against the active simulation.",
                  "An isolated SQL experiment with two requests for the same committed purchase.",
                ][tab]
              }
            </p>
          </div>
          <div className="actions">
            <button onClick={() => show("Export evidence")}>
              <Download />
              Export
            </button>
            {tab === 0 && !running && (
              <button
                className="primary"
                title="Run a measurement failure investigation"
                disabled={busy}
                onClick={() => start()}
              >
                <Play fill="currentColor" />
                Run investigation
              </button>
            )}
            {running && (
              <button
                className="primary"
                onClick={() => {
                  pausedRef.current = !paused;
                  pause(!paused);
                }}
              >
                {paused ? <Play /> : <Pause />}
                {paused ? "Resume" : "Pause"}
              </button>
            )}
            {review && (
              <button
                disabled={!selected.length || busy}
                className="primary"
                onClick={() => show("Recovery preview")}
              >
                Preview recovery · {selected.length}
                <ArrowRight />
              </button>
            )}
          </div>
        </div>
        {tab === 0 && (
          <section className="panel pipeline">
            <div className="head">
              <div className="actions">
                <h2>Delivery pipeline</h2>
                <span className="badge green">
                  {running
                    ? paused
                      ? "Paused"
                      : "Processing"
                    : "Scan complete"}
                </span>
              </div>
              <div className="actions">
                <code>
                  <Clock3 size={14} /> T+{s.clock}s
                </code>
                {running ? (
                  <>
                    <select
                      aria-label="Inject failure"
                      value={inject}
                      onChange={(e) => queue(e.target.value as Fault)}
                    >
                      {faults.slice(1).map((f) => (
                        <option key={f}>{f}</option>
                      ))}
                    </select>
                    <button
                      onClick={() => {
                        next.current = inject;
                        warn(inject + " queued for the next batch.");
                      }}
                    >
                      Inject next
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      disabled={busy}
                      onClick={() => show("Configure run")}
                    >
                      <SlidersHorizontal />
                      {s.config.scenario} · {s.config.rate}%
                    </button>
                    <button
                      disabled={busy}
                      onClick={() => show("Add transactions")}
                    >
                      <Plus />
                      Add event
                    </button>
                  </>
                )}
              </div>
            </div>
            <div className={"flow " + (running && !paused ? "live" : "")}>
              {stages.map((name, i) => {
                const Icon = icons[i];
                return (
                  <button
                    className={
                      "node " +
                      (stage === i ? "picked " : "") +
                      (i === 5 && issues.length
                        ? "issue"
                        : i === 3 && stageFail[i]
                          ? "attention"
                          : "")
                    }
                    key={name}
                    onClick={() => subset(i)}
                  >
                    <span className="nodeTop">
                      <span>
                        <Icon size={19} />
                      </span>
                      0{i + 1}
                    </span>
                    <b>{name}</b>
                    <strong>{groups[i].length.toLocaleString()}</strong>
                    <small>{names[i]}</small>
                    {i < 5 && (
                      <span className="connector">
                        <ChevronRight size={15} />
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
            <div className="strip">
              <span>
                Seed <b>{s.config.seed}</b>
              </span>
              <span>
                Watermark <b>{s.config.watermark}s</b>
              </span>
              <span title="Cumulative wall time for primary delivery batches">
                Delivery <b>{duration.toFixed(1)} ms</b>
              </span>
              <button
                disabled={busy}
                onClick={() =>
                  process(async () => {
                    await lab.advance(30);
                    await lab.deliver();
                  })
                }
              >
                Advance 30s <ArrowRight />
              </button>
              <button
                disabled={busy}
                onClick={() => start({ ...config, scenario: "Healthy" })}
              >
                Run healthy baseline
              </button>
            </div>
            {stage >= 0 && (
              <div className="notice">
                {notes[stage]} · {stageFail[stage]}{" "}
                {
                  [
                    "failed",
                    "excluded",
                    "waiting",
                    "unconfirmed",
                    "eligible without receipt",
                    "unresolved",
                  ][stage]
                }{" "}
                <button onClick={() => navigate(0)}>Clear stage</button>
              </div>
            )}
            {previous && (
              <div className="previous">
                Previous run · {previous.config.scenario} /{" "}
                {previous.config.seed} · {counts(previous)[4].length} receipts ·{" "}
                {counts(previous)[5].length} issues
              </div>
            )}
          </section>
        )}
        {review && (
          <section className="panel padded">
            <h2>{before ? "Recovery verification" : "Decision policy"}</h2>
            {before ? (
              <p role="status">
                Open issues {counts(before)[5].length} → {issues.length} ·
                Receipts {counts(before)[4].length} → {groups[4].length} ·{" "}
                {proof
                  ? "Repeat replay verified · no extra effects"
                  : "Repeat check failed"}
              </p>
            ) : (
              <p>
                {recoverable.filter((r) => r.observed === null).length} missing
                events qualify for replay.{" "}
                {recoverable.filter((r) => r.observed !== null).length} already
                have a receipt. {issues.length - recoverable.length} require
                waiting or investigation.
              </p>
            )}
            <div className="checks">
              {invariants(s).map(([n, ok]) => (
                <span key={n}>
                  {ok ? "✓" : "×"} {n}
                </span>
              ))}
            </div>
            <details>
              <summary>Recovery audit · {s.audits.length} decisions</summary>
              <Raw value={s.audits} />
            </details>
          </section>
        )}
        {tab < 2 && (
          <div className="split">
            <section className="panel list">
              <div className="head">
                <h2>
                  {review
                    ? "Review queue"
                    : stage >= 0
                      ? stages[stage] + " records"
                      : "Discrepancies"}{" "}
                  <em>{rows.length}</em>
                </h2>
                {!review ? (
                  <button
                    className="link"
                    disabled={busy}
                    onClick={() => navigate(1)}
                  >
                    Review recovery <ArrowRight />
                  </button>
                ) : (
                  <button
                    onClick={() =>
                      tick(selected.length ? [] : recoverable.map((r) => r.k))
                    }
                  >
                    {selected.length ? "Clear selection" : "Select safe"}
                  </button>
                )}
              </div>
              <div className="filters">
                <label>
                  <Search size={16} />
                  <input
                    aria-label="Search transactions"
                    placeholder="Search transaction ID"
                    value={search}
                    onChange={(e) => find(e.target.value)}
                  />
                </label>
                <select
                  aria-label="Filter status"
                  value={filter}
                  onChange={(e) => select(e.target.value)}
                >
                  {menu.map((f) => (
                    <option key={f} value={f}>
                      {f === "Open"
                        ? "Open issues"
                        : f === "Safe"
                          ? "Recoverable"
                          : f === "All"
                            ? "All records"
                            : f}
                    </option>
                  ))}
                </select>
              </div>
              <div className="scroll">
                <table>
                  <thead>
                    <tr>
                      {review && <th />}
                      <th>Transaction</th>
                      <th>Finding</th>
                      <th>Amount</th>
                      <th>Decision</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr
                        key={r.k}
                        className={r === current ? "sel" : ""}
                        onClick={() => {
                          focus(r.k);
                          if (innerWidth < 930 && !review)
                            requestAnimationFrame(() =>
                              document
                                .querySelector(".trace")
                                ?.scrollIntoView({ block: "start" }),
                            );
                        }}
                      >
                        {review && (
                          <td>
                            <input
                              type="checkbox"
                              aria-label={"Select " + id(r)}
                              disabled={!safe(r)}
                              checked={selected.includes(r.k)}
                              onChange={(e) =>
                                tick(
                                  e.target.checked
                                    ? [...selected, r.k]
                                    : selected.filter((x) => x !== r.k),
                                )
                              }
                            />
                          </td>
                        )}
                        <td>
                          <button className="mono">{id(r)}</button>
                        </td>
                        <td>
                          <span className={"badge " + color(r)}>
                            {r.status}
                          </span>
                        </td>
                        <td>{money(r.amount, r.currency)}</td>
                        <td>{r.decision}</td>
                        <td>
                          <ChevronRight size={14} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!rows.length && (
                  <p className="padded">
                    No matching discrepancies. Select All records to inspect
                    successful deliveries.
                  </p>
                )}
              </div>
            </section>
            {current ? (
              <Trace
                r={current}
                s={s}
                change={(c) => {
                  if (!busy)
                    void process(() => lab.resubmit(current.k, c)).then(() =>
                      lookup(current.k),
                    );
                }}
              />
            ) : (
              <section className="panel padded">
                <CheckCircle2 /> Select a transaction to inspect its lineage.
              </section>
            )}
          </div>
        )}
        {tab >= 2 && (
          <section className="panel padded">
            {tab === 2 ? (
              <>
                <div className="actions">
                  <select
                    aria-label="SQL question"
                    value={query}
                    onChange={(e) => sql(e.target.value as Query)}
                  >
                    {Object.keys(queries).map((q) => (
                      <option key={q}>{q}</option>
                    ))}
                  </select>
                  <button className="primary" onClick={() => sql(query)}>
                    <Terminal />
                    Run SQL
                  </button>
                </div>
                <p>
                  {query === "Missing receipts"
                    ? "Which eligible purchases lack receipts? The left join retains unmatched source keys, including pending requests."
                    : query === "Reconciliation"
                      ? "A full join preserves unexpected receipts. CASE checks conflicts and timing before deciding on replay."
                      : "Inspect grouped or filtered evidence from this run. Select a keyed row to trace it."}
                </p>
                <pre>{queries[query]}</pre>
                <details>
                  <summary>Schema, constraints and classification SQL</summary>
                  <pre>{migration}</pre>
                </details>
                <p>
                  {results.length} rows · {ms.toFixed(2)} ms wall time
                </p>
              </>
            ) : (
              <>
                <div className="actions">
                  <button onClick={() => navigate(3)}>
                    <RotateCcw />
                    Repeat experiment
                  </button>
                  <h2>Two sends · one lost acknowledgement</h2>
                </div>
                <p>
                  Both receivers accept the first $129 purchase. The sender
                  misses the reply and resends the same key. The naive ledger
                  appends it again. PostgreSQL rejects a second effect under a
                  unique key.
                </p>
                <div className="pair">
                  {["Naive", "Idempotent"].map((m) => (
                    <div key={m}>
                      {m} receipts
                      <strong>
                        {results.filter((r) => r.mode === m).length}
                      </strong>
                    </div>
                  ))}
                </div>
              </>
            )}
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    {fields.map((f) => (
                      <th key={f}>{f}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {results.map((r, i) => (
                    <tr
                      key={i}
                      onClick={() => {
                        if (tab === 2 && r.k) lookup(String(r.k));
                      }}
                    >
                      {fields.map((f) => (
                        <td key={f}>{String(r[f] ?? "—")}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}
        <footer>
          <span>
            Simulated ingestion only · No advertising attribution or uploads
          </span>
          <div>
            {["core.ts", "sql.ts", "core.test.ts"].map((f) => (
              <a key={f} href={repo + "/blob/main/src/" + f}>
                {f} ↗
              </a>
            ))}
          </div>
        </footer>
      </main>
      {modal && (
        <div className="overlay">
          <section role="dialog" aria-label={modal} className="panel modal">
            <div className="head">
              <h2>{modal}</h2>
              <button
                aria-label="Close"
                onClick={() => {
                  show("");
                  warn("");
                }}
              >
                <X />
              </button>
            </div>
            {error && <p className="bad">{error}</p>}
            {modal === "Configure run" && (
              <>
                <label>
                  Fault scenario
                  <select
                    value={config.scenario}
                    onChange={(e) =>
                      configure({
                        ...config,
                        scenario: e.target.value as Config["scenario"],
                      })
                    }
                  >
                    {["Compound", ...faults].map((f) => (
                      <option key={f}>{f}</option>
                    ))}
                  </select>
                </label>
                {(["seed", "rate", "watermark"] as const).map((k, i) => (
                  <label key={k}>
                    {
                      [
                        "Seed",
                        "Fault probability (%)",
                        "Lateness watermark (seconds)",
                      ][i]
                    }
                    <input
                      type="number"
                      value={config[k]}
                      onChange={(e) =>
                        configure({ ...config, [k]: +e.target.value })
                      }
                    />
                  </label>
                ))}
                <label>
                  Purchases (1–2000)
                  <input
                    type="number"
                    value={size}
                    onChange={(e) => resize(+e.target.value)}
                  />
                </label>
                <button className="primary" onClick={() => start()}>
                  Run new simulation
                </button>
              </>
            )}
            {modal === "Add transactions" && (
              <Importer
                add={(rows, f) =>
                  process(async () => {
                    await lab.add(rows, f);
                    await lab.deliver();
                  }).then(() => {
                    if (rows.length === 1 && rows[0]) {
                      select("All");
                      find(rows[0].id);
                    }
                  })
                }
              />
            )}
            {modal === "Export evidence" && (
              <>
                <button onClick={() => download("incident.html", incident(s))}>
                  Incident report · HTML
                </button>
                <button
                  onClick={() =>
                    download("trace.json", JSON.stringify(s, null, 2))
                  }
                >
                  Full trace · JSON
                </button>
                <button
                  onClick={() => download("findings.csv", csv(s.findings))}
                >
                  Findings · CSV
                </button>
              </>
            )}
            {modal === "Recovery preview" && (
              <>
                <p>
                  Only eligible keys with consistent evidence qualify. Retry
                  limit 4. Watermark {s.config.watermark}s. Current time T+
                  {s.clock}s.
                </p>
                {recoverable
                  .filter((r) => selected.includes(r.k))
                  .map((r) => (
                    <div key={r.k}>
                      <b>
                        {id(r)} · {r.decision}
                      </b>
                      <p>
                        {r.tries}/4 attempts ·{" "}
                        {r.observed === null
                          ? "No receipt · due +" + r.due + "s"
                          : "Matching receipt · no resend"}
                      </p>
                    </div>
                  ))}
                <button className="primary" disabled={busy} onClick={recover}>
                  <ShieldCheck />
                  Execute recovery
                </button>
              </>
            )}
          </section>
        </div>
      )}
    </>
  );
}
createRoot(document.getElementById("app")!).render(<App />);
