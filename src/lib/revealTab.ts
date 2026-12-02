/** Where a tab sits in its row, and the part of the row on screen: all in the row's own points. */
export interface TabSpot { x: number; width: number }

/** Room kept between a revealed tab and the row's edge, so the next tab peeks in and the row reads as scrollable. */
export const REVEAL_EDGE = 16;

/**
 * How far a sideways row of tabs has to be scrolled for one tab to be in view: null when it already is (nothing
 * moves), else the nearest offset that shows the whole tab with a little room beside it. A tab wider than the row
 * shows from its start.
 */
export function revealOffset(tab: TabSpot, scrolled: number, rowWidth: number, edge = REVEAL_EDGE): number | null {
  if (!(rowWidth > 0) || !(tab.width > 0)) return null;
  const start = tab.x;
  const end = tab.x + tab.width;
  if (start >= scrolled && end <= scrolled + rowWidth) return null;
  if (start < scrolled || tab.width + edge > rowWidth) return Math.max(0, start - edge);
  return Math.max(0, end + edge - rowWidth);
}
