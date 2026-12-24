import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  buildTmlPostBody,
  classifyTmlTitle,
  extractTmlWebForm,
  normalizeTmlCity,
  parseTmlOfficialsPage,
  parseTmlOfficialsPages,
  readTexasTmlMunicipal,
  TX_TML_ELECTED_TITLE_CODES,
  TX_TML_MUNICIPAL,
  TX_TML_URL,
} from './tx-tml.ts';

const READ_ON = '2026-12-24';

const SEARCH_PAGE_HTML = `<!doctype html>
<html>
<body>
  <form method="post" action="/Online/Directories/TML-Directory-Officials.aspx">
    <input type="hidden" name="__VIEWSTATE" value="STATE_0" />
    <input type="hidden" name="__VIEWSTATEGENERATOR" value="GEN_0" />
    <input type="hidden" name="__EVENTVALIDATION" value="VAL_0" />
    <select name="ctl00$TemplateBody$TitleList" multiple="multiple">
      <option value="AAAA">Mayor</option>
      <option value="AB01">Mayor Pro Tem</option>
      <option value="AB02">Deputy Mayor Pro Tem</option>
      <option value="ABAB">Alderman</option>
      <option value="ABAC">Commissioner</option>
      <option value="ABAD">Council Member</option>
      <option value="ABRN">City Representative</option>
      <option value="CMGR">City Manager</option>
    </select>
    <input type="submit" name="ctl00$TemplateBody$btnFind" value="Find" />
  </form>
</body>
</html>`;

const RESULT_PAGE_1_HTML = `<!doctype html>
<html>
<body>
  <form method="post" action="/Online/Directories/TML-Directory-Officials.aspx">
    <input type="hidden" name="__VIEWSTATE" value="STATE_1" />
    <p>Showing 1 - 500 of 7,364 results</p>
    <table>
      <thead>
        <tr>
          <th><a href="javascript:__doPostBack('ctl00$Grid','Sort$Hidden')">Hidden</a></th>
          <th>City</th>
          <th>Official Title</th>
          <th>Full Name</th>
          <th>Email</th>
          <th>Phone</th>
          <th>Address</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td>100001</td>
          <td>City of Cedar Park</td>
          <td>Mayor</td>
          <td>Alex Rivera</td>
          <td>mayor@example.test</td>
          <td>512-555-0101</td>
          <td>450 Cypress Creek Rd, Cedar Park, TX 78613</td>
        </tr>
        <tr>
          <td>100002</td>
          <td>City of Cedar Park</td>
          <td>Mayor Pro Tem, Place 2</td>
          <td>Morgan Lee</td>
          <td>mlee@example.test</td>
          <td>512-555-0102</td>
          <td>100 Main St, Cedar Park, TX 78613</td>
        </tr>
        <tr>
          <td>100003</td>
          <td>City of Cedar Park</td>
          <td>Council Member, Place 4</td>
          <td>Casey Patel, Jr.</td>
          <td>cpatel@example.test</td>
          <td>512-555-0103</td>
          <td>PO Box 99, Cedar Park, TX 78613</td>
        </tr>
        <tr>
          <td>100004</td>
          <td>City of Cedar Park</td>
          <td>City Manager</td>
          <td>Pat Admin</td>
          <td>manager@example.test</td>
          <td>512-555-0104</td>
          <td>450 Cypress Creek Rd</td>
        </tr>
        <tr>
          <td>100005</td>
          <td>City of Cedar Park</td>
          <td>City Secretary</td>
          <td>Robin Clerk</td>
          <td>clerk@example.test</td>
          <td>512-555-0105</td>
          <td>450 Cypress Creek Rd</td>
        </tr>
        <tr>
          <td>100006</td>
          <td>City of Cedar Park</td>
          <td>Police Chief</td>
          <td>Sam Officer</td>
          <td>chief@example.test</td>
          <td>512-555-0106</td>
          <td>911 Quest Pkwy</td>
        </tr>
        <tr>
          <td>100007</td>
          <td>City of Cedar Park</td>
          <td>City Attorney</td>
          <td>Jamie Legal</td>
          <td>attorney@example.test</td>
          <td>512-555-0107</td>
          <td>450 Cypress Creek Rd</td>
        </tr>
        <tr>
          <td>100008</td>
          <td>City of Cedar Park</td>
          <td>Finance Director</td>
          <td>Taylor Budget</td>
          <td>finance@example.test</td>
          <td>512-555-0108</td>
          <td>450 Cypress Creek Rd</td>
        </tr>
        <tr>
          <td>100009</td>
          <td>Town of Quintana</td>
          <td>Alderman, Ward 1</td>
          <td>Jordan Kim</td>
          <td>jkim@example.test</td>
          <td>979-555-0199</td>
          <td>814 N Lamar St</td>
        </tr>
        <tr>
          <td>100010</td>
          <td>Town of Quintana</td>
          <td>Council Member</td>
          <td>Vacant</td>
          <td></td>
          <td></td>
          <td></td>
        </tr>
        <tr>
          <td>100011</td>
          <td>El Paso Utility Board</td>
          <td>Commissioner</td>
          <td>Devon Water</td>
          <td>water@example.test</td>
          <td>915-555-0111</td>
          <td>1154 Hawkins Blvd</td>
        </tr>
      </tbody>
    </table>
    <a title="Next Page" href="javascript:__doPostBack('ctl00$Grid$Pager','Next')">Next Page</a>
  </form>
</body>
</html>`;

