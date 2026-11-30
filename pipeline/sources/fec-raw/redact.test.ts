import { describe, expect, it } from 'vitest';
import { repoRoot } from '../../lib/paths.ts';
import { OTH_FIELDS } from '../fec/oth.ts';
import {
  FIXTURE_FILER,
  FIXTURE_RECIPIENT,
  f3xLine,
  fecLine,
  filingBytes,
  hdrLine,
  sb23Line,
} from './__fixtures__/zz-build-filing.ts';
import { FIELD_SEPARATOR } from './lines.ts';
import { fieldsFor, loadFecMapping } from './mapping.ts';
import { readFiling } from './reader.ts';
import { EARMARK_FORM, RedactionRefusedError, redactBulkExcerpt, redactFiling } from './redact.ts';

const mapping = loadFecMapping(repoRoot());

// Made-up personal values the redactor must remove; none is a real person's.
const PERSON = {
  contributor_last_name: 'Zzyzxlast',
  contributor_first_name: 'Qwertfirst',
  contributor_middle_name: 'Mmiddle',
  contributor_street_1: '42 Nowhere Lane',
  contributor_city: 'Nocity',
  contributor_state: 'QQ',
  contributor_zip_code: '24680',
  contributor_employer: 'Noemployer Works',
  contributor_occupation: 'Nooccupation',
};

function filing(memo = 'EARMARK OF QWERTFIRST ZZYZXLAST'): Uint8Array {
  return filingBytes([
    hdrLine(),
    f3xLine(mapping, {
      col_a_contributions_to_candidates: '250.00',
      col_a_individuals_itemized: '250.00',
      treasurer_last_name: 'Zzyzxlast',
      street_1: '1 Committee Way',
    }),
    fecLine(mapping, 'SA11AI', {
      filer_committee_id_number: FIXTURE_FILER,
      transaction_id: 'SA11AI.0001',
      entity_type: 'IND',
      ...PERSON,
      contribution_date: '20260910',
      contribution_amount: '250.00',
      memo_text_description: `${memo} FOR FIXTURE RECIPIENT COMMITTEE`,
    }),
    sb23Line(mapping, {
      transaction_id_number: 'SB23.0001',
      back_reference_tran_id_number: 'SA11AI.0001',
      back_reference_sched_name: 'SA11AI',
      expenditure_amount: '250.00',
      memo_text_description: memo,
      expenditure_purpose_descrip: 'EARMARKED CONTRIBUTION',
    }),
  ]);
}

const recipients = new Map([[FIXTURE_RECIPIENT, 'Fixture Recipient Committee']]);

function fieldOf(bytes: Uint8Array, lineIndex: number, name: string): string {
  const lines = new TextDecoder().decode(bytes).split('\n');
  const fields = (lines[lineIndex] ?? '').split(FIELD_SEPARATOR);
  const names = fieldsFor(mapping, fields[0] ?? '', '8.5') ?? [];
  return fields[names.indexOf(name)] ?? '';
}

