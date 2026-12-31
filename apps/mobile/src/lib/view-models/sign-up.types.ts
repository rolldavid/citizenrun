export type SignUpMethod = 'passkey' | 'apple' | 'google' | 'email';

/** What an action is about: the office or the person, as the prompt and the kept action show it. */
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
    };
