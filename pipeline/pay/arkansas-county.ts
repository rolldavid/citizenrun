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

type Office = {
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
  return (
    row.register === AR_REGISTER &&
    row.source_url === AR_URL &&
    row.year === 2026 &&
    row.rows_reported === 1 &&
    row.pay?.kind === 'salary' &&
    row.pay.period === 'year' &&
    row.pay.amount_cents > 0 &&
    office.jurisdiction_kind === 'county' &&
    !office.placeholder &&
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
