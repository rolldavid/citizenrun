import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  IN_2023_GENERAL_CSV_URL,
  joinIndianaPartyTable,
  parseIndianaOfficeText,
  parseIndianaOfficialPartyCsv,
  readIndianaOfficialPartyCsv,
} from './in-party-lookup.ts';
import type { PartyJoinTarget } from './party-table.ts';

const CHECKED_AT = '2026-12-24T12:00:00.000Z';

const SAMPLE_IN_2023_CSV = `CountyName,Office,JurisdictionName,CandidateName,Party,Winner
Hamilton,Mayor - City of Carmel,Carmel,Sue Finkam,Republican,Yes
Hamilton,Mayor - City of Carmel,Carmel,Miles Nelson,Democratic,No
Hamilton,City Council District 4 - City of Fishers,4,Tiffanie Ditlevson,Republican,Yes
Bartholomew,Town Council At-Large - Town of Edinburgh,W1,Miriam Rooks,Republican,Yes
Johnson,Town Council At-Large - Town of Edinburgh,W1,Miriam Rooks,Republican,Yes
Shelby,Town Council At-Large - Town of Edinburgh,W1,Miriam Rooks,Republican,Yes
Marion,Town Clerk-Treasurer - Town of Speedway,Speedway,Philip Foust,Non Partisan,Yes
Monroe,City Council District 2 - City of Bloomington,2,Robert "Bob" Vance,Democratic,Yes
Allen,City Council At-Large - City of Fort Wayne,At-Large,Thomas Miller Jr.,Republican,Yes
Allen,City Council At-Large - City of Fort Wayne,At-Large,David Carter,Democratic,Yes
Allen,City Council At-Large - City of Fort Wayne,At-Large,Daniel Carter,Republican,Yes
`;

function target(overrides: Partial<PartyJoinTarget>): PartyJoinTarget {
  return {
    personKey: 'roster:in:default',
    officeKey: 'in:default',
    state: 'IN',
    county: 'Hamilton County',
    place: 'Carmel',
    office: 'Mayor',
    seat: null,
    fullName: 'Sue Finkam',
    firstName: 'Sue',
    lastName: 'Finkam',
    currentParty: null,
    officePartisan: true,
    ...overrides,
  };
}

