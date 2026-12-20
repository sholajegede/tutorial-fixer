import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { AppError } from './errors';

const pexec = promisify(execFile);

export interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

async function run(cmd: string, args: string[], timeoutMs: number, maxBuffer = 20 * 1024 * 1024): Promise<RunResult> {
  try {
    const { stdout, stderr } = await pexec(cmd, args, { timeout: timeoutMs, maxBuffer });
    return { code: 0, stdout, stderr };
  } catch (e) {
    const err = e as { code?: number | string; killed?: boolean; stdout?: string; stderr?: string; message: string };
    if (err.killed) {
      throw new AppError('timeout', `Command timed out after ${timeoutMs}ms: ${cmd} ${args.join(' ')}`);
    }
    return {
      code: typeof err.code === 'number' ? err.code : 1,
      stdout: err.stdout ?? '',
      stderr: err.stderr && err.stderr.length > 0 ? err.stderr : String(err.message),
    };
  }
}

export async function assertDockerAvailable(): Promise<void> {
  let lastErr = '';
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const r = await run('docker', ['info', '--format', '{{.ServerVersion}}'], 30000);
      if (r.code === 0) return;
      lastErr = r.stderr.trim();
    } catch (e) {
      if (!(e instanceof AppError)) throw e;
      lastErr = e.message;
    }
  }
  throw new AppError(
    'docker-unavailable',
    `Docker is not installed or not responding (${lastErr.split('\n')[0]}). Start Docker and try again — tutorial-fixer will not run checks on your machine.`,
  );
}

const NODE_IMAGE = 'node:22';

export async function ensureNodeImage(): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const pull = await run('docker', ['pull', NODE_IMAGE], 300_000);
    if (pull.code === 0) return;
    if (attempt === 2) {
      throw new AppError('docker-image', `Could not pull Docker image ${NODE_IMAGE}: ${pull.stderr.split('\n').at(-2) ?? pull.stderr}`);
    }
  }
}

const NPM_CACHE_VOLUME = 'tutorial-fixer-npm-cache';

/** Quick one-shot check for the UI status chip (no retries). */
export async function dockerReady(): Promise<boolean> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const r = await run('docker', ['version', '--format', '{{.Server.Version}}'], 8000);
      if (r.code === 0) return true;
    } catch {
      // retry once — a slow Docker VM can miss the first probe
    }
  }
  return false;
}

export interface DockerRunOptions {
  offline: boolean;
  timeoutMs: number;
  useNpmCache?: boolean;
}

export async function runInProjectContainer(projectDir: string, script: string, opts: DockerRunOptions): Promise<RunResult> {
  const args = ['run', '--rm', '-v', `${projectDir}:/project`, '-w', '/project'];
  if (opts.useNpmCache) {
    args.push('-v', `${NPM_CACHE_VOLUME}:/npmcache`, '-e', 'npm_config_cache=/npmcache');
  }
  if (opts.offline) args.push('--network', 'none');
  args.push(NODE_IMAGE, 'sh', '-c', script);
  return run('docker', args, opts.timeoutMs);
}
