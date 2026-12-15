import { Lab, dataset, defaults, safe, problem, type Config } from "./core";
import { writeFileSync } from "node:fs";
const args = process.argv.slice(2);
function option(flag: string, fallback: string) {
  const index = args.indexOf("--" + flag);
  return index < 0 ? fallback : args[index + 1];
}
const config: Config = {
  ...defaults,
  seed: +option("seed", "42"),
  scenario: option("scenario", "Compound") as Config["scenario"],
  rate: +option("rate", "25"),
  watermark: +option("watermark", "30"),
};
const lab = new Lab();
const bench = args.includes("--bench");
try {
  for (const size of bench ? [1000, 10000] : [+option("size", "120")]) {
    const now = () => performance.now(),
      start = now(),
      data = dataset(size, config.seed),
      a = now();
    await lab.start(data, config);
    await lab.deliver();
    await lab.advance(config.watermark);
    const b = now(),
      rows = await lab.findings(),
      c = now();
    const keys = rows.filter(safe).map((r) => r.k);
    const after =
      bench || args.includes("--recover") ? await lab.recover(keys) : rows;
    const d = now();
    const counts = Object.fromEntries(
      Object.entries(Object.groupBy(rows, (r) => r.status)).map(([k, v]) => [
        k,
        v!.length,
      ]),
    );
    console.log(
      JSON.stringify({
        size,
        config,
        counts,
        issues: rows.filter(problem).length,
        remaining: after.filter(problem).length,
        generatedMs: a - start,
        pipelineMs: b - a,
        queryMs: c - b,
        recoveryMs: d - c,
        rowsPerSec: Math.round((size * 1000) / (b - a)),
        peakRSSKiB: process.resourceUsage().maxRSS,
      }),
    );
    if (args.includes("--export"))
      writeFileSync(
        option("export", "run.json"),
        JSON.stringify(await lab.evidence(), null, 2),
      );
  }
} finally {
  await lab.db.close();
}
