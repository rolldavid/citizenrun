import { act, fireEvent, screen } from '@testing-library/react';
import { createElement } from 'react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { videoFake } from '@/test/platform/video';
import { renderWithProviders } from '@/test/render';

import { AGENDA, WALK, fixtureAccess } from '../view-models/__fixtures__/attachments';
import type {
  AttachmentAccess,
  ChatAttachment,
  LocalAttachment,
} from '../view-models/thread.types';

import { keepClips, pressClip } from './clips';
import { MessageAttachment } from './message-attachment';

// react-native-svg names its CommonJS build as `main`; the module build draws real svg elements.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('an interface icon loads no asset');
  },
}));
vi.mock('expo-image', () => ({
  Image: (props: { onError: () => void }): ReactElement =>
    createElement('i', { 'data-testid': 'poster', onClick: props.onError }),
}));

const FIRST = 'https://media.example.test/walk-1';
const SECOND = 'https://media.example.test/walk-2';

function part(
  attachment: ChatAttachment,
  access: Partial<AttachmentAccess> = {},
  more: { messageKey?: string; local?: LocalAttachment; isOwn?: boolean; isSent?: boolean } = {},
): ReactElement {
  const { messageKey = 'm1', local = null, isOwn = false, isSent = true } = more;
  return (
    <MessageAttachment
      key={messageKey}
      messageKey={messageKey}
      attachment={attachment}
      local={local}
      isOwn={isOwn}
      isSent={isSent}
      name="Video, 0:32, from Dana Okafor"
      access={fixtureAccess(access)}
    />
  );
}
const settle = (): Promise<void> => act(async () => Promise.resolve());
const play = (at = 0): HTMLElement => {
  const button = screen.getAllByTestId('messages.video-play')[at];
  if (button === undefined) throw new Error('no video');
  return button;
};
const surfaces = (): number => screen.queryAllByTestId('messages.video-surface').length;
const said = (): string | null | undefined =>
  screen.queryByTestId('messages.video-said')?.textContent;

afterEach(() => {
  act(() => {
    keepClips([]);
  });
  videoFake.reset();
});

