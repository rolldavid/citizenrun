import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildTarGz, s09Context, scriptFetcher } from '../__fixtures__/s09/zz-s09.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import {
  COMMITTEE_PATH,
  loadStateCommittees,
  parseCommittee,
  parseCommitteeFile,
  repositoryCommitUrl,
} from './openstates-committees.ts';
import { OPENSTATES_PEOPLE_COMMIT_URL, OPENSTATES_PEOPLE_TARBALL } from './openstates-executive.ts';

const SAMPLE = `
id: ocd-organization/6cce6743-c74b-4a1a-99a3-792fcf1689fb
jurisdiction: ocd-jurisdiction/country:us/state:tx/government
classification: committee
name: Appropriations
chamber: lower
links:
- url: http://insecure.example/ignore
- url: https://house.texas.gov/committees/committee/030
sources:
- url: https://capitol.texas.gov/Committees/CommitteesMbrs.aspx?Chamber=H
members:
- name: Fixture Chair
  role: member
  person_id: ocd-person/d0fbfb15-2f0c-4167-b8b4-d6135bbb6616
- name: Fixture Chair
  role: chair
  person_id: ocd-person/d0fbfb15-2f0c-4167-b8b4-d6135bbb6616
- name: Unlinked Person
  role: member
- name: Fixture Member
  role: vice chair
  person_id: ocd-person/93379bbe-5fb3-400f-853a-d0b3553e7772
`;

describe('parseCommittee', () => {
  it('extracts committee metadata, https links, and deduplicated linked members keeping leadership role', () => {
    const parsed = parseCommittee(SAMPLE, 'tx');
    expect(parsed).toEqual({
      id: 'ocd-organization/6cce6743-c74b-4a1a-99a3-792fcf1689fb',
      state: 'TX',
      chamber: 'lower',
      name: 'Appropriations',
      parentId: null,
      website: 'https://house.texas.gov/committees/committee/030',
      sourceUrl: 'https://capitol.texas.gov/Committees/CommitteesMbrs.aspx?Chamber=H',
      members: [
        { personId: 'ocd-person/93379bbe-5fb3-400f-853a-d0b3553e7772', role: 'vice chair' },
        { personId: 'ocd-person/d0fbfb15-2f0c-4167-b8b4-d6135bbb6616', role: 'chair' },
      ],
    });
  });

  it('rejects committees with invalid chamber or id', () => {
    expect(parseCommittee('id: bad\nname: X\nchamber: lower\n', 'tx')).toBeNull();
    expect(
      parseCommittee(
        'id: ocd-organization/6cce6743-c74b-4a1a-99a3-792fcf1689fb\nname: X\nchamber: executive\n',
        'tx',
      ),
    ).toBeNull();
  });
});

// ---- The records reader -----------------------------------------------------------------------

const FIXTURES = join(import.meta.dirname, '__fixtures__', 'openstates-committees');
const AK_FILE =
  'data/ak/committees/legislature-Joint-Armed-Services-Committee-585cfd5f-dcae-4fb6-a762-b203f1c826de.yml';
const HI_FILE = 'data/hi/committees/upper-Education-06f93a49-d30b-4a73-8333-6c3f923eefd6.yml';
const US_FILE =
  'data/us/committees/lower-Administration-Committee-Elections-637ed996-9b07-4b9a-b49e-ac0a89c3ae32.yml';

async function savedText(rel: string): Promise<string> {
  const { bytes } = await readSavedSample(join(FIXTURES, rel));
  return Buffer.from(bytes).toString('utf8');
}

const ORG = 'ocd-organization/00000000-0000-4000-8000-0000000000a1';
const PARENT = 'ocd-organization/00000000-0000-4000-8000-0000000000a0';
const PERSON = 'ocd-person/00000000-0000-4000-8000-000000000001';

function zzFile(lines: readonly string[]): string {
  return `${lines.join('\n')}\n`;
}

