import { SAFE_URL_MAX } from '@citizenrun/shared';
import type { PersonDetail } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import * as fixtures from '@/features/profile/view-models/person.fixtures';
import type { PersonViewModel } from '@/features/profile/view-models/person.types';

import { checkLinksDraft, initialLinksDraft, linksDraftChanged } from './links-form';
import type { LinksDraft } from './links-form';

function personOf(vm: PersonViewModel): PersonDetail {
  if (vm.status !== 'ready') {
    throw new Error('the fixture is not a ready state');
  }
  return vm.data.person;
}

const OWN = personOf(fixtures.personOwn);
const EMPTY: LinksDraft = { website: '', donateUrl: '', volunteerUrl: '' };

describe('initialLinksDraft', () => {
  it('starts from the pending proposal when one waits', () => {
    const waiting = personOf(fixtures.personOwnLinksSaving);
    expect(waiting.pendingLinks).not.toBeNull();
    expect(waiting.donateUrl).toBe('https://example.test/okafor/donate');
    expect(initialLinksDraft(waiting)).toEqual({
      website: 'https://example.test/okafor',
      donateUrl: 'https://example.test/okafor/give',
      volunteerUrl: 'https://example.test/okafor/volunteer',
    });
  });

  it('starts from the live links otherwise', () => {
    expect(OWN.pendingLinks).toBeNull();
    expect(initialLinksDraft(OWN)).toEqual({
      website: 'https://example.test/okafor',
      donateUrl: 'https://example.test/okafor/donate',
      volunteerUrl: 'https://example.test/okafor/volunteer',
    });
  });

  it('turns null into empty text', () => {
    expect(
      initialLinksDraft({ ...OWN, website: null, donateUrl: null, volunteerUrl: null }),
    ).toEqual(EMPTY);
    // A proposal that takes a link away starts its field empty, whatever is live.
    expect(
      initialLinksDraft({
        ...OWN,
        pendingLinks: {
          website: 'https://example.test/okafor',
          donateUrl: null,
          volunteerUrl: null,
          requestedAt: '2027-04-10T15:00:00.000Z',
        },
      }),
    ).toEqual({ website: 'https://example.test/okafor', donateUrl: '', volunteerUrl: '' });
  });
});

describe('checkLinksDraft', () => {
  it('sends null for an empty field', () => {
    expect(checkLinksDraft({ ...EMPTY, website: '   ' })).toEqual({
      ok: true,
      links: { website: null, donateUrl: null, volunteerUrl: null },
    });
    expect(checkLinksDraft({ ...EMPTY, volunteerUrl: 'https://example.test/join' })).toEqual({
      ok: true,
      links: { website: null, donateUrl: null, volunteerUrl: 'https://example.test/join' },
    });
  });

  it('refuses http', () => {
    expect(checkLinksDraft({ ...EMPTY, donateUrl: 'http://example.test' })).toEqual({
      ok: false,
      fields: { donateUrl: 'link_invalid' },
    });
  });

  it('names every refused field and no other', () => {
    expect(
      checkLinksDraft({
        website: 'example.test',
        donateUrl: 'https://example.test/give',
        volunteerUrl: 'ftp://example.test',
      }),
    ).toEqual({ ok: false, fields: { website: 'link_invalid', volunteerUrl: 'link_invalid' } });
  });

  it('refuses a link over 200 characters', () => {
    const head = 'https://example.test/';
    const atLimit = head + 'a'.repeat(SAFE_URL_MAX - head.length);
    expect(atLimit).toHaveLength(200);
    expect(checkLinksDraft({ ...EMPTY, website: atLimit })).toEqual({
      ok: true,
      links: { website: atLimit, donateUrl: null, volunteerUrl: null },
    });
    expect(checkLinksDraft({ ...EMPTY, website: `${atLimit}a` })).toEqual({
      ok: false,
      fields: { website: 'link_invalid' },
    });
  });

  it('normalizes an https link', () => {
    expect(checkLinksDraft({ ...EMPTY, website: 'HTTPS://Example.test/x' })).toEqual({
      ok: true,
      links: { website: 'https://example.test/x', donateUrl: null, volunteerUrl: null },
    });
  });
});

describe('linksDraftChanged', () => {
  it('sees a change only in trimmed text', () => {
    const initial: LinksDraft = { ...EMPTY, website: 'https://example.test' };
    expect(linksDraftChanged(initial, { ...EMPTY, website: ' https://example.test ' })).toBe(false);
    expect(linksDraftChanged(initial, initial)).toBe(false);
    expect(linksDraftChanged(initial, { ...EMPTY, website: 'https://example.test/a' })).toBe(true);
    expect(linksDraftChanged(initial, { ...initial, donateUrl: 'https://example.test/give' })).toBe(
      true,
    );
    expect(linksDraftChanged(initial, EMPTY)).toBe(true);
  });
});
