// Offline review only. Start with the county election office's published
// November 2023 and November 2025 summaries, after checking source terms,
// dates and archive digests. Pass pdfItems() pages or parseClarityDetailXml()
// contest headings and the independently joined, active DCED / S04 boroughs.
// No candidate data or votes are retained. Review the returned rows against
// the originals and current vacancy / holder checks before adding to the
// authority register. A single contest, even "Vote For 4", never suffices.

import type { ContestTally } from '../state-results/types.ts';
import type { Receipt } from './pa-borough-register.ts';

type Cell = { str: string; x: number; y: number };
type Contest = Pick<
  ContestTally,
  'contestName' | 'magnitude' | 'electionLabel' | 'jurisdictionText' | 'partyText'
>;
type Report = { date: string; county: string } & (
  { pages: readonly (readonly Cell[])[] } | { contests: readonly Contest[] }
);
type Target = {
  county: string; // DCED county name
  code: string; // DCED municipality ID
  pid: string;
  place: string;
  name: string; // Exact DCED name without BORO or BOROUGH
  ambiguous: boolean; // Another active unit in the county has this name
};

function contests(report: Report) {
  const rows: { heading: string; seats: number | null; page: number | null }[] = [];
  if ('contests' in report) {
    const year = report.date.slice(0, 4);
    for (const row of report.contests) {
      if (
        row.partyText !== null ||
        row.jurisdictionText?.toUpperCase() !== report.county ||
        ![year + ' General', year + ' General Election'].includes(row.electionLabel ?? '')
      )
        return [];
      if (/\bcouncil\b/i.test(row.contestName))
        rows.push({ heading: row.contestName.toUpperCase(), seats: row.magnitude, page: null });
    }
  } else {
    for (const [index, page] of report.pages.entries()) {
      for (const item of page) {
        if (!/\bcouncil\b/i.test(item.str)) continue;
        const heading = item.str.toUpperCase();
        const inline = / \(VOTE FOR ([1-9])\)$/.exec(heading);
        const below = page.filter(
          (c) =>
            Math.abs(item.x - c.x) <= 2 &&
            item.y - c.y >= 9 &&
            item.y - c.y <= 16 &&
            /^VOTE FOR [1-9]$/i.test(c.str),
        );
        const counts = [
          ...below.map((c) => Number(c.str.slice(-1))),
          ...(inline ? [Number(inline[1])] : []),
        ];
        rows.push({
          heading: heading.slice(0, inline?.index),
          seats: counts.length === 1 ? (counts[0] ?? null) : null,
          page: index + 1,
        });
      }
    }
  }
  return rows;
}

function regular(rows: ReturnType<typeof contests>, target: Target) {
  const hits = [];
  for (const row of rows) {
    const { heading, seats } = row;
    const contained = (' ' + heading + ' ').includes(' ' + target.name + ' ');
    if (!contained) continue;
    if (/\b(WARD|DISTRICT|AT[ -]LARGE)\b/.test(heading)) return null;
    // Remove only explicit four-year labels. A special, two-year or
    // unexpired race can never be combined with a regular seat count.
    const match =
      /^(?:MEMBER OF COUNCIL|BOROUGH COUNCIL|COUNCIL MEMBER|COUNCIL) (?:(?:4YR|- 4 YR|\(4-YR\)|4 YEAR TERM|FOUR YEAR TERM|\(4 YEAR TERM\)|- [34] FOR 4 YEARS) )?([A-Z .'-]+?)( BOROUGH| BORO)?(?: \(4 YEAR TERM\))?$/.exec(
        heading,
      );
    if (!match || match[1] !== target.name) continue;
    const magnitude = / - ([34]) FOR 4 YEARS /.exec(heading);
    if (
      seats === null ||
      ![3, 4].includes(seats) ||
      (magnitude && Number(magnitude[1]) !== seats) ||
      (target.ambiguous && !match[2])
    )
      return null;
    hits.push({ seats, page: row.page });
  }
  return hits.length === 1 ? hits[0] : null;
}

export function reviewPaCouncils(
  targets: readonly Target[],
  prior: Report,
  current: Report,
): Receipt[] {
  if (
    prior.date !== '2023-11-07' ||
    current.date !== '2025-11-04' ||
    prior.county !== current.county
  )
    return [];
  const first = contests(prior),
    second = contests(current),
    result: Receipt[] = [];
  const county = targets.filter((t) => t.county === prior.county);
  for (const t of county) {
    if (
      !/^\d{5}3$/.test(t.code) ||
      !/^\d{6}$/.test(t.pid) ||
      !/^42\d{5}$/.test(t.place) ||
      !/^[A-Z][A-Z .'-]*$/.test(t.name) ||
      county.filter(
        (o) => o.name === t.name || o.code === t.code || o.pid === t.pid || o.place === t.place,
      ).length !== 1
    )
      continue;
    const a = regular(first, t),
      b = regular(second, t);
    if (!a || !b || a.seats + b.seats !== 7) continue;
    result.push([t.code, t.pid, t.place, t.name, a.seats, a.page, b.seats, b.page]);
  }
  return result;
}
