// Starts the Prima connector for SQL Account on the office PC. Settings come from connector.json next to the program
// (the file holds no keys, only the names of the Windows environment variables that hold them) and from:
//   PRIMA_URL, PRIMA_CONNECTOR_KEY, PRIMA_CONNECTOR_SECRET   Prima's API and the connector's own key pair
// See docs/SQL_ACCOUNT_CONNECTOR.md. Nothing is posted unless Prima has SQL_POSTING_ENABLED=true and the company and
// the document type are switched on in Prima.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Connector, type ConnectorConfig } from './connector';
import type { BookConfig } from './sql-account';

interface FileBook extends Omit<BookConfig, 'accessKey' | 'secretKey'> {
  accessKeyEnv: string;
  secretKeyEnv: string;
}

export function loadConfig(file: string, env: NodeJS.ProcessEnv = process.env): ConnectorConfig {
  const raw = JSON.parse(readFileSync(file, 'utf8')) as { batch?: number; everySeconds?: number; books: Record<string, FileBook> };
  const need = (name: string) => {
    const v = env[name]?.trim();
    if (!v) throw new Error(`Set ${name} (never write keys into connector.json).`);
    return v;
  };
  const books: Record<string, BookConfig> = {};
  for (const [name, b] of Object.entries(raw.books ?? {}))
    books[name] = { ...b, accessKey: need(b.accessKeyEnv), secretKey: need(b.secretKeyEnv) };
  return {
    primaUrl: need('PRIMA_URL'),
    primaKey: need('PRIMA_CONNECTOR_KEY'),
    primaSecret: need('PRIMA_CONNECTOR_SECRET'),
    books,
    batch: raw.batch,
  };
}

if (require.main === module) {
  const file = resolve(process.argv[2] ?? 'connector.json');
  const cfg = loadConfig(file);
  const c = new Connector(cfg);
  const every = 60_000;
  const tick = async () => {
    try {
      const r = await c.runOnce();
      if (r.tasks || r.errors.length)
        console.log(
          `${new Date().toISOString()} tasks ${r.tasks}, reported ${r.reported}${r.errors.length ? `, not reported: ${r.errors.join('; ')}` : ''}`,
        );
      else if (r.off) console.log(`${new Date().toISOString()} ${r.off}`);
    } catch (e) {
      console.error(`${new Date().toISOString()} ${e instanceof Error ? e.message : 'failed'}`);
    }
  };
  void tick();
  setInterval(tick, every);
}
