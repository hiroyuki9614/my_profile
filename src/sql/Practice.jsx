import { useEffect, useRef, useState } from "react";
import workerUrl from "./database.js?url&no-inline";
import engine from "sql.js/dist/sql-wasm-browser.js?url&no-inline";
import wasm from "sql.js/dist/sql-wasm-browser.wasm?url";
import "./practice.css";

const themes = {
  staff: [
    "社員・部署・給与",
    "部署別の平均給与を高い順に並べよう。",
    "employees を軸に部署と給与を JOIN します。",
    "部署 ID で GROUP BY し、AVG(amount) を降順に。",
    "SELECT * FROM employees LIMIT 5;",
    "department_id に索引を作り、WHERE department_id = 3 の実行計画を比較してみよう。",
  ],
  shop: [
    "EC・商品・注文・在庫",
    "売上上位5商品の名前と売上額を出そう。",
    "orders と products を product_id と id で結びます。",
    "SUM(quantity * price) を商品ごとに集計し、降順で LIMIT 5。",
    "SELECT * FROM orders LIMIT 5;",
    "inventory を結合して残りの在庫も表示してみよう。",
  ],
  jobs: [
    "求人・企業・応募者",
    "企業ごとに応募した人数を重複なく数えよう。",
    "applications が応募者と求人をつなぐ中間テーブルです。",
    "jobs と companies を結合し、企業別に COUNT(DISTINCT applicant_id) を使います。",
    "SELECT * FROM applications LIMIT 5;",
    "存在しない求人への応募を INSERT して外部キー制約を確認しよう。",
  ],
};
const tableLabels = {
  departments: ["部署", { id: "部署ID", name: "部署名" }],
  employees: ["社員", { id: "社員ID", name: "社員名", department_id: "所属部署のID" }],
  salaries: ["給与", { employee_id: "社員のID", amount: "給与額" }],
  products: ["商品", { id: "商品ID", name: "商品名", price: "商品単価" }],
  inventory: ["在庫", { product_id: "商品ID", stock: "在庫数" }],
  orders: ["注文", {
    id: "注文ID",
    product_id: "注文した商品のID",
    quantity: "注文数",
    ordered_on: "注文日",
  }],
  companies: ["企業", { id: "企業ID", name: "企業名" }],
  jobs: ["求人", { id: "求人ID", company_id: "募集した企業のID", title: "求人タイトル" }],
  applicants: ["応募者", { id: "応募者ID", name: "応募者名" }],
  applications: ["応募", { applicant_id: "応募者のID", job_id: "応募先の求人ID" }],
};

