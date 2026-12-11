// The app's release, printed on report images so a verdict can be traced to
// the build that gave it. Bump APP_VERSION (the release date, with .2, .3 for
// a second release that day) on each release.
export const APP_VERSION = '2026-12-11';

// The offline shell's stamp: a hash of every file sw.js precaches (this
// line's own value left out), the same value as VERSION in sw.js. Never edit
// it by hand: after changing any precached file, run
//   node scripts/shell-version.js --write
// test/pwa-update.test.js fails until it matches. src/pwa.js uses it to tell
// whether this page already runs the version a new worker brings, and sw.js
// reads it from this file to keep each page on the version it started with.
export const SHELL_VERSION = '57dae704ff1c876d';
