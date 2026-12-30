import { looksPersonal } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { RunContext } from '../lib/runner.ts';
import {
  ONBOARDGOV_KEY,
  classifyOnBoardGovSelection,
  loadOnBoardGovTenants,
  onboardgovBoardUrl,
  onboardgovMembersUrl,
  parseOnBoardGovBoardHtml,
  parseOnBoardGovMembersHtml,
  readOnBoardGovBoard,
  readOnBoardGovTenant,
} from './onboardgov.ts';

function mockContext(pages: Readonly<Record<string, string>>): {
  ctx: RunContext;
  requested: string[];
} {
  const requested: string[] = [];
  const ctx = {
    today: '2026-12-24',
    now: new Date('2026-12-24T12:00:00.000Z'),
    bucket: {
      getBytes: (key: string) => {
        const body = pages[key];
        return Promise.resolve(body === undefined ? null : new TextEncoder().encode(body));
      },
    },
    fetcher: {
      fetch: (req: { url: string }) => {
        requested.push(req.url);
        if (pages[req.url] === undefined) {
          return Promise.resolve({ kind: 'error', status: 404, reason: 'http_status' });
        }
        return Promise.resolve({
          kind: 'ok',
          finalUrl: req.url,
          cacheKey: req.url,
          contentType: 'text/html',
        });
      },
    },
  } as unknown as RunContext;
  return { ctx, requested };
}

function allStrings(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(allStrings);
  if (value !== null && typeof value === 'object') return Object.values(value).flatMap(allStrings);
  return [];
}

function expectNoContactLeak(value: unknown): void {
  for (const text of allStrings(value)) {
    expect(looksPersonal(text), `leaked personal data: ${text}`).toBe(false);
    expect(text).not.toContain('@');
    expect(text).not.toMatch(/\b555-\d{4}\b/);
    expect(text).not.toMatch(/Elm\s+Street/i);
  }
}

const UNIT = { state: 'OH', name: 'Gahanna', kind: 'city' as const, county: null };

const ELECTED_COUNCIL_HTML = `
<!doctype html><html><body>
  <h1>City Council</h1>
  <table class="members-table">
    <thead>
      <tr>
        <th>Name</th>
        <th>Title</th>
        <th>Party</th>
        <th>Appointed By</th>
        <th>Seat Name</th>
        <th>Status</th>
        <th>Calculated Term</th>
        <th>Email</th>
        <th>Phone</th>
        <th>Address</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td>Maya Sterling</td>
        <td>President</td>
        <td>Nonpartisan</td>
        <td>Elected</td>
        <td>Ward 1</td>
        <td>Active</td>
        <td>01/02/2024 - 01/01/2028</td>
        <td><a href="mailto:msterling@gahanna.example">msterling@gahanna.example</a></td>
        <td><a href="tel:614-555-0121">614-555-0121</a></td>
        <td>120 Elm Street</td>
      </tr>
      <tr>
        <td>Gideon Park</td>
        <td>Member</td>
        <td>Nonpartisan</td>
        <td>Elected Official</td>
        <td>At-Large</td>
        <td>Active</td>
        <td>01/02/2026 - 01/01/2030</td>
        <td>gpark@gahanna.example</td>
        <td>614-555-0122</td>
        <td>240 Elm Street</td>
      </tr>
      <tr>
        <td>Audrey Castellano</td>
        <td>Mayor</td>
        <td>Nonpartisan</td>
        <td>Elected by Voters</td>
        <td>Mayor</td>
        <td>Active</td>
        <td>01/02/2024 - 01/01/2028</td>
        <td>mayor@gahanna.example</td>
        <td>614-555-0123</td>
        <td>200 Elm Street</td>
      </tr>
      <tr>
        <td>Victor Cho</td>
        <td>Staff Liaison</td>
        <td></td>
        <td>Elected</td>
        <td>Staff Liaison</td>
        <td>Active</td>
        <td>01/02/2024 - 01/01/2028</td>
        <td>vcho@gahanna.example</td>
        <td>614-555-0124</td>
        <td>200 Elm Street</td>
      </tr>
      <tr>
        <td>Eleanor Frost</td>
        <td>Member</td>
        <td>Nonpartisan</td>
        <td>Elected</td>
        <td>Ward 2</td>
        <td>Expired</td>
        <td>01/02/2022 - 01/01/2026</td>
        <td>efrost@gahanna.example</td>
        <td>614-555-0125</td>
        <td></td>
      </tr>
      <tr>
        <td>Future Member</td>
        <td>Member</td>
        <td>Nonpartisan</td>
        <td>Elected</td>
        <td>Ward 3</td>
        <td>Active</td>
        <td>01/01/2027 - 12/31/2030</td>
        <td></td>
        <td></td>
        <td></td>
      </tr>
      <tr>
        <td>Vacant</td>
        <td>Member</td>
        <td></td>
        <td>Elected</td>
        <td>Ward 4</td>
        <td>Active</td>
        <td>01/02/2024 - 01/01/2028</td>
        <td></td>
        <td></td>
        <td></td>
      </tr>
      <tr>
        <td>State Appointee</td>
        <td>Commissioner</td>
        <td></td>
        <td>Board of Selectmen</td>
        <td>Appointee Seat</td>
        <td>Active</td>
        <td>01/02/2024 - 01/01/2028</td>
        <td></td>
        <td></td>
        <td></td>
      </tr>
    </tbody>
  </table>
  <h2>Past Members</h2>
  <table class="past-members">
    <thead>
      <tr><th>Name</th><th>Appointed By</th><th>Seat Name</th><th>Status</th><th>Calculated Term</th></tr>
    </thead>
    <tbody>
      <tr>
        <td>Former Member</td>
        <td>Elected</td>
        <td>Ward 1</td>
        <td>Active</td>
        <td>01/02/2020 - 01/01/2028</td>
      </tr>
    </tbody>
  </table>
</body></html>
`;

