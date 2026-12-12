// The phone's bottom sheet: three detents (peek, half, full), 1:1 tracking
// while the finger is down, rubber-banding past the ends, and on release a
// spring seeded with the finger's velocity towards the detent the fling
// projects to. Only active while `enabled` (the desktop shows a sidebar).

import { spring, rubberband, project, reducedMotion } from './spring.js';

const ORDER = ['peek', 'half', 'full'];

/**
 * @param {HTMLElement} el the sheet
 * @param {{grip:HTMLElement, header:HTMLElement, scroller:HTMLElement,
 *   peek:()=>number, peekEnd?:()=>Element|null, onMove?:(visible:number)=>void,
 *   onTarget?:(detent:string, how:{from:string, drag:boolean})=>void,
 *   onSettle?:(detent:string)=>void, announce?:(text:string)=>void}} o
 */
export function createSheet(el, o) {
  let enabled = false;
  let detent = 'peek';
  let y = 0; // translateY in px; 0 = full
  let anim = null;
  let drag = null;

  const full = () => el.offsetHeight;
  // Detents stay in order (peek <= half <= full) even on very short screens,
  // where the peek's minimum can exceed half the window.
  const visibleOf = (d) => {
    const H = full();
    if (d === 'full') return H;
    const peek = Math.min(H, Math.round(o.peek()));
    if (d === 'peek') return peek;
    return Math.max(peek, Math.min(H, Math.round(window.innerHeight * 0.52)));
  };
  const yOf = (d) => full() - visibleOf(d);

  function write(v) {
    y = v;
    el.style.transform = `translate3d(0, ${v}px, 0)`;
    o.onMove?.(full() - v);
  }

  function stopAnim() {
    if (anim) { anim.stop(); anim = null; }
  }

  // The grip is a real button: its name says what pressing it will do. The
  // panel holds the findings or, while marking, the marking tools, so the
  // names speak only of the panel.
  const gripBtn = o.grip.querySelector('button') || o.grip;
  const GRIP_LABEL = { peek: 'Raise the panel', half: 'Raise the panel to full height', full: 'Lower the panel' };
  function labelGrip() {
    if (!enabled) { gripBtn.removeAttribute('aria-expanded'); return; }
    gripBtn.setAttribute('aria-label', GRIP_LABEL[detent]);
    gripBtn.setAttribute('aria-expanded', String(detent === 'full'));
  }
  // After the grip is used, say where the panel went: the button's new name
  // alone is not always read out again.
  const SAID = { peek: 'Panel lowered', half: 'Panel at half height', full: 'Panel fully open' };
  const say = (d) => o.announce?.(SAID[d]);

  // At the lowest detent only the top of the page shows (up to `peekEnd`,
  // the answer or the finding's title). Everything after it sits below the
  // screen, so it is made inert: a screen reader cannot swipe into it and Tab
  // skips it. The grip is the way in: raising the panel brings it back. At
  // half and full height content below the screen stays reachable, and
  // focusing it opens the panel fully (see focusin below).
  let shut = [];
  function sync() {
    const anchor = enabled && detent === 'peek' ? o.peekEnd?.() : null;
    const next = [];
    for (let n = anchor; n && n !== o.scroller && o.scroller.contains(n); n = n.parentElement) {
      for (let s = n.nextElementSibling; s; s = s.nextElementSibling) next.push(s);
    }
    // Focus inside what is about to go inert would be dropped on the body;
    // keep it in the panel, on the grip.
    const a = document.activeElement;
    if (a && next.some((n) => n.contains(a))) gripBtn.focus({ preventScroll: true });
    for (const n of shut) if (!next.includes(n)) n.inert = false;
    for (const n of next) n.inert = true;
    shut = next;
  }

  // `drag`: a drag let go here. onTarget hears where the sheet is heading,
  // where it was and whether a finger sent it, so the photo can reframe
  // the same way after a drag as after a tap on the grip or a move by the app.
  function settle(d, { animate = true, velocity = 0, drag: dragged = false } = {}) {
    if (!enabled) return;
    const from = detent;
    detent = d;
    el.dataset.detent = d;
    labelGrip();
    sync();
    // The list scrolls at half and full height. At half the sheet's lower
    // part is below the screen, so the list gets that much room at its end
    // (--sheet-hidden, a spacer in style.css): its last row can then scroll
    // up into view. At the lowest detent the list rests at its top.
    o.scroller.style.overflowY = d === 'peek' ? 'hidden' : 'auto';
    el.style.setProperty('--sheet-hidden', `${d === 'half' ? Math.max(0, yOf('half')) : 0}px`);
    if (d === 'peek') o.scroller.scrollTop = 0;
    stopAnim();
    const target = yOf(d);
    o.onTarget?.(d, { from, drag: dragged });
    if (!animate || reducedMotion.matches) {
      write(target);
      o.onSettle?.(d);
      return;
    }
    // A fling carries force, so it may overshoot a little; a tap does not.
    const damping = Math.abs(velocity) > 400 ? 0.86 : 1;
    anim = spring([y], [target], ([v]) => write(v), {
      response: 0.36,
      damping,
      velocity: [velocity],
      onDone: () => { anim = null; o.onSettle?.(d); },
    });
    if (anim) anim.target = target;
  }

  // ---------- tracking ----------

  // `t`: when the finger was at clientY. A drag that starts once the finger
  // has crossed the slop passes the time it went down, so its first moves
  // are not read as covering the slop in no time (a flick that lifts after
  // one move would carry no speed, a longer one far too much).
  function begin(clientY, t = performance.now()) {
    stopAnim();
    drag = { startY: clientY, startPos: y, samples: [{ t, y: clientY }] };
    el.classList.add('dragging');
  }

  function move(clientY) {
    if (!enabled) return;
    const H = full();
    const min = 0;
    const max = yOf('peek');
    let v = drag.startPos + (clientY - drag.startY);
    if (v < min) v = min - rubberband(min - v, H);
    if (v > max) v = max + rubberband(v - max, H);
    write(v);
    const now = performance.now();
    drag.samples.push({ t: now, y: clientY });
    while (drag.samples.length > 2 && now - drag.samples[0].t > 100) drag.samples.shift();
  }

  function end() {
    const s = drag.samples;
    drag = null;
    el.classList.remove('dragging');
    const a = s[0];
    const b = s[s.length - 1];
    const dt = (b.t - a.t) / 1000;
    // A pointer that stopped before letting go carries no fling, however
    // fast its last moves were (no events arrive while it holds still).
    const still = performance.now() - b.t > 80;
    // Two coalesced events a millisecond apart (a jumpy mouse, a dropped
    // frame) would read as an impossible fling and throw the sheet far past
    // its end, so cap it near the fastest real flick.
    const MAX_V = 6000;
    const raw = dt > 0 && !still ? (b.y - a.y) / dt : 0; // px/s, down is positive
    const velocity = Math.max(-MAX_V, Math.min(MAX_V, raw));
    const projected = y + project(velocity, 0.995);
    let best = detent;
    let bd = Infinity;
    for (const d of ORDER) {
      const dist = Math.abs(yOf(d) - projected);
      if (dist < bd) { bd = dist; best = d; }
    }
    settle(best, { velocity, drag: true });
  }

  // Who gets a vertical gesture, the sheet or the list. The grip and the
  // header always move the sheet. Elsewhere the list keeps the gesture
  // whenever it can scroll (always at full height; at half height when its
  // rows run past the bottom of the screen), and only a pull down from its
  // top moves the sheet. A list with nothing to scroll leaves every drag to
  // the sheet, as at the lowest detent.
  const listScrolls = () => detent === 'full' ||
    (detent === 'half' && o.scroller.scrollHeight > o.scroller.clientHeight + 1);
  const sheetTakes = (dy, inHeader) => inHeader || !listScrolls() || (o.scroller.scrollTop <= 0 && dy > 0);

  // A box inside the list that scrolls on its own (the File card's details):
  // the nearest one above the finger, if any.
  function innerScroller(n) {
    if (typeof getComputedStyle !== 'function') return null;
    for (; n && n !== o.scroller && n !== el; n = n.parentElement) {
      if (n.scrollHeight > n.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(n).overflowY)) return n;
    }
    return null;
  }
  // Whether that box can still scroll the way the finger goes (dy > 0: down,
  // so its content moves back towards its top).
  const canScroll = (n, dy) => (dy > 0 ? n.scrollTop > 0 : n.scrollTop + n.clientHeight < n.scrollHeight - 1);

  // Touch: the gesture is decided once, after 6px of movement (see sheetTakes).
  // A second finger ends the gesture: a drag under way settles at the nearest
  // detent instead of freezing between two. A pencil on an iPad also sends
  // pen pointer events, so it is left to the pointer path below.
  let t0 = null;
  el.addEventListener('touchstart', (e) => {
    const t = e.touches[0];
    if (t?.touchType === 'stylus') return;
    // A mouse or pen press already owns the sheet (a palm resting on an
    // iPad while the pencil drags): a finger must not start a second drag
    // from its own position, which would make the sheet jump.
    if (p0) { t0 = null; return; }
    if (!enabled || e.touches.length !== 1) {
      if (drag && !p0) end();
      t0 = null;
      return;
    }
    t0 = { x: t.clientX, y: t.clientY, t: performance.now(), lastY: t.clientY, decided: false, dragging: false, scrolling: false, inHeader: o.header.contains(e.target) || o.grip.contains(e.target) };
    t0.inner = t0.inHeader || detent === 'peek' ? null : innerScroller(e.target);
    if (anim) { begin(t.clientY); t0.decided = true; t0.dragging = true; } // catch it mid-flight
  }, { passive: true });

  el.addEventListener('touchmove', (e) => {
    if (!t0) return;
    // A second finger that landed outside the sheet (on the photo) sends no
    // touchstart here, but `touches` counts it: end the gesture as above.
    if (e.touches.length !== 1) {
      if (drag && !p0) end();
      t0 = null;
      return;
    }
    const t = e.touches[0];
    const dx = t.clientX - t0.x;
    const dy = t.clientY - t0.y;
    if (!t0.decided) {
      if (Math.hypot(dx, dy) < 6) return;
      t0.decided = true;
      const vertical = Math.abs(dy) > Math.abs(dx);
      // An inner box that can still scroll this way keeps the gesture.
      const inner = vertical && t0.inner && canScroll(t0.inner, dy);
      t0.dragging = vertical && !inner && sheetTakes(dy, t0.inHeader);
      t0.scrolling = !t0.dragging && vertical;
      if (t0.dragging) begin(t0.y, t0.t);
    } else if (t0.scrolling && detent !== 'peek' && o.scroller.scrollTop <= 0 && t.clientY > t0.lastY &&
        !(t0.inner && t0.inner.scrollTop > 0)) {
      // The list was scrolled back to its top and the finger keeps pulling
      // down (an inner box too, if the finger is in one): the same gesture
      // hands over to the sheet, from where the finger is now, so nothing jumps.
      t0.scrolling = false;
      t0.dragging = true;
      begin(t.clientY);
    }
    t0.lastY = t.clientY;
    if (t0.dragging) {
      if (e.cancelable) e.preventDefault();
      move(t.clientY);
    }
  }, { passive: false });

  // Whatever started it, a touch drag ends when the fingers lift (one
  // driven by a pointer ends with that pointer).
  const touchEnd = () => {
    if (drag && !p0) end();
    t0 = null;
  };
  el.addEventListener('touchend', touchEnd);
  el.addEventListener('touchcancel', touchEnd);

  // Mouse and pen: the same gesture as a finger. The whole sheet drags and
  // follows the pointer 1:1, with the same rule for a list that scrolls. Until
  // the pointer has moved past the slop, moves are watched on the window (the
  // grip is a thin strip, so the pointer leaves it at once); once the drag
  // starts, the sheet captures the pointer so the photo's canvas below never
  // sees it. Capturing only then keeps plain clicks on rows and buttons
  // working.
  let p0 = null;
  const FIELD = 'input, textarea, select, [contenteditable=""], [contenteditable="true"]';
  const startPointerDrag = (e) => {
    p0.dragging = true;
    try { el.setPointerCapture(p0.id); } catch {}
    window.getSelection?.()?.removeAllRanges();
    begin(p0.y, p0.t);
  };
  const onPointerMove = (e) => {
    if (!p0 || e.pointerId !== p0.id) return;
    // No button held: the release never arrived (a context menu or another
    // window took it). Treat this move as the release.
    if (e.buttons === 0) { onPointerUp(e); return; }
    if (!p0.dragging) {
      if (p0.decided) return;
      const dx = e.clientX - p0.x;
      const dy = e.clientY - p0.y;
      if (Math.hypot(dx, dy) < 6) return;
      p0.decided = true;
      const vertical = Math.abs(dy) > Math.abs(dx);
      if (!(vertical && sheetTakes(dy, p0.inHeader))) return;
      startPointerDrag(e);
    }
    e.preventDefault();
    move(e.clientY);
  };
  // Forget the press; true if it was dragging the sheet.
  const release = () => {
    const dragging = p0.dragging;
    p0 = null;
    window.removeEventListener('pointermove', onPointerMove, true);
    window.removeEventListener('pointerup', onPointerUp, true);
    window.removeEventListener('pointercancel', onPointerUp, true);
    return dragging;
  };
  // A press the page loses track of (a context menu opened, the window lost
  // focus) ends here: no pointerup may ever come for it.
  const abandon = () => {
    if (!p0) return;
    if (release() && drag) end();
  };
  window.addEventListener('contextmenu', abandon, true);
  window.addEventListener('blur', abandon);
  const onPointerUp = (e) => {
    if (!p0 || e.pointerId !== p0.id) return;
    if (release() && drag) {
      end();
      // The drag should not also count as a click on what it started on.
      const eat = (ev) => { ev.stopPropagation(); ev.preventDefault(); };
      window.addEventListener('click', eat, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', eat, { capture: true }), 0);
    }
  };
  el.addEventListener('pointerdown', (e) => {
    // Ctrl+click is a right click on a Mac: it opens a context menu.
    if (!enabled || e.pointerType === 'touch' || e.button !== 0 || e.ctrlKey) return;
    // The same pointer pressed again: its release was lost, start afresh.
    if (p0 && e.pointerId === p0.id) abandon();
    // Another pointer, or a finger already dragging the sheet, keeps it.
    if (p0 || drag) return;
    if (e.target.closest?.(FIELD)) return;
    p0 = {
      id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), decided: false, dragging: false,
      inHeader: o.header.contains(e.target) || o.grip.contains(e.target),
    };
    window.addEventListener('pointermove', onPointerMove, true);
    window.addEventListener('pointerup', onPointerUp, true);
    window.addEventListener('pointercancel', onPointerUp, true);
    if (anim) { p0.decided = true; startPointerDrag(e); } // catch it mid-flight
  });

  // The grip is also a button: a tap steps through the detents.
  o.grip.addEventListener('click', (e) => {
    if (!enabled) return;
    const next = detent === 'peek' ? 'half' : detent === 'half' ? 'full' : 'peek';
    settle(next, { animate: e.detail !== 0 }); // no animation for the keyboard
    say(next);
  });

  // At the lowest detent a tap on what shows (the answer, or the finding's
  // title) raises the panel to half height, where the rest can be read.
  // Controls keep their own meaning. No focus stop is added for this: from
  // the keyboard and a screen reader, the grip already raises the panel.
  const CONTROL = 'a, button, input, select, textarea, summary, label, [role="button"], [tabindex]:not([tabindex="-1"])';
  o.scroller.addEventListener('click', (e) => {
    if (!enabled || detent !== 'peek' || drag || e.defaultPrevented) return;
    if (e.target.closest?.(CONTROL)) return;
    settle('half', { animate: e.detail !== 0 });
    say('half');
  });

  // Keyboard on the grip: Up and Down step one detent (Enter and Space cycle).
  gripBtn.addEventListener('keydown', (e) => {
    if (!enabled || e.metaKey || e.ctrlKey || e.altKey) return;
    const i = ORDER.indexOf(detent);
    const to = { ArrowUp: i + 1, ArrowDown: i - 1, PageUp: i + 1, PageDown: i - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    e.stopPropagation();
    const d = ORDER[Math.max(0, Math.min(ORDER.length - 1, to))];
    if (d !== detent) { settle(d, { animate: false }); say(d); }
  });

  // At half height, tabbing (or a screen reader) into content below the
  // screen opens the panel fully and scrolls that content into view, so
  // nothing is reachable only by dragging. (At the lowest detent that content
  // is inert, see sync; the grip raises the panel.)
  el.addEventListener('focusin', (e) => {
    if (!enabled || drag || !o.scroller.contains(e.target)) return;
    // Focus that follows a tap (no ring) must not throw the sheet open.
    let keyboard = true;
    try { keyboard = e.target.matches(':focus-visible'); } catch {}
    if (!keyboard) return;
    const r = e.target.getBoundingClientRect();
    const bottom = window.innerHeight;
    if (detent !== 'full' && r.bottom > bottom - 2) settle('full', { animate: false });
    if (detent === 'full') {
      const s = o.scroller.getBoundingClientRect();
      const r2 = e.target.getBoundingClientRect();
      if (r2.top < s.top || r2.bottom > Math.min(s.bottom, bottom)) e.target.scrollIntoView({ block: 'nearest' });
    }
  });

  // A rotation or window resize changes every detent; the panel's own size
  // tells us first (the photo stage may not change size, e.g. at full).
  if (typeof ResizeObserver === 'function') {
    let lastH = 0;
    new ResizeObserver(() => {
      const H = el.offsetHeight;
      if (H === lastH) return;
      lastH = H;
      api.refresh(false);
    }).observe(el);
  }

  const api = {
    get detent() { return detent; },
    get enabled() { return enabled; },
    visible: () => (enabled ? full() - y : 0),
    visibleOf,
    /** Re-apply what is reachable at this detent, e.g. after the page changed. */
    sync,
    /** Turn the sheet on or off; `animate` raises it from below the screen. */
    enable(on, { animate = false } = {}) {
      enabled = on;
      stopAnim();
      if (on) {
        if (animate && !reducedMotion.matches) write(full());
        settle(detent, { animate });
      } else {
        // A drag under way (a phone rotated mid-drag) is dropped: its later
        // moves and lift must write nothing onto the sidebar.
        drag = null;
        t0 = null;
        if (p0) release();
        el.classList.remove('dragging');
        el.style.transform = '';
        o.scroller.style.overflowY = '';
        el.style.removeProperty('--sheet-hidden');
        delete el.dataset.detent;
        labelGrip();
        sync();
      }
    },
    /** Move to a detent; only upwards unless `force`. */
    to(d, { animate = true, force = true } = {}) {
      if (!enabled) return;
      if (!force && ORDER.indexOf(d) <= ORDER.indexOf(detent)) return;
      settle(d, { animate });
    },
    /** Re-apply the current detent after a size or content change. */
    refresh(animate = false) {
      sync();
      if (!enabled || drag) return;
      const target = yOf(detent);
      if (anim ? Math.abs(anim.target - target) < 1 : Math.abs(y - target) < 1) return;
      settle(detent, { animate, velocity: anim ? anim.velocity()[0] : 0 });
    },
  };
  return api;
}
