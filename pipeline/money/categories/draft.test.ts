// PIPE-money-categories, the committee category draft (R3; OI-funding-reviews): proposals for the
// committees whose filed codes decide nothing, written only to a git-ignored folder, naming no
// individual. Every committee is made up.
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DONOR_PROMPT_VERSION } from '@citizenrun/ai';
import { parse } from 'yaml';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadCategoryFiles } from '../../lib/data-files-categories.ts';
import type { CategoryFiles } from '../../lib/data-files-categories.ts';
import { repoRoot } from '../../lib/paths.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  BUILD_MARKERS,
  CAMPAIGN_A,
  PAC_SSF,
  categoriesContext,
  committeeEntity,
  directRow,
  writeBuildWorld,
} from './__fixtures__/build/zz-build.fixtures.ts';
import { addToCategoryCache, categoryInputHash } from './cache.ts';
import { COMMITTEE_DRAFT_FILES, proposeCommittees, runCategoriesDraft } from './draft.ts';
import { normaliseText } from './employer-key.ts';

let files: CategoryFiles;
let out: string;

beforeAll(async () => {
  files = await loadCategoryFiles();
});

beforeEach(async () => {
  out = await mkdtemp(join(tmpdir(), 'categories-draft-'));
});

afterEach(async () => {
  await rm(out, { recursive: true, force: true });
});

/** Caches the model's proposal for an organisation's name, its quote by offsets. */
async function cacheProposal(
  bucket: ReturnType<typeof createMemoryBucket>,
  name: string,
  code: string,
  quote: string,
): Promise<void> {
  const key = normaliseText(name);
  const start = key.indexOf(quote);
  await addToCategoryCache(bucket, [
    {
      hash: categoryInputHash(
        files.scheme.scheme_version,
        DONOR_PROMPT_VERSION,
        'organisation',
        key,
      ),
      field: 'organisation',
      code,
      quote_start: start,
      quote_end: start + quote.length,
      model: 'fixture-model',
      scheme_version: files.scheme.scheme_version,
      prompt_version: DONOR_PROMPT_VERSION,
      decided_on: '2026-12-14',
    },
  ]);
}

describe('money-categories --draft', () => {
  it('writes only to a git-ignored folder', async () => {
    const bucket = createMemoryBucket();
    await writeBuildWorld(bucket);
    const { ctx } = categoriesContext(bucket);
    // Inside the repository and not ignored: refused, nothing written.
    const inside = join(repoRoot(), 'pipeline', 'money', 'categories', 'zz-draft-not-ignored');
    expect(await runCategoriesDraft(ctx, inside, { files })).toBe(2);
    expect(existsSync(inside)).toBe(false);
    // Outside the repository: written, and the bucket gains nothing.
    const before = bucket.keys();
    expect(await runCategoriesDraft(ctx, out, { files })).toBe(0);
    expect(existsSync(join(out, COMMITTEE_DRAFT_FILES.draft))).toBe(true);
    expect(existsSync(join(out, COMMITTEE_DRAFT_FILES.summary))).toBe(true);
    expect(bucket.keys()).toEqual(before);
  });

  it("no individual's text appears", async () => {
    const bucket = createMemoryBucket();
    await writeBuildWorld(bucket);
    await cacheProposal(bucket, 'Fixture Widget Company', 'naics-31-33', 'WIDGET COMPANY');
    const { ctx } = categoriesContext(bucket);
    expect(await runCategoriesDraft(ctx, out, { files })).toBe(0);
    const draft = await readFile(join(out, COMMITTEE_DRAFT_FILES.draft), 'utf8');
    const summary = await readFile(join(out, COMMITTEE_DRAFT_FILES.summary), 'utf8');
    for (const marker of BUILD_MARKERS) {
      expect(draft).not.toContain(marker);
      expect(summary).not.toContain(marker);
    }
    // The one committee its filed codes do not decide, proposed from its connected organisation.
    const parsed = parse(draft) as { proposals: Record<string, unknown>[]; reviewed_on: null };
    expect(parsed.reviewed_on).toBeNull();
    expect(parsed.proposals).toEqual([
      {
        entity: `fec:${PAC_SSF}`,
        name_as_filed: 'Fixture Widget Company Political Action Committee',
        connected_org_name: 'Fixture Widget Company',
        connected_org_source: 'bulk_cm',
        proposed: {
          code: 'naics-31-33',
          basis: 'connected_org',
          method: 'model',
          quote: 'WIDGET COMPANY',
        },
        decision: {
          entity: `fec:${PAC_SSF}`,
          code: 'naics-31-33',
          basis: 'connected_org',
          quote: 'WIDGET COMPANY',
          decided_on: null,
        },
        evidence: {
          cents: 20_000,
          rows: 1,
          recipients: 1,
          cycles: [2026],
          fec_committee_type: 'Q',
          fec_designation: 'B',
          fec_org_type: 'C',
        },
      },
    ]);
    expect(JSON.parse(summary)).toMatchObject({
      committees_with_money: 3,
      decided_by_filed_code: 2,
      undecided: 1,
      proposed: 1,
      with_proposal: 1,
      remaining: 0,
    });
  });

  it('without money-build output it fails and writes nothing', async () => {
    const { ctx } = categoriesContext(createMemoryBucket());
    expect(await runCategoriesDraft(ctx, out, { files })).toBe(1);
    expect(existsSync(join(out, COMMITTEE_DRAFT_FILES.draft))).toBe(false);
  });
});

