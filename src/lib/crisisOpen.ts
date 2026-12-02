/**
 * Whether the crisis screen (the Crisis & Safety modal or the Help tab's crisis view) is in front, so a late AI crisis
 * verdict doesn't stack a second crisis screen on top of the one the person already opened.
 */
let shown = false;
export const crisisShown = () => shown;
export const setCrisisShown = (v: boolean) => {
  shown = v;
};
