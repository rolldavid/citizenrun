import { fileURLToPath } from 'node:url';
import { RetryableJobError } from '../../jobs/types.ts';
import type { ChatFileRefusal } from './chat-file.ts';
import { ToolAbortedError, ToolTimeoutError, runTool } from './spawn.ts';
import type { ToolResult } from './spawn.ts';

// The check of a file from a chat, in a process of its own. A file can be made so that reading it takes
// long or fills the memory. Nothing can stop code on the thread that does everything else, and a thread
// that runs out of memory can take the whole process with it, so only a process holds. It is killed when
// its time or its memory runs out, and the file is refused then.

export type ChatFileLimits = {
  /** From the start of the process to its answer. */
  ms: number;
  /** What it may hold besides the bytes it unpacks, which `chat-file.ts` limits itself. */
  heapMb: number;
};
/** A real file takes a fraction of a second. */
const LIMITS: ChatFileLimits = { ms: 15_000, heapMb: 512 };

// The built worker is one file with the check beside it; elsewhere the source runs as it is.
const PROGRAM = fileURLToPath(
  new URL(
    import.meta.url.endsWith('.ts') ? './chat-file-process.ts' : './chat-file-process.js',
    import.meta.url,
  ),
);
const ANSWER_MAX_BYTES = 100;

let last: Promise<unknown> = Promise.resolve();

/**
 * Null when the bytes are what the type says and nothing in them runs or loads; else why they are
 * refused. One file is looked at at a time, and no process is left when this returns or throws. Throws
 * when `signal` stops the job, and when the check itself fails.
 */
export function checkChatFile(
  bytes: Uint8Array,
  contentType: string,
  signal: AbortSignal,
  limits: ChatFileLimits = LIMITS,
): Promise<ChatFileRefusal | null> {
  const turn = last.then(() => inProcess(bytes, contentType, signal, limits));
  last = turn.catch(() => undefined);
  return turn;
}

async function inProcess(
  bytes: Uint8Array,
  contentType: string,
  signal: AbortSignal,
  limits: ChatFileLimits,
): Promise<ChatFileRefusal | null> {
  let result: ToolResult;
  try {
    result = await runTool(
      process.execPath,
      [`--max-old-space-size=${String(limits.heapMb)}`, PROGRAM, contentType],
      // Nothing is written where it runs, also not what it held when it was ended.
      { cwd: '/', timeoutMs: limits.ms, signal, maxStdoutBytes: ANSWER_MAX_BYTES, input: bytes },
    );
  } catch (error) {
    if (error instanceof ToolTimeoutError) {
      return 'too_large';
    }
    throw error instanceof ToolAbortedError ? new RetryableJobError('shutdown') : error;
  }
  if (result.code === 0) {
    return JSON.parse(result.stdout) as ChatFileRefusal | null;
  }
  if (result.stderr.includes('JavaScript heap out of memory')) {
    return 'too_large';
  }
  // Without its words, which could be those of the file.
  throw new Error('The check of a file failed.');
}
