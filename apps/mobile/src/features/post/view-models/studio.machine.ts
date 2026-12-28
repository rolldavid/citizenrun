import { assertNever, LIMITS } from '@citizenrun/shared';
import { isSlideSticker } from '@citizenrun/shared/slide';
import type {
  SlideBackgroundId,
  SlideBox,
  SlideFontId,
  SlideStickerId,
} from '@citizenrun/shared/slide';

import type { CreateMediaItem } from './create.types';
import { newStudioBox, readable, slideProblem, tidyBox } from './slide-draft';
import type { ChosenTag, SlideDraft, StudioBox, StudioSticker } from './slide-draft';

// SCR-create's editor as a pure reducer: the slides, the selection, typing, one undo and the notices.
// The items stay in the create machine; this one answers their new value.

export type StudioNotice = 'emptySlide' | 'slideLimit' | 'textFull' | 'linesFull';

export type StudioUi = {
  slideId: string | null; // the slide in view
  boxId: string | null; // the selected box, always one of the slide in view
  typingBoxId: string | null; // null, or the selected box
  positionOpen: boolean;
  arrivedId: string | null; // the sticker that was just put on the slide
  undo: { slideId: string; box: StudioBox; at: number } | null;
  notice: StudioNotice | null;
};

export const initialStudioUi: StudioUi = {
  slideId: null,
  boxId: null,
  typingBoxId: null,
  positionOpen: false,
  arrivedId: null,
  undo: null,
  notice: null,
};

export type StudioDoc = { media: readonly CreateMediaItem[]; ui: StudioUi };

export type StudioEvent =
  | { type: 'viewSlide'; id: string }
  | { type: 'moveSlide'; id: string; to: number }
  | { type: 'background'; background: SlideBackgroundId } // of the slide in view
  | { type: 'addBox'; id: string; font?: SlideFontId; scale?: number } // opens for typing
  | {
      type: 'addSticker';
      id: string;
      sticker: SlideStickerId;
      text: string;
      /** Where nothing stands yet, as shares of the slide, and how large; without it, near the middle. */
      at?: { x: number; y: number; scale: number };
      tag?: ChosenTag;
    }
  | { type: 'raiseBox'; id: string } // over the others of its slide
  | { type: 'selectBox'; id: string | null }
  | { type: 'changeBox'; id: string; patch: Partial<SlideBox> }
  | { type: 'removeBox'; id: string }
  | { type: 'startTyping'; id: string }
  | { type: 'endTyping' }
  | { type: 'undo' }
  | { type: 'togglePosition' }
  | { type: 'leaveEditor' } // the selection goes; the slide in view stays
  | { type: 'stopAt'; slideId: string; notice: StudioNotice }
  | { type: 'refit' } // the canvas changed its shape
  | { type: 'dismissNotice' }
  | { type: 'dismissUndo' };

/** Keeps a box on its canvas; the hook knows the ratio. */
export type FitBox = (box: StudioBox) => StudioBox;

const NO_WORDS: SlideDraft = { background: null, boxes: [] };
/** Where a new box goes when another stands in the middle: this much lower, until it is free. */
const STACK = { near: 0.05, step: 0.12, last: 0.9 };

function inserted<T>(list: readonly T[], at: number, item: T): T[] {
  return [...list.slice(0, at), item, ...list.slice(at)];
}

function draftOf(item: CreateMediaItem): SlideDraft {
  return item.slide ?? NO_WORDS;
}

/** The slide in view; null with a video or with nothing picked. */
export function slideInView(doc: StudioDoc): CreateMediaItem | null {
  const slides = doc.media.filter((item) => item.kind === 'photo');
  return slides.find((item) => item.id === doc.ui.slideId) ?? slides[0] ?? null;
}

