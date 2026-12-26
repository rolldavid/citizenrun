// Election Code §§171.022–.023. Only the parties' current directories,
// reviewed during the 2026–28 cycle. Recheck precinct changes before Feb 1.
// No candidate list, declaration of election, or assumed personal term.
export const bexarChairs = {
  key: 'tx-bexar-democratic-precinct-chairs',
  county: 'Bexar',
  fips: '48029',
  party: 'Democratic',
  url: 'https://www.bexardemocrat.org/become-precinct-chair.html',
  label: 'Current Precinct Chair List',
  title: '2026 Precinct Chair List For Website',
  tab: 'Chairs',
  book: 'https://docs.google.com/spreadsheets/d/16pb6z-ETKT0LopgVk_KddahrJn0-Y5qnqceiMLuPhH0',
  query: 'sheet=Chairs&headers=0&tq=select%20A%2CB%2CF&tqx=out:csv',
} as const;
export const harrisChairs = {
  key: 'tx-harris-republican-precinct-chairs',
  county: 'Harris',
  fips: '48201',
  party: 'Republican',
  url: 'https://www.harriscountygop.com/hcrp-precinct-chairs/',
  label: 'Click HERE to View the Most Updated List of Precinct Chairs',
  title: '2026-2028 HCRP Precinct Chairs & Leads.xlsx',
  tab: 'Precinct Chairs',
  book: 'https://docs.google.com/spreadsheets/d/1ol0pFjmc3T-Ls9VUuSAS7dlfC_G6-smE',
  query: 'sheet=Precinct%20Chairs&headers=0&range=A:C&tqx=out:csv',
} as const;
export const txChairs = [bexarChairs, harrisChairs] as const;
export type TxChair = (typeof txChairs)[number];
export const txChairPage = (s: TxChair) => s.book + '/edit?usp=sharing';
export const txChairPeriod = (today: string) => today >= '2026-12-21' && today < '2028-02-01';
export const bexarHeading = 'BEXAR COUNTY DEMOCRATIC PARTY 2026-2028 Precinct Chair List updated ';
export function bexarStamp(header: string) {
  const m =
    header.startsWith(bexarHeading) &&
    /^(\d{1,2})\.(\d{1,2})\.(202[678])$/u.exec(header.slice(bexarHeading.length));
  if (!m || !m[1] || !m[2] || !m[3]) return null;
  const date = m[3] + '-' + m[1].padStart(2, '0') + '-' + m[2].padStart(2, '0');
  const time = Date.parse(date);
  return date >= '2026-09-03' &&
    Number.isFinite(time) &&
    new Date(time).toISOString().slice(0, 10) === date
    ? date
    : null;
}
export function currentTxChair(
  s: TxChair,
  today: string | undefined,
  read: string,
  heading: string,
  carried = false,
) {
  if (
    !today ||
    !txChairPeriod(today) ||
    !txChairPeriod(read) ||
    read > today ||
    !(carried
      ? Date.parse(today) - Date.parse(read) <= 60 * 86400000
      : Date.parse(today) - Date.parse(read) < 7 * 86400000)
  )
    return false;
  if (s === harrisChairs) return heading === harrisChairs.title;
  const stamp = bexarStamp(heading);
  return stamp !== null && stamp <= read && Date.parse(today) - Date.parse(stamp) <= 120 * 86400000;
}
export function expiredTxChair(
  proof: { source_url: string | null; checked_at: string; quote: string | null } | undefined,
  today: string | undefined,
) {
  const source = txChairs.find((s) => txChairPage(s) === proof?.source_url);
  if (!source) return false;
  const [heading, tab] = proof?.quote?.split(' … ') ?? [];
  return (
    tab !== source.tab ||
    !currentTxChair(source, today, proof?.checked_at.slice(0, 10) ?? '', heading ?? '')
  );
}

// Preserve the independent current occupant or vacancy, even if a weekly
// roster still lists the former chair. A repeated source is not corroboration.
export function txChairFallback<
  T extends { officeKey: string; proof: { source_url: string | null } },
>(
  rows: readonly T[],
  holders: readonly { office_key: string; until: string | null }[],
  vacancies: readonly { office_key: string }[],
) {
  const reserved = new Set(vacancies.map((v) => v.office_key));
  for (const h of holders) if (h.until === null) reserved.add(h.office_key);
  const seen = new Set<string>();
  for (const row of rows) {
    if (!txChairs.some((s) => txChairPage(s) === row.proof.source_url) || seen.has(row.officeKey))
      reserved.add(row.officeKey);
    seen.add(row.officeKey);
  }
  return rows.filter(
    (r) =>
      !reserved.has(r.officeKey) || !txChairs.some((s) => txChairPage(s) === r.proof.source_url),
  );
}
