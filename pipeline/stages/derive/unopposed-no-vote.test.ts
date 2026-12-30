import { BResultSchema } from '@citizenrun/shared';
import type { BOffice, BResult } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { loadUnopposedRules } from '../../lib/data-files.ts';
import {
  parseCancellationNotice,
  parseExplicitUnopposedReport,
} from '../../sources/state-local-rosters/unopposed-winners.ts';
import { tallyToResult } from '../../sources/state-results/aggregate.ts';
import { classifyMnContest, mnContestWinners } from '../../sources/state-results/mn.ts';
import type { ContestTally } from '../../sources/state-results/types.ts';
import { buildResult } from '../s07-results-aggregate.ts';
import { unopposedWinnersToResults } from './unopposed-holders.ts';
import {
  buildNoVoteProof,
  buildNoVoteResult,
  classifyBResultUnopposed,
  classifyRaceUnopposed,
  computeBallotContested,
  effectiveContestSeatLimit,
  emitNoVoteResultsFromWinners,
  resolveNoVoteLawFromRules,
} from './unopposed-no-vote.ts';
import { mergeUnifiedWinnersIntoResults } from './winner-writer.ts';

const CHECKED_AT = '2026-12-28T12:00:00.000Z';
const SOURCE_URL = 'https://elections.example.invalid/2024/official-results';

function makeTally(
  candidates: readonly {
    readonly name: string;
    readonly votes: number;
    readonly writeIn?: boolean;
    readonly partyText?: string | null;
  }[],
  overrides: Partial<ContestTally> = {},
): ContestTally {
  return {
    contestName: 'Fixture Local Board',
    jurisdictionText: 'Cedar County',
    districtText: null,
    partyText: null,
    electionLabel: 'General Election',
    magnitude: 1,
    candidates: candidates.map((c) => ({
      name: c.name,
      partyText: c.partyText ?? null,
      votes: c.votes,
      writeIn: c.writeIn ?? false,
    })),
    writeInTotal: 0,
    ...overrides,
  };
}

function makeOffice(slug: string, overrides: Partial<BOffice> = {}): BOffice {
  return {
    source_key: slug,
    slug,
    jurisdiction_key: 'census:990001',
    district_key: 'census:990001',
    office_type_id: 'school-board',
    title: 'Cedar Valley School Board',
    seats: 3,
    seats_known: true,
    body_size: 5,
    term_years: 4,
    term_limit: null,
    partisan: false,
    pay_cents: null,
    pay_period: null,
    pay_annual_cents: null,
    pay_min_cents: null,
    pay_min_period: null,
    pay_min_annual_cents: null,
    pay_max_cents: null,
    pay_max_period: null,
    pay_max_annual_cents: null,
    pay_change_note: null,
    selection: 'elected',
    placeholder: false,
    filing_method: null,
    field_meta: {},
    ...overrides,
  };
}

