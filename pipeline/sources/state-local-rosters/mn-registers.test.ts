import { describe, expect, it } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import { bodyOfficeOf } from '../../stages/local/bodies.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import { mnTownships, parseTownshipPages } from './mn-townships.ts';
import type { PdfItem } from './va.ts';

const norman = mnTownships[3],
  polk = mnTownships[4];
const day = '2026-12-20';
function line(y: number, columns: Record<number, string>): PdfItem[] {
  return Object.entries(columns).map(([x, str]) => ({ x: Number(x), str, y, width: 10 }));
}

function normanBook() {
  const pages = Array.from({ length: 6 }, (_, page) => [
    ...line(699, { 53: 'Chairman', 166: 'Supervisors', 298: 'Clerk', 437: 'Treasurer' }),
    ...Array.from({ length: 4 }, (_, i) => {
      const y = 687 - i * 150;
      const town = 'Town ' + String.fromCharCode(65 + page * 4 + i);
      return [
        ...line(y, { 53: town }),
        ...line(y - 11, {
          52: 'Jordan Example',
          166: 'Morgan Fixture',
          298: 'Casey Sample',
          437: 'Robin Demo',
        }),
        ...line(y - 22, {
          52: 'End of Term: 03/2029',
          166: 'End of Term: 03/2027',
          298: 'End of Term: 03/2028',
          437: 'End of Term: 03/2027',
        }),
        ...line(y - 33, { 52: 'Private', 166: 'Private', 298: 'Private', 437: 'Private' }),
        ...line(y - 77, { 166: 'Taylor Test' }),
        ...line(y - 88, { 166: 'End of Term: 03/2028' }),
      ];
    }).flat(),
  ]);
  pages[0]?.push(
    ...line(726, { 219: 'Norman County Township Officers' }),
    ...line(711, { 291: '2026' }),
  );
  for (let i = 0; i < 2; i++)
    pages.push([
      ...line(716, { 53: 'Mayor', 298: 'Clerk', 437: 'Treasurer' }),
      ...line(690, { 53: 'Private City' }),
    ]);
  return pages;
}

function polkBook() {
  return Array.from({ length: 8 }, (_, page) => [
    ...(page === 0 ? line(551, { 340: 'POLK COUNTY TOWNSHIPS 2026' }) : []),
    ...line(517, {
      52: 'TOWNSHIP',
      100: 'CLERK',
      240: 'TREASURER',
      403: 'CHAIRPERSON/SUPERVISORS',
    }),
    ...line(500, {
      52: 'Town ' + String.fromCharCode(65 + page),
      100: 'Casey Sample',
      206: '2028',
      240: 'Robin Demo',
      368: '2027',
      403: 'Jordan Example - Chairperson',
      538: '2029',
      573: 'Private',
    }),
    ...line(491, { 100: 'Private', 240: 'Private', 403: 'Private' }),
    ...line(483, { 403: 'Morgan Fixture - Supervisor', 538: '2027' }),
    ...line(466, { 403: 'Taylor Test - Supervisor', 538: '2028' }),
  ]);
}

function read(book: PdfItem[][], source: typeof norman | typeof polk) {
  const r = parseTownshipPages(book, source, day);
  if (r.kind !== 'ok') throw Error(r.kind);
  return r.rows.map(directoryHolderOf).filter((x) => x !== null);
}

