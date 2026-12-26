import { describe, expect, it } from 'vitest';
import {
  CARROLL_SPECIAL_SCHOOL_DISTRICTS,
  TN_LOCAL_BOARDS,
  TN_LOCAL_SOURCES,
  classifyTnLocalOffice,
  parseTnLocalResultsHtml,
  parseTnLocalResultsText,
  preserveLastGoodTnLocalRows,
  resolveCarrollSpecialSchoolDistrict,
  tnLocalBoardTitle,
} from './tn-local-boards.ts';
import { directoryRow, holderName } from './types.ts';

const HICKMAN_URL = TN_LOCAL_SOURCES[0]?.url ?? 'https://hickmancountytn.gov/results.pdf';
const HAYWOOD_URL = TN_LOCAL_SOURCES[1]?.url ?? 'https://haywoodvotes.com/results.pdf';
const CARROLL_URL = TN_LOCAL_SOURCES[2]?.url ?? 'https://carrollobserver.com/results/';

describe('tn-local-boards office classification and road-commissioner normalization', () => {
  it('normalizes road commission, highway commissioner, and road board titles to road_commissioner', () => {
    expect(classifyTnLocalOffice('Hickman County Road Commission District 1')).toBe(
      'road_commissioner',
    );
    expect(classifyTnLocalOffice('Haywood County Highway Commissioner District 2')).toBe(
      'road_commissioner',
    );
    expect(classifyTnLocalOffice('County Road Board Member District 3')).toBe('road_commissioner');
    expect(classifyTnLocalOffice('Constable District 4 (Vote for 2)')).toBe('constable');
    expect(classifyTnLocalOffice('Board of Education District 2')).toBe('school_board');
    expect(classifyTnLocalOffice('County Sheriff')).toBeNull();
  });

  it('resolves all five Carroll County special school districts distinctly', () => {
    expect(CARROLL_SPECIAL_SCHOOL_DISTRICTS).toHaveLength(5);
    expect(resolveCarrollSpecialSchoolDistrict('Hollow Rock-Bruceton SSD Board')).toBe(
      'Hollow Rock-Bruceton Special School District',
    );
    expect(resolveCarrollSpecialSchoolDistrict('Huntingdon Special School District')).toBe(
      'Huntingdon Special School District',
    );
    expect(resolveCarrollSpecialSchoolDistrict('McKenzie Special School District')).toBe(
      'McKenzie Special School District',
    );
    expect(resolveCarrollSpecialSchoolDistrict('South Carroll Special School District')).toBe(
      'South Carroll Special School District',
    );
    expect(resolveCarrollSpecialSchoolDistrict('West Carroll Special School District')).toBe(
      'West Carroll Special School District',
    );
  });

  it('lists only verified counties (Hickman, Haywood, Carroll) and never unproven counties', () => {
    expect(TN_LOCAL_SOURCES.map((s) => s.county)).toEqual([
      'Hickman County',
      'Haywood County',
      'Carroll County',
    ]);
  });
});

