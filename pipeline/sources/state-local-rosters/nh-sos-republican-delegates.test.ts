import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildOwnerSavesIndex, writeOwnerSavesIndex } from '../../owner-saves/index-file.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  NH_SOS_REPUBLICAN_DELEGATES,
  NH_SOS_REP_DELEGATES_FILE,
  NH_SOS_REP_DELEGATES_OWNER_SAVE_ID,
  NH_SOS_REP_DELEGATES_TERM_END,
  NH_SOS_REP_DELEGATES_TERM_START,
  NH_SOS_REP_DELEGATES_URL,
  formatNhDelegateName,
  nhSosRepDelegatesPeriod,
  parseNhRepDelegatesPages,
  readNhSosRepublicanDelegates,
} from './nh-sos-republican-delegates.ts';
import type { PdfItem } from './va.ts';

const FIXTURE_PAGES = JSON.parse(
  readFileSync(
    join(import.meta.dirname, '__fixtures__', 'nh-sos-republican-delegates.json'),
    'utf8',
  ),
) as readonly (readonly PdfItem[])[];

describe('New Hampshire 2026 Republican State Convention Delegates PDF reader', () => {
  it('enforces the 2026-2028 term window and formats ALL-CAPS names cleanly', () => {
    expect(nhSosRepDelegatesPeriod('2026-09-07')).toBe(false);
    expect(nhSosRepDelegatesPeriod('2026-09-08')).toBe(true);
    expect(nhSosRepDelegatesPeriod('2026-12-27')).toBe(true);
    expect(nhSosRepDelegatesPeriod('2028-09-12')).toBe(false);

    expect(formatNhDelegateName('ANDREW AKERS')).toBe('Andrew Akers');
    expect(formatNhDelegateName("KATHERINE PRUDHOMME O'BRIEN")).toBe("Katherine Prudhomme O'Brien");
    expect(formatNhDelegateName('GLORIA ARMSTRONG MACEACHERN')).toBe('Gloria Armstrong MacEachern');
    expect(formatNhDelegateName('BRYAN L. RICHARDSON, SR.')).toBe('Bryan L. Richardson, Sr.');
    expect(formatNhDelegateName('LISA DEYOUNG')).toBe('Lisa DeYoung');
  });

  it('strips domicile and home-address columns by x-coordinate, joins wrapped names, keeps certified write-ins, and omits unresolved ties', () => {
    const read = parseNhRepDelegatesPages(FIXTURE_PAGES, {
      readOn: '2026-12-27',
      savedAt: '2026-12-09T17:51:00Z',
    });
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;

    expect(read.directory).toBe(NH_SOS_REPUBLICAN_DELEGATES.key);
    expect(read.counts.droppedContact).toBe(0);
    // 2 tied WRITE-IN / TIE candidates in Rockingham District 35 are excluded as unread.
    expect(read.counts.unread).toBe(2);
    expect(
      read.rows.map((r) => [
        r.unit.name,
        r.unit.county,
        r.officeTitle,
        r.seat,
        r.holder?.full,
        r.party,
        r.termStart,
        r.termEnd,
      ]),
    ).toEqual([
      [
        'Belknap District 1 Republican Party',
        'Belknap County',
        'State Convention Delegate',
        'Belknap District 1',
        'Alice Sample',
        'republican',
        NH_SOS_REP_DELEGATES_TERM_START,
        NH_SOS_REP_DELEGATES_TERM_END,
      ],
      [
        'Belknap District 8 Republican Party',
        'Belknap County',
        'State Convention Delegate',
        'Belknap District 8',
        'Carol Example',
        'republican',
        NH_SOS_REP_DELEGATES_TERM_START,
        NH_SOS_REP_DELEGATES_TERM_END,
      ],
      [
        'Belknap District 8 Republican Party',
        'Belknap County',
        'State Convention Delegate',
        'Belknap District 8',
        'Bryan L. Sample, Sr.',
        'republican',
        NH_SOS_REP_DELEGATES_TERM_START,
        NH_SOS_REP_DELEGATES_TERM_END,
      ],
      [
        'Rockingham District 13 Republican Party',
        'Rockingham County',
        'State Convention Delegate',
        'Rockingham District 13',
        "Katherine Sample O'Brien",
        'republican',
        NH_SOS_REP_DELEGATES_TERM_START,
        NH_SOS_REP_DELEGATES_TERM_END,
      ],
      [
        'Rockingham District 13 Republican Party',
        'Rockingham County',
        'State Convention Delegate',
        'Rockingham District 13',
        'David Writein',
        'republican',
        NH_SOS_REP_DELEGATES_TERM_START,
        NH_SOS_REP_DELEGATES_TERM_END,
      ],
    ]);

    // Zero address / domicile / ZIP PII may survive anywhere in the emitted rows or quotes.
    const serialized = JSON.stringify(read.rows);
    expect(serialized).not.toMatch(
      /EXAMPLE ROAD|PO BOX|OAK STREET|PINE AVENUE|SAMPLETOWN|03001|03002|03003|03004|TIEDONE|TIEDTWO/iu,
    );
  });

  it('rejects documents with a missing or wrong edition header and rejects expired read dates', () => {
    const expired = parseNhRepDelegatesPages(FIXTURE_PAGES, { readOn: '2028-09-12' });
    expect(expired).toEqual({
      kind: 'format',
      directory: NH_SOS_REPUBLICAN_DELEGATES.key,
      url: NH_SOS_REP_DELEGATES_URL,
    });

    const wrongHeader = parseNhRepDelegatesPages(
      [
        [
          { x: 252, y: 42, width: 100, str: 'DELEGATE TO THE REPUBLICAN STATE CONVENTION' },
          { x: 297, y: 60, width: 190, str: 'WINNERS LIST - STATE PRIMARY 2024' },
          { x: 53, y: 95, width: 46, str: 'BELKNAP' },
          { x: 53, y: 112, width: 45, str: 'District 1' },
          { x: 53, y: 126, width: 84, str: 'ALICE SAMPLE' },
          { x: 656, y: 126, width: 20, str: 'REP' },
        ],
      ],
      { readOn: '2026-12-27' },
    );
    expect(wrongHeader.kind).toBe('format');
  });

  it('fails closed on mismatched owner-save byte length and handles transient HTTP refusal cleanly', async () => {
    const bucket = createMemoryBucket();
    const baseFetcher = fakeFetcher(bucket, {});
    const ctx = fixtureContext({
      bucket,
      fetcher: {
        ...baseFetcher,
        stream: () =>
          Promise.resolve({
            kind: 'streamed' as const,
            status: 403,
            aborted: false,
            finalUrl: NH_SOS_REP_DELEGATES_URL,
            bytes: 0,
          }),
      },
      now: new Date('2026-12-27T12:00:00Z'),
    });

    // Without owner-save, transient HTTP 403 returns fetch_error without writing cache.
    const blocked = await readNhSosRepublicanDelegates(ctx);
    expect(blocked.kind).toBe('fetch_error');

    // With mismatched owner-save entry size, fails closed with format.
    await writeOwnerSavesIndex(
      ctx,
      buildOwnerSavesIndex({
        now: new Date('2026-12-27T10:00:00.000Z'),
        previous: null,
        saves: [
          {
            version: 1,
            item_id: NH_SOS_REP_DELEGATES_OWNER_SAVE_ID,
            folder: 'nh',
            name: NH_SOS_REP_DELEGATES_FILE,
            save_id: 'f-bbbbbbbbbbbbbbbbbbbbbbbb',
            sha256: 'b'.repeat(64),
            bytes: 12345,
            content_type: 'application/pdf',
            via: 'folder',
            saved_at: '2026-12-09T17:51:00.000Z',
            seeded: null,
            seed_error: null,
          },
        ],
        unmatched: [],
      }),
    );
    const badSize = await readNhSosRepublicanDelegates(ctx);
    expect(badSize.kind).toBe('format');
  });
});
