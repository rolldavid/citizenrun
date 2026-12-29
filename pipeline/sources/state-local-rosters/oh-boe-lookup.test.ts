import { Readable } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import type { FetchRequest, Fetcher, StreamMeta, StreamResult } from '../../lib/fetch/types.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  OH_BOE_LOOKUP,
  OH_BOE_LOOKUP_COUNTIES,
  buildOhioBoeFormBody,
  classifyOhioOfficeHeading,
  isOhioBoeMaintenancePage,
  mergeOhioBoeCountyRows,
  ohioBoeCountyUrl,
  parseOhioBoeLookupHtml,
  readOhioBoeLookup,
} from './oh-boe-lookup.ts';
import { rowCarriesContact } from './types.ts';

const DAY = '2026-12-24';

function controls(selected = true): string {
  return `
    <input name="__VIEWSTATE" type="hidden" value="stateToken123" />
    <input name="__VIEWSTATEGENERATOR" type="hidden" value="GEN99" />
    <input name="__EVENTVALIDATION" type="hidden" value="valToken456" />
    <input name="output" type="radio" value="rdo_screen" />
    <input name="btnsubmit" type="submit" value="Display Officials" />
    <select name="cmbDistrictCat">
      <option value="21">CENTRAL COMMITTEE MEMBERS</option>
      <option value="X3"${selected ? ' selected' : ''}>ALL OFFICIALS - EXCLUDING CENTRAL COMMITTEE MEMBERS</option>
    </select>`;
}

function wrapPage(county: string, body: string, updated = '12/23/2026 08:15:00 AM'): string {
  return `<!doctype html><html><head><title>Elected Officials - ${county}, Ohio</title></head><body>
    <form action="./cnm.aspx" method="post">
      <p>The Elected Official Information was last updated: ${updated}</p>
      ${controls(true)}
      ${body}
    </form></body></html>`;
}

function officeCard(opts: {
  readonly code?: string;
  readonly title: string;
  readonly term?: string;
  readonly seats?: number;
  readonly holders: readonly string[];
}): string {
  const code = opts.code ?? '001LC';
  const term = opts.term ?? '(4 Year Term)';
  const seats = opts.seats ?? 1;
  return `<div class="officeWrap">
    <input type="hidden" id="rep_hid_office_${code}" value="${code}" />
    <div class="officeHeader"><h2><span id="rep_lit_office_${code}">${opts.title}</span> ${term} Total Seats:${String(seats)}</h2></div>
    ${opts.holders.join('\n')}
  </div>`;
}

function holderDiv(
  person: string,
  dates: string,
  address = '742 Evergreen Terrace, Lucas, OH 43604',
  contact = '(419) 555-0199 private.holder@example.com',
): string {
  return `<div class="officeData">
    <div>${person}</div>
    <div>${address}</div>
    <div>${contact}</div>
    <div>${dates}</div>
  </div>`;
}

function mockContext(
  handler: (req: FetchRequest) => { status: number; html: string } | { kind: 'refused' },
): { ctx: RunContext; requests: FetchRequest[]; putSpy: ReturnType<typeof vi.fn> } {
  const requests: FetchRequest[] = [];
  const putSpy = vi.fn();
  const fetcher: Fetcher = {
    fetch: vi.fn(),
    download: vi.fn(),
    stream: async (req, consume): Promise<StreamResult> => {
      requests.push(req);
      const reply = handler(req);
      if ('kind' in reply) {
        return { kind: 'challenge', status: 403 };
      }
      const meta: StreamMeta = {
        status: reply.status,
        contentType: 'text/html',
        etag: null,
        lastModified: null,
        contentRange: null,
        contentLength: Buffer.byteLength(reply.html),
      };
      const outcome = await consume(Readable.from([Buffer.from(reply.html, 'utf8')]), meta);
      return {
        kind: 'streamed',
        finalUrl: req.url,
        status: reply.status,
        bytes: Buffer.byteLength(reply.html),
        aborted: outcome === 'abort',
      };
    },
  };
  const ctx = {
    today: DAY,
    now: new Date('2026-12-24T12:00:00Z'),
    fetcher,
    bucket: { put: putSpy, getBytes: vi.fn() },
  } as unknown as RunContext;
  return { ctx, requests, putSpy };
}

