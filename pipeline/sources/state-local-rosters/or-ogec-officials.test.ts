import { Readable } from 'node:stream';
import { nameKey } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  OR_OGEC_LOOKUP_URL,
  OR_OGEC_OFFICIALS,
  OR_OGEC_RECORDS_URL,
  buildOrOgecCsvUrl,
  isOrOgecPreNovemberBallotHold,
  orNovGeneralElectionDate,
  orOgecBallotOfficeKey,
  parseOrOgecCsv,
  parseOrOgecLookupJson,
  readOrOgecOfficials,
} from './or-ogec-officials.ts';

// Real OGEC lookup titles: COUNCIL, Council, MAYOR, Mayor under City;
// COMMISSION, SHERIFF, ASSESSOR, CLERK, TREASURER, SURVEYOR, JUSTICE OF THE PEACE under County.
const SAMPLE_LOOKUP = [
  {
    JurisdictionCategoryID: 1,
    JurisdictionCategoryName: 'City',
    JurisdictionID: 101,
    JurisdictionName: 'City of Bend',
    JurisdictionOfficeID: 501,
    JurisdictionOfficeName: 'COUNCIL',
  },
  {
    JurisdictionCategoryID: 1,
    JurisdictionCategoryName: 'City',
    JurisdictionID: 101,
    JurisdictionName: 'City of Bend',
    JurisdictionOfficeID: 502,
    JurisdictionOfficeName: 'MAYOR',
  },
  {
    JurisdictionCategoryID: 1,
    JurisdictionCategoryName: 'City',
    JurisdictionID: 103,
    JurisdictionName: 'City of Ashland',
    JurisdictionOfficeID: 505,
    JurisdictionOfficeName: 'Council',
  },
  {
    JurisdictionCategoryID: 1,
    JurisdictionCategoryName: 'City',
    JurisdictionID: 103,
    JurisdictionName: 'City of Ashland',
    JurisdictionOfficeID: 506,
    JurisdictionOfficeName: 'Mayor',
  },
  {
    JurisdictionCategoryID: 1,
    JurisdictionCategoryName: 'City',
    JurisdictionID: 101,
    JurisdictionName: 'City of Bend',
    JurisdictionOfficeID: 507,
    JurisdictionOfficeName: 'Planning Commission',
  },
  {
    JurisdictionCategoryID: 1,
    JurisdictionCategoryName: 'City',
    JurisdictionID: 101,
    JurisdictionName: 'City of Bend',
    JurisdictionOfficeID: 508,
    JurisdictionOfficeName: 'Municipal Judge',
  },
  {
    JurisdictionCategoryID: 1,
    JurisdictionCategoryName: 'City',
    JurisdictionID: 101,
    JurisdictionName: 'City of Bend',
    JurisdictionOfficeID: 509,
    JurisdictionOfficeName: 'CLERK',
  },
  {
    JurisdictionCategoryID: 1,
    JurisdictionCategoryName: 'City',
    JurisdictionID: 102,
    JurisdictionName: 'City of Portland',
    JurisdictionOfficeID: 510,
    JurisdictionOfficeName: 'COUNCIL',
  },
  {
    JurisdictionCategoryID: 4,
    JurisdictionCategoryName: 'County',
    JurisdictionID: 401,
    JurisdictionName: 'Deschutes County',
    JurisdictionOfficeID: 801,
    JurisdictionOfficeName: 'COMMISSION',
  },
  {
    JurisdictionCategoryID: 4,
    JurisdictionCategoryName: 'County',
    JurisdictionID: 401,
    JurisdictionName: 'Deschutes County',
    JurisdictionOfficeID: 802,
    JurisdictionOfficeName: 'SHERIFF',
  },
  {
    JurisdictionCategoryID: 4,
    JurisdictionCategoryName: 'County',
    JurisdictionID: 401,
    JurisdictionName: 'Deschutes County',
    JurisdictionOfficeID: 803,
    JurisdictionOfficeName: 'ASSESSOR',
  },
  {
    JurisdictionCategoryID: 4,
    JurisdictionCategoryName: 'County',
    JurisdictionID: 401,
    JurisdictionName: 'Deschutes County',
    JurisdictionOfficeID: 804,
    JurisdictionOfficeName: 'CLERK',
  },
  {
    JurisdictionCategoryID: 4,
    JurisdictionCategoryName: 'County',
    JurisdictionID: 401,
    JurisdictionName: 'Deschutes County',
    JurisdictionOfficeID: 805,
    JurisdictionOfficeName: 'TREASURER',
  },
  {
    JurisdictionCategoryID: 4,
    JurisdictionCategoryName: 'County',
    JurisdictionID: 401,
    JurisdictionName: 'Deschutes County',
    JurisdictionOfficeID: 806,
    JurisdictionOfficeName: 'SURVEYOR',
  },
  {
    JurisdictionCategoryID: 4,
    JurisdictionCategoryName: 'County',
    JurisdictionID: 401,
    JurisdictionName: 'Deschutes County',
    JurisdictionOfficeID: 807,
    JurisdictionOfficeName: 'JUSTICE OF THE PEACE',
  },
  {
    JurisdictionCategoryID: 4,
    JurisdictionCategoryName: 'County',
    JurisdictionID: 401,
    JurisdictionName: 'Deschutes County',
    JurisdictionOfficeID: 808,
    JurisdictionOfficeName: 'COUNTY COUNSEL',
  },
  {
    JurisdictionCategoryID: 2,
    JurisdictionCategoryName: 'School District',
    JurisdictionID: 201,
    JurisdictionName: 'Beaverton School District 48J',
    JurisdictionOfficeID: 601,
    JurisdictionOfficeName: 'School Board Member',
  },
  {
    JurisdictionCategoryID: 3,
    JurisdictionCategoryName: 'Port',
    JurisdictionID: 301,
    JurisdictionName: 'Port of Astoria',
    JurisdictionOfficeID: 701,
    JurisdictionOfficeName: 'Port Commissioner',
  },
  {
    JurisdictionCategoryID: 3,
    JurisdictionCategoryName: 'Port',
    JurisdictionID: 302,
    JurisdictionName: 'Port of Portland',
    JurisdictionOfficeID: 702,
    JurisdictionOfficeName: 'Port Commissioner',
  },
];

