import type { DraftOfficeForPay } from '../stages/expand/pay.ts';
import type { StatutePayRow } from './schema.ts';

// OFM publishes both fixed rates and ceilings in this notice. A ceiling
// never establishes entitlement. The next five-year adjustment is due in 2029.
export const WA_ADJUSTMENT = 'https://lawfilesext.leg.wa.gov/law/WSR/2023/24/23-23-158.htm';
export function servicePeriod(day: string): boolean {
  return day >= '2024-01-01' && day < '2029-01-01';
}

/** Exact elected board service only. Neither a reimbursement nor a year's earnings. */
export function serviceCheck(
  row: StatutePayRow,
  office: DraftOfficeForPay,
  day: string,
): string | null {
  const { pay, service_basis: basis, grounded } = row;
  if (
    row.state !== 'WA' ||
    !servicePeriod(day) ||
    !grounded.pay?.grounded ||
    !grounded.service_basis?.grounded ||
    !basis ||
    !pay ||
    pay.source_url !== WA_ADJUSTMENT ||
    pay.kind !== 'stipend' ||
    pay.period !== 'day' ||
    pay.amount_cents !== 16_100 ||
    !pay.quote.includes(
      'The new dollar threshold is one hundred and sixty-one dollars ($161) per day',
    ) ||
    !pay.quote.endsWith('The new dollar threshold takes effect January 1, 2024.') ||
    office.jurisdiction_kind !== 'special_district' ||
    office.title !== office.unit_name + ' Commissioner' ||
    /\b(?:ex[ -]officio|authority|irrigation|reclamation|drainage|improvement|public utility|conservation)\b/i.test(
      office.unit_name,
    )
  )
    return null;
  const fire =
    office.office_type_id === 'fire-district-board' && office.template_key === 'fire-commissioner';
  const water =
    office.office_type_id === 'water-district-board' &&
    office.template_key === 'water-sewer-commissioner';
  if (!fire && !water) return null;
  const law = fire ? '52.14.010' : '57.12.010';
  if (
    basis.source_url !== 'https://app.leg.wa.gov/RCW/default.aspx?cite=' + law ||
    !pay.quote.includes(
      'RCW ' +
        law +
        ' provides that payment of compensation for each board member shall be at a rate of',
    ) ||
    !basis.quote.startsWith(
      fire
        ? 'Each member of an elected board of fire commissioners shall each receive one hundred four dollars per day or portion thereof'
        : 'Each commissioner shall receive ninety dollars for each day or portion thereof',
    ) ||
    !basis.quote.includes('actual attendance at official meetings') ||
    !basis.quote.includes('Any commissioner may waive all or any portion') ||
    (fire &&
      !basis.quote.includes(
        'Members serving in an ex officio capacity on a board of fire commissioners may not receive compensation',
      ))
  )
    return null;
  const a = grounded.pay.checked_at,
    b = grounded.service_basis.checked_at;
  return Date.parse(a) < Date.parse(b) ? a : b;
}
