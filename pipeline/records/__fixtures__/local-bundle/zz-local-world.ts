// The world of the local bundle test: a fixture repository root with the directed fixture senate
// of ZZ (its motion rules and cases copied from the Washington House's) and the fixture city's
// council (its client, aliases, salience list and action-table cases), the reviewed earlier-office
// link; the fixture people as a published full bundle; the senate's ingest output, texts and label
// findings; the fixture city's made-up Legistar replies; and the audits and fairness files. Every
// name is `Fixture`, the state `ZZ`, every host under `example.test`.
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DataBucket } from '../../../lib/bucket.ts';
import { RecordsAuditsFileSchema } from '../../../lib/data-files-records.ts';
import type {
  RecordsAuditsFile,
  RecordsFairnessFile,
} from '../../../lib/data-files-records.ts';
import { repoRoot } from '../../../lib/paths.ts';
import { parseYamlWith } from '../../../lib/yaml.ts';
import type { RecordsBuildInputs } from '../../build-inputs.ts';
import { cacheTexts, publishFullBundle, putFindings, writeIngest } from '../../build-testing.ts';
import { FAIRNESS_ISSUE_IDS } from '../../claims.ts';
import { issueFamilyRows } from '../../rubric.ts';
import {
  RENT_LABEL,
  passA,
  passB,
  sha256,
  washingtonIngest,
} from '../build/zz-world.ts';
import type { IngestRows } from '../build/zz-world.ts';
import { eventRow } from '../local/zz-local.ts';
import { person } from '../local/zz-local-stage.ts';
import { writeCityActionFixtures, LOCAL_EXPECTED } from './zz-local-bundle.ts';

const HERE = import.meta.dirname;
const AUDIT_FIXTURES = join(HERE, '..', 'audit');

export const SENATE = 'zz-senate';
export const CITY = 'legistar:fixture-city';
/** Fixture Member 6's earlier Open States key, which no people file holds. */
export const EARLIER_KEY = person(96);
/** The fixture senate's current members, Fixture Members 11 to 14. */
export const SENATORS = [11, 12, 13, 14].map(person);
export const OWNER_RUN = '00000000-0000-4000-8000-000000000002';

/**
 * A fixture repository root: `bodies.yaml`, `legistar-clients.yaml`, `aliases/ZZ.yaml`, the
 * repository's `local-salience.yaml`, `prior-office.yaml`, the senate's motion rules and cases
 * (the Washington House's, under the senate's key), and the fixture city's action-table cases.
 */
export async function writeWorldRoot(): Promise<string> {
  const root = mkdtempSync(join(tmpdir(), 'zz-local-bundle-'));
  process.once('exit', () => {
    rmSync(root, { recursive: true, force: true });
  });
  const records = join(root, 'data', 'records');
  mkdirSync(join(records, 'aliases'), { recursive: true });
  mkdirSync(join(records, 'motion-rules', '__fixtures__'), { recursive: true });
  for (const [from, to] of [
    ['zz-bodies.yaml', 'bodies.yaml'],
    ['zz-legistar-clients.yaml', 'legistar-clients.yaml'],
    ['zz-aliases-ZZ.yaml', join('aliases', 'ZZ.yaml')],
    ['zz-prior-office.yaml', 'prior-office.yaml'],
  ] as const) {
    copyFileSync(join(HERE, from), join(records, to));
  }
  const repoRecords = join(repoRoot(), 'data', 'records');
  copyFileSync(join(repoRecords, 'local-salience.yaml'), join(records, 'local-salience.yaml'));
  writeFileSync(
    join(records, 'motion-rules', `${SENATE}.yaml`),
    readFileSync(join(repoRecords, 'motion-rules', 'wa-house.yaml'), 'utf8').replace(
      'body: wa-house',
      `body: ${SENATE}`,
    ),
  );
  cpSync(
    join(repoRecords, 'motion-rules', '__fixtures__', 'wa-house'),
    join(records, 'motion-rules', '__fixtures__', SENATE),
    { recursive: true },
  );
  await writeCityActionFixtures(root, LOCAL_EXPECTED);
  return root;
}