describe('a video in a message', () => {
  it('shows its still and its length, and asks for its address only as it is played', async () => {
    const onAskVideo = vi.fn(() => Promise.resolve(FIRST));
    renderWithProviders(part(WALK, { onAskVideo, links: { [`${WALK.id}:poster`]: 'blob:still' } }));
    expect(await screen.findByTestId('poster')).toBeTruthy();
    expect(said()).toBe('0:32');
    expect(play().getAttribute('aria-label')).toBe('Play video. Video, 0:32, from Dana Okafor');
    // Its room is known before anything has loaded.
    expect(screen.getByTestId('messages.video').style.aspectRatio).toContain('0.5625');
    expect(onAskVideo).not.toHaveBeenCalled();
    fireEvent.click(play());
    expect(said()).toBe('Loading');
    await settle();
    expect(onAskVideo.mock.calls).toEqual([[WALK.id]]);
    // Nothing of it is kept on the device.
    expect(videoFake.sourceOf('m1')).toEqual({ uri: FIRST, cacheKey: null });
    act(() => {
      videoFake.emitFirstFrame('m1');
    });
    expect(said()).toBeUndefined();
    expect(play().getAttribute('aria-label')).toBe('Pause video. Video, 0:32, from Dana Okafor');
    // Whoever presses a video hears it.
    expect(screen.getByTestId('messages.video-mute').getAttribute('aria-label')).toBe('Mute');
    act(() => {
      videoFake.emitEnd('m1');
    });
    expect(surfaces()).toBe(0);
    expect(said()).toBe('0:32');
  });

  it('plays one at a time, and none that has gone out of view', async () => {
    const access = { onAskVideo: () => Promise.resolve(FIRST) };
    renderWithProviders(
      <>
        {part(WALK, access)}
        {part(WALK, access, { messageKey: 'm2' })}
      </>,
    );
    fireEvent.click(play(0));
    await settle();
    expect(videoFake.sourceOf('m1')).not.toBeNull();
    fireEvent.click(play(1));
    await settle();
    expect(surfaces()).toBe(1);
    expect(videoFake.sourceOf('m2')).not.toBeNull();
    act(() => {
      keepClips(['m1', 'm2']);
    });
    expect(surfaces()).toBe(1);
    act(() => {
      keepClips(['m1']);
    });
    expect(surfaces()).toBe(0);
    // A screen reader starts it from the message itself.
    act(() => {
      pressClip('m1');
    });
    await settle();
    expect(surfaces()).toBe(1);
  });

  it('asks once more where the address had ended, then says that it cannot be played', async () => {
    const onAskVideo = vi.fn<() => Promise<string | null>>();
    onAskVideo.mockResolvedValueOnce(FIRST).mockResolvedValueOnce(SECOND);
    renderWithProviders(part(WALK, { onAskVideo }));
    fireEvent.click(play());
    await settle();
    act(() => {
      videoFake.emitError('m1');
    });
    await settle();
    expect(videoFake.sourceOf('m1')).toMatchObject({ uri: SECOND });
    act(() => {
      videoFake.emitError('m1');
    });
    expect(surfaces()).toBe(0);
    expect(said()).toBe('This video cannot be played right now.');
    // Another press tries again.
    onAskVideo.mockResolvedValueOnce(null);
    fireEvent.click(play());
    expect(said()).toBe('Loading');
    await settle();
    expect(said()).toBe('This video cannot be played right now.');
    expect(onAskVideo).toHaveBeenCalledTimes(3);
  });

  it("one's own plays from the device, and a browser that wants a press gets one", async () => {
    const onAskVideo = vi.fn(() => Promise.resolve(FIRST));
    const local: LocalAttachment = {
      kind: 'video',
      name: null,
      contentType: 'video/mp4',
      uri: 'blob:own',
      size: 1,
      width: 720,
      height: 1280,
      durationMs: 32_000,
    };
    renderWithProviders(part(WALK, { onAskVideo }, { local, isSent: false }));
    fireEvent.click(play());
    await settle();
    expect(videoFake.sourceOf('m1')?.uri).toBe('blob:own');
    expect(onAskVideo).not.toHaveBeenCalled();
    act(() => {
      videoFake.emitAutoplayBlocked('m1');
    });
    expect(play().getAttribute('aria-label')).toMatch(/^Play video/);
    fireEvent.click(play());
    expect(play().getAttribute('aria-label')).toMatch(/^Pause video/);
  });

  it('a still that did not load is asked for anew', async () => {
    const onBrokenLink = vi.fn();
    renderWithProviders(
      part(WALK, { onBrokenLink, links: { [`${WALK.id}:poster`]: 'blob:still' } }),
    );
    fireEvent.click(await screen.findByTestId('poster'));
    expect(onBrokenLink).toHaveBeenCalledWith({ attachmentId: WALK.id, variant: 'poster' });
  });
});

describe('a file in a message', () => {
  it('says its name, what it is and its size, and is saved by a press, once', async () => {
    let done: () => void = () => undefined;
    const onSaveFile = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          done = resolve;
        }),
    );
    renderWithProviders(part(AGENDA, { onSaveFile }));
    const card = screen.getByTestId('messages.file');
    expect(card.textContent).toBe('Meeting agenda.pdf PDF · 184 KB');
    // The name holds what the card shows, so whoever speaks to the page can say what they see.
    expect(card.getAttribute('aria-label')).toBe('Save Meeting agenda.pdf, PDF · 184 KB');
    fireEvent.click(card);
    expect(card.textContent).toBe('Meeting agenda.pdf Saving');
    expect(card.getAttribute('aria-label')).toBe('Save Meeting agenda.pdf, Saving');
    fireEvent.click(card);
    expect(onSaveFile.mock.calls).toEqual([[AGENDA]]);
    await act(async () => {
      done();
      await Promise.resolve();
    });
    expect(card.textContent).toBe('Meeting agenda.pdf PDF · 184 KB');
  });

  it('is no button while it is on its way', () => {
    renderWithProviders(part(AGENDA, {}, { isSent: false }));
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByTestId('messages.file').textContent).toBe('Meeting agenda.pdf PDF · 184 KB');
  });
});

describe('a file from somebody else', () => {
  it("says what our check tells of it, and one of one's own says nothing", () => {
    const page = renderWithProviders(part(AGENDA));
    expect(screen.getByTestId('messages.file-note').textContent).toBe(
      'We check the kind of a file, not whether it is safe to open.',
    );
    page.unmount();
    renderWithProviders(part(AGENDA, {}, { isOwn: true }));
    expect(screen.queryByTestId('messages.file-note')).toBeNull();
  });
});
