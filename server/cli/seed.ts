import 'dotenv/config';
import { db } from '../db';
import { generatePostgresDdl } from '../dbAdapter';
import {
  clearDatabaseForProduction,
  DEMO_DEFAULT_PASSWORD,
  resetAndReseedDatabase,
} from '../seed';

const args = new Set(process.argv.slice(2));
const isProd = process.env.NODE_ENV === 'production';

if (args.has('--pg-ddl')) {
  process.stdout.write(`${generatePostgresDdl()}\n`);
  process.exit(0);
}

if (args.has('--clean')) {
  clearDatabaseForProduction();
  console.log('[ContaCRM DB] Base limpa com sucesso (0 usuários, demo_mode=0).');
  console.log('[ContaCRM DB] Ao iniciar o servidor, a tela de Configuração Inicial será exibida.');
  process.exit(0);
}

if (args.has('--demo') || args.size === 0) {
  if (isProd && !args.has('--force')) {
    console.error(
      '[ContaCRM DB] Recusado: não é permitido popular dados de demonstração em NODE_ENV=production sem --force.',
    );
    process.exit(1);
  }
  resetAndReseedDatabase();
  const usersCount = (db.prepare(`SELECT COUNT(*) as c FROM users`).get() as { c: number }).c;
  const clientsCount = (db.prepare(`SELECT COUNT(*) as c FROM clients`).get() as { c: number }).c;
  console.log(
    `[ContaCRM DB] Seed de demonstração aplicado com sucesso (${usersCount} usuários, ${clientsCount} clientes, demo_mode=1).`,
  );
  console.log(`[ContaCRM DB] Senha padrão demo: ${DEMO_DEFAULT_PASSWORD} | TOTP demo: 123456`);
  process.exit(0);
}

console.error('Uso: tsx server/cli/seed.ts [--demo | --clean | --pg-ddl] [--force]');
process.exit(1);
