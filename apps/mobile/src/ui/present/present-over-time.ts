import { assertNever, formatMoney, formatPartDay } from '@citizenrun/shared';
import type { FieldMeta, TFunction } from '@citizenrun/shared';

import type { LineSource, RoleLine } from '@/lib/view-models/over-time.types';
import type { FieldProofProps } from '@/ui/components/field-proof-sheet';

import type { FieldProofBind } from './present-field-proof';
import { sheetDayWords } from './proof-day';
import type { ProofCtx } from './proof-day';

type ProofSource = FieldProofProps['sources'][number];
type Confidence = FieldMeta['confidence'];

const SURE: Readonly<Record<Confidence, number>> = { low: 0, medium: 1, high: 2 };

/** Two roles share the one line only where their words together are this short; shorter still beside a count. */
const TWO_ROLES_MAX = 48;
const TWO_AND_MORE_MAX = 36;

/** The parts of a line, one after another: "2015 to 2019 · Seat 3". */
export function joinDots(parts: readonly string[], t: TFunction): string {
  return parts.reduce(
    (head, next) => (head === '' ? next : t('common:overTime.joined', { head, next })),
    '',
  );
}

/** The same with how many more there are than the line says; the dot stays with the number. */
export function dotsAndMore(parts: readonly string[], more: number, t: TFunction): string {
  const head = joinDots(parts, t);
  return more === 0 ? head : t('common:overTime.andMore', { head, count: more });
}

