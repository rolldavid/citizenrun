import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AllowedFilingRowSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { expectNoPersonalData } from '../../../testing/filings.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type { ParseContext, RawPart } from '../../types.ts';
import {
  MT_SOS_COLUMNS,
  MT_SOS_PERSONAL_COLUMNS,
  combineMtParts,
  mtSos,
  parseMtLists,
} from './adapter.ts';

const LIST = readFileSync(join(import.meta.dirname, '__fixtures__', 'mt-sos-2026-12-08.csv'));
const EMPTY: ParseContext = {
  state: 'MT',
  today: '2026-12-08',
  checkedAt: '2026-12-08T00:00:00.000Z',
  jurisdictions: [],
  districts: [],
  offices: [],
  elections: [],
  tracks: [],
  officeholders: [],
};
const BOM = String.fromCharCode(0xfeff);
const PRIMARY = 'https://candidatefiling.mt.gov/candidatefiling/CandidateList.aspx?e=450002928';
const GENERAL = 'https://candidatefiling.mt.gov/candidatefiling/CandidateList.aspx?e=450002987';
const PRIMARY_LABEL = 'FEDERAL PRIMARY 2026, Primary Election: June 2, 2026';
const GENERAL_LABEL = 'FEDERAL GENERAL 2026, General Election: November 3, 2026';

/** An export with the portal's header and these rows; contact cells hold fixture text. */
function exportOf(rows: readonly (readonly string[])[], head = MT_SOS_COLUMNS): Uint8Array {
  const line = (cells: readonly string[]) => cells.map((c) => `"${c}"`).join(',');
  return new TextEncoder().encode(`${BOM}${[line(head), ...rows.map(line)].join('\r\n')}\r\n`);
}

function fixtureRow(name: string, status: string): string[] {
  return [
    status,
    'Senate',
    'SENATE DISTRICT 1',
    'STATE SENATOR DISTRICT 1',
    'REGULAR',
    '4',
    name,
    'ZZ-MAILING-FIXTURE',
    'ZZ-CONTACT-FIXTURE',
    'ZZ-PHONE-FIXTURE',
    '3/4/2026 9:17:05 AM',
    'REP',
    '1',
  ];
}

function part(url: string, label: string, body: Uint8Array): RawPart {
  return { url, label, fetchedAt: '2026-12-08T06:13:31.000Z', body };
}

function rowsOf(name: string, kind?: string) {
  return parseMtLists(LIST).rows.filter(
    (filing) => filing.row.name === name && (kind === undefined || filing.electionKind === kind),
  );
}

describe('the Montana candidate lists', () => {
  it('combines the exports by address and drops the contact columns', () => {
    const a = part(PRIMARY, PRIMARY_LABEL, exportOf([fixtureRow('Fixture Person', 'FILED')]));
    const b = part(GENERAL, GENERAL_LABEL, exportOf([fixtureRow('Other Person', 'FILED')]));
    const body = Buffer.from(combineMtParts([b, a])).toString('utf8');
    expect(Buffer.from(combineMtParts([a, b])).equals(Buffer.from(body))).toBe(true);
    const lines = body.trim().split('\r\n');
    expect(lines[0]).toBe(
      '"PartUrl","PartLabel","Status","District Type","District","Race","Term Type","Term Length","Name","Filing Date","Party Preference","Ballot Order"',
    );
    expect(lines).toHaveLength(3);
    expect(lines[1]).toContain(PRIMARY);
    expect(body).not.toMatch(/ZZ-(MAILING|CONTACT|PHONE)-FIXTURE/u);
    for (const column of MT_SOS_PERSONAL_COLUMNS) {
      expect(lines[0]).not.toContain(column);
    }
  });

  it('refuses a part that is not the export', () => {
    expect(() =>
      combineMtParts([part(PRIMARY, PRIMARY_LABEL, exportOf([], ['Name', 'Race']))]),
    ).toThrow(FilingFormatError);
    expect(() =>
      combineMtParts([part(PRIMARY, PRIMARY_LABEL, new TextEncoder().encode('<html></html>'))]),
    ).toThrow(FilingFormatError);
    expect(() => parseMtLists(exportOf([fixtureRow('Fixture Person', 'FILED')]))).toThrow(
      FilingFormatError,
    );
  });

  it('gives allow-listed rows citing their own export, with no personal data', () => {
    const result = mtSos.parse(LIST, EMPTY);
    expect(result.errors).toBe(0);
    expect(result.rows).toHaveLength(15);
    for (const filing of result.rows) {
      expect(AllowedFilingRowSchema.parse(filing.row)).toEqual(filing.row);
      expect([PRIMARY, GENERAL]).toContain(filing.row.source_url);
      expect(filing.officeHint).toBeNull();
      expect(filing.row.name.startsWith('*')).toBe(false);
    }
    expectNoPersonalData(result.rows);
    expect(result.statusLabels).toEqual([
      'FILED',
      'NOMINATED',
      'PENDING PETITION',
      'REMOVED',
      'WITHDRAWN',
      'Withdrawn',
    ]);
  });

  it('dates each row by its export and reads the filing day', () => {
    const [bankhead] = rowsOf('ALANI BANKHEAD');
    expect(bankhead?.row.election_date).toBe('2026-06-02');
    expect(bankhead?.electionKind).toBe('primary');
    expect(bankhead?.row.filed_on).toBe('2026-02-26');
    expect(bankhead?.row.district_text).toBeNull();
    expect(bankhead?.row.party).toBe('democratic');
    const [alme] = rowsOf('KURT ALME');
    expect(alme?.row.election_date).toBe('2026-11-03');
    expect(alme?.electionKind).toBe('general');
    const [mercer] = rowsOf('JOHN A MERCER');
    expect(mercer?.row.office_text).toBe('DISTRICT COURT JUDGE DISTRICT 20, DEPT 2 UNEXPIRED');
    expect(mercer?.row.district_text).toBe('JUDICIAL DISTRICT 20');
    expect(mercer?.row.party).toBeNull();
  });

  it('maps the portal statuses', () => {
    expect(rowsOf('ALANI BANKHEAD')[0]?.row.status).toBe('advanced');
    expect(rowsOf('LEE CALHOUN')[0]?.row.status).toBe('filed');
    expect(rowsOf('SETH BODNAR', 'primary')[0]?.row.status).toBe('filed');
    expect(rowsOf('SETH BODNAR', 'general')[0]?.row.status).toBe('filed');
    expect(rowsOf('SETH BODNAR', 'general')[0]?.row.party).toBe('independent');
    expect(rowsOf('STEVE DAINES')[0]?.row.status).toBe('withdrawn');
    expect(rowsOf('BROOKE WINTERS')[0]?.row.status).toBe('withdrawn');
    expect(rowsOf('LYLE HEDIN')[0]?.row.status).toBe('disqualified');
    expect(rowsOf('DAVE VON ESCHEN')[0]?.row.status).toBe('withdrawn');
  });

  it('counts a row with an unknown status as an error', () => {
    const body = combineMtParts([
      part(PRIMARY, PRIMARY_LABEL, exportOf([fixtureRow('Fixture Person', 'CERTIFIED LATER')])),
    ]);
    const result = parseMtLists(body);
    expect(result.rows).toHaveLength(0);
    expect(result.errors).toBe(1);
  });

  it('never requests the host', async () => {
    await expect(mtSos.fetch({} as never)).rejects.toMatchObject({
      name: FilingFetchError.name,
      reason: 'disallowed',
    });
  });
});
