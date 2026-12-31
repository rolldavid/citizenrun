import { formatDate } from '../i18n/format/date.ts';
import type { TFunction } from '../i18n/format/t-function.ts';
import { incomingDayText } from '../office/incoming-day.ts';
import type { OfficeDetail } from '../schemas/index.ts';
import { partyLabel } from '../text/party-label.ts';
import { sentOrNull } from '../text/sent-or-null.ts';
import { statesTermEnd, termHasRun } from '../time/term.ts';
import { partyFactsOf, proofOf } from './depth.ts';
import { agreed } from './office-about.ts';
import type { HolderDepth, OfficeDepth } from './depth.types.ts';
import type { RoleLine } from './over-time.types.ts';
import { joinDots, partyWords, presentRoleLine } from './words.ts';
import type { PageCtx } from './words.ts';

// The holders of an office in words, at the page's top and in "Who holds it" alike.

type Holder = OfficeDetail['officeholders'][number];
type Held = readonly { holder: Holder }[];

/** The depth facts of one holder: the entry at the holder's place, else the one of the same person. */
function holderDepthOf(
  depth: OfficeDepth,
  officeholders: Held,
  holder: Holder,
): HolderDepth | undefined {
  const index = officeholders.findIndex((each) => each.holder === holder);
  const placed = depth.holders[index];
  return placed !== undefined && placed.personId === holder.person.id
    ? placed
    : depth.holders.find((each) => each.personId === holder.person.id);
}

/**
 * The day the holder's term was to end, whatever it rests on. The term stays attached to the seat: a
 * date before the holder took the seat is not this term's.
 */
function ownTermEnd(each: HolderDepth | undefined): string | null {
  const value = each?.termEndsOn.value ?? null;
  const since = each?.since.value ?? null;
  return value !== null && since !== null && value < since ? null : value;
}

/** The day the holder's term ends, where the row states it. */
function shownTermEnd(each: HolderDepth | undefined): string | null {
  if (each === undefined) {
    return null;
  }
  // The mark is the bundle's own statement, and says more than the date the term was to end.
  if (each.termEndedOn.value !== null) {
    return each.termEndedOn.value;
  }
  const meta = each.termEndsOn.proof?.meta ?? null;
  return meta !== null && statesTermEnd(meta) ? ownTermEnd(each) : null;
}

/** Whether a stated term end is past by the office's own calendar: it is then never said as ahead (D-1111). */
function termOver(office: OfficeDetail, termEnd: string | null, ctx: PageCtx): boolean {
  return termEnd !== null && termHasRun(termEnd, office.jurisdiction.timezone, ctx.now);
}

/**
 * One holder as the page words them, at its top and in "Who holds it" alike (D-944): the year the
 * holder took the seat, the day the term ends or ran to and the party on one line. A term that ended
 * by law with nobody after it says so (D-1111).
 */
function holderLine(
  office: OfficeDetail,
  holder: Holder,
  each: HolderDepth | undefined,
  t: TFunction,
  ctx: PageCtx,
): string {
  const { person } = holder;
  // A seat that closed with its government states that day, not its term's.
  const closedOn = sentOrNull(holder.until);
  const termEnd = closedOn === null ? shownTermEnd(each) : null;
  const end = termEnd === null ? null : formatDate(termEnd, ctx.locale, 'medium');
  const ended = sentOrNull(holder.termEndedOn) !== null;
  // A term that ended by law is over on the API's word, whatever this clock says.
  const over = ended || termOver(office, termEnd, ctx);
  // A last day that has passed and is not stated: the words of a holder of today would be untrue.
  const past = closedOn === null && termEnd === null && termOver(office, ownTermEnd(each), ctx);
  const year = holder.since === null ? null : holder.since.slice(0, 4);
  let line: string;
  if (closedOn !== null) {
    // The seat closed with its government, whatever the term's own end was to be (D-1111).
    const last = formatDate(closedOn, ctx.locale, 'medium');
    line =
      holder.seatLabel !== null && holder.seatLabel !== ''
        ? t('office:holder.endedSeat', { seat: holder.seatLabel, end: last })
        : year === null
          ? t('office:holder.endedUntil', { end: last })
          : t('office:holder.endedFrom', { since: year, end: last });
  } else if (holder.seatLabel !== null && holder.seatLabel !== '') {
    const seat =
      year === null || ended || past
        ? holder.seatLabel
        : t('office:holder.seatSince', {
            seat: holder.seatLabel,
            since: t('office:holder.since', { year }),
          });
    line =
      end === null
        ? seat
        : over
          ? t('office:holder.termRan', { holder: seat, date: end })
          : t('office:holder.term', { holder: seat, date: end });
  } else if (year !== null) {
    line = past
      ? t('office:holder.took', { since: year })
      : end === null
        ? t('office:holder.since', { year })
        : ended
          ? t('office:holder.tookRan', { since: year, end })
          : over
            ? t('office:holder.sinceRan', { since: year, end })
            : t('office:holder.sinceUntil', { since: year, end });
  } else {
    line = past
      ? t('office:holder.lastKnown')
      : end === null
        ? t('office:holder.current')
        : over
          ? t('office:holder.ran', { end })
          : t('office:holder.until', { end });
  }
  // Where another source names somebody else, nobody is said to hold the office for certain.
  const said = each?.name?.disputed === true ? t('office:holder.lastKnown') : line;
  const party = partyWords(each?.party ?? partyFactsOf(person, office.partisan), t);
  return party === null ? said : joinDots([said, party], t);
}

