# How to audit a run

## Reproduce the default incident

One tab owns one in-memory PGlite database. Each new simulation replaces its tables transactionally. Export JSON before starting over. Separate tabs and CLI processes have independent databases. No purchase data leaves the runtime.

The public build uses React and esbuild. PGlite ships as WebAssembly and loads on first visit. The same [TypeScript engine](../src/core.ts) drives the browser and CLI. The browser releases work in twelve bounded batches for inspection. The CLI can submit the whole batch. Receipt order and request numbers can differ between batch schedules. Compare runs using the same configuration, batch schedule, clock steps and interactive inputs.

Seed 42 generates integer amounts with a 32-bit linear congruential generator. A second stream seeded with 43 gates each scheduled fault at 25%. Compound cycles through twelve failure modes by row position. Every seventeenth synthetic purchase is excluded. All times are virtual seconds from 2026-12-15 10:00 UTC. A newly submitted record gets its own watermark relative to ingestion.

## What the SQL proves

[Schema and executable queries](../src/sql.ts) · [Regression fixtures](../src/core.test.ts)

- A single PostgreSQL transaction inserts merchant rows and creates outbox rows from the eligible subset. A duplicate source key rolls back the whole import.
- The key joins merchant, action and order with a delimiter that is forbidden in all three components. USD, EUR, GBP and INR are modeled using two decimal places. The simulation bounds individual minor-unit amounts to 100 million. No currency conversion occurs.
- The simulated receiver commits its own receipt transaction **before** sender logging. It accepts a valid submitted payload independently of what the merchant ledger says. Receipts intentionally have no source foreign key. A receiver insert uses a unique identity and ON CONFLICT DO NOTHING. An existing receipt is then checked for payload equivalence. A changed amount or currency cannot overwrite it.
- The delivery log records the actual submitted amount, result, request sequence, fault, virtual time and recovery flag. The sender records the outcome and state together. Worker interruption is a modeled post-commit signal. It does not terminate an OS process.
- The findings view aggregates attempts by identity before a full outer join. Joining raw attempts would multiply receipts and exaggerate effects. The missing-receipt query is a left anti-join. It deliberately includes queued, rejected and unknown cases, so its result alone is unsafe as a replay list.
- The receipt primary key makes duplicate accepted identities unrepresentable in the normal receiver. The isolated comparison uses temporary tables and two real inserts per policy. The unguarded table retains two effects and the guarded table retains one. The lost response in this comparison is modeled by issuing the second insert unconditionally.

## Decision order

| Evidence | Decision |
|---|---|
| No eligible source, conflicting reuse, mismatched value or currency | Manual review |
| Timeout without reliable confirmation | Keep unknown, even after the watermark |
| Lost reply with matching independent receipt | Confirm locally without resend |
| Already accepted and consistent | Skip |
| Invalid amount or exhausted attempt budget | Dead letter |
| Queued, scheduled later or still inside the lateness window | Defer |
| Retryable failure, no receipt, watermark reached and retry due | Replay the original amount and currency |

The default recovery models a cleared outage. The engine's persistent-failure option exercises retry exhaustion. The initial failed attempt is due after two seconds. Further failures schedule four and eight second delays, then stop at four attempts. Advance the virtual clock to make delayed work eligible. Delivery and recovery are serialized in the UI. The receiver is the ultimate guard against repeated effects. An interrupted multi-step recovery may need a fresh reconciliation. There is no atomic transaction across sender and receiver.

The recovery screen automatically exercises the same selection again and compares findings and attempt counts. A second audit record is expected. The source digest covers original merchant rows, including planned faults. It is a change detector, not cryptographic proof. The trace reconstructs business stages from source fields, queue state, actual requests, independent receipts and recovery records. It is not an immutable timestamped log of every SQL instruction. The interface measures delivery and inspector query wall times, without assigning invented per-stage timings.

## Input and privacy boundaries

Use fictional records only. Add event accepts one JSON object, arrays or simple CSV with the exact header below. IDs accept letters, digits, underscores and hyphens. CSV fields must be unquoted and contain no commas. An import is limited to 1,000 records and a file to 300 KB.

```csv
merchant,action,id,amount,currency,eligible
shop,sale,TEST-301,15900,USD,true
shop,web,TEST-301,15900,USD,false
```

Use All records and select a matched transaction to resubmit it or send a conflicting value. Raw traces, findings and HTML reports are local downloads. Refreshing discards the database. The preview server only serves built files on loopback. There is no HTTP ingestion API, production worker, distributed lock, remote persistence, authenticated identity or shared multi-tenant state.

## Google measurement boundary

Google's [offline conversion guide](https://developers.google.com/google-ads/api/docs/conversions/upload-offline) directs new offline and enhanced conversions for leads implementations to Data Manager from June 15, 2026. The [ingest schema](https://developers.google.com/data-manager/api/reference/rest/v1/events/ingest) defines fields such as transactionId, eventTimestamp, conversionValue and currency. The local googleFields function demonstrates only this subset on synthetic purchases at the scenario epoch. It does not validate full destination configuration, authorization, matching identifiers or consent.

Google's [online event guide](https://developers.google.com/data-manager/api/devguides/events/google-ads/online/send-events) describes transaction-ID handling within conversion actions, validateOnly and fast-fail validation. The lab deliberately supports mixed per-item acceptance to exercise recovery. Its simulated receipt lookup and duplicate policy are local assumptions. They are not a prediction of Google API behavior. No Google ingestion, external authentication, receipt lookup or attribution has been tested.

## Benchmark and maintenance

Run `npm run bench` on Node 24. The following single sequential trial used Windows, Node 24.14.1, an Intel i5-1340P and PGlite 0.6.3. Both sizes used Compound, seed 42, 25% probability and a 30-second watermark. The smaller run includes cold WebAssembly initialization. The second reuses the engine and resets all tables. Generation and recovery are outside pipeline throughput. The query column includes full result materialization. Recovery includes before and after reads, writes and audit persistence.

| Rows | Generate ms | Pipeline ms | SQL ms | Recovery ms | Pipeline rows/s | Open before → after | Peak process RSS KiB |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 1,000 | 1.09 | 1,565.81 | 27.25 | 59.82 | 639 | 219 → 132 | 1,107,660 |
| 10,000 | 1.57 | 523.41 | 201.11 | 442.70 | 19,106 | 2,107 → 1,174 | 1,107,660 |

The larger trial found 561 missing, 372 lost replies, 191 pending, 199 unknown, 198 rejected, 181 conflicting identities, 211 value and 194 currency discrepancies. Another 187 keys had duplicate attempts without duplicate receipts. Peak RSS is a process high-water mark shared across trials. These are local measurements, unsuitable for network capacity planning. The 100,000-row experiment was omitted to limit memory and compute.

When extending the engine, add the new fault to the schedule, define its result and evidence in the receiver, update the SQL policy and add a regression proving unsafe replay stays blocked. A real adapter would need authorized sandbox testing, consent handling, destination-specific diagnostics and a durable sender lease. Never infer receipt-level capabilities from this simulator.
