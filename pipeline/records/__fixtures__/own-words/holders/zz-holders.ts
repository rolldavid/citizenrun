// The own-words tests' excerpt of a `full` bundle with holders of every tier: a President, a U.S.
// Representative, a state attorney general, a state legislator, a county sheriff (and his
// predecessor), a county commissioner, a county clerk with no site, and one person seated in two
// states (a county commission in one, a school board in the other). Their home pages, and the `W`
// findings a test stores for a page. Every person, host and key is made up.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BundleManifestSchema, BundlePointerSchema } from '@citizenrun/shared';
import type { BundleManifest } from '@citizenrun/shared';
import { bucketKeys } from '../../../../lib/bucket.ts';
import type { DataBucket } from '../../../../lib/bucket.ts';
import type { RecordsBodyEntry } from '../../../../lib/data-files-records.ts';
import { encodeNdjsonGz } from '../../../../lib/ndjson.ts';
import { labelFindingsKey } from '../../../label-queue.ts';
import type { Answer } from '../../../own-words.fixtures.ts';
import {
  OfficeFactsRowSchema,
  OfficeholderFactsRowSchema,
  PersonFactsRowSchema,
  buildPeopleFacts,
} from '../../../own-words-people.ts';
import type { PeopleFacts } from '../../../own-words-people.ts';
import { JurisdictionFactsRowSchema, buildOwnWordsHolders } from '../../../own-words.ts';
import type { OwnWordsHolders } from '../../../own-words.ts';

export const HOLDERS_FULL_VERSION = '20261210T020000Z-full';

export const PRESIDENT = 'local:us-president-1';
export const REPRESENTATIVE = 'bioguide:Z920001';
export const ATTORNEY_GENERAL = 'local:nc-attorney-general-1';
export const LEGISLATOR = 'openstates:ocd-person/00000000-0000-4000-8000-000000000211';
export const SHERIFF = 'local:nc-zz-county-sheriff-1';
export const FORMER_SHERIFF = 'local:nc-zz-county-sheriff-0';
export const COMMISSIONER = 'local:nc-zz-county-commission-1';
export const CLERK = 'local:nc-zz-county-clerk-1';
export const TWO_SEATS = 'local:two-seats-1';

export const AG_HOME = 'https://ag.example.test/';
export const COMMISSIONER_HOME = 'https://commissioner.example.test/';
export const SHERIFF_HOME = 'https://sheriff.example.test/';
export const LEGISLATOR_HOME = 'https://legislator.example.test/';
export const CLERK_CAMPAIGN = 'https://clerk-campaign.example.test/';

export const AG_QUOTE =
  'Every county jail must offer a lawyer to each person held before the first hearing.';
export const COMMISSIONER_QUOTE =
  'I will keep every county clinic open seven days a week for every family.';
export const SHERIFF_QUOTE =
  'Our deputies will hold no one past the end of a release order from the court.';

const DIR = import.meta.dirname;
const NAMES = ['jurisdictions', 'offices', 'people', 'officeholders'] as const;

