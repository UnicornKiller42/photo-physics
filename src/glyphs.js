// Line glyphs for the interface, drawn for this tool on a 24-unit grid with
// round caps, in the spirit of system symbols (not copies of any set).

const P = {
  // checks
  perspective: '<path d="M2.5 9.5h19"/><path d="M4 20.5 12 9.5l8 11"/><path d="M8.5 20.5 12 9.5l3.5 11"/>',
  shadows: '<circle cx="18" cy="5.5" r="2.25"/><path d="M8 7.5v12"/><path d="M8 19.5 3 21.5"/><path d="M5.5 19.5h13" opacity=".45"/>',
  lines: '<path d="M4 18 15 5"/><path d="M9 20 20 7"/><circle cx="4" cy="18" r="1.25"/><circle cx="15" cy="5" r="1.25"/><circle cx="9" cy="20" r="1.25"/><circle cx="20" cy="7" r="1.25"/>',
  reflections: '<path d="M7 10.5 12 3l5 7.5z"/><path d="M3 13h18"/><path d="M7 15.5 12 23l5-7.5z" stroke-dasharray="2 2.2"/>',
  grain: '<circle cx="6" cy="6" r=".9"/><circle cx="12" cy="6" r=".9"/><circle cx="18" cy="6" r=".9"/><circle cx="6" cy="12" r=".9"/><circle cx="12" cy="12" r=".9"/><circle cx="18" cy="12" r=".9"/><circle cx="6" cy="18" r=".9"/><circle cx="12" cy="18" r=".9"/><circle cx="18" cy="18" r=".9"/>',
  file: '<path d="M6 2.75h8l4.5 4.5V21.25H6z"/><path d="M14 2.75v4.5h4.5"/><path d="M9 12.5h6M9 16h6"/>',
  ai: '<rect x="6" y="6" width="12" height="12" rx="2.5"/><path d="M9.5 2.75v3.25M14.5 2.75v3.25M9.5 18v3.25M14.5 18v3.25M2.75 9.5H6M2.75 14.5H6M18 9.5h3.25M18 14.5h3.25"/><path d="M10 10h4v4h-4z"/>',
  // status
  ok: '<path d="m7 12.5 3.25 3.25L17 9"/>',
  lead: '<path d="M12 7v6.5"/><circle cx="12" cy="17" r=".6" fill="currentColor"/>',
  bad: '<path d="m8.5 8.5 7 7M15.5 8.5l-7 7"/>',
  info: '<path d="M12 11v6"/><circle cx="12" cy="7.5" r=".6" fill="currentColor"/>',
  // navigation and actions
  chevron: '<path d="m9.5 5.5 6.5 6.5-6.5 6.5"/>',
  back: '<path d="M15 4.5 7.5 12l7.5 7.5"/>',
  photo: '<rect x="2.75" y="4.75" width="18.5" height="14.5" rx="3"/><circle cx="8.5" cy="10" r="1.75"/><path d="m2.75 17 5-4.5 4 3.5 3.5-3 5.75 5"/>',
  examples: '<rect x="3" y="3" width="7.5" height="7.5" rx="2"/><rect x="13.5" y="3" width="7.5" height="7.5" rx="2"/><rect x="3" y="13.5" width="7.5" height="7.5" rx="2"/><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="2"/>',
  compare: '<rect x="2.75" y="5.5" width="8.25" height="13" rx="2"/><rect x="13" y="5.5" width="8.25" height="13" rx="2"/><path d="m5 15.5 2-2.5 1.75 2M15.25 15.5l2-2.5 1.75 2"/>',
  mark: '<path d="M4 20l1-4.5L15.5 5a2.1 2.1 0 0 1 3 3L8 18.5z"/><path d="M13.5 7l3 3"/>',
  save: '<path d="M12 3.5v11"/><path d="m7.5 10.5 4.5 4.5 4.5-4.5"/><path d="M4 16.5v2.75A1.75 1.75 0 0 0 5.75 21h12.5A1.75 1.75 0 0 0 20 19.25V16.5"/>',
  share: '<path d="M12 14.25V3.25"/><path d="m8.25 7 3.75-3.75L15.75 7"/><path d="M9 9.75H7.25A1.75 1.75 0 0 0 5.5 11.5v7.75A1.75 1.75 0 0 0 7.25 21h9.5a1.75 1.75 0 0 0 1.75-1.75V11.5a1.75 1.75 0 0 0-1.75-1.75H15"/>',
  open: '<path d="M12 15V4"/><path d="m7.5 8 4.5-4.5L16.5 8"/><path d="M4 16.5v2.75A1.75 1.75 0 0 0 5.75 21h12.5A1.75 1.75 0 0 0 20 19.25V16.5"/>',
  book: '<path d="M12 6.5C10 5 7 4.5 3.5 4.75v14C7 18.5 10 19 12 20.5c2-1.5 5-2 8.5-1.75v-14C17 4.5 14 5 12 6.5z"/><path d="M12 6.5v14"/>',
  keyboard: '<rect x="2.75" y="6" width="18.5" height="12" rx="2.5"/><path d="M6.5 10h.01M10 10h.01M13.5 10h.01M17 10h.01M8 14h8"/>',
  code: '<path d="m8.5 7-5 5 5 5M15.5 7l5 5-5 5"/>',
  limits: '<circle cx="12" cy="12" r="8.75"/><path d="M12 11v5.5"/><circle cx="12" cy="7.75" r=".6" fill="currentColor"/>',
  close: '<path d="m7 7 10 10M17 7 7 17"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  fit: '<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>',
  magnet: '<path d="M6 4v8a6 6 0 0 0 12 0V4"/><path d="M6 8h3M15 8h3"/><path d="M9 4v8a3 3 0 0 0 6 0V4"/>',
  undo: '<path d="M8.5 13.5 4 9l4.5-4.5"/><path d="M4 9h10.25a5.25 5.25 0 0 1 0 10.5H10"/>',
  redo: '<path d="m15.5 13.5 4.5-4.5-4.5-4.5"/><path d="M20 9H9.75a5.25 5.25 0 0 0 0 10.5H14"/>',
  swap: '<path d="M4 8.5h15M15.5 5 19 8.5 15.5 12"/><path d="M20 15.5H5M8.5 12 5 15.5 8.5 19"/>',
  trash: '<path d="M4.5 6.5h15"/><path d="M9.5 6.5V4.25h5V6.5"/><path d="M6.5 6.5l1 13.25h9l1-13.25"/>',
};

/** An inline SVG glyph as an element. */
export function glyph(name, cls = '') {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('aria-hidden', 'true');
  s.setAttribute('class', `gl${cls ? ` ${cls}` : ''}`);
  s.innerHTML = P[name] || '';
  return s;
}

/** Fill every <i data-glyph="name"> placeholder in the page. */
export function hydrateGlyphs(root = document) {
  for (const el of root.querySelectorAll('i[data-glyph]')) {
    el.replaceWith(glyph(el.dataset.glyph, el.className));
  }
}
