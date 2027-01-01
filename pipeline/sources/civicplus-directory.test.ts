import { looksPersonal } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { RunContext } from '../lib/runner.ts';
import {
  CIVICPLUS_DIRECTORY_KEY,
  CIVICPLUS_MAX_UNSEATED_ROWS,
  CIVICPLUS_SPECIAL_DISTRICT_HOST_EXCEPTIONS,
  civicPlusUnitMismatchReason,
  civicplusDirectoryUrl,
  isCivicPlusDirectoryUrl,
  loadCivicPlusDirectories,
  parseCivicPlusDirectory,
  parseCivicPlusDirectoryHtml,
  parseCivicPlusDirectoryJson,
  readCivicPlusDirectory,
} from './civicplus-directory.ts';

function mockContext(body: string, url = 'https://www.fixturetown.gov/m/directory'): RunContext {
  const bytes = new TextEncoder().encode(body);
  return {
    today: '2026-12-24',
    now: new Date('2026-12-24T12:00:00.000Z'),
    bucket: { getBytes: () => Promise.resolve(bytes) },
    fetcher: {
      fetch: () =>
        Promise.resolve({
          kind: 'ok',
          finalUrl: url,
          cacheKey: 'mock:civicplus',
          contentType: 'text/html',
        }),
    },
  } as unknown as RunContext;
}

function allStrings(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(allStrings);
  if (value !== null && typeof value === 'object') return Object.values(value).flatMap(allStrings);
  return [];
}

function expectNoContactLeak(value: unknown): void {
  for (const text of allStrings(value)) {
    expect(looksPersonal(text), `leaked personal text: ${text}`).toBe(false);
    expect(text).not.toContain('@');
    expect(text).not.toMatch(/\b555-\d{4}\b/);
    expect(text).not.toMatch(/Main\s+St/i);
  }
}

const UNIT = { state: 'OH', name: 'Fixturetown', kind: 'city' as const, county: null };
const SOURCE_URL = 'https://www.fixturetown.gov/m/directory';

describe('CivicPlus /m/directory URL helpers and registry', () => {
  it('builds canonical /m/directory URLs and recognizes directory paths', () => {
    expect(civicplusDirectoryUrl('www.fixturetown.gov')).toBe(
      'https://www.fixturetown.gov/m/directory',
    );
    expect(civicplusDirectoryUrl('http://FIXTURETOWN.GOV/Home')).toBe(
      'https://fixturetown.gov/m/directory',
    );
    expect(() => civicplusDirectoryUrl('not-a-host')).toThrow();
    expect(isCivicPlusDirectoryUrl('https://www.fixturetown.gov/m/directory')).toBe(true);
    expect(
      isCivicPlusDirectoryUrl('https://www.fixturetown.gov/m/directory/department?did=4'),
    ).toBe(true);
    expect(isCivicPlusDirectoryUrl('https://www.fixturetown.gov/Directory.aspx')).toBe(false);
  });

  it('loads the verified CivicPlus host registry without contact data or wrong-body bindings', async () => {
    const entries = await loadCivicPlusDirectories();
    expect(entries.length).toBeGreaterThanOrEqual(2000);
    expect(entries.every((e) => e.host.includes('.') && e.state.length === 2)).toBe(true);
    expect(entries.every((e) => civicPlusUnitMismatchReason(e) === null)).toBe(true);
    expect(CIVICPLUS_SPECIAL_DISTRICT_HOST_EXCEPTIONS.has('richlandcountyrecreation.com')).toBe(
      true,
    );
  });

  it('rejects city, town, and county hosts bound to special districts or townships while allowing verified exceptions', () => {
    expect(
      civicPlusUnitMismatchReason({
        host: 'fixturetown-ma.gov',
        unit: 'FIXTURETOWN HOUSING AUTHORITY',
      }),
    ).not.toBeNull();
    expect(
      civicPlusUnitMismatchReason({
        host: 'samplecounty.gov',
        unit: 'TOWNSHIP OF PINE',
      }),
    ).not.toBeNull();
    expect(
      civicPlusUnitMismatchReason({
        host: 'sampletown-pa.org',
        unit: 'SAMPLETOWN MUNICIPAL AUTHORITY',
      }),
    ).not.toBeNull();
    expect(
      civicPlusUnitMismatchReason({
        host: 'richlandcountyrecreation.com',
        unit: 'RICHLAND COUNTY RECREATION COMMISSION',
      }),
    ).toBeNull();
    expect(
      civicPlusUnitMismatchReason({
        host: 'fixturetown-ma.gov',
        unit: 'TOWN OF FIXTURETOWN',
      }),
    ).toBeNull();
  });
});

