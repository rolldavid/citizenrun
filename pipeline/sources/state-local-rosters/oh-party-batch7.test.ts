import { describe, expect, it } from 'vitest';
import {
  SOURCE_IDS,
  batch7FormBody,
  ohioBatch7District,
  ohioBatch7Source,
  ohioBatch7Sources,
  ohioBatch7Title,
  ohioBatch7Unit,
  parseOhioBatch7,
} from './oh-party-batch7.ts';
import type { DirectoryHolder } from '../../stages/local/state.ts';

function sampleFormHtml(county: string, selected = false): string {
  return `<!doctype html>
<html>
<head><title>Elected Officials - ${county}</title></head>
<body>
  <form method="post" action="./cnm.aspx">
    <input type="hidden" name="__VIEWSTATE" value="vs123" />
    <input type="hidden" name="__VIEWSTATEGENERATOR" value="vsg456" />
    <input type="hidden" name="__EVENTVALIDATION" value="ev789" />
    <input type="radio" name="output" value="rdo_screen" checked />
    <select name="cmbDistrictCat">
      <option value="21"${selected ? ' selected="selected"' : ''}>CENTRAL COMMITTEE MEMBERS</option>
    </select>
    <input type="submit" name="btnsubmit" value="Display Officials" />
  </form>
</body>
</html>`;
}

function sampleReportHtml(
  countyTitle: string,
  cardsHtml: string,
  updated = '12/22/2026 8:00:00 AM',
  extraBody = '',
): string {
  return `<!doctype html>
<html>
<head><title>Elected Officials - ${countyTitle}</title></head>
<body>
  <form method="post" action="./cnm.aspx">
    <select name="cmbDistrictCat">
      <option value="21" selected="selected">CENTRAL COMMITTEE MEMBERS</option>
    </select>
  </form>
  <div>The Elected Official Information was last updated: ${updated}</div>
  ${cardsHtml}
  ${extraBody}
</body>
</html>`;
}

function card(heading: string, tail: string, person: string, dates: string): string {
  return `<div class="officeWrap">
    <div class="officeHeader"><h2><span>${heading}</span> ${tail}</h2></div>
    <div class="officeData">
      <div>${person}</div>
      <div>100 Synthetic Oak St</div>
      <div>Sampletown, OH 43000 Phone: (555) 555-0100</div>
      <div>${dates}</div>
    </div>
  </div>`;
}