const RESULT_PAGE_2_HTML = `<!doctype html>
<html>
<body>
  <form method="post" action="/Online/Directories/TML-Directory-Officials.aspx">
    <input type="hidden" name="__VIEWSTATE" value="STATE_2" />
    <table>
      <thead>
        <tr>
          <th>Hidden</th>
          <th>City</th>
          <th>Official Title</th>
          <th>Full Name</th>
          <th>Email</th>
          <th>Phone</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td>100020</td>
          <td>Village of Bee Cave</td>
          <td>Deputy Mayor Pro Tem</td>
          <td>Samira Vance</td>
          <td>svance@example.test</td>
          <td>512-555-0120</td>
        </tr>
        <tr>
          <td>100021</td>
          <td>City of El Paso</td>
          <td>City Representative, District 3</td>
          <td>Ortiz, Elena</td>
          <td>eortiz@example.test</td>
          <td>915-555-0121</td>
        </tr>
        <tr>
          <td>100022</td>
          <td>City of Brownsville</td>
          <td>City Commissioner, At-Large A</td>
          <td>Marcus Delgado</td>
          <td>mdelgado@example.test</td>
          <td>956-555-0122</td>
        </tr>
      </tbody>
    </table>
    <a title="Next Page" class="disabled" disabled="disabled">Next Page</a>
  </form>
</body>
</html>`;

