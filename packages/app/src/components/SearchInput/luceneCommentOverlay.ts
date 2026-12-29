/** Keep visible highlighting on the same glyphs the native textarea edits. */
export function syncLuceneCommentOverlay(
  input: HTMLTextAreaElement,
  overlay: HTMLPreElement,
) {
  const container = overlay.parentElement;
  if (!container) return;
  const style = input.ownerDocument.defaultView?.getComputedStyle(input);
  if (!style) return;
  const properties = [
    'fontFamily',
    'fontSize',
    'fontWeight',
    'fontStyle',
    'fontStretch',
    'fontVariant',
    'fontKerning',
    'fontFeatureSettings',
    'fontVariationSettings',
    'fontVariantLigatures',
    'lineHeight',
    'letterSpacing',
    'wordSpacing',
    'textIndent',
    'textTransform',
    'textAlign',
    'direction',
    'unicodeBidi',
    'tabSize',
    'whiteSpace',
    'wordBreak',
    'overflowWrap',
    'paddingTop',
    'paddingRight',
    'paddingBottom',
    'paddingLeft',
  ] as const;
  for (const property of properties) overlay.style[property] = style[property];
  const inputRect = input.getBoundingClientRect();
  const containerRect = container.getBoundingClientRect();
  // The input is borderless. Exclude native scrollbars from the painted viewport.
  const scrollbarWidth = Math.max(0, input.offsetWidth - input.clientWidth);
  const scrollbarHeight = Math.max(0, input.offsetHeight - input.clientHeight);
  overlay.style.left = `${inputRect.left - containerRect.left + container.scrollLeft}px`;
  overlay.style.top = `${inputRect.top - containerRect.top + container.scrollTop}px`;
  overlay.style.width = `${Math.max(0, (parseFloat(style.width) || inputRect.width) - scrollbarWidth)}px`;
  overlay.style.height = `${Math.max(0, (parseFloat(style.height) || inputRect.height) - scrollbarHeight)}px`;
  overlay.scrollTop = input.scrollTop;
  overlay.scrollLeft = input.scrollLeft;
}

/** Where the character at `offset` of the query is painted. */
export function getOverlayTextRect(
  overlay: HTMLPreElement,
  offset: number,
): DOMRect | undefined {
  const document = overlay.ownerDocument;
  const walker = document.createTreeWalker(overlay, NodeFilter.SHOW_TEXT);
  let remaining = offset;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const length = node.textContent?.length ?? 0;
    if (remaining < length) {
      const range = document.createRange();
      range.setStart(node, remaining);
      range.setEnd(node, remaining + 1);
      // jsdom has no text layout.
      return range.getBoundingClientRect?.();
    }
    remaining -= length;
  }
  return undefined;
}
