import type { ReactElement } from 'react';

/** The one discussion of an office or a person, as their page has them (D-1175). */
export type DiscussSubject = {
  kind: 'office' | 'person';
  id: string;
  slug: string;
  /** The office's title, or the person's public name. */
  name: string;
  /** Where the office is, or the one a person holds or runs for; null where it is not known. */
  place: string | null;
};

/**
 * How the way into a discussion is drawn where it stands: the word, or the sign alone where a bar
 * has no room for a third word. Both are named for the subject.
 */
export type DiscussForm = { look: 'button' | 'icon'; size: 'md' | 'lg'; fullWidth: boolean };

/** Draws the way into the discussion of the page it is given to. */
export type DiscussSlot = (entry: DiscussForm & { subject: DiscussSubject }) => ReactElement;
