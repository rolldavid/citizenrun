import { Readable } from 'node:stream';
import { BJurisdictionSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { Fetcher, FetchRequest } from '../../lib/fetch/types.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { ohioCommitteeCounties } from './oh-committee-counties.ts';
import { ohioBatch4Maps } from './oh-committee-batch4-maps.ts';
import {
  batch4FormBody,
  ohioBatch4Counties,
  ohioBatch4District,
  ohioBatch4Source,
  ohioBatch4Sources,
  parseOhioBatch4,
  readOhioBatch4,
} from './oh-committee-batch4.ts';

const day = '2026-12-22';
const checkedAt = day + 'T12:00:00Z';

const controls = `<input name="__VIEWSTATE" type="hidden" value="a+b=">
  <input name="__VIEWSTATEGENERATOR" type="hidden" value="gen">
  <input name="__EVENTVALIDATION" type="hidden" value="val">
  <input name="unused" type="hidden" value="ignored">
  <input name="output" type="radio" value="rdo_screen">
  <input name="btnsubmit" type="submit" value="Display Officials">
  <select name="cmbDistrictCat"><option value="X2">All officials</option>
  <option value="21" selected>CENTRAL COMMITTEE MEMBERS</option></select>`;

function screenHtml(pageTitle: string, cards: string, stamp = '12/22/26 09:00:00 PM') {
  return `<html><head><title>${pageTitle}</title></head><body><form action="./cnm.aspx" method="post">
    <p>The Elected Official Information was last updated: ${stamp}</p>
    ${controls}${cards}</form></body></html>`;
}

function cardHtml(
  title: string,
  member: string,
  termHeader = '(4 Year Term) Total Seats:1',
  dates = 'Commences: 5/23/2026 Expires: 5/22/2030 Next Election: 5/7/2030',
) {
  return `<div class="officeWrap">
    <div class="officeHeader"><h2><span>${title}</span> ${termHeader}</h2></div>
    <div class="officeData">
      <div>${member}</div>
      <div>100 Example St, Placeholder OH 44000</div>
      <div>555-0100 example@example.test</div>
      <div>${dates}</div>
    </div></div>`;
}

function mustSource(key: string) {
  const s = ohioBatch4Source(key);
  if (!s) throw Error('Missing source ' + key);
  return s;
}

describe('Ohio batch 4 central committee inventory and parser', () => {
  it('defines 13 distinct non-overlapping counties with unique valid 2020 VTD crosswalks', () => {
    expect(ohioBatch4Sources).toHaveLength(13);
    expect(ohioBatch4Counties.size).toBe(13);
    for (const s of ohioBatch4Sources) {
      expect(ohioCommitteeCounties.has(s.fips)).toBe(false);
      const map = ohioBatch4Maps.get(s.fips);
      expect(map).toBeDefined();
      const seats = new Set<string>();
      const districts = new Set<string>();
      for (const [, entry] of map ?? []) {
        expect(entry.district).toMatch(new RegExp('^tiger:vtd:' + s.fips + '[0-9A-Za-z./-]{6}$'));
        expect(seats.has(entry.seat)).toBe(false);
        expect(districts.has(entry.district)).toBe(false);
        seats.add(entry.seat);
        districts.add(entry.district);
      }
    }
  });

  it('replays only the public screen form fields and rejects altered forms', () => {
    const form = screenHtml('Elected Officials - Medina', '').replace(' selected', '');
    expect(Object.fromEntries(new URLSearchParams(batch4FormBody(form) ?? ''))).toEqual({
      __VIEWSTATE: 'a+b=',
      __VIEWSTATEGENERATOR: 'gen',
      __EVENTVALIDATION: 'val',
      output: 'rdo_screen',
      cmbDistrictCat: '21',
      btnsubmit: 'Display Officials',
    });
    for (const bad of [
      form.replace('cnm.aspx', 'other.aspx'),
      form.replace('CENTRAL COMMITTEE MEMBERS', 'ALL OFFICIALS'),
      form.replace('__VIEWSTATE', 'other'),
      form.replace('rdo_screen', 'rdo_csv'),
    ]) {
      expect(batch4FormBody(bad)).toBeNull();
    }
  });

  it('parses all 13 county title formats, drops contacts, and withholds unmapped or invalid cards', () => {
    const cases: readonly [string, string, string, string, string][] = [
      [
        'oh-ashland-central-committee',
        '1B - DEM CENTRAL COMM',
        'Alex Example (D)',
        'ASHLAND CITY 1-B',
        '39005',
      ],
      [
        'oh-champaign-central-committee',
        'ADAMS REP CENTRAL COMMITTEE',
        'Morgan Sample (R)',
        'ADAMS PRECINCT',
        '39021',
      ],
      [
        'oh-darke-central-committee',
        'GREENVILLE 1-A - DEM CENTRAL COMM',
        'Jordan Tester (D)',
        'GREENVILLE CITY 1-A',
        '39037',
      ],
      [
        'oh-defiance-central-committee',
        'REP CENTRAL COMM 1C',
        'Casey Placeholder (R)',
        'DEFIANCE CITY 1-C',
        '39039',
      ],
      [
        'oh-gallia-central-committee',
        'CITY 1 DEM CENTRAL COMM',
        'Alex Example (D)',
        'GALLIPOLIS CITY 1',
        '39053',
      ],
      [
        'oh-geauga-central-committee',
        'AUBURN TOWNSHIP A REPUBLICAN CENTRAL COMMITTEE',
        'Morgan Sample (R)',
        '001 AUBURN TWP A',
        '39055',
      ],
      [
        'oh-harrison-central-committee',
        'CADIZ SW DEMOCRATIC CENTRAL COMMITTEE',
        'Jordan Tester (D)',
        'PRECINCT CADIZ VIL SW',
        '39067',
      ],
      [
        'oh-jackson-central-committee',
        'MEMBER OF COUNTY CENTRAL COMMITTEE, REP J1A',
        'Casey Placeholder (R)',
        'PRECINCT JACKSON 1-A',
        '39079',
      ],
      [
        'oh-medina-central-committee',
        'DEM CENTRAL COMMITTEE BC 1-A',
        'Alex Example (D) *Appointed*',
        'BRUNSWICK CITY 1-A',
        '39103',
      ],
      [
        'oh-montgomery-central-committee',
        'REPUBLICAN CENTRAL COMMITTEE BRK-A',
        'Morgan Sample (R)',
        'BROOKVILLE-A',
        '39113',
      ],
      [
        'oh-preble-central-committee',
        'CENTRAL COMMITTEE - DEMOCRAT--EATON 1, PRECINCT 001',
        'Jordan Tester (D)',
        'PRECINCT EATON 1',
        '39135',
      ],
      [
        'oh-richland-central-committee',
        'MANSFIELD 1-A REP CC',
        'Casey Placeholder (R)',
        'MANSFIELD WARD 1 PREC A',
        '39139',
      ],
      [
        'oh-shelby-central-committee',
        'MEMBER OF COUNTY CENTRAL COMMITTEE - DEM - SIDNEY 1ST WARD A',
        'Alex Example (D)',
        '0001 SIDNEY 1ST WARD A',
        '39149',
      ],
    ];

    for (const [key, title, member, expectedSeat, fips] of cases) {
      const s = mustSource(key);
      const read = parseOhioBatch4(s, screenHtml(s.pageTitle, cardHtml(title, member)), day);
      expect(read.kind).toBe('ok');
      if (read.kind !== 'ok') continue;
      expect(read.rows).toHaveLength(1);
      expect(read.counts.droppedContact).toBe(0);
      const [row] = read.rows;
      expect(row?.seat).toBe(expectedSeat);
      expect(row?.officeTitle).toBe('County Central Committee Member, Precinct ' + expectedSeat);
      expect(row?.asOf).toBe('2026-12-22');
      expect(JSON.stringify(row)).not.toMatch(
        /Example St|555-0100|example\.test|Next Election|VIEWSTATE/u,
      );
      const holder = row ? directoryHolderOf(row) : null;
      expect(holder).not.toBeNull();
      expect(holder ? ohioBatch4District(holder) : null).toMatch(new RegExp('^tiger:vtd:' + fips));
    }
  });

  it('withholds split precincts, duplicates, vacancies, party mismatches, stale dates and expired terms', () => {
    const mont = mustSource('oh-montgomery-central-committee');
    const split = cardHtml('DEMOCRATIC CENTRAL COMMITTEE CV-B', 'Alex Example (D)');
    const valid = cardHtml('DEMOCRATIC CENTRAL COMMITTEE BRK-A', 'Morgan Sample (D) *Appointed*');
    const dup1 = cardHtml('REPUBLICAN CENTRAL COMMITTEE BRK-B', 'Jordan Tester (R)');
    const dup2 = cardHtml('REPUBLICAN CENTRAL COMMITTEE BRK-B', 'Casey Placeholder (R)');
    const vacant = cardHtml(
      'DEMOCRATIC CENTRAL COMMITTEE BRK-C',
      'Alex Example (D)',
      '(4 Year Term) Total Seats:1 Vacancies:1',
    );
    const mismatch = cardHtml('DEMOCRATIC CENTRAL COMMITTEE BRK-D', 'Alex Example (R)');
    const expired = cardHtml(
      'REPUBLICAN CENTRAL COMMITTEE BRK-C',
      'Morgan Sample (R)',
      '(4 Year Term) Total Seats:1',
      'Commences: 5/23/2022 Expires: 5/22/2026 Next Election: 5/5/2026',
    );
    const read = parseOhioBatch4(
      mont,
      screenHtml(mont.pageTitle, split + valid + dup1 + dup2 + vacant + mismatch + expired),
      day,
    );
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.rows).toHaveLength(1);
    expect(read.rows[0]).toMatchObject({
      seat: 'BROOKVILLE-A',
      selection: 'appointed',
      termStart: null,
      termEnd: '2030-05-22',
    });

    expect(
      parseOhioBatch4(mont, screenHtml(mont.pageTitle, valid, '12/10/26 09:00:00 PM'), day),
    ).toEqual({
      kind: 'format',
      directory: mont.key,
      url: mont.url,
    });
  });

  it('places verified rows only on the matching party unit, office title and 2020 VTD district', () => {
    const medina = mustSource('oh-medina-central-committee');
    const mapped = ohioBatch4Maps.get('39103')?.get('BC 1-A');
    if (!mapped) throw Error('Missing BC 1-A');
    const read = parseOhioBatch4(
      medina,
      screenHtml(
        medina.pageTitle,
        cardHtml('DEM CENTRAL COMMITTEE BC 1-A', 'Alex Example (D) *Appointed*'),
      ),
      day,
    );
    if (read.kind !== 'ok' || !read.rows[0]) throw Error('Expected ok read');
    const saved = directoryHolderOf(read.rows[0]);
    if (!saved) throw Error('Expected directory holder');

    const unit = BJurisdictionSchema.parse({
      name: 'Medina County Democratic Party',
      kind: 'party',
      state: 'OH',
      source_key: 'party:OH:39103:democratic',
      census_id: null,
      parent_key: null,
      population: null,
      website: null,
      timezone: null,
      budget_cents: null,
      budget_year: null,
      census_active: true,
      label_lng: null,
      label_lat: null,
      field_meta: {},
    });
    const office = {
      slug: 'medina-bc-1a-dem',
      jurisdictionKey: unit.source_key,
      officeTypeId: 'party-precinct-committee',
      seats: 1,
      label: null,
    };
    const record = {
      title: unit.name + ' County Central Committee Member, Precinct ' + mapped.seat,
      placeholder: false,
      district_key: mapped.district,
    };
    const input = {
      units: [unit],
      offices: [office],
      today: day,
      checkedAt,
      rows: [saved],
      records: new Map([[office.slug, record]]),
    };

    const placed = placeDirectoryRows(input);
    expect(placed.holdings).toHaveLength(1);
    expect(placed.holdings[0]).toMatchObject({
      officeKey: office.slug,
      seatLabel: mapped.seat,
      since: null,
      termEnd: '2030-05-22',
    });

    for (const badRecord of [
      { ...record, district_key: 'tiger:vtd:39103999999' },
      { ...record, title: record.title + ' X' },
      { ...record, placeholder: true },
    ]) {
      expect(
        placeDirectoryRows({ ...input, records: new Map([[office.slug, badRecord]]) }).holdings,
      ).toEqual([]);
    }
    for (const badRow of [
      { ...saved, source_url: medina.url + 'x' },
      { ...saved, read_on: '2026-12-10' },
      { ...saved, term_end: day },
      { ...saved, unit_name: 'Medina County Republican Party' },
    ]) {
      expect(placeDirectoryRows({ ...input, rows: [badRow] }).holdings).toEqual([]);
    }
  });

  it('fetches via GET and POST, honors board-specific page titles, and refuses terms links', async () => {
    const preble = mustSource('oh-preble-central-committee');
    const getHtml = screenHtml('Elected Officials - Preble Office', '').replace(' selected', '');
    const postHtml = screenHtml(
      'Elected Officials - Preble Office',
      cardHtml('CENTRAL COMMITTEE - DEMOCRAT--EATON 1, PRECINCT 001', 'Jordan Tester (D)'),
    );
    const bucket = createMemoryBucket();
    const seen: FetchRequest[] = [];
    const fetcher: Fetcher = {
      ...fakeFetcher(bucket, {}),
      async stream(request, consume) {
        seen.push(request);
        const body = request.method === 'POST' ? postHtml : getHtml;
        const bytes = Buffer.from(body);
        const outcome = await consume(Readable.from([bytes]), {
          status: 200,
          contentType: 'text/html',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: bytes.length,
        });
        return {
          kind: 'streamed',
          status: 200,
          finalUrl: request.url,
          bytes: bytes.length,
          aborted: outcome === 'abort',
        };
      },
    };
    const ctx = fixtureContext({
      bucket,
      fetcher,
      now: new Date(checkedAt),
    });
    const result = await readOhioBatch4(ctx, preble);
    expect(seen).toHaveLength(2);
    expect(seen[0]?.method).toBeUndefined();
    expect(seen[1]?.method).toBe('POST');
    expect(result.kind).toBe('ok');
    if (result.kind === 'ok') {
      expect(result.rows).toHaveLength(1);
      expect(result.rows[0]?.seat).toBe('PRECINCT EATON 1');
    }

    const termsFetcher: Fetcher = {
      ...fetcher,
      async stream(request, consume) {
        const html = getHtml.replace('</body>', '<a href="/terms">Terms of Use</a></body>');
        const bytes = Buffer.from(html);
        const outcome = await consume(Readable.from([bytes]), {
          status: 200,
          contentType: 'text/html',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: bytes.length,
        });
        return {
          kind: 'streamed',
          status: 200,
          finalUrl: request.url,
          bytes: bytes.length,
          aborted: outcome === 'abort',
        };
      },
    };
    const refused = await readOhioBatch4({ ...ctx, fetcher: termsFetcher }, preble);
    expect(refused).toEqual({
      kind: 'refused',
      directory: preble.key,
      url: preble.url,
      status: 200,
    });
  });
});
