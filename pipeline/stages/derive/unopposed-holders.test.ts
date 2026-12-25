import { BOfficeSchema, BResultSchema } from '@citizenrun/shared';
import type { BOffice } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { office as baseOffice } from '../../bundle/testing/rows.ts';
import type { TermStartRule } from '../../templates/schema.ts';
import { deriveHolders } from './holders.ts';
import {
  collectUnopposedEvidence,
  matchUnopposedWinnersToOffices,
  unopposedWinnersToResults,
} from './unopposed-holders.ts';
import type { UnopposedEvidenceInput } from './unopposed-holders.ts';

function makeOffice(overrides: Partial<BOffice> & { slug: string; title: string }): BOffice {
  return BOfficeSchema.parse(
    baseOffice(overrides.slug, {
      jurisdiction_key: 'census:100001',
      district_key: 'tiger:place:0600001',
      office_type_id: 'city-council',
      seats: 1,
      body_size: overrides.body_size ?? overrides.seats ?? 1,
      term_years: 4,
      partisan: false,
      ...overrides,
    }),
  );
}

const JAN_FIRST_START: TermStartRule = {
  month: 1,
  day: 1,
  nth_weekday: null,
  year_offset: 1,
};

const DEC_FIRST_START: TermStartRule = {
  month: 12,
  day: 1,
  nth_weekday: null,
  year_offset: 0,
};

