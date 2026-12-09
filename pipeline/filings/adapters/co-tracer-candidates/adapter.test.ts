import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AllowedFilingRowSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { expectNoPersonalData } from '../../../testing/filings.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type { ParseContext, RawPart } from '../../types.ts';
import { combineCoTracerParts, coTracerCandidates, parseCoTracerLists } from './adapter.ts';

const LIST = readFileSync(
  join(import.meta.dirname, '__fixtures__', 'co-tracer-candidates-2026-12-08.csv'),
);
const EMPTY: ParseContext = {
  state: 'CO',
  today: '2026-12-08',
  checkedAt: '2026-12-08T00:00:00.000Z',
  jurisdictions: [],
  districts: [],
  offices: [],
  elections: [],
  tracks: [],
  officeholders: [],
};
const SEARCH = 'https://tracer.sos.colorado.gov/PublicSite/Search.aspx';
const HEAD =
  '"CandidateName","Party","ElectionYear","Jurisdiction","Office","District","CampaignStatus","CandidateStatus","CandidateID"';

function part(label: string, lines: readonly string[]): RawPart {
  return {
    url: SEARCH,
    label,
    fetchedAt: '2026-12-08T06:15:15.000Z',
    body: new TextEncoder().encode(`${[HEAD, ...lines].join('\r\n')}\r\n`),
  };
}

function rowsOf(name: string) {
  return parseCoTracerLists(LIST).rows.filter((filing) => filing.row.name === name);
}

describe('the Colorado TRACER candidate registrations', () => {
  it('combines the exports by address and label, reading a quote the export does not double', () => {
    const a = part('election year 2026', [
      '"DOE, JANE "JJ"","Democratic","2026","DENVER","Sheriff","","Active","Active","1"',
    ]);
    const b = part('election year 2024', [
      '"ROE, RICHARD","Republican","2024","STATEWIDE","Colorado Senate","Senate District 1","Inactive","Terminated","2"',
    ]);
    const body = Buffer.from(combineCoTracerParts([a, b])).toString('utf8');
    expect(Buffer.from(combineCoTracerParts([b, a])).equals(Buffer.from(body))).toBe(true);
    const lines = body.trim().split('\r\n');
    expect(lines).toHaveLength(3);
    expect(lines[1]).toContain('"election year 2024","ROE, RICHARD"');
    expect(lines[2]).toContain('"DOE, JANE ""JJ"""');
    const [doe] = parseCoTracerLists(new TextEncoder().encode(body)).rows.filter(
      (filing) => filing.row.office_text === 'Sheriff, DENVER',
    );
    expect(doe?.row.name).toBe('DOE, JANE "JJ"');
  });

  it('refuses a part that is not the export', () => {
    expect(() => combineCoTracerParts([part('x', ['"a","b"'])])).toThrow(FilingFormatError);
    expect(() =>
      combineCoTracerParts([
        { ...part('x', []), body: new TextEncoder().encode('<html>blocked</html>') },
      ]),
    ).toThrow(FilingFormatError);
  });

  it('gives allow-listed registrations citing the search, with no personal data', () => {
    const result = coTracerCandidates.parse(LIST, EMPTY);
    expect(result.errors).toBe(0);
    expect(result.rows).toHaveLength(12);
    expect(result.withheld).toBe(2);
    for (const filing of result.rows) {
      expect(AllowedFilingRowSchema.parse(filing.row)).toEqual(filing.row);
      expect(filing.row.source_url).toBe(SEARCH);
      expect(filing.row.status).toBe('committee_registered');
      expect(filing.row.filed_on).toBeNull();
      expect(filing.officeHint).toBeNull();
    }
    expectNoPersonalData(result.rows);
    expect(result.statusLabels).toEqual(['Active', 'Terminated']);
  });

  it("dates a registration by its year's November general, a judge's as retention", () => {
    const [governor] = rowsOf('ARCHULETA, NATHANIEL');
    expect(governor?.row.election_date).toBe('2026-11-03');
    expect(governor?.electionKind).toBe('general');
    expect(governor?.row.jurisdiction_text).toBeNull();
    expect(governor?.row.party).toBe('independent');
    expect(governor?.row.last_name).toBe('ARCHULETA');
    const [senator] = rowsOf('ABSHIER, NATALIE');
    expect(senator?.row.election_date).toBe('2024-11-05');
    expect(senator?.row.district_text).toBe('Senate District 23');
    expect(senator?.row.office_text).toBe('Colorado Senate, Senate District 23');
    expect(rowsOf('ALEXANDER, WILLIAM')[0]?.electionKind).toBe('retention');
    expect(rowsOf('BOATRIGHT, BRIAN')[0]?.electionKind).toBe('retention');
    const [sheriff] = rowsOf('BOSTON, JASON');
    expect(sheriff?.row.jurisdiction_text).toBe('EAGLE');
    expect(sheriff?.row.office_text).toBe('Sheriff, EAGLE');
    expect(sheriff?.row.status).toBe('committee_registered');
    expect(rowsOf('ABBLETT, JOSHUA')[0]?.row.party).toBe('green');
  });

  it('withholds special district and school board registrations, which name no election day', () => {
    expect(rowsOf('AMEN, BLAKE')).toHaveLength(0);
    expect(rowsOf('BOLITHO, SCOTT')).toHaveLength(0);
  });

  it('never requests the host', async () => {
    await expect(coTracerCandidates.fetch({} as never)).rejects.toMatchObject({
      name: FilingFetchError.name,
      reason: 'disallowed',
    });
  });
});
