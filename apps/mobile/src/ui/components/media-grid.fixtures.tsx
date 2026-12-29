import { ThumbnailCanvas, buildOfficeThumb, canvasColorsFrom } from '@citizenrun/cards';
import type { RunAgainstData } from '@citizenrun/cards';
import type { OfficeSummary, TFunction } from '@citizenrun/shared';
import { useMemo } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';

import { FIXTURE_NOW, OFFICE_FIXTURES } from '@/ui/present/office-summary.fixtures';
import { useFontsReady } from '@/ui/fonts';
import { useTheme } from '@/ui/theme';
import { color, issue } from '@/ui/tokens';
import type { ColorToken } from '@/ui/tokens';

import {
  FIXTURE_PHOTO_16X9,
  FIXTURE_PHOTO_1X1,
  FIXTURE_PHOTO_4X5,
  FIXTURE_PHOTO_9X16,
} from './__fixtures__/media';
import { EmptyState } from './empty-state';
import type { MediaGridProps } from './media-grid';
import { OfficeTile } from './office-tile';
import type { InteractionPreviewState } from './pressable';
import { Skeleton } from './skeleton';

// Every place here is invented: place names start with "Fixture", and ZZ is no state. The alt text
// and the row of each cell are written out as the run-against alt text and presentRowCard give them
// for that office in English at FIXTURE_NOW; a test holds them to the builders.

/**
 * The office thumbnail of one fixture office in the active theme, at the width the grid gives it.
 * It draws only in the app's faces: until they load it is the cell's skeleton.
 */
function FixtureThumbnail({ data, width }: { data: RunAgainstData; width: number }): JSX.Element {
  const theme = useTheme();
  const { t, i18n } = useTranslation();
  const fontsReady = useFontsReady();
  const locale = i18n.language;
  // The typed t accepts catalog keys only; the builder passes each key as a plain string.
  const model = useMemo(
    () => buildOfficeThumb(data, t as unknown as TFunction, { locale, now: FIXTURE_NOW }),
    [data, t, locale],
  );
  const colors = useMemo(
    () => canvasColorsFrom(theme.name, theme.color, issue, color.light),
    [theme],
  );
  return fontsReady ? (
    <ThumbnailCanvas model={model} colors={colors} width={width} />
  ) : (
    <Skeleton shape="cell" width={width} />
  );
}

/** A fixture office as the data of its thumbnail: no holder and no result, which a thumbnail never shows. */
function dataOf(office: OfficeSummary): RunAgainstData {
  return { office, featuredPerson: null, lastResult: null };
}

type Cell = MediaGridProps['cells'][number];
type CanvasCell = Extract<Cell, { kind: 'canvas' }>;
type PhotoCell = Extract<Cell, { kind: 'photo' }>;

/** What a cell's office is, written out: its alt text and the row card presentRowCard gives it. */
type Written = { altText: string; title: string; lines: readonly [string, string] };

const WRITTEN: Readonly<Record<'known' | 'noDeadline' | 'estimate' | 'allUnknown', Written>> = {
  known: {
    altText:
      'County Treasurer, Fixture Wren County, ZZ. Pays $52,900 a year. 2,100 votes to win. Filing closes in 12 days, on Friday, November 27, 2026.',
    title: 'County Treasurer',
    lines: ['Fixture Wren County, ZZ · pays $52,900 a year', 'Closes Fri, Nov 27'],
  },
  noDeadline: {
    altText:
      'City Council, Ward 3, Fixture Alder, ZZ. Pays $18,400 a year. About 640 votes to win. Filing closes: date unavailable.',
    title: 'City Council, Ward 3',
    lines: ['Fixture Alder, ZZ · pays $18,400 a year', 'Filing closes: date unavailable'],
  },
  estimate: {
    altText:
      'Water District Board, Fixture Pike Landing, ZZ. Pay not known yet. About 2,100 votes to win. Filing closes in 5 days, on Friday, November 20, 2026.',
    title: 'Water District Board',
    lines: ['Fixture Pike Landing, ZZ · pay not known yet', 'Closes Fri, Nov 20'],
  },
  allUnknown: {
    altText:
      'School Board, Fixture Alder, ZZ. Pay not known yet. Votes to win not known yet. Filing closes: date unavailable.',
    title: 'School Board',
    lines: ['Fixture Alder, ZZ · pay not known yet', 'Filing closes: date unavailable'],
  },
};

