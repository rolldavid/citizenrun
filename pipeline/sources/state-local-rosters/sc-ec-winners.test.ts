import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../../lib/fetch/types.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  SC_EC_ALL_WINNER_ELECTIONS,
  SC_EC_WINNER_ELECTIONS,
  SC_EC_WINNERS,
  firstTuesdayInJanuary,
  parseScEcWinners,
  parseScWinnerOffice,
  readScEcWinners,
  scStatutoryTermStart,
  scWinnerMatchesAssociation,
} from './sc-ec-winners.ts';
import { SC_EC_LOCAL_WINNER_ELECTIONS, parseScSchoolOfficeLabel } from './sc-school-labels.ts';
import { parseScSpdOffice } from './sc-water-districts.ts';
import { matchDirectoryUnit } from '../../stages/local/directory-match.ts';

function gridHtml(rows: readonly (readonly string[])[]): string {
  const body = rows
    .map((cells) => `<tr>${cells.map((c) => `<td>${c}</td>`).join('')}</tr>`)
    .join('\n');
  return `<!doctype html><html><body>
    <table id="gridCandidateSearch">
      <thead><tr>
        <th>Office</th>
        <th>Associated Counties</th>
        <th>Name on Ballot</th>
        <th>Running Mate</th>
        <th>Party</th>
        <th>Location of Filing</th>
        <th>Candidate Status</th>
      </tr></thead>
      <tbody>${body}</tbody>
    </table>
  </body></html>`;
}

