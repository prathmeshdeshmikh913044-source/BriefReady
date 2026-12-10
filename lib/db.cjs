const fs = require('node:fs'),
  path = require('node:path');
let local, ready;
const remote = process.env.TURSO_DATABASE_URL;
async function sql(query, ...args) {
  if (!remote) {
    if (process.env.VERCEL) throw new Error('Durable database configuration required');
    if (!local) {
      const filename =
        process.env.BRIEFREADY_DB || path.join(__dirname, '../data/briefready.sqlite');
      fs.mkdirSync(path.dirname(filename), { recursive: true });
      local = new (require('node:sqlite').DatabaseSync)(filename);
      local.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=4000');
    }
    return local.prepare(query).all(...args);
  }
  const endpoint = remote.replace(/^libsql:/, 'https:').replace(/\/$/, '') + '/v2/pipeline';
  const stmt = {
    sql: query,
    args: args.map((v) =>
      v === null
        ? { type: 'null' }
        : { type: typeof v === 'number' ? 'integer' : 'text', value: String(v) }
    )
  };
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + process.env.TURSO_AUTH_TOKEN,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ requests: [{ type: 'execute', stmt }, { type: 'close' }] }),
    signal: AbortSignal.timeout(9000)
  });
  if (!response.ok) throw Error('Database unavailable');
  const result = (await response.json()).results[0];
  if (result.type !== 'ok') throw Error('Database operation failed');
  const { cols, rows } = result.response.result;
  return rows.map((row) =>
    Object.fromEntries(
      row.map((cell, i) => [
        cols[i].name,
        cell.type === 'integer' ? Number(cell.value) : (cell.value ?? null)
      ])
    )
  );
}
function init() {
  return (ready ||= (async () => {
    for (const q of fs
      .readFileSync(path.join(__dirname, 'schema.sql'), 'utf8')
      .split(';')
      .filter((x) => x.trim()))
      await sql(q);
  })().catch((e) => {
    ready = null;
    throw e;
  }));
}
module.exports = { sql, init };
