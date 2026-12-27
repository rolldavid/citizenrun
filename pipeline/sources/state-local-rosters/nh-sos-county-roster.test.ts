import { describe, expect, it } from 'vitest';
import { buildOwnerSavesIndex, writeOwnerSavesIndex } from '../../owner-saves/index-file.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  NH_SOS_COUNTY_ROSTER,
  NH_SOS_COUNTY_ROSTER_FILE,
  NH_SOS_COUNTY_ROSTER_URL,
  NH_SOS_COUNTY_TERM_START,
  NH_SOS_OWNER_SAVE_ID,
  nhSosCountyRosterTitle,
  parseNhCountyRosterLines,
  parseNhCountyRosterPages,
  readNhSosCountyRoster,
} from './nh-sos-county-roster.ts';
import type { PdfItem } from './va.ts';

function samplePdfPage(): PdfItem[] {
  const it = (x: number, y: number, str: string): PdfItem => ({ x, y, width: 0, str });
  return [
    it(40, 760, 'NEW HAMPSHIRE COUNTY OFFICERS ROSTER 2027-2028'),
    it(40, 735, 'Name'),
    it(220, 735, 'Address'),
    it(380, 735, 'Town'),
    it(490, 735, 'Party'),
    it(40, 710, 'COOS COUNTY'),
    it(40, 690, 'Sheriff'),
    it(40, 675, 'Brian Valerino'),
    it(220, 675, '123 Maple Street'),
    it(380, 675, 'Lancaster, NH 03584'),
    it(490, 675, 'REP'),
    it(40, 650, 'County Attorney'),
    it(40, 635, 'John McCormick'),
    it(220, 635, 'PO Box 412'),
    it(380, 635, 'Berlin, NH 03570'),
    it(490, 635, 'DEM/REP'),
    it(40, 610, 'County Commissioners'),
    it(40, 595, 'District 1'),
    it(40, 580, 'Raymond Gorman'),
    it(220, 580, '55 Main St'),
    it(380, 580, 'Colebrook, NH 03576'),
    it(490, 580, 'REP'),
    it(40, 560, 'District 2'),
    it(40, 545, 'Thomas Brady'),
    it(220, 545, '98 Elm Ave'),
    it(380, 545, 'Jefferson, NH 03583'),
    it(490, 545, 'DEM'),
    it(40, 520, 'BELKNAP COUNTY'),
    it(40, 505, 'Register of Deeds'),
    it(40, 490, 'Judith McGrath'),
    it(220, 490, '77 Oak Lane'),
    it(380, 490, 'Laconia, NH 03246'),
    it(490, 490, 'IND'),
  ];
}

