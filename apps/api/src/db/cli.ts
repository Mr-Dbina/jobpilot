import { existsSync } from 'node:fs';
import { loadEnv } from '../config/env.ts';
import { databasePath, openDatabase } from './client.ts';
import { backup, migrate, rollback } from './migrate.ts';

try {
  const [command = '', steps = '1'] = process.argv.slice(2);
  if (
    !['migrate', 'rollback', 'backup'].includes(command) ||
    !/^[1-9]\d*$/.test(steps)
  ) {
    throw new Error('Usage: cli.ts migrate | rollback [steps] | backup');
  }

  const { DATA_DIR } = loadEnv(process.env);
  if (command !== 'migrate' && !existsSync(databasePath(DATA_DIR))) {
    throw new Error(
      `No database at ${databasePath(DATA_DIR)}. Run pnpm db:migrate first.`,
    );
  }

  const db = openDatabase(DATA_DIR);
  try {
    if (command === 'backup') {
      console.log(`Saved: ${backup(db, DATA_DIR, 'manual')}`);
    } else if (command === 'migrate') {
      const names = migrate(db, DATA_DIR);
      for (const name of names) console.log(`Applied: ${name}`);
      if (names.length === 0) console.log('Nothing to apply');
    } else {
      const names = rollback(db, DATA_DIR, Number(steps));
      for (const name of names) console.log(`Rolled back: ${name}`);
      if (names.length === 0) console.log('Nothing to roll back');
    }
  } finally {
    db.$client.close();
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
