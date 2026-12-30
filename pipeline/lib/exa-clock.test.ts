import { describe, expect, it } from 'vitest';
import {
  EXA_CLASS_A_CANCEL_STATES,
  EXA_CLOCK_AUTO_COST_MICRO_USD,
  EXA_CLOCK_LANES,
  EXA_CLOCK_LITE_COST_MICRO_USD,
  EXA_GIS_DOMAINS,
  EXA_GOV_US_DOMAINS,
  EXA_PORTAL_DOMAINS,
  addIsoDays,
  diffIsoDays,
  evaluateExaSeatClock,
  unreadHeldUrls,
} from './exa-clock.ts';
import type { ExaSeatClockInput } from './exa-clock.ts';

describe('date helpers', () => {
  it('performs exact UTC date arithmetic and rejects invalid calendar dates', () => {
    expect(addIsoDays('2026-01-01', 7)).toBe('2026-01-08');
    expect(addIsoDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(addIsoDays('2026-02-30', 1)).toBeNull();
    expect(diffIsoDays('2026-01-01', '2026-01-15')).toBe(14);
    expect(diffIsoDays('2026-01-15', '2026-01-01')).toBe(-14);
  });
});

describe('evaluateExaSeatClock — free-first global gate', () => {
  it('unconditionally skips every lane when freeAlreadyUpdated is true', () => {
    const inputs: readonly ExaSeatClockInput[] = [
      {
        lane: 'filing_window',
        today: '2026-03-10',
        filingOpen: '2026-03-01',
        filingClose: '2026-03-15',
        nextElectionDays: 90,
        candidateCount: 0,
        freeAlreadyUpdated: true,
      },
      {
        lane: 'off_ballot_cancel',
        today: '2026-04-01',
        state: 'CA',
        filingClose: '2026-03-15',
        electionDay: '2026-06-02',
        unopposedOrLowCandidates: true,
        hasCancellationRecord: false,
        freeAlreadyUpdated: true,
      },
      {
        lane: 'post_certification',
        today: '2026-12-10',
        certificationDeadline: '2026-12-01',
        hasCertifiedResult: false,
        freeAlreadyUpdated: true,
      },
      {
        lane: 'seat_flip_handover',
        today: '2027-01-10',
        termStart: '2027-01-01',
        holderMissingOrExpired: true,
        population: 25_000,
        freeAlreadyUpdated: true,
      },
      {
        lane: 'mid_term_vacancy',
        today: '2026-08-15',
        monitorTriggered: true,
        freeAlreadyUpdated: true,
      },
      {
        lane: 'dead_domain',
        today: '2026-08-15',
        consecutiveHostFailures: 5,
        population: 50_000,
        freeAlreadyUpdated: true,
      },
      {
        lane: 'annual_structural',
        today: '2026-01-15',
        sweepKind: 'gis_boundaries',
        freeAlreadyUpdated: true,
      },
    ];

    expect(inputs.map((i) => i.lane)).toEqual([...EXA_CLOCK_LANES]);
    for (const input of inputs) {
      const decision = evaluateExaSeatClock(input);
      expect(decision.fire).toBe(false);
      expect(decision.freeFirstEnforced).toBe(true);
      if (!decision.fire) {
        expect(decision.skipReason).toBe('free_already_updated');
      }
    }
  });
});

describe('Clock 1: filing_window', () => {
  const base = {
    lane: 'filing_window' as const,
    filingOpen: '2026-03-01',
    filingClose: '2026-03-15',
    nextElectionDays: 120,
    candidateCount: 0,
  };

  it('enforces exact boundary days filing_open + 3d through filing_close + 2d', () => {
    // Day before window start (+2d) -> skip
    const before = evaluateExaSeatClock({ ...base, today: '2026-03-03' });
    expect(before.fire).toBe(false);
    if (!before.fire) expect(before.skipReason).toBe('outside_window');

    // Exact start (+3d) -> fire
    const start = evaluateExaSeatClock({ ...base, today: '2026-03-04' });
    expect(start).toMatchObject({
      fire: true,
      lane: 'filing_window',
      clockReason: 'filing_window:zero_candidates',
      searchType: 'auto',
      estimatedCostMicroUsd: EXA_CLOCK_AUTO_COST_MICRO_USD,
      includeDomains: EXA_GOV_US_DOMAINS,
      startPublishedDate: undefined,
      mutatesHolders: false,
      windowStart: '2026-03-04',
      windowEnd: '2026-03-17',
    });

    // Exact end (+2d after close) -> fire
    const end = evaluateExaSeatClock({ ...base, today: '2026-03-17' });
    expect(end.fire).toBe(true);

    // Day after end (+3d after close) -> skip
    const after = evaluateExaSeatClock({ ...base, today: '2026-03-18' });
    expect(after.fire).toBe(false);
    if (!after.fire) expect(after.skipReason).toBe('outside_window');
  });

  it('enforces nextElectionDays <= 180 and candidateCount === 0 || adapterBroken', () => {
    const exact180 = evaluateExaSeatClock({
      ...base,
      today: '2026-03-10',
      nextElectionDays: 180,
    });
    expect(exact180.fire).toBe(true);

    const tooFar = evaluateExaSeatClock({
      ...base,
      today: '2026-03-10',
      nextElectionDays: 181,
    });
    expect(tooFar.fire).toBe(false);
    if (!tooFar.fire) expect(tooFar.skipReason).toBe('election_too_far');

    // Free source already populated candidates and adapter is healthy -> skip
    const sufficient = evaluateExaSeatClock({
      ...base,
      today: '2026-03-10',
      candidateCount: 4,
      adapterBroken: false,
    });
    expect(sufficient.fire).toBe(false);
    if (!sufficient.fire) expect(sufficient.skipReason).toBe('free_source_sufficient');

    // Adapter broken overrides positive candidateCount -> fire
    const broken = evaluateExaSeatClock({
      ...base,
      today: '2026-03-10',
      candidateCount: 2,
      adapterBroken: true,
    });
    expect(broken).toMatchObject({
      fire: true,
      clockReason: 'filing_window:adapter_broken',
      searchType: 'auto',
      startPublishedDate: undefined,
    });
  });
});

describe('Clock 2: off_ballot_cancel', () => {
  const base = {
    lane: 'off_ballot_cancel' as const,
    state: 'CA',
    filingClose: '2026-08-07',
    electionDay: '2026-11-03',
    unopposedOrLowCandidates: true,
    hasCancellationRecord: false,
  };

  it('enforces exact window filing_close + 7d through election_day - 14d in all Class A states', () => {
    // Day before start (+6d) -> skip
    const before = evaluateExaSeatClock({ ...base, today: '2026-08-13' });
    expect(before.fire).toBe(false);
    if (!before.fire) expect(before.skipReason).toBe('outside_window');

    // Exact start (+7d) -> fire
    const start = evaluateExaSeatClock({ ...base, today: '2026-08-14' });
    expect(start).toMatchObject({
      fire: true,
      lane: 'off_ballot_cancel',
      searchType: 'auto',
      includeDomains: EXA_GOV_US_DOMAINS,
      startPublishedDate: undefined,
      mutatesHolders: false,
      windowStart: '2026-08-14',
      windowEnd: '2026-10-20',
    });

    // Exact end (-14d) -> fire
    const end = evaluateExaSeatClock({ ...base, today: '2026-10-20' });
    expect(end.fire).toBe(true);

    // Day after end (-13d) -> skip
    const after = evaluateExaSeatClock({ ...base, today: '2026-10-21' });
    expect(after.fire).toBe(false);
    if (!after.fire) expect(after.skipReason).toBe('outside_window');

    // Every Class A state fires inside window
    for (const st of EXA_CLASS_A_CANCEL_STATES) {
      expect(evaluateExaSeatClock({ ...base, state: st, today: '2026-09-01' }).fire).toBe(true);
    }
  });

  it('skips non-Class-A states, contested races, and races already having a cancellation record', () => {
    for (const st of ['NY', 'OH', 'NC', 'PA', 'FL']) {
      const res = evaluateExaSeatClock({ ...base, state: st, today: '2026-09-01' });
      expect(res.fire).toBe(false);
      if (!res.fire) expect(res.skipReason).toBe('not_class_a_state');
    }

    const contested = evaluateExaSeatClock({
      ...base,
      today: '2026-09-01',
      unopposedOrLowCandidates: false,
    });
    expect(contested.fire).toBe(false);
    if (!contested.fire) expect(contested.skipReason).toBe('contested_race');

    const alreadyRecorded = evaluateExaSeatClock({
      ...base,
      today: '2026-09-01',
      hasCancellationRecord: true,
    });
    expect(alreadyRecorded.fire).toBe(false);
    if (!alreadyRecorded.fire)
      expect(alreadyRecorded.skipReason).toBe('cancellation_already_recorded');
  });
});

describe('Clock 3: post_certification', () => {
  const base = {
    lane: 'post_certification' as const,
    certificationDeadline: '2026-11-20',
    hasCertifiedResult: false,
  };

  it('enforces exact boundary days certification_deadline + 5d through + 30d', () => {
    // +4d -> skip
    const before = evaluateExaSeatClock({ ...base, today: '2026-11-24' });
    expect(before.fire).toBe(false);
    if (!before.fire) expect(before.skipReason).toBe('outside_window');

    // +5d -> fire
    const start = evaluateExaSeatClock({ ...base, today: '2026-11-25' });
    expect(start).toMatchObject({
      fire: true,
      lane: 'post_certification',
      clockReason: 'post_certification:missing_certified_result',
      searchType: 'auto',
      includeDomains: EXA_GOV_US_DOMAINS,
      startPublishedDate: undefined,
      mutatesHolders: false,
      windowStart: '2026-11-25',
      windowEnd: '2026-12-20',
    });

    // +30d -> fire
    expect(evaluateExaSeatClock({ ...base, today: '2026-12-20' }).fire).toBe(true);

    // +31d -> skip
    const after = evaluateExaSeatClock({ ...base, today: '2026-12-21' });
    expect(after.fire).toBe(false);
    if (!after.fire) expect(after.skipReason).toBe('outside_window');

    // Already certified -> skip
    const certified = evaluateExaSeatClock({
      ...base,
      today: '2026-12-01',
      hasCertifiedResult: true,
    });
    expect(certified.fire).toBe(false);
    if (!certified.fire) expect(certified.skipReason).toBe('certified_result_present');
  });
});

describe('Clock 4: seat_flip_handover', () => {
  const base = {
    lane: 'seat_flip_handover' as const,
    termStart: '2027-01-01',
    holderMissingOrExpired: true,
  };

  it('runs Phase A (+7d..+20d) county auto check and Phase B (+21d..+45d) unit lite fallback', () => {
    // +6d -> outside window
    const before = evaluateExaSeatClock({ ...base, today: '2027-01-07', population: 10_000 });
    expect(before.fire).toBe(false);
    if (!before.fire) expect(before.skipReason).toBe('outside_window');

    // Phase A exact start (+7d) -> county auto ($0.007), works even without unit population
    const phaseAStart = evaluateExaSeatClock({ ...base, today: '2027-01-08', population: 900 });
    expect(phaseAStart).toMatchObject({
      fire: true,
      lane: 'seat_flip_handover',
      phase: 'phase_a_county_directory',
      scope: 'county',
      clockReason: 'seat_flip_handover:phase_a_county_directory',
      searchType: 'auto',
      estimatedCostMicroUsd: EXA_CLOCK_AUTO_COST_MICRO_USD,
      includeDomains: EXA_GOV_US_DOMAINS,
      startPublishedDate: undefined,
      mutatesHolders: false,
      windowStart: '2027-01-08',
      windowEnd: '2027-01-21',
    });

    // Phase A exact end (+20d)
    const phaseAEnd = evaluateExaSeatClock({ ...base, today: '2027-01-21' });
    expect(phaseAEnd).toMatchObject({ fire: true, phase: 'phase_a_county_directory' });

    // Phase B exact start (+21d) with population >= 2500 -> unit lite ($0.004), open search
    const phaseBStart = evaluateExaSeatClock({ ...base, today: '2027-01-22', population: 2_500 });
    expect(phaseBStart).toMatchObject({
      fire: true,
      lane: 'seat_flip_handover',
      phase: 'phase_b_unit_fallback',
      scope: 'unit',
      clockReason: 'seat_flip_handover:phase_b_unit_fallback',
      searchType: 'lite',
      estimatedCostMicroUsd: EXA_CLOCK_LITE_COST_MICRO_USD,
      includeDomains: undefined,
      startPublishedDate: undefined,
      mutatesHolders: false,
      windowStart: '2027-01-22',
      windowEnd: '2027-02-15',
    });

    // Phase B exact end (+45d)
    expect(evaluateExaSeatClock({ ...base, today: '2027-02-15', population: 5_000 }).fire).toBe(
      true,
    );

    // Day after Phase B (+46d) -> skip
    const after = evaluateExaSeatClock({ ...base, today: '2027-02-16', population: 50_000 });
    expect(after.fire).toBe(false);
    if (!after.fire) expect(after.skipReason).toBe('outside_window');
  });

  it('skips Phase B unit-level fallback when population < 2,500 and skips both phases when holder is current', () => {
    const tiny = evaluateExaSeatClock({ ...base, today: '2027-01-25', population: 2_499 });
    expect(tiny.fire).toBe(false);
    if (!tiny.fire) {
      expect(tiny.skipReason).toBe('below_population_threshold');
      expect(tiny.phase).toBe('phase_b_unit_fallback');
    }

    const noPop = evaluateExaSeatClock({ ...base, today: '2027-01-25', population: null });
    expect(noPop.fire).toBe(false);
    if (!noPop.fire) expect(noPop.skipReason).toBe('below_population_threshold');

    const current = evaluateExaSeatClock({
      ...base,
      today: '2027-01-10',
      holderMissingOrExpired: false,
      population: 50_000,
    });
    expect(current.fire).toBe(false);
    if (!current.fire) expect(current.skipReason).toBe('holder_already_current');
  });
});

describe('Clock 5: mid_term_vacancy', () => {
  it('fires on weekly cadence or monitor trigger with startPublishedDate = today - 14d and mutatesHolders = false', () => {
    const weekly = evaluateExaSeatClock({
      lane: 'mid_term_vacancy',
      today: '2026-08-20',
      lastCheckedOn: '2026-08-13',
    });
    expect(weekly).toMatchObject({
      fire: true,
      lane: 'mid_term_vacancy',
      clockReason: 'mid_term_vacancy:weekly_sweep',
      searchType: 'auto',
      estimatedCostMicroUsd: EXA_CLOCK_AUTO_COST_MICRO_USD,
      includeDomains: EXA_GOV_US_DOMAINS,
      startPublishedDate: '2026-08-06',
      mutatesHolders: false,
    });

    // Checked 6 days ago and no monitor trigger -> skip
    const tooSoon = evaluateExaSeatClock({
      lane: 'mid_term_vacancy',
      today: '2026-08-20',
      lastCheckedOn: '2026-08-14',
    });
    expect(tooSoon.fire).toBe(false);
    if (!tooSoon.fire) expect(tooSoon.skipReason).toBe('cadence_not_due');

    // Monitor trigger overrides cadence -> fire immediately
    const monitor = evaluateExaSeatClock({
      lane: 'mid_term_vacancy',
      today: '2026-08-20',
      lastCheckedOn: '2026-08-19',
      monitorTriggered: true,
    });
    expect(monitor).toMatchObject({
      fire: true,
      clockReason: 'mid_term_vacancy:monitor_lead',
      startPublishedDate: '2026-08-06',
      mutatesHolders: false,
    });
  });
});

describe('Clock 6: dead_domain', () => {
  it('fires only on exact recorded day with >= 3 failures and (pop >= 2500 || isRegistryHost)', () => {
    const unitFire = evaluateExaSeatClock({
      lane: 'dead_domain',
      today: '2026-09-10',
      recordedOn: '2026-09-10',
      consecutiveHostFailures: 3,
      population: 2_500,
    });
    expect(unitFire).toMatchObject({
      fire: true,
      lane: 'dead_domain',
      scope: 'unit',
      clockReason: 'dead_domain:unit_host_down',
      searchType: 'lite',
      estimatedCostMicroUsd: EXA_CLOCK_LITE_COST_MICRO_USD,
      includeDomains: undefined,
      startPublishedDate: undefined,
      mutatesHolders: false,
    });

    // Registry host bypasses population threshold
    const registryFire = evaluateExaSeatClock({
      lane: 'dead_domain',
      today: '2026-09-10',
      recordedOn: '2026-09-10',
      consecutiveHostFailures: 3,
      population: null,
      isRegistryHost: true,
    });
    expect(registryFire).toMatchObject({
      fire: true,
      scope: 'registry',
      clockReason: 'dead_domain:registry_host_down',
      searchType: 'lite',
      includeDomains: undefined,
    });

    // Only 2 failures -> skip
    const twoFails = evaluateExaSeatClock({
      lane: 'dead_domain',
      today: '2026-09-10',
      consecutiveHostFailures: 2,
      population: 50_000,
    });
    expect(twoFails.fire).toBe(false);
    if (!twoFails.fire) expect(twoFails.skipReason).toBe('insufficient_host_failures');

    // Recorded on a different day -> skip
    const staleDay = evaluateExaSeatClock({
      lane: 'dead_domain',
      today: '2026-09-11',
      recordedOn: '2026-09-10',
      consecutiveHostFailures: 4,
      population: 50_000,
    });
    expect(staleDay.fire).toBe(false);
    if (!staleDay.fire) expect(staleDay.skipReason).toBe('outside_window');

    // Small non-registry unit (< 2500) -> skip
    const smallUnit = evaluateExaSeatClock({
      lane: 'dead_domain',
      today: '2026-09-10',
      consecutiveHostFailures: 4,
      population: 1_200,
      isRegistryHost: false,
    });
    expect(smallUnit.fire).toBe(false);
    if (!smallUnit.fire) expect(smallUnit.skipReason).toBe('below_population_threshold');
  });
});

describe('Clock 7: annual_structural', () => {
  it('fires GIS boundary audits in Q1 (months 1-3) and skips months 4-12 or already completed year', () => {
    for (const date of ['2026-01-01', '2026-02-15', '2026-03-31']) {
      const res = evaluateExaSeatClock({
        lane: 'annual_structural',
        today: date,
        sweepKind: 'gis_boundaries',
      });
      expect(res).toMatchObject({
        fire: true,
        clockReason: 'annual_structural:q1_gis_audit',
        searchType: 'auto',
        includeDomains: EXA_GIS_DOMAINS,
        startPublishedDate: undefined,
      });
    }

    const q2 = evaluateExaSeatClock({
      lane: 'annual_structural',
      today: '2026-04-01',
      sweepKind: 'gis_boundaries',
    });
    expect(q2.fire).toBe(false);
    if (!q2.fire) expect(q2.skipReason).toBe('outside_window');

    const alreadyDone = evaluateExaSeatClock({
      lane: 'annual_structural',
      today: '2026-02-10',
      sweepKind: 'gis_boundaries',
      lastCompletedYear: 2026,
    });
    expect(alreadyDone.fire).toBe(false);
    if (!alreadyDone.fire) expect(alreadyDone.skipReason).toBe('already_completed_cycle');
  });

  it('fires semi-annual meeting portal sweeps only in January (1) and July (7)', () => {
    for (const date of ['2026-01-05', '2026-07-20']) {
      const res = evaluateExaSeatClock({
        lane: 'annual_structural',
        today: date,
        sweepKind: 'meeting_portals',
      });
      expect(res).toMatchObject({
        fire: true,
        clockReason: 'annual_structural:semiannual_portal_sweep',
        searchType: 'auto',
        includeDomains: EXA_PORTAL_DOMAINS,
        startPublishedDate: undefined,
      });
    }

    for (const date of ['2026-02-01', '2026-06-30', '2026-08-01', '2026-12-30']) {
      const res = evaluateExaSeatClock({
        lane: 'annual_structural',
        today: date,
        sweepKind: 'meeting_portals',
      });
      expect(res.fire).toBe(false);
      if (!res.fire) expect(res.skipReason).toBe('outside_window');
    }

    const alreadyDone = evaluateExaSeatClock({
      lane: 'annual_structural',
      today: '2026-07-15',
      sweepKind: 'meeting_portals',
      lastCompletedYear: 2026,
      lastCompletedMonth: 7,
    });
    expect(alreadyDone.fire).toBe(false);
    if (!alreadyDone.fire) expect(alreadyDone.skipReason).toBe('already_completed_cycle');
  });
});

describe('Held-address-first hard gate in evaluateExaSeatClock', () => {
  it('refuses paid Exa search (held_address_unread) until every held URL from input or registry is read', () => {
    const held = [
      'https://www.fixture-county.gov/elected-officials/',
      'https://www.fixture-county.gov/directory.pdf',
    ];

    expect(unreadHeldUrls(held, [])).toEqual([
      'https://www.fixture-county.gov/elected-officials',
      'https://www.fixture-county.gov/directory.pdf',
    ]);

    // 1. Unread heldUrls blocks firing even inside an open window.
    const blocked = evaluateExaSeatClock({
      lane: 'seat_flip_handover',
      today: '2027-01-12',
      termStart: '2027-01-01',
      holderMissingOrExpired: true,
      heldUrls: held,
      readUrls: ['https://www.fixture-county.gov/elected-officials'],
    });
    expect(blocked).toMatchObject({
      fire: false,
      skipReason: 'held_address_unread',
      clockReason: 'seat_flip_handover:skip:held_address_unread',
    });

    // 2. Registry lookup via unitKey/geoid also blocks until all discovered addresses are read.
    const blockedByLookup = evaluateExaSeatClock({
      lane: 'post_certification',
      today: '2026-12-10',
      certificationDeadline: '2026-12-01',
      hasCertifiedResult: false,
      geoid: '37183',
      heldAddressLookup: (key) =>
        key === '37183' ? ['https://www.wake.gov/elections/results.pdf'] : [],
      readUrls: [],
    });
    expect(blockedByLookup).toMatchObject({
      fire: false,
      skipReason: 'held_address_unread',
    });

    // 3. Once every held address has been read, the clock permits Exa to fire.
    const allowed = evaluateExaSeatClock({
      lane: 'seat_flip_handover',
      today: '2027-01-12',
      termStart: '2027-01-01',
      holderMissingOrExpired: true,
      heldUrls: held,
      readUrls: new Set([
        'https://www.fixture-county.gov/elected-officials',
        'https://www.fixture-county.gov/directory.pdf',
      ]),
    });
    expect(allowed.fire).toBe(true);
  });
});
