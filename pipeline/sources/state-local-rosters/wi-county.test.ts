import { describe, expect, it } from 'vitest';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { NO_FETCHER } from '../../lib/runner.ts';
import type { PdfItem } from './va.ts';
import {
  WI_COUNTY_OFFICERS,
  parseWiCountyMembers,
  readWisconsinCountyOfficers,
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
    expect(read.rows).toHaveLength(6);
    expect(read.rows.map((r) => r.officeTitle).slice(0, 3)).toEqual([
      'County Clerk',
      'Treasurer',
      'Register of Deeds',
    ]);
    expect(read.rows[0]).toMatchObject({
      quote: 'Adams County … County Clerk Casey Sample',
      party: null,
      termStart: null,
      termEnd: null,
      selection: null,
      asOf: null,
    });
    expect(JSON.stringify(read)).not.toMatch(/555|excluded|\(I\)/);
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
    expect(disagreement.kind === 'ok' && disagreement.rows.length).toBe(5);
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
      { ...input, today: '2026-12-29' },
      {
        ...input,
        today: '2027-07-01',
        checkedAt: '2027-07-01T00:00:00.000Z',
        rows: [{ ...row, read_on: '2027-07-01' }],
      },
    ])
      expect(placeDirectoryRows(changed).holdings).toHaveLength(0);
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
});
