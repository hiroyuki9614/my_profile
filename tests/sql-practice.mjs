// Run against astro preview or the deployed site with BASE_URL=https://hiroyuki9614.com
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const base = process.env.BASE_URL || "http://127.0.0.1:4321";
const runId = new Date().toISOString();
const round = Number(process.env.SQL_ROUND ?? 0);
const widths = [360, 320, 390, 412, 768];
const width = widths[round % widths.length];
const local = ["127.0.0.1", "localhost"].includes(new URL(base).hostname);
const record = (fields) =>
  console.log(JSON.stringify({ runId, round, width, ...fields }));
let queries = 0;
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
try {
  const context = await browser.newContext({
    permissions: ["clipboard-read", "clipboard-write"],
  });
  // Nightly runs use only the local build. Never load third-party analytics.
  const isolate = async (ctx) => {
    if (local)
      await ctx.route("**/*", (r) =>
        new URL(r.request().url()).origin === base ? r.continue() : r.abort(),
      );
  };
  await isolate(context);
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
    await p.fill("#editor", sql);
    await p.click("#" + id);
    await ready(p);
    const result = await p.innerText(id === "plan" ? "#query-plan" : "#result");
    record({
      query: ++queries,
      sql,
      id,
      expected: String(expected),
      actual: result.slice(0, 180),
      ok: expected.test(result),
    });
    assert.match(result, expected, sql + " → " + result.slice(0, 150));
  }
  async function exportPreview() {
    const preview = page.locator("details").filter({ hasText: "共有するJSON" });
    return JSON.parse(await preview.locator("pre").textContent());
  }
  async function readDotContext(p = page) {
    const contextElement = p.locator("#dot-sql-context");
    assert.equal(await contextElement.count(), 1);
    return JSON.parse(await contextElement.textContent());
  }
  const workspacePositions = (p) =>
    p.evaluate(() => {
      const editor = document.querySelector(".practice-editor").getBoundingClientRect();
      const plan = document.querySelector("#query-plan").getBoundingClientRect();
      const task = document.querySelector(".practice-task").getBoundingClientRect();
      const result = document.querySelector("#result").getBoundingClientRect();
      return {
        editorRight: editor.right,
        editorTop: editor.top,
        editorBottom: editor.bottom,
        taskLeft: task.left,
        taskTop: task.top,
        taskBottom: task.bottom,
        planLeft: plan.left,
        planTop: plan.top,
        resultTop: result.top,
        resultBottom: result.bottom,
        viewportBottom: window.visualViewport?.height ?? innerHeight,
        desktop: innerWidth > 760,
        headerBackground: getComputedStyle(document.querySelector("header.header")).backgroundColor,
        pageBackground: getComputedStyle(document.body).backgroundColor,
      };
    });
  async function verifyResultScroll(p) {
    await p.evaluate(() => window.scrollTo(0, 0));
    const positions = await workspacePositions(p);
    assert.ok(positions.resultBottom <= positions.viewportBottom + 1, JSON.stringify(positions));
    await p.locator("#result .tableWrap").evaluate((scroller) => {
      scroller.scrollTop = scroller.scrollHeight;
    });
    assert.ok(await p.locator("#result .tableWrap").evaluate(el => el.scrollTop > 0 && el.clientHeight > 0));
  }
  const desktopPositions = await workspacePositions(page);
  assert.ok(desktopPositions.taskLeft > desktopPositions.editorRight);
  assert.equal(desktopPositions.taskTop, desktopPositions.editorTop);
  assert.equal(desktopPositions.planLeft, desktopPositions.taskLeft);
  assert.ok(desktopPositions.planTop >= desktopPositions.taskBottom);
  assert.ok(desktopPositions.resultBottom <= desktopPositions.viewportBottom);
  assert.equal(desktopPositions.headerBackground, "rgb(246, 246, 246)");
  assert.equal(desktopPositions.pageBackground, desktopPositions.headerBackground);

  const emptyDotContext = {
    version: 1,
    status: "ready",
    lastAction: null,
    result: null,
    executionPlan: null,
  };
  assert.deepEqual(await readDotContext(), emptyDotContext);
  const question = "#dot-ai-question";
  const response = "#dot-ai-response";
  const initialEditor = await page.inputValue("#editor");
  await page.locator(".practice-help-link").click();
  await page.fill(question, "集計のヒントは？");
  await page.press(question, "Control+Enter");
  await page.fill(response, "<em>SELECT 1</em>");
  await page.press(response, "Control+Enter");
  assert.equal(await page.inputValue(response), "<em>SELECT 1</em>");
  assert.equal(await page.locator("#dot-ai-help em").count(), 0);
  assert.equal(await page.inputValue("#editor"), initialEditor);
  assert.deepEqual(await readDotContext(), emptyDotContext);
  const catalog = page.locator(".practice-catalog");
  const preview = page.locator("#table-preview");
  const chooseTable = (name) => page.selectOption("#table-preview-select", name);
  const tableRows = () => preview.locator("tbody tr").evaluateAll((rows) =>
    rows.map((row) => Array.from(row.cells, (cell) => cell.textContent)),
  );
  await catalog.getByText("テーブルを見る", { exact: true }).click();
  await chooseTable("employees");
  assert.match(await preview.locator("thead").innerText(), /所属部署のID/);
  const initialSample = await tableRows();
  assert.equal(initialSample.length, 5);
  assert.deepEqual(initialSample[0], ["1", "社員1", "8"]);
  await catalog.getByText("テーブル間の関係（ER図）", { exact: true }).click();
  const staffRelations = await catalog.locator(".table-relations").innerText();
  assert.match(staffRelations, /departments[\s\S]*department_id/);
  assert.match(staffRelations, /salaries[\s\S]*employee_id/);
  assert.deepEqual(await readDotContext(), emptyDotContext);
  await catalog.getByText("テーブルを見る", { exact: true }).click();
  const numeric =
    "SELECT 9007199254740993, 9223372036854775807, -9223372036854775808, 1.5, 42";
  await run(numeric, /9007199254740993/);
  assert.deepEqual((await exportPreview()).rows[0], [
    "9007199254740993",
    "9223372036854775807",
    "-9223372036854775808",
    1.5,
    42,
  ]);
  await run("SELECT 1e999, -1e999, NULL", /Infinity/);
  assert.deepEqual((await exportPreview()).rows[0], [
    "Infinity",
    "-Infinity",
    null,
  ]);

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
      assert.deepEqual((await exportPreview()).rows, [[n]]);
      if (local) {
        const { sql, expected } = aggregate(theme, n);
        await run(sql, /変更 0/);
        const actual = (await exportPreview()).rows[0];
        record({ theme, n, sql, expected, actual, kind: "aggregate" });
        assert.deepEqual(actual, expected);
      }
    }
    const sampleTable = { staff: "employees", shop: "orders", jobs: "applications" }[theme];
    await catalog.getByText("テーブルを見る", { exact: true }).click();
    const previousContext = await readDotContext();
    await chooseTable(sampleTable);
    assert.equal((await tableRows()).length, 5);
    assert.deepEqual(await readDotContext(), previousContext);
    await catalog.getByText("テーブルを見る", { exact: true }).click();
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
  const changeName = "UPDATE employees SET name='練習用の名前' WHERE id=1";
  await run(changeName, /変更 1/);
  await catalog.getByText("テーブルを見る", { exact: true }).click();
  await chooseTable("employees");
  assert.deepEqual((await tableRows())[0], ["1", "練習用の名前", "8"]);
  assert.equal((await exportPreview()).sql, changeName);
  await catalog.getByText("テーブルを見る", { exact: true }).click();
  await run("UPDATE qa SET name='two'", /変更 1/);
  await run("SELECT * FROM qa", /two/);
  await run("DELETE FROM qa", /変更 1/);
  await run("INSERT INTO qa VALUES(1,NULL)", /NOT NULL/);
  await run("CREATE INDEX dept ON employees(department_id)", /変更 0/);
  const lastResult = await page.innerText("#result");
  const priorResult = (await readDotContext()).result;
  const planSql = "SELECT * FROM employees WHERE department_id=3";
  await run(planSql, /SEARCH.*dept/, page, "plan");
  assert.equal(await page.innerText("#result"), lastResult);
  const planExport = await exportPreview();
  assert.equal(planExport.sql, "EXPLAIN QUERY PLAN " + planSql);
  assert.ok(planExport.columns.includes("detail"));
  assert.ok(planExport.rows.some((row) => row.some((value) => /SEARCH.*dept/.test(value))));
  const afterPlan = await readDotContext();
  assert.equal(afterPlan.status, "ready");
  assert.deepEqual(afterPlan.lastAction, { type: "plan", sql: planExport.sql });
  assert.deepEqual(afterPlan.result, priorResult);
  assert.equal(afterPlan.executionPlan.sql, planExport.sql);
  assert.deepEqual(afterPlan.executionPlan.columns, planExport.columns);
  assert.deepEqual(afterPlan.executionPlan.rows, planExport.rows);
  await page.fill("#editor", "SELECT 987654 AS unsent");
  assert.deepEqual(await readDotContext(), afterPlan);
  await page.getByText("AIが読み取る要素", { exact: true }).click();
  assert.ok(await page.locator("#dot-sql-context").isVisible());
  await page.getByText("AIが読み取る要素", { exact: true }).click();
  const lastPlan = await page.innerText("#query-plan");
  await run("SELECT 4242 AS answer", /4242/);
  assert.equal(await page.innerText("#query-plan"), lastPlan);
  const afterRun = await readDotContext();
  assert.deepEqual(afterRun.lastAction, { type: "result", sql: "SELECT 4242 AS answer" });
  assert.deepEqual(afterRun.result.rows, [[4242]]);
  assert.deepEqual(afterRun.executionPlan, afterPlan.executionPlan);
  const beforeAdvice = await exportPreview();
  await page.fill(question, "直近の値は？");
  assert.equal(await page.inputValue(question), "直近の値は？");
  const value = (await readDotContext()).result.rows[0][0];
  await page.fill(response, `答えは ${value} です。\nSELECT 4242 AS answer`);
  assert.equal(await page.inputValue(response), "答えは 4242 です。\nSELECT 4242 AS answer");
  assert.deepEqual(await readDotContext(), afterRun);
  assert.deepEqual(await exportPreview(), beforeAdvice);
  assert.equal(await page.inputValue("#editor"), afterRun.result.sql);
  await run("SELECT * FROM missing_plan_table", /no such table/, page, "plan");
  const afterError = await readDotContext();
  assert.match(afterError.executionPlan.error, /no such table/);
  assert.deepEqual(afterError.result, afterRun.result);
  assert.match(await page.innerText("#result"), /4242/);
  if (local) {
    const dept = 1 + ((round * 7) % 20);
    const max = 1 + ((round * 313 + 999) % 10000);
    let sum = 0,
      count = 0;
    for (let i = 1; i <= max; i++) {
      if (1 + ((i * 7) % 20) !== dept) continue;
      sum += 200000 + ((i * 7919) % 500000);
      count++;
    }
    await run(
      `SELECT COUNT(*), COALESCE(SUM(amount),0) FROM employees JOIN salaries ON id=employee_id WHERE department_id=${dept} AND id<=${max}`,
      /変更 0/,
    );
    assert.deepEqual((await exportPreview()).rows, [[count, sum]]);
    await run("BEGIN", /変更 0/);
    await run("INSERT INTO qa VALUES(9,'trial')", /変更 1/);
    await run("ROLLBACK", /変更 0/);
    await run("SELECT COUNT(*) FROM qa", /変更 0/);
    assert.deepEqual((await exportPreview()).rows, [[0]]);
    const sibling = await context.newPage();
    await sibling.goto(base + "/sql-practice/");
    await ready(sibling);
    await run("SELECT * FROM qa", /no such table/, sibling);
    await sibling.close();
    await page.bringToFront();
  }
  await run("SELECT * FROM employees", /100件/);
  assert.equal(await page.locator("#result tbody tr").count(), 100);
  await verifyResultScroll(page);
  const sampled = (await readDotContext()).result;
  assert.equal(sampled.rows.length, 5);
  assert.equal(sampled.truncated, true);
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
  await page.getByText("JSONコピー", { exact: true }).click();
  await page.waitForFunction(async () =>
    (await navigator.clipboard.readText()).startsWith("{"),
  );
  assert.deepEqual(
    JSON.parse(await page.evaluate(() => navigator.clipboard.readText())),
    data,
  );
  await page.click("#share");
  await page.waitForFunction(async () =>
    (await navigator.clipboard.readText()).startsWith(location.origin),
  );
  await page.getByText("コピーしました", { exact: true }).waitFor();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  assert.ok(link.startsWith(base + "/sql-practice/#"));
  const isolated = await browser.newContext({
    viewport: { width, height: 800 },
  });
  await isolate(isolated);
  const other = await isolated.newPage();
  await other.goto(link);
  await ready(other);
  assert.equal(await other.inputValue("#editor"), sample);
  assert.equal(await other.inputValue(question), "");
  assert.equal(await other.inputValue(response), "");
  assert.ok(!decodeURIComponent(link).includes("直近の値"));
  assert.ok(!decodeURIComponent(link).includes("答えは"));
  assert.match(await other.innerText("#result"), /準備完了/);
  await other.locator(".practice-catalog summary").first().click();
  await other.selectOption("#table-preview-select", "employees");
  assert.match(await other.locator("#table-preview tbody tr").first().innerText(), /社員1/);
  assert.ok(await other.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await other.locator(".practice-catalog summary").first().click();
  assert.deepEqual(await readDotContext(other), emptyDotContext);
  await other.evaluate(() => window.scrollTo(0, 0));
  const smallPositions = await workspacePositions(other);
  if (smallPositions.desktop) {
    assert.ok(smallPositions.taskLeft > smallPositions.editorRight);
    assert.equal(smallPositions.planLeft, smallPositions.taskLeft);
  } else {
    assert.ok(smallPositions.taskTop >= smallPositions.editorBottom);
    assert.ok(smallPositions.resultTop >= smallPositions.taskBottom);
    assert.ok(smallPositions.planTop >= smallPositions.resultBottom);
  }
  await run("SELECT * FROM employees", /100件/, other);
  await verifyResultScroll(other);
  assert.equal(smallPositions.headerBackground, smallPositions.pageBackground);
  assert.ok(
    await other.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await run("SELECT * FROM qa", /no such table/, other);
  assert.equal(await page.inputValue(question), "直近の値は？");
  await page.click("#reset");
  assert.equal(await page.inputValue(question), "");
  assert.equal(await page.inputValue(response), "");
  await ready();
  assert.match(await page.innerText("#query-plan"), /「実行計画」を押す/);
  assert.deepEqual(await readDotContext(), emptyDotContext);
  await run("SELECT * FROM qa", /no such table/);
  console.log(
    "CRUD, DDL, constraints, plan, limits, escaping, JSON, fragment, isolation, mobile, reset OK",
  );
  const slow =
    "WITH RECURSIVE n(x) AS (VALUES(1) UNION ALL SELECT x+1 FROM n) SELECT sum(x) FROM n";
  await page.fill("#editor", slow);
  await page.click("#run");
  await page.fill("#editor", "SELECT 2");
  await page.click("#stop");
  await ready();
  assert.match(await page.innerText("#result"), /停止/);
  assert.equal((await exportPreview()).sql, slow);
  const stopped = await readDotContext();
  assert.deepEqual(stopped.lastAction, { type: "result", sql: slow });
  assert.match(stopped.result.error, /停止/);
  await run(slow, /タイムアウト/);
  await run("SELECT COUNT(*) FROM employees", /10000/);
  record({ done: true, queries, manualStops: 1 });
  console.log(base, "stop, timeout, recovery OK");
} finally {
  await browser.close();
}

// Compute independent expectations from the fixture rules, outside SQLite.
function aggregate(theme, n) {
  let amount = 0,
    sales = 0,
    qty = 0;
  for (let i = 1; i <= n; i++) {
    amount += 200000 + ((i * 7919) % 500000);
    const q = 1 + ((i * 13) % 7);
    qty += q;
    sales += q * (100 + (((1 + ((i * 17) % 500)) * 71) % 9000));
  }
  return {
    staff: {
      sql: "SELECT COUNT(*), MIN(c), MAX(c), SUM(pay) FROM (SELECT d.id, COUNT(*) c, SUM(amount) pay FROM departments d JOIN employees e ON e.department_id=d.id JOIN salaries s ON s.employee_id=e.id GROUP BY d.id)",
      expected: [20, n / 20, n / 20, amount],
    },
    shop: {
      sql: "SELECT COUNT(*), MIN(c), MAX(c), SUM(q), SUM(revenue) FROM (SELECT p.id, COUNT(*) c, SUM(quantity) q, SUM(price*quantity) revenue FROM products p JOIN orders o ON o.product_id=p.id JOIN inventory i ON i.product_id=p.id GROUP BY p.id)",
      expected: [500, n / 500, n / 500, qty, sales],
    },
    jobs: {
      sql: "SELECT COUNT(*), MIN(c), MAX(c), SUM(c) FROM (SELECT a.id, COUNT(DISTINCT j.id) c FROM applicants a JOIN applications x ON x.applicant_id=a.id JOIN jobs j ON x.job_id=j.id JOIN companies co ON j.company_id=co.id GROUP BY a.id)",
      expected: [5000, n / 5000, n / 5000, n],
    },
  }[theme];
}
