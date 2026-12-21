import type { ColorToken } from '@/ui/tokens';

import type { ComposerProps } from './composer';
import { ComposerAttachment } from './composer-attachment';
import { OfficeTile } from './office-tile';
import type { InteractionPreviewState } from './pressable';
import { SharedItemCard } from './shared-item-card';

const press = (): void => undefined;

/** The most characters a comment holds. */
const COMMENT_CHARS = 1000;

const EMPTY = {
  value: '',
  onChangeText: press,
  onSend: press,
  placeholder: 'Add a comment',
  canSend: false,
  maxLength: COMMENT_CHARS,
} as const;

const TYPED = {
  ...EMPTY,
  value: 'I can bring the sign-up sheet.',
  canSend: true,
} as const;

/** A comment 985 characters long: 15 short of the most. */
const NEAR_LIMIT = 'Count me in for Mill Road. '.repeat(37).slice(0, 985);

/** A comment of 7 lines. */
const SEVEN_LINES = [
  'Mill Road, tomorrow:',
  '5:30 pm at the door',
  '6:00 pm sign-up closes',
  '6:15 pm the board sits',
  '7:00 pm public comment',
  '3 minutes each',
  'Bring photos of the water.',
].join('\n');

/** The most characters a message holds. */
const MESSAGE_CHARS = 2000;

/** A thread's bar: it takes photos. */
const MESSAGE = {
  value: '',
  onChangeText: press,
  onSend: press,
  placeholder: 'Message',
  canSend: false,
  maxLength: MESSAGE_CHARS,
  onPickImage: press,
} as const;

/** A flat square placeholder, written out here: no picture is fetched. */
const PICKED_PHOTO =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAEElEQVR42mNY0F0FRwzEcQCu0hpRMVdFYgAAAABJRU5ErkJggg==';

/** A message 1,990 characters long: 10 short of the most. */
const NEAR_MAX = 'The clerk checks every line. '.repeat(70).slice(0, 1990);

export const STATES = {
  empty: { ...EMPTY, testID: 'gallery.composer-empty' },
  typed: { ...TYPED, testID: 'gallery.composer-typed' },
  // The comment is on its way: nothing more is sent until it lands.
  sending: { ...TYPED, busy: true, testID: 'gallery.composer-sending' },
  replying: {
    ...EMPTY,
    replyingTo: { text: 'Replying to @dana.okafor', onCancel: press },
    testID: 'gallery.composer-replying',
  },
  // Within 20 characters of the most: the count shows.
  nearLimit: { ...TYPED, value: NEAR_LIMIT, testID: 'gallery.composer-near-limit' },
  closed: { ...EMPTY, closedText: 'Comments are closed.', testID: 'gallery.composer-closed' },
  // The field stops growing at 5 lines and scrolls the rest.
  fiveLines: { ...TYPED, value: SEVEN_LINES, testID: 'gallery.composer-five-lines' },
  // A thread's bar: the photo button stands before the field.
  withImage: { ...MESSAGE, testID: 'gallery.composer-with-image' },
  // The photo that is sent with the message stands over the field, whole in every status.
  attachmentReady: {
    ...MESSAGE,
    canSend: true,
    attachment: (
      <ComposerAttachment
        kind="photo"
        uri={PICKED_PHOTO}
        status="ready"
        statusText={null}
        onRemove={press}
        testID="gallery.composer-attachment-ready-attachment"
      />
    ),
    testID: 'gallery.composer-attachment-ready',
  },
  attachmentUploading: {
    ...MESSAGE,
    attachment: (
      <ComposerAttachment
        kind="photo"
        uri={PICKED_PHOTO}
        status="uploading"
        statusText="Uploading the photo"
        onRemove={press}
        testID="gallery.composer-attachment-uploading-attachment"
      />
    ),
    testID: 'gallery.composer-attachment-uploading',
  },
  attachmentFailed: {
    ...MESSAGE,
    attachment: (
      <ComposerAttachment
        kind="photo"
        uri={PICKED_PHOTO}
        status="failed"
        statusText="The photo did not upload. Remove it and pick it again."
        onRemove={press}
        testID="gallery.composer-attachment-failed-attachment"
      />
    ),
    testID: 'gallery.composer-attachment-failed',
  },
  // An office handed over from the share menu, sent with the next message.
  sharing: {
    ...MESSAGE,
    canSend: true,
    attachment: (
      <ComposerAttachment
        kind="shared"
        card={
          <SharedItemCard
            kind="office"
            leading={<OfficeTile illustration="city-council" size="lg" decorative={true} />}
            title="City Council, Ward 3"
            lines={['Fixture City of Alder, ZZ · open seat', 'Pays $18,400 · closes Fri, Nov 20']}
            href={null}
            testID="gallery.composer-sharing-card"
          />
        }
        onRemove={press}
        testID="gallery.composer-sharing-attachment"
      />
    ),
    testID: 'gallery.composer-sharing',
  },
  // A thread nothing can be written in: one sentence in the bar's place.
  closedThread: {
    ...MESSAGE,
    closedText: "You can't message this account.",
    testID: 'gallery.composer-closed-thread',
  },
  closedWait: {
    ...MESSAGE,
    closedText: 'Wait for a reply before sending more messages.',
    testID: 'gallery.composer-closed-wait',
  },
  // Within 20 characters of the most a message holds: the count shows.
  nearMax: { ...MESSAGE, value: NEAR_MAX, canSend: true, testID: 'gallery.composer-near-max' },
} as const satisfies Readonly<Record<string, ComposerProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
