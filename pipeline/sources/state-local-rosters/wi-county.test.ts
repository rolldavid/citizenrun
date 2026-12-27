import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { NO_FETCHER } from '../../lib/runner.ts';
import type { PdfItem } from './va.ts';
import {
  WI_COUNTY_OFFICERS,
  parseWiBlueBookBoardSizes,
  parseWiBlueBookExecutives,
  parseWiCountyMembers,
  readWisconsinCountyOfficers,
  wiCountyExecutivePeriod,
  wiCountyTitle,
} from './wi-county.ts';

const today = '2026-12-21';
const sample = () => {
  const counties = Array.from(
    { length: 72 },
    (_, i) =>
      ['Adams', 'Example'][i] ??
      'Sample' + String.fromCharCode(65 + Math.floor(i / 26), 65 + (i % 26)),
  );
  const html =
    '<h1>Member Contacts</h1>' +
    counties
      .map(
        (c) =>
          '<article class="post"><h2><a href="https://www.wiconstitutionalofficers.org/' +
          c.toLowerCase() +
          '-county/">' +
          c +
          ' County</a></h2><div class="post-content"><p>Member ContactsCounty Clerk Casey Sample <a>excluded</a> Treasurer Taylor Example 555-010-0000 <a>excluded</a> Register of Deeds Morgan Sample <a>excluded</a></p></div></article>',
      )
      .join('');
  const treasury =
    '<h1>Meet the Treasurers</h1><a>Current Treasurers</a>' +
    counties
      .map(
        (c) =>
          '<div class="gdlr-core-personnel-list-content-wrap"><h3 class="gdlr-core-personnel-list-title">' +
          c +
          '</h3><div class="gdlr-core-personnel-list-position">Taylor Example</div></div>',
      )
      .join('');
  const pages = Array.from({ length: 21 }, (): PdfItem[] => []);
  for (const [i, county] of counties.slice(0, 2).entries()) {
    const y = 146 - 20 * i;
    for (const [p, x, name] of [
      [16, 180, 'Casey Sample'],
      [18, 275, 'Taylor Example'],
      [20, 195, 'Morgan Sample'],
    ] as const)
      pages[p]?.push(
        { str: county, x: p === 20 ? 46 : 45, y, width: 30 },
        { str: name + ' (I)', x, y, width: 50 },
      );
  }
  return { html, treasury, pages };
};

