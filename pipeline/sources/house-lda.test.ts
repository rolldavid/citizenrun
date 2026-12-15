import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { looksPersonal } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { PipelineEnv } from '../env.ts';
import { makeFetcher, quietLogger } from '../lib/fetch/test-fakes.ts';
import { createRunContext } from '../lib/runner.ts';
import { storedZip } from '../lib/zip.fixtures.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import {
  HOUSE_LDA_FIRST_YEAR,
  HOUSE_LDA_FORMAT,
  HOUSE_LDA_LISTS,
  HouseLdaListChangedError,
  addLd2Report,
  latestLd203,
  latestLd2Quarter,
  ld203Halves,
  ld2JoinKey,
  ld2Quarters,
  parseLd203Xml,
  parseLd2Xml,
  parseLdList,
  refreshHouseLda,
} from './house-lda.ts';
import type { HouseLdaFormat, HouseLdaListEntry, Ld2Registrant } from './house-lda.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__', 'house-lda');
const FORMAT = HOUSE_LDA_FORMAT as HouseLdaFormat;
const MID_2026 = { year: 2026, period: 'MidYear' };

async function saved(name: string): Promise<string> {
  const { bytes } = await readSavedSample(join(FIXTURES, name));
  return Buffer.from(bytes).toString('utf8');
}

async function madeUp(name: string): Promise<string> {
  return readFile(join(FIXTURES, name), 'utf8');
}

/** An LD-2 report of fixture values with every element group the parser must skip. */
function fullLd2(
  ids: { houseID: string; senateID: string },
  signed: string,
  codes: string[],
): string {
  return `<?xml version="1.0" encoding="utf-8"?>
<LOBBYINGDISCLOSURE2>
  <organizationName>Fixture Registrant Group</organizationName>
  <prefix>MS.</prefix>
  <firstName>Fixture</firstName>
  <lastName>Lobbyist</lastName>
  <address1>123 Fixture St</address1>
  <city>Testville</city>
  <state>ZZ</state>
  <zip>00000</zip>
  <contactIntlPhone>919-555-0100</contactIntlPhone>
  <contactEmail>fixture@example.test</contactEmail>
  <clientName>Fixture Client</clientName>
  <senateID>${ids.senateID}</senateID>
  <houseID>${ids.houseID}</houseID>
  <income>10000.00</income>
  <printedName>Fixture Lobbyist</printedName>
  <signedDate>${signed}</signedDate>
  <alis>
${codes
  .map(
    (code) => `    <ali_info>
      <issueAreaCode>${code}</issueAreaCode>
      <specific_issues><description>Fixture issue text</description></specific_issues>
      <lobbyists>
        <lobbyist>
          <lobbyistFirstName>Fixture</lobbyistFirstName>
          <lobbyistLastName>Lobbyist</lobbyistLastName>
          <coveredPosition>Fixture position</coveredPosition>
        </lobbyist>
      </lobbyists>
    </ali_info>`,
  )
  .join('\n')}
  </alis>
</LOBBYINGDISCLOSURE2>
`;
}

function entry(list: 'LD' | 'LC', fileName: string): HouseLdaListEntry {
  const [year = '0', period = ''] = fileName.split('_');
  return { list, fileName, url: `https://example.test/${fileName}`, year: Number(year), period };
}

const ORG_FILES = [
  'ld203-org-701291235.xml',
  'ld203-org-701302124.xml',
  'ld203-org-701310213.xml',
] as const;
const LD2_FILES = ['ld2-301890185.xml', 'ld2-301917261.xml'] as const;

/** Every parse of every fixture, the made-up ones included, as one read. */
async function wholeRead(): Promise<unknown> {
  const ld203 = [];
  for (const file of [...ORG_FILES, 'zz-ld203-lobbyist.xml']) {
    const xml = file.startsWith('zz-') ? await madeUp(file) : await saved(file);
    ld203.push(parseLd203Xml(xml, FORMAT, { filingId: file, ...MID_2026 }));
  }
  const registrants = new Map<string, Ld2Registrant>();
  const reports = [
    ...(await Promise.all(LD2_FILES.map(saved))),
    fullLd2({ houseID: '400990007', senateID: '400990-7' }, '8/1/2026 9:00:00 AM', ['TAX', 'HCR']),
  ].map((xml) => parseLd2Xml(xml, FORMAT));
  for (const report of reports) {
    if (report !== null) {
      addLd2Report(registrants, report);
    }
  }
  return { ld203, reports, registrants: [...registrants] };
}

