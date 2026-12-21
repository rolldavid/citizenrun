// The payees of a campaign's own spending (D-949, D-414 rule 6). A payee is an organisation only when
// the filing's own entity code says so and its name holds no personal data and is not shaped like a
// person's (D-1060 item 2); every other payee is an
// individual, never named or stored: an individual's name and ZIP code become a hash held in memory
// for the count of distinct individuals of a group, and the group's individual total is null below
// five. Nothing here is decided by a model, a guess or a lookup elsewhere.
import { createHash } from 'node:crypto';
import { looksLikePersonName, looksPersonal } from '@citizenrun/shared';
import { FEC_ORGANISATION_ENTITIES } from '@citizenrun/shared/funding';
import { normalisePurposeText } from '../lib/data-files-spending.ts';

export type PayeeKind = 'organisation' | 'individual';

/** A state's own payee entity codes (a profile's `payeeEntityClasses`). */
export type PayeeEntityClasses = Readonly<Record<string, PayeeKind>>;

const FEC_ORGANISATIONS: ReadonlySet<string> = new Set(FEC_ORGANISATION_ENTITIES);

/** The longest payee name kept. */
export const PAYEE_NAME_MAX = 200;

/** The fewest distinct individuals whose total is shown (D-414 rule 6). */
export const INDIVIDUALS_SHOWN_FROM = 5;

/** A payee name as filed with its whitespace collapsed and cut to 200 characters; null when blank. */
export function payeeNameAsFiled(name: string | null): string | null {
  const collapsed = (name ?? '').replace(/\s+/g, ' ').trim();
  if (collapsed === '') {
    return null;
  }
  return collapsed.length <= PAYEE_NAME_MAX ? collapsed : collapsed.slice(0, PAYEE_NAME_MAX).trim();
}

/**
 * `organisation` only when the entity code makes the payee one (the FEC's ORG, COM, PAC, PTY and CCM,
 * or a state's code through `classes`) and the name is not blank, does not pass `looksPersonal` and
 * has no person's `LAST, FIRST` shape (`looksLikePersonName`, D-1060 item 2); `individual` for IND,
 * CAN, a blank or unknown code, a state with no entity classes given, and an organisation-typed name
 * that looks like a person's.
 */
export function payeeKind(
  entityCode: string | null,
  name: string | null,
  classes?: PayeeEntityClasses,
): PayeeKind {
  const code = (entityCode ?? '').trim().toUpperCase();
  const byCode =
    classes === undefined
      ? FEC_ORGANISATIONS.has(code)
      : Object.hasOwn(classes, code) && classes[code] === 'organisation';
  if (!byCode) {
    return 'individual';
  }
  const asFiled = payeeNameAsFiled(name);
  return asFiled === null || looksPersonal(asFiled) || looksLikePersonName(asFiled)
    ? 'individual'
    : 'organisation';
}

/** A payee as a row carries it in memory: an organisation by its name, an individual by a hash only. */
export type PayeeRef =
  | { readonly kind: 'organisation'; readonly name: string; readonly entity: string }
  | { readonly kind: 'individual'; readonly key: string };

/**
 * The in-memory hash of an individual: SHA-256 of the normalised name and the first five digits of
 * the ZIP code. It is never written anywhere (D-414 rule 6).
 */
export function individualKey(name: string | null, zip: string | null): string {
  const zip5 = (zip ?? '').replace(/\D/g, '').slice(0, 5);
  return createHash('sha256')
    .update(`${normalisePurposeText(name ?? '')}|${zip5}`)
    .digest('hex');
}

/**
 * The payee of one row: an organisation with its name as filed and its upper-case entity code, or
 * an individual's in-memory hash. The name and ZIP code go no further than this function.
 */
export function payeeOf(
  entityCode: string | null,
  name: string | null,
  zip: string | null,
  classes?: PayeeEntityClasses,
): PayeeRef {
  if (payeeKind(entityCode, name, classes) === 'organisation') {
    return {
      kind: 'organisation',
      name: payeeNameAsFiled(name) ?? '',
      entity: (entityCode ?? '').trim().toUpperCase(),
    };
  }
  return { kind: 'individual', key: individualKey(name, zip) };
}

/** The key one organisation's spellings group under: its name normalised. */
export function payeeGroupKey(name: string): string {
  return normalisePurposeText(name);
}

/** 16 hex digits of the SHA-256 of the normalised payee name: the tail of a payee's key. */
export function payeeKeyTail(name: string): string {
  return createHash('sha256').update(payeeGroupKey(name)).digest('hex').slice(0, 16);
}

