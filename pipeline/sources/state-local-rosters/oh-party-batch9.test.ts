import { describe, expect, it } from 'vitest';
import {
  OH_DEMOCRATIC_COUNTY_CHAIRS,
  OH_MUSKINGUM_DEMOCRATIC_COMMITTEE,
  OH_MUSKINGUM_REPUBLICAN_COMMITTEE,
  SOURCE_IDS,
  muskingumFormBody,
  ohioDccaPeriod,
  parseMuskingumCentralCommittee,
  parseOhioDemocraticChairs,
} from './oh-party-batch9.ts';

function muskingumFormHtml(selectedCat?: '18' | '20'): string {
  return `<html><head><title>Elected Officials - Muskingum</title></head><body>
    <form action="./cnm.aspx" method="post">
      <input type="hidden" name="__VIEWSTATE" value="vs-token" />
      <input type="hidden" name="__VIEWSTATEGENERATOR" value="vsg-token" />
      <input type="hidden" name="__EVENTVALIDATION" value="ev-token" />
      <input type="radio" name="output" value="rdo_screen" />
      <select name="cmbDistrictCat">
        <option value="18"${selectedCat === '18' ? ' selected="selected"' : ''}>DEM CENT COMM</option>
        <option value="20"${selectedCat === '20' ? ' selected="selected"' : ''}>REP CENT COMM</option>
      </select>
      <input type="submit" name="btnsubmit" value="Display Officials" />
    </form>
  </body></html>`;
}