describe('parseCommitteeFile', () => {
  it('parses the saved joint committee with its https link, source and person ids', async () => {
    const parsed = parseCommitteeFile(await savedText(AK_FILE), 'ak', AK_FILE);
    expect(parsed).toMatchObject({
      orgId: 'ocd-organization/585cfd5f-dcae-4fb6-a762-b203f1c826de',
      state: 'AK',
      chamber: 'legislature',
      classification: 'committee',
      parentOrgId: null,
      name: 'Armed Services',
      url: 'https://www.akleg.gov/basis/Committee/Details/33?code=SASC',
      sourceUrl: 'https://www.akleg.gov/basis/Committee/Details/33?code=SASC',
      path: AK_FILE,
    });
    expect(parsed?.members).toHaveLength(9);
    expect(parsed?.members[0]).toEqual({
      name: 'Andrew Gray',
      role: 'co-chair',
      personId: 'ocd-person/822df52b-f962-478d-8bf5-3bbe3c9dd811',
    });
    expect(parsed?.members.every((m) => m.personId !== null)).toBe(true);
  });

  it('keeps a member the saved file lists without a person id by name only', async () => {
    const parsed = parseCommitteeFile(await savedText(HI_FILE), 'hi');
    expect(parsed).toMatchObject({ state: 'HI', chamber: 'upper', name: 'Education', path: null });
    expect(parsed?.members.map((m) => [m.name, m.role, m.personId !== null])).toEqual([
      ['Donna Kim', 'chair', true],
      ['Mike Gabbard', 'vice chair', true],
      ['Samantha DeCorte', 'member', true],
      ['Tricia Nakamatsu', 'member', false],
      ['Troy Hashimoto', 'member', true],
    ]);
  });

  it('parses the saved subcommittee with its parent', async () => {
    const parsed = parseCommitteeFile(await savedText(US_FILE), 'us');
    expect(parsed).toMatchObject({
      classification: 'subcommittee',
      parentOrgId: 'ocd-organization/c4a363ef-70eb-50b5-afed-c6b162a1b00b',
      chamber: 'lower',
      url: 'https://cha.house.gov/elections',
    });
    expect(parsed?.members.map((m) => m.role)).toEqual([
      'chair',
      'ranking member',
      'member',
      'member',
    ]);
  });

  it('a file with an unknown chamber returns null', () => {
    const text = zzFile([
      `id: ${ORG}`,
      'classification: committee',
      'name: Fixture Committee',
      'chamber: executive',
    ]);
    expect(parseCommitteeFile(text, 'zz')).toBeNull();
    expect(parseCommitteeFile(text.replace('executive', 'upper'), 'zz')).not.toBeNull();
  });

  it('drops an email, phone or any other unlisted key of a member and of the file', () => {
    const parsed = parseCommitteeFile(
      zzFile([
        `id: ${ORG}`,
        'classification: committee',
        'name: Fixture Committee',
        'chamber: lower',
        'extras:',
        '  Analyst: Fixture Staff Name',
        'members:',
        '- name: Fixture Member',
        '  role: member',
        `  person_id: ${PERSON}`,
        '  email: fixture@example.invalid',
        '  phone: 555-0100',
      ]),
      'zz',
    );
    expect(parsed?.members).toEqual([{ name: 'Fixture Member', role: 'member', personId: PERSON }]);
    const serialised = JSON.stringify(parsed);
    expect(serialised).not.toContain('example.invalid');
    expect(serialised).not.toContain('555-0100');
    expect(serialised).not.toContain('Fixture Staff Name');
  });

  it('refuses a subcommittee with no parent, a committee with one and a malformed person id', () => {
    const base = [`id: ${ORG}`, 'name: Fixture Committee', 'chamber: lower'];
    expect(parseCommitteeFile(zzFile([...base, 'classification: subcommittee']), 'zz')).toBeNull();
    expect(
      parseCommitteeFile(zzFile([...base, 'classification: committee', `parent: ${PARENT}`]), 'zz'),
    ).toBeNull();
    expect(
      parseCommitteeFile(
        zzFile([...base, 'classification: subcommittee', `parent: ${PARENT}`]),
        'zz',
      ),
    ).toMatchObject({ classification: 'subcommittee', parentOrgId: PARENT });
    expect(
      parseCommitteeFile(
        zzFile([
          ...base,
          'classification: committee',
          'members:',
          '- name: Fixture Member',
          '  person_id: Fixture Member',
        ]),
        'zz',
      ),
    ).toBeNull();
  });

  it('refuses a file that is not YAML and a name with a control character', () => {
    expect(parseCommitteeFile('id: [unclosed', 'zz')).toBeNull();
    expect(
      parseCommitteeFile(
        zzFile([
          `id: ${ORG}`,
          'classification: committee',
          'name: "Fixture\\u0007"',
          'chamber: lower',
        ]),
        'zz',
      ),
    ).toBeNull();
  });

  it('keeps a blank title as no title and leaves the link null when none is https', () => {
    const parsed = parseCommitteeFile(
      zzFile([
        `id: ${ORG}`,
        'classification: committee',
        'name: "  Fixture   Committee "',
        'chamber: lower',
        'links:',
        '- url: http://insecure.example/fixture',
        'members:',
        "- name: '  Fixture   Member '",
        "  role: ' '",
      ]),
      'zz',
    );
    expect(parsed).toMatchObject({ name: 'Fixture Committee', url: null, sourceUrl: null });
    expect(parsed?.members).toEqual([{ name: 'Fixture Member', role: null, personId: null }]);
  });
});

