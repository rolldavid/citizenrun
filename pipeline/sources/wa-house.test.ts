import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { Fetcher, FetchRequest } from '../lib/fetch/types.ts';
import { fixtureContext, fakeFetcher } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import type { OpenStatesPerson } from './openstates.ts';
import { matchWaHouse, parseWaHouse, readWaHouse, WA_HOUSE_URL } from './wa-house.ts';
import type { WaHouseSeat } from './wa-house.ts';

const day = '2026-12-19';
const row = (district: number, position: string, name: string) => `<tr>
<td class="name-column"><a>${name}</a></td>
<td class="district-column"><a>${String(district)}</a></td>
<td class="position-column">${position}</td>
<td>ignored office</td><td>ignored phone</td><td>ignored email</td>
<td class="chamber-column">${position ? 'H' : 'S'}</td></tr>`;
const page = `<h1>Legislators</h1>
<a class="excel-export" onclick="LegislatorListViewControls.exportToCsv(event, 'Members-${day}', 'MemberList')"></a>
<table class="data"><thead><tr>
${['Name', 'District', 'Position', 'Room', 'Phone', 'Email member', 'Chamber'].map((x) => '<th>' + x + '</th>').join('')}
</tr></thead><tbody>
${Array.from({ length: 49 }, (_, i) => {
  const suffix = String.fromCharCode(65 + Math.floor(i / 26), 65 + (i % 26));
  return (
    row(i + 1, '', 'Upper, Sam (D)') +
    row(i + 1, '2', 'Example ' + suffix + ', Alex (D)') +
    row(i + 1, '1', 'Sample ' + suffix + ', Jamie (R)')
  );
}).join('')}</tbody></table>`;
const first: WaHouseSeat = {
  district: '1',
  position: 2,
  party: 'Democratic',
  name: 'Alex Example AA',
  quote: 'Example AA, Alex (D) … 1 … 2 … H',
};
const person: OpenStatesPerson = {
  id: 'fixture-a',
  name: 'Alex Example AA',
  currentChamber: 'lower',
  currentDistrict: '1',
  currentParty: 'Democratic',
  familyName: null,
  givenName: null,
  links: [],
  sources: [],
};

