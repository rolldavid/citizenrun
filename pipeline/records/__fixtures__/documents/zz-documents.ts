// Made-up readers' output for the documents stage's tests: every person, filing, document and text
// here is a fixture (`Fixture...` names, seats in ZZ), and no reader makes a request. The person keys
// Z900001 to Z900003 and the openstates key ...0004 are those of the fixture full bundle, so a
// bundle built from these rows resolves them.
import { createHash } from 'node:crypto';
import type { HouseFdFiling, HouseFdRead } from '../../../sources/house-fd.ts';
import { houseFdDocumentUrl } from '../../../sources/house-fd.ts';
import type { EthicsDocument, EthicsRead, ListingCheck } from '../../../sources/house-ethics.ts';
import { emptyCounts } from '../../../sources/house-ethics.ts';
import type { WaStatementLink } from '../../../sources/states/wa-pdc-ethics.ts';
import { emptyWaCounts } from '../../../sources/states/wa-pdc-ethics.ts';
import type { CongressMember } from '../../../sources/congress-terms.ts';
import type { RunContext } from '../../../lib/runner.ts';
import { buildPeopleFacts } from '../../own-words-people.ts';
import type { PeopleFacts } from '../../own-words-people.ts';
import { nicknameIndex } from '../../documents-match.ts';
import type { CandidateFiling } from '../../documents-match.ts';
import type { DocumentsDeps } from '../../documents.ts';

export const ROBERT = 'bioguide:Z900001';
export const ANN = 'bioguide:Z900002';
export const LEE = 'bioguide:Z900003';
export const PAT_A = 'bioguide:Z900005';
export const PAT_B = 'bioguide:Z900006';
export const CASEY = 'openstates:ocd-person/00000000-0000-4000-8000-000000000004';
export const DREW = 'openstates:ocd-person/00000000-0000-4000-8000-000000000009';
export const EDITION = '2026-12-01';

export function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

const PEOPLE: readonly { key: string; name: string; last: string }[] = [
  { key: ROBERT, name: 'Robert Q. Fixtureson', last: 'Fixtureson' },
  { key: ANN, name: 'Ann Fixturewell', last: 'Fixturewell' },
  { key: LEE, name: 'Lee Fixturestone', last: 'Fixturestone' },
  { key: PAT_A, name: 'Pat Fixturedale', last: 'Fixturedale' },
  { key: PAT_B, name: 'Pat Fixturedale', last: 'Fixturedale' },
  { key: CASEY, name: 'Casey Fixturebrook', last: 'Fixturebrook' },
  { key: DREW, name: 'Drew Fixturemont', last: 'Fixturemont' },
];

export function fixturePeople(): PeopleFacts {
  return buildPeopleFacts({
    fullVersion: '20261201T020000Z-full',
    people: PEOPLE.map((p) => ({
      source_key: p.key,
      name: p.name,
      last_name: p.last,
      party: null,
      website: null,
    })),
    officeholders: [{ person_key: DREW, office_key: 'fixture-wa-house-1', until: null }],
    offices: [
      {
        source_key: 'fixture-wa-house-1',
        office_type_id: 'state-house',
        jurisdiction_key: 'state:WA',
      },
    ],
  });
}

function rep(state: string, district: number, start: string, end: string) {
  return { type: 'rep' as const, start, end, state, district, senateClass: null };
}

/** Robert held ZZ01 from 2021, Ann ZZ02, and the two Pats ZZ03 and ZZ04; Lee is a senator. */
export function fixtureCongress(): Map<string, CongressMember> {
  const members: CongressMember[] = [
    { bioguide: 'Z900001', terms: [rep('ZZ', 1, '2021-01-03', '2027-01-03')] },
    { bioguide: 'Z900002', terms: [rep('ZZ', 2, '2023-01-03', '2027-01-03')] },
    {
      bioguide: 'Z900003',
      terms: [
        {
          type: 'sen',
          start: '2021-01-03',
          end: '2027-01-03',
          state: 'ZZ',
          district: null,
          senateClass: 1,
        },
      ],
    },
    { bioguide: 'Z900005', terms: [rep('ZZ', 3, '2023-01-03', '2027-01-03')] },
    { bioguide: 'Z900006', terms: [rep('ZZ', 4, '2023-01-03', '2027-01-03')] },
  ];
  return new Map(members.map((m) => [m.bioguide, m]));
}

export function fdFiling(over: Partial<HouseFdFiling> = {}): HouseFdFiling {
  const docId = over.docId ?? '20000001';
  const year = over.year ?? 2026;
  const filingType = over.filingType ?? 'P';
  return {
    docId,
    year,
    filingType,
    filedOn: '2026-03-02',
    stateDistrict: 'ZZ01',
    lastName: 'Fixtureson',
    firstName: 'Bob',
    suffix: null,
    documentUrl: houseFdDocumentUrl(year, docId, filingType),
    ...over,
  };
}

/** One linked filing (by a nickname), one by an officer with no seat, one whose name disagrees. */
export function fixtureFilings(): HouseFdFiling[] {
  return [
    fdFiling(),
    fdFiling({ docId: '20000002', stateDistrict: null, lastName: 'Officer', firstName: 'Fixture' }),
    fdFiling({ docId: '20000003', lastName: 'Otherson', firstName: 'Robert' }),
  ];
}

