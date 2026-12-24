import { assertNever, LIMITS } from '@citizenrun/shared';
import { repairBox } from '@citizenrun/shared/slide';
import type { SlideBackgroundId, SlideBox, SlideFontId } from '@citizenrun/shared/slide';

import type { CreateMediaItem } from './create.types';
import { newStudioBox, slideProblem, tidyBox } from './slide-draft';
import type { SlideDraft, StudioBox } from './slide-draft';

// SCR-create's editor as a pure reducer: the slides, the selection, typing, one undo and the notices.
// The items stay in the create machine; this one answers their new value.

export type StudioNotice = 'emptySlide' | 'slideLimit' | 'textFull' | 'linesFull';

export type StudioUi = {
  slideId: string | null; // the slide in view
  boxId: string | null; // the selected box, always one of the slide in view
  typingBoxId: string | null; // null, or the selected box
  positionOpen: boolean;
  undo: { slideId: string; box: StudioBox; at: number } | null;
  notice: StudioNotice | null;
};

export const initialStudioUi: StudioUi = {
  slideId: null,
  boxId: null,
  typingBoxId: null,
  positionOpen: false,
  undo: null,
  notice: null,
};

export type StudioDoc = { media: readonly CreateMediaItem[]; ui: StudioUi };

export type StudioEvent =
  | { type: 'viewSlide'; id: string }
  | { type: 'moveSlide'; id: string; to: number }
  | { type: 'background'; background: SlideBackgroundId } // of the slide in view
  | { type: 'addBox'; id: string; font?: SlideFontId; scale?: number } // opens for typing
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

function addBox(doc: StudioDoc, event: Extract<StudioEvent, { type: 'addBox' }>): StudioDoc {
  const ready = endTyping(doc);
  const slide = slideInView(ready);
  if (slide === null) return ready;
  const { background, boxes } = draftOf(slide);
  if (boxes.length >= LIMITS.slideBoxes) return ready;
  let y = 0.5;
  const taken = (at: number): boolean =>
    boxes.some((box) => Math.abs(box.y - at) < STACK.near && Math.abs(box.x - 0.5) < STACK.near);
  while (taken(y) && y < STACK.last) y += STACK.step;
  const box = newStudioBox(event.id, background, {
    y,
    ...(event.font === undefined ? {} : { font: event.font }),
    ...(event.scale === undefined ? {} : { scale: event.scale }),
  });
  return withUi(
    withBoxes(ready, slide.id, (others) => [...others, box]),
    { boxId: box.id, typingBoxId: box.id, positionOpen: false },
  );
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
  if (patch.text !== undefined) {
    // Words past a limit are refused whole, never cut.
    const problem = slideProblem({ ...draft, boxes: replaced({ ...box, text: patch.text }) });
    if (problem === 'textFull' || problem === 'linesFull') return withUi(doc, { notice: problem });
  }
  const next = repairBox(tidyBox({ ...box, ...patch, id }), draft.background);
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
  if (boxes.length >= LIMITS.slideBoxes) return done;
  const box = repairBox(last.box, background); // the background may have changed since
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
  const boxes = draftOf(slide).boxes.map((box) => repairBox(box, id));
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
      return withUi(clearSelection(doc), { slideId: event.id });
    case 'moveSlide':
      return moveSlide(doc, event.id, event.to);
    case 'background':
      return background(doc, event.background);
    case 'addBox':
      return addBox(doc, event);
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
      if (selected.ui.boxId !== event.id) return selected;
      return withUi(selected, { typingBoxId: event.id, positionOpen: false });
    }
    case 'endTyping':
      return endTyping(doc);
    case 'undo':
      return undo(doc);
    case 'togglePosition':
      return withUi(doc, { positionOpen: !doc.ui.positionOpen && doc.ui.boxId !== null });
    case 'leaveEditor':
      return clearSelection(doc);
    case 'stopAt':
      return withUi(clearSelection(doc), { slideId: event.slideId, notice: event.notice });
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
