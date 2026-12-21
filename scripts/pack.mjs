import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const manifest = JSON.parse(readFileSync(join(ROOT, 'plugin.json'), 'utf8'));
const name = manifest.name || 'agy-recent-chats';
const version = manifest.version || '1.0.0';
const distDir = join(ROOT, 'dist');
const stageRoot = join(distDir, `${name}-v${version}`);
const archivePath = join(distDir, `${name}-v${version}.zip`);

const FILES = [
  'plugin.json',
  'package.json',
  'LICENSE',
  'README.md',
  'docs/preview.png',
  'install.sh',
  'install.ps1',
  'uninstall.sh',
  'assets/logo.svg',
  'sidecars/recent_chats/sidecar.json',
  'sidecars/recent_chats/main.mjs',
  'sidecars/recent_chats/lib'
];

rmSync(stageRoot, { recursive: true, force: true });
rmSync(archivePath, { force: true });
mkdirSync(stageRoot, { recursive: true });

for (const rel of FILES) {
  const src = join(ROOT, rel);
  const dst = join(stageRoot, rel);
  mkdirSync(dirname(dst), { recursive: true });
  cpSync(src, dst, { recursive: true });
}

if (process.platform === 'win32') {
  const r = spawnSync('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-Command',
    `Compress-Archive -Path '${stageRoot}' -DestinationPath '${archivePath}' -Force`
  ], { stdio: 'inherit' });
  if (r.status !== 0) process.exit(r.status || 1);
} else {
  const r = spawnSync('zip', ['-rqX', archivePath, `${name}-v${version}`], {
    cwd: distDir,
    stdio: 'inherit'
  });
  if (r.status !== 0) process.exit(r.status || 1);
}

rmSync(stageRoot, { recursive: true, force: true });
if (!existsSync(archivePath)) {
  console.error('Failed to build archive:', archivePath);
  process.exit(1);
}
console.log(`Built shareable archive: ${archivePath}`);