function withBoxes(
  doc: StudioDoc,
  slideId: string,
  change: (boxes: readonly StudioBox[]) => readonly StudioBox[],
): StudioDoc {
  const media = doc.media.map((item) => {
    if (item.id !== slideId) return item;
    const draft = draftOf(item);
    return { ...item, slide: { ...draft, boxes: change(draft.boxes) } };
  });
  return { ...doc, media };
}

function withUi(doc: StudioDoc, ui: Partial<StudioUi>): StudioDoc {
  return { ...doc, ui: { ...doc.ui, ...ui } };
}

/** Closes the open box: trailing space goes, and a box with no words goes whole. */
function endTyping(doc: StudioDoc): StudioDoc {
  const { typingBoxId } = doc.ui;
  const slide = slideInView(doc);
  if (typingBoxId === null || slide === null) return doc;
  const box = draftOf(slide).boxes.find((other) => other.id === typingBoxId);
  const closed = withUi(doc, { typingBoxId: null });
  if (box === undefined) return closed;
  const text = box.text.trimEnd();
  if (text.trim() === '') {
    const without = withBoxes(closed, slide.id, (boxes) => boxes.filter((other) => other !== box));
    return withUi(without, { boxId: null, positionOpen: false });
  }
  if (text === box.text) return closed;
  return withBoxes(closed, slide.id, (boxes) =>
    boxes.map((other) => (other === box ? { ...box, text } : other)),
  );
}

function clearSelection(doc: StudioDoc): StudioDoc {
  return withUi(endTyping(doc), { boxId: null, positionOpen: false });
}

/** The middle of the slide, or a place under it where another box has the middle. */
function freePlace(boxes: readonly StudioBox[]): number {
  let y = 0.5;
  const taken = (at: number): boolean =>
    boxes.some((box) => Math.abs(box.y - at) < STACK.near && Math.abs(box.x - 0.5) < STACK.near);
  while (taken(y) && y < STACK.last) y += STACK.step;
  return y;
}

/** How many more texts, or more stickers, a slide holds. */
export function roomFor(kind: 'text' | 'sticker', boxes: readonly StudioBox[]): number {
  const stickers = boxes.filter(isSlideSticker).length;
  return kind === 'sticker'
    ? LIMITS.slideStickers - stickers
    : LIMITS.slideBoxes - (boxes.length - stickers);
}

function addBox(doc: StudioDoc, event: Extract<StudioEvent, { type: 'addBox' }>): StudioDoc {
  const ready = endTyping(doc);
  const slide = slideInView(ready);
  if (slide === null) return ready;
  const { background, boxes } = draftOf(slide);
  if (roomFor('text', boxes) <= 0) return ready;
  const box = newStudioBox(event.id, background, {
    y: freePlace(boxes),
    ...(event.font === undefined ? {} : { font: event.font }),
    ...(event.scale === undefined ? {} : { scale: event.scale }),
  });
  return withUi(
    withBoxes(ready, slide.id, (others) => [...others, box]),
    { boxId: box.id, typingBoxId: box.id, positionOpen: false },
  );
}

function addSticker(
  doc: StudioDoc,
  { id, sticker, text, at, tag }: Extract<StudioEvent, { type: 'addSticker' }>,
): StudioDoc {
  const ready = endTyping(doc);
  const slide = slideInView(ready);
  if (slide === null) return ready;
  const { boxes } = draftOf(slide);
  if (roomFor('sticker', boxes) <= 0) return ready;
  const place = { ...(at ?? { x: 0.5, y: freePlace(boxes), scale: 1 }), rotation: 0 };
  const box: StudioSticker = { id, sticker, text, ...place, ...(tag === undefined ? {} : { tag }) };
  return withUi(
    withBoxes(ready, slide.id, (others) => [...others, tidyBox(box)]),
    { boxId: id, typingBoxId: null, positionOpen: false, arrivedId: id },
  );
}

