import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AllowedFilingRowSchema, filingKey } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { expectNoPersonalData } from '../../../testing/filings.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type { RawPart } from '../../types.ts';
import { coParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import { CO_SOS_COLUMNS, coSos, combineCoParts, parseCoLists } from './adapter.ts';
import {
  CO_SOS_PARTY_ALIASES,
  CO_SOS_PRESENCE,
  CO_SOS_WITHDRAWN,
  CO_SOS_WRITE_IN,
  coSosParty,
} from './status-map.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__');
const LIST = readFileSync(join(FIXTURES, 'co-sos-2026-12-06.csv'));
const MALFORMED = readFileSync(join(FIXTURES, 'co-sos-malformed.csv'));
const GENERAL = 'https://www.coloradosos.gov/pubs/elections/vote/generalCandidates.html';
const GENERAL_LABEL =
  '2026 General Election Official Candidate List, General Election: November 3, 2026';
const PRIMARY = 'https://www.coloradosos.gov/pubs/elections/vote/primaryCandidates.html';
const PRIMARY_LABEL =
  '2026 Official Primary Election Candidate List, Primary Election: June 30, 2026';

/** The fixture's struck-through names, read off the saved pages by hand. */
const STRUCK = ['Duane L Gurule', 'Mel Tewahade'];

function page(
  rows: readonly string[],
  head: readonly string[] = CO_SOS_COLUMNS,
  extra = '',
): Uint8Array {
  const th = head.map((cell) => `<th scope="col">${cell}</th>`).join('');
  return new TextEncoder().encode(
    `<html><body><table class="w3-table"><thead><tr>${th}</tr></thead><tbody>${rows.join('')}</tbody></table>${extra}</body></html>`,
  );
}

function part(url: string, label: string, body: Uint8Array): RawPart {
  return { url, label, fetchedAt: '2026-12-06T18:00:32.000Z', body };
}

function tr(cells: readonly string[]): string {
  return `<tr>${cells.map((cell) => `<td>${cell}</td>`).join('')}</tr>`;
}

/** Pages combined and parsed with the fixture's context. */
function parsePages(parts: readonly RawPart[]) {
  return coSos.parse(combineCoParts(parts), coParseContext);
}

function rowsOf(name: string) {
  return parseCoLists(LIST, coParseContext).rows.filter((filing) => filing.row.name === name);
}

