import { join } from 'node:path';
import { AllowedFilingRowSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { expectNoPersonalData } from '../../../testing/filings.ts';
import { readSavedSample } from '../../../testing/saved-sample.ts';
import { FilingFormatError } from '../../types.ts';
import {
  CO_DENVER_ELECTION_DATE,
  CO_DENVER_SOURCE_ID,
  CO_DENVER_URL,
  coDenverCandidates,
  mapDenverOfficeSlug,
  parseCoDenverCandidates,
  parseDenverDate,
  resolveDenverCandidateStatus,
} from './adapter.ts';

const FIXTURE = join(import.meta.dirname, '__fixtures__', 'denver-2027-candidates.html');

describe('Denver 2027 municipal candidate tracking adapter', () => {
  it('parses the real saved sample of all 69 candidates with zero errors and verified status counts', async () => {
    const { bytes, meta } = await readSavedSample(FIXTURE);
    expect(meta.url).toBe(CO_DENVER_URL);

    const result = parseCoDenverCandidates(bytes);
    expect(result.errors).toBe(0);
    expect(result.rows).toHaveLength(69);
    expectNoPersonalData(result.rows);

    const byStatus = new Map<string, number>();
    const byOfficeHint = new Map<string, number>();
    for (const item of result.rows) {
      expect(AllowedFilingRowSchema.parse(item.row)).toEqual(item.row);
      expect(item.electionKind).toBe('general');
      expect(item.row.election_date).toBe(CO_DENVER_ELECTION_DATE);
      expect(item.row.jurisdiction_text).toBe('Denver');
      expect(item.row.party).toBeNull();
      expect(item.row.name).not.toMatch(/withdrawn/iu);
      expect(item.officeHint).not.toBeNull();

      byStatus.set(item.row.status, (byStatus.get(item.row.status) ?? 0) + 1);
      if (item.officeHint !== null) {
        byOfficeHint.set(item.officeHint, (byOfficeHint.get(item.officeHint) ?? 0) + 1);
      }
    }

    expect(Object.fromEntries([...byStatus.entries()].sort())).toEqual({
      filed: 50,
      qualified: 12,
      withdrawn: 7,
    });
    expect(byOfficeHint.get('co-denver-city-mayor')).toBe(12);
    expect(byOfficeHint.get('co-denver-city-auditor')).toBe(2);
    expect(byOfficeHint.get('co-denver-city-denver-clerk-and-recorder')).toBe(1);
    expect(byOfficeHint.get('co-denver-city-council-at-large')).toBe(8);
    for (let d = 1; d <= 11; d += 1) {
      expect(byOfficeHint.get(`co-denver-city-council-district-${String(d)}`)).toBeGreaterThan(0);
    }

    // Spot-check qualified, withdrawn, and filed rows from the live sample.
    const qualifiedMayor = result.rows.find((r) => r.row.name === 'Lisa Calderón');
    expect(qualifiedMayor).toMatchObject({
      officeHint: 'co-denver-city-mayor',
      row: { status: 'qualified', filed_on: '2026-02-03', election_date: '2027-04-06' },
    });

    const withdrawnMayor = result.rows.find((r) => r.row.name === 'Angela Czubatiuk');
    expect(withdrawnMayor).toMatchObject({
      officeHint: 'co-denver-city-mayor',
      row: { status: 'withdrawn', filed_on: '2024-07-04' },
    });

    const filedMayor = result.rows.find((r) => r.row.name === 'Robert Treta');
    expect(filedMayor).toMatchObject({
      officeHint: 'co-denver-city-mayor',
      row: { status: 'filed', filed_on: '2024-02-16' },
    });
  });

  it('parses helper rules for dates, offices, and withdrawn/qualified status cleanly', () => {
    expect(coDenverCandidates.id).toBe(CO_DENVER_SOURCE_ID);
    expect(coDenverCandidates.state).toBe('CO');
    expect(coDenverCandidates.coversLocalOffices).toBe(true);

    expect(parseDenverDate('2/16/24')).toBe('2024-02-16');
    expect(parseDenverDate('12/18/26')).toBe('2026-12-18');
    expect(parseDenverDate('----')).toBeNull();
    expect(parseDenverDate('2/30/26')).toBeNull();

    expect(mapDenverOfficeSlug('Mayor')).toEqual({
      officeSlug: 'co-denver-city-mayor',
      districtText: null,
    });
    expect(mapDenverOfficeSlug('Clerk & Recorder')).toEqual({
      officeSlug: 'co-denver-city-denver-clerk-and-recorder',
      districtText: null,
    });
    expect(mapDenverOfficeSlug('City Council At-Large Seat A')).toEqual({
      officeSlug: 'co-denver-city-council-at-large',
      districtText: 'At-Large Seat A',
    });
    expect(mapDenverOfficeSlug('City Council District 11')).toEqual({
      officeSlug: 'co-denver-city-council-district-11',
      districtText: 'District 11',
    });

    expect(resolveDenverCandidateStatus('Jane Doe (Withdrawn)', 'Yes')).toEqual({
      name: 'Jane Doe',
      status: 'withdrawn',
      statusLabel: 'Withdrawn',
    });
    expect(resolveDenverCandidateStatus('Jane Doe', 'Yes')).toEqual({
      name: 'Jane Doe',
      status: 'qualified',
      statusLabel: 'Yes',
    });
    expect(resolveDenverCandidateStatus('Jane Doe', '----')).toEqual({
      name: 'Jane Doe',
      status: 'filed',
      statusLabel: '----',
    });
  });

  it('rejects HTML without the expected Denver table header', () => {
    expect(() =>
      parseCoDenverCandidates(
        Buffer.from('<html><body><table><tr><th>Wrong</th></tr></table></body></html>'),
      ),
    ).toThrow(FilingFormatError);
  });
});
