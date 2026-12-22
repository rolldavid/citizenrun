import type { DraftOfficeForPay } from '../stages/expand/pay.ts';
import type { StatutePayRow } from './schema.ts';

// 2026 PA 21, art. 3, § 351 sets FY 2026-27 per diem rates for the State Board
// of Education under MCL 388.1005. Recheck at the next fiscal year boundary.
export const MI_SBE_FY27 =
  'https://www.legislature.mi.gov/documents/2025-2026/publicact/htm/2026-PA-0021.htm';
const MI_SBE_BASIS = 'https://www.legislature.mi.gov/Laws/MCL?objectName=mcl-388-1005';

export function miStateBoardPeriod(day: string): boolean {
  return day >= '2026-10-01' && day <= '2027-09-30';
}

/** Ordinary elected State Board of Education member per diem only, excluding president. */
export function miStateBoardCheck(
  row: StatutePayRow,
  office: DraftOfficeForPay,
  day: string,
): string | null {
  const { pay, service_basis: basis, grounded } = row;
  if (
    row.state !== 'MI' ||
    row.key !== 'state-board-of-education' ||
    !miStateBoardPeriod(day) ||
    !grounded.pay?.grounded ||
    !grounded.service_basis?.grounded ||
    !basis ||
    !pay ||
    basis.source_url !== MI_SBE_BASIS ||
    !basis.quote.includes('per diem compensation of members of the board') ||
    pay.source_url !== MI_SBE_FY27 ||
    pay.kind !== 'stipend' ||
    pay.period !== 'day' ||
    pay.amount_cents !== 10_000 ||
    !pay.quote.includes(
      'State board of education - member other than president - $100.00 per day.',
    ) ||
    !pay.quote.includes(
      'not pay a state board of education member a per diem for more than 30 days per year.',
    ) ||
    office.jurisdiction_kind !== 'state' ||
    office.jurisdiction_key !== 'state:MI' ||
    office.office_type_id !== 'state-education-board' ||
    office.template_key !== 'state-board-of-education' ||
    /\bpresident\b/i.test(office.title)
  )
    return null;
  const a = grounded.pay.checked_at;
  const b = grounded.service_basis.checked_at;
  return Date.parse(a) < Date.parse(b) ? a : b;
}