/** One organisation's rows within one group, as filed. */
export type OrganisationTally = {
  name: string;
  entity: string;
  amountCents: number;
  count: number;
  latestDate: string | null;
  /** The file number of the report of the latest row. */
  latestFileNumber: number;
};

/** A row of a group, as the tally reads it. */
export type TalliedRow = {
  readonly payee: PayeeRef;
  readonly amountCents: number;
  readonly date: string | null;
  readonly fileNumber: number;
};

/** True when (date, file number, name) of `a` comes after that of `b`: the spelling kept is the latest. */
function later(
  a: { date: string | null; fileNumber: number; name: string },
  b: { date: string | null; fileNumber: number; name: string },
): boolean {
  const ad = a.date ?? '';
  const bd = b.date ?? '';
  if (ad !== bd) return ad > bd;
  if (a.fileNumber !== b.fileNumber) return a.fileNumber > b.fileNumber;
  return a.name < b.name;
}

/**
 * The payees of one group: each organisation's total, count and latest payment, and the sum of the
 * rows of individuals with the number of distinct individuals among them, held up to five (the
 * hashes exist only here, in memory). `seen` adds a count read elsewhere (a raw filing's capped
 * count): distinct individuals are at least the larger of the two, never their sum.
 */
export class PayeeTally {
  readonly organisations = new Map<string, OrganisationTally>();
  individualCents = 0;
  individualRows = 0;
  readonly #individuals = new Set<string>();
  #seenElsewhere = 0;

  add(row: TalliedRow): void {
    if (row.payee.kind === 'individual') {
      this.individualCents += row.amountCents;
      this.individualRows += 1;
      if (this.#individuals.size < INDIVIDUALS_SHOWN_FROM) {
        this.#individuals.add(row.payee.key);
      }
      return;
    }
    const key = payeeGroupKey(row.payee.name);
    const held = this.organisations.get(key);
    if (held === undefined) {
      this.organisations.set(key, {
        name: row.payee.name,
        entity: row.payee.entity,
        amountCents: row.amountCents,
        count: 1,
        latestDate: row.date,
        latestFileNumber: row.fileNumber,
      });
      return;
    }
    held.amountCents += row.amountCents;
    held.count += 1;
    if (
      later(
        { date: row.date, fileNumber: row.fileNumber, name: row.payee.name },
        { date: held.latestDate, fileNumber: held.latestFileNumber, name: held.name },
      )
    ) {
      held.name = row.payee.name;
      held.entity = row.payee.entity;
      held.latestDate = row.date;
      held.latestFileNumber = row.fileNumber;
    }
  }

  /** An organisation summed elsewhere (a raw filing's group), merged by its normalised name. */
  addOrganisation(tally: OrganisationTally): void {
    const key = payeeGroupKey(tally.name);
    const held = this.organisations.get(key);
    if (held === undefined) {
      this.organisations.set(key, { ...tally });
      return;
    }
    held.amountCents += tally.amountCents;
    held.count += tally.count;
    if (
      later(
        { date: tally.latestDate, fileNumber: tally.latestFileNumber, name: tally.name },
        { date: held.latestDate, fileNumber: held.latestFileNumber, name: held.name },
      )
    ) {
      held.name = tally.name;
      held.entity = tally.entity;
      held.latestDate = tally.latestDate;
      held.latestFileNumber = tally.latestFileNumber;
    }
  }

  /** Individuals summed elsewhere: their cents add; their distinct count is a lower bound only. */
  addIndividuals(cents: number, rows: number, distinct: number): void {
    this.individualCents += cents;
    this.individualRows += rows;
    this.#seenElsewhere = Math.max(this.#seenElsewhere, distinct);
  }

  /** The distinct individuals paid, held up to five: at least each source's own count. */
  distinctIndividuals(): number {
    return Math.min(INDIVIDUALS_SHOWN_FROM, Math.max(this.#individuals.size, this.#seenElsewhere));
  }
}

/**
 * A line's individual total (D-414 rule 6): the sum of its individuals' rows (a sum below zero is 0) once
 * five or more distinct individuals were paid; null below five, with `few` true when at least one
 * was paid.
 */
export function individualTotal(
  distinct: number,
  cents: number,
): { cents: number | null; few: boolean } {
  if (distinct >= INDIVIDUALS_SHOWN_FROM) {
    return { cents: Math.max(0, cents), few: false };
  }
  return { cents: null, few: distinct > 0 };
}
