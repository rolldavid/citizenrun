import { describe, expect, it } from 'vitest';
import { upsertOfficeWatch } from '../stages/derive/office-watch.ts';
import type { OfficeWatchOfficeInput, OfficeWatchRecord } from '../stages/derive/office-watch.ts';
import { buildOfficeCoverage } from './office-coverage.ts';
import type {
  CoverageContestInput,
  CoverageTrackInput,
  FilingRegistryEntryInput,
  OfficeCoverageRecord,
} from './office-coverage.ts';
import {
  ALL_CANDIDACY_EVENT_KINDS,
  EARLY_EVIDENCE_KINDS,
  EXPLICIT_STATUS_EVENT_KINDS,
  appendCandidacyObservations,
  containsPersonalContact,
  evaluateRegistrationPolicy,
  fanOutWatchedPageChanges,
  reconcileCandidacyEdition,
  verifyRegistrationEventsInvariants,
} from './registration-events.ts';
import type {
  CandidacyObservationInput,
  RegistrationPolicyDecision,
  RegistrationPolicyFact,
  RegistrationPolicyPrior,
  WatchedSiteScopeBinding,
} from './registration-events.ts';
import { buildWatchedSnapshotPointer, toPublicRegistrationPageChange } from './watched.ts';
import type { WatchedSnapshotPointer } from './watched.ts';

const NOW = '2027-01-10T15:00:00.000Z';
const TODAY = '2027-01-10';
const HASH_A = 'a'.repeat(64);
const HASH_B = 'b'.repeat(64);
const HASH_C = 'c'.repeat(64);
const HASH_D = 'd'.repeat(64);

function makeWatch(office: OfficeWatchOfficeInput): OfficeWatchRecord {
  const result = upsertOfficeWatch({
    now: NOW,
    today: TODAY,
    offices: [office],
  });
  const record = result.records[0];
  if (record === undefined) {
    throw new Error('expected watch record');
  }
  return record;
}

function buildCoverageFixture(input: {
  readonly watches: readonly OfficeWatchRecord[];
  readonly contests?: readonly CoverageContestInput[];
  readonly tracks?: readonly CoverageTrackInput[];
  readonly registryEntries?: readonly FilingRegistryEntryInput[];
}): readonly OfficeCoverageRecord[] {
  return buildOfficeCoverage({
    now: NOW,
    localDay: TODAY,
    watchRecords: input.watches,
    contests: input.contests,
    tracks: input.tracks,
    registryEntries: input.registryEntries,
  }).records;
}

function makePointer(overrides: {
  readonly state?: string;
  readonly site_key?: string;
  readonly category?: 'election_authority' | 'finance_agency' | 'unit';
  readonly page_kind?: 'candidate_list_page' | 'finance' | 'notice';
  readonly kind?: 'new' | 'changed' | 'gone';
  readonly url?: string;
  readonly host?: string;
  readonly change_sha256?: string | null;
  readonly text_sha256?: string | null;
  readonly observed_at?: string;
}): WatchedSnapshotPointer {
  const url = overrides.url ?? 'https://www.macoupinvotes.example.test/2027/candidates';
  const host = overrides.host ?? new URL(url).hostname;
  const kind = overrides.kind ?? 'changed';
  const pointer = buildWatchedSnapshotPointer({
    url,
    host,
    state: overrides.state ?? 'IL',
    site_key: overrides.site_key ?? 'election_authority:il-macoupin-clerk',
    category: overrides.category ?? 'election_authority',
    page_kind: overrides.page_kind ?? 'candidate_list_page',
    kind,
    previous_change_sha256: kind === 'new' ? null : HASH_A,
    change_sha256: kind === 'gone' ? null : (overrides.change_sha256 ?? HASH_B),
    text_sha256: kind === 'gone' ? null : (overrides.text_sha256 ?? HASH_C),
    observed_at: overrides.observed_at ?? '2027-01-10T08:00:00.000Z',
    previous_checked_at: kind === 'new' ? null : '2027-01-09T08:00:00.000Z',
  });
  if (pointer === null) {
    throw new Error('expected non-null snapshot pointer');
  }
  return pointer;
}

describe('evaluateRegistrationPolicy (reference policy test matrix)', () => {
  const prior: RegistrationPolicyPrior = {
    unit: 'a',
    office: 'o',
    division: '3',
    type: 'board',
    election: 'e',
    term: 'full',
    phase: 'primary',
    partyTrack: 'p',
    actor: 'x',
    value: 'filed',
    printedAt: 1,
  };

  const base: RegistrationPolicyFact = {
    ...prior,
    source: 's',
    campaign: 'c',
    cycle: 2027,
    official: true,
    rights: true,
    evidence: true,
    match: true,
    scopeChecked: true,
    observedAt: 5,
    printedAt: 4,
    track: 'candidate',
    event: 'filed',
    explicit: true,
  };

  function check(
    change: Partial<RegistrationPolicyFact>,
    expected: RegistrationPolicyDecision,
    source: RegistrationPolicyFact = base,
  ): void {
    expect(evaluateRegistrationPolicy(prior, { ...source, ...change }, 6)).toBe(expected);
  }

  it('replays every quarantine, contest-resolution, retention, early-signal, conflict, refusal, and holder rule', () => {
    for (const key of [
      'unit',
      'office',
      'division',
      'type',
      'rights',
      'scopeChecked',
      'official',
      'match',
      'evidence',
    ] as const) {
      check({ [key]: null }, 'quarantine');
    }

    for (const key of ['term', 'phase', 'partyTrack', 'election'] as const) {
      check({ [key]: 'other' }, 'resolve contest');
    }

    for (const event of [
      'partial',
      'gone',
      'unchanged',
      'empty',
      'missing',
      'redacted',
      'pagination_failed',
    ]) {
      check({ event }, 'retain proof and inspect');
    }

    for (const event of ['committee', 'intent', 'finance registration', 'registered']) {
      check({ event }, 'separate early signal');
    }

    for (const event of ['announced', 'committee_renewal']) {
      check({ event }, 'lead only');
    }

    for (const event of [
      'filed',
      'qualified',
      'ballot',
      'ballot_listed',
      'write-in',
      'write_in',
      'amended',
      'withdrawn',
      'withdrew',
      'removed',
      'disqualified',
      'reinstated',
      'cancelled',
    ]) {
      check({ event }, 'append candidate observation');
    }

    check({ event: 'withdrawn', explicit: false }, 'lead only');
    check({ printedAt: 0 }, 'hold for comparison');
    check({ printedAt: 1, value: 'withdrawn' }, 'resolve conflict');
    check({ event: 'refused' }, 'stop host and switch publisher');
    check({ event: 'refused', evidence: false }, 'stop host and switch publisher');

    // Early finance registration does not require a scheduled election or phase.
    check(
      { event: 'finance registration', actor: 'y', phase: null, election: null },
      'separate early signal',
    );
    check({ event: 'committee', campaign: null }, 'lead only');

    // Different actor filing opens a separate candidacy; withdrawal against another actor resolves contest.
    check({ event: 'filed', actor: 'y' }, 'open separate candidacy');
    check({ event: 'withdrawn', actor: 'y' }, 'resolve contest');

    // Holder, vacancy, and midnight-promotion gates.
    const winner: RegistrationPolicyFact = {
      ...base,
      track: 'holder',
      event: 'winner',
      certified: true,
      electedOffice: true,
      seatResolved: true,
      qualified: true,
      effective: 6,
    };
    const holderCases: readonly [Partial<RegistrationPolicyFact>, RegistrationPolicyDecision][] = [
      [{}, 'renew term'],
      [{ actor: 'y' }, 'change only this seat'],
      [{ qualified: false }, 'winner pending'],
      [{ effective: 7 }, 'winner pending'],
      [{ event: 'vacancy' }, 'record vacancy'],
      [{ certified: false }, 'hold'],
      [{ seatResolved: false }, 'quarantine'],
      [{ electedOffice: false }, 'quarantine'],
    ];
    for (const [change, expected] of holderCases) {
      check(change, expected, winner);
    }

    // Future timestamps quarantine.
    check({ observedAt: 7 }, 'quarantine');
    check({ printedAt: 7 }, 'quarantine');
  });
});

