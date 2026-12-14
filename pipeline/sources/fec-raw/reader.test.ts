import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { repoRoot } from '../../lib/paths.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import {
  FIXTURE_FILER,
  FIXTURE_RECIPIENT,
  f3xLine,
  fecLine,
  filingBytes,
  hdrLine,
  sb23Line,
} from './__fixtures__/zz-build-filing.ts';
import type { FecLineType } from './kept-fields.ts';
import { FIELD_SEPARATOR, recordTypeOf, splitFields, splitLines } from './lines.ts';
import { fieldsFor, loadFecMapping, parseFecMapping } from './mapping.ts';
import { readFilingHeader } from './header.ts';
import { readFiling } from './reader.ts';
import type { FecRow, FilingRead } from './reader.ts';

const DIR = join(import.meta.dirname, '__fixtures__');
const mapping = loadFecMapping(repoRoot());
const READ_TYPES: readonly FecLineType[] = ['SB23', 'SA11AI', 'SA16', 'SE', 'SA3L'];

/** The money stages' redacted filings, read here too; cut files are kept apart. */
const MONEY_RAW = join(import.meta.dirname, '..', '..', 'money', '__fixtures__', 'raw');

type Fixture = { name: string; fileNumber: number; bytes: Uint8Array; types: FecLineType[] };

let loaded: { whole: Fixture[]; cut: string[] } | null = null;

/** Every redacted fixture filing of both folders, split into whole files and cut files. */
async function allFixtures(): Promise<{ whole: Fixture[]; cut: string[] }> {
  if (loaded !== null) return loaded;
  const whole: Fixture[] = [];
  const cut: string[] = [];
  for (const dir of [DIR, MONEY_RAW]) {
    const names = (await readdir(dir)).filter((name) => name.endsWith('.redacted.fec')).sort();
    for (const name of names) {
      const { bytes, meta } = await readSavedSample(join(dir, name));
      // A cut file keeps the summary lines and only some rows, so it no longer reconciles.
      if ((meta.transformations ?? []).some((line) => line.startsWith('cut to '))) {
        cut.push(name);
        continue;
      }
      const types = new Set<FecLineType>();
      for (const line of splitLines(bytes)) {
        const type = recordTypeOf(splitFields(line.text));
        if (type !== null && type !== 'HDR' && type !== 'F3X' && type !== 'F1') types.add(type);
      }
      whole.push({
        name,
        fileNumber: Number(/_(\d+)\./.exec(name)?.[1]),
        bytes,
        types: [...types],
      });
    }
  }
  loaded = { whole, cut };
  return loaded;
}

async function fixtures(): Promise<Fixture[]> {
  return (await allFixtures()).whole;
}

async function fixture(name: string): Promise<Fixture> {
  const found = (await fixtures()).find((entry) => entry.name === name);
  if (found === undefined) throw new Error(`no fixture ${name}`);
  return found;
}

function ok(read: FilingRead): Extract<FilingRead, { kind: 'ok' }> {
  if (read.kind !== 'ok') throw new Error(`read failed: ${read.reason} at ${String(read.line)}`);
  return read;
}

/** The fields of a fixture's line `n` (1-based) by the mapping's names. */
function lineValues(bytes: Uint8Array, n: number): Record<string, string> {
  const text = new TextDecoder().decode(bytes).split('\n');
  const version = splitFields(text[0] ?? '')[2] ?? '';
  const fields = splitFields((text[n - 1] ?? '').replace(/\r$/, ''));
  const names = fieldsFor(mapping, fields[0] ?? '', version) ?? [];
  return Object.fromEntries(names.map((name, at) => [name, fields[at] ?? '']));
}

/** SB23 recipients of a filing as filed: committee id → name, as the capture passes them. */
function recipientsOf(bytes: Uint8Array): Map<string, string> {
  const out = new Map<string, string>();
  const lines = splitLines(bytes);
  const version = splitFields(lines[0]?.text ?? '')[2] ?? '';
  for (const line of lines) {
    const fields = splitFields(line.text);
    if (recordTypeOf(fields) !== 'SB23') continue;
    const names = fieldsFor(mapping, 'SB23', version) ?? [];
    const id = fields[names.indexOf('beneficiary_committee_fec_id')]?.trim() ?? '';
    const name = fields[names.indexOf('beneficiary_committee_name')]?.trim() ?? '';
    if (id !== '' && name !== '' && !out.has(id)) out.set(id, name);
  }
  return out;
}

