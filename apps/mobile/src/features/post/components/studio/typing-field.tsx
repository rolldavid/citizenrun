import {
  layoutSlide,
  SLIDE,
  slideFieldDrop,
  slideFieldFace,
  slideTypeSize,
} from '@citizenrun/cards/slide';
import type { SlideBoxLayout } from '@citizenrun/cards/slide';
import { SLIDE_FONTS, slideTones, slideToneText } from '@citizenrun/shared/slide';
import type { SlideRatio } from '@citizenrun/shared/slide';
import { useEffect, useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import type { StudioText } from '@/features/post/view-models/slide-draft';
import { letterDrop } from '@/features/post/view-models/slide-letters';
import { BareField } from '@/ui/components/bare-field';
import { motion, useRise } from '@/ui/motion';

const PLACED: ViewStyle = { position: 'absolute' };
const FILL: ViewStyle = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 };
const FIELD: ViewStyle = { position: 'absolute' };
/** Room past the longest line, so that a browser's own measure never breaks it earlier. */
const SLACK = 1.02;

/** One letter, for the height of a line that nothing stands in yet. */
const LETTER = 'A';

/** A box as it is laid out while it is typed in: a line that was just begun counts already. */
export function layoutTyped(box: StudioText, ratio: SlideRatio): SlideBoxLayout {
  const begun = box.text.replace(/\n(?=\n|$)/gu, '\n.');
  const text = begun.trim() === '' ? LETTER : begun;
  const [laid] = layoutSlide({ ratio, background: null, boxes: [{ ...box, text }] }).boxes;
  if (laid?.kind !== 'text') throw new Error('A box that is typed in has a layout');
  return laid;
}

/**
 * The box that is typed in: a text field in the box's own face, size and color, on its plate, at
 * the place it has on the slide. Nothing is drawn round it, and before the first letter there is
 * nothing but the caret.
 */
export function TypingField({
  box,
  laid,
  unit,
  scale,
  centre,
  turn,
  label,
  caret,
  onChange,
  onEscape,
  onLeave,
  waits,
  testID,
}: {
  box: StudioText;
  laid: SlideBoxLayout;
  /** Points to a canvas unit. */
  unit: number;
  /** The scale it is typed at: its own, or less where its lines are wider than the screen. */
  scale: number;
  /** Its centre, in points of the stage. */
  centre: { x: number; y: number };
  turn: number;
  label: string;
  /** The letter that was pressed, as an index of the words; null puts the caret behind them. */
  caret: number | null;
  onChange: (text: string) => void;
  /** Null where something above the field hears the key. */
  onEscape: (() => void) | null;
  /** The words have lost the focus to nothing. */
  onLeave: () => void;
  /** True while a question stands over the studio. */
  waits: boolean;
  testID: string;
}): JSX.Element {
  // A box that is new rises into its place (MO-box-add); one that has words is there already.
  const [stands, setStands] = useState(box.text !== '');
  const rise = useRise(stands, motion.distance.riseNumber, motion.duration.rise);
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      setStands(true);
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, []);
  const points = unit * scale;
  const width = laid.width * points;
  const height = laid.height * points;
  const type = slideTypeSize(box.font) * points;
  const line = SLIDE_FONTS[box.font].lineStep * type;
  const padX = SLIDE.padding.x * points;
  const inner = width - 2 * padX;
  // The field is as wide as a line may be, and stands so that its words fall where they are drawn.
  const room = Math.max(((box.wrap * unit * scale) / box.scale) * SLACK, inner);
  const left =
    box.align === 'left' ? padX : box.align === 'right' ? width - padX - room : (width - room) / 2;
  const plate =
    box.plate === 'none' || box.text === ''
      ? null
      : box.plate === 'fill'
        ? slideTones[box.tone]
        : laid.plate?.color;
  const color = box.plate === 'fill' ? slideToneText(box.tone) : slideTones[box.tone];
  return (
    <View
      style={[
        PLACED,
        {
          left: centre.x - width / 2,
          top: centre.y - height / 2,
          width,
          height,
          transform: [{ rotate: `${String(turn)}deg` }],
        },
      ]}
    >
      <Animated.View style={[FILL, rise]}>
        {plate === null ? null : (
          <View
            style={[
              PLACED,
              {
                width,
                height,
                borderRadius: SLIDE.plateRadius * points,
                backgroundColor: plate,
              },
            ]}
            pointerEvents="none"
          />
        )}
        <BareField
          value={box.text}
          onChange={onChange}
          {...(caret === null ? {} : { caret })}
          placeholder=""
          label={label}
          onEscape={onEscape}
          onLeave={onLeave}
          waits={waits}
          color={color}
          style={{
            ...FIELD,
            ...slideFieldFace(box.font),
            left,
            top:
              SLIDE.padding.y * points +
              slideFieldDrop(box.font) * type +
              letterDrop(box.font, type, line),
            width: room,
            height: height - 2 * SLIDE.padding.y * points,
            fontSize: type,
            lineHeight: line,
            textAlign: box.align,
          }}
          testID={testID}
        />
      </Animated.View>
    </View>
  );
}
