import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { searchSynonyms } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import { refreshPowerSearch } from '@citizenrun/db/bundle';
import { getTestDb } from '@citizenrun/db/testing';
import { BPowerPhrasesSchema, BSearchSynonymSchema } from '@citizenrun/shared';
import type { BPowerPhrases, BSearchSynonym } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { afterEach, beforeAll } from 'vitest';

// TEST-search's vocabulary: the committed sample's phrases and synonyms, written into powers and
// search_synonyms without loading the sample's offices.

/** The committed sample's full manifest, the file seed step 020-sample-bundle loads. */
export const SAMPLE_MANIFEST_PATH: string = fileURLToPath(
  new URL(
    '../../../../../../packages/db/src/seed/sample-bundle/full/manifest.json',
    import.meta.url,
  ),
);

type ManifestFile = { name: string; path: string };

async function sampleRows(name: string): Promise<unknown[]> {
  const manifest = JSON.parse(await readFile(SAMPLE_MANIFEST_PATH, 'utf8')) as {
    files: ManifestFile[];
  }; // the sample's manifest, checked by the loader's own tests
  const file = manifest.files.find((entry) => entry.name === name);
  if (file === undefined) {
    throw new Error(`The sample manifest lists no ${name} file.`);
  }
  const bytes = await readFile(join(dirname(SAMPLE_MANIFEST_PATH), file.path));
  return gunzipSync(bytes)
    .toString('utf8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line): unknown => JSON.parse(line));
}

/** Rows of the committed sample's power_phrases file, parsed with its bundle schema. */
export async function readSamplePhrases(): Promise<BPowerPhrases[]> {
  return (await sampleRows('power_phrases')).map((row) => BPowerPhrasesSchema.parse(row));
}

/** Rows of the committed sample's search_synonyms file, parsed with its bundle schema. */
export async function readSampleSynonyms(): Promise<BSearchSynonym[]> {
  return (await sampleRows('search_synonyms')).map((row) => BSearchSynonymSchema.parse(row));
}

/** Writes powers.phrases and powers.search (L-power-search) and replaces search_synonyms, from the committed sample. */
export async function seedSearchVocabulary(db: Db): Promise<void> {
  const phrases = await readSamplePhrases();
  const synonyms = await readSampleSynonyms();
  await db.transaction(async (tx) => {
    for (const row of phrases) {
      await tx.execute(
        sql`update powers set phrases = ${sql.param(row.phrases)}::text[] where id = ${row.power_id}`,
      );
    }
    await refreshPowerSearch(tx);
    await tx.execute(sql`delete from search_synonyms`);
    await tx
      .insert(searchSynonyms)
      .values(synonyms.map((row) => ({ term: row.term, expandsTo: row.expands_to })));
  });
}

type PowerState = { id: string; phrases: string[]; search: string | null };

/** The powers rows as read at the start of the file, put back after each test of the file. */
export function restorePowersAfterEachTest(): { before: () => readonly PowerState[] } {
  let before: PowerState[] = [];
  beforeAll(async () => {
    before = await getTestDb().execute<PowerState>(
      sql`select id, phrases, search::text as search from powers order by id`,
      'objects',
    );
  });
  afterEach(async () => {
    await getTestDb().execute(
      sql`update powers p set phrases = s.phrases, search = s.search::tsvector
          from (select * from jsonb_to_recordset(${JSON.stringify(before)}::jsonb)
                as x(id text, phrases text[], search text)) s
          where p.id = s.id`,
    );
  });
  return { before: () => before };
}