describe('Ohio party batch 8 (Muskingum BOE Dem/Rep, Ohio Democratic County Chairs)', () => {
  it('exports expected source IDs and period bounds', () => {
    expect(SOURCE_IDS).toEqual([
      'oh-muskingum-democratic-central-committee',
      'oh-muskingum-republican-central-committee',
      'oh-democratic-county-chairs',
    ]);
    expect(ohioDccaPeriod('2026-12-23')).toBe(true);
    expect(ohioDccaPeriod('2025-12-31')).toBe(false);
    expect(ohioDccaPeriod('2028-07-01')).toBe(false);
  });

  it('builds Muskingum BOE ASP.NET form payloads for categories 18 and 20', () => {
    const html = muskingumFormHtml();
    const demBody = muskingumFormBody(html, 'democratic');
    const repBody = muskingumFormBody(html, 'republican');
    expect(demBody).toContain('cmbDistrictCat=18');
    expect(demBody).toContain('output=rdo_screen');
    expect(repBody).toContain('cmbDistrictCat=20');
  });

  it('parses Muskingum Democratic and Republican Central Committee reports and drops contact divs', () => {
    const demHtml = muskingumFormHtml('18').replace(
      '</body>',
      `<div>The Elected Official Information was last updated: 12/22/26 01:55:05 AM</div>
      <div class="officeWrap">
        <div class="officeHeader"><h2><span>Democratic Central Committee - Second Ward</span> (4 Year Term) Total Seats:1</h2></div>
        <div class="officeData">
          <div>ALEX SAMPLE (D)</div>
          <div>100 Main St, Sampletown OH 43701</div>
          <div>Phone: (555) 010-0100 Email: alex@example.test</div>
          <div>Commences: 4/2/2024 Expires: 4/10/2028 Next Election: 3/21/2028</div>
        </div>
      </div>
      <div class="officeWrap">
        <div class="officeHeader"><h2><span>Demoratic Central Committee - Blue Rock</span> (4 Year Term) Total Seats:1</h2></div>
        <div class="officeData">
          <div>JORDAN EXAMPLE (D) *Appointed*</div>
          <div>200 Oak Rd, Sampletown OH 43701</div>
          <div>Phone: (555) 010-0101</div>
          <div>Commences: 6/25/2024 Expires: 4/10/2028 Next Election: 3/21/2028</div>
        </div>
      </div>
      <div class="officeWrap">
        <div class="officeHeader"><h2><span>Democratic Central Committee - First Ward</span> (4 Year Term) Total Seats:1 Vacancies:1</h2></div>
        <div class="officeData">
          <div>1 Vacant Seat</div>
          <div></div>
          <div></div>
          <div>Commences: 4/2/2024 Expires: 4/10/2028</div>
        </div>
      </div>
      </body>`,
    );

    const demRead = parseMuskingumCentralCommittee(demHtml, '2026-12-23', 'democratic');
    expect(demRead.kind).toBe('ok');
    if (demRead.kind !== 'ok') return;
    expect(demRead.directory).toBe(OH_MUSKINGUM_DEMOCRATIC_COMMITTEE.key);
    expect(demRead.counts.droppedContact).toBe(0);
    expect(demRead.rows).toHaveLength(2);
    expect(demRead.rows[0]?.holder?.full).toBe('ALEX SAMPLE');
    expect(demRead.rows[0]?.termEnd).toBe('2028-04-10');
    expect(demRead.rows[1]?.seat).toBe('Blue Rock');
    expect(demRead.rows[1]?.selection).toBe('appointed');

    const repHtml = muskingumFormHtml('20').replace(
      '</body>',
      `<div>The Elected Official Information was last updated: 12/22/26 01:55:05 AM</div>
      <div class="officeWrap">
        <div class="officeHeader"><h2><span>Republican Central Committee- Salt Creek</span> (4 Year Term) Total Seats:1</h2></div>
        <div class="officeData">
          <div>TAYLOR FIXTURE (R)</div>
          <div>300 Pine Ave, Sampletown OH 43701</div>
          <div>Phone: (555) 010-0102</div>
          <div>Commences: 5/26/2026 Expires: 5/28/2030 Next Election: 5/7/2030</div>
        </div>
      </div>
      </body>`,
    );

    const repRead = parseMuskingumCentralCommittee(repHtml, '2026-12-23', 'republican');
    expect(repRead.kind).toBe('ok');
    if (repRead.kind !== 'ok') return;
    expect(repRead.directory).toBe(OH_MUSKINGUM_REPUBLICAN_COMMITTEE.key);
    expect(repRead.counts.droppedContact).toBe(0);
    expect(repRead.rows).toHaveLength(1);
    expect(repRead.rows[0]?.seat).toBe('Salt Creek');
    expect(repRead.rows[0]?.party).toBe('republican');
  });

  it('parses Ohio Democratic County Chairs table and ignores the HQ address table', () => {
    const counties = [
      'Adams',
      'Allen',
      'Ashland',
      'Ashtabula',
      'Athens',
      'Auglaize',
      'Belmont',
      'Brown',
      'Butler',
      'Carroll',
      'Champaign',
      'Clark',
      'Clermont',
      'Clinton',
      'Columbiana',
      'Coshocton',
      'Crawford',
      'Cuyahoga',
      'Darke',
      'Defiance',
      'Delaware',
      'Erie',
      'Fairfield',
      'Fayette',
      'Franklin',
      'Fulton',
      'Gallia',
      'Geauga',
      'Greene',
      'Guernsey',
      'Hamilton',
      'Hancock',
      'Hardin',
      'Harrison',
      'Henry',
      'Highland',
      'Hocking',
      'Holmes',
      'Huron',
      'Jackson',
      'Jefferson',
      'Knox',
    ];
    const firsts = ['Alex', 'Jordan', 'Taylor', 'Casey', 'Morgan', 'Riley', 'Avery'];
    const lasts = ['Sample', 'Example', 'Fixture', 'Synthetic', 'Demo', 'Mock'];
    const rowsHtml = counties
      .map((c, i) => {
        const f = firsts[i % firsts.length] ?? '';
        const l = lasts[Math.floor(i / firsts.length) % lasts.length] ?? '';
        return `<tr><td>${c}</td><td>${f}</td><td>${l}</td><td>chair@example.test</td><td>https://example.test</td></tr>`;
      })
      .join('');

    const html = `<html><head><title>County Chairs | Ohio Democratic County Chairs Association</title></head><body>
      <table><tbody>
        <tr><td>County</td><td>First Name</td><td>Last Name</td><td>Contact Chair</td><td>Website</td></tr>
        ${rowsHtml}
        <tr><td>Lucas</td><td>Vacant</td><td>Seat</td><td>open@example.test</td><td></td></tr>
      </tbody></table>
      <table><tbody>
        <tr><td>WarrenCDP HQ</td><td>100 Main St</td><td>Sampletown</td></tr>
      </tbody></table>
    </body></html>`;

    const read = parseOhioDemocraticChairs(html, '2026-12-23');
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.directory).toBe(OH_DEMOCRATIC_COUNTY_CHAIRS.key);
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows).toHaveLength(42);
    expect(read.rows.some((r) => r.unit.name.includes('HQ'))).toBe(false);
    expect(read.rows.some((r) => r.quote.includes('@'))).toBe(false);
  });
});
