#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const wwwDir = path.join(rootDir, 'www');
const stickerWebDir = path.join(rootDir, 'sticker-web');
const extDir = path.join(rootDir, 'extension');
const extSharedDir = path.join(extDir, 'shared');
const extStudioDir = path.join(extDir, 'studio');
const extStudioStaticDir = path.join(extStudioDir, 'static');

const CONTENT_SHARED = ['fit.js', 'gpx.js', 'sticker.js'];
const STUDIO_ROOT_FILES = ['sticker-icon.svg', 'sticker-web.css', 'sticker-web.js'];
const STUDIO_STATIC_FILES = [
  'favicon.svg',
  'leaflet.css',
  'leaflet.js',
  'trackmap.js',
  'fit.js',
  'gpx.js',
  'sticker.js',
  'sticker-ui.js',
];

// 1. 先同步 www/ -> sticker-web/static/
execFileSync(process.execPath, [path.join(__dirname, 'sync-sticker-web.mjs')], { stdio: 'inherit' });

// 2. 同步内容脚本纯逻辑模块到 extension/shared/
fs.mkdirSync(extSharedDir, { recursive: true });
for (const file of CONTENT_SHARED) {
  fs.copyFileSync(path.join(wwwDir, file), path.join(extSharedDir, file));
}

// 3. 同步改造后的 sticker-web/ 到 extension/studio/ 并注入 ../ext-bridge.js
fs.mkdirSync(extStudioStaticDir, { recursive: true });
for (const file of STUDIO_ROOT_FILES) {
  fs.copyFileSync(path.join(stickerWebDir, file), path.join(extStudioDir, file));
}
for (const file of STUDIO_STATIC_FILES) {
  fs.copyFileSync(path.join(stickerWebDir, 'static', file), path.join(extStudioStaticDir, file));
}

const rawHtml = fs.readFileSync(path.join(stickerWebDir, 'index.html'), 'utf8');
if (/on(?:click|input|change|keydown|keyup|blur|focus|pointerdown)\s*=/.test(rawHtml)) {
  console.error('ERROR: sticker-web/index.html still contains inline event attributes forbidden by MV3 CSP.');
  process.exit(1);
}
const bridgeTag = '<script src="../ext-bridge.js"></script>';
const studioHtml = rawHtml.includes(bridgeTag)
  ? rawHtml
  : rawHtml.replace('</body>', `${bridgeTag}\n</body>`);
fs.writeFileSync(path.join(extStudioDir, 'index.html'), studioHtml, 'utf8');

// 4. 校验版本号与 server/VERSION 对齐
const verFile = path.join(rootDir, 'server', 'VERSION');
const manifestPath = path.join(extDir, 'manifest.json');
let version = '3.2.0';
if (fs.existsSync(verFile)) {
  const v = fs.readFileSync(verFile, 'utf8').trim();
  if (/^\d+\.\d+\.\d+/.test(v)) version = v;
}
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
if (manifest.version !== version) {
  manifest.version = version;
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
}

console.log(`Synced extension/shared (${CONTENT_SHARED.length}) & extension/studio (${STUDIO_ROOT_FILES.length + STUDIO_STATIC_FILES.length + 1}) [v${version}]`);

// 5. 可选打包 zip 到 dist/（已 gitignore）
if (process.argv.includes('--zip')) {
  const distDir = path.join(rootDir, 'dist');
  fs.mkdirSync(distDir, { recursive: true });
  const zipPath = path.join(distDir, `sportsticker-strava-extension-v${version}.zip`);
  if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath);

  const pyScript = [
    'import os, sys, zipfile',
    'src, out = sys.argv[1], sys.argv[2]',
    'with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as zf:',
    '    for root, dirs, files in os.walk(src):',
    '        dirs.sort()',
    '        for fn in sorted(files):',
    '            full = os.path.join(root, fn)',
    '            rel = os.path.relpath(full, src).replace(os.sep, "/")',
    '            zf.write(full, rel)',
  ].join('\n');

  execFileSync('python', ['-c', pyScript, extDir, zipPath], { stdio: 'inherit' });
  const sizeKb = (fs.statSync(zipPath).size / 1024).toFixed(1);
  console.log(`Packaged Chrome extension zip: ${zipPath} (${sizeKb} KB)`);
}
