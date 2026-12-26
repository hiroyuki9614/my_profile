// Run against astro preview or the deployed site with BASE_URL=https://hiroyuki9614.com
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const base = process.env.BASE_URL || "http://127.0.0.1:4321";
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
try {
  const context = await browser.newContext({
    permissions: ["clipboard-read", "clipboard-write"],
  });
  const page = await context.newPage();
  page.on("pageerror", console.error);
  await page.route("https://www.googletagmanager.com/**", (r) => r.abort());
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await page.locator('nav a[href="/sql-practice/"]').click();
  await page.waitForURL("**/sql-practice/");
  const ready = (p = page) =>
    p.waitForSelector("#run:enabled", { timeout: 50000 });
  await ready();
  assert.equal(
    await page.locator('script[src*="googletagmanager"]').count(),
    0,
  );
  async function run(sql, expected, p = page, id = "run") {
    await p.fill("textarea", sql);
    await p.click("#" + id);
    await ready(p);
    const result = await p.innerText("#result");
    assert.match(result, expected, sql + " → " + result.slice(0, 150));
  }
  for (const [theme, table] of Object.entries({
    staff: "employees",
    shop: "orders",
    jobs: "applications",
  })) {
    await page.selectOption("#theme", theme);
    for (const n of [10000, 100000, 300000]) {
      await page.selectOption("#size", String(n));
      await page.waitForFunction(
        (text) => document.querySelector("#counts").innerText.includes(text),
        n.toLocaleString("ja-JP"),
        { timeout: 45000 },
      );
      await run("SELECT COUNT(*) FROM " + table, new RegExp(n));
    }
    console.log(theme, "10k/100k/300k OK");
    await page.selectOption("#size", "10000");
    await ready();
    if (theme === "shop")
      await run(
        "SELECT SUM(price*quantity) FROM orders JOIN products ON product_id=products.id",
        /\d{6}/,
      );
    if (theme === "jobs")
      await run("INSERT INTO applications VALUES(1,-1)", /FOREIGN KEY/);
  }
  await page.selectOption("#theme", "staff");
  await ready();
  await run(
    "CREATE TABLE qa(id INTEGER PRIMARY KEY, name TEXT NOT NULL)",
    /変更 0/,
  );
  await run("INSERT INTO qa VALUES(1,'one')", /変更 1/);
  await run("UPDATE qa SET name='two'", /変更 1/);
  await run("SELECT * FROM qa", /two/);
  await run("DELETE FROM qa", /変更 1/);
  await run("INSERT INTO qa VALUES(1,NULL)", /NOT NULL/);
  await run("CREATE INDEX dept ON employees(department_id)", /変更 0/);
  await run(
    "SELECT * FROM employees WHERE department_id=3",
    /SEARCH.*dept/,
    page,
    "plan",
  );
  await run("SELECT * FROM employees", /100件/);
  assert.equal(await page.locator("tbody tr").count(), 100);
  const sample = "SELECT '<script>alert(1)</script>' AS value";
  await run(sample, /script/);
  assert.equal(await page.locator("#result script").count(), 0);
  const download = page.waitForEvent("download");
  await page.getByText("JSON保存").click();
  const data = JSON.parse(
    await readFile(await (await download).path(), "utf8"),
  );
  assert.equal(data.sql, sample);
  assert.equal(data.rows[0][0], "<script>alert(1)</script>");
  assert.ok(data.schema.length && data.ms >= 0 && data.problem === "staff-01");
  await page.click("#share");
  await page.getByText("コピーしました", { exact: true }).waitFor();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  assert.ok(link.startsWith(base + "/sql-practice/#"));
  const other = await browser.newPage({
    viewport: { width: 360, height: 800 },
  });
  await other.goto(link);
  await ready(other);
  assert.equal(await other.inputValue("textarea"), sample);
  assert.match(await other.innerText("#result"), /準備完了/);
  assert.ok(
    await other.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await run("SELECT * FROM qa", /no such table/, other);
  await page.click("#reset");
  await ready();
  await run("SELECT * FROM qa", /no such table/);
  console.log(
    "CRUD, DDL, constraints, plan, limits, escaping, JSON, fragment, isolation, mobile, reset OK",
  );
  const slow =
    "WITH RECURSIVE n(x) AS (VALUES(1) UNION ALL SELECT x+1 FROM n) SELECT sum(x) FROM n";
  await page.fill("textarea", slow);
  await page.click("#run");
  await page.click("#stop");
  await ready();
  assert.match(await page.innerText("#result"), /停止/);
  await run(slow, /タイムアウト/);
  await run("SELECT COUNT(*) FROM employees", /10000/);
  console.log(base, "stop, timeout, recovery OK");
} finally {
  await browser.close();
}
