import test from "node:test";
import assert from "node:assert/strict";
import {
  Lab,
  dataset,
  defaults,
  safe,
  key,
  validate,
  type Fault,
} from "./core";
test("scoped identities and strict money", () => {
  const p = dataset(1, 1)[0];
  assert.notEqual(key(p), key({ ...p, action: "other" }));
  assert.throws(() => validate({ ...p, amount: 0.1 }));
});
test("SQL invariants", async (t) => {
  const lab = new Lab(),
    input = dataset(120, 42);
  async function simulate(scenario: Fault | "Compound" = "Compound") {
    await lab.start(input, { ...defaults, scenario, rate: 100 });
    await lab.deliver();
    await lab.advance(30);
    return lab.evidence();
  }
  try {
    await t.test(
      "deterministic mixed batch, unknown and conflicting identities",
      async () => {
        const a = await simulate();
        assert.deepEqual(a, await simulate());
        for (const status of [
          "Unknown outcome",
          "Conflict",
          "Rejected",
          "Missing",
          "Pending",
          "Lost acknowledgement",
          "Duplicate attempt",
          "Value mismatch",
          "Currency mismatch",
        ])
          assert(a.findings.some((r) => r.status === status));
        assert(a.findings.every((r) => r.observed === null || r.eligible));
        const keys = a.findings.map((r) => r.k);
        const after = await lab.recover(keys);
        assert(
          after.every((r, i) =>
            !safe(a.findings[i])
              ? r.status === a.findings[i].status
              : r.status === "Recovered" &&
                r.amount === r.observed &&
                r.currency === r.seen,
          ),
        );
        assert.deepEqual(after, await lab.recover(keys));
        assert(await lab.sourceIntact());
      },
    );
    await t.test(
      "ACK loss confirms without a second submission, naive fixture duplicates",
      async () => {
        const a = await simulate("Lost ACK");
        await lab.recover(a.findings.map((r) => r.k));
        assert.deepEqual((await lab.evidence()).attempts, a.attempts);
        assert.deepEqual(
          (await lab.compare()).map((r) => r.mode),
          ["Naive", "Naive", "Idempotent"],
        );
      },
    );
    await t.test(
      "watermark boundary, exponential backoff and dead letter",
      async () => {
        await lab.start(input.slice(0, 1), {
          ...defaults,
          scenario: "Drop",
          rate: 100,
        });
        await lab.deliver();
        const get = async () => (await lab.findings())[0];
        await lab.advance(29);
        assert.equal((await get()).decision, "Defer");
        await lab.advance(1);
        for (const gap of [4, 8, 16]) {
          assert.equal((await get()).decision, "Replay");
          await lab.recover([key(input[0])], true);
          await lab.advance(gap);
        }
        assert.equal((await get()).state, "Dead");
      },
    );
    await t.test(
      "partial batch, rollback and independent unexpected receipt",
      async () => {
        await lab.start(input.slice(0, 2), {
          ...defaults,
          scenario: "Healthy",
        });
        await lab.deliver(2, "Invalid");
        await assert.rejects(lab.add([input[2], input[0]], "Healthy"));
        await lab.db.exec("INSERT INTO receipts VALUES('alien',100,'USD',0)");
        assert.deepEqual(
          (await lab.findings()).map((r) => r.status),
          ["Unexpected", "Rejected", "Matched"],
        );
      },
    );
  } finally {
    await lab.db.close();
  }
});
