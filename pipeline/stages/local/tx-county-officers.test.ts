import { describe, expect, it } from 'vitest';
import type { BResult } from '@citizenrun/shared';
import {
  TX_CTAT_DIRECTORY_URL,
  TX_CTAT_TREASURERS,
} from '../../sources/state-local-rosters/tx-ctat-treasurers.ts';
import {
  TX_SAT_PAGE_URLS,
  TX_SAT_SHERIFFS,
} from '../../sources/state-local-rosters/tx-sat-sheriffs.ts';
import {
  TX_SOS_COUNTY_OFFICERS,
  TX_SOS_DIRECTORY_URL,
} from '../../sources/state-local-rosters/tx-sos-county-officers.ts';
import {
  parseTxQualifiedCandidates,
  type TxQualifiedCandidate,
} from '../../sources/state-results/tx-sos-unopposed.ts';
import { mergeRosterHolders, type RosterHolding } from '../s09-local.ts';
import {
  TX_COUNTY_STATUTORY_SOURCES,
  TX_COUNTY_TERM_START_RULE,
  TX_ELLIS_COUNTY_TREASURER_OFFICE_KEY,
  ballotNameKeys,
  buildTxSheriffBallotIndex,
  resolveStatutoryTermDates,
  resolveTexasCountySheriffHoldings,
  resolveTexasCountyTreasurerHoldings,
  txCountyOfficerTermBounds,
} from './tx-county-officers.ts';

function makeHolding(
  overrides: Partial<RosterHolding> & {
    officeKey: string;
    name: string;
    first: string;
    last: string;
  },
): RosterHolding {
  const isDirectory = overrides.kind === undefined || overrides.kind === 'directory';
  return {
    kind: 'directory',
    ...(isDirectory ? { directory: TX_SOS_COUNTY_OFFICERS.key } : {}),
    middle: null,
    suffix: null,
    seatLabel: null,
    since: null,
    termEnd: null,
    sinceProof: null,
    termEndProof: null,
    website: null,
    proof: {
      source_url: TX_SOS_DIRECTORY_URL,
      quote: `${overrides.officeKey} | ${overrides.name}`,
      confidence: 'medium',
      checked_at: '2027-01-05T12:00:00.000Z',
    },
    ...overrides,
  };
}

function makeCountyPageHolding(
  officeKey: string,
  first: string,
  last: string,
  countySlug: string,
  opts?: { readonly since?: string; readonly termEnd?: string },
): RosterHolding {
  const name = `${first} ${last}`;
  const url = `https://www.co.${countySlug}.tx.us/page/sheriff`;
  return makeHolding({
    kind: 'body_page',
    officeKey,
    name,
    first,
    last,
    since: opts?.since ?? null,
    sinceProof:
      opts?.since !== undefined
        ? {
            source_url: url,
            quote: `Sheriff ${name}, took office ${opts.since}`,
            confidence: 'medium',
            checked_at: '2027-01-05T12:00:00.000Z',
          }
        : null,
    termEnd: opts?.termEnd ?? null,
    termEndProof:
      opts?.termEnd !== undefined
        ? {
            source_url: url,
            quote: `Sheriff ${name}, term ends ${opts.termEnd}`,
            confidence: 'medium',
            checked_at: '2027-01-05T12:00:00.000Z',
          }
        : null,
    proof: {
      source_url: url,
      quote: `Sheriff ${name}`,
      confidence: 'medium',
      checked_at: '2027-01-05T12:00:00.000Z',
    },
  });
}

// 40 single-nominee ballot-proved counties, 7 contested ballot-proved counties, 2 county-ballot
// counties, 1 incumbent-vs-winner contested county, 2 autumn-2026 verified appointee counties,
// and 5 disputed counties with no second proof.
const UNOPPOSED_PROVED_COUNTIES = [
  'atascosa',
  'bell',
  'coke',
  'delta',
  'dickens',
  'fannin',
  'frio',
  'garza',
  'gillespie',
  'grayson',
  'guadalupe',
  'hill',
  'hockley',
  'houston',
  'jackson',
  'jasper',
  'lampasas',
  'lavaca',
  'lee',
  'llano',
  'menard',
  'milam',
  'newton',
  'nolan',
  'oldham',
  'panola',
  'parmer',
  'rains',
  'robertson',
  'san-jacinto',
  'shelby',
  'sterling',
  'sutton',
  'swisher',
  'titus',
  'van-zandt',
  'waller',
  'ward',
  'wheeler',
  'wise',
] as const;

const CONTESTED_PROVED_COUNTIES = [
  'baylor',
  'el-paso',
  'la-salle',
  'matagorda',
  'refugio',
  'yoakum',
  'zapata',
] as const;

