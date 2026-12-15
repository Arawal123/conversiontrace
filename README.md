# ConversionTrace

**A merchant records a purchase. The measurement destination accepts it. The response never arrives. Should the sender retry?**

[Open the pipeline lab](https://arawal123.github.io/conversiontrace/) · [Read the SQL](src/sql.ts) · [Inspect the engine](src/core.ts) · [View CI](https://github.com/Arawal123/conversiontrace/actions)

ConversionTrace runs a checkout-to-receipt investigation in your browser. Synthetic purchases enter a transactional outbox. A seeded runtime introduces delivery failures. Independent PostgreSQL ledgers reveal what arrived, what changed and which requests are safe to replay.

[![Pipeline and receipt evidence for a lost acknowledgement](docs/lab.png)](https://arawal123.github.io/conversiontrace/)

## One incident, three different decisions

With seed 42, 113 of 120 purchases qualify. Only 97 receipts arrive. **32 issues** remain because a received event can still have the wrong value, a conflict or a lost reply.

| Evidence | Action | Effect |
|---|---|---|
| 8 eligible, overdue requests without receipts | Replay under original identities | 8 new receipts |
| 6 matching receipts without sender confirmation | Confirm locally | 0 new receipts |
| 18 pending, rejected, conflicting, inconsistent or unknown events | Defer or investigate | No blind replay |

Recovery leaves **105 receipts**. A repeated recovery checks the same keys again. The separate retry experiment shows why this matters. Two attempts yield two accepted rows without a uniqueness constraint and one with it.

## Investigate in 90 seconds

1. **0–20s** · Choose **Run healthy baseline**, then **Run investigation**. Both use the same seeded purchases. Pause to inject another fault.
2. **20–40s** · Open TX-10045. Compare the $180 source purchase and matching receipt. Expand raw records and find the lost acknowledgement.
3. **40–55s** · In **SQL inspector**, run Missing receipts. Decide why a row in this anti-join might still be unsafe to replay.
4. **55–75s** · In **Recovery**, preview the selected identities, execute and check the repeat verification.
5. **75–90s** · Open **Retry comparison**, then export the HTML incident report.

[Mobile view](docs/mobile.png) · [Import a custom dataset and inspect failure semantics](docs/engineering.md)

## Architecture

```mermaid
flowchart LR
  subgraph Sender
    A[Merchant ledger] -->|Atomic eligible insert| B[Outbox]
    B --> C[Transport and faults]
    C --> D[Attempt log]
  end
  C -->|Separate commit| E[Unique destination receipts]
  A --> F[SQL reconciliation]
  E --> F
  D --> F
  F --> G{Decision}
  G -->|Safe replay| C
  G -->|Confirm or hold| H[Audit]
```

TypeScript, React and PGlite run on static GitHub Pages. The CLI uses the same core. Each tab has a private, ephemeral database. The simulator models separate commits inside one process. Idempotent destination effects depend on a receiver contract. Delivery can repeat. An accepted receipt says nothing about advertising attribution.

## Run locally

```sh
git clone https://github.com/Arawal123/conversiontrace.git
cd conversiontrace
npm ci
npm run build
npm run preview
```

Open [127.0.0.1:4217](http://127.0.0.1:4217). With Node 24, these commands also work independently of the UI.

```sh
npm run lab -- --size 120 --seed 42 --scenario Compound --rate 25 --watermark 30 --recover --export run.json
npm run check
npm test
npm run bench
```

For the [browser walkthrough](e2e/lab.spec.ts), use Chrome locally and run `npm run e2e`. CI uses Chromium. The [core tests](src/core.test.ts) exercise deterministic replay, rollback, mixed batches, expired retries, conflicts and unknown outcomes.

**Measured locally** · 10,000 synthetic purchases, 2,107 open issues, 933 resolved, 1,174 held. Full SQL reconciliation took 201 ms in one warm run. [Benchmark conditions, cold start, limitations and API references](docs/engineering.md#benchmark-and-maintenance).

This independent lab uses no customer data or external measurement endpoint. Google Data Manager field mapping is documentation-derived and partial. No Google uploads or API connectivity are claimed. AI-assisted implementation.