describe('fanOutWatchedPageChanges', () => {
  it('resolves host-only public reports via snapshot pointers, fans out to all dependent offices, preserves two same-day host events, and is idempotent on replay', () => {
    const carlinvilleWatch = makeWatch({
      state: 'IL',
      slug: 'il-carlinville-cusd-1-board-of-education',
      title: 'Board of Education',
      jurisdiction_key: 'census:179058',
      office_type_id: 'school-board-member',
      district_key: 'tiger:unsd:1708430',
      seats: 7,
      seat_structure: 'at_large_pool',
    });
    const gillespieWatch = makeWatch({
      state: 'IL',
      slug: 'il-gillespie-cusd-7-board-of-education',
      title: 'Board of Education',
      jurisdiction_key: 'census:179059',
      office_type_id: 'school-board-member',
      district_key: 'tiger:unsd:1708431',
      seats: 7,
      seat_structure: 'at_large_pool',
    });

    const coverage = buildCoverageFixture({
      watches: [carlinvilleWatch, gillespieWatch],
      contests: [
        {
          source_key: 'el:il-carlinville-2027-04-06',
          office_lookup: carlinvilleWatch.slug ?? carlinvilleWatch.watch_key,
          election_date: '2027-04-06',
          kind: 'general',
          seats_up: 4,
          vote_limit: 4,
        },
        {
          source_key: 'el:il-gillespie-2027-04-06',
          office_lookup: gillespieWatch.slug ?? gillespieWatch.watch_key,
          election_date: '2027-04-06',
          kind: 'general',
          seats_up: 4,
          vote_limit: 4,
        },
      ],
      tracks: [
        {
          source_key: 'tr:il-carlinville-general',
          election_key: 'el:il-carlinville-2027-04-06',
          track: 'nonpartisan',
          opens_on: '2026-12-14',
          closes_on: '2026-12-21',
          source_url: 'https://www.macoupinvotes.example.test/2027/school-candidates',
        },
        {
          source_key: 'tr:il-gillespie-general',
          election_key: 'el:il-gillespie-2027-04-06',
          track: 'nonpartisan',
          opens_on: '2026-12-14',
          closes_on: '2026-12-21',
          source_url: 'https://www.macoupinvotes.example.test/2027/school-candidates',
        },
      ],
    });

    // Two distinct events on the SAME host on the SAME day: school candidate list + municipal notice baseline.
    const schoolListPointer = makePointer({
      url: 'https://www.macoupinvotes.example.test/2027/school-candidates',
      page_kind: 'candidate_list_page',
      kind: 'changed',
      change_sha256: HASH_B,
      observed_at: '2027-01-10T08:00:00.000Z',
    });
    const addendumPointer = makePointer({
      url: 'https://www.macoupinvotes.example.test/2027/school-candidates',
      page_kind: 'candidate_list_page',
      kind: 'changed',
      change_sha256: HASH_D,
      text_sha256: HASH_D,
      observed_at: '2027-01-10T14:30:00.000Z',
    });
    const publicNotice = toPublicRegistrationPageChange(schoolListPointer);
    expect(publicNotice).not.toBeNull();
    expect(JSON.stringify(publicNotice)).not.toContain('school-candidates');

    const first = fanOutWatchedPageChanges({
      now: NOW,
      coverageRecords: coverage,
      snapshots: [schoolListPointer, addendumPointer],
      publicReportChanges: publicNotice === null ? [] : [publicNotice],
    });

    // 2 dependent offices × 2 distinct same-day host events = 4 per-race work items!
    expect(first.workItems).toHaveLength(4);
    expect(first.counts.addedWork).toBe(4);
    expect(first.counts.missingAdapterWork).toBe(4);
    // Every item resolved the exact URL internally and stayed explicitly assigned as missing_adapter.
    for (const item of first.workItems) {
      expect(item.url).toBe('https://www.macoupinvotes.example.test/2027/school-candidates');
      expect(item.assignment_status).toBe('missing_adapter');
      expect(item.requires_adapter_build).toBe(true);
      expect(item.infers_withdrawal).toBe(false);
      expect(item.infers_vacancy).toBe(false);
    }
    expect(new Set(first.workItems.map((item) => item.watch_key))).toEqual(
      new Set([carlinvilleWatch.watch_key, gillespieWatch.watch_key]),
    );
    expect(new Set(first.workItems.map((item) => item.change_sha256))).toEqual(
      new Set([HASH_B, HASH_D]),
    );

    // Identical replay is a strict no-op (zero duplicates).
    const replay = fanOutWatchedPageChanges({
      now: NOW,
      coverageRecords: coverage,
      snapshots: [schoolListPointer, addendumPointer],
      publicReportChanges: publicNotice === null ? [] : [publicNotice],
      existingWork: first.workItems,
      existingReviews: first.reviews,
    });
    expect(replay.counts.addedWork).toBe(0);
    expect(replay.counts.skippedDuplicateWork).toBe(4);
    expect(replay.workItems).toEqual(first.workItems);
  });

  it('fans out new baselines and offices with no modeled future contest, stops refused hosts, keeps unmapped pages assigned, and never treats finance or disappearance as ballot status', () => {
    const spokaneMayorWatch = makeWatch({
      state: 'WA',
      slug: 'wa-spokane-city-mayor',
      title: 'Mayor',
      jurisdiction_key: 'census:5367000',
      office_type_id: 'mayor',
      district_key: 'census:5367000',
      seats: 1,
      seat_structure: 'numbered_division',
    });
    const ncMayorWatch = makeWatch({
      state: 'NC',
      slug: 'nc-raleigh-city-mayor',
      title: 'Mayor',
      jurisdiction_key: 'census:3755000',
      office_type_id: 'mayor',
      district_key: 'census:3755000',
      seats: 1,
      seat_structure: 'numbered_division',
    });

    const coverage = buildCoverageFixture({
      watches: [spokaneMayorWatch, ncMayorWatch],
    });

    // WA finance portal baseline for Spokane Mayor (which has NO modeled future contest yet).
    const waFinanceBaseline = makePointer({
      state: 'WA',
      site_key: 'finance_agency:wa-pdc',
      category: 'finance_agency',
      page_kind: 'finance',
      kind: 'new',
      url: 'https://data.wa.gov/d/3h9x-7bvm',
      observed_at: '2027-01-10T06:00:00.000Z',
    });
    // Disappeared candidate list page (gone) — must inspect, never infer withdrawal.
    const goneNotice = makePointer({
      state: 'WA',
      site_key: 'election_authority:wa-spokane-auditor',
      category: 'election_authority',
      page_kind: 'notice',
      kind: 'gone',
      url: 'https://www.spokanecounty.example.test/elections/2027-filing-notice',
      observed_at: '2027-01-10T09:00:00.000Z',
    });
    // Refused host — must stop host immediately with retry_via_archive: false.
    const refusedPage = makePointer({
      state: 'KS',
      site_key: 'election_authority:ks-sos',
      category: 'election_authority',
      page_kind: 'candidate_list_page',
      kind: 'changed',
      url: 'https://sos.ks.example.test/elections/candidates',
      observed_at: '2027-01-10T10:00:00.000Z',
    });
    // Completely unmapped changed clerk notice with no adapter — must stay assigned, never dropped.
    const unmappedNotice = makePointer({
      state: 'IL',
      site_key: 'unit:il-unknown-town',
      category: 'unit',
      page_kind: 'notice',
      kind: 'changed',
      url: 'https://www.unknown-town.example.test/clerk/election-notice-2027',
      observed_at: '2027-01-10T11:00:00.000Z',
    });
    // NC finance page — excluded for NC offices by policy, so must NOT bind to NC mayor.
    const ncFinance = makePointer({
      state: 'NC',
      site_key: 'finance_agency:nc-cf',
      category: 'finance_agency',
      page_kind: 'finance',
      kind: 'changed',
      url: 'https://cf.ncsbe.example.test/registrations',
      observed_at: '2027-01-10T12:00:00.000Z',
    });

    const siteScopes: readonly WatchedSiteScopeBinding[] = [
      {
        state: 'WA',
        site_key: 'finance_agency:wa-pdc',
        watch_keys: [spokaneMayorWatch.watch_key],
        rights_status: 'allowed',
      },
      {
        state: 'WA',
        site_key: 'election_authority:wa-spokane-auditor',
        watch_keys: [spokaneMayorWatch.watch_key],
        rights_status: 'allowed',
      },
      {
        state: 'KS',
        host: 'sos.ks.example.test',
        rights_status: 'refused',
      },
      {
        state: 'NC',
        site_key: 'finance_agency:nc-cf',
        watch_keys: [ncMayorWatch.watch_key],
        rights_status: 'allowed',
      },
    ];

    const result = fanOutWatchedPageChanges({
      now: NOW,
      coverageRecords: coverage,
      snapshots: [waFinanceBaseline, goneNotice, refusedPage, unmappedNotice, ncFinance],
      publicReportChanges: [
        {
          state: 'WA',
          site_key: 'election_authority:wa-lagging-clerk',
          category: 'election_authority',
          page_kind: 'candidate_list_page',
          host: 'lagging.wa.example.test',
          kind: 'changed',
          day: '2027-01-10',
          observed_at: '2027-01-10T07:00:00.000Z',
        },
      ],
      siteScopes,
    });

    // WA finance baseline fanned out to Spokane Mayor with no contest, strictly early-evidence only.
    const waFinanceWork = result.workItems.find(
      (item) => item.watch_key === spokaneMayorWatch.watch_key && item.page_kind === 'finance',
    );
    expect(waFinanceWork).toBeDefined();
    expect(waFinanceWork?.contest_anchor_key).toBeNull();
    expect(waFinanceWork?.is_baseline).toBe(true);
    expect(waFinanceWork?.work_action).toBe('extract_early_evidence');
    expect(waFinanceWork?.early_evidence_only).toBe(true);
    expect(waFinanceWork?.mutates_ballot_status).toBe(false);

    // Disappeared notice queued retain_proof_and_inspect + review without mutating ballot status.
    const goneWork = result.workItems.find((item) => item.event_kind === 'gone');
    expect(goneWork?.work_action).toBe('retain_proof_and_inspect');
    expect(goneWork?.mutates_ballot_status).toBe(false);
    expect(result.reviews.some((r) => r.kind === 'retain_proof_and_inspect')).toBe(true);

    // Refused host produced zero work items and an explicit stop_host_and_switch_publisher review.
    expect(result.workItems.some((item) => item.host === 'sos.ks.example.test')).toBe(false);
    const refusedReview = result.reviews.find((r) => r.kind === 'stop_host_and_switch_publisher');
    expect(refusedReview?.host).toBe('sos.ks.example.test');
    expect(refusedReview?.retry_via_archive).toBe(false);

    // Unmapped changed page stayed explicitly assigned as missing_adapter.
    const unmappedWork = result.workItems.find(
      (item) => item.host === 'www.unknown-town.example.test',
    );
    expect(unmappedWork?.assignment_status).toBe('missing_adapter');
    expect(unmappedWork?.unmapped_scope_review).toBe(true);
    expect(unmappedWork?.watch_key).toBeNull();

    // NC finance page never bound to NC Mayor.
    expect(result.workItems.some((item) => item.watch_key === ncMayorWatch.watch_key)).toBe(false);

    // Unresolved host-only public report emitted snapshot_pointer_missing review.
    expect(result.counts.unresolvedHostReports).toBe(1);
    expect(result.reviews.some((r) => r.kind === 'snapshot_pointer_missing')).toBe(true);
  });
});