describe('CivicPlus /m/directory HTML parser', () => {
  it('accepts exact council titles in any department, rejects staff and advisory boards, and strips contacts', () => {
    const html = `
      <!doctype html><html><body>
        <div id="nav-people">
          <ul class="list-group">
            <li class="list-group-item">
              <a href="/m/directory/employee?eid=101">Dr. Elena Morales, Ph.D.</a>
              <div class="d-sm-block d-none">Mayor (2024-2028)</div>
              <ul class="departments">
                <li><a href="/m/directory/department?did=1">Administration</a></li>
              </ul>
              <div class="staff-contact">
                <a href="mailto:mayor@fixturetown.gov">mayor@fixturetown.gov</a>
                <a href="tel:614-555-0101">614-555-0101</a>
                <span>100 Main St, Fixturetown, OH 43001</span>
              </div>
            </li>
            <li class="list-group-item">
              <a href="/m/directory/employee?eid=102">Marcus Vance</a>
              <div class="d-sm-block d-none">City Councilmember - Ward 1</div>
              <ul class="departments">
                <li><a href="/m/directory/department?did=2">General Government</a></li>
              </ul>
              <div class="phone">614-555-0102</div>
            </li>
            <li class="list-group-item">
              <a href="/m/directory/employee?eid=103">Priya Nair</a>
              <div class="d-sm-block d-none">Vice Mayor, Ward 2 (Term Expires 2027)</div>
              <ul class="departments">
                <li><a href="/m/directory/department?did=3">City Council</a></li>
              </ul>
            </li>
            <li class="list-group-item">
              <a href="/m/directory/employee?eid=104">Devon Brooks</a>
              <div class="d-sm-block d-none">Member - At-Large</div>
              <ul class="departments">
                <li><a href="/m/directory/department?did=3">City Council</a></li>
              </ul>
            </li>
            <li class="list-group-item">
              <a href="/m/directory/employee?eid=105">Hannah Osei</a>
              <div class="d-sm-block d-none">Councilmember, District 3</div>
              <ul class="departments"></ul>
            </li>
            <li class="list-group-item">
              <a href="/m/directory/employee?eid=106">Jordan Ellis</a>
              <div class="d-sm-block d-none">City Manager</div>
              <ul class="departments">
                <li><a href="/m/directory/department?did=3">City Council</a></li>
              </ul>
            </li>
            <li class="list-group-item">
              <a href="/m/directory/employee?eid=107">Samira Haddad</a>
              <div class="d-sm-block d-none">Deputy Clerk</div>
              <ul class="departments">
                <li><a href="/m/directory/department?did=3">City Council</a></li>
              </ul>
            </li>
            <li class="list-group-item">
              <a href="/m/directory/employee?eid=108">Trevor Walsh</a>
              <div class="d-sm-block d-none">Staff Liaison</div>
              <ul class="departments">
                <li><a href="/m/directory/department?did=3">City Council</a></li>
              </ul>
            </li>
            <li class="list-group-item">
              <a href="/m/directory/employee?eid=109">Nora Lindholm</a>
              <div class="d-sm-block d-none">Commissioner</div>
              <ul class="departments">
                <li><a href="/m/directory/department?did=9">Planning Commission</a></li>
              </ul>
            </li>
            <li class="list-group-item">
              <a href="/m/directory/employee?eid=110">Owen Park</a>
              <div class="d-sm-block d-none">Councilmember (2021-2025)</div>
              <ul class="departments">
                <li><a href="/m/directory/department?did=3">City Council</a></li>
              </ul>
            </li>
            <li class="list-group-item">
              <a href="/m/directory/employee?eid=111">John Doe</a>
              <div class="d-sm-block d-none">Councilmember</div>
              <ul class="departments">
                <li><a href="/m/directory/department?did=3">City Council</a></li>
              </ul>
            </li>
          </ul>
        </div>
      </body></html>
    `;

    const result = parseCivicPlusDirectoryHtml(html, {
      sourceUrl: SOURCE_URL,
      readOn: '2026-12-24',
      unit: UNIT,
    });

    expect(result.withheldReason).toBeNull();
    expect(result.droppedContact).toBe(0);
    expect(result.skippedStaff).toBe(3);
    expect(result.skippedExcludedDept).toBe(1);
    expect(result.skippedExpired).toBe(1);

    expect(
      result.rows.map((r) => [
        r.officeTitle,
        r.bodyName,
        r.holder?.full,
        r.role,
        r.seat,
        r.termStart,
        r.termEnd,
      ]),
    ).toEqual([
      ['Mayor', null, 'Elena Morales', null, null, '2024', '2028'],
      ['City Councilmember', 'City Council', 'Marcus Vance', null, 'Ward 1', null, null],
      ['Vice Mayor', 'City Council', 'Priya Nair', 'Vice Mayor', 'Ward 2', null, '2027'],
      ['Member', 'City Council', 'Devon Brooks', null, 'At-Large', null, null],
      ['Councilmember', 'City Council', 'Hannah Osei', null, 'District 3', null, null],
    ]);
    expectNoContactLeak(result.rows);
  });

  it('withholds boards listing more than 11 un-seated rows when seatCount is unknown', () => {
    const names = [
      'Alice Mercer',
      'Benjamin Cho',
      'Clara Novak',
      'Darius Webb',
      'Evelyn Park',
      'Felix Romero',
      'Grace Kim',
      'Henry Patel',
      'Iris Thornton',
      'Julian Cruz',
      'Keiko Sato',
      'Liam OConnor',
    ];
    const items = names
      .map(
        (name, idx) => `
          <li class="list-group-item">
            <a href="/m/directory/employee?eid=${String(idx + 1)}">${name}</a>
            <div class="d-sm-block d-none">Council Member</div>
            <ul class="departments"><li><a href="/m/directory/department?did=1">City Council</a></li></ul>
          </li>`,
      )
      .join('\n');
    const html = `<div id="nav-people"><ul>
      <li class="list-group-item">
        <a href="/m/directory/employee?eid=99">Morgan Reed</a>
        <div class="d-sm-block d-none">Mayor</div>
        <ul class="departments"><li><a href="/m/directory/department?did=1">City Council</a></li></ul>
      </li>
      ${items}
    </ul></div>`;

    expect(names.length).toBeGreaterThan(CIVICPLUS_MAX_UNSEATED_ROWS);
    const result = parseCivicPlusDirectoryHtml(html, {
      sourceUrl: SOURCE_URL,
      readOn: '2026-12-24',
      unit: UNIT,
    });

    expect(result.withheldReason).toBe('over_unseated_cap');
    expect(result.withheldCount).toBe(12);
    expect(result.bodyRows).toEqual([]);
    expect(result.mayorRows.map((r) => r.holder?.full)).toEqual(['Morgan Reed']);
  });

  it('allows more than 11 council members when each carries an explicit seat label', () => {
    const names = [
      'Alice Mercer',
      'Benjamin Cho',
      'Clara Novak',
      'Darius Webb',
      'Evelyn Park',
      'Felix Romero',
      'Grace Kim',
      'Henry Patel',
      'Iris Thornton',
      'Julian Cruz',
      'Keiko Sato',
      'Liam Grant',
    ];
    const html = `<div id="nav-people"><ul>${names
      .map(
        (name, idx) => `
          <li class="list-group-item">
            <a href="/m/directory/employee?eid=${String(idx + 1)}">${name}</a>
            <div class="d-sm-block d-none">Alderman, Ward ${String(idx + 1)}</div>
            <ul class="departments"><li><a href="/m/directory/department?did=1">City Council</a></li></ul>
          </li>`,
      )
      .join('')}</ul></div>`;

    const result = parseCivicPlusDirectoryHtml(html, {
      sourceUrl: SOURCE_URL,
      readOn: '2026-12-24',
      unit: UNIT,
    });
    expect(result.withheldReason).toBeNull();
    expect(result.bodyRows).toHaveLength(12);
  });

  it('caps at known seatCount and admits untitled governing-body rows only when count agrees', () => {
    const html = `<div id="nav-people"><ul>
      <li class="list-group-item">
        <a href="/m/directory/employee?eid=1">Alice Mercer</a>
        <div class="d-sm-block d-none">Council Member</div>
        <ul class="departments"><li><a href="/m/directory/department?did=1">City Council</a></li></ul>
      </li>
      <li class="list-group-item">
        <a href="/m/directory/employee?eid=2">Benjamin Cho</a>
        <div class="d-sm-block d-none"></div>
        <ul class="departments"><li><a href="/m/directory/department?did=1">City Council</a></li></ul>
      </li>
      <li class="list-group-item">
        <a href="/m/directory/employee?eid=3">Clara Novak</a>
        <div class="d-sm-block d-none"></div>
        <ul class="departments"><li><a href="/m/directory/department?did=1">City Council</a></li></ul>
      </li>
    </ul></div>`;

    const matched = parseCivicPlusDirectoryHtml(html, {
      sourceUrl: SOURCE_URL,
      readOn: '2026-12-24',
      unit: UNIT,
      seatCount: 3,
    });
    expect(matched.withheldReason).toBeNull();
    expect(matched.bodyRows).toHaveLength(3);

    const unknown = parseCivicPlusDirectoryHtml(html, {
      sourceUrl: SOURCE_URL,
      readOn: '2026-12-24',
      unit: UNIT,
    });
    expect(unknown.bodyRows).toHaveLength(1);
    expect(unknown.skippedUntitled).toBe(2);

    const overCap = parseCivicPlusDirectoryHtml(
      `<div id="nav-people"><ul>
        <li class="list-group-item"><a href="/m/directory/employee?eid=1">Alice Mercer</a><div class="d-sm-block">Council Member</div></li>
        <li class="list-group-item"><a href="/m/directory/employee?eid=2">Benjamin Cho</a><div class="d-sm-block">Council Member</div></li>
        <li class="list-group-item"><a href="/m/directory/employee?eid=3">Clara Novak</a><div class="d-sm-block">Council Member</div></li>
      </ul></div>`,
      { sourceUrl: SOURCE_URL, readOn: '2026-12-24', unit: UNIT, seatCount: 2 },
    );
    expect(overCap.withheldReason).toBe('over_seat_count');
    expect(overCap.withheldCount).toBe(3);
    expect(overCap.bodyRows).toEqual([]);
  });
});

