import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';

// The one place the worker starts ffmpeg, ffprobe and the check of a file from a chat (CTL-06, D-065,
// D-251): an explicit argument array and no shell, an empty environment so no secret reaches the child,
// standard input closed unless it is given, a timeout, and SIGKILL on the timeout and on the job's abort. A tool's output stays in
// memory and is never logged: standard error can echo file names and stream metadata.

export type ToolResult = { code: number; stdout: string; stderr: string };

/** The child was killed at its timeout. */
export class ToolTimeoutError extends Error {
  override readonly name = 'ToolTimeoutError';
}

/** The job's signal aborted (shutdown) and the child was killed. */
export class ToolAbortedError extends Error {
  override readonly name = 'ToolAbortedError';
}

/** The binary could not be started, or its output passed the limit and it was killed. */
export class ToolStartError extends Error {
  override readonly name = 'ToolStartError';
}

/** Standard output kept by default: more kills the child. */
export const DEFAULT_MAX_STDOUT_BYTES = 4 * 1024 * 1024;
/** Standard error keeps its last 64 KiB. */
export const STDERR_TAIL_BYTES = 64 * 1024;

// The exit code reported for a child that ended on a signal no one here sent.
const SIGNALLED_EXIT_CODE = -1;

function keepTail(chunks: Buffer[], length: number, limit: number): number {
  let total = length;
  while (total > limit) {
    const first = chunks[0];
    if (first === undefined) {
      return 0;
    }
    const excess = total - limit;
    if (first.byteLength <= excess) {
      chunks.shift();
      total -= first.byteLength;
    } else {
      chunks[0] = first.subarray(excess);
      total -= excess;
    }
  }
  return total;
}

/**
 * Runs `command` with `args` in `cwd`, with no environment and no shell. Resolves with the exit
 * code and the kept output on any exit; callers judge the code. `input` is all the child reads. Rejects with ToolTimeoutError at
 * `timeoutMs`, ToolAbortedError when `signal` aborts, and ToolStartError when the binary cannot be
 * started or standard output passes `maxStdoutBytes` (default 4 MiB). Each rejection after a start
 * comes once the child has exited. A bare command name is looked up on the default path
 * `/usr/bin:/bin`, since the environment holds no PATH.
 */
export function runTool(
  command: string,
  args: readonly string[],
  options: {
    cwd: string;
    timeoutMs: number;
    signal: AbortSignal;
    maxStdoutBytes?: number;
    input?: Uint8Array;
  },
): Promise<ToolResult> {
  const maxStdoutBytes = options.maxStdoutBytes ?? DEFAULT_MAX_STDOUT_BYTES;
  return new Promise<ToolResult>((resolve, reject) => {
    if (options.signal.aborted) {
      reject(new ToolAbortedError('aborted before the start'));
      return;
    }
    let child: ChildProcess;
    try {
      child = spawn(command, args, {
        cwd: options.cwd,
        env: {},
        stdio: [options.input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
        shell: false,
      });
    } catch {
      // The thrown error names the command and its arguments; it is never passed on.
      reject(new ToolStartError('the tool could not be started'));
      return;
    }

    const stdout: Buffer[] = [];
    let stdoutBytes = 0;
    const stderr: Buffer[] = [];
    let stderrBytes = 0;
    let failure: Error | null = null;
    let settled = false;

    const cleanUp = (): void => {
      clearTimeout(timer);
      options.signal.removeEventListener('abort', onAbort);
    };
    const settle = (outcome: { error: Error } | { result: ToolResult }): void => {
      if (settled) {
        return;
      }
      settled = true;
      cleanUp();
      if ('error' in outcome) {
        reject(outcome.error);
      } else {
        resolve(outcome.result);
      }
    };
    // Kills the child once; the promise settles when it has exited.
    const kill = (error: Error): void => {
      if (failure !== null) {
        return;
      }
      failure = error;
      child.stdin?.destroy();
      child.stdout?.destroy();
      child.stderr?.destroy();
      if (child.exitCode === null && child.signalCode === null) {
        child.kill('SIGKILL');
      } else {
        settle({ error });
      }
    };
    const onAbort = (): void => {
      kill(new ToolAbortedError('the job was aborted'));
    };
    const timer = setTimeout(() => {
      kill(new ToolTimeoutError('the tool ran past its time limit'));
    }, options.timeoutMs);
    options.signal.addEventListener('abort', onAbort, { once: true });

    // A child that ends before it has read everything breaks the pipe; its exit says what happened.
    child.stdin?.on('error', () => undefined);
    child.stdin?.end(options.input);
    child.stdout?.on('data', (chunk: Buffer) => {
      stdoutBytes += chunk.byteLength;
      if (stdoutBytes > maxStdoutBytes) {
        kill(new ToolStartError('output too large'));
        return;
      }
      stdout.push(chunk);
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr.push(chunk);
      stderrBytes = keepTail(stderr, stderrBytes + chunk.byteLength, STDERR_TAIL_BYTES);
    });
    // The spawn error names the command; it is never passed on.
    child.on('error', () => {
      settle({ error: failure ?? new ToolStartError('the tool could not be started') });
    });
    // A killed child is reaped here, even when something it started still holds its pipes.
    child.on('exit', () => {
      if (failure !== null) {
        settle({ error: failure });
      }
    });
    child.on('close', (code: number | null) => {
      if (failure !== null) {
        settle({ error: failure });
        return;
      }
      settle({
        result: {
          code: code ?? SIGNALLED_EXIT_CODE,
          stdout: Buffer.concat(stdout).toString('utf8'),
          stderr: Buffer.concat(stderr).toString('utf8'),
        },
      });
    });
  });
}
