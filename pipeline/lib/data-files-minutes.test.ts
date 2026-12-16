import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  loadMinutesAudits,
  loadSocrataVoteSets,
  minutesAuditFileName,
  minutesAuditStateOf,
} from './data-files-minutes.ts';
import { loadRecordsAudits } from './data-files-records.ts';
import { dataDir } from './paths.ts';
import { DataFileError } from './yaml.ts';

const roots: string[] = [];

function dataRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'zz-minutes-files-'));
  roots.push(root);
  mkdirSync(join(root, 'records', 'audits'), { recursive: true });
  return root;
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const SET = `- slug: fixture-city-zz
  host: data.fixture-city.zz.us
  dataset_id: zzzz-0001
  jurisdiction: census:999004
  office_type_ids: [city-council]
  licence: Public Domain
  terms_url: https://data.fixture-city.zz.us/terms
  terms_read_on: 2026-12-15
  columns:
    item_id: null
    event_date: meeting_date
    title: item_title
    motion: motion
    member_name: member
    member_id: null
    vote_value: vote
    result: outcome
    matter_url: null
  from: 2023-01-01
`;

const DRAW = `draw: minutes
state: ZZ
runs:
  - run_id: 00000000-0000-4000-8000-000000000001
    drawn_on: 2026-12-01
    recall_by: agent
    rows:
      - member_vote: "legistar:minutes-fixture-city-zz-city-council:123|openstates:ocd-person/00000000-0000-4000-8000-000000000001"
        read_name: Fixture Member 1
        read_option: yes
        verdict: correct
    result: passed
`;

describe('the Socrata vote sets file', () => {
  it('loads its entries and is null when absent', () => {
    const root = dataRoot();
    expect(loadSocrataVoteSets(root)).toBeNull();
    writeFileSync(join(root, 'records', 'socrata-vote-sets.yaml'), SET);
    expect(loadSocrataVoteSets(root)?.map((entry) => entry.slug)).toEqual(['fixture-city-zz']);
  });

  it('refuses a slug or a dataset listed twice', () => {
    const root = dataRoot();
    writeFileSync(join(root, 'records', 'socrata-vote-sets.yaml'), `${SET}${SET}`);
    expect(() => loadSocrataVoteSets(root)).toThrow(DataFileError);
  });

  it("the repository's file, when present, is valid", () => {
    expect(() => loadSocrataVoteSets(dataDir())).not.toThrow();
  });
});

describe('the minutes audit files', () => {
  it('are named minutes-<ST>.yaml', () => {
    expect(minutesAuditFileName('ZZ')).toBe('minutes-ZZ.yaml');
    expect(minutesAuditStateOf('minutes-ZZ.yaml')).toBe('ZZ');
    expect(minutesAuditStateOf('legistar_seattle.yaml')).toBeNull();
    expect(() => minutesAuditFileName('zz')).toThrow(RangeError);
  });

  it('load by state, and the body audits loader leaves them to it', () => {
    const root = dataRoot();
    writeFileSync(join(root, 'records', 'audits', 'minutes-ZZ.yaml'), DRAW);
    expect(loadMinutesAudits(root).get('ZZ')?.runs[0]?.result).toBe('passed');
    expect(loadRecordsAudits(root).size).toBe(0);
  });

  it('refuse a passed run with a wrong row and a file not named after its state', () => {
    const root = dataRoot();
    writeFileSync(
      join(root, 'records', 'audits', 'minutes-ZZ.yaml'),
      DRAW.replace('verdict: correct', 'verdict: wrong'),
    );
    expect(() => loadMinutesAudits(root)).toThrow(DataFileError);
    const other = dataRoot();
    writeFileSync(join(other, 'records', 'audits', 'minutes-YY.yaml'), DRAW);
    expect(() => loadMinutesAudits(other)).toThrow(DataFileError);
  });
});