const APPOINTED_BOARD_HTML = `
<!doctype html><html><body>
  <h1>Planning Commission</h1>
  <table>
    <thead>
      <tr><th>Name</th><th>Title</th><th>Appointed By</th><th>Seat Name</th><th>Status</th><th>Calculated Term</th></tr>
    </thead>
    <tbody>
      <tr>
        <td>Riley Mercer</td>
        <td>Chair</td>
        <td>Mayor</td>
        <td>Seat 1</td>
        <td>Active</td>
        <td>01/01/2024 - 12/31/2027</td>
      </tr>
      <tr>
        <td>Sienna Patel</td>
        <td>Member</td>
        <td>Board of Selectmen</td>
        <td>Seat 2</td>
        <td>Active</td>
        <td>01/01/2024 - 12/31/2027</td>
      </tr>
      <tr>
        <td>Noah Gallagher</td>
        <td>Member</td>
        <td>City Council</td>
        <td>Seat 3</td>
        <td>Active</td>
        <td>01/01/2024 - 12/31/2027</td>
      </tr>
      <tr>
        <td>Unmarked Person</td>
        <td>Member</td>
        <td></td>
        <td>Seat 4</td>
        <td>Active</td>
        <td>01/01/2024 - 12/31/2027</td>
      </tr>
    </tbody>
  </table>
</body></html>
`;

