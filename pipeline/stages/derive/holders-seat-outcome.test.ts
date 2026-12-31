// DN-27 test suite: unified seat vote-outcome & current-holder status rules, strict nobody_ran
// proof guard, strict (a)-(f) precedence order, statutory holdover YAML citations, schema checks,
// and per-state / per-office-kind summary counts in deriveHolders. Synthetic names only.
import { describe, expect, it } from 'vitest';
import { election, holder, office, person } from '../../bundle/testing/rows.ts';
import { deriveHolders } from './holders.ts';
import type { HoldersInput } from './holders.ts';
import {
  BSeatOutcomeSchema,
  resolveSeatVoteAndHolderStatus,
  summarizeSeatOutcomes,
} from './holders-seat-outcome.ts';
import { result } from './zz-derive.fixtures.ts';

const CHECKED = '2026-12-30T12:00:00.000Z';
const SRC_CERT = 'https://example.gov/certified-results-2026';
const SRC_FILING = 'https://example.gov/final-filing-list-2026';
const SRC_CANCEL = 'https://example.gov/notice-of-cancellation-2026';
const SRC_MINUTES = 'https://example.gov/council-minutes-2027-01';
const SRC_VACANT = 'https://example.gov/vacant-seat-notice-2027';

describe('DN-27: resolveSeatVoteAndHolderStatus', () => {
  it('never infers nobody_ran from a missing result and never writes vacant without an explicit vacancy source', () => {
    const missing = resolveSeatVoteAndHolderStatus({
      state: 'IN',
      officeKey: 'in-sample-city-council',
      officeTypeId: 'city-council',
      today: '2027-01-15',
      certifiedResult: null,
      nobodyRanProof: null,
      priorHolder: { personKey: 'p:old', sourceUrl: SRC_CERT },
      nextVote: { date: '2027-11-02', kind: 'regular' },
    });
    expect(missing).toMatchObject({
      vote_outcome: 'result_not_known',
      holder_status: 'not_known',
      vote_date: null,
      next_vote_date: '2027-11-02',
      next_vote_kind: 'regular',
    });

    // Absent from filing list BEFORE last closing day (including write-in/late days) is NOT nobody_ran!
    const beforeClose = resolveSeatVoteAndHolderStatus({
      state: 'IN',
      officeKey: 'in-sample-city-council',
      officeTypeId: 'city-council',
      today: '2026-08-01',
      nobodyRanProof: {
        kind: 'absent_from_complete_filing_list',
        voteDate: '2026-11-03',
        lastClosingDay: '2026-08-15',
        onOfficialSeatsUpList: true,
        missingFromCompleteFilingList: true,
        sourceUrl: SRC_FILING,
        quote: 'Complete candidate filing list',
      },
    });
    expect(beforeClose.vote_outcome).toBe('result_not_known');
    expect(beforeClose.holder_status).toBe('not_known');
  });

  it('writes nobody_ran only with complete official proof and enforces strict (a)-(f) holder precedence', () => {
    // (a) Certified write-in winner beats everything -> won_by_write_in + elected.
    const writeIn = resolveSeatVoteAndHolderStatus({
      state: 'IN',
      officeKey: 'in-sample-clerk',
      officeTypeId: 'city-officer',
      today: '2027-01-15',
      certifiedResult: result('in-sample-clerk', '2026-11-03', {
        source_url: SRC_CERT,
        candidates: [{ name: 'Alex Write-In', party: null, votes: 42, winner: true }],
      }),
      certifiedWriteInWinner: true,
      appointment: {
        personKey: 'p:appt',
        appointedOn: '2027-01-05',
        sourceUrl: SRC_MINUTES,
        quote: 'Appointed',
      },
    });
    expect(writeIn).toMatchObject({
      vote_outcome: 'won_by_write_in',
      holder_status: 'elected',
      vote_date: '2026-11-03',
      proving_source_url: SRC_CERT,
    });

    // (b) Cancelled election where one candidate filed (e.g. Berne IN, Temple/Madison/Elberton GA) -> elected_without_vote + elected.
    const cancelledGa = resolveSeatVoteAndHolderStatus({
      state: 'GA',
      officeKey: 'ga-temple-city-council',
      officeTypeId: 'city-council',
      today: '2027-01-15',
      cancelledSingleFiler: {
        voteDate: '2025-11-04',
        sourceUrl: SRC_CANCEL,
        quote: 'City of Temple notice of cancellation under O.C.G.A. 21-2-285(j)',
        personKey: 'p:sole-filer',
      },
      priorHolder: { personKey: 'p:old', sourceUrl: SRC_CERT },
    });
    expect(cancelledGa).toMatchObject({
      vote_outcome: 'elected_without_vote',
      holder_status: 'elected',
      holder_person_key: 'p:sole-filer',
      vote_date: '2025-11-04',
      proving_source_url: SRC_CANCEL,
    });

    // (c) Appointment in official minutes beats statutory holdover and vacancy.
    const appointed = resolveSeatVoteAndHolderStatus({
      state: 'IN',
      officeKey: 'in-sample-school-board',
      officeTypeId: 'school-board',
      today: '2027-01-15',
      nobodyRanProof: {
        kind: 'printed_contest_no_name',
        voteDate: '2026-11-03',
        sourceUrl: SRC_CERT,
        quote: 'Sample School Board — No Candidate Filed',
      },
      appointment: {
        personKey: 'p:appointee',
        appointedOn: '2027-01-04',
        sourceUrl: SRC_MINUTES,
        quote: 'Board minutes of 2027-01-04 appointed Jordan Brooks',
      },
      priorHolder: { personKey: 'p:prior', sourceUrl: SRC_CERT },
      explicitVacancy: { sourceUrl: SRC_VACANT, quote: 'Seat vacant' },
    });
    expect(appointed).toMatchObject({
      vote_outcome: 'nobody_ran',
      holder_status: 'appointed',
      holder_person_key: 'p:appointee',
      appointed_on: '2027-01-04',
      proving_source_url: SRC_MINUTES,
    });

    // (d) Statutory holdover from data/statutory-holdover-rules.yaml (IN city-council, OH township-board ORC 3.01).
    const holdoverIn = resolveSeatVoteAndHolderStatus({
      state: 'IN',
      officeKey: 'in-sample-city-council',
      officeTypeId: 'city-council',
      today: '2027-01-15',
      nobodyRanProof: {
        kind: 'absent_from_complete_filing_list',
        voteDate: '2026-11-03',
        lastClosingDay: '2026-08-20',
        onOfficialSeatsUpList: true,
        missingFromCompleteFilingList: true,
        sourceUrl: SRC_FILING,
        quote: 'Absent from final certified filing list after write-in close',
      },
      priorHolder: { personKey: 'p:prior-in', sourceUrl: SRC_CERT },
      nextVote: { date: '2027-11-02', kind: 'regular' },
    });
    expect(holdoverIn).toMatchObject({
      vote_outcome: 'nobody_ran',
      holder_status: 'holdover',
      holder_person_key: 'p:prior-in',
      holdover_citation: 'Ind. Const. art. 15, § 3; IC 3-13-9-5.6; IC 36-5-2-3',
      vote_date: '2026-11-03',
      proving_source_url: SRC_FILING,
    });

    const holdoverOh = resolveSeatVoteAndHolderStatus({
      state: 'OH',
      officeKey: 'oh-sample-township-trustee',
      officeTypeId: 'township-board',
      today: '2027-01-15',
      nobodyRanProof: {
        kind: 'printed_contest_no_name',
        voteDate: '2025-11-04',
        sourceUrl: SRC_CERT,
        quote: 'Township Trustee — No Valid Petition Filed',
      },
      priorHolder: { personKey: 'p:prior-oh', sourceUrl: SRC_CERT },
    });
    expect(holdoverOh).toMatchObject({
      vote_outcome: 'nobody_ran',
      holder_status: 'holdover',
      holder_person_key: 'p:prior-oh',
      holdover_citation: 'ORC 3.01',
    });

    // (e) Explicit vacancy source when no statutory holdover applies (e.g. MI township MCL 168.362).
    const vacantMi = resolveSeatVoteAndHolderStatus({
      state: 'MI',
      officeKey: 'mi-sample-township-clerk',
      officeTypeId: 'township-officer',
      today: '2027-01-15',
      nobodyRanProof: {
        kind: 'printed_contest_no_name',
        voteDate: '2026-11-03',
        sourceUrl: SRC_CERT,
        quote: 'Sample Township Clerk — No Candidate',
      },
      priorHolder: { personKey: 'p:prior-mi', sourceUrl: SRC_CERT },
      explicitVacancy: { sourceUrl: SRC_VACANT, quote: 'Township Clerk seat declared vacant' },
      nextVote: { date: '2027-05-04', kind: 'special' },
    });
    expect(vacantMi).toMatchObject({
      vote_outcome: 'nobody_ran',
      holder_status: 'vacant',
      proving_source_url: SRC_VACANT,
      next_vote_date: '2027-05-04',
      next_vote_kind: 'special',
    });

    // (f) Otherwise (MI township no_holdover, nobody ran, NO explicit vacancy source) -> not_known (NEVER vacant!).
    const unknownMi = resolveSeatVoteAndHolderStatus({
      state: 'MI',
      officeKey: 'mi-sample-township-treasurer',
      officeTypeId: 'township-officer',
      today: '2027-01-15',
      nobodyRanProof: {
        kind: 'printed_contest_no_name',
        voteDate: '2026-11-03',
        sourceUrl: SRC_CERT,
        quote: 'Sample Township Treasurer — No Candidate',
      },
      priorHolder: { personKey: 'p:prior-mi-2', sourceUrl: SRC_CERT },
      explicitVacancy: null,
    });
    expect(unknownMi).toMatchObject({
      vote_outcome: 'nobody_ran',
      holder_status: 'not_known',
      holder_person_key: null,
    });
  });

  it('enforces BSeatOutcomeSchema refinements for nobody_ran, vacant, and holdover', () => {
    expect(
      BSeatOutcomeSchema.safeParse({
        seat_label: null,
        vote_outcome: 'nobody_ran',
        holder_status: 'not_known',
        vote_date: '2026-11-03',
        proving_source_url: null,
        proving_quote: null,
        next_vote_date: null,
        next_vote_kind: null,
      }).success,
    ).toBe(false);

    expect(
      BSeatOutcomeSchema.safeParse({
        seat_label: null,
        vote_outcome: 'result_not_known',
        holder_status: 'vacant',
        vote_date: null,
        proving_source_url: null,
        proving_quote: null,
        next_vote_date: null,
        next_vote_kind: null,
      }).success,
    ).toBe(false);

    expect(
      BSeatOutcomeSchema.safeParse({
        seat_label: null,
        vote_outcome: 'nobody_ran',
        holder_status: 'holdover',
        vote_date: '2026-11-03',
        proving_source_url: SRC_FILING,
        proving_quote: 'Proved nobody ran',
        holdover_citation: null,
        next_vote_date: null,
        next_vote_kind: null,
      }).success,
    ).toBe(false);

    expect(
      BSeatOutcomeSchema.safeParse({
        seat_label: null,
        vote_outcome: 'nobody_ran',
        holder_status: 'holdover',
        vote_date: '2026-11-03',
        proving_source_url: SRC_FILING,
        proving_quote: 'Proved nobody ran',
        holdover_citation: 'ORC 3.01',
        next_vote_date: '2027-11-02',
        next_vote_kind: 'regular',
      }).success,
    ).toBe(true);
  });

  it('produces per-state and per-office-kind summary counts in deriveHolders', () => {
    const contestedOff = office('in-alpha-mayor', { office_type_id: 'mayor', term_years: 4 });
    const unopposedOff = office('in-berne-council', {
      office_type_id: 'city-council',
      term_years: 4,
    });
    const nobodyRanOff = office('in-gamma-clerk', {
      office_type_id: 'city-officer',
      term_years: 4,
    });
    const oldClerk = person('roster:in-gamma-clerk:morgan-hale', {
      name: 'Morgan Hale',
      first_name: 'Morgan',
      last_name: 'Hale',
      party: null,
    });

    const input: HoldersInput = {
      today: '2027-01-15',
      state: 'IN',
      offices: [contestedOff, unopposedOff, nobodyRanOff],
      elections: [election(nobodyRanOff.slug, '2027-11-02', { kind: 'general' })],
      results: [
        result(contestedOff.slug, '2026-11-03', {
          source_url: SRC_CERT,
          candidates: [
            { name: 'Alex Mercer', party: 'democratic', votes: 1200, winner: true },
            { name: 'Taylor Quinn', party: 'republican', votes: 950, winner: false },
          ],
        }),
        result(unopposedOff.slug, '2026-11-03', {
          source_url: SRC_CANCEL,
          contested: false,
          total_votes: null,
          winner_votes: null,
          margin_votes: null,
          no_vote: { seats: 1, law: 'IC 3-10-6-7.5', law_url: null },
          candidates: [{ name: 'Jordan Vale', party: null, votes: 0, winner: true }],
        }),
      ],
      resultsCheckedAt: CHECKED,
      datasetOf: () => 'fixture',
      holders: [holder(nobodyRanOff.slug, oldClerk.source_key, { since: '2023-01-01' })],
      people: new Map([[oldClerk.source_key, oldClerk]]),
      noCandidateProofByOffice: new Map([
        [
          nobodyRanOff.slug,
          {
            kind: 'printed_contest_no_name',
            voteDate: '2026-11-03',
            sourceUrl: SRC_FILING,
            quote: 'Gamma City Clerk — No Candidate Filed',
          },
        ],
      ]),
    };

    const out = deriveHolders(input);
    expect(out.seatOutcomes).toHaveLength(3);
    expect(out.seatStatusSummary.totals).toEqual({
      total: 3,
      vote_outcome: {
        contested: 1,
        one_candidate: 0,
        elected_without_vote: 1,
        won_by_write_in: 0,
        nobody_ran: 1,
        result_not_known: 0,
      },
      holder_status: {
        elected: 2,
        appointed: 0,
        holdover: 1,
        vacant: 0,
        not_known: 0,
      },
    });
    expect(out.seatStatusSummary.byState['IN']?.total).toBe(3);
    expect(
      out.seatStatusSummary.byOfficeKind['city-council']?.vote_outcome.elected_without_vote,
    ).toBe(1);
    expect(out.seatStatusSummary.byOfficeKind['city-officer']?.holder_status.holdover).toBe(1);

    // Direct helper check for multi-state aggregation.
    const multi = summarizeSeatOutcomes([
      ...out.seatOutcomes,
      {
        state: 'OH',
        officeKey: 'oh-sample-trustee',
        officeTypeId: 'township-board',
        outcome: resolveSeatVoteAndHolderStatus({
          state: 'OH',
          officeKey: 'oh-sample-trustee',
          officeTypeId: 'township-board',
          today: '2027-01-15',
          certifiedResult: result('oh-sample-trustee', '2025-11-04', {
            contested: false,
            candidates: [{ name: 'Casey Brooks', party: null, votes: 410, winner: true }],
          }),
        }),
      },
    ]);
    expect(multi.byState['OH']?.vote_outcome.one_candidate).toBe(1);
    expect(multi.totals.total).toBe(4);
  });
});