describe('CivicPlus /m/directory JSON parser and async reader', () => {
  it('parses JSON payloads, strips all contact fields, and auto-detects JSON vs HTML', () => {
    const payload = {
      employees: [
        {
          firstName: 'Tessa',
          lastName: 'Kowalski',
          jobTitle: 'Selectperson',
          department: 'Executive Office',
          email: 'tkowalski@fixturetown.gov',
          phone: '555-0199',
          address: '42 Oak Lane',
        },
        {
          name: 'Caleb Dawson',
          title: 'Town Administrator',
          departments: [{ name: 'Select Board' }],
          email: 'admin@fixturetown.gov',
        },
      ],
    };

    const direct = parseCivicPlusDirectoryJson(payload, {
      sourceUrl: SOURCE_URL,
      readOn: '2026-12-24',
      unit: { state: 'MA', name: 'Fixturetown', kind: 'town', county: null },
    });
    expect(direct.rows).toHaveLength(1);
    expect(direct.rows[0]).toMatchObject({
      directory: CIVICPLUS_DIRECTORY_KEY,
      bodyName: 'Town Council',
      selection: 'elected',
    });
    expect(direct.rows[0]?.holder?.full).toBe('Tessa Kowalski');
    expectNoContactLeak(direct.rows);

    const auto = parseCivicPlusDirectory(JSON.stringify(payload), {
      sourceUrl: SOURCE_URL,
      readOn: '2026-12-24',
      unit: { state: 'MA', name: 'Fixturetown', kind: 'town', county: null },
    });
    expect(auto.rows).toHaveLength(1);
  });

  it('fetches and parses through readCivicPlusDirectory', async () => {
    const html = `<div id="nav-people"><ul>
      <li class="list-group-item">
        <a href="/m/directory/employee?eid=1">Nadia Benali</a>
        <div class="d-sm-block d-none">Mayor</div>
        <ul class="departments"><li><a href="/m/directory/department?did=1">Administration</a></li></ul>
      </li>
    </ul></div>`;
    const read = await readCivicPlusDirectory(mockContext(html), {
      host: 'www.fixturetown.gov',
      unit: UNIT,
    });
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(read.rows).toHaveLength(1);
      expect(read.rows[0]?.officeTitle).toBe('Mayor');
      expect(read.rows[0]?.holder?.full).toBe('Nadia Benali');
    }
  });

  it('routes Village President and Town President to executive office (not trustee) while keeping Council President on the board', () => {
    const html = `<div id="nav-people"><ul>
      <li class="list-group-item">
        <a href="/m/directory/employee?eid=1">Jeffrey Walter</a>
        <div class="d-sm-block d-none">Village President</div>
        <ul class="departments"><li><a href="/m/directory/department?did=1">Village Board</a></li></ul>
      </li>
      <li class="list-group-item">
        <a href="/m/directory/employee?eid=2">Patricia Schuberg</a>
        <div class="d-sm-block d-none">Village Trustee</div>
        <ul class="departments"><li><a href="/m/directory/department?did=1">Village Board</a></li></ul>
      </li>
      <li class="list-group-item">
        <a href="/m/directory/employee?eid=3">Kenneth Anderson</a>
        <div class="d-sm-block d-none">Council President</div>
        <ul class="departments"><li><a href="/m/directory/department?did=2">City Council</a></li></ul>
      </li>
    </ul></div>`;

    const result = parseCivicPlusDirectoryHtml(html, {
      sourceUrl: 'https://www.elburn.gov/m/directory',
      readOn: '2026-12-27',
      unit: { state: 'IL', name: 'Elburn', kind: 'village', county: 'Kane' },
    });

    expect(result.mayorRows).toHaveLength(1);
    expect(result.mayorRows[0]).toMatchObject({
      officeTitle: 'Village President',
      bodyName: null,
      role: null,
    });
    expect(result.mayorRows[0]?.holder?.full).toBe('Jeffrey Walter');

    expect(result.bodyRows).toHaveLength(2);
    expect(result.bodyRows[0]).toMatchObject({
      officeTitle: 'Village Trustee',
      bodyName: 'Village Board',
    });
    expect(result.bodyRows[1]).toMatchObject({
      officeTitle: 'Council President',
      bodyName: 'City Council',
      role: 'Council President',
    });
  });

  it('extracts seated governing-body titles (City Council - District N / At Large / City Council President), Sole Commissioner, and portfolio trustees in governing departments', () => {
    const html = `<div id="nav-people"><ul>
      <li class="list-group-item">
        <a href="/m/directory/employee?eid=201">Nora Halvorsen</a>
        <div class="d-sm-block d-none">City Council President</div>
      </li>
      <li class="list-group-item">
        <a href="/m/directory/employee?eid=202">Darius Lind</a>
        <div class="d-sm-block d-none">City Council - District 1</div>
      </li>
      <li class="list-group-item">
        <a href="/m/directory/employee?eid=203">Tessa Kowalski</a>
        <div class="d-sm-block d-none">City Council - At Large</div>
      </li>
      <li class="list-group-item">
        <a href="/m/directory/employee?eid=204">Victor Alvarez</a>
        <div class="d-sm-block d-none">Sole Commissioner</div>
      </li>
      <li class="list-group-item">
        <a href="/m/directory/employee?eid=205">Simone Gallagher</a>
        <div class="d-sm-block d-none">Finance Trustee 2025-2029</div>
        <ul class="departments"><li><a href="/m/directory/department?did=9">Board - Village President and Trustees</a></li></ul>
      </li>
      <li class="list-group-item">
        <a href="/m/directory/employee?eid=206">Owen Whitaker</a>
        <div class="d-sm-block d-none">Board Member; 9/24-8/31/28</div>
        <ul class="departments"><li><a href="/m/directory/department?did=10">Select Board</a></li></ul>
      </li>
      <li class="list-group-item">
        <a href="/m/directory/employee?eid=207">Staff Person</a>
        <div class="d-sm-block d-none">Tax Commissioner</div>
        <ul class="departments"><li><a href="/m/directory/department?did=11">Tax Commissioner's Office</a></li></ul>
      </li>
      <li class="list-group-item">
        <a href="/m/directory/employee?eid=208">Building Person</a>
        <div class="d-sm-block d-none">Building Commissioner</div>
        <ul class="departments"><li><a href="/m/directory/department?did=12">Building Department</a></li></ul>
      </li>
    </ul></div>`;

    const result = parseCivicPlusDirectoryHtml(html, {
      sourceUrl: SOURCE_URL,
      readOn: '2026-12-31',
      unit: UNIT,
    });
    expectNoContactLeak(result);
    expect(result.bodyRows.map((r) => [r.holder?.full, r.officeTitle, r.seat, r.role])).toEqual([
      ['Nora Halvorsen', 'City Council President', null, 'City Council President'],
      ['Darius Lind', 'Councilmember', 'District 1', null],
      ['Tessa Kowalski', 'Councilmember', 'At Large', null],
      ['Victor Alvarez', 'Sole Commissioner', null, null],
      ['Simone Gallagher', 'Finance Trustee', null, null],
      ['Owen Whitaker', 'Board Member', null, null],
    ]);
  });
});
