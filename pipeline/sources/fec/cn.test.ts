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
import { isStatutoryFecCandidate, mergeCnAcrossPeriods, parseCn } from './cn.ts';

describe('the cn reader', () => {
  it('the saved excerpt parses with the expected fields', async () => {
    const counts = newReadCounts();
    const rows = await collect(
      parseCn(linesOf(await fixtureText('cn26.txt')), 2026, await fieldsOf('fec-cn'), counts),
    );
    expect(rows).toHaveLength(26);
    expect(counts).toMatchObject({ lines: 26, badRows: 0 });
    // H6NJ05171|GOTTHEIMER, JOSH|DEM|2026|NJ|H|05|I|C|C00573949|<address>
    expect(rows.find((row) => row.candidateId === 'H6NJ05171')).toEqual({
      cycle: 2026,
      candidateId: 'H6NJ05171',
      name: 'GOTTHEIMER, JOSH',
      electionYear: 2026,
      officeState: 'NJ',
      office: 'H',
      district: '05',
      incumbentChallenger: 'I',
      status: 'C',
      principalCommitteeId: 'C00573949',
    });
    // P00001099|MARCINEK, ALOYSIUS R|IND|2028|US|P|||N| : a presidential row with no district,
    // no incumbency code and no principal committee.
    expect(rows.find((row) => row.candidateId === 'P00001099')).toMatchObject({
      officeState: 'US',
      office: 'P',
      district: null,
      incumbentChallenger: null,
      status: 'N',
      principalCommitteeId: null,
    });
    expect(rows.filter((row) => row.office === 'S').length).toBeGreaterThanOrEqual(3);
  });

  it('a line with one field fewer fails the file', async () => {
    const text = withShortFirstLine(await fixtureText('cn26.txt'));
    const error = await collect(parseCn(linesOf(text), 2026, await fieldsOf('fec-cn'))).catch(
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(FieldCountError);
    expect(error).toMatchObject({ lineNumber: 1, expected: 15, found: 14 });
    expect((error as Error).message).not.toContain('CARL');
  });

  it('no street-address pattern appears in any output row', async () => {
    const text = await fixtureText('cn26.txt');
    const rows = await collect(parseCn(linesOf(text), 2026, await fieldsOf('fec-cn')));
    expect(streetAddressesIn(rows)).toEqual([]);
    expect(rows.some((row) => JSON.stringify(row).includes('Fixture St'))).toBe(false);
  });

  it('never upgrades status N to statutory candidate C even with a principal committee and preserves forward-year records across periods', () => {
    expect(isStatutoryFecCandidate('N', true)).toBe(false);
    expect(isStatutoryFecCandidate('N', false)).toBe(false);
    expect(isStatutoryFecCandidate('F', true)).toBe(false);
    expect(isStatutoryFecCandidate('P', true)).toBe(false);
    expect(isStatutoryFecCandidate(null, true)).toBe(false);
    expect(isStatutoryFecCandidate('C', false)).toBe(true);
    expect(isStatutoryFecCandidate('C', true)).toBe(true);

    const merged = mergeCnAcrossPeriods(
      [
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
      [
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
    );
    expect(merged).toHaveLength(2);
    expect(merged.find((r) => r.candidateId === 'S8VA00999')?.status).toBe('N');
    expect(merged.find((r) => r.candidateId === 'S0NC00888')?.electionYear).toBe(2030);
  });
});
