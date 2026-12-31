// Verified 1-to-1 cross-identifier loader (`openstates:ocd-person/...` <-> `bioguide:...`) for
// `records-build` (PIPE-prior-office). Reads ONLY stored dataset editions in the pipeline bucket
// (never makes a network request) and returns empty when an edition is absent. Logs counts only.
import { bucketKeys } from '../lib/bucket.ts';
import type { RunContext } from '../lib/runner.ts';
import {
  CONGRESS_TERMS_DATASET,
  LEGISLATORS_HISTORICAL_FILE,
  LEGISLATORS_YAML_FILE,
  parseCongressTerms,
  parsePastCongress,
} from '../sources/congress-terms.ts';
import { openDatasetFile } from '../sources/dataset.ts';
import {
  EXECUTIVE_PATH,
  LEGISLATURE_PATH,
  RETIRED_PATH,
  parseExecutive,
  readTarGz,
} from '../sources/openstates-executive.ts';
import { buildVerifiedCrossIds } from './build-prior-office.ts';
import type {
  CongressCrossIdRecord,
  OpenStatesCrossIdRecord,
  VerifiedCrossId,
} from './build-prior-office.ts';

const DATASET_EDITION = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,199}$/;
const PERSON_YAML_PATH = (path: string): string | null =>
  (RETIRED_PATH.exec(path) ?? LEGISLATURE_PATH.exec(path) ?? EXECUTIVE_PATH.exec(path))?.[1] ??
  null;

async function newestStoredDatasetFile(
  ctx: RunContext,
  dataset: string,
  file: string,
): Promise<string | null> {
  const prefix = bucketKeys.datasetPrefix(dataset);
  const editions: string[] = [];
  for await (const info of ctx.bucket.list(prefix)) {
    const rest = info.key.slice(prefix.length).split('/');
    const [edition = '', name = ''] = rest;
    if (rest.length === 2 && name === file && DATASET_EDITION.test(edition)) {
      editions.push(edition);
    }
  }
  editions.sort();
  const newest = editions.at(-1);
  if (newest === undefined) return null;
  const bytes = await ctx.bucket.getBytes(bucketKeys.dataset(dataset, newest, file));
  return bytes === null ? null : new TextDecoder('utf-8').decode(bytes);
}

/**
 * Loads verified 1-to-1 `openstates` <-> `bioguide` cross-identifiers from the stored
 * `openstates-people` tarball and `congress-legislators-terms` YAML files in `ctx.bucket`.
 * Never makes a network request; returns `[]` when the stored datasets are absent.
 */
export async function loadVerifiedCrossIds(
  ctx: RunContext,
  legislatureEdition?: string,
): Promise<VerifiedCrossId[]> {
  if (legislatureEdition === undefined || !DATASET_EDITION.test(legislatureEdition)) {
    return [];
  }
  const tarballKey = bucketKeys.dataset('openstates-people', legislatureEdition, 'main.tar.gz');
  const openstates: OpenStatesCrossIdRecord[] = [];
  try {
    const stream = await openDatasetFile(ctx, tarballKey);
    for await (const entry of readTarGz(stream, (path) => PERSON_YAML_PATH(path) !== null)) {
      const state = PERSON_YAML_PATH(entry.path);
      if (state === null) continue;
      const person = parseExecutive(Buffer.from(entry.bytes).toString('utf8'), state);
      if (person === null) continue;
      if (person.bioguideId === undefined && person.wikidataQid === undefined) continue;
      openstates.push({
        id: person.id,
        ...(person.bioguideId === undefined ? {} : { bioguideId: person.bioguideId }),
        ...(person.wikidataQid === undefined ? {} : { wikidataQid: person.wikidataQid }),
      });
    }
  } catch {
    return [];
  }
  if (openstates.length === 0) return [];

  const congress: CongressCrossIdRecord[] = [];
  const seenCongress = new Set<string>();
  const currentText = await newestStoredDatasetFile(
    ctx,
    CONGRESS_TERMS_DATASET,
    LEGISLATORS_YAML_FILE,
  );
  if (currentText !== null) {
    const parsed = parseCongressTerms(currentText);
    if (parsed.ok) {
      for (const member of parsed.members) {
        if (seenCongress.has(member.bioguide)) continue;
        seenCongress.add(member.bioguide);
        congress.push({
          bioguide: member.bioguide,
          ...(member.wikidata === undefined ? {} : { wikidata: member.wikidata }),
        });
      }
    }
  }
  const pastText = await newestStoredDatasetFile(
    ctx,
    CONGRESS_TERMS_DATASET,
    LEGISLATORS_HISTORICAL_FILE,
  );
  if (pastText !== null) {
    const parsed = parsePastCongress(pastText);
    if (parsed.ok) {
      for (const member of parsed.members) {
        if (seenCongress.has(member.bioguide)) continue;
        seenCongress.add(member.bioguide);
        congress.push({
          bioguide: member.bioguide,
          ...(member.ids.wikidata === undefined ? {} : { wikidata: member.ids.wikidata }),
        });
      }
    }
  }

  return buildVerifiedCrossIds({ openstates, congress });
}
