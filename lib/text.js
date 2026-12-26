/** Text helpers for the local Chinese-usage signal. No message text is stored. */

const HAN_RE = /\p{Script=Han}/gu;
const LATIN_RE = /\p{Script=Latin}/gu;

/** Count Han and Latin letters in a piece of text. */
export function countLanguage(text) {
  if (typeof text !== 'string' || text.length === 0) return { han: 0, latin: 0 };
  // Bound work for pathological pastes; language ratios are approximate anyway.
  const sample = text.length > 200000 ? text.slice(0, 200000) : text;
  const han = sample.match(HAN_RE)?.length ?? 0;
  const latin = sample.match(LATIN_RE)?.length ?? 0;
  return { han, latin };
}

function blockText(block) {
  if (!block || typeof block !== 'object') return '';
  // Only direct user text blocks are counted. Tool results, images, etc. are ignored.
  if (block.type === 'text' && typeof block.text === 'string') return block.text;
  return '';
}

/** Join the direct text blocks of user messages (pre-step payload). */
export function extractUserText(messages) {
  if (!Array.isArray(messages)) return '';
  const parts = [];
  for (const message of messages) {
    if (!message || typeof message !== 'object') continue;
    if (typeof message.role === 'string' && message.role !== 'user') continue;
    if (typeof message.content === 'string') {
      parts.push(message.content);
      continue;
    }
    if (!Array.isArray(message.content)) continue;
    for (const block of message.content) {
      const text = blockText(block);
      if (text) parts.push(text);
    }
  }
  return parts.join('\n');
}
