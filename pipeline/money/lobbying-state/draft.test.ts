import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import type { CmRow } from '../types.ts';
import {
  DRAFT_FILES,
  draftFolderAllowed,
  draftStateLobbying,
  notOrganisationReason,
} from './draft.ts';
import type { LobbyingDraftDeps } from './draft.ts';
import {
  employerYear,
  fixturePeople,
  officialRecord,
  scriptedAdapter,
  streamFetcher,
  term,
} from './testing.ts';
import type { ScriptedAdapterInput } from './testing.ts';

const NOW = new Date('2026-12-13T12:00:00.000Z');

let repo = '';

beforeEach(async () => {
  repo = await mkdtemp(join(tmpdir(), 'zz-lobby-draft-'));
  execFileSync('git', ['init', '-q'], { cwd: repo });
  await writeFile(join(repo, '.gitignore'), 'drafts/\n');
});

afterEach(async () => {
  await rm(repo, { recursive: true, force: true });
});

function cm(committeeId: string, name: string, cycle = 2026): CmRow {
  return {
    cycle,
    committeeId,
    name,
    designation: null,
    type: null,
    filingFrequency: null,
    orgType: null,
    connectedOrgName: null,
    candidateId: null,
  };
}

function setup(input: ScriptedAdapterInput, givenNames: ReadonlySet<string> = new Set()) {
  const { entry, calls } = scriptedAdapter(input);
  const bucket = createMemoryBucket();
  const ctx = fixtureContext({ bucket, fetcher: streamFetcher(() => undefined), now: NOW });
  const deps: LobbyingDraftDeps = {
    adapters: [entry],
    // The token rule reads letters only, so these fixture names spell their numbers.
    people: () =>
      Promise.resolve(
        fixturePeople([
          term({ personKey: 'openstates:zz-member-1', name: 'Fixture Member One' }),
          term({ personKey: 'openstates:zz-member-2', name: 'Fixture Member Two', until: null }),
          term({
            personKey: 'openstates:zz-member-3',
            name: 'Fixture Member Eight',
            until: '2020-01-01',
          }),
        ]),
      ),
    committees: () =>
      Promise.resolve([
        cm('C00000011', 'Fixture Employer 11 PAC'),
        cm('C00000099', 'Fixture Other PAC'),
      ]),
    givenNames: () => Promise.resolve(givenNames),
    repoRoot: repo,
  };
  return { ctx, deps, calls, bucket };
}

const INPUT: ScriptedAdapterInput = {
  employerYears: [
    employerYear({ employerId: '12', compensationCents: 900_000, expensesCents: 0 }),
    employerYear({ employerId: '11', compensationCents: 10_000, expensesCents: 0 }),
    employerYear({
      employerId: '71',
      employerNameAsFiled: 'FIXTURE EMPLOYER 11 INC',
      year: 2024,
      compensationCents: 5_000,
      expensesCents: 1,
    }),
  ],
  officials: [
    officialRecord({ recordId: '901', officialNameAsFiled: 'Fixture Member One' }),
    officialRecord({ recordId: '902', officialNameAsFiled: 'Fixture Member Eight' }),
  ],
};

