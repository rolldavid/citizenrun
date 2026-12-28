/** What says something with no text: a picture, or a control. */
const SAYS = 'svg, img, [role="img"], [role="button"], [role="link"], [role="progressbar"]';
/** From a head up to the box that holds its whole section, at the most. */
const LEVELS = 4;

function saysSomething(element: Element): boolean {
  return element.textContent.trim() !== '' || element.querySelector(SAYS) !== null;
}

/** Whether something stands under the head in its section. What trails it on its own line is none. */
function hasContent(head: Element): boolean {
  let part = head;
  for (let level = 0; level < LEVELS; level += 1) {
    const whole = part.parentElement;
    if (whole === null) return false;
    const own = part;
    const isLine = getComputedStyle(whole).flexDirection === 'row';
    if (!isLine && [...whole.children].some((each) => each !== own && saysSomething(each))) {
      return true;
    }
    part = whole;
  }
  return false;
}

/**
 * The section heads in the page with nothing under them, and the cards that hold nothing: a person
 * reads a title or sees a white box, and there is no more to it. Empty where the page is whole.
 */
export function emptySections(root: ParentNode = document): string[] {
  const heads = [...root.querySelectorAll('h2, h3')].filter((head) => !hasContent(head));
  // A card is raised and keeps room inside its edges; a line or a ground has none.
  const cards = [...root.querySelectorAll('div[style*="box-shadow"][style*="padding"]')].filter(
    (box) => !saysSomething(box),
  );
  return [...heads.map((head) => `head: ${head.textContent}`), ...cards.map(() => 'card')];
}