describe('unopposed-winners derivation wiring', () => {
  it('seats Path A (CFMR009 explicit off-ballot flag) only on or after cited term start and holds before handover', () => {
    const office = makeOffice({
      slug: 'ca-oakland-water-board-division-2',
      jurisdiction_key: 'census:101001',
      title: 'Oakland Water District Board of Directors, Division 2',
      office_type_id: 'water-district-board',
    });
    const cfmr009 = [
      'COUNTY OF ALAMEDA - CANDIDATE LISTING (CFMR009)',
      '------------------------------------------------',
      'Contest: Board of Directors, Division 2 | Vote For: 1',
      'Candidate: Elena Morales | Party: Nonpartisan | Status: Qualified | On Ballot: No',
      'Residence Address: 123 Private Ln, Oakland, CA 94601',
      'Phone: 510-555-0199',
    ].join('\n');

    const evidence: readonly UnopposedEvidenceInput[] = [
      {
        kind: 'explicit_report',
        format: 'ca-cfmr009',
        raw: cfmr009,
        options: {
          state: 'CA',
          jurisdiction: 'Oakland Water District',
          electionDate: '2026-11-03',
          sourceUrl: 'https://www.acvote.org/reports/2026/cfmr009.txt',
        },
      },
    ];
    const jurisdictionNames = new Map([['census:101001', 'Oakland Water District']]);
    const termStarts = new Map([[office.slug, DEC_FIRST_START]]);

    // Before December 1, 2026 term start: must NEVER seat, must emit an ElectRow instead.
    const beforeStart = deriveHolders({
      today: '2026-11-20',
      state: 'CA',
      offices: [office],
      termStarts,
      results: [],
      resultsCheckedAt: '2026-11-20T12:00:00.000Z',
      datasetOf: () => 'fixture',
      holders: [],
      people: new Map(),
      unopposedEvidence: evidence,
      jurisdictionNames,
    });
    expect(beforeStart.officeholders).toHaveLength(0);
    expect(beforeStart.elects).toHaveLength(1);
    expect(beforeStart.elects[0]?.name).toBe('Elena Morales');
    expect(beforeStart.elects[0]?.takes_office_on).toBe('2026-12-01');

    // On/after December 1, 2026 term start: seats cleanly with statutory provenance and zero PII.
    const onStart = deriveHolders({
      today: '2026-12-01',
      state: 'CA',
      offices: [office],
      termStarts,
      results: [],
      resultsCheckedAt: '2026-12-01T12:00:00.000Z',
      datasetOf: () => 'fixture',
      holders: [],
      people: new Map(),
      unopposedEvidence: evidence,
      jurisdictionNames,
    });
    expect(onStart.elects).toHaveLength(0);
    expect(onStart.officeholders).toHaveLength(1);
    expect(onStart.people[0]?.name).toBe('Elena Morales');
    expect(onStart.officeholders[0]?.field_meta['person']?.rule_citation).toBe(
      'CA Elec. Code 10515 / 10229 (CFMR009)',
    );
    expect(onStart.counts['unopposed_derived_holders']).toBe(1);
    expect(JSON.stringify(onStart)).not.toMatch(/123 Private|555-0199/iu);
  });

  it('wires Path B (set subtraction) with strict policy safety gates and Path C (cancellation notices)', () => {
    const flOffice = makeOffice({
      slug: 'fl-leon-county-clerk',
      jurisdiction_key: 'census:102001',
      title: 'Leon County Clerk of the Circuit Court',
      office_type_id: 'county-clerk',
      partisan: true,
    });
    const txOffice = makeOffice({
      slug: 'tx-buda-mayor',
      jurisdiction_key: 'census:103001',
      title: 'Buda Mayor',
      office_type_id: 'mayor',
    });
    const blockedOffice = makeOffice({
      slug: 'tx-buda-council-place-2',
      jurisdiction_key: 'census:103001',
      title: 'Buda City Council, Place 2',
      office_type_id: 'city-council',
    });

    const jurisdictionNames = new Map([
      ['census:102001', 'Leon County'],
      ['census:103001', 'City of Buda'],
    ]);

    const evidence: readonly UnopposedEvidenceInput[] = [
      // Path B allowed (`off_ballot_declared`, post-deadline snapshot, not on contested ballot).
      {
        kind: 'set_subtraction',
        input: {
          state: 'FL',
          policy: 'off_ballot_declared',
          snapshotDate: '2026-06-25',
          finalDeadlineDate: '2026-06-19',
          electionDate: '2026-11-03',
          sourceUrl: 'https://dos.fl.gov/elections/2026/qualified-filers.csv',
          statutoryBasis: 'FL Stat. 101.151(7)',
          contestedBallotKeys: ['leon county sheriff'],
          filers: [
            {
              contestKey: 'leon county clerk of the circuit court',
              officeTitle: 'Clerk of the Circuit Court',
              jurisdiction: 'Leon County',
              magnitude: 1,
              candidateName: 'Gwen Marshall',
              party: 'Democratic',
              status: 'Qualified',
            },
          ],
        },
      },
      // Path B blocked (`writein_can_beat`): must NEVER seat anyone.
      {
        kind: 'set_subtraction',
        input: {
          state: 'TX',
          policy: 'writein_can_beat',
          snapshotDate: '2026-09-01',
          finalDeadlineDate: '2026-08-24',
          electionDate: '2026-11-03',
          sourceUrl: 'https://ci.buda.tx.us/elections/2026/filers.csv',
          contestedBallotKeys: [],
          filers: [
            {
              contestKey: 'buda city council place 2',
              officeTitle: 'City Council, Place 2',
              jurisdiction: 'City of Buda',
              magnitude: 1,
              candidateName: 'Blocked Candidate',
              status: 'Qualified',
            },
          ],
        },
      },
      // Path C (TX Form 13-2 Order of Cancellation) with explicit vacancy line.
      {
        kind: 'cancellation_notice',
        format: 'tx-form-13',
        rawText: [
          'ORDER OF CANCELLATION (Form 13-2)',
          'Pursuant to Texas Election Code 2.053, the election is hereby cancelled.',
          'Mayor | Lee Urbanovsky - declared elected',
          'City Council, Place 3 (Seats: 1) | No candidates filed',
        ].join('\n'),
        options: {
          jurisdiction: 'City of Buda',
          electionDate: '2026-05-02',
          sourceUrl: 'https://ci.buda.tx.us/elections/2026/form-13-2.pdf',
        },
      },
    ];

    // On 2026-12-24:
    // - TX Mayor (2026-05-02 election, >100 days elapsed without cited term start) seats.
    // - FL Clerk (2026-11-03 election, cited Jan 1, 2027 start) is held as elect (NOT seated!).
    // - Blocked writein_can_beat candidate is rejected completely.
    const out = deriveHolders({
      today: '2026-12-24',
      offices: [flOffice, txOffice, blockedOffice],
      termStarts: new Map([[flOffice.slug, JAN_FIRST_START]]),
      results: [],
      resultsCheckedAt: '2026-12-24T12:00:00.000Z',
      datasetOf: () => 'fixture',
      holders: [],
      people: new Map(),
      unopposedEvidence: evidence,
      jurisdictionNames,
    });

    expect(out.officeholders.map((h) => [h.office_key, h.person_key])).toEqual([
      ['tx-buda-mayor', 'result:tx-buda-mayor:lee urbanovsky'],
    ]);
    expect(out.elects.map((e) => [e.office_key, e.name, e.takes_office_on])).toEqual([
      ['fl-leon-county-clerk', 'Gwen Marshall', '2027-01-01'],
    ]);
    expect(out.counts['unopposed_vacancies']).toBe(1);
    expect(JSON.stringify(out)).not.toContain('Blocked Candidate');

    // Once Jan 1, 2027 arrives, FL Clerk transitions from elect to seated holder with Democratic party.
    const jan2027 = deriveHolders({
      today: '2027-01-01',
      offices: [flOffice],
      termStarts: new Map([[flOffice.slug, JAN_FIRST_START]]),
      results: [],
      resultsCheckedAt: '2027-01-01T12:00:00Z',
      datasetOf: () => 'fixture',
      holders: [],
      people: new Map(),
      unopposedEvidence: evidence,
      jurisdictionNames,
    });
    expect(jan2027.officeholders).toHaveLength(1);
    expect(jan2027.people[0]?.name).toBe('Gwen Marshall');
    expect(jan2027.people[0]?.party).toBe('democratic');
  });

  it('gives certified ballot results strict precedence and rejects entries without electionDate', () => {
    const office = makeOffice({
      slug: 'ut-sandy-mayor',
      jurisdiction_key: 'census:104001',
      title: 'Sandy Mayor',
      office_type_id: 'mayor',
    });

    const certifiedBallot = BResultSchema.parse({
      source_key: 'ut-sandy-mayor|2025-11-04|general|',
      office_key: office.slug,
      election_key: null,
      election_date: '2025-11-04',
      kind: 'general',
      party: null,
      turnout_class: 'odd_year_general',
      total_votes: 12000,
      winner_votes: 7500,
      margin_votes: 3000,
      contested: true,
      yes_votes: null,
      no_votes: null,
      retained: null,
      candidates: [{ name: 'Monica Zoltanski', party: null, votes: 7500, winner: true }],
      certified: true,
      source_url: 'https://slco.org/clerk/elections/2025-canvass.pdf',
      checked_at: '2025-11-20T12:00:00.000Z',
    });

    const noticeEvidence: readonly UnopposedEvidenceInput[] = [
      {
        kind: 'cancellation_notice',
        format: 'ut-pmn',
        rawText:
          'Notice of Cancellation of Municipal Election (20A-1-206)\nMayor | Alternate Person',
        options: {
          jurisdiction: 'Sandy',
          electionDate: '2025-11-04',
          sourceUrl: 'https://www.utah.gov/pmn/notice/12345',
        },
      },
      {
        kind: 'cancellation_notice',
        format: 'ut-pmn',
        rawText:
          'Notice of Cancellation of Municipal Election (20A-1-206)\nMayor | Dateless Person',
        options: {
          jurisdiction: 'Sandy',
          electionDate: null,
          sourceUrl: 'https://www.utah.gov/pmn/notice/12346',
        },
      },
    ];

    const out = deriveHolders({
      today: '2026-12-24',
      state: 'UT',
      offices: [office],
      termStarts: new Map([[office.slug, JAN_FIRST_START]]),
      results: [certifiedBallot],
      resultsCheckedAt: '2026-12-24T12:00:00.000Z',
      datasetOf: () => 'ut-results',
      holders: [],
      people: new Map(),
      unopposedEvidence: noticeEvidence,
      jurisdictionNames: new Map([['census:104001', 'Sandy city']]),
    });

    expect(out.people.map((p) => p.name)).toEqual(['Monica Zoltanski']);
    expect(out.counts['unopposed_superseded_by_ballot']).toBe(1);
    expect(out.counts['unopposed_missing_election_date']).toBe(1);

    // Direct helper check: unmatched offices are reported without guessing.
    const collected = collectUnopposedEvidence(noticeEvidence.slice(0, 1));
    const matchRes = matchUnopposedWinnersToOffices({
      winners: collected.winners,
      offices: [],
    });
    expect(matchRes.matched).toHaveLength(0);
    expect(matchRes.unmatched).toHaveLength(1);

    const firstWinner = collected.winners[0];
    expect(firstWinner).toBeDefined();
    if (firstWinner === undefined) return;
    const conv = unopposedWinnersToResults({
      entries: [{ officeSlug: office.slug, winner: firstWinner.winner }],
      checkedAt: '2026-12-24T12:00:00Z',
    });
    expect(conv.results).toHaveLength(1);
    expect(conv.results[0]?.certified).toBe(true);
    expect(conv.results[0]?.contested).toBe(false);
  });
});