describe('readFiling on the redacted fixtures', () => {
  it('every fixture filing reconciles to the cent on every line it reads', async () => {
    const { whole: all, cut } = await allFixtures();
    expect(all.length).toBeGreaterThanOrEqual(8);
    // The cut files are excluded and listed: AIPAC PAC's 20 filings cut to Josh for Jersey's rows.
    expect(cut).toHaveLength(20);
    expect(cut.every((name) => name.startsWith('C00797670_'))).toBe(true);
    const lines = new Set(all.flatMap((entry) => entry.types));
    for (const type of ['SB23', 'SA16', 'SA11AI', 'SE'] as const) {
      expect(lines.has(type), type).toBe(true);
    }
    for (const entry of all) {
      const read = ok(
        readFiling(entry.bytes, mapping, { fileNumber: entry.fileNumber, lines: entry.types }),
      );
      for (const check of read.checks) {
        expect(check.differenceCents, `${entry.name} line ${check.line}`).toBe(0);
      }
      if (read.header.form.startsWith('F3X')) {
        expect(read.checks.length, entry.name).toBe(
          entry.types.filter((type) => ['SB23', 'SE', 'SA11AI', 'SA16'].includes(type)).length,
        );
      }
    }
  });

  it('the seven line types are read', async () => {
    const seen = new Set<string>();
    for (const entry of await fixtures()) {
      const read = ok(
        readFiling(entry.bytes, mapping, { fileNumber: entry.fileNumber, lines: READ_TYPES }),
      );
      for (const row of read.rows) seen.add(row.type);
      if (read.header.form.startsWith('F3X')) seen.add('F3X');
    }
    expect([...seen].sort()).toEqual(['F1', 'F3X', 'SA11AI', 'SA16', 'SA3L', 'SB23', 'SE']);

    const aipac = await fixture('C00797670_2032495.redacted.fec');
    const aipacRead = ok(
      readFiling(aipac.bytes, mapping, { fileNumber: 2032495, lines: READ_TYPES }),
    );
    expect(aipacRead.header).toEqual({
      fileNumber: 2032495,
      version: '8.5',
      form: 'F3XN',
      amendment: 'N',
      reportType: 'M10',
      coverageFrom: '2026-09-01',
      coverageThrough: '2026-09-30',
      amendsFileNumber: null,
    });
    // Line 5377: an earmark forwarded to a House member's committee.
    expect(lineValues(aipac.bytes, 5377)['expenditure_amount']).toBe('2000.00');
    const sb23 = aipacRead.rows.filter((row) => row.type === 'SB23');
    expect(sb23).toContainEqual({
      type: 'SB23',
      memo: false,
      cents: 200_000,
      date: '2026-09-09',
      recipientCommitteeId: 'C00430991',
      recipientCandidateId: 'H8NY06048',
      electionCode: 'O2026',
      earmarkText: true,
      transactionId: 'FIXTURE-5375',
      backReferenceId: null,
    });
    // Line 5371: a refund of the filer's own contribution, line 16.
    expect(aipacRead.rows.filter((row) => row.type === 'SA16')[0]).toEqual({
      type: 'SA16',
      memo: false,
      cents: 500_000,
      date: '2026-09-30',
      refundingCommitteeId: 'C00657304',
    });

    const dmfi = await fixture('C00710848_1985835.redacted.fec');
    const dmfiRead = ok(readFiling(dmfi.bytes, mapping, { fileNumber: 1985835, lines: ['SE'] }));
    // Line 110.
    expect(
      dmfiRead.rows.find((row) => row.type === 'SE' && row.transactionId === 'FIXTURE-108'),
    ).toEqual({
      type: 'SE',
      memo: false,
      cents: 4_345_486,
      date: '2026-05-07',
      disseminationDate: '2026-05-12',
      candidateId: 'H6TX35095',
      supportOppose: 'S',
      electionCode: 'O2026',
      transactionId: 'FIXTURE-108',
    });

    const form3l = await fixture('C00000935_2040810.redacted.fec');
    const form3lRead = ok(
      readFiling(form3l.bytes, mapping, { fileNumber: 2040810, lines: ['SA3L'] }),
    );
    expect(form3lRead.header).toMatchObject({
      form: 'F3L',
      amendment: 'A',
      amendsFileNumber: 1999956,
    });
    expect(form3lRead.rows).toHaveLength(87);
    // Line 40: a committee bundler, its FEC id in field 26.
    expect(
      form3lRead.rows.find((row) => row.type === 'SA3L' && row.bundlerCommitteeId === 'C00441949'),
    ).toEqual({
      type: 'SA3L',
      memo: false,
      cents: 5_000_000,
      bundlerEntityType: 'PAC',
      bundlerCommitteeId: 'C00441949',
      periodFrom: '2026-06-01',
      periodThrough: '2026-06-30',
    });

    const form1 = await fixture('C00441949_1892580.redacted.fec');
    const form1Read = ok(readFiling(form1.bytes, mapping, { fileNumber: 1892580, lines: [] }));
    expect(form1Read.header).toMatchObject({
      form: 'F1A',
      amendment: 'A',
      amendsFileNumber: 1587562,
    });
    expect(form1Read.rows).toEqual([
      {
        type: 'F1',
        committeeId: 'C00441949',
        designation: null,
        committeeType: 'E',
        connectedOrgName: 'J Street',
        connectedOrgRelationship: 'connected_organization',
        sponsorCandidateId: null,
        leadershipSponsorCandidateId: null,
      },
    ]);
  });

  it("an SA11AI fixture row whose memo is EARMARK OF FIXTURE PERSON FOR <name> gives namesRecipient that committee's id", async () => {
    const jstreet = await fixture('C00441949_1877522.redacted.fec');
    expect(lineValues(jstreet.bytes, 5)['memo_text_description']).toBe(
      'EARMARK OF FIXTURE PERSON FOR OSSOFF VICTORY FUND',
    );
    const recipients = recipientsOf(jstreet.bytes);
    expect(recipients.get('C00750919')).toBe('OSSOFF VICTORY FUND');
    const read = ok(
      readFiling(jstreet.bytes, mapping, {
        fileNumber: 1877522,
        lines: ['SA11AI'],
        recipientNames: recipients,
      }),
    );
    // Line 5 is the third SA11AI row.
    expect(read.rows[2]).toEqual({
      type: 'SA11AI',
      memo: false,
      cents: 1_500_000,
      date: '2025-01-02',
      earmarkText: true,
      namesRecipient: 'C00750919',
    });
    expect(
      read.rows.filter((row) => row.type === 'SA11AI' && row.namesRecipient !== null),
    ).toHaveLength(2);
    // Without the names, no row names a recipient.
    const without = ok(
      readFiling(jstreet.bytes, mapping, { fileNumber: 1877522, lines: ['SA11AI'] }),
    );
    expect(without.rows.every((row) => row.type === 'SA11AI' && row.namesRecipient === null)).toBe(
      true,
    );
  });

  it('a version 7.0 HDR returns version_unsupported', async () => {
    const aipac = await fixture('C00797670_2032495.redacted.fec');
    const text = new TextDecoder().decode(aipac.bytes);
    const changed = text.replace(
      `HDR${FIELD_SEPARATOR}FEC${FIELD_SEPARATOR}8.5`,
      `HDR${FIELD_SEPARATOR}FEC${FIELD_SEPARATOR}7.0`,
    );
    expect(changed).not.toBe(text);
    expect(
      readFiling(new TextEncoder().encode(changed), mapping, {
        fileNumber: 2032495,
        lines: ['SB23'],
      }),
    ).toEqual({
      kind: 'error',
      reason: 'version_unsupported',
      line: 1,
    });
  });

  it("the reader's output holds none of the fixture's replaced tokens", async () => {
    for (const entry of await fixtures()) {
      const read = ok(
        readFiling(entry.bytes, mapping, {
          fileNumber: entry.fileNumber,
          lines: READ_TYPES,
          recipientNames: recipientsOf(entry.bytes),
        }),
      );
      // Transaction ids are kept for SB23 and SE by rule 4; they are left out of this check.
      const output = JSON.stringify({
        header: read.header,
        rows: read.rows.map((row) => ({ ...row, transactionId: null, backReferenceId: null })),
        checks: read.checks,
      });
      // ZIP 00000 is checked as a whole value: committee ids such as C00000935 hold the digits.
      for (const token of [
        'Fixture',
        'Person',
        '123 Fixture St',
        'Testville',
        '"00000"',
        'FIXTURE PERSON',
        'FIXTURE',
      ]) {
        expect(output, `${entry.name} ${token}`).not.toContain(token);
      }
    }
  });

  it('the earmark test marks rows whose memo text says EARMARK, EARMK, ERMK or conduit and no others', async () => {
    const aipac = await fixture('C00797670_2032495.redacted.fec');
    const read = ok(
      readFiling(aipac.bytes, mapping, { fileNumber: 2032495, lines: ['SB23', 'SA11AI'] }),
    );
    // Expected per line: the redaction left the earmark form exactly where the original passed the test.
    const expected: boolean[] = [];
    const lines = splitLines(aipac.bytes);
    const version = splitFields(lines[0]?.text ?? '')[2] ?? '';
    for (const line of lines) {
      const fields = splitFields(line.text);
      const type = recordTypeOf(fields);
      if (type !== 'SB23' && type !== 'SA11AI') continue;
      const names = fieldsFor(mapping, fields[0] ?? '', version) ?? [];
      const texts = names
        .map((name, at) => (/memo_text|purpose/.test(name) ? (fields[at] ?? '') : ''))
        .filter((value) => value !== '');
      expect(texts.every((value) => value.startsWith('EARMARK OF FIXTURE PERSON'))).toBe(true);
      expected.push(texts.length > 0);
    }
    const marked = read.rows.map(
      (row) => row.type !== 'F1' && 'earmarkText' in row && row.earmarkText,
    );
    expect(marked).toEqual(expected);
    const sb23Earmarks = read.rows.filter((row) => row.type === 'SB23' && row.earmarkText).length;
    const { meta } = await readSavedSample(join(DIR, aipac.name));
    const recorded = (meta.transformations ?? [])
      .map((line) => /^replaced ([\d,]+) memo texts with the earmark form/.exec(line)?.[1])
      .find((value) => value !== undefined);
    expect(sb23Earmarks).toBe(Number((recorded ?? '').replaceAll(',', '')));
    expect(sb23Earmarks).toBe(2678);

    // The four words, in either text, and nothing else.
    const built = (memo: string, purpose: string) =>
      readFiling(
        filingBytes([
          hdrLine(),
          f3xLine(mapping, { col_a_contributions_to_candidates: '10.00' }),
          sb23Line(mapping, {
            expenditure_amount: '10.00',
            memo_text_description: memo,
            expenditure_purpose_descrip: purpose,
          }),
        ]),
        mapping,
        { fileNumber: 1, lines: ['SB23'] },
      );
    for (const [memo, purpose, earmark] of [
      ['EARMARK', '', true],
      ['', 'Earmk', true],
      ['ERMK FIXTURE', '', true],
      ['', 'via conduit', true],
      ['CONTRIBUTION', 'PAC CONTRIBUTION', false],
      ['', '', false],
    ] as const) {
      const row = ok(built(memo, purpose)).rows[0];
      expect(row?.type === 'SB23' && row.earmarkText, `${memo}|${purpose}`).toBe(earmark);
    }
  });
});