describe('nationwide unopposed and results.no_vote engine', () => {
  describe('ballot contested / unopposed classification across single-seat and multi-seat races', () => {
    it('marks single-seat unopposed on ballot (1 candidate, 1 seat) as unopposed_on_ballot', () => {
      const built = tallyToResult({
        tally: makeTally([{ name: 'Jordan Rivera', votes: 1420 }], { magnitude: 1 }),
        officeSlug: 'tx-cedar-county-sheriff',
        electionDate: '2024-11-05',
        kind: 'general',
        party: null,
        magnitude: 1,
        electionKey: null,
        turnoutClass: 'presidential_general',
        certified: true,
        sourceUrl: SOURCE_URL,
        checkedAt: CHECKED_AT,
      });
      expect('skipped' in built).toBe(false);
      if ('skipped' in built) return;

      expect(built.contested).toBe(false);
      expect(built.no_vote).toBeUndefined();
      const cls = classifyBResultUnopposed(built, { seats: 1 });
      expect(cls).toMatchObject({
        status: 'unopposed_on_ballot',
        unopposed: true,
        noVoteHeld: false,
        seatLimit: 1,
        reason: 'ballot_unopposed',
      });
    });

    it('marks multi-seat unopposed on ballot (2 candidates for 3 seats and 3 candidates for 3 seats)', () => {
      const twoForThree = tallyToResult({
        tally: makeTally(
          [
            { name: 'Morgan Ellis', votes: 810 },
            { name: 'Casey Nguyen', votes: 790 },
          ],
          { magnitude: 3 },
        ),
        officeSlug: 'az-pine-usd-board',
        electionDate: '2024-11-05',
        kind: 'general',
        party: null,
        magnitude: 3,
        electionKey: null,
        turnoutClass: 'presidential_general',
        certified: true,
        sourceUrl: SOURCE_URL,
        checkedAt: CHECKED_AT,
      });
      expect('skipped' in twoForThree).toBe(false);
      if ('skipped' in twoForThree) return;
      expect(twoForThree.contested).toBe(false);
      expect(classifyBResultUnopposed(twoForThree, { seats: 3 })).toMatchObject({
        status: 'unopposed_on_ballot',
        unopposed: true,
        noVoteHeld: false,
        seatLimit: 3,
      });

      const threeForThree = tallyToResult({
        tally: makeTally(
          [
            { name: 'Morgan Ellis', votes: 810 },
            { name: 'Casey Nguyen', votes: 790 },
            { name: 'Avery Morales', votes: 750 },
          ],
          { magnitude: 3 },
        ),
        officeSlug: 'az-pine-usd-board',
        electionDate: '2024-11-05',
        kind: 'general',
        party: null,
        magnitude: 3,
        electionKey: null,
        turnoutClass: 'presidential_general',
        certified: true,
        sourceUrl: SOURCE_URL,
        checkedAt: CHECKED_AT,
      });
      expect('skipped' in threeForThree).toBe(false);
      if ('skipped' in threeForThree) return;
      expect(threeForThree.contested).toBe(false);
      expect(classifyBResultUnopposed(threeForThree, { seats: 3 })).toMatchObject({
        status: 'unopposed_on_ballot',
        unopposed: true,
        noVoteHeld: false,
        seatLimit: 3,
      });
    });

    it('marks contested races (2 candidates for 1 seat, 4 candidates for 3 seats) as contested', () => {
      const twoForOne = tallyToResult({
        tally: makeTally(
          [
            { name: 'Jordan Rivera', votes: 640 },
            { name: 'Devon Brooks', votes: 510 },
          ],
          { magnitude: 1 },
        ),
        officeSlug: 'tx-cedar-county-commissioner-pct-1',
        electionDate: '2024-11-05',
        kind: 'general',
        party: null,
        magnitude: 1,
        electionKey: null,
        turnoutClass: 'presidential_general',
        certified: true,
        sourceUrl: SOURCE_URL,
        checkedAt: CHECKED_AT,
      });
      expect('skipped' in twoForOne).toBe(false);
      if ('skipped' in twoForOne) return;
      expect(twoForOne.contested).toBe(true);
      expect(classifyBResultUnopposed(twoForOne, { seats: 1 })).toMatchObject({
        status: 'contested',
        unopposed: false,
        reason: 'candidates_exceed_limit',
      });

      const fourForThree = tallyToResult({
        tally: makeTally(
          [
            { name: 'Morgan Ellis', votes: 900 },
            { name: 'Casey Nguyen', votes: 860 },
            { name: 'Avery Morales', votes: 820 },
            { name: 'Taylor Grant', votes: 540 },
          ],
          { magnitude: 3 },
        ),
        officeSlug: 'az-pine-usd-board',
        electionDate: '2024-11-05',
        kind: 'general',
        party: null,
        magnitude: 3,
        electionKey: null,
        turnoutClass: 'presidential_general',
        certified: true,
        sourceUrl: SOURCE_URL,
        checkedAt: CHECKED_AT,
      });
      expect('skipped' in fourForThree).toBe(false);
      if ('skipped' in fourForThree) return;
      expect(fourForThree.contested).toBe(true);
      expect(classifyBResultUnopposed(fourForThree, { seats: 3 })).toMatchObject({
        status: 'contested',
        unopposed: false,
        reason: 'candidates_exceed_limit',
      });
    });
  });

  describe('Minnesota primary threshold (nonpartisan 2 * seats vs partisan 1 * seats)', () => {
    it('computes 2 * seats for MN nonpartisan primary and 1 * seats for MN partisan primary', () => {
      expect(
        effectiveContestSeatLimit({ state: 'MN', kind: 'primary', party: null, magnitude: 1 }),
      ).toBe(2);
      expect(
        effectiveContestSeatLimit({ state: 'MN', kind: 'primary', party: null, magnitude: 3 }),
      ).toBe(6);
      expect(
        effectiveContestSeatLimit({
          state: 'MN',
          kind: 'primary',
          party: 'democratic',
          magnitude: 1,
        }),
      ).toBe(1);
      expect(
        effectiveContestSeatLimit({ state: 'MN', kind: 'general', party: null, magnitude: 1 }),
      ).toBe(1);
    });

    it('classifies MN nonpartisan primaries accurately in mnContestWinners, tallyToResult, and buildResult', () => {
      // 2 candidates for 1 seat in a MN nonpartisan primary -> both advance (2 <= 2) -> unopposed!
      const twoCandPrimary = makeTally(
        [
          { name: 'Robin Solberg', votes: 610 },
          { name: 'Kerry Lindholm', votes: 490 },
        ],
        {
          contestName: 'Mayor (City of Pinewood)',
          electionLabel: 'State Primary',
          partyText: null,
          magnitude: 1,
        },
      );
      const mnTwo = classifyMnContest(twoCandPrimary);
      expect(mnTwo.advancementLimit).toBe(2);
      expect(mnTwo.winners.map((w) => w.name)).toEqual(['Robin Solberg', 'Kerry Lindholm']);
      expect(mnTwo.contested).toBe(false);
      expect(mnTwo.unopposed).toBe(true);
      expect(mnContestWinners(twoCandPrimary).winners.map((w) => w.name)).toEqual([
        'Robin Solberg',
        'Kerry Lindholm',
      ]);

      // 3 candidates for 1 seat in a MN nonpartisan primary -> top 2 advance (3 > 2) -> contested!
      const threeCandPrimary = makeTally(
        [
          { name: 'Robin Solberg', votes: 610 },
          { name: 'Kerry Lindholm', votes: 490 },
          { name: 'Drew Halvorson', votes: 210 },
        ],
        {
          contestName: 'Mayor (City of Pinewood)',
          electionLabel: 'State Primary',
          partyText: null,
          magnitude: 1,
        },
      );
      const mnThree = classifyMnContest(threeCandPrimary);
      expect(mnThree.advancementLimit).toBe(2);
      expect(mnThree.winners.map((w) => w.name)).toEqual(['Robin Solberg', 'Kerry Lindholm']);
      expect(mnThree.contested).toBe(true);
      expect(mnThree.unopposed).toBe(false);

      // MN partisan primary (party = 'DFL') with 2 candidates for 1 seat -> only 1 advances -> contested!
      const partisanPrimary = makeTally(
        [
          { name: 'Robin Solberg', votes: 610, partyText: 'DFL' },
          { name: 'Kerry Lindholm', votes: 490, partyText: 'DFL' },
        ],
        {
          contestName: 'State Senator District 14',
          electionLabel: 'State Primary',
          partyText: 'DFL',
          magnitude: 1,
        },
      );
      const mnPartisan = classifyMnContest(partisanPrimary);
      expect(mnPartisan.advancementLimit).toBe(1);
      expect(mnPartisan.winners.map((w) => w.name)).toEqual(['Robin Solberg']);
      expect(mnPartisan.contested).toBe(true);

      // Stage 7 MEDSL `buildResult` also applies 2 * seats for MN nonpartisan primary!
      const medslBuilt = buildResult(
        {
          slug: 'mn-pinewood-mayor',
          date: '2024-08-13',
          kind: 'primary',
          party: null,
          magnitudes: [1],
          candidates: new Map([
            ['Robin Solberg', { votes: 610, party: null, writein: false }],
            ['Kerry Lindholm', { votes: 490, party: null, writein: false }],
          ]),
          aggregateWriteinVotes: 0,
        },
        {
          turnoutClass: 'primary',
          sourceUrl: SOURCE_URL,
          checkedAt: CHECKED_AT,
          electionKeys: new Set(),
        },
      );
      expect('row' in medslBuilt).toBe(true);
      if (!('row' in medslBuilt)) return;
      expect(medslBuilt.row.contested).toBe(false);
      expect(medslBuilt.row.candidates?.filter((c) => c.winner).map((c) => c.name)).toEqual([
        'Robin Solberg',
        'Kerry Lindholm',
      ]);

      // 3 candidates for 1 seat in Stage 7 `buildResult` -> contested: true, top 2 win.
      const medslContested = buildResult(
        {
          slug: 'mn-pinewood-mayor',
          date: '2024-08-13',
          kind: 'primary',
          party: null,
          magnitudes: [1],
          candidates: new Map([
            ['Robin Solberg', { votes: 610, party: null, writein: false }],
            ['Kerry Lindholm', { votes: 490, party: null, writein: false }],
            ['Drew Halvorson', { votes: 210, party: null, writein: false }],
          ]),
          aggregateWriteinVotes: 0,
        },
        {
          turnoutClass: 'primary',
          sourceUrl: SOURCE_URL,
          checkedAt: CHECKED_AT,
          electionKeys: new Set(),
        },
      );
      expect('row' in medslContested).toBe(true);
      if (!('row' in medslContested)) return;
      expect(medslContested.row.contested).toBe(true);
      expect(medslContested.row.candidates?.filter((c) => c.winner).map((c) => c.name)).toEqual([
        'Robin Solberg',
        'Kerry Lindholm',
      ]);
    });
  });

  describe('write-in challenger, tie, empty-candidate, and unofficial/partial refusal guards', () => {
    it('refuses unopposed flag when a named write-in defeats the sole ballot candidate', () => {
      const built = tallyToResult({
        tally: makeTally([
          { name: 'Sole Ballot Filer', votes: 180 },
          { name: 'Writein Challenger', votes: 260, writeIn: true },
        ]),
        officeSlug: 'vt-maple-town-clerk',
        electionDate: '2024-11-05',
        kind: 'general',
        party: null,
        magnitude: 1,
        electionKey: null,
        turnoutClass: 'presidential_general',
        certified: true,
        sourceUrl: SOURCE_URL,
        checkedAt: CHECKED_AT,
      });
      expect('skipped' in built).toBe(false);
      if ('skipped' in built) return;
      expect(built.contested).toBe(true);
      expect(built.candidates).toEqual([
        { name: 'Writein Challenger', party: null, votes: 260, winner: true },
        { name: 'Sole Ballot Filer', party: null, votes: 180, winner: false },
      ]);

      const direct = classifyRaceUnopposed({
        state: 'VT',
        kind: 'general',
        party: null,
        seats: 1,
        candidates: [
          { name: 'Writein Challenger', votes: 260, winner: true, writeIn: true },
          { name: 'Sole Ballot Filer', votes: 180, winner: false, writeIn: false },
        ],
        totalVotes: 440,
        certified: true,
      });
      expect(direct).toMatchObject({
        status: 'contested',
        unopposed: false,
        reason: 'writein_winner_or_displacement',
      });
    });

    it('refuses unopposed flag when aggregate write-ins defeat or meaningfully challenge (>=10%) a sole ballot candidate', () => {
      // Aggregate write-ins outpoll sole ballot candidate -> contested: true.
      const defeated = tallyToResult({
        tally: makeTally([{ name: 'Sole Ballot Filer', votes: 120 }], { writeInTotal: 250 }),
        officeSlug: 'mn-oak-town-supervisor',
        electionDate: '2024-11-05',
        kind: 'general',
        party: null,
        magnitude: 1,
        electionKey: null,
        turnoutClass: 'presidential_general',
        certified: true,
        sourceUrl: SOURCE_URL,
        checkedAt: CHECKED_AT,
      });
      expect('skipped' in defeated).toBe(false);
      if ('skipped' in defeated) return;
      expect(defeated.contested).toBe(true);

      // Write-ins reach 15% of total votes (above 10% doubt threshold) -> derivation classifier refuses unopposed!
      const challenged = tallyToResult({
        tally: makeTally([{ name: 'Sole Ballot Filer', votes: 850 }], { writeInTotal: 150 }),
        officeSlug: 'mn-oak-town-supervisor',
        electionDate: '2024-11-05',
        kind: 'general',
        party: null,
        magnitude: 1,
        electionKey: null,
        turnoutClass: 'presidential_general',
        certified: true,
        sourceUrl: SOURCE_URL,
        checkedAt: CHECKED_AT,
      });
      expect('skipped' in challenged).toBe(false);
      if ('skipped' in challenged) return;
      expect(
        computeBallotContested({
          namedBallotCandidateCount: 1,
          seatLimit: 1,
          totalVotes: 1000,
          totalWriteInVotes: 150,
        }),
      ).toBeNull();
      expect(classifyBResultUnopposed(challenged, { seats: 1 })).toMatchObject({
        status: 'indeterminate',
        unopposed: false,
        reason: 'writein_challenger_doubt',
      });

      // Small stray write-ins (2% of total votes) do not block genuine unopposed classification.
      const strayWriteIns = tallyToResult({
        tally: makeTally([{ name: 'Sole Ballot Filer', votes: 980 }], { writeInTotal: 20 }),
        officeSlug: 'mn-oak-town-supervisor',
        electionDate: '2024-11-05',
        kind: 'general',
        party: null,
        magnitude: 1,
        electionKey: null,
        turnoutClass: 'presidential_general',
        certified: true,
        sourceUrl: SOURCE_URL,
        checkedAt: CHECKED_AT,
      });
      expect('skipped' in strayWriteIns).toBe(false);
      if ('skipped' in strayWriteIns) return;
      expect(strayWriteIns.contested).toBe(false);
      expect(classifyBResultUnopposed(strayWriteIns, { seats: 1 })).toMatchObject({
        status: 'unopposed_on_ballot',
        unopposed: true,
      });
    });

    it('never marks unopposed when candidates are empty, tied, zero-vote, unofficial, or partial', () => {
      // Missing candidates (`candidates.length === 0`)
      expect(
        computeBallotContested({
          namedBallotCandidateCount: 0,
          seatLimit: 1,
          totalVotes: 0,
        }),
      ).toBeNull();
      expect(
        classifyRaceUnopposed({
          state: 'TX',
          kind: 'general',
          party: null,
          seats: 1,
          candidates: [],
          totalVotes: 0,
          certified: true,
        }),
      ).toMatchObject({
        status: 'indeterminate',
        unopposed: false,
        reason: 'missing_candidates',
      });

      // Unresolved tie
      expect(
        computeBallotContested({
          namedBallotCandidateCount: 2,
          seatLimit: 2,
          totalVotes: 200,
          hasCutoffTie: true,
        }),
      ).toBeNull();
      expect(
        classifyRaceUnopposed({
          state: 'TX',
          kind: 'general',
          party: null,
          seats: 1,
          candidates: [{ name: 'Jordan Rivera', votes: 100, winner: false }],
          totalVotes: 200,
          aggregateWriteInVotes: 100,
          hasCutoffTie: true,
          certified: true,
        }),
      ).toMatchObject({
        status: 'indeterminate',
        unopposed: false,
        reason: 'unresolved_tie',
      });

      // Unofficial returns (`certified: false`)
      expect(
        classifyRaceUnopposed({
          state: 'TX',
          kind: 'general',
          party: null,
          seats: 1,
          candidates: [{ name: 'Jordan Rivera', votes: 950, winner: true }],
          totalVotes: 950,
          certified: false,
        }),
      ).toMatchObject({
        status: 'indeterminate',
        unopposed: false,
        reason: 'unofficial_or_partial',
      });

      // Partial returns (`partialReturns: true`)
      expect(
        classifyRaceUnopposed({
          state: 'TX',
          kind: 'general',
          party: null,
          seats: 1,
          candidates: [{ name: 'Jordan Rivera', votes: 950, winner: true }],
          totalVotes: 950,
          certified: true,
          partialReturns: true,
        }),
      ).toMatchObject({
        status: 'indeterminate',
        unopposed: false,
        reason: 'unofficial_or_partial',
      });

      // Zero ballot votes (without statutory no_vote)
      expect(
        classifyRaceUnopposed({
          state: 'TX',
          kind: 'general',
          party: null,
          seats: 1,
          candidates: [{ name: 'Jordan Rivera', votes: 0, winner: false }],
          totalVotes: 0,
          certified: true,
        }),
      ).toMatchObject({
        status: 'indeterminate',
        unopposed: false,
        reason: 'zero_ballot_votes',
      });
    });
  });

  describe('structured results.no_vote emission across multi-state cancelled-election readers', () => {
    it('emits validated no_vote BResult rows for CA CFMR009, TX cancellation orders, CO notices, OK certificates, and MD municipal cancellations', async () => {
      const rules = await loadUnopposedRules();

      // 1. California appointment-in-lieu / CFMR009
      const caReport = [
        'Contest,Vote For,Candidate Name,Party,On Ballot,Status,Home Address,Phone,Email',
        'Pine Valley Fire Protection District Director,2,Morgan Ellis,Nonpartisan,No,Qualified,123 Main St,209-555-0142,morgan@example.invalid',
        'Pine Valley Fire Protection District Director,2,Casey Nguyen,Nonpartisan,No,Qualified,123 Main St,209-555-0143,casey@example.invalid',
      ].join('\n');
      const caParsed = parseExplicitUnopposedReport('ca-cfmr009', caReport, {
        jurisdiction: 'San Joaquin County',
        electionDate: '2024-11-05',
        sourceUrl: 'https://elections.example.invalid/ca/cfmr009.csv',
      });
      expect(caParsed.winners.length).toBeGreaterThanOrEqual(1);
      const caEmitted = emitNoVoteResultsFromWinners({
        state: 'CA',
        entries: caParsed.winners.map((winner) => ({
          officeSlug: 'ca-pine-valley-fire-district-board',
          seats: 2,
          winner,
        })),
        checkedAt: CHECKED_AT,
        rules,
      });
      expect(caEmitted.skipped).toEqual([]);
      expect(caEmitted.results).toHaveLength(1);
      expect(caEmitted.results[0]).toMatchObject({
        office_key: 'ca-pine-valley-fire-district-board',
        contested: false,
        total_votes: null,
        certified: true,
        no_vote: {
          seats: 2,
          law: expect.stringContaining('10515'),
          law_url: 'https://leginfo.legislature.ca.gov/',
        },
      });
      expect(classifyBResultUnopposed(caEmitted.results[0] as BResult, { seats: 2 })).toMatchObject(
        {
          status: 'no_vote',
          unopposed: true,
          noVoteHeld: true,
        },
      );

      // 2. Texas Form 13 cancellation order
      const txNotice = [
        'ORDER OF CANCELLATION (Form 13-2)',
        'Pursuant to Tex. Elec. Code 2.053, the May 4, 2024 election for City of Cedar Creek is hereby cancelled.',
        'City Council Place 1: Avery Morales - Declared Elected',
      ].join('\n');
      const txParsed = parseCancellationNotice('tx-form-13', txNotice, {
        electionDate: '2024-05-04',
        jurisdiction: 'City of Cedar Creek',
        sourceUrl: 'https://cedarcreek.example.invalid/order-of-cancellation.pdf',
      });
      expect(txParsed.winners).toHaveLength(1);
      const txEmitted = emitNoVoteResultsFromWinners({
        state: 'TX',
        entries: txParsed.winners.map((winner) => ({
          officeSlug: 'tx-cedar-creek-city-council-place-1',
          seats: 1,
          winner,
        })),
        checkedAt: CHECKED_AT,
        rules,
      });
      expect(txEmitted.results).toHaveLength(1);
      expect(txEmitted.results[0]?.no_vote).toMatchObject({
        seats: 1,
        law: expect.stringContaining('2.053'),
      });

      // 3. Colorado cancelled-election notice
      const coNotice = [
        'NOTICE OF CANCELLATION OF REGULAR ELECTION',
        'Pursuant to C.R.S. 1-13.5-513, the regular election of May 6, 2025 is cancelled.',
        'Board of Directors (Vote For 3): Jordan Rivera; Taylor Grant',
      ].join('\n');
      const coParsed = parseCancellationNotice('co-cancellation', coNotice, {
        electionDate: '2025-05-06',
        jurisdiction: 'Silver Creek Metro District',
        sourceUrl: 'https://silvercreek.example.invalid/cancellation-notice.pdf',
      });
      expect(coParsed.winners).toHaveLength(2);
      const coEmitted = emitNoVoteResultsFromWinners({
        state: 'CO',
        entries: coParsed.winners.map((winner) => ({
          officeSlug: 'co-silver-creek-metro-district-board',
          seats: 3,
          winner,
        })),
        checkedAt: CHECKED_AT,
        rules,
      });
      expect(coEmitted.results).toHaveLength(1);
      expect(coEmitted.results[0]?.candidates).toHaveLength(2);
      expect(coEmitted.results[0]?.no_vote).toMatchObject({
        seats: 3,
        law: expect.stringContaining('1-13.5-513'),
      });

      // 4. Oklahoma unopposed certificate
      const okNotice = [
        'CERTIFICATE OF ELECTION - UNOPPOSED',
        'Pursuant to 26 O.S. 6-102, the following unopposed candidates are declared elected:',
        'County Clerk: Quinn Mercer',
      ].join('\n');
      const okParsed = parseCancellationNotice('ok-unopposed', okNotice, {
        electionDate: '2024-11-05',
        jurisdiction: 'Meadow County',
        sourceUrl: 'https://elections.example.invalid/ok/unopposed-cert.pdf',
      });
      expect(okParsed.winners).toHaveLength(1);
      const okEmitted = emitNoVoteResultsFromWinners({
        state: 'OK',
        entries: okParsed.winners.map((winner) => ({
          officeSlug: 'ok-meadow-county-clerk',
          seats: 1,
          winner,
        })),
        checkedAt: CHECKED_AT,
        rules,
      });
      expect(okEmitted.results).toHaveLength(1);
      expect(okEmitted.results[0]?.no_vote?.law).toContain('26 O.S. 6-102');

      // 5. Maryland cancelled municipal notice (only with explicit charter cancellation notice)
      const mdNotice = [
        'NOTICE OF CANCELLATION OF MUNICIPAL ELECTION',
        'No municipal election will be held under Town Charter Section 604.',
        'Town Council (Vote For 2): Riley Alvarez; Devon Brooks',
      ].join('\n');
      const mdParsed = parseCancellationNotice('md-municipal-cancellation', mdNotice, {
        electionDate: '2025-05-05',
        jurisdiction: 'Town of Bayview',
        statutoryBasis: 'Bayview Town Charter Section 604',
        sourceUrl: 'https://bayview.example.invalid/cancelled-election.pdf',
      });
      expect(mdParsed.winners).toHaveLength(2);
      const mdEmitted = emitNoVoteResultsFromWinners({
        state: 'MD',
        entries: mdParsed.winners.map((winner) => ({
          officeSlug: 'md-bayview-town-council',
          seats: 2,
          winner,
        })),
        checkedAt: CHECKED_AT,
        rules,
      });
      expect(mdEmitted.results).toHaveLength(1);
      expect(mdEmitted.results[0]?.no_vote).toEqual({
        seats: 2,
        law: 'MD Municipal Charter (Cancelled Unopposed Municipal Election)',
        law_url: null,
      });

      // Class C state without explicit charter override never fabricates a no-vote law from rules.
      expect(
        resolveNoVoteLawFromRules(rules, {
          state: 'IA',
          officeTypeId: 'school-board',
          officeTitle: 'Cedar School Board',
        }),
      ).toBeNull();
    });

    it('rejects malformed or uncertified no_vote emission and wires no_vote through Stage 10a helpers', () => {
      // Refuses uncertified, empty winners, exceeds seats, PII names, and missing law.
      expect(
        buildNoVoteResult({
          state: 'CO',
          officeSlug: 'co-cedar-district-board',
          electionDate: '2025-05-06',
          seats: 2,
          winners: [{ name: 'Jordan Rivera' }],
          law: 'C.R.S. 1-13.5-513',
          sourceUrl: SOURCE_URL,
          checkedAt: CHECKED_AT,
          certified: false,
        }),
      ).toEqual({ ok: false, reason: 'not_certified' });

      expect(
        buildNoVoteResult({
          state: 'CO',
          officeSlug: 'co-cedar-district-board',
          electionDate: '2025-05-06',
          seats: 1,
          winners: [{ name: 'Jordan Rivera' }, { name: 'Casey Nguyen' }],
          law: 'C.R.S. 1-13.5-513',
          sourceUrl: SOURCE_URL,
          checkedAt: CHECKED_AT,
        }),
      ).toEqual({ ok: false, reason: 'exceeds_seats' });

      expect(
        buildNoVoteResult({
          state: 'CO',
          officeSlug: 'co-cedar-district-board',
          electionDate: '2025-05-06',
          seats: 1,
          winners: [{ name: '123 Main St' }],
          law: 'C.R.S. 1-13.5-513',
          sourceUrl: SOURCE_URL,
          checkedAt: CHECKED_AT,
        }),
      ).toEqual({ ok: false, reason: 'pii_or_suspicious_name' });

      expect(buildNoVoteProof({ seats: 0, law: 'C.R.S. 1-13.5-513' })).toBeNull();
      expect(buildNoVoteProof({ seats: 1, law: '   ' })).toBeNull();

      // Stage 10a `mergeUnifiedWinnersIntoResults` and `unopposedWinnersToResults` both populate `no_vote`
      // on certified off-ballot rows and omit `no_vote` on uncertified rows.
      const coOffice = makeOffice('co-silver-creek-board', {
        title: 'Silver Creek Metro District Board of Directors',
        seats: 2,
      });
      const coNotice = parseCancellationNotice(
        'co-cancellation',
        [
          'NOTICE OF CANCELLATION OF ELECTION',
          'Board of Directors (Vote For 2): Jordan Rivera',
        ].join('\n'),
        {
          electionDate: '2025-05-06',
          jurisdiction: 'Silver Creek Metro District',
          sourceUrl: SOURCE_URL,
        },
      );
      const winner = coNotice.winners[0];
      expect(winner).toBeDefined();
      if (winner === undefined) return;

      const merged = mergeUnifiedWinnersIntoResults({
        state: 'CO',
        offices: [coOffice],
        results: [],
        winners: [{ officeSlug: coOffice.slug, winner }],
        checkedAt: CHECKED_AT,
      });
      expect(merged.added).toHaveLength(1);
      expect(BResultSchema.parse(merged.added[0]).no_vote).toEqual({
        seats: 2,
        law: 'C.R.S. 1-5-208(1.5) / 1-13.5-513 / 31-10-507 (Notice of Cancellation)',
        law_url: null,
      });

      const converted = unopposedWinnersToResults({
        entries: [{ officeSlug: coOffice.slug, winner }],
        checkedAt: CHECKED_AT,
      });
      expect(converted.results).toHaveLength(1);
      expect(converted.results[0]?.no_vote).toEqual({
        seats: 2,
        law: 'C.R.S. 1-5-208(1.5) / 1-13.5-513 / 31-10-507 (Notice of Cancellation)',
        law_url: null,
      });
    });
  });
});