const EXTRA_BALLOT_PROVED_COUNTIES = ['concho', 'jeff-davis'] as const;
const BOTH_ON_BALLOT_COUNTY = 'jim-wells' as const;
const AUTUMN_APPOINTEE_COUNTIES = ['fisher', 'upton'] as const;
const DISPUTED_COUNTIES = ['cochran', 'gray', 'haskell', 'knox', 'lipscomb'] as const;

describe('Texas county sheriff last-election ballot judge', () => {
  it('seats all 52 proved Texas sheriff winners on 5 January 2027 while holding Cochran, Gray, Haskell, Knox, and Lipscomb disputed', () => {
    const today = '2027-01-05';
    const ballotCandidates: TxQualifiedCandidate[] = [];
    const holdings: RosterHolding[] = [];
    const seats = new Map<string, number>();

    const addCounty = (
      slug: string,
      idx: number,
      mode:
        | 'unopposed'
        | 'contested'
        | 'extra_ballot'
        | 'both_on_ballot'
        | 'autumn_appointee'
        | 'disputed_state_on_ballot'
        | 'disputed_state_not_on_ballot',
    ): void => {
      const countyTitle = `${slug
        .split('-')
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
        .join(' ')} County`;
      const officeKey = `tx-${slug}-county-sheriff`;
      seats.set(officeKey, 1);

      const staleFirst = `Former${String(idx)}`;
      const staleLast = 'Incumbent';
      const winnerFirst = `Winner${String(idx)}`;
      const winnerLast = 'Nominee';

      holdings.push(
        makeHolding({
          officeKey,
          directory: TX_SOS_COUNTY_OFFICERS.key,
          name: `${staleFirst} ${staleLast}`,
          first: staleFirst,
          last: staleLast,
        }),
      );

      if (mode === 'autumn_appointee') {
        holdings.push(
          makeCountyPageHolding(officeKey, winnerFirst, winnerLast, slug, {
            since: slug === 'upton' ? '2026-09-08' : '2026-10-15',
          }),
        );
        if (slug === 'fisher') {
          ballotCandidates.push({
            county: countyTitle,
            office: 'SHERIFF',
            name: `${staleFirst} ${staleLast}`,
            party: 'Republican',
            writeIn: false,
            active: true,
          });
        } else {
          ballotCandidates.push({
            county: countyTitle,
            office: 'SHERIFF',
            name: `Other${String(idx)} Candidate`,
            party: 'Republican',
            writeIn: false,
            active: true,
          });
        }
        return;
      }

      holdings.push(makeCountyPageHolding(officeKey, winnerFirst, winnerLast, slug));

      if (mode === 'unopposed' || mode === 'extra_ballot') {
        ballotCandidates.push({
          county: countyTitle,
          office: 'SHERIFF',
          name: `${winnerFirst} ${winnerLast}`,
          party: 'Republican',
          writeIn: false,
          active: true,
        });
      } else if (mode === 'contested') {
        ballotCandidates.push(
          {
            county: countyTitle,
            office: 'SHERIFF',
            name: `${winnerFirst} ${winnerLast}`,
            party: 'Republican',
            writeIn: false,
            active: true,
          },
          {
            county: countyTitle,
            office: 'SHERIFF',
            name: `Runnerup${String(idx)} Challenger`,
            party: 'Democratic',
            writeIn: false,
            active: true,
          },
        );
      } else if (mode === 'both_on_ballot') {
        ballotCandidates.push(
          {
            county: countyTitle,
            office: 'SHERIFF',
            name: `${staleFirst} ${staleLast}`,
            party: 'Democratic',
            writeIn: false,
            active: true,
          },
          {
            county: countyTitle,
            office: 'SHERIFF',
            name: `${winnerFirst} ${winnerLast}`,
            party: 'Republican',
            writeIn: false,
            active: true,
          },
        );
      } else if (mode === 'disputed_state_on_ballot') {
        ballotCandidates.push({
          county: countyTitle,
          office: 'SHERIFF',
          name: `${staleFirst} ${staleLast}`,
          party: 'Republican',
          writeIn: false,
          active: true,
        });
      } else {
        ballotCandidates.push({
          county: countyTitle,
          office: 'SHERIFF',
          name: `Third${String(idx)} Ballotname`,
          party: 'Republican',
          writeIn: false,
          active: true,
        });
      }
    };

    let idx = 1;
    for (const slug of UNOPPOSED_PROVED_COUNTIES) addCounty(slug, idx++, 'unopposed');
    for (const slug of CONTESTED_PROVED_COUNTIES) addCounty(slug, idx++, 'contested');
    for (const slug of EXTRA_BALLOT_PROVED_COUNTIES) addCounty(slug, idx++, 'extra_ballot');
    addCounty(BOTH_ON_BALLOT_COUNTY, idx++, 'both_on_ballot');
    for (const slug of AUTUMN_APPOINTEE_COUNTIES) addCounty(slug, idx++, 'autumn_appointee');
    addCounty('cochran', idx++, 'disputed_state_on_ballot');
    addCounty('gray', idx++, 'disputed_state_on_ballot');
    addCounty('haskell', idx++, 'disputed_state_not_on_ballot');
    addCounty('knox', idx++, 'disputed_state_not_on_ballot');
    addCounty('lipscomb', idx++, 'disputed_state_not_on_ballot');

    const ballotsByOffice = buildTxSheriffBallotIndex({
      today,
      candidates: [{ electionDate: '2024-11-05', rows: ballotCandidates }],
    });

    const resolved = resolveTexasCountySheriffHoldings(holdings, {
      today,
      ballotsByOffice,
    });

    expect(resolved.resolved).toBe(52);
    expect(resolved.disputed).toEqual([
      'tx-cochran-county-sheriff',
      'tx-gray-county-sheriff',
      'tx-haskell-county-sheriff',
      'tx-knox-county-sheriff',
      'tx-lipscomb-county-sheriff',
    ]);

    const merged = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: resolved.holdings,
      seats,
      derived: [],
      vacancies: [],
    });

    const seatedByOffice = new Map(
      merged.officeholders.map((oh) => [
        oh.office_key,
        merged.people.find((p) => p.source_key === oh.person_key)?.name ?? null,
      ]),
    );
    expect(seatedByOffice.size).toBe(52);

    for (const slug of [
      ...UNOPPOSED_PROVED_COUNTIES,
      ...CONTESTED_PROVED_COUNTIES,
      ...EXTRA_BALLOT_PROVED_COUNTIES,
      BOTH_ON_BALLOT_COUNTY,
      ...AUTUMN_APPOINTEE_COUNTIES,
    ]) {
      const seatedName = seatedByOffice.get(`tx-${slug}-county-sheriff`);
      expect(seatedName, slug).toMatch(/^Winner\d+ Nominee$/u);
    }

    for (const slug of DISPUTED_COUNTIES) {
      const officeKey = `tx-${slug}-county-sheriff`;
      expect(seatedByOffice.has(officeKey), slug).toBe(false);
      const disputedListed = merged.listed.filter(
        (l) => l.office_key === officeKey && l.reason === 'over_seats',
      );
      expect(disputedListed, slug).toHaveLength(2);
    }
  });

  it('keeps agreeing post-election appointees (Burleson, Sabine) while holding conflicting undated appointees disputed', () => {
    const today = '2027-01-05';
    const ballotsByOffice = buildTxSheriffBallotIndex({
      today,
      candidates: [
        {
          electionDate: '2024-11-05',
          rows: [
            {
              county: 'Burleson County',
              office: 'SHERIFF',
              name: 'Jordan Retired',
              party: 'Republican',
              writeIn: false,
              active: true,
            },
            {
              county: 'Sabine County',
              office: 'SHERIFF',
              name: 'Casey Former',
              party: 'Republican',
              writeIn: false,
              active: true,
            },
            {
              county: 'Cochran County',
              office: 'SHERIFF',
              name: 'Alex Ballot',
              party: 'Republican',
              writeIn: false,
              active: true,
            },
          ],
        },
      ],
    });

    const holdings: RosterHolding[] = [
      // Burleson: post-election appointee not on 2024 ballot, but SOS and county page AGREE.
      makeHolding({
        officeKey: 'tx-burleson-county-sheriff',
        directory: TX_SOS_COUNTY_OFFICERS.key,
        name: 'Morgan Appointee',
        first: 'Morgan',
        last: 'Appointee',
      }),
      makeCountyPageHolding('tx-burleson-county-sheriff', 'Morgan', 'Appointee', 'burleson'),
      // Sabine: post-election appointee not on 2024 ballot, SOS and county page AGREE.
      makeHolding({
        officeKey: 'tx-sabine-county-sheriff',
        directory: TX_SOS_COUNTY_OFFICERS.key,
        name: 'Riley Appointee',
        first: 'Riley',
        last: 'Appointee',
      }),
      makeCountyPageHolding('tx-sabine-county-sheriff', 'Riley', 'Appointee', 'sabine'),
      // Cochran: SOS names ballot candidate, county page names an undated non-ballot person -> DISPUTED.
      makeHolding({
        officeKey: 'tx-cochran-county-sheriff',
        directory: TX_SOS_COUNTY_OFFICERS.key,
        name: 'Alex Ballot',
        first: 'Alex',
        last: 'Ballot',
      }),
      makeCountyPageHolding('tx-cochran-county-sheriff', 'Taylor', 'Unproven', 'cochran'),
    ];

    const resolved = resolveTexasCountySheriffHoldings(holdings, { today, ballotsByOffice });
    expect(resolved.doubtful).toEqual(['tx-burleson-county-sheriff', 'tx-sabine-county-sheriff']);
    expect(resolved.disputed).toEqual(['tx-cochran-county-sheriff']);

    const merged = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: resolved.holdings,
      seats: new Map([
        ['tx-burleson-county-sheriff', 1],
        ['tx-sabine-county-sheriff', 1],
        ['tx-cochran-county-sheriff', 1],
      ]),
      derived: [],
      vacancies: [],
    });

    const byOffice = new Map(
      merged.officeholders.map((oh) => [
        oh.office_key,
        {
          name: merged.people.find((p) => p.source_key === oh.person_key)?.name,
          confidence: oh.field_meta['person']?.confidence,
        },
      ]),
    );
    expect(byOffice.get('tx-burleson-county-sheriff')).toEqual({
      name: 'Morgan Appointee',
      confidence: 'high',
    });
    expect(byOffice.get('tx-sabine-county-sheriff')).toEqual({
      name: 'Riley Appointee',
      confidence: 'high',
    });
    expect(byOffice.has('tx-cochran-county-sheriff')).toBe(false);
  });

  it('resolves tx-sat-sheriffs vs tx-sos-sheriffs-treasurers clashes using the last-election ballot and handles nicknames', () => {
    const bootstrapHtml = `
      <h3><span>LLANO COUNTY - SHERIFF</span></h3>
      <div class="row mb-3"><strong>Robert "Bob" Vance</strong> PARTY: REP STATUS: Active</div>
      <h3><span>DE WITT COUNTY - SHERIFF</span></h3>
      <div class="row mb-3"><strong>Jamie Mercer</strong> PARTY: REP STATUS: Active</div>
      <h3><span>KIMBLE COUNTY - SHERIFF</span></h3>
      <div class="row mb-3"><strong>Jordan Oldballot</strong> PARTY: REP STATUS: Active</div>
    `;
    const parsedCandidates = parseTxQualifiedCandidates(new TextEncoder().encode(bootstrapHtml));
    const ballotsByOffice = buildTxSheriffBallotIndex({
      today: '2027-01-05',
      candidates: [{ electionDate: '2024-11-05', rows: parsedCandidates }],
    });
    expect(ballotNameKeys('Robert "Bob" Vance')).toContain('bob vance');
    expect(ballotNameKeys('Robert "Bob" Vance')).toContain('robert vance');

    const holdings: RosterHolding[] = [
      // Llano: SAT + county page print nickname "Bob Vance" (on ballot); SOS prints stale name -> SAT + county win.
      makeHolding({
        officeKey: 'tx-llano-county-sheriff',
        directory: TX_SOS_COUNTY_OFFICERS.key,
        name: 'Casey Outdated',
        first: 'Casey',
        last: 'Outdated',
      }),
      makeHolding({
        officeKey: 'tx-llano-county-sheriff',
        directory: TX_SAT_SHERIFFS.key,
        name: 'Bob Vance',
        first: 'Bob',
        last: 'Vance',
        proof: {
          source_url: TX_SAT_PAGE_URLS[3],
          quote: 'Llano County | Sheriff Bob Vance',
          confidence: 'medium',
          checked_at: '2027-01-05T12:00:00.000Z',
        },
      }),
      makeCountyPageHolding('tx-llano-county-sheriff', 'Bob', 'Vance', 'llano'),
      // DeWitt: no county page; SAT has 2024 ballot nominee, SOS has stale non-ballot name -> SAT wins.
      makeHolding({
        officeKey: 'tx-dewitt-county-sheriff',
        directory: TX_SOS_COUNTY_OFFICERS.key,
        name: 'Devon Predecessor',
        first: 'Devon',
        last: 'Predecessor',
      }),
      makeHolding({
        officeKey: 'tx-dewitt-county-sheriff',
        directory: TX_SAT_SHERIFFS.key,
        name: 'Jamie Mercer',
        first: 'Jamie',
        last: 'Mercer',
        proof: {
          source_url: TX_SAT_PAGE_URLS[1],
          quote: 'DeWitt County | Sheriff Jamie Mercer',
          confidence: 'medium',
          checked_at: '2027-01-05T12:00:00.000Z',
        },
      }),
      // Kimble: SOS and SAT both print fresh non-ballot names with no county page -> stays disputed.
      makeHolding({
        officeKey: 'tx-kimble-county-sheriff',
        directory: TX_SOS_COUNTY_OFFICERS.key,
        name: 'Skylar One',
        first: 'Skylar',
        last: 'One',
      }),
      makeHolding({
        officeKey: 'tx-kimble-county-sheriff',
        directory: TX_SAT_SHERIFFS.key,
        name: 'Avery Two',
        first: 'Avery',
        last: 'Two',
        proof: {
          source_url: TX_SAT_PAGE_URLS[2],
          quote: 'Kimble County | Sheriff Avery Two',
          confidence: 'medium',
          checked_at: '2027-01-05T12:00:00.000Z',
        },
      }),
    ];

    const resolved = resolveTexasCountySheriffHoldings(holdings, {
      today: '2027-01-05',
      ballotsByOffice,
    });
    expect(resolved.resolved).toBe(2);
    expect(resolved.disputed).toEqual(['tx-kimble-county-sheriff']);

    const merged = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: resolved.holdings,
      seats: new Map([
        ['tx-llano-county-sheriff', 1],
        ['tx-dewitt-county-sheriff', 1],
        ['tx-kimble-county-sheriff', 1],
      ]),
      derived: [],
      vacancies: [],
    });
    const byOffice = new Map(
      merged.officeholders.map((oh) => [
        oh.office_key,
        {
          name: merged.people.find((p) => p.source_key === oh.person_key)?.name,
          confidence: oh.field_meta['person']?.confidence,
        },
      ]),
    );
    expect(byOffice.get('tx-llano-county-sheriff')).toEqual({
      name: 'Bob Vance',
      confidence: 'high',
    });
    expect(byOffice.get('tx-dewitt-county-sheriff')).toEqual({
      name: 'Jamie Mercer',
      confidence: 'medium',
    });
    expect(byOffice.has('tx-kimble-county-sheriff')).toBe(false);
  });

  it('uses certified stage 7 results winners when present alongside candidate lists', () => {
    const results: Pick<
      BResult,
      'office_key' | 'election_date' | 'kind' | 'certified' | 'candidates'
    >[] = [
      {
        office_key: 'tx-baylor-county-sheriff',
        election_date: '2024-11-05',
        kind: 'general',
        certified: true,
        candidates: [
          { name: 'Morgan Winner', party: 'republican', votes: 1400, winner: true },
          { name: 'Casey Runnerup', party: 'democratic', votes: 900, winner: false },
        ],
      },
    ];
    const ballotsByOffice = buildTxSheriffBallotIndex({ today: '2027-01-05', results });
    const resolved = resolveTexasCountySheriffHoldings(
      [
        makeHolding({
          officeKey: 'tx-baylor-county-sheriff',
          directory: TX_SOS_COUNTY_OFFICERS.key,
          name: 'Casey Runnerup',
          first: 'Casey',
          last: 'Runnerup',
        }),
        makeHolding({
          officeKey: 'tx-baylor-county-sheriff',
          directory: TX_SAT_SHERIFFS.key,
          name: 'Morgan Winner',
          first: 'Morgan',
          last: 'Winner',
          proof: {
            source_url: TX_SAT_PAGE_URLS[0],
            quote: 'Baylor County | Sheriff Morgan Winner',
            confidence: 'medium',
            checked_at: '2027-01-05T12:00:00.000Z',
          },
        }),
      ],
      { today: '2027-01-05', ballotsByOffice },
    );
    expect(resolved.resolved).toBe(1);
    expect(resolved.holdings.map((h) => h.name)).toEqual(['Morgan Winner']);
  });
});

