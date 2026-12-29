import type { ChildProcess } from 'node:child_process';
import { subscribe, unsubscribe } from 'node:diagnostics_channel';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { checkChatFile } from './chat-file-check.ts';
import { OFFICE_TYPES, officeFile, pdfFile } from './chat-file.fixtures.ts';

const PDF = 'application/pdf';
const { docx } = OFFICE_TYPES;
const LIMITS = { ms: 10_000, heapMb: 512 };
const never = new AbortController().signal;

// Reading this takes seconds.
const slow = (): Buffer => {
  const text = `<!--instrText-->${'<'.repeat(40 * 1024 * 1024)}`;
  return officeFile('docx', [{ name: 'word/header1.xml', text }]);
};

let started = 0;
let living = 0;
let most = 0;
// Node tells here of every process it starts.
function count(message: unknown): void {
  const { process: child } = message as { process: ChildProcess };
  started += 1;
  living += 1;
  most = Math.max(most, living);
  child.once('exit', () => {
    living -= 1;
  });
}
beforeEach(() => {
  [started, living, most] = [0, 0, 0];
  subscribe('child_process', count);
});
afterEach(() => {
  unsubscribe('child_process', count);
});

it('looks at one file at a time, each in a process that is gone afterwards', async () => {
  const script = pdfFile({ objects: ['<</S/JavaScript/JS(a)>>'] });
  const found = await Promise.all([
    checkChatFile(pdfFile(), PDF, never),
    checkChatFile(script, PDF, never),
    checkChatFile(officeFile('docx'), docx, never),
    checkChatFile(pdfFile(), docx, never),
  ]);
  expect(found).toEqual([null, 'macros', null, 'bad_type']);
  expect({ started, living, most }).toEqual({ started: 4, living: 0, most: 1 });
});

it('leaves the bytes to whoever asked', async () => {
  const bytes = pdfFile();
  const before = Buffer.from(bytes);
  await checkChatFile(bytes, PDF, never);
  expect(before.equals(bytes)).toBe(true);
});

it('refuses a file that takes too long, while everything else goes on', async () => {
  const file = slow();
  let beats = 0;
  const heart = setInterval(() => {
    beats += 1;
  }, 10);
  const refusal = await checkChatFile(file, docx, never, { ...LIMITS, ms: 400 });
  clearInterval(heart);
  expect(refusal).toBe('too_large');
  expect(beats).toBeGreaterThan(10);
  expect(living).toBe(0);
});

it('refuses a file that takes too much memory, and lives on', async () => {
  const names = Array.from({ length: 400_000 }, (_, n) => `${String(n)} 0 obj[]`).join(' ');
  const file = pdfFile({ objects: [names] });
  expect(await checkChatFile(file, PDF, never, { ...LIMITS, heapMb: 32 })).toBe('too_large');
  expect(living).toBe(0);
  expect(await checkChatFile(pdfFile(), PDF, never)).toBeNull();
});

it('ends the process when the job is stopped, and starts none for one that waits', async () => {
  const stop = new AbortController();
  const file = slow();
  const both = Promise.allSettled([
    checkChatFile(file, docx, stop.signal),
    checkChatFile(pdfFile(), PDF, stop.signal),
  ]);
  setTimeout(() => {
    stop.abort();
  }, 200);
  const since = performance.now();
  for (const result of await both) {
    expect(result).toMatchObject({ status: 'rejected', reason: { name: 'RetryableJobError' } });
  }
  expect(performance.now() - since).toBeLessThan(1_000);
  expect({ started, living }).toEqual({ started: 1, living: 0 });
  // The next job does not wait for anything.
  expect(await checkChatFile(pdfFile(), PDF, never)).toBeNull();
});

it('the declared type of a file is never an option of the program', async () => {
  expect(await checkChatFile(pdfFile(), '--version', never)).toBe('bad_type');
});

it('is built beside the worker, where it is looked for', () => {
  const manifest = new URL('../../../package.json', import.meta.url);
  const { scripts } = JSON.parse(readFileSync(manifest, 'utf8')) as { scripts: { build: string } };
  expect(scripts.build).toContain(
    'build-service.ts src/lib/media/chat-file-process.ts dist/chat-file-process.js',
  );
});
