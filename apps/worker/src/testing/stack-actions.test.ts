import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  SEEDED_MEDIA_BUCKET,
  StackActionArgsError,
  assertManifestOutsideRepo,
  assertSeededDatabaseUrl,
  parseStackActionArgs,
} from './stack-actions.ts';

const SEEDED_DB = 'postgresql://citizenrun:citizenrun@localhost:5432/citizenrun_e2e';
const REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));

function refusal(run: () => unknown): Error {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(StackActionArgsError);
    return error as Error;
  }
  throw new Error('expected a refusal');
}

describe('stack actions', () => {
  it('parses the two actions', () => {
    expect(
      parseStackActionArgs([
        'load-bundle',
        '--database-url',
        SEEDED_DB,
        '--manifest',
        '/tmp/x/full/manifest.json',
      ]),
    ).toEqual({
      action: 'load-bundle',
      databaseUrl: SEEDED_DB,
      manifestPath: '/tmp/x/full/manifest.json',
    });
    expect(
      parseStackActionArgs([
        'send-job',
        '--database-url',
        SEEDED_DB,
        '--queue',
        'notify.deadlines',
      ]),
    ).toEqual({ action: 'send-job', databaseUrl: SEEDED_DB, queue: 'notify.deadlines' });

    const queue = refusal(() =>
      parseStackActionArgs(['send-job', '--database-url', SEEDED_DB, '--queue', 'score.offices']),
    );
    expect(queue.message).toContain('--queue');
    expect(queue.message).not.toContain('score.offices');
    expect(
      refusal(() => parseStackActionArgs(['load-bundle', '--database-url', SEEDED_DB])).message,
    ).toContain('--manifest');
    expect(
      refusal(() =>
        parseStackActionArgs([
          'send-job',
          '--database-url',
          SEEDED_DB,
          '--queue',
          'notify.deadlines',
          '--force',
          'x',
        ]),
      ).message,
    ).toContain('--force');
    expect(
      refusal(() =>
        parseStackActionArgs(['send-job', '--database-url', SEEDED_DB, '--manifest', '/tmp/x']),
      ).message,
    ).toContain('--manifest');
    refusal(() => parseStackActionArgs(['drop-everything']));
  });

  it('only the seeded database', () => {
    for (const url of [
      'postgresql://citizenrun:citizenrun@localhost:5432/citizenrun_standin',
      'postgresql://citizenrun:citizenrun@localhost:5432/citizenrun',
      'postgresql://citizenrun:citizenrun@db.example.test:5432/citizenrun_e2e',
      'mysql://citizenrun:citizenrun@localhost:5432/citizenrun_e2e',
      'not a url',
    ]) {
      refusal(() => {
        assertSeededDatabaseUrl(url);
      });
    }
    expect(() => {
      assertSeededDatabaseUrl(SEEDED_DB);
    }).not.toThrow();
    expect(() => {
      assertSeededDatabaseUrl('postgres://citizenrun:citizenrun@127.0.0.1:55432/citizenrun_e2e');
    }).not.toThrow();
  });

  it('refuses a query parameter that sends the connection to another host or port', () => {
    for (const query of ['host=db.example.test', 'hostaddr=192.0.2.10', 'port=6543']) {
      expect(
        refusal(() => {
          assertSeededDatabaseUrl(`${SEEDED_DB}?${query}`);
        }).message,
      ).not.toContain(query);
    }
  });

  it('never a manifest inside the repository', () => {
    refusal(() => {
      assertManifestOutsideRepo(
        `${REPO_ROOT}packages/db/src/seed/sample-bundle/full/manifest.json`,
        REPO_ROOT,
      );
    });
    refusal(() => {
      assertManifestOutsideRepo('run/smoke-bundle/full/manifest.json', REPO_ROOT);
    });
    refusal(() => {
      assertManifestOutsideRepo('/tmp/run/smoke-bundle/manifest.json', REPO_ROOT);
    });
    expect(() => {
      assertManifestOutsideRepo('/tmp/run/smoke-bundle/full/manifest.json', REPO_ROOT);
    }).not.toThrow();
  });

  it('the media bucket is the seeded stack’s', () => {
    expect(SEEDED_MEDIA_BUCKET.name).toBe('e2e-media');
    expect(['localhost', '127.0.0.1']).toContain(new URL(SEEDED_MEDIA_BUCKET.endpoint).hostname);
  });
});