describe('appendCandidacyObservations', () => {
  function baseObs(overrides: Partial<CandidacyObservationInput> = {}): CandidacyObservationInput {
    return {
      authority_id: 'il-macoupin-clerk',
      state: 'IL',
      cycle: '2027',
      candidacy_id: 'cand-001',
      person_key: 'person-001',
      watch_key: 'IL|census:179058|school-board-member|tiger:unsd:1708430|current|base',
      contest_anchor_key: 'IL|census:179058|el:il-carlinville-2027-04-06|general|full',
      election_date: '2027-04-06',
      election_kind: 'general',
      party_track: null,
      term_kind: 'full',
      seat_structure: 'at_large_pool',
      observation_kind: 'filed',
      source_channel: 'election_authority',
      source_id: 'il-macoupin-ballot',
      source_record_id: 'row-2812-1',
      source_url: 'https://www.macoupinvotes.example.test/ballot?eid=24',
      snapshot_pointer_id: HASH_A,
      edition_id: '2027-01-10-ed1',
      event_date: '2026-12-15',
      printed_on: '2026-12-26',
      observed_at: '2027-01-10T08:00:00.000Z',
      candidate_label: 'Candidate Alpha',
      official: true,
      rights_verified: true,
      scope_checked: true,
      explicit_action: true,
      ...overrides,
    };
  }

  it('strictly separates early candidacy evidence from explicit status events and blocks non-ballot channels from setting ballot status', () => {
    expect(EARLY_EVIDENCE_KINDS).toContain('registered');
    expect(EARLY_EVIDENCE_KINDS).toContain('announced');
    expect(EXPLICIT_STATUS_EVENT_KINDS).toEqual([
      'filed',
      'qualified',
      'ballot_listed',
      'amended',
      'withdrew',
      'disqualified',
      'write_in',
      'reinstated',
      'cancelled',
    ]);
    expect(ALL_CANDIDACY_EVENT_KINDS).toHaveLength(11);

    const result = appendCandidacyObservations({
      now: NOW,
      observations: [
        // 1. Early campaign finance registration (no scheduled contest yet) -> earlyEvidence ONLY.
        baseObs({
          authority_id: 'wa-pdc',
          state: 'WA',
          candidacy_id: 'wa-cand-101',
          watch_key: 'WA|census:5367000|mayor|census:5367000|current|base',
          contest_anchor_key: null,
          election_date: null,
          election_kind: null,
          observation_kind: 'registered',
          source_channel: 'finance_registry',
          source_id: 'wa-finance',
          source_record_id: 'pdc-101',
          event_date: '2026-06-01',
          printed_on: '2026-12-26',
        }),
        // 2. Public announcement -> lead_only in earlyEvidence ONLY.
        baseObs({
          authority_id: 'wa-pdc',
          state: 'WA',
          candidacy_id: 'wa-cand-102',
          watch_key: 'WA|census:5367000|mayor|census:5367000|current|base',
          contest_anchor_key: null,
          election_date: null,
          election_kind: null,
          observation_kind: 'announced',
          source_channel: 'public_announcement',
          source_id: 'press-lead',
          source_record_id: 'ann-102',
          event_date: '2026-11-15',
        }),
        // 3. Committee renewal -> lead_only in earlyEvidence ONLY.
        baseObs({
          authority_id: 'wa-pdc',
          state: 'WA',
          candidacy_id: 'wa-cand-103',
          watch_key: 'WA|census:5367000|mayor|census:5367000|current|base',
          contest_anchor_key: null,
          election_date: null,
          election_kind: null,
          observation_kind: 'committee_renewal',
          source_channel: 'committee_filing',
          source_id: 'wa-finance',
          source_record_id: 'ren-103',
          event_date: '2026-12-01',
        }),
        // 4. Attempting to emit 'filed' from finance_registry -> strictly BLOCKED!
        baseObs({
          authority_id: 'wa-pdc',
          state: 'WA',
          candidacy_id: 'wa-cand-101',
          observation_kind: 'filed',
          source_channel: 'finance_registry',
          source_id: 'wa-finance',
          source_record_id: 'pdc-101-bad',
        }),
        // 5. Attempting to emit 'withdrew' from committee_filing (discontinuation) -> strictly BLOCKED!
        baseObs({
          authority_id: 'wa-pdc',
          state: 'WA',
          candidacy_id: 'wa-cand-101',
          observation_kind: 'withdrew',
          source_channel: 'committee_filing',
          source_id: 'wa-finance',
          source_record_id: 'pdc-101-disc',
        }),
        // 6. Real explicit election-authority filing -> enters statusEvents.
        baseObs({
          observation_kind: 'filed',
          printed_on: '2026-12-26',
          event_date: '2026-12-15',
        }),
      ],
    });

    expect(result.earlyEvidence).toHaveLength(3);
    for (const row of result.earlyEvidence) {
      expect(row.creates_ballot_status).toBe(false);
      expect(row.counts_as_filed).toBe(false);
    }
    const announced = result.earlyEvidence.find((r) => r.event_kind === 'announced');
    const renewal = result.earlyEvidence.find((r) => r.event_kind === 'committee_renewal');
    expect(announced?.is_lead_only).toBe(true);
    expect(renewal?.is_lead_only).toBe(true);

    expect(result.statusEvents).toHaveLength(1);
    expect(result.statusEvents[0]?.event_kind).toBe('filed');
    expect(result.counts.blockedNonBallotSources).toBe(2);
    expect(result.reviews.filter((r) => r.kind === 'non_ballot_source_blocked')).toHaveLength(2);
  });

  it('retains all prior evidence on partial read, redaction, failed pagination, and page disappearance, and supports all explicit dated lifecycle events without rollback', () => {
    const step1 = appendCandidacyObservations({
      now: NOW,
      observations: [
        baseObs({ observation_kind: 'filed', event_date: '2026-12-15', printed_on: '2026-12-20' }),
        baseObs({
          observation_kind: 'qualified',
          event_date: '2026-12-22',
          printed_on: '2026-12-22',
          source_record_id: 'row-2812-1-q',
        }),
        baseObs({
          observation_kind: 'ballot_listed',
          event_date: '2026-12-26',
          printed_on: '2026-12-26',
          source_record_id: 'row-2812-1-b',
        }),
        baseObs({
          observation_kind: 'amended',
          event_date: '2026-12-28',
          printed_on: '2026-12-28',
          source_record_id: 'row-2812-1-a',
        }),
        baseObs({
          observation_kind: 'withdrew',
          event_date: '2027-01-02',
          printed_on: '2027-01-02',
          source_record_id: 'row-2812-1-w',
        }),
        baseObs({
          observation_kind: 'reinstated',
          event_date: '2027-01-05',
          printed_on: '2027-01-05',
          source_record_id: 'row-2812-1-r',
        }),
        // Separate candidates in same contest for write_in, disqualified, cancelled.
        baseObs({
          candidacy_id: 'cand-002',
          observation_kind: 'write_in',
          event_date: '2027-01-06',
          printed_on: '2027-01-06',
          source_record_id: 'row-2812-2-wi',
        }),
        baseObs({
          candidacy_id: 'cand-003',
          observation_kind: 'disqualified',
          event_date: '2027-01-07',
          printed_on: '2027-01-07',
          source_record_id: 'row-2812-3-dq',
        }),
        baseObs({
          candidacy_id: 'cand-004',
          observation_kind: 'cancelled',
          event_date: '2027-01-08',
          printed_on: '2027-01-08',
          source_record_id: 'row-2812-4-cx',
        }),
      ],
    });
    expect(step1.statusEvents).toHaveLength(9);

    // Partial read, redaction, pagination failure, disappearance, undated exit, older printed date,
    // and same-day conflict must NEVER delete or overwrite prior evidence.
    const step2 = appendCandidacyObservations({
      now: NOW,
      existingEarlyEvidence: step1.earlyEvidence,
      existingStatusEvents: step1.statusEvents,
      existingReviews: step1.reviews,
      observations: [
        baseObs({ observation_kind: 'partial', source_record_id: 'inc-1' }),
        baseObs({ observation_kind: 'redacted', source_record_id: 'inc-2' }),
        baseObs({ observation_kind: 'pagination_failed', source_record_id: 'inc-3' }),
        baseObs({ observation_kind: 'gone', source_record_id: 'inc-4' }),
        // Undated explicit withdrawal -> undated_exit_review (never invents date from observed_at).
        baseObs({
          observation_kind: 'withdrew',
          event_date: null,
          printed_on: null,
          status_label: 'Withdrawn (undated)',
          source_record_id: 'undated-w',
        }),
        // Older printed date than latest (2027-01-05) -> hold_for_comparison (no rollback).
        baseObs({
          observation_kind: 'disqualified',
          event_date: '2027-01-01',
          printed_on: '2027-01-01',
          source_record_id: 'old-dq',
        }),
        // Same printed date (2027-01-05) with conflicting status -> resolve_conflict.
        baseObs({
          observation_kind: 'withdrew',
          event_date: '2027-01-05',
          printed_on: '2027-01-05',
          source_record_id: 'same-day-conflict',
        }),
        // Out-of-order late registration arriving AFTER ballot filing -> appends to earlyEvidence, zero rollback!
        baseObs({
          observation_kind: 'registered',
          source_channel: 'finance_registry',
          source_id: 'il-sbe-finance',
          event_date: '2027-01-09',
          printed_on: '2027-01-09',
          source_record_id: 'late-reg',
        }),
      ],
    });

    expect(step2.statusEvents).toHaveLength(9);
    expect(step2.earlyEvidence).toHaveLength(1);
    expect(step2.counts.retainedOnIncomplete).toBe(4);
    expect(step2.reviews.some((r) => r.kind === 'undated_exit_review')).toBe(true);
    expect(step2.reviews.some((r) => r.kind === 'hold_for_comparison')).toBe(true);
    expect(step2.reviews.some((r) => r.kind === 'resolve_conflict')).toBe(true);

    // Exact replay is a strict no-op.
    const replay = appendCandidacyObservations({
      now: NOW,
      existingEarlyEvidence: step2.earlyEvidence,
      existingStatusEvents: step2.statusEvents,
      existingReviews: step2.reviews,
      observations: [
        baseObs({ observation_kind: 'filed', event_date: '2026-12-15', printed_on: '2026-12-20' }),
        baseObs({
          observation_kind: 'registered',
          source_channel: 'finance_registry',
          source_id: 'il-sbe-finance',
          event_date: '2027-01-09',
          printed_on: '2027-01-09',
          source_record_id: 'late-reg',
        }),
      ],
    });
    expect(replay.counts.addedEarly).toBe(0);
    expect(replay.counts.addedStatus).toBe(0);
    expect(replay.counts.addedReviews).toBe(0);
    expect(replay.counts.skippedDuplicates).toBe(2);
  });

  it('enforces zero-PII, ambiguous single-registration retention, reassignment review, and separate races for one person', () => {
    expect(containsPersonalContact({ note: 'call 555-867-5309' })).toBe(true);
    expect(containsPersonalContact({ note: 'candidate@example.org' })).toBe(true);
    expect(containsPersonalContact({ note: '123 Main Street' })).toBe(true);
    expect(containsPersonalContact({ note: 'PO Box 42' })).toBe(true);
    expect(containsPersonalContact({ note: 'Board of Education District 7' })).toBe(false);

    const first = appendCandidacyObservations({
      now: NOW,
      observations: [
        // Personal contact rejected before storage (zero PII persisted).
        baseObs({
          candidacy_id: 'cand-pii-email',
          candidate_label: 'Jane Doe jane.doe@personal.example.com',
        }),
        baseObs({
          candidacy_id: 'cand-pii-phone',
          metadata_notes: 'Reachable at (206) 555-0199',
        }),
        // Ambiguous WA council campaign pointing to two modeled offices: ONE event retained with possible_watch_keys.
        baseObs({
          authority_id: 'wa-pdc',
          state: 'WA',
          candidacy_id: 'wa-council-72',
          watch_key: null,
          possible_watch_keys: [
            'WA|census:5370000|city-council|dist-a|current|base',
            'WA|census:5370000|city-council|dist-b|current|base',
          ],
          contest_anchor_key: null,
          election_date: null,
          election_kind: null,
          target_fingerprint: 'WA|Tacoma|City Council|unnumbered',
          observation_kind: 'registered',
          source_channel: 'finance_registry',
          source_id: 'wa-finance',
          source_record_id: 'pdc-council-72',
          event_date: '2026-10-01',
        }),
        // Same person_key filing for TWO distinct contests -> kept as TWO separate candidacies!
        baseObs({
          candidacy_id: 'cand-race-a',
          person_key: 'person-dual',
          contest_anchor_key: 'IL|census:179058|el:race-a|general|full',
          observation_kind: 'filed',
          source_record_id: 'dual-a',
        }),
        baseObs({
          candidacy_id: 'cand-race-b',
          person_key: 'person-dual',
          contest_anchor_key: 'IL|census:179058|el:race-b|general|full',
          observation_kind: 'filed',
          source_record_id: 'dual-b',
        }),
      ],
    });

    expect(first.counts.rejectedPersonalData).toBe(2);
    expect(JSON.stringify(first)).not.toContain('jane.doe@personal.example.com');
    expect(JSON.stringify(first)).not.toContain('555-0199');
    expect(first.earlyEvidence).toHaveLength(1);
    expect(first.earlyEvidence[0]?.watch_key).toBeNull();
    expect(first.earlyEvidence[0]?.possible_watch_keys).toHaveLength(2);
    expect(first.earlyEvidence[0]?.requires_position_proof).toBe(true);
    expect(first.statusEvents).toHaveLength(2);

    // Changed target on existing campaign triggers reassignment_review without moving it across offices.
    const second = appendCandidacyObservations({
      now: NOW,
      existingEarlyEvidence: first.earlyEvidence,
      existingStatusEvents: first.statusEvents,
      existingReviews: first.reviews,
      observations: [
        baseObs({
          authority_id: 'wa-pdc',
          state: 'WA',
          candidacy_id: 'wa-council-72',
          watch_key: 'WA|census:5367000|mayor|census:5367000|current|base',
          contest_anchor_key: null,
          election_date: null,
          election_kind: null,
          target_fingerprint: 'WA|Spokane|Mayor|single',
          observation_kind: 'registered',
          source_channel: 'finance_registry',
          source_id: 'wa-finance',
          source_record_id: 'pdc-council-72-moved',
          event_date: '2026-10-01',
        }),
      ],
    });
    expect(second.earlyEvidence).toHaveLength(1);
    expect(second.reviews.some((r) => r.kind === 'reassignment_review')).toBe(true);
  });
});

