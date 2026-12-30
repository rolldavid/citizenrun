import type { FieldMeta, TFunction } from '@citizenrun/shared';
import { formatList } from '@citizenrun/shared/pages/words';

import type { SourcesSheetProps } from '@/ui/components/sources-sheet';

import { dayOfCheck, proofDate, proofDayWords } from './proof-day';
import type { ProofCtx } from './proof-day';

export type SheetSource = SourcesSheetProps['sources'][number];
/** A source with a line of its own, as the presenters here word it. */
/** `stale` where a fact it stands behind is past its freshness target. */
export type SourceEntry = SheetSource & { line: string; stale?: boolean };

/**
 * The parts of a proof a source line reads: a served FieldMeta or one built from a row's own proof.
 * `stale` marks a fact past its freshness target (D-945); a proof without it is read as fresh.
 */
export type SourceProof = Pick<
  FieldMeta,
  'sourceUrl' | 'quote' | 'confidence' | 'checkedAt' | 'ruleCitation' | 'sourceWithheld'
> & { stale?: boolean };

type Confidence = FieldMeta['confidence'];
type CanvasLine = { field: 'pay' | 'payLaw' | 'filing' | 'votes'; line: string };

/** One field of a sheet that has a proof. */
type Row = { field: string; label: string; meta: SourceProof };

/** The rows one entry of the sheet stands for, and the canvas line it prints instead of the page's. */
type Group = { id: string; first: Row; rest: Row[]; canvasLine: string | null };

const CONFIDENCE_ORDER: Readonly<Record<Confidence, number>> = { low: 0, medium: 1, high: 2 };

/** The host of an https link without a leading "www.", not shortened; null otherwise. */
export function sourceDomain(sourceUrl: string | null): string | null {
  if (sourceUrl === null) {
    return null;
  }
  let url: URL;
  try {
    url = new URL(sourceUrl);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.hostname === '') {
    return null;
  }
  return url.hostname.replace(/^www\./u, '');
}

/**
 * The text of a source row on a page: "wrencounty.gov. Checked Nov 9.", "Checked today." where the
 * source was read on the office's current day, or "Last confirmed Nov 9." past the fact's target
 * (D-1140). The date carries its year when it is not this year.
 */
export function sourceLine(
  meta: Pick<SourceProof, 'sourceUrl' | 'checkedAt' | 'ruleCitation'> & Partial<SourceProof>,
  t: TFunction,
  ctx: ProofCtx,
): string {
  return sourceDayLine(meta, proofDayWords(meta, t, ctx), t);
}

/** The same with the day already in words. */
export function sourceDayLine(
  meta: Pick<SourceProof, 'sourceUrl' | 'ruleCitation'>,
  day: string,
  t: TFunction,
): string {
  const domain = sourceDomain(meta.sourceUrl);
  if (domain !== null) {
    return t('common:source.lineDay', { domain, day });
  }
  // No link to name: a rule the value was computed from, or nothing.
  return meta.ruleCitation === null
    ? t('common:source.lineNoLinkDay', { day })
    : t('common:source.lineRuleDay', { citation: meta.ruleCitation, day });
}

/**
 * The text of a source row that stands for facts checked on different days: the same source, then
 * the days from the first check to the last. "wrencounty.gov. Checked Oct 12 to Nov 9."
 */
function sourceLineOver(
  meta: SourceProof,
  from: string,
  to: string,
  t: TFunction,
  ctx: ProofCtx,
): string {
  const checked = t('common:proof.checkedRange', {
    from: proofDate(dayOfCheck(from, ctx), ctx),
    to: proofDate(dayOfCheck(to, ctx), ctx),
  });
  const domain = sourceDomain(meta.sourceUrl);
  if (domain !== null) {
    return t('common:source.lineChecked', { domain, checked });
  }
  return meta.ruleCitation === null
    ? t('common:source.lineNoLinkChecked', { checked })
    : t('common:source.lineRuleChecked', { citation: meta.ruleCitation, checked });
}

/** The row whose source was checked longest ago; the first of them when several share the time. */
function oldestOf(first: Row, rest: readonly Row[]): Row {
  let oldest = first;
  for (const row of rest) {
    if (Date.parse(row.meta.checkedAt) < Date.parse(oldest.meta.checkedAt)) {
      oldest = row;
    }
  }
  return oldest;
}

/** The row whose source was checked last; the first of them when several share the time. */
function newestOf(first: Row, rest: readonly Row[]): Row {
  let newest = first;
  for (const row of rest) {
    if (Date.parse(row.meta.checkedAt) > Date.parse(newest.meta.checkedAt)) {
      newest = row;
    }
  }
  return newest;
}