function strings(value: unknown): string[] {
  if (typeof value === 'string') {
    return [value];
  }
  if (Array.isArray(value)) {
    return value.flatMap(strings);
  }
  if (typeof value === 'object' && value !== null) {
    return Object.entries(value).flatMap(([key, inner]) => [key, ...strings(inner)]);
  }
  return [];
}

describe('house-lda lists', () => {
  it('the stored lists LdSearchPastFilings.json and LcSearchPastFilings.json parse with HOUSE_LDA_FORMAT', async () => {
    const ld = parseLdList(JSON.parse(await saved('LdSearchPastFilings.json')), 'LD', FORMAT);
    const lc = parseLdList(JSON.parse(await saved('LcSearchPastFilings.json')), 'LC', FORMAT);
    expect(ld).toHaveLength(113);
    expect(lc).toHaveLength(38);
    expect(
      ld.every((e) => e.url === `https://disclosurespreview.house.gov/data/LD/${e.fileName}`),
    ).toBe(true);
    expect(
      lc.every((e) => e.url === `https://disclosurespreview.house.gov/data/LC/${e.fileName}`),
    ).toBe(true);
    expect(lc.find((e) => e.fileName === '2026_MidYear_XML.zip')).toMatchObject({
      list: 'LC',
      year: 2026,
      period: 'MidYear',
    });
  });

  it('the two lists parse and latestLd203 and latestLd2Quarter pick the newest half-year and quarter and never a registrations zip', async () => {
    const ld = parseLdList(JSON.parse(await saved('LdSearchPastFilings.json')), 'LD', FORMAT);
    const lc = parseLdList(JSON.parse(await saved('LcSearchPastFilings.json')), 'LC', FORMAT);
    expect(latestLd203(lc, FORMAT)?.fileName).toBe('2026_YearEnd_XML.zip');
    expect(latestLd2Quarter(ld)?.fileName).toBe('2026_4thQuarter_XML.zip');
    // A registrations zip of a later year, and an LD-203 list entry, are never the quarter.
    expect(
      latestLd2Quarter([
        entry('LD', '2027_Registrations_XML.zip'),
        entry('LD', '2026_1stQuarter_XML.zip'),
        entry('LD', '2026_3rdQuarter_XML.zip'),
        entry('LC', '2027_MidYear_XML.zip'),
      ])?.fileName,
    ).toBe('2026_3rdQuarter_XML.zip');
    expect(latestLd2Quarter([entry('LD', '2027_Registrations_XML.zip')])).toBeNull();
    // A year with only its mid-year half takes that half; the later half wins within a year.
    expect(
      latestLd203(
        [entry('LC', '2026_YearEnd_XML.zip'), entry('LC', '2027_MidYear_XML.zip')],
        FORMAT,
      )?.fileName,
    ).toBe('2027_MidYear_XML.zip');
    expect(
      latestLd203(
        [entry('LC', '2027_YearEnd_XML.zip'), entry('LC', '2027_MidYear_XML.zip')],
        FORMAT,
      )?.fileName,
    ).toBe('2027_YearEnd_XML.zip');
    expect(latestLd203([entry('LD', '2027_MidYear_XML.zip')], FORMAT)).toBeNull();
  });

  it('a list whose shape changed fails with house_lda_list_changed and returns nulls', async () => {
    const changed = [
      [{ name: '2026 MidYear XML', file: '2026_MidYear_XML.zip', size: 1 }],
      [{ title: '2026 MidYear XML', zip: '2026_MidYear_XML.zip' }],
      [{ name: '2026 MidYear XML', file: 'midyear.zip' }],
      { files: [] },
      [],
    ];
    for (const json of changed) {
      expect(() => parseLdList(json, 'LC', FORMAT)).toThrow(HouseLdaListChangedError);
    }
    try {
      parseLdList(changed[0], 'LD', FORMAT);
    } catch (error) {
      expect((error as HouseLdaListChangedError).code).toBe('house_lda_list_changed');
    }
    const made = await makeFetcher({
      handler: (_req, url) =>
        url.pathname === '/robots.txt'
          ? { status: 404, body: 'not found' }
          : {
              status: 200,
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify(changed[1]),
            },
    });
    const env = { LOG_LEVEL: 'error', PIPELINE_RUN_ID: 'lda-shape', isCi: false } as PipelineEnv;
    const ctx = createRunContext({
      env,
      now: new Date('2026-12-10T12:00:00.000Z'),
      bucket: made.bucket,
      fetcher: made.fetcher,
      log: quietLogger(),
    });
    const read = await refreshHouseLda(ctx, FORMAT);
    expect(read).toEqual({
      ld203: null,
      ld2: null,
      dataset: null,
      faults: ['house_lda_list_changed:LC', 'house_lda_list_changed:LD'],
    });
    // Only the two lists were asked for: no zip of a list that failed.
    expect(
      made.transport.requests
        .filter((r) => r.path !== '/robots.txt')
        .map((r) => r.url)
        .sort(),
    ).toEqual([HOUSE_LDA_LISTS.LC, HOUSE_LDA_LISTS.LD]);
  });
});

