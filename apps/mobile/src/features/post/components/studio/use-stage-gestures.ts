import { SLIDE, snapSized, STUDIO_FIT, STUDIO_SCALE } from '@citizenrun/cards/slide';
import { SLIDE_WRAP } from '@citizenrun/shared/slide';
import type { SlideBox } from '@citizenrun/shared/slide';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  PointerType,
  usePanGesture,
  useSimultaneousGestures,
  useTapGesture,
} from 'react-native-gesture-handler';
import type { ComposedGesture, TouchData } from 'react-native-gesture-handler';
import { useSharedValue } from 'react-native-reanimated';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';

import { moveView, zoomView } from '@/ui/components/cropper-geometry';
import type { CropFrame, CropImage, CropView } from '@/ui/components/cropper-geometry';
import { playHaptic } from '@/ui/haptic';
import { motion } from '@/ui/motion';
import { size } from '@/ui/tokens';

import { awayFrom, hitAt, onBox, pullCorner, turned } from './box-geometry';
import type { BoxPlace, CornerName, Hit } from './box-geometry';
import type { HeldBox, LivePhoto } from './live-box';
import { carried, fingersOf, spreadOf, turnedBy, turnOf } from './two-fingers';
import type { Fingers } from './two-fingers';

// What a hand does on the stage of the post studio: one surface takes every press and drag, by one
// finger or by two, and asks the geometry what stands under it. A gesture moves shared values; the
// view-model hears of a box or of a crop once, when the last finger leaves.

/** How far a finger or the pointer goes before a press is a drag. */
const DRAG_FROM = 4;
const HALF_TURN = 180;
/** How far beside the last box two fingers still take it while a photo stands under them. */
const BESIDE = 96;
/** A box is let go a hair under the most it may be tall, so that keeping it on its slide changes nothing. */
const FITS = STUDIO_FIT * 0.999;
/** The least a line is wide when a side is pulled in, in canvas units. */
const LEAST_WRAP = 120;
/** How long a wheel rests before what it did is kept. */
const WHEEL_REST_MS = 160;
/** How far one notch of a wheel enlarges: a share of what is there for each point it reports. */
const WHEEL = 0.0025;
/** The most one report of a wheel changes: a notch of a mouse reports a hundred points. */
const WHEEL_MOST = 60;

/** A box as a gesture reads it: where it stands, and what its size is made of. */
export type StageBox = {
  place: BoxPlace;
  scale: number;
  /** The width its lines may take; null for a sticker, which has no lines to set. */
  wrap: number | null;
  /** The size of its words and the room round them at scale 1, in canvas units. */
  units: { width: number; height: number };
  /** It has several lines, which a side of it sets anew. */
  sides: boolean;
};

/** What the stage shows of the gesture under way. */
export type StageShown = {
  phase: 'idle' | 'moving' | 'sizing' | 'turning' | 'placing';
  /** The lines the box is on, in canvas units. */
  guideX: number | null;
  guideY: number | null;
  /** The angle of the box while it is turned; null while it is not. */
  degrees: number | null;
  /** It is upright, on its side or half way: a line through it says so. */
  turnSnapped: boolean;
  /** The hand is a finger, which covers what it holds. */
  touch: boolean;
  /** The bin a finger may drop the box on, and whether it is over it. */
  bin: boolean;
  overBin: boolean;
};

export const NOTHING_SHOWN: StageShown = {
  phase: 'idle',
  guideX: null,
  guideY: null,
  degrees: null,
  turnSnapped: false,
  touch: false,
  bin: false,
  overBin: false,
};

/** A box whose words are laid out anew while its width or its size changes. */
export type BoxDraft = { id: string; scale: number; wrap: number };

type Grab = {
  kind: 'move' | 'corner' | 'side' | 'turn' | 'photo' | 'none';
  corner: CornerName;
  box: StageBox | null;
  /** Where the hand went down. */
  x: number;
  y: number;
  /** The direction from the box's centre to that point, in degrees. */
  angle: number;
  touch: boolean;
  view: CropView;
};

/** Two fingers that hold one thing, and what had been done to it when the second came down. */
type Pair = {
  ids: readonly [number, number];
  from: Fingers;
  last: Fingers;
  held: Grab;
  /** They are on the box, which scales and turns round them. */
  pivots: boolean;
  begun: boolean;
  grown: number;
  twisted: number;
  x: number;
  y: number;
  view: CropView;
};