describe('readFiling on built filings', () => {
  it('line 23 at $10.00 with no SB23 rows returns reader_no_rows', () => {
    const bytes = filingBytes([
      hdrLine(),
      f3xLine(mapping, { col_a_contributions_to_candidates: '10.00' }),
    ]);
    expect(readFiling(bytes, mapping, { fileNumber: 1, lines: ['SB23'] })).toEqual({
      kind: 'error',
      reason: 'reader_no_rows',
      line: null,
    });
    // A zero line with no rows is a check with difference 0.
    const zero = filingBytes([hdrLine(), f3xLine(mapping)]);
    expect(ok(readFiling(zero, mapping, { fileNumber: 1, lines: ['SB23'] })).checks).toEqual([
      { line: '23', summaryCents: 0, rowsCents: 0, differenceCents: 0 },
    ]);
  });

  it('an amount of 10.005 returns amount_format', () => {
    const bytes = filingBytes([
      hdrLine(),
      f3xLine(mapping, { col_a_contributions_to_candidates: '20.00' }),
      sb23Line(mapping, { expenditure_amount: '10.00' }),
      sb23Line(mapping, { expenditure_amount: '10.005' }),
    ]);
    expect(readFiling(bytes, mapping, { fileNumber: 1, lines: ['SB23'] })).toEqual({
      kind: 'error',
      reason: 'amount_format',
      line: 4,
    });
    const empty = filingBytes([
      hdrLine(),
      f3xLine(mapping),
      sb23Line(mapping, { expenditure_amount: '' }),
    ]);
    expect(readFiling(empty, mapping, { fileNumber: 1, lines: ['SB23'] })).toMatchObject({
      reason: 'amount_format',
      line: 3,
    });
  });

  it('a form the mapping lacks returns mapping_missing', async () => {
    const aipac = await fixture('C00797670_2032495.redacted.fec');
    const { readFileSync } = await import('node:fs');
    const json = JSON.parse(
      readFileSync(join(repoRoot(), 'data', 'funding', 'fec-mapping', 'mapping.json'), 'utf8'),
    ) as Record<string, unknown>;
    delete json['^sb'];
    const withoutSb = parseFecMapping(json);
    const read = readFiling(aipac.bytes, withoutSb, { fileNumber: 2032495, lines: ['SB23'] });
    expect(read.kind).toBe('error');
    expect(read).toMatchObject({ reason: 'mapping_missing' });
    if (read.kind === 'error') {
      const line = new TextDecoder().decode(aipac.bytes).split('\n')[(read.line ?? 0) - 1] ?? '';
      expect(line.startsWith(`SB23${FIELD_SEPARATOR}`)).toBe(true);
    }
    // A line too short to hold a kept field is malformed.
    const short = filingBytes([
      hdrLine(),
      f3xLine(mapping),
      ['SB23', FIXTURE_FILER, 'FIXTURE-1'].join(FIELD_SEPARATOR),
    ]);
    expect(readFiling(short, mapping, { fileNumber: 1, lines: ['SB23'] })).toEqual({
      kind: 'error',
      reason: 'malformed_line',
      line: 3,
    });
    // A first line that is not HDR.
    expect(
      readFiling(filingBytes([f3xLine(mapping)]), mapping, { fileNumber: 1, lines: [] }),
    ).toEqual({
      kind: 'error',
      reason: 'malformed_line',
      line: 1,
    });
  });

  it('the record separator inside a value does not split lines', () => {
    const odd = `FIXTURE\u001dGROUP\u001eSEP\u0085NEL\u2028LS\fFF\vVT`;
    const bytes = filingBytes([
      hdrLine(),
      f3xLine(mapping, { col_a_contributions_to_candidates: '30.50' }),
      sb23Line(mapping, { expenditure_amount: '10.25', expenditure_purpose_descrip: odd }),
      sb23Line(mapping, { expenditure_amount: '20.25', memo_text_description: odd }),
    ]);
    const read = ok(readFiling(bytes, mapping, { fileNumber: 1, lines: ['SB23'] }));
    expect(read.rows.map((row) => (row.type === 'SB23' ? row.cents : null))).toEqual([1025, 2025]);
    expect(read.checks).toEqual([
      { line: '23', summaryCents: 3050, rowsCents: 3050, differenceCents: 0 },
    ]);
    expect(JSON.stringify(read)).not.toContain('NEL');
  });

  it('memo rows are excluded from the sums', () => {
    const bytes = filingBytes([
      hdrLine(),
      f3xLine(mapping, { col_a_contributions_to_candidates: '100.00' }),
      sb23Line(mapping, { expenditure_amount: '100.00' }),
      sb23Line(mapping, { expenditure_amount: '40.00', memo_code: 'X' }),
    ]);
    const read = ok(readFiling(bytes, mapping, { fileNumber: 1, lines: ['SB23'] }));
    expect(read.rows.map((row: FecRow) => row.type === 'SB23' && row.memo)).toEqual([false, true]);
    expect(read.checks).toEqual([
      { line: '23', summaryCents: 10_000, rowsCents: 10_000, differenceCents: 0 },
    ]);
  });

  it('a date that is not a real date is malformed; a CRLF filing reads the same', () => {
    const bad = filingBytes([
      hdrLine(),
      f3xLine(mapping),
      sb23Line(mapping, { expenditure_amount: '0.00', expenditure_date: '20260231' }),
    ]);
    expect(readFiling(bad, mapping, { fileNumber: 1, lines: ['SB23'] })).toEqual({
      kind: 'error',
      reason: 'malformed_line',
      line: 3,
    });
    const lines = [
      hdrLine(),
      f3xLine(mapping, { col_a_contributions_to_candidates: '5.00' }),
      sb23Line(mapping, { expenditure_amount: '5.00' }),
    ];
    const crlf = new TextEncoder().encode(`${lines.join('\r\n')}\r\n`);
    const read = ok(readFiling(crlf, mapping, { fileNumber: 1, lines: ['SB23'] }));
    expect(read.rows[0]).toMatchObject({
      recipientCommitteeId: FIXTURE_RECIPIENT,
      date: '2026-09-15',
      cents: 500,
    });
    expect(read.header.version).toBe('8.5');
  });

  it('a filing that is not F3X has no checks, and an F1 row is read whatever the lines', () => {
    const form1 = filingBytes([
      hdrLine('8.4'),
      fecLine(
        mapping,
        'F1N',
        {
          filer_committee_id_number: FIXTURE_FILER,
          committee_name: 'Fixture Leadership PAC',
          committee_type: 'E',
          leadership_pac: 'X',
          affiliated_candidate_id_number: 'H0ZZ00001',
          affiliated_committee_name: 'Fixture Organisation',
          affiliated_relationship_code: 'ORG',
          treasurer_last_name: 'Fixture',
        },
        '8.4',
      ),
    ]);
    const read = ok(readFiling(form1, mapping, { fileNumber: 1, lines: [] }));
    expect(read.checks).toEqual([]);
    expect(read.rows).toEqual([
      {
        type: 'F1',
        committeeId: FIXTURE_FILER,
        designation: null,
        committeeType: 'E',
        connectedOrgName: 'Fixture Organisation',
        connectedOrgRelationship: 'connected_organization',
        sponsorCandidateId: 'H0ZZ00001',
        leadershipSponsorCandidateId: 'H0ZZ00001',
      },
    ]);
  });

  it('a Form 1 header gives the connected organisation and the relationship value, and no treasurer field', async () => {
    const jstreet = await fixture('C00441949_1892580.redacted.fec');
    const read = ok(readFiling(jstreet.bytes, mapping, { fileNumber: 1892580, lines: ['F1'] }));
    expect(read.rows).toEqual([
      expect.objectContaining({
        type: 'F1',
        connectedOrgName: 'J Street',
        connectedOrgRelationship: 'connected_organization',
      }),
    ]);
    const serialised = JSON.stringify(read);
    expect(serialised).not.toMatch(/treasurer|custodian|Fixture|Person|Treasurer/);
    expect(Object.keys(read.rows[0] ?? {}).sort()).toEqual([
      'committeeId',
      'committeeType',
      'connectedOrgName',
      'connectedOrgRelationship',
      'designation',
      'leadershipSponsorCandidateId',
      'sponsorCandidateId',
      'type',
    ]);

    const relationshipOf = (code: string) =>
      ok(
        readFiling(
          filingBytes([
            hdrLine('8.4'),
            fecLine(
              mapping,
              'F1N',
              {
                filer_committee_id_number: FIXTURE_FILER,
                committee_type: 'E',
                affiliated_committee_name: 'Fixture Organisation',
                affiliated_relationship_code: code,
                treasurer_last_name: 'Fixture',
                custodian_last_name: 'Fixture',
              },
              '8.4',
            ),
          ]),
          mapping,
          { fileNumber: 1, lines: ['F1'] },
        ),
      ).rows[0];
    expect(relationshipOf('ORG')).toMatchObject({
      connectedOrgRelationship: 'connected_organization',
    });
    expect(relationshipOf('AFF')).toMatchObject({
      connectedOrgRelationship: 'affiliated_committee',
    });
    expect(relationshipOf('JFR')).toMatchObject({
      connectedOrgRelationship: 'joint_fundraising_representative',
    });
    expect(relationshipOf('LPS')).toMatchObject({
      connectedOrgRelationship: 'leadership_pac_sponsor',
    });
    // An unknown code is not guessed.
    expect(relationshipOf('XYZ')).toMatchObject({ connectedOrgRelationship: null });
  });

  it('SA11AI names a recipient by tight key and by FEC id', () => {
    const sa11ai = (memo: string, amount: string) =>
      fecLine(mapping, 'SA11AI', {
        filer_committee_id_number: FIXTURE_FILER,
        entity_type: 'IND',
        contributor_last_name: 'Fixture',
        contributor_first_name: 'Person',
        contribution_date: '20260910',
        contribution_amount: amount,
        memo_text_description: memo,
      });
    const bytes = filingBytes([
      hdrLine(),
      f3xLine(mapping, { col_a_individuals_itemized: '60.00' }),
      sa11ai('EARMARK OF FIXTURE PERSON FOR FIXTURE  Recipient  Committee', '10.00'),
      sa11ai(`EARMARKED FOR ${FIXTURE_RECIPIENT}`, '20.00'),
      sa11ai(`EARMARKED FOR ${FIXTURE_RECIPIENT}7`, '5.00'),
      sa11ai('EARMARK OF FIXTURE PERSON FOR ANOTHER COMMITTEE', '15.00'),
      sa11ai('', '10.00'),
    ]);
    const read = ok(
      readFiling(bytes, mapping, {
        fileNumber: 1,
        lines: ['SA11AI'],
        recipientNames: new Map([[FIXTURE_RECIPIENT, 'Fixture Recipient Committee']]),
      }),
    );
    expect(read.rows.map((row) => (row.type === 'SA11AI' ? row.namesRecipient : 'x'))).toEqual([
      FIXTURE_RECIPIENT,
      FIXTURE_RECIPIENT,
      null,
      null,
      null,
    ]);
    expect(read.rows.map((row) => (row.type === 'SA11AI' ? row.earmarkText : 'x'))).toEqual([
      true,
      true,
      true,
      true,
      false,
    ]);
    expect(read.checks).toEqual([
      { line: '11ai', summaryCents: 6000, rowsCents: 6000, differenceCents: 0 },
    ]);
  });

  it('SA16 refunds keep amount, date and the refunding committee, and check against line 16', () => {
    const bytes = filingBytes([
      hdrLine(),
      f3xLine(mapping, { col_a_federal_refunds: '5000.00' }),
      fecLine(mapping, 'SA16', {
        filer_committee_id_number: FIXTURE_FILER,
        entity_type: 'CCM',
        contributor_organization_name: 'Fixture Recipient Committee',
        contribution_date: '20260930',
        contribution_amount: '5000.00',
        donor_committee_fec_id: FIXTURE_RECIPIENT,
      }),
    ]);
    const read = ok(readFiling(bytes, mapping, { fileNumber: 1, lines: ['SA16'] }));
    expect(read.rows).toEqual([
      {
        type: 'SA16',
        memo: false,
        cents: 500_000,
        date: '2026-09-30',
        refundingCommitteeId: FIXTURE_RECIPIENT,
      },
    ]);
    expect(read.checks).toEqual([
      { line: '16', summaryCents: 500_000, rowsCents: 500_000, differenceCents: 0 },
    ]);
  });
});

