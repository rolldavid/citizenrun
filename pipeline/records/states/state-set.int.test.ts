// The state-set runner over a set written from the saved Open States dump excerpts (2026-11
// dump), wrapped in the restore layout with sidecars computed here.
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { loadRecordsFiles } from '../../lib/data-files.ts';
import { repoRoot } from '../../lib/paths.ts';
import { DUMP_TABLES } from '../../sources/openstates-dump/tables.ts';
import { copyColumns } from '../../sources/openstates-dump/toc.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import { EXCERPT_DIR } from '../openstates.fixtures.ts';
import {
  ChainExpectedSchema,
  KindExpectedSchema,
  copyStateSet,
  readStateExpected,
  runStateSet,
} from './state-set.ts';

const MONTH = '2026-11';
const CASE_MS = 120_000;
const FILES = loadRecordsFiles(repoRoot());

/** The North Carolina vote events of the excerpts, with the counts their votecount lines give. */
const NC_ROLL_CALLS = [
  {
    body: 'nc-house',
    key: 'openstates:ocd-vote/f56d9c66-6340-462a-9761-1b2951f58ede',
    yes: 62,
    no: 40,
  },
  {
    body: 'nc-house',
    key: 'openstates:ocd-vote/f9512d52-0e9c-4f1f-9a0e-815b5a444bc1',
    yes: 70,
    no: 43,
  },
  {
    body: 'nc-senate',
    key: 'openstates:ocd-vote/96b6d2db-d97d-48b2-ae4d-6d3adc64a965',
    yes: 34,
    no: 3,
  },
  {
    body: 'nc-senate',
    key: 'openstates:ocd-vote/1cd87371-a8d6-4ee0-9b49-0e35764129ed',
    yes: 26,
    no: 11,
  },
] as const;

const scratch: string[] = [];

async function tempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  scratch.push(dir);
  return dir;
}

function sha256(bytes: Uint8Array | string): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** Each excerpt as a `<table>.copy` file in the restore layout, with its sidecar. */
async function writeSet(): Promise<string> {
  const dir = await tempDir('state-set-fixture-');
  for (const spec of DUMP_TABLES) {
    const { bytes, meta } = await readSavedSample(join(EXCERPT_DIR, `${spec.table}.txt`));
    const lines = Buffer.from(bytes)
      .toString('utf8')
      .split('\n')
      .filter((line) => line !== '');
    const text = [...lines, '\\.', ''].join('\n');
    await writeFile(join(dir, `${spec.table}.copy`), text);
    await writeFile(
      join(dir, `${spec.table}.copy.meta.json`),
      `${JSON.stringify(
        {
          url: meta.url,
          fetchedAt: meta.fetchedAt,
          sha256: sha256(text),
          contentType: meta.contentType,
          originalSha256: meta.originalSha256 ?? meta.sha256,
          transformations: [`the ${spec.table} excerpt in the restore layout`],
        },
        null,
        2,
      )}\n`,
    );
  }
  return dir;
}

/** The data lines of a `.copy` file, between its COPY line and its end line. */
async function copyRows(path: string): Promise<{ copyStmt: string; rows: string[] }> {
  const all = (await readFile(path, 'utf8')).split('\n');
  return { copyStmt: all[0] ?? '', rows: all.slice(1, all.indexOf('\\.')) };
}

/** Every file of a folder with its hash. */
async function snapshot(dir: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const name of (await readdir(dir)).sort()) {
    out[name] = sha256(await readFile(join(dir, name)));
  }
  return out;
}

let set: string;

beforeAll(async () => {
  set = await writeSet();
});

afterAll(async () => {
  for (const dir of scratch) await rm(dir, { recursive: true, force: true });
});

