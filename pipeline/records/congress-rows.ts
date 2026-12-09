// The pure parts of the Congress ingest (PIPE-records-congress): the result reading, party
// tallies from party codes or the Clerk's totals, the Congress.gov link of a measure, the
// roll-call shrink gate and the report's counters. No clock, environment or network.
import { parseMeasureKey } from '@citizenrun/shared/record';
import type { CongressMeasureType } from '@citizenrun/shared/record';
import type { PartiesFile } from '../lib/data-files.ts';
import { normaliseParty } from '../lib/party.ts';
import type { CongressCountRow } from './rows.ts';

/**
 * The pipeline's reading of a result as written (T-roll_calls): true for passed, agreed to or
 * overridden (and not "not agreed to"); false for failed, rejected, defeated, not agreed to or
 * sustained; otherwise null.
 */
export function readPassed(result: string): boolean | null {
  const value = result.trim().toLowerCase();
  if (value.includes('not agreed to')) return false;
  if (value.includes('passed') || value.includes('agreed to') || value.includes('overridden')) {
    return true;
  }
  if (/failed|rejected|defeated|sustained/.test(value)) return false;
  return null;
}

/** Control characters and runs of white space as one space, trimmed, cut to `max`; null when empty. */
export function cleanText(value: string, max: number): string | null {
  let out = '';
  let space = false;
  for (const char of value.normalize('NFC')) {
    const code = char.codePointAt(0) ?? 0;
    if (code <= 0x20 || code === 0x7f || /\s/u.test(char)) {
      space = out !== '';
      continue;
    }
    if (space) {
      out += ' ';
      space = false;
    }
    out += char;
  }
  if (out.length > max) {
    out = out.slice(0, max);
    // Never end on half a surrogate pair.
    if (/[\uD800-\uDBFF]$/.test(out)) out = out.slice(0, -1);
    out = out.trimEnd();
  }
  return out === '' ? null : out;
}

/** The text's length in code points. */
export function codePoints(value: string): number {
  let n = 0;
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 0xd800 || code > 0xdbff) n += 1;
  }
  return n;
}

/** Each label's key, per parties file: a run asks for the same few labels many times. */
const partyKeys = new WeakMap<PartiesFile, Map<string, string | null>>();

/** A party label's key, only when it is a key of data/parties.yaml (an alias list's key). */
export function partyKeyOf(label: string, parties: PartiesFile): string | null {
  let known = partyKeys.get(parties);
  if (known === undefined) {
    known = new Map();
    partyKeys.set(parties, known);
  }
  const cached = known.get(label);
  if (cached !== undefined) return cached;
  const key = normaliseParty(label, parties);
  const found = key !== null && Object.hasOwn(parties.aliases, key) ? key : null;
  known.set(label, found);
  return found;
}

export type Tally = { party: string; yes: number; no: number; other: number };

function byPartyKey(tallies: Iterable<Tally>): Tally[] {
  return [...tallies].sort((a, b) => (a.party < b.party ? -1 : a.party > b.party ? 1 : 0));
}

/**
 * Party tallies counted from member votes, each member's party `normaliseParty('voteview ' +
 * party_code)`; null when any voting member's code gives no key of data/parties.yaml.
 */
export function talliesFromPartyCodes(
  votes: Iterable<readonly [person: string, option: string]>,
  partyCodeOf: (person: string) => number | null,
  parties: PartiesFile,
): Tally[] | null {
  const tallies = new Map<string, Tally>();
  for (const [person, option] of votes) {
    const code = partyCodeOf(person);
    const party = code === null ? null : partyKeyOf(`voteview ${String(code)}`, parties);
    if (party === null) return null;
    const tally = tallies.get(party) ?? { party, yes: 0, no: 0, other: 0 };
    if (option === 'yes') tally.yes += 1;
    else if (option === 'no') tally.no += 1;
    else tally.other += 1;
    tallies.set(party, tally);
  }
  return byPartyKey(tallies.values());
}

