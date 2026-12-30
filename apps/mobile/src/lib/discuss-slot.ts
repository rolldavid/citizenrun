import type { ReactElement } from 'react';

import type { DiscussionSubject } from './discuss';

/** The one discussion of an office or a person, as their page has them (D-1175). */
export type DiscussSubject = DiscussionSubject;

/**
 * How the way into a discussion is drawn where it stands: the word, or the sign alone where a bar
 * has no room for a third word. Both are named for the subject.
 */
export type DiscussForm = { look: 'button' | 'icon'; size: 'md' | 'lg'; fullWidth: boolean };

/** Draws the way into the discussion of the page it is given to. */
export type DiscussSlot = (entry: DiscussForm & { subject: DiscussSubject }) => ReactElement;
