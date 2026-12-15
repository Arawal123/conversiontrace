import { PGlite, type Transaction } from "@electric-sql/pglite";
import { migration, queries } from "./sql";
export const faults = [
  "Healthy",
  "Drop",
  "HTTP 429",
  "HTTP 503",
  "Invalid",
  "Duplicate",
  "Wrong value",
  "Wrong currency",
  "Delayed",
  "Lost ACK",
  "Interrupted",
  "Conflict",
  "Unknown",
] as const;
export type Fault = (typeof faults)[number];
export type Purchase = {
  merchant: string;
  action: string;
  id: string;
  amount: number;
  currency: string;
  eligible: boolean;
};
export type Row = {
  k: string;
  amount: number | null;
  currency: string | null;
  eligible: boolean | null;
  created: number;
  fault: Fault;
  state: string;
  due: number;
  observed: number | null;
  seen: string | null;
  received: number | null;
  tries: number;
  clock: number;
  watermark: number;
  status: string;
  decision: string;
};
export type Attempt = {
  k: string;
  seq: number;
  tick: number;
  fault: string;
  result: string;
  payload: Payload;
  recovery: boolean;
};
export type Payload = { key: string; amount: number; currency: string };
export const key = (p: Purchase) => [p.merchant, p.action, p.id].join("/");
export function validate(p: Purchase) {
  if (
    !p ||
    ![p.id, p.action, p.merchant].every(
      (x) => typeof x === "string" && /^[a-zA-Z0-9_-]{1,32}$/.test(x),
    ) ||
    !Number.isInteger(p.amount) ||
    p.amount < 1 ||
    p.amount > 100000000 ||
    !["USD", "EUR", "INR", "GBP"].includes(p.currency) ||
    typeof p.eligible !== "boolean"
  )
    throw Error(
      "Use fictional IDs, positive integer cents up to 100000000, USD/EUR/INR/GBP and a boolean eligible flag.",
    );
  return p;
}
export const stamp = (tick: number) =>
  new Date(Date.UTC(2026, 11, 15, 10, 0, tick)).toISOString();
