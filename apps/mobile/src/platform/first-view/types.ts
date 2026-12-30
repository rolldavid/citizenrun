export interface FirstView {
  /**
   * Web: the `data-part` of the first view the server wrote (#os-hero) that a person has scrolled to
   * before the app stands; null at its top. Phones: null.
   */
  partRead(): string | null;
  /**
   * Web: calls `closed` once if a person closes the announcement bar on that view, or has done so
   * since the page was read. Returns the way to stop. Phones: never calls it.
   */
  onBarClosed(closed: () => void): () => void;
}

export interface ShownCardProps {
  /** The width of the window now: the card is kept only in the window it was drawn in. */
  windowWidth: number;
}
