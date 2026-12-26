// PIPE-pay: multiple, conditional rates belong together. Keep this internal
// until a consumer can display the schedule with every condition attached.
import { IsoDateSchema, SafeUrlSchema, text } from '@citizenrun/shared';
import { z } from 'zod';
import type { DraftOfficeForPay } from '../stages/expand/pay.ts';
import type { StatuteMark, StatutePayRow } from './schema.ts';

const proof = z.strictObject({ quote: text(2000), citation: text(300) });
const rate = proof.extend({
  amount_cents: z.int().positive(),
  kind: z.enum(['entitlement', 'up_to']),
  period: z.enum(['day', 'meeting', 'election', 'hour', 'year']),
  condition: text(400),
});

export const ServiceScheduleSchema = z
  .strictObject({
    source_url: SafeUrlSchema,
    effective_from: IsoDateSchema,
    review_through: IsoDateSchema,
    base: rate,
    alternate: rate,
    supplement: rate.optional(),
    effective: proof,
    eligibility: proof,
    limits: proof,
    claim: proof.optional(),
    expenses: proof.optional(),
  })
  .refine(
    (s) =>
      s.effective_from <= s.review_through &&
      s.base.condition !== s.alternate.condition &&
      (!s.supplement || s.supplement.kind === 'up_to'),
    {
      message:
        'a schedule needs distinct conditions, a valid review window and a separately capped supplement',
    },
  );
export type ServiceSchedule = z.infer<typeof ServiceScheduleSchema>;
export const SERVICE_PARTS = [
  'base',
  'alternate',
  'supplement',
  'effective',
  'eligibility',
  'limits',
  'claim',
  'expenses',
] as const;
export type ServicePart = (typeof SERVICE_PARTS)[number];
export type VerifiedSchedule = {
  readonly schedule: ServiceSchedule;
  readonly checked_at: string;
  readonly proof: Partial<Record<ServicePart, StatuteMark>>;
};

// RSMo 65.230 distinguishes the first meeting of the month from
// each later meeting. The trustee has additional ex officio duties
// compensated by a separate formula. Do not collapse those into caps.
function missouriMeetingLimits(
  row: StatutePayRow,
  office: DraftOfficeForPay,
  s: ServiceSchedule,
): boolean {
  const clerk =
    office.template_key === 'township-clerk' &&
    row.key === 'mo-township-clerk-meetings' &&
    office.office_type_id === 'township-officer' &&
    office.title === office.unit_name + ' Clerk';
  const board =
    office.template_key === 'township-board' &&
    row.key === 'mo-township-board-meetings' &&
    office.office_type_id === 'township-board' &&
    office.title === office.unit_name + ' Board Members';
  return (
    (clerk || board) &&
    office.state === 'MO' &&
    office.jurisdiction_kind === 'township' &&
    office.census_active === true &&
    /^census:\d{6}$/u.test(office.jurisdiction_key) &&
    office.unit_name.endsWith(' township') &&
    s.source_url === 'https://revisor.mo.gov/main/OneSection.aspx?section=65.230' &&
    s.effective_from === '2005-08-28' &&
    s.review_through === '2029-12-31' &&
    s.base.kind === 'up_to' &&
    s.base.period === 'day' &&
    s.base.amount_cents === 5000 &&
    s.base.quote.includes(
      'a maximum amount of fifty dollars per day for the first meeting each month',
    ) &&
    s.alternate.kind === 'up_to' &&
    s.alternate.period === 'meeting' &&
    s.alternate.amount_cents === 2000 &&
    s.alternate.quote.includes(
      'a maximum amount of twenty dollars for each meeting thereafter during the month',
    ) &&
    s.supplement === undefined &&
    s.claim === undefined &&
    s.expenses === undefined &&
    s.effective.quote.includes('28 Aug 2005') &&
    s.eligibility.quote.includes('necessarily devoted') &&
    s.limits.quote.includes('shall not include pay received for attending monthly meetings')
  );
}
// Second Class Township Code § 902(a) (53 P.S. § 65902(a)): $10/hour statutory
// entitlement, up to $18/hour by board of supervisors resolution, with a yearly
// audit cap of $1,800 (population <= 10,000) or $3,500 (population > 10,000).
function pennsylvaniaTownshipAuditors(
  row: StatutePayRow,
  office: DraftOfficeForPay,
  s: ServiceSchedule,
): boolean {
  return (
    row.key === 'pa-second-class-township-auditors' &&
    office.state === 'PA' &&
    office.jurisdiction_kind === 'township' &&
    office.template_key === 'township-auditors' &&
    office.office_type_id === 'township-officer' &&
    s.source_url === 'https://www.legis.state.pa.us/WU01/LI/LI/US/HTM/1933/0/0069..HTM' &&
    s.effective_from === '2024-01-01' &&
    s.review_through === '2029-12-31' &&
    s.base.kind === 'entitlement' &&
    s.base.period === 'hour' &&
    s.base.amount_cents === 1000 &&
    s.base.quote.includes('ten dollars ($10) for each hour necessarily employed') &&
    s.alternate.kind === 'up_to' &&
    s.alternate.period === 'hour' &&
    s.alternate.amount_cents === 1800 &&
    s.alternate.quote.includes('eighteen dollars ($18)') &&
    s.limits.quote.includes('one thousand eight hundred dollars ($1,800)') &&
    s.limits.quote.includes('three thousand five hundred dollars ($3,500)')
  );
}

