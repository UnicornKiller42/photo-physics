import { test } from 'node:test';
import assert from 'node:assert/strict';
import { editorIn } from '../src/metadata.js';

// Software and CreatorTool strings that editors write.
test('editor Software strings name the editor', () => {
  for (const [s, name] of [
    ['Adobe ImageReady', 'ImageReady'],
    ['Picasa', 'Picasa'],
    ['Picasa 3.0', 'Picasa'],
    ['Affinity Photo 2.3.0', 'Affinity'],
    ['Pixelmator Pro 3.5', 'Pixelmator'],
    ['Snapseed 2.0', 'Snapseed'],
    ['Adobe Photoshop Lightroom Classic 13.0 (Macintosh)', 'Photoshop'],
    ['Lightroom Mobile', 'Lightroom'],
    ['www.photopea.com', 'photopea'],
    ['Capture One 23 Macintosh', 'Capture One'],
    ['darktable 4.6.1', 'darktable'],
    ['RawTherapee 5.10', 'RawTherapee'],
    ['paint.net 5.0.12', 'paint.net'],
    ['Microsoft Windows Photo Editor 10.0.10011.16384', 'Photo Editor'],
  ]) assert.equal(editorIn(s), name, s);
});

// Camera and phone firmware is not an editor.
test('camera firmware Software strings name no editor', () => {
  for (const s of ['Ver.1.00', 'HDR+ 1.0.123456789zd', 'iOS 17.2', '17.2', 'Firmware Version 1.10', 'ILCE-7M4 v2.01', 'Canon EOS R5 Firmware Version 1.8.1', 'Canvas 3']) {
    assert.equal(editorIn(s), null, s);
  }
});
