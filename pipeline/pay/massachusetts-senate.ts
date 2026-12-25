// Commonwealth Payroll v4. Socrata aggregates every Senator row before the
// limit, which exposes a second group if the title or position type splits.
// No names, worker IDs, earnings or individual service records are requested.
export const MA_COMPTROLLER_HOST = 'cthru.data.socrata.com';
export const MA_SENATE_AGGREGATE =
  'https://' +
  MA_COMPTROLLER_HOST +
  '/resource/9ttk-7vz6.csv?' +
  new URLSearchParams({
    $select: [
      'year',
      'department_code',
      'position_title',
      'position_type',
      'count(*) as records',
      'count(distinct id) as ids',
      'count(annual_rate) as rates',
      'min(annual_rate) as low',
      'max(annual_rate) as high',
      'count(service_end_date) as periods',
      'min(service_end_date) as first',
      'max(service_end_date) as last',
    ].join(','),
    $where: "year='2026' AND department_code='SEN' AND upper(position_title)='SENATOR'",
    $group: 'year,department_code,position_title,position_type',
    $limit: '2',
  }).toString();
export const MA_SENATE_PERIOD = {
  from: '2026-12-21',
  through: '2026-12-31',
  holdThrough: '2027-03-31',
  series: 'ma-senate',
};
export const MA_SENATE_CENTS = 8_204_432;
export const MA_SENATE_QUOTE =
  '"2026","SEN","Senator","Full Time Employee","40","40","40","82044.32","82044.32","40"';
const HEADER =
  '"year","department_code","position_title","position_type","records","ids","rates","low","high","periods","first","last"';

// Match the entire header and single row, including the first and last
// payroll periods. Ignore an update until all 40 records reach the same
// closed pay period. A new year or a different rate needs a fresh review.
export function verifiedSenateAggregate(csv: string, today: string): boolean {
  if (today < MA_SENATE_PERIOD.from || today > MA_SENATE_PERIOD.holdThrough) return false;
  const [header, row, ...extra] = csv.replaceAll('\r\n', '\n').trimEnd().split('\n');
  if (header !== HEADER || !row || extra.length) return false;
  const period = /^,"(2026-(?:11-28|12-12|12-26))T00:00:00\.000","\1T00:00:00\.000"$/u.exec(
    row.slice(MA_SENATE_QUOTE.length),
  )?.[1];
  return row.startsWith(MA_SENATE_QUOTE) && period !== undefined && period <= today;
}
