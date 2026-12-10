// Redacted copies of records that name individual contributors, for fixtures only (D-592; TC-17
// widened to raw filings and bulk rows). Used by capture scripts and tests, never by a command.
// Every individual's name, street, city, address state, ZIP, employer and occupation becomes a
// fixture value; memo and purpose texts are rebuilt from the earmark test's answer; transaction
// ids become FIXTURE-<n>. Amounts, dates, ids, line numbers and the summary page are kept, so a
// filing still reconciles to the cent.
import { isEarmarkText } from '@citizenrun/shared/funding';
import { tightKey } from '../../extract/grounding.ts';
import { FIELD_SEPARATOR } from './lines.ts';
import { fieldsFor } from './mapping.ts';
import type { FecMapping } from './mapping.ts';

export const FIXTURE_LAST_NAME = 'Fixture';
export const FIXTURE_FIRST_NAME = 'Person';
export const FIXTURE_STREET = '123 Fixture St';
export const FIXTURE_CITY = 'Testville';
export const FIXTURE_STATE = 'ZZ';
export const FIXTURE_ZIP = '00000';
export const FIXTURE_WORK = 'Fixture';
export const EARMARK_FORM = 'EARMARK OF FIXTURE PERSON';
export const FIXTURE_ID = /^FIXTURE-[1-9]\d*$/;
/** An individual lobbyist's first name on a Form 3L row: `Lobbyist <n>`, numbered per original name. */
export const FIXTURE_LOBBYIST = /^Lobbyist [1-9]\d*$/;
/** A Form 1's telephone numbers and email address are replaced by these. */
export const FIXTURE_TELEPHONE = '555-0100';
export const FIXTURE_EMAIL = 'fixture@example.test';

/** The Form 1 record types whose contact fields are replaced rather than emptied. */
const FORM1_RECORDS: ReadonlySet<string> = new Set(['F1N', 'F1A', 'F1S']);
/** The name fields of a Form 3L row's lobbyist or registrant. */
const LOBBYIST_NAME = /^lobbyist_registrant_(last_name|first_name|middle_name|prefix|suffix)$/;

/** The redactor refused to produce a copy. The message names a rule, never a value. */
export class RedactionRefusedError extends Error {
  override readonly name = 'RedactionRefusedError';
}

type FieldClass =
  | 'last'
  | 'first'
  | 'otherName'
  | 'street'
  | 'city'
  | 'state'
  | 'zip'
  | 'work'
  | 'contact'
  | 'memo'
  | 'purpose'
  | 'id'
  | 'kept';

/** How the redactor treats a mapping field. */
export function fieldClass(name: string): FieldClass {
  if (/(^|_)last_name$/.test(name)) return 'last';
  if (/(^|_)first_name$/.test(name)) return 'first';
  if (/(^|_)(middle_name|prefix|suffix)$/.test(name)) return 'otherName';
  if (/(^|_)street_?[12]$/.test(name)) return 'street';
  if (/(^|_)city$/.test(name)) return 'city';
  if (
    /^(state|(contributor|payee|conduit|creditor|treasurer|custodian|agent|bank2?|affiliated|lobbyist_registrant)_state)$/.test(
      name,
    )
  )
    return 'state';
  if (/(^|_)zip_code$/.test(name)) return 'zip';
  if (/(^|_)(employer|occupation)$/.test(name)) return 'work';
  if (/(^|_)telephone$/.test(name) || name === 'committee_email') return 'contact';
  if (/^memo_text(_description)?$/.test(name) || name === 'text') return 'memo';
  if (/purpose/.test(name)) return 'purpose';
  if (/^(transaction_id(_number)?|back_reference_tran_id_number)$/.test(name)) return 'id';
  return 'kept';
}

/** Kept organisation and committee names, which may legitimately hold a candidate's name. */
function isOrganisationName(name: string): boolean {
  return (
    /(^|_)(organization_name|committee_name)$/.test(name) || /^(conduit|bank2?)_name$/.test(name)
  );
}

