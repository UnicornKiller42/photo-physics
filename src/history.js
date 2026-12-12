// Undo and redo for the marks, as in any editor: every change to the marks
// first saves a copy of how they were, with a short label ("S6 added") that
// is read out when the change is undone or redone. Copies are whole, small
// snapshots of the marks (a few hundred points at most), so restoring one is
// simple and cannot drift. The oldest steps are dropped past the limit.
// Each stack keeps its own copy, so editing the marks after handing them over
// never changes a saved step.

export const HISTORY_LIMIT = 100;

/** A deep copy of the user's marks, detached from the live state. */
export function snapshotMarks({ constraints = [], groups = [], reflections = [], activeGroup = 0 } = {}) {
  return structuredClone({ constraints, groups, reflections, activeGroup });
}

/** Whether two snapshots hold the same marks. */
export function sameMarks(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * The two stacks. push() saves the marks as they were before a change and
 * forgets anything that could be redone. undo() and redo() take the marks as
 * they are now, keep them for the opposite direction, and return the step to
 * restore: { marks, label }.
 */
export function createHistory({ limit = HISTORY_LIMIT } = {}) {
  const past = [];
  const future = [];
  const keep = (marks) => structuredClone(marks);
  const h = {
    // idle(marks, current) true: restoring marks would change nothing. The
    // app sets it, and undo, redo and peek use it when given no skip of
    // their own, so the buttons' names and the steps taken agree.
    idle: null,
    push(marks, label = '') {
      const step = { marks: keep(marks), label };
      past.push(step);
      if (past.length > limit) past.splice(0, past.length - limit);
      future.length = 0;
      return step;
    },
    // skip(marks) true: that step would change nothing, so it is dropped.
    undo(current, skip = (m) => !!h.idle?.(m, current)) {
      let step = past.pop();
      while (step && skip?.(step.marks)) step = past.pop();
      if (!step) return null;
      future.push({ marks: keep(current), label: step.label });
      return step;
    },
    redo(current, skip = (m) => !!h.idle?.(m, current)) {
      let step = future.pop();
      while (step && skip?.(step.marks)) step = future.pop();
      if (!step) return null;
      past.push({ marks: keep(current), label: step.label });
      return step;
    },
    /** The step undo (dir -1) or redo (dir 1) would restore now, left in place. */
    peek(dir, current, skip = (m) => !!h.idle?.(m, current)) {
      const stack = dir < 0 ? past : future;
      for (let i = stack.length - 1; i >= 0; i--) if (!skip(stack[i].marks)) return stack[i];
      return null;
    },
    reset() {
      past.length = 0;
      future.length = 0;
    },
    /** The step the next undo would restore, or null. */
    top: () => past[past.length - 1] || null,
    get canUndo() { return past.length > 0; },
    get canRedo() { return future.length > 0; },
    get undoLabel() { return past[past.length - 1]?.label || ''; },
    get redoLabel() { return future[future.length - 1]?.label || ''; },
    get size() { return past.length; },
  };
  return h;
}