describe('Form 3L and Form 1 (PIPE-fec-reader)', () => {
  /** A saved Form 3L or Form 1 of this folder, read whole; a made-up `zz-` file has no sidecar. */
  async function saved(name: string): Promise<Uint8Array> {
    if (name.startsWith('zz-')) {
      return new Uint8Array(await readFile(join(DIR, name)));
    }
    return (await readSavedSample(join(DIR, name))).bytes;
  }

  /** The words a redacted copy or a made-up file puts where a person's name or address was. */
  const REPLACED = /Fixture|FIXTURE|Lobbyist|Person|Testville/;

  it('SA3L lines of 2038671 give entity type, bundler id and amount and no name', async () => {
    const bytes = await saved('form3l-2038671.fec');
    const read = ok(readFiling(bytes, mapping, { fileNumber: 2_038_671, lines: ['SA3L'] }));
    // Line 3: AIPAC PAC as the one bundler, with $33,824.72 for the period and $0.00 semi-annual.
    expect(lineValues(bytes, 3)['bundled_amount_period']).toBe('33824.72');
    expect(read.rows).toEqual([
      {
        type: 'SA3L',
        memo: false,
        cents: 3_382_472,
        bundlerEntityType: 'PAC',
        bundlerCommitteeId: 'C00797670',
        periodFrom: '2026-10-01',
        periodThrough: '2026-10-14',
      },
    ]);
    const serialised = JSON.stringify(read);
    expect(serialised).not.toMatch(REPLACED);
    // The bundler's name as filed is not kept either.
    expect(serialised).not.toMatch(/American|Israel|Castor/i);
  });

  it('SA3L lines of zz-form3l-sample.fec give entity type, bundler id and amount and no name', async () => {
    const bytes = await saved('zz-form3l-sample.fec');
    const read = ok(readFiling(bytes, mapping, { fileNumber: 1, lines: ['SA3L'] }));
    expect(read.rows.map((row) => (row.type === 'SA3L' ? row.bundlerEntityType : null))).toEqual([
      'IND',
      'IND',
      'PAC',
      'PAC',
    ]);
    expect(read.rows[0]).toEqual({
      type: 'SA3L',
      memo: false,
      cents: 3_000_000,
      bundlerEntityType: 'IND',
      bundlerCommitteeId: null,
      periodFrom: '2026-01-01',
      periodThrough: '2026-03-31',
    });
    expect(read.rows[2]).toMatchObject({ bundlerCommitteeId: 'C99999901', cents: 4_000_000 });
    expect(JSON.stringify(read)).not.toMatch(REPLACED);
  });

  it('an SA3L bundler id that is not C followed by eight digits reads as null', async () => {
    const bytes = await saved('zz-form3l-sample.fec');
    expect(lineValues(bytes, 6)['donor_committee_fec_id']).toBe('C1234');
    const read = ok(readFiling(bytes, mapping, { fileNumber: 1, lines: ['SA3L'] }));
    expect(read.rows[3]).toMatchObject({ bundlerEntityType: 'PAC', bundlerCommitteeId: null });
    const odd = filingBytes([
      hdrLine(),
      fecLine(mapping, 'F3LN', {
        filer_committee_id_number: FIXTURE_FILER,
        coverage_from_date: '20260101',
        coverage_through_date: '20260331',
      }),
      fecLine(mapping, 'SA3L', {
        filer_committee_id_number: FIXTURE_FILER,
        entity_type: 'PAC',
        donor_committee_fec_id: 'c99999901',
        bundled_amount_period: '100.00',
      }),
      fecLine(mapping, 'SA3L', {
        filer_committee_id_number: FIXTURE_FILER,
        entity_type: 'PAC',
        donor_committee_fec_id: 'C999999012',
        bundled_amount_period: '100.00',
      }),
    ]);
    const rows = ok(readFiling(odd, mapping, { fileNumber: 1, lines: ['SA3L'] })).rows;
    expect(rows.map((row) => (row.type === 'SA3L' ? row.bundlerCommitteeId : 'x'))).toEqual([
      null,
      null,
    ]);
  });

  it('a memo SA3L line is skipped', async () => {
    const bytes = await saved('zz-form3l-sample.fec');
    expect(lineValues(bytes, 7)['associated_text_record']).toBe('X');
    expect(lineValues(bytes, 7)['bundled_amount_period']).toBe('99999.00');
    const read = ok(readFiling(bytes, mapping, { fileNumber: 1, lines: ['SA3L'] }));
    expect(read.rows).toHaveLength(4);
    expect(read.rows.some((row) => row.type === 'SA3L' && row.cents === 9_999_900)).toBe(false);
    expect(read.rows.every((row) => row.type === 'SA3L' && !row.memo)).toBe(true);
  });

  it('an SA3L amount of 10.005 returns amount_format', () => {
    const bytes = filingBytes([
      hdrLine(),
      fecLine(mapping, 'F3LN', {
        filer_committee_id_number: FIXTURE_FILER,
        coverage_from_date: '20260101',
        coverage_through_date: '20260331',
      }),
      fecLine(mapping, 'SA3L', {
        filer_committee_id_number: FIXTURE_FILER,
        entity_type: 'PAC',
        donor_committee_fec_id: 'C99999901',
        bundled_amount_period: '10.005',
      }),
    ]);
    expect(readFiling(bytes, mapping, { fileNumber: 1, lines: ['SA3L'] })).toEqual({
      kind: 'error',
      reason: 'amount_format',
      line: 3,
    });
  });

  it('the Form 3L cover gives form F3LN or F3LA, coverage dates, report code and the amended file number', async () => {
    expect(readFilingHeader(await saved('form3l-2038671.fec'), mapping)).toEqual({
      version: '8.5',
      form: 'F3L',
      amendment: 'N',
      reportType: '12G',
      coverageFrom: '2026-10-01',
      coverageThrough: '2026-10-14',
      amendsFileNumber: null,
    });
    expect(
      readFilingHeader((await fixture('C00000935_2040810.redacted.fec')).bytes, mapping),
    ).toEqual({
      version: '8.5',
      form: 'F3L',
      amendment: 'A',
      reportType: 'M7S',
      coverageFrom: '2026-06-01',
      coverageThrough: '2026-06-30',
      amendsFileNumber: 1_999_956,
    });
    const amended = filingBytes([
      hdrLine('8.4', 'FEC-1000009'),
      fecLine(
        mapping,
        'F3LA',
        {
          filer_committee_id_number: FIXTURE_FILER,
          report_code: 'Q3',
          coverage_from_date: '20260701',
          coverage_through_date: '20260930',
        },
        '8.4',
      ),
    ]);
    expect(readFilingHeader(amended, mapping)).toMatchObject({
      version: '8.4',
      form: 'F3L',
      amendment: 'A',
      reportType: 'Q3',
      coverageThrough: '2026-09-30',
      amendsFileNumber: 1_000_009,
    });
  });

  it("a leadership PAC's Form 1 gives its sponsor candidate id and no treasurer field", async () => {
    const bytes = await saved('form1-2054068.fec');
    expect(lineValues(bytes, 2)['leadership_pac']).toBe('X');
    const read = ok(readFiling(bytes, mapping, { fileNumber: 2_054_068, lines: ['F1'] }));
    expect(read.header).toMatchObject({ form: 'F1A', amendment: 'A', amendsFileNumber: 1_506_578 });
    expect(read.rows).toEqual([
      {
        type: 'F1',
        committeeId: 'C00774588',
        designation: null,
        committeeType: 'F',
        connectedOrgName: null,
        connectedOrgRelationship: 'leadership_pac_sponsor',
        sponsorCandidateId: 'H2MI10150',
        leadershipSponsorCandidateId: 'H2MI10150',
      },
    ]);
    const serialised = JSON.stringify(read);
    expect(serialised).not.toMatch(/treasurer|custodian|Treasurer|TREASURER/);
    expect(serialised).not.toMatch(REPLACED);
    expect(serialised).not.toMatch(/fixture@example\.test|555-0100/);
  });
});