describe('house-lda reports', () => {
  it('an organisation report gives its filing id, registrant ids, organisation name and PAC names', async () => {
    expect(
      parseLd203Xml(await saved('ld203-org-701310213.xml'), FORMAT, {
        filingId: '701310213',
        ...MID_2026,
      }),
    ).toEqual({
      filingId: '701310213',
      houseRegId: '34975',
      senateRegId: '54073',
      organisationName: 'AstraZeneca Pharmaceuticals, LP',
      pacNames: ['Zeneca Inc Political Action Committee AZPAC', 'ALEXION PHARMACEUTICALS INC PAC'],
      year: 2026,
      period: 'MidYear',
    });
    expect(
      parseLd203Xml(await saved('ld203-org-701291235.xml'), FORMAT, {
        filingId: '701291235',
        ...MID_2026,
      }),
    ).toMatchObject({
      houseRegId: '31866',
      senateRegId: '12391',
      organisationName: 'Distilled Spirits Council of the U.S., Inc.',
      pacNames: ['Distilled Spirits Council of the United States Inc PAC'],
    });
    // A filer type that is neither L nor O, and an O report with no organisation name, are other.
    const other = (await saved('ld203-org-701302124.xml')).replace(
      '<filerType>O<',
      '<filerType>X<',
    );
    expect(parseLd203Xml(other, FORMAT, { filingId: '1', ...MID_2026 })).toBe('other');
    const unnamed = (await saved('ld203-org-701302124.xml')).replace(
      /<organizationName>[^<]*<\/organizationName>/,
      '<organizationName></organizationName>',
    );
    expect(parseLd203Xml(unnamed, FORMAT, { filingId: '1', ...MID_2026 })).toBe('other');
  });

  it("an individual lobbyist's report is skipped whole: parseLd203Xml returns lobbyist and nothing of it appears in any output", async () => {
    const xml = await madeUp('zz-ld203-lobbyist.xml');
    expect(parseLd203Xml(xml, FORMAT, { filingId: 'zz', ...MID_2026 })).toBe('lobbyist');
    // The filer type is read before the document is parsed: nothing after it is looked at.
    const cut = `${xml.slice(0, xml.indexOf('</filerType>') + '</filerType>'.length)}<broken`;
    expect(parseLd203Xml(cut, FORMAT, { filingId: 'zz', ...MID_2026 })).toBe('lobbyist');
    const text = JSON.stringify(await wholeRead());
    for (const value of [
      'Fixture Lobbyist',
      'Lobbyist',
      'Fixture Prefix',
      '123 Fixture St',
      'Testville',
      'Fixture Lobbying Firm',
    ]) {
      expect(text).not.toContain(value);
    }
  });

  it("an LD-2 report gives the registrant's ids, name and issue codes and no lobbyist or contact value", async () => {
    expect(parseLd2Xml(await saved('ld2-301917261.xml'), FORMAT)).toEqual({
      houseRegId: '31866',
      senateRegId: '12391',
      registrantName: 'Distilled Spirits Council of the U.S., Inc.',
      filingDate: '2026-10-20T09:32:17',
      issueCodes: ['ADV', 'ALC', 'BUD', 'CSP', 'GOV', 'TAX', 'TRD'],
    });
    const made = parseLd2Xml(
      fullLd2({ houseID: '400990007', senateID: '400990-7' }, '8/1/2026 12:05:09 PM', [
        'tax',
        'HCR',
        'TAX',
        'XX',
      ]),
      FORMAT,
    );
    expect(made).toEqual({
      houseRegId: '40099',
      senateRegId: '400990',
      registrantName: 'Fixture Registrant Group',
      filingDate: '2026-08-01T12:05:09',
      issueCodes: ['HCR', 'TAX'],
    });
    const text = JSON.stringify(made);
    for (const value of [
      'Lobbyist',
      '123 Fixture St',
      'Testville',
      '555',
      'example.test',
      'Fixture Client',
      'Fixture issue text',
    ]) {
      expect(text).not.toContain(value);
    }
    // An LD-203 document is not an LD-2 report, nor is one without a readable date.
    expect(parseLd2Xml(await saved('ld203-org-701291235.xml'), FORMAT)).toBeNull();
    expect(
      parseLd2Xml(fullLd2({ houseID: '400990007', senateID: '' }, 'yesterday', []), FORMAT),
    ).toBeNull();
  });

  it('the LD-2 join uses the House id, and the Senate registrant id before the hyphen when the House id is absent', async () => {
    const real = parseLd2Xml(await saved('ld2-301917261.xml'), FORMAT) as Ld2Registrant;
    // The LD-2 House id is the House registrant id followed by a four-digit client id.
    expect(ld2JoinKey(real)).toBe('house:31866');
    const senateOnly = parseLd2Xml(
      fullLd2({ houseID: '', senateID: '48691-137' }, '8/1/2026 9:00:00 AM', ['TAX']),
      FORMAT,
    ) as Ld2Registrant;
    expect(senateOnly.houseRegId).toBeNull();
    expect(ld2JoinKey(senateOnly)).toBe('senate:48691');
    expect(ld2JoinKey({ houseRegId: null, senateRegId: null })).toBeNull();

    // Reports of one key: the newest report's name and date, the union of the codes.
    const registrants = new Map<string, Ld2Registrant>();
    const older = parseLd2Xml(await saved('ld2-301890185.xml'), FORMAT) as Ld2Registrant;
    addLd2Report(registrants, real);
    addLd2Report(registrants, {
      ...older,
      registrantName: 'Fixture Former Name',
      issueCodes: ['AAA'],
    });
    expect(registrants.get('house:31866')).toEqual({
      ...real,
      issueCodes: ['AAA', 'ADV', 'ALC', 'BUD', 'CSP', 'GOV', 'TAX', 'TRD'],
    });
    addLd2Report(registrants, senateOnly);
    expect([...registrants.keys()]).toEqual(['house:31866', 'senate:48691']);
  });

  it('no street-address, phone or email pattern appears in any output', async () => {
    const values = strings(await wholeRead());
    expect(values.length).toBeGreaterThan(20);
    expect(values.filter(looksPersonal)).toEqual([]);
    // The made-up inputs do hold those patterns, so the case would see one that leaked.
    expect(looksPersonal(fullLd2({ houseID: '1', senateID: '1' }, '', []))).toBe(true);
    expect(looksPersonal(await madeUp('zz-ld203-lobbyist.xml'))).toBe(true);
  });
});

