import { describe, expect, it } from 'vitest';
import {
  batch8FormBody,
  ohioBatch8District,
  ohioBatch8Source,
  ohioBatch8Sources,
  ohioBatch8Title,
  ohioBatch8Unit,
  parseOhioBatch8,
} from './oh-party-batch8.ts';

function formHtml(catValue: string, catText: string, selected: boolean, cards = ''): string {
  return `<!doctype html><html><head><title>Elected Officials - Highland</title></head><body>
    <form method="post" action="./cnm.aspx">
      <input type="hidden" name="__VIEWSTATE" value="vs1" />
      <input type="hidden" name="__VIEWSTATEGENERATOR" value="vsg1" />
      <input type="hidden" name="__EVENTVALIDATION" value="ev1" />
      <input type="radio" name="output" value="rdo_screen" checked />
      <select name="cmbDistrictCat">
        <option value="${catValue}"${selected ? ' selected="selected"' : ''}>${catText}</option>
      </select>
      <input type="submit" name="btnsubmit" value="Display Officials" />
    </form>
    <p>The Elected Official Information was last updated: 12/22/26 01:55:05 AM</p>
    ${cards}
  </body></html>`;
}

describe('oh-party-batch8', () => {
  const highland = ohioBatch8Source('oh-highland-central-committee');
  const muskingum = ohioBatch8Source('oh-muskingum-central-committee');
  if (!highland || !muskingum) throw new Error('missing batch 8 sources');

  it('registers Highland and Muskingum sources', () => {
    expect(ohioBatch8Sources.map((s) => s.key)).toEqual([
      'oh-highland-central-committee',
      'oh-muskingum-central-committee',
    ]);
  });

  it('builds form POST body for each county category', () => {
    const hBody = batch8FormBody(formHtml('21', 'CENTRAL COMMITTEE MEMBERS', false), highland);
    expect(hBody).toContain('cmbDistrictCat=21');
    const mBody = batch8FormBody(
      formHtml('X2', 'ALL OFFICIALS - INCLUDING CENTRAL COMMITTEE MEMBERS', false),
      muskingum,
    );
    expect(mBody).toContain('cmbDistrictCat=X2');
  });

  it('parses unexpired Highland central committee rows and drops expired and contact fields', () => {
    const cards = `
      <div class="officeWrap">
        <div class="officeHeader"><h2><span>GREENFIELD NORTH DEMOCRATIC CENTRAL COMMITTEE</span> (4 Year Term) Total Seats:1</h2></div>
        <div class="officeData">
          <div>JANE SAMPLE (D) *Appointed*</div>
          <div>123 MAIN ST</div>
          <div>Phone: (555) 555-0100 Email: jane@example.com</div>
          <div>Commences: 5/23/2026 Expires: 5/22/2030 Next Election: 5/7/2030</div>
        </div>
      </div>
      <div class="officeWrap">
        <div class="officeHeader"><h2><span>GREENFIELD SOUTH DEMOCRATIC CENTRAL COMMITTEE</span> (4 Year Term) Total Seats:1</h2></div>
        <div class="officeData">
          <div>EXPIRED PERSON (D)</div>
          <div>456 OAK AVE</div>
          <div></div>
          <div>Commences: 5/23/2022 Expires: 5/22/2026 Next Election: 5/5/2026</div>
        </div>
      </div>
      <div class="officeWrap">
        <div class="officeHeader"><h2><span>CLAY REPUBLICAN CENTRAL COMMITTEE</span> (4 Year Term) Total Seats:1 Vacancies:1</h2></div>
        <div class="officeData"><div>1 Vacant Seat</div></div>
      </div>`;
    const res = parseOhioBatch8(
      highland,
      formHtml('21', 'CENTRAL COMMITTEE MEMBERS', true, cards),
      '2026-12-22',
    );
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.rows).toHaveLength(1);
    expect(res.counts.droppedContact).toBe(0);
    const row = res.rows[0];
    expect(row).toBeDefined();
    if (!row) return;
    expect(row.holder?.full).toBe('JANE SAMPLE');
    expect(row.seat).toBe('GREENFIELD N');
    expect(row.selection).toBe('appointed');
    expect(row.termStart).toBeNull();
    expect(row.termEnd).toBe('2030-05-22');
    expect(ohioBatch8Title(row.unit.name, row.officeTitle ?? '', row.seat)).toBe(
      'Highland County Democratic Party County Central Committee Member, Precinct GREENFIELD N',
    );
  });

  it('parses Muskingum single-precinct townships, handles Demoratic typo, and skips wards and state committee', () => {
    const cards = `
      <div class="officeWrap">
        <div class="officeHeader"><h2><span>Member of Democratic State Central Committee, Man (31st District)</span> (4 Year Term) Total Seats:1</h2></div>
        <div class="officeData">
          <div>STATE PERSON (D)</div><div></div><div></div>
          <div>Commences: 5/21/2026 Expires: 5/20/2030 Next Election: 5/7/2030</div>
        </div>
      </div>
      <div class="officeWrap">
        <div class="officeHeader"><h2><span>Democratic Central Committee - Second Ward</span> (4 Year Term) Total Seats:1</h2></div>
        <div class="officeData">
          <div>WARD PERSON (D)</div><div></div><div></div>
          <div>Commences: 4/11/2024 Expires: 4/10/2028 Next Election: 3/21/2028</div>
        </div>
      </div>
      <div class="officeWrap">
        <div class="officeHeader"><h2><span>Demoratic Central Committee - Blue Rock</span> (4 Year Term) Total Seats:1</h2></div>
        <div class="officeData">
          <div>ALICE TESTER (D)</div><div>100 ELM RD</div><div>Phone: (555) 555-0199</div>
          <div>Commences: 4/11/2024 Expires: 4/10/2028 Next Election: 3/21/2028</div>
        </div>
      </div>
      <div class="officeWrap">
        <div class="officeHeader"><h2><span>Republican Central Committee- Salt Creek</span> (4 Year Term) Total Seats:1</h2></div>
        <div class="officeData">
          <div>ROBERT EXAMPLE (R)</div><div>200 PINE RD</div><div></div>
          <div>Commences: 4/11/2024 Expires: 4/10/2028 Next Election: 3/21/2028</div>
        </div>
      </div>`;
    const res = parseOhioBatch8(
      muskingum,
      formHtml('X2', 'ALL OFFICIALS - INCLUDING CENTRAL COMMITTEE MEMBERS', true, cards),
      '2026-12-22',
    );
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.rows).toHaveLength(2);
    expect(res.counts.droppedContact).toBe(0);
    const blueRock = res.rows[0];
    expect(blueRock).toBeDefined();
    if (!blueRock?.holder) return;
    expect(blueRock.holder.full).toBe('ALICE TESTER');
    expect(blueRock.seat).toBe('BLUE ROCK');
    const dh = {
      directory: muskingum.key,
      source_url: muskingum.url,
      unit_name: blueRock.unit.name,
      unit_kind: null,
      office_title: blueRock.officeTitle,
      body_name: null,
      seat: blueRock.seat,
      name: blueRock.holder.full,
      first: blueRock.holder.first,
      middle: blueRock.holder.middle,
      last: blueRock.holder.last,
      suffix: blueRock.holder.suffix,
      role: null,
      quote: blueRock.quote,
      read_on: '2026-12-22',
      as_of: '2026-12-22',
      term_start: '2024-04-11',
      term_end: '2028-04-10',
      term_years: null,
      body_size: null,
      meeting_schedule: null,
      unit_site: null,
      roster_party: 'democratic' as const,
      county: 'Muskingum County',
      state: 'OH',
      selection: null,
      body_page: null,
    };
    expect(ohioBatch8District(dh)).toBe('tiger:vtd:39119060AAY');
    expect(
      ohioBatch8Unit(
        dh,
        [
          {
            state: 'OH',
            kind: 'party',
            source_key: 'party:OH:39119:democratic',
            name: 'Muskingum County Democratic Party',
          },
        ],
        '2026-12-22',
      ),
    ).toBe('party:OH:39119:democratic');
  });
});
