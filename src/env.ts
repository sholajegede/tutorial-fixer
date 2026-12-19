import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AppError } from './errors';

export function loadEnv(name: string, dir = process.cwd()): string {
  const file = join(dir, '.env');
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    throw new AppError('missing-env', `No .env file found at ${file}. Add ${name} to it.`);
  }
  for (const line of text.split('\n')) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
    if (!m) continue;
    const value = m[2]!.replace(/^['"]|['"]$/g, '');
    if (m[1] === name) {
      if (!value) throw new AppError('missing-env', `${name} is set but empty in ${file}.`);
      return value;
    }
  }
  throw new AppError('missing-env', `${name} is not set in ${file}.`);
}
