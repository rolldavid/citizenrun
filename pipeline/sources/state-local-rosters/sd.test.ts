import { BJurisdictionSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import {
  SD_COMMISSIONER_STOP,
  SD_MANUAL,
  SD_MANUAL_AS_OF,
  inSouthDakotaManualPeriod,
  readSouthDakotaManual,
  readSouthDakotaPages,
  southDakotaOfficeTitle,
  southDakotaRoleStop,
  splitSouthDakotaCommissionerNames,
} from './sd.ts';
import type { PdfItem } from './va.ts';

const day = '2026-12-17';
const item = (x: number, y: number, str: string): PdfItem => ({ x, y, str, width: 10 });
function pages() {
  const doc: PdfItem[][] = Array.from({ length: 388 }, () => []);
  doc[324] = [
    item(153, 566, 'County Officials'),
    item(87, 544, 'Aurora County'),
    item(36, 507, 'Commissioners:'),
    item(93, 507, 'Robin Sample, Casey Example'),
    item(36, 488, 'Auditor:'),
    item(70, 488, 'Alex Example'),
    item(234, 488, 'Sheriff:'),
    item(266, 488, 'Jordan Example, Jr.'),
    item(284, 544, 'Fixture County'),
    item(36, 479, 'States Attorney:'),
    item(96, 479, 'Casey Example'),
    item(36, 470, 'Treasurer:'),
    item(77, 470, 'Pat Sample'),
    item(36, 461, 'Register of Deeds:'),
    item(102, 461, 'Pat Sample'),
    item(36, 451, 'Finance Officer:'),
    item(112, 451, 'Drew Sample'),
    item(87, 423, 'Todd County'),
    item(36, 368, 'Auditor:'),
    item(70, 368, 'Taylor Example'),
  ];
  for (let i = 0; i < 62; i++) {
    const left = i % 8 < 4 ? 36 : 234;
    const county =
      'Sample' + String.fromCharCode(65 + Math.floor(i / 26), 65 + (i % 26)) + ' County';
    const y = 575 - 120 * (i % 4);
    doc[325 + Math.floor(i / 8)]?.push(
      item(left + 45, y, county),
      item(left, y - 45, 'Coroner:'),
      item(left + 37, y - 45, 'Alex Sample'),
    );
  }
  doc[332]?.push(
    item(285, 333, 'Ziebach County'),
    item(234, 306, 'Commissioners'),
    item(287, 306, ':'),
    item(295, 306, 'Jr. Sample, Jordan Example, Jr.,'),
    item(234, 297, 'Taylor Sample'),
    item(234, 288, 'Treasurer:'),
    item(275, 288, 'Robin Sample'),
  );
  return doc;
}

describe('South Dakota Blue Book', () => {
  it('reads independent columns, county commissioners (including suffixes and leading Jr.), and excludes contracts and combined roles', () => {
    const result = readSouthDakotaPages(pages(), day);
    if (result.kind !== 'ok') throw Error('Missing directory');
    const saved = result.rows.map(directoryHolderOf);
    // 66 single-seat row officers + 2 Aurora commissioners + 3 Ziebach commissioners = 71 rows.
    expect(saved).toHaveLength(71);
    expect(saved.slice(0, 5)).toMatchObject([
      {
        unit_name: 'Aurora County',
        office_title: 'Auditor',
        name: 'Alex Example',
        quote: 'Auditor: Alex Example',
        as_of: SD_MANUAL_AS_OF,
      },
      { unit_name: 'Aurora County', office_title: 'States Attorney', name: 'Casey Example' },
      {
        unit_name: 'Aurora County',
        office_title: 'Commissioner',
        name: 'Robin Sample',
        quote: 'Commissioners: Robin Sample, Casey Example',
        as_of: SD_MANUAL_AS_OF,
      },
      {
        unit_name: 'Aurora County',
        office_title: 'Commissioner',
        name: 'Casey Example',
      },
      {
        unit_name: 'Fixture County',
        office_title: 'Sheriff',
        name: 'Jordan Example, Jr.',
        source_url: SD_MANUAL.url + '#page=325',
      },
    ]);
    const ziebachCommissioners = saved.filter(
      (row) => row?.unit_name === 'Ziebach County' && row.office_title === 'Commissioner',
    );
    expect(ziebachCommissioners.map((row) => row?.name)).toEqual([
      'Jr. Sample',
      'Jordan Example, Jr.',
      'Taylor Sample',
    ]);
    expect(saved.at(-1)).toMatchObject({
      unit_name: 'Ziebach County',
      office_title: 'Commissioner',
      source_url: SD_MANUAL.url + '#page=333',
    });
    expect(result.counts.unread).toBe(3);
    expect(
      result.rows.every(
        (row) =>
          row.termStart === null &&
          row.termEnd === null &&
          row.selection === null &&
          row.asOf === SD_MANUAL_AS_OF,
      ),
    ).toBe(true);
  });
  it('splits commissioner lists without misreading leading Jr. as a suffix or splitting trailing Jr.', () => {
    expect(splitSouthDakotaCommissionerNames('Jr. Sample, Vernon Example, Wesley Sample')).toEqual([
      'Jr. Sample',
      'Vernon Example',
      'Wesley Sample',
    ]);
    expect(splitSouthDakotaCommissionerNames('Vernon Example, Jr. Sample, Wesley Sample')).toEqual([
      'Vernon Example',
      'Jr. Sample',
      'Wesley Sample',
    ]);
    expect(
      splitSouthDakotaCommissionerNames(': Alex Example, Jr., Pat Sample, Drew Example, III'),
    ).toEqual(['Alex Example, Jr.', 'Pat Sample', 'Drew Example, III']);
  });
  it('uses only exact titles and holds conflicting evidence', () => {
    expect(southDakotaOfficeTitle('Fixture County', 'States Attorney')).toBe(
      "Fixture County State's Attorney",
    );
    expect(southDakotaOfficeTitle('Fixture County', 'Commissioner')).toBe(
      'Fixture County Board of Commissioners',
    );
    expect(southDakotaOfficeTitle('Oglala Lakota County', 'Commissioner')).toBe(
      'Oglala Lakota County Board of Commissioners',
    );
    expect(southDakotaOfficeTitle('Fixture County', 'Finance Officer')).toBeNull();
    expect(southDakotaOfficeTitle('Fixture County', 'Corner')).toBeNull();
    expect(southDakotaOfficeTitle('Minnehaha County', 'Sheriff')).toBeNull();
    expect(southDakotaOfficeTitle('Clay County', 'Register of Deeds')).toBeNull();
    expect(southDakotaOfficeTitle('Oglala Lakota County', 'Treasurer')).toBeNull();
    expect(southDakotaOfficeTitle('Todd County', 'Auditor')).toBeNull();
  });
  it('drops individual unsafe or ambiguous cells and rejects incomplete pages or duplicate offices', () => {
    for (const text of [
      'Vacant Office',
      'Taylor Sample 555',
      'Robin Sample @invalid',
      'Alex Sample, Pat Example',
      'Interim Officer',
      'Sample',
    ]) {
      const doc = pages();
      doc[324]?.push(item(36, 447, 'Sheriff:'), item(70, 447, text));
      const res = readSouthDakotaPages(doc, day);
      expect(res.kind).toBe('ok');
      if (res.kind === 'ok') {
        expect(
          res.rows.some((r) => r.unit.name === 'Aurora County' && r.officeTitle === 'Sheriff'),
        ).toBe(false);
        expect(res.counts.unread).toBe(4);
      }
    }
    const doc = pages();
    doc[324]?.push(item(36, 447, 'Auditor:'), item(70, 447, 'Casey Example'));
    expect(readSouthDakotaPages(doc, day).kind).toBe('format');
    doc[324] = [];
    expect(readSouthDakotaPages(doc, day).kind).toBe('format');
    expect(readSouthDakotaPages(pages().slice(0, 332), day).kind).toBe('format');
  });
  it('stops before the next term and rejects a revised file even during the covered period', async () => {
    expect(inSouthDakotaManualPeriod('2025-12-01')).toBe(false);
    expect(inSouthDakotaManualPeriod('2025-12-02')).toBe(true);
    expect(inSouthDakotaManualPeriod('2027-01-03', 'Sheriff')).toBe(true);
    expect(inSouthDakotaManualPeriod('2027-01-04', 'Sheriff')).toBe(false);
    expect(southDakotaRoleStop('Commissioner')).toBe(SD_COMMISSIONER_STOP);
    expect(inSouthDakotaManualPeriod('2027-01-04', 'Commissioner')).toBe(true);
    expect(inSouthDakotaManualPeriod('2027-01-05', 'Commissioner')).toBe(false);
    expect(inSouthDakotaManualPeriod('2027-02-28', 'Auditor')).toBe(true);
    expect(inSouthDakotaManualPeriod('2027-03-01', 'Auditor')).toBe(false);
    expect(southDakotaRoleStop('Treasurer')).toBe('2028-12-31');
    expect(southDakotaRoleStop('States Attorney')).toBe('2028-12-31');
    expect(southDakotaRoleStop("State's Attorney")).toBe('2028-12-31');
    expect(southDakotaRoleStop('Coroner')).toBe('2028-12-31');
    expect(inSouthDakotaManualPeriod('2028-12-31', 'Treasurer')).toBe(true);
    expect(inSouthDakotaManualPeriod('2029-01-01', 'Treasurer')).toBe(false);
    expect(inSouthDakotaManualPeriod('2028-12-31')).toBe(true);
    expect(inSouthDakotaManualPeriod('2029-01-01')).toBe(false);
    // Reading on 2027-01-05 (inside Sheriff and Commissioner 60-day holds) keeps all 71 rows.
    const jan5 = readSouthDakotaPages(pages(), '2027-01-05');
    expect(jan5.kind).toBe('ok');
    if (jan5.kind === 'ok') {
      expect(jan5.rows).toHaveLength(71);
    }
    // On 2027-03-06 (after Sheriff and Commissioner 60-day holds expire), Auditor remains held through 2027-04-29.
    const mar6 = readSouthDakotaPages(pages(), '2027-03-06');
    expect(mar6.kind).toBe('ok');
    if (mar6.kind === 'ok') {
      expect(mar6.rows.some((r) => r.officeTitle === 'Sheriff')).toBe(false);
      expect(mar6.rows.some((r) => r.officeTitle === 'Commissioner')).toBe(false);
      expect(mar6.rows.some((r) => r.officeTitle === 'Auditor')).toBe(true);
      expect(mar6.rows).toHaveLength(65);
    }
    // On 2027-04-30 (day 61 after Auditor's 2027-02-28 end), only 2024-cycle officers remain.
    const apr30 = readSouthDakotaPages(pages(), '2027-04-30');
    expect(apr30.kind).toBe('ok');
    if (apr30.kind === 'ok') {
      expect(
        apr30.rows.every(
          (r) =>
            r.officeTitle === 'Treasurer' ||
            r.officeTitle === 'States Attorney' ||
            r.officeTitle === 'Coroner',
        ),
      ).toBe(true);
      expect(apr30.rows).toHaveLength(64);
    }
    expect(readSouthDakotaPages(pages(), '2029-01-01').kind).toBe('format');
    expect((await readSouthDakotaManual({ today: '2029-01-01' } as RunContext)).kind).toBe(
      'not_found',
    );
    const ctx = {
      today: day,
      log: { info: () => undefined, warn: () => undefined },
      fetcher: {
        fetch: () => Promise.resolve({ kind: 'ok', finalUrl: SD_MANUAL.url, cacheKey: 'fixture' }),
      },
      bucket: { getBytes: () => Promise.resolve(new Uint8Array([1])) },
    } as unknown as RunContext;
    expect((await readSouthDakotaManual(ctx)).kind).toBe('format');
    // Serving a valid PDF one byte longer (changed sha256) passes when form and counts hold.
    const run = (bytes: Uint8Array) =>
      readSouthDakotaManual(
        {
          today: day,
          log: { info: () => undefined, warn: () => undefined },
          fetcher: {
            fetch: () =>
              Promise.resolve({ kind: 'ok', finalUrl: SD_MANUAL.url, cacheKey: 'fixture' }),
          },
          bucket: { getBytes: () => Promise.resolve(bytes) },
        } as unknown as RunContext,
        () => Promise.resolve(pages()),
      );
    const base = await run(new TextEncoder().encode('%PDF-1.7-sd'));
    const longer = await run(new TextEncoder().encode('%PDF-1.7-sd\n'));
    expect(base.kind).toBe('ok');
    expect(longer.kind).toBe('ok');
    if (base.kind === 'ok' && longer.kind === 'ok') {
      expect(longer.rows).toHaveLength(71);
      expect(longer.rows).toEqual(base.rows);
    }
  });
});

it('keeps directory evidence on the exact single seat and expires cached rows', () => {
  const read = readSouthDakotaPages(pages(), day);
  if (read.kind !== 'ok' || !read.rows[0]) throw Error('Invalid fixture');
  const saved = directoryHolderOf(read.rows[0]);
  if (!saved) throw Error('Invalid holder');
  const jurisdiction = BJurisdictionSchema.parse({
    state: 'SD',
    kind: 'county',
    name: 'Aurora County',
    source_key: 'census:990001',
    census_id: '990001',
    parent_key: null,
    population: null,
    website: null,
    timezone: null,
    budget_cents: null,
    budget_year: null,
    census_active: true,
    label_lng: null,
    label_lat: null,
    field_meta: {},
  });
  const office = {
    slug: 'fixture-office',
    jurisdictionKey: jurisdiction.source_key,
    officeTypeId: 'county-row-other',
    seats: 1,
    label: null,
  };
  const input = {
    units: [jurisdiction],
    rows: [saved],
    offices: [office],
    records: new Map([[office.slug, { title: 'Aurora County Auditor', placeholder: false }]]),
    checkedAt: day + 'T00:00:00Z',
    today: day,
  };
  expect(placeDirectoryRows(input).holdings.map((h) => h.officeKey)).toEqual([office.slug]);
  // Auditor stays current through 2027-02-28, held for 60 days past stop, and expires on 2027-04-30.
  expect(placeDirectoryRows({ ...input, today: '2027-02-28' }).holdings).toHaveLength(1);
  expect(placeDirectoryRows({ ...input, today: '2027-03-10' }).holdings[0]?.termEndedOn).toBe(
    '2027-02-28',
  );
  expect(placeDirectoryRows({ ...input, today: '2027-04-30' }).holdings).toEqual([]);
  // A fresh read on 2027-01-05 (inside Sheriff's 60-day hold) keeps Sheriff seated with termEndedOn = 2027-01-03.
  const jan5Read = readSouthDakotaPages(pages(), '2027-01-05');
  if (jan5Read.kind !== 'ok') throw Error('Expected ok SD read on 2027-01-05');
  const sheriffRow = jan5Read.rows.find((r) => r.officeTitle === 'Sheriff');
  const savedSheriff = sheriffRow ? directoryHolderOf(sheriffRow) : null;
  if (!savedSheriff) throw Error('Missing Sheriff row on 2027-01-05');
  const fixtureCounty = { ...jurisdiction, name: 'Fixture County', source_key: 'census:990002' };
  const sheriffOffice = {
    slug: 'fixture-sheriff-office',
    jurisdictionKey: fixtureCounty.source_key,
    officeTypeId: 'sheriff',
    seats: 1,
    label: null,
  };
  const sheriffInput = {
    units: [fixtureCounty],
    rows: [savedSheriff],
    offices: [sheriffOffice],
    records: new Map([
      [sheriffOffice.slug, { title: 'Fixture County Sheriff', placeholder: false }],
    ]),
    checkedAt: '2027-01-05T00:00:00Z',
    today: '2027-01-05',
  };
  const sheriffHeld = placeDirectoryRows(sheriffInput).holdings;
  expect(sheriffHeld).toHaveLength(1);
  expect(sheriffHeld[0]?.termEndedOn).toBe('2027-01-03');
  expect(placeDirectoryRows({ ...sheriffInput, today: '2027-03-05' }).holdings).toEqual([]);
  // 2024-cycle roles (States Attorney, Treasurer, Coroner) remain current without termEndedOn through 2028-12-31.
  const statesAttorneyRow = read.rows.find((r) => r.officeTitle === 'States Attorney');
  const savedSa = statesAttorneyRow ? directoryHolderOf(statesAttorneyRow) : null;
  if (!savedSa) throw Error('Missing States Attorney fixture');
  const saOffice = { ...office, slug: 'fixture-sa-office', officeTypeId: 'district-attorney' };
  const saInput = {
    ...input,
    rows: [savedSa],
    offices: [saOffice],
    records: new Map([
      [saOffice.slug, { title: "Aurora County State's Attorney", placeholder: false }],
    ]),
  };
  const saJan10 = placeDirectoryRows({ ...saInput, today: '2027-01-10' }).holdings;
  expect(saJan10).toHaveLength(1);
  expect(saJan10[0]?.termEndedOn).toBeUndefined();
  const saMar10 = placeDirectoryRows({ ...saInput, today: '2027-03-10' }).holdings;
  expect(saMar10).toHaveLength(1);
  expect(saMar10[0]?.termEndedOn).toBeUndefined();
  const saJan2029 = placeDirectoryRows({ ...saInput, today: '2029-01-10' }).holdings;
  expect(saJan2029).toHaveLength(1);
  expect(saJan2029[0]?.termEndedOn).toBe('2028-12-31');
  expect(placeDirectoryRows({ ...saInput, today: '2029-03-02' }).holdings).toEqual([]);
  expect(
    placeDirectoryRows({ ...input, rows: [{ ...saved, source_url: saved.source_url + 'x' }] })
      .holdings,
  ).toEqual([]);
  expect(placeDirectoryRows({ ...input, offices: [{ ...office, seats: 2 }] }).holdings).toEqual([]);
  expect(
    placeDirectoryRows({
      ...input,
      records: new Map([[office.slug, { title: 'Aurora County Auditor', placeholder: true }]]),
    }).holdings,
  ).toEqual([]);

  // County commissioners place cleanly onto multi-seat (3- or 5-seat) Board of Commissioners offices,
  // carry termEndedOn = 2027-01-04 from January 5 through the 60-day hold, and skip placeholder boards.
  const commRows = read.rows
    .filter((r) => r.unit.name === 'Aurora County' && r.officeTitle === 'Commissioner')
    .map(directoryHolderOf)
    .filter((r): r is NonNullable<typeof r> => r !== null);
  expect(commRows).toHaveLength(2);
  const boardOffice = {
    slug: 'aurora-county-board-of-commissioners',
    jurisdictionKey: jurisdiction.source_key,
    officeTypeId: 'county-commission',
    seats: 5,
    label: null,
  };
  const boardInput = {
    units: [jurisdiction],
    rows: commRows,
    offices: [boardOffice],
    records: new Map([
      [boardOffice.slug, { title: 'Aurora County Board of Commissioners', placeholder: false }],
    ]),
    checkedAt: day + 'T00:00:00Z',
    today: '2027-01-04',
  };
  const commJan4 = placeDirectoryRows(boardInput).holdings;
  expect(commJan4).toHaveLength(2);
  expect(
    commJan4.every((h) => h.officeKey === boardOffice.slug && h.termEndedOn === undefined),
  ).toBe(true);
  // Also places cleanly on a 3-seat board.
  expect(
    placeDirectoryRows({ ...boardInput, offices: [{ ...boardOffice, seats: 3 }] }).holdings,
  ).toHaveLength(2);
  // Unsized placeholder boards wait for board sizing.
  expect(
    placeDirectoryRows({
      ...boardInput,
      records: new Map([
        [boardOffice.slug, { title: 'Aurora County Board of Commissioners', placeholder: true }],
      ]),
    }).holdings,
  ).toEqual([]);
  // From 2027-01-05 (first Tuesday of Jan 2027), commissioners carry termEndedOn = 2027-01-04 during hold.
  const commJan5 = placeDirectoryRows({ ...boardInput, today: '2027-01-05' }).holdings;
  expect(commJan5).toHaveLength(2);
  expect(commJan5.every((h) => h.termEndedOn === '2027-01-04')).toBe(true);
  expect(placeDirectoryRows({ ...boardInput, today: '2027-03-06' }).holdings).toEqual([]);
});