/**
 * The fixture people as a full bundle: Fixture Members 1 to 5 on the fixture city's council,
 * Fixture Member 6 in a ZZ house seat, Fixture Members 11 to 14 in ZZ senate seats.
 */
export async function publishWorldPeople(bucket: DataBucket): Promise<void> {
  const people: Record<string, unknown>[] = [];
  const offices: Record<string, unknown>[] = [];
  const officeholders: Record<string, unknown>[] = [];
  const add = (n: number, office: string, type: string, jurisdiction: string) => {
    people.push({
      source_key: person(n),
      name: `Fixture Member ${String(n)}`,
      last_name: 'Member',
      party: n % 2 === 0 ? 'republican' : 'democratic',
      website: null,
    });
    offices.push({ source_key: office, office_type_id: type, jurisdiction_key: jurisdiction });
    officeholders.push({
      source_key: `${office}|${person(n)}`,
      office_key: office,
      person_key: person(n),
      since: '2025-01-06',
      until: null,
    });
  };
  for (const n of [1, 2, 3, 4, 5]) {
    add(n, `fixture-city-council-${String(n)}`, 'city-council', 'census:999004');
  }
  add(6, 'zz-house-1', 'state-house', 'state:ZZ');
  for (const n of [11, 12, 13, 14]) add(n, `zz-senate-${String(n)}`, 'state-senate', 'state:ZZ');
  await publishFullBundle(bucket, { people, offices, officeholders });
}

// --- the fixture senate's ingest output ---

const BILL = (n: number) => `openstates:ocd-bill/00000000-0000-4000-8000-0000000004${String(n).padStart(2, '0')}`;
const VOTE = (n: number) => `openstates:ocd-vote/00000000-0000-4000-8000-0000000003${String(n).padStart(2, '0')}`;
const VOTE_DATES = ['2023-03-10', '2023-09-12', '2024-02-14', '2024-05-15', '2024-09-17'];

/** The text of the senate's bill n: each names rent limits for tenants. */
export function senateText(n: number): string {
  return `Fixture senate bill ${String(n)}. An act establishing limits on rent increases for tenants in the fixture state.`;
}

export const SENATE_TEXTS = [1, 2, 3, 4, 5].map(senateText);

export function senateVersionKey(n: number): string {
  return `${BILL(n)}@t${sha256(senateText(n)).slice(0, 12)}`;
}

/** The senate's roll-call keys, one Final Passage a bill, dated 2023 to 2024. */
export const SENATE_ROLL_CALLS = [1, 2, 3, 4, 5].map(VOTE);

/**
 * The ingest output of ZZ: five bills, each with one Final Passage, 3 to 2; Fixture Members 11 to
 * 13 vote yes, 14 and Fixture Member 6's earlier key no. Rows take the Washington fixture's shapes.
 */
