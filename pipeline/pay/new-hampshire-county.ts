// NH RSA 23:7 and 653:1, V–VI. Each edition names two salary years.
// A year is a separate register so older observations survive a refresh.
import type { PayRegisterRow } from './schema.ts';

export const NH_CURRENT =
  'https://www.nhcounties.org/_files/ugd/2d2e8b_b8bca616ce36491bbb64015b497a8d5e.pdf';
export const NH_NEXT =
  'https://www.nhcounties.org/_files/ugd/2d2e8b_8a7b16babb114d4e96313331445b6486.pdf';
export const nhSurveys = [
  {
    id: 'nh-nhac-salaries-2026',
    url: NH_CURRENT,
    year: 2026,
    edition: '2026',
    from: '2026-01-01',
    through: '2026-12-31',
  },
  // RSA 653:10, first Wednesday after the first Tuesday in January.
  {
    id: 'nh-nhac-salaries-2027',
    url: NH_NEXT,
    year: 2027,
    edition: '2027',
    from: '2027-01-06',
    through: '2027-12-31',
  },
  {
    id: 'nh-nhac-salaries-2028',
    url: NH_NEXT,
    year: 2028,
    edition: '2028',
    from: '2028-01-01',
    through: '2028-12-31',
  },
] as const;
export type NhSurvey = (typeof nhSurveys)[number];

export const nhOfficers = [
  ['Treasurer', 'county-treasurer', 'county-treasurer', 'Treasurer'],
  ['Register of Deeds', 'county-row-other', 'register-of-deeds', 'Register of Deeds'],
  ['County Attorney', 'district-attorney', 'county-attorney', 'Attorney'],
  ['Sheriff', 'sheriff', 'sheriff', 'Sheriff'],
] as const;
export const nhBoard = 'Commissioner (Chair) and Commissioners Vice/Clerk';

type Office = {
  state?: string;
  census_active?: boolean | null;
  body_size?: number | null;
  unit_name: string;
  template_key?: string;
  jurisdiction_kind: string;
  title: string;
  placeholder: boolean;
  office_type_id: string;
};

export const nhCredit = 'New Hampshire Association of Counties, ';
export function nhOffice(row: PayRegisterRow, office: Office): boolean {
  if (
    row.source_url !== NH_CURRENT &&
    row.source_url !== NH_NEXT &&
    !row.register.startsWith('nh-nhac-salaries-')
  )
    return true;
  if (
    !nhSurveys.some(
      (r) => r.id === row.register && r.year === row.year && r.url === row.source_url,
    ) ||
    !row.quote.startsWith(nhCredit + String(row.year) + ' salary, ' + office.unit_name + ', ') ||
    row.rows_reported !== 1 ||
    row.pay?.kind !== 'salary' ||
    row.pay.period !== 'year' ||
    row.pay.amount_cents <= 0 ||
    office.state !== 'NH' ||
    office.census_active !== true ||
    office.jurisdiction_kind !== 'county' ||
    office.placeholder ||
    office.office_type_id !== row.office_type_id
  )
    return false;
  if (row.position === nhBoard)
    return (
      office.unit_name === 'Hillsborough County' &&
      office.body_size === 3 &&
      office.template_key === 'hillsborough-commissioners' &&
      row.office_type_id === 'county-commission' &&
      row.title_contains === 'Commissioner, District' &&
      /^Hillsborough County Commissioner, District [123]$/.test(office.title)
    );
  const prefix =
    office.unit_name === 'Rockingham County'
      ? 'rockingham-'
      : office.unit_name === 'Coos County'
        ? 'coos-'
        : '';
  return nhOfficers.some(
    ([position, type, key, title]) =>
      row.position === position &&
      row.office_type_id === type &&
      row.title_contains === title &&
      office.template_key === prefix + key &&
      office.title === office.unit_name + ' ' + title,
  );
}
