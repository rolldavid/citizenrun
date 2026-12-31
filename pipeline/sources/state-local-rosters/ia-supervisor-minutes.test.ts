import { describe, expect, it } from 'vitest';
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import {
  IA_SUPERVISOR_MINUTES,
  SOURCE_IDS,
  loadIaSupervisorMinutesRegistry,
  parseIaSupervisorMinutesText,
  readIaSupervisorMinutes,
  rowsFromIaSupervisorMinutesRegistry,
} from './ia-supervisor-minutes.ts';
import { rowCarriesContact } from './types.ts';
import { tableContext } from '../__fixtures__/state-results-1/zz-fetcher.fixtures.ts';

async function syntheticMinutesPdf(lines: readonly string[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([612, 792]);
  let y = 740;
  for (const line of lines) {
    page.drawText(line, { x: 40, y, size: 10, font });
    y -= 16;
  }
  return new Uint8Array(await doc.save());
}

describe('ia-supervisor-minutes', () => {
  it('loads and validates the 17 declaring Iowa counties and 7 held results-only counties', async () => {
    expect(SOURCE_IDS).toEqual(['ia-supervisor-minutes']);
    const registry = await loadIaSupervisorMinutesRegistry();
    expect(registry.state).toBe('IA');
    expect(registry.counties).toHaveLength(17);
    expect(registry.held_results_only_counties).toHaveLength(7);

    expect(registry.counties.map((c) => c.county)).toEqual([
      'Benton',
      'Buena Vista',
      'Clarke',
      'Des Moines',
      'Ida',
      'Kossuth',
      'Marshall',
      'Monona',
      'Muscatine',
      'Pocahontas',
      'Sac',
      'Shelby',
      'Tama',
      'Taylor',
      'Union',
      'Woodbury',
      'Worth',
    ]);
    expect(registry.held_results_only_counties.map((c) => c.county)).toEqual([
      'Crawford',
      'Davis',
      'Johnson',
      'Mahaska',
      'Poweshiek',
      'Van Buren',
      'Wapello',
    ]);
  });

  it('seats explicitly declared winners, recognizes no-person-elected vacancies, and holds raw tallies without declaration', () => {
    const minutesText = [
      'BOARD OF SUPERVISORS CANVASS MINUTES - NOVEMBER 12, 2025',
      'Note: * denotes duly elected winner',
      'City of Chelsea - Mayor',
      'Clara Vance (Write-In) - 18 votes, duly elected to the office of Mayor',
      'City of Chelsea - City Council At-Large',
      'Owen Mercer * - 21 votes',
      'Runner Candidate - 9 votes',
      'City of Vining - Mayor',
      'No person was elected; office declared vacant.',
      'City of Gladbrook - City Council At-Large',
      'Tie broken by lot: Nora Halstead declared elected.',
      'City of Garwin - City Council At-Large',
      'Tie vote between Devon Brooks and Sonia Alvarez, tie to be broken at a later date.',
      'City of Montour - City Council At-Large',
      'Tally Only One - 14',
      'Tally Only Two - 9',
      'South Tama Community School District - School Director District 4',
      'Declared Elected: Grant Holloway (Write-In) (61 votes)',
    ].join('\n');

    const parsed = parseIaSupervisorMinutesText(minutesText, {
      county: 'Tama',
      electionYear: 2025,
      meetingDate: '2025-11-12',
      sourceUrl: 'https://www.tamacounty.iowa.gov/example-minutes.pdf',
      readOn: '2026-12-29',
      declarationStyle: 'star_marker',
    });

    expect(parsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(
      parsed.rows.map((r) => [
        r.unit.name,
        r.officeTitle,
        r.seat,
        r.holder?.full ?? null,
        r.vacant ?? false,
      ]),
    ).toEqual([
      ['Chelsea city', 'Mayor', null, 'Clara Vance', false],
      ['Chelsea city', 'City Council', 'At-Large', 'Owen Mercer', false],
      ['Vining city', 'Mayor', null, null, true],
      ['Gladbrook city', 'City Council', 'At-Large', 'Nora Halstead', false],
      [
        'South Tama Community School District',
        'School Director',
        'District 4',
        'Grant Holloway',
        false,
      ],
    ]);

    expect(parsed.vacancies).toHaveLength(1);
    expect(parsed.vacancies[0]?.unitName).toBe('Vining city');

    // Montour printed raw tallies without any elected declaration or star -> HELD!
    expect(parsed.heldNoDeclaration).toHaveLength(1);
    expect(parsed.heldNoDeclaration[0]?.heading).toContain('Montour');

    // Garwin had an unresolved tie -> HELD!
    expect(parsed.heldTies).toHaveLength(1);
    expect(parsed.heldTies[0]?.heading).toContain('Garwin');
  });

  it('refuses counties that print only tallies without declaring winners and enforces the 1-year reader floor', async () => {
    const rawTallyOnlyDoc = [
      'ELECTION CANVASS SUMMARY - NOVEMBER 12, 2025',
      'City of Blakesburg - Mayor',
      'Alice Sample - 22',
      'Bob Sample - 14',
    ].join('\n');

    const held = parseIaSupervisorMinutesText(rawTallyOnlyDoc, {
      county: 'Wapello',
      electionYear: 2025,
      meetingDate: '2025-11-12',
      sourceUrl: 'https://example.invalid/wapello-summary.pdf',
      readOn: '2026-12-29',
      declarationStyle: 'elected_keyword',
    });
    expect(held.rows).toEqual([]);
    expect(held.heldNoDeclaration).toHaveLength(1);

    // 1-year reader floor check: 2023 2-year mayor ends 2026-01-01.
    // On 2026-12-29 (< 1 year past term end), row is kept; on 2027-02-01 (> 1 year past), row is dropped.
    const mayor2023Text = [
      'City of Joice - Mayor',
      'Tessa Dalton (Write-In) - 18 votes, duly elected',
    ].join('\n');
    const keptWithinFloor = parseIaSupervisorMinutesText(mayor2023Text, {
      county: 'Worth',
      electionYear: 2023,
      meetingDate: '2023-11-14',
      sourceUrl: 'https://example.invalid/worth-2023.pdf',
      readOn: '2026-12-29',
    });
    expect(keptWithinFloor.rows).toHaveLength(1);
    expect(keptWithinFloor.rows[0]?.termEnd).toBe('2026-01-01');

    const droppedBeyondFloor = parseIaSupervisorMinutesText(mayor2023Text, {
      county: 'Worth',
      electionYear: 2023,
      meetingDate: '2023-11-14',
      sourceUrl: 'https://example.invalid/worth-2023.pdf',
      readOn: '2027-02-01',
    });
    expect(droppedBeyondFloor.rows).toEqual([]);

    // Registry helper refuses declarations from held_results_only_counties (e.g., Wapello).
    const base = await loadIaSupervisorMinutesRegistry();
    const mixed = {
      ...base,
      declarations: [
        {
          county: 'Benton',
          election_year: 2025,
          unit_kind: 'city' as const,
          unit_name: 'Van Horne city',
          office_title: 'City Council',
          seat: 'At-Large',
          outcome: 'elected' as const,
          winner_name: 'Maren Lindholm',
          votes: 19,
          write_in: true,
          source_url: 'https://www.bentoncountyia.gov/files/meetings/2025-11-12_minutes_2293.pdf',
          meeting_date: '2025-11-12',
          quote: 'City of Van Horne City Council At-Large: Maren Lindholm declared duly elected.',
        },
        {
          county: 'Wapello',
          election_year: 2025,
          unit_kind: 'city' as const,
          unit_name: 'Blakesburg city',
          office_title: 'Mayor',
          seat: null,
          outcome: 'elected' as const,
          winner_name: 'Arthur Cole',
          votes: 40,
          write_in: true,
          source_url: 'https://example.invalid/wapello.pdf',
          meeting_date: '2025-11-12',
          quote: 'Results summary only.',
        },
      ],
    };
    const fromReg = rowsFromIaSupervisorMinutesRegistry(mixed, { readOn: '2026-12-29' });
    expect(fromReg.rows).toHaveLength(1);
    expect(fromReg.rows[0]?.unit.county).toBe('Benton County');
    expect(fromReg.rows[0]?.holder?.full).toBe('Maren Lindholm');
  });

  it('reads HTML and PDF supervisor minutes via readIaSupervisorMinutes', async () => {
    const pdfBytes = await syntheticMinutesPdf([
      'BENTON COUNTY BOARD OF SUPERVISORS MINUTES - NOVEMBER 12, 2025',
      'City of Walford - City Council At-Large',
      'Evelyn Park (Write-In) - 83 votes, duly elected',
    ]);
    const htmlPage = `<html><body>
      <h1>Taylor County Supervisors Minutes</h1>
      <p>City of Conway - Mayor</p>
      <p>No person was elected; seat remains vacant.</p>
    </body></html>`;

    const pdfUrl = 'https://www.bentoncountyia.gov/files/meetings/2025-11-12_minutes_2293.pdf';
    const htmlUrl = 'https://taylorcounty.iowa.gov/meetings/november-12-2025-meeting-minutes/';

    const { ctx } = tableContext(
      {
        [pdfUrl]: pdfBytes,
        [htmlUrl]: new TextEncoder().encode(htmlPage),
      },
      '2026-12-29T12:00:00Z',
    );

    const registry = await loadIaSupervisorMinutesRegistry();
    const subset = registry.counties.filter((c) => c.county === 'Benton' || c.county === 'Taylor');
    const read = await readIaSupervisorMinutes(ctx, { counties: subset });
    expect(read.directory).toBe(IA_SUPERVISOR_MINUTES.key);
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(
        read.rows.map((r) => [r.unit.name, r.holder?.full ?? null, r.vacant ?? false]),
      ).toEqual([
        ['Walford city', 'Evelyn Park', false],
        ['Conway city', null, true],
      ]);
    }
  });
});