export function senateIngest(): IngestRows {
  const wa = washingtonIngest();
  const [rcTemplate] = wa.rollCalls;
  const [measureTemplate] = wa.measures;
  const [versionTemplate] = wa.versions;
  if (rcTemplate === undefined || measureTemplate === undefined || versionTemplate === undefined) {
    throw new Error('the Washington fixture changed');
  }
  const ns = [1, 2, 3, 4, 5];
  const rollCalls = ns.map((n) => ({
    ...rcTemplate,
    source_key: VOTE(n),
    body_key: SENATE,
    session: '2023-2024',
    roll_number: String(n),
    vote_date: VOTE_DATES[n - 1] ?? '2023-03-10',
    measure_key: BILL(n),
    yes_count: 3,
    no_count: 2,
    passed: true,
    contest: 'contested' as const,
    source_url: `https://votes.example.test/zz-senate/${String(n)}`,
  }));
  const voters: [string, 'yes' | 'no'][] = [
    [person(11), 'yes'],
    [person(12), 'yes'],
    [person(13), 'yes'],
    [person(14), 'no'],
    [EARLIER_KEY, 'no'],
  ];
  const memberVotes = rollCalls.flatMap((row) =>
    voters.map(([personKey, option]) => ({
      source_key: `${row.source_key}|${personKey}`,
      roll_call_key: row.source_key,
      person_key: personKey,
      option,
    })),
  );
  const members = [
    ...SENATORS.map((personKey) => ({
      body_key: SENATE,
      person_key: personKey,
      first_day: '2023-01-09',
      last_day: null,
      basis: 'chamber_membership' as const,
    })),
    {
      body_key: SENATE,
      person_key: EARLIER_KEY,
      first_day: '2023-01-09',
      last_day: '2024-12-31',
      basis: 'chamber_membership' as const,
    },
  ];
  const measures = ns.map((n) => ({
    ...measureTemplate,
    source_key: BILL(n),
    scope: 'ZZ',
    body_key: SENATE,
    session: '2023-2024',
    identifier: `SB ${String(100 + n)}`,
    title: `Concerning limits on rent increases, part ${String(n)}`,
    source_url: `https://leg.example.test/zz/sb${String(100 + n)}`,
  }));
  const versions = ns.map((n) => {
    const text = senateText(n);
    const code = `t${sha256(text).slice(0, 12)}`;
    const chars = Array.from(text).length;
    return {
      ...versionTemplate,
      source_key: `${BILL(n)}@${code}`,
      measure_key: BILL(n),
      version_code: code,
      version_date: '2023-01-20',
      dated_versions: [{ date: '2023-01-20', note: null }],
      source_url: `https://texts.example.test/zz/sb${String(100 + n)}`,
      full_text_sha256: sha256(text),
      full_text_chars: chars,
      text_sha256: sha256(text),
      text_chars: chars,
    };
  });
  return { rollCalls, memberVotes, members, measures, versions, sponsors: [] };
}

/** The senate's ingest output, its cached texts and both label passes of each bill (a rent label). */
export async function writeSenateHome(
  bucket: DataBucket,
  rubric: RecordsBuildInputs['rubric'],
): Promise<void> {
  await writeIngest(bucket, 'ZZ', senateIngest());
  await cacheTexts(bucket, SENATE_TEXTS);
  for (const n of [1, 2, 3, 4, 5]) {
    const p = { text: senateText(n), versionKey: senateVersionKey(n), body: SENATE, rubric };
    await putFindings(bucket, passA({ ...p, label: RENT_LABEL }));
    await putFindings(bucket, passB({ ...p, label: RENT_LABEL }));
  }
}

// --- audits and fairness ---

/** The fixture owner audit of the M15 build cases, under the senate's key. */
export function senateAudits(): RecordsAuditsFile {
  const text = readFileSync(join(AUDIT_FIXTURES, 'zz-passed.yaml'), 'utf8').replaceAll(
    'us-house',
    SENATE,
  );
  return parseYamlWith(text, 'zz-passed.yaml', RecordsAuditsFileSchema);
}

export function cityAudits(): RecordsAuditsFile {
  const name = 'zz-audits-legistar_fixture-city.yaml';
  return parseYamlWith(readFileSync(join(HERE, name), 'utf8'), name, RecordsAuditsFileSchema);
}

/** Every family of the two fairness issues signed. */
export function signedFairness(rubric: RecordsBuildInputs['rubric']): RecordsFairnessFile {
  const issues = new Set<string>(FAIRNESS_ISSUE_IDS);
  return issueFamilyRows(rubric)
    .filter((family) => issues.has(family.issue_id))
    .map((family) => ({ family: family.source_key, signed_on: '2025-12-01' }));
}

// --- the fixture city's Legistar replies ---

export const ORDINANCE_TEXT =
  'An ordinance of the fixture city limiting annual rent increases for residential tenants to five percent.';
export const ABATEMENT_TEXT =
  'A resolution approving a tax abatement agreement with Fixture Corp for ten years.';