/** One fixture file's rows, as written. */
export function holderRows(name: (typeof NAMES)[number]): Record<string, unknown>[] {
  return readFileSync(join(DIR, `zz-${name}.ndjson`), 'utf8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

/** The people facts of the fixture rows, without a bucket. */
export function holderFacts(): PeopleFacts {
  return buildPeopleFacts({
    fullVersion: HOLDERS_FULL_VERSION,
    people: holderRows('people').map((row) => PersonFactsRowSchema.parse(row)),
    officeholders: holderRows('officeholders').map((row) => OfficeholderFactsRowSchema.parse(row)),
    offices: holderRows('offices').map((row) => OfficeFactsRowSchema.parse(row)),
  });
}

/** The holder index of the fixture rows, without a bucket. */
export function fixtureOwnWordsHolders(
  facts: PeopleFacts,
  bodies: readonly RecordsBodyEntry[],
  officeLevels: ReadonlyMap<string, string>,
): OwnWordsHolders {
  return buildOwnWordsHolders({
    facts,
    bodies,
    officeLevels,
    offices: holderRows('offices').map((row) => OfficeFactsRowSchema.parse(row)),
    officeholders: holderRows('officeholders').map((row) => OfficeholderFactsRowSchema.parse(row)),
    jurisdictions: holderRows('jurisdictions').map((row) => JurisdictionFactsRowSchema.parse(row)),
  });
}

/** Publishes the fixture rows as the newest `full` bundle: files, manifest, then pointer. */
export async function publishHoldersFullBundle(bucket: DataBucket): Promise<void> {
  const files: BundleManifest['files'] = [];
  for (const name of NAMES) {
    const rows = holderRows(name);
    const bytes = encodeNdjsonGz(rows);
    await bucket.putBytes(
      `bundles/${HOLDERS_FULL_VERSION}/${name}.ndjson.gz`,
      bytes,
      'application/gzip',
    );
    files.push({
      name,
      state: null,
      path: `${name}.ndjson.gz`,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      bytes: bytes.byteLength,
      rows: rows.length,
    });
  }
  const manifest: BundleManifest = {
    format: 'citizenrun-bundle',
    kind: 'full',
    version: HOLDERS_FULL_VERSION,
    schema_version: 1,
    schema_revision: 14,
    created_at: '2026-12-10T02:00:00.000Z',
    git_sha: 'f'.repeat(40),
    geometry_version: '20261201T010000Z-geometry',
    tiger_vintage: null,
    states: ['NC', 'VA'],
    files,
    assets: [],
    datasets: {},
    checks: [],
    filing_sources: [],
    two_source_fields: 0,
    coverage_path: null,
    attribution_path: null,
  };
  await bucket.putJson(
    `bundles/${HOLDERS_FULL_VERSION}/manifest.json`,
    manifest,
    BundleManifestSchema,
  );
  await bucket.putJson(
    bucketKeys.pointer('full'),
    {
      kind: 'full',
      version: HOLDERS_FULL_VERSION,
      manifest: `bundles/${HOLDERS_FULL_VERSION}/manifest.json`,
      published_at: '2026-12-10T02:10:00.000Z',
    },
    BundlePointerSchema,
  );
}

function page(head: string, title: string, paragraph: string): string {
  return (
    `<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n${head}<title>${title}</title>\n` +
    `</head>\n<body>\n<article>\n<h1>${title}</h1>\n<p>${paragraph}</p>\n</article>\n</body>\n</html>\n`
  );
}

/**
 * The holders' home pages: the attorney general's dated by `article:published_time`, the
 * commissioner's by JSON-LD, the legislator's dated with no position, the sheriff's undated.
 */
export function holderSite(): Map<string, Answer> {
  return new Map<string, Answer>([
    [
      AG_HOME,
      {
        kind: 'html',
        html: page(
          '<meta property="article:published_time" content="2026-05-04T14:00:00Z">\n',
          'Fixture Attorney General',
          AG_QUOTE,
        ),
      },
    ],
    [
      COMMISSIONER_HOME,
      {
        kind: 'html',
        html: page(
          '<script type="application/ld+json">{"@type": "WebPage", "datePublished": "2026-06-01"}</script>\n',
          'Fixture Commissioner',
          COMMISSIONER_QUOTE,
        ),
      },
    ],
    [SHERIFF_HOME, { kind: 'html', html: page('', 'Fixture Sheriff', SHERIFF_QUOTE) }],
    [
      LEGISLATOR_HOME,
      {
        kind: 'html',
        html: page(
          '<meta property="article:published_time" content="2026-03-01T14:00:00Z">\n',
          'Fixture Legislator',
          'Welcome to the office of a fixture member of the state house.',
        ),
      },
    ],
  ]);
}

/** Stores `W` findings for a page text, as collect writes them. */
export async function putHolderFindings(
  bucket: DataBucket,
  textSha256: string,
  pageUrl: string,
  quotes: readonly { issue: string; quote: string }[],
): Promise<void> {
  const findings = {
    kind: 'own_words',
    page_url: pageUrl,
    text_sha256: textSha256,
    model: 'claude-haiku-5-5',
    stop: 'end_turn',
    quotes,
    dropped: { ungrounded: 0, length: 0, unknown_issue: 0 },
  };
  await bucket.putBytes(
    labelFindingsKey(textSha256, 'W'),
    Buffer.from(JSON.stringify(findings), 'utf8'),
    'application/json',
  );
}
