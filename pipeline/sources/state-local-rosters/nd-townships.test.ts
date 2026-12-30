import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import { loadSources } from '../../lib/data-files.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { bodyOfficeOf } from '../../stages/local/bodies.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { ndTownships, parseNdTownships, readNdTownships } from './nd-townships.ts';
import type { PdfItem } from './va.ts';

const [stutsman, mchenry] = ndTownships;
const today = '2026-12-20',
  checkedAt = today + 'T03:00:00.000Z';
function line(y: number, columns: Record<number, string>): PdfItem[] {
  return Object.entries(columns).map(([x, str]) => ({ x: Number(x), y, width: 10, str }));
}
const people = ['Taylor Sample', 'River Example', 'Terry Fixture', 'Quinn Test', 'Jordan Fiction'];
const roles = ['Chairman', 'Supervisor', 'Supervisor', 'Clerk', 'Treasurer'];
const terms = ['2024-2027', '2025-2028', '2026-2029', '2026-2028', '2025-2027'];
const city = 'Fixture Township';
function pdf() {
  return [
    ...line(552, { 180: stutsman.heading }),
    ...line(539, { 33: 'TOWNSHIP', 160: 'FULL NAME & POSITION', 478: 'TERM' }),
    ...roles.flatMap((role, i) =>
      line(529 - 9 * i, {
        8: city,
        105: (people[i] ?? '') + ', ' + role,
        315: 'Private',
        471: terms[i] ?? '',
        623: 'omit@example.org',
      }),
    ),
  ];
}
const tr = (...cells: string[]) =>
  '<tr>' + cells.map((c) => '<td>' + c + '</td>').join('') + '</tr>';
function html(combined = false) {
  return (
    '<table>' +
    tr('', mchenry.heading, '') +
    tr('Fixture', '', '', '', '') +
    ['Chairman', '', '', ...(combined ? ['Clerk-Treasurer'] : ['Clerk', 'Treasurer'])]
      .map((title, i) => tr(title, people[i] ?? '', 'Private', 'omit@example.org', 'Office phone'))
      .join('') +
    tr('Assessor', 'Robin Example', '', '', '') +
    '</table>'
  );
}
function rows(data: string | PdfItem[] = pdf()) {
  const result =
    typeof data === 'string'
      ? parseNdTownships(mchenry, data, today)
      : parseNdTownships(stutsman, [data], today);
  return result.kind === 'ok' ? result.rows.map(directoryHolderOf).filter((r) => r !== null) : [];
}
function fixture(data: string | PdfItem[] = pdf()) {
  const s = typeof data === 'string' ? mchenry : stutsman;
  const u = jurisdiction('census:990001', {
    state: 'ND',
    kind: 'township',
    name: 'Fixture township',
    census_active: true,
  });
  const records = ['Board of Supervisors', 'Clerk', 'Treasurer'].map((label, i) =>
    office('nd-sample-' + String(i), {
      title: u.name + ' ' + label,
      jurisdiction_key: u.source_key,
      district_key: 'tiger:cousub:' + s.fips + '00001',
      office_type_id: i ? 'township-officer' : 'township-board',
      seats: i ? 1 : 3,
    }),
  );
  const refs = records.map((r, i) =>
    officeRef(r.slug, {
      county_geoid: s.fips,
      jurisdiction_key: u.source_key,
      jurisdiction_kind: 'township',
      office_type_id: r.office_type_id,
      template_key: ['township-supervisors', 'township-clerk', 'township-treasurer'][i] ?? null,
      district_key: r.district_key,
      seats: r.seats,
    }),
  );
  return {
    today,
    checkedAt,
    units: [u],
    records: new Map(records.map((r) => [r.slug, r])),
    refs,
    offices: records.map(bodyOfficeOf),
    rows: rows(data),
  };
}