describe('state lobbying draft', () => {
  it('the draft writes four files to a git-ignored folder and nothing else', async () => {
    const { ctx, deps, bucket } = setup(INPUT);
    const out = join(repo, 'drafts', 'ZZ');
    const result = await draftStateLobbying(ctx, 'ZZ', out, deps);
    if (!('written' in result)) throw new Error('the draft was not written');
    expect((await readdir(out)).sort()).toEqual([...DRAFT_FILES].sort());
    expect(await readdir(join(repo, 'drafts'))).toEqual(['ZZ']);
    expect(bucket.keys()).toEqual([]);
    const employers = parse(await readFile(join(out, 'employers.draft.yaml'), 'utf8')) as {
      employers: {
        key: string;
        spellings: string[];
        total_cents: number;
        years: number[];
        fec_committees: { committee_id: string }[];
      }[];
    };
    expect(employers.employers.map((e) => [e.key, e.total_cents])).toEqual([
      ['FIXTURE EMPLOYER 12', 900_000],
      ['FIXTURE EMPLOYER 11', 15_001],
    ]);
    expect(employers.employers[1]?.spellings).toEqual([
      'FIXTURE EMPLOYER 11 INC',
      'Fixture Employer 11',
    ]);
    expect(employers.employers[1]?.years).toEqual([2024, 2025]);
    expect(employers.employers[1]?.fec_committees.map((c) => c.committee_id)).toEqual([
      'C00000011',
    ]);
    const notOrganisation = parse(
      await readFile(join(out, 'not-organisation.draft.yaml'), 'utf8'),
    ) as {
      not_organisation: { spelling: string; reason: string }[];
    };
    expect(notOrganisation.not_organisation).toEqual([
      { spelling: 'Fixture Employer 11', reason: 'no_organisation_word' },
      { spelling: 'Fixture Employer 12', reason: 'no_organisation_word' },
    ]);
    const summary = JSON.parse(await readFile(join(out, 'summary.json'), 'utf8')) as Record<
      string,
      unknown
    >;
    expect(summary).toMatchObject({
      state: 'ZZ',
      employer_keys: 2,
      employer_spellings: 3,
      official_records: 2,
    });
  });

  it('an official name whose tokens agree with no current officeholder is counted, not listed', async () => {
    const { ctx, deps } = setup(INPUT);
    const out = join(repo, 'drafts', 'ZZ');
    const result = await draftStateLobbying(ctx, 'ZZ', out, deps);
    if (!('written' in result)) throw new Error('the draft was not written');
    const text = await readFile(join(out, 'officials.draft.yaml'), 'utf8');
    const officials = parse(text) as { officials: Record<string, unknown>[] };
    expect(officials.officials).toHaveLength(1);
    expect(officials.officials[0]).toMatchObject({
      record_id: '901',
      proposed_person_key: 'openstates:zz-member-1',
      filed_role: 'State Representative',
      entry_if_approved: {
        person_key: 'openstates:zz-member-1',
        filed_names: ['Fixture Member One'],
      },
    });
    expect(text).not.toContain('Fixture Member Eight');
    for (const name of DRAFT_FILES) {
      expect(await readFile(join(out, name), 'utf8')).not.toContain('Fixture Member Eight');
    }
    expect(result.summary.officials_listed).toBe(1);
    expect(result.summary.officials_counted).toBe(1);
  });

  it('a folder inside the repository that git does not ignore gets nothing', async () => {
    const { ctx, deps, calls } = setup(INPUT);
    const out = join(repo, 'visible', 'ZZ');
    expect(await draftStateLobbying(ctx, 'ZZ', out, deps)).toEqual({ refused: 'out_not_ignored' });
    expect(existsSync(join(repo, 'visible'))).toBe(false);
    expect(calls).toEqual([]);
    expect(draftFolderAllowed(repo, repo)).toBe(false);
    expect(draftFolderAllowed(join(tmpdir(), 'zz-outside-the-repository'), repo)).toBe(true);
  });

  it('a state with no adapter is refused and needs no reviewed table', async () => {
    const { ctx, deps } = setup(INPUT);
    expect(await draftStateLobbying(ctx, 'YY', join(repo, 'drafts', 'YY'), deps)).toEqual({
      refused: 'no_adapter',
    });
    expect(existsSync(join(repo, 'drafts'))).toBe(false);
  });

  it('a spelling is proposed as not an organisation by a listed given name or no organisation word', () => {
    const given = new Set(['fixturegiven']);
    expect(notOrganisationReason('Fixturegiven Member', given)).toBe('given_and_family_name');
    expect(notOrganisationReason('FIXTUREGIVEN Q MEMBER', given)).toBe('given_and_family_name');
    expect(notOrganisationReason('Fixturegiven Member Holdings Group LLC', given)).toBeNull();
    expect(notOrganisationReason('Fixture Employer Assn of ZZ', given)).toBeNull();
    expect(notOrganisationReason('Fixture Employer', given)).toBe('no_organisation_word');
  });
});
