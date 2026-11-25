// Builds dist/ from src/ with no dependencies:
//   notifysphere.mjs  ES module (import NotifySphere from '.../notifysphere.mjs')
//   notifysphere.js   script tag build (window.NotifySphere)
//   notifysphere-sw.js service worker
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = readFileSync(join(root, 'src/sdk.js'), 'utf8');
const sw = readFileSync(join(root, 'src/notifysphere-sw.js'), 'utf8');
mkdirSync(join(root, 'dist'), { recursive: true });

if (!/\nexport default NotifySphere;\s*$/.test(src)) throw new Error('src/sdk.js must end with "export default NotifySphere;"');
if (/\bconsole\.(log|warn)\([^)]*apiKey/.test(src + sw)) throw new Error('never log the API key');

writeFileSync(join(root, 'dist/notifysphere.mjs'), src);
const iife = `(function () {\n'use strict';\n${src.replace(/\nexport default NotifySphere;\s*$/, '\n')}\nwindow.NotifySphere = NotifySphere;\n})();\n`;
writeFileSync(join(root, 'dist/notifysphere.js'), iife);
writeFileSync(join(root, 'dist/notifysphere-sw.js'), sw);
console.log('built dist/notifysphere.mjs, dist/notifysphere.js, dist/notifysphere-sw.js');
