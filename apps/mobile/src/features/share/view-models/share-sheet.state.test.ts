import type { SharePreview } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import { sharedOffice, sharedPerson } from '@/ui/present/shared-thing.fixtures';

import { initialShareSheetState, shareSheetReducer } from './share-sheet.state';

const ANSWER: SharePreview = { shared: sharedOffice, refusal: null, earlier: null, open: true };
const EARLIER = {
  postId: '01890000-0000-7000-8000-000000000821',
  createdAt: '2026-11-10T18:00:00Z',
  note: null,
  replaceable: false,
};

describe('shareSheetReducer', () => {
  it('draws what the page knows and takes the card of the answer', () => {
    const start = initialShareSheetState(sharedPerson);
    expect(start.shared).toBe(sharedPerson);
    expect(shareSheetReducer(start, { type: 'preview', answer: ANSWER }).shared).toBe(sharedOffice);
  });

  it('keeps the known card where the answer has none, and where none comes', () => {
    const start = initialShareSheetState(sharedPerson);
    const refused = shareSheetReducer(start, {
      type: 'preview',
      answer: { ...ANSWER, shared: null, refusal: 'not_shareable' },
    });
    expect(refused).toMatchObject({ shared: sharedPerson, refusal: 'not_shareable' });
    expect(shareSheetReducer(start, { type: 'previewFailed' })).toMatchObject({
      shared: sharedPerson,
      preview: 'failed',
    });
  });

  it('says sharing is paused, and a reason of the thing itself before that', () => {
    const start = initialShareSheetState(null);
    const closed = { ...ANSWER, open: false };
    expect(shareSheetReducer(start, { type: 'preview', answer: closed }).refusal).toBe('paused');
    expect(
      shareSheetReducer(start, {
        type: 'preview',
        answer: { ...closed, refusal: 'under_review' },
      }).refusal,
    ).toBe('under_review');
  });

  it('a late preview does not take back what the send answered', () => {
    const sent = shareSheetReducer(initialShareSheetState(sharedOffice), {
      type: 'existing',
      earlier: EARLIER,
    });
    expect(shareSheetReducer(sent, { type: 'preview', answer: ANSWER }).earlier).toBe(EARLIER);
  });

  it('a thing that is not found has one reason and no card', () => {
    const start = shareSheetReducer(initialShareSheetState(sharedOffice), { type: 'send' });
    expect(shareSheetReducer(start, { type: 'notFound' })).toMatchObject({
      shared: null,
      preview: 'ready',
      refusal: 'not_found',
      sending: false,
    });
  });

  it('an edit takes the last problem away', () => {
    const failed = shareSheetReducer(initialShareSheetState(sharedOffice), {
      type: 'failed',
      problem: 'offline',
    });
    expect(shareSheetReducer(failed, { type: 'edited' }).problem).toBeNull();
  });
});
