import { describe, expect, it } from 'vitest';
import { parseRemovalUrl } from './removal-target.ts';

const PUBLIC_URL = 'https://app.example.test';
const POST = '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';
const MEDIA = '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a6c';

describe('parseRemovalUrl', () => {
  it('a /p/ link names a post', () => {
    expect(parseRemovalUrl(`${PUBLIC_URL}/p/${POST}`, PUBLIC_URL)).toEqual({
      kind: 'post',
      key: POST,
    });
    expect(
      parseRemovalUrl(`${PUBLIC_URL}/p/${POST.toUpperCase()}?ref=share#top`, PUBLIC_URL),
    ).toEqual({ kind: 'post', key: POST });
  });

  it('a /m/posts/ link names a media item of its post', () => {
    expect(parseRemovalUrl(`${PUBLIC_URL}/m/posts/${POST}/${MEDIA}/1080.jpg`, PUBLIC_URL)).toEqual({
      kind: 'post_media',
      key: MEDIA,
      postId: POST,
    });
  });

  it('a /c/ link names a person', () => {
    expect(parseRemovalUrl(`${PUBLIC_URL}/c/fixture-holder-001`, PUBLIC_URL)).toEqual({
      kind: 'person',
      key: 'fixture-holder-001',
    });
  });

  it('an /office/ link names an office', () => {
    expect(parseRemovalUrl(`${PUBLIC_URL}/office/zz-fixture-seat-001/`, PUBLIC_URL)).toEqual({
      kind: 'office',
      key: 'zz-fixture-seat-001',
    });
  });

  it('a /u/ link names a user, the handle lower-cased', () => {
    expect(parseRemovalUrl(`${PUBLIC_URL}/u/test_1`, PUBLIC_URL)).toEqual({
      kind: 'user',
      key: 'test_1',
    });
    expect(parseRemovalUrl(`${PUBLIC_URL}/u/Fixture.Handle`, PUBLIC_URL)).toEqual({
      kind: 'user',
      key: 'fixture.handle',
    });
  });

  it('a link on another origin is not resolved', () => {
    expect(parseRemovalUrl(`https://other.example.test/p/${POST}`, PUBLIC_URL)).toBeNull();
    expect(parseRemovalUrl(`https://app.example.test:8443/p/${POST}`, PUBLIC_URL)).toBeNull();
  });

  it('an http: link is not resolved', () => {
    expect(parseRemovalUrl(`http://app.example.test/p/${POST}`, PUBLIC_URL)).toBeNull();
  });

  it('a /p/ link without a uuid is not resolved', () => {
    expect(parseRemovalUrl(`${PUBLIC_URL}/p/x`, PUBLIC_URL)).toBeNull();
    expect(parseRemovalUrl(`${PUBLIC_URL}/p/${POST}/more`, PUBLIC_URL)).toBeNull();
  });

  it('a /m/posts/ link with too few segments is not resolved', () => {
    expect(parseRemovalUrl(`${PUBLIC_URL}/m/posts/${POST}`, PUBLIC_URL)).toBeNull();
    expect(parseRemovalUrl(`${PUBLIC_URL}/m/posts/${POST}/${MEDIA}`, PUBLIC_URL)).toBeNull();
    expect(parseRemovalUrl(`${PUBLIC_URL}/m/posts/${POST}/x/1080.jpg`, PUBLIC_URL)).toBeNull();
    expect(
      parseRemovalUrl(`${PUBLIC_URL}/m/avatars/${POST}/${MEDIA}/320.jpg`, PUBLIC_URL),
    ).toBeNull();
  });

  it('a /u/ link with no handle is not resolved', () => {
    expect(parseRemovalUrl(`${PUBLIC_URL}/u/`, PUBLIC_URL)).toBeNull();
    expect(parseRemovalUrl(`${PUBLIC_URL}/u`, PUBLIC_URL)).toBeNull();
  });

  it('anything else is not resolved', () => {
    expect(parseRemovalUrl(`${PUBLIC_URL}/`, PUBLIC_URL)).toBeNull();
    expect(parseRemovalUrl(`${PUBLIC_URL}/search?q=fixture`, PUBLIC_URL)).toBeNull();
    expect(parseRemovalUrl('not a link', PUBLIC_URL)).toBeNull();
    expect(parseRemovalUrl(`${PUBLIC_URL}/p/${POST}`, 'not a link')).toBeNull();
  });
});
