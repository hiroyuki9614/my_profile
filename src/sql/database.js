// Classic worker. Only the app supplies the Vite asset paths and dataset settings.
let db;
let tableNames = [];
const datasets = {
  staff: [
    [
      "departments(id INTEGER PRIMARY KEY, name TEXT NOT NULL)",
      20,
      "i, '部署' || i",
    ],
    [
      "employees(id INTEGER PRIMARY KEY, name TEXT NOT NULL, department_id INTEGER NOT NULL REFERENCES departments(id))",
      null,
      "i, '社員' || i, 1+(i*7)%20",
    ],
    [
      "salaries(employee_id INTEGER PRIMARY KEY REFERENCES employees(id), amount INTEGER NOT NULL CHECK(amount>0))",
      null,
      "i, 200000+(i*7919)%500000",
    ],
  ],
  shop: [
    [
      "products(id INTEGER PRIMARY KEY, name TEXT NOT NULL, price INTEGER NOT NULL CHECK(price>0))",
      500,
      "i, '商品' || i, 100+(i*71)%9000",
    ],
    [
      "inventory(product_id INTEGER PRIMARY KEY REFERENCES products(id), stock INTEGER NOT NULL CHECK(stock>=0))",
      500,
      "i, i%79",
    ],
    [
      "orders(id INTEGER PRIMARY KEY, product_id INTEGER NOT NULL REFERENCES products(id), quantity INTEGER NOT NULL CHECK(quantity>0), ordered_on TEXT)",
      null,
      "i, 1+(i*17)%500, 1+(i*13)%7, date('2025-01-01', '+' || (i%365) || ' days')",
    ],
  ],
  jobs: [
    [
      "companies(id INTEGER PRIMARY KEY, name TEXT NOT NULL)",
      100,
      "i, '企業' || i",
    ],
    [
      "jobs(id INTEGER PRIMARY KEY, company_id INTEGER NOT NULL REFERENCES companies(id), title TEXT NOT NULL)",
      1000,
      "i, 1+i%100, '求人' || i",
    ],
    [
      "applicants(id INTEGER PRIMARY KEY, name TEXT NOT NULL)",
      5000,
      "i, '応募者' || i",
    ],
    [
      "applications(applicant_id INTEGER NOT NULL REFERENCES applicants(id), job_id INTEGER NOT NULL REFERENCES jobs(id), PRIMARY KEY(applicant_id, job_id))",
      null,
      "1+(i-1)%5000, 1+((i-1)*13+(i-1)/5000)%1000",
    ],
  ],
};

function create(theme, size) {
  db.run("PRAGMA foreign_keys=ON; BEGIN");
  const counts = {};
  for (const [definition, fixed, fields] of datasets[theme]) {
    const name = definition.split("(")[0];
    db.run("CREATE TABLE " + definition);
    db.run(`WITH RECURSIVE seq(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM seq WHERE i < ${fixed ?? size})
      INSERT INTO ${name} SELECT ${fields} FROM seq`);
    counts[name] = db.getRowsModified();
  }
  db.run("COMMIT");
  return counts;
}

function schema() {
  return (
    db
      .exec(
        "SELECT substr(sql,1,500) FROM sqlite_schema WHERE sql IS NOT NULL ORDER BY rowid LIMIT 20",
      )[0]
      ?.values.flat() ?? []
  );
}

function clip(value) {
  // Preserve SQLite INTEGER precision without breaking JSON.stringify.
  if (typeof value === "bigint") {
    const n = Number(value);
    return Number.isSafeInteger(n) ? n : String(value);
  }
  if (typeof value === "number" && !Number.isFinite(value))
    return String(value);
  if (value instanceof Uint8Array) return "[BLOB " + value.length + " bytes]";
  return typeof value === "string" && value.length > 200
    ? value.slice(0, 200) + "…"
    : value;
}

function identifier(name) {
  return '"' + name.replaceAll('"', '""') + '"';
}

function tableCatalog() {
  const present =
    db.exec("SELECT name FROM main.sqlite_schema WHERE type = 'table'")[0]
      ?.values.map(([name]) => name) ?? [];
  const names = tableNames.filter((name) => present.includes(name));
  return names.map((name) => {
    const table = identifier(name);
    const fields = db.exec("PRAGMA main.table_xinfo(" + table + ")")[0]?.values ?? [];
    const columns = fields.filter((field) => field[6] !== 1)
      .slice(0, 20).map((field) => field[1]);
    const primaryKey = fields
      .filter((field) => field[5] > 0)
      .sort((a, b) => a[5] - b[5])
      .map((field) => field[1]);
    const order = primaryKey.length
      ? " ORDER BY " + primaryKey.map(identifier).join(", ")
      : "";
    const statement = db.prepare(
      "SELECT " + columns.map(identifier).join(", ") + " FROM main." + table + order + " LIMIT 5",
    );
    const rows = [];
    try {
      while (statement.step()) {
        rows.push(statement.get(null, { useBigInt: true }).map(clip));
      }
    } finally {
      statement.free();
    }

    const references = new Map();
    const foreignKeys =
      db.exec("PRAGMA main.foreign_key_list(" + table + ")")[0]?.values ?? [];
    for (const [id, , parent, childColumn, parentColumn] of foreignKeys) {
      if (!names.includes(parent)) continue;
      const relation = references.get(id) ?? { parent, childColumns: [], parentColumns: [] };
      relation.childColumns.push(childColumn);
      relation.parentColumns.push(parentColumn);
      references.set(id, relation);
    }

    return {
      name,
      columns,
      rows,
      relations: Array.from(references.values(), (relation) => ({
        ...relation,
        oneToOne:
          primaryKey.length === relation.childColumns.length &&
          primaryKey.every((key) => relation.childColumns.includes(key)),
      })),
    };
  });
}

function catalogResponse() {
  try {
    return { tables: tableCatalog() };
  } catch {
    return { tables: null };
  }
}

function execute(sql) {
  if (sql.includes("\0")) throw Error("NUL文字は使えません");
  // prepare compiles only the first statement. Always release it before
  // reading total_changes, including for truncated UPDATE ... RETURNING.
  const before = db.exec("SELECT total_changes()")[0].values[0][0];
  const stmt = db.prepare(sql);
  const rows = [];
  let more = false;
  let names;
  try {
    while (stmt.step()) {
      if (rows.length === 100) {
        more = true;
        break;
      }
      rows.push(stmt.get(null, { useBigInt: true }).slice(0, 20).map(clip));
    }
    names = stmt.getColumnNames();
  } finally {
    stmt.free();
  }
  const changes = db.exec("SELECT total_changes()")[0].values[0][0] - before;
  return {
    columns: names.slice(0, 20).map(clip),
    rows,
    more,
    wide: names.length > 20,
    changes,
  };
}

self.onmessage = async ({ data }) => {
  const start = performance.now();
  try {
    if (data.engine) {
      importScripts(data.engine);
      const SQL = await initSqlJs({ locateFile: () => data.wasm });
      db = new SQL.Database();
      const counts = create(data.theme, data.size);
      tableNames = Object.keys(counts);
      postMessage({ counts, schema: schema(), ...catalogResponse() });
      return;
    }
    const result = execute(data.sql);
    postMessage({
      ...result,
      ms: +(performance.now() - start).toFixed(2),
      schema: schema(),
      ...catalogResponse(),
    });
  } catch (error) {
    postMessage({
      error: String(error.message || error).slice(0, 500),
      ms: +(performance.now() - start).toFixed(2),
      ...(!data.engine && db ? catalogResponse() : {}),
    });
  }
};
