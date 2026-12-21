import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { run } from './lib/exec.ts';
import { repoRoot } from './lib/repo-root.ts';

// INV-43: the `legal` bucket's five variables reach the worker and nothing else (D-025, D-075).

const ROOT = repoRoot();

// A legal variable: one of the five names, or the bare `LEGAL_` prefix a refusal matches on. A
// longer identifier that merely starts with the word (the legal pages, holidays or hold days) and
// `LEGAL_VERSIONS`, the legal-documents constant, are not bucket variables.
const LEGAL_VARIABLE =
  /\bLEGAL_(?:BUCKET|ENDPOINT|REGION|ACCESS_KEY_ID|SECRET_ACCESS_KEY)\b|\bLEGAL_(?![A-Z0-9])/;

// Read as bytes, never as text.
const BINARY_EXTENSIONS = new Set([
  'png',
  'jpg',
  'jpeg',
  'webp',
  'ttf',
  'woff2',
  'pdf',
  'mov',
  'mp4',
  'onnx',
]);

/** The files that may contain a legal variable: where the worker reads it or a service refuses it. */
const ALLOWED: ReadonlySet<string> = new Set([
  // The worker reads the set.
  'apps/worker/src/env.ts',
  'apps/worker/src/env.test.ts',
  'apps/worker/src/testing/env.ts',
  'apps/worker/src/lib/storage.ts',
  'apps/worker/src/lib/storage.int.test.ts',
  'apps/worker/src/lib/outbound-fetch.ts',
  'apps/worker/src/lib/outbound-fetch.test.ts',
  'apps/worker/.env.example',
  '.railway/railway.ts',
  // The backup job refuses it.
  'apps/worker/src/backup/env.ts',
  'apps/worker/src/backup/env.test.ts',
  // The API refuses it.
  'apps/api/src/env.ts',
  'apps/api/src/env.test.ts',
  // The stacks give it to the worker only.
  'scripts/e2e-stack.ts',
  'scripts/e2e-stack.test.ts',
  'scripts/ci-local.ts',
  'scripts/ci-local.test.ts',
  // INV-43: the realtime check refuses the variable for the API processes it starts.
  'scripts/realtime-check.ts',
  'scripts/realtime-check.test.ts',
  // The checks of this rule.
  'scripts/railway-file.test.ts',
  'scripts/legal-bucket.test.ts',
  // INV-43: the phone build's environment check lists the two legal keys among those it refuses.
  'apps/mobile/src/lib/env.test.ts',
  // INV-43: the pipeline's schema check proves it declares no legal variable.
  'pipeline/env.test.ts',
]);

function isAllowed(path: string): boolean {
  return ALLOWED.has(path) || path.startsWith('apps/worker/src/backup/');
}

function extension(path: string): string {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const dot = name.lastIndexOf('.');
  return dot === -1 ? '' : name.slice(dot + 1).toLowerCase();
}

let committed: string[] = [];
const texts = new Map<string, string>();

/** The text of a committed file, or null for a binary file or one this checkout has deleted. */
function textOf(path: string): string | null {
  if (texts.has(path)) {
    return texts.get(path) ?? null;
  }
  const full = join(ROOT, path);
  if (BINARY_EXTENSIONS.has(extension(path)) || !existsSync(full)) {
    return null;
  }
  const bytes = readFileSync(full);
  // A NUL byte marks any other binary file (an archive, a compressed fixture).
  const text = bytes.includes(0) ? null : bytes.toString('utf8');
  if (text !== null) {
    texts.set(path, text);
  }
  return text;
}

function holdingLegalVariable(paths: readonly string[]): string[] {
  return paths.filter((path) => LEGAL_VARIABLE.test(textOf(path) ?? ''));
}

beforeAll(async () => {
  const listed = await run('git', ['ls-files', '-z'], { cwd: ROOT });
  if (listed.code !== 0) {
    throw new Error('git ls-files failed');
  }
  committed = listed.stdout.split('\0').filter((path) => path !== '');
});

describe('the legal bucket', () => {
  it('the pattern tells a legal variable from other identifiers', () => {
    for (const text of [
      'LEGAL_BUCKET=legal',
      'env.LEGAL_SECRET_ACCESS_KEY',
      "name.startsWith('LEGAL_')",
      'the `LEGAL_*` set',
    ]) {
      expect(LEGAL_VARIABLE.test(text), text).toBe(true);
    }
    for (const text of ['LEGAL_VERSIONS', 'LEGAL_PAGES', 'ME_LEGAL_HOLIDAYS', 'LEGAL_HOLD_DAYS']) {
      expect(LEGAL_VARIABLE.test(text), text).toBe(false);
    }
  });

  // Reads every committed file, as the hygiene scans do; their 60 s budget applies.
  it(
    'LEGAL_ appears only where the worker reads it or another service refuses it',
    {
      timeout: 60_000,
    },
    () => {
      expect(committed.length).toBeGreaterThan(1000);
      const holding = holdingLegalVariable(committed);
      // The scan finds the files it must, so it cannot pass on an empty result.
      expect(holding).toContain('apps/worker/src/env.ts');
      expect(holding).toContain('apps/api/src/env.ts');
      const offending = holding.filter((path) => !isAllowed(path));
      expect(offending, `a legal variable outside the allow-list: ${offending.join(', ')}`).toEqual(
        [],
      );
    },
  );

  it('no workflow holds a legal value', () => {
    const workflows = committed.filter((path) => path.startsWith('.github/'));
    expect(workflows.length).toBeGreaterThan(0);
    expect(holdingLegalVariable(workflows)).toEqual([]);
  });

  it("only the worker's env example carries the legal set", () => {
    const examples = committed.filter((path) => path.endsWith('.env.example'));
    expect(examples).toContain('apps/worker/.env.example');
    expect(examples.filter((path) => (textOf(path) ?? '').includes('LEGAL_BUCKET='))).toEqual([
      'apps/worker/.env.example',
    ]);
  });

  it("the API's test app is never given the legal bucket", () => {
    const apiFiles = committed.filter((path) => path.startsWith('apps/api/src/'));
    expect(apiFiles.length).toBeGreaterThan(0);
    expect(
      apiFiles.filter((path) => (textOf(path) ?? '').includes("getTestBucket('legal')")),
    ).toEqual([]);
  });
});