function raiseBox(doc: StudioDoc, id: string): StudioDoc {
  const slide = slideInView(doc);
  const boxes = slide === null ? [] : draftOf(slide).boxes;
  const box = boxes.find((other) => other.id === id);
  if (slide === null || box === undefined || boxes.at(-1) === box) return doc;
  return withBoxes(doc, slide.id, (others) => [...others.filter((other) => other !== box), box]);
}

/** The new value of a box: a sticker takes a place, a size and a turn, and nothing else. */
function patched(box: StudioBox, patch: Partial<SlideBox>): StudioBox {
  if (!isSlideSticker(box)) return { ...box, ...patch, id: box.id };
  const { x = box.x, y = box.y, scale = box.scale, rotation = box.rotation } = patch;
  return { ...box, x, y, scale, rotation };
}

function changeBox(
  doc: StudioDoc,
  { id, patch }: Extract<StudioEvent, { type: 'changeBox' }>,
  fit: FitBox,
): StudioDoc {
  const slide = slideInView(doc);
  if (slide === null) return doc;
  const draft = draftOf(slide);
  const box = draft.boxes.find((other) => other.id === id);
  if (box === undefined) return doc;
  const replaced = (next: StudioBox) => draft.boxes.map((other) => (other === box ? next : other));
  if (patch.text !== undefined && !isSlideSticker(box)) {
    // Words past a limit are refused whole, never cut.
    const problem = slideProblem({ ...draft, boxes: replaced({ ...box, text: patch.text }) });
    if (problem === 'textFull' || problem === 'linesFull') return withUi(doc, { notice: problem });
  }
  const next = readable(tidyBox(patched(box, patch)), draft.background);
  const sized = (['text', 'font', 'scale', 'wrap'] as const).some(
    (key) => patch[key] !== undefined,
  );
  return withBoxes(doc, slide.id, () => replaced(sized ? tidyBox(fit(next)) : next));
}

function removeBox(doc: StudioDoc, id: string): StudioDoc {
  const slide = slideInView(doc);
  const boxes = slide === null ? [] : draftOf(slide).boxes;
  const at = boxes.findIndex((box) => box.id === id);
  const box = boxes[at];
  if (slide === null || box === undefined) return doc;
  const without = withBoxes(doc, slide.id, (others) => others.filter((other) => other !== box));
  const undo = box.text.trim() === '' ? null : { slideId: slide.id, box, at };
  return withUi(without, { boxId: null, typingBoxId: null, positionOpen: false, undo });
}

function undo(doc: StudioDoc): StudioDoc {
  const last = doc.ui.undo;
  const slide = doc.media.find((item) => item.id === last?.slideId);
  const done = withUi(endTyping(doc), { undo: null });
  if (last === null || slide === undefined) return done;
  const { background, boxes } = draftOf(slide);
  if (roomFor(isSlideSticker(last.box) ? 'sticker' : 'text', boxes) <= 0) return done;
  const box = readable(last.box, background); // the background may have changed since
  const back = withBoxes(done, slide.id, (others) => inserted(others, last.at, box));
  return withUi(back, { slideId: slide.id, boxId: box.id, typingBoxId: null });
}

function moveSlide(doc: StudioDoc, id: string, to: number): StudioDoc {
  const from = doc.media.findIndex((item) => item.id === id);
  const item = doc.media[from];
  const place = Math.min(Math.max(0, Math.trunc(to)), doc.media.length - 1);
  if (item === undefined || place === from) return doc;
  const media = doc.media.filter((other) => other !== item);
  return { ...doc, media: inserted(media, place, item) };
}

function background(doc: StudioDoc, id: SlideBackgroundId): StudioDoc {
  const slide = slideInView(doc);
  // A photo has no background behind it.
  if (slide === null || draftOf(slide).background === null) return doc;
  const boxes = draftOf(slide).boxes.map((box) => readable(box, id));
  return {
    ...doc,
    media: doc.media.map((item) =>
      item === slide ? { ...item, slide: { background: id, boxes } } : item,
    ),
  };
}