describe('redactFiling', () => {
  it('removes every personal value and keeps what the reader reads', () => {
    const original = filing();
    const { bytes, transformations } = redactFiling(original, mapping, recipients);
    const text = new TextDecoder().decode(bytes);
    for (const value of [
      ...Object.values(PERSON),
      'ZZYZXLAST',
      'QWERTFIRST',
      'SA11AI.0001',
      'SB23.0001',
      '1 Committee Way',
    ]) {
      expect(text, value).not.toContain(value);
    }
    expect(fieldOf(bytes, 2, 'contributor_last_name')).toBe('Fixture');
    expect(fieldOf(bytes, 2, 'contributor_first_name')).toBe('Person');
    expect(fieldOf(bytes, 2, 'contributor_middle_name')).toBe('');
    expect(fieldOf(bytes, 2, 'contributor_street_1')).toBe('123 Fixture St');
    expect(fieldOf(bytes, 2, 'contributor_city')).toBe('Testville');
    expect(fieldOf(bytes, 2, 'contributor_state')).toBe('ZZ');
    expect(fieldOf(bytes, 2, 'contributor_zip_code')).toBe('00000');
    expect(fieldOf(bytes, 2, 'contributor_employer')).toBe('Fixture');
    expect(fieldOf(bytes, 3, 'memo_text_description')).toBe(EARMARK_FORM);
    expect(fieldOf(bytes, 3, 'expenditure_purpose_descrip')).toBe(EARMARK_FORM);
    // The SA11AI memo named the recipient committee, so it keeps the name as filed.
    expect(fieldOf(bytes, 2, 'memo_text_description')).toBe(
      `${EARMARK_FORM} FOR Fixture Recipient Committee`,
    );
    // The back reference points at the new id of its row.
    expect(fieldOf(bytes, 2, 'transaction_id')).toBe('FIXTURE-1');
    expect(fieldOf(bytes, 3, 'back_reference_tran_id_number')).toBe('FIXTURE-1');
    expect(fieldOf(bytes, 3, 'transaction_id_number')).toBe('FIXTURE-2');
    // Amounts and committee ids are unchanged.
    expect(fieldOf(bytes, 3, 'expenditure_amount')).toBe('250.00');
    expect(fieldOf(bytes, 3, 'beneficiary_committee_fec_id')).toBe(FIXTURE_RECIPIENT);
    expect(fieldOf(bytes, 1, 'col_a_contributions_to_candidates')).toBe('250.00');
    expect(transformations.join('\n')).toMatch(
      /replaced 2 memo texts with the earmark form, 1 of them/,
    );

    const opts = { fileNumber: 1, lines: ['SB23', 'SA11AI'] as const, recipientNames: recipients };
    const before = readFiling(original, mapping, { ...opts, lines: [...opts.lines] });
    const after = readFiling(bytes, mapping, { ...opts, lines: [...opts.lines] });
    expect(before.kind).toBe('ok');
    expect(after.kind).toBe('ok');
    if (before.kind === 'ok' && after.kind === 'ok') {
      expect(after.checks).toEqual(before.checks);
      expect(after.rows.map((row) => row.type === 'SA11AI' && row.namesRecipient)).toEqual(
        before.rows.map((row) => row.type === 'SA11AI' && row.namesRecipient),
      );
    }
  });

  it('keeps line endings and field separators byte for byte', () => {
    const original = filing();
    const crlf = new TextEncoder().encode(
      new TextDecoder().decode(original).replaceAll('\n', '\r\n'),
    );
    const { bytes } = redactFiling(crlf, mapping, recipients);
    const text = new TextDecoder().decode(bytes);
    expect(text.split('\r\n')).toHaveLength(5);
    expect(text.split(FIELD_SEPARATOR).length).toBe(
      new TextDecoder().decode(crlf).split(FIELD_SEPARATOR).length,
    );
    expect(text.split('\n')[0]).toBe(`${hdrLine()}\r`);
  });

  it('empties a memo that is not an earmark', () => {
    const { bytes } = redactFiling(filing('REFUND FOR QWERTFIRST'), mapping);
    expect(fieldOf(bytes, 3, 'memo_text_description')).toBe('');
  });

  it('refuses when an individual name token is left in a kept field', () => {
    const leaky = filingBytes([
      hdrLine(),
      f3xLine(mapping),
      fecLine(mapping, 'SA11AI', {
        entity_type: 'IND',
        contributor_last_name: 'Zzyzxlast',
        contribution_amount: '1.00',
        election_other_description: 'FOR ZZYZXLAST',
      }),
    ]);
    expect(() => redactFiling(leaky, mapping)).toThrow(RedactionRefusedError);
  });

  it('refuses a line the mapping cannot read', () => {
    expect(() => redactFiling(filingBytes([hdrLine(), 'ZZ99\u001cx']), mapping)).toThrow(
      RedactionRefusedError,
    );
    expect(() => redactFiling(filingBytes([f3xLine(mapping)]), mapping)).toThrow(
      RedactionRefusedError,
    );
  });
});

describe('redactBulkExcerpt', () => {
  const row = (memo: string, tran: string, sub: string, image: string, entity = 'CCM') =>
    [
      FIXTURE_FILER,
      'N',
      'M10',
      'G2026',
      image,
      '24K',
      entity,
      'FIXTURE RECIPIENT COMMITTEE',
      'TESTVILLE',
      'ZZ',
      '00000',
      '',
      '',
      '09152026',
      '250',
      FIXTURE_RECIPIENT,
      tran,
      '2032495',
      '',
      memo,
      sub,
    ].join('|');

  it('rebuilds earmark rows and keeps every other row', () => {
    const text = [
      row('EARMARK OF QWERTFIRST ZZYZXLAST', 'SB23.1', '4081', '2026101'),
      row('', 'SB23.2', '4082', '2026102'),
      row('ERMK OF SOMEONE', 'SB23.1', '4083', '2026101'),
      '',
    ].join('\n');
    const result = redactBulkExcerpt(text, OTH_FIELDS);
    const lines = result.text.split('\n');
    expect(result.earmarkRows).toBe(2);
    expect(result.idsReplaced).toBe(6);
    expect(lines[0]).toBe(row(EARMARK_FORM, 'FIXTURE-1', 'FIXTURE-2', 'FIXTURE-3'));
    expect(lines[1]).toBe(row('', 'SB23.2', '4082', '2026102'));
    // The same original always by the same n.
    expect(lines[2]).toBe(row(EARMARK_FORM, 'FIXTURE-1', 'FIXTURE-4', 'FIXTURE-3'));
    expect(result.text).not.toContain('QWERTFIRST');
  });

  it('refuses a row of an individual or another field count', () => {
    expect(() => redactBulkExcerpt(row('', '1', '2', '3', 'IND'), OTH_FIELDS)).toThrow(
      RedactionRefusedError,
    );
    expect(() => redactBulkExcerpt('a|b', OTH_FIELDS)).toThrow(RedactionRefusedError);
  });
});
