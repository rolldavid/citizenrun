import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  BILL_ACTION_TABLE,
  DUMP_TABLES,
  DumpBlockInvalid,
  DumpColumnMissing,
  DumpRowInvalid,
  EXECUTIVE_ACTION_CLASSIFICATIONS,
  EXECUTIVE_DUMP_TABLES,
  decodeCopyField,
  decodeCopyLine,
  decodeExecutiveBillActions,
  decodeRestoredTable,
  decodeTable,
  decodeTableData,
  dumpTableColumns,
  executiveClassesOf,
  inflateTableLines,
  isExecutiveBillAction,
  parsePgTextArray,
  parseTextArray,
} from './tables.ts';
import type { DumpRow, DumpTableName } from './tables.ts';
import { buildDataBlock, buildDataBlockFromText, copyText } from './testing-dump.ts';
import { DumpTableMissing, copyColumns, parseToc, tableDataEntries } from './toc.ts';
import type { FixtureRow } from './testing-dump.ts';

const COLUMNS = ['id', 'name', 'note', 'search_vector'];
const ROWS: FixtureRow[] = [
  ['1', 'Fixture\twith tab', null, "'fixture':1"],
  ['2', 'Fixture back\\slash', 'line\nbreak', "'two':1"],
  ['3', 'Fixture plain', '', "'three':1"],
];

function body(bytes: Uint8Array, piece = 7): Readable {
  const pieces: Uint8Array[] = [];
  for (let at = 0; at < bytes.byteLength; at += piece) {
    pieces.push(bytes.subarray(at, at + piece));
  }
  return Readable.from(pieces, { objectMode: false });
}

async function decode(
  block: Uint8Array,
  opts: { dumpId?: number; wanted?: string[]; stopAt?: number } = {},
): Promise<{ rows: DumpRow[]; result: { rows: number; stopped: boolean } }> {
  const rows: DumpRow[] = [];
  const result = await decodeTableData(
    body(block),
    opts.dumpId ?? 6323,
    COLUMNS,
    opts.wanted ?? ['id', 'name', 'note'],
    (row) => {
      rows.push(row);
      return rows.length === opts.stopAt ? 'stop' : undefined;
    },
  );
  return { rows, result };
}