function refitSlide(item: CreateMediaItem, fit: FitBox): CreateMediaItem {
  if (item.slide == null) return item;
  const { boxes } = item.slide;
  const fitted = boxes.map((box) => {
    const next = fit(box);
    return next === box ? box : tidyBox(next);
  });
  if (fitted.every((box, index) => box === boxes[index])) return item;
  return { ...item, slide: { ...item.slide, boxes: fitted } };
}

function refit(doc: StudioDoc, fit: FitBox): StudioDoc {
  const media = doc.media.map((item) => refitSlide(item, fit));
  return media.every((item, index) => item === doc.media[index]) ? doc : { ...doc, media };
}

export function studioReducer(doc: StudioDoc, event: StudioEvent, fit: FitBox): StudioDoc {
  switch (event.type) {
    case 'viewSlide':
      if (!doc.media.some((item) => item.id === event.id)) return doc;
      return withUi(clearSelection(doc), { slideId: event.id, arrivedId: null });
    case 'moveSlide':
      return moveSlide(doc, event.id, event.to);
    case 'background':
      return background(doc, event.background);
    case 'addBox':
      return addBox(doc, event);
    case 'addSticker':
      return addSticker(doc, event);
    case 'raiseBox':
      return raiseBox(doc, event.id);
    case 'selectBox': {
      if (event.id === null) return clearSelection(doc);
      const ready = doc.ui.typingBoxId === event.id ? doc : endTyping(doc);
      const slide = slideInView(ready);
      if (slide === null || !draftOf(slide).boxes.some((box) => box.id === event.id)) return ready;
      return withUi(ready, { boxId: event.id });
    }
    case 'changeBox':
      return changeBox(doc, event, fit);
    case 'removeBox':
      return removeBox(doc, event.id);
    case 'startTyping': {
      const selected = studioReducer(doc, { type: 'selectBox', id: event.id }, fit);
      const slide = slideInView(selected);
      const box =
        slide === null ? undefined : draftOf(slide).boxes.find(({ id }) => id === event.id);
      // A sticker says what it says.
      if (box === undefined || isSlideSticker(box)) return selected;
      return withUi(selected, { typingBoxId: event.id, positionOpen: false });
    }
    case 'endTyping':
      return endTyping(doc);
    case 'undo':
      return undo(doc);
    case 'togglePosition':
      return withUi(doc, { positionOpen: !doc.ui.positionOpen && doc.ui.boxId !== null });
    case 'leaveEditor':
      return withUi(clearSelection(doc), { arrivedId: null });
    case 'stopAt':
      return withUi(clearSelection(doc), {
        slideId: event.slideId,
        notice: event.notice,
        arrivedId: null,
      });
    case 'refit':
      return refit(doc, fit);
    case 'dismissNotice':
      return withUi(doc, { notice: null });
    case 'dismissUndo':
      return withUi(doc, { undo: null });
    default:
      return assertNever(event);
  }
}

/** The selection after the items changed outside the editor: a pick, a removal, a discard. */
export function followMedia(
  ui: StudioUi,
  before: readonly CreateMediaItem[],
  after: readonly CreateMediaItem[],
): StudioUi {
  if (before === after) return ui;
  if (after.length === 0) return initialStudioUi;
  const known = new Set(before.map((item) => item.id));
  const added = after.find((item) => !known.has(item.id));
  const none = { boxId: null, typingBoxId: null, positionOpen: false };
  if (added !== undefined) return { ...ui, ...none, slideId: added.id };
  if (after.some((item) => item.id === ui.slideId)) return ui;
  // The slide in view was removed: the one that took its place, or the last.
  const place = before.findIndex((item) => item.id === ui.slideId);
  const next = after[Math.min(Math.max(0, place), after.length - 1)];
  return { ...ui, ...none, slideId: next?.id ?? null };
}