describe('house-lda from 2018', () => {
  it('the LD-2 list fixture from 2017 to 2026 selects the 2018 to 2026 entries', async () => {
    const fromFixture = async (list: 'LD' | 'LC', file: string) =>
      parseLdList(JSON.parse(await saved(file)), list, FORMAT).filter((e) => e.year >= 2017);
    const ld = await fromFixture('LD', 'LdSearchPastFilings.json');
    const lc = await fromFixture('LC', 'LcSearchPastFilings.json');
    // The cut lists hold 2017's quarters and halves and the registrations zips.
    expect(ld.some((e) => e.fileName === '2017_4thQuarter_XML.zip')).toBe(true);
    expect(ld.some((e) => e.fileName === '2018_Registrations_XML.zip')).toBe(true);
    expect(lc.some((e) => e.fileName === '2017_YearEnd_XML.zip')).toBe(true);
    expect(HOUSE_LDA_FIRST_YEAR).toBe(2018);

    const quarters = ld2Quarters(ld);
    expect(quarters).toHaveLength(36);
    expect(quarters.map((e) => e.fileName)).toEqual(
      Array.from({ length: 9 }, (_, i) => 2018 + i).flatMap((year) =>
        ['1st', '2nd', '3rd', '4th'].map((q) => `${String(year)}_${q}Quarter_XML.zip`),
      ),
    );
    const halves = ld203Halves(lc, FORMAT);
    expect(halves).toHaveLength(18);
    expect(halves[0]?.fileName).toBe('2018_MidYear_XML.zip');
    expect(halves.at(-1)?.fileName).toBe('2026_YearEnd_XML.zip');
    expect(halves.every((e) => e.year >= 2018 && e.list === 'LC')).toBe(true);
    // The newest of each is the zip latestLd203 and latestLd2Quarter choose.
    expect(quarters.at(-1)).toEqual(latestLd2Quarter(ld));
    expect(halves.at(-1)).toEqual(latestLd203(lc, FORMAT));
    // A file listed twice counts once; another floor can be given.
    expect(ld2Quarters([...ld, ...ld], 2026)).toHaveLength(4);
    expect(ld203Halves([...lc, ...lc], FORMAT, 2026)).toHaveLength(2);
  });

  /** A House Clerk serving the given lists and zips by path; anything else is a 404. */
  async function clerkRead(files: Readonly<Record<string, Uint8Array | string>>) {
    const made = await makeFetcher({
      handler: (_req, url) => {
        const body = files[url.pathname];
        if (body === undefined) return { status: 404, body: 'not found' };
        return {
          status: 200,
          headers: {
            'content-type': url.pathname.endsWith('.json') ? 'application/json' : 'application/zip',
            'last-modified': 'Mon, 07 Dec 2026 06:05:54 GMT',
          },
          body,
        };
      },
    });
    const env = { LOG_LEVEL: 'error', PIPELINE_RUN_ID: 'lda-2018', isCi: false } as PipelineEnv;
    const ctx = createRunContext({
      env,
      now: new Date('2026-12-14T12:00:00.000Z'),
      bucket: made.bucket,
      fetcher: made.fetcher,
      log: quietLogger(),
    });
    const read = await refreshHouseLda(ctx, FORMAT);
    const asked = made.transport.requests
      .filter((r) => r.path !== '/robots.txt')
      .map((r) => r.path)
      .sort();
    return { read, asked };
  }

  const list = (files: string[]): string =>
    JSON.stringify(files.map((file) => ({ name: file.replace(/_/g, ' '), file })));

  async function ld203Zip(): Promise<Buffer> {
    return storedZip([
      { name: '701291235.xml', data: Buffer.from(await saved('ld203-org-701291235.xml')) },
      { name: '799999999.xml', data: Buffer.from(await madeUp('zz-ld203-lobbyist.xml')) },
    ]);
  }

  async function ld2Zip(): Promise<Buffer> {
    return storedZip([
      { name: '301917261.xml', data: Buffer.from(await saved('ld2-301917261.xml')) },
    ]);
  }

  it('every half-year and quarter from 2018 is read, the newest quarter gives the registrants and no 2017 zip is asked for', async () => {
    const lc = await ld203Zip();
    const older = storedZip([
      {
        name: '300000001.xml',
        data: Buffer.from(
          fullLd2({ houseID: '318660001', senateID: '12391-1' }, '4/20/2018 9:00:00 AM', ['HCR']),
        ),
      },
    ]);
    const { read, asked } = await clerkRead({
      '/data/LC/LcSearchPastFilings.json': list([
        '2017_YearEnd_XML.zip',
        '2018_MidYear_XML.zip',
        '2026_MidYear_XML.zip',
      ]),
      '/data/LD/LdSearchPastFilings.json': list([
        '2017_4thQuarter_XML.zip',
        '2018_1stQuarter_XML.zip',
        '2026_4thQuarter_XML.zip',
        '2027_Registrations_XML.zip',
      ]),
      '/data/LC/2017_YearEnd_XML.zip': lc,
      '/data/LC/2018_MidYear_XML.zip': lc,
      '/data/LC/2026_MidYear_XML.zip': lc,
      '/data/LD/2017_4thQuarter_XML.zip': older,
      '/data/LD/2018_1stQuarter_XML.zip': older,
      '/data/LD/2026_4thQuarter_XML.zip': await ld2Zip(),
    });
    expect(read.faults).toEqual([]);
    expect(asked).toEqual([
      '/data/LC/2018_MidYear_XML.zip',
      '/data/LC/2026_MidYear_XML.zip',
      '/data/LC/LcSearchPastFilings.json',
      '/data/LD/2018_1stQuarter_XML.zip',
      '/data/LD/2026_4thQuarter_XML.zip',
      '/data/LD/LdSearchPastFilings.json',
    ]);
    // Each half's organisation reports, with that half's year and period, oldest first.
    expect(read.ld203?.entry.fileName).toBe('2026_MidYear_XML.zip');
    expect(read.ld203?.halves.map((h) => h.entry.fileName)).toEqual([
      '2018_MidYear_XML.zip',
      '2026_MidYear_XML.zip',
    ]);
    expect(read.ld203?.reports.map((r) => [r.filingId, r.year, r.period])).toEqual([
      ['701291235', 2018, 'MidYear'],
      ['701291235', 2026, 'MidYear'],
    ]);
    expect(read.ld203?.lobbyistReportsSkipped).toBe(2);
    // The registrants are the newest quarter's; every quarter is kept beside them.
    expect(read.ld2?.entry.fileName).toBe('2026_4thQuarter_XML.zip');
    expect(read.ld2?.registrants.get('house:31866')?.issueCodes).toEqual([
      'ADV',
      'ALC',
      'BUD',
      'CSP',
      'GOV',
      'TAX',
      'TRD',
    ]);
    expect(read.ld2?.quarters.map((q) => q.entry.fileName)).toEqual([
      '2018_1stQuarter_XML.zip',
      '2026_4thQuarter_XML.zip',
    ]);
    expect(read.ld2?.quarters[0]?.registrants.get('house:31866')).toEqual({
      houseRegId: '31866',
      senateRegId: '12391',
      registrantName: 'Fixture Registrant Group',
      filingDate: '2018-04-20T09:00:00',
      issueCodes: ['HCR'],
    });
    expect(read.ld2?.quarters[1]?.registrants).toBe(read.ld2?.registrants);
  });

  it('an older zip that fails is a fault naming its file and the rest is read; a newest zip that fails leaves its half null and nothing older is asked for', async () => {
    const lc = await ld203Zip();
    const ld2 = await ld2Zip();
    const lists = {
      '/data/LC/LcSearchPastFilings.json': list(['2018_MidYear_XML.zip', '2026_MidYear_XML.zip']),
      '/data/LD/LdSearchPastFilings.json': list([
        '2018_1stQuarter_XML.zip',
        '2026_4thQuarter_XML.zip',
      ]),
    };
    const olderMissing = await clerkRead({
      ...lists,
      '/data/LC/2026_MidYear_XML.zip': lc,
      '/data/LD/2026_4thQuarter_XML.zip': ld2,
    });
    expect(olderMissing.read.faults).toEqual([
      'house_lda_zip_failed:ld203:2018_MidYear_XML.zip:http_status',
      'house_lda_zip_failed:ld2:2018_1stQuarter_XML.zip:http_status',
    ]);
    expect(olderMissing.read.ld203?.halves.map((h) => h.entry.fileName)).toEqual([
      '2026_MidYear_XML.zip',
    ]);
    expect(olderMissing.read.ld2?.quarters).toHaveLength(1);

    const newestMissing = await clerkRead({
      ...lists,
      '/data/LC/2018_MidYear_XML.zip': lc,
      '/data/LD/2018_1stQuarter_XML.zip': ld2,
    });
    expect(newestMissing.read.ld203).toBeNull();
    expect(newestMissing.read.ld2).toBeNull();
    expect(newestMissing.read.dataset).toBeNull();
    expect(newestMissing.read.faults).toEqual([
      'house_lda_zip_failed:ld203:2026_MidYear_XML.zip:http_status',
      'house_lda_zip_failed:ld2:2026_4thQuarter_XML.zip:http_status',
    ]);
    expect(newestMissing.asked.filter((path) => path.includes('2018_'))).toEqual([]);
  });
});