describe('OnBoardGOV URLs, selection classification, and tenant registry', () => {
  it('builds canonical URLs and loads all 118 active tenants', async () => {
    expect(onboardgovMembersUrl('onboard.gahanna.gov')).toBe(
      'https://onboard.gahanna.gov/board-members/',
    );
    expect(onboardgovBoardUrl('onboard.gahanna.gov', '4508')).toBe(
      'https://onboard.gahanna.gov/board/4508',
    );
    expect(() => onboardgovBoardUrl('onboard.gahanna.gov', '../bad')).toThrow();

    const tenants = await loadOnBoardGovTenants();
    expect(tenants).toHaveLength(118);
    expect(tenants.every((t) => t.host.includes('.') && t.memberRows > 0)).toBe(true);
    const keyed = tenants.filter((t) => t.unitKey !== undefined);
    expect(keyed.length).toBeGreaterThanOrEqual(14);
    expect(keyed.every((t) => /^census:\d{6}$/u.test(t.unitKey ?? ''))).toBe(true);
    expect(tenants.find((t) => t.host === 'onboard.waterfordct.org')?.unitKey).toBe(
      'census:183953',
    );
    expect(tenants.find((t) => t.host === 'onboard.suffieldct.gov')?.unitKey).toBe('census:101718');
  });

  it('distinguishes explicit Elected marks from appointing authorities including Board of Selectmen', () => {
    expect(classifyOnBoardGovSelection('Elected')).toBe('elected');
    expect(classifyOnBoardGovSelection('Elected Official')).toBe('elected');
    expect(classifyOnBoardGovSelection('Elected by Voters')).toBe('elected');
    expect(classifyOnBoardGovSelection('Board of Selectmen')).toBe('appointed');
    expect(classifyOnBoardGovSelection('Select Board')).toBe('appointed');
    expect(classifyOnBoardGovSelection('Mayor')).toBe('appointed');
    expect(classifyOnBoardGovSelection('City Council')).toBe('appointed');
    expect(classifyOnBoardGovSelection('Governor')).toBe('appointed');
    expect(classifyOnBoardGovSelection('')).toBe('unknown');
  });
});