describe('Washington House positions', () => {
  it('reads the printed House slots in any order and drops contact fields and Senate rows', () => {
    const rows = parseWaHouse(page, day);
    expect(rows).toHaveLength(98);
    expect(rows?.[0]).toEqual(first);
    expect(rows?.[1]).toMatchObject({ party: 'Republican', position: 1 });
    expect(JSON.stringify(rows)).not.toMatch(/ignored|Upper|email|phone/u);
    expect(parseWaHouse(page, '2026-12-20')).toEqual(rows);
  });
  it('keeps House pairs when Senate seats or neighboring House members are absent', () => {
    const noSenator = page.replace(row(1, '', 'Upper, Sam (D)'), '');
    expect(parseWaHouse(noSenator, day)).toHaveLength(98);
    for (const missing of [
      page.replace(row(1, '2', 'Example AA, Alex (D)'), ''),
      page.replace('>2</td>', '>1</td>'),
      page.replace('Example AA, Alex', 'Vacant, Pending'),
      page.replace('Example AA, Alex', 'Example AA, Alex @test'),
      page.replace('Alex (D)', 'Alex (I)'),
      page.replace('Example AA, Alex (D)', 'Vacant'),
    ]) {
      const rows = parseWaHouse(missing, day);
      expect(rows).toHaveLength(96);
      expect(rows?.some((r) => r.district === '1')).toBe(false);
    }
    const duplicate = noSenator
      .replace('Example AA, Alex', 'Example AB, Alex')
      .replace(row(1, '1', 'Sample AA, Jamie (R)'), '');
    const safe = parseWaHouse(duplicate, day);
    expect(safe).toHaveLength(94);
    expect(safe?.some((r) => r.district === '1' || r.district === '2')).toBe(false);
  });
  it('withholds stale, mixed, damaged, filtered or truncated lists', () => {
    for (const invalid of [
      page.replace(day, '2026-12-17'),
      page.replace(day, '2026-12-20'),
      page.replace('Members-', 'Elects-'),
      page.replace('Legislators', 'Members-elect'),
      page.replace('Position', 'Seat'),
      page.slice(0, page.indexOf('</tbody>')),
      page.replace('</td></tr>', '</td>'),
      page
        .replace(row(1, '', 'Upper, Sam (D)'), '')
        .replace(row(1, '2', 'Example AA, Alex (D)'), '')
        .replace(row(1, '1', 'Sample AA, Jamie (R)'), ''),
      page.replace('</tbody>', row(1, '1', 'Extra, Jamie (R)') + '</tbody>'),
      page.replace('>H</td>', '>S</td>'),
      page.replace('>1</a>', '>50</a>'),
      page.replace('>2</td>', '>3</td>'),
    ])
      expect(parseWaHouse(invalid, day)).toBeNull();
  });
  it('matches only a unique full identity in this chamber, district and party', () => {
    expect(
      matchWaHouse([first], [{ ...person, name: '  ALEX  Example AA ' }]).get(person.id),
    ).toEqual(first);
    for (const mismatch of [
      { currentChamber: 'upper' as const },
      { currentDistrict: '2' },
      { currentParty: null },
      { currentParty: 'Republican' },
      { name: 'Alex Example' },
      { name: 'A. Example AA' },
    ])
      expect(matchWaHouse([first], [{ ...person, ...mismatch }]).size).toBe(0);
    for (const duplicate of [{ id: 'fixture-b' }, { name: 'Another Example' }])
      expect(matchWaHouse([first], [person, { ...person, ...duplicate }]).size).toBe(0);
    for (const conflict of [{ name: 'Someone Else' }, { district: '2' }])
      expect(matchWaHouse([first, { ...first, ...conflict }], [person]).size).toBe(0);
  });
  it('requires a unique current Washington role and exact full alias on the same ID', () => {
    const role = { district: '1', type: 'lower', startDate: '2025-01-01', endDate: null };
    const archive = { id: person.id, state: 'WA', roles: [role], otherNames: ['Alex Example AA'] };
    const candidate = { ...person, name: 'Different Full Name' };
    const choices = [candidate];
    const options = { roles: new Map([[person.id, archive]]), today: day };
    expect(matchWaHouse([first], choices, options).get(person.id)).toEqual(first);
    expect(matchWaHouse([first], choices).size).toBe(0);
    for (const invalid of [
      { state: 'OR' },
      { id: 'other' },
      { roles: [role, role] },
      { roles: [{ ...role, type: 'upper' }] },
      { roles: [{ ...role, district: '3' }] },
      { roles: [{ ...role, startDate: '2027-01-01' }] },
      { roles: [{ ...role, endDate: '2026-12-01' }] },
      { otherNames: ['Alex Example'] },
    ])
      expect(
        matchWaHouse([first], choices, {
          today: day,
          roles: new Map([[person.id, { ...archive, ...invalid }]]),
        }).size,
      ).toBe(0);
    expect(
      matchWaHouse([first], choices, {
        today: day,
        roles: new Map([...options.roles, ['other', { ...archive, id: 'other' }]]),
      }).size,
    ).toBe(0);
    expect(matchWaHouse([first], choices.concat({ ...person, id: 'other' }), options).size).toBe(0);
    expect(
      matchWaHouse([first, { ...first, position: 1, name: candidate.name }], choices, options).size,
    ).toBe(0);
    expect(
      matchWaHouse([{ ...first, name: 'A Example' }], choices, {
        today: day,
        roles: new Map([[person.id, { ...archive, otherNames: ['A Example'] }]]),
      }).size,
    ).toBe(0);
  });
  it('streams one exact endpoint with no redirect or saved contacts and withholds transport failures', async () => {
    const bucket = createMemoryBucket();
    const requests: FetchRequest[] = [];
    const bytes = Buffer.from(page);
    const fetcher: Fetcher = {
      ...fakeFetcher(bucket, {}),
      async stream(request, consume) {
        requests.push(request);
        const done = await consume(Readable.from([bytes]), {
          status: 200,
          contentType: 'text/html; charset=utf-8',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: bytes.length,
        });
        return {
          kind: 'streamed',
          finalUrl: WA_HOUSE_URL,
          status: 200,
          aborted: done === 'abort',
          bytes: bytes.length,
        };
      },
    };
    const ctx = fixtureContext({ bucket, fetcher, now: new Date(day) });
    expect(await readWaHouse(ctx)).toHaveLength(98);
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ url: WA_HOUSE_URL, state: 'WA', class: 'adapter' });
    expect(requests[0]?.followRedirect?.('https://example.org/')).toBe(false);
    const files = [];
    for await (const item of bucket.list('')) files.push(item.key);
    expect(files).toEqual([]);
    expect(
      await readWaHouse({
        ...ctx,
        fetcher: {
          ...fetcher,
          stream: () => Promise.resolve({ kind: 'disallowed', reason: 'terms_unread' }),
        },
      }),
    ).toBeNull();
    expect(await readWaHouse({ ...ctx, fetcher: fakeFetcher(bucket, {}) })).toBeNull();
  });
});
