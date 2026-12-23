import type { ReactElement } from 'react';

export type SignUpMethod = 'apple' | 'google' | 'email';

/** What an action is about: the office, the person or the post, as the prompt and the kept action show it. */
export type SignUpSubject =
  | {
      kind: 'office';
      /** The office's title, as the caller shows it. */
      title: string;
      /** Its place and its filing date; null where neither is known. */
      detail: string | null;
      /** The office type's illustration id; null where the caller has no office type. */
      illustration: string | null;
    }
  | {
      kind: 'person';
      title: string;
      detail: string | null;
      /** The person's photo; null draws the initials. */
      image: { key: string; url: string } | null;
    }
  | {
      kind: 'post';
      /** Who posted it. */
      title: string;
      /** The first line of its caption; null where it has none. */
      detail: string | null;
      /** Its picture, which fills the square it is drawn in; null draws none. */
      thumbnail: ReactElement | null;
    };