export function googleFields(p: Purchase) {
  validate(p);
  return {
    transactionId: p.id,
    eventTimestamp: stamp(0),
    conversionValue: p.amount / 100,
    currency: p.currency,
  };
}
function random(seed: number) {
  let n = seed >>> 0;
  return () => {
    n = (Math.imul(n, 1664525) + 1013904223) >>> 0;
    return n / 4294967296;
  };
}
export function dataset(size: number, seed: number): Purchase[] {
  const rng = random(seed);
  return Array.from({ length: size }, (_, i) => ({
    merchant: "atlas",
    action: i % 5 ? "sale" : "web",
    id: "TX-" + (10001 + i),
    currency: "USD",
    amount: 1000 + Math.floor(rng() * 38000),
    eligible: i % 17 !== 16,
  }));
}
export type Config = {
  seed: number;
  scenario: Fault | "Compound";
  rate: number;
  watermark: number;
};
export const defaults: Config = {
  seed: 42,
  scenario: "Compound",
  rate: 25,
  watermark: 30,
};
export type Event = Payload & { fault: Fault; due: number };
type Result = {
  k: string;
  tick: number;
  fault: string;
  result: string;
  state: string;
  due: number;
  payload: Payload;
  recovery: boolean;
};
export interface Destination {
  capabilities: { lookup: boolean; idempotent: boolean };
  submit(
    tx: Transaction,
    events: Event[],
    tick: number,
    recovery: boolean,
  ): Promise<Result[]>;
}
export class Simulator implements Destination {
  capabilities = { lookup: true, idempotent: true };
  async submit(
    tx: Transaction,
    events: Event[],
    tick: number,
    recovery: boolean,
  ) {
    const valid = (e: Event) =>
      Number.isSafeInteger(e.amount) &&
      e.amount > 0 &&
      ["USD", "GBP", "INR", "EUR"].includes(e.currency);
    const candidates = events.filter(
      (e) =>
        valid(e) &&
        !["Drop", "HTTP 429", "HTTP 503", "Unknown"].includes(e.fault),
    );
    const inserted = await tx.query<{ k: string }>(
      `INSERT INTO receipts SELECT key,amount,currency,$2 FROM jsonb_to_recordset($1) AS x(key text,amount int,currency text) ON CONFLICT DO NOTHING RETURNING k`,
      [JSON.stringify(candidates), tick],
    );
    const fresh = new Set(inserted.rows.map((r) => r.k));
    const existing = new Map(
      (
        await tx.query<{ k: string; amount: number; currency: string }>(
          "SELECT k,amount::int,currency FROM receipts WHERE k=ANY($1::text[])",
          [candidates.filter((e) => !fresh.has(e.key)).map((e) => e.key)],
        )
      ).rows.map((r) => [r.k, r]),
    );
    return events.map((e) => {
      const k = e.key,
        old = existing.get(k);
      let result = fresh.has(k) ? "201 accepted" : "200 existing",
        state = "Committed";
      if (["Drop", "HTTP 429", "HTTP 503"].includes(e.fault)) {
        state = "Retry";
        result = e.fault === "Drop" ? "No response" : e.fault;
      } else if (!valid(e)) {
        state = "Dead";
        result = "422 invalid amount";
      } else if (e.fault === "Unknown") {
        state = "Unknown";
        result = "Timeout · no proof";
      } else if (
        old &&
        (old.amount !== e.amount || old.currency !== e.currency)
      ) {
        state = "Conflict";
        result = "Conflict";
      } else if (e.fault === "Lost ACK" || e.fault === "Interrupted") {
        state = "Lost";
        result = e.fault === "Lost ACK" ? "ACK lost" : "Worker interrupted";
      }
      return {
        k,
        tick,
        fault: e.fault,
        result,
        state,
        due: tick + 2,
        payload: { key: k, amount: e.amount, currency: e.currency },
        recovery,
      };
    });
  }
}
export const safe = (r: Row) =>
  ["Replay", "Confirm receipt"].includes(r.decision);
export const problem = (r: Row) =>
  !["Matched", "Excluded", "Recovered", "Duplicate attempt"].includes(r.status);
