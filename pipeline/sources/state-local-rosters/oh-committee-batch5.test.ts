import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { jurisdiction } from '../../bundle/testing/rows.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  batch5FormBody,
  ohioBatch5Source,
  ohioBatch5Sources,
  parseOhioBatch5,
  readOhioBatch5,
} from './oh-committee-batch5.ts';

const today = '2026-12-22';

function formHtml(county: string, catVal = '21', catText = 'CENTRAL COMMITTEE MEMBERS'): string {
  return `<html><head><title>Elected Officials - ${county}, Ohio</title></head><body>
    <form method="post" action="./cnm.aspx">
      <input type="hidden" name="__VIEWSTATE" value="vs-token" />
      <input type="hidden" name="__VIEWSTATEGENERATOR" value="gen-token" />
      <input type="hidden" name="__EVENTVALIDATION" value="ev-token" />
      <input type="radio" name="output" value="rdo_screen" />
      <select name="cmbDistrictCat"><option value="${catVal}">${catText}</option></select>
      <input type="submit" name="btnsubmit" value="Display Officials" />
    </form></body></html>`;
}

function reportHtml(
  county: string,
  cards: readonly {
    readonly title: string;
    readonly tail: string;
    readonly member: string;
    readonly dates: string;
  }[],
  opts?: { readonly catVal?: string; readonly catText?: string; readonly updated?: string },
): string {
  const catVal = opts?.catVal ?? '21';
  const catText = opts?.catText ?? 'CENTRAL COMMITTEE MEMBERS';
  const updated = opts?.updated ?? '12/22/2026 02:15:00 AM';
  const rendered = cards
    .map(
      (c) => `<div class="officeWrap">
        <div class="officeHeader"><h2><span>${c.title}</span> ${c.tail}</h2></div>
        <div class="officeData">
          <div>${c.member}</div>
          <div>100 Sample St, Example OH 43000</div>
          <div>Phone: (555) 010-9999 Email: sample@example.test</div>
          <div>${c.dates}</div>
        </div>
      </div>`,
    )
    .join('');
  return `<html><head><title>Elected Officials - ${county}, Ohio</title></head><body>
    <form method="post" action="./cnm.aspx">
      <select name="cmbDistrictCat"><option selected="selected" value="${catVal}">${catText}</option></select>
      <p>The Elected Official Information was last updated: ${updated}</p>
      ${rendered}
    </form></body></html>`;
}