describe('North Dakota township directories', () => {
  it('reads name, seat and years across pages, binds the complete staggered board and preserves partial dates', () => {
    const input = fixture();
    const split = parseNdTownships(stutsman, [pdf().slice(0, 14), pdf().slice(14)], today);
    expect(split.kind === 'ok' && split.rows).toHaveLength(5);
    const out = placeDirectoryRows(input);
    expect(out.holdings.map((h) => h.officeKey).sort()).toEqual([
      'nd-sample-0',
      'nd-sample-0',
      'nd-sample-0',
      'nd-sample-1',
      'nd-sample-2',
    ]);
    expect(input.rows[0]).toMatchObject({ term_start: '2024', term_end: '2027' });
    expect(out.holdings.every((h) => h.since === null && h.termEnd === null)).toBe(true);
    expect(JSON.stringify(input.rows)).not.toMatch(/Private|omit@example/);
    expect(out.holdings[0]?.proof).toMatchObject({
      source_url: stutsman.url,
      quote: stutsman.heading + ' … Fixture Township … Taylor Sample, Chairman … 2024-2027',
      checked_at: checkedAt,
    });
  });
  it('keeps the chairman, the two supervisors below the chairman, and the separately titled officers from the annual HTML register', () => {
    const input = fixture(html());
    expect(input.rows.map((r) => r.office_title)).toEqual([
      'Chairman',
      'Supervisor',
      'Supervisor',
      'Clerk',
      'Treasurer',
    ]);
    expect(input.rows.every((r) => !r.term_start && !r.term_end)).toBe(true);
    expect(
      placeDirectoryRows(input)
        .holdings.map((h) => h.officeKey)
        .sort(),
    ).toEqual(['nd-sample-0', 'nd-sample-0', 'nd-sample-0', 'nd-sample-1', 'nd-sample-2']);
    expect(JSON.stringify(input.rows)).not.toMatch(/Private|omit@example|Robin Example/);
    expect(rows(html(true)).map((r) => r.office_title)).toEqual([
      'Chairman',
      'Supervisor',
      'Supervisor',
    ]);
    expect(rows(html().replace('Taylor Sample', 'Vacant Seat'))).toHaveLength(4);
    expect(rows(html().replace('2026-2027', '2025-2026'))).toEqual([]);
    // Unknown/disqualified title on one line drops only that line, keeping valid Clerk & Treasurer.
    expect(rows(html().replace('Chairman', 'Former Chairman')).map((r) => r.office_title)).toEqual([
      'Clerk',
      'Treasurer',
    ]);
  });
  it('parses each township line independently, normalizes typos, ignores non-board titles, allows shared end years and dual offices, and enforces seat caps', () => {
    const change = (from: string, to: string) =>
      rows(pdf().map((r) => (r.str === from ? { ...r, str: to } : r)));
    // Expired or future term on one supervisor line drops ONLY that line (2 supervisors + Clerk + Treasurer = 4).
    expect(change('2024-2027', '2023-2026')).toHaveLength(4);
    expect(change('2024-2027', '2027-2030')).toHaveLength(4);
    // Two supervisors sharing the same end year are allowed (all 5 kept).
    expect(change('2024-2027', '2025-2028')).toHaveLength(5);
    // Unqualified name on one line drops only that line.
    expect(change('Taylor Sample, Chairman', 'Acting Official, Chairman')).toHaveLength(4);
    // Duplicate person in the same board drops only the duplicate line (2 unique supervisors + Clerk + Treasurer = 4).
    expect(change('Taylor Sample, Chairman', 'River Example, Chairman')).toHaveLength(4);
    // Merged Clerk/Treasurer drops only that line (3 supervisors + Treasurer = 4).
    expect(
      change('Quinn Test, Clerk', 'Quinn Test, Clerk/Treasurer').map((r) => r.office_title),
    ).toEqual(['Chairman', 'Supervisor', 'Supervisor', 'Treasurer']);
    // One person holding two distinct offices (Chairman + Clerk) keeps both.
    const dualOffice = change('Quinn Test, Clerk', 'Taylor Sample, Clerk');
    expect(dualOffice).toHaveLength(5);
    expect(dualOffice.filter((r) => r.name === 'Taylor Sample').map((r) => r.office_title)).toEqual(
      ['Chairman', 'Clerk'],
    );
    // Common title typo ("Chariman") normalizes to Chairman without spawning a new office.
    const typo = change('Taylor Sample, Chairman', 'Taylor Sample, Chariman');
    expect(typo).toHaveLength(5);
    expect(typo[0]?.office_title).toBe('Chairman');
    // Non-board titles (Road Overseer, Fire Director) and co-listed duties never drop the township.
    const withNonBoard = rows([
      ...pdf().map((r) =>
        r.str === 'Taylor Sample, Chairman'
          ? { ...r, str: 'Taylor Sample, Chairman / Road Overseer' }
          : r,
      ),
      ...line(390, { 8: city, 105: 'Alex Helper, Road Overseer', 471: '2024-2027' }),
      ...line(380, { 8: city, 105: 'Sam Helper, Fire Director', 471: '2025-2028' }),
    ]);
    expect(withNonBoard).toHaveLength(5);
    expect(withNonBoard.some((r) => r.name?.includes('Helper'))).toBe(false);
    // Final sanity guard: 4 supervisors exceed the 3-seat board cap, dropping only the over-full board
    // while keeping valid Clerk and Treasurer.
    expect(
      rows([
        ...pdf(),
        ...line(390, { 8: city, 105: 'New Example, Supervisor', 471: '2024-2027' }),
      ]).map((r) => r.office_title),
    ).toEqual(['Clerk', 'Treasurer']);
    expect(change('FULL NAME & POSITION', 'POSITION')).toEqual([]);
    expect(parseNdTownships(stutsman, [pdf()], '2027-03-01').kind).toBe('format');
    const stutsmanSuffix = change('Taylor Sample, Chairman', 'Taylor Sample, Jr., Chairman');
    expect(stutsmanSuffix).toHaveLength(5);
    expect(stutsmanSuffix[0]).toMatchObject({ name: 'Taylor Sample, Jr.', suffix: 'jr' });
    // Bad suffix drops only that chair, keeping the other 4 valid officers.
    expect(change('Taylor Sample, Chairman', 'Taylor Sample, Esq., Chairman')).toHaveLength(4);
    const mchenrySuffix = rows(html().replace('Taylor Sample', 'Taylor Sample, III'));
    expect(mchenrySuffix).toHaveLength(5);
    expect(mchenrySuffix[0]).toMatchObject({ name: 'Taylor Sample, III', suffix: 'iii' });
    expect(rows(html().replace('Taylor Sample', 'Sample, Taylor'))).toHaveLength(4);
    const stInput = fixture(
      pdf().map((r) => (r.str === city ? { ...r, str: 'St. Paul Township' } : r)),
    );
    const stBaseUnit = stInput.units[0],
      stBaseRef = stInput.refs[0],
      stBaseRecord = stInput.records.get('nd-sample-0');
    if (!stBaseUnit || !stBaseRef || !stBaseRecord) throw new Error('Missing ND fixture');
    const stUnit = { ...stBaseUnit, name: 'Saint Paul township' };
    const stRecords = new Map(
      [...stInput.records].map(([k, v]) => [
        k,
        { ...v, title: v.title.replace('Fixture township', stUnit.name) },
      ]),
    );
    expect(
      placeDirectoryRows({ ...stInput, units: [stUnit], records: stRecords }).holdings,
    ).toHaveLength(5);
    const collidingRef = {
      ...stBaseRef,
      slug: 'nd-sample-collide',
      jurisdiction_key: 'census:990002',
    };
    const collidingUnit = { ...stUnit, source_key: 'census:990002', name: 'St. Paul township' };
    stRecords.set(collidingRef.slug, {
      ...stBaseRecord,
      slug: collidingRef.slug,
      jurisdiction_key: collidingUnit.source_key,
      title: 'St. Paul township Board of Supervisors',
    });
    expect(
      placeDirectoryRows({
        ...stInput,
        units: [stUnit, collidingUnit],
        refs: [...stInput.refs, collidingRef],
        records: stRecords,
      }).holdings,
    ).toHaveLength(2);
  });
  it('revalidates office identity, source, term evidence and original freshness even on replay', () => {
    const f = fixture(),
      board = f.rows.slice(0, 3);
    for (const override of [
      { units: f.units.map((u) => ({ ...u, census_active: false })) },
      { refs: f.refs.concat(f.refs) },
      { refs: f.refs.map((r) => ({ ...r, county_geoid: mchenry.fips })) },
      { refs: f.refs.map((r) => ({ ...r, template_key: 'township-clerk' })) },
      { refs: f.refs.map((r) => ({ ...r, seats: 5 })) },
      { checkedAt: '2026-12-21T00:00:00.000Z' },
      { outcomes: { [stutsman.key]: 'refused' } },
      ...[
        { quote: 'Different' },
        { name: 'Another Officer' },
        { source_url: mchenry.url },
        { term_end: '2030' },
        { unit_kind: 'city' as const },
        { body_size: 5 },
        { seat: 'District 1' },
      ].map((o) => ({ rows: board.map((r) => ({ ...r, ...o })) })),
    ])
      expect(placeDirectoryRows({ ...f, rows: board, ...override }).holdings).toEqual([]);
    // Tampering with only the first row drops only that row while keeping the 2 untampered rows.
    const tamperedFirst = placeDirectoryRows({
      ...f,
      rows: board.map((r, i) => (i ? r : { ...r, quote: 'Different' })),
    }).holdings;
    expect(tamperedFirst).toHaveLength(2);
    expect(tamperedFirst.some((h) => h.name === 'Taylor Sample')).toBe(false);
    // Partial clear board (2 of 3) stays seated; over-capacity (>3) is rejected.
    expect(placeDirectoryRows({ ...f, rows: board.slice(0, 2) }).holdings).toHaveLength(2);
    expect(placeDirectoryRows({ ...f, rows: board, today: '2026-12-28' }).holdings).toHaveLength(3);
  });
  it('limits retrieval to reviewed pages, declines redirects and stops before turnover', async () => {
    const sources = await loadSources();
    for (const source of ndTownships)
      expect(sources.find((e) => e.id === source.key)).toMatchObject({
        state: 'ND',
        url: source.url,
        cadence: 'weekly',
      });
    const bucket = createMemoryBucket(),
      calls: string[] = [];
    let redirect = false;
    const fetcher: Fetcher = {
      ...fakeFetcher(bucket, {}),
      async stream(req, consume) {
        calls.push(req.url);
        expect(req.followRedirect?.('https://example.org/')).toBe(false);
        expect(req.transientStream).toBe(true);
        const bytes = Buffer.from(html());
        await consume(Readable.from([bytes]), {
          status: 200,
          contentType: 'text/html',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: bytes.length,
        });
        return {
          kind: 'streamed',
          bytes: bytes.length,
          finalUrl: redirect ? 'https://example.org/' : req.url,
          status: 200,
          aborted: false,
        };
      },
    };
    const ctx = fixtureContext({ bucket, fetcher, now: new Date(checkedAt) });
    expect((await readNdTownships(ctx, mchenry)).kind).toBe('ok');
    redirect = true;
    expect((await readNdTownships(ctx, mchenry)).kind).toBe('fetch_error');
    expect((await readNdTownships(ctx, { ...mchenry })).kind).toBe('not_found');
    expect((await readNdTownships({ ...ctx, today: '2027-03-01' }, mchenry)).kind).toBe(
      'not_found',
    );
    expect(calls).toEqual([mchenry.url, mchenry.url]);
  });
});
