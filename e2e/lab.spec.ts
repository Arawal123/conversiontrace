import { test, expect } from "@playwright/test";
test("reconcile → inspect ACK loss → recover → verify repeat → SQL and isolated retry", async ({
  page,
}) => {
  page.on("pageerror", (e) => console.log(e.message.slice(0, 200)));
  await page.goto("./");
  const click = (name: RegExp) =>
    page.getByRole("button", { name }).first().click();
  await expect(page.getByText("ACK lost", { exact: true })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  if (!process.env.CI) await page.screenshot({ path: "docs/lab.png" });
  await click(/Run investigation/);
  await expect(page.getByText("Scan complete", { exact: true })).toBeVisible();
  await click(/Review recovery/);
  await click(/Preview recovery/);
  await click(/Execute recovery/);
  await expect(page.getByText(/Repeat replay verified/)).toBeVisible();
  await click(/SQL inspector/);
  await click(/Run SQL/);
  await expect(page.getByText(/ms wall time/)).toBeVisible();
  await click(/Retry comparison/);
  await expect(page.locator("tbody tr")).toHaveCount(3);
  await click(/Pipeline lab/);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    390,
  );
  if (!process.env.CI) await page.screenshot({ path: "docs/mobile.png" });
  await click(/Export/);
  const file = page.waitForEvent("download");
  await click(/Incident report/);
  expect((await file).suggestedFilename()).toBe("incident.html");
});
