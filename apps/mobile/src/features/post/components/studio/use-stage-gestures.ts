import { oneTurn, SLIDE, snapSized, snapTurn, STUDIO_SCALE } from '@citizenrun/cards/slide';
import { SLIDE_WRAP } from '@citizenrun/shared/slide';
import type { SlideBox } from '@citizenrun/shared/slide';
import { useCallback, useEffect, useState } from 'react';
import {
  PointerType,
  usePanGesture,
  usePinchGesture,
  useRotationGesture,
  useSimultaneousGestures,
  useTapGesture,
} from 'react-native-gesture-handler';
import type { ComposedGesture } from 'react-native-gesture-handler';
import { useSharedValue } from 'react-native-reanimated';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';

import { moveView, zoomView } from '@/ui/components/cropper-geometry';
import type { CropFrame, CropImage, CropView } from '@/ui/components/cropper-geometry';
import { playHaptic } from '@/ui/haptic';
import { size } from '@/ui/tokens';

import { hitAt, turned } from './box-geometry';
import type { BoxPlace, HandlePlace } from './box-geometry';
import type { LiveBox, LivePhoto } from './live-box';

// What a hand does on the stage of the post studio: one surface takes every press, drag, pinch and
// twist, and asks the geometry what stands under it. A gesture moves shared values; the view-model
// hears of a box or of a crop once, when the last finger leaves.

/** How far a finger or the pointer goes before a press is a drag. */
const DRAG_FROM = 4;
const HALF_TURN = 180;

/** A box as a gesture reads it: where it stands, and what its size is made of. */
export type StageBox = {
  place: BoxPlace;
  scale: number;
  wrap: number;
  /** The size of its words and the room round them at scale 1, in canvas units. */
  units: { width: number; height: number };
};

/** What the stage shows of the gesture under way. */
export type StageShown = {
  phase: 'idle' | 'moving' | 'sizing' | 'turning' | 'placing';
  /** The lines the box is on, in canvas units. */
  guideX: number | null;
  guideY: number | null;
  /** The angle of the box while it is turned; null while it is not. */
  degrees: number | null;
  turnSnapped: boolean;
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
  bin: false,
  overBin: false,
};

/** A box whose words are laid out anew while its width or its size changes. */
export type BoxDraft = { id: string; scale: number; wrap: number };

type Grab = {
  kind: 'move' | 'corner' | 'side' | 'turn' | 'photo' | 'none';
  box: StageBox | null;
  /** Where the hand went down. */
  x: number;
  y: number;
  /** From the box's centre to that point: how far, and in what direction in degrees. */
  away: number;
  angle: number;
  touch: boolean;
  view: CropView;
};