describe('Texas county treasurer Ellis County exception', () => {
  it('prevents CTAT staff entry from overriding SOS or seating alone in Ellis County', () => {
    const ellisCtatStaff = makeHolding({
      officeKey: TX_ELLIS_COUNTY_TREASURER_OFFICE_KEY,
      directory: TX_CTAT_TREASURERS.key,
      name: 'Taylor Staffmember',
      first: 'Taylor',
      last: 'Staffmember',
      proof: {
        source_url: TX_CTAT_DIRECTORY_URL,
        quote: 'Ellis County | County Treasurer | Taylor Staffmember',
        confidence: 'medium',
        checked_at: '2027-01-05T12:00:00.000Z',
      },
    });
    const ellisSosElected = makeHolding({
      officeKey: TX_ELLIS_COUNTY_TREASURER_OFFICE_KEY,
      directory: TX_SOS_COUNTY_OFFICERS.key,
      name: 'Jordan Elected',
      first: 'Jordan',
      last: 'Elected',
    });

    // 1. Clash with no county page: SOS beats CTAT in Ellis County (reversing default CTAT preference).
    const clash = resolveTexasCountyTreasurerHoldings([ellisCtatStaff, ellisSosElected], {
      today: '2027-01-05',
    });
    expect(clash.resolved).toBe(1);
    expect(clash.ellisExcluded).toBe(1);
    expect(clash.holdings.map((h) => h.name)).toEqual(['Jordan Elected']);

    // 2. CTAT alone in Ellis County without SOS or county corroboration: dropped so staff never seats.
    const ctatAlone = resolveTexasCountyTreasurerHoldings([ellisCtatStaff], {
      today: '2027-01-05',
    });
    expect(ctatAlone.ellisExcluded).toBe(1);
    expect(ctatAlone.holdings).toEqual([]);

    // 3. Independent county page corroborating CTAT in Ellis County (e.g. after CTAT corrects its roster) wins.
    const ellisCountyPage = makeHolding({
      kind: 'body_page',
      officeKey: TX_ELLIS_COUNTY_TREASURER_OFFICE_KEY,
      name: 'Taylor Staffmember',
      first: 'Taylor',
      last: 'Staffmember',
      proof: {
        source_url: 'https://www.elliscountytx.gov/m/directory',
        quote: 'County Treasurer: Taylor Staffmember',
        confidence: 'medium',
        checked_at: '2027-01-05T12:00:00.000Z',
      },
    });
    const corroborated = resolveTexasCountyTreasurerHoldings(
      [ellisCtatStaff, ellisSosElected, ellisCountyPage],
      { today: '2027-01-05' },
    );
    expect(corroborated.ellisExcluded).toBe(0);
    expect(corroborated.holdings.map((h) => h.name)).toEqual([
      'Taylor Staffmember',
      'Taylor Staffmember',
    ]);
  });

  it('keeps default CTAT preference for other Texas counties while letting ballot proof break ties', () => {
    const andersonCtat = makeHolding({
      officeKey: 'tx-anderson-county-treasurer',
      directory: TX_CTAT_TREASURERS.key,
      name: 'Alex Current',
      first: 'Alex',
      last: 'Current',
      proof: {
        source_url: TX_CTAT_DIRECTORY_URL,
        quote: 'Anderson County | County Treasurer | Alex Current',
        confidence: 'medium',
        checked_at: '2027-01-05T12:00:00.000Z',
      },
    });
    const andersonSos = makeHolding({
      officeKey: 'tx-anderson-county-treasurer',
      directory: TX_SOS_COUNTY_OFFICERS.key,
      name: 'Casey Stale',
      first: 'Casey',
      last: 'Stale',
    });

    const resolved = resolveTexasCountyTreasurerHoldings([andersonCtat, andersonSos], {
      today: '2027-01-05',
    });
    expect(resolved.resolved).toBe(1);
    expect(resolved.ellisExcluded).toBe(0);
    expect(resolved.holdings.map((h) => h.name)).toEqual(['Alex Current']);
  });
});