describe('New Hampshire 2027-2028 County Officers Roster PDF reader', () => {
  it('maps NH county roster titles cleanly', () => {
    expect(nhSosCountyRosterTitle('Coos County', 'Sheriff')).toBe('Coos County Sheriff');
    expect(nhSosCountyRosterTitle('Coos County', 'County Attorney')).toBe('Coos County Attorney');
    expect(nhSosCountyRosterTitle('Coos County', 'County Treasurer')).toBe('Coos County Treasurer');
    expect(nhSosCountyRosterTitle('Belknap County', 'Register of Deeds')).toBe(
      'Belknap County Register of Deeds',
    );
    expect(nhSosCountyRosterTitle('Coos County', 'County Commissioner', 'District 2')).toBe(
      'Coos County Commissioner, District 2',
    );
    expect(nhSosCountyRosterTitle('Not A County', 'Sheriff')).toBeNull();
  });

  it('skips address and town columns by x-coordinate before parsing names and parties', () => {
    const read = parseNhCountyRosterPages([samplePdfPage()], {
      readOn: '2026-12-26',
      savedAt: '2026-12-26T10:00:00Z',
    });
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;

    expect(read.directory).toBe(NH_SOS_COUNTY_ROSTER.key);
    expect(read.counts.droppedContact).toBe(0);
    expect(
      read.rows.map((r) => [
        r.unit.name,
        r.officeTitle,
        r.seat,
        r.holder?.full,
        r.party,
        r.termStart,
      ]),
    ).toEqual([
      [
        'Belknap County',
        'Register of Deeds',
        null,
        'Judith McGrath',
        'Independent',
        NH_SOS_COUNTY_TERM_START,
      ],
      [
        'Coos County',
        'County Attorney',
        null,
        'John McCormick',
        'Democratic/Republican',
        NH_SOS_COUNTY_TERM_START,
      ],
      [
        'Coos County',
        'County Commissioner',
        'District 1',
        'Raymond Gorman',
        'Republican',
        NH_SOS_COUNTY_TERM_START,
      ],
      [
        'Coos County',
        'County Commissioner',
        'District 2',
        'Thomas Brady',
        'Democratic',
        NH_SOS_COUNTY_TERM_START,
      ],
      ['Coos County', 'Sheriff', null, 'Brian Valerino', 'Republican', NH_SOS_COUNTY_TERM_START],
    ]);

    // Zero address / town / ZIP PII may survive into any row or quote.
    const serialized = JSON.stringify(read.rows);
    expect(serialized).not.toMatch(/Maple|PO Box|Main St|Elm Ave|Oak Lane|03584|03570|03246/iu);
  });

  it('rejects documents without 2027-2028 edition header and drops lines carrying address text', () => {
    const wrongEdition = parseNhCountyRosterLines(
      [
        'NEW HAMPSHIRE COUNTY OFFICERS ROSTER 2025-2026',
        'COOS COUNTY',
        'Sheriff',
        'Brian Valerino REP',
      ],
      { readOn: '2026-12-26' },
    );
    expect(wrongEdition).toEqual({
      kind: 'format',
      directory: NH_SOS_COUNTY_ROSTER.key,
      url: NH_SOS_COUNTY_ROSTER_URL,
    });

    const withLeakedAddress = parseNhCountyRosterLines(
      [
        'NEW HAMPSHIRE COUNTY OFFICERS ROSTER 2027-2028',
        'COOS COUNTY',
        'Sheriff',
        'Brian Valerino 123 Maple Street Lancaster NH 03584 REP',
        'County Treasurer',
        'Sue Collins DEM',
      ],
      { readOn: '2026-12-26' },
    );
    expect(withLeakedAddress.kind).toBe('ok');
    if (withLeakedAddress.kind !== 'ok') return;
    expect(withLeakedAddress.rows).toHaveLength(1);
    expect(withLeakedAddress.rows[0]?.holder?.full).toBe('Sue Collins');
    expect(withLeakedAddress.counts.unread).toBe(1);
  });

  it('returns not_found when the owner-saved PDF is absent and format when saved bytes mismatch', async () => {
    const bucket = createMemoryBucket();
    const ctx = fixtureContext({
      bucket,
      fetcher: fakeFetcher(bucket, {}),
      now: new Date('2026-12-26T12:00:00Z'),
    });

    const missing = await readNhSosCountyRoster(ctx);
    expect(missing).toEqual({
      kind: 'not_found',
      directory: NH_SOS_COUNTY_ROSTER.key,
      url: NH_SOS_COUNTY_ROSTER_URL,
    });

    // Index points to a save whose object size does not match -> fails closed with format.
    await writeOwnerSavesIndex(
      ctx,
      buildOwnerSavesIndex({
        now: new Date('2026-12-26T10:00:00.000Z'),
        previous: null,
        saves: [
          {
            version: 1,
            item_id: NH_SOS_OWNER_SAVE_ID,
            folder: 'nh',
            name: NH_SOS_COUNTY_ROSTER_FILE,
            save_id: 'f-aaaaaaaaaaaaaaaaaaaaaaaa',
            sha256: 'a'.repeat(64),
            bytes: 9999,
            content_type: 'application/pdf',
            via: 'folder',
            saved_at: '2026-12-26T09:00:00.000Z',
            seeded: null,
            seed_error: null,
          },
        ],
        unmatched: [],
      }),
    );
    const badSize = await readNhSosCountyRoster(ctx);
    expect(badSize.kind).toBe('format');
  });
});
