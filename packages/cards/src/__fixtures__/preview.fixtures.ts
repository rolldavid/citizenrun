import { BRAND } from '@citizenrun/shared';
import type { PreviewFrameInput } from '../preview/types.ts';
import { RUN_AGAINST_FIXTURES } from './office.fixtures.ts';

// CARD-tests: the fixtures of the link preview. The office is the invented fixture office, every
// person and handle is invented, and the host is the product's name on a reserved test domain.

export const PREVIEW_FIXTURE_NAMES = [
  'office',
  'candidate',
  'candidateNoOffice',
  'user',
  'userNameNotDrawable',
  'post',
  'default',
] as const;
export type PreviewFixtureName = (typeof PREVIEW_FIXTURE_NAMES)[number];

/** The host every fixture's link is on. */
export const PREVIEW_FIXTURE_HOST = `${BRAND.slug}.test`;

const { known } = RUN_AGAINST_FIXTURES;
const host = PREVIEW_FIXTURE_HOST;

/** The seven preview inputs. `postImage` is the JPEG data URI the server test reads from __fixtures__/photo.jpg. */
export function previewFixtures(postImage: string): Record<PreviewFixtureName, PreviewFrameInput> {
  return {
    // A known office: its canvas, its title and place, the whole deal and the caution line.
    office: {
      type: 'office',
      format: 'preview',
      theme: 'light',
      data: known,
      photoDataUri: null,
      link: { host, path: `/office/${known.office.slug}` },
    },
    // A person who filed for that office: the name, the line of the filing, the office's deal.
    candidate: {
      type: 'person',
      format: 'preview',
      name: 'Fixture Candidate Lee',
      status: 'filed',
      officeTitle: known.office.title,
      officeCard: known,
      photoDataUri: null,
      link: { host, path: '/c/fixture-candidate-lee' },
    },
    // A person with no candidacy and no seat: the empty chair and the public-records line.
    candidateNoOffice: {
      type: 'person',
      format: 'preview',
      name: 'Fixture Person Ortiz',
      status: 'none',
      officeTitle: null,
      officeCard: null,
      photoDataUri: null,
      link: { host, path: '/c/fixture-person-ortiz' },
    },
    user: {
      type: 'user',
      format: 'preview',
      handle: 'test_wren',
      name: 'Wren Fixture',
      link: { host, path: '/u/test_wren' },
    },
    // A name the face cannot draw: the handle is the title, and the second line shows it too (D-271).
    userNameNotDrawable: {
      type: 'user',
      format: 'preview',
      handle: 'test_li',
      name: '李 Fixture',
      link: { host, path: '/u/test_li' },
    },
    post: {
      type: 'post',
      format: 'preview',
      handle: 'test_wren',
      name: 'Wren Fixture',
      imageDataUri: postImage,
      caption:
        'Fixture caption: the county budget hearing ran long, and three of us stayed to speak about the water rates before the vote.',
      link: { host, path: '/p/0195d2c4-0000-7000-8000-000000000001' },
    },
    default: { type: 'default', format: 'preview', link: { host, path: '/' } },
  };
}
