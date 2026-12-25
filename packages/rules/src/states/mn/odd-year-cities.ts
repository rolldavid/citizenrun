// Verified Minnesota cities holding municipal general elections in odd-numbered years,
// confirmed from the Minnesota Secretary of State November 7, 2023 and November 4, 2025
// official municipal results files (`electionresultsfiles.sos.mn.gov/{20231107,20251104}/local.txt`).
//
// Keyed by 5-digit Minnesota place FIPS code (`tiger:place:27<placeFips>`) so identically named
// cities in different counties (e.g., St. Anthony in Hennepin/Ramsey 56680 vs. Stearns 56698)
// never collide.
import type { OfficeRef } from '../../types.ts';

export type OddYearCycle = {
  readonly first: number;
  readonly every: 2 | 4;
};

export type OddYearCitySchedule = {
  readonly city: string;
  readonly mayor: OddYearCycle;
  readonly council: OddYearCycle;
};

const EVERY_ODD_FROM_2023: OddYearCycle = { first: 2023, every: 2 };
const EVERY_4_FROM_2023: OddYearCycle = { first: 2023, every: 4 };
const EVERY_4_FROM_2025: OddYearCycle = { first: 2025, every: 4 };

export const MN_ODD_YEAR_CITIES: ReadonlyMap<string, OddYearCitySchedule> = new Map<
  string,
  OddYearCitySchedule
>([
  ['06616', { city: 'Bloomington', mayor: EVERY_4_FROM_2023, council: EVERY_ODD_FROM_2023 }],
  ['11494', { city: 'Circle Pines', mayor: EVERY_ODD_FROM_2023, council: EVERY_ODD_FROM_2023 }],
  ['17000', { city: 'Duluth', mayor: EVERY_4_FROM_2023, council: EVERY_ODD_FROM_2023 }],
  ['20420', { city: 'Falcon Heights', mayor: EVERY_4_FROM_2023, council: EVERY_ODD_FROM_2023 }],
  ['24308', { city: 'Golden Valley', mayor: EVERY_4_FROM_2023, council: EVERY_ODD_FROM_2023 }],
  ['30140', { city: 'Hopkins', mayor: EVERY_ODD_FROM_2023, council: EVERY_ODD_FROM_2023 }],
  ['37322', { city: 'Lino Lakes', mayor: EVERY_ODD_FROM_2023, council: EVERY_ODD_FROM_2023 }],
  ['39428', { city: 'Mahtomedi', mayor: EVERY_4_FROM_2023, council: EVERY_ODD_FROM_2023 }],
  ['43000', { city: 'Minneapolis', mayor: EVERY_4_FROM_2025, council: EVERY_4_FROM_2025 }],
  ['43252', { city: 'Minnetonka', mayor: EVERY_4_FROM_2025, council: EVERY_ODD_FROM_2023 }],
  ['56284', { city: 'Rushford', mayor: EVERY_ODD_FROM_2023, council: EVERY_ODD_FROM_2023 }],
  ['56680', { city: 'St. Anthony', mayor: EVERY_4_FROM_2023, council: EVERY_ODD_FROM_2023 }],
  ['57220', { city: 'St. Louis Park', mayor: EVERY_4_FROM_2023, council: EVERY_ODD_FROM_2023 }],
  ['58000', { city: 'St. Paul', mayor: EVERY_4_FROM_2025, council: EVERY_4_FROM_2023 }],
  ['58018', { city: 'St. Paul Park', mayor: EVERY_4_FROM_2023, council: EVERY_ODD_FROM_2023 }],
  ['58036', { city: 'St. Peter', mayor: EVERY_ODD_FROM_2023, council: EVERY_ODD_FROM_2023 }],
  ['69970', { city: 'White Bear Lake', mayor: EVERY_4_FROM_2025, council: EVERY_ODD_FROM_2023 }],
]);

const MN_PLACE_DISTRICT = /^tiger:place:27(\d{5})$/u;

const CHARTER_TEMPLATE_FIPS: Readonly<Record<string, string>> = Object.freeze({
  'minneapolis-mayor': '43000',
  'minneapolis-council': '43000',
  'st-paul-mayor': '58000',
  'st-paul-council': '58000',
});

/** Extracts the 5-digit MN place FIPS for an odd-year city from its district or template key. */
export function mnOddYearPlaceFips(office: OfficeRef): string | null {
  const desc = Object.getOwnPropertyDescriptor(office, 'districtKey');
  const districtKey: unknown = desc !== undefined && 'value' in desc ? desc.value : undefined;
  if (typeof districtKey === 'string') {
    const match = MN_PLACE_DISTRICT.exec(districtKey);
    if (match?.[1] !== undefined) {
      return match[1];
    }
  }
  return CHARTER_TEMPLATE_FIPS[office.templateKey] ?? null;
}

/** Returns the verified odd-year cycle for an office in one of the 17 odd-year cities, or null. */
export function mnOddYearOfficeCycle(office: OfficeRef): OddYearCycle | null {
  const fips = mnOddYearPlaceFips(office);
  if (fips === null) {
    return null;
  }
  const city = MN_ODD_YEAR_CITIES.get(fips);
  if (city === undefined) {
    return null;
  }
  if (office.officeTypeId === 'mayor') {
    return city.mayor;
  }
  if (office.officeTypeId === 'city-council') {
    return city.council;
  }
  return null;
}

/** Whether `year` falls on `cycle` (odd years at or after `cycle.first`). */
export function inOddYearCycle(cycle: OddYearCycle, year: number): boolean {
  return (
    Number.isInteger(year) &&
    year >= cycle.first &&
    Math.abs(year % 2) === 1 &&
    (year - cycle.first) % cycle.every === 0
  );
}
