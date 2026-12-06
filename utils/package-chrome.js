const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { version } = require('../package.json');

const rootDir = path.join(__dirname, '..');
const outDir = path.join(rootDir, 'artifacts', 'chrome');
const crxPath = path.join(outDir, `apple-hide-my-email-v${version}-chrome.crx`);
const zipPath = path.join(outDir, `apple-hide-my-email-v${version}-chrome.zip`);
const crx3 = require.resolve('crx3/bin/crx3.js');

let keyPath = process.env.CHROME_EXTENSION_PRIVATE_KEY_PATH;
let tempDir = null;
if (!keyPath || !fs.existsSync(keyPath)) {
  console.warn(
    'Warning: no CHROME_EXTENSION_PRIVATE_KEY_PATH key found. Signing with a temporary key; the extension ID will not be stable.'
  );
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'apple-hme-'));
  // crx3 creates the key when the file does not exist.
  keyPath = path.join(tempDir, 'key.pem');
}

fs.mkdirSync(outDir, { recursive: true });
fs.rmSync(crxPath, { force: true });
fs.rmSync(zipPath, { force: true });
try {
  execFileSync(
    process.execPath,
    [
      crx3,
      '-p',
      keyPath,
      '-o',
      crxPath,
      '-z',
      zipPath,
      path.join(rootDir, 'build'),
    ],
    { stdio: 'inherit' }
  );
} finally {
  if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
}

for (const file of [crxPath, zipPath]) {
  if (!fs.existsSync(file) || !fs.statSync(file).size) {
    throw new Error(`crx3 did not produce ${path.relative(rootDir, file)}.`);
  }
}