export type StageGestureInput = {
  /** False while a box is typed in, but for the press that ends it, and while nothing may change. */
  enabled: boolean;
  pressable: boolean;
  boxes: readonly StageBox[];
  selectedId: string | null;
  handles: readonly HandlePlace[];
  /** The canvas on the stage, in points. */
  canvas: { left: number; top: number; width: number; height: number };
  /** Points to a canvas unit. */
  unit: number;
  bin: { x: number; y: number };
  live: LiveBox;
  photo: { live: LivePhoto; image: CropImage; frame: CropFrame; view: CropView } | null;
  onPress: (hit: { boxId: string | null; wasSelected: boolean; x: number; y: number }) => void;
  onSelectBox: (id: string) => void;
  onBoxChange: (id: string, patch: Partial<SlideBox>) => void;
  onRemoveBox: (id: string) => void;
  onPlace: (view: CropView) => void;
  /** A box was let go: the keyboard's focus belongs on it. */
  onRelease: (id: string) => void;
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

export function useStageGestures(input: StageGestureInput): {
  gesture: ComposedGesture;
  shown: StageShown;
} {
  const { enabled, pressable, boxes, selectedId, handles, canvas, unit, bin, live, photo } = input;
  const { onPress, onSelectBox, onBoxChange, onRemoveBox, onPlace, onRelease, onDraft } = input;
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
  const wrap = useSharedValue<number>(SLIDE_WRAP.default);
  const overBin = useSharedValue(false);
  const felt = useSharedValue(false);
  // What the other thread was last told, so that it hears of a change and not of every frame.
  const told = useSharedValue('');
  const pressed = useSharedValue<{ boxId: string | null; wasSelected: boolean } | null>(null);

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
      at: { x: number; y: number; turn: number; scale: number; wrap: number },
      dropped: boolean,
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
          wrap: at.wrap,
        });
        onRelease(id);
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

  /** Remembers what stands under a hand that comes down. */
  const take = (x: number, y: number, touch: boolean): Grab => {
    'worklet';
    const selected = boxes.find((box) => box.place.id === selectedId) ?? null;
    const hit = hitAt(
      x,
      y,
      placesOf(boxes),
      selected === null ? null : { place: selected.place, handles },
    );
    const view = photo === null ? { zoom: 1, offsetX: 0, offsetY: 0 } : photo.view;
    const held = (kind: Grab['kind'], box: StageBox | null): Grab => {
      'worklet';
      const dx = box === null ? 0 : x - box.place.x;
      const dy = box === null ? 0 : y - box.place.y;
      return {
        kind,
        box,
        x,
        y,
        away: Math.max(Math.sqrt(dx * dx + dy * dy), 1),
        angle: (Math.atan2(dy, dx) * HALF_TURN) / Math.PI,
        touch,
        view,
      };
    };
    switch (hit.kind) {
      case 'handle':
        return held(
          hit.name === 'turn' ? 'turn' : hit.name === 'w' || hit.name === 'e' ? 'side' : 'corner',
          selected,
        );
      case 'box':
        return held('move', boxes.find((box) => box.place.id === hit.id) ?? null);
      case 'ground':
        return held(photo !== null && selected === null ? 'photo' : 'none', null);
    }
  };

  const show = (next: StageShown): void => {
    'worklet';
    const key = `${next.phase}/${String(next.guideX)}/${String(next.guideY)}/${String(next.degrees)}/${String(next.turnSnapped)}/${String(next.bin)}/${String(next.overBin)}`;
    if (told.get() === key) return;
    told.set(key);
    scheduleOnRN(setShown, next);
  };

  /** Draws the box where the hand has it: its place, its size and its turn are worked out as one. */
  const drawBox = (held: Grab, point: { x: number; y: number }): void => {
    'worklet';
    const { box, kind } = held;
    if (box === null) return;
    const { place } = box;
    if (kind === 'side') {
      const axis = turned(1, 0, place.turn);
      const along = (px: number, py: number): number => {
        'worklet';
        return Math.abs((px - place.x) * axis.x + (py - place.y) * axis.y);
      };
      const room = place.width / 2 - size.studioFrameGap - along(held.x, held.y);
      const padding = 2 * SLIDE.padding.x * box.scale;
      const next = within(
        (2 * (along(point.x, point.y) + room)) / unit - padding,
        SLIDE_WRAP.min,
        SLIDE_WRAP.max,
      );
      if (Math.round(next) !== Math.round(wrap.get())) {
        scheduleOnRN(onDraft, { id: place.id, scale: box.scale, wrap: next });
      }
      wrap.set(next);
      show({ ...NOTHING_SHOWN, phase: 'sizing' });
      return;
    }
    const factor = grown.get();
    const nextScale = within(box.scale * factor, STUDIO_SCALE.min, STUDIO_SCALE.max);
    const freeWrap = box.wrap * (nextScale / box.scale);
    const nextWrap = within(freeWrap, SLIDE_WRAP.min, SLIDE_WRAP.max);
    // Words and width grow as one, so the lines stay; at the ends of the width they wrap anew.
    if (nextWrap !== freeWrap && nextScale !== live.scale.get()) {
      scheduleOnRN(onDraft, { id: place.id, scale: nextScale, wrap: nextWrap });
    }
    live.scale.set(nextScale);
    wrap.set(nextWrap);

    const turn =
      twisted.get() === 0
        ? { rotation: place.turn, snapped: false }
        : snapTurn(oneTurn(place.turn + twisted.get()));
    live.turn.set(turn.rotation);

    if (kind !== 'move') {
      show({
        ...NOTHING_SHOWN,
        phase: kind === 'turn' ? 'turning' : 'sizing',
        degrees: kind === 'turn' ? Math.round(turn.rotation) : null,
        turnSnapped: turn.snapped,
      });
      if (turn.snapped && !felt.get()) {
        felt.set(true);
        scheduleOnRN(feel);
      }
      return;
    }
    const over = held.touch && Math.hypot(point.x - bin.x, point.y - bin.y) < size.target;
    const at = snapSized(
      {
        width: box.units.width * nextScale,
        height: box.units.height * nextScale,
        rotation: turn.rotation,
      },
      (place.x + movedX.get() - canvas.left) / canvas.width,
      (place.y + movedY.get() - canvas.top) / canvas.height,
      stage,
    );
    live.x.set(canvas.left + at.x * canvas.width);
    live.y.set(canvas.top + at.y * canvas.height);
    const snapped = at.guides.x !== null || at.guides.y !== null || turn.snapped;
    if ((snapped || over) && !felt.get()) {
      felt.set(true);
      scheduleOnRN(feel);
    }
    overBin.set(over);
    show({
      phase: 'moving',
      guideX: over ? null : at.guides.x,
      guideY: over ? null : at.guides.y,
      degrees: twisted.get() === 0 ? null : Math.round(turn.rotation),
      turnSnapped: turn.snapped,
      bin: held.touch,
      overBin: over,
    });
  };

  /** One more gesture is under way on what the hand holds. */
  const start = (held: Grab): void => {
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
    felt.set(false);
    told.set('');
    const { box } = held;
    if (box !== null) {
      live.x.set(box.place.x);
      live.y.set(box.place.y);
      live.turn.set(box.place.turn);
      live.scale.set(box.scale);
      wrap.set(box.wrap);
      live.id.set(box.place.id);
      if (box.place.id !== selectedId) scheduleOnRN(onSelectBox, box.place.id);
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
    if (held.box !== null) {
      scheduleOnRN(
        finishBox,
        held.box.place.id,
        {
          x: live.x.get(),
          y: live.y.get(),
          turn: live.turn.get(),
          scale: live.scale.get(),
          wrap: wrap.get(),
        },
        overBin.get(),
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

  const pan = usePanGesture({
    enabled,
    minDistance: DRAG_FROM,
    onBegin: (event) => {
      'worklet';
      if (hands.get() === 0)
        grab.set(take(event.x, event.y, event.pointerType !== PointerType.MOUSE));
    },
    onActivate: () => {
      'worklet';
      const held = grab.get();
      if (held !== null) start(held);
    },
    onUpdate: (event) => {
      'worklet';
      const held = grab.get();
      if (held === null) return;
      const point = { x: held.x + event.translationX, y: held.y + event.translationY };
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
        case 'corner': {
          if (held.box === null) return;
          const { place } = held.box;
          grown.set(Math.hypot(point.x - place.x, point.y - place.y) / held.away);
          drawBox(held, point);
          return;
        }
        case 'turn': {
          if (held.box === null) return;
          const { place } = held.box;
          const now = (Math.atan2(point.y - place.y, point.x - place.x) * HALF_TURN) / Math.PI;
          twisted.set(now - held.angle);
          drawBox(held, point);
          return;
        }
        case 'move':
          movedX.set(event.translationX);
          movedY.set(event.translationY);
          drawBox(held, point);
          return;
        case 'side':
          drawBox(held, point);
      }
    },
    onDeactivate: () => {
      'worklet';
      stop();
    },
  });

  /** Two fingers act on the box one of them is on, else on the selected one, else on the photo. */
  const takeTwo = (x: number, y: number): Grab => {
    'worklet';
    const held = grab.get();
    if (held !== null && (held.kind === 'move' || held.kind === 'photo')) return held;
    const selected = boxes.find((box) => box.place.id === selectedId);
    const under = take(x, y, true);
    if (under.kind === 'move' || under.kind === 'photo') return under;
    return selected === undefined ? under : { ...under, kind: 'move', box: selected };
  };
  const pinch = usePinchGesture({
    enabled,
    onActivate: (event) => {
      'worklet';
      start(takeTwo(event.focalX, event.focalY));
    },
    onUpdate: (event) => {
      'worklet';
      const held = grab.get();
      if (held === null) return;
      if (held.kind === 'photo' && photo !== null) {
        const next = zoomView(
          { zoom: photo.live.zoom.get(), offsetX: photo.live.x.get(), offsetY: photo.live.y.get() },
          photo.live.zoom.get() * event.scaleChange,
          photo.image,
          photo.frame,
        );
        photo.live.zoom.set(next.zoom);
        photo.live.x.set(next.offsetX);
        photo.live.y.set(next.offsetY);
        show({ ...NOTHING_SHOWN, phase: 'placing' });
        return;
      }
      if (held.kind !== 'move') return;
      grown.set(event.scale);
      drawBox(held, { x: held.x + movedX.get(), y: held.y + movedY.get() });
    },
    onDeactivate: () => {
      'worklet';
      stop();
    },
  });
  const twist = useRotationGesture({
    enabled,
    onActivate: (event) => {
      'worklet';
      start(takeTwo(event.anchorX, event.anchorY));
    },
    onUpdate: (event) => {
      'worklet';
      const held = grab.get();
      if (held?.kind !== 'move') return;
      twisted.set((event.rotation * HALF_TURN) / Math.PI);
      drawBox(held, { x: held.x + movedX.get(), y: held.y + movedY.get() });
    },
    onDeactivate: () => {
      'worklet';
      stop();
    },
  });
  const tap = useTapGesture({
    enabled: pressable,
    maxDistance: DRAG_FROM,
    onBegin: (event) => {
      'worklet';
      // Read as the hand comes down: the press itself gives a box the focus, which selects it.
      const { box, kind } = take(event.x, event.y, false);
      const boxId = box === null ? null : box.place.id;
      const onHandle = kind === 'corner' || kind === 'side' || kind === 'turn';
      pressed.set(onHandle ? null : { boxId, wasSelected: boxId !== null && boxId === selectedId });
    },
    onActivate: (event) => {
      'worklet';
      const at = pressed.get();
      if (at !== null) scheduleOnRN(onPress, { ...at, x: event.x, y: event.y });
    },
  });
  const gesture = useSimultaneousGestures(pan, pinch, twist, tap);
  return { gesture, shown };
}