export type StagePress = {
  boxId: string | null;
  wasSelected: boolean;
  touch: boolean;
  x: number;
  y: number;
  /** When it was, in milliseconds. */
  at: number;
};

export type StageGestureInput = {
  /** False while a box is typed in, but for the press that ends it, and while nothing may change. */
  enabled: boolean;
  pressable: boolean;
  boxes: readonly StageBox[];
  selectedId: string | null;
  /** The canvas on the stage, in points. */
  canvas: { left: number; top: number; width: number; height: number };
  /** Points to a canvas unit. */
  unit: number;
  bin: { x: number; y: number };
  live: HeldBox;
  photo: { live: LivePhoto; image: CropImage; frame: CropFrame; view: CropView } | null;
  onPress: (press: StagePress) => void;
  /** A hand took a box: a pointer chooses it with that, and a finger only holds it. */
  onTake: (id: string, touch: boolean) => void;
  onBoxChange: (id: string, patch: Partial<SlideBox>) => void;
  onRemoveBox: (id: string) => void;
  onPlace: (view: CropView) => void;
  /** A box was let go: the keyboard's focus belongs on it. */
  onRelease: (id: string, touch: boolean) => void;
  /** The words of a box are to be laid out at another size or width while the hand is on it. */
  onDraft: (draft: BoxDraft | null) => void;
};

function within(value: number, least: number, most: number): number {
  'worklet';
  return Math.min(Math.max(value, least), most);
}

/**
 * Where the boxes stand. It is written out here because the compiler lifts a callback that needs
 * nothing of its component out of the worklet that calls it, and a phone ends the app over that.
 */
function placesOf(boxes: readonly StageBox[]): BoxPlace[] {
  'worklet';
  return boxes.map((box) => box.place);
}

export type StageGestures = {
  gesture: ComposedGesture;
  shown: StageShown;
  /** What a pointer would take at a point of the stage. */
  look: (x: number, y: number) => Hit;
  /** A wheel or a trackpad's pinch over a point; false where it has nothing to size. */
  wheel: (x: number, y: number, deltaY: number) => boolean;
};

