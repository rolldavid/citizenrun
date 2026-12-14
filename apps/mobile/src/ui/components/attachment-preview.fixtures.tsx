import { Suspense } from 'react';

import type { ColorToken } from '@/ui/tokens';

import { FIXTURE_PHOTO_4X5, FIXTURE_PHOTO_9X16 } from './__fixtures__/media';
import type { AttachmentPreviewProps } from './attachment-preview';
import { MediaImage } from './media-tap-layer';
import type { InteractionPreviewState } from './pressable';

// Typed by what it holds: the box is the style of an image.
const FILL = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 } as const;

export const STATES = {
  photo: {
    media: { kind: 'photo', uri: FIXTURE_PHOTO_4X5.url },
    testID: 'gallery.attachment-preview-photo',
  },
  // A still picture stands in for the muted video surface that holds a clip's first frame.
  video: {
    media: {
      kind: 'video',
      surface: (
        <Suspense fallback={null}>
          <MediaImage
            source={{ uri: FIXTURE_PHOTO_9X16.url }}
            recyclingKey={FIXTURE_PHOTO_9X16.key}
            contentFit="cover"
            alt=""
            accessibilityLabel=""
            style={FILL}
          />
        </Suspense>
      ),
    },
    testID: 'gallery.attachment-preview-video',
  },
} satisfies Record<'photo' | 'video', AttachmentPreviewProps>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};
export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
