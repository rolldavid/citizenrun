import { describe, expect, it } from 'vitest';
import { FieldCountError, newReadCounts } from '../../money/bulk-format.ts';
import {
  collect,
  fieldsOf,
  fixtureText,
  linesOf,
  streetAddressesIn,
  withShortFirstLine,
} from '../../money/bulk-test-support.ts';
import { parseCcl, reconcileCclAcrossPeriods } from './ccl.ts';

describe('the ccl reader', () => {
  it('the saved excerpt parses with the expected fields', async () => {
    const counts = newReadCounts();
    const rows = await collect(
      parseCcl(linesOf(await fixtureText('ccl26.txt')), 2026, await fieldsOf('fec-ccl'), counts),
    );
    // Two lines carry a committee id where the candidate id belongs; they are dropped and counted.
    expect(rows).toHaveLength(20);
    expect(counts).toMatchObject({ lines: 22, badRows: 2 });
    // H6NJ05171|2026|2026|C00573949|H|P|259427
    expect(rows.find((row) => row.committeeId === 'C00573949')).toEqual({
      cycle: 2026,
      candidateId: 'H6NJ05171',
      candidateElectionYear: 2026,
      fecElectionYear: 2026,
      committeeId: 'C00573949',
      committeeType: 'H',
      designation: 'P',
      linkageId: '259427',
    });
    // H0AL02087|2020|2026|C00493783|H|J|259175: a joint fundraising link.
    expect(rows.find((row) => row.linkageId === '259175')).toMatchObject({
      candidateId: 'H0AL02087',
      candidateElectionYear: 2020,
      committeeId: 'C00493783',
      designation: 'J',
    });
  });

  it('a line with one field fewer fails the file', async () => {
    const text = withShortFirstLine(await fixtureText('ccl26.txt'));
    const error = await collect(parseCcl(linesOf(text), 2026, await fieldsOf('fec-ccl'))).catch(
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(FieldCountError);
    expect(error).toMatchObject({ lineNumber: 1, expected: 7, found: 6 });
  });

  it('no street-address pattern appears in any output row', async () => {
    const rows = await collect(
      parseCcl(linesOf(await fixtureText('ccl26.txt')), 2026, await fieldsOf('fec-ccl')),
    );
    expect(streetAddressesIn(rows)).toEqual([]);
  });

  it('recovers forward-year 2028/2030 principal committee links across periods, routes unmatched links for review, and never upgrades status N to statutory C', () => {
    const result = reconcileCclAcrossPeriods({
      currentCcl: [
        // 2028 candidate with principal committee in 2026 ccl, but status N in cn26.
        {
          cycle: 2026,
          candidateId: 'S8VA00999',
          candidateElectionYear: 2028,
          fecElectionYear: 2026,
          committeeId: 'C00999001',
          committeeType: 'S',
          designation: 'P',
          linkageId: '300001',
        },
        // 2028 principal link in ccl26 with no same-year row in cn26 or cn24 -> statement review.
        {
          cycle: 2026,
          candidateId: 'H8MI04777',
          candidateElectionYear: 2028,
          fecElectionYear: 2026,
          committeeId: 'C00777003',
          committeeType: 'H',
          designation: 'P',
          linkageId: '300002',
        },
      ],
      priorCcl: [
        // 2030 Senate principal committee link present only in ccl24 -> recovered, never dropped.
        {
          cycle: 2024,
          candidateId: 'S0NC00888',
          candidateElectionYear: 2030,
          fecElectionYear: 2024,
          committeeId: 'C00888002',
          committeeType: 'S',
          designation: 'P',
          linkageId: '200009',
        },
      ],
      currentCn: [
        {
          cycle: 2026,
          candidateId: 'S8VA00999',
          name: 'RIVER, JORDAN',
          electionYear: 2028,
          officeState: 'VA',
          office: 'S',
          district: '00',
          incumbentChallenger: 'C',
          status: 'N',
          principalCommitteeId: 'C00999001',
        },
      ],
      priorCn: [
        {
          cycle: 2024,
          candidateId: 'S0NC00888',
          name: 'VALE, MORGAN',
          electionYear: 2030,
          officeState: 'NC',
          office: 'S',
          district: '00',
          incumbentChallenger: 'I',
          status: 'C',
          principalCommitteeId: 'C00888002',
        },
      ],
    });

    expect(result.recoveredCount).toBe(1);
    expect(result.linkages).toHaveLength(3);

    const statusNWithPcc = result.linkages.find((item) => item.linkage.candidateId === 'S8VA00999');
    expect(statusNWithPcc?.linkage.designation).toBe('P');
    expect(statusNWithPcc?.statutoryCandidate).toBe(false);
    expect(statusNWithPcc?.needsStatementReview).toBe(false);

    const recovered2030 = result.linkages.find((item) => item.linkage.candidateId === 'S0NC00888');
    expect(recovered2030?.recoveredFromPriorPeriod).toBe(true);
    expect(recovered2030?.linkage.candidateElectionYear).toBe(2030);
    expect(recovered2030?.statutoryCandidate).toBe(true);

    expect(result.unmatchedForReview.map((item) => item.linkage.candidateId)).toEqual([
      'H8MI04777',
    ]);
    expect(result.unmatchedForReview[0]?.statutoryCandidate).toBe(false);
  });
});
