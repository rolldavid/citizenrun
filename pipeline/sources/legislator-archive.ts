// A GitHub revision lookup can fail on a shared runner. For dates on an
// independently current member only, a verified archive can bridge one daily
// cycle. Never contact a second host or renew an archive's clock here.
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { bucketKeys } from '../lib/bucket.ts';
import type { RunContext } from '../lib/runner.ts';
import { EDITION_RECORD_FILE, readEditionRecord } from './dataset.ts';
import {
  OPENSTATES_PEOPLE_DATASET as dataset,
  OPENSTATES_PEOPLE_TARBALL,
} from './openstates-executive.ts';

const archive = 'main.tar.gz';
const officialMirror =
  'https://codeload.github.com/openstates/people/legacy.tar.gz/refs/heads/main';
const maxSize = 32 * 1024 * 1024;

export async function recentlyConfirmedPeople(ctx: RunContext) {
  const prefix = bucketKeys.datasetPrefix(dataset);
  const records = [];
  const objects = new Map<string, number>();
  for await (const item of ctx.bucket.list(prefix)) {
    const [edition, file, ...extra] = item.key.slice(prefix.length).split('/');
    if (!edition || extra.length || !/^[a-f0-9]{40}$/u.test(edition)) continue;
    if (file === archive) objects.set(edition, item.size);
    if (file === EDITION_RECORD_FILE) records.push({ edition, modified: item.lastModified });
  }
  // Keep the work bounded as the number of past commits increases.
  records.sort((a, b) => b.modified.getTime() - a.modified.getTime());
  const possible = [];
  for (const { edition } of records.slice(0, 8)) {
    const record = await readEditionRecord(ctx, dataset, edition);
    if (
      !record ||
      record.dataset !== dataset ||
      record.edition !== edition ||
      record.seeded ||
      record.source_url !== OPENSTATES_PEOPLE_TARBALL
    )
      continue;
    const day = record.confirmed_on ?? record.downloaded_on;
    if (
      day < record.downloaded_on ||
      day > ctx.today ||
      Date.parse(ctx.today) - Date.parse(day) > 86400000
    )
      continue;
    possible.push({ day, edition, record });
  }
  possible.sort((a, b) => b.day.localeCompare(a.day));
  const recent = possible[0];
  if (!recent || possible[1]?.day === recent.day) return null;
  const { record, edition, day } = recent;
  const [file] = record.files;
  if (
    !file ||
    record.files.length !== 1 ||
    file.name !== archive ||
    !file.bytes ||
    file.bytes > maxSize ||
    file.bytes !== objects.get(edition) ||
    (file.url !== OPENSTATES_PEOPLE_TARBALL && file.url !== officialMirror)
  )
    return null;
  const key = bucketKeys.dataset(dataset, edition, archive);
  const bytes = await ctx.bucket.getBytes(key);
  if (
    !bytes ||
    bytes.length !== file.bytes ||
    createHash('sha256').update(bytes).digest('hex') !== file.sha256
  )
    return null;
  return {
    key,
    edition,
    commit: edition,
    stream: Readable.from([bytes]),
    checkedAt: day + 'T00:00:00.000Z',
  };
}
