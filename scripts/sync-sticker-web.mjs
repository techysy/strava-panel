#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const wwwDir = path.join(rootDir, 'www');
const outStaticDir = path.join(rootDir, 'sticker-web', 'static');

const SHARED_FILES = [
  'favicon.svg',
  'leaflet.css',
  'leaflet.js',
  'trackmap.js',
  'fit.js',
  'gpx.js',
  'sticker.js',
  'sticker-ui.js',
];

fs.mkdirSync(outStaticDir, { recursive: true });

for (const file of SHARED_FILES) {
  const src = path.join(wwwDir, file);
  const dst = path.join(outStaticDir, file);
  if (!fs.existsSync(src)) {
    console.error(`Missing source file: ${src}`);
    process.exit(1);
  }
  fs.copyFileSync(src, dst);
}

console.log(`Synced ${SHARED_FILES.length} shared assets to sticker-web/static/`);
