// Cross-office mover detection and vacated-seat watch for Rhode Island officeholders.
//
// Compares continuing holders (for example 2024 winners whose term runs into 2027/2028) against
// incoming winners of a later election in the same municipality. Enforces three safety rules:
// 1. Place scoping: an identical name in two different towns is never treated as the same person.
// 2. Non-destructive watching: never vacates or closes a prior seat on a guess; shows both
//    offices and emits a watch record (with `watchFrom`, e.g. 2027-01-05) until corroborated by
//    a resignation, special election, or town-page update.
// 3. Intervening specials: flags municipalities that held special council elections between the
//    2024 and 2026 general elections so a 2024 result alone is not treated as proof of a holder.

export const RI_NEW_TERM_WATCH_DATE = '2027-01-05';

export type RiContinuingHolder = {
  readonly officeKey: string;
  readonly officeTypeId: string;
  readonly seatLabel: string | null;
  readonly municipality: string;
  readonly personKey: string;
  readonly personName: string;
  readonly electedOn: string | null;
  readonly termEnd: string | null;
};

export type RiIncomingWinner = {
  readonly officeKey: string;
  readonly officeTypeId: string;
  readonly seatLabel: string | null;
  /** Municipalities overlapping the won office (one for local seats, one or more for legislative districts). */
  readonly municipalities: readonly string[];
  readonly personKey: string | null;
  readonly personName: string;
  readonly electionDate: string;
  readonly takesOfficeOn: string;
  /** Optional second independent corroborating fact (same person ID, town confirmation, or resignation notice). */
  readonly corroboratedFact?: string | null;
};

export type RiMoverStatus =
  'watch_for_resignation' | 'dual_office_allowed' | 'intervening_special_election';

export type RiMoverSeatWatch = {
  readonly priorOfficeKey: string;
  readonly priorOfficeTypeId: string;
  readonly priorSeatLabel: string | null;
  readonly newOfficeKey: string;
  readonly newOfficeTypeId: string;
  readonly municipality: string;
  readonly nameKey: string;
  readonly watchFrom: string;
  readonly status: RiMoverStatus;
  /** True only when a second independent fact corroborates the person join or seat status. */
  readonly corroborated: boolean;
  /** Always false: a mover match alone never closes or empties the prior seat. */
  readonly closesPriorSeat: false;
  readonly reason: string;
};

const SUFFIX_RE = /\b(?:jr|sr|ii|iii|iv|v|vi)\b\.?/giu;
const STATE_LEGISLATIVE_TYPES: ReadonlySet<string> = new Set(['state-house', 'state-senate']);
const DUAL_ALLOWED_LOCAL_TYPES: ReadonlySet<string> = new Set(['city-council']);
const RESIGNATION_WATCH_PRIOR_TYPES: ReadonlySet<string> = new Set([
  'school-board',
  'mayor',
  'city-officer',
  'trial-judge',
]);

function normalizePlace(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^(?:city|town)\s+of\s+/iu, '')
    .replace(/\s+(?:city|town|school\s+department|school\s+committee)$/iu, '')
    .replace(/\s+/gu, ' ');
}

/** Normalizes a person's name for exact-name matching within one Rhode Island municipality. */
export function normalizeRiMoverName(raw: string): string {
  const tokens = raw
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/['’"“”.,]/gu, ' ')
    .replace(SUFFIX_RE, ' ')
    .toLowerCase()
    .split(/\s+/u)
    .filter((token) => token.length > 1);
  if (tokens.length < 2) return '';
  return `${tokens[0] ?? ''} ${tokens[tokens.length - 1] ?? ''}`;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Joins sitting Rhode Island holders whose term continues past the incoming term start with new
 * election winners in the same municipality, flagging potentially open seats for observation
 * without ever vacating or removing a sitting holder on a guess.
 */
export function detectRiCrossOfficeMovers(input: {
  readonly continuing: readonly RiContinuingHolder[];
  readonly winners: readonly RiIncomingWinner[];
  /** Lower-case municipality names that had intervening candidate-seat special elections. */
  readonly interveningSpecialPlaces?: ReadonlySet<string>;
}): readonly RiMoverSeatWatch[] {
  const specialPlaces = new Set(
    [...(input.interveningSpecialPlaces ?? [])].map((place) => normalizePlace(place)),
  );
  const watches: RiMoverSeatWatch[] = [];
  const seen = new Set<string>();

  for (const prior of input.continuing) {
    const priorPlace = normalizePlace(prior.municipality);
    const priorNameKey = normalizeRiMoverName(prior.personName);
    if (priorPlace === '' || priorNameKey === '') continue;

    for (const winner of input.winners) {
      if (prior.officeKey === winner.officeKey) continue;
      // Only watch prior terms that continue on or past the incoming office's start date.
      if (prior.termEnd !== null && prior.termEnd <= winner.takesOfficeOn) continue;

      const winnerNameKey = normalizeRiMoverName(winner.personName);
      if (winnerNameKey !== priorNameKey) continue;

      const winnerPlaces = new Set(winner.municipalities.map(normalizePlace).filter(Boolean));
      // Strict same-municipality scoping: identical names in two towns are never the same person.
      if (!winnerPlaces.has(priorPlace)) continue;

      const dedupeKey = `${prior.officeKey}|${winner.officeKey}|${priorNameKey}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      const hasSpecialBetween =
        specialPlaces.has(priorPlace) &&
        prior.electedOn !== null &&
        prior.electedOn < winner.electionDate &&
        prior.officeTypeId === 'city-council';

      const samePersonId =
        winner.personKey !== null &&
        winner.personKey !== '' &&
        winner.personKey === prior.personKey;
      const corroborated =
        samePersonId ||
        (winner.corroboratedFact !== undefined &&
          winner.corroboratedFact !== null &&
          winner.corroboratedFact.trim() !== '');

      let status: RiMoverStatus;
      let reason: string;
      if (hasSpecialBetween) {
        status = 'intervening_special_election';
        reason =
          'Municipality held an intervening council special election; prior general result alone does not confirm current occupancy.';
      } else if (
        STATE_LEGISLATIVE_TYPES.has(winner.officeTypeId) &&
        DUAL_ALLOWED_LOCAL_TYPES.has(prior.officeTypeId)
      ) {
        status = 'dual_office_allowed';
        reason =
          'Winner holds both a General Assembly seat and a municipal council seat; show both offices and close neither.';
      } else if (RESIGNATION_WATCH_PRIOR_TYPES.has(prior.officeTypeId)) {
        status = 'watch_for_resignation';
        reason =
          'Continuing officeholder won another office; watch for resignation from term start without emptying the prior seat on a guess.';
      } else {
        status = 'watch_for_resignation';
        reason =
          'Cross-office move in the same municipality; show both offices and await corroborating resignation or roster update.';
      }

      watches.push({
        priorOfficeKey: prior.officeKey,
        priorOfficeTypeId: prior.officeTypeId,
        priorSeatLabel: prior.seatLabel,
        newOfficeKey: winner.officeKey,
        newOfficeTypeId: winner.officeTypeId,
        municipality: prior.municipality,
        nameKey: priorNameKey,
        watchFrom: winner.takesOfficeOn || RI_NEW_TERM_WATCH_DATE,
        status,
        corroborated,
        closesPriorSeat: false,
        reason,
      });
    }
  }

  return watches.sort(
    (a, b) =>
      byteOrder(a.municipality.toLowerCase(), b.municipality.toLowerCase()) ||
      byteOrder(a.priorOfficeKey, b.priorOfficeKey) ||
      byteOrder(a.newOfficeKey, b.newOfficeKey),
  );
}
