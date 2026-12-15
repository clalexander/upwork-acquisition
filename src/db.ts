import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import postgres from 'postgres';

export type Sql = postgres.Sql;

export function connect(url: string): Sql {
  return postgres(url, { max: 10, onnotice: () => {} });
}

export async function migrate(sql: Sql): Promise<void> {
  await sql`create table if not exists schema_migration (name text primary key, applied_at timestamptz not null default now())`;
  const applied = new Set((await sql`select name from schema_migration`).map((r) => r.name));
  const dir = join(import.meta.dirname, 'migrations');
  for (const name of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
    if (applied.has(name)) continue;
    await sql.begin(async (tx) => {
      await tx.unsafe(readFileSync(join(dir, name), 'utf8'));
      await tx`insert into schema_migration (name) values (${name})`;
    });
    log('migration_applied', { name });
  }
}

export async function getValue<T>(sql: Sql, name: string): Promise<T | undefined> {
  const [row] = await sql`select value from app_value where name = ${name}`;
  return row?.value as T | undefined;
}

export async function setValue(sql: Sql, name: string, value: unknown): Promise<void> {
  await sql`
    insert into app_value (name, value) values (${name}, ${sql.json(value as never)})
    on conflict (name) do update set value = excluded.value, updated_at = now()`;
}

export function log(event: string, fields: Record<string, unknown> = {}): void {
  console.log(JSON.stringify({ at: new Date().toISOString(), event, ...fields }));
}

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
