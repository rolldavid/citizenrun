// Test support for rule P: the made-up money blocks, committees, decisions and pages of
// `__fixtures__/topics/`, and the committee-master rows of the saved `cm` excerpt as topic
// committees. Test code only; no real rubric file is read.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ISSUE_IDS } from '@citizenrun/shared';
import { z } from 'zod';
import { FundingTopicsFileSchema } from '../lib/data-files-funding.ts';
import type { FundingTopicsFile } from '../lib/data-files-funding.ts';
import { loadSources } from '../lib/data-files.ts';
import { parseDataYaml } from '../lib/data-files-yaml.ts';
import { connectedOrgResolver } from './entities.ts';
import type { TopicStepInput } from './topics-run.ts';
import type { TopicCommittee, TopicDecision, TopicMoneyBlock } from './topics.ts';
import { CmRowSchema } from './types.ts';
import type { CmRow } from './types.ts';

export const TOPIC_FIXTURES = join(import.meta.dirname, '__fixtures__', 'topics');
/** M14's saved `cm26` excerpt (real rows, the treasurer redacted). */
const CM26 = join(import.meta.dirname, '..', 'sources', 'fec', '__fixtures__', 'cm26.txt');

/** The made-up page behind the fixture own-words decisions, and its quote. */
export const ABOUT_URL = 'https://fixture-own-words.example.org/about';
export const ABOUT_QUOTE =
  'The Fixture Own Words PAC works to support fixture policies that keep test data honest.';
export const ABOUT_SHA = '62c1d930e97c6681692410ff8cd3fdd4f9d2d0ee581bd737816b480020efdb7e';

export function fixturePage(name: 'zz-about.html' | 'zz-about-changed.html'): Uint8Array {
  return new Uint8Array(readFileSync(join(TOPIC_FIXTURES, 'pages', name)));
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

/** The three made-up money blocks, in issue sort order, and the fixture identity terms. */
export function fixtureBlocks(): { blocks: TopicMoneyBlock[]; identityTerms: string[] } {
  const path = join(TOPIC_FIXTURES, 'zz-blocks.yaml');
  const file = BlocksFileSchema.parse(parseDataYaml(readFileSync(path, 'utf8'), path));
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

const TopicCommitteeSchema = z.strictObject({
  committeeId: z.string(),
  entityKey: z.string(),
  nameAsFiled: z.string(),
  spellings: z.array(z.string()),
  connectedOrgName: z.string().nullable(),
  connectedOrgSource: z.enum(['bulk_cm', 'form1', 'api']).nullable(),
  committeeType: z.string().nullable(),
  designation: z.string().nullable(),
  orgType: z.string().nullable(),
  isPlatform: z.boolean(),
});

/** The made-up `TopicCommittee` rows of `zz-committees.json`, by committee id. */
export function fixtureCommittees(): Map<string, TopicCommittee> {
  const rows = z
    .array(TopicCommitteeSchema)
    .parse(JSON.parse(readFileSync(join(TOPIC_FIXTURES, 'zz-committees.json'), 'utf8')));
  return new Map(rows.map((row) => [row.committeeId, row]));
}

function parseCm(text: string, fields: readonly string[], cycle: number): CmRow[] {
  const at = (name: string) => fields.indexOf(name);
  return text
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => {
      const v = line.split('|');
      if (v.length !== fields.length) {
        throw new Error('a cm line does not have the layout of fec-cm');
      }
      const field = (name: string) => {
        const value = (v[at(name)] ?? '').trim();
        return value === '' ? null : value;
      };
      return CmRowSchema.parse({
        cycle,
        committeeId: field('CMTE_ID'),
        name: field('CMTE_NM'),
        designation: field('CMTE_DSGN'),
        type: field('CMTE_TP'),
        filingFrequency: field('CMTE_FILING_FREQ'),
        orgType: field('ORG_TP'),
        connectedOrgName: field('CONNECTED_ORG_NM'),
        candidateId: field('CAND_ID'),
      });
    });
}

/**
 * The saved `cm26` excerpt's rows and the made-up rows of `zz-cm-names.txt` (in the `cm` layout)
 * as topic committees, by committee id, with the connected organisation as the build sets it.
 */
export async function cmCommittees(): Promise<Map<string, TopicCommittee>> {
  const fields = (await loadSources()).find((s) => s.id === 'fec-cm')?.fields ?? [];
  const rows = [
    ...parseCm(readFileSync(CM26, 'utf8'), fields, 2026),
    ...parseCm(readFileSync(join(TOPIC_FIXTURES, 'zz-cm-names.txt'), 'utf8'), fields, 2026),
  ];
  const cm = new Map(rows.map((row) => [`${String(row.cycle)}|${row.committeeId}`, row]));
  const connectedOf = connectedOrgResolver({ cm, apiNames: null, form1: new Map() });
  return new Map(
    rows.map((row) => {
      const connected = connectedOf(row);
      return [
        row.committeeId,
        {
          committeeId: row.committeeId,
          entityKey: `fec:${row.committeeId}`,
          nameAsFiled: row.name,
          spellings: [],
          connectedOrgName: connected?.name ?? null,
          connectedOrgSource: connected?.source ?? null,
          committeeType: row.type,
          designation: row.designation,
          orgType: row.orgType,
          isPlatform: false,
        },
      ];
    }),
  );
}

/** One made-up `decisions/zz-<case>.yaml`, parsed with the DATA-funding-topics schema. */
export function fixtureDecisionFile(name: string): FundingTopicsFile {
  const path = join(TOPIC_FIXTURES, 'decisions', name);
  return FundingTopicsFileSchema.parse(parseDataYaml(readFileSync(path, 'utf8'), path));
}

/** The decisions of the named fixture files, by issue. */
export function fixtureDecisions(...names: string[]): Map<string, readonly TopicDecision[]> {
  const out = new Map<string, TopicDecision[]>();
  for (const name of names) {
    const file = fixtureDecisionFile(name);
    out.set(file.issue, [...(out.get(file.issue) ?? []), ...file.decisions]);
  }
  return out;
}

/** The topic files of a build: the fixture blocks, identity terms and the named decision files. */
export function fixtureTopicFiles(...decisionFiles: string[]): TopicStepInput['files'] {
  const { blocks, identityTerms } = fixtureBlocks();
  return {
    blocks,
    identityTerms,
    decisions: fixtureDecisions(...decisionFiles),
    issueIds: [...ISSUE_IDS],
  };
}