describe('OnBoardGOV board HTML parser', () => {
  it('preserves seat, ISO term dates, and explicit elected flag while filtering expired/future/staff/past/contact data', () => {
    const parsed = parseOnBoardGovBoardHtml(ELECTED_COUNCIL_HTML, {
      sourceUrl: 'https://onboard.gahanna.gov/board/101',
      readOn: '2026-12-24',
      unit: UNIT,
    });

    expect(parsed.boardName).toBe('City Council');
    expect(parsed.droppedContact).toBe(0);
    expect(parsed.skippedStaff).toBe(1);
    expect(parsed.skippedExpired).toBe(1);
    expect(parsed.skippedFuture).toBe(1);
    expect(parsed.skippedVacant).toBe(1);
    expect(parsed.skippedAppointed).toBe(1);

    expect(
      parsed.rows.map((r) => [
        r.officeTitle,
        r.bodyName,
        r.holder?.full,
        r.role,
        r.seat,
        r.termStart,
        r.termEnd,
        r.selection,
      ]),
    ).toEqual([
      [
        'City Council Member',
        'City Council',
        'Maya Sterling',
        'President',
        'Ward 1',
        '2024-01-02',
        '2028-01-01',
        'elected',
      ],
      [
        'City Council Member',
        'City Council',
        'Gideon Park',
        null,
        'At-Large',
        '2026-01-02',
        '2030-01-01',
        'elected',
      ],
      ['Mayor', null, 'Audrey Castellano', null, null, '2024-01-02', '2028-01-01', 'elected'],
    ]);
    expectNoContactLeak(parsed.rows);
  });

  it('never returns appointed boards or unmarked rows as elected', () => {
    const parsed = parseOnBoardGovBoardHtml(APPOINTED_BOARD_HTML, {
      sourceUrl: 'https://onboard.gahanna.gov/board/202',
      readOn: '2026-12-24',
      unit: UNIT,
    });
    expect(parsed.rows).toEqual([]);
    expect(parsed.skippedAppointed).toBe(4);
  });

  it('drops Member Appointments history tables with an Actual End column while keeping sitting members with inherited-seat notes, Expired holdover status, or elected Town Clerk titles', () => {
    const html = `<!doctype html><html><body>
      <h1>Town Council</h1>
      <table id="current-members-table">
        <thead>
          <tr><th>Name</th><th>Title</th><th>Appointed By</th><th>Seat Name</th><th>Status</th><th>Calculated Term</th></tr>
        </thead>
        <tbody>
          <tr>
            <td>Nora Lindholm This seat is inherited by Budget Committee (Seat 2)</td>
            <td>Councilor</td>
            <td>Elected</td>
            <td>District 1</td>
            <td>Active</td>
            <td>01/01/2025 - 12/31/2028</td>
          </tr>
          <tr>
            <td>Owen Prescott</td>
            <td>Councilor</td>
            <td>Elected</td>
            <td>District 2</td>
            <td>Expired</td>
            <td></td>
          </tr>
          <tr>
            <td>Clara Whitman</td>
            <td>Town Clerk</td>
            <td>Elected</td>
            <td>Town Clerk</td>
            <td>Active</td>
            <td>01/01/2025 - 12/31/2028</td>
          </tr>
        </tbody>
      </table>
      <h2>Member Appointments</h2>
      <table id="all-appointments-table" class="appointments">
        <thead>
          <tr><th>Name</th><th>Appointed By</th><th>Seat Name</th><th>Status</th><th>Start Date</th><th>End Date</th><th>Actual End</th></tr>
        </thead>
        <tbody>
          <tr>
            <td>Nora Lindholm</td>
            <td>Elected</td>
            <td>District 1</td>
            <td>Active</td>
            <td>01/01/2025</td>
            <td>12/31/2028</td>
            <td></td>
          </tr>
          <tr>
            <td>Retired Member</td>
            <td>Elected</td>
            <td>District 3</td>
            <td>Active</td>
            <td>01/01/2021</td>
            <td>12/31/2028</td>
            <td>06/15/2024</td>
          </tr>
        </tbody>
      </table>
    </body></html>`;

    const parsed = parseOnBoardGovBoardHtml(html, {
      sourceUrl: 'https://onboard.example.gov/board/500',
      readOn: '2026-12-24',
      unit: UNIT,
    });
    expect(parsed.rows.map((r) => [r.holder?.full, r.seat])).toEqual([
      ['Nora Lindholm', 'District 1'],
      ['Owen Prescott', 'District 2'],
      ['Clara Whitman', 'Town Clerk'],
    ]);
    expect(parsed.rows.some((r) => r.holder?.full === 'Retired Member')).toBe(false);
  });

  it('strips inherited-seat notes before personal-data checks and drops multi-row Actual End tables', () => {
    const html = `<!doctype html><html><body>
      <h1>Board of Selectmen</h1>
      <table>
        <thead>
          <tr><th>Name</th><th>Title</th><th>Appointed By</th><th>Seat Name</th><th>Status</th><th>Calculated Term</th></tr>
        </thead>
        <tbody>
          <tr>
            <td>Hannah Brooks This seat is inherited by Finance Committee (contact clerk@town.example)</td>
            <td>Selectman</td>
            <td>Elected</td>
            <td>Seat 1</td>
            <td>Active</td>
            <td>01/01/2025 - 12/31/2028</td>
          </tr>
        </tbody>
      </table>
      <table>
        <thead>
          <tr><th colspan="6">Appointment History</th></tr>
          <tr><th>Name</th><th>Appointed By</th><th>Seat Name</th><th>Status</th><th>End Date</th><th>Actual End</th></tr>
        </thead>
        <tbody>
          <tr>
            <td>Past Holder</td>
            <td>Elected</td>
            <td>Seat 2</td>
            <td>Active</td>
            <td>12/31/2028</td>
            <td>03/01/2024</td>
          </tr>
        </tbody>
      </table>
    </body></html>`;

    const parsed = parseOnBoardGovBoardHtml(html, {
      sourceUrl: 'https://onboard.example.gov/board/501',
      readOn: '2026-12-24',
      unit: UNIT,
    });
    expect(parsed.droppedContact).toBe(0);
    expect(parsed.rows.map((r) => [r.holder?.full, r.seat])).toEqual([['Hannah Brooks', 'Seat 1']]);
    expectNoContactLeak(parsed.rows);
  });

  it('sets board member office titles, distinguishes selectmen from first selectman, routes CT school boards to school districts, and drops alternate boards', () => {
    const ctTown = { state: 'CT', name: 'Waterford', kind: 'township' as const, county: null };
    const selectmenHtml = `<!doctype html><html><body>
      <h1>Board of Selectmen</h1>
      <table>
        <thead><tr><th>Name</th><th>Title</th><th>Appointed By</th><th>Seat Name</th><th>Status</th><th>Calculated Term</th></tr></thead>
        <tbody>
          <tr><td>Avery Stone</td><td>First Selectman</td><td>Elected</td><td>First Selectman</td><td>Active</td><td>11/18/2025 - 11/16/2027</td></tr>
          <tr><td>Morgan Ellis</td><td>Selectman</td><td>Elected</td><td>Selectman</td><td>Active</td><td>11/18/2025 - 11/16/2027</td></tr>
          <tr><td>Jordan Reid</td><td>Member</td><td>Elected</td><td>Seat 3</td><td>Active</td><td>11/18/2025 - 11/16/2027</td></tr>
        </tbody>
      </table>
    </body></html>`;
    const selectmen = parseOnBoardGovBoardHtml(selectmenHtml, {
      sourceUrl: 'https://waterfordct.portal.civicclerk.com/board/10',
      readOn: '2026-12-29',
      unit: ctTown,
    });
    expect(selectmen.rows.map((r) => [r.officeTitle, r.bodyName, r.holder?.full])).toEqual([
      ['First Selectman', null, 'Avery Stone'],
      ['Selectman', 'Board of Selectmen', 'Morgan Ellis'],
      ['Selectman', 'Board of Selectmen', 'Jordan Reid'],
    ]);

    const boeHtml = `<!doctype html><html><body>
      <h1>Board of Education</h1>
      <table>
        <thead><tr><th>Name</th><th>Title</th><th>Appointed By</th><th>Seat Name</th><th>Status</th><th>Calculated Term</th></tr></thead>
        <tbody>
          <tr><td>Casey Brooks</td><td>Chair</td><td>Elected</td><td>Seat 1</td><td>Active</td><td>11/18/2025 - 11/16/2029</td></tr>
        </tbody>
      </table>
    </body></html>`;
    const boe = parseOnBoardGovBoardHtml(boeHtml, {
      sourceUrl: 'https://waterfordct.portal.civicclerk.com/board/11',
      readOn: '2026-12-29',
      unit: ctTown,
    });
    expect(boe.rows.map((r) => [r.unit.name, r.unit.kind, r.officeTitle, r.bodyName])).toEqual([
      [
        'Waterford School District',
        'school_district',
        'Board of Education Member',
        'Board of Education',
      ],
    ]);

    const altHtml = `<!doctype html><html><body>
      <h1>Zoning Board of Appeals Alternates</h1>
      <table>
        <thead><tr><th>Name</th><th>Title</th><th>Appointed By</th><th>Seat Name</th><th>Status</th><th>Calculated Term</th></tr></thead>
        <tbody>
          <tr><td>Taylor Vance</td><td>Alternate</td><td>Elected</td><td>Alternate 1</td><td>Active</td><td>11/18/2025 - 11/16/2029</td></tr>
        </tbody>
      </table>
    </body></html>`;
    const alt = parseOnBoardGovBoardHtml(altHtml, {
      sourceUrl: 'https://waterfordct.portal.civicclerk.com/board/12',
      readOn: '2026-12-29',
      unit: ctTown,
    });
    expect(alt.rows).toEqual([]);
  });
});

