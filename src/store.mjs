// Where leads and conversations are kept.
// DATABASE_URL set (Neon) -> Postgres. Not set -> memory, lost on restart (local tryout only).
import { readFileSync } from 'node:fs';

const SCHEMA = readFileSync(new URL('../db/schema.sql', import.meta.url), 'utf8');

export async function createStore(databaseUrl) {
  return databaseUrl ? createPostgresStore(databaseUrl) : createMemoryStore();
}

export function createMemoryStore() {
  const leads = new Map();
  const messages = new Map();
  return {
    kind: 'memory',
    async getLead(id) { return leads.has(id) ? structuredClone(leads.get(id)) : null; },
    async history(id, limit = 50) { return (messages.get(id) ?? []).slice(-limit).map((m) => ({ ...m })); },
    async saveTurn(lead, turn) {
      const now = new Date().toISOString();
      const prev = leads.get(lead.id);
      leads.set(lead.id, { ...structuredClone(lead), createdAt: prev?.createdAt ?? now, updatedAt: now });
      const list = messages.get(lead.id) ?? [];
      for (const m of turn) list.push({ role: m.role, text: m.text, at: now });
      messages.set(lead.id, list);
    },
    async listLeads(limit = 200) {
      return [...leads.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, limit).map((l) => structuredClone(l));
    },
    async close() {},
  };
}

export async function createPostgresStore(databaseUrl) {
  const { default: pg } = await import('pg');
  const local = /@(?:localhost|127\.0\.0\.1)(?::\d+)?\//.test(databaseUrl);
  const pool = new pg.Pool({
    connectionString: databaseUrl,
    max: 3,
    ssl: local ? undefined : { rejectUnauthorized: true }, // Neon requires TLS
  });
  pool.on('error', () => {}); // an idle connection dropped by Neon must not crash the app
  await pool.query(SCHEMA);

  const toLead = (r) => ({
    id: r.id, status: r.status, fields: r.fields, summarySent: r.summary_sent, closed: r.closed,
    agentMessages: r.agent_messages, createdAt: r.created_at.toISOString(), updatedAt: r.updated_at.toISOString(),
  });

  return {
    kind: 'postgres',
    async getLead(id) {
      const { rows } = await pool.query('select * from leads where id = $1', [id]);
      return rows[0] ? toLead(rows[0]) : null;
    },
    async history(id, limit = 50) {
      const { rows } = await pool.query(
        'select role, text, created_at from (select * from lead_messages where lead_id = $1 order by id desc limit $2) m order by id asc',
        [id, limit],
      );
      return rows.map((r) => ({ role: r.role, text: r.text, at: r.created_at.toISOString() }));
    },
    async saveTurn(lead, turn) {
      const client = await pool.connect();
      try {
        await client.query('begin');
        await client.query(
          `insert into leads (id, status, fields, summary_sent, closed, agent_messages)
           values ($1, $2, $3, $4, $5, $6)
           on conflict (id) do update set status = $2, fields = $3, summary_sent = $4, closed = $5,
             agent_messages = $6, updated_at = now()`,
          [lead.id, lead.status, JSON.stringify(lead.fields), lead.summarySent, lead.closed, lead.agentMessages],
        );
        for (const m of turn) {
          await client.query('insert into lead_messages (lead_id, role, text) values ($1, $2, $3)', [lead.id, m.role, m.text]);
        }
        await client.query('commit');
      } catch (e) {
        await client.query('rollback').catch(() => {});
        throw e;
      } finally {
        client.release();
      }
    },
    async listLeads(limit = 200) {
      const { rows } = await pool.query('select * from leads order by updated_at desc limit $1', [limit]);
      return rows.map(toLead);
    },
    async close() { await pool.end(); },
  };
}
