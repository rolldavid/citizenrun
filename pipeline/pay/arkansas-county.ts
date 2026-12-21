// The Association of Arkansas Counties' 2026 salary survey. ACA §14-14-1204
// describes annual salaries. JP attendance is per calendar day (§14-14-1205),
// which is not representable as a per-meeting rate.
import type { PayRegisterRow } from './schema.ts';

export const AR_REGISTER = 'ar-aac-elected-salaries';
export const AR_URL = 'https://www.arcounties.org/site/assets/files/6767/2026salarysurvey.pdf';
export const AR_YEAR = { from: '2026-01-01', through: '2026-12-31' } as const;

// Source position, role, exact entry, office suffix in data/templates/ar/counties.yaml.
export const arkansasRoles = [
  ['County Judge', 'county-executive', 'county-judge', 'Judge'],
  ['County Clerk', 'county-clerk', 'county-clerk', 'Clerk'],
  ['Circuit Clerk', 'county-row-other', 'circuit-clerk', 'Circuit Clerk'],
  ['Sheriff', 'sheriff', 'sheriff', 'Sheriff'],
  ['Treasurer', 'county-treasurer', 'treasurer', 'Treasurer'],
  ['Tax Assessor', 'county-assessor', 'assessor', 'Assessor'],
  ['Coroner', 'county-row-other', 'coroner', 'Coroner'],
] as const;

// Keep the survey's headcount in the grouped position. A JP rate can apply
// across districts only if it covers the complete elected quorum court.
export const arkansasJusticeRoles = [9, 11, 13, 15].map((members) => ({
  members,
  position: `Justice of Peace per diem (${String(members)} members)`,
  office_type_id: 'county-commission',
  title_contains: 'Justice of the Peace, District',
}));

type Office = {
  body_size?: number | null;
  unit_name: string;
  template_key?: string;
  jurisdiction_kind: string;
  title: string;
  placeholder: boolean;
  office_type_id: string;
};

// Match the complete role a second time after S03; neither a portion of a title,
// an inventory office nor an unrelated county-row-other seat may take it.
export function arkansasOffice(row: PayRegisterRow, office: Office): boolean {
  if (row.register !== AR_REGISTER && row.source_url !== AR_URL) return true;
  if (
    row.register !== AR_REGISTER ||
    row.source_url !== AR_URL ||
    row.year !== 2026 ||
    row.rows_reported !== 1 ||
    !row.pay ||
    row.pay.amount_cents <= 0 ||
    office.jurisdiction_kind !== 'county' ||
    office.placeholder
  )
    return false;
  if (row.pay.period === 'day') {
    const role = arkansasJusticeRoles.find((r) => r.position === row.position);
    if (
      !role ||
      row.pay.kind !== 'stipend' ||
      role.members !== office.body_size ||
      row.title_contains !== role.title_contains ||
      row.office_type_id !== role.office_type_id ||
      office.office_type_id !== role.office_type_id
    )
      return false;
    const hempstead = office.unit_name === 'Hempstead County';
    if (hempstead && role.members !== 11) return false;
    const key = 'justices-of-the-peace-' + (hempstead ? 'hempstead' : String(role.members));
    const prefix = office.unit_name + ' ' + role.title_contains + ' ';
    if (office.template_key !== key || !office.title.startsWith(prefix)) return false;
    const district = office.title.slice(prefix.length);
    return /^(?:[1-9]|1[0-5])$/.test(district) && Number(district) <= role.members;
  }
  return (
    row.pay.kind === 'salary' &&
    row.pay.period === 'year' &&
    arkansasRoles.some(
      ([role, type, key, title]) =>
        row.position === role &&
        row.office_type_id === type &&
        office.office_type_id === type &&
        office.template_key === key &&
        row.title_contains === title &&
        office.title === office.unit_name + ' ' + title,
    )
  );
}