describe('oh-party-batch7', () => {
  it('registers all 17 Ohio county configs with valid actual 2020 VTD districts', () => {
    expect(SOURCE_IDS).toEqual(['oh-boe-central-committees-batch7']);
    expect(ohioBatch7Sources).toHaveLength(17);
    const keys = new Set(ohioBatch7Sources.map((s) => s.key));
    const fips = new Set(ohioBatch7Sources.map((s) => s.fips));
    expect(keys.size).toBe(17);
    expect(fips.size).toBe(17);
    for (const s of ohioBatch7Sources) {
      expect(ohioBatch7Source(s.key)).toBe(s);
      expect(s.precincts.size).toBeGreaterThanOrEqual(16);
      for (const target of s.precincts.values()) {
        expect(target.district).toMatch(new RegExp(`^tiger:vtd:${s.fips}[A-Z0-9]{6}$`, 'u'));
        expect(target.district).not.toContain('ZZZZZZ');
      }
    }
  });

  it('builds the POST form body and rejects missing hidden fields', () => {
    const erie = ohioBatch7Source('oh-erie-central-committee');
    expect(erie).toBeDefined();
    if (!erie) return;
    const body = batch7FormBody(sampleFormHtml('Erie'), erie);
    expect(body).not.toBeNull();
    if (!body) return;
    const params = new URLSearchParams(body);
    expect(params.get('cmbDistrictCat')).toBe('21');
    expect(params.get('output')).toBe('rdo_screen');
    expect(params.get('__VIEWSTATE')).toBe('vs123');

    expect(batch7FormBody('<html><body></body></html>', erie)).toBeNull();
  });

  it('parses sitting elected and appointed members, drops contact divs, and skips vacancies/expired terms', () => {
    const erie = ohioBatch7Source('oh-erie-central-committee');
    expect(erie).toBeDefined();
    if (!erie) return;
    const html = sampleReportHtml(
      'Erie , Ohio',
      [
        card(
          '0001 HUR A/ DEMOCRATIC COUNTY CENTRAL COMMITTEE',
          '(4 Year Term) Total Seats:1',
          'Alice Example (D)',
          'Commences: 5/28/2026 Expires: 5/27/2030 Next Election: 5/7/2030',
        ),
        card(
          '0015 PER TWP #4/ REPUBLICAN COUNTY CENTRAL COMMITTEE',
          '(4 Year Term) Total Seats:1',
          'Robert Sample (R) *Appointed*',
          'Commences: 6/1/2026 Expires: 5/27/2030 Next Election: 5/7/2030',
        ),
        card(
          '0002 HUR B/ DEMOCRATIC COUNTY CENTRAL COMMITTEE',
          '(4 Year Term) Total Seats:1 Vacancies:1',
          '1 Vacant Seat',
          'Commences: 5/28/2026 Expires: 5/27/2030',
        ),
        card(
          '0003 HUR C/ DEMOCRATIC COUNTY CENTRAL COMMITTEE',
          '(4 Year Term) Total Seats:1',
          'Expired Person (D)',
          'Commences: 4/1/2022 Expires: 3/31/2026',
        ),
      ].join('\n'),
    );

    const read = parseOhioBatch7(html, '2026-12-22', erie);
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts.holders).toBe(2);
    expect(read.counts.droppedContact).toBe(0);

    const [first, second] = read.rows;
    expect(first?.holder?.full).toBe('Alice Example');
    expect(first?.party).toBe('democratic');
    expect(first?.seat).toBe('HUR A');
    expect(first?.termStart).toBe('2026-05-28');
    expect(first?.termEnd).toBe('2030-05-27');
    expect(first?.selection).toBeNull();
    expect(first?.quote).not.toContain('555-0100');

    expect(second?.holder?.full).toBe('Robert Sample');
    expect(second?.party).toBe('republican');
    expect(second?.seat).toBe('PERKINS TWP #4');
    expect(second?.selection).toBe('appointed');
    expect(second?.termStart).toBeNull();
  });

  it('supports paired-party headings for Seneca County and resolves title, district, and unit', () => {
    const seneca = ohioBatch7Source('oh-seneca-central-committee');
    expect(seneca).toBeDefined();
    if (!seneca) return;
    const html = sampleReportHtml(
      'Seneca',
      [
        card(
          'Member of County Central Committee FOSTORIA 1-A',
          '(4 Year Term) Total Seats:1',
          'Clara Synthetic (D)',
          'Commences: 4/3/2024 Expires: 4/2/2028 Next Election: 3/21/2028',
        ),
        card(
          'Member of County Central Committee FOSTORIA 1-A',
          '(4 Year Term) Total Seats:1',
          'David Placeholder (R)',
          'Commences: 4/3/2024 Expires: 4/2/2028 Next Election: 3/21/2028',
        ),
      ].join('\n'),
    );

    const read = parseOhioBatch7(html, '2026-12-22', seneca);
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.rows).toHaveLength(2);
    const dem = read.rows.find((r) => r.party === 'democratic');
    const rep = read.rows.find((r) => r.party === 'republican');
    expect(dem).toBeDefined();
    expect(rep).toBeDefined();
    if (!dem || !rep || !dem.officeTitle || !dem.holder) return;
    expect(dem.seat).toBe('PRECINCT FOSTORIA 1-A');
    expect(rep.seat).toBe('PRECINCT FOSTORIA 1-A');

    expect(ohioBatch7Title(dem.unit.name, dem.officeTitle, dem.seat)).toBe(
      'Seneca County Democratic Party County Central Committee Member, Precinct PRECINCT FOSTORIA 1-A',
    );

    const holderRow: DirectoryHolder = {
      directory: seneca.key,
      unit_name: dem.unit.name,
      unit_kind: null,
      office_title: dem.officeTitle,
      body_name: null,
      seat: dem.seat,
      name: dem.holder.full,
      first: dem.holder.first,
      middle: dem.holder.middle,
      last: dem.holder.last,
      suffix: dem.holder.suffix,
      role: null,
      roster_party: 'democratic',
      term_start: dem.termStart,
      term_end: dem.termEnd,
      term_years: null,
      body_size: null,
      meeting_schedule: null,
      unit_site: null,
      body_page: null,
      source_url: dem.sourceUrl,
      quote: dem.quote,
      read_on: dem.readOn,
      ...(dem.asOf ? { as_of: dem.asOf } : {}),
    };
    expect(ohioBatch7District(holderRow)).toBe('tiger:vtd:39147074AAA');
    expect(
      ohioBatch7Unit(
        holderRow,
        [
          {
            source_key: 'party:OH:39147:democratic',
            state: 'OH',
            kind: 'party',
            name: 'Seneca County Democratic Party',
          },
        ],
        '2026-12-22',
      ),
    ).toBe('party:OH:39147:democratic');
  });

  it('refuses pages with unexpected terms links and rejects stale reports', () => {
    const washington = ohioBatch7Source('oh-washington-central-committee');
    expect(washington).toBeDefined();
    if (!washington) return;
    const withTerms = sampleReportHtml(
      'Washington , Ohio,',
      card(
        'MEMBER OF COUNTY CENTRAL COMMITTEE - DEMOCRAT - BELPRE 1A',
        '(4 Year Term) Total Seats:1',
        'Elena Mock (D)',
        'Commences: 4/1/2024 Expires: 3/31/2028',
      ),
      '12/22/2026 8:00:00 AM',
      '<a href="/terms">Terms of Use</a>',
    );
    expect(parseOhioBatch7(withTerms, '2026-12-22', washington).kind).toBe('refused');

    const stale = sampleReportHtml(
      'Washington , Ohio,',
      card(
        'MEMBER OF COUNTY CENTRAL COMMITTEE - DEMOCRAT - BELPRE 1A',
        '(4 Year Term) Total Seats:1',
        'Elena Mock (D)',
        'Commences: 4/1/2024 Expires: 3/31/2028',
      ),
      '12/01/2026 8:00:00 AM',
    );
    expect(parseOhioBatch7(stale, '2026-12-22', washington).kind).toBe('format');
  });
});