/** One canvas cell of a fixture office, under `id`, in the grid whose test id is `grid`. */
function cellOf(name: keyof typeof WRITTEN, id: string, grid: string): CanvasCell {
  const office = OFFICE_FIXTURES[name];
  const written = WRITTEN[name];
  const href = `/office/${office.slug}`;
  return {
    kind: 'canvas',
    id,
    canvas: <FixtureThumbnail data={dataOf(office)} width={0} />,
    altText: written.altText,
    href,
    row: {
      kind: 'office',
      leading: <OfficeTile illustration={office.officeTypeId} size="lg" decorative={true} />,
      title: written.title,
      lines: written.lines,
      href,
      testID: `${grid}-${id}`,
    },
  };
}

/** The six cells of a grid: the three offices, then the three again. */
function sixCells(grid: string): CanvasCell[] {
  return (['a', 'b'] as const).flatMap((pass) =>
    (['known', 'noDeadline', 'estimate'] as const).map((name) =>
      cellOf(name, `${OFFICE_FIXTURES[name].id}-${pass}`, grid),
    ),
  );
}

/** The fixture pictures in the order a grid of photos draws them: three with a placeholder color, one without. */
const PICTURES = [
  FIXTURE_PHOTO_4X5,
  FIXTURE_PHOTO_1X1,
  FIXTURE_PHOTO_16X9,
  FIXTURE_PHOTO_9X16,
] as const;

/** The photo cell of post `number`, under its own key: a link to the post, named as its caller names it. */
function photoOf(number: number, picture: (typeof PICTURES)[number]): PhotoCell {
  const id = `fixture-post-${String(number)}`;
  return {
    kind: 'photo',
    id,
    image: { key: `${id}-photo`, url: picture.url, blurhash: picture.blurhash },
    // Dana Okafor is one of the invented people of the reference mockups.
    alt: `Photo ${String(number)} by Dana Okafor`,
    href: `/p/${id}`,
  };
}

/** The marks of a grid's first two photos; the third has none. */
const MARKS = ['slides', 'video'] as const;

/** `count` photo cells, the pictures in turn. */
function photoCells(count: number): PhotoCell[] {
  return Array.from({ length: count }, (_, at) => {
    const picture = PICTURES[at % PICTURES.length] ?? FIXTURE_PHOTO_4X5;
    return photoOf(at + 1, picture);
  });
}

const press = (): void => undefined;

