import type { KeyboardEvent } from 'react';

/** Marks an element as a stop for arrow-key movement in the filters panel. */
export const FILTER_NAV_ATTRIBUTE = 'data-filter-nav';

function isVisible(element: HTMLElement) {
  return element.checkVisibility?.() ?? true;
}

/**
 * Move through the filters panel like a tree: up and down between fields and
 * values, right and left to open and close a field, Enter to apply a value.
 */
export function handleFilterKeyDown(event: KeyboardEvent<HTMLElement>) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const target = event.target;
  if (!(target instanceof HTMLElement)) return;
  const kind = target.getAttribute(FILTER_NAV_ATTRIBUTE);
  if (!kind && !(event.key === 'ArrowDown' && target.matches('input'))) return;

  const items = Array.from(
    event.currentTarget.querySelectorAll<HTMLElement>(
      `[${FILTER_NAV_ATTRIBUTE}]`,
    ),
  ).filter(isVisible);
  const index = items.indexOf(target);
  const isExpanded = target.getAttribute('aria-expanded') === 'true';
  let next: HTMLElement | undefined;

  switch (event.key) {
    case 'ArrowDown':
      next = kind
        ? items[index + 1]
        : items.find(
            item =>
              target.compareDocumentPosition(item) &
              Node.DOCUMENT_POSITION_FOLLOWING,
          );
      break;
    case 'ArrowUp':
      next = items[index - 1];
      break;
    case 'Home':
      next = items[0];
      break;
    case 'End':
      next = items[items.length - 1];
      break;
    case 'ArrowRight':
      if (kind === 'field' && !isExpanded) target.click();
      else next = items[index + 1];
      break;
    case 'ArrowLeft':
      if (kind === 'field' && isExpanded) target.click();
      else
        next = items
          .slice(0, index)
          .findLast(
            item => item.getAttribute(FILTER_NAV_ATTRIBUTE) === 'field',
          );
      break;
    case 'Enter':
      if (kind !== 'value') return;
      target.click();
      break;
    default:
      return;
  }
  // The accordion has its own arrow handling, which only knows one group.
  event.preventDefault();
  event.stopPropagation();
  next?.focus();
}
