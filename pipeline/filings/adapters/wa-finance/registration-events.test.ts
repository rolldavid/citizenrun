import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { expectNoPersonalData } from '../../../testing/filings.ts';
import { parseWaFinanceCampaignCsv } from './adapter.ts';
import type { WaFinanceCampaignRecord } from './adapter.ts';
import {
  WA_FINANCE_AUTHORITY_ID,
  buildWaFinanceCampaignScopeKey,
  emptyWaFinanceLedger,
  joinWaFinanceToBallotEvidence,
  replayWaFinanceCsvSnapshot,
  replayWaFinanceRegistrationEvents,
  resolveWaFinanceTarget,
  toEarlyCandidacyEvidenceRecords,
} from './registration-events.ts';
import type { DirectBallotEvidence, WaFinanceOfficeTarget } from './registration-events.ts';
import { waFinanceParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';

const FIXTURE = readFileSync(
  join(import.meta.dirname, '__fixtures__', 'wa-finance-2026-12-27.csv'),
);

const WA_OFFICE_TARGETS: readonly WaFinanceOfficeTarget[] = [
  // Single-seat 2027 mayors
  {
    watchKey: 'wa-mount-vernon-city-mayor',
    slug: 'wa-mount-vernon-city-mayor',
    title: 'Mount Vernon city Mayor',
    officeTypeId: 'mayor',
    jurisdictionKey: 'census:wa-mount-vernon',
    jurisdictionName: 'Mount Vernon city',
    countyName: 'SKAGIT',
    districtKey: 'tiger:place:5347560',
    seats: 1,
    placeholder: false,
  },
  {
    watchKey: 'wa-renton-city-mayor',
    slug: 'wa-renton-city-mayor',
    title: 'Renton city Mayor',
    officeTypeId: 'mayor',
    jurisdictionKey: 'census:wa-renton',
    jurisdictionName: 'Renton city',
    countyName: 'KING',
    districtKey: 'tiger:place:5357745',
    seats: 1,
    placeholder: false,
  },
  {
    watchKey: 'wa-spokane-city-mayor',
    slug: 'wa-spokane-city-mayor',
    title: 'Spokane city Mayor',
    officeTypeId: 'mayor',
    jurisdictionKey: 'census:205599',
    jurisdictionName: 'Spokane city',
    countyName: 'SPOKANE',
    districtKey: 'tiger:place:5367000',
    seats: 1,
    placeholder: false,
  },
  {
    watchKey: 'wa-darrington-town-mayor',
    slug: 'wa-darrington-town-mayor',
    title: 'Darrington town Mayor',
    officeTypeId: 'mayor',
    jurisdictionKey: 'census:205596',
    jurisdictionName: 'Darrington town',
    countyName: 'SNOHOMISH',
    districtKey: 'tiger:place:5316690',
    seats: 1,
    placeholder: false,
  },
  // Single council slug (position review, pool review, boundary review)
  {
    watchKey: 'wa-lynnwood-city-council-member',
    slug: 'wa-lynnwood-city-council-member',
    title: 'Lynnwood city Council Member',
    officeTypeId: 'city-council',
    jurisdictionKey: 'census:202760',
    jurisdictionName: 'Lynnwood city',
    countyName: 'SNOHOMISH',
    districtKey: 'tiger:place:5340840',
    seats: 7,
    placeholder: false,
  },
  {
    watchKey: 'wa-spokane-valley-city-council-member',
    slug: 'wa-spokane-valley-city-council-member',
    title: 'Spokane Valley city Council Member',
    officeTypeId: 'city-council',
    jurisdictionKey: 'census:wa-spokane-valley',
    jurisdictionName: 'Spokane Valley city',
    countyName: 'SPOKANE',
    districtKey: 'tiger:place:5367167',
    seats: 7,
    placeholder: false,
  },
  {
    watchKey: 'wa-bothell-city-council-member',
    slug: 'wa-bothell-city-council-member',
    title: 'Bothell city Council Member',
    officeTypeId: 'city-council',
    jurisdictionKey: 'census:wa-bothell',
    jurisdictionName: 'Bothell city',
    countyName: 'KING',
    districtKey: 'tiger:place:5307380',
    seats: 7,
    placeholder: false,
  },
  {
    watchKey: 'wa-auburn-city-council-member',
    slug: 'wa-auburn-city-council-member',
    title: 'Auburn city Council Member',
    officeTypeId: 'city-council',
    jurisdictionKey: 'census:wa-auburn',
    jurisdictionName: 'Auburn city',
    countyName: 'KING',
    districtKey: 'tiger:place:5303180',
    seats: 7,
    placeholder: false,
  },
  // Ambiguous multi-office council groups (undated Washington duplicate-title & multi-seat councils)
  {
    watchKey: 'wa-everett-city-council-member',
    slug: 'wa-everett-city-council-member',
    title: 'Everett city Council Member',
    officeTypeId: 'city-council',
    jurisdictionKey: 'census:wa-everett',
    jurisdictionName: 'Everett city',
    countyName: 'SNOHOMISH',
    districtKey: 'tiger:place:5322640',
    seats: 5,
    placeholder: false,
    nextElectionDate: null,
  },
  {
    watchKey: 'wa-everett-city-council-member-2',
    slug: 'wa-everett-city-council-member-2',
    title: 'Everett city Council Member',
    officeTypeId: 'city-council',
    jurisdictionKey: 'census:wa-everett',
    jurisdictionName: 'Everett city',
    countyName: 'SNOHOMISH',
    districtKey: 'tiger:place:5322640',
    seats: 2,
    placeholder: false,
    nextElectionDate: null,
  },
  {
    watchKey: 'wa-seattle-city-council-member',
    slug: 'wa-seattle-city-council-member',
    title: 'Seattle city Council Member',
    officeTypeId: 'city-council',
    jurisdictionKey: 'census:wa-seattle',
    jurisdictionName: 'Seattle city',
    countyName: 'KING',
    districtKey: 'tiger:place:5363000',
    seats: 7,
    placeholder: false,
    nextElectionDate: null,
  },
  {
    watchKey: 'wa-seattle-city-council-member-2',
    slug: 'wa-seattle-city-council-member-2',
    title: 'Seattle city Council Member',
    officeTypeId: 'city-council',
    jurisdictionKey: 'census:wa-seattle',
    jurisdictionName: 'Seattle city',
    countyName: 'KING',
    districtKey: 'tiger:place:5363000',
    seats: 2,
    placeholder: false,
    nextElectionDate: null,
  },
  {
    watchKey: 'wa-vancouver-city-council-member',
    slug: 'wa-vancouver-city-council-member',
    title: 'Vancouver city Council Member',
    officeTypeId: 'city-council',
    jurisdictionKey: 'census:wa-vancouver',
    jurisdictionName: 'Vancouver city',
    countyName: 'CLARK',
    districtKey: 'tiger:place:5374060',
    seats: 6,
    placeholder: false,
    nextElectionDate: null,
  },
  {
    watchKey: 'wa-vancouver-city-council-member-2',
    slug: 'wa-vancouver-city-council-member-2',
    title: 'Vancouver city Council Member',
    officeTypeId: 'city-council',
    jurisdictionKey: 'census:wa-vancouver',
    jurisdictionName: 'Vancouver city',
    countyName: 'CLARK',
    districtKey: 'tiger:place:5374060',
    seats: 1,
    placeholder: false,
    nextElectionDate: null,
  },
  {
    watchKey: 'wa-tacoma-city-council-member-at-large',
    slug: 'wa-tacoma-city-council-member-at-large',
    title: 'Tacoma city Council Member, At-Large',
    officeTypeId: 'city-council',
    jurisdictionKey: 'census:wa-tacoma',
    jurisdictionName: 'Tacoma city',
    countyName: 'PIERCE',
    districtKey: 'tiger:place:5370000',
    seats: 3,
    placeholder: false,
    nextElectionDate: null,
  },
  {
    watchKey: 'wa-tacoma-city-council-member-district-1',
    slug: 'wa-tacoma-city-council-member-district-1',
    title: 'Tacoma city Council Member, District 1',
    officeTypeId: 'city-council',
    jurisdictionKey: 'census:wa-tacoma',
    jurisdictionName: 'Tacoma city',
    countyName: 'PIERCE',
    districtKey: 'ward:5370000:district-1',
    seats: 1,
    placeholder: false,
    nextElectionDate: null,
  },
  {
    watchKey: 'wa-spokane-city-council-member-district-3-position-1',
    slug: 'wa-spokane-city-council-member-district-3-position-1',
    title: 'Spokane city Council Member, District 3, Position 1',
    officeTypeId: 'city-council',
    jurisdictionKey: 'census:205599',
    jurisdictionName: 'Spokane city',
    countyName: 'SPOKANE',
    districtKey: 'ward:5367000:district-3',
    seats: 1,
    placeholder: false,
    nextElectionDate: null,
  },
  {
    watchKey: 'wa-spokane-city-council-member-district-3-position-2',
    slug: 'wa-spokane-city-council-member-district-3-position-2',
    title: 'Spokane city Council Member, District 3, Position 2',
    officeTypeId: 'city-council',
    jurisdictionKey: 'census:205599',
    jurisdictionName: 'Spokane city',
    countyName: 'SPOKANE',
    districtKey: 'ward:5367000:district-3',
    seats: 1,
    placeholder: false,
    nextElectionDate: null,
  },
];

describe('Washington finance independent registration, declaration, and exit events', () => {
  it('replays the saved 41-row fixture cleanly and emits zero changes on second replay', () => {
    const first = replayWaFinanceCsvSnapshot({
      raw: FIXTURE,
      editionId: 'wa-pdc-2026-12-27',
      observedAt: '2026-12-27T13:11:00.000Z',
      parse: waFinanceParseContext,
      officeTargets: WA_OFFICE_TARGETS,
    });

    expect(first.changed).toBe(true);
    expect(first.counts.campaignsProcessed).toBe(41);
    expect(first.counts.newCampaigns).toBe(41);
    expect(first.counts.registered).toBe(37);
    expect(first.counts.declared).toBe(12);
    expect(first.counts.declarationsWithoutRegistration).toBe(3);
    expect(first.counts.withdrew).toBe(3);
    expect(first.counts.discontinued).toBe(1);
    expect(first.counts.undatedExits).toBe(2);
    expect(first.counts.missingDateCampaigns).toBe(1);
    expect(first.counts.personalDataRejected).toBe(0);
    expect(first.counts.errors).toBe(0);
    expectNoPersonalData(first.state.events);
    expectNoPersonalData(first.state.reviews);

    // Every emitted event strictly refuses ballot promotion and party derivation.
    for (const event of first.state.events) {
      expect(event.creates_ballot_status).toBe(false);
      expect(event.derives_party).toBe(false);
      expect(event.removes_from_ballot).toBe(false);
      expect('party' in event).toBe(false);
    }

    // Identical second replay emits 0 new events, 0 reviews, 0 missing-date statuses, 0 changes.
    const second = replayWaFinanceCsvSnapshot({
      raw: FIXTURE,
      priorState: first.state,
      editionId: 'wa-pdc-2026-12-28',
      observedAt: '2026-12-28T13:11:00.000Z',
      parse: waFinanceParseContext,
      officeTargets: WA_OFFICE_TARGETS,
    });
    expect(second.changed).toBe(false);
    expect(second.newEvents).toHaveLength(0);
    expect(second.newMissingDateStatuses).toHaveLength(0);
    expect(second.newReviews).toHaveLength(0);
    expect(second.state.events).toHaveLength(first.state.events.length);

    // Empty snapshot never deletes or withdraws prior campaigns.
    const emptyReplay = replayWaFinanceRegistrationEvents({
      records: [],
      priorState: first.state,
      editionId: 'wa-pdc-2026-12-29',
      observedAt: '2026-12-29T13:11:00.000Z',
      parse: waFinanceParseContext,
      officeTargets: WA_OFFICE_TARGETS,
    });
    expect(emptyReplay.changed).toBe(false);
    expect(emptyReplay.state.campaigns.size).toBe(41);
    expect(emptyReplay.state.events).toHaveLength(first.state.events.length);
  });

  it('preserves both distinct 2027 mayor entrants for Renton and Spokane plus Mount Vernon early registration', () => {
    const replay = replayWaFinanceCsvSnapshot({
      raw: FIXTURE,
      editionId: 'wa-pdc-2026-12-27',
      observedAt: '2026-12-27T13:11:00.000Z',
      officeTargets: WA_OFFICE_TARGETS,
    });

    const rentonMayors = [...replay.state.campaigns.values()].filter(
      (head) => head.cycle === '2027' && head.watch_key === 'wa-renton-city-mayor',
    );
    const spokaneMayors = [...replay.state.campaigns.values()].filter(
      (head) => head.cycle === '2027' && head.watch_key === 'wa-spokane-city-mayor',
    );
    const mountVernon = [...replay.state.campaigns.values()].filter(
      (head) => head.cycle === '2027' && head.watch_key === 'wa-mount-vernon-city-mayor',
    );

    expect(rentonMayors.map((head) => head.candidacy_id).sort()).toEqual(['3395899', '3397340']);
    expect(spokaneMayors.map((head) => head.candidacy_id).sort()).toEqual(['3296678', '3397445']);
    expect(mountVernon).toHaveLength(1);
    expect(mountVernon[0]?.dates.registered).toBe('2024-01-08');
    expect(mountVernon[0]?.dates.declared).toBeNull();
  });

  it('keeps two distinct races for the same person separate and never merges across offices', () => {
    const replay = replayWaFinanceCsvSnapshot({
      raw: FIXTURE,
      editionId: 'wa-pdc-2026-12-27',
      observedAt: '2026-12-27T13:11:00.000Z',
      parse: waFinanceParseContext,
      officeTargets: WA_OFFICE_TARGETS,
    });

    const ld26Senate = replay.state.campaigns.get(
      buildWaFinanceCampaignScopeKey({
        authorityId: WA_FINANCE_AUTHORITY_ID,
        state: 'WA',
        cycle: 2026,
        candidacyId: '3320388',
      }),
    );
    const ld26House = replay.state.campaigns.get(
      buildWaFinanceCampaignScopeKey({
        authorityId: WA_FINANCE_AUTHORITY_ID,
        state: 'WA',
        cycle: 2026,
        candidacyId: '3390978',
      }),
    );

    expect(ld26Senate).toBeDefined();
    expect(ld26House).toBeDefined();
    expect(ld26Senate?.candidate_label).toBe(ld26House?.candidate_label);
    expect(ld26Senate?.candidacy_key).not.toBe(ld26House?.candidacy_key);
    expect(ld26Senate?.target.office).toBe('STATE SENATOR');
    expect(ld26Senate?.dates.discontinued).toBe('2025-03-27');
    expect(ld26House?.target.office).toBe('STATE REPRESENTATIVE');
    expect(ld26House?.dates.discontinued).toBeNull();
    expect(ld26House?.dates.declared).toBe('2026-05-04');
  });

  it('handles out-of-order declaration-before-registration, administrative updated_at churn, date corrections, and target reassignment', () => {
    const parsed = parseWaFinanceCampaignCsv(FIXTURE);
    const decFirst = parsed.records.find(
      (record) =>
        record.dates.registered !== null &&
        record.dates.declared !== null &&
        record.dates.declared < record.dates.registered,
    );
    expect(decFirst).toBeDefined();
    if (decFirst === undefined) {
      throw new Error('expected a declaration-before-registration sample in the fixture');
    }
    const sample = decFirst;

    // Step 1: Declaration arrives first without a registration date.
    const step1 = replayWaFinanceRegistrationEvents({
      records: [{ ...sample, dates: { ...sample.dates, registered: null } }],
      priorState: emptyWaFinanceLedger(),
      editionId: 'ed-1',
      observedAt: '2026-05-07T00:00:00.000Z',
      officeTargets: WA_OFFICE_TARGETS,
    });
    expect(step1.counts.declared).toBe(1);
    expect(step1.counts.registered).toBe(0);
    expect(step1.counts.declarationsWithoutRegistration).toBe(1);

    // Step 2: Later registration arrives -> appends registered WITHOUT rolling back declared.
    const step2 = replayWaFinanceRegistrationEvents({
      records: [sample],
      priorState: step1.state,
      editionId: 'ed-2',
      observedAt: '2026-05-20T00:00:00.000Z',
      officeTargets: WA_OFFICE_TARGETS,
    });
    expect(step2.counts.registered).toBe(1);
    expect(step2.counts.declared).toBe(0);
    const head = [...step2.state.campaigns.values()][0];
    expect(head).toBeDefined();
    expect(head?.dates.declared).toBe(sample.dates.declared);
    expect(head?.dates.registered).toBe(sample.dates.registered);
    expect(step2.state.events).toHaveLength(2);

    // Step 3: Post-election administrative edit changing only updated_at emits zero changes.
    const step3 = replayWaFinanceRegistrationEvents({
      records: [{ ...sample, updatedAt: '2026-12-20T09:00:00.000Z' }],
      priorState: step2.state,
      editionId: 'ed-3',
      observedAt: '2026-12-20T10:00:00.000Z',
      officeTargets: WA_OFFICE_TARGETS,
    });
    expect(step3.changed).toBe(false);
    expect(step3.newEvents).toHaveLength(0);

    // Step 4: Corrected declared date retains prior revision and opens date_correction_review.
    const step4 = replayWaFinanceRegistrationEvents({
      records: [{ ...sample, dates: { ...sample.dates, declared: '2026-05-08' } }],
      priorState: step3.state,
      editionId: 'ed-4',
      observedAt: '2026-12-21T10:00:00.000Z',
      officeTargets: WA_OFFICE_TARGETS,
    });
    expect(step4.counts.dateCorrectionReviews).toBe(1);
    expect(step4.newEvents).toHaveLength(1);
    expect(step4.newEvents[0]?.revision).toBe(2);
    expect(step4.state.events.filter((e) => e.event_kind === 'declared')).toHaveLength(2);

    // Step 5: Changed jurisdiction/office NEVER moves the campaign; opens reassignment_review and
    // enqueues both old and new affected watch keys.
    const step5 = replayWaFinanceRegistrationEvents({
      records: [
        {
          ...sample,
          office: 'MAYOR',
          jurisdiction: 'CITY OF RENTON',
          jurisdictionCounty: 'KING',
        },
      ],
      priorState: step4.state,
      editionId: 'ed-5',
      observedAt: '2026-12-22T10:00:00.000Z',
      officeTargets: WA_OFFICE_TARGETS,
    });
    expect(step5.counts.reassignmentReviews).toBe(1);
    expect(step5.newEvents).toHaveLength(0);
    expect([...step5.state.campaigns.values()][0]?.target.office).toBe(sample.office);
    expect(step5.newlyQueuedWatchKeys).toContain('wa-renton-city-mayor');
  });

  it('preserves undated discontinuations and missing-date rows without inventing dates from updated_at', () => {
    const replay = replayWaFinanceCsvSnapshot({
      raw: FIXTURE,
      editionId: 'wa-pdc-2026-12-27',
      observedAt: '2026-12-27T13:11:00.000Z',
      officeTargets: WA_OFFICE_TARGETS,
    });

    const undatedExits = replay.state.missingDateStatuses.filter(
      (item) => item.kind === 'undated_exit',
    );
    expect(undatedExits.map((item) => item.candidacy_id).sort()).toEqual(['3391223', '3391334']);
    for (const item of undatedExits) {
      expect(item.invented_date).toBe(false);
      expect(item.status_label).toBe('Candidate discontinued campaign');
      // Must NOT have fabricated a discontinued event for either campaign.
      expect(
        replay.state.events.filter(
          (event) =>
            event.candidacy_id === item.candidacy_id && event.event_kind === 'discontinued',
        ),
      ).toHaveLength(0);
    }

    const missingDates = replay.state.missingDateStatuses.filter(
      (item) => item.kind === 'missing_dates',
    );
    expect(missingDates.map((item) => item.candidacy_id)).toEqual(['3391590']);
    expect(missingDates[0]?.invented_date).toBe(false);
  });

  it('keeps ambiguous WA council campaigns as one registration event with possible_watch_keys and requires position proof', () => {
    const replay = replayWaFinanceCsvSnapshot({
      raw: FIXTURE,
      editionId: 'wa-pdc-2026-12-27',
      observedAt: '2026-12-27T13:11:00.000Z',
      officeTargets: WA_OFFICE_TARGETS,
    });

    // Ambiguous multi-office council campaigns: Everett, Tacoma (x2), Vancouver, Seattle, Spokane (6 in fixture).
    const ambiguousHeads = [...replay.state.campaigns.values()].filter(
      (head) => head.scope_decision === 'council_review_only',
    );
    expect(ambiguousHeads.map((head) => head.candidacy_id).sort()).toEqual([
      '3253695',
      '3279411',
      '3391549',
      '3395959',
      '3396133',
      '3397316',
    ]);
    for (const head of ambiguousHeads) {
      expect(head.watch_key).toBeNull();
      expect(head.possible_watch_keys.length).toBeGreaterThanOrEqual(2);
      expect(head.requires_position_proof).toBe(true);
      // Never attached twice: exactly one registered event per campaign.
      const events = replay.state.events.filter(
        (event) => event.candidacy_id === head.candidacy_id && event.event_kind === 'registered',
      );
      expect(events).toHaveLength(1);
    }

    // Negative control: Tacoma stays ambiguous across all Tacoma modeled council offices.
    const tacoma = ambiguousHeads.find((head) => head.candidacy_id === '3279411');
    expect(tacoma?.possible_watch_keys).toEqual([
      'wa-tacoma-city-council-member-at-large',
      'wa-tacoma-city-council-member-district-1',
    ]);

    // Boundary review (Bothell *, Auburn *), position review (Lynnwood pos 4), pool review (Spokane Valley).
    const byId = new Map([...replay.state.campaigns.values()].map((h) => [h.candidacy_id, h]));
    expect(byId.get('3253712')?.scope_decision).toBe('boundary_review');
    expect(byId.get('3382145')?.scope_decision).toBe('boundary_review');
    expect(byId.get('3253683')?.scope_decision).toBe('position_review');
    expect(byId.get('3253697')?.scope_decision).toBe('pool_review');

    // Positive discriminator: two duplicate-title council rows with distinct verified next election cycles.
    const lanarkTargets: WaFinanceOfficeTarget[] = [
      {
        watchKey: 'il-lanark-ward-1-2027',
        slug: 'il-lanark-ward-1-2027',
        title: 'Lanark city Council Member',
        officeTypeId: 'city-council',
        jurisdictionKey: 'census:il-lanark',
        jurisdictionName: 'Lanark city',
        countyName: 'CARROLL',
        districtKey: 'ward:1741859:ward-1',
        seats: 1,
        placeholder: false,
        nextElectionDate: '2027-04-06',
      },
      {
        watchKey: 'il-lanark-ward-1-2029',
        slug: 'il-lanark-ward-1-2029',
        title: 'Lanark city Council Member',
        officeTypeId: 'city-council',
        jurisdictionKey: 'census:il-lanark',
        jurisdictionName: 'Lanark city',
        countyName: 'CARROLL',
        districtKey: 'ward:1741859:ward-1',
        seats: 1,
        placeholder: false,
        nextElectionDate: '2029-04-03',
      },
    ];
    const lanarkRecord: WaFinanceCampaignRecord = {
      sourceRecordId: 'ca-2027-9999991',
      candidacyId: '9999991',
      name: 'Fixture Candidate',
      office: 'CITY COUNCIL MEMBER',
      jurisdiction: 'CITY OF LANARK',
      jurisdictionType: 'Local',
      jurisdictionCounty: 'CARROLL',
      legislativeDistrict: null,
      position: '1',
      electionYear: 2027,
      electionDate: '2027-04-06',
      statusLabel: 'Candidate registered',
      dates: {
        registered: '2026-12-01',
        declared: null,
        withdrew: null,
        discontinued: null,
      },
      sourceUrl: 'https://my.pdc.wa.gov/registration/public/-/#/public/registration/1',
      updatedAt: '2026-12-01T00:00:00.000Z',
    };
    const discriminated = resolveWaFinanceTarget(lanarkRecord, { officeTargets: lanarkTargets });
    expect(discriminated.watchKey).toBe('il-lanark-ward-1-2027');
    expect(discriminated.requiresPositionProof).toBe(true);
    expect(discriminated.scopeDecision).toBe('position_review');
  });

  it('joins to a ballot ONLY on direct election-authority evidence and projects valid shared early evidence records', () => {
    const replay = replayWaFinanceCsvSnapshot({
      raw: FIXTURE,
      editionId: 'wa-pdc-2026-12-27',
      observedAt: '2026-12-27T13:11:00.000Z',
      parse: waFinanceParseContext,
      officeTargets: WA_OFFICE_TARGETS,
    });

    const ballotEvidence: DirectBallotEvidence[] = [
      // Valid direct election-authority filing (exact candidacy_id)
      {
        authority_id: 'wa-sos',
        source_channel: 'election_authority',
        cycle: '2027',
        contest_id: 'votewa-2027-spokane-mayor',
        watch_key: 'wa-spokane-city-mayor',
        authority_candidate_id: 'votewa-cand-1',
        candidacy_id: '3296678',
        ballot_status: 'filed',
        ballot_party: null,
        effective_date: '2027-05-17',
        edition_id: 'votewa-2027-05-18',
      },
      // Valid direct election-authority filing matched only via reviewed identity link
      {
        authority_id: 'wa-sos',
        source_channel: 'election_authority',
        cycle: '2027',
        contest_id: 'votewa-2027-renton-mayor',
        watch_key: 'wa-renton-city-mayor',
        authority_candidate_id: 'votewa-cand-2',
        candidacy_id: null,
        ballot_status: 'qualified',
        ballot_party: null,
        effective_date: '2027-05-20',
        edition_id: 'votewa-2027-05-21',
      },
      // Non-ballot committee source attempt MUST be blocked
      {
        authority_id: 'wa-pdc',
        source_channel: 'committee_filing',
        cycle: '2027',
        contest_id: 'pdc-fake',
        watch_key: 'wa-renton-city-mayor',
        authority_candidate_id: 'pdc-3397340',
        candidacy_id: '3397340',
        ballot_status: 'filed',
        ballot_party: 'democratic',
        effective_date: '2026-12-01',
        edition_id: 'wa-pdc-2026-12-27',
      },
    ];

    const rentonScope = buildWaFinanceCampaignScopeKey({
      authorityId: WA_FINANCE_AUTHORITY_ID,
      state: 'WA',
      cycle: 2027,
      candidacyId: '3395899',
    });

    const joined = joinWaFinanceToBallotEvidence({
      state: replay.state,
      ballotEvidence,
      reviewedLinks: [
        {
          campaignScopeKey: rentonScope,
          authorityCandidateId: 'votewa-cand-2',
          contestId: 'votewa-2027-renton-mayor',
          watchKey: 'wa-renton-city-mayor',
          reviewedAt: '2027-05-21T00:00:00.000Z',
        },
      ],
    });

    expect(joined.blockedEvidenceCount).toBe(1);
    const byId = new Map(joined.joins.map((j) => [j.candidacy_id, j]));
    expect(byId.get('3296678')).toMatchObject({
      join_status: 'joined_by_exact_id',
      ballot_status: 'filed',
      ballot_authority_id: 'wa-sos',
      removed_by_pdc_discontinuation: false,
    });
    expect(byId.get('3395899')).toMatchObject({
      join_status: 'joined_by_reviewed_link',
      ballot_status: 'qualified',
      ballot_authority_id: 'wa-sos',
      removed_by_pdc_discontinuation: false,
    });
    // Blocked committee filing must leave 3397340 strictly as early_registration_only with null party.
    expect(byId.get('3397340')).toMatchObject({
      join_status: 'early_registration_only',
      ballot_status: null,
      ballot_party: null,
    });

    // Shared early-evidence bridge produces strictly valid EarlyCandidacyEvidenceRecord items.
    const earlyRecords = toEarlyCandidacyEvidenceRecords(replay.state.events);
    expect(earlyRecords.length).toBeGreaterThan(0);
    for (const rec of earlyRecords) {
      expect(rec.creates_ballot_status).toBe(false);
      expect(rec.counts_as_filed).toBe(false);
      expect(rec.source_channel).toBe('finance_registry');
    }
  });

  it('quarantines personal contact data and rejects mismatched cycle or missing candidacy_id', () => {
    const base: WaFinanceCampaignRecord = {
      sourceRecordId: 'ca-2027-9000001',
      candidacyId: '9000001',
      name: 'Fixture Candidate',
      office: 'MAYOR',
      jurisdiction: 'CITY OF RENTON',
      jurisdictionType: 'Local',
      jurisdictionCounty: 'KING',
      legislativeDistrict: null,
      position: null,
      electionYear: 2027,
      electionDate: '2027-11-02',
      statusLabel: 'Candidate registered',
      dates: {
        registered: '2026-12-01',
        declared: null,
        withdrew: null,
        discontinued: null,
      },
      sourceUrl: 'https://my.pdc.wa.gov/registration/public/-/#/public/registration/1',
      updatedAt: '2026-12-01T00:00:00.000Z',
    };

    const result = replayWaFinanceRegistrationEvents({
      records: [
        {
          ...base,
          sourceRecordId: 'ca-2027-9000001',
          name: 'Fixture Candidate person@example.org',
        },
        { ...base, sourceRecordId: 'ca-2027-9000002', candidacyId: null },
        { ...base, sourceRecordId: 'ca-2027-9000003', electionDate: '2028-11-07' },
      ],
      editionId: 'ed-guard',
      observedAt: '2026-12-27T13:11:00.000Z',
      officeTargets: WA_OFFICE_TARGETS,
    });

    expect(result.counts.personalDataRejected).toBe(1);
    expect(result.state.events).toHaveLength(0);
    expect(result.newReviews.map((r) => r.kind).sort()).toEqual([
      'cycle_mismatch',
      'missing_candidacy_id',
      'personal_data_rejected',
    ]);
    expect(JSON.stringify(result)).not.toContain('person@example.org');
  });
});
