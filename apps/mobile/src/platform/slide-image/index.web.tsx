import { SLIDE_FONTS } from '@citizenrun/shared/slide';
import type { SlideDesign, SlideFontId } from '@citizenrun/shared/slide';

import { offerCanvas, withdrawCanvas } from '../upload/web-photo';
import { cssFont, paintSlide } from './paint';
import type { SlideImage, SlideImageModule, SlideImageOutcome } from './types';

// PM-slide-image on the web: the slide is painted on a canvas and handed on as it is to
// upload.preparePhoto, which encodes it like any photo, once. The layout, its width tables and the faces load on
// demand, so no page that only reads posts loads them.

const FAILED: SlideImageOutcome = { kind: 'failed' };
/** Any size: a face is loaded whole. */
const LOAD_SIZE = 72;

const faces = new Map<SlideFontId, Promise<void>>();

function loadFace(font: SlideFontId): Promise<void> {
  const known = faces.get(font);
  if (known !== undefined) return known;
  const load = async (): Promise<void> => {
    try {
      // The page's own style sheet declares the interface's face; the others are declared here.
      if (font !== 'jakarta-bold') {
        const { family, weight, url } = SLIDE_FONTS[font];
        const face = new FontFace(family, `url(${url}) format("woff2")`, {
          weight: String(weight),
        });
        await face.load();
        document.fonts.add(face);
      }
      await document.fonts.load(cssFont(font, LOAD_SIZE));
    } catch {
      // Drawn in the next face of the list; another try may load it.
      faces.delete(font);
    }
  };
  const loading = load();
  faces.set(font, loading);
  return loading;
}

async function loadFonts(fonts: readonly SlideFontId[]): Promise<void> {
  await Promise.all([...new Set(fonts)].map(loadFace));
}

async function photoOf(uri: string): Promise<ImageBitmap> {
  return createImageBitmap(await (await fetch(uri)).blob());
}

async function draw(design: SlideDesign, photoUri: string | null): Promise<SlideImageOutcome> {
  try {
    const kit = await import('@citizenrun/cards/slide');
    await loadFonts(design.boxes.map((box) => box.font));
    const { width, height } = kit.slideSize(design.ratio);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (ctx === null) return FAILED;
    const source = photoUri === null ? null : await photoOf(photoUri);
    const photo = source === null ? null : { source, width: source.width, height: source.height };
    paintSlide(ctx, design, photo, kit);
    source?.close();
    return { kind: 'ready', image: { uri: offerCanvas(canvas), width, height } };
  } catch {
    return FAILED;
  }
}

let last: Promise<unknown> = Promise.resolve();

export const slideImage: SlideImageModule = {
  loadFonts,
  render: (design, photoUri) => {
    const next = last.then(() => draw(design, photoUri));
    last = next;
    return next;
  },
  release: (image: SlideImage) => {
    withdrawCanvas(image.uri);
  },
  lift: () => 0,
  Host: () => null,
};

export type * from './types';