describe('the state-set runner', { timeout: CASE_MS }, () => {
  it("runs a saved set through the state's stage with the committed rule files and returns its roll calls, member votes, selection and report", async () => {
    const before = await snapshot(set);
    const out = await runStateSet(set, 'NC', MONTH);

    expect(out.report).toMatchObject({
      stage: 's13-records-openstates',
      scope: 'NC',
      transport: 'restore',
    });
    for (const body of ['nc-house', 'nc-senate']) {
      const expected = NC_ROLL_CALLS.filter((r) => r.body === body);
      const rows = out.rollCalls.filter((r) => r.body_key === body);
      expect(
        rows
          .map((r) => ({ key: r.source_key, yes: r.yes_count, no: r.no_count }))
          .sort((a, b) => a.key.localeCompare(b.key)),
      ).toEqual(
        expected
          .map((r) => ({ key: r.key, yes: r.yes, no: r.no }))
          .sort((a, b) => a.key.localeCompare(b.key)),
      );
      const rules = FILES.motionRules.get(body);
      for (const row of rows) {
        if (rules === undefined) {
          expect(row).toMatchObject({ kind: 'unknown', rule_id: null });
          continue;
        }
        if (row.rule_id === null) {
          expect(row.kind).toBe('unknown');
          continue;
        }
        const rule = rules.rules.find((r) => r.id === row.rule_id);
        expect(rule).toBeDefined();
        expect(row.kind).toBe(rule?.kind);
      }
    }
    expect(out.rollCalls).toHaveLength(NC_ROLL_CALLS.length);

    // The scaffolded person ids reach the stage: the linked member votes are written.
    expect(out.memberVotes.length).toBeGreaterThan(0);
    const keys = new Set(NC_ROLL_CALLS.map((r) => r.key as string));
    for (const vote of out.memberVotes) expect(keys.has(vote.roll_call_key)).toBe(true);
    for (const row of out.selection) expect(['nc-house', 'nc-senate']).toContain(row.body_key);

    // The committed set is never written.
    expect(await snapshot(set)).toEqual(before);
  });

  it("throws when a file's bytes differ from its sidecar hash", async () => {
    const changed = await writeSet();
    const path = join(changed, 'opencivicdata_votecount.copy');
    const bytes = await readFile(path);
    bytes[bytes.length - 4] = (bytes[bytes.length - 4] ?? 0) ^ 0x01;
    await writeFile(path, bytes);
    await expect(runStateSet(changed, 'NC', MONTH)).rejects.toThrow(
      /opencivicdata_votecount\.copy/,
    );
  });

  it('throws when a table file is missing', async () => {
    const missing = await writeSet();
    await unlink(join(missing, 'opencivicdata_votesource.copy'));
    await expect(runStateSet(missing, 'NC', MONTH)).rejects.toThrow(/opencivicdata_votesource/);
  });

  it('gives the stage person ids and nothing else', async () => {
    // The ids the set names, read here from its member votes, sponsorships and memberships.
    const named = new Set<string>();
    for (const [table, column] of [
      ['opencivicdata_personvote', 'voter_id'],
      ['opencivicdata_billsponsorship', 'person_id'],
      ['opencivicdata_membership', 'person_id'],
    ] as const) {
      const { copyStmt, rows } = await copyRows(join(set, `${table}.copy`));
      const at = copyColumns(copyStmt).indexOf(column);
      for (const row of rows) {
        const id = row.split('\t')[at] ?? '';
        if (id.startsWith('ocd-person/')) named.add(id);
      }
    }
    expect(named.size).toBeGreaterThan(0);

    const dir = await copyStateSet(set);
    scratch.push(dir);
    const committed = await copyRows(join(set, 'opencivicdata_person.copy'));
    const scaffolded = await copyRows(join(dir, 'opencivicdata_person.copy'));
    expect(scaffolded.copyStmt).toBe(committed.copyStmt);
    const columns = copyColumns(scaffolded.copyStmt);
    const at = columns.indexOf('id');
    expect(at).toBeGreaterThan(-1);
    expect(scaffolded.rows).toHaveLength(named.size);
    const ids = new Set<string>();
    for (const row of scaffolded.rows) {
      const fields = row.split('\t');
      expect(fields).toHaveLength(columns.length);
      fields.forEach((value, i) => {
        if (i === at) ids.add(value);
        else expect(value).toBe('\\N');
      });
    }
    expect([...ids].sort()).toEqual([...named].sort());
    // The committed set's person file still holds no row.
    expect(committed.rows).toEqual([]);
  });

  it('validates an expected file against its schema', async () => {
    const valid = {
      report: { artefact_rows: 0, unlinked_rows: 4 },
      rollCalls: [
        {
          vote: NC_ROLL_CALLS[0].key,
          body: 'nc-house',
          kind: 'procedure',
          yes_relation: 'none',
          contest: 'contested',
          not_counted_reason: 'motion_kind',
          party_tallies: 'present',
          party_tallies_hand: [{ party: 'Democratic', yes: 1, no: 2, other: 0 }],
        },
      ],
      measures: [
        {
          measure: 'openstates:ocd-bill/3eb292d5-d705-454d-bf36-805f8b2faa16',
          body: 'nc-house',
          selected: false,
        },
      ],
    };
    const good = await tempDir('state-set-expected-');
    await writeFile(join(good, 'expected.yaml'), JSON.stringify(valid));
    await expect(readStateExpected(good, ChainExpectedSchema)).resolves.toEqual(valid);

    const bad = await tempDir('state-set-expected-');
    const unknownKind = {
      ...valid,
      rollCalls: [{ ...valid.rollCalls[0], kind: 'final_passage' }],
    };
    await writeFile(join(bad, 'expected.yaml'), JSON.stringify(unknownKind));
    await expect(readStateExpected(bad, ChainExpectedSchema)).rejects.toThrow();

    // A kind file may gain a top-level field through `.extend`, and stays strict otherwise.
    const kinds = await tempDir('state-set-expected-');
    await writeFile(
      join(kinds, 'expected.yaml'),
      JSON.stringify({ votes: [{ vote: NC_ROLL_CALLS[1].key, kind: 'committee' }], note: 'x' }),
    );
    await expect(readStateExpected(kinds, KindExpectedSchema)).rejects.toThrow();
    await expect(
      readStateExpected(kinds, KindExpectedSchema.extend({ note: z.string() })),
    ).resolves.toMatchObject({ note: 'x' });
  });
});
