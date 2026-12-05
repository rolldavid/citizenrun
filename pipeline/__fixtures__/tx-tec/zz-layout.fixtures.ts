// A made-up layout, code table, parse context and file rows for the tx-tec reader tests. None of it is
// the Commission's: its column names, codes, filers and amounts are fixture values, written so the
// readers' rules can be tested before the real layout is read from a seeded copy of the zip. Every
// contact column holds the synthetic values of TC-17, and every treasurer column `Fixture Treasurer`.
import { storedZip } from '../../lib/zip.fixtures.ts';
import type { ParseContext } from '../../filings/types.ts';
import type { TxTecLayout, TxTecOfficeCode } from '../../sources/tx-tec.ts';

export const FIXTURE_ADDRESS = '123 Fixture St, Testville, ZZ 00000';
export const FIXTURE_PHONE = '555-0100';
export const FIXTURE_EMAIL = 'fixture@example.test';
export const FIXTURE_TREASURER = 'Fixture Treasurer';

const FILER_COLUMNS = [
  'fixtureFilerIdent',
  'fixtureFilerTypeCd',
  'fixtureFilerStatusCd',
  'fixtureFilerNameLast',
  'fixtureFilerNameFirst',
  'fixtureFilerNameMiddle',
  'fixtureFilerNameSuffix',
  'fixtureFilerStreetAddr',
  'fixtureFilerPhone',
  'fixtureFilerEmail',
  'fixtureHoldOfficeCd',
  'fixtureHoldOfficeDistrict',
  'fixtureHoldOfficePlace',
  'fixtureSeekOfficeCd',
  'fixtureSeekOfficeDistrict',
  'fixtureSeekOfficePlace',
  'fixtureSeekOfficeDescr',
  'fixturePartyCd',
  'fixtureTreasNameLast',
  'fixtureTreasNameFirst',
  'fixtureTreasStreetAddr',
  'fixtureTreasAppointedDt',
] as const;

const COVER_COLUMNS = [
  'fixtureReportIdent',
  'fixtureFilerIdent',
  'fixturePeriodEndDt',
  'fixtureReceivedDt',
  'fixtureContribsMaintainedAmount',
] as const;

export const FIXTURE_LAYOUT: TxTecLayout = {
  encoding: 'utf8',
  dateForm: 'yyyymmdd',
  filersFile: 'fixture_filers.csv',
  coversFile: 'fixture_cover.csv',
  filerColumns: FILER_COLUMNS,
  coverColumns: COVER_COLUMNS,
  filer: {
    ident: 'fixtureFilerIdent',
    type: 'fixtureFilerTypeCd',
    status: 'fixtureFilerStatusCd',
    nameLast: 'fixtureFilerNameLast',
    nameFirst: 'fixtureFilerNameFirst',
    nameMiddle: 'fixtureFilerNameMiddle',
    nameSuffix: 'fixtureFilerNameSuffix',
    heldOfficeCode: 'fixtureHoldOfficeCd',
    heldOfficeDistrict: 'fixtureHoldOfficeDistrict',
    heldOfficePlace: 'fixtureHoldOfficePlace',
    soughtOfficeCode: 'fixtureSeekOfficeCd',
    soughtOfficeDistrict: 'fixtureSeekOfficeDistrict',
    soughtOfficePlace: 'fixtureSeekOfficePlace',
    soughtOfficeDescription: 'fixtureSeekOfficeDescr',
    party: 'fixturePartyCd',
    appointedOn: 'fixtureTreasAppointedDt',
  },
  cover: {
    filerIdent: 'fixtureFilerIdent',
    periodEnd: 'fixturePeriodEndDt',
    received: 'fixtureReceivedDt',
    balance: 'fixtureContribsMaintainedAmount',
  },
  candidateFilerType: 'ZZCOH',
  activeStatus: 'ZZACTIVE',
};

/** Made-up office codes: one entry per district form. `ZZJUDGE` has none, as a judicial code has none. */
export const FIXTURE_CODES: Readonly<Record<string, TxTecOfficeCode>> = {
  ZZSEN: { officeTypeId: 'state-senate', district: 'sldu', title: null },
  ZZREP: { officeTypeId: 'state-house', district: 'sldl', title: null },
  ZZLTGOV: { officeTypeId: 'statewide-executive-other', district: 'statewide', title: 'Lieutenant Governor' },
  ZZSBOE: { officeTypeId: 'state-education-board', district: 'title_label', title: null },
};

export const SENATE_1 = 'zz-fixture-state-senator-district-1';
export const HOUSE_12 = 'zz-fixture-state-representative-district-12';
export const LT_GOV = 'zz-fixture-lieutenant-governor';
export const BOARD_5 = 'zz-fixture-state-board-of-education-district-5';