describe('tx-tml municipal officials reader', () => {
  it('classifies elected municipal titles and excludes appointed staff titles', () => {
    expect(classifyTmlTitle('Mayor')).toEqual({
      officeTitle: 'Mayor',
      bodyName: 'City Council',
      seat: null,
      role: null,
    });
    expect(classifyTmlTitle('Mayor Pro Tem, Place 2')).toEqual({
      officeTitle: 'Council Member',
      bodyName: 'City Council',
      seat: 'Place 2',
      role: 'Mayor Pro Tem',
    });
    expect(classifyTmlTitle('Deputy Mayor Pro Tem')).toEqual({
      officeTitle: 'Council Member',
      bodyName: 'City Council',
      seat: null,
      role: 'Deputy Mayor Pro Tem',
    });
    expect(classifyTmlTitle('Alderman, Ward 3')).toEqual({
      officeTitle: 'Alderman',
      bodyName: 'Board of Aldermen',
      seat: 'Ward 3',
      role: null,
    });
    expect(classifyTmlTitle('City Commissioner, District 1')).toEqual({
      officeTitle: 'Commissioner',
      bodyName: 'City Commission',
      seat: 'District 1',
      role: null,
    });
    expect(classifyTmlTitle('City Representative, District 5')).toEqual({
      officeTitle: 'City Representative',
      bodyName: 'City Council',
      seat: 'District 5',
      role: null,
    });

    for (const staffTitle of [
      'City Manager',
      'Assistant City Manager',
      'City Secretary',
      'Deputy City Secretary',
      'Police Chief',
      'Fire Chief',
      'City Attorney',
      'Finance Director',
      'Public Works Director',
      'Municipal Judge',
      'Planning Commissioner',
      'Utility Board Member',
    ]) {
      expect(classifyTmlTitle(staffTitle), staffTitle).toBeNull();
    }
  });

  it('normalizes city, town, and village names and rejects non-municipal entities', () => {
    expect(normalizeTmlCity('City of Cedar Park')).toEqual({ name: 'Cedar Park', kind: 'city' });
    expect(normalizeTmlCity('Town of Quintana')).toEqual({ name: 'Quintana', kind: 'town' });
    expect(normalizeTmlCity('Village of Bee Cave')).toEqual({ name: 'Bee Cave', kind: 'village' });
    expect(normalizeTmlCity('Austin, City of')).toEqual({ name: 'Austin', kind: 'city' });
    expect(normalizeTmlCity('El Paso Utility Board')).toBeNull();
    expect(normalizeTmlCity('Travis County MUD 12')).toBeNull();
  });

  it('parses officials table while stripping staff, vacancies, utility boards, and all contact PII', () => {
    const parsed = parseTmlOfficialsPage(RESULT_PAGE_1_HTML, {
      sourceUrl: TX_TML_URL,
      readOn: READ_ON,
    });
    expect(parsed.foundTable).toBe(true);
    expect(parsed.skippedStaff).toBe(5);
    expect(parsed.skippedVacant).toBe(1);
    expect(parsed.rows).toHaveLength(4);
    expect(
      parsed.rows.map((r) => [
        r.unit.name,
        r.unit.kind,
        r.officeTitle,
        r.role,
        r.seat,
        r.holder?.full,
      ]),
    ).toEqual([
      ['Cedar Park', 'city', 'Mayor', null, null, 'Alex Rivera'],
      ['Cedar Park', 'city', 'Council Member', 'Mayor Pro Tem', 'Place 2', 'Morgan Lee'],
      ['Cedar Park', 'city', 'Council Member', null, 'Place 4', 'Casey Patel, Jr.'],
      ['Quintana', 'town', 'Alderman', null, 'Ward 1', 'Jordan Kim'],
    ]);

    const serialized = JSON.stringify(parsed);
    for (const forbidden of [
      'mayor@example.test',
      'mlee@example.test',
      'cpatel@example.test',
      '512-555-0101',
      '979-555-0199',
      '450 Cypress Creek',
      '100 Main St',
      'PO Box 99',
      'Pat Admin',
      'Robin Clerk',
      'Sam Officer',
      'Jamie Legal',
      'Taylor Budget',
      'Devon Water',
    ]) {
      expect(serialized).not.toContain(forbidden);
    }
  });

  it('extracts WebForms fields, builds title-filtered POST payloads, and paginates end-to-end', async () => {
    const form = extractTmlWebForm(SEARCH_PAGE_HTML);
    expect(form).not.toBeNull();
    if (form === null) return;
    expect(form.titleSelectName).toBe('ctl00$TemplateBody$TitleList');
    expect(form.findButtonName).toBe('ctl00$TemplateBody$btnFind');
    const body = buildTmlPostBody(form, {
      titleCodes: TX_TML_ELECTED_TITLE_CODES,
      clickFind: true,
    });
    const params = new URLSearchParams(body);
    expect(params.getAll('ctl00$TemplateBody$TitleList')).toEqual([...TX_TML_ELECTED_TITLE_CODES]);
    expect(params.get('__VIEWSTATE')).toBe('STATE_0');
    expect(params.get('ctl00$TemplateBody$btnFind')).toBe('Find');

    const bucket = createMemoryBucket();
    const ctx = fixtureContext({
      bucket,
      fetcher: fakeFetcher(bucket, {}),
      now: new Date('2026-12-24T12:00:00.000Z'),
    });

    const requests: (string | undefined)[] = [];
    const responses = [
      SEARCH_PAGE_HTML,
      RESULT_PAGE_1_HTML, // after Find POST
      RESULT_PAGE_1_HTML, // after Sort$Hidden POST
      RESULT_PAGE_2_HTML, // after Next Page POST
    ];
    let idx = 0;

    const result = await readTexasTmlMunicipal(ctx, {
      fetchHtml: (url, formBody) => {
        requests.push(formBody);
        const html = responses[idx] ?? RESULT_PAGE_2_HTML;
        idx += 1;
        return Promise.resolve({ kind: 'ok', html, finalUrl: url });
      },
    });

    expect(requests).toHaveLength(4);
    expect(requests[0]).toBeUndefined();
    expect(requests[1]).toContain('AAAA');
    expect(requests[2]).toContain('Sort%24Hidden');
    expect(requests[3]).toContain('Next');

    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.directory).toBe(TX_TML_MUNICIPAL.key);
    expect(result.counts.documents).toBe(2);
    expect(result.counts.droppedContact).toBe(0);
    expect(result.rows).toHaveLength(7);
    expect(
      result.rows.map((r) => [r.unit.name, r.officeTitle, r.role, r.seat, r.holder?.full]),
    ).toEqual([
      ['Bee Cave', 'Council Member', 'Deputy Mayor Pro Tem', null, 'Samira Vance'],
      ['Brownsville', 'Commissioner', null, 'At-Large', 'Marcus Delgado'],
      ['Cedar Park', 'Council Member', 'Mayor Pro Tem', 'Place 2', 'Morgan Lee'],
      ['Cedar Park', 'Council Member', null, 'Place 4', 'Casey Patel, Jr.'],
      ['Cedar Park', 'Mayor', null, null, 'Alex Rivera'],
      ['El Paso', 'City Representative', null, 'District 3', 'Elena Ortiz'],
      ['Quintana', 'Alderman', null, 'Ward 1', 'Jordan Kim'],
    ]);

    // Verify no contact PII leaked anywhere in the final DirectoryRead.
    const serialized = JSON.stringify(result);
    expect(serialized).not.toMatch(/@example\.test|555-01|Cypress Creek|Main St|PO Box/);
  });

  it('returns format error on malformed HTML without an officials table', () => {
    expect(
      parseTmlOfficialsPages(['<html><body><p>Empty page</p></body></html>'], {
        sourceUrl: TX_TML_URL,
        readOn: READ_ON,
      }),
    ).toEqual({
      kind: 'format',
      directory: TX_TML_MUNICIPAL.key,
      url: TX_TML_URL,
    });
  });
});