/**
 * The line of a page's source row: the source and the day it was checked, or the days from the
 * first check to the last where its facts were checked on different days. Where every fact is past
 * its freshness target since one day, that is the day it was last confirmed; where only some of
 * them are, or since different days, the line opens with the words that say so (D-945).
 */
function pageLine(first: Row, rest: readonly Row[], t: TFunction, ctx: ProofCtx): string {
  const rows = [first, ...rest];
  // The oldest check names the source, so the line never claims a later check than its oldest field's.
  const oldest = oldestOf(first, rest).meta;
  const newest = newestOf(first, rest).meta;
  const oneDay = dayOfCheck(oldest.checkedAt, ctx) === dayOfCheck(newest.checkedAt, ctx);
  if (oneDay && rows.every((row) => row.meta.stale === true)) {
    return sourceLine(oldest, t, ctx);
  }
  const line = oneDay
    ? sourceLine({ ...oldest, stale: false }, t, ctx)
    : sourceLineOver(oldest, oldest.checkedAt, newest.checkedAt, t, ctx);
  return rows.some((row) => row.meta.stale === true)
    ? t('common:source.withNote', { note: t('common:proof.someStale'), line })
    : line;
}

function entryOf(group: Group, t: TFunction, ctx: ProofCtx): SourceEntry {
  const { first, rest } = group;
  const rows = [first, ...rest];
  let confidence = first.meta.confidence;
  for (const row of rest) {
    if (CONFIDENCE_ORDER[row.meta.confidence] < CONFIDENCE_ORDER[confidence]) {
      confidence = row.meta.confidence;
    }
  }
  const domain = sourceDomain(first.meta.sourceUrl);
  return {
    id: group.id,
    covers: formatList(
      rows.map((row) => row.label),
      t,
    ),
    line: group.canvasLine ?? pageLine(first, rest, t, ctx),
    confidence,
    quote: rows.find((row) => row.meta.quote !== null)?.meta.quote ?? null,
    // A link that is not https is read as no link.
    url: domain === null ? null : first.meta.sourceUrl,
    domain,
    ...(first.meta.sourceWithheld === true ? { withheld: true } : {}),
    ...(rows.some((row) => row.meta.stale === true) ? { stale: true } : {}),
  };
}

/**
 * One sheet entry per distinct source of the given fields, in the order of `labels`. A field with
 * no proof is left out, and a field with no link is an entry of its own. An entry whose fields were
 * checked on different days states the days from the first to the last, and one with a field past
 * its freshness target opens by saying so (D-945). On a card's sheet (`canvasLines` given) the pay
 * proof and the filing-deadline proof are always entries of their own and print the lines the
 * canvas prints (C-SourcesSheet).
 */
export function presentSources(
  fieldMeta: Readonly<Record<string, SourceProof | undefined>>,
  labels: readonly { field: string; label: string }[],
  t: TFunction,
  ctx: ProofCtx,
  canvasLines?: readonly CanvasLine[],
): SourceEntry[] {
  const proofOf = (field: string): SourceProof | undefined =>
    Object.hasOwn(fieldMeta, field) ? fieldMeta[field] : undefined;
  // The field whose proof stands behind the pay a canvas prints.
  const payField = proofOf('payAnnualCents') === undefined ? 'payAmountCents' : 'payAnnualCents';
  const canvasFieldOf = (field: string): 'pay' | 'payLaw' | 'filing' | null => {
    if (canvasLines === undefined) {
      return null;
    }
    if (field === payField) {
      return 'pay';
    }
    if (field === 'payMinCents') {
      return 'payLaw';
    }
    return field === 'filingDeadline' ? 'filing' : null;
  };

  const groups: Group[] = [];
  const byLink = new Map<string, Group>();
  for (const { field, label } of labels) {
    const meta = proofOf(field);
    if (meta === undefined) {
      continue;
    }
    const row: Row = { field, label, meta };
    const canvasField = canvasFieldOf(field);
    if (canvasField !== null) {
      // Its link may be another entry's too, so the entry is named by its field.
      const printed = canvasLines?.find((item) => item.field === canvasField);
      groups.push({
        id: `field:${field}`,
        first: row,
        rest: [],
        canvasLine: printed?.line ?? null,
      });
      continue;
    }
    const link = sourceDomain(meta.sourceUrl) === null ? null : meta.sourceUrl;
    if (link === null) {
      groups.push({ id: `field:${field}`, first: row, rest: [], canvasLine: null });
      continue;
    }
    const known = byLink.get(link);
    if (known === undefined) {
      const group: Group = { id: link, first: row, rest: [], canvasLine: null };
      byLink.set(link, group);
      groups.push(group);
    } else {
      known.rest.push(row);
    }
  }
  return groups.map((group) => entryOf(group, t, ctx));
}