/**
 * That a holder has reached the term limit, or is not running. The answer sends it only while it
 * speaks for the next vote on the seat. A term limit no source states is a count, and is not said.
 */
function leavingLine(holder: Holder, t: TFunction): string | null {
  const leaving = sentOrNull(holder.leaving);
  const proof = proofOf(leaving?.meta);
  if (leaving === null || proof === null || !agreed(proof)) {
    return null;
  }
  const counted = leaving.meta.derived !== undefined;
  if (leaving.reason === 'term_limited') {
    return counted ? null : t('office:holder.termLimited');
  }
  return counted ? t('office:holder.notFiled') : t('office:holder.notRunning');
}

/** What the page says of one holder, line by line; null for what it does not say. */
export type HolderWords = {
  /** The seat, the years and the party. */
  line: string;
  /** What they do inside the body they sit in: "Council president". */
  duty: string | null;
  /** That the holder is not in the next race for the seat. */
  leaving: string | null;
  /** "Faces a retention vote on Nov 7, 2028." */
  retention: string | null;
};

/** Every holder in the same words, in the order sent. */
export function holderWords(
  office: OfficeDetail,
  officeholders: Held,
  depth: OfficeDepth,
  roles: Readonly<Record<string, readonly RoleLine[]>>,
  t: TFunction,
  ctx: PageCtx,
): HolderWords[] {
  return officeholders.map(({ holder }) => {
    const each = holderDepthOf(depth, officeholders, holder);
    const retentionNext = each?.retentionNext ?? null;
    return {
      line: holderLine(office, holder, each, t, ctx),
      duty: presentRoleLine(roles[holder.person.id] ?? [], t),
      leaving: leavingLine(holder, t),
      retention:
        retentionNext === null
          ? null
          : t('office:holder.retentionNext', {
              date: formatDate(retentionNext, ctx.locale, 'medium'),
            }),
    };
  });
}

type IncomingDay = Omit<NonNullable<OfficeDetail['incomingWinners']>, 'earlier'>;

/**
 * The winners who do not hold the office yet (D-1134), each with the line that says when the term
 * begins: the result proves no more. Empty where the answer sends nobody.
 */
export function incomingWords(
  office: OfficeDetail,
  t: TFunction,
  ctx: PageCtx,
): { name: string; line: string }[] {
  const incoming = sentOrNull(office.incomingWinners);
  if (incoming === null) {
    return [];
  }
  // The seats of a board can be won in the general and in a runoff after it, each on its own day.
  const days: IncomingDay[] = [incoming, ...(sentOrNull(incoming.earlier) ?? [])];
  return days.flatMap((day) =>
    day.names.map((name) => ({
      name,
      line: incomingDayText(day, office.jurisdiction.timezone, ctx.now, t, ctx.locale),
    })),
  );
}

/**
 * Formats a holder's term-origin / party provenance line for partisan-by-law seats:
 * - Appointed holder (no vote began this term): `"Appointed on DAY. No vote for this seat yet."`
 * - Nonpartisan / unknown partisan mark or disputed party: `null` (never shows a party)
 * - Stated no party on a partisan ballot: `"Stated no party"`
 * - Single party line with election year: `"Ran as PARTY, YEAR"`
 * - Multiple fusion / cross-filed ballot lines with election year: `"Ran on the lines of PARTIES, YEAR"`
 */
export function holderTermPartyLine(
  input: {
    readonly partisan: boolean | null;
    readonly appointedOn?: string | null;
    readonly party?: string | null;
    readonly ballotLines?: readonly string[];
    readonly electionYear?: number | string | null;
    readonly statedNoParty?: boolean;
    readonly disputed?: boolean;
  },
  t: TFunction,
  locale = 'en',
): string | null {
  if (input.appointedOn !== undefined && input.appointedOn !== null && input.appointedOn !== '') {
    return t('office:holder.appointedNoVote', {
      date: formatDate(input.appointedOn, locale, 'long'),
    });
  }
  if (input.partisan !== true || input.disputed === true) {
    return null;
  }
  if (input.statedNoParty === true) {
    return t('office:holder.statedNoParty');
  }
  const year =
    input.electionYear !== undefined && input.electionYear !== null
      ? String(input.electionYear)
      : null;
  const lines = [
    ...(input.party !== undefined && input.party !== null ? [input.party] : []),
    ...(input.ballotLines ?? []),
  ].filter((line, idx, arr) => line !== '' && arr.indexOf(line) === idx);
  if (lines.length === 0 || year === null) {
    return null;
  }
  if (lines.length === 1) {
    const [only] = lines;
    return only === undefined
      ? null
      : t('office:holder.ranAs', { party: partyLabel(only, t), year });
  }
  return t('office:holder.ranOnLines', {
    parties: lines.map((line) => partyLabel(line, t)).join(t('common:party.fusionJoin')),
    year,
  });
}
