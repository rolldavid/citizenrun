// 32 V.S.A. chapter 15, §§ 1003(a), 1142(a), 1182(a) and 1183(a).
// The three annual columns take effect on specific Sundays.
// Recheck after the last published calendar year before serving current pay.
import { toDayNumber } from '../../dates.ts';
import type { StateRules } from '../../types.ts';

export const VT_SALARIES = 'https://legislature.vermont.gov/statutes/fullchapter/32/015';

export function vermontColumn(today: string) {
  try {
    toDayNumber(today);
  } catch {
    return null;
  }
  if (today < '2026-07-12' || today > '2027-12-31') return null;
  if (today < '2027-01-10') return { index: 0, validFrom: '2026-07-12', validTo: '2027-01-09' };
  if (today < '2027-07-11') return { index: 1, validFrom: '2027-01-10', validTo: '2027-07-10' };
  return { index: 2, validFrom: '2027-07-11', validTo: '2027-12-31' };
}

// County GEOID to the two numbered rows. Washington's attorney row wraps
// "County" onto a second line. Both rows end here at the third rate.
const rows = new Map([
  [
    '50001',
    {
      probate: '(1) Addison $83,836 $85,513 $89,703',
      attorney: '(1) Addison County $154,071 $157,152 $164,852',
    },
  ],
  [
    '50003',
    {
      probate: '(2) Bennington $105,980 $108,100 $113,397',
      attorney: '(2) Bennington County $154,071 $157,152 $164,852',
    },
  ],
  [
    '50005',
    {
      probate: '(3) Caledonia $74,348 $75,835 $79,551',
      attorney: '(3) Caledonia County $154,071 $157,152 $164,852',
    },
  ],
  [
    '50007',
    {
      probate: '(4) Chittenden $176,866 $180,403 $189,243',
      attorney: '(4) Chittenden County $161,076 $164,298 $172,349',
    },
  ],
  [
    '50009',
    {
      probate: '(5) Essex $20,770 $21,185 $22,223',
      attorney: '(5) Essex County $115,557 $117,868 $123,644',
    },
  ],
  [
    '50011',
    {
      probate: '(6) Franklin $83,836 $85,513 $89,703',
      attorney: '(6) Franklin County $154,071 $157,152 $164,852',
    },
  ],
  [
    '50013',
    {
      probate: '(7) Grand Isle $20,770 $21,185 $22,223',
      attorney: '(7) Grand Isle County $115,557 $117,868 $123,644',
    },
  ],
  [
    '50015',
    {
      probate: '(8) Lamoille $58,526 $59,697 $62,622',
      attorney: '(8) Lamoille County $154,071 $157,152 $164,852',
    },
  ],
  [
    '50017',
    {
      probate: '(9) Orange $69,598 $70,990 $74,469',
      attorney: '(9) Orange County $154,071 $157,152 $164,852',
    },
  ],
  [
    '50019',
    {
      probate: '(10) Orleans $68,017 $69,377 $72,776',
      attorney: '(10) Orleans County $154,071 $157,152 $164,852',
    },
  ],
  [
    '50021',
    {
      probate: '(11) Rutland $150,272 $153,277 $160,788',
      attorney: '(11) Rutland County $154,071 $157,152 $164,852',
    },
  ],
  [
    '50023',
    {
      probate: '(12) Washington $115,469 $117,778 $123,549',
      attorney: '(12) Washington $154,071 $157,152 $164,852',
    },
  ],
  [
    '50025',
    {
      probate: '(13) Windham $93,326 $95,193 $99,857',
      attorney: '(13) Windham County $154,071 $157,152 $164,852',
    },
  ],
  [
    '50027',
    {
      probate: '(14) Windsor $126,545 $129,076 $135,401',
      attorney: '(14) Windsor County $154,071 $157,152 $164,852',
    },
  ],
]);

const SHERIFF =
  'The sheriffs of all counties except Chittenden shall be entitled to receive salaries in the amount of $113,902.00 as of July 12, 2026, $116,180.00 as of January 10, 2027, and $122,873.00 as of July 11, 2027.';
const CHITTENDEN =
  'The Sheriff of Chittenden County shall be entitled to an annual salary in the amount of $120,539.00 as of July 12, 2026, $122,950.00 as of January 10, 2027, and $128,975.00 as of July 11, 2027.';

// Read exactly one complete row, preserving the quoted amounts as published.
export function vermontRate(quote: string, index: number): number | null {
  const rates = [...quote.matchAll(/\$(\d{2,3}),([0-9]{3})(?:\.00)?(?=\s|$)/g)];
  const rate = rates[index];
  return rates.length === 3 && rate ? Number(String(rate[1]) + String(rate[2])) * 100 : null;
}

export const vermontCountyPay: StateRules['countyPay'] = ({ office, year, asOf }) => {
  if (
    office.state !== 'VT' ||
    office.jurisdictionKind !== 'county' ||
    !office.countyGeoid ||
    year < 2026
  )
    return null;
  const row = rows.get(office.countyGeoid);
  if (!row || (asOf !== undefined && Number(asOf.slice(0, 4)) !== year)) return null;
  // Preserve year-end lookup for legacy callers. Only dated requests serve
  // current pay, with an explicit review cutoff even for the final column.
  const column = vermontColumn(asOf ?? (year === 2026 ? '2026-12-31' : '2027-12-31'));
  if (!column) return null;
  let quote: string;
  let section: string;
  if (office.officeTypeId === 'sheriff' && office.templateKey === 'sheriff') {
    quote = office.countyGeoid === '50007' ? CHITTENDEN : SHERIFF;
    section = '1182(a)';
  } else if (
    office.officeTypeId === 'district-attorney' &&
    office.templateKey === 'states-attorney'
  ) {
    quote = row.attorney;
    section = '1183(a)';
  } else if (office.officeTypeId === 'trial-judge' && office.templateKey === 'probate-judge') {
    quote = row.probate;
    section = '1142(a)';
  } else return null;
  const amountCents = vermontRate(quote, column.index);
  if (amountCents === null) return null;
  const { validFrom, validTo } = column;
  const effective = asOf === undefined ? '' : ' effective ' + validFrom;
  return {
    value: { amountCents, period: 'year' },
    citation: {
      sourceUrl: VT_SALARIES,
      quote,
      citation: '32 V.S.A. § ' + section + effective,
      validFrom,
      validTo: asOf === undefined && year >= 2027 ? null : validTo,
    },
  };
};