describe('Oregon OGEC SEI filers directory reader', () => {
  it('accepts real OGEC City COUNCIL/MAYOR and County row/commission titles while excluding appointed offices and Portland', () => {
    const targets = parseOrOgecLookupJson(SAMPLE_LOOKUP);
    expect(targets).not.toBeNull();
    expect(
      targets?.map((t) => [t.unitKind, t.normalizedUnitName, t.normalizedOfficeTitle]),
    ).toEqual([
      ['city', 'Ashland', 'City Councilor'],
      ['city', 'Ashland', 'Mayor'],
      ['city', 'Bend', 'City Councilor'],
      ['city', 'Bend', 'Mayor'],
      ['county', 'Deschutes County', 'County Commissioner'],
      ['county', 'Deschutes County', 'Sheriff'],
      ['county', 'Deschutes County', 'Assessor'],
      ['county', 'Deschutes County', 'County Clerk'],
      ['county', 'Deschutes County', 'County Treasurer'],
      ['county', 'Deschutes County', 'County Surveyor'],
      ['county', 'Deschutes County', 'Justice of the Peace'],
      ['school_district', 'Beaverton School District 48J', 'School Board Member'],
      ['special_district', 'Port of Astoria', 'Port Commissioner'],
    ]);
  });

  it('dates records to April 15, drops profile links and contact fields, and holds oversized boards', () => {
    const targets = parseOrOgecLookupJson(SAMPLE_LOOKUP) ?? [];
    const school = targets.find((t) => t.unitKind === 'school_district');
    const mayor = targets.find(
      (t) => t.normalizedUnitName === 'Bend' && t.normalizedOfficeTitle === 'Mayor',
    );
    if (!school || !mayor) throw new Error('missing expected targets');

    const csv = [
      'First Name,Last Name,Year,Office,Jurisdiction,ProfileUrl,Email',
      'Hannah,Lopez,2026,,,https://apps.oregon.gov/OGEC/EFS/Profile/999,hannah@example.invalid',
      'Marcus,Grant,2026,,,https://apps.oregon.gov/OGEC/EFS/Profile/998,marcus@example.invalid',
      'Old,Filer,2025,,,https://apps.oregon.gov/OGEC/EFS/Profile/997,old@example.invalid',
    ].join('\n');

    const parsed = parseOrOgecCsv(csv, school, {
      sourceUrl: buildOrOgecCsvUrl(school, 2026),
      readOn: '2026-12-24',
      filingYear: 2026,
    });
    expect(parsed?.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.asOf])).toEqual([
      ['Beaverton School District 48J', 'School Board Member', 'Hannah Lopez', '2026-04-15'],
      ['Beaverton School District 48J', 'School Board Member', 'Marcus Grant', '2026-04-15'],
    ]);
    const serialized = JSON.stringify(parsed?.rows);
    expect(serialized).not.toContain('hannah@example.invalid');
    expect(serialized).not.toContain('Profile/999');
    expect(serialized).not.toContain('Old Filer');

    // Two mayors filed for the same single-seat city -> held as oversized (maxSeats = 1).
    const twoMayorsCsv = 'First Name,Last Name,Year\nClara,Vance,2026\nOwen,Mercer,2026\n';
    const heldMayor = parseOrOgecCsv(twoMayorsCsv, mayor, {
      sourceUrl: buildOrOgecCsvUrl(mayor, 2026),
      readOn: '2026-06-01',
      filingYear: 2026,
    });
    expect(heldMayor?.rows).toHaveLength(0);
    expect(heldMayor?.unread.some((u) => u.includes('held oversized board'))).toBe(true);

    // A 23-row school board must be held cleanly (cap is 9).
    const oversizedCsv = [
      'First Name,Last Name,Year',
      ...Array.from(
        { length: 23 },
        (_, i) => `Member,Number${String.fromCharCode(65 + (i % 26))}${i < 26 ? 'x' : 'y'},2026`,
      ),
    ].join('\n');
    const held = parseOrOgecCsv(oversizedCsv, school, {
      sourceUrl: buildOrOgecCsvUrl(school, 2026),
      readOn: '2026-12-24',
      filingYear: 2026,
    });
    expect(held?.rows).toHaveLength(0);
    expect(held?.unread.some((u) => u.includes('held oversized board'))).toBe(true);
  });

  it('holds April 2026 city and county filers once the Nov 3, 2026 election passes unless verified off-ballot or certified', () => {
    expect(orNovGeneralElectionDate(2026)).toBe('2026-11-03');
    expect(orNovGeneralElectionDate(2027)).toBeNull();

    const targets = parseOrOgecLookupJson(SAMPLE_LOOKUP) ?? [];
    const bendCouncil = targets.find(
      (t) => t.normalizedUnitName === 'Bend' && t.normalizedOfficeTitle === 'City Councilor',
    );
    const countySheriff = targets.find((t) => t.normalizedOfficeTitle === 'Sheriff');
    const school = targets.find((t) => t.unitKind === 'school_district');
    if (!bendCouncil || !countySheriff || !school) throw new Error('missing targets');

    expect(isOrOgecPreNovemberBallotHold(bendCouncil, 2026, '2026-11-02')).toBe(false);
    expect(isOrOgecPreNovemberBallotHold(bendCouncil, 2026, '2026-11-03')).toBe(true);
    expect(isOrOgecPreNovemberBallotHold(countySheriff, 2026, '2026-12-29')).toBe(true);
    // School boards vote in odd-year May elections, not November even years.
    expect(isOrOgecPreNovemberBallotHold(school, 2026, '2026-12-29')).toBe(false);

    const councilCsv = 'First Name,Last Name,Year\nElena,Brooks,2026\nNolan,Carter,2026\n';

    // Before Nov 3, 2026 -> seated normally.
    const preVote = parseOrOgecCsv(councilCsv, bendCouncil, {
      sourceUrl: buildOrOgecCsvUrl(bendCouncil, 2026),
      readOn: '2026-10-15',
      filingYear: 2026,
    });
    expect(preVote?.rows).toHaveLength(2);
    expect(preVote?.heldPreElection).toBe(0);

    // After Nov 3, 2026 without certified winner proof -> held (0 seated rows).
    const postVoteHeld = parseOrOgecCsv(councilCsv, bendCouncil, {
      sourceUrl: buildOrOgecCsvUrl(bendCouncil, 2026),
      readOn: '2026-12-29',
      filingYear: 2026,
    });
    expect(postVoteHeld?.rows).toHaveLength(0);
    expect(postVoteHeld?.heldPreElection).toBe(2);
    expect(
      postVoteHeld?.unread.some((u) => u.includes('pending certified 2026-11-03 winner')),
    ).toBe(true);

    // When one filer is certified continuing/winner, only that certified filer seats.
    const certifiedKey = nameKey('Elena', 'Brooks') ?? 'elena brooks';
    const postVoteCertified = parseOrOgecCsv(councilCsv, bendCouncil, {
      sourceUrl: buildOrOgecCsvUrl(bendCouncil, 2026),
      readOn: '2026-12-29',
      filingYear: 2026,
      certifiedPostElectionHolders: new Map([
        [orOgecBallotOfficeKey(bendCouncil), new Set([certifiedKey])],
      ]),
    });
    expect(postVoteCertified?.rows.map((r) => r.holder?.full)).toEqual(['Elena Brooks']);
    expect(postVoteCertified?.heldPreElection).toBe(1);

    // April 2027 filings are after the Nov 3, 2026 vote -> seated normally.
    const csv2027 = 'First Name,Last Name,Year\nElena,Brooks,2027\n';
    const nextYear = parseOrOgecCsv(csv2027, bendCouncil, {
      sourceUrl: buildOrOgecCsvUrl(bendCouncil, 2027),
      readOn: '2027-04-20',
      filingYear: 2027,
    });
    expect(nextYear?.rows.map((r) => [r.holder?.full, r.asOf])).toEqual([
      ['Elena Brooks', '2027-04-15'],
    ]);
  });

  it('queries one office at a time with transientStream: true without opening profiles', async () => {
    const bucket = createMemoryBucket();
    const seenUrls: string[] = [];
    const subsetLookup = SAMPLE_LOOKUP.filter((item) =>
      [501, 502, 801, 802, 601, 701].includes(item.JurisdictionOfficeID),
    );
    const targets = parseOrOgecLookupJson(subsetLookup) ?? [];
    const responses: Record<string, string> = {
      [OR_OGEC_RECORDS_URL]: '<html><body>OGEC Records</body></html>',
      [OR_OGEC_LOOKUP_URL]: JSON.stringify(subsetLookup),
    };
    for (const t of targets) {
      const url = buildOrOgecCsvUrl(t, 2026);
      if (t.normalizedOfficeTitle === 'City Councilor') {
        responses[url] = 'First Name,Last Name,Year\nElena,Brooks,2026\nNolan,Carter,2026\n';
      } else if (t.normalizedOfficeTitle === 'Mayor') {
        responses[url] = 'First Name,Last Name,Year\nTessa,Morgan,2026\n';
      } else if (t.normalizedOfficeTitle === 'County Commissioner') {
        responses[url] = 'First Name,Last Name,Year\nCaleb,Hayes,2026\n';
      } else if (t.normalizedOfficeTitle === 'Sheriff') {
        responses[url] = 'First Name,Last Name,Year\nDevon,Price,2026\n';
      } else if (t.unitKind === 'school_district') {
        responses[url] = 'First Name,Last Name,Year\nPriya,Shah,2026\n';
      } else {
        responses[url] = 'First Name,Last Name,Year\nGavin,Reese,2026\n';
      }
    }

    const fetcher: Fetcher = {
      ...fakeFetcher(bucket, {}),
      async stream(req, consume) {
        seenUrls.push(req.url);
        expect(req.transientStream).toBe(true);
        const bytes = Buffer.from(responses[req.url] ?? '', 'utf8');
        await consume(Readable.from([bytes]), {
          status: 200,
          contentType: req.url.includes('GetCSVReport') ? 'text/csv' : 'application/json',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: bytes.length,
        });
        return {
          kind: 'streamed',
          finalUrl: req.url,
          status: 200,
          bytes: bytes.length,
          aborted: false,
        };
      },
    };

    // Before Nov 3, 2026: all 6 offices emit seated rows cleanly.
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-06-15T12:00:00Z') });
    const res = await readOrOgecOfficials(ctx, { filingYear: 2026 });
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;

    expect(res.directory).toBe(OR_OGEC_OFFICIALS.key);
    expect(res.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.asOf])).toEqual([
      ['Bend', 'City Councilor', 'Elena Brooks', '2026-04-15'],
      ['Bend', 'City Councilor', 'Nolan Carter', '2026-04-15'],
      ['Bend', 'Mayor', 'Tessa Morgan', '2026-04-15'],
      ['Deschutes County', 'County Commissioner', 'Caleb Hayes', '2026-04-15'],
      ['Deschutes County', 'Sheriff', 'Devon Price', '2026-04-15'],
      ['Beaverton School District 48J', 'School Board Member', 'Priya Shah', '2026-04-15'],
      ['Port of Astoria', 'Port Commissioner', 'Gavin Reese', '2026-04-15'],
    ]);
    expect(seenUrls.some((u) => u.includes('Profile'))).toBe(false);
    // Landing + lookup + 6 individual office CSV queries = 8 requests.
    expect(seenUrls).toHaveLength(8);
  });

  it('keeps 2026 filings on Jan 1 rollover until 2027 reaches at least 80% as many filers', async () => {
    const subsetLookup = SAMPLE_LOOKUP.filter((item) =>
      [501, 601, 701].includes(item.JurisdictionOfficeID),
    );
    const targets = parseOrOgecLookupJson(subsetLookup) ?? [];
    const buildCtx = (rows2027: 'sparse' | 'full') => {
      const bucket = createMemoryBucket();
      const responses: Record<string, string> = {
        [OR_OGEC_RECORDS_URL]: '<html><body>OGEC Records</body></html>',
        [OR_OGEC_LOOKUP_URL]: JSON.stringify(subsetLookup),
      };
      for (const t of targets) {
        const url2026 = buildOrOgecCsvUrl(t, 2026);
        const url2027 = buildOrOgecCsvUrl(t, 2027);
        if (t.unitKind === 'city') {
          responses[url2026] = 'First Name,Last Name,Year\nElena,Brooks,2026\nNolan,Carter,2026\n';
          responses[url2027] =
            rows2027 === 'full'
              ? 'First Name,Last Name,Year\nElena,Brooks,2027\nNolan,Carter,2027\n'
              : 'First Name,Last Name,Year\nElena,Brooks,2027\n';
        } else if (t.unitKind === 'school_district') {
          responses[url2026] = 'First Name,Last Name,Year\nPriya,Shah,2026\n';
          responses[url2027] =
            rows2027 === 'full'
              ? 'First Name,Last Name,Year\nPriya,Shah,2027\n'
              : 'First Name,Last Name,Year\n';
        } else {
          responses[url2026] = 'First Name,Last Name,Year\nGavin,Reese,2026\n';
          responses[url2027] =
            rows2027 === 'full'
              ? 'First Name,Last Name,Year\nGavin,Reese,2027\n'
              : 'First Name,Last Name,Year\n';
        }
      }
      const fetcher: Fetcher = {
        ...fakeFetcher(bucket, {}),
        async stream(req, consume) {
          const bytes = Buffer.from(responses[req.url] ?? '', 'utf8');
          await consume(Readable.from([bytes]), {
            status: 200,
            contentType: req.url.includes('GetCSVReport') ? 'text/csv' : 'application/json',
            etag: null,
            lastModified: null,
            contentRange: null,
            contentLength: bytes.length,
          });
          return {
            kind: 'streamed',
            finalUrl: req.url,
            status: 200,
            bytes: bytes.length,
            aborted: false,
          };
        },
      };
      return fixtureContext({ bucket, fetcher, now: new Date('2027-01-01T12:00:00Z') });
    };

    // 1 filer in 2027 vs 4 observed in 2026 (25% < 80%) -> keeps 2026 filings (with 2 city filers
    // held pending Nov 3, 2026 certified winners and 2 school/port filers seated).
    const keptPrior = await readOrOgecOfficials(buildCtx('sparse'));
    expect(keptPrior.kind).toBe('ok');
    if (keptPrior.kind !== 'ok') return;
    expect(keptPrior.rows).toHaveLength(2);
    expect(keptPrior.rows.every((r) => r.asOf === '2026-04-15')).toBe(true);
    expect(
      keptPrior.unreadLines.some((u) => u.includes('pending certified 2026-11-03 winner')),
    ).toBe(true);

    // 4 filers in 2027 vs 4 observed in 2026 (100% >= 80%) -> switches to 2027 filings (all 4 seated).
    const rolledOver = await readOrOgecOfficials(buildCtx('full'));
    expect(rolledOver.kind).toBe('ok');
    if (rolledOver.kind !== 'ok') return;
    expect(rolledOver.rows).toHaveLength(4);
    expect(rolledOver.rows.every((r) => r.asOf === '2027-04-15')).toBe(true);
  });
});