describe('Ohio batch 5 county central committees', () => {
  it('covers 7 non-overlapping counties with unique keys and FIPS', () => {
    expect(ohioBatch5Sources.map((s) => s.fips)).toEqual([
      '39013',
      '39091',
      '39097',
      '39141',
      '39157',
      '39165',
      '39169',
    ]);
    expect(new Set(ohioBatch5Sources.map((s) => s.key)).size).toBe(7);
  });

  it('parses Belmont code-mapped precincts and drops all contact fields', () => {
    const belmont = ohioBatch5Source('oh-belmont-central-committee');
    if (!belmont) throw Error('missing belmont config');
    expect(batch5FormBody(formHtml('Belmont'), belmont)).toContain('cmbDistrictCat=21');
    const html = reportHtml('Belmont', [
      {
        title: 'PRECINCT 001 DEM CENT COMM',
        tail: '(4 Year Term) Total Seats:1',
        member: 'Alex Sample (D)',
        dates: 'Commences: 3/21/2024 Expires: 3/22/2028 Next Election: 3/21/2028',
      },
      {
        title: 'PRECINCT 002 DEM CENT COMM',
        tail: '(4 Year Term) Total Seats:1 Vacancies:1',
        member: '1 Vacant Seat',
        dates: '',
      },
      {
        title: 'PRECINCT 001 REP CENT COMM',
        tail: '(4 Year Term) Total Seats:1',
        member: 'Jordan Example (R) *Appointed*',
        dates: 'Commences: 3/21/2024 Expires: 3/22/2028 Next Election: 3/21/2028',
      },
    ]);
    const read = parseOhioBatch5(html, today, belmont);
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.rows).toHaveLength(2);
    expect(read.counts.droppedContact).toBe(0);
    expect(JSON.stringify(read.rows)).not.toMatch(/Sample St|555|example\.test/);
    expect(read.rows[0]).toMatchObject({
      seat: 'BELLAIRE VILLAGE 1',
      officeTitle: 'County Central Committee Member, Precinct BELLAIRE VILLAGE 1',
      party: 'democratic',
      termStart: '2024-03-21',
      termEnd: '2028-03-22',
      selection: null,
    });
    expect(read.rows[1]).toMatchObject({
      seat: 'BELLAIRE VILLAGE 1',
      party: 'republican',
      termStart: null,
      termEnd: '2028-03-22',
      selection: 'appointed',
    });
  });

  it('parses Ross paired cards without Next Election and normalizes Chillicothe aliases', () => {
    const ross = ohioBatch5Source('oh-ross-central-committee');
    if (!ross) throw Error('missing ross config');
    const html = reportHtml('Ross', [
      {
        title: 'COUNTY CENTRAL COMMITTEE 1-A',
        tail: '(4 Year Term) Total Seats:1',
        member: 'Casey Demo (D)',
        dates: 'Commences: 6/1/2026 Expires: 5/31/2030',
      },
      {
        title: 'COUNTY CENTRAL COMMITTEE 1A',
        tail: '(4 Year Term) Total Seats:1',
        member: 'Robin Sample (R)',
        dates: 'Commences: 6/1/2026 Expires: 5/31/2030',
      },
      {
        title: 'COUNTY CENTRAL COMMITTEE 1-B',
        tail: '(4 Year Term) Total Seats:1',
        member: 'Expired Holder (D)',
        dates: 'Commences: 6/1/2022 Expires: 5/31/2026',
      },
    ]);
    const read = parseOhioBatch5(html, today, ross);
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.rows).toHaveLength(2);
    expect(read.rows.map((r) => [r.party, r.seat])).toEqual([
      ['democratic', 'CHILLICOTHE 1-A'],
      ['republican', 'CHILLICOTHE 1-A'],
    ]);
  });

  it('parses Madison cards without Total Seats and Wayne category 19 Democratic report', () => {
    const madison = ohioBatch5Source('oh-madison-central-committee');
    const wayne = ohioBatch5Source('oh-wayne-central-committee');
    if (!madison || !wayne) throw Error('missing configs');

    const madHtml = reportHtml('Madison', [
      {
        title: 'DEMOCRAT MONROE/PIKE PRECINCT COMMITTEEPERSON',
        tail: '(4 Year Term)',
        member: 'Taylor Fixture (D)',
        dates: 'Commences: 5/18/2026 Expires: 5/17/2030 Next Election: 5/7/2030',
      },
    ]);
    const madRead = parseOhioBatch5(madHtml, today, madison);
    expect(madRead.kind).toBe('ok');
    if (madRead.kind !== 'ok') return;
    expect(madRead.rows[0]?.seat).toBe('MONROE / PIKE');

    expect(batch5FormBody(formHtml('Wayne', '19', 'DEMOCRAT CENTRAL COMMITTEE'), wayne)).toContain(
      'cmbDistrictCat=19',
    );
    const wayneHtml = reportHtml(
      'Wayne',
      [
        {
          title: 'DEMOCRATIC CENTRAL COMMITTEE MEMBER - CHIPPEWA TWP 4 DTOWN',
          tail: '(4 Year Term) Total Seats:1',
          member: 'Morgan Test (D)',
          dates: 'Commences: 5/23/2026 Expires: 5/22/2030 Next Election: 5/7/2030',
        },
        {
          title: 'DEMOCRATIC CENTRAL COMMITTEE MEMBER - WOOSTER CITY 4-E',
          tail: '(4 Year Term) Total Seats:1',
          member: 'Skylar Unmapped (D)',
          dates: 'Commences: 5/23/2026 Expires: 5/22/2030 Next Election: 5/7/2030',
        },
      ],
      { catVal: '19', catText: 'DEMOCRAT CENTRAL COMMITTEE' },
    );
    const wayneRead = parseOhioBatch5(wayneHtml, today, wayne);
    expect(wayneRead.kind).toBe('ok');
    if (wayneRead.kind !== 'ok') return;
    expect(wayneRead.rows).toHaveLength(1);
    expect(wayneRead.rows[0]?.seat).toBe('CHIPPEWA TWP 4 DOY/TOWN');
  });

  it('refuses terms links and fails closed on stale update stamps', () => {
    const logan = ohioBatch5Source('oh-logan-central-committee');
    if (!logan) throw Error('missing logan config');
    const html = reportHtml('Logan', [
      {
        title: 'CENTRAL COMMITTEE - WASHINGTON NORTH - DEMOCRATIC',
        tail: '(4 Year Term) Total Seats:1',
        member: 'Alex Sample (D)',
        dates: 'Commences: 5/27/2026 Expires: 5/29/2030 Next Election: 5/7/2030',
      },
    ]);
    expect(
      parseOhioBatch5(
        html.replace('</body>', '<a href="/terms">Terms of Use</a></body>'),
        today,
        logan,
      ).kind,
    ).toBe('refused');
    expect(parseOhioBatch5(html.replace('12/22/2026', '12/01/2026'), today, logan).kind).toBe(
      'format',
    );
  });

  it('streams GET then POST and places sitting officers onto exact 2020 VTD offices in s09-local', async () => {
    const warren = ohioBatch5Source('oh-warren-central-committee');
    if (!warren) throw Error('missing warren config');
    const getPage = formHtml('Warren');
    const postPage = reportHtml('Warren', [
      {
        title: 'Dem - PCT 0001 - Member of County Central Committee',
        tail: '(4 Year Term) Total Seats:1',
        member: 'Jamie Fixture (D)',
        dates: 'Commences: 5/23/2026 Expires: 5/22/2030 Next Election: 5/7/2030',
      },
    ]);
    let calls = 0;
    const bucket = createMemoryBucket();
    const fetcher: Fetcher = {
      ...fakeFetcher(bucket, {}),
      async stream(req, consume) {
        calls++;
        const payload = Buffer.from(calls === 1 ? getPage : postPage);
        await consume(Readable.from([payload]), {
          status: 200,
          contentType: 'text/html',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: payload.length,
        });
        return {
          kind: 'streamed',
          bytes: payload.length,
          finalUrl: req.url,
          status: 200,
          aborted: false,
        };
      },
    };
    const ctx = fixtureContext({ bucket, fetcher, now: new Date(today + 'T12:00:00Z') });
    const read = await readOhioBatch5(ctx, warren);
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok' || !read.rows[0]) throw Error('expected warren row');
    const saved = directoryHolderOf(read.rows[0]);
    if (!saved) throw Error('expected stored row');

    const unitKey = 'party:OH:39165:democratic';
    const unitName = 'Warren County Democratic Party';
    const officeSlug = 'oh-warren-dem-franklin-city-a';
    const placed = placeDirectoryRows({
      rows: [saved],
      units: [jurisdiction(unitKey, { kind: 'party', state: 'OH', name: unitName })],
      offices: [
        {
          slug: officeSlug,
          jurisdictionKey: unitKey,
          officeTypeId: 'party-precinct-committee',
          seats: 1,
          label: null,
        },
      ],
      records: new Map([
        [
          officeSlug,
          {
            title: unitName + ' County Central Committee Member, Precinct FRANKLIN CITY A',
            partisan: true,
            placeholder: false,
            district_key: 'tiger:vtd:39165083AAF',
          },
        ],
      ]),
      today,
      checkedAt: today + 'T06:00:00Z',
      outcomes: { [warren.key]: 'ok' },
    });
    expect(placed.holdings).toHaveLength(1);
    expect(placed.holdings[0]).toMatchObject({
      officeKey: officeSlug,
      name: 'Jamie Fixture',
      rosterParty: 'democratic',
      seatLabel: 'FRANKLIN CITY A',
      since: '2026-05-23',
      termEnd: '2030-05-22',
    });
  });
});