export const HOUSE_LISTING = 'https://ethics.house.gov/press-releases/';
export const SENATE_LISTING = 'https://www.ethics.senate.gov/category/letters-to-members/';

export const TEXT_ONE =
  'Fixture Committee statement.\nThe Committee on Ethics today closed its fixture review of Representative Robert Fixtureson with no further action. Nothing else is stated.\n';
export const QUOTE_ONE =
  'The Committee on Ethics today closed its fixture review of Representative Robert Fixtureson with no further action.';
export const TEXT_TWO =
  'Fixture joint statement. Representative Ann Fixturewell and Representative Robert Fixtureson are named in this fixture report. The report concerns Ms. Fixturewell alone in its second part.\n';
export const TEXT_LETTER =
  'Fixture public letter.\nThe Select Committee writes to Senator Lee Fixturestone about a fixture matter, now closed.\n';
export const TEXT_ORDER =
  'Fixture final order. The Commission finds that Casey Fixturebrook resolved the fixture matter by agreement.\n';
export const TEXT_NO_FAMILY =
  'Fixture statement with no name in it at all, about a fixture rule.\n';

export const TEXTS: ReadonlyMap<string, string> = new Map(
  [TEXT_ONE, TEXT_TWO, TEXT_LETTER, TEXT_ORDER, TEXT_NO_FAMILY].map((t) => [sha256(t), t]),
);

function check(url: string, text: string, at: string): ListingCheck {
  return {
    url,
    etag: null,
    lastModified: null,
    textSha256: sha256(text),
    rawKey: null,
    checkedAt: at,
  };
}

function document(over: Partial<EthicsDocument> & { text: string }): EthicsDocument {
  const { text, ...rest } = over;
  return {
    publisher: 'house-ethics',
    documentId: sha256(`doc:${text}`).slice(0, 40),
    kind: 'committee_statement',
    title: 'Statement of the Chairman and Ranking Member regarding a fixture matter',
    publishedOn: '2026-11-20',
    documentUrl: 'https://ethics.house.gov/press-releases/fixture-statement-1/',
    sourceUrl: HOUSE_LISTING,
    textSha256: sha256(text),
    disposition: null,
    namedPersons: [],
    ...rest,
  };
}

/** The House reader's output: a statement naming Robert, a report naming Ann and Robert, a statement naming nobody the quote can find. */
export function houseRead(listingText = 'fixture listing v1'): EthicsRead {
  const documents = [
    document({ text: TEXT_ONE, namedPersons: ['Robert Fixtureson'] }),
    document({
      text: TEXT_TWO,
      kind: 'committee_report',
      title: 'In the Matter of Allegations Relating to Fixture Members',
      documentUrl: 'https://ethics.house.gov/committee-report/fixture-report-2/',
      namedPersons: ['Ann Fixturewell', 'Robert Fixtureson'],
    }),
    document({
      text: TEXT_NO_FAMILY,
      documentUrl: 'https://ethics.house.gov/press-releases/fixture-statement-3/',
      namedPersons: ['Ann Fixturewell'],
    }),
  ];
  return {
    documents,
    listings: [check(HOUSE_LISTING, listingText, '2026-12-08T12:00:00.000Z')],
    seen: documents.map((d) => ({
      entryUrl: d.documentUrl,
      documentUrl: d.documentUrl,
      textSha256: d.textSha256 ?? '',
    })),
    changed: true,
    counts: emptyCounts(),
    faults: [],
  };
}

export function senateRead(): EthicsRead {
  const letter = document({
    text: TEXT_LETTER,
    publisher: 'senate-ethics',
    kind: 'public_letter',
    title: 'Public Letter of Admonition to a Fixture Senator',
    documentUrl: 'https://www.ethics.senate.gov/wp-content/uploads/fixture-letter-1.pdf',
    sourceUrl: SENATE_LISTING,
    namedPersons: ['Lee Fixturestone'],
  });
  return {
    documents: [letter],
    listings: [check(SENATE_LISTING, 'fixture letters v1', '2026-12-08T12:00:00.000Z')],
    seen: [],
    changed: true,
    counts: emptyCounts(),
    faults: [],
  };
}

export const WA_CASES_URL = 'https://data.wa.gov/resource/a4ma-dq6s.json?$select=case&$order=:id';
export const WA_F1_URL = 'https://data.wa.gov/resource/ehbc-shxw.json?$select=id&$order=:id';

