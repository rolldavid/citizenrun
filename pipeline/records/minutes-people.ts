// The people of a minutes body (PIPE-records-minutes rule P1, D-942 O-Q): a printed name links to a
// person through a reviewed alias of the state's alias table, or automatically when its family
// name is that of exactly one current or former holder of the body's offices whose holding covered
// the meeting, and any printed given name or initial agrees with that holder's. Anything else
// writes no row and goes to the person-match queue (OI-records-person-matches). The model never
// sees a roster: matching is code (INV-72). Pure: no clock, network or bucket.
import { aliasNameKey } from '../lib/data-files-records.ts';
import type { RecordsAliasesFile } from '../lib/data-files.ts';

/** How a printed name reached a person. */
export type MinutesLinkBasis = 'alias' | 'minutes_unique_surname';

/** Why a printed name reached nobody. */
export type MinutesQueueReason =
  'title_only' | 'no_holder' | 'shared_family_name' | 'given_name_disagrees' | 'alias_not_in_body';

/** A current or former holder of one of the body's offices, as the people facts give them. */
export type MinutesHolder = {
  readonly person: string;
  readonly office: string | null;
  /** The person's whole name; null when unknown. */
  readonly name: string | null;
  /** B-people `last_name`; null when unknown (the whole name's last word is used). */
  readonly lastName: string | null;
  /** The day the holding began; null when unknown. */
  readonly since: string | null;
  /** The last day of the holding; null or omitted when the person still holds the office. */
  readonly until?: string | null;
};

export type MinutesNameLink =
  | { readonly kind: 'linked'; readonly person: string; readonly basis: MinutesLinkBasis }
  | { readonly kind: 'queued'; readonly reason: MinutesQueueReason };

/** Words a minutes record prints before or after a member's name that are no part of it. */
const TITLE_WORDS: ReadonlySet<string> = new Set([
  'MR',
  'MRS',
  'MS',
  'MISS',
  'DR',
  'HON',
  'HONORABLE',
  'MAYOR',
  'VICE',
  'DEPUTY',
  'PRO',
  'TEM',
  'TEMPORE',
  'CHAIR',
  'CHAIRMAN',
  'CHAIRWOMAN',
  'CHAIRPERSON',
  'PRESIDENT',
  'COUNCILMEMBER',
  'COUNCILMAN',
  'COUNCILWOMAN',
  'COUNCILOR',
  'COUNCILLOR',
  'COUNCIL',
  'MEMBER',
  'MEMBERS',
  'ALDERMAN',
  'ALDERWOMAN',
  'ALDERPERSON',
  'ALDER',
  'COMMISSIONER',
  'SUPERVISOR',
  'TRUSTEE',
  'DIRECTOR',
  'BOARDMEMBER',
  'BOARD',
  'SELECTMAN',
  'SELECTWOMAN',
  'SELECTPERSON',
  'CLERK',
  'TREASURER',
  'SECRETARY',
  'JUDGE',
  'SQUIRE',
  'JR',
  'SR',
  'II',
  'III',
  'IV',
]);

/** Name tokens with initials kept: NFKD, marks removed, upper case, A to Z only. */
function tokens(name: string): string[] {
  return name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toUpperCase()
    .replace(/[^A-Z ]/g, ' ')
    .split(' ')
    .filter((token) => token !== '');
}

/** A printed name's given tokens and family name, titles and suffixes set aside; null for a title only. */
export function printedNameParts(
  name: string,
): { readonly given: readonly string[]; readonly family: string } | null {
  // "Smith, John" prints the family name first.
  const comma = name.indexOf(',');
  const ordered = comma > 0 ? `${name.slice(comma + 1)} ${name.slice(0, comma)}` : name;
  const words = tokens(ordered).filter((token) => !TITLE_WORDS.has(token));
  const family = words.at(-1);
  if (family === undefined || family.length < 2) return null;
  return { given: words.slice(0, -1), family };
}

function holderParts(holder: MinutesHolder): { given: string[]; family: string } | null {
  const whole = holder.name === null ? [] : tokens(holder.name).filter((t) => !TITLE_WORDS.has(t));
  const lastTokens = holder.lastName === null ? [] : tokens(holder.lastName);
  const family = lastTokens.at(-1) ?? whole.at(-1);
  if (family === undefined) return null;
  return { given: whole.filter((token) => token !== family), family };
}

/** Every printed given name or initial agrees with one of the holder's given names. */
function givenAgrees(printed: readonly string[], holder: readonly string[]): boolean {
  return printed.every((token) =>
    token.length === 1
      ? holder.some((given) => given.startsWith(token))
      : holder.some((given) => given === token || (given.length === 1 && token.startsWith(given))),
  );
}

function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/**
 * A holding covered the meeting: it had not ended before the meeting (`until` null or on/after
 * `meetingDate`), and it had begun on or before the meeting (or, with no start known, the meeting
 * falls within a year of the holding's end or the run date).
 */
function heldAt(holder: MinutesHolder, meetingDate: string, today: string): boolean {
  const until = holder.until ?? null;
  if (until !== null && meetingDate > until) return false;
  if (holder.since !== null) return holder.since <= meetingDate;
  const end = until !== null && until < today ? until : today;
  return meetingDate >= addDays(end, -365) && meetingDate <= end;
}

/**
 * Rule P1 for one printed name at one meeting: a reviewed alias of the state's table first (its
 * person must be a holder of the body, `alias_not_in_body` otherwise); then the unique family name
 * among the holders whose holding covered the meeting, with every printed given name or initial
 * agreeing.
 */
export function linkMinutesName(input: {
  readonly name: string;
  readonly meetingDate: string;
  readonly today: string;
  readonly holders: readonly MinutesHolder[];
  readonly aliases: RecordsAliasesFile | null;
}): MinutesNameLink {
  const alias = (input.aliases ?? []).find(
    (entry) => aliasNameKey(entry.source_name) === aliasNameKey(input.name),
  );
  if (alias !== undefined) {
    return input.holders.some((holder) => holder.person === alias.person)
      ? { kind: 'linked', person: alias.person, basis: 'alias' }
      : { kind: 'queued', reason: 'alias_not_in_body' };
  }
  const printed = printedNameParts(input.name);
  if (printed === null) return { kind: 'queued', reason: 'title_only' };
  const matching = new Map<string, MinutesHolder>();
  for (const holder of input.holders) {
    if (!heldAt(holder, input.meetingDate, input.today)) continue;
    if (holderParts(holder)?.family === printed.family) matching.set(holder.person, holder);
  }
  if (matching.size === 0) return { kind: 'queued', reason: 'no_holder' };
  if (matching.size > 1) return { kind: 'queued', reason: 'shared_family_name' };
  const [holder] = [...matching.values()];
  if (holder === undefined) return { kind: 'queued', reason: 'no_holder' };
  const parts = holderParts(holder);
  if (parts === null || !givenAgrees(printed.given, parts.given)) {
    return { kind: 'queued', reason: 'given_name_disagrees' };
  }
  return { kind: 'linked', person: holder.person, basis: 'minutes_unique_surname' };
}