describe('county registers with township and city sections or two election calendars', () => {
  it('recognizes a complete March board and the separate officers, without other columns', () => {
    const n = read(normanBook(), norman),
      p = read(polkBook(), polk);
    expect(n).toHaveLength(120);
    expect(p).toHaveLength(40);
    expect(n.find((r) => r.office_title === 'Treasurer')).toMatchObject({
      term_start: null,
      term_end: '2027',
      quote: 'Town A … Treasurer … Robin Demo … End of Term: 03/2027',
    });
    expect(p.every((r) => !r.term_start && !r.term_end)).toBe(true);
    expect(JSON.stringify([...n, ...p])).not.toContain('Private');
  });
  it('rejects missing sections, a different report and a new cycle', () => {
    for (const [s, book] of [
      [norman, normanBook()],
      [polk, polkBook()],
    ] as const) {
      expect(parseTownshipPages(book.slice(0, -1), s, day).kind).toBe('format');
      expect(
        parseTownshipPages(
          book.map((p) => p.filter((i) => !i.str.includes('2026'))),
          s,
          day,
        ).kind,
      ).toBe('format');
      const jan2 = parseTownshipPages(book, s, '2027-01-02');
      expect(jan2.kind === 'ok' && jan2.rows.length).toBe(s === norman ? 120 : 40);
      // On March 9, 2027, the 2028/2029 supervisors and 2028 clerk stay while 2027 seats expire.
      const mar9 = parseTownshipPages(book, s, '2027-03-09');
      expect(
        mar9.kind === 'ok' && mar9.rows.every((r) => r.termEnd !== '2027') && mar9.rows.length,
      ).toBe(s === norman ? 72 : 24);
      // On March 14, 2028, only the 2029 chair remains active.
      const mar14 = parseTownshipPages(book, s, '2028-03-14');
      expect(mar14.kind === 'ok' && mar14.rows.length).toBe(s === norman ? 24 : 8);
      expect(parseTownshipPages(book, s, '2029-01-01').kind).toBe('format');
      expect(parseTownshipPages(book, s, '2026-12-19').kind).toBe('format');
    }
  });
  it('does not combine November officers, appointments, over-capacity boards or displaced cells while keeping clear rows', () => {
    const shifted = normanBook();
    const moved = shifted[0]?.find((i) => i.str === 'Taylor Test');
    if (moved) shifted[0] = shifted[0]?.filter((i) => i !== moved) ?? [];
    // Missing one supervisor drops only that row, keeping the other 4 clear Town A officers.
    expect(read(shifted, norman)).toHaveLength(119);
    // November-schedule (01/2028) or Appointed on one supervisor drops only that supervisor, while
    // two supervisors sharing the same valid March end year (03/2029) are both kept.
    for (const str of ['End of Term: 01/2028', 'Appointed', 'End of Term: 03/2029']) {
      const book = normanBook();
      book[0] = book[0]?.map((i) => (i.y === 599 ? { ...i, str } : i)) ?? [];
      expect(read(book, norman)).toHaveLength(str === 'End of Term: 03/2029' ? 120 : 119);
    }
    // November-election town marker in Polk still drops the whole November town.
    for (const change of [line(483, { 52: 'November' }), line(474, { 52: 'Election' })]) {
      const book = polkBook();
      book[0]?.push(...change);
      expect(read(book, polk)).toHaveLength(35);
    }
    // Over-capacity 4th supervisor in Polk drops Town A's board while keeping Clerk and Treasurer.
    {
      const book = polkBook();
      book[0]?.push(...line(476, { 403: 'Other Person - Supervisor', 538: '2029' }));
      expect(read(book, polk)).toHaveLength(37);
    }
    // Single bad officer line drops only that officer (40 - 1 = 39), keeping the rest of the town.
    for (const change of [line(500, { 100: 'Interim Clerk' }), line(500, { 368: 'Appointed' })]) {
      const book = polkBook();
      book[0]?.push(...change);
      expect(read(book, polk)).toHaveLength(39);
    }
  });
  it('matches the roster only to the same-county board within seat capacity', () => {
    for (const [s, book] of [
      [norman, normanBook()],
      [polk, polkBook()],
    ] as const) {
      const u = jurisdiction('census:990001', {
        state: 'MN',
        kind: 'township',
        name: 'Town A township',
        census_active: true,
      });
      const o = office('mn-register-board', {
        jurisdiction_key: u.source_key,
        office_type_id: 'township-board',
        district_key: 'tiger:cousub:' + s.fips + '00001',
        seats: 3,
        title: u.name + ' Board of Supervisors',
      });
      const ref = officeRef(o.slug, {
        county_geoid: s.fips,
        jurisdiction_key: u.source_key,
        jurisdiction_kind: 'township',
        office_type_id: o.office_type_id,
        district_key: o.district_key,
        seats: 3,
      });
      const rows = read(book, s).filter(
        (r) => r.unit_name === 'Town A' && !['Clerk', 'Treasurer'].includes(r.office_title ?? ''),
      );
      const f = {
        rows,
        today: day,
        checkedAt: day + 'T15:00:00Z',
        records: new Map([[o.slug, o]]),
        units: [u],
        refs: [ref],
        offices: [bodyOfficeOf(o)],
      };
      expect(placeDirectoryRows(f).holdings).toHaveLength(3);
      // Partial clear board (2 of 3) stays seated on the 3-seat board.
      expect(placeDirectoryRows({ ...f, rows: rows.slice(1) }).holdings).toHaveLength(2);
      for (const patch of [
        { refs: [{ ...ref, county_geoid: '27001' }] },
        { rows: rows.map((r) => ({ ...r, source_url: 'https://wrong.example/' })) },
      ])
        expect(placeDirectoryRows({ ...f, ...patch }).holdings).toHaveLength(0);
      // Two supervisors sharing the same valid end year are permitted on a complete board.
      expect(
        placeDirectoryRows({
          ...f,
          rows: rows.map((r) => ({
            ...r,
            quote: r.quote.replace(/2029$/, '2027'),
            term_end: r.term_end === '2029' ? '2027' : r.term_end,
          })),
        }).holdings,
      ).toHaveLength(3);
    }
  });
});
