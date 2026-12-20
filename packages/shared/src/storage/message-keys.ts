// L-object-keys: a message photo's keys derive from the conversation and message ids only.

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function id(value: string): string {
  if (!UUID_PATTERN.test(value)) {
    throw new RangeError('An object key id must be a lower-case uuid');
  }
  return value;
}

/** messages/<conversation id>/<message id>/: the processed photo and its thumbnail (L-object-keys). */
export function messageMediaKeys(
  conversationId: string,
  messageId: string,
): { prefix: string; full: string; thumb: string } {
  const prefix = `messages/${id(conversationId)}/${id(messageId)}/`;
  return { prefix, full: `${prefix}1080.jpg`, thumb: `${prefix}320.jpg` };
}