describe('tn-local-boards precinct text and HTML parsers', () => {
  it('extracts official Hickman County school board, constable, and road commissioner winners', () => {
    const hickmanText = [
      'HICKMAN COUNTY OFFICIAL PRECINCT RESULTS - AUGUST 6, 2026',
      '14 of 14 precincts reporting',
      'Board of Education District 1 (Vote for 1)',
      'Patricia Coleman .... 1,140',
      'George Turner .... 890',
      'Write-In .... 5',
      'Constable District 2 (Vote for 2)',
      'Wayne Jenkins .... 920',
      'David Brooks .... 845',
      'Kevin Morris .... 410',
      'Road Commission District 3 (Vote for 1)',
      'Thomas Mitchell .... 1,032',
      'County Sheriff',
      'Ignored Sheriff .... 2,400',
    ].join('\n');

    const parsed = parseTnLocalResultsText(hickmanText, {
      county: 'Hickman County',
      sourceUrl: HICKMAN_URL,
      readOn: '2026-12-25',
      officialStatus: 'official',
      termStartDate: '2026-09-01',
    });

    expect(parsed.heldUnofficialRows).toHaveLength(0);
    expect(
      parsed.rows.map((r) => [r.unit.name, r.officeTitle, r.seat, r.holder?.full, r.termStart]),
    ).toEqual([
      [
        'Hickman County School District',
        'Board of Education',
        'District 1',
        'Patricia Coleman',
        '2026-09-01',
      ],
      ['Hickman County', 'Constable', 'District 2', 'Wayne Jenkins', '2026-09-01'],
      ['Hickman County', 'Constable', 'District 2', 'David Brooks', '2026-09-01'],
      ['Hickman County', 'Road Commissioner', 'District 3', 'Thomas Mitchell', '2026-09-01'],
    ]);
  });

  it('emits road commissioners only when the county result explicitly prints them', () => {
    const noRoadText = ['Constable District 1 (Vote for 1)', 'Kenneth Parker .... 615'].join('\n');

    const parsed = parseTnLocalResultsText(noRoadText, {
      county: 'Haywood County',
      sourceUrl: HAYWOOD_URL,
      readOn: '2026-12-25',
      officialStatus: 'official',
    });

    expect(parsed.rows.every((r) => r.officeTitle !== 'Road Commissioner')).toBe(true);
    expect(parsed.rows).toHaveLength(1);
  });

  it('holds Carroll County unofficial 16-of-17 polling-place results rather than promoting as certified', () => {
    const carrollHtml = `
      <html><body>
        <h1>Carroll County Unofficial Election Results</h1>
        <p>16 of 17 polling places reporting</p>
        <h3>Huntingdon Special School District Board (Vote for 2)</h3>
        <table>
          <tr><td>Rachel Adams</td><td>1,420</td></tr>
          <tr><td>Steven Clark</td><td>1,310</td></tr>
          <tr><td>Paul White</td><td>740</td></tr>
        </table>
        <h3>McKenzie Special School District Board (Vote for 1)</h3>
        <table>
          <tr><td>Karen Lewis</td><td>980</td></tr>
        </table>
      </body></html>
    `;

    const parsed = parseTnLocalResultsHtml(carrollHtml, {
      county: 'Carroll County',
      sourceUrl: CARROLL_URL,
      readOn: '2026-12-25',
      officialStatus: 'unofficial',
      termStartDate: '2026-09-01',
    });

    // Must not promote incomplete unofficial counts into certified rows.
    expect(parsed.rows).toHaveLength(0);
    expect(parsed.heldUnofficialRows.map((r) => [r.unit.name, r.holder?.full])).toEqual([
      ['Huntingdon Special School District', 'Rachel Adams'],
      ['Huntingdon Special School District', 'Steven Clark'],
      ['McKenzie Special School District', 'Karen Lewis'],
    ]);
    expect(parsed.heldUnofficialRows[0]?.quote).toContain('16/17 polling places');
  });

  it('refuses to guess a winner on a tie at the seat cutoff', () => {
    const tiedText = [
      'Highway Commissioner District 1 (Vote for 1)',
      'Alice Morgan .... 500',
      'Brian Taylor .... 500',
    ].join('\n');

    const parsed = parseTnLocalResultsText(tiedText, {
      county: 'Haywood County',
      sourceUrl: HAYWOOD_URL,
      readOn: '2026-12-25',
      officialStatus: 'official',
    });

    expect(parsed.contests[0]?.tieAtCutoff).toBe(true);
    expect(parsed.rows).toHaveLength(0);
  });

  it('strips personal contact info and refuses rows carrying emails, phones, or street addresses', () => {
    const piiText = [
      'Road Board District 1 (Vote for 1)',
      'Email: secret@example.com',
      'Phone: (931) 555-0144',
      'Charles Bennett .... 712',
      '123 Main Street .... 950',
    ].join('\n');

    const parsed = parseTnLocalResultsText(piiText, {
      county: 'Hickman County',
      sourceUrl: HICKMAN_URL,
      readOn: '2026-12-25',
      officialStatus: 'official',
    });

    expect(parsed.strippedPiiCount).toBeGreaterThan(0);
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0]?.holder?.full).toBe('Charles Bennett');
    const serialized = JSON.stringify(parsed.rows);
    expect(serialized).not.toMatch(/secret@example\.com|555-0144|123\s+Main/i);
  });

  it('preserves last-good rows on read failure and maps exact template titles', () => {
    const prior = [
      directoryRow({
        directory: TN_LOCAL_BOARDS.key,
        unit: { state: 'TN', name: 'Hickman County', kind: 'county', county: null },
        officeTitle: 'Road Commissioner',
        seat: 'District 3',
        holder: holderName('Thomas Mitchell'),
        sourceUrl: HICKMAN_URL,
        quote: 'Hickman County | Road Commissioner (District 3) | Thomas Mitchell',
        readOn: '2026-12-20',
      }),
    ];
    expect(
      preserveLastGoodTnLocalRows(prior, {
        kind: 'fetch_error',
        directory: TN_LOCAL_BOARDS.key,
        url: HICKMAN_URL,
      }),
    ).toEqual(prior);

    expect(tnLocalBoardTitle('Hickman County', 'Road Commissioner')).toBe(
      'Hickman County Road Commissioner',
    );
    expect(tnLocalBoardTitle('Haywood County', 'Constable')).toBe('Haywood County Constable');
    expect(tnLocalBoardTitle('Huntingdon Special School District', 'Board of Education')).toBe(
      'Huntingdon Special School District Board of Education',
    );
  });
});
