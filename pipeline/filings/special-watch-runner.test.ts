import { describe, expect, it } from 'vitest';
import { loadSpecialWatchList } from '../lib/data-files.ts';
import { filingsRunContext } from '../testing/filings.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  convertSignedOrderToRaceWatch,
  planSpecialWatchChecks,
  readSpecialWatchState,
  runSpecialWatchChecks,
} from './special-watch-runner.ts';

describe('scheduled daily caller for pending special-order watches', () => {
  it('consumes all 17 pending watches across CA, DC, FL, IA, MN, MS, NY, RI, TN, TX, WI starting Jan 2 without creating vacancies or elections', async () => {
    const entries = await loadSpecialWatchList();
    expect(entries).toHaveLength(17);

    const states = [...new Set(entries.map((entry) => entry.state))].sort();
    expect(states).toEqual(['CA', 'DC', 'FL', 'IA', 'MN', 'MS', 'NY', 'RI', 'TN', 'TX', 'WI']);

    const bucket = createMemoryBucket();

    // Before Dec 30 (2026-12-29): none due yet, zero vacancies/elections created.
    const beforeCtx = filingsRunContext({
      bucket,
      now: new Date('2026-12-29T15:00:00.000Z'),
    });
    const beforeResult = await runSpecialWatchChecks(beforeCtx);
    expect(beforeResult.totalWatches).toBe(17);
    expect(beforeResult.checkedCount).toBe(0);
    expect(beforeResult.manualReviewCount).toBe(0);
    expect(beforeResult.expiredInReviewCount).toBe(0);
    expect(beforeResult.plan.every((item) => item.action === 'before_watch_window')).toBe(true);
    expect(beforeResult.createdVacancies).toEqual([]);
    expect(beforeResult.createdElectionsByWatchAlone).toEqual([]);

    // On Jan 2 (2027-01-02T15:00:00Z): all 16 reachable publishers check once; blocked TN goes to
    // manual review with ZERO automated fetch!
    const fetchedIds: string[] = [];
    const jan2Ctx = filingsRunContext({
      bucket,
      now: new Date('2027-01-02T15:00:00.000Z'),
    });
    const jan2Result = await runSpecialWatchChecks(jan2Ctx, {
      checkOrder: (item) => {
        expect(item.automatedFetchPermitted).toBe(true);
        expect(item.entry.order_source_access).toBe('reachable');
        fetchedIds.push(item.entry.id);
        return Promise.resolve({
          id: item.entry.id,
          comparableCheckAt: '2027-01-02T15:00:00.000Z',
          signedOrder: null,
          checkedVia: 'automated_publisher' as const,
        });
      },
    });

    expect(jan2Result.checkedCount).toBe(16);
    expect(jan2Result.manualReviewCount).toBe(1);
    expect(fetchedIds).toHaveLength(16);
    expect(fetchedIds).not.toContain('tn-senate-31');

    const tnItem = jan2Result.plan.find((item) => item.entry.id === 'tn-senate-31');
    expect(tnItem?.action).toBe('manual_review_required');
    expect(tnItem?.automatedFetchPermitted).toBe(false);
    expect(tnItem?.permittedPublisher).toBe('sos.tn.gov');

    // Watches NEVER create vacancies or elections by themselves.
    expect(jan2Result.createdVacancies).toEqual([]);
    expect(jan2Result.createdElectionsByWatchAlone).toEqual([]);
    expect(jan2Result.plan.map((item) => [item.createsVacancy, item.createsElection])).toEqual(
      jan2Result.plan.map(() => [false, false]),
    );

    // Persisted durable state records last comparable check for every reachable order.
    const saved = await readSpecialWatchState(bucket);
    expect(saved?.records).toHaveLength(17);
    expect(saved?.records.find((r) => r.id === 'ca-senate-11')?.last_comparable_check_at).toBe(
      '2027-01-02T15:00:00.000Z',
    );
    expect(saved?.records.find((r) => r.id === 'tn-senate-31')?.review_required).toBe(true);

    // Re-running on the same local day sees reachable orders already checked today.
    const sameDayPlan = planSpecialWatchChecks({
      entries,
      previousState: saved,
      now: new Date('2027-01-02T19:00:00.000Z'),
      zoneOf: () => 'America/New_York',
    });
    expect(sameDayPlan.filter((item) => item.action === 'already_checked_today')).toHaveLength(16);
  });

  it('carries overdue awaiting watches past expiry (watch_to) into explicit review', async () => {
    const bucket = createMemoryBucket();
    const afterExpiryCtx = filingsRunContext({
      bucket,
      now: new Date('2027-02-24T15:00:00.000Z'),
    });

    const result = await runSpecialWatchChecks(afterExpiryCtx);
    expect(result.expiredInReviewCount).toBe(17);
    expect(result.plan.every((item) => item.action === 'carry_overdue_to_review')).toBe(true);
    expect(result.plan.every((item) => item.overduePastExpiry)).toBe(true);
    expect(result.state.records.every((r) => r.signed_order_status === 'expired_in_review')).toBe(
      true,
    );
    expect(result.state.records.every((r) => r.review_required)).toBe(true);
  });

  it('converts a verified signed order into a race, filing watch, and track/results/transition obligations', async () => {
    const entries = await loadSpecialWatchList();
    const caSenate11 = entries.find((entry) => entry.id === 'ca-senate-11');
    expect(caSenate11).toBeDefined();
    if (caSenate11 === undefined) return;

    const conversion = convertSignedOrderToRaceWatch({
      watch: caSenate11,
      now: new Date('2027-01-06T18:00:00.000Z'),
      signedOrder: {
        orderId: 'ca-proc-2027-01',
        orderUrl: 'https://www.gov.ca.gov/newsroom/proclamation-senate-11-example',
        authority: 'state:CA',
        signedOn: '2027-01-05',
        electionDate: '2027-05-18',
        primaryDate: '2027-03-16',
        termEnd: '2028-12-04',
        filingOpensOn: '2027-01-08',
        filingClosesOn: '2027-01-22',
        filingTrack: 'nonpartisan',
        quote: 'Proclamation calling a special election for State Senate District 11.',
        ruleCitation: 'Cal. Elec. Code 10700',
        separateVacancyEvidence: null,
      },
    });

    expect(conversion.status).toBe('converted');
    if (conversion.status !== 'converted') return;

    expect(conversion.specialElectionEntry.id).toBe('ca-senate-11-2027-05-18');
    expect(conversion.specialElectionEntry.state).toBe('CA');
    expect(conversion.specialElectionEntry.election_date).toBe('2027-05-18');
    expect(conversion.specialElectionEntry.primary_date).toBe('2027-03-16');
    expect(conversion.specialElectionEntry.target.district_key).toBe('tiger:sldu:06011');
    expect(conversion.filingWatch).toEqual({
      state: 'CA',
      jurisdictionKey: null,
      opensOn: '2027-01-08',
      closesOn: '2027-01-22',
      electionDate: '2027-05-18',
    });
    expect(conversion.obligations.filingTrackObligation.kind).toBe('filing_track');
    expect(conversion.obligations.resultsObligation.kind).toBe('results');
    expect(conversion.obligations.transitionObligation.kind).toBe('transition');
    expect(conversion.obligations.transitionObligation.requiresSeparateServiceProof).toBe(true);
  });

  it('keeps a contingent seat occupied until separate verified vacancy evidence confirms the seat is vacated', async () => {
    const entries = await loadSpecialWatchList();
    const contingent = entries.find((entry) => entry.id === 'ca-assembly-17');
    expect(contingent?.contingent).toBe(true);
    if (contingent === undefined) return;

    // Without separate verified vacancy evidence, contingent seat MUST stay occupied!
    const held = convertSignedOrderToRaceWatch({
      watch: contingent,
      now: new Date('2027-01-10T18:00:00.000Z'),
      signedOrder: {
        orderId: 'ca-proc-contingent-premature',
        orderUrl: 'https://www.gov.ca.gov/newsroom/assembly-17-draft',
        authority: 'state:CA',
        signedOn: '2027-01-09',
        electionDate: '2027-07-13',
        primaryDate: null,
        termEnd: '2028-12-04',
        filingOpensOn: '2027-01-15',
        filingClosesOn: '2027-02-05',
        filingTrack: 'nonpartisan',
        quote: 'Anticipated vacancy in Assembly District 17.',
        ruleCitation: null,
        separateVacancyEvidence: null,
      },
    });
    expect(held.status).toBe('held_contingent_seat_occupied');
    expect(held.seatVacated).toBe(false);
    expect(held.incumbentRemainsOnScreen).toBe(true);

    // Once separate verified vacancy evidence arrives, conversion succeeds cleanly.
    const converted = convertSignedOrderToRaceWatch({
      watch: contingent,
      now: new Date('2027-05-25T18:00:00.000Z'),
      signedOrder: {
        orderId: 'ca-proc-2027-02',
        orderUrl: 'https://www.gov.ca.gov/newsroom/proclamation-assembly-17-example',
        authority: 'state:CA',
        signedOn: '2027-05-24',
        electionDate: '2027-09-14',
        primaryDate: null,
        termEnd: '2028-12-04',
        filingOpensOn: '2027-05-26',
        filingClosesOn: '2027-06-11',
        filingTrack: 'nonpartisan',
        quote: 'Proclamation calling a special election for Assembly District 17.',
        ruleCitation: 'Cal. Elec. Code 10700',
        separateVacancyEvidence: {
          verified: true,
          vacatedOn: '2027-05-22',
          sourceUrl: 'https://assembly.example.invalid/journal/resignation-17',
          authority: 'state:CA',
          quote: 'Resignation entered in the Assembly Daily Journal effective May 22, 2027.',
        },
      },
    });
    expect(converted.status).toBe('converted');
    expect(converted.seatVacated).toBe(true);
    expect(converted.incumbentRemainsOnScreen).toBe(false);
  });
});
