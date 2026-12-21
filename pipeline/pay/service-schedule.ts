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
  period: z.enum(['day', 'meeting', 'election', 'hour']),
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
    s.review_through === '2027-03-31' &&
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
function exactOffice(row: StatutePayRow, office: DraftOfficeForPay, s: ServiceSchedule): boolean {
  if (row.state === 'MO') return missouriMeetingLimits(row, office, s);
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
    s.review_through === '2026-12-31' &&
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
