import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;

if (!supabaseUrl) {
  console.error(
    '\x1b[31mBrak zmiennej NEXT_PUBLIC_SUPABASE_URL w .env.\x1b[0m'
  );
  process.exit(1);
}

const match = supabaseUrl.match(/https:\/\/([a-z0-9]+)\.supabase\.(co|net|in)/);

if (!match) {
  console.error(
    `\x1b[31mNiepoprawny format NEXT_PUBLIC_SUPABASE_URL: ${supabaseUrl}\x1b[0m\n` +
      'Oczekiwano https://[project-id].supabase.co'
  );
  process.exit(1);
}

const projectId = match[1];

if (!process.env.SUPABASE_ACCESS_TOKEN) {
  console.error(
    '\x1b[31mBrak zmiennej SUPABASE_ACCESS_TOKEN w .env.\x1b[0m\n' +
      'Wygeneruj personal access token dla właściwego konta:\n' +
      'https://supabase.com/dashboard/account/tokens\n' +
      'i dodaj go do .env jako SUPABASE_ACCESS_TOKEN=sbp_...'
  );
  process.exit(1);
}

console.log(`Wykryto Project ID: \x1b[36m${projectId}\x1b[0m`);
console.log('Generowanie typów TypeScript za pomocą Supabase CLI...');

try {
  const output = execFileSync(
    'pnpm',
    [
      'exec',
      'supabase',
      'gen',
      'types',
      'typescript',
      `--remote=${projectId}`,
      '--schema',
      'public,auth',
    ],
    { encoding: 'utf-8', maxBuffer: 1024 * 1024 * 20 }
  );

  mkdirSync('src/types', { recursive: true });
  writeFileSync('src/types/database.types.ts', output);
  console.log(
    '\x1b[32mSukces: wygenerowano typy w src/types/database.types.ts\x1b[0m'
  );
} catch (error) {
  console.error('\x1b[31mBłąd generowania typów.\x1b[0m');
  console.error(error);
  process.exit(1);
}