const office = (slug: string, title: string, districtKey: string, officeTypeId: string) => ({
  slug,
  title,
  jurisdictionKey: 'state:TX',
  districtKey,
  officeTypeId,
  seats: 1,
  placeholder: false,
});

const election = (officeSlug: string, date: string, kind: 'primary' | 'general', party: string | null) => ({
  key: `${officeSlug}|${date}|${kind}|${party ?? ''}`,
  officeSlug,
  date,
  kind,
  party,
});

/** A made-up Texas context on 2027-03-01: the offices the codes reach, and their elections. */
export const FIXTURE_TX_CONTEXT: ParseContext = {
  state: 'TX',
  today: '2027-03-01',
  checkedAt: '2027-03-01T12:00:00.000Z',
  jurisdictions: [{ key: 'state:TX', kind: 'state', name: 'Texas', parentKey: null }],
  districts: [],
  offices: [
    office(SENATE_1, 'State Senator, District 1', 'tiger:sldu:48001', 'state-senate'),
    office(HOUSE_12, 'State Representative, District 12', 'tiger:sldl:48012', 'state-house'),
    office(LT_GOV, 'Lieutenant Governor', 'tiger:state:48', 'statewide-executive-other'),
    office('zz-fixture-agriculture-commissioner', 'Commissioner of Agriculture', 'tiger:state:48', 'statewide-executive-other'),
    office(BOARD_5, 'Member, State Board of Education, District 5', 'tiger:state:48', 'state-education-board'),
  ],
  elections: [
    election(SENATE_1, '2026-11-03', 'general', null),
    election(SENATE_1, '2028-03-07', 'primary', 'democratic'),
    election(SENATE_1, '2028-03-07', 'primary', 'republican'),
    election(SENATE_1, '2028-11-07', 'general', null),
    election(HOUSE_12, '2026-11-03', 'general', null),
    election(HOUSE_12, '2028-03-07', 'primary', 'democratic'),
    election(HOUSE_12, '2028-03-07', 'primary', 'republican'),
    election(HOUSE_12, '2028-11-07', 'general', null),
  ],
  tracks: [],
  officeholders: [],
};

export type FixtureFiler = {
  readonly ident: string;
  readonly type?: string;
  readonly status?: string;
  readonly last: string;
  readonly first: string;
  readonly middle?: string;
  readonly suffix?: string;
  readonly held?: readonly [string, string, string];
  readonly sought?: readonly [string, string, string];
  readonly soughtDescription?: string;
  readonly party?: string;
  readonly appointed: string;
};

export type FixtureCover = {
  readonly report: string;
  readonly ident: string;
  readonly periodEnd: string;
  readonly received: string;
  readonly balance: string;
};

/** The made-up filers of the cases. */
export const FIXTURE_FILERS: readonly FixtureFiler[] = [
  // Two current legislators and a statewide officeholder.
  { ident: 'ZZF001', last: 'Senator', first: 'Fixture', middle: 'A', held: ['ZZSEN', '01', ''], sought: ['ZZSEN', '1', ''], party: 'REP', appointed: '20190110' },
  { ident: 'ZZF002', last: 'Representative', first: 'Fixture', held: ['ZZREP', '012', ''], sought: ['ZZREP', '12', ''], party: 'DEM', appointed: '20200101' },
  { ident: 'ZZF003', last: 'Lieutenant', first: 'Fixture', suffix: 'Jr', held: ['ZZLTGOV', '', ''], appointed: '20180501' },
  // A challenger with a new treasurer appointment.
  { ident: 'ZZF004', last: 'Challenger', first: 'Fixture', middle: 'Q', suffix: 'III', sought: ['ZZREP', '12', ''], soughtDescription: 'STATE REPRESENTATIVE DISTRICT 12', party: 'REP', appointed: '20270115' },
  // An inactive filer.
  { ident: 'ZZF005', status: 'ZZTERMINATED', last: 'Inactive', first: 'Fixture', sought: ['ZZSEN', '1', ''], party: 'DEM', appointed: '20270201' },
  // A filer of another type.
  { ident: 'ZZF006', type: 'ZZPAC', last: 'Committee', first: 'Fixture', held: ['ZZSEN', '01', ''], sought: ['ZZSEN', '1', ''], appointed: '20270201' },
  // A judge: no code entry.
  { ident: 'ZZF007', last: 'Judge', first: 'Fixture', held: ['ZZJUDGE', '5', ''], sought: ['ZZJUDGE', '5', ''], appointed: '20270201' },
  // An appointment before the office's last general.
  { ident: 'ZZF008', last: 'Earlier', first: 'Fixture', sought: ['ZZSEN', '1', ''], party: 'DEM', appointed: '20260601' },
  // A challenger with no party.
  { ident: 'ZZF009', last: 'Nonparty', first: 'Fixture', sought: ['ZZSEN', '1', ''], appointed: '20270210' },
];

