/* Picks a lane for a new comment so that it does not overlap the previous comment in that lane.
   Every comment takes the same time (duration) to cross, so longer comments move faster.
   A new comment fits behind the previous one when both hold:
     1. the previous one has fully entered the screen (plus a gap) when the new one appears;
     2. the new (maybe faster) one does not reach the previous one before that leaves the screen. */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory();
  else root.DanmakuLanes = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function createLanes() {
    let lanes = [];

    /* Earliest time a comment of `width` could start in `lane` without overlap. */
    function readyAt(lane, width, screen, duration, gap) {
      const prev = lanes[lane];
      if (!prev) return -Infinity;
      const vPrev = (screen + prev.width) / duration;
      const vNew = (screen + width) / duration;
      const entered = prev.start + (prev.width + gap) / vPrev;
      const noCatchUp = prev.start + duration - screen / vNew;
      return Math.max(entered, noCatchUp);
    }

    return {
      /* Returns the lane index. If all lanes are busy, the one that frees up soonest is used (overlap). */
      place({ now, width, screen, duration, count, gap = 24 }) {
        if (lanes.length !== count) lanes = Array.from({ length: count }, (_, i) => lanes[i] || null);
        let best = 0, bestAt = Infinity;
        for (let i = 0; i < count; i++) {
          const at = readyAt(i, width, screen, duration, gap);
          if (at <= now) { best = i; bestAt = at; break; }
          if (at < bestAt) { best = i; bestAt = at; }
        }
        lanes[best] = { start: now, width };
        return best;
      },
      reset() { lanes = []; }
    };
  }

  return Object.freeze({ createLanes });
});
