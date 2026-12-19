import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export interface ProjectFile {
  path: string;
  content: string;
}

export interface ProjectSpec {
  deps: Record<string, string>;
  devDeps: Record<string, string>;
}

export function writeProject(dir: string, files: ProjectFile[], spec: ProjectSpec): void {
  mkdirSync(dir, { recursive: true });

  const pkg: Record<string, unknown> = { name: 'tutorial-check', private: true };
  if (Object.keys(spec.deps).length > 0) pkg.dependencies = spec.deps;
  pkg.devDependencies = spec.devDeps;
  writeFileSync(join(dir, 'package.json'), JSON.stringify(pkg, null, 2) + '\n');

  const compilerOptions: Record<string, unknown> = {
    target: 'ES2020',
    lib: ['ES2020', 'DOM'],
    module: 'esnext',
    moduleResolution: 'bundler',
    allowJs: true,
    checkJs: true,
    strict: false,
    esModuleInterop: true,
    skipLibCheck: true,
    noEmit: true,
    jsx: 'preserve',
    types: ['node'],
    paths: { '@/*': ['./*'] },
  };
  const tsconfig = { compilerOptions, include: ['**/*'], exclude: ['node_modules'] };
  writeFileSync(join(dir, 'tsconfig.json'), JSON.stringify(tsconfig, null, 2) + '\n');

  for (const f of files) {
    const file = join(dir, f.path);
    if (!file.startsWith(dir)) throw new Error(`Refusing to write outside project dir: ${f.path}`);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, f.content);
  }
}