const NAME_TOKEN = /[A-Za-z][A-Za-z'-]{2,}/g;
const FIXTURE_TOKENS = new Set(['FIXTURE', 'PERSON', 'TESTVILLE', 'EARMARK', 'LOBBYIST']);

function tokensOf(value: string): string[] {
  return (value.match(NAME_TOKEN) ?? []).map((token) => token.toUpperCase());
}

function splitBytes(bytes: Uint8Array, separator: number): Uint8Array[] {
  const parts: Uint8Array[] = [];
  let start = 0;
  for (let at = 0; at < bytes.length; at += 1) {
    if (bytes[at] === separator) {
      parts.push(bytes.subarray(start, at));
      start = at + 1;
    }
  }
  parts.push(bytes.subarray(start));
  return parts;
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

const decoder = new TextDecoder('utf-8', { fatal: false });
const encoder = new TextEncoder();
const LF = 0x0a;
const CR = 0x0d;
const FS = FIELD_SEPARATOR.charCodeAt(0);

function count(n: number): string {
  return n.toLocaleString('en-US');
}

/**
 * A redacted copy of a raw filing (12b section 9). `recipientNames` maps a committee id to that
 * committee's name as filed; an SA11AI memo whose tight key holds one keeps it as
 * ` FOR <name as filed>` after the earmark form. Line endings and field separators are kept byte
 * for byte. On an SA3L row of an individual (entity type `IND`), the lobbyist's first name becomes
 * `Lobbyist <n>`, the same original name always the same n, and an organisation name is emptied;
 * on a Form 1, telephone numbers and the email address become FIXTURE_TELEPHONE and FIXTURE_EMAIL.
 * Throws RedactionRefusedError when a line's record type is not in the mapping, or when
 * any original name token of an individual's fields is left anywhere but a kept organisation or
 * committee name.
 */
export function redactFiling(
  bytes: Uint8Array,
  mapping: FecMapping,
  recipientNames?: ReadonlyMap<string, string>,
): { readonly bytes: Uint8Array; readonly transformations: readonly string[] } {
  const recipients = [...(recipientNames ?? new Map<string, string>())]
    .map(([, name]) => ({ name, key: tightKey(name) }))
    .filter((recipient) => recipient.key !== '');
  const counts = {
    last: 0,
    first: 0,
    otherName: 0,
    street: 0,
    city: 0,
    state: 0,
    zip: 0,
    work: 0,
    contact: 0,
    contactReplaced: 0,
    lobbyistFirst: 0,
    lobbyistOrg: 0,
    memoEarmark: 0,
    memoNamesRecipient: 0,
    purposeEarmark: 0,
    textEmptied: 0,
    id: 0,
  };
  const ids = new Map<string, number>();
  const lobbyists = new Map<string, number>();
  const nameTokens = new Set<string>();
  // Kept values to scan once every name token is known: [field name, value].
  const kept: string[] = [];

  const lines = splitBytes(bytes, LF);
  let version: string | null = null;
  const out: Uint8Array[] = [];
  lines.forEach((rawLine, index) => {
    const hasCr = rawLine.length > 0 && rawLine[rawLine.length - 1] === CR;
    const content = hasCr ? rawLine.subarray(0, rawLine.length - 1) : rawLine;
    const ending = [
      ...(hasCr ? [new Uint8Array([CR])] : []),
      ...(index < lines.length - 1 ? [new Uint8Array([LF])] : []),
    ];
    if (content.length === 0) {
      out.push(content, ...ending);
      return;
    }
    const fields = splitBytes(content, FS);
    const recordType = decoder.decode(fields[0]).trim();
    if (version === null) {
      if (recordType.toUpperCase() !== 'HDR') {
        throw new RedactionRefusedError('the first line is not the HDR line');
      }
      version = decoder.decode(fields[2] ?? new Uint8Array()).trim();
      out.push(content, ...ending);
      return;
    }
    const names = fieldsFor(mapping, recordType, version);
    if (names === null) {
      throw new RedactionRefusedError('a line has a record type the mapping lacks');
    }
    const upper = recordType.toUpperCase();
    const isSa11ai = upper === 'SA11AI';
    const isForm1 = FORM1_RECORDS.has(upper);
    const valueOf = (field: string): string => {
      const at = names.indexOf(field);
      return at < 0 ? '' : decoder.decode(fields[at] ?? new Uint8Array()).trim();
    };
    const isLobbyist = upper === 'SA3L' && valueOf('entity_type').toUpperCase() === 'IND';
    let lobbyistLabel = '';
    if (isLobbyist) {
      const original = names
        .filter((field) => LOBBYIST_NAME.test(field))
        .map((field) => valueOf(field).toUpperCase())
        .join('|');
      let n = lobbyists.get(original);
      if (n === undefined) {
        n = lobbyists.size + 1;
        lobbyists.set(original, n);
      }
      lobbyistLabel = `Lobbyist ${String(n)}`;
    }
    const rebuilt = fields.map((field, at): Uint8Array => {
      const name = names[at];
      const value = decoder.decode(field);
      if (name === undefined) {
        if (value.trim() !== '') {
          throw new RedactionRefusedError('a line has a field the mapping does not name');
        }
        return field;
      }
      if (value === '') {
        return field;
      }
      const cls = fieldClass(name);
      switch (cls) {
        case 'last':
        case 'first':
        case 'otherName':
          for (const token of tokensOf(value)) nameTokens.add(token);
          if (cls === 'first' && isLobbyist && LOBBYIST_NAME.test(name)) {
            counts.lobbyistFirst += 1;
            return encoder.encode(lobbyistLabel);
          }
          counts[cls] += 1;
          return encoder.encode(
            cls === 'last' ? FIXTURE_LAST_NAME : cls === 'first' ? FIXTURE_FIRST_NAME : '',
          );
        case 'street':
          counts.street += 1;
          return encoder.encode(FIXTURE_STREET);
        case 'city':
          counts.city += 1;
          return encoder.encode(FIXTURE_CITY);
        case 'state':
          counts.state += 1;
          return encoder.encode(FIXTURE_STATE);
        case 'zip':
          counts.zip += 1;
          return encoder.encode(FIXTURE_ZIP);
        case 'work':
          counts.work += 1;
          return encoder.encode(FIXTURE_WORK);
        case 'contact':
          if (isForm1) {
            counts.contactReplaced += 1;
            return encoder.encode(/telephone$/.test(name) ? FIXTURE_TELEPHONE : FIXTURE_EMAIL);
          }
          counts.contact += 1;
          return new Uint8Array();
        case 'memo':
        case 'purpose': {
          if (!isEarmarkText(value, null)) {
            counts.textEmptied += 1;
            return new Uint8Array();
          }
          if (cls === 'purpose') {
            counts.purposeEarmark += 1;
            return encoder.encode(EARMARK_FORM);
          }
          counts.memoEarmark += 1;
          const memoKey = tightKey(value);
          const named = isSa11ai ? recipients.find((r) => memoKey.includes(r.key)) : undefined;
          if (named === undefined) {
            return encoder.encode(EARMARK_FORM);
          }
          counts.memoNamesRecipient += 1;
          return encoder.encode(`${EARMARK_FORM} FOR ${named.name}`);
        }
        case 'id': {
          let n = ids.get(value);
          if (n === undefined) {
            n = ids.size + 1;
            ids.set(value, n);
          }
          counts.id += 1;
          return encoder.encode(`FIXTURE-${String(n)}`);
        }
        case 'kept':
          if (isLobbyist && name === 'lobbyist_registrant_organization_name') {
            // An individual's row names no organisation; whatever it holds is dropped.
            for (const token of tokensOf(value)) nameTokens.add(token);
            counts.lobbyistOrg += 1;
            return new Uint8Array();
          }
          if (!isOrganisationName(name)) {
            kept.push(value);
          }
          return field;
      }
    });
    const joined: Uint8Array[] = [];
    rebuilt.forEach((field, at) => {
      if (at > 0) joined.push(new Uint8Array([FS]));
      joined.push(field);
    });
    out.push(...joined, ...ending);
  });

  for (const token of FIXTURE_TOKENS) nameTokens.delete(token);
  for (const value of kept) {
    if (tokensOf(value).some((token) => nameTokens.has(token))) {
      throw new RedactionRefusedError('an individual name token is left in a kept field');
    }
  }

  const transformations = [
    `replaced ${count(counts.last)} individual last names with Fixture and ${count(counts.first)} first names with Person; emptied ${count(counts.otherName)} middle names, prefixes and suffixes`,
    `replaced ${count(counts.street)} street lines with 123 Fixture St, ${count(counts.city)} cities with Testville, ${count(counts.state)} address states with ZZ, ${count(counts.zip)} ZIP codes with 00000`,
    `replaced ${count(counts.work)} employers and occupations with Fixture; emptied ${count(counts.contact)} telephone numbers and email addresses${counts.contactReplaced > 0 ? ` and replaced ${count(counts.contactReplaced)} on Form 1 with 555-0100 and fixture@example.test` : ''}`,
    `replaced ${count(counts.memoEarmark)} memo texts with the earmark form, ${count(counts.memoNamesRecipient)} of them followed by the recipient committee's name as filed`,
    `replaced ${count(counts.purposeEarmark)} purpose texts with the earmark form; emptied ${count(counts.textEmptied)} other memo, purpose and text fields`,
    `replaced ${count(counts.id)} transaction ids and back references with FIXTURE-<n>, numbered by first appearance`,
    ...(counts.lobbyistFirst > 0 || counts.lobbyistOrg > 0
      ? [
          `replaced ${count(counts.lobbyistFirst)} first names of individual lobbyists on Form 3L rows with Lobbyist <n> (${count(lobbyists.size)} distinct names); emptied ${count(counts.lobbyistOrg)} organisation names on those rows`,
        ]
      : []),
  ];
  return { bytes: concat(out), transformations };
}

/**
 * A redacted bulk excerpt (`oth`, `pas2`): a row whose MEMO_TEXT passes the earmark test gets
 * MEMO_TEXT `EARMARK OF FIXTURE PERSON` and its TRAN_ID, SUB_ID and IMAGE_NUM replaced by
 * FIXTURE-<n>, the same original always by the same n; every other row is kept unchanged. A row of
 * an individual or a candidate (`ENTITY_TP` IND or CAN) is refused: an excerpt holds committee
 * rows only.
 */
export function redactBulkExcerpt(
  text: string,
  columns: readonly string[],
): { readonly text: string; readonly earmarkRows: number; readonly idsReplaced: number } {
  const at = (name: string): number => {
    const index = columns.indexOf(name);
    if (index < 0) {
      throw new RedactionRefusedError('the column list lacks a column the redactor needs');
    }
    return index;
  };
  const memoAt = at('MEMO_TEXT');
  const entityAt = at('ENTITY_TP');
  const idColumns = [at('TRAN_ID'), at('SUB_ID'), at('IMAGE_NUM')];
  const ids = new Map<string, number>();
  let earmarkRows = 0;
  let idsReplaced = 0;
  const lines = text.split('\n').map((line) => {
    if (line === '') return line;
    const fields = line.split('|');
    if (fields.length !== columns.length) {
      throw new RedactionRefusedError('an excerpt line has another field count');
    }
    const entity = (fields[entityAt] ?? '').trim();
    if (entity === 'IND' || entity === 'CAN') {
      throw new RedactionRefusedError('an excerpt holds committee rows only');
    }
    if (!isEarmarkText(fields[memoAt] ?? null, null)) {
      return line;
    }
    earmarkRows += 1;
    fields[memoAt] = EARMARK_FORM;
    for (const column of idColumns) {
      const value = fields[column] ?? '';
      if (value === '') continue;
      let n = ids.get(value);
      if (n === undefined) {
        n = ids.size + 1;
        ids.set(value, n);
      }
      fields[column] = `FIXTURE-${String(n)}`;
      idsReplaced += 1;
    }
    return fields.join('|');
  });
  return { text: lines.join('\n'), earmarkRows, idsReplaced };
}