describe('proposeCommittees', () => {
  it('lists undecided committees by dollars until 90% of their dollars is covered', () => {
    const ids = ['C99999321', 'C99999322', 'C99999323', 'C99999324'];
    const entities = ids.map((id) =>
      committeeEntity(id, {
        fec_committee_type: 'Q',
        fec_org_type: 'C',
        connected_org_name: `Fixture Org ${id.slice(-2)}`,
        connected_org_source: 'bulk_cm',
        connected_org_relationship: 'connected_organization',
      }),
    );
    const receipts = [50_000, 30_000, 15_000, 5_000].map((cents, i) =>
      directRow(ids[i] ?? '', CAMPAIGN_A, cents),
    );
    const { proposals, summary } = proposeCommittees({
      receipts,
      entities,
      files,
      cached: () => null,
    });
    expect(proposals.map((proposal) => proposal.entity)).toEqual(
      ids.slice(0, 3).map((id) => `fec:${id}`),
    );
    expect(proposals.every((proposal) => proposal.proposed === null)).toBe(true);
    expect(summary).toMatchObject({
      undecided: 4,
      proposed: 3,
      remaining: 1,
      undecided_cents: 100_000,
      listed_cents: 95_000,
      listed_bp: 9_500,
    });
  });

  it('a committee already decided by a reviewed decision is not proposed again', () => {
    const entity = committeeEntity('C99999331', {
      fec_committee_type: 'Q',
      fec_org_type: 'C',
      connected_org_name: 'Fixture Org 31',
      connected_org_source: 'bulk_cm',
      connected_org_relationship: 'connected_organization',
    });
    const reviewed: CategoryFiles = {
      ...files,
      committees: {
        reviewed_on: '2026-12-14',
        decisions: [
          {
            entity: 'fec:C99999331',
            code: 'naics-52',
            basis: 'name',
            quote: 'Fixture Org',
            decided_on: '2026-12-14',
          },
        ],
      },
    };
    const { proposals, summary } = proposeCommittees({
      receipts: [directRow('C99999331', CAMPAIGN_A, 10_000)],
      entities: [entity],
      files: reviewed,
      cached: () => null,
    });
    expect(proposals).toEqual([]);
    expect(summary.already_reviewed).toBe(1);
  });
});
