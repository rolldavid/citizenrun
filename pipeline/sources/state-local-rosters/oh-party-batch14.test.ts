import { describe, expect, it } from 'vitest';
import { hardinFormBody, parseHardinCentralCommittee, SOURCE_IDS } from './oh-party-batch14.ts';
import { rowCarriesContact } from './types.ts';

function makeHardinLandingHtml(): string {
  return `<!doctype html><html><head><title>Elected Officials - Hardin</title></head><body>
    <form method="post" action="./cnm.aspx">
      <input type="hidden" name="__VIEWSTATE" value="vs-token" />
      <input type="hidden" name="__VIEWSTATEGENERATOR" value="vsg-token" />
      <input type="hidden" name="__EVENTVALIDATION" value="ev-token" />
      <input type="radio" name="output" value="rdo_screen" checked />
      <select name="cmbDistrictCat">
        <option value="21">CENTRAL COMMITTEE MEMBERS</option>
      </select>
      <input type="submit" name="btnsubmit" value="Display Officials" />
    </form>
  </body></html>`;
}

function makeHardinResultsHtml(): string {
  return `<!doctype html><html><head><title>Elected Officials - Hardin</title></head><body>
    <form method="post" action="./cnm.aspx">
      <select name="cmbDistrictCat">
        <option value="21" selected="selected">CENTRAL COMMITTEE MEMBERS</option>
      </select>
    </form>
    <div>The Elected Official Information was last updated: 12/22/26 12:00:09 AM</div>
    <div class="officeWrap">
      <div class="officeHeader"><h2><span>Democrat Central Committee Person</span> (4 Year Term) Total Seats:21 Vacancies:1</h2></div>
      <div class="officeData">
        <div>ALEX MERCER (D)</div>
        <div>100 SAMPLE ST, TESTVILLE, OH 43300</div>
        <div>Phone: (555) 010-1000 Email: alex@example.invalid</div>
        <div>Commences: 4/1/2024 Expires: 3/31/2028 Next Election: 3/21/2028</div>
      </div>
    </div>
    <div class="officeWrap">
      <div class="officeHeader"><h2></h2></div>
      <div class="officeData">
        <div>JORDAN VANCE (D) *Appointed*</div>
        <div>200 OAK AVE, TESTVILLE, OH 43300</div>
        <div>Phone: (555) 010-1001</div>
        <div>Commences: 2/11/2026 Expires: 3/31/2028 Next Election: 3/21/2028</div>
      </div>
    </div>
    <div class="officeWrap">
      <div class="officeHeader"><h2></h2></div>
      <div class="officeData">
        <div>1 Vacant Seat</div>
        <div></div>
        <div></div>
        <div>Commences: 4/1/2024 Expires: 3/31/2028 Next Election: 3/21/2028</div>
      </div>
    </div>
    <div class="officeWrap">
      <div class="officeHeader"><h2><span>Republican Central Committee Member</span> (4 Year Term) Total Seats:21</h2></div>
      <div class="officeData">
        <div>MORGAN REYES (R)</div>
        <div>300 ELM ST, TESTVILLE, OH 43300</div>
        <div>Phone: (555) 010-2000</div>
        <div>Commences: 4/1/2024 Expires: 3/31/2028 Next Election: 3/21/2028</div>
      </div>
    </div>
    <div class="officeWrap">
      <div class="officeHeader"><h2></h2></div>
      <div class="officeData">
        <div>CASEY BROOKS (R) *Appointed*</div>
        <div>400 PINE RD, TESTVILLE, OH 43300</div>
        <div>Email: casey@example.invalid</div>
        <div>Commences: 3/15/2025 Expires: 3/31/2028 Next Election: 3/21/2028</div>
      </div>
    </div>
  </body></html>`;
}

describe('oh-party-batch14 (Hardin County BOE Central Committees)', () => {
  it('builds the ASP.NET postback form body for category 21', () => {
    const body = hardinFormBody(makeHardinLandingHtml());
    expect(body).not.toBeNull();
    const params = new URLSearchParams(body ?? '');
    expect(params.get('cmbDistrictCat')).toBe('21');
    expect(params.get('output')).toBe('rdo_screen');
    expect(params.get('__VIEWSTATE')).toBe('vs-token');
  });

  it('parses sitting Democratic and Republican members without contact data', () => {
    const html = makeHardinResultsHtml();
    const dem = parseHardinCentralCommittee(html, '2026-12-23', 'democratic');
    expect(dem.kind).toBe('ok');
    if (dem.kind !== 'ok') return;
    expect(dem.directory).toBe(SOURCE_IDS[0]);
    expect(dem.counts.droppedContact).toBe(0);
    expect(dem.rows.map((r) => [r.holder?.full, r.selection, r.party])).toEqual([
      ['Alex Mercer', 'elected', 'democratic'],
      ['Jordan Vance', 'appointed', 'democratic'],
    ]);
    for (const row of dem.rows) {
      expect(rowCarriesContact(row)).toBe(false);
      expect(row.termEnd).toBe('2028-03-31');
      expect(row.asOf).toBe('2026-12-22');
    }

    const rep = parseHardinCentralCommittee(html, '2026-12-23', 'republican');
    expect(rep.kind).toBe('ok');
    if (rep.kind !== 'ok') return;
    expect(rep.directory).toBe(SOURCE_IDS[1]);
    expect(rep.counts.droppedContact).toBe(0);
    expect(rep.rows.map((r) => [r.holder?.full, r.selection, r.party])).toEqual([
      ['Morgan Reyes', 'elected', 'republican'],
      ['Casey Brooks', 'appointed', 'republican'],
    ]);
    for (const row of rep.rows) expect(rowCarriesContact(row)).toBe(false);
  });

  it('refuses pages carrying a terms link and rejects stale timestamps', () => {
    const withTerms = makeHardinResultsHtml().replace('</body>', '<a href="/t">Terms</a></body>');
    expect(parseHardinCentralCommittee(withTerms, '2026-12-23', 'democratic').kind).toBe('refused');
    expect(
      parseHardinCentralCommittee(makeHardinResultsHtml(), '2027-02-01', 'democratic').kind,
    ).toBe('format');
  });
});