describe('the Colorado candidate lists', () => {
  it('parses the saved list', () => {
    const result = coSos.parse(LIST, coParseContext);
    // 20 data rows, none unparsed (counted by hand).
    expect(result.rows).toHaveLength(20);
    expect(result.errors).toBe(0);
    for (const filing of result.rows) {
      expect(AllowedFilingRowSchema.parse(filing.row)).toEqual(filing.row);
      expect([GENERAL, PRIMARY]).toContain(filing.row.source_url);
    }
    expect(result.statusLabels).toEqual(['write in:N', 'write in:Y']);
    // Every row but the State Board of Education's (held) and the Associate County Court's is placed.
    expect(
      result.rows.filter((filing) => filing.officeHint === null).map((filing) => filing.row.name),
    ).toEqual(['Lisa Escárcega', 'Jay A. Edwards']);
  });

  it('dates each row by its election and reads judges as retention', () => {
    const [willoughby] = rowsOf('Donald Willoughby');
    expect(willoughby?.row.election_date).toBe('2026-11-03');
    expect(willoughby?.electionKind).toBe('general');
    expect(willoughby?.row.district_text).toBeNull();
    const [tewahade] = rowsOf('Mel Tewahade');
    expect(tewahade?.row.election_date).toBe('2026-06-30');
    expect(tewahade?.electionKind).toBe('primary');
    expect(tewahade?.row.source_url).toBe(PRIMARY);
    const [judge] = rowsOf('Lara M. Jimenez');
    expect(judge?.electionKind).toBe('retention');
    expect(judge?.row.jurisdiction_text).toBe('Adams');
    expect(judge?.row.party).toBeNull();
    expect(rowsOf('Chantel E. Contiguglia')[0]?.electionKind).toBe('retention');
    expect(rowsOf('Jay A. Edwards')[0]?.row.jurisdiction_text).toBe('Rio Blanco');
  });

  it('struck-through names are withdrawn', () => {
    for (const name of STRUCK) {
      expect(rowsOf(name)[0]?.row.status).toBe(CO_SOS_WITHDRAWN);
    }
    const plain = ['Fixture Plain', 'State Senate', '35', 'Fixture Party', 'N'];
    const result = parsePages([
      part(
        GENERAL,
        GENERAL_LABEL,
        page([
          tr(plain),
          tr(['<s>Fixture Struck</s>', 'State Senate', '35', 'Fixture Party', 'N']),
          tr(['<strike>Fixture Strike</strike>', 'State Senate', '35', '', 'N']),
          tr(['<del>Fixture Deleted</del>', 'State Senate', '35', '', 'N']),
          tr([
            '<span style="text-decoration: line-through">Fixture Lined</span>',
            'State Senate',
            '35',
            '',
            'N',
          ]),
          '<tr style="text-decoration:line-through"><td>Fixture Row</td><td>State Senate</td><td>35</td><td></td><td>N</td></tr>',
        ]),
      ),
    ]);
    const status = new Map(result.rows.map((filing) => [filing.row.name, filing.row.status]));
    expect(Object.fromEntries(status)).toEqual({
      'Fixture Plain': CO_SOS_PRESENCE,
      'Fixture Struck': CO_SOS_WITHDRAWN,
      'Fixture Strike': CO_SOS_WITHDRAWN,
      'Fixture Deleted': CO_SOS_WITHDRAWN,
      'Fixture Lined': CO_SOS_WITHDRAWN,
      'Fixture Row': CO_SOS_WITHDRAWN,
    });
  });

  it('other rows take the presence status', () => {
    const result = coSos.parse(LIST, coParseContext);
    for (const filing of result.rows) {
      if (STRUCK.includes(filing.row.name)) {
        continue;
      }
      const writeIn = filing.row.name === 'Donald Willoughby';
      expect(filing.row.status).toBe(writeIn ? CO_SOS_WRITE_IN : CO_SOS_PRESENCE);
    }
  });

  it('refuses a changed header', () => {
    expect(() => coSos.parse(MALFORMED, coParseContext)).toThrow(FilingFormatError);
    expect(() =>
      combineCoParts([part(GENERAL, GENERAL_LABEL, page([], ['Name', 'Office']))]),
    ).toThrow(FilingFormatError);
  });

  it('refuses an HTML error page', () => {
    const error = new TextEncoder().encode('<html><body>Service Unavailable</body></html>');
    expect(() => coSos.parse(error, coParseContext)).toThrow(FilingFormatError);
    expect(() => combineCoParts([part(GENERAL, GENERAL_LABEL, error)])).toThrow(FilingFormatError);
  });

  it('no personal data in any row', () => {
    expectNoPersonalData(coSos.parse(LIST, coParseContext).rows);
    // The lists have no contact column: contact text elsewhere on a page is never read, and a
    // table with a contact column is refused.
    const contact = ['123 Fixture St, Testville, ZZ 00000', '919-555-0100', 'fixture@example.test'];
    const result = parsePages([
      part(
        GENERAL,
        GENERAL_LABEL,
        page(
          [tr(['Fixture Person', 'State Senate', '35', 'Fixture Party', 'N'])],
          CO_SOS_COLUMNS,
          `<p>${contact.join(' ')}</p>`,
        ),
      ),
    ]);
    expect(result.rows).toHaveLength(1);
    expectNoPersonalData(result.rows);
    const text = JSON.stringify(result.rows);
    for (const value of contact) {
      expect(text).not.toContain(value);
    }
    expect(() =>
      combineCoParts([
        part(
          GENERAL,
          GENERAL_LABEL,
          page(
            [tr(['Fixture Person', 'State Senate', '35', '', 'N', contact[1] ?? ''])],
            [...CO_SOS_COLUMNS, 'Phone'],
          ),
        ),
      ]),
    ).toThrow(FilingFormatError);
  });

  it('name parts of five rows', () => {
    const parts = (name: string) => {
      const row = rowsOf(name)[0]?.row;
      return [row?.first_name, row?.middle_name, row?.last_name, row?.suffix];
    };
    expect(parts('William W. Hood, III')).toEqual(['William', 'W.', 'Hood', 'iii']);
    expect(parts('Michael J. Allen')).toEqual(['Michael', 'J.', 'Allen', null]);
    expect(parts('Duane L Gurule')).toEqual(['Duane', 'L', 'Gurule', null]);
    expect(parts('Rebecca Rankin Freyre')).toEqual(['Rebecca', 'Rankin', 'Freyre', null]);
    expect(parts('Donald Willoughby')).toEqual(['Donald', null, 'Willoughby', null]);
  });

  it('every party label is listed', () => {
    const result = coSos.parse(LIST, coParseContext);
    expect(result.partyLabels).toEqual([
      'American Constitution Party',
      'Approval Voting Party',
      'Center Party',
      'Democratic Party',
      'Forward Party',
      'Libertarian Party',
      'Republican Party',
      'Unaffiliated',
      'Unity Party',
    ]);
    expect(CO_SOS_PARTY_ALIASES.size).toBe(0);
    expect(result.partyLabels.map((label) => coSosParty(label))).toEqual([
      // The five labels that fall through to snake case (PIPE-data-parties).
      'american_constitution',
      'approval_voting',
      'center',
      'democratic',
      'forward',
      'libertarian',
      'republican',
      'independent',
      'unity',
    ]);
    expect(rowsOf('John Glenn')[0]?.row.party).toBeNull();
  });

  it('combining parts is stable', () => {
    const a = part(
      GENERAL,
      GENERAL_LABEL,
      page([tr(['Fixture A', 'US Senate', 'State', '', 'N'])]),
    );
    const b = part(
      PRIMARY,
      PRIMARY_LABEL,
      page([tr(['Fixture B', 'US Senate', 'Statewide', '', 'N'])]),
    );
    const body = combineCoParts([a, b]);
    expect(Buffer.from(combineCoParts([b, a])).equals(Buffer.from(body))).toBe(true);
    const lines = Buffer.from(body).toString('utf8').trim().split('\r\n');
    expect(lines[0]).toBe(
      '"PartUrl","PartLabel","Candidate name","Office","District","Party","Write in?","Struck"',
    );
    expect(lines.map((line) => line.split(',')[0])).toEqual([
      '"PartUrl"',
      `"${GENERAL}"`,
      `"${PRIMARY}"`,
    ]);
  });

  it('filing key of one row', () => {
    const [willoughby] = rowsOf('Donald Willoughby');
    if (willoughby === undefined) {
      throw new Error('the fixture has no such row');
    }
    expect(
      filingKey({
        state: 'CO',
        source: 'co-sos',
        electionDate: willoughby.row.election_date,
        officeText: willoughby.row.office_text,
        rawName: willoughby.row.name,
      }),
    ).toBe('CO|co-sos|2026-11-03|us senate|Donald Willoughby');
  });

  it('never requests the host', async () => {
    // The Secretary of State's terms forbid automated collection: the lists arrive only as
    // owner-saved copies stored with `filings seed`, so fetch refuses without a request.
    await expect(coSos.fetch({} as never)).rejects.toMatchObject({
      name: FilingFetchError.name,
      reason: 'disallowed',
    });
    expect(coSos.conditional).toBe(false);
  });
});