export class Lab {
  db = new PGlite();
  config = defaults;
  clock = 0;
  destination: Destination = new Simulator();
  private baseline = "";
  async start(input: Purchase[], c: Config) {
    if (
      !input.length ||
      input.length > 100000 ||
      !Number.isInteger(c.seed) ||
      !Number.isInteger(c.watermark) ||
      c.watermark < 0 ||
      !(c.rate >= 0 && c.rate <= 100) ||
      !(c.scenario === "Compound" || faults.includes(c.scenario))
    )
      throw Error("Invalid dataset or fault configuration");
    const rng = random(c.seed + 1);
    const rows = input.map((p, i) => {
      validate(p);
      const fault =
        rng() * 100 < c.rate
          ? c.scenario === "Compound"
            ? faults[1 + (i % (faults.length - 1))]
            : c.scenario
          : "Healthy";
      return {
        k: key(p),
        amount: p.amount,
        currency: p.currency,
        eligible: p.eligible,
        fault,
      };
    });
    if (new Set(rows.map((r) => r.k)).size !== rows.length)
      throw Error(
        "Duplicate source key. Use a trace to resubmit an existing identity.",
      );
    await this.db.exec(migration);
    await this.db.transaction(async (tx) => {
      await tx.exec(
        "TRUNCATE settings,merchant,outbox,attempts,receipts,audits RESTART IDENTITY",
      );
      await tx.query("INSERT INTO settings VALUES(0,$1,$2)", [
        c.watermark,
        c.seed,
      ]);
      await this.insert(tx, rows);
    });
    this.config = { ...c };
    this.clock = 0;
    this.baseline = await this.digest();
  }
  private async insert(tx: Transaction, rows: object[]) {
    await tx.query(
      `WITH s AS (INSERT INTO merchant SELECT x.*, (SELECT clock FROM settings) FROM jsonb_to_recordset($1) AS x(k text,amount bigint,currency text,eligible boolean,fault text) RETURNING *)
 INSERT INTO outbox SELECT k,'Queued',CASE WHEN fault='Delayed' THEN $2::int+60 ELSE $2::int END FROM s WHERE eligible`,
      [JSON.stringify(rows), this.clockForInsert],
    );
  }
  private clockForInsert = 0;
  async add(input: Purchase[], fault: Fault) {
    if (!input.length || input.length > 1000) throw Error("Import 1–1000 rows");
    this.clockForInsert = this.clock;
    try {
      await this.db.transaction((tx) =>
        this.insert(
          tx,
          input.map((p) => ({
            k: key(validate(p)),
            amount: p.amount,
            currency: p.currency,
            eligible: p.eligible,
            fault,
          })),
        ),
      );
    } finally {
      this.clockForInsert = 0;
    }
    this.baseline = await this.digest();
  }
  private async digest() {
    return (
      await this.db.query<{ d: string }>(
        "SELECT md5(string_agg(row_to_json(m)::text,',' ORDER BY k)) d FROM merchant m",
      )
    ).rows[0].d;
  }
  async sourceIntact() {
    return this.baseline === (await this.digest());
  }
  async findings() {
    return (await this.db.query<Row>(queries.Reconciliation)).rows;
  }
  async advance(seconds: number) {
    if (!Number.isInteger(seconds) || seconds < 0)
      throw Error("Clock must advance");
    this.clock += seconds;
    await this.db.query("UPDATE settings SET clock=$1", [this.clock]);
  }
  async deliver(limit = 100000, inject?: Fault) {
    const queue = (
      await this.db.query<{
        key: string;
        amount: number;
        currency: string;
        fault: Fault;
        due: number;
      }>(
        `SELECT k key,amount::int,currency,fault,due FROM outbox JOIN merchant USING(k) WHERE state='Queued' AND due<=$1 ORDER BY k LIMIT $2`,
        [this.clock, limit],
      )
    ).rows;
    if (inject === "Delayed" && queue.length) {
      await this.db.query("UPDATE outbox SET due=$1 WHERE k=$2", [
        this.clock + 60,
        queue[0].key,
      ]);
      queue.shift();
      inject = undefined;
    }
    const events = queue.map((r, i) => ({
      ...r,
      fault: i === 0 && inject ? inject : r.fault,
    }));
    await this.send(events, false);
    return events.length;
  }
  private async send(events: Event[], recovery: boolean) {
    if (!events.length) return;
    const payloads = events.map((e) => ({
      ...e,
      amount:
        e.fault === "Invalid"
          ? -1
          : e.amount + (e.fault === "Wrong value" ? 500 : 0),
      currency:
        e.fault === "Wrong currency"
          ? e.currency === "EUR"
            ? "USD"
            : "EUR"
          : e.currency,
    }));
    // Commit the receiver before sender acknowledgement. There is no shared atomic commit.
    const results = await this.db.transaction((tx) =>
      this.destination.submit(tx, payloads, this.clock, recovery),
    );
    await this.db.transaction(async (tx) => {
      await tx.query(
        `WITH x AS (SELECT * FROM jsonb_to_recordset($1) AS t(k text,tick int,fault text,result text,state text,due int,payload jsonb,recovery boolean)),
 logged AS (INSERT INTO attempts(k,tick,fault,result,payload,recovery) SELECT k,tick,fault,result,payload,recovery FROM x)
 UPDATE outbox o SET state=x.state,due=CASE WHEN x.state='Retry' THEN x.due ELSE o.due END FROM x WHERE o.k=x.k`,
        [JSON.stringify(results)],
      );
    });
    const repeat = events.filter(
      (e) => e.fault === "Duplicate" || e.fault === "Conflict",
    );
    if (repeat.length)
      await this.send(
        repeat.map((e) => ({
          ...e,
          amount: e.amount + (e.fault === "Conflict" ? 100 : 0),
          fault: "Healthy",
        })),
        false,
      );
  }
  async resubmit(k: string, conflict = false) {
    const r = (await this.findings()).find((r) => r.k === k);
    if (
      !r?.eligible ||
      r.observed === null ||
      !["Matched", "Duplicate attempt", "Recovered"].includes(r.status)
    )
      throw Error("Choose a matched receipt");
    await this.send(
      [
        {
          key: k,
          amount: r.amount! + (conflict ? 100 : 0),
          currency: r.currency!,
          fault: "Healthy",
          due: 0,
        },
      ],
      false,
    );
  }
  async recover(keys: string[], persistent = false) {
    const chosen = new Set(keys),
      before = await this.findings();
    const retry = before.filter(
      (r) => chosen.has(r.k) && r.decision === "Replay",
    );
    const confirm = before.filter(
      (r) => chosen.has(r.k) && r.decision === "Confirm receipt",
    );
    await this.db.query(
      "UPDATE outbox SET state='Recovered' WHERE k=ANY($1::text[]) AND state='Lost' AND EXISTS(SELECT 1 FROM receipts r WHERE r.k=outbox.k)",
      [confirm.map((r) => r.k)],
    );
    await this.send(
      retry.map((r) => ({
        key: r.k,
        amount: r.amount!,
        currency: r.currency!,
        due: 0,
        fault: persistent ? "HTTP 503" : "Healthy",
      })),
      true,
    );
    await this.db.query(
      `UPDATE outbox o SET state=CASE WHEN state='Committed' THEN 'Recovered' WHEN n>=4 THEN 'Dead' ELSE 'Retry' END,due=$2::int+power(2,n)::int FROM (SELECT k,count(*) n FROM attempts WHERE k=ANY($1::text[]) GROUP BY k) h WHERE o.k=h.k`,
      [retry.map((r) => r.k), this.clock],
    );
    const after = await this.findings(),
      map = new Map(after.map((r) => [r.k, r.status]));
    const audit = before
      .filter((r) => problem(r) || chosen.has(r.k))
      .map((r) => ({
        k: r.k,
        tick: this.clock,
        decision: !chosen.has(r.k) && safe(r) ? "Not selected" : r.decision,
        prior: r.status,
        final: map.get(r.k),
      }));
    await this.db.query(
      "INSERT INTO audits(k,tick,decision,prior,final) SELECT * FROM jsonb_to_recordset($1) AS t(k text,tick int,decision text,prior text,final text)",
      [JSON.stringify(audit)],
    );
    return after;
  }
  async evidence() {
    const attempts = (
      await this.db.query<Attempt>("SELECT * FROM attempts ORDER BY seq")
    ).rows;
    const audits = (
      await this.db.query<Record<string, unknown>>(
        "SELECT * FROM audits ORDER BY id",
      )
    ).rows;
    return {
      config: this.config,
      clock: this.clock,
      findings: await this.findings(),
      attempts,
      audits,
      sourceIntact: await this.sourceIntact(),
    };
  }
  async compare() {
    return this.db.transaction(async (tx) => {
      await tx.exec(
        "CREATE TEMP TABLE naive(k text,amount int) ON COMMIT DROP; CREATE TEMP TABLE guarded(k text PRIMARY KEY,amount int) ON COMMIT DROP",
      );
      for (let attempt = 0; attempt < 2; attempt++)
        await tx.exec(
          "INSERT INTO naive VALUES('atlas/sale/TX-ACK',12900); INSERT INTO guarded VALUES('atlas/sale/TX-ACK',12900) ON CONFLICT DO NOTHING",
        );
      return (
        await tx.query<Record<string, unknown>>(
          "SELECT 'Naive' mode,* FROM naive UNION ALL SELECT 'Idempotent',* FROM guarded",
        )
      ).rows;
    });
  }
}
export type Snapshot = Awaited<ReturnType<Lab["evidence"]>>;