/** A final order naming the reviewed alias's person and one naming Drew, an officeholder with no alias. */
export function waEnforcement(): Awaited<ReturnType<DocumentsDeps['readWaEnforcement']>> {
  const order = (respondent: string, n: number): EthicsDocument =>
    document({
      text: TEXT_ORDER,
      publisher: 'wa-pdc-enforcement',
      documentId: String(n).padStart(40, '0'),
      kind: 'state_final_order',
      title: 'Statement of understanding',
      documentUrl: `https://wapdc-document-images-prod.s3.us-west-2.amazonaws.com/enforcement/fixture/${String(n)}.pdf`,
      sourceUrl: `https://www.pdc.wa.gov/rules-enforcement/enforcement/enforcement-cases/${String(n)}`,
      disposition: 'Resolved through Statement of Understanding (SOU)',
      namedPersons: [respondent],
    });
  return {
    documents: [order('Casey Fixturebrook', 1), order('Drew Fixturemont', 2)],
    listings: [check(WA_CASES_URL, 'fixture cases v1', '2026-12-08T12:00:00.000Z')],
    seen: [],
    changed: true,
    counts: emptyWaCounts(),
    faults: [],
  };
}

export function waStatements(): Awaited<ReturnType<DocumentsDeps['readWaStatements']>> {
  const statement: WaStatementLink = {
    publisher: 'wa-pdc-f1',
    kind: 'statement_of_economic_interest',
    documentId: '900001',
    filerName: 'Casey Fixturebrook',
    year: 2025,
    filedOn: '2026-04-15',
    documentUrl: 'https://my.pdc.wa.gov/financial-affairs/public/-#/public/statement/900001',
    sourceUrl: 'https://data.wa.gov/d/ehbc-shxw',
  };
  return {
    statements: [statement],
    listings: [check(WA_F1_URL, 'fixture statements v1', '2026-12-08T12:00:00.000Z')],
    changed: true,
    counts: {},
    faults: [],
  };
}

export const CANDIDATES: readonly CandidateFiling[] = [
  {
    personKey: 'filing:fixture-zz-07-1',
    state: 'ZZ',
    district: 7,
    electionYear: 2026,
    firstName: 'Morgan',
    lastName: 'Fixturefield',
  },
];

export type FixtureCalls = { fullReads: number; houseFdYears: number[][]; checks: number };

/**
 * The deps over these fixtures. `filings` replaces the Clerk's filings; `changed` is what the
 * change tests answer. `calls` counts the full reads, so a skipped scope can be told from a run.
 */
export function fixtureDocumentsDeps(
  opts: {
    filings?: HouseFdFiling[];
    houseListing?: string;
    over?: Partial<DocumentsDeps>;
  } = {},
): { deps: DocumentsDeps; calls: FixtureCalls } {
  const calls: FixtureCalls = { fullReads: 0, houseFdYears: [], checks: 0 };
  const filings = opts.filings ?? fixtureFilings();
  const fd = (years: readonly number[]): HouseFdRead => ({
    filings: filings.filter((f) => years.includes(f.year)),
    editions: Object.fromEntries(years.map((year) => [year, EDITION])),
    changed: false,
    faults: [],
  });
  const house = houseRead(opts.houseListing);
  const deps: DocumentsDeps = {
    readHouseFd: (_ctx, years) => {
      calls.houseFdYears.push([...years]);
      return Promise.resolve(fd(years));
    },
    readHouseEthics: () => {
      calls.fullReads += 1;
      return Promise.resolve(house);
    },
    checkHouseEthics: (_ctx, prior) => {
      calls.checks += 1;
      const sha = house.listings[0]?.textSha256;
      return Promise.resolve({
        changed: prior[0]?.textSha256 !== sha,
        listings: house.listings,
        faults: [],
      });
    },
    readSenateEthics: () => {
      calls.fullReads += 1;
      return Promise.resolve(senateRead());
    },
    checkSenateEthics: (_ctx, prior) => {
      calls.checks += 1;
      const read = senateRead();
      return Promise.resolve({
        changed: prior[0]?.textSha256 !== read.listings[0]?.textSha256,
        listings: read.listings,
        faults: [],
      });
    },
    readWaEnforcement: (_ctx, readOpts) => {
      const read = waEnforcement();
      if (readOpts.readText === undefined) calls.fullReads += 1;
      const prior = readOpts.prior?.[0]?.textSha256;
      return Promise.resolve({ ...read, changed: prior !== read.listings[0]?.textSha256 });
    },
    readWaStatements: (_ctx, readOpts) => {
      const read = waStatements();
      const prior = readOpts.prior?.[0]?.textSha256;
      return Promise.resolve({ ...read, changed: prior !== read.listings[0]?.textSha256 });
    },
    // The judges' disclosure index answers nothing here: no edition, no fault.
    readCourtListenerFd: () =>
      Promise.resolve({
        edition: null,
        disclosures: [],
        listings: [],
        changed: false,
        counts: {},
        faults: [],
      }),
    people: () => Promise.resolve(fixturePeople()),
    congress: () => Promise.resolve(fixtureCongress()),
    candidates: () => Promise.resolve(CANDIDATES),
    nicknames: () => Promise.resolve(nicknameIndex([{ canonical: 'robert', alias: 'bob' }])),
    aliases: (state) =>
      state === 'WA' ? [{ source_name: 'Casey  Fixturebrook ', person: CASEY }] : [],
    officeTypeIds: () => Promise.resolve(['state-house']),
    text: (_ctx: RunContext, sha: string) => Promise.resolve(TEXTS.get(sha) ?? null),
    ...opts.over,
  };
  return { deps, calls };
}