/** The words alone, for two sentences that may differ in their marks and capitals only. */
const wordsAlone = (text: string): string =>
  (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join(' ');

/** The quote, or null where it only says again what the sheet has said of it in other marks. */
export function quoteBeside(quote: string | null, said: readonly (string | null)[]): string | null {
  return quote !== null &&
    said.some((line) => line !== null && wordsAlone(line) === wordsAlone(quote))
    ? null
    : quote;
}

/** The roles the one line says, each once, and how many it leaves out. */
function shownRoles(roles: readonly Pick<RoleLine, 'text'>[]): { shown: string[]; more: number } {
  const texts = [...new Set(roles.map(({ text }) => text))];
  const [first = '', second] = texts;
  const most = texts.length > 2 ? TWO_AND_MORE_MAX : TWO_ROLES_MAX;
  const both = second !== undefined && first.length + second.length <= most;
  const shown = texts.slice(0, both ? 2 : 1);
  return { shown, more: texts.length - shown.length };
}

/** How many roles the one line of a holder leaves out. */
export function rolesLeftOut(roles: readonly Pick<RoleLine, 'text'>[]): number {
  return shownRoles(roles).more;
}

/**
 * The roles of a holder as one short line: the most important first, a second one where both are
 * short, and how many more there are. Null for a holder with none.
 */
export function presentRoleLine(
  roles: readonly Pick<RoleLine, 'text'>[],
  t: TFunction,
): string | null {
  const { shown, more } = shownRoles(roles);
  return shown.length === 0 ? null : dotsAndMore(shown, more, t);
}

/**
 * The source the line of roles is as old as: of the roles it says, one not confirmed since before
 * any other, else the one read longest ago. Null for a holder with none.
 */
export function roleLineSource(roles: readonly RoleLine[]): LineSource | null {
  const { shown } = shownRoles(roles);
  return roles
    .filter(({ text }) => shown.includes(text))
    .reduce<LineSource | null>(
      (oldest, { source }) =>
        oldest === null ||
        (source.stale === oldest.stale
          ? (source.checkedOn ?? '') < (oldest.checkedOn ?? '')
          : source.stale)
          ? source
          : oldest,
      null,
    );
}

/** One source of a sheet, with what stands over its quote. */
export function sourceOfLine(
  source: LineSource,
  said: string | null,
  t: TFunction,
  ctx: ProofCtx,
  /** What the sheet says of it in another place: its head, or the first words of `said`. */
  alsoSaid: readonly string[] = [],
): ProofSource {
  return {
    publisher:
      source.host ?? (source.withheld ? t('common:proof.withheld') : t('common:overTime.noLink')),
    url: source.url,
    quote: quoteBeside(source.quote, [said, ...alsoSaid]),
    checked:
      source.checkedOn === null
        ? t('common:overTime.checkedNotKnown')
        : sheetDayWords([source.checkedOn], source.stale, t, ctx),
    value: said,
  };
}

/** The least sure of several; null where none states how sure it is. */
function leastOf(confidences: readonly (Confidence | null)[]): Confidence | null {
  return confidences.reduce<Confidence | null>(
    (low, each) => (each !== null && (low === null || SURE[each] < SURE[low]) ? each : low),
    null,
  );
}

function confidenceWords(confidence: Confidence, t: TFunction): string {
  switch (confidence) {
    case 'high':
      return t('common:ui.confidence.high');
    case 'medium':
      return t('common:ui.confidence.medium');
    case 'low':
      return t('common:ui.confidence.low');
    default:
      return assertNever(confidence);
  }
}

/** C-FieldProofSheet's props for lines that stand together, as sure as the least sure of them. */
export function proofOfLines(
  head: { label: string; value: string },
  sources: readonly ProofSource[],
  confidences: readonly (Confidence | null)[],
  t: TFunction,
  bind: FieldProofBind,
): FieldProofProps {
  const least = leastOf(confidences);
  return {
    ...head,
    sources,
    confidence: least === null ? null : confidenceWords(least, t),
    ...(least === null ? {} : { confidenceLevel: least }),
    cadence: null,
    derived: null,
    ruleCitation: null,
    disputed: null,
    stale: null,
    ...bind,
  };
}

/** What is known of a role: its name where the sheet's head does not say it, since when, who gave it. */
function saidOfRole(role: RoleLine, named: boolean, t: TFunction, ctx: ProofCtx): string | null {
  const parts = [
    ...(named ? [] : [role.text]),
    ...(role.since === null
      ? []
      : [t('common:overTime.since', { date: formatPartDay(role.since, ctx.locale) })]),
    ...(role.chosenBy === null ? [] : [t('common:overTime.chosenBy', { who: role.chosenBy })]),
  ];
  return parts.length === 0 ? null : joinDots(parts, t);
}

/** Every role with where it was read, and the pay of the post under it, for a sheet. */
function roleSources(
  roles: readonly RoleLine[],
  named: boolean,
  t: TFunction,
  ctx: ProofCtx,
): ProofSource[] {
  return roles.flatMap((role) => [
    sourceOfLine(role.source, saidOfRole(role, named, t, ctx), t, ctx, [role.text]),
    ...(role.pay === null
      ? []
      : [
          sourceOfLine(
            role.pay.source,
            t('common:overTime.rolePay', {
              role: role.text,
              amount: formatMoney(role.pay.annualCents, ctx.locale),
            }),
            t,
            ctx,
          ),
        ]),
  ]);
}

const surenessOf = (roles: readonly RoleLine[]): (Confidence | null)[] =>
  roles.flatMap(({ source, pay }) => [source.confidence, pay?.source.confidence ?? null]);

/** The sheet behind the line of roles: every role, since when, and the words of its source. */
export function presentRoleProof(
  roles: readonly RoleLine[],
  t: TFunction,
  ctx: ProofCtx,
  bind: FieldProofBind,
): FieldProofProps {
  const texts = [...new Set(roles.map(({ text }) => text))];
  return proofOfLines(
    {
      label: t('common:overTime.role', { count: texts.length }),
      value: joinDots(texts, t),
    },
    roleSources(roles, roles.length === 1, t, ctx),
    surenessOf(roles),
    t,
    bind,
  );
}

/** The footing of a holder's name with that of their roles under it. */
export function withRoleSources(
  proof: FieldProofProps,
  roles: readonly RoleLine[],
  t: TFunction,
  ctx: ProofCtx,
): FieldProofProps {
  if (roles.length === 0) {
    return proof;
  }
  const { confidenceLevel = null, confidence } = proof;
  const least = leastOf([confidenceLevel, ...surenessOf(roles)]);
  return {
    ...proof,
    sources: [...proof.sources, ...roleSources(roles, false, t, ctx)],
    confidence: least === null ? confidence : confidenceWords(least, t),
    ...(least === null ? {} : { confidenceLevel: least }),
  };
}
