// Test support for rule P over a state scope: the made-up money blocks, donors and decisions of
// this folder. Test code only; no real rubric, donor table or decision file is read.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ISSUE_IDS } from '@citizenrun/shared';
import { z } from 'zod';
import { FundingTopicsFileSchema } from '../../../lib/data-files-funding.ts';
import { parseDataYaml } from '../../../lib/data-files-yaml.ts';
import type { StateTopicDonor, StateTopicFiles } from '../../state/topics.ts';
import type { TopicDecision, TopicMoneyBlock } from '../../topics.ts';

const DIR = import.meta.dirname;

function yaml(name: string): unknown {
  const path = join(DIR, name);
  return parseDataYaml(readFileSync(path, 'utf8'), path);
}

const BlocksFileSchema = z.strictObject({
  identity_terms: z.array(z.string()),
  blocks: z.array(
    z.strictObject({
      issue_id: z.string(),
      subject: z.string(),
      scan_terms: z.array(z.string()),
      exclusions: z.array(z.string()),
      approved_on: z.string().nullable(),
      rubric_version: z.string(),
    }),
  ),
});

const DonorsFileSchema = z.strictObject({
  state: z.string().regex(/^[A-Z]{2}$/),
  donors: z.array(
    z.strictObject({ key: z.string(), name: z.string(), spellings: z.array(z.string()).min(1) }),
  ),
});

/** The three made-up money blocks, in issue sort order, and the fixture identity terms. */
export function stateFixtureBlocks(): { blocks: TopicMoneyBlock[]; identityTerms: string[] } {
  const file = BlocksFileSchema.parse(yaml('zz-blocks.yaml'));
  return {
    identityTerms: file.identity_terms,
    blocks: file.blocks.map((b) => ({
      issueId: b.issue_id,
      subject: b.subject,
      scanTerms: b.scan_terms,
      exclusions: b.exclusions,
      approvedOn: b.approved_on,
      rubricVersion: b.rubric_version,
    })),
  };
}

/** The made-up donors of `zz-donors.yaml` and their state. */
export function stateFixtureDonors(): { state: string; donors: StateTopicDonor[] } {
  return DonorsFileSchema.parse(yaml('zz-donors.yaml'));
}

/** The decisions of the named `decisions/zz-<case>.yaml` files, by issue. */
export function stateFixtureDecisions(...names: string[]): Map<string, readonly TopicDecision[]> {
  const out = new Map<string, TopicDecision[]>();
  for (const name of names) {
    const file = FundingTopicsFileSchema.parse(yaml(join('decisions', name)));
    out.set(file.issue, [...(out.get(file.issue) ?? []), ...file.decisions]);
  }
  return out;
}

/** The topic files of a state run: the fixture blocks and identity terms and the named decisions. */
export function stateFixtureTopicFiles(...decisionFiles: string[]): StateTopicFiles {
  const { blocks, identityTerms } = stateFixtureBlocks();
  return {
    blocks,
    identityTerms,
    decisions: stateFixtureDecisions(...decisionFiles),
    issueIds: [...ISSUE_IDS],
  };
}
