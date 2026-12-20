import postgres from 'postgres';
import { readFile } from 'node:fs/promises';
import { env } from '../../shared/env.js';
const sql=postgres(env.DATABASE_URL);
await sql.unsafe(await readFile(new URL('./schema.sql',import.meta.url),'utf8'));
console.info('Schema migration applied.');await sql.end();