describe('sc-ec-winners', () => {
  it('uses the verified 2026, 2024, and 2022 South Carolina statewide general election IDs', () => {
    expect(SC_EC_WINNER_ELECTIONS.map((e) => [e.year, e.id, e.date])).toEqual([
      [2026, '22596', '2026-11-03'],
      [2024, '22114', '2024-11-05'],
      [2022, '21643', '2022-11-08'],
    ]);
  });

  it('parses SC county council districts (including Greenville 17-28) and county row offices', () => {
    expect(parseScWinnerOffice('County Council, District 003')).toEqual({
      family: 'council',
      officeTitle: 'County Council',
      bodyName: 'County Council',
      seat: 'District 3',
      dedupKey: 'council|district-3',
    });
    expect(parseScWinnerOffice('County Council District, District 22')).toEqual({
      family: 'council',
      officeTitle: 'County Council',
      bodyName: 'County Council',
      seat: 'District 22',
      dedupKey: 'council|district-22',
    });
    expect(parseScWinnerOffice('County Council Chair')).toMatchObject({
      family: 'council',
      officeTitle: 'County Council Chair',
      seat: 'Chair',
    });
    expect(parseScWinnerOffice('Probate Judge')).toMatchObject({
      family: 'row_office',
      roleKey: 'probate_judge',
      officeTitle: 'Probate Judge',
    });
    expect(parseScWinnerOffice('County Treasurer')).toMatchObject({
      family: 'row_office',
      roleKey: 'treasurer',
      officeTitle: 'Treasurer',
    });
    expect(parseScWinnerOffice('State House of Representatives, District 12')).toBeNull();
  });

  it('computes statutory SC term start dates accurately', () => {
    expect(firstTuesdayInJanuary(2027)).toBe('2027-01-05');
    const council = parseScWinnerOffice('County Council, District 1');
    const probate = parseScWinnerOffice('Probate Judge');
    const auditor = parseScWinnerOffice('Auditor');
    const treasurer = parseScWinnerOffice('Treasurer');
    const sheriff = parseScWinnerOffice('Sheriff');
    const coroner = parseScWinnerOffice('Coroner');
    if (
      council === null ||
      probate === null ||
      auditor === null ||
      treasurer === null ||
      sheriff === null ||
      coroner === null
    ) {
      throw new Error('expected parsed SC offices');
    }

    expect(scStatutoryTermStart(council, 2026)).toBe('2027-01-01');
    expect(scStatutoryTermStart(council, 2024)).toBe('2025-01-01');
    expect(scStatutoryTermStart(probate, 2026)).toBe('2027-01-05');
    expect(scStatutoryTermStart(sheriff, 2026)).toBe('2027-01-05');
    expect(scStatutoryTermStart(coroner, 2026)).toBe('2027-01-05');
    expect(scStatutoryTermStart(auditor, 2026)).toBe('2027-07-01');
    expect(scStatutoryTermStart(treasurer, 2026)).toBe('2027-07-01');
  });

  it('keeps newest Elected winners per county and district, includes 2026 row officers, and drops non-Elected rows', () => {
    const html2026 = gridHtml([
      [
        'County Council, District 1',
        'AIKEN',
        'Morgan Ellis',
        '',
        'Republican',
        'County',
        'Elected',
      ],
      [
        'County Council, District 1',
        'AIKEN',
        'Taylor Brooks',
        '',
        'Democratic',
        'County',
        'Defeated in Election',
      ],
      [
        'County Council, District 17',
        'GREENVILLE',
        'Jordan Bennett',
        '',
        'Republican',
        'County',
        'Elected',
      ],
      ['Probate Judge', 'AIKEN', 'Avery Sutton', '', 'Republican', 'County', 'Elected'],
      ['County Treasurer', 'AIKEN', 'Casey Howard', '', 'Republican', 'County', 'Elected'],
      ['Auditor', 'CHARLESTON', 'Riley Carter', '', 'Democratic', 'County', 'Elected'],
    ]);
    const html2024 = gridHtml([
      [
        'County Council, District 1',
        'AIKEN',
        'Outgoing Member',
        '',
        'Republican',
        'County',
        'Elected',
      ],
      [
        'County Council, District 3',
        'AIKEN',
        'Quinn Foster',
        '',
        'Republican',
        'County',
        'Elected',
      ],
      // 2024 row officers should NOT be emitted by the 2026 row-officer path
      ['Sheriff', 'AIKEN', 'Prior Sheriff', '', 'Republican', 'County', 'Elected'],
    ]);
    const html2022 = gridHtml([
      [
        'County Council, District 5',
        'AIKEN',
        'Stale Council',
        '',
        'Republican',
        'County',
        'Elected',
      ],
    ]);

    const [e2026, e2024, e2022] = SC_EC_WINNER_ELECTIONS;
    if (e2026 === undefined || e2024 === undefined || e2022 === undefined) {
      throw new Error('expected three SC elections');
    }
    const parsed = parseScEcWinners(
      [
        { election: e2022, html: html2022 },
        { election: e2024, html: html2024 },
        { election: e2026, html: html2026 },
      ],
      '2027-01-05',
    );
    expect(parsed).not.toBeNull();
    // 2022 council row is skipped on/after 2027-01-01; 2024 Aiken District 1 is superseded by 2026.
    expect(parsed?.rows).toHaveLength(6);

    const aikenD1 = parsed?.rows.find(
      (r) => r.unit.name === 'Aiken County' && r.seat === 'District 1',
    );
    expect(aikenD1).toMatchObject({
      directory: SC_EC_WINNERS.key,
      officeTitle: 'County Council',
      bodyName: 'County Council',
      seat: 'District 1',
      holder: { full: 'Morgan Ellis' },
      party: 'Republican',
      termStart: '2027-01-01',
      termEnd: null,
      selection: 'elected',
    });

    const aikenD3 = parsed?.rows.find(
      (r) => r.unit.name === 'Aiken County' && r.seat === 'District 3',
    );
    expect(aikenD3).toMatchObject({
      holder: { full: 'Quinn Foster' },
      termStart: '2025-01-01',
    });

    const greenvilleD17 = parsed?.rows.find(
      (r) => r.unit.name === 'Greenville County' && r.seat === 'District 17',
    );
    expect(greenvilleD17?.holder?.full).toBe('Jordan Bennett');

    const probate = parsed?.rows.find((r) => r.officeTitle === 'Probate Judge');
    expect(probate).toMatchObject({
      unit: { name: 'Aiken County' },
      holder: { full: 'Avery Sutton' },
      termStart: '2027-01-05',
      termEnd: '2031-01-06',
    });

    const treasurer = parsed?.rows.find((r) => r.officeTitle === 'Treasurer');
    expect(treasurer).toMatchObject({
      unit: { name: 'Aiken County' },
      holder: { full: 'Casey Howard' },
      termStart: '2027-07-01',
      termEnd: '2031-06-30',
    });
  });

  it('cross-checks association directory names by surname and first initial', () => {
    expect(scWinnerMatchesAssociation('William Carter', 'Will Carter')).toBe(true);
    expect(scWinnerMatchesAssociation('William Carter', 'Bill Carter')).toBe(false);
    expect(scWinnerMatchesAssociation('Morgan Ellis', 'Morgan Brooks')).toBe(false);
  });

  it('posts CandidateSearch in memory for each election ID without ever calling Export', async () => {
    const postedBodies: string[] = [];
    const sampleHtml = gridHtml([
      [
        'County Council, District 2',
        'BEAUFORT',
        'Jamie Harper',
        '',
        'Republican',
        'County',
        'Elected',
      ],
    ]);

    const fetcher: Pick<Fetcher, 'stream'> = {
      async stream(request, consumer) {
        expect(request.url).toBe('https://vrems.scvotes.sc.gov/Candidate/CandidateSearch/');
        expect(request.method).toBe('POST');
        expect(request.transientStream).toBe(true);
        const bodyStr = Buffer.from(request.body as Uint8Array).toString('utf8');
        postedBodies.push(bodyStr);
        const bytes = Buffer.from(sampleHtml, 'utf8');
        await consumer(Readable.from([bytes]), {
          status: 200,
          contentType: 'text/html',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: bytes.length,
        });
        return {
          kind: 'streamed',
          finalUrl: request.url,
          status: 200,
          bytes: bytes.length,
          aborted: false,
        };
      },
    };

    const ctx = { today: '2027-01-02', fetcher } as unknown as RunContext;
    const outcome = await readScEcWinners(ctx);
    expect(outcome.kind).toBe('ok');
    expect(postedBodies).toHaveLength(SC_EC_ALL_WINNER_ELECTIONS.length);
    expect(postedBodies[0]).toContain('ElectionId=22596');
    expect(postedBodies[1]).toContain('ElectionId=22114');
    expect(postedBodies[2]).toContain('ElectionId=21643');
    if (outcome.kind === 'ok') {
      expect(outcome.rows).toHaveLength(1);
      expect(outcome.rows[0]?.holder?.full).toBe('Jamie Harper');
    }
  });

  it('returns a failed read on 2027-01-06 when the newer 2026 table fails instead of publishing 2024 winners as current', async () => {
    const html2024 = gridHtml([
      [
        'County Council, District 1',
        'AIKEN',
        'Prior Member',
        '',
        'Republican',
        'County',
        'Elected',
      ],
    ]);
    const html2026 = gridHtml([
      [
        'County Council, District 1',
        'AIKEN',
        'Morgan Ellis',
        '',
        'Republican',
        'County',
        'Elected',
      ],
    ]);

    const makeFetcher = (fail2026Kind: 'http' | 'refused' | null): Pick<Fetcher, 'stream'> => ({
      async stream(request, consumer) {
        const bodyStr = Buffer.from(request.body as Uint8Array).toString('utf8');
        if (bodyStr.includes('ElectionId=22596')) {
          if (fail2026Kind === 'http') {
            return { kind: 'error', status: 503, reason: 'http_status' };
          }
          if (fail2026Kind === 'refused') {
            return { kind: 'challenge', status: 403 };
          }
        }
        const html = bodyStr.includes('ElectionId=22596') ? html2026 : html2024;
        const bytes = Buffer.from(html, 'utf8');
        await consumer(Readable.from([bytes]), {
          status: 200,
          contentType: 'text/html',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: bytes.length,
        });
        return {
          kind: 'streamed',
          finalUrl: request.url,
          status: 200,
          bytes: bytes.length,
          aborted: false,
        };
      },
    });

    const failedHttp = await readScEcWinners({
      today: '2027-01-06',
      fetcher: makeFetcher('http'),
    } as unknown as RunContext);
    expect(failedHttp.kind).not.toBe('ok');
    expect(failedHttp.kind).toBe('fetch_error');

    const failedRefused = await readScEcWinners({
      today: '2027-01-06',
      fetcher: makeFetcher('refused'),
    } as unknown as RunContext);
    expect(failedRefused.kind).not.toBe('ok');
    expect(failedRefused.kind).toBe('refused');

    // When both tables load, 2026 succeeds and supersedes 2024.
    const bothOk = await readScEcWinners({
      today: '2027-01-06',
      fetcher: makeFetcher(null),
    } as unknown as RunContext);
    expect(bothOk.kind).toBe('ok');
    if (bothOk.kind === 'ok') {
      expect(bothOk.rows).toHaveLength(1);
      expect(bothOk.rows[0]?.holder?.full).toBe('Morgan Ellis');
    }
  });

  it('parses real redacted SC school, watershed, and SPD CandidateSearch fixtures accurately', async () => {
    const fixDir = join(import.meta.dirname, '__fixtures__', 'sc-ga-spring-winners');
    const html2026 = await readFile(
      join(fixDir, 'sc-2026-general-school-water-sample.html'),
      'utf8',
    );
    const html2025Spart = await readFile(
      join(fixDir, 'sc-2025-spartanburg-school-sample.html'),
      'utf8',
    );
    const html2024 = await readFile(
      join(fixDir, 'sc-2024-general-watershed-spd-sample.html'),
      'utf8',
    );

    const [e2026, e2024] = SC_EC_WINNER_ELECTIONS;
    const e2025Spart = SC_EC_LOCAL_WINNER_ELECTIONS.find((e) => e.id === '22320');
    if (e2026 === undefined || e2024 === undefined || e2025Spart === undefined) {
      throw new Error('expected SC elections for fixture test');
    }

    const parsed = parseScEcWinners(
      [
        { election: e2026, html: html2026 },
        { election: e2025Spart, html: html2025Spart },
        { election: e2024, html: html2024 },
      ],
      '2026-12-27',
    );
    expect(parsed).not.toBeNull();
    const rows = parsed?.rows ?? [];

    // Two-digit Dorchester, Richland, and Spartanburg school codes resolve to exact Census names & seats.
    expect(
      rows.find((r) => r.unit.name === 'Dorchester School District 2' && r.seat === 'Seat 2'),
    ).toBeDefined();
    expect(
      rows.find((r) => r.unit.name === 'Dorchester School District 4' && r.seat === 'Seat 4'),
    ).toBeDefined();
    expect(
      rows.find((r) => r.unit.name === 'Richland School District 1' && r.seat === 'District 1'),
    ).toBeDefined();
    expect(
      rows.some((r) => r.unit.name === 'Spartanburg School District 1' && r.seat === 'At Large'),
    ).toBe(true);
    // Anderson County Board of Education has no countywide office on the Anderson County unit and is omitted.
    expect(
      rows.some(
        (r) => r.unit.name === 'Anderson County' && r.officeTitle === 'County Board of Education',
      ),
    ).toBe(false);
    // Barnwell trustees route to Barnwell County School District (census:182724).
    expect(
      rows.find(
        (r) => r.unit.name === 'Barnwell County School District' && r.seat === 'District 2',
      ),
    ).toBeDefined();
    // Horry is partisan; Dorchester is nonpartisan. Certification dates are omitted, so termStart is null
    // and regular 4-year school terms carry month-precision termEnd (`2030-11`).
    const horryChair = rows.find(
      (r) => r.unit.name === 'Horry County School District' && r.seat === 'Chair',
    );
    expect(horryChair?.party).not.toBeNull();
    expect(horryChair?.termStart).toBeNull();
    expect(horryChair?.termEnd).toBe('2030-11');
    const dor2 = rows.find((r) => r.unit.name === 'Dorchester School District 2');
    expect(dor2?.party).toBeNull();

    // Abolished Charleston constituent school boards are strictly excluded.
    expect(rows.some((r) => /constituent|cooper river/iu.test(`${r.unit.name} ${r.quote}`))).toBe(
      false,
    );

    // Beaverdam Creek Edgefield and Beaverdam Creek Oconee remain distinct watershed units.
    expect(
      rows.some(
        (r) => r.unit.name === 'Beaverdam Creek Watershed Conservation District (Edgefield)',
      ),
    ).toBe(true);
    expect(
      rows.some((r) => r.unit.name === 'Beaverdam Creek Watershed Conservation District (Oconee)'),
    ).toBe(true);
    expect(rows.some((r) => r.unit.name === 'Rocky Creek Watershed Conservation District')).toBe(
      true,
    );

    // 2024 unexpired-term SPD rows (Dunklin / Jonesville) are dropped on 2026-12-27 while 2026 Dunklin stays.
    expect(
      rows
        .filter((r) => r.unit.name === 'Dunklin Fire District Board of Fire Control')
        .every((r) => r.asOf === '2026-11-03'),
    ).toBe(true);
    expect(rows.some((r) => r.unit.name === 'Jonesville Fire District')).toBe(false);
    expect(
      rows.some((r) => r.unit.name === 'Woodruff-Roebuck Water District' && r.seat === 'Area B'),
    ).toBe(true);
  });

  it('emits exact Census names for SC school districts and SPDs so matchDirectoryUnit resolves every board', () => {
    const cases: readonly (readonly [string, string, string, string])[] = [
      [
        'School Board, District 1 Seat 1',
        'FLORENCE',
        'Florence School District 1',
        'census:188548',
      ],
      ['School Board, District 2', 'GREENWOOD', 'Greenwood School District 50', 'census:182737'],
      [
        'School Board, District 55, Seat 1',
        'LAURENS',
        'Laurens School District 55',
        'census:182741',
      ],
      ['School Trustee, District 5', 'LEXINGTON', 'Lexington School District 5', 'census:213274'],
      ['School Board, District 4', 'MARION', 'Marion School District 10', 'census:244260'],
      ['School Board, District 11', 'RICHLAND', 'Richland School District 1', 'census:202560'],
      [
        'School Trustee, District 51',
        'SPARTANBURG',
        'Spartanburg School District 5',
        'census:182753',
      ],
      ['Clover School District Trustees Seat 1', 'YORK', 'York School District 2', 'census:118599'],
      [
        'Rock Hill School District Trustees At Large',
        'YORK',
        'York School District 3',
        'census:182757',
      ],
      [
        'Fort Mill School District Trustees At Large',
        'YORK',
        'York School District 4',
        'census:202562',
      ],
      ['School Board, District 21', 'DORCHESTER', 'Dorchester School District 2', 'census:134537'],
      [
        'School Board, District 1',
        'SUMTER',
        'Sumter County Consolidated School District',
        'census:235856',
      ],
    ];

    const units = cases.map(([, , name, key]) => ({
      source_key: key,
      kind: 'school_district' as const,
      name,
      state: 'SC',
    }));

    for (const [office, county, expectedName, expectedKey] of cases) {
      const parsed = parseScSchoolOfficeLabel(office, county);
      expect(parsed?.districtName).toBe(expectedName);
      expect(
        matchDirectoryUnit(
          {
            unit_name: parsed?.districtName ?? '',
            unit_kind: 'school_district',
            unit_county: parsed?.county ?? null,
          },
          units,
        ),
      ).toBe(expectedKey);
    }

    const spdCases: readonly (readonly [string, string, string])[] = [
      [
        'Fire District Commissioner, Dunklin Fire District',
        'GREENVILLE',
        'Dunklin Fire District Board of Fire Control',
      ],
      ['Fire District Commissioner, Hilltop Fire', 'SPARTANBURG', 'Hilltop Area Fire District'],
      ['Fire District Commissioner, Mayo Fire District', 'SPARTANBURG', 'Mayo Area Fire District'],
      [
        'Fire District Commissioner, Cherokee Springs',
        'SPARTANBURG',
        'Cherokee Springs Fire District Board of Fire Control',
      ],
      [
        'Public Service District, Hilton Head District 1',
        'BEAUFORT',
        'Hilton Head Public Service District 1',
      ],
      [
        'Fire District Commissioner, Piedmont Public Service Area',
        'ANDERSON',
        'Piedmont Public Service District of Anderson and Greenville Coun',
      ],
    ];
    for (const [office, county, expectedName] of spdCases) {
      expect(parseScSpdOffice(office, county)?.unitName).toBe(expectedName);
    }
    // Inactive/unlisted districts (Langley, Keowee) are omitted.
    expect(
      parseScSpdOffice('Commissioner of Public Works, Langley Water & Sewer', 'AIKEN'),
    ).toBeNull();
    expect(
      parseScSpdOffice('Fire District Commissioner, Keowee Fire Protection', 'OCONEE'),
    ).toBeNull();
  });

  it('retains multi-member Spartanburg Districts 53 and 75 across 2023 and 2025 and expires 2023 winners after Nov 2027', () => {
    const e2025 = SC_EC_LOCAL_WINNER_ELECTIONS.find((e) => e.id === '22320');
    const e2023 = SC_EC_LOCAL_WINNER_ELECTIONS.find((e) => e.id === '21867');
    if (e2025 === undefined || e2023 === undefined) {
      throw new Error('expected Spartanburg odd-year elections');
    }

    const html2025 = gridHtml([
      [
        'School Trustee, District 51',
        'SPARTANBURG',
        'Avery One',
        '',
        'Nonpartisan',
        'County',
        'Elected',
      ],
      [
        'School Trustee, District 53',
        'SPARTANBURG',
        'Bailey Two',
        '',
        'Nonpartisan',
        'County',
        'Elected',
      ],
      [
        'School Trustee, District 53',
        'SPARTANBURG',
        'Casey Three',
        '',
        'Nonpartisan',
        'County',
        'Elected',
      ],
      [
        'School Trustee, District 53',
        'SPARTANBURG',
        'Devon Four',
        '',
        'Nonpartisan',
        'County',
        'Elected',
      ],
      [
        'School Trustee, District 71',
        'SPARTANBURG',
        'Ellis Five',
        '',
        'Nonpartisan',
        'County',
        'Elected',
      ],
      [
        'School Trustee, District 72',
        'SPARTANBURG',
        'Finley Six',
        '',
        'Nonpartisan',
        'County',
        'Elected',
      ],
      [
        'School Trustee, District 75',
        'SPARTANBURG',
        'Gray Seven',
        '',
        'Nonpartisan',
        'County',
        'Elected',
      ],
      [
        'School Trustee, District 75',
        'SPARTANBURG',
        'Harper Eight',
        '',
        'Nonpartisan',
        'County',
        'Elected',
      ],
      [
        'School Trustee, District 75',
        'SPARTANBURG',
        'Indigo Nine',
        '',
        'Nonpartisan',
        'County',
        'Elected',
      ],
    ]);
    const html2023 = gridHtml([
      [
        'School Trustee, District 52',
        'SPARTANBURG',
        'Jordan Ten',
        '',
        'Nonpartisan',
        'County',
        'Elected',
      ],
      [
        'School Trustee, District 53',
        'SPARTANBURG',
        'Kendall Eleven',
        '',
        'Nonpartisan',
        'County',
        'Elected',
      ],
      [
        'School Trustee, District 53',
        'SPARTANBURG',
        'Logan Twelve',
        '',
        'Nonpartisan',
        'County',
        'Elected',
      ],
      [
        'School Trustee, District 53',
        'SPARTANBURG',
        'Morgan Thirteen',
        '',
        'Nonpartisan',
        'County',
        'Elected',
      ],
      [
        'School Trustee, District 73',
        'SPARTANBURG',
        'Nolan Fourteen',
        '',
        'Nonpartisan',
        'County',
        'Elected',
      ],
      [
        'School Trustee, District 74',
        'SPARTANBURG',
        'Oakley Fifteen',
        '',
        'Nonpartisan',
        'County',
        'Elected',
      ],
      [
        'School Trustee, District 75',
        'SPARTANBURG',
        'Parker Sixteen',
        '',
        'Nonpartisan',
        'County',
        'Elected',
      ],
      [
        'School Trustee, District 75',
        'SPARTANBURG',
        'Quinn Seventeen',
        '',
        'Nonpartisan',
        'County',
        'Elected',
      ],
    ]);

    const current = parseScEcWinners(
      [
        { election: e2025, html: html2025 },
        { election: e2023, html: html2023 },
      ],
      '2026-12-27',
    );
    const sp5 = (current?.rows ?? []).filter(
      (r) => r.unit.name === 'Spartanburg School District 5',
    );
    const sp7 = (current?.rows ?? []).filter(
      (r) => r.unit.name === 'Spartanburg School District 7',
    );
    expect(sp5).toHaveLength(8); // Area 1 (1) + Area 2 (1) + Area 3 (6 across 2023 & 2025)
    expect(sp7).toHaveLength(9); // Areas 1-4 (4) + Area 5 (5 across 2023 & 2025)
    expect(sp5.filter((r) => r.asOf === '2023-11-07').every((r) => r.termEnd === '2027-11')).toBe(
      true,
    );

    // Within the 1-year reader floor after November 2027, 2023 winners remain for stage 9 to hold;
    // once more than one year past Nov 2027 they drop while 2025 winners remain.
    const withinFloor = parseScEcWinners(
      [
        { election: e2025, html: html2025 },
        { election: e2023, html: html2023 },
      ],
      '2027-12-01',
    );
    expect((withinFloor?.rows ?? []).some((r) => r.asOf === '2023-11-07')).toBe(true);

    const beyondFloor = parseScEcWinners(
      [
        { election: e2025, html: html2025 },
        { election: e2023, html: html2023 },
      ],
      '2028-12-01',
    );
    expect((beyondFloor?.rows ?? []).some((r) => r.asOf === '2023-11-07')).toBe(false);
    expect((beyondFloor?.rows ?? []).every((r) => r.asOf === '2025-11-04')).toBe(true);
  });

  it('holds back the older cycle when an at-large board has more combined winners than seats', () => {
    const [e2026, e2024] = SC_EC_WINNER_ELECTIONS;
    if (e2026 === undefined || e2024 === undefined) throw new Error('expected SC elections');

    // Lexington 1 has 7 seats: 4 winners in 2026 (including a short-term seat) + 4 in 2024 = 8 > 7.
    const html2026 = gridHtml([
      [
        'School Trustee, District 1',
        'LEXINGTON',
        'Avery One',
        '',
        'Nonpartisan',
        'County',
        'Elected',
      ],
      [
        'School Trustee, District 1',
        'LEXINGTON',
        'Bailey Two',
        '',
        'Nonpartisan',
        'County',
        'Elected',
      ],
      [
        'School Trustee, District 1',
        'LEXINGTON',
        'Casey Three',
        '',
        'Nonpartisan',
        'County',
        'Elected',
      ],
      [
        'School Trustee, District 1',
        'LEXINGTON',
        'Devon Four',
        '',
        'Nonpartisan',
        'County',
        'Elected',
      ],
    ]);
    const html2024 = gridHtml([
      [
        'School Trustee, District 1',
        'LEXINGTON',
        'Ellis Five',
        '',
        'Nonpartisan',
        'County',
        'Elected',
      ],
      [
        'School Trustee, District 1',
        'LEXINGTON',
        'Finley Six',
        '',
        'Nonpartisan',
        'County',
        'Elected',
      ],
      [
        'School Trustee, District 1',
        'LEXINGTON',
        'Gray Seven',
        '',
        'Nonpartisan',
        'County',
        'Elected',
      ],
      [
        'School Trustee, District 1',
        'LEXINGTON',
        'Harper Eight',
        '',
        'Nonpartisan',
        'County',
        'Elected',
      ],
    ]);

    const parsed = parseScEcWinners(
      [
        { election: e2026, html: html2026 },
        { election: e2024, html: html2024 },
      ],
      '2026-12-27',
    );
    expect(parsed?.rows.map((r) => r.holder?.full)).toEqual([
      'Avery One',
      'Bailey Two',
      'Casey Three',
      'Devon Four',
    ]);
    expect(parsed?.heldOverflow).toBe(4);
  });

  it('returns a failed read when a past local election table (Marion Nov 2026 #22769) fails', async () => {
    const marionNov = SC_EC_LOCAL_WINNER_ELECTIONS.find((e) => e.id === '22769');
    const marionApr = SC_EC_LOCAL_WINNER_ELECTIONS.find((e) => e.id === '22645');
    if (marionNov === undefined || marionApr === undefined) {
      throw new Error('expected Marion elections');
    }

    const htmlApr = gridHtml([
      [
        'School Board, District 4',
        'MARION',
        'Prior Trustee',
        '',
        'Nonpartisan',
        'County',
        'Elected',
      ],
    ]);
    const htmlNov = gridHtml([
      [
        'School Board, District 4',
        'MARION',
        'Newer Trustee',
        '',
        'Nonpartisan',
        'County',
        'Elected',
      ],
    ]);

    const makeFetcher = (failNov: boolean): Pick<Fetcher, 'stream'> => ({
      async stream(request, consumer) {
        const bodyStr = Buffer.from(request.body as Uint8Array).toString('utf8');
        if (failNov && bodyStr.includes('ElectionId=22769')) {
          return { kind: 'error', status: 503, reason: 'http_status' };
        }
        const html = bodyStr.includes('ElectionId=22769') ? htmlNov : htmlApr;
        const bytes = Buffer.from(html, 'utf8');
        await consumer(Readable.from([bytes]), {
          status: 200,
          contentType: 'text/html',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: bytes.length,
        });
        return {
          kind: 'streamed',
          finalUrl: request.url,
          status: 200,
          bytes: bytes.length,
          aborted: false,
        };
      },
    });

    const failed = await readScEcWinners(
      { today: '2026-12-27', fetcher: makeFetcher(true) } as unknown as RunContext,
      [marionNov, marionApr],
    );
    expect(failed.kind).toBe('fetch_error');

    const ok = await readScEcWinners(
      { today: '2026-12-27', fetcher: makeFetcher(false) } as unknown as RunContext,
      [marionNov, marionApr],
    );
    expect(ok.kind).toBe('ok');
    if (ok.kind === 'ok') {
      expect(ok.rows).toHaveLength(1);
      expect(ok.rows[0]?.holder?.full).toBe('Newer Trustee');
    }
  });
});
