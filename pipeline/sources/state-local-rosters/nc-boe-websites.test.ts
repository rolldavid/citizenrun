import { describe, expect, it } from 'vitest';
import {
  extractNcBoeJsonArray,
  NC_BOE_WEBSITES,
  NC_BOE_WEBSITES_URL,
  officialNcBoeLinks,
  parseNcBoeWebsites,
} from './nc-boe-websites.ts';

const SAMPLE_HTML = `<!doctype html><html><body><script>
kendo.syncReady(function(){jQuery("#grid").kendoGrid({"dataSource":{"data":{"Data":[
  {"ID":1,"Name":"CEDAR","OfficeName":"CEDAR COUNTY BOARD OF ELECTIONS","PhysicalAddr1":"100 MAIN ST","OfficePhoneNum":"919-555-0100","Email":"boe@cedar.example","WebsiteAddr":"https://elections.cedarcountync.gov/","DirectorName":"ALEX STAFF"},
  {"ID":2,"Name":"MEADOW","OfficeName":"MEADOW COUNTY BOARD OF ELECTIONS","PhysicalAddr1":"200 OAK AVE","OfficePhoneNum":"919-555-0101","Email":"boe@meadow.example","WebsiteAddr":"http://www.meadowcountync.gov/elections","DirectorName":"MORGAN ADMIN"},
  {"ID":3,"Name":"OAKRIDGE","OfficeName":"OAKRIDGE COUNTY BOARD OF ELECTIONS","WebsiteAddr":"https://facebook.com/oakridgeboe","DirectorName":"CASEY CLERK"}
],"Total":3}}});});
</script></body></html>`;

describe('North Carolina SBE county board of elections websites', () => {
  it('extracts county board of elections URLs while strictly discarding addresses, phones, emails, and staff names', () => {
    expect(extractNcBoeJsonArray(SAMPLE_HTML)).toHaveLength(3);
    const res = parseNcBoeWebsites(SAMPLE_HTML, '2026-12-22');
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;

    expect(res.counts.rows).toBe(2);
    expect(res.counts.droppedContact).toBe(0);
    expect(res.counts.unread).toBe(1);
    expect(res.rows.map((r) => [r.unit.name, r.officeTitle, r.unitSite, r.officePage])).toEqual([
      ['Cedar County', 'Board of Elections', null, 'https://elections.cedarcountync.gov/'],
      [
        'Meadow County',
        'Board of Elections',
        'https://www.meadowcountync.gov/',
        'https://www.meadowcountync.gov/elections',
      ],
    ]);

    const serialized = JSON.stringify(res.rows);
    for (const excluded of ['100 MAIN ST', '919-555-0100', 'boe@cedar.example', 'ALEX STAFF']) {
      expect(serialized).not.toContain(excluded);
    }
    expect(officialNcBoeLinks('https://vt.ncsbe.gov/BOEInfo/')).toBeNull();
  });

  it('returns format when embedded JSON payload is absent', () => {
    expect(parseNcBoeWebsites('<html><body>No data</body></html>', '2026-12-22')).toEqual({
      kind: 'format',
      directory: NC_BOE_WEBSITES.key,
      url: NC_BOE_WEBSITES_URL,
    });
  });
});
