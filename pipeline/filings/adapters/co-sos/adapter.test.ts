import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AllowedFilingRowSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { expectNoPersonalData } from '../../../testing/filings.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type { ParseContext, RawPart } from '../../types.ts';
import { CO_SOS_COLUMNS, coSos, combineCoParts, parseCoLists } from './adapter.ts';

const LIST = readFileSync(join(import.meta.dirname, '__fixtures__', 'co-sos-2026-12-06.csv'));
const EMPTY: ParseContext = {
  state: 'CO',
  today: '2026-12-06',
  checkedAt: '2026-12-06T00:00:00.000Z',
  jurisdictions: [],
  districts: [],
  offices: [],
  elections: [],
  tracks: [],
  officeholders: [],
};
const GENERAL = 'https://www.coloradosos.gov/pubs/elections/vote/generalCandidates.html';
const GENERAL_LABEL =
  '2026 General Election Official Candidate List, General Election: November 3, 2026';

function page(rows: readonly string[], head: readonly string[] = CO_SOS_COLUMNS): Uint8Array {
  const th = head.map((cell) => `<th scope="col">${cell}</th>`).join('');
  return new TextEncoder().encode(
    `<html><body><table class="w3-table"><thead><tr>${th}</tr></thead><tbody>${rows.join('')}</tbody></table></body></html>`,
  );
}

function part(url: string, label: string, body: Uint8Array): RawPart {
  return { url, label, fetchedAt: '2026-12-06T18:00:32.000Z', body };
}

function rowsOf(name: string) {
  return parseCoLists(LIST).rows.filter((filing) => filing.row.name === name);
}

describe('the Colorado candidate lists', () => {
  it('combines the pages by address, marking a struck-through row', () => {
    const plain =
      '<tr><td>Fixture Person</td><td>US Senate</td><td>State</td><td>Fixture Party</td><td>N</td></tr>';
    const struck =
      '<tr><td><span style="text-decoration: line-through;">Struck Person</span></td><td>State Senate</td><td>35</td><td></td><td>N</td></tr>';
    const a = part(GENERAL, GENERAL_LABEL, page([plain, struck]));
    const b = part('https://www.coloradosos.gov/a.html', 'primary, June 30, 2026', page([plain]));
    const body = Buffer.from(combineCoParts([a, b])).toString('utf8');
    expect(Buffer.from(combineCoParts([b, a])).equals(Buffer.from(body))).toBe(true);
    const lines = body.trim().split('\r\n');
    expect(lines[0]).toBe(
      '"PartUrl","PartLabel","Candidate name","Office","District","Party","Write in?","Struck"',
    );
    expect(lines).toHaveLength(4);
    expect(lines[1]).toContain('https://www.coloradosos.gov/a.html');
    expect(lines[3]).toMatch(/"Struck Person",.*"Y"$/u);
    expect(lines[2]).toMatch(/""$/u);
  });

  it('refuses a page without the list table or header', () => {
    expect(() =>
      combineCoParts([part(GENERAL, GENERAL_LABEL, page([], ['Name', 'Office']))]),
    ).toThrow(FilingFormatError);
    expect(() =>
      combineCoParts([
        part(GENERAL, GENERAL_LABEL, new TextEncoder().encode('<html>blocked</html>')),
      ]),
    ).toThrow(FilingFormatError);
  });

  it('gives allow-listed rows citing their own page, with no personal data', () => {
    const result = coSos.parse(LIST, EMPTY);
    expect(result.errors).toBe(0);
    expect(result.rows).toHaveLength(15);
    for (const filing of result.rows) {
      expect(AllowedFilingRowSchema.parse(filing.row)).toEqual(filing.row);
      expect(filing.row.source_url).toMatch(
        /^https:\/\/www\.coloradosos\.gov\/pubs\/elections\/vote\//u,
      );
      expect(filing.officeHint).toBeNull();
    }
    expectNoPersonalData(result.rows);
  });

  it('dates each row by its election and reads judges as retention', () => {
    const [baisley] = rowsOf('Mark Baisley');
    expect(baisley?.row.election_date).toBe('2026-11-03');
    expect(baisley?.electionKind).toBe('general');
    expect(baisley?.row.district_text).toBeNull();
    expect(baisley?.row.party).toBe('republican');
    const [weiser] = rowsOf('Phil Weiser');
    expect(weiser?.row.election_date).toBe('2026-06-30');
    expect(weiser?.electionKind).toBe('primary');
    const [judge] = rowsOf('Lara M. Jimenez');
    expect(judge?.electionKind).toBe('retention');
    expect(judge?.row.jurisdiction_text).toBe('Adams');
    expect(judge?.row.party).toBeNull();
    expect(rowsOf('Chantel E. Contiguglia')[0]?.electionKind).toBe('retention');
  });

  it('a struck row is withdrawn, a write-in qualified, every other row on the ballot', () => {
    expect(rowsOf('Duane L Gurule')[0]?.row.status).toBe('withdrawn');
    expect(rowsOf('Mel Tewahade')[0]?.row.status).toBe('withdrawn');
    expect(rowsOf('Donald Willoughby')[0]?.row.status).toBe('qualified');
    expect(rowsOf('Donald Willoughby')[0]?.row.party).toBe('independent');
    expect(rowsOf('Jenna Preston')[0]?.row.status).toBe('qualified');
    expect(rowsOf('Javier Mabrey')[0]?.row.status).toBe('on_ballot');
    expect(rowsOf('Javier Mabrey')[0]?.row.district_text).toBe('1');
  });

  it('never requests the host', async () => {
    await expect(coSos.fetch({} as never)).rejects.toMatchObject({
      name: FilingFetchError.name,
      reason: 'disallowed',
    });
  });
});
