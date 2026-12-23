// DS-store-assets: prints the listing copy as it is pasted into the two consoles, each field with
// its count against its limit. Markdown, to standard output:
//
//   pnpm --filter @citizenrun/mobile exec tsx store/src/print-copy.ts > <file>
import { SOURCE_CREDITS, brandVariant } from '@citizenrun/shared';

import { STORE_SHOTS } from '../shots.ts';

import { STORE_LIMITS, govSourceUrls, loadStoreCopy, renderStoreCopy } from './copy.ts';

type Field = { heading: string; text: string; count: number; limit: number | null; unit: string };

function characters(heading: string, text: string, limit: number): Field {
  return { heading, text, count: text.length, limit, unit: 'characters' };
}

function section(field: Field): string {
  const count =
    field.limit === null
      ? `${String(field.count)} ${field.unit}`
      : `${String(field.count)} of ${String(field.limit)} ${field.unit}`;
  return [`## ${field.heading} (${count})`, '', '```text', field.text, '```', ''].join('\n');
}

function main(): void {
  const copy = renderStoreCopy(loadStoreCopy('en'), {
    appName: brandVariant('production').displayName,
    govSources: govSourceUrls(SOURCE_CREDITS),
  });
  const { appStore, googlePlay } = copy;
  const apple = STORE_LIMITS.appStore;
  const play = STORE_LIMITS.googlePlay;
  const fields: Field[] = [
    characters('App Store: name', appStore.name, apple.name),
    characters('App Store: subtitle', appStore.subtitle, apple.subtitle),
    characters('App Store: promotional text', appStore.promotionalText, apple.promotionalText),
    characters('App Store: description', appStore.description, apple.description),
    {
      heading: 'App Store: keywords',
      text: appStore.keywords,
      count: Buffer.byteLength(appStore.keywords, 'utf8'),
      limit: apple.keywordsBytes,
      unit: 'bytes',
    },
    characters('Google Play: title', googlePlay.title, play.title),
    characters(
      'Google Play: short description',
      googlePlay.shortDescription,
      play.shortDescription,
    ),
    characters('Google Play: full description', googlePlay.fullDescription, play.fullDescription),
    ...STORE_SHOTS.map((shot) => ({
      heading: `Screenshot ${String(shot.order)} title line: ${shot.id}`,
      text: copy.shots[shot.id],
      count: copy.shots[shot.id].length,
      limit: null,
      unit: 'characters',
    })),
  ];
  process.stdout.write(
    ['# Store listing copy', '', ...fields.map(section)].join('\n').trimEnd() + '\n',
  );
}

main();