describe('COMMITTEE_PATH', () => {
  it('matches only a state folder committee file and captures the state', () => {
    const root = 'openstates-people-c065715';
    expect(COMMITTEE_PATH.exec(`${root}/data/hi/committees/upper-Fixture.yml`)?.[1]).toBe('hi');
    expect(COMMITTEE_PATH.test(`${root}/data/hi/legislature/Fixture.yml`)).toBe(false);
    expect(COMMITTEE_PATH.test(`${root}/data/hi/committees/sub/Fixture.yml`)).toBe(false);
    expect(COMMITTEE_PATH.test(`${root}/data/hi/committees/Fixture.json`)).toBe(false);
  });
});

describe('repositoryCommitUrl', () => {
  it('names the repository at the commit', () => {
    expect(repositoryCommitUrl('a'.repeat(40))).toBe(
      `https://github.com/openstates/people/blob/${'a'.repeat(40)}`,
    );
  });
});

describe('loadStateCommittees', () => {
  const COMMIT = 'c065715eda294ead4daf78fafc553f6ac7400dac';
  const ROOT = `openstates-people-${COMMIT.slice(0, 7)}`;

  async function run() {
    const bucket = createMemoryBucket();
    const bad = zzFile([`id: ${ORG}`, 'classification: committee', 'name: X', 'chamber: other']);
    const archive = buildTarGz(
      [
        { path: `${ROOT}/${AK_FILE}`, body: await savedText(AK_FILE), pathBy: 'pax' },
        { path: `${ROOT}/${HI_FILE}`, body: await savedText(HI_FILE), pathBy: 'pax' },
        { path: `${ROOT}/${US_FILE}`, body: await savedText(US_FILE), pathBy: 'pax' },
        { path: `${ROOT}/data/hi/committees/upper-Bad.yml`, body: bad },
        { path: `${ROOT}/data/hi/legislature/Fixture.yml`, body: await savedText(HI_FILE) },
        { path: `${ROOT}/data/nc/committees/lower-Fixture.yml`, body: bad },
      ],
      { comment: COMMIT },
    );
    const fetcher = scriptFetcher(bucket, (req) => {
      if (req.url === OPENSTATES_PEOPLE_COMMIT_URL) {
        return { body: JSON.stringify({ sha: COMMIT }), contentType: 'application/json' };
      }
      if (req.url === OPENSTATES_PEOPLE_TARBALL) {
        return { body: archive, contentType: 'application/x-gzip' };
      }
      return undefined;
    });
    return { fetcher, ctx: s09Context(bucket, fetcher) };
  }

  it('reads only the requested state folders, never the Congress folder, with their paths', async () => {
    const { fetcher, ctx } = await run();
    const loaded = await loadStateCommittees(ctx, ['HI', 'ak', 'US']);
    expect(loaded.commit).toBe(COMMIT);
    expect(loaded.committees.map((c) => [c.state, c.orgId, c.path])).toEqual([
      ['HI', 'ocd-organization/06f93a49-d30b-4a73-8333-6c3f923eefd6', HI_FILE],
      ['AK', 'ocd-organization/585cfd5f-dcae-4fb6-a762-b203f1c826de', AK_FILE],
    ]);
    // The bad Hawaii file is refused; North Carolina's was not requested and is not read.
    expect(loaded.refused).toBe(1);
    expect(fetcher.requests.map((r) => r.req.url)).toEqual([
      OPENSTATES_PEOPLE_COMMIT_URL,
      OPENSTATES_PEOPLE_TARBALL,
    ]);
  });

  it('reads nothing for a list with no state folder', async () => {
    const { ctx } = await run();
    const loaded = await loadStateCommittees(ctx, ['US']);
    expect(loaded).toMatchObject({ committees: [], refused: 0 });
  });
});
