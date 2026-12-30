import { chmod, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { env } from 'node:process';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ToolAbortedError, ToolStartError, ToolTimeoutError, runTool } from './spawn.ts';

// The spawn helper against small shell scripts written at test time (CTL-06).

// The names a POSIX shell sets for itself when it starts with no environment.
const SHELL_OWN = new Set(['PWD', 'SHLVL', '_', 'OLDPWD']);
const MIB = 1024 * 1024;

let dir = '';

async function script(name: string, body: string): Promise<string> {
  const path = join(dir, name);
  await writeFile(path, `#!/bin/sh\n${body}\n`);
  await chmod(path, 0o755);
  return path;
}

function options(timeoutMs = 5000, signal: AbortSignal = new AbortController().signal) {
  return { cwd: dir, timeoutMs, signal };
}

/**
 * A script that writes its process id to `pidFile` and then sleeps for ten minutes. Run once with
 * `warm` first: the first start of a new executable can be slow on some systems, and the timing
 * cases measure the kill, not that start.
 */
async function hangingScript(name: string, pidFile: string): Promise<string> {
  const path = await script(
    name,
    `if [ "$1" = warm ]; then exit 0; fi\necho $$ > '${pidFile}'\nexec /bin/sleep 600`,
  );
  expect((await runTool(path, ['warm'], options())).code).toBe(0);
  return path;
}

function processExists(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

beforeAll(async () => {
  dir = await realpath(await mkdtemp(join(tmpdir(), 'spawn-test-')));
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('runTool', () => {
  it('the child gets an empty environment', async () => {
    expect(env['PATH']).toBeTruthy();
    expect(env['HOME']).toBeTruthy();
    const path = await script('env.sh', 'exec /usr/bin/env');

    const result = await runTool(path, [], options());

    expect(result.code).toBe(0);
    const names = result.stdout
      .split('\n')
      .filter((line) => line.includes('='))
      .map((line) => line.slice(0, line.indexOf('=')));
    expect(names.filter((name) => !SHELL_OWN.has(name))).toEqual([]);
  });

  it('the child runs in the given folder', async () => {
    const path = await script('pwd.sh', 'pwd');

    const result = await runTool(path, [], options());

    expect(result.code).toBe(0);
    expect(result.stdout.trim()).toBe(dir);
  });

  it('passes the arguments as given, with no shell between', async () => {
    const path = await script('args.sh', 'for arg in "$@"; do echo "[$arg]"; done');
    const filter = "scale=w='if(gt(iw,ih),-2,min(720,iw))'";

    const result = await runTool(path, ['-vf', filter, '$HOME;ls'], options());

    expect(result.stdout.trim().split('\n')).toEqual(['[-vf]', `[${filter}]`, '[$HOME;ls]']);
  });

  it('resolves with a non-zero exit code and keeps standard error', async () => {
    const path = await script('fail.sh', 'echo broken >&2; exit 3');

    const result = await runTool(path, [], options());

    expect(result).toEqual({ code: 3, stdout: '', stderr: 'broken\n' });
  });

  it('standard input is closed', async () => {
    const path = await script('stdin.sh', 'if read -r line; then echo got; else echo closed; fi');

    const result = await runTool(path, [], options());

    expect(result.stdout.trim()).toBe('closed');
  });

  it('a child reads what it is given, and may end without reading it', async () => {
    const input = Buffer.alloc(1024 * 1024, 'a');
    const counts = await script('count.sh', 'wc -c');
    const ends = await script('ends.sh', 'exit 3');

    expect((await runTool(counts, [], { ...options(), input })).stdout.trim()).toBe('1048576');
    expect((await runTool(ends, [], { ...options(), input })).code).toBe(3);
  });

  it('a hung child is killed at its timeout', async () => {
    const pidFile = join(dir, 'hung.pid');
    const path = await hangingScript('hung.sh', pidFile);
    const started = Date.now();

    await expect(runTool(path, [], options(200))).rejects.toBeInstanceOf(ToolTimeoutError);

    expect(Date.now() - started).toBeLessThan(2000);
    const pid = Number((await readFile(pidFile, 'utf8')).trim());
    expect(pid).toBeGreaterThan(0);
    expect(processExists(pid)).toBe(false);
  });

  it('an abort kills the child', async () => {
    const pidFile = join(dir, 'aborted.pid');
    const path = await hangingScript('aborted.sh', pidFile);
    const controller = new AbortController();
    setTimeout(() => {
      controller.abort();
    }, 100);

    await expect(runTool(path, [], options(10_000, controller.signal))).rejects.toBeInstanceOf(
      ToolAbortedError,
    );

    const pid = Number((await readFile(pidFile, 'utf8')).trim());
    expect(processExists(pid)).toBe(false);
  });

  it('an already aborted signal starts nothing', async () => {
    const marker = join(dir, 'never.ran');
    const path = await script('never.sh', `touch '${marker}'`);
    const controller = new AbortController();
    controller.abort();

    await expect(runTool(path, [], options(1000, controller.signal))).rejects.toBeInstanceOf(
      ToolAbortedError,
    );
    await expect(readFile(marker)).rejects.toThrow();
  });

  it('a missing binary is a start error', async () => {
    await expect(runTool('/nonexistent/ffmpeg', ['-version'], options())).rejects.toBeInstanceOf(
      ToolStartError,
    );
  });

  it('output is capped', async () => {
    const path = await script('loud.sh', `exec /usr/bin/head -c ${String(5 * MIB)} /dev/zero`);

    const error: unknown = await runTool(path, [], { ...options(), maxStdoutBytes: MIB }).catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(ToolStartError);
    expect(error).toMatchObject({ message: 'output too large' });
  });

  it('standard error keeps only its last 64 KiB', async () => {
    const path = await script(
      'noisy.sh',
      `/usr/bin/head -c ${String(200 * 1024)} /dev/zero | /usr/bin/tr '\\0' a >&2; echo end >&2`,
    );

    const result = await runTool(path, [], options());

    expect(result.code).toBe(0);
    expect(result.stderr.length).toBe(64 * 1024);
    expect(result.stderr.endsWith('aend\n')).toBe(true);
  });
});