describe('OnBoardGOV index discovery and tenant reader', () => {
  const INDEX_HTML = `
    <html><body>
      <table>
        <thead><tr><th>Member</th><th>Board</th><th>Seat</th><th>Term</th></tr></thead>
        <tbody>
          <tr><td>Maya Sterling</td><td><a href="/board/101">City Council</a></td><td>Ward 1</td><td>01/02/2024 - 01/01/2028</td></tr>
          <tr><td>Riley Mercer</td><td><a href="/board/202">Planning Commission</a></td><td>Seat 1</td><td>01/01/2024 - 12/31/2027</td></tr>
        </tbody>
      </table>
    </body></html>
  `;

  it('discovers board links from /board-members/ without treating unmarked index rows as elected', () => {
    const parsed = parseOnBoardGovMembersHtml(INDEX_HTML, {
      sourceUrl: 'https://onboard.gahanna.gov/board-members/',
      readOn: '2026-12-24',
      unit: UNIT,
    });
    expect(parsed.boardLinks).toEqual([
      { id: '101', name: 'City Council', url: 'https://onboard.gahanna.gov/board/101' },
      { id: '202', name: 'Planning Commission', url: 'https://onboard.gahanna.gov/board/202' },
    ]);
    expect(parsed.rows).toEqual([]);
    expect(parsed.skippedAppointed).toBe(2);
  });

  it('reads elected rows across a tenant via readOnBoardGovTenant and skips appointed boards', async () => {
    const { ctx, requested } = mockContext({
      'https://onboard.gahanna.gov/board-members/': INDEX_HTML,
      'https://onboard.gahanna.gov/board/101': ELECTED_COUNCIL_HTML,
      'https://onboard.gahanna.gov/board/202': APPOINTED_BOARD_HTML,
    });

    const tenantRead = await readOnBoardGovTenant(ctx, {
      host: 'onboard.gahanna.gov',
      unit: UNIT,
    });
    expect(requested).toEqual([
      'https://onboard.gahanna.gov/board-members/',
      'https://onboard.gahanna.gov/board/101',
      'https://onboard.gahanna.gov/board/202',
    ]);
    expect(tenantRead.kind).toBe('ok');
    if (tenantRead.kind === 'ok') {
      expect(tenantRead.directory).toBe(ONBOARDGOV_KEY);
      expect(tenantRead.rows).toHaveLength(3);
      expect(tenantRead.rows.every((r) => r.selection === 'elected')).toBe(true);
      expectNoContactLeak(tenantRead.rows);
    }

    const boardRead = await readOnBoardGovBoard(ctx, {
      host: 'onboard.gahanna.gov',
      boardId: '202',
      unit: UNIT,
    });
    expect(boardRead.kind).toBe('format');
  });

  it('resolves same-day Jan 6 renewals deterministically independent of HTML row order', () => {
    const outgoingRow = `
      <tr>
        <td>Jordan Rivera</td>
        <td>Member</td>
        <td>Nonpartisan</td>
        <td>Elected</td>
        <td>Ward 2</td>
        <td>Active</td>
        <td>01/04/2023 - 01/06/2027</td>
      </tr>`;
    const incomingRow = `
      <tr>
        <td>Jordan Rivera</td>
        <td>Member</td>
        <td>Nonpartisan</td>
        <td>Elected</td>
        <td>Ward 2</td>
        <td>Active</td>
        <td>01/06/2027 - 01/01/2031</td>
      </tr>`;
    const wrap = (rowsHtml: string) => `
      <!doctype html><html><body>
        <h1>City Council</h1>
        <table>
          <thead><tr><th>Name</th><th>Title</th><th>Party</th><th>Appointed By</th><th>Seat Name</th><th>Status</th><th>Calculated Term</th></tr></thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </body></html>`;

    const opts = {
      sourceUrl: 'https://onboard.gahanna.gov/board/101',
      readOn: '2027-01-06',
      unit: UNIT,
    };
    const outgoingFirst = parseOnBoardGovBoardHtml(wrap(outgoingRow + incomingRow), opts);
    const incomingFirst = parseOnBoardGovBoardHtml(wrap(incomingRow + outgoingRow), opts);

    for (const parsed of [outgoingFirst, incomingFirst]) {
      expect(parsed.rows).toHaveLength(1);
      expect(parsed.rows[0]?.holder?.full).toBe('Jordan Rivera');
      expect(parsed.rows[0]?.termStart).toBe('2027-01-06');
      expect(parsed.rows[0]?.termEnd).toBe('2031-01-01');
      expect(parsed.skippedExpired).toBe(1);
    }
  });
});