export const ORDINANCE_QUOTE = 'limiting annual rent increases for residential tenants';
export const ABATEMENT_QUOTE = 'approving a tax abatement agreement with Fixture Corp';

function itemRow(
  event: number,
  id: number,
  action: string,
  matter: number,
  title: string,
): Record<string, unknown> {
  return {
    EventItemId: id,
    EventItemEventId: event,
    EventItemAgendaNumber: String(id % 100),
    EventItemVersion: '1',
    EventItemActionName: action,
    EventItemPassedFlag: 1,
    EventItemPassedFlagName: 'Pass',
    EventItemTitle: title,
    EventItemLastModifiedUtc: '2025-12-03T17:41:09.12',
    EventItemMatterId: matter,
    EventItemMatterFile: `Fixture ${String(matter)}`,
    EventItemMatterName: title,
  };
}

function voteRows(item: number, values: readonly string[]): Record<string, unknown>[] {
  return values.map((value, i) => ({
    VoteId: item * 100 + i + 1,
    VotePersonId: 901 + i,
    VotePersonName: `Fixture Member ${String(i + 1)}`,
    VoteValueName: value,
    VoteEventItemId: item,
  }));
}

const ORDINANCE = 'An ordinance limiting rent increases for fixture tenants';
const ABATEMENT = 'Approve a tax abatement agreement with Fixture Corp';
const APPOINTMENT = 'Appointment to the Fixture Library Board';
const ALL_YES = ['In Favor', 'In Favor', 'In Favor', 'In Favor', 'In Favor'];

/**
 * Two 2025 meetings of the fixture city's council (body 1): meeting 910 of 2025-11-18 with an
 * `Amended` vote on the ordinance (matter 600) and its 4-1 `Passed` vote; meeting 920 of
 * 2025-12-02 with the 5-0 `Passed` abatement (matter 601) and the 5-0 `Passed` appointment
 * (matter 602). The ordinance and the abatement have texts.
 */
export function worldCityReplies(): Map<string, unknown> {
  return new Map<string, unknown>([
    [
      '/v1/fixture-city/Events',
      [eventRow(910, 1, '2025-11-18'), eventRow(920, 1, '2025-12-02')],
    ],
    [
      '/v1/fixture-city/Events/910/EventItems',
      [itemRow(910, 9100, 'Amended', 600, ORDINANCE), itemRow(910, 9101, 'Passed', 600, ORDINANCE)],
    ],
    [
      '/v1/fixture-city/Events/920/EventItems',
      [itemRow(920, 9201, 'Passed', 601, ABATEMENT), itemRow(920, 9202, 'Passed', 602, APPOINTMENT)],
    ],
    [
      '/v1/fixture-city/EventItems/9100/Votes',
      voteRows(9100, ['In Favor', 'In Favor', 'In Favor', 'Opposed', 'Opposed']),
    ],
    [
      '/v1/fixture-city/EventItems/9101/Votes',
      voteRows(9101, ['In Favor', 'In Favor', 'In Favor', 'In Favor', 'Opposed']),
    ],
    ['/v1/fixture-city/EventItems/9201/Votes', voteRows(9201, ALL_YES)],
    ['/v1/fixture-city/EventItems/9202/Votes', voteRows(9202, ALL_YES)],
    ['/v1/fixture-city/Bodies/1/OfficeRecords', []],
    ['/v1/fixture-city/Matters/600/Versions', [{ Key: '6001', Value: '1' }]],
    [
      '/v1/fixture-city/Matters/600/Texts/6001',
      { MatterTextId: 6001, MatterTextVersion: '1', MatterTextPlain: ORDINANCE_TEXT },
    ],
    ['/v1/fixture-city/Matters/601/Versions', [{ Key: '6011', Value: '1' }]],
    [
      '/v1/fixture-city/Matters/601/Texts/6011',
      { MatterTextId: 6011, MatterTextVersion: '1', MatterTextPlain: ABATEMENT_TEXT },
    ],
    ['/v1/fixture-city/Matters/602/Versions', []],
  ]);
}
