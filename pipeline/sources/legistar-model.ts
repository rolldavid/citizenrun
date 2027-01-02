// The Legistar Web API's bodies, office records, persons and events as the readers return them,
// and the source-neutral model every local vote reader returns (Legistar, CivicClerk, Socrata;
// the minutes reader keys its items through `digitsId` under `minutes`).
// Ids are the API's integer ids written as decimal strings; dates are the date part the API
// writes (local midnight with no zone, never converted); instants are ISO 8601 UTC.
import { createHash } from 'node:crypto';

/** One body of a client (the council, a committee, a board). */
export type LegistarBody = {
  readonly id: string;
  readonly name: string;
  readonly typeName: string | null;
  readonly active: boolean;
};

/** One seat held on a body for a span of time, as the client records it. No contact field. */
export type LegistarOfficeRecord = {
  readonly recordId: string;
  readonly personId: string;
  readonly personName: string;
  readonly bodyId: string;
  readonly title: string | null;
  readonly memberType: string | null;
  readonly start: string | null;
  readonly end: string | null;
  readonly lastModified: string | null;
};

/** A person's names and active flag. No contact field is read. */
export type LegistarPerson = {
  readonly id: string;
  readonly firstName: string | null;
  readonly lastName: string | null;
  readonly fullName: string;
  readonly active: boolean;
};

/** One meeting of a body. `time` and `comment` are as the client writes them. */
export type LegistarEvent = {
  readonly id: string;
  readonly bodyId: string;
  readonly bodyName: string | null;
  readonly date: string;
  readonly time: string | null;
  readonly comment: string | null;
  readonly lastModified: string | null;
  readonly url: string | null;
};

// --- the source-neutral model of the local vote sources ---

/** The reader a local item came from; `minutes` is a body's published minutes (D-942 O-Q). */
export type LocalSource =
  'legistar' | 'civicclerk' | 'socrata' | 'chicago-elms' | 'montgomery-md-votes' | 'minutes';

/** One decided agenda item: an action on a matter at a meeting, as the source writes it. */
export type LocalItem = {
  /** Digits only: the roll-call key's last part. */
  readonly itemId: string;
  /** The meeting, digits only. */
  readonly eventId: string;
  /** YYYY-MM-DD, the meeting date as the source gives it (no time zone shift). */
  readonly eventDate: string;
  /** The source's body id (Legistar EventBodyId); null for single-body sources. */
  readonly bodyId: string | null;
  /** The action or motion name exactly as written. */
  readonly actionName: string | null;
  /** The pass flag: true, false, or null when the source gives none. */
  readonly passed: boolean | null;
  /** The pass flag's name as written. */
  readonly resultText: string | null;
  /** Digits only; the measure key's last part. */
  readonly matterId: string | null;
  /** The matter's identifier as written. */
  readonly matterFile: string | null;
  readonly matterTitle: string | null;
  /** The matter version the action was on, as written. */
  readonly matterVersion: string | null;
  readonly agendaNumber: string | null;
  /** The meeting's public page, https only, else null. */
  readonly eventUrl: string | null;
  /** ISO instant of the item's last change where the source gives one. */
  readonly lastModified: string | null;
};

/** One member's vote on an item, with the value as written (trimmed). */
export type LocalVoteRow = {
  readonly itemId: string;
  /** The source's person id as a string; null where the source gives names only. */
  readonly personId: string | null;
  /** As the source writes it. */
  readonly personName: string;
  /** As the source writes it, trimmed. */
  readonly value: string;
};

/** A matter's text at a version; null when the source has no plain text. */
export type LocalMatterText = {
  readonly matterId: string;
  readonly version: string | null;
  readonly text: string | null;
  readonly sourceUrl: string;
};

/** The member vote options of a roll call. */
export type MemberOption =
  'yes' | 'no' | 'present' | 'abstain' | 'absent' | 'excused' | 'not_voting';

/**
 * The fixed table of local vote values (PIPE-records-legistar): keys are compared after trimming,
 * collapsing inner spaces and lower-casing. A value not listed maps to nothing; no option is
 * guessed.
 */
export const LOCAL_VOTE_VALUES: Readonly<Record<string, MemberOption>> = Object.freeze({
  'in favor': 'yes',
  aye: 'yes',
  ayes: 'yes',
  yea: 'yes',
  yes: 'yes',
  affirmative: 'yes',
  opposed: 'no',
  nay: 'no',
  nays: 'no',
  no: 'no',
  noes: 'no',
  negative: 'no',
  abstain: 'abstain',
  abstained: 'abstain',
  abstention: 'abstain',
  abst: 'abstain',
  present: 'present',
  absent: 'absent',
  absnt: 'absent',
  absnt_cb: 'absent',
  awvt: 'absent',
  'off dais': 'absent',
  'absent(nv)': 'absent',
  'absent (nv)': 'absent',
  'late arv(nv)': 'absent',
  'late arrival': 'absent',
  'not present': 'absent',
  excused: 'excused',
  'excused absence': 'excused',
  recused: 'not_voting',
  recusal: 'not_voting',
  disqualified: 'not_voting',
  'not voting': 'not_voting',
  conflict: 'not_voting',
  'n/a': 'not_voting',
  withdrawn: 'not_voting',
  'no action': 'not_voting',
});

/** The option of a local vote value, or null for a blank or unlisted value. */
export function localOption(value: string): MemberOption | null {
  const key = value.trim().replace(/\s+/g, ' ').toLowerCase();
  return Object.hasOwn(LOCAL_VOTE_VALUES, key) ? (LOCAL_VOTE_VALUES[key] ?? null) : null;
}

/** True when the options are not empty and hold no yes and no no: attendance, not a vote. */
export function isAttendanceOnly(options: readonly MemberOption[]): boolean {
  return options.length > 0 && !options.includes('yes') && !options.includes('no');
}

const DIGITS_ID = /^[0-9]{1,15}$/;

/**
 * A local id as the digits a key ends in: the raw id when it is 1 to 15 decimal digits, otherwise
 * the decimal value of the first 12 hex characters of the SHA-256 of `<source>:<raw>` (UTF-8).
 */
export function digitsId(source: LocalSource, raw: string): string {
  if (DIGITS_ID.test(raw)) {
    return raw;
  }
  const hex = createHash('sha256').update(`${source}:${raw}`, 'utf8').digest('hex').slice(0, 12);
  return String(Number.parseInt(hex, 16));
}
