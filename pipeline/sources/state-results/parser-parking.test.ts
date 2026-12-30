import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { filingsRunContext } from '../../testing/filings.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  clearParkedFailure,
  evaluateParserParking,
  parkParserFailure,
  parserFailureKey,
  readParkedFailures,
  shouldCheckNewReleaseOnHost,
  writeParkedFailures,
} from './parser-parking.ts';
import { readDateTallies } from './store.ts';
import type { StateResultsSource, StoredExport } from './types.ts';
import { ResultsFormatError } from './types.ts';

function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

describe('deterministic parser failure parking', () => {
  const DATE = '2026-11-03';
  const KEY = 'datasets/mt-results-20261103/2026-11-04/summary.csv';

  it('parks unchanged broken inputs by (inputDigest, readerRevision) and retries on new digest or revision advance', () => {
    const brokenDigest = sha256('malformed,header\n');
    const newDigest = sha256('contest,candidate,votes\nMayor,Alex Mercer,100\n');

    expect(parserFailureKey({ inputDigest: brokenDigest, readerRevision: 1 })).toBe(
      `${brokenDigest}@r1`,
    );

    const parkedList = parkParserFailure([], {
      sourceId: 'mt-results',
      state: 'MT',
      date: DATE,
      objectKey: KEY,
      inputDigest: brokenDigest,
      readerRevision: 1,
      errorDetail: 'missing required votes column',
      parkedAt: '2026-11-04T14:00:00.000Z',
    });
    expect(parkedList).toHaveLength(1);
    const parked = parkedList[0];
    expect(parked?.attempts).toBe(1);

    // Same digest and same reader revision -> parked and skipped.
    expect(
      evaluateParserParking({ inputDigest: brokenDigest, readerRevision: 1, parked }),
    ).toMatchObject({
      action: 'skip_parked',
      reason: 'unchanged_input_and_revision',
    });

    // Parking an unchanged broken input still allows checking the host for a new release.
    expect(shouldCheckNewReleaseOnHost({ sourceStatus: 'export', parked })).toBe(true);
    expect(shouldCheckNewReleaseOnHost({ sourceStatus: 'robots', parked })).toBe(false);
    expect(shouldCheckNewReleaseOnHost({ sourceStatus: 'terms', parked })).toBe(false);

    // New release with changed digest -> parsed immediately.
    expect(evaluateParserParking({ inputDigest: newDigest, readerRevision: 1, parked })).toEqual({
      action: 'parse_new_input',
      reason: 'input_digest_changed',
      previousDigest: brokenDigest,
    });

    // Advancing readerRevision -> saved broken evidence is retried immediately.
    expect(evaluateParserParking({ inputDigest: brokenDigest, readerRevision: 2, parked })).toEqual(
      {
        action: 'retry_revision_advanced',
        reason: 'reader_revision_changed',
        previousRevision: 1,
      },
    );

    const cleared = clearParkedFailure(parkedList, {
      sourceId: 'mt-results',
      date: DATE,
      objectKey: KEY,
    });
    expect(cleared).toEqual([]);
  });

  it('integrates with readDateTallies to park unchanged failures and immediately retry when parserVersion advances', async () => {
    const bucket = createMemoryBucket();
    const brokenBody = 'BROKEN_HEADER\n1,2,3\n';
    const brokenDigest = sha256(brokenBody);
    await bucket.putBytes(KEY, Buffer.from(brokenBody, 'utf8'), 'text/csv');

    const stored: StoredExport = {
      date: DATE,
      objectKey: KEY,
      url: 'https://results.example.invalid/mt/2026-11-03/summary.csv',
      sha256: brokenDigest,
      etag: '"v1"',
      lastModified: null,
      fetchedAt: '2026-11-04T14:00:00.000Z',
    };

    let parseCalls = 0;
    const makeSource = (parserVersion: number, fixed: boolean): StateResultsSource => ({
      id: 'mt-results',
      state: 'MT',
      status: 'export',
      parserVersion,
      listDates() {
        return Promise.resolve([DATE]);
      },
      fetchDate() {
        return Promise.resolve(stored);
      },
      parse() {
        parseCalls += 1;
        if (!fixed) {
          return Promise.reject(new ResultsFormatError('mt-results', 'unknown header layout'));
        }
        return Promise.resolve([
          {
            contestName: 'Governor',
            jurisdictionText: null,
            districtText: null,
            partyText: null,
            electionLabel: 'General Election',
            magnitude: 1,
            candidates: [
              { name: 'Jordan Vale', partyText: 'DEM', votes: 1200, writeIn: false },
              { name: 'Casey Reed', partyText: 'REP', votes: 1100, writeIn: false },
            ],
            writeInTotal: 10,
          },
        ]);
      },
    });

    const ctx = filingsRunContext({ bucket, now: new Date('2026-11-04T15:00:00.000Z') });

    // Run 1 (v1): fails and parks (brokenDigest, r1).
    const first = await readDateTallies(ctx, makeSource(1, false), DATE, [stored], true, false, {
      useParking: true,
    });
    expect(parseCalls).toBe(1);
    expect(first.failed).toHaveLength(1);
    expect(first.read).toHaveLength(0);
    expect(await readParkedFailures(ctx, 'MT')).toHaveLength(1);

    // Run 2 (still v1, unchanged digest): skipped as parked without invoking parse() again.
    const second = await readDateTallies(ctx, makeSource(1, false), DATE, [stored], true, false, {
      useParking: true,
    });
    expect(parseCalls).toBe(1);
    expect(second.failed).toHaveLength(0);
    expect(second.parked).toHaveLength(1);
    expect(second.parked?.[0]?.input_digest).toBe(brokenDigest);

    // Run 3 (v2 after parser fix, same saved bytes): retried immediately and parking cleared.
    const third = await readDateTallies(ctx, makeSource(2, true), DATE, [stored], true, false, {
      useParking: true,
    });
    expect(parseCalls).toBe(2);
    expect(third.failed).toHaveLength(0);
    expect(third.parked).toEqual([]);
    expect(third.read).toHaveLength(1);
    expect(third.read[0]?.tallies[0]?.contestName).toBe('Governor');
    expect(await readParkedFailures(ctx, 'MT')).toEqual([]);

    // Explicit round-trip persistence check.
    await writeParkedFailures(ctx, 'MT', []);
    expect(await readParkedFailures(ctx, 'MT')).toEqual([]);
  });
});
