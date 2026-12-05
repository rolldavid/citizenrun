import { describe, expect, it } from 'vitest';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  applyTemplateChecks,
  quoteSha256,
  readTemplateChecks,
  templateChecksKey,
} from './checked.ts';
import type { TemplateChecksFile, TemplateNodeCheck } from './checked.ts';
import type { CitedNode } from './cited.ts';
import type { GroundedMark } from './ground.ts';

const URL = 'https://example.test/zz/code';
const QUOTE = 'Fixture text: the sheriff serves a term of four years.';
const PATH = 'government_types.0.offices.1.term_years';
const NODE: CitedNode = { source_url: URL, quote: QUOTE, citation: 'ZZ Fixture Code 7' };
const OWN = '2026-12-01T20:00:00.000Z';
const OLD_SHA = 'a'.repeat(64);
const NEW_SHA = 'b'.repeat(64);

function grounded(checkedAt: string | null = OWN): GroundedMark {
  return { grounded: true, checked_at: checkedAt, text_sha256: OLD_SHA, reason: 'grounded' };
}

function entry(checkedAt: string, changes: Partial<TemplateNodeCheck> = {}): TemplateNodeCheck {
  return {
    source_url: URL,
    quote_sha256: quoteSha256(QUOTE),
    checked_at: checkedAt,
    source_changed: false,
    text_sha256: NEW_SHA,
    ...changes,
  };
}

function file(node: TemplateNodeCheck): TemplateChecksFile {
  return {
    schema_version: 1,
    state: 'ZZ',
    written_at: '2026-12-03T06:00:00.000Z',
    pages: {},
    nodes: { [PATH]: node },
  };
}

function apply(mark: GroundedMark, checks: TemplateChecksFile | null) {
  return applyTemplateChecks([{ path: PATH, node: NODE }], { [PATH]: mark }, checks);
}

describe('applyTemplateChecks', () => {
  it('the later of the two times wins', () => {
    const recheck = apply(grounded(), file(entry('2026-12-03T04:40:00.000Z')));
    expect(recheck.marks[PATH]).toEqual({
      grounded: true,
      checked_at: '2026-12-03T04:40:00.000Z',
      text_sha256: NEW_SHA,
      reason: 'grounded',
    });
    expect(recheck.refreshed).toBe(1);

    const earlier = apply(grounded(), file(entry('2026-11-30T04:40:00.000Z')));
    expect(earlier.marks[PATH]).toEqual(grounded());
    expect(earlier.refreshed).toBe(0);
  });

  it('a carried mark takes a later re-check time', () => {
    const carried: GroundedMark = { ...grounded('2026-06-01T00:00:00.000Z'), reason: 'carried' };
    const result = apply(carried, file(entry('2026-12-03T04:40:00.000Z')));
    expect(result.marks[PATH]).toMatchObject({
      grounded: true,
      reason: 'carried',
      checked_at: '2026-12-03T04:40:00.000Z',
    });
  });

  it('a later source change makes the value ungrounded', () => {
    const result = apply(
      grounded(),
      file(entry('2026-12-03T04:40:00.000Z', { source_changed: true })),
    );
    expect(result.marks[PATH]).toEqual({
      grounded: false,
      checked_at: '2026-12-03T04:40:00.000Z',
      text_sha256: NEW_SHA,
      reason: 'not_found',
    });
    expect(result.sourceChanged).toBe(1);
  });

  it('a grounding of its own after the source change wins over the flag', () => {
    const result = apply(
      grounded('2026-12-04T20:00:00.000Z'),
      file(entry('2026-12-03T04:40:00.000Z', { source_changed: true })),
    );
    expect(result.marks[PATH]).toEqual(grounded('2026-12-04T20:00:00.000Z'));
    expect(result.sourceChanged).toBe(0);
  });

  it('a mark with no check time of its own takes the flag', () => {
    const refused: GroundedMark = {
      grounded: false,
      checked_at: null,
      text_sha256: null,
      reason: 'refused',
    };
    const result = apply(
      refused,
      file(entry('2026-12-03T04:40:00.000Z', { source_changed: true })),
    );
    expect(result.marks[PATH]).toMatchObject({ grounded: false, reason: 'not_found' });
  });

  it('an ungrounded value is never raised', () => {
    const notFound: GroundedMark = {
      grounded: false,
      checked_at: OWN,
      text_sha256: OLD_SHA,
      reason: 'not_found',
    };
    const result = apply(notFound, file(entry('2026-12-03T04:40:00.000Z')));
    expect(result.marks[PATH]).toEqual(notFound);
    expect(result.refreshed).toBe(0);
  });

  it('an entry of another quote or page does not apply', () => {
    const otherQuote = apply(
      grounded(),
      file(entry('2026-12-03T04:40:00.000Z', { quote_sha256: quoteSha256('another quote') })),
    );
    expect(otherQuote.marks[PATH]).toEqual(grounded());
    const otherPage = apply(
      grounded(),
      file(entry('2026-12-03T04:40:00.000Z', { source_url: 'https://example.test/zz/other' })),
    );
    expect(otherPage.marks[PATH]).toEqual(grounded());
  });

  it('no file changes nothing', () => {
    expect(apply(grounded(), null).marks).toEqual({ [PATH]: grounded() });
  });
});

describe('readTemplateChecks', () => {
  it('reads the state file and ignores a missing or unreadable one', async () => {
    const bucket = createMemoryBucket();
    const ctx = { bucket };
    expect(await readTemplateChecks(ctx, 'ZZ')).toBeNull();

    const stored = file(entry('2026-12-03T04:40:00.000Z'));
    await bucket.putBytes(
      templateChecksKey('ZZ'),
      new TextEncoder().encode(JSON.stringify(stored)),
      'application/json',
    );
    expect(await readTemplateChecks(ctx, 'ZZ')).toEqual(stored);

    await bucket.putBytes(
      templateChecksKey('ZZ'),
      new TextEncoder().encode('{"schema_version":1'),
      'application/json',
    );
    expect(await readTemplateChecks(ctx, 'ZZ')).toBeNull();
  });

  it('a file of another state is not read', async () => {
    const bucket = createMemoryBucket();
    await bucket.putBytes(
      templateChecksKey('NC'),
      new TextEncoder().encode(JSON.stringify(file(entry('2026-12-03T04:40:00.000Z')))),
      'application/json',
    );
    expect(await readTemplateChecks({ bucket }, 'NC')).toBeNull();
  });

  it('the key names the state', () => {
    expect(templateChecksKey('NC')).toBe('pipeline-state/templates/checked/NC.json');
    expect(() => templateChecksKey('nc')).toThrow();
  });
});