describe('table data decoding', () => {
  it('a synthetic COPY block decodes', async () => {
    const compressed = deflateSync(Buffer.from(copyText(ROWS))).byteLength;
    const chunk = Math.ceil(compressed / 3);
    const block = buildDataBlock(6323, ROWS, chunk);
    // Three chunks: 1 type byte, 5 id bytes, three (5 + chunk) parts and the 5-byte zero length.
    expect(block.byteLength).toBe(1 + 5 + 3 * 5 + compressed + 5);
    const { rows, result } = await decode(block);
    expect(result).toEqual({ rows: 3, stopped: false });
    expect(rows).toEqual([
      { id: '1', name: 'Fixture\twith tab', note: null },
      { id: '2', name: 'Fixture back\\slash', note: 'line\nbreak' },
      { id: '3', name: 'Fixture plain', note: '' },
    ]);
    // A column not asked for is never kept.
    expect(rows.some((row) => 'search_vector' in row)).toBe(false);
  });

  it('the end marker stops the data', async () => {
    const text = `${copyText(ROWS.slice(0, 2), false)}\\.\nnot\ta\trow\n`;
    const { rows, result } = await decode(buildDataBlockFromText(6323, text, 16));
    expect(result.rows).toBe(2);
    expect(rows.map((row) => row['id'])).toEqual(['1', '2']);
  });

  it('data with no end marker ends with the stream', async () => {
    const { result } = await decode(buildDataBlock(6323, ROWS, 5, { endMarker: false }));
    expect(result.rows).toBe(3);
  });

  it('onRow can stop the read', async () => {
    const { rows, result } = await decode(buildDataBlock(6323, ROWS, 9), { stopAt: 2 });
    expect(rows).toHaveLength(2);
    expect(result).toEqual({ rows: 2, stopped: true });
  });

  it('a wrong dumpId fails', async () => {
    await expect(decode(buildDataBlock(6324, ROWS, 64))).rejects.toThrow(DumpBlockInvalid);
    const notData = new Uint8Array(buildDataBlock(6323, ROWS, 64));
    notData[0] = 3;
    await expect(decode(notData)).rejects.toThrow(DumpBlockInvalid);
  });

  it('a block cut short fails', async () => {
    const block = buildDataBlock(6323, ROWS, 64);
    await expect(decode(block.subarray(0, block.byteLength - 8))).rejects.toThrow(DumpBlockInvalid);
  });

  it('a row with another field count fails with its number', async () => {
    const text = `${copyText(ROWS.slice(0, 1), false)}2\tonly two\n`;
    await expect(decode(buildDataBlockFromText(6323, text, 64))).rejects.toThrow(DumpRowInvalid);
    await expect(decode(buildDataBlockFromText(6323, text, 64))).rejects.toMatchObject({ row: 2 });
  });

  it('a missing wanted column fails before any row', async () => {
    let read = false;
    const untouched = new Readable({
      read() {
        read = true;
        this.push(null);
      },
    });
    const seen: DumpRow[] = [];
    await expect(
      decodeTableData(untouched, 6323, COLUMNS, ['id', 'raw_text'], (row) => {
        seen.push(row);
      }),
    ).rejects.toThrow(DumpColumnMissing);
    expect(seen).toEqual([]);
    expect(read).toBe(false);
  });

  it('inflateTableLines yields each COPY line exactly as inflated', async () => {
    // Three lines as pg_dump writes them: an escaped tab, an escaped backslash and a null.
    const lines = [
      ['1', 'Fixture\\twith tab', '\\N', "'one':1"].join('\t'),
      ['2', 'Fixture back\\\\slash', 'note', "'two':1"].join('\t'),
      ['3', '\\N', '', "'three':1"].join('\t'),
    ];
    const block = buildDataBlockFromText(6323, `${lines.join('\n')}\n\\.\nnot\ta\trow\n`, 6);
    const read = async (opts: { dumpId?: number }): Promise<string[]> => {
      const out: string[] = [];
      for await (const line of inflateTableLines(body(block, 5), opts)) out.push(line);
      return out;
    };
    const out = await read({ dumpId: 6323 });
    expect(out).toEqual(lines);
    expect(out.map((line) => Buffer.byteLength(line))).toEqual(
      lines.map((line) => Buffer.byteLength(line)),
    );
    expect(out.some((line) => line.includes('\n'))).toBe(false);
    // Without a dump id the block's own is read and not checked; a wrong one fails.
    expect(await read({})).toEqual(lines);
    await expect(read({ dumpId: 6324 })).rejects.toThrow(DumpBlockInvalid);
    // The copy statement's columns map a line's fields.
    const columns = copyColumns(
      'COPY public.opencivicdata_fixture (id, name, note, search_vector) FROM stdin;',
    );
    expect(decodeCopyLine(out[0] ?? '', columns, ['id', 'name', 'note'])).toEqual({
      id: '1',
      name: 'Fixture\twith tab',
      note: null,
    });
  });

  it('COPY escapes decode', () => {
    expect(decodeCopyField('\\N')).toBeNull();
    expect(decodeCopyField('a\\\\b')).toBe('a\\b');
    expect(decodeCopyField('a\\tb\\nc\\rd\\be\\ff\\vg')).toBe('a\tb\nc\rd\be\ff\vg');
    expect(decodeCopyField('\\101\\x42\\7')).toBe('AB\u0007');
    expect(decodeCopyField('\\q\\N')).toBe('qN');
    expect(decodeCopyField('plain')).toBe('plain');
  });

  it('array literals parse', () => {
    expect(parseTextArray('{passage,"reading-3"}')).toEqual(['passage', 'reading-3']);
    expect(parseTextArray('{}')).toEqual([]);
    expect(parseTextArray('{"a \\"quoted\\" one","back\\\\slash",NULL,plain}')).toEqual([
      'a "quoted" one',
      'back\\slash',
      'plain',
    ]);
    expect(() => parseTextArray('passage')).toThrow(RangeError);
  });

  describe('decodeTable', () => {
    async function all(
      block: Uint8Array,
      columns: readonly string[],
      table: DumpTableName,
      keep: (row: DumpRow) => boolean = () => true,
    ): Promise<DumpRow[]> {
      const rows: DumpRow[] = [];
      for await (const row of decodeTable(body(block, 11), columns, keep, { table, dumpId: 77 })) {
        rows.push(row);
      }
      return rows;
    }

    const VOTE_COLUMNS = ['id', 'option', 'voter_name', 'note', 'vote_event_id', 'voter_id'];
    const VOTES: FixtureRow[] = [
      ['1', 'yes', 'Fixture One', '', 'ocd-vote/a', 'ocd-person/1'],
      ['2', 'no', 'Present', '', 'ocd-vote/a', null],
      ['3', 'not voting', 'Fixture Three', '', 'ocd-vote/b', 'ocd-person/3'],
    ];

    it('synthetic COPY block decodes', async () => {
      const rows = await all(
        buildDataBlock(77, VOTES, 13),
        VOTE_COLUMNS,
        'opencivicdata_personvote',
      );
      expect(rows).toEqual([
        {
          vote_event_id: 'ocd-vote/a',
          option: 'yes',
          voter_name: 'Fixture One',
          voter_id: 'ocd-person/1',
        },
        { vote_event_id: 'ocd-vote/a', option: 'no', voter_name: 'Present', voter_id: null },
        {
          vote_event_id: 'ocd-vote/b',
          option: 'not voting',
          voter_name: 'Fixture Three',
          voter_id: 'ocd-person/3',
        },
      ]);
      const kept = await all(
        buildDataBlock(77, VOTES, 13),
        VOTE_COLUMNS,
        'opencivicdata_personvote',
        (row) => row['vote_event_id'] === 'ocd-vote/b',
      );
      expect(kept.map((row) => row['voter_id'])).toEqual(['ocd-person/3']);
    });

    it('decodeTable gives the same rows through the line reader', async () => {
      const expected = [
        {
          vote_event_id: 'ocd-vote/a',
          option: 'yes',
          voter_name: 'Fixture One',
          voter_id: 'ocd-person/1',
        },
        { vote_event_id: 'ocd-vote/a', option: 'no', voter_name: 'Present', voter_id: null },
        {
          vote_event_id: 'ocd-vote/b',
          option: 'not voting',
          voter_name: 'Fixture Three',
          voter_id: 'ocd-person/3',
        },
      ];
      expect(
        await all(buildDataBlock(77, VOTES, 13), VOTE_COLUMNS, 'opencivicdata_personvote'),
      ).toEqual(expected);
      const wanted = ['vote_event_id', 'option', 'voter_name', 'voter_id'];
      const byLine: DumpRow[] = [];
      for await (const line of inflateTableLines(body(buildDataBlock(77, VOTES, 13), 11), {
        dumpId: 77,
      })) {
        byLine.push(decodeCopyLine(line, VOTE_COLUMNS, wanted));
      }
      expect(byLine).toEqual(expected);
    });

    it('escapes and nulls', async () => {
      // As pg_dump writes it: `\t`, `\\`, octal `\011`, hex `\x41` and `\N` for null.
      const copy = `${['v1', 'yes', 'tab\\there back\\\\slash \\011 hex \\x41', '\\N', 'ocd-vote/a', '\\N'].join('\t')}\n\\.\n`;
      const rows = await all(
        buildDataBlockFromText(77, copy, 5),
        VOTE_COLUMNS,
        'opencivicdata_personvote',
      );
      expect(rows).toEqual([
        {
          vote_event_id: 'ocd-vote/a',
          option: 'yes',
          voter_name: 'tab\there back\\slash \t hex A',
          voter_id: null,
        },
      ]);
    });

    it('arrays', () => {
      expect(parsePgTextArray('{bill,"joint resolution",NULL}')).toEqual([
        'bill',
        'joint resolution',
      ]);
      expect(parsePgTextArray('{}')).toEqual([]);
      expect(parsePgTextArray('{"a \\"b\\"",passage}')).toEqual(['a "b"', 'passage']);
    });

    it('columns follow the copy statement', async () => {
      const reordered = ['voter_id', 'note', 'vote_event_id', 'id', 'voter_name', 'option'];
      const rows = await all(
        buildDataBlock(
          77,
          VOTES.map((row) => [
            row[5] ?? null,
            row[3] ?? null,
            row[4] ?? null,
            row[0] ?? null,
            row[2] ?? null,
            row[1] ?? null,
          ]),
          17,
        ),
        reordered,
        'opencivicdata_personvote',
      );
      expect(rows[0]).toEqual({
        vote_event_id: 'ocd-vote/a',
        option: 'yes',
        voter_name: 'Fixture One',
        voter_id: 'ocd-person/1',
      });
    });

    it('person decodes id and optional name columns without contact fields', async () => {
      // A synthetic person excerpt: contact and biography columns are split and dropped, never decoded.
      const columns = ['created_at', 'id', 'name', 'email', 'biography'];
      const rows = await all(
        buildDataBlock(
          77,
          [['2026-01-01', 'ocd-person/1', 'Fixture Person', 'fixture@example.invalid', 'Fixture']],
          9,
        ),
        columns,
        'opencivicdata_person',
      );
      expect(rows).toEqual([{ id: 'ocd-person/1', name: 'Fixture Person' }]);
      expect(Object.keys(rows[0] ?? {})).toEqual(['id', 'name']);
    });

    it('bill decodes latest_action_description, latest_action_date, and latest_passage_date verbatim when present', async () => {
      const columns = [
        'id',
        'identifier',
        'title',
        'classification',
        'subject',
        'legislative_session_id',
        'from_organization_id',
        'first_action_date',
        'latest_action_date',
        'latest_action_description',
        'latest_passage_date',
      ];
      const rows = await all(
        buildDataBlock(
          77,
          [
            [
              'ocd-bill/00000000-0000-4000-8000-000000000001',
              'HB 101',
              'Fixture Act',
              '{bill}',
              '{Education}',
              'sess-1',
              'org-house',
              '2025-01-10',
              '2025-04-15',
              'Referred to Committee on Appropriations',
              '2025-04-10',
            ],
          ],
          19,
        ),
        columns,
        'opencivicdata_bill',
      );
      expect(rows).toEqual([
        {
          id: 'ocd-bill/00000000-0000-4000-8000-000000000001',
          identifier: 'HB 101',
          title: 'Fixture Act',
          classification: '{bill}',
          subject: '{Education}',
          legislative_session_id: 'sess-1',
          from_organization_id: 'org-house',
          first_action_date: '2025-01-10',
          latest_action_description: 'Referred to Committee on Appropriations',
          latest_action_date: '2025-04-15',
          latest_passage_date: '2025-04-10',
        },
      ]);
    });

    it('missing column fails', async () => {
      let thrown: unknown = null;
      try {
        await all(
          buildDataBlock(77, VOTES, 13),
          ['id', 'option', 'vote_event_id', 'voter_id'],
          'opencivicdata_personvote',
        );
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(DumpTableMissing);
      expect((thrown as DumpTableMissing).code).toBe('dump_table_missing');
      expect((thrown as DumpTableMissing).table).toBe('opencivicdata_personvote.voter_name');
    });

    it('a restored table decodes from its COPY line to the end marker', async () => {
      const file = [
        '--',
        '-- PostgreSQL database dump',
        '--',
        "SET client_encoding = 'UTF8';",
        '',
        'COPY public.opencivicdata_personvote (id, option, voter_name, note, vote_event_id, voter_id) FROM stdin;',
        copyText(VOTES, false).trimEnd(),
        '\\.',
        '',
        '-- after the data',
        '',
      ].join('\n');
      const rows: DumpRow[] = [];
      for await (const row of decodeRestoredTable(
        Readable.from([Buffer.from(file)]),
        'opencivicdata_personvote',
        () => true,
      )) {
        rows.push(row);
      }
      expect(rows.map((row) => row['voter_id'])).toEqual(['ocd-person/1', null, 'ocd-person/3']);
      const noCopy = decodeRestoredTable(
        Readable.from([Buffer.from('-- empty\n')]),
        'opencivicdata_personvote',
        () => true,
      );
      await expect(noCopy.next()).rejects.toThrow(DumpTableMissing);
    });
  });
});

describe('the bill actions table', () => {
  const FIXTURE = join(
    import.meta.dirname,
    '..',
    '__fixtures__',
    'openstates-billaction',
    'zz-opencivicdata_billaction.copy',
  );
  const HEADER = join(
    import.meta.dirname,
    '..',
    '__fixtures__',
    'openstates-dump',
    '2026-11-public.pgdump.bytes-0-65535.bin',
  );

  /** The synthetic fixture: its COPY statement's columns and its rows as COPY text. */
  function fixture(): { columns: readonly string[]; text: string } {
    const [copyStmt = '', ...rest] = readFileSync(FIXTURE, 'utf8').split('\n');
    return { columns: copyColumns(copyStmt), text: rest.join('\n') };
  }

  async function executiveRows(keep?: (row: DumpRow) => boolean): Promise<DumpRow[]> {
    const { columns, text } = fixture();
    const rows: DumpRow[] = [];
    for await (const row of decodeExecutiveBillActions(
      body(buildDataBlockFromText(6325, text, 23), 11),
      columns,
      { dumpId: 6325 },
      keep,
    )) {
      rows.push(row);
    }
    return rows;
  }

  it('reads the columns of the 2026-11 dump COPY statement', () => {
    const entry = tableDataEntries(parseToc(new Uint8Array(readFileSync(HEADER)))).get(
      'opencivicdata_billaction',
    );
    const columns = copyColumns(entry?.copyStmt ?? '');
    expect(columns).toEqual([
      'id',
      'description',
      'date',
      'classification',
      'order',
      'bill_id',
      'organization_id',
    ]);
    expect([...BILL_ACTION_TABLE.columns].sort()).toEqual([...columns].sort());
    expect(dumpTableColumns('opencivicdata_billaction')).toEqual(BILL_ACTION_TABLE.columns);
    // The fixture is laid out as the dump lays the table out.
    expect(fixture().columns).toEqual(columns);
  });

  it('stays out of the tables the votes ingest requires', () => {
    expect(DUMP_TABLES.some((spec) => spec.table === 'opencivicdata_billaction')).toBe(false);
    expect(EXECUTIVE_DUMP_TABLES.map((spec) => spec.table)).toEqual(['opencivicdata_billaction']);
  });

  it('the billaction decoder reads the fixture', async () => {
    const rows = await executiveRows();
    expect(rows).toHaveLength(11);
    expect(rows[0]).toEqual({
      id: '00000000-0000-4000-8000-000000000104',
      bill_id: 'ocd-bill/00000000-0000-4000-8000-0000000000a1',
      organization_id: 'ocd-organization/00000000-0000-4000-8000-0000000000e1',
      description: 'Signed by Gov. 6/30/2025',
      date: '2025-06-30',
      classification: '{executive-signature}',
      order: '10',
    });
    // COPY escapes decode as written.
    expect(rows.find((row) => row['id']?.endsWith('106'))?.['description']).toBe(
      'Vetoed 7/3/2025\nObjections filed',
    );
  });

  it('drops unlisted classifications while streaming', async () => {
    const rows = await executiveRows();
    const ids = rows.map((row) => (row['id'] ?? '').slice(-3));
    // Filing, passage, executive receipt and an empty array are dropped; so is a quoted
    // `executive-receipt`, which only looks like an executive class.
    expect(ids).toEqual([
      '104',
      '105',
      '106',
      '107',
      '108',
      '109',
      '110',
      '111',
      '113',
      '114',
      '115',
    ]);
    expect(rows.flatMap((row) => executiveClassesOf(row))).toEqual([
      'executive-signature',
      'became-law',
      'executive-veto',
      'veto-override-passage',
      'veto-override-passage',
      'became-law',
      'veto-override-passage',
      'executive-veto-line-item',
      'became-law',
      'executive-signature',
      'executive-signature',
    ]);
    const narrowed = await executiveRows((row) => row['date'] === '2025-07-29');
    expect(narrowed.map((row) => row['id'])).toEqual(['00000000-0000-4000-8000-000000000108']);
  });

  it('classifies rows by their array, never by a substring', () => {
    const row = (classification: string | null): DumpRow => ({ classification });
    expect(isExecutiveBillAction(row('{executive-signature,became-law}'))).toBe(true);
    expect(executiveClassesOf(row('{became-law,executive-signature}'))).toEqual([
      'executive-signature',
      'became-law',
    ]);
    expect(isExecutiveBillAction(row('{executive-receipt}'))).toBe(false);
    expect(isExecutiveBillAction(row('{veto-override-failure}'))).toBe(false);
    expect(isExecutiveBillAction(row('{passage}'))).toBe(false);
    expect(isExecutiveBillAction(row(null))).toBe(false);
    expect(isExecutiveBillAction(row('executive-veto'))).toBe(false);
    expect(EXECUTIVE_ACTION_CLASSIFICATIONS).toEqual([
      'executive-signature',
      'executive-veto',
      'executive-veto-line-item',
      'became-law',
      'veto-override-passage',
    ]);
  });

  it('a restored table decodes the same rows', async () => {
    const rows: DumpRow[] = [];
    for await (const row of decodeRestoredTable(
      Readable.from([readFileSync(FIXTURE)]),
      'opencivicdata_billaction',
      isExecutiveBillAction,
    )) {
      rows.push(row);
    }
    expect(rows).toEqual(await executiveRows());
  });
});