describe('Indiana 2023 official party table and one-person surname matching', () => {
  it('reads municipal place from Office text even when JurisdictionName is a ward or district code', () => {
    expect(parseIndianaOfficeText('City Council District 4 - City of Fishers', '4')).toEqual({
      place: 'Fishers',
      office: 'City Council',
      seat: 'District 4',
    });
    expect(parseIndianaOfficeText('Town Council At-Large - Town of Edinburgh', 'W1')).toEqual({
      place: 'Edinburgh',
      office: 'Town Council',
      seat: 'At-Large',
    });
    expect(parseIndianaOfficeText('Zionsville Town Clerk-Treasurer', 'Zionsville')).toEqual({
      place: 'Zionsville',
      office: 'Clerk-Treasurer',
      seat: null,
    });
  });

  it('deduplicates multi-county towns, keeps Winner=Yes only, and maps Non Partisan to no party', () => {
    const parsed = parseIndianaOfficialPartyCsv(SAMPLE_IN_2023_CSV, {
      checkedAt: CHECKED_AT,
    });

    // 10 Winner=Yes rows minus 2 duplicate Edinburgh county rows minus 1 Non Partisan row = 7 unique partisan rows.
    expect(parsed.winnerRowsRead).toBe(10);
    expect(parsed.deduplicatedMultiCounty).toBe(2);
    expect(parsed.nonPartisanSkipped).toBe(1);
    expect(parsed.rows).toHaveLength(7);

    const edinburgh = parsed.rows.filter((r) => r.place === 'Edinburgh');
    expect(edinburgh).toHaveLength(1);
    expect(edinburgh[0]?.county).toBeNull();
    expect(edinburgh[0]?.partyKey).toBe('republican');
    expect(edinburgh[0]?.quote).toContain('Edinburgh');
    expect(edinburgh[0]?.quote).toContain('Republican');

    // Non Partisan winner must never appear in party rows.
    expect(parsed.rows.some((r) => r.place === 'Speedway')).toBe(false);
    // Losing candidate must never appear in party rows.
    expect(parsed.rows.some((r) => r.fullName === 'Miles Nelson')).toBe(false);
  });

  it('joins exact matches plus unique-surname nickname/initial pairs while refusing suffix conflicts and two-person surnames', () => {
    const parsed = parseIndianaOfficialPartyCsv(SAMPLE_IN_2023_CSV, {
      checkedAt: CHECKED_AT,
    });

    const res = joinIndianaPartyTable(
      [
        // Exact match on Mayor
        target({
          personKey: 'p-sue',
          officeKey: 'in-carmel-mayor',
          place: 'Carmel',
          office: 'Mayor',
          fullName: 'Sue Finkam',
          firstName: 'Sue',
          lastName: 'Finkam',
        }),
        // Multi-county town exact match (county differs from one county row -> county=null aligns cleanly)
        target({
          personKey: 'p-miriam',
          officeKey: 'in-edinburgh-council',
          county: 'Johnson County',
          place: 'Edinburgh',
          office: 'Town Council',
          fullName: 'Miriam Rooks',
          firstName: 'Miriam',
          lastName: 'Rooks',
        }),
        // Unique-surname nickname match: Bob Vance <-> Robert "Bob" Vance
        target({
          personKey: 'p-bob',
          officeKey: 'in-bloomington-council-2',
          county: 'Monroe County',
          place: 'Bloomington',
          office: 'City Council',
          seat: 'District 2',
          fullName: 'Bob Vance',
          firstName: 'Bob',
          lastName: 'Vance',
        }),
        // Unique-surname first-initial match: T. Ditlevson <-> Tiffanie Ditlevson
        target({
          personKey: 'p-tiff',
          officeKey: 'in-fishers-council-4',
          county: 'Hamilton County',
          place: 'Fishers',
          office: 'City Council',
          seat: 'District 4',
          fullName: 'T. Ditlevson',
          firstName: 'T.',
          lastName: 'Ditlevson',
        }),
        // Generational suffix conflict: Sr. vs Jr. MUST BE REFUSED
        target({
          personKey: 'p-miller-sr',
          officeKey: 'in-fw-council-miller',
          county: 'Allen County',
          place: 'Fort Wayne',
          office: 'City Council',
          fullName: 'Tom Miller Sr.',
          firstName: 'Tom',
          lastName: 'Miller',
        }),
        // Two ballot winners with surname Carter in same office MUST BE REFUSED
        target({
          personKey: 'p-carter',
          officeKey: 'in-fw-council-carter',
          county: 'Allen County',
          place: 'Fort Wayne',
          office: 'City Council',
          fullName: 'D. Carter',
          firstName: 'D.',
          lastName: 'Carter',
        }),
      ],
      parsed.rows,
    );

    expect(res.exactFilled).toBe(2);
    expect(res.onePersonSurnameFilled).toBe(2);
    expect(res.suffixConflictSkipped).toBe(1);
    expect(res.multiSurnameSkipped).toBe(1);
    expect(res.fills.map((f) => [f.personKey, f.partyKey])).toEqual([
      ['p-sue', 'republican'],
      ['p-miriam', 'republican'],
      ['p-bob', 'democratic'],
      ['p-tiff', 'republican'],
    ]);
  });

  it('never matches on surname alone when first initial and nickname both differ', () => {
    const parsed = parseIndianaOfficialPartyCsv(SAMPLE_IN_2023_CSV, {
      checkedAt: CHECKED_AT,
    });
    const res = joinIndianaPartyTable(
      [
        target({
          personKey: 'p-unrelated',
          officeKey: 'in-carmel-mayor',
          place: 'Carmel',
          office: 'Mayor',
          fullName: 'Andrew Finkam',
          firstName: 'Andrew',
          lastName: 'Finkam',
        }),
      ],
      parsed.rows,
    );
    expect(res.fills).toEqual([]);
  });

  it('refuses rows carrying personal contact data (email, phone, or home address)', () => {
    const piiCsv = `CountyName,Office,JurisdictionName,CandidateName,Party,Winner
Hamilton,Mayor - City of Carmel,Carmel,jane.doe@example.com,Republican,Yes
Hamilton,City Clerk - City of Carmel,Carmel,Jane Doe (317) 555-0199,Democratic,Yes
Hamilton,City Council District 1 - 123 Oak Street,1,John Clean,Republican,Yes
Hamilton,Mayor - City of Noblesville,Noblesville,Chris Jensen,Republican,Yes
`;
    const parsed = parseIndianaOfficialPartyCsv(piiCsv, { checkedAt: CHECKED_AT });
    expect(parsed.personalSkipped).toBe(3);
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0]?.fullName).toBe('Chris Jensen');
    const serialized = JSON.stringify(parsed.rows);
    expect(serialized).not.toMatch(/example\.com|555-0199|123 Oak Street/iu);
  });

  it('detects content changes via SHA-256 and preserves last-good rows on fetch failure', async () => {
    const bucket = createMemoryBucket();
    const ctxOk = fixtureContext({
      bucket,
      fetcher: fakeFetcher(bucket, {
        [IN_2023_GENERAL_CSV_URL]: { body: SAMPLE_IN_2023_CSV, contentType: 'text/csv' },
      }),
      now: new Date(CHECKED_AT),
    });

    const first = await readIndianaOfficialPartyCsv(ctxOk);
    expect(first.kind).toBe('ok');
    if (first.kind !== 'ok') return;
    expect(first.changed).toBe(true);
    expect(first.rows).toHaveLength(7);

    const second = await readIndianaOfficialPartyCsv(ctxOk, {
      previousRows: first.rows,
      previousHash: first.contentHash,
    });
    expect(second.kind).toBe('ok');
    if (second.kind === 'ok') expect(second.changed).toBe(false);

    const ctxFail = fixtureContext({
      bucket,
      fetcher: fakeFetcher(bucket, {
        [IN_2023_GENERAL_CSV_URL]: { kind: 'error', status: 503, reason: 'http_status' },
      }),
      now: new Date(CHECKED_AT),
    });
    const fallback = await readIndianaOfficialPartyCsv(ctxFail, {
      previousRows: first.rows,
      previousHash: first.contentHash,
    });
    expect(fallback.kind).toBe('preserved_last_good');
    expect(fallback.preservedLastGood).toBe(true);
    expect(fallback.rows).toEqual(first.rows);
  });
});