// Ohio R.C. 507.09 (township fiscal officer, 8 budget classes) and R.C. 505.24
// (township trustees, 8 budget classes x 200 days, two active term cohorts under
// Ohio Const. art. II, § 20). The low and high budget classes bound every township
// until per-township budget-commission certificates are loaded.
function ohioTownshipRates(
  row: StatutePayRow,
  office: DraftOfficeForPay,
  s: ServiceSchedule,
): boolean {
  if (office.state !== 'OH' || office.jurisdiction_kind !== 'township') return false;
  if (
    row.key === 'oh-township-fiscal-officer' &&
    office.template_key === 'township-fiscal-officer' &&
    office.office_type_id === 'township-officer'
  ) {
    return (
      s.source_url === 'https://codes.ohio.gov/ohio-revised-code/section-507.09' &&
      s.effective_from === '2027-01-01' &&
      s.review_through === '2027-12-31' &&
      s.base.kind === 'entitlement' &&
      s.base.period === 'year' &&
      s.base.amount_cents === 1_276_300 &&
      s.base.quote.includes('township fiscal officer shall be entitled to compensation') &&
      s.alternate.kind === 'entitlement' &&
      s.alternate.period === 'year' &&
      s.alternate.amount_cents === 3_631_342 &&
      s.alternate.quote.includes('five per cent') &&
      s.limits.quote.includes('may elect to receive less')
    );
  }
  if (
    row.key === 'oh-township-trustees' &&
    office.template_key === 'township-trustee' &&
    office.office_type_id === 'township-board'
  ) {
    return (
      s.source_url === 'https://codes.ohio.gov/ohio-revised-code/section-505.24' &&
      s.effective_from === '2027-01-01' &&
      s.review_through === '2027-12-31' &&
      s.base.kind === 'entitlement' &&
      s.base.period === 'day' &&
      s.base.amount_cents === 4_724 &&
      s.base.quote.includes('an amount for each day of service in the business of the township') &&
      s.alternate.kind === 'entitlement' &&
      s.alternate.period === 'day' &&
      s.alternate.amount_cents === 14_114 &&
      s.alternate.quote.includes('for not more than two hundred days') &&
      s.limits.quote.includes('no more than the maximum amount that could be received annually')
    );
  }
  return false;
}

function exactOffice(row: StatutePayRow, office: DraftOfficeForPay, s: ServiceSchedule): boolean {
  if (row.state === 'MO') return missouriMeetingLimits(row, office, s);
  if (row.state === 'PA') return pennsylvaniaTownshipAuditors(row, office, s);
  if (row.state === 'OH') return ohioTownshipRates(row, office, s);
  if (
    row.state !== 'MS' ||
    row.key !== 'ms-county-election-commissioners' ||
    office.state !== 'MS' ||
    office.jurisdiction_kind !== 'county' ||
    office.office_type_id !== 'county-clerk' ||
    !office.unit_name.endsWith(' County')
  )
    return false;
  const district = /^election-commissioner-district-([1-5])$/u.exec(office.template_key ?? '')?.[1];
  return (
    district !== undefined &&
    office.title === office.unit_name + ' Election Commissioner, District ' + district &&
    s.source_url ===
      'https://billstatus.ls.state.ms.us/documents/2025/html/SB/2600-2699/SB2657SG.htm' &&
    s.effective_from === '2025-07-01' &&
    s.review_through === '2027-12-31' &&
    s.base.kind === 'entitlement' &&
    s.base.amount_cents === 11_000 &&
    s.base.period === 'day' &&
    s.base.quote.includes('One Hundred Ten Dollars ($110.00)') &&
    s.alternate.kind === 'entitlement' &&
    s.alternate.amount_cents === 16_500 &&
    s.alternate.period === 'day' &&
    s.alternate.quote.includes('One Hundred Sixty-five Dollars ($165.00)') &&
    s.supplement?.kind === 'up_to' &&
    s.supplement.amount_cents === 3_500 &&
    s.supplement.period === 'election' &&
    s.supplement.quote.includes('not to exceed Thirty-five Dollars ($35.00) per election') &&
    s.eligibility.quote.includes('shall not receive any compensation') &&
    s.limits.quote.includes('only one (1) per diem payment') &&
    s.claim?.quote.includes('sign personally a certification') === true &&
    s.expenses?.quote.includes('mileage reimbursement') === true &&
    s.effective.quote.includes('July 1, 2025')
  );
}

/** Every amount, condition and effective date must be proved by the same
 * successful daily read. No join on a partial refresh or a carried mark.
 * Never derive an annual amount or feed a daily figure into filing rules.
 */
export function verifiedServiceSchedule(
  office: DraftOfficeForPay,
  rows: readonly StatutePayRow[],
  now: Date,
): VerifiedSchedule | null {
  if (office.placeholder || rows.length !== 1) return null;
  const row = rows[0];
  const schedule = row?.service_schedule;
  if (
    !row ||
    !schedule ||
    row.pay !== null ||
    row.pay_max !== null ||
    !exactOffice(row, office, schedule)
  )
    return null;
  const today = now.toISOString().slice(0, 10);
  if (today < schedule.effective_from || today > schedule.review_through) return null;
  const proof: Partial<Record<ServicePart, StatuteMark>> = {};
  let checked: string | undefined;
  for (const part of SERVICE_PARTS) {
    if (!schedule[part]) continue;
    const mark = row.grounded[part];
    if (!mark?.grounded || mark.reason !== 'grounded' || (checked && mark.checked_at !== checked))
      return null;
    checked = mark.checked_at;
    proof[part] = mark;
  }
  if (!checked) return null;
  const age = now.getTime() - Date.parse(checked);
  return age >= 0 && age <= 48 * 60 * 60 * 1000 ? { schedule, checked_at: checked, proof } : null;
}