/** The Clerk's totals by party as tallies; null when a party name gives no key of the file. */
export function talliesFromClerk(
  totals: readonly { party: string; yes: number; no: number; present: number; notVoting: number }[],
  parties: PartiesFile,
): Tally[] | null {
  const tallies = new Map<string, Tally>();
  for (const row of totals) {
    const party = partyKeyOf(row.party, parties);
    if (party === null) return null;
    const tally = tallies.get(party) ?? { party, yes: 0, no: 0, other: 0 };
    tally.yes += row.yes;
    tally.no += row.no;
    tally.other += row.present + row.notVoting;
    tallies.set(party, tally);
  }
  return byPartyKey(tallies.values());
}

const TYPE_WORD: Readonly<Record<CongressMeasureType, string>> = {
  hr: 'house-bill',
  s: 'senate-bill',
  hres: 'house-resolution',
  sres: 'senate-resolution',
  hjres: 'house-joint-resolution',
  sjres: 'senate-joint-resolution',
  hconres: 'house-concurrent-resolution',
  sconres: 'senate-concurrent-resolution',
};

/** `118th`, `121st`, `122nd`, `123rd`. */
export function ordinal(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${String(n)}th`;
  const suffix = n % 10 === 1 ? 'st' : n % 10 === 2 ? 'nd' : n % 10 === 3 ? 'rd' : 'th';
  return `${String(n)}${suffix}`;
}

/** The measure's Congress.gov page, built from its key; null for a key that is not a Congress one. */
export function congressGovUrl(measureKey: string): string | null {
  const parsed = parseMeasureKey(measureKey);
  if (parsed === null || parsed.source !== 'congress') return null;
  return `https://www.congress.gov/bill/${ordinal(parsed.congress)}-congress/${TYPE_WORD[parsed.type]}/${String(parsed.number)}`;
}

/** The body a Congress measure type belongs to: `us-house` for an `h` type, `us-senate` for an `s` one. */
export function bodyOfMeasureType(type: CongressMeasureType): 'us-house' | 'us-senate' {
  return type.startsWith('h') ? 'us-house' : 'us-senate';
}

export type ShrinkFailure = {
  readonly congress: number;
  readonly chamber: 'house' | 'senate';
  readonly previous: number;
  readonly current: number;
};

/**
 * The roll-call shrink gate (PC12B-18's numbers): per Congress and chamber, a fall of more than
 * 5% against the previous good output in a closed Congress, or of more than 20% in the current
 * one, fails. No previous output passes.
 */
export function shrinkFailures(
  current: readonly CongressCountRow[],
  previous: readonly CongressCountRow[] | null,
  currentCongress: number,
): ShrinkFailure[] {
  if (previous === null) return [];
  const now = new Map(current.map((row) => [`${String(row.congress)}|${row.chamber}`, row]));
  const failures: ShrinkFailure[] = [];
  for (const before of previous) {
    const after = now.get(`${String(before.congress)}|${before.chamber}`)?.roll_calls ?? 0;
    const limit = before.congress < currentCongress ? 5 : 20;
    if ((before.roll_calls - after) * 100 > limit * before.roll_calls) {
      failures.push({
        congress: before.congress,
        chamber: before.chamber,
        previous: before.roll_calls,
        current: after,
      });
    }
  }
  return failures;
}

/** Whole days from `from` to `to`, both YYYY-MM-DD. */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** The report's counts, per body: `<name>_<body key with - as _>`. */
export class BodyCounts {
  private readonly values = new Map<string, number>();

  constructor(bodies: readonly string[], names: readonly string[]) {
    for (const body of bodies) {
      for (const name of names) this.values.set(BodyCounts.key(name, body), 0);
    }
  }

  static key(name: string, body: string): string {
    return `${name}_${body.replace(/-/g, '_')}`;
  }

  add(name: string, body: string, n = 1): void {
    const key = BodyCounts.key(name, body);
    this.values.set(key, (this.values.get(key) ?? 0) + n);
  }

  get(name: string, body: string): number {
    return this.values.get(BodyCounts.key(name, body)) ?? 0;
  }

  record(): Record<string, number> {
    return Object.fromEntries([...this.values.entries()].sort(([a], [b]) => (a < b ? -1 : 1)));
  }
}
