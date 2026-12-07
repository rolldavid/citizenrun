import { BPersonSchema, personSlug } from '@citizenrun/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import type { FetchRequest } from '../../lib/fetch/types.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { saved, s09Context, scriptFetcher } from '../../__fixtures__/s09/zz-s09.ts';
import type { Answer } from '../../__fixtures__/s09/zz-s09.ts';
import { ASSET_PREFIX } from '../people/photos.ts';
import { localAssetRows, localPhoto, localPhotos, localPhotosDetail } from './photos.ts';

const FILE = 'Fixture Mayor portrait.jpg';
const PAGE = 'https://commons.wikimedia.org/wiki/File:Fixture_Mayor_portrait.jpg';
const THUMB =
  'https://upload.wikimedia.org/wikipedia/commons/thumb/9/9f/Fixture_Mayor_portrait.jpg/640px-Fixture_Mayor_portrait.jpg';

let portrait: Uint8Array;

beforeAll(async () => {
  // The saved public-domain portrait of the stage 9 tests stands in for the made-up file's image.
  portrait = (await saved('portrait.jpg')).bytes;
});

/** A made-up Commons `imageinfo` answer for the fixture file, in the API's shape. */
function commonsAnswer(license: string, extra: Record<string, unknown> = {}): string {
  return JSON.stringify({
    batchcomplete: true,
    query: {
      pages: [
        {
          pageid: 990010,
          ns: 6,
          title: `File:${FILE}`,
          imageinfo: [
            {
              width: 450,
              height: 550,
              thumburl: THUMB,
              url: 'https://upload.wikimedia.org/wikipedia/commons/9/9f/Fixture_Mayor_portrait.jpg',
              descriptionurl: PAGE,
              mime: 'image/jpeg',
              extmetadata: {
                Artist: {
                  value: '<a href="https://example.test/fixture">Fixture Photographer</a>',
                },
                LicenseShortName: { value: license.toUpperCase() },
                LicenseUrl: {
                  value: `https://creativecommons.org/licenses/${license.slice(3, -4)}/4.0`,
                },
                License: { value: license },
                ...extra,
              },
            },
          ],
        },
      ],
    },
  });
}

function run(license: string) {
  const bucket = createMemoryBucket();
  const fetcher = scriptFetcher(bucket, (req: FetchRequest): Answer | undefined => {
    const url = new URL(req.url);
    if (url.hostname === 'commons.wikimedia.org') {
      return { body: commonsAnswer(license), contentType: 'application/json' };
    }
    if (req.url === THUMB) return { body: portrait, contentType: 'image/jpeg' };
    return undefined;
  });
  return { bucket, fetcher, ctx: s09Context(bucket, fetcher) };
}

describe('localPhoto', () => {
  it('a CC BY Commons file is accepted with its full record', async () => {
    const { bucket, fetcher, ctx } = run('cc-by-4.0');
    const outcome = await localPhoto(ctx, 'Q990002', FILE);
    expect(outcome.rejected).toBeNull();
    expect(outcome.photo).toMatchObject({
      width: 320,
      source_url: PAGE,
      author: 'Fixture Photographer',
      license: 'CC-BY-4.0',
      license_url: 'https://creativecommons.org/licenses/by/4.0',
      retrieved_at: '2026-11-26T15:00:00.000Z',
    });
    expect(outcome.photo?.credit_text).toContain('Fixture Photographer');
    expect(outcome.photo?.asset.startsWith(ASSET_PREFIX)).toBe(true);
    const sha = (outcome.photo?.asset ?? '').slice(ASSET_PREFIX.length, -'.jpg'.length);
    expect(await bucket.getBytes(`assets/photos/${sha}.jpg`)).not.toBeNull();
    expect(fetcher.requests.map((request) => new URL(request.req.url).hostname)).toEqual([
      'commons.wikimedia.org',
      'upload.wikimedia.org',
    ]);

    const person = BPersonSchema.parse({
      source_key: 'wikidata:Q990002',
      slug: personSlug('Fixture Mayor', 'wikidata:Q990002'),
      name: 'Fixture Mayor',
      first_name: 'Fixture',
      middle_name: null,
      last_name: 'Mayor',
      suffix: null,
      party: null,
      photo: outcome.photo,
      website: null,
      roster_only: false,
      origin: { created_by: 'bundle', key: 'wikidata:Q990002', datasets: ['wikidata'] },
    });
    expect(await localAssetRows(ctx, [person])).toEqual([
      expect.objectContaining({ path: `assets/photos/${sha}.jpg`, sha256: sha, width: 320 }),
    ]);

    // The same file again keeps the photo with no download.
    const stored = outcome.photo;
    if (stored === null) throw new Error('the photo was stored above');
    const again = await localPhotos(
      ctx,
      [{ personKey: 'wikidata:Q990002', personQid: 'Q990002', photoFile: FILE }],
      new Map([['wikidata:Q990002', stored]]),
    );
    expect(again[0]).toMatchObject({ reused: true, rejected: null });
    expect(fetcher.requests).toHaveLength(3);
    expect(localPhotosDetail([outcome, ...again])).toBe('stored=1 reused=1 none=0');
  });

  it('a CC BY-SA file is rejected', async () => {
    const { fetcher, ctx } = run('cc-by-sa-4.0');
    const outcome = await localPhoto(ctx, 'Q990002', FILE);
    expect(outcome).toEqual({
      personKey: 'wikidata:Q990002',
      photo: null,
      rejected: 'licence',
      reused: false,
    });
    // No image is downloaded for a refused file.
    expect(fetcher.requests).toHaveLength(1);
    expect(localPhotosDetail([outcome])).toBe('stored=0 reused=0 none=1 licence=1');
  });
});