/** The made-up cover sheets: two reports of one filer, an amendment, an empty and a negative balance. */
export const FIXTURE_COVERS: readonly FixtureCover[] = [
  { report: 'ZZR01', ident: 'ZZF001', periodEnd: '20260630', received: '20260715', balance: '1000.00' },
  { report: 'ZZR02', ident: 'ZZF001', periodEnd: '20261231', received: '20270115', balance: '1234.5' },
  { report: 'ZZR03', ident: 'ZZF002', periodEnd: '20261231', received: '20270110', balance: '500.00' },
  { report: 'ZZR04', ident: 'ZZF002', periodEnd: '20261231', received: '20270201', balance: '0.07' },
  { report: 'ZZR05', ident: 'ZZF003', periodEnd: '20261231', received: '20270115', balance: '1000000.99' },
  { report: 'ZZR06', ident: 'ZZF003', periodEnd: '20270131', received: '20270205', balance: '-5.00' },
  { report: 'ZZR07', ident: 'ZZF007', periodEnd: '20260630', received: '20260715', balance: '250.00' },
  { report: 'ZZR08', ident: 'ZZF007', periodEnd: '20261231', received: '20270115', balance: '' },
  { report: 'ZZR09', ident: 'ZZF006', periodEnd: '20261231', received: '20270115', balance: '999.00' },
  { report: 'ZZR10', ident: 'ZZF004', periodEnd: '20261231', received: '20270115', balance: '10.00' },
];

function line(fields: readonly string[]): string {
  return fields.map((field) => `"${field.replaceAll('"', '""')}"`).join(',');
}

function filerRecord(filer: FixtureFiler): string[] {
  const held = filer.held ?? ['', '', ''];
  const sought = filer.sought ?? ['', '', ''];
  return [
    filer.ident,
    filer.type ?? 'ZZCOH',
    filer.status ?? 'ZZACTIVE',
    filer.last,
    filer.first,
    filer.middle ?? '',
    filer.suffix ?? '',
    FIXTURE_ADDRESS,
    FIXTURE_PHONE,
    FIXTURE_EMAIL,
    ...held,
    ...sought,
    filer.soughtDescription ?? '',
    filer.party ?? '',
    FIXTURE_TREASURER,
    FIXTURE_TREASURER,
    FIXTURE_ADDRESS,
    filer.appointed,
  ];
}

/** The filer file of the given filers, header first, CRLF line ends. */
export function filersCsv(
  filers: readonly FixtureFiler[] = FIXTURE_FILERS,
  header: readonly string[] = FILER_COLUMNS,
): Buffer {
  return Buffer.from(
    [line(header), ...filers.map((filer) => line(filerRecord(filer)))].join('\r\n') + '\r\n',
  );
}

/** The cover-sheet file of the given reports. */
export function coversCsv(
  covers: readonly FixtureCover[] = FIXTURE_COVERS,
  header: readonly string[] = COVER_COLUMNS,
): Buffer {
  return Buffer.from(
    [
      line(header),
      ...covers.map((cover) =>
        line([cover.report, cover.ident, cover.periodEnd, cover.received, cover.balance]),
      ),
    ].join('\r\n') + '\r\n',
  );
}

/** A contributions file with contributor fixture values and the given amount on every row. */
export function contribsCsv(amount: string): Buffer {
  const header = ['fixtureFilerIdent', 'fixtureContributorName', 'fixtureContributorStreetAddr', 'fixtureContributorEmployer', 'fixtureContributorOccupation', 'fixtureContributionAmount'];
  const rows = ['ZZF001', 'ZZF002', 'ZZF003', 'ZZF007', 'ZZF001'].map((ident) =>
    line([ident, 'Fixture Contributor', FIXTURE_ADDRESS, 'Fixture Employer', 'Fixture Occupation', amount]),
  );
  return Buffer.from([line(header), ...rows].join('\r\n') + '\r\n');
}

/** The zip of an edition: the filer, cover-sheet and contributions files. */
export function fixtureZip(input: { contribAmount?: string } = {}): Buffer {
  return storedZip([
    { name: 'fixture_filers.csv', data: filersCsv() },
    { name: 'fixture_cover.csv', data: coversCsv() },
    { name: 'fixture_contribs.csv', data: contribsCsv(input.contribAmount ?? '100.00') },
  ]);
}