describe('reconcileCandidacyEdition and invariant verification', () => {
  it('tracks first published appearance, catches missing observations without silent deletion, preserves 5 challengers for 4 seats, blocks midnight promotion, and never infers vacancy from empty lists', () => {
    const gillespieWatchKey =
      'IL|census:179059|school-board-member|tiger:unsd:1708431|current|base';
    const gillespieContest = 'IL|census:179059|el:il-gillespie-2027-04-06|general|full';
    const northMacWatchKey =
      'IL|census:179060|school-board-member|tiger:unsd:1708432-div7|current|base';
    const northMacContest = 'IL|census:179060|el:il-north-mac-div7-2027-04-06|general|full';
    const spokaneWatchKey = 'WA|census:5367000|mayor|census:5367000|current|base';

    const appended = appendCandidacyObservations({
      now: '2027-01-12T12:00:00.000Z',
      observations: [
        // 5 challengers filed for 4 seats in Gillespie (exceeding vote_limit=4).
        ...[1, 2, 3, 4, 5].map((n) => ({
          authority_id: 'il-macoupin-clerk',
          state: 'IL',
          cycle: '2027',
          candidacy_id: `gillespie-c${String(n)}`,
          watch_key: gillespieWatchKey,
          contest_anchor_key: gillespieContest,
          election_date: '2027-04-06',
          election_kind: 'general' as const,
          term_kind: 'full' as const,
          seat_structure: 'at_large_pool' as const,
          observation_kind: 'filed' as const,
          source_channel: 'election_authority' as const,
          source_id: 'il-macoupin-ballot',
          source_record_id: `gil-${String(n)}`,
          event_date: '2026-12-18',
          printed_on: '2026-12-26',
          observed_at: '2027-01-10T08:00:00.000Z',
          official: true,
          rights_verified: true,
          scope_checked: true,
          explicit_action: true,
        })),
        // Two Spokane early finance registrations (no contest yet).
        ...[1, 2].map((n) => ({
          authority_id: 'wa-pdc',
          state: 'WA',
          cycle: '2027',
          candidacy_id: `spokane-mayor-${String(n)}`,
          watch_key: spokaneWatchKey,
          contest_anchor_key: null,
          election_date: null,
          election_kind: null,
          observation_kind: 'registered' as const,
          source_channel: 'finance_registry' as const,
          source_id: 'wa-finance',
          source_record_id: `wa-spokane-${String(n)}`,
          event_date: '2026-08-01',
          printed_on: '2026-12-26',
          observed_at: '2027-01-10T08:00:00.000Z',
          official: true,
          rights_verified: true,
          scope_checked: true,
          explicit_action: true,
        })),
      ],
    });

    // Incomplete edition first: candidate 5 missing, but edition_complete=false => deferred, zero silent deletion!
    const incomplete = reconcileCandidacyEdition({
      now: '2027-01-11T12:00:00.000Z',
      edition_id: 'ed-2027-01-11-partial',
      edition_published_at: '2027-01-11T10:00:00.000Z',
      edition_complete: false,
      earlyEvidence: appended.earlyEvidence,
      statusEvents: appended.statusEvents,
      publishedCandidates: [1, 2, 3, 4].map((n) => ({
        state: 'IL',
        watch_key: gillespieWatchKey,
        contest_anchor_key: gillespieContest,
        authority_id: 'il-macoupin-clerk',
        cycle: '2027',
        candidacy_id: `gillespie-c${String(n)}`,
        published_status: 'filed',
        seats_up: 4,
        vote_limit: 4,
      })),
    });
    expect(incomplete.counts.deferredIncomplete).toBe(3); // c5 + 2 WA early registrations
    expect(incomplete.counts.missingFromEdition).toBe(0);
    expect(incomplete.reviews.some((r) => r.kind === 'incomplete_edition_deferred')).toBe(true);

    // Complete next edition (> 24h after observation):
    // - c1..c4 published (with duplicate row for c1 to test duplicate_entrant_review)
    // - c5 STILL absent => missing_from_edition_overdue, retained without silent deletion
    // - c4 carries a premature winner claim with future effective_on => winner_pending (no midnight promotion)
    // - North Mac division 7 has an empty source list => retained for review, inferred_vacancy: false
    const complete = reconcileCandidacyEdition({
      now: '2027-01-12T12:00:00.000Z',
      edition_id: 'ed-2027-01-12-complete',
      edition_published_at: '2027-01-12T10:00:00.000Z',
      edition_complete: true,
      earlyEvidence: appended.earlyEvidence,
      statusEvents: appended.statusEvents,
      previousReconciliation: incomplete.records,
      existingReviews: incomplete.reviews,
      publishedCandidates: [
        // Duplicate entrant for c1.
        {
          state: 'IL',
          watch_key: gillespieWatchKey,
          contest_anchor_key: gillespieContest,
          authority_id: 'il-macoupin-clerk',
          cycle: '2027',
          candidacy_id: 'gillespie-c1',
          published_status: 'on_ballot',
          seats_up: 4,
          vote_limit: 4,
        },
        {
          state: 'IL',
          watch_key: gillespieWatchKey,
          contest_anchor_key: gillespieContest,
          authority_id: 'il-macoupin-clerk',
          cycle: '2027',
          candidacy_id: 'gillespie-c1',
          published_status: 'on_ballot',
          seats_up: 4,
          vote_limit: 4,
        },
        {
          state: 'IL',
          watch_key: gillespieWatchKey,
          contest_anchor_key: gillespieContest,
          authority_id: 'il-macoupin-clerk',
          cycle: '2027',
          candidacy_id: 'gillespie-c2',
          published_status: 'on_ballot',
          seats_up: 4,
          vote_limit: 4,
        },
        {
          state: 'IL',
          watch_key: gillespieWatchKey,
          contest_anchor_key: gillespieContest,
          authority_id: 'il-macoupin-clerk',
          cycle: '2027',
          candidacy_id: 'gillespie-c3',
          published_status: 'on_ballot',
          seats_up: 4,
          vote_limit: 4,
        },
        // Future effective date winner claim -> midnight promotion blocked!
        {
          state: 'IL',
          watch_key: gillespieWatchKey,
          contest_anchor_key: gillespieContest,
          authority_id: 'il-macoupin-clerk',
          cycle: '2027',
          candidacy_id: 'gillespie-c4',
          published_status: 'winner',
          is_winner_claim: true,
          certified: true,
          qualified: false,
          effective_on: '2027-05-01',
        },
      ],
      emptySourceContests: [
        {
          state: 'IL',
          watch_key: northMacWatchKey,
          contest_anchor_key: northMacContest,
          all_tracks_closed: false,
          no_filing_certificate_present: false,
        },
      ],
    });

    // All 5 Gillespie candidates + 2 Spokane registrations = 7 reconciliation rows (zero lost challengers, zero duplicates).
    expect(complete.records).toHaveLength(7);
    expect(complete.counts.duplicateEntrants).toBe(1);
    expect(complete.counts.missingFromEdition).toBe(1);
    expect(complete.counts.missingOverdue).toBe(1);
    expect(complete.counts.midnightPromotionsBlocked).toBe(1);
    expect(complete.counts.earlyUnplaced).toBe(2);

    // First published appearance preserved monotonically from the earlier edition!
    const c1 = complete.records.find((r) => r.candidacy_id === 'gillespie-c1');
    expect(c1?.first_published_edition_id).toBe('ed-2027-01-11-partial');
    expect(c1?.latest_published_edition_id).toBe('ed-2027-01-12-complete');
    expect(c1?.publication_latency_seconds).toBe(26 * 3600);

    // Missing challenger c5 retained without silent deletion and flagged overdue.
    const c5 = complete.records.find((r) => r.candidacy_id === 'gillespie-c5');
    expect(c5?.status).toBe('missing_from_edition_overdue');
    expect(c5?.retained_in_evidence).toBe(true);
    expect(c5?.silent_deletion_blocked).toBe(true);

    // Midnight promotion blocked on c4.
    const c4 = complete.records.find((r) => r.candidacy_id === 'gillespie-c4');
    expect(c4?.status).toBe('winner_pending');
    expect(c4?.promoted_to_holder).toBe(false);
    expect(c4?.midnight_promotion_blocked).toBe(true);

    // Spokane early registrations stay early_signal_unplaced and never auto-promote to ballot.
    for (const id of ['spokane-mayor-1', 'spokane-mayor-2']) {
      const row = complete.records.find((r) => r.candidacy_id === id);
      expect(row?.status).toBe('early_signal_unplaced');
      expect(row?.promoted_to_ballot).toBe(false);
    }

    // Empty North Mac division 7 never asserts vacancy.
    expect(complete.emptyContests).toHaveLength(1);
    expect(complete.emptyContests[0]?.inferred_vacancy).toBe(false);
    expect(complete.emptyContests[0]?.status).toBe('empty_list_retained_for_review');

    // Identical replay is a strict no-op.
    const replay = reconcileCandidacyEdition({
      now: '2027-01-12T12:00:00.000Z',
      edition_id: 'ed-2027-01-12-complete',
      edition_published_at: '2027-01-12T10:00:00.000Z',
      edition_complete: true,
      earlyEvidence: appended.earlyEvidence,
      statusEvents: appended.statusEvents,
      previousReconciliation: complete.records,
      existingReviews: complete.reviews,
      publishedCandidates: [
        {
          state: 'IL',
          watch_key: gillespieWatchKey,
          contest_anchor_key: gillespieContest,
          authority_id: 'il-macoupin-clerk',
          cycle: '2027',
          candidacy_id: 'gillespie-c1',
          published_status: 'on_ballot',
        },
        {
          state: 'IL',
          watch_key: gillespieWatchKey,
          contest_anchor_key: gillespieContest,
          authority_id: 'il-macoupin-clerk',
          cycle: '2027',
          candidacy_id: 'gillespie-c2',
          published_status: 'on_ballot',
        },
        {
          state: 'IL',
          watch_key: gillespieWatchKey,
          contest_anchor_key: gillespieContest,
          authority_id: 'il-macoupin-clerk',
          cycle: '2027',
          candidacy_id: 'gillespie-c3',
          published_status: 'on_ballot',
        },
        {
          state: 'IL',
          watch_key: gillespieWatchKey,
          contest_anchor_key: gillespieContest,
          authority_id: 'il-macoupin-clerk',
          cycle: '2027',
          candidacy_id: 'gillespie-c4',
          published_status: 'winner',
          is_winner_claim: true,
          certified: true,
          qualified: false,
          effective_on: '2027-05-01',
        },
      ],
      emptySourceContests: [
        {
          state: 'IL',
          watch_key: northMacWatchKey,
          contest_anchor_key: northMacContest,
          all_tracks_closed: false,
          no_filing_certificate_present: false,
        },
      ],
    });
    expect(replay.counts.newlyPublished).toBe(0);
    expect(replay.records).toEqual(complete.records);
    expect(replay.reviews).toEqual(complete.reviews);

    // Full invariant audit passes cleanly.
    const audit = verifyRegistrationEventsInvariants({
      workItems: [],
      earlyEvidence: appended.earlyEvidence,
      statusEvents: appended.statusEvents,
      reconciliation: complete.records,
      emptyContests: complete.emptyContests,
      reviews: [...appended.reviews, ...complete.reviews],
    });
    expect(audit.passed).toBe(true);
    expect(audit.failures).toEqual([]);
  });

  it('reconciles explicit dated exits, catches reinstated challengers missing from the next edition, honors certified no-filing notices without inferring vacancy, and verifies adapter assignment + invariant failure detection', () => {
    const watch = makeWatch({
      state: 'VA',
      slug: 'va-albemarle-county-board-of-supervisors',
      title: 'Board of Supervisors',
      jurisdiction_key: 'tiger:county:51003',
      office_type_id: 'county-supervisor',
      district_key: 'tiger:county:51003',
      seats: 1,
      seat_structure: 'numbered_division',
    });

    const coverage = buildCoverageFixture({
      watches: [watch],
      contests: [
        {
          source_key: 'el:va-albemarle-2027-11-02',
          office_lookup: watch.slug ?? watch.watch_key,
          election_date: '2027-11-02',
          kind: 'general',
          seats_up: 1,
        },
      ],
      registryEntries: [
        {
          id: 'va-sbe',
          state: 'VA',
          method: 'single_file',
          conditional: true,
          address: 'https://www.elections.virginia.example.test/candidates/2027.csv',
          explicit_unit_keys: ['tiger:county:51003'],
          office_types: ['county-supervisor'],
          covers_local_offices: true,
          covered_county_geoids: ['51003'],
          reviewed_contest_parser: true,
        },
        {
          id: 'va-county-review',
          state: 'VA',
          method: 'single_file',
          conditional: false,
          address: 'https://www.albemarle-registrar.example.test/2027-candidates',
          covers_local_offices: true,
          covered_county_geoids: ['51003'],
          reviewed_contest_parser: false,
        },
      ],
    });
    const contestAnchor = coverage[0]?.contests[0]?.contest_anchor_key;
    if (contestAnchor === undefined) {
      throw new Error('expected bound contest anchor');
    }

    // Two distinct URLs on the same host on the same day both survive and bind to verified va-sbe adapter.
    const primaryList = makePointer({
      state: 'VA',
      site_key: 'election_authority:va-sbe',
      url: 'https://www.elections.virginia.example.test/candidates/2027.csv',
      page_kind: 'candidate_list_page',
      kind: 'changed',
      change_sha256: HASH_A,
      observed_at: '2027-01-10T08:00:00.000Z',
    });
    const supplementalNotice = makePointer({
      state: 'VA',
      site_key: 'election_authority:va-sbe',
      url: 'https://www.elections.virginia.example.test/notices/2027-writein',
      page_kind: 'notice',
      kind: 'new',
      change_sha256: HASH_B,
      observed_at: '2027-01-10T09:00:00.000Z',
    });
    const scopeReviewPage = makePointer({
      state: 'VA',
      site_key: 'election_authority:va-albemarle',
      url: 'https://www.albemarle-registrar.example.test/2027-candidates',
      page_kind: 'candidate_list_page',
      kind: 'changed',
      change_sha256: HASH_C,
      observed_at: '2027-01-10T10:00:00.000Z',
    });

    const fanOut = fanOutWatchedPageChanges({
      now: NOW,
      coverageRecords: coverage,
      snapshots: [primaryList, supplementalNotice, scopeReviewPage],
    });
    expect(fanOut.workItems).toHaveLength(3);
    const verifiedItems = fanOut.workItems.filter(
      (item) => item.host === 'www.elections.virginia.example.test',
    );
    expect(verifiedItems).toHaveLength(2);
    for (const item of verifiedItems) {
      expect(item.assignment_status).toBe('adapter_assigned');
      expect(item.assigned_adapter_id).toBe('va-sbe');
    }
    expect(verifiedItems.map((item) => item.url)).toEqual([
      'https://www.elections.virginia.example.test/candidates/2027.csv',
      'https://www.elections.virginia.example.test/notices/2027-writein',
    ]);
    const reviewItem = fanOut.workItems.find(
      (item) => item.host === 'www.albemarle-registrar.example.test',
    );
    expect(reviewItem?.assignment_status).toBe('scope_review_required');
    expect(reviewItem?.assigned_adapter_id).toBe('va-county-review');

    // Candidate A withdraws with an explicit date; Candidate B withdraws then is reinstated with an explicit date.
    const events = appendCandidacyObservations({
      now: '2027-01-12T12:00:00.000Z',
      observations: [
        {
          authority_id: 'va-sbe',
          state: 'VA',
          cycle: '2027',
          candidacy_id: 'va-a',
          watch_key: watch.watch_key,
          contest_anchor_key: contestAnchor,
          election_date: '2027-11-02',
          election_kind: 'general',
          observation_kind: 'filed',
          source_channel: 'election_authority',
          source_id: 'va-sbe',
          source_record_id: 'va-a-1',
          event_date: '2027-01-02',
          printed_on: '2027-01-02',
          observed_at: '2027-01-10T08:00:00.000Z',
          official: true,
          rights_verified: true,
          scope_checked: true,
          explicit_action: true,
        },
        {
          authority_id: 'va-sbe',
          state: 'VA',
          cycle: '2027',
          candidacy_id: 'va-a',
          watch_key: watch.watch_key,
          contest_anchor_key: contestAnchor,
          election_date: '2027-11-02',
          election_kind: 'general',
          observation_kind: 'withdrew',
          source_channel: 'election_authority',
          source_id: 'va-sbe',
          source_record_id: 'va-a-2',
          event_date: '2027-01-06',
          printed_on: '2027-01-06',
          observed_at: '2027-01-10T08:00:00.000Z',
          official: true,
          rights_verified: true,
          scope_checked: true,
          explicit_action: true,
        },
        {
          authority_id: 'va-sbe',
          state: 'VA',
          cycle: '2027',
          candidacy_id: 'va-b',
          watch_key: watch.watch_key,
          contest_anchor_key: contestAnchor,
          election_date: '2027-11-02',
          election_kind: 'general',
          observation_kind: 'withdrew',
          source_channel: 'election_authority',
          source_id: 'va-sbe',
          source_record_id: 'va-b-1',
          event_date: '2027-01-05',
          printed_on: '2027-01-05',
          observed_at: '2027-01-10T08:00:00.000Z',
          official: true,
          rights_verified: true,
          scope_checked: true,
          explicit_action: true,
        },
        {
          authority_id: 'va-sbe',
          state: 'VA',
          cycle: '2027',
          candidacy_id: 'va-b',
          watch_key: watch.watch_key,
          contest_anchor_key: contestAnchor,
          election_date: '2027-11-02',
          election_kind: 'general',
          observation_kind: 'reinstated',
          source_channel: 'court_order',
          source_id: 'va-court-order',
          source_record_id: 'va-b-2',
          event_date: '2027-01-08',
          printed_on: '2027-01-08',
          observed_at: '2027-01-10T08:00:00.000Z',
          official: true,
          rights_verified: true,
          scope_checked: true,
          explicit_action: true,
        },
      ],
    });

    const reconciled = reconcileCandidacyEdition({
      now: '2027-01-12T12:00:00.000Z',
      edition_id: 'ed-va-2027-01-12',
      edition_published_at: '2027-01-12T10:00:00.000Z',
      edition_complete: true,
      earlyEvidence: events.earlyEvidence,
      statusEvents: events.statusEvents,
      publishedCandidates: [],
      emptySourceContests: [
        {
          state: 'VA',
          watch_key: watch.watch_key,
          contest_anchor_key: contestAnchor,
          all_tracks_closed: true,
          no_filing_certificate_present: true,
          no_filing_certificate_date: '2027-01-11',
        },
      ],
    });

    const candA = reconciled.records.find((r) => r.candidacy_id === 'va-a');
    const candB = reconciled.records.find((r) => r.candidacy_id === 'va-b');
    expect(candA?.status).toBe('explicit_exit_reconciled');
    expect(candB?.status).toBe('missing_from_edition_overdue');
    expect(reconciled.emptyContests[0]?.status).toBe('explicit_no_filing_certified');
    expect(reconciled.emptyContests[0]?.inferred_vacancy).toBe(false);

    // Invariant auditor detects duplicate work items cleanly.
    const firstWork = fanOut.workItems[0];
    if (firstWork === undefined) {
      throw new Error('expected work item');
    }
    const failedAudit = verifyRegistrationEventsInvariants({
      workItems: [firstWork, firstWork],
      earlyEvidence: events.earlyEvidence,
      statusEvents: events.statusEvents,
      reconciliation: reconciled.records,
      emptyContests: reconciled.emptyContests,
      reviews: reconciled.reviews,
    });
    expect(failedAudit.passed).toBe(false);
    expect(failedAudit.failures.some((msg) => msg.includes('duplicate work_id'))).toBe(true);
  });
});
