import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, posix, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

// OPS-media-trash: deleteMediaObjects is the only code that deletes objects in the `media` bucket.
// This reads the source files and opens no connection.

const REPO_ROOT = join(import.meta.dirname, '..', '..', '..', '..');
const SCANNED_ROOTS = ['apps/worker/src', 'apps/api/src'] as const;

/** The SDK's delete commands and the two delete helpers of lib/bucket-ops.ts. */
const DELETE_TOKENS = [
  'DeleteObjectCommand',
  'DeleteObjectsCommand',
  'deleteKeys',
  'deletePrefix',
] as const;

const TOKEN_PATTERN = new RegExp(`\\b(?:${DELETE_TOKENS.join('|')})\\b`, 'g');

/** Every file that may name a delete token, with its exact number of occurrences. */
const ALLOWED_DELETERS: Record<string, number> = {
  'apps/worker/src/lib/media-delete.ts': 2, // media
  'apps/worker/src/lib/bucket-ops.ts': 6, // any
  'apps/worker/src/lib/storage.ts': 6, // any
  'apps/worker/src/jobs/cleanup/retention.ts': 5, // data
  'apps/worker/src/jobs/ml/export-manifest.ts': 2, // data
  'apps/worker/src/jobs/legal/destroy.ts': 2, // legal
  'apps/worker/src/backup/prune.ts': 3, // backups
};

/** Every file that calls deleteMediaObjects, under apps/worker/src. */
const MEDIA_DELETERS = [
  'jobs/account/delete.ts',
  'jobs/account/export-attempts.ts',
  'jobs/account/export.ts',
  'jobs/cleanup/retention.ts',
  'jobs/cleanup/uploads-cleanup.ts',
  'jobs/data-ops/save-copy.ts',
  'jobs/legal/hold-steps.ts',
  'jobs/media/avatar.ts',
  'jobs/media/person-photo.ts',
  'jobs/tiles/prewarm.ts',
  'jobs/web/sitemap-build.ts',
  'lib/media/avatar-pass.ts',
  'lib/media/chat-attachment.ts',
  'lib/media/early-media.ts',
  'lib/media/message-photo.ts',
  'lib/media/person-photo.ts',
  'lib/media/post-media.ts',
] as const;

const WORKER_SRC = 'apps/worker/src';
const MODULE = 'lib/media-delete.ts';

function isScanned(name: string): boolean {
  return name.endsWith('.ts') && !name.endsWith('.test.ts');
}

// Repository-relative paths, with '/' separators, of every scanned source file under root.
function sourceFiles(root: string): string[] {
  const found: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(join(REPO_ROOT, dir), { withFileTypes: true })) {
      const path = posix.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== 'testing' && entry.name !== 'node_modules') {
          walk(path);
        }
      } else if (entry.isFile() && isScanned(entry.name)) {
        found.push(path);
      }
    }
  };
  walk(root);
  return found.sort();
}

function read(path: string): string {
  return readFileSync(join(REPO_ROOT, path), 'utf8');
}

function tokenCounts(root: string): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const path of sourceFiles(root)) {
    const count = read(path).match(TOKEN_PATTERN)?.length ?? 0;
    if (count > 0) {
      counts[path] = count;
    }
  }
  return counts;
}

// The import specifier of lib/media-delete.ts from a file under apps/worker/src.
function moduleSpecifier(file: string): string {
  const from = dirname(join(WORKER_SRC, file));
  return relative(from, join(WORKER_SRC, MODULE)).split(sep).join('/');
}

describe('the media delete guard', () => {
  it('only the media delete module deletes media objects', () => {
    const counts = SCANNED_ROOTS.reduce<Record<string, number>>(
      (all, root) => ({ ...all, ...tokenCounts(root) }),
      {},
    );
    expect(counts).toEqual(ALLOWED_DELETERS);
  });

  it('every job that deletes media imports the module', () => {
    const callers = sourceFiles(WORKER_SRC)
      .filter((path) => path !== posix.join(WORKER_SRC, MODULE))
      .filter((path) => /\bdeleteMediaObjects\(/.test(read(path)))
      .map((path) => path.slice(WORKER_SRC.length + 1));
    expect(callers).toEqual([...MEDIA_DELETERS].sort());
    for (const file of MEDIA_DELETERS) {
      const specifier = moduleSpecifier(file);
      expect(specifier.startsWith('../')).toBe(true);
      expect(read(posix.join(WORKER_SRC, file))).toMatch(
        new RegExp(
          `import \\{[^}]*\\bdeleteMediaObjects\\b[^}]*\\} from '${specifier.replaceAll('.', '\\.')}';`,
        ),
      );
    }
  });

  it('the api never deletes an object', () => {
    expect(tokenCounts('apps/api/src')).toEqual({});
  });
});
