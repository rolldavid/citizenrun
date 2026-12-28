import { formatNumber, formatPartDay } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';

import type { LineSource, PastHolderEntry, PastHolders } from '@/lib/view-models/over-time.types';
import type { FieldProofProps } from '@/ui/components/field-proof-sheet';
import { formatList } from '@/ui/present/list';
import type { FieldProofBind } from '@/ui/present/present-field-proof';
import { joinDots, proofOfLines, quoteBeside, sourceOfLine } from '@/ui/present/present-over-time';
import { sourceDomain } from '@/ui/present/present-sources';
import { oldestCheck, proofDayWords } from '@/ui/present/proof-day';
import type { ProofCtx } from '@/ui/present/proof-day';

import { OFFICE_TEST_IDS } from './office-test-ids';

export type PastHolderRow = {
  key: string;
  name: string;
  /** "Seat 3 · 2015 to 2019"; null where neither is known. */
  line: string | null;
  /** The person's page; null for a name without one. */
  href: string | null;
  testID: string;
};

type Days = Pick<PastHolderEntry, 'from' | 'to' | 'days'>;

/** The year of a year, a month or a day; null where it names none. */
function yearOf(day: string | null): string | null {
  return /^\d{4}(?=$|-)/u.exec(day ?? '')?.[0] ?? null;
}

/**
 * The years in office, as far as they are known: "2015 to 2019", "2019", "until 2019", "from 2015".
 * Where the days are those of the lists that name the person, the words say so: they may have come
 * before the first of them and left after the last.
 */
export function pastYears({ from: first, to: last, days }: Days, t: TFunction): string | null {
  const [from, to] = [yearOf(first), yearOf(last)];
  if (days === 'listed') {
    if (from !== null && to !== null && from < to) {
      return t('office:past.listedRange', { from, to });
    }
    const year = to ?? from;
    return year === null ? null : t('office:past.listed', { year });
  }
  if (from !== null && to !== null) {
    return from < to ? t('office:past.range', { from, to }) : to;
  }
  if (to !== null) {
    return t('office:past.until', { year: to });
  }
  return from === null ? null : t('office:past.from', { year: from });
}

/** The people who held the office before, the newest first as sent. */
export function presentPastHolders(
  { entries }: PastHolders,
  t: TFunction,
  /** Whether the office has more than one seat: only then does a row name its own. */
  seats: boolean,
): PastHolderRow[] {
  return entries.map((entry, place) => {
    const parts = [seats ? entry.seatLabel : null, pastYears(entry, t)].filter(
      (part): part is string => part !== null && part !== '',
    );
    return {
      key: entry.key,
      name: entry.name,
      line: parts.length === 0 ? null : joinDots(parts, t),
      href: entry.href,
      testID: `${OFFICE_TEST_IDS.pastHolder}-${String(place + 1)}`,
    };
  });
}

/** How they came into the seat; null where it is not known, or a word a later server sends. */
function chosenWords(chosen: PastHolderEntry['chosen'], t: TFunction): string | null {
  switch (chosen) {
    case 'elected':
      return t('office:past.elected');
    case 'appointed':
      return t('office:past.appointed');
    case null:
    default:
      return null;
  }
}

/** What a sheet says of one person: the name, how they came into the seat, and the exact days. */
function saidOf(entry: PastHolderEntry, t: TFunction, ctx: ProofCtx): string {
  const { from, to, days, chosen, name } = entry;
  const day = (part: string): string => formatPartDay(part, ctx.locale);
  const term =
    days === 'listed'
      ? from === null || from === to
        ? t('office:past.listed', { year: day(to) })
        : t('office:past.listedRange', { from: day(from), to: day(to) })
      : from === null
        ? t('office:past.until', { year: day(to) })
        : t('office:past.range', { from: day(from), to: day(to) });
  const how = chosenWords(chosen, t);
  return joinDots([name, term, ...(how === null ? [] : [how])], t);
}

/** The people one page names: a line each, with the words of the page where they differ by person. */
function namedOn(people: readonly PastHolderEntry[], t: TFunction, ctx: ProofCtx): string {
  const together = new Set(people.map(({ source }) => source.quote)).size === 1;
  const lines = people.map((entry) => {
    const said = saidOf(entry, t, ctx);
    return { said, quote: together ? null : quoteBeside(entry.source.quote, [said]) };
  });
  return lines
    .map(({ said, quote }) =>
      quote === null ? said : `${said}\n${t('common:ui.sources.quote', { quote })}`,
    )
    .join(lines.some(({ quote }) => quote !== null) ? '\n\n' : '\n');
}

/**
 * The sources of the people on show in one sheet: each page once, with whom it names, when, and in
 * what words. A last day read from a later list that names somebody else has that list as well.
 */
export function presentPastProof(
  { entries, total }: PastHolders,
  t: TFunction,
  ctx: ProofCtx,
  bind: FieldProofBind,
): FieldProofProps {
  const pages = new Map<string, PastHolderEntry[]>();
  const later = new Map<string, { source: LineSource; on: string; names: string[] }>();
  for (const entry of entries) {
    const { source, next, name } = entry;
    const page = JSON.stringify([source.url, source.withheld, source.checkedOn]);
    pages.set(page, [...(pages.get(page) ?? []), entry]);
    if (next !== null && next.url !== null) {
      const list = JSON.stringify([next.url, next.on]);
      later.set(list, {
        source: { ...source, url: next.url, host: sourceDomain(next.url), quote: null },
        on: next.on,
        names: [...(later.get(list)?.names ?? []), name],
      });
    }
  }
  return proofOfLines(
    {
      label: t('office:past.title'),
      value:
        entries.length < total
          ? t('office:past.termsSome', {
              shown: formatNumber(entries.length, ctx.locale),
              total: formatNumber(total, ctx.locale),
            })
          : t('office:past.terms', { count: total, total: formatNumber(total, ctx.locale) }),
    },
    [
      ...[...pages.values()].flatMap((people) => {
        const quotes = [...new Set(people.map(({ source }) => source.quote))];
        const [first] = people;
        return first === undefined
          ? []
          : [
              sourceOfLine(
                { ...first.source, quote: quotes.length === 1 ? (quotes[0] ?? null) : null },
                namedOn(people, t, ctx),
                t,
                ctx,
              ),
            ];
      }),
      ...[...later.values()].map(({ source, on, names }) =>
        sourceOfLine(
          source,
          t('office:past.notOnList', {
            day: formatPartDay(on, ctx.locale),
            names: formatList(names, t),
          }),
          t,
          ctx,
        ),
      ),
    ],
    entries.map(({ source }) => source.confidence),
    t,
    bind,
  );
}

/** One line for the sources of them all: the one site they were read from, else how many pages. */
export function pastSourceText(
  { entries }: PastHolders,
  t: TFunction,
  ctx: ProofCtx,
): string | null {
  const [first] = entries;
  if (first === undefined) {
    return null;
  }
  const hosts = new Set(entries.map(({ source }) => source.host));
  if (hosts.size > 1) {
    return t('office:past.sources');
  }
  const { checked, publisher } = sourceOfLine(first.source, null, t, ctx);
  const [day, ...others] = entries.flatMap(({ source }) => source.checkedOn ?? []);
  return t('common:source.lineDay', {
    domain: publisher,
    // One day for them all: the oldest, so nothing is said to be read later than it was.
    day:
      day === undefined
        ? checked
        : proofDayWords({ checkedAt: oldestCheck(day, others, ctx) }, t, ctx),
  });
}