describe('Three-source Wisconsin county officers', () => {
  it('keeps complete exact role cells and names without party, contact or elected-term assumptions', () => {
    const { html, treasury, pages } = sample();
    const read = parseWiCountyMembers(html, treasury, pages, today);
    if (read.kind !== 'ok') throw Error('bad fixture');
    // 2 County Clerks + 2 Registers of Deeds (Blue Book verified) + 72 Treasurers (member + treasury agreed)
    expect(read.rows).toHaveLength(76);
    expect(read.rows.map((r) => r.officeTitle).slice(0, 3)).toEqual([
      'County Clerk',
      'Treasurer',
      'Register of Deeds',
    ]);
    // Counties without a matching Blue Book entry keep Treasurer with party=null (never carry over a predecessor's party)
    const nonBlueBookTreasurer = read.rows.find(
      (r) => r.unit.name === 'SampleAC County' && r.officeTitle === 'Treasurer',
    );
    expect(nonBlueBookTreasurer).toMatchObject({
      holder: { full: 'Taylor Example' },
      party: null,
    });
    expect(wiCountyTitle('Monroe County', 'Treasurer')).toBeNull();
    expect(read.rows[0]).toMatchObject({
      quote: 'Adams County … County Clerk Casey Sample (I)',
      party: 'I',
      termStart: null,
      termEnd: null,
      selection: null,
      asOf: null,
    });
    expect(JSON.stringify(read)).not.toMatch(/555|excluded/);
    expect(wiCountyTitle('Waupaca County', 'County Clerk')).toBeNull();
    const suffixedPages = pages.map((page) =>
      page.map((item) =>
        item.str === 'Casey Sample (I)' ? { ...item, str: 'Casey Sample Jr. (I)' } : item,
      ),
    );
    const suffixedRead = parseWiCountyMembers(
      html.replace('County Clerk Casey Sample', 'County Clerk Casey Sample, Jr.'),
      treasury,
      suffixedPages,
      today,
    );
    expect(suffixedRead.kind === 'ok' && suffixedRead.rows[0]?.holder).toMatchObject({
      full: 'Casey Sample, Jr.',
      suffix: 'jr',
    });
    const badSuffixRead = parseWiCountyMembers(
      html.replace('County Clerk Casey Sample', 'County Clerk Casey Sample, Esq.'),
      treasury,
      pages,
      today,
    );
    expect(
      badSuffixRead.kind === 'ok' &&
        badSuffixRead.rows.some(
          (r) => r.unit.name === 'Adams County' && r.officeTitle === 'County Clerk',
        ),
    ).toBe(false);
  });

  it('holds truncated, disputed, deputy or ambiguous entries, and rejects a changed or incomplete index', () => {
    const { html, treasury, pages } = sample();
    for (const changed of [
      html.replace('Casey Sample', 'Casey…'),
      html.replace('County Clerk', 'Deputy County Clerk'),
      html.replace('Casey Sample', 'Other Person'),
      html.replace('Casey Sample', 'Casey Sample County Clerk Taylor Example'),
    ]) {
      const read = parseWiCountyMembers(changed, treasury, pages, today);
      expect(
        read.kind === 'ok' &&
          read.rows.some((r) => r.unit.name === 'Adams County' && r.officeTitle === 'County Clerk'),
      ).toBe(false);
    }
    const disagreement = parseWiCountyMembers(
      html,
      treasury.replace('Taylor Example', 'Taylor Different'),
      pages,
      today,
    );
    expect(disagreement.kind === 'ok' && disagreement.rows.length).toBe(75);
    expect(
      disagreement.kind === 'ok' &&
        disagreement.rows.some(
          (r) => r.unit.name === 'Adams County' && r.officeTitle === 'Treasurer',
        ),
    ).toBe(false);
    for (const [main, extra] of [
      [html.replace('Member Contacts', 'Historical Members'), treasury],
      [html.replace('adams-county', 'unknown'), treasury],
      [html, treasury.replace('Adams', 'Example')],
      [html, treasury.replace('Current Treasurers', 'Past Treasurers')],
    ] as const)
      expect(parseWiCountyMembers(main, extra, pages, today).kind).toBe('format');
    expect(parseWiCountyMembers(html, treasury, [], today).kind).toBe('format');
  });

  it('accepts only a current exact non-placeholder single county office with its reviewed type and provenance', () => {
    const { html, treasury, pages } = sample();
    const read = parseWiCountyMembers(html, treasury, pages, today);
    if (read.kind !== 'ok' || !read.rows[0]) throw Error('bad fixture');
    const row = directoryHolderOf(read.rows[0]);
    if (!row) throw Error('bad row');
    const office = {
      slug: 'adams-clerk',
      jurisdictionKey: 'census:055001',
      officeTypeId: 'county-clerk',
      seats: 1,
      label: null,
    };
    const record = { title: 'Adams County Clerk', placeholder: false };
    const unit = {
      source_key: office.jurisdictionKey,
      state: 'WI',
      kind: 'county' as const,
      name: 'Adams County',
      website: null,
      census_id: '055001',
      parent_key: null,
      population: null,
      timezone: null,
      budget_cents: null,
      budget_year: null,
      census_active: true,
      label_lng: null,
      label_lat: null,
      field_meta: {},
    };
    const input = {
      rows: [row],
      offices: [office],
      records: new Map([[office.slug, record]]),
      units: [unit],
      today,
      checkedAt: today + 'T12:00:00.000Z',
      outcomes: { [WI_COUNTY_OFFICERS.key]: 'ok' },
    };
    expect(placeDirectoryRows(input).holdings).toHaveLength(1);
    for (const changed of [
      { ...input, units: [{ ...unit, state: 'MN' }] },
      { ...input, rows: [{ ...row, source_url: 'https://example.org/' }] },
      { ...input, rows: [{ ...row, seat: 'District 1' }] },
      { ...input, outcomes: { [WI_COUNTY_OFFICERS.key]: 'refused' } },
      { ...input, records: new Map([[office.slug, { ...record, placeholder: true }]]) },
      { ...input, offices: [{ ...office, seats: 2 }] },
      { ...input, offices: [{ ...office, officeTypeId: 'county-row-other' }] },
      { ...input, offices: [office, office] },
      { ...input, today: '2027-02-20' },
      {
        ...input,
        today: '2027-07-01',
        checkedAt: '2027-07-01T00:00:00.000Z',
        rows: [{ ...row, read_on: '2027-07-01' }],
      },
    ])
      expect(placeDirectoryRows(changed).holdings).toHaveLength(0);

    const later = '2027-02-19'; // 60 days after 2026-12-21
    for (const outcome of ['failed', 'format', 'not_found'] as const) {
      const { holdings } = placeDirectoryRows({
        ...input,
        today: later,
        checkedAt: later + 'T12:00:00.000Z',
        attemptedAt: { [WI_COUNTY_OFFICERS.key]: later + 'T12:00:00.000Z' },
        retainedChecks: { [WI_COUNTY_OFFICERS.key]: input.checkedAt },
        outcomes: { [WI_COUNTY_OFFICERS.key]: outcome },
      });
      expect(holdings, outcome).toHaveLength(1);
      expect(holdings[0]?.carried, outcome).toBe(true);
      expect(holdings[0]?.proof.checked_at, outcome).toBe(input.checkedAt);
    }
  });

  it('stops before further reads on refusal, and before the first read outside the cycle', async () => {
    const bucket = createMemoryBucket();
    const hold = fixtureContext({
      bucket,
      fetcher: NO_FETCHER,
      now: new Date('2027-07-01T12:00:00Z'),
    });
    expect((await readWisconsinCountyOfficers(hold)).kind).toBe('not_found');
    let requests = 0;
    const ctx = fixtureContext({
      bucket,
      fetcher: {
        ...NO_FETCHER,
        stream: (req) => {
          requests++;
          expect(req.transientStream).toBe(true);
          return Promise.resolve({ kind: 'challenge', status: 403 });
        },
      },
      now: new Date(today + 'T12:00:00Z'),
    });
    expect((await readWisconsinCountyOfficers(ctx)).kind).toBe('refused');
    expect(requests).toBe(1);
  });

  it('extracts elected County Executives (CE only) and board sizes from Blue Book pages 19-20 while rejecting hired administrators', () => {
    const pages = Array.from({ length: 21 }, (): PdfItem[] => []);
    // Page 19 (index 18): Racine (CE), Outagamie (CE), Adams (CA - hired, must skip), Dane (AC - hired, must skip)
    pages[18]?.push(
      { str: 'Racine', x: 45, y: 400, width: 35 },
      { str: 'Thomas Kramer (21)', x: 100, y: 400, width: 65 },
      { str: 'JONATHAN DELAGRAVE (CE)', x: 180, y: 400, width: 80 },
      { str: 'Outagamie', x: 45, y: 380, width: 45 },
      { str: 'Dan Gabrielson (36)', x: 100, y: 380, width: 65 },
      { str: 'THOMAS NELSON (CE)', x: 180, y: 380, width: 75 },
      { str: 'Adams', x: 45, y: 360, width: 30 },
      { str: 'John West (20)', x: 100, y: 360, width: 55 },
      { str: 'Alex Manager (CA)', x: 180, y: 360, width: 75 },
      { str: 'Ashland', x: 45, y: 340, width: 35 },
      { str: 'Richard Pufall (21)', x: 100, y: 340, width: 65 },
      { str: 'Morgan Coord (AC)', x: 180, y: 340, width: 75 },
    );
    // Page 20 (index 19): Winnebago (CE)
    pages[19]?.push(
      { str: 'Winnebago', x: 54, y: 420, width: 45 },
      { str: 'Thomas Egan (36)', x: 110, y: 420, width: 65 },
      { str: 'JON DOEMEL (CE)', x: 190, y: 420, width: 70 },
    );

    const execs = parseWiBlueBookExecutives(pages, '2026-12-25');
    expect(execs.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.party])).toEqual([
      ['Racine County', 'County Executive', 'Jonathan Delagrave', null],
      ['Outagamie County', 'County Executive', 'Thomas Nelson', null],
      ['Winnebago County', 'County Executive', 'Jon Doemel', null],
    ]);
    expect(wiCountyTitle('Racine County', 'County Executive')).toBe('Racine County Executive');
    expect(wiCountyExecutivePeriod('2027-04-06')).toBe(false);
    expect(parseWiBlueBookExecutives(pages, '2027-04-06')).toEqual([]);

    const boards = parseWiBlueBookBoardSizes(pages);
    expect(boards.map((b) => [b.county, b.supervisorCount])).toEqual([
      ['Racine County', 21],
      ['Outagamie County', 36],
      ['Adams County', 20],
      ['Ashland County', 21],
      ['Winnebago County', 36],
    ]);
  });

  it('never carries over a predecessor party when the sitting treasurer changed since the Blue Book', () => {
    const { html, treasury, pages } = sample();
    const updatedHtml = html.replace(
      'County Clerk Casey Sample <a>excluded</a> Treasurer Taylor Example',
      'County Clerk Casey Sample <a>excluded</a> Treasurer Jordan Newcomer',
    );
    const updatedTreasury = treasury.replace(
      '<h3 class="gdlr-core-personnel-list-title">Adams</h3><div class="gdlr-core-personnel-list-position">Taylor Example</div>',
      '<h3 class="gdlr-core-personnel-list-title">Adams</h3><div class="gdlr-core-personnel-list-position">JORDAN NEWCOMER</div>',
    );
    const read = parseWiCountyMembers(updatedHtml, updatedTreasury, pages, today);
    if (read.kind !== 'ok') throw Error('bad fixture');
    const adamsTreasurer = read.rows.find(
      (r) => r.unit.name === 'Adams County' && r.officeTitle === 'Treasurer',
    );
    expect(adamsTreasurer).toMatchObject({
      holder: { full: 'Jordan Newcomer' },
      party: null,
    });
  });

  it('accepts a Blue Book PDF served one byte longer when form and counts pass', async () => {
    const { html, treasury, pages } = sample();
    const run = async (pdfPayload: Buffer) => {
      const bucket = createMemoryBucket();
      const ctx = fixtureContext({
        bucket,
        fetcher: {
          ...NO_FETCHER,
          async stream(req, consume) {
            const isPdf = req.url.endsWith('.pdf');
            const payload = isPdf
              ? pdfPayload
              : Buffer.from(req.url.includes('meet-the-treasurers') ? treasury : html);
            await consume(Readable.from([payload]), {
              status: 200,
              contentType: isPdf ? 'application/pdf' : 'text/html',
              etag: null,
              lastModified: null,
              contentRange: null,
              contentLength: payload.length,
            });
            return {
              kind: 'streamed',
              status: 200,
              finalUrl: req.url,
              bytes: payload.length,
              aborted: false,
            };
          },
        },
        now: new Date(today + 'T12:00:00Z'),
      });
      return readWisconsinCountyOfficers(ctx, () => Promise.resolve(pages));
    };
    const base = await run(Buffer.from('%PDF-wi-bluebook'));
    const longer = await run(Buffer.from('%PDF-wi-bluebook\n'));
    expect(base.kind).toBe('ok');
    expect(longer.kind).toBe('ok');
    if (base.kind === 'ok' && longer.kind === 'ok') {
      expect(longer.rows).toHaveLength(76);
      expect(longer.rows).toEqual(base.rows);
    }
  });
});