function TableExplorer({ tables, loading }) {
  const [selectedName, setSelectedName] = useState("");
  const table = tables?.find(({ name }) => name === selectedName) ?? tables?.[0];

  return (
    <details className="practice-catalog">
      <summary>テーブルを見る</summary>
      {table ? (
        <>
          <label htmlFor="table-preview-select">テーブル</label>{" "}
          <select
            id="table-preview-select"
            value={table.name}
            onChange={(event) => setSelectedName(event.target.value)}
          >
            {tables.map(({ name }) => (
              <option value={name} key={name}>
                {tableLabels[name][0]}（{name}）
              </option>
            ))}
          </select>
          {table.rows.length ? (
            <div
              className="tableWrap"
              tabIndex={0}
              role="region"
              aria-label={tableLabels[table.name][0] + "の先頭5件"}
            >
              <table id="table-preview">
                <caption>先頭{table.rows.length}件</caption>
                <thead>
                  <tr>
                    {table.columns.map((column) => (
                      <th key={column} scope="col">
                        <code>{column}</code>
                        <span>{Object.hasOwn(tableLabels[table.name][1], column)
                          ? tableLabels[table.name][1][column]
                          : "説明なし"}</span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {table.rows.map((row, index) => (
                    <tr key={index}>
                      {row.map((value, column) => (
                        <td key={column}>{value ?? "NULL"}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p>このテーブルにはデータがありません。</p>
          )}
          <details>
            <summary>テーブル間の関係（ER図）</summary>
            {tables.some(({ relations }) => relations.length) ? (
              <ul className="table-relations">
                {tables.flatMap(({ name, relations }) =>
                  relations.map(({ parent, parentColumns, childColumns, oneToOne }, index) => (
                    <li key={name + ":" + index}>
                      <span>
                        <code>{parent}</code>
                        <code>{parentColumns.filter(Boolean).join(", ") || "主キー"}</code>
                      </span>
                      <span className="relation-cardinality">
                        <span aria-hidden="true">─</span> {oneToOne ? "1 対 0〜1" : "1 対 多"} <span aria-hidden="true">─</span>
                      </span>
                      <span>
                        <code>{name}</code>
                        <code>{childColumns.join(", ")}</code>
                      </span>
                    </li>
                  )),
                )}
              </ul>
            ) : (
              <p>表示できる外部キーの関係がありません。</p>
            )}
          </details>
        </>
      ) : (
        <p role="status">
          {loading
            ? "データを準備しています。"
            : tables === null
              ? "テーブルを表示できませんでした。"
              : "表示できる練習用テーブルがありません。"}
        </p>
      )}
    </details>
  );
}

const sizes = [10000, 100000, 300000];
function initial() {
  const params = new URLSearchParams(
    location.hash.length <= 100000 ? location.hash.slice(1) : "",
  );
  const theme = Object.hasOwn(themes, params.get("theme"))
    ? params.get("theme")
    : "staff";
  const size = Number(params.get("size"));
  const shared = params.get("sql");
  return {
    theme,
    size: sizes.includes(size) ? size : sizes[0],
    sql: shared?.length <= 8000 ? shared : themes[theme][4],
    shared: !!shared,
  };
}

function browserOutput(output, maxRows) {
  if (!output) return null;
  const { sql, columns, rows, more, wide, ms, changes, error } = output;
  return {
    sql,
    columns,
    rows: rows?.slice(0, maxRows),
    truncated: rows ? more || rows.length > maxRows : undefined,
    wide,
    ms,
    changes,
    error,
  };
}

function Output({ id, title, output, status }) {
  const detailColumn =
    id === "query-plan" ? output?.columns?.indexOf("detail") ?? -1 : -1;

  return (
    <section id={id} aria-labelledby={id + "-heading"}>
      <h2 id={id + "-heading"}>{title}</h2>
      {status ? (
        <p role="status">{status}</p>
      ) : output?.error ? (
        <p role="alert">{output.error}</p>
      ) : output ? (
        <>
          <p role="status" className="output-summary">
            {output.rows.length}
            {output.more ? "件以上（先頭100件）" : "件"}
            {id === "result" && " ・ 変更 " + output.changes + "件"}
            {output.wide && " ・ 先頭20列"}
            {output.ms != null && " ・ " + output.ms + " ms"}
          </p>
          {detailColumn >= 0 ? (
            <ol className="plan-steps">
              {output.rows.map((row, i) => (
                <li key={i}><code>{row[detailColumn]}</code></li>
              ))}
            </ol>
          ) : !!output.columns?.length && (
            <div className="tableWrap" tabIndex={0} role="region" aria-label={title}>
              <table>
                <thead>
                  <tr>
                    {output.columns.map((column, i) => (
                      <th key={i} scope="col">{column}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {output.rows.map((row, i) => (
                    <tr key={i}>
                      {row.map((value, j) => <td key={j}>{value ?? "NULL"}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      ) : null}
    </section>
  );
}

export default function Practice() {
  const [seed] = useState(initial);
  const [theme, setTheme] = useState(seed.theme),
    [size, setSize] = useState(seed.size);
  const [sql, setSql] = useState(seed.sql),
    [hint, setHint] = useState(0);
  const [state, setState] = useState("loading"),
    [counts, setCounts] = useState({});
  const [tables, setTables] = useState([]),
    [schema, setSchema] = useState([]),
    [log, setLog] = useState([]),
    [outputs, setOutputs] = useState({}),
    [note, setNote] = useState("");
  const question = useRef(null);
  const response = useRef(null);
  const executing = useRef(null);
  const worker = useRef(),
    timer = useRef();
  const lesson = themes[theme],
    latest = log[0],
    ready = state === "ready",
    running = state === "result" || state === "plan";
  function dispose() {
    clearTimeout(timer.current);
    worker.current?.terminate();
    worker.current = null;
    executing.current = null;
  }
  function start(t, n, { kind, entry } = {}) {
    dispose();
    if (question.current) question.current.value = "";
    if (response.current) response.current.value = "";
    setState("loading");
    setCounts({});
    setTables([]);
    setSchema([]);
    setNote("");
    setLog(entry ? [entry] : []);
    setOutputs(entry ? { [kind]: entry } : {});
    const w = new Worker(workerUrl);
    worker.current = w;
    function fail() {
      dispose();
      setState("failed");
    }
    w.onerror = fail;
    timer.current = setTimeout(fail, 45000);
    w.onmessage = ({ data }) => {
      if (w !== worker.current) return;
      if (data.error) return fail();
      clearTimeout(timer.current);
      setSchema(data.schema);
      setCounts(data.counts);
      setTables(data.tables);
      setState("ready");
    };
    w.postMessage({ engine, wasm, theme: t, size: n });
  }
  useEffect(() => {
    if (location.hash) history.replaceState(null, "", location.pathname);
    start(theme, size);
    return dispose;
  }, [theme, size]);
  function run(kind = "result") {
    if (!ready || executing.current || !sql.trim()) return;
    const w = worker.current;
    const query = (kind === "plan" ? "EXPLAIN QUERY PLAN " : "") + sql;
    executing.current = { kind, sql: query };
    setState(kind);
    setNote("");
    timer.current = setTimeout(
      () =>
        start(theme, size, {
          kind,
          entry: {
            error: "タイムアウト（5秒）で初期化しました",
            sql: query,
            ms: 5000,
            schema,
          },
        }),
      5000,
    );
    w.onerror = () =>
      w === worker.current &&
      start(theme, size, {
        kind,
        entry: { error: "実行失敗のため初期化しました", sql: query, schema },
      });
    w.onmessage = ({ data }) => {
      if (w !== worker.current) return;
      clearTimeout(timer.current);
      executing.current = null;
      const { tables: currentTables, ...output } = data;
      if (currentTables !== undefined) setTables(currentTables);
      if (output.schema) setSchema(output.schema);
      const entry = { ...output, sql: query, schema };
      setOutputs((old) => ({ ...old, [kind]: entry }));
      setLog((old) => [
        entry,
        ...old.slice(0, 9).map(({ sql, error, ms }) => ({ sql, error, ms })),
      ]);
      setState("ready");
    };
    w.postMessage({ sql: query });
  }

  function stop() {
    const request = executing.current;
    if (!request) return;
    start(theme, size, {
      kind: request.kind,
      entry: { error: "停止して初期化しました", sql: request.sql, schema },
    });
  }

  const json =
    latest &&
    JSON.stringify(
      {
        problem: theme + "-01",
        task: lesson[1],
        size,
        ...latest,
        rows: latest.rows?.slice(0, 5),
        sampleLimit: 5,
      },
      null,
      2,
    );
  const dotContext = {
    version: 1,
    status: running ? "running" : state,
    lastAction: latest
      ? { type: outputs.plan === latest ? "plan" : "result", sql: latest.sql }
      : null,
    result: browserOutput(outputs.result, 5),
    executionPlan: browserOutput(outputs.plan, 100),
  };

  async function copy(value) {
    try {
      await navigator.clipboard.writeText(value);
      setNote("コピーしました");
    } catch {
      setNote("コピーできません。ブラウザの権限を確認してください。");
    }
  }
  function download() {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(
      new Blob([json], { type: "application/json" }),
    );
    a.download = "sql-practice.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  return (
    <main className="practice">
      <div className="practice-viewport">
        <div className="bar">
          <h1>SQL 練習室</h1>
          <small>SQLite・架空データ</small>
          <a className="practice-help-link" href="#dot-ai-help">AIに相談 ↓</a>
        </div>
        <div className="bar practice-settings">
          <label>
            テーマ{" "}
            <select
              id="theme"
              value={theme}
              onChange={(e) => {
                const t = e.target.value;
                setTheme(t);
                setHint(0);
                setSql(themes[t][4]);
              }}
            >
              {Object.entries(themes).map(([k, v]) => (
                <option key={k} value={k}>
                  {v[0]}
                </option>
              ))}
            </select>
          </label>
          <label>
            主テーブル{" "}
            <select
              id="size"
              value={size}
              onChange={(e) => setSize(+e.target.value)}
            >
              {sizes.map((n) => (
                <option key={n} value={n}>
                  {n / 10000}万件
                </option>
              ))}
            </select>
          </label>
          <button id="reset" onClick={() => start(theme, size)}>
            DBをリセット
          </button>
        </div>
        <TableExplorer tables={tables} loading={state === "loading"} />
        <div className="practice-workspace">
          <section className="practice-editor">
            <div className="bar">
              <label htmlFor="editor">SQL（先頭の1文を実行）</label>
              <button onClick={() => setSql(lesson[4])}>例に戻す</button>
            </div>
            {seed.shared && (
              <p>
                共有リンクから読み込みました。実行前にSQLを確認してください。
              </p>
            )}
            <textarea
              id="editor"
              aria-label="SQL"
              spellCheck={false}
              autoComplete="off"
              maxLength={8000}
              value={sql}
              onChange={(e) => setSql(e.target.value)}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === "Enter") run();
              }}
            />
            <div className="bar practice-actions">
              <button
                id="run"
                disabled={!ready || !sql.trim()}
                onClick={() => run()}
              >
                実行
              </button>
              <button
                id="plan"
                aria-controls="query-plan"
                disabled={!ready || !sql.trim()}
                onClick={() => run("plan")}
              >
                実行計画
              </button>
              <button id="stop" disabled={!running} onClick={stop}>
                停止
              </button>
              <small>Ctrl / ⌘ + Enter</small>
            </div>
          </section>
          <section className="practice-task" aria-labelledby="practice-task-heading">
            <div className="practice-task-intro">
              <div>
                <p className="section-label">課題</p>
                <h2 id="practice-task-heading">{lesson[1]}</h2>
              </div>
              {hint < 2 && (
                <button onClick={() => setHint(hint + 1)}>
                  ヒント {hint + 1} / 2
                </button>
              )}
            </div>
            {lesson.slice(2, 2 + hint).map((v) => (
              <p key={v}>{v}</p>
            ))}
            {hint === 2 && <p>応用｜{lesson[5]}</p>}
          </section>
          <Output
            id="result"
            title="実行結果"
            output={outputs.result}
            status={
              {
                loading: "データ生成中…",
                failed: "初期化失敗。DBをリセットしてください。",
                result: "実行中…",
              }[state] ?? (!outputs.result ? "準備完了。SQLを実行してください。" : "")
            }
          />
          <Output
            id="query-plan"
            title="実行計画"
            output={outputs.plan}
            status={
              state === "plan"
                ? "計画を取得中…"
                : !outputs.plan
                  ? "「実行計画」を押すと表示します。"
                  : ""
            }
          />
        </div>
      </div>
      <p className="practice-reset-note">
        テーマや件数の変更、再読み込み、停止、5秒の時間切れでDBと履歴を初期化します。
      </p>
      <section id="dot-ai-help" aria-labelledby="dot-ai-title">
        <h2 id="dot-ai-title">Dot・AIへの質問と回答</h2>
        <p>質問を書いたら、このタブを操作できるDotやAIに「質問を読んで、回答欄に書いて」と伝えてください。自動送信はありません。</p>
        <div className="practice-dialogue">
          <div>
            <label htmlFor="dot-ai-question">あなたの質問</label>
            <textarea
              id="dot-ai-question"
              ref={question}
              autoComplete="off"
              spellCheck={false}
              rows={6}
              placeholder="例）部署ごとの人数を数えるには？ ヒントだけください。"
            />
          </div>
          <div>
            <label htmlFor="dot-ai-response">Dot・AIの回答</label>
            <textarea
              id="dot-ai-response"
              ref={response}
              autoComplete="off"
              spellCheck={false}
              rows={6}
              placeholder="ヒントやSQL例を書き込む欄です。試すSQLは自分で選んでSQL入力欄にコピーしてください。"
            />
          </div>
        </div>
        <small>このタブだけで使えます。DBの初期化や再読み込みで両欄は消えます。共有JSONやSQLリンクには含まれません。</small>
      </section>
      <div className="practice-secondary">
        <aside className="practice-reference" aria-labelledby="practice-counts-heading">
          <h2 id="practice-counts-heading">初期件数</h2>
          <div id="counts">
            {Object.entries(counts).map(([name, n]) => (
              <div className="bar" key={name}>
                <code>{name}</code>
                {n.toLocaleString("ja-JP")}
              </div>
            ))}
          </div>
          <details open>
            <summary>スキーマ（先頭20件）</summary>
            {schema.map((s, i) => (
              <pre key={i}>{s}</pre>
            ))}
          </details>
        </aside>
        <section className="practice-share">
          <h2>実行内容をAIと確認する</h2>
          <p>
            AIが操作できるブラウザでこの練習室を開きます。SQLを実行したら、通話中のAIに「実行したよ。練習室の結果を見て」と伝えてください。
          </p>
          <p>
            実行計画について聞きたいときは、「実行計画」を押してから「実行計画も見て」と伝えてください。
          </p>
          <details>
            <summary>AIが読み取る要素</summary>
            <ul>
              <li><code>#dot-sql-context</code>　直近のSQL・結果・実行計画</li>
              <li><code>#dot-ai-question</code>　あなたの質問</li>
              <li><code>#dot-ai-response</code>　Dot・AIの回答</li>
              <li><code>#editor</code>　SQL入力欄</li>
              <li><code>#result</code>　実行結果</li>
              <li><code>#query-plan</code>　実行計画</li>
            </ul>
            <pre id="dot-sql-context">{JSON.stringify(dotContext, null, 2)}</pre>
          </details>
          <p>
            AIがタブを開けないときは、「共有するJSONを確認」で中身を見てから、「JSONコピー」でコピーしてチャットに貼り付けてください。直近の結果や実行計画が先頭5行まで入ります。
          </p>
          {json && (
            <details>
              <summary>共有するJSONを確認</summary>
              <pre>{json}</pre>
            </details>
          )}
          <div className="bar">
            <button disabled={!json} onClick={() => copy(json)}>
              JSONコピー
            </button>
            <button disabled={!json} onClick={download}>
              JSON保存
            </button>
            <button
              id="share"
              disabled={!sql.trim()}
              onClick={() =>
                copy(
                  location.origin +
                    location.pathname +
                    "#" +
                    new URLSearchParams({ theme, size, sql }),
                )
              }
            >
              SQLリンクをコピー
            </button>
          </div>
          <p role="status">{note}</p>
          <details>
            <summary>JSONとSQLリンクについて</summary>
            <p>
              一部の大きな整数は、値が丸まらないように文字列で入ります。無限大も文字列になります。
            </p>
            <p>
              SQLリンクで開き直せるのは、入力中のSQLとデータの設定です。リンクはブラウザの履歴や同期先に残ることがあります。
            </p>
          </details>
          <details>
            <summary>実行履歴（最大10件）</summary>
            {log.map((l, i) => (
              <pre key={i}>
                {l.sql}　{l.error ?? l.ms + " ms"}
              </pre>
            ))}
          </details>
          <small>
            表示は最大100行・20列・各200文字。
            <a href="/sql-js-LICENSE.txt">sql.js ライセンス</a>
          </small>
        </section>
      </div>
    </main>
  );
}