describe('Statutory start and end dates over typed days', () => {
  it('computes Texas sheriff and treasurer statutory bounds across multiple 4-year cycles', () => {
    // Sheriff: presidential cycle (2020, 2024, 2028) under Tex. Const. art. V, § 23.
    expect(txCountyOfficerTermBounds('sheriff', '2024-12-31')).toEqual({
      role: 'sheriff',
      electionYear: 2020,
      electionDate: '2020-11-03',
      nextElectionYear: 2024,
      nextElectionDate: '2024-11-05',
      termStart: '2021-01-01',
      termEnd: '2025-01-01',
      priorTermEnd: '2021-01-01',
    });
    expect(txCountyOfficerTermBounds('sheriff', '2025-01-01')).toEqual({
      role: 'sheriff',
      electionYear: 2024,
      electionDate: '2024-11-05',
      nextElectionYear: 2028,
      nextElectionDate: '2028-11-07',
      termStart: '2025-01-01',
      termEnd: '2029-01-01',
      priorTermEnd: '2025-01-01',
    });
    expect(txCountyOfficerTermBounds('sheriff', '2027-01-05')).toMatchObject({
      electionYear: 2024,
      termStart: '2025-01-01',
      termEnd: '2029-01-01',
    });
    expect(txCountyOfficerTermBounds('sheriff', '2029-01-01')).toMatchObject({
      electionYear: 2028,
      electionDate: '2028-11-07',
      termStart: '2029-01-01',
      termEnd: '2033-01-01',
    });

    // County Treasurer: gubernatorial cycle (2022, 2026, 2030) under Tex. Const. art. XVI, § 44(a).
    expect(txCountyOfficerTermBounds('county-treasurer', '2026-12-31')).toEqual({
      role: 'county-treasurer',
      electionYear: 2022,
      electionDate: '2022-11-08',
      nextElectionYear: 2026,
      nextElectionDate: '2026-11-03',
      termStart: '2023-01-01',
      termEnd: '2027-01-01',
      priorTermEnd: '2023-01-01',
    });
    expect(txCountyOfficerTermBounds('county-treasurer', '2027-01-01')).toEqual({
      role: 'county-treasurer',
      electionYear: 2026,
      electionDate: '2026-11-03',
      nextElectionYear: 2030,
      nextElectionDate: '2030-11-05',
      termStart: '2027-01-01',
      termEnd: '2031-01-01',
      priorTermEnd: '2027-01-01',
    });
    expect(txCountyOfficerTermBounds('county-treasurer', '2031-01-01')).toMatchObject({
      electionYear: 2030,
      termStart: '2031-01-01',
      termEnd: '2035-01-01',
    });
  });

  it('lets statutory law beat typed start and end days while preserving mid-term appointments', () => {
    // Mistyped regular start/end dates are overridden by the statutory rule.
    const mistyped = resolveStatutoryTermDates({
      rule: TX_COUNTY_TERM_START_RULE,
      electionYear: 2024,
      termYears: 4,
      typedStart: '2025-01-02',
      typedEnd: '2028-12-31',
    });
    expect(mistyped).toEqual({
      termStart: '2025-01-01',
      termEnd: '2029-01-01',
      statutoryStart: '2025-01-01',
      statutoryEnd: '2029-01-01',
      typedStartDiffers: true,
      typedEndDiffers: true,
      isMidTermAppointment: false,
    });

    // Mid-term appointment start date stays intact while statutory end still governs.
    const appointed = resolveStatutoryTermDates({
      rule: TX_COUNTY_TERM_START_RULE,
      electionYear: 2024,
      termYears: 4,
      typedStart: '2026-09-08',
      typedEnd: '2028-12-31',
    });
    expect(appointed).toEqual({
      termStart: '2026-09-08',
      termEnd: '2029-01-01',
      statutoryStart: '2025-01-01',
      statutoryEnd: '2029-01-01',
      typedStartDiffers: false,
      typedEndDiffers: true,
      isMidTermAppointment: true,
    });

    // End-to-end normalization inside sheriff and treasurer resolution.
    const sheriffWithTypedEnd = makeCountyPageHolding(
      'tx-upton-county-sheriff',
      'Jordan',
      'Appointee',
      'upton',
      { since: '2026-09-08', termEnd: '2028-12-31' },
    );
    const sheriffOut = resolveTexasCountySheriffHoldings([sheriffWithTypedEnd], {
      today: '2027-01-05',
    });
    expect(sheriffOut.statutoryDateAdjustments).toBe(1);
    expect(sheriffOut.holdings[0]?.since).toBe('2026-09-08');
    expect(sheriffOut.holdings[0]?.termEnd).toBe('2029-01-01');
    expect(sheriffOut.holdings[0]?.termEndProof).toMatchObject({
      source_url: TX_COUNTY_STATUTORY_SOURCES.sheriff.sourceUrl,
      rule_citation: TX_COUNTY_STATUTORY_SOURCES.sheriff.citation,
      conflict: [expect.objectContaining({ value: '2028-12-31' })],
    });

    const treasurerWithTypedDates = makeHolding({
      officeKey: 'tx-denton-county-treasurer',
      directory: TX_CTAT_TREASURERS.key,
      name: 'Morgan Brooks',
      first: 'Morgan',
      last: 'Brooks',
      since: '2027-01-02',
      sinceProof: {
        source_url: TX_CTAT_DIRECTORY_URL,
        quote: 'term began 2027-01-02',
        confidence: 'medium',
        checked_at: '2027-01-05T12:00:00.000Z',
      },
      termEnd: '2030-12-31',
      termEndProof: {
        source_url: TX_CTAT_DIRECTORY_URL,
        quote: 'term ends 2030-12-31',
        confidence: 'medium',
        checked_at: '2027-01-05T12:00:00.000Z',
      },
    });
    const treasurerOut = resolveTexasCountyTreasurerHoldings([treasurerWithTypedDates], {
      today: '2027-01-05',
    });
    expect(treasurerOut.statutoryDateAdjustments).toBe(1);
    expect(treasurerOut.holdings[0]?.since).toBe('2027-01-01');
    expect(treasurerOut.holdings[0]?.termEnd).toBe('2031-01-01');
    expect(treasurerOut.holdings[0]?.termEndProof?.rule_citation).toBe(
      TX_COUNTY_STATUTORY_SOURCES['county-treasurer'].citation,
    );
  });

  it('keeps an outgoing Texas treasurer in the 2022 cycle instead of advancing them to 2027-2031 across Dec 28, Dec 31, Jan 2, Jan 4, and Jan 6', () => {
    const results: Pick<
      BResult,
      'office_key' | 'election_date' | 'kind' | 'certified' | 'candidates'
    >[] = [
      {
        office_key: 'tx-hays-county-treasurer',
        election_date: '2026-11-03',
        kind: 'general',
        certified: true,
        candidates: [
          { name: 'Taylor Incoming', party: 'democratic', votes: 42000, winner: true },
          { name: 'Sam Outgoing', party: 'republican', votes: 38000, winner: false },
        ],
      },
    ];

    const outgoing = makeCountyPageHolding('tx-hays-county-treasurer', 'Sam', 'Outgoing', 'hays', {
      since: '2023-01-01',
      termEnd: '2026-12-31',
    });

    for (const day of ['2026-12-28', '2026-12-31', '2027-01-02', '2027-01-04', '2027-01-06']) {
      const ballotsByOffice = buildTxSheriffBallotIndex({
        today: day,
        results,
        role: 'county-treasurer',
      });
      const resolved = resolveTexasCountyTreasurerHoldings([outgoing], {
        today: day,
        ballotsByOffice,
      });
      expect(resolved.holdings[0]?.since, `since on ${day}`).toBe('2023-01-01');
      expect(resolved.holdings[0]?.termEnd, `termEnd on ${day}`).toBe('2027-01-01');
    }

    // A re-elected winner keeps 2023-2027 before Jan 1 and advances to 2027-2031 on/after Jan 1.
    const reelected = makeCountyPageHolding(
      'tx-hays-county-treasurer',
      'Taylor',
      'Incoming',
      'hays',
      { since: '2023-01-01', termEnd: '2026-12-31' },
    );
    const beforeTurn = resolveTexasCountyTreasurerHoldings([reelected], {
      today: '2026-12-31',
      ballotsByOffice: buildTxSheriffBallotIndex({
        today: '2026-12-31',
        results,
        role: 'county-treasurer',
      }),
    });
    expect(beforeTurn.holdings[0]?.since).toBe('2023-01-01');
    expect(beforeTurn.holdings[0]?.termEnd).toBe('2027-01-01');

    const afterTurn = resolveTexasCountyTreasurerHoldings([reelected], {
      today: '2027-01-02',
      ballotsByOffice: buildTxSheriffBallotIndex({
        today: '2027-01-02',
        results,
        role: 'county-treasurer',
      }),
    });
    expect(afterTurn.holdings[0]?.since).toBe('2027-01-01');
    expect(afterTurn.holdings[0]?.termEnd).toBe('2031-01-01');

    // Partial year-only typed start ('2023') still resolves cleanly to the 2022 cycle (2023-2027).
    const partialYearOutgoing = makeCountyPageHolding(
      'tx-hays-county-treasurer',
      'Sam',
      'Outgoing',
      'hays',
      { since: '2023', termEnd: '2026-12-31' },
    );
    const partialOut = resolveTexasCountyTreasurerHoldings([partialYearOutgoing], {
      today: '2027-01-02',
      ballotsByOffice: buildTxSheriffBallotIndex({
        today: '2027-01-02',
        results,
        role: 'county-treasurer',
      }),
    });
    expect(partialOut.holdings[0]?.termEnd).toBe('2027-01-01');
  });

  it('lets two Texas state lists read after an older county page beat the 2024 winner, and holds when only one state source is newer', () => {
    const results: Pick<
      BResult,
      'office_key' | 'election_date' | 'kind' | 'certified' | 'candidates'
    >[] = [
      {
        office_key: 'tx-coke-county-sheriff',
        election_date: '2024-11-05',
        kind: 'general',
        certified: true,
        candidates: [{ name: 'Morgan Former', party: 'republican', votes: 1200, winner: true }],
      },
    ];
    const ballotsByOffice = buildTxSheriffBallotIndex({ today: '2027-01-05', results });

    const oldCountyPage = makeHolding({
      kind: 'body_page',
      officeKey: 'tx-coke-county-sheriff',
      name: 'Morgan Former',
      first: 'Morgan',
      last: 'Former',
      proof: {
        source_url: 'https://www.co.coke.tx.us/page/coke.Sheriff',
        quote: 'Sheriff Morgan Former',
        confidence: 'medium',
        checked_at: '2026-06-01T12:00:00.000Z',
      },
    });
    const newerSos = makeHolding({
      officeKey: 'tx-coke-county-sheriff',
      directory: TX_SOS_COUNTY_OFFICERS.key,
      name: 'Taylor Appointee',
      first: 'Taylor',
      last: 'Appointee',
      proof: {
        source_url: 'https://www.sos.state.tx.us/elections/voter/county.shtml',
        quote: 'Coke County | Sheriff | Taylor Appointee',
        confidence: 'medium',
        checked_at: '2027-01-05T12:00:00.000Z',
      },
    });
    const newerSat = makeHolding({
      officeKey: 'tx-coke-county-sheriff',
      directory: TX_SAT_SHERIFFS.key,
      name: 'Taylor Appointee',
      first: 'Taylor',
      last: 'Appointee',
      proof: {
        source_url: TX_SAT_PAGE_URLS[0],
        quote: 'Coke County | Sheriff Taylor Appointee',
        confidence: 'medium',
        checked_at: '2027-01-05T12:00:00.000Z',
      },
    });

    // Both state lists read after the older county page beat the stale county page.
    const bothNewer = resolveTexasCountySheriffHoldings([oldCountyPage, newerSos, newerSat], {
      today: '2027-01-05',
      ballotsByOffice,
    });
    expect(bothNewer.resolved).toBe(1);
    expect(bothNewer.disputed).toEqual([]);
    expect(bothNewer.holdings.every((h) => h.name === 'Taylor Appointee')).toBe(true);

    // Only ONE state list newer than the older county page -> hold the seat as disputed.
    const oneNewer = resolveTexasCountySheriffHoldings([oldCountyPage, newerSos], {
      today: '2027-01-05',
      ballotsByOffice,
    });
    expect(oneNewer.resolved).toBe(0);
    expect(oneNewer.disputed).toEqual(['tx-coke-county-sheriff']);
  });
});