export const STATES = {
  // Explore at compact: two columns edge to edge, 2 apart.
  explore: {
    columns: 2,
    gap: 'pip',
    cells: sixCells('gallery.media-grid-explore'),
    status: 'ready',
    testID: 'gallery.media-grid-explore',
  },
  // Explore at expanded: two columns in the results column, 8 apart.
  results: {
    columns: 2,
    gap: 'x2',
    cells: sixCells('gallery.media-grid-results'),
    status: 'ready',
    testID: 'gallery.media-grid-results',
  },
  // Three columns in the results column: every cell is under 179, so every one is a row card.
  threeColumns: {
    columns: 3,
    gap: 'pip',
    cells: sixCells('gallery.media-grid-three-columns'),
    status: 'ready',
    testID: 'gallery.media-grid-three-columns',
  },
  loading: {
    columns: 2,
    gap: 'pip',
    cells: [],
    status: 'loading',
    testID: 'gallery.media-grid-loading',
  },
  // Loading where the cells would be too narrow: row skeletons.
  loadingNarrow: {
    columns: 3,
    gap: 'pip',
    cells: [],
    status: 'loading',
    testID: 'gallery.media-grid-loading-narrow',
  },
  loadingMore: {
    columns: 2,
    gap: 'pip',
    cells: sixCells('gallery.media-grid-loading-more'),
    status: 'loadingMore',
    testID: 'gallery.media-grid-loading-more',
  },
  moreFailed: {
    columns: 2,
    gap: 'pip',
    cells: sixCells('gallery.media-grid-more-failed'),
    status: 'moreFailed',
    onRetryMore: press,
    testID: 'gallery.media-grid-more-failed',
  },
  empty: {
    columns: 2,
    gap: 'pip',
    cells: [],
    status: 'ready',
    empty: <EmptyState art="none" title="No offices match." />,
    testID: 'gallery.media-grid-empty',
  },
  // An office that knows nothing: its thumbnail and its row say so in words.
  allUnknown: {
    columns: 2,
    gap: 'pip',
    cells: [
      cellOf('allUnknown', `${OFFICE_FIXTURES.allUnknown.id}-a`, 'gallery.media-grid-all-unknown'),
      cellOf('allUnknown', `${OFFICE_FIXTURES.allUnknown.id}-b`, 'gallery.media-grid-all-unknown'),
    ],
    status: 'ready',
    testID: 'gallery.media-grid-all-unknown',
  },
  // A profile's posts: three columns of photos, 2 apart. A photo is a cell at every width.
  photosThree: {
    columns: 3,
    gap: 'pip',
    cells: photoCells(9),
    status: 'ready',
    testID: 'gallery.media-grid-photos-three',
  },
  // One small mark at most: more slides, or a video.
  photosMarked: {
    columns: 3,
    gap: 'pip',
    cells: photoCells(3).map((cell, at): PhotoCell => {
      const mark = MARKS[at];
      return mark === undefined ? cell : { ...cell, mark };
    }),
    status: 'ready',
    testID: 'gallery.media-grid-photos-marked',
  },
  photosTwo: {
    columns: 2,
    gap: 'pip',
    cells: photoCells(6),
    status: 'ready',
    testID: 'gallery.media-grid-photos-two',
  },
  // Explore at expanded: two columns in the results column, 8 apart.
  photosExpanded: {
    columns: 2,
    gap: 'x2',
    cells: photoCells(4),
    status: 'ready',
    testID: 'gallery.media-grid-photos-expanded',
  },
  // Offices and posts where cells are narrow: each office is its row card, each photo keeps its cell.
  mixedNarrow: {
    columns: 3,
    gap: 'pip',
    cells: [
      cellOf('known', `${OFFICE_FIXTURES.known.id}-a`, 'gallery.media-grid-mixed-narrow'),
      ...photoCells(3),
      cellOf('estimate', `${OFFICE_FIXTURES.estimate.id}-a`, 'gallery.media-grid-mixed-narrow'),
      ...photoCells(5).slice(3),
    ],
    status: 'ready',
    testID: 'gallery.media-grid-mixed-narrow',
  },
  // No BlurHash: each cell waits on the well.
  photoNoBlurhash: {
    columns: 2,
    gap: 'pip',
    cells: [photoOf(1, FIXTURE_PHOTO_9X16), photoOf(2, FIXTURE_PHOTO_9X16)],
    status: 'ready',
    testID: 'gallery.media-grid-photo-no-blurhash',
  },
  // A grid of photos that is fetched again waits in the shape of its cells.
  photosLoading: {
    columns: 3,
    gap: 'pip',
    cells: photoCells(9),
    status: 'loading',
    testID: 'gallery.media-grid-photos-loading',
  },
  // A profile's and Explore's pictures as one shape: squares close together, round at its corners.
  squares: {
    form: 'squares',
    columns: 3,
    cells: photoCells(9),
    status: 'ready',
    testID: 'gallery.media-grid-squares',
  },
  // A last row that is not full, and a canvas among the photos: the middle of it.
  squaresShortRow: {
    form: 'squares',
    columns: 3,
    cells: [
      cellOf('known', `${OFFICE_FIXTURES.known.id}-a`, 'gallery.media-grid-squares-short-row'),
      ...photoCells(4),
    ],
    status: 'ready',
    testID: 'gallery.media-grid-squares-short-row',
  },
  squaresLoading: {
    form: 'squares',
    columns: 3,
    cells: [],
    status: 'loading',
    testID: 'gallery.media-grid-squares-loading',
  },
  // Explore's grid under a pointer: each cell draws its inner outline. PREVIEW holds the state.
  hover: {
    columns: 2,
    gap: 'pip',
    cells: sixCells('gallery.media-grid-hover'),
    status: 'ready',
    testID: 'gallery.media-grid-hover',
  },
  // Explore's grid held down: each cell's content moves as a press moves it. PREVIEW holds the state.
  pressed: {
    columns: 2,
    gap: 'pip',
    cells: sixCells('gallery.media-grid-pressed'),
    status: 'ready',
    testID: 'gallery.media-grid-pressed',
  },
} as const satisfies Readonly<Record<string, MediaGridProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {
  hover: { hovered: true },
  pressed: { pressed: true },
};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