describe('Ohio BOE lookup parser', () => {
  it('covers all 64 confirmed counties on lookup.boe.ohio.gov', () => {
    expect(OH_BOE_LOOKUP_COUNTIES).toHaveLength(64);
    expect(new Set(OH_BOE_LOOKUP_COUNTIES.map((c) => c.fips)).size).toBe(64);
    expect(OH_BOE_LOOKUP_COUNTIES.some((c) => c.slug === 'lucas')).toBe(true);
    expect(OH_BOE_LOOKUP_COUNTIES.some((c) => c.slug === 'allen')).toBe(true);
    expect(OH_BOE_LOOKUP_COUNTIES.some((c) => c.slug === 'cuyahoga')).toBe(false);
  });

  it('builds a valid WebForms X3 POST body and rejects invalid forms', () => {
    const html = wrapPage('Lucas', '');
    const body = buildOhioBoeFormBody(html);
    expect(body).not.toBeNull();
    expect(Object.fromEntries(new URLSearchParams(body ?? ''))).toEqual({
      __VIEWSTATE: 'stateToken123',
      __VIEWSTATEGENERATOR: 'GEN99',
      __EVENTVALIDATION: 'valToken456',
      output: 'rdo_screen',
      cmbDistrictCat: 'X3',
      btnsubmit: 'Display Officials',
    });
    expect(buildOhioBoeFormBody(html.replace('value="X3"', 'value="99"'))).toBeNull();
    expect(buildOhioBoeFormBody(html.replace('__VIEWSTATE', '__MISSING'))).toBeNull();
  });

  it('parses county, township, village, city, school, and public-affairs rows while stripping PII', () => {
    const cards = [
      officeCard({
        code: '001CO',
        title: 'COUNTY AUDITOR',
        seats: 1,
        holders: [
          holderDiv(
            'Dana Sample (D)',
            'Commences: 3/13/2023 Expires: 3/7/2027 Next Election: 11/3/2026',
          ),
        ],
      }),
      officeCard({
        code: '002TW',
        title: 'SPRINGFIELD TOWNSHP TRUSTEE',
        seats: 3,
        holders: [
          holderDiv(
            'Morgan Reed (R)',
            'Commences: 1/1/2026 Expires: 12/31/2029 Next Election: 11/6/2029',
          ),
          holderDiv(
            'Jamie Brooks (N) *Appointed*',
            'Commences: 2/15/2026 Expires: 12/31/2027 Next Election: 11/2/2027',
          ),
        ],
      }),
      officeCard({
        code: '003VL',
        title: 'VILLAGE OF WATERVILLE CLERK',
        seats: 1,
        holders: [
          holderDiv(
            'Taylor Quinn (N)',
            'Commences: 1/1/2024 Expires: 12/31/2027 Next Election: 11/2/2027',
          ),
        ],
      }),
      officeCard({
        code: '004PA',
        title: 'BERKEY VILLAGE BOARD OF TRUSTEES OF PUBLIC AFFAIRS (TERM 1)',
        seats: 3,
        holders: [
          holderDiv(
            'Alex Mercer (N)',
            'Commences: 1/1/2026 Expires: 12/31/2029 Next Election: 11/6/2029',
          ),
        ],
      }),
      officeCard({
        code: '005SD',
        title: 'ANTHONY WAYNE LSD BOARD OF EDUCATION',
        seats: 5,
        holders: [
          holderDiv(
            'Robin Hayes (N)',
            'Commences: 1/1/2026 Expires: 12/31/2029 Next Election: 11/6/2029',
          ),
          holderDiv(
            '1 Vacant Seat',
            'Commences: 1/1/2026 Expires: 12/31/2029 Next Election: 11/6/2029',
          ),
        ],
      }),
      officeCard({
        code: '006CT',
        title: 'CITY OF MAUMEE MAYOR',
        seats: 1,
        holders: [
          holderDiv(
            'Jordan Ellis (D)',
            'Commences: 1/1/2024 Expires: 12/31/2027 Next Election: 11/2/2027',
          ),
        ],
      }),
      // Non-local and appointed staff rows must be skipped cleanly
      officeCard({
        code: '007US',
        title: 'U.S. SENATOR',
        seats: 1,
        holders: [
          holderDiv(
            'Pat Federal (R)',
            'Commences: 1/3/2023 Expires: 1/3/2029 Next Election: 11/7/2028',
          ),
        ],
      }),
      officeCard({
        code: '008ST',
        title: 'VILLAGE OF HOLLAND SOLICITOR',
        seats: 1,
        holders: [
          holderDiv(
            'Casey Staff (N)',
            'Commences: 1/1/2026 Expires: 12/31/2027 Next Election: 11/2/2027',
          ),
        ],
      }),
    ].join('\n');

    const parsed = parseOhioBoeLookupHtml(wrapPage('Lucas', cards), {
      county: 'Lucas',
      sourceUrl: ohioBoeCountyUrl('lucas'),
      readOn: DAY,
    });

    expect(parsed.asOf).toBe('2026-12-23');
    expect(parsed.counts.skippedNonLocal).toBe(1);
    expect(parsed.counts.skippedAppointedStaff).toBe(1);
    expect(parsed.counts.vacant).toBe(1);
    expect(parsed.rows).toHaveLength(7);

    const byHolder = new Map(parsed.rows.map((r) => [r.row.holder?.full, r.row]));
    expect(byHolder.get('Dana Sample')).toMatchObject({
      unit: { state: 'OH', name: 'Lucas County', kind: 'county' },
      officeTitle: 'County Auditor',
      party: 'Democratic',
      termStart: '2023-03-13',
      termEnd: '2027-03-07',
      selection: 'elected',
    });
    expect(byHolder.get('Morgan Reed')).toMatchObject({
      unit: { state: 'OH', name: 'Springfield Township', kind: 'township', county: 'Lucas County' },
      officeTitle: 'Township Trustee',
      bodyName: 'Board of Township Trustees',
      bodySize: 3,
      selection: 'elected',
    });
    expect(byHolder.get('Jamie Brooks')).toMatchObject({
      selection: 'appointed',
      termStart: null,
    });
    // Village clerk must never be assumed elected
    expect(byHolder.get('Taylor Quinn')).toMatchObject({
      unit: { state: 'OH', name: 'Waterville', kind: 'village', county: 'Lucas County' },
      selection: null,
    });
    expect(byHolder.get('Alex Mercer')).toMatchObject({
      unit: { state: 'OH', name: 'Berkey', kind: 'village', county: 'Lucas County' },
      officeTitle: 'Member, Board of Trustees of Public Affairs',
      bodyName: 'Board of Trustees of Public Affairs',
    });
    expect(byHolder.get('Robin Hayes')).toMatchObject({
      unit: {
        state: 'OH',
        name: 'Anthony Wayne Local School District',
        kind: 'school_district',
        county: 'Lucas County',
      },
      officeTitle: 'Member, Board of Education',
    });

    // Strict PII guarantee: no address, phone, or email in any parsed row or quote
    const serialized = JSON.stringify(parsed.rows);
    expect(serialized).not.toMatch(/Evergreen|419|555-0199|example\.com/iu);
    expect(parsed.rows.every((r) => !rowCarriesContact(r.row))).toBe(true);
  });

  it('enforces board-size safety, term expiration, and officer-elect cutoffs', () => {
    const cards = [
      // Over-seats: 2 holders for a 1-seat office -> withheld
      officeCard({
        code: '010OV',
        title: 'ADAMS TOWNSHIP FISCAL OFFICER',
        seats: 1,
        holders: [
          holderDiv(
            'Alice First (R)',
            'Commences: 4/1/2024 Expires: 3/31/2028 Next Election: 11/2/2027',
          ),
          holderDiv(
            'Bob Second (D)',
            'Commences: 4/1/2024 Expires: 3/31/2028 Next Election: 11/2/2027',
          ),
        ],
      }),
      // Expired (>1 year) and future-commencing holders -> skipped; recently ended stays for stage 9
      officeCard({
        code: '011DT',
        title: 'COUNTY COMMISSIONER',
        seats: 3,
        holders: [
          holderDiv(
            'Old Outgoing (R)',
            'Commences: 1/1/2022 Expires: 12/20/2025 Next Election: 11/4/2025',
          ),
          holderDiv(
            'Recent Outgoing (R)',
            'Commences: 1/1/2023 Expires: 12/20/2026 Next Election: 11/3/2026',
          ),
          holderDiv(
            'Future Incoming (D)',
            'Commences: 1/1/2027 Expires: 12/31/2030 Next Election: 11/5/2030',
          ),
          holderDiv(
            'Current Sitting (R)',
            'Commences: 1/2/2025 Expires: 1/1/2029 Next Election: 11/7/2028',
          ),
        ],
      }),
    ].join('\n');

    const parsed = parseOhioBoeLookupHtml(wrapPage('Adams', cards), {
      county: 'Adams',
      sourceUrl: ohioBoeCountyUrl('adams'),
      readOn: DAY,
    });
    expect(parsed.counts.overSeats).toBe(2);
    expect(parsed.rows.map((r) => r.row.holder?.full)).toEqual([
      'Recent Outgoing',
      'Current Sitting',
    ]);
  });

  it('carries heading, seats and term down to the blank cards of one office only', () => {
    const terms = 'Commences: 1/1/2026 Expires: 12/31/2029 Next Election: 11/6/2029';
    const line = "<hr class='officeBreak'/>";
    const blank = (person: string, code = '') =>
      `<div class="officeWrap">${code === '' ? '' : `<input type="hidden" id="x_hid_office" value="${code}" />`}
      ${holderDiv(person, terms)}</div>`;
    const read = (cards: string) =>
      parseOhioBoeLookupHtml(wrapPage('Lake', cards), {
        county: 'Lake',
        sourceUrl: ohioBoeCountyUrl('lake'),
        readOn: DAY,
      });
    const first = officeCard({
      code: ' 1SVL',
      title: 'Member of Council (Sampleton Village)',
      seats: 6,
      holders: [holderDiv('Avery Example (N)', terms)],
    }).replace('rep_hid_office_ 1SVL', 'rep_hid_office');
    const parsed = read(
      line + first + blank('Blake Fixture (N)') + blank('Casey Sample *Appointed*') + line,
    );
    expect(parsed.rows.map((r) => r.row.holder?.full)).toEqual([
      'Avery Example',
      'Blake Fixture',
      'Casey Sample',
    ]);
    for (const { row } of parsed.rows) {
      expect(row).toMatchObject({
        unit: { name: 'Sampleton', kind: 'village' },
        officeTitle: 'Village Council Member',
        termYears: 4,
        bodySize: 6,
      });
    }

    // Behind a break line, or with another office code, a card without a heading is of an office
    // that is not known.
    for (const other of [line + blank('Blake Fixture (N)'), blank('Blake Fixture (N)', ' 9ZVL')]) {
      const changed = read(line + first + other + blank('Casey Sample'));
      expect(changed.rows.map((r) => r.row.holder?.full)).toEqual(['Avery Example']);
      expect(changed.counts.noPlace + changed.counts.invalid).toBe(2);
    }
    // So is one before the first heading, and any on a page that draws no break between headings.
    expect(read(blank('Casey Sample') + line + first).rows).toHaveLength(1);
    const next = officeCard({
      code: ' 2SVL',
      title: 'Mayor (Sampleton Village)',
      holders: [holderDiv('Dana Example (N)', terms)],
    });
    const undrawn = read(line + first + blank('Blake Fixture') + next + blank('Casey Sample'));
    expect(undrawn.rows.map((r) => r.row.holder?.full)).toEqual(['Avery Example', 'Dana Example']);
    // Three people on the two seats of one office, spread over its cards.
    const over = read(
      line + first.replace('Seats:6', 'Seats:2') + blank('Blake Fixture') + blank('Casey Sample'),
    );
    expect(over.rows).toHaveLength(0);
    expect(over.counts.overSeats).toBe(3);
  });

  it('reads no date from a mistyped year', () => {
    const read = (dates: string) =>
      parseOhioBoeLookupHtml(
        wrapPage(
          'Lake',
          officeCard({
            title: 'Mayor (Sampleton Village)',
            holders: [holderDiv('Avery Example (N)', dates)],
          }),
        ),
        { county: 'Lake', sourceUrl: ohioBoeCountyUrl('lake'), readOn: DAY },
      ).rows.map((r) => [r.row.termStart, r.row.termEnd]);
    expect(read('Commences: 1/2/0026 Expires: 12/31/2029 Next Election: 11/6/2029')).toEqual([
      [null, '2029-12-31'],
    ]);
    expect(read('Commences: 1/2/2026 Expires: 12/31/3029 Next Election: 11/6/2029')).toEqual([]);
  });

  it('gives a body size only for a heading that covers the whole board', () => {
    const terms = 'Commences: 1/1/2026 Expires: 12/31/2029 Next Election: 11/6/2029';
    const sizes = (...cards: readonly (readonly [string, number])[]) =>
      parseOhioBoeLookupHtml(
        wrapPage(
          'Lake',
          cards
            .map(([title, seats], i) =>
              officeCard({
                code: `C${String(i)}`,
                title,
                seats,
                holders: [holderDiv(i === 0 ? 'Avery Example' : 'Blake Fixture', terms)],
              }),
            )
            .join(''),
        ),
        { county: 'Lake', sourceUrl: ohioBoeCountyUrl('lake'), readOn: DAY },
      ).rows.map((r) => r.row.bodySize);
    expect(sizes(['SAMPLE LSD BOARD OF EDUCATION', 5])).toEqual([5]);
    expect(sizes(['SAMPLE LSD BOARD OF EDUCATION', 2])).toEqual([null]);
    expect(sizes(['Member of Council Ward 1 (Sampleton)', 1])).toEqual([null]);
    expect(sizes(['Member of Council (Sampleton City)', 7])).toEqual([null]);
    expect(sizes(['Mayor (Sampleton)', 1])).toEqual([null]);
    expect(
      sizes(['SAMPLE TOWNSHIP TRUSTEE', 3], ['SAMPLE TOWNSHIP TRUSTEE (UNEXPIRED TERM)', 1]),
    ).toEqual([null, null]);
  });

  it('supports officeBreak fallback layout, maintenance detection, and cross-county deduplication', () => {
    expect(isOhioBoeMaintenancePage('<html><body>Site is under maintenance</body></html>')).toBe(
      true,
    );
    expect(classifyOhioOfficeHeading('STATE REPRESENTATIVE', 'Lucas')).toBe('non_local');

    const breakHtml = `<!doctype html><html><head><title>Elected Officials - Seneca</title></head><body>
      <form action="./cnm.aspx" method="post">
        <p>The Elected Official Information was last updated: 12/23/2026 09:00:00 AM</p>
        ${controls(true)}
        <hr class='officeBreak'/>
        <div class="officeHeader"><h2><span id="x_lit_office">BELLEVUE CSD BOARD OF EDUCATION</span> (4 Year Term) Total Seats:5</h2></div>
        ${holderDiv('Sam Crossing (N)', 'Commences: 1/1/2026 Expires: 12/31/2029 Next Election: 11/6/2029')}
      </form></body></html>`;

    const seneca = parseOhioBoeLookupHtml(breakHtml, {
      county: 'Seneca',
      sourceUrl: ohioBoeCountyUrl('seneca'),
      readOn: DAY,
    });
    const huron = parseOhioBoeLookupHtml(
      breakHtml.replace('1/1/2026', '1/1/2024').replace('Seneca', 'Huron'),
      {
        county: 'Huron',
        sourceUrl: ohioBoeCountyUrl('huron'),
        readOn: DAY,
      },
    );
    const merged = mergeOhioBoeCountyRows([...huron.rows, ...seneca.rows]);
    expect(merged).toHaveLength(1);
    expect(merged[0]?.termStart).toBe('2026-01-01');
  });

  it('streams requests strictly in memory with zero bucket writes and handles partial refusals', async () => {
    const lucasCard = officeCard({
      code: '001CO',
      title: 'COUNTY SHERIFF',
      seats: 1,
      holders: [
        holderDiv(
          'Elena Torres (D)',
          'Commences: 1/6/2025 Expires: 1/5/2029 Next Election: 11/7/2028',
        ),
      ],
    });
    const { ctx, requests, putSpy } = mockContext((req) => {
      if (req.url.includes('/allen/')) return { kind: 'refused' };
      return { status: 200, html: wrapPage('Lucas', lucasCard) };
    });

    const result = await readOhioBoeLookup(ctx, {
      counties: [
        { fips: '39003', county: 'Allen', slug: 'allen' },
        { fips: '39095', county: 'Lucas', slug: 'lucas' },
      ],
    });

    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.directory).toBe(OH_BOE_LOOKUP.key);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]?.holder?.full).toBe('Elena Torres');
    expect(result.refused).toEqual([ohioBoeCountyUrl('allen')]);
    expect(requests.every((r) => r.transientStream === true)).toBe(true);
    expect(putSpy).not.toHaveBeenCalled();
  });
});
