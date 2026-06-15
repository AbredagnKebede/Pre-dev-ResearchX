import { resolve } from 'path';

import { config } from 'dotenv';

// Side-effect module imported FIRST by index.ts so the root .env is loaded
// before any other module's import-time env reads run (TS/CommonJS hoists all
// `import`s above other statements, so env loading must itself be an import).
// Falls back to a worker-local .env only when the root file lacked DATABASE_URL.
const rootEnv = resolve(process.cwd(), '../../.env');
const localEnv = resolve(process.cwd(), '.env');
config({ path: rootEnv });
if (!process.env.DATABASE_URL) {
  config({ path: localEnv });
}
