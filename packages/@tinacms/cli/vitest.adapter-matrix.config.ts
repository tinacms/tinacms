// Adapter-matrix tests stay out of the default CLI run; this config enables
// their discovery.
//
// sqlite-level depends on native better-sqlite3, which is externalized during
// fixture bundling. Resolve it from sqlite-level's pnpm dependency root so the
// bundled fixture can import that transitive dependency without a new direct
// devDep.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

import base from './vitest.config';

// Follow the sqlite-level symlink to the directory that contains its deps.
const HERE = path.dirname(fileURLToPath(import.meta.url));
const sqliteLevelDepsRoot = path.dirname(
  fs.realpathSync(path.join(HERE, 'node_modules/sqlite-level'))
);

export default defineConfig({
  ...base,
  resolve: {
    alias: {
      'better-sqlite3': path.join(sqliteLevelDepsRoot, 'better-sqlite3'),
    },
  },
  test: {
    ...base.test,
    include: ['**/*.adapter-test.[jt]s?(x)'],
  },
});
