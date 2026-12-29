import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import { tallyToResult } from './aggregate.ts';
import {
  SOURCE_ID,
  SOURCE_IDS,
  VT_OPEN_RESULTS_2026_GENERAL_GUID,
  VT_OPEN_RESULTS_2026_GENERAL_URL,
  VT_OPEN_RESULTS_ELECTIONS_URL,
  VT_OPEN_RESULTS_ORIGIN,
  canonicalVtCountyOffice,
  canonicalVtMunicipality,
  isVtOpenResultsOfficial,
  isVtSummaryRow,
  parseVtOpenElectionsList,
  parseVtOpenResultsBundle,
  vtOpenResults,
} from './vt-open-results.ts';

function encodeJson(value: unknown): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(value));
}

const SAMPLE_BUNDLE = {
  electionDetails: {
    electionGuid: VT_OPEN_RESULTS_2026_GENERAL_GUID,
    electionName: '2026 GENERAL ELECTION',
    electionDate: '2026-11-03T00:00:00',
    electionType: 'GENERAL',
    isOfficial: true,
    isGeneralElection: true,
  },
  federal: {
    d: [
      {
        o: [
          {
            on: 'REPRESENTATIVE TO CONGRESS',
            vf: 1,
            cs: [
              {
                tn: 'STATE WIDE',
                rc: [
                  { cid: 1, cn: 'BECCA BALINT', vc: 200000, isWriteIn: false, pn: 'DEMOCRATIC' },
                ],
              },
              {
                tn: 'ORWELL',
                rc: [{ cid: 1, cn: 'BECCA BALINT', vc: 420, isWriteIn: false, pn: 'DEMOCRATIC' }],
                wc: [{ cid: 0, cn: 'OTHER WRITE-IN', vc: 5, isWriteIn: false }],
              },
              {
                tn: 'MIDDLEBURY',
                rc: [{ cid: 1, cn: 'BECCA BALINT', vc: 2580, isWriteIn: false, pn: 'DEMOCRATIC' }],
              },
            ],
          },
        ],
      },
    ],
  },
  stateWide: null,
  senate: {
    d: [
      {
        o: [
          {
            on: 'STATE SENATOR',
            dn: 'ADDISON_',
            vf: 2,
            cs: [
              {
                tn: 'District Wide',
                rc: [
                  { cid: 10, cn: 'AVERY SENATOR', vc: 99999, isWriteIn: false, pn: 'DEMOCRATIC' },
                ],
              },
              {
                tn: 'ORWELL',
                rc: [{ cid: 10, cn: 'AVERY SENATOR', vc: 500, isWriteIn: false, pn: 'DEMOCRATIC' }],
              },
            ],
          },
        ],
      },
    ],
  },
  house: null,
  county: {
    d: [
      {
        co: [
          {
            ctyn: 'ADDISON',
            on: 'HIGH BAILIFF',
            vf: 1,
            cs: [
              {
                tn: 'County Wide',
                rc: [
                  {
                    cid: 201,
                    cn: 'PAT BAILIFF',
                    vc: 10000,
                    isWriteIn: false,
                    isWinner: true,
                    pn: 'DEMOCRATIC',
                  },
                  {
                    cid: 202,
                    cn: 'SAM CHALLENGER',
                    vc: 4000,
                    isWriteIn: false,
                    isWinner: false,
                    pn: 'REPUBLICAN',
                  },
                ],
              },
              {
                tn: 'ORWELL',
                rc: [
                  {
                    cid: 201,
                    cn: 'PAT BAILIFF',
                    vc: 350,
                    isWriteIn: false,
                    isWinner: true,
                    pn: 'DEMOCRATIC',
                  },
                  {
                    cid: 202,
                    cn: 'SAM CHALLENGER',
                    vc: 210,
                    isWriteIn: false,
                    isWinner: false,
                    pn: 'REPUBLICAN',
                  },
                ],
                wc: [{ cid: 0, cn: 'OTHER WRITE-IN', vc: 4, isWriteIn: false }],
              },
              {
                tn: 'MIDDLEBURY',
                rc: [
                  {
                    cid: 201,
                    cn: 'PAT BAILIFF',
                    vc: 2650,
                    isWriteIn: false,
                    isWinner: true,
                    pn: 'DEMOCRATIC',
                  },
                  {
                    cid: 202,
                    cn: 'SAM CHALLENGER',
                    vc: 790,
                    isWriteIn: false,
                    isWinner: false,
                    pn: 'REPUBLICAN',
                  },
                ],
              },
            ],
          },
          {
            ctyn: 'ADDISON',
            on: 'ASSISTANT JUDGE',
            vf: 2,
            cs: [
              {
                tn: 'County Wide',
                rc: [
                  {
                    cid: 301,
                    cn: 'JORDAN ONE',
                    vc: 9999,
                    isWriteIn: false,
                    isWinner: true,
                    pn: 'DEMOCRATIC',
                  },
                ],
              },
              {
                tn: 'ORWELL',
                rc: [
                  {
                    cid: 301,
                    cn: 'JORDAN ONE',
                    vc: 400,
                    isWriteIn: false,
                    isWinner: true,
                    pn: 'DEMOCRATIC',
                  },
                  {
                    cid: 302,
                    cn: 'TAYLOR TWO',
                    vc: 380,
                    isWriteIn: false,
                    isWinner: true,
                    pn: 'REPUBLICAN',
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  },
  town: {
    d: [
      {
        o: [
          {
            tn: 'ORWELL',
            on: 'JUSTICE OF THE PEACE - 2 YEARS',
            vf: 5,
            bq: null,
            cs: [
              {
                tn: 'ORWELL',
                rc: [
                  {
                    cid: 401,
                    cn: 'CASEY WINNER',
                    vc: 512,
                    isWriteIn: false,
                    isWinner: true,
                    pn: 'INDEPENDENT',
                  },
                  {
                    cid: 402,
                    cn: 'MORGAN RUNNERUP',
                    vc: 120,
                    isWriteIn: false,
                    isWinner: false,
                    pn: 'REPUBLICAN',
                  },
                ],
              },
            ],
          },
          {
            tn: 'SAINT ALBANS CITY',
            on: 'JUSTICE OF THE PEACE - 2 YEARS',
            vf: 15,
            bq: null,
            cs: [
              {
                tn: 'SAINT ALBANS CITY',
                rc: [
                  {
                    cid: 403,
                    cn: 'RILEY JUSTICE',
                    vc: 900,
                    isWriteIn: false,
                    isWinner: true,
                    pn: 'DEMOCRATIC',
                  },
                ],
              },
            ],
          },
          {
            // Contested town with no reported results: must emit zero tallies/candidates.
            tn: 'POWNAL',
            on: 'JUSTICE OF THE PEACE - 2 YEARS',
            vf: 12,
            bq: null,
            cs: [],
          },
          {
            // Ballot question must be skipped.
            tn: 'ORWELL',
            on: 'BALLOT QUESTIONS',
            vf: 1,
            bq: 'Shall the town approve a bond?',
            cs: [
              {
                tn: 'ORWELL',
                rc: [{ cid: 500, cn: 'YES', vc: 500, isWriteIn: false, isWinner: true }],
              },
            ],
          },
        ],
      },
    ],
  },
};

describe('vt-sos-open-results', () => {
  it('identifies summary rows and normalizes municipalities and county offices', () => {
    expect(SOURCE_IDS).toEqual(['vt-sos-open-results']);
    expect(SOURCE_ID).toBe('vt-sos-open-results');
    expect(isVtSummaryRow('County Wide')).toBe(true);
    expect(isVtSummaryRow('District Wide')).toBe(true);
    expect(isVtSummaryRow('STATE WIDE')).toBe(true);
    expect(isVtSummaryRow('ORWELL')).toBe(false);

    expect(canonicalVtCountyOffice('HIGH BAILIFF')).toBe('High Bailiff');
    expect(canonicalVtCountyOffice("STATE'S ATTORNEY")).toBe("State's Attorney");
    expect(canonicalVtCountyOffice('ASSISTANT JUDGE')).toBe('Assistant Judge');
    expect(canonicalVtCountyOffice('PROBATE JUDGE')).toBe('Probate Judge');
    expect(canonicalVtCountyOffice('SHERIFF')).toBe('Sheriff');

    expect(canonicalVtMunicipality('SAINT ALBANS CITY')).toEqual({
      name: 'St. Albans city',
      kind: 'city',
      label: 'St. Albans City',
    });
    expect(canonicalVtMunicipality('SAINT ALBANS TOWN')).toEqual({
      name: 'St. Albans town',
      kind: 'township',
      label: 'St. Albans Town',
    });
    expect(canonicalVtMunicipality('BURLINGTON')).toEqual({
      name: 'Burlington city',
      kind: 'city',
      label: 'Burlington',
    });
    expect(canonicalVtMunicipality('ORWELL')).toEqual({
      name: 'Orwell town',
      kind: 'township',
      label: 'Orwell',
    });
  });

  it('drops County Wide, District Wide, and STATE WIDE rows so votes never double-count', () => {
    const tallies = parseVtOpenResultsBundle(encodeJson(SAMPLE_BUNDLE));

    const bailiff = tallies.find(
      (t) => t.contestName === 'High Bailiff' && t.districtText === 'Addison',
    );
    expect(bailiff).toBeDefined();
    expect(bailiff?.magnitude).toBe(1);
    expect(bailiff?.writeInTotal).toBe(4);
    expect(bailiff?.candidates).toEqual([
      { name: 'Pat Bailiff', partyText: 'Democratic', votes: 3000, writeIn: false },
      { name: 'Sam Challenger', partyText: 'Republican', votes: 1000, writeIn: false },
    ]);

    const congress = tallies.find((t) => t.contestName === 'Representative to Congress');
    expect(congress?.candidates).toEqual([
      { name: 'Becca Balint', partyText: 'Democratic', votes: 3000, writeIn: false },
    ]);
    expect(congress?.writeInTotal).toBe(5);

    const senate = tallies.find((t) => t.contestName === 'State Senator');
    expect(senate?.districtText).toBe('Addison');
    expect(senate?.candidates).toEqual([
      { name: 'Avery Senator', partyText: 'Democratic', votes: 500, writeIn: false },
    ]);
  });

  it('keeps marked Justice of the Peace winners, skips ballot questions, and omits empty contested towns', () => {
    const tallies = parseVtOpenResultsBundle(encodeJson(SAMPLE_BUNDLE));
    const jpTallies = tallies.filter((t) => t.contestName === 'Justice of the Peace');
    expect(jpTallies.map((t) => t.districtText)).toEqual(['Orwell town', 'St. Albans city']);

    const orwell = jpTallies.find((t) => t.districtText === 'Orwell town');
    expect(orwell?.magnitude).toBe(5);
    expect(orwell?.certifiedWinners).toEqual(['Casey Winner']);
    expect(orwell?.candidates).toEqual([
      {
        name: 'Casey Winner',
        partyText: 'Independent',
        votes: 512,
        writeIn: false,
        isWinner: true,
      },
      {
        name: 'Morgan Runnerup',
        partyText: 'Republican',
        votes: 120,
        writeIn: false,
        isWinner: false,
      },
    ]);

    expect(tallies.some((t) => /ballot/iu.test(t.contestName))).toBe(false);
    expect(tallies.some((t) => t.districtText?.includes('Pownal'))).toBe(false);
  });

  it('populates certifiedWinners for Vermont justices so unmarked low-vote write-ins and tied losers never corrupt results, and holds 0-winner contests', () => {
    const jpBundle = {
      electionDetails: SAMPLE_BUNDLE.electionDetails,
      town: {
        d: [
          {
            o: [
              {
                // Fewer marked winners (3) than seats (6), plus tied unmarked write-ins at rank 6 (like Shoreham).
                tn: 'SHOREHAM',
                on: 'JUSTICE OF THE PEACE - 2 YEARS',
                vf: 6,
                bq: null,
                cs: [
                  {
                    tn: 'SHOREHAM',
                    rc: [
                      { cid: 1, cn: 'MARTHA TEER', vc: 464, isWriteIn: false, isWinner: true },
                      { cid: 2, cn: 'ROBERTA BLODGETT', vc: 439, isWriteIn: false, isWinner: true },
                      { cid: 3, cn: 'KEVIN DRUMMOND', vc: 406, isWriteIn: false, isWinner: true },
                    ],
                    wc: [
                      { cid: 10, cn: 'ED JAMES', vc: 4, isWriteIn: true, isWinner: false },
                      { cid: 11, cn: 'NORRIS BRISSON', vc: 3, isWriteIn: true, isWinner: false },
                      { cid: 12, cn: 'CORA WAAG', vc: 2, isWriteIn: true, isWinner: false },
                      { cid: 13, cn: 'JEFF BRONSON', vc: 2, isWriteIn: true, isWinner: false },
                    ],
                  },
                ],
              },
              {
                // Explicit winner-mark metadata where 0 candidates are marked winner: must hold winners.
                tn: 'TINMOUTH',
                on: 'JUSTICE OF THE PEACE - 2 YEARS',
                vf: 5,
                bq: null,
                cs: [
                  {
                    tn: 'TINMOUTH',
                    rc: [
                      { cid: 20, cn: 'UNMARKED ONE', vc: 12, isWriteIn: false, isWinner: false },
                      { cid: 21, cn: 'UNMARKED TWO', vc: 8, isWriteIn: false, isWinner: false },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    };

    const tallies = parseVtOpenResultsBundle(encodeJson(jpBundle));
    const shoreham = tallies.find((t) => t.districtText === 'Shoreham town');
    expect(shoreham).toBeDefined();
    if (shoreham === undefined) return;
    expect(shoreham.certifiedWinners).toEqual([
      'Kevin Drummond',
      'Martha Teer',
      'Roberta Blodgett',
    ]);
    expect(shoreham.holdWinner).toBeUndefined();
    const shorehamResult = tallyToResult({
      tally: shoreham,
      officeSlug: 'vt-shoreham-town-justice-of-the-peace',
      electionDate: '2026-11-03',
      kind: 'general',
      party: null,
      magnitude: shoreham.magnitude,
      electionKey: null,
      turnoutClass: 'midterm_general',
      certified: true,
      sourceUrl: VT_OPEN_RESULTS_2026_GENERAL_URL,
      checkedAt: '2026-12-27T00:00:00.000Z',
    });
    expect('skipped' in shorehamResult).toBe(false);
    if (!('skipped' in shorehamResult)) {
      expect(shorehamResult.candidates?.filter((c) => c.winner).map((c) => c.name)).toEqual([
        'Martha Teer',
        'Roberta Blodgett',
        'Kevin Drummond',
      ]);
      expect(shorehamResult.candidates?.map((c) => c.name)).not.toContain('Ed James');
    }

    const tinmouth = tallies.find((t) => t.districtText === 'Tinmouth town');
    expect(tinmouth).toBeDefined();
    if (tinmouth === undefined) return;
    expect(tinmouth.certifiedWinners).toEqual([]);
    expect(tinmouth.holdWinner).toBe(true);
    const tinmouthResult = tallyToResult({
      tally: tinmouth,
      officeSlug: 'vt-tinmouth-town-justice-of-the-peace',
      electionDate: '2026-11-03',
      kind: 'general',
      party: null,
      magnitude: tinmouth.magnitude,
      electionKey: null,
      turnoutClass: 'midterm_general',
      certified: true,
      sourceUrl: VT_OPEN_RESULTS_2026_GENERAL_URL,
      checkedAt: '2026-12-27T00:00:00.000Z',
    });
    expect('skipped' in tinmouthResult).toBe(false);
    if (!('skipped' in tinmouthResult)) {
      expect(tinmouthResult.candidates?.every((c) => !c.winner)).toBe(true);
      expect(tinmouthResult.winner_votes).toBeNull();
    }
  });

  it('checks official certification flag strictly', () => {
    expect(isVtOpenResultsOfficial(encodeJson(SAMPLE_BUNDLE))).toBe(true);
    expect(
      isVtOpenResultsOfficial(
        encodeJson({
          ...SAMPLE_BUNDLE,
          electionDetails: { ...SAMPLE_BUNDLE.electionDetails, isOfficial: false },
        }),
      ),
    ).toBe(false);
  });

  it('lists statewide election dates and fetches and stores the bundled shards', async () => {
    const bucket = createMemoryBucket();
    const countyPath = 'elections/68d61e96-1d28-4210-8c1d-8e90512ae105-cty-20261117185828.json';
    const townPath = 'elections/68d61e96-1d28-4210-8c1d-8e90512ae105-t-20261117185828.json';
    const electionsList = [
      {
        electionGuid: VT_OPEN_RESULTS_2026_GENERAL_GUID,
        electionName: '2026 GENERAL ELECTION',
        electionDate: '2026-11-03T00:00:00',
        electionTypeCode: 'G',
        electionCategoryCode: 'S',
        isOfficial: true,
        isStateWideElection: true,
        isGeneralElection: true,
      },
      {
        electionGuid: '42183000-c509-40cc-961a-c92186f68b2e',
        electionName: '2026 JP ELECTION',
        electionDate: '2026-11-03T00:00:00',
        electionTypeCode: 'PGS',
        electionCategoryCode: 'L',
        isOfficial: false,
        isStateWideElection: false,
        isGeneralElection: false,
      },
    ];
    const indexJson = {
      electionDetails: SAMPLE_BUNDLE.electionDetails,
      federal: { isEnable: false, path: null },
      stateWide: { isEnable: false, path: null },
      senate: { isEnable: false, path: null },
      house: { isEnable: false, path: null },
      county: { isEnable: true, path: countyPath.replaceAll('/', '\\') },
      town: { isEnable: true, path: townPath.replaceAll('/', '\\') },
    };

    const fetcher = fakeFetcher(bucket, {
      [VT_OPEN_RESULTS_ELECTIONS_URL]: {
        body: encodeJson(electionsList),
        contentType: 'application/json',
      },
      [VT_OPEN_RESULTS_2026_GENERAL_URL]: {
        body: encodeJson(indexJson),
        contentType: 'application/json',
      },
      [`${VT_OPEN_RESULTS_ORIGIN}/${countyPath}`]: {
        body: encodeJson(SAMPLE_BUNDLE.county),
        contentType: 'application/json',
      },
      [`${VT_OPEN_RESULTS_ORIGIN}/${townPath}`]: {
        body: encodeJson(SAMPLE_BUNDLE.town),
        contentType: 'application/json',
      },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-26T12:00:00Z') });

    expect(parseVtOpenElectionsList(encodeJson(electionsList))).toHaveLength(2);
    expect(await vtOpenResults.listDates(ctx)).toEqual(['2026-11-03']);

    const stored = await vtOpenResults.fetchDate(ctx, '2026-11-03', null);
    expect(stored).not.toBeNull();
    expect(stored?.date).toBe('2026-11-03');
    expect(stored?.url).toBe(VT_OPEN_RESULTS_2026_GENERAL_URL);

    // Unchanged sha256 skips duplicate write.
    expect(await vtOpenResults.fetchDate(ctx, '2026-11-03', stored)).toBeNull();

    expect(stored).not.toBeNull();
    if (stored === null) return;
    const raw = await bucket.getBytes(stored.objectKey);
    expect(raw).not.toBeNull();
    if (raw === null) return;
    expect(await vtOpenResults.certifiedStored?.(stored, raw)).toBe(true);
    const parsed = await vtOpenResults.parse(raw, '2026-11-03');
    expect(parsed.some((t) => t.contestName === 'High Bailiff')).toBe(true);
    expect(parsed.some((t) => t.contestName === 'Justice of the Peace')).toBe(true);
  });

  it('seats only official marked winners on the saved 2026 Vermont general sample with zero false losers or dropped ties', async () => {
    const samplePath = join(
      import.meta.dirname,
      '__fixtures__',
      'vt-open-results',
      'vt-2026-general-sample.json',
    );
    const { bytes } = await readSavedSample(samplePath);
    expect(isVtOpenResultsOfficial(bytes)).toBe(true);
    const tallies = parseVtOpenResultsBundle(bytes);

    const countyTallies = tallies.filter((t) => t.jurisdictionText === 'Addison');
    expect(countyTallies.map((t) => t.contestName).sort()).toEqual([
      'Assistant Judge',
      'High Bailiff',
      'Probate Judge',
      'Sheriff',
      "State's Attorney",
    ]);
    let countyWinners = 0;
    for (const tally of countyTallies) {
      const res = tallyToResult({
        tally,
        officeSlug: `vt-addison-${tally.contestName.toLowerCase().replace(/[^a-z0-9]+/gu, '-')}`,
        electionDate: '2026-11-03',
        kind: 'general',
        party: null,
        magnitude: tally.magnitude,
        electionKey: null,
        turnoutClass: 'midterm_general',
        certified: true,
        sourceUrl: VT_OPEN_RESULTS_2026_GENERAL_URL,
        checkedAt: '2026-12-27T00:00:00.000Z',
      });
      expect('skipped' in res).toBe(false);
      if (!('skipped' in res)) {
        countyWinners += res.candidates?.filter((c) => c.winner).length ?? 0;
      }
    }
    expect(countyWinners).toBe(6);

    const expectedJpCounts: Readonly<Record<string, number>> = {
      'Barton town': 9,
      'Cornwall town': 5,
      'Hardwick town': 7,
      'Orwell town': 4,
      'Shoreham town': 3,
      'Sunderland town': 3,
      'Wallingford town': 10,
    };
    const jpTallies = tallies.filter((t) => t.contestName === 'Justice of the Peace');
    expect(jpTallies).toHaveLength(7);
    for (const tally of jpTallies) {
      const town = tally.jurisdictionText ?? '';
      const markedNames = new Set(tally.candidates.filter((c) => c.isWinner).map((c) => c.name));
      const res = tallyToResult({
        tally,
        officeSlug: `vt-jp-${town.toLowerCase().replace(/[^a-z0-9]+/gu, '-')}`,
        electionDate: '2026-11-03',
        kind: 'general',
        party: null,
        magnitude: tally.magnitude,
        electionKey: null,
        turnoutClass: 'midterm_general',
        certified: true,
        sourceUrl: VT_OPEN_RESULTS_2026_GENERAL_URL,
        checkedAt: '2026-12-27T00:00:00.000Z',
      });
      expect('skipped' in res, town).toBe(false);
      if (!('skipped' in res)) {
        const winners = res.candidates?.filter((c) => c.winner) ?? [];
        expect(winners, town).toHaveLength(expectedJpCounts[town] ?? -1);
        expect(
          winners.every((w) => markedNames.has(w.name)),
          town,
        ).toBe(true);
      }
    }
  });
});
