// A fixture pay register for the fixture state ZZ. Its source table is fixture text shaped like a
// payroll export, with a name, an employee id and a department column that the reader drops in
// memory, so a test can prove none of them reaches a stage file. Every name is a fixture string.
import { noRecords } from '../register.ts';
import type { PayRegister, RegisterRecord } from '../register.ts';
import type { TitleMapFile } from '../data-files.ts';

export const ZZ_REGISTER_ID = 'zz-register';
export const ZZ_REGISTER_URL = 'https://example.test/zz/register/2025.csv';

/** The person-level columns the reader never copies: a scan of the stage's files finds none. */
export const ZZ_REGISTER_NAMES = [
  'Fixture Person Alpha',
  'Fixture Person Beta',
  'Fixture Person Gamma',
  'Fixture Person Delta',
  'FX-00417',
  'Fixture Department of Records',
] as const;

/** The fixture export: one line per employee and year. */
export const ZZ_REGISTER_TABLE = [
  'employee_name,employee_id,department,unit_pid6,unit_name,county,kind,year,position,monthly_rate,paid,health,retirement',
  'Fixture Person Alpha,FX-00411,Fixture Department of Records,990002,,,,2025,Council Member,60000,,500000,0',
  'Fixture Person Beta,FX-00412,Fixture Department of Records,990002,,,,2025,Council Member,60000,,500000,0',
  'Fixture Person Gamma,FX-00413,Fixture Department of Records,,Fixture,Fixture,county,2025,Sheriff,,9000000,,',
  'Fixture Person Delta,FX-00417,Fixture Department of Records,,Fixture,Fixture,county,2025,Sheriff,,9000000,,',
  'Fixture Person Alpha,FX-00411,Fixture Department of Records,,Nowhere,Fixture,city,2025,Council Member,1,,,',
  'Fixture Person Beta,FX-00412,Fixture Department of Records,990002,,,,2025,Fixture Clerk II,1,,,',
].join('\n');

/** The fixture register's title map. */
export const ZZ_TITLE_MAP: TitleMapFile = {
  register: ZZ_REGISTER_ID,
  rows: [
    { position: 'Council Member', office_type_id: 'city-council', title_contains: null },
    { position: 'Sheriff', office_type_id: 'sheriff', title_contains: null },
  ],
};

function cents(cell: string | undefined): number | null {
  return cell === undefined || cell === '' ? null : Number(cell);
}

/** The fixture table's records: the person-level columns are read past and never kept. */
export function zzRegisterRecords(table: string = ZZ_REGISTER_TABLE): RegisterRecord[] {
  const [, ...lines] = table.split('\n');
  return lines.map((line) => {
    const [, , , pid6, name, county, kind, year, position, monthly, paid, health, retirement] =
      line.split(',');
    const rate = cents(monthly);
    return {
      year: Number(year),
      unit:
        pid6 !== undefined && pid6 !== ''
          ? { pid6 }
          : {
              name: name ?? '',
              county: county ?? '',
              kind: kind === 'county' ? 'county' : 'city',
            },
      position: position ?? '',
      rate: rate === null ? null : { kind: 'salary', amount_cents: rate, period: 'month' },
      paid_cents: cents(paid),
      health_cents: cents(health),
      retirement_cents: cents(retirement),
      source_url: ZZ_REGISTER_URL,
    };
  });
}

/** The fixture register over ZZ; `failing` makes its rows throw, as an unreadable edition does. */
export function zzRegister(
  opts: { readonly failing?: boolean; readonly empty?: boolean } = {},
): PayRegister {
  return {
    id: ZZ_REGISTER_ID,
    states: ['ZZ'],
    fetch: () =>
      Promise.resolve({
        edition: '2025',
        downloaded_on: '2026-12-06',
        source_url: ZZ_REGISTER_URL,
      }),
    rows() {
      if (opts.failing === true) {
        throw new Error('the fixture edition does not parse');
      }
      if (opts.empty === true) {
        return noRecords();
      }
      const records = zzRegisterRecords();
      return {
        async *[Symbol.asyncIterator]() {
          await Promise.resolve();
          yield* records;
        },
      };
    },
  };
}