export function useStageGestures(input: StageGestureInput): StageGestures {
  const { enabled, pressable, boxes, selectedId, canvas, unit, bin, live, photo } = input;
  const { onPress, onTake, onBoxChange, onRemoveBox, onPlace, onRelease, onDraft } = input;
  const [shown, setShown] = useState<StageShown>(NOTHING_SHOWN);
  // Each release: the values of the hand are let go once the view-model's own are drawn.
  const [released, setReleased] = useState(0);

  const grab = useSharedValue<Grab | null>(null);
  /** The gestures that are under way, and the count of all there were. */
  const hands = useSharedValue(0);
  const session = useSharedValue(0);
  // What the hand has done to the box so far.
  const movedX = useSharedValue(0);
  const movedY = useSharedValue(0);
  const grown = useSharedValue(1);
  const twisted = useSharedValue(0);
  // What the gestures had counted when they joined: a box starts from where it stands, not from
  // where the hand has gone while the gesture was not one yet.
  const fromX = useSharedValue(0);
  const fromY = useSharedValue(0);
  /** Two fingers that hold something. */
  const pair = useSharedValue<Pair | null>(null);
  /** Two fingers took something, and one of them may be on it still. */
  const lasts = useSharedValue(false);
  /** There were two fingers since the first came down: what they did is no press. */
  const spreads = useSharedValue(false);
  /** Two fingers moved what one finger goes on with: its way is counted from here. */
  const rebased = useSharedValue(false);
  const wrap = useSharedValue<number>(SLIDE_WRAP.default);
  const overBin = useSharedValue(false);
  /** The box was turned far enough to be meant. */
  const swung = useSharedValue(false);
  /** What the box is held by, so that a finger feels each line once as the box comes to it. */
  const felt = useSharedValue('');
  // What the other thread was last told, so that it hears of a change and not of every frame.
  const told = useSharedValue('');
  const pressed = useSharedValue<Omit<StagePress, 'x' | 'y' | 'at'> | null>(null);

  const photoLive = photo?.live ?? null;
  useEffect(() => {
    if (released === 0) return;
    scheduleOnUI((at: number) => {
      'worklet';
      if (hands.get() > 0 || session.get() !== at) return;
      live.id.set(null);
      photoLive?.held.set(false);
    }, released);
  }, [hands, live, photoLive, released, session]);

  const feel = useCallback((): void => {
    playHaptic('selection');
  }, []);

  const finishBox = useCallback(
    (
      id: string,
      at: { x: number; y: number; turn: number; scale: number; wrap: number | null },
      { dropped, touch }: { dropped: boolean; touch: boolean },
      ended: number,
    ): void => {
      if (dropped) {
        playHaptic('light');
        onRemoveBox(id);
      } else {
        onBoxChange(id, {
          x: (at.x - canvas.left) / canvas.width,
          y: (at.y - canvas.top) / canvas.height,
          rotation: at.turn,
          scale: at.scale,
          ...(at.wrap === null ? {} : { wrap: at.wrap }),
        });
        onRelease(id, touch);
      }
      onDraft(null);
      setShown(NOTHING_SHOWN);
      setReleased(ended);
    },
    [
      canvas.height,
      canvas.left,
      canvas.top,
      canvas.width,
      onBoxChange,
      onDraft,
      onRelease,
      onRemoveBox,
    ],
  );
  const finishPhoto = useCallback(
    (view: CropView, ended: number): void => {
      onPlace(view);
      setShown(NOTHING_SHOWN);
      setReleased(ended);
    },
    [onPlace],
  );

  const stage = { width: canvas.width / unit, height: canvas.height / unit };

  const selectedBox = boxes.find((box) => box.place.id === selectedId) ?? null;
  const pointed =
    selectedBox === null
      ? null
      : { place: selectedBox.place, sides: selectedBox.wrap !== null && selectedBox.sides };

  /** Remembers what stands under a hand that comes down. */
  const take = (x: number, y: number, touch: boolean): Grab => {
    'worklet';
    const hit = hitAt(x, y, placesOf(boxes), touch ? null : pointed);
    const view = photo === null ? { zoom: 1, offsetX: 0, offsetY: 0 } : photo.view;
    const held = (kind: Grab['kind'], box: StageBox | null, corner: CornerName = 'se'): Grab => {
      'worklet';
      const dx = box === null ? 0 : x - box.place.x;
      const dy = box === null ? 0 : y - box.place.y;
      const angle = (Math.atan2(dy, dx) * HALF_TURN) / Math.PI;
      return { kind, corner, box, x, y, angle, touch, view };
    };
    switch (hit.kind) {
      case 'corner':
      case 'turn':
        return held(hit.kind, selectedBox, hit.name);
      case 'side':
        return held('side', selectedBox);
      case 'box':
        return held('move', boxes.find((box) => box.place.id === hit.id) ?? null);
      case 'ground':
        return held(photo === null ? 'none' : 'photo', null);
    }
  };

  const show = (next: StageShown): void => {
    'worklet';
    const key = `${next.phase}/${String(next.guideX)}/${String(next.guideY)}/${String(next.degrees)}/${String(next.turnSnapped)}/${String(next.bin)}/${String(next.overBin)}`;
    if (told.get() === key) return;
    told.set(key);
    scheduleOnRN(setShown, next);
  };

  /** How small and how large a box may be made: its words stay in their lines all the way. */
  const rangeOf = (box: StageBox): { min: number; max: number } => {
    'worklet';
    const fits = (stage.height * FITS) / box.units.height;
    const least =
      box.wrap === null
        ? STUDIO_SCALE.min
        : Math.max(STUDIO_SCALE.min, (box.scale * SLIDE_WRAP.min) / box.wrap);
    const most =
      box.wrap === null
        ? STUDIO_SCALE.max
        : Math.min(STUDIO_SCALE.max, (box.scale * SLIDE_WRAP.max) / box.wrap);
    return { min: least, max: Math.max(Math.min(most, fits), least) };
  };
  /** The size of a box, and the width of its lines, which grow as one. */
  const sizeTo = (box: StageBox, scale: number): void => {
    'worklet';
    live.scale.set(scale);
    if (box.wrap !== null) wrap.set(box.wrap * (scale / box.scale));
  };
  const feelNew = (held: string): void => {
    'worklet';
    if (held !== '' && held !== felt.get()) scheduleOnRN(feel);
    felt.set(held);
  };

  /** Draws the box where the hand has it: its place, its size and its turn are worked out as one. */
  const drawBox = (
    held: Grab,
    moved: { x: number; y: number },
    /** Where the hand is, which is what the bin asks. */
    hand: { x: number; y: number },
  ): void => {
    'worklet';
    const { box, kind, touch } = held;
    if (box === null) return;
    const { place } = box;
    if (kind === 'side') {
      if (box.wrap === null) return;
      const axis = turned(1, 0, place.turn);
      const out = (held.x - place.x) * axis.x + (held.y - place.y) * axis.y < 0 ? -1 : 1;
      const pulled = (out * (moved.x * axis.x + moved.y * axis.y)) / unit;
      const words = box.units.width * box.scale - 2 * SLIDE.padding.x * box.scale;
      const next = within(
        words + 2 * pulled,
        Math.max(LEAST_WRAP, SLIDE_WRAP.min),
        Math.max(SLIDE_WRAP.default, box.wrap),
      );
      if (Math.round(next) !== Math.round(wrap.get())) {
        scheduleOnRN(onDraft, { id: place.id, scale: box.scale, wrap: next });
      }
      wrap.set(next);
      show({ ...NOTHING_SHOWN, phase: 'sizing' });
      return;
    }
    if (kind === 'corner') {
      const words = {
        width: place.width - 2 * size.studioFrameGap,
        height: place.height - 2 * size.studioFrameGap,
      };
      const from = { x: place.x, y: place.y, turn: place.turn, scale: box.scale };
      const next = pullCorner(from, words, held.corner, moved.x, moved.y, rangeOf(box));
      sizeTo(box, next.scale);
      live.x.set(next.x);
      live.y.set(next.y);
      show({ ...NOTHING_SHOWN, phase: 'sizing' });
      return;
    }
    const range = rangeOf(box);
    const nextScale = within(box.scale * grown.get(), range.min, range.max);
    sizeTo(box, nextScale);
    const turns = twisted.get() !== 0;
    const turn = turnOf(place.turn, twisted.get(), swung.get());
    swung.set(turn.swung);
    live.turn.set(turn.rotation);
    if (kind === 'turn') {
      show({
        ...NOTHING_SHOWN,
        phase: 'turning',
        degrees: Math.round(turn.rotation),
        turnSnapped: turn.snapped,
      });
      return;
    }
    const x = place.x + moved.x;
    const y = place.y + moved.y;
    const over = touch && Math.hypot(hand.x - bin.x, hand.y - bin.y) < size.target;
    const at = snapSized(
      {
        width: box.units.width * nextScale,
        height: box.units.height * nextScale,
        rotation: turn.rotation,
      },
      (x - canvas.left) / canvas.width,
      (y - canvas.top) / canvas.height,
      stage,
    );
    live.x.set(canvas.left + at.x * canvas.width);
    live.y.set(canvas.top + at.y * canvas.height);
    if (over !== overBin.get()) live.settleSink(over ? 1 : 0, 'snap');
    overBin.set(over);
    const { x: down, y: across } = at.guides;
    const held45 = turn.snapped ? turn.rotation : null;
    if (over) feelNew('bin');
    else if (down === null && across === null && held45 === null) feelNew('');
    else feelNew(`${String(down)}/${String(across)}/${String(held45)}`);
    show({
      phase: 'moving',
      guideX: over ? null : at.guides.x,
      guideY: over ? null : at.guides.y,
      degrees: turns ? Math.round(turn.rotation) : null,
      turnSnapped: turn.snapped && !over,
      touch,
      bin: touch,
      overBin: over,
    });
  };

  /** One more gesture is under way on what the hand holds. */
  const start = (held: Grab, lifts = true): void => {
    'worklet';
    const under = hands.get();
    hands.set(under + 1);
    // A second gesture joins what the first one holds, unless that is nothing.
    if (under > 0 && grab.get()?.kind !== 'none') return;
    session.set(session.get() + 1);
    grab.set(held);
    movedX.set(0);
    movedY.set(0);
    grown.set(1);
    twisted.set(0);
    overBin.set(false);
    swung.set(false);
    felt.set('');
    told.set('');
    const { box } = held;
    if (box !== null) {
      live.x.set(box.place.x);
      live.y.set(box.place.y);
      live.turn.set(box.place.turn);
      live.scale.set(box.scale);
      wrap.set(box.wrap ?? SLIDE_WRAP.default);
      live.last.set(box.place.id);
      live.binX.set(bin.x);
      live.binY.set(bin.y);
      live.settleSink(0, 'snap');
      // Under a finger it comes up a little; a pointer has its frame round it.
      if (lifts && held.touch && held.kind === 'move') live.settleLift(motion.scale.lift, 'snap');
      live.id.set(box.place.id);
      scheduleOnRN(onTake, box.place.id, held.touch);
    } else if (held.kind === 'photo' && photo !== null) {
      photo.live.zoom.set(held.view.zoom);
      photo.live.x.set(held.view.offsetX);
      photo.live.y.set(held.view.offsetY);
      photo.live.held.set(true);
    }
  };
  /** One gesture fewer: the last to end writes what was done. */
  const stop = (): void => {
    'worklet';
    if (hands.get() === 0) return;
    hands.set(hands.get() - 1);
    const held = grab.get();
    if (hands.get() > 0 || held === null) return;
    grab.set(null);
    live.settleLift(1, 'standard');
    if (held.box !== null) {
      scheduleOnRN(
        finishBox,
        held.box.place.id,
        {
          x: live.x.get(),
          y: live.y.get(),
          turn: live.turn.get(),
          scale: live.scale.get(),
          wrap: held.box.wrap === null ? null : wrap.get(),
        },
        { dropped: overBin.get(), touch: held.touch },
        session.get(),
      );
    } else if (held.kind === 'photo' && photo !== null) {
      scheduleOnRN(
        finishPhoto,
        { zoom: photo.live.zoom.get(), offsetX: photo.live.x.get(), offsetY: photo.live.y.get() },
        session.get(),
      );
    }
  };

  /**
   * Two fingers act on the box they are on, else on the one that was last in the hand, though they
   * land beside it; over a photo they must land near it, or the photo is what they enlarge.
   */
  const takeTwo = (one: TouchData, other: TouchData): { held: Grab; pivots: boolean } => {
    'worklet';
    const { x, y } = fingersOf(one, other);
    const held = grab.get();
    if (hands.get() > 0 && held !== null && held.kind !== 'none') {
      const { box } = held;
      return { held, pivots: box !== null && onBox(x, y, box.place) };
    }
    const between = take(x, y, true);
    if (between.kind === 'move') return { held: between, pivots: true };
    const first = take(one.x, one.y, true);
    const under = first.kind === 'move' ? first : take(other.x, other.y, true);
    if (under.kind === 'move')
      return { held: { ...between, kind: 'move', box: under.box }, pivots: true };
    // Before anything was held it is the one on top.
    const last = boxes.find((box) => box.place.id === live.last.get()) ?? boxes.at(-1);
    if (last === undefined) return { held: between, pivots: false };
    if (between.kind === 'photo' && awayFrom(x, y, last.place) > BESIDE) {
      return { held: between, pivots: false };
    }
    return { held: { ...between, kind: 'move', box: last }, pivots: false };
  };
  /** The second finger came down: everything is measured from here. */
  const join = (one: TouchData, other: TouchData): void => {
    'worklet';
    // Two fingers are no press, though they never move.
    spreads.set(true);
    const { held, pivots } = takeTwo(one, other);
    if (held.kind !== 'move' && held.kind !== 'photo') return;
    if (hands.get() === 0) grab.set(held);
    const now = fingersOf(one, other);
    pair.set({
      ids: [one.id, other.id],
      from: now,
      last: now,
      held,
      pivots,
      begun: false,
      grown: 1,
      twisted: 0,
      x: 0,
      y: 0,
      view: held.view,
    });
  };
  /** The fingers moved: what they hold follows them, one to one. */
  const spread = (touches: readonly TouchData[]): void => {
    'worklet';
    const before = pair.get();
    if (before === null) return;
    const one = touches.find((touch) => touch.id === before.ids[0]);
    const other = touches.find((touch) => touch.id === before.ids[1]);
    if (one === undefined || other === undefined) return;
    let at = before;
    if (!at.begun) {
      if (!lasts.get()) {
        start(at.held, false);
        lasts.set(true);
      }
      // Between two fingers it is as large as they make it, and no larger.
      live.settleLift(1, 'snap');
      // What a first finger had done by now stays done.
      at = {
        ...at,
        begun: true,
        grown: grown.get(),
        twisted: twisted.get(),
        x: movedX.get(),
        y: movedY.get(),
        view:
          photo === null
            ? at.view
            : {
                zoom: photo.live.zoom.get(),
                offsetX: photo.live.x.get(),
                offsetY: photo.live.y.get(),
              },
      };
      spreads.set(true);
    }
    const now = fingersOf(one, other);
    const by = spreadOf(at.from, now);
    const { box, kind } = at.held;
    if (kind === 'photo' && photo !== null) {
      const zoomed = zoomView(at.view, at.view.zoom * by.scale, photo.image, photo.frame);
      const k = zoomed.zoom / at.view.zoom;
      const middle = { x: canvas.left + canvas.width / 2, y: canvas.top + canvas.height / 2 };
      const next = moveView(
        zoomed,
        by.to.x - middle.x - (by.from.x - middle.x) * k,
        by.to.y - middle.y - (by.from.y - middle.y) * k,
        photo.image,
        photo.frame,
      );
      photo.live.zoom.set(next.zoom);
      photo.live.x.set(next.offsetX);
      photo.live.y.set(next.offsetY);
      show({ ...NOTHING_SHOWN, phase: 'placing' });
    } else if (box !== null) {
      const range = rangeOf(box);
      const least = range.min / box.scale;
      const most = range.max / box.scale;
      // Past its largest and its smallest the box waits, and turns back with the fingers.
      const scale = within(at.grown * by.scale, least, most);
      const turn = twisted.get() + turnedBy(at.last, now);
      const centre = carried(
        { x: box.place.x + at.x, y: box.place.y + at.y },
        by,
        scale / within(at.grown, least, most),
        turn - at.twisted,
        at.pivots,
      );
      grown.set(scale);
      twisted.set(turn);
      movedX.set(centre.x - box.place.x);
      movedY.set(centre.y - box.place.y);
      drawBox(at.held, { x: movedX.get(), y: movedY.get() }, now);
    }
    pair.set({ ...at, last: now });
  };
  /** All fingers are gone. */
  const leave = (): void => {
    'worklet';
    pair.set(null);
    if (!lasts.get()) return;
    lasts.set(false);
    stop();
  };

  const pan = usePanGesture({
    enabled,
    minDistance: DRAG_FROM,
    // The fingers themselves: a pinch of the system's own begins only once they have gone some way,
    // and leaves that way out of what it counts.
    onTouchesDown: (event) => {
      'worklet';
      const touches = event.allTouches;
      // Before a mouse is let off: its press ends what two fingers left as well.
      if (touches.length === 1) spreads.set(false);
      if (event.pointerType === PointerType.MOUSE) return;
      const [one, other] = touches;
      if (pair.get() === null && one !== undefined && other !== undefined) join(one, other);
    },
    onTouchesMove: (event) => {
      'worklet';
      spread(event.allTouches);
    },
    onTouchesUp: (event) => {
      'worklet';
      const now = pair.get();
      if (now !== null && event.changedTouches.some((touch) => now.ids.includes(touch.id))) {
        pair.set(null);
      }
      // One finger may go on with what the two had, and the other may come back to it.
      if (event.numberOfTouches === 0) leave();
    },
    onTouchesCancel: () => {
      'worklet';
      leave();
    },
    onBegin: (event) => {
      'worklet';
      if (event.pointerType === PointerType.KEY) grab.set(null);
      else if (hands.get() === 0) {
        grab.set(take(event.x, event.y, event.pointerType !== PointerType.MOUSE));
      }
    },
    onActivate: (event) => {
      'worklet';
      const held = grab.get();
      if (held !== null) start(held);
      rebased.set(pair.get() !== null);
      fromX.set(event.translationX - movedX.get());
      fromY.set(event.translationY - movedY.get());
    },
    onUpdate: (event) => {
      'worklet';
      const held = grab.get();
      if (held === null) return;
      if (pair.get() !== null) {
        rebased.set(true);
        return;
      }
      if (rebased.get()) {
        rebased.set(false);
        fromX.set(event.translationX - movedX.get());
        fromY.set(event.translationY - movedY.get());
        return;
      }
      const moved = {
        x: event.translationX - fromX.get(),
        y: event.translationY - fromY.get(),
      };
      switch (held.kind) {
        case 'none':
          return;
        case 'photo': {
          if (photo === null) return;
          const next = moveView(
            {
              zoom: photo.live.zoom.get(),
              offsetX: photo.live.x.get(),
              offsetY: photo.live.y.get(),
            },
            event.changeX,
            event.changeY,
            photo.image,
            photo.frame,
          );
          photo.live.x.set(next.offsetX);
          photo.live.y.set(next.offsetY);
          show({ ...NOTHING_SHOWN, phase: 'placing' });
          return;
        }
        case 'turn': {
          if (held.box === null) return;
          const { place } = held.box;
          const now =
            (Math.atan2(held.y + moved.y - place.y, held.x + moved.x - place.x) * HALF_TURN) /
            Math.PI;
          twisted.set(now - held.angle);
          drawBox(held, moved, event);
          return;
        }
        case 'move':
          movedX.set(moved.x);
          movedY.set(moved.y);
          drawBox(held, moved, event);
          return;
        case 'corner':
        case 'side':
          drawBox(held, moved, event);
      }
    },
    onDeactivate: () => {
      'worklet';
      stop();
    },
    onFinalize: () => {
      'worklet';
      leave();
    },
  });

  const tap = useTapGesture({
    enabled: pressable,
    maxDistance: DRAG_FROM,
    onBegin: (event) => {
      'worklet';
      // Enter and Space on a box are its own keys, and the gesture hears them as a press.
      if (event.pointerType === PointerType.KEY) {
        pressed.set(null);
        return;
      }
      // Read as the hand comes down: the press itself gives a box the focus, which selects it.
      const touch = event.pointerType !== PointerType.MOUSE;
      const { box, kind } = take(event.x, event.y, touch);
      const boxId = box === null ? null : box.place.id;
      const onEdge = kind === 'corner' || kind === 'side' || kind === 'turn';
      const wasSelected = boxId !== null && boxId === selectedId;
      pressed.set(onEdge ? null : { boxId, wasSelected, touch });
    },
    onActivate: (event) => {
      'worklet';
      const at = pressed.get();
      if (at !== null && !spreads.get())
        scheduleOnRN(onPress, { ...at, x: event.x, y: event.y, at: Date.now() });
    },
  });
  const gesture = useSimultaneousGestures(pan, tap);

  // A wheel says no end: what it did is kept once it rests, and is drawn as a hand draws it till then.
  const rest = useRef<ReturnType<typeof setTimeout> | null>(null);
  const turning = useRef<(() => void) | null>(null);
  useEffect(
    () => () => {
      if (rest.current !== null) clearTimeout(rest.current);
    },
    [],
  );
  const wheel = (x: number, y: number, deltaY: number): boolean => {
    if (!enabled || (hands.get() > 0 && turning.current === null)) return false;
    if (turning.current === null) {
      const held = take(x, y, true);
      if (held.kind !== 'move' && held.kind !== 'photo') return false;
      start({ ...held, touch: false });
      turning.current = stop;
    }
    const held = grab.get();
    const step = Math.max(Math.min(deltaY, WHEEL_MOST), -WHEEL_MOST);
    const factor = Math.exp(-step * WHEEL);
    if (held?.kind === 'photo' && photo !== null) {
      const now = {
        zoom: photo.live.zoom.get(),
        offsetX: photo.live.x.get(),
        offsetY: photo.live.y.get(),
      };
      const next = zoomView(now, now.zoom * factor, photo.image, photo.frame);
      photo.live.zoom.set(next.zoom);
      photo.live.x.set(next.offsetX);
      photo.live.y.set(next.offsetY);
    } else if (held !== null && held.box !== null) {
      const range = rangeOf(held.box);
      const scale = held.box.scale;
      grown.set(within(grown.get() * factor, range.min / scale, range.max / scale));
      sizeTo(held.box, within(scale * grown.get(), range.min, range.max));
      show({ ...NOTHING_SHOWN, phase: 'sizing' });
    }
    if (rest.current !== null) clearTimeout(rest.current);
    rest.current = setTimeout(() => {
      turning.current = null;
      stop();
    }, WHEEL_REST_MS);
    return true;
  };
  const look = (x: number, y: number): Hit => hitAt(x, y, placesOf(boxes), pointed);
  return { gesture, shown, look, wheel };
}
