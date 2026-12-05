const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const rootDir = path.join(__dirname, '..');
const { version } = require('../package.json');
const buildDir = path.join(rootDir, 'build');
const artifactsDir = path.join(rootDir, 'artifacts', 'chrome');
const crxPath = path.join(
  artifactsDir,
  `apple-hide-my-email-v${version}-chrome.crx`
);
const zipPath = path.join(
  artifactsDir,
  `apple-hide-my-email-v${version}-chrome.zip`
);

const warn = (message) => {
  console.warn(
    process.env.GITHUB_ACTIONS === 'true'
      ? `::warning::${message}`
      : `Warning: ${message}`
  );
};

const verifyChromeBuild = () => {
  const manifestPath = path.join(buildDir, 'manifest.json');

  if (!fs.existsSync(manifestPath)) {
    throw new Error(
      'build/manifest.json does not exist. Run `npm run build` first.'
    );
  }

  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

  if (manifest.browser_specific_settings) {
    throw new Error(
      'build/ contains a Firefox build. Run `npm run build` to create the Chrome build.'
    );
  }

  if (!manifest.background || !manifest.background.service_worker) {
    throw new Error(
      'build/manifest.json does not declare a background service worker. Run `npm run build` to create the Chrome build.'
    );
  }

  if (manifest.version !== version) {
    throw new Error(
      `build/manifest.json has version ${manifest.version}, but package.json has ${version}. Run \`npm run build\` again.`
    );
  }

  const developmentFiles = fs
    .readdirSync(buildDir, { recursive: true })
    .filter((file) => /\.map$|\.hot-update\./.test(file));

  if (developmentFiles.length > 0) {
    throw new Error(
      `build/ contains development files (${developmentFiles.join(
        ', '
      )}). Run \`npm run build\` to create a production build.`
    );
  }
};

const getSigningKey = () => {
  const configuredKeyPath = process.env.CHROME_EXTENSION_PRIVATE_KEY_PATH;

  if (configuredKeyPath) {
    const keyPath = path.resolve(configuredKeyPath);

    if (fs.existsSync(keyPath)) {
      return { keyPath, temporaryDir: null };
    }

    warn(
      `CHROME_EXTENSION_PRIVATE_KEY_PATH is set, but ${keyPath} does not exist. Signing with a temporary key; the extension ID will not be stable.`
    );
  } else {
    warn(
      'CHROME_EXTENSION_PRIVATE_KEY_PATH is not set. Signing with a temporary key; the extension ID will not be stable.'
    );
  }

  // crx3 creates the key when the file does not exist yet.
  const temporaryDir = fs.mkdtempSync(
    path.join(os.tmpdir(), 'apple-hide-my-email-')
  );

  return { keyPath: path.join(temporaryDir, 'key.pem'), temporaryDir };
};

const packageChrome = () => {
  verifyChromeBuild();

  const crx3Dir = path.dirname(require.resolve('crx3/package.json'));
  const crx3Bin = path.join(crx3Dir, require('crx3/package.json').bin.crx3);

  fs.mkdirSync(artifactsDir, { recursive: true });
  fs.rmSync(crxPath, { force: true });
  fs.rmSync(zipPath, { force: true });

  const { keyPath, temporaryDir } = getSigningKey();

  try {
    const result = spawnSync(
      process.execPath,
      [crx3Bin, '-p', keyPath, '-o', crxPath, '-z', zipPath, buildDir],
      { stdio: 'inherit' }
    );

    if (result.error) {
      throw result.error;
    }

    if (result.status !== 0) {
      throw new Error(
        `crx3 exited with ${
          result.status === null ? `signal ${result.signal}` : result.status
        }.`
      );
    }
  } finally {
    if (temporaryDir) {
      fs.rmSync(temporaryDir, { recursive: true, force: true });
    }
  }

  for (const file of [crxPath, zipPath]) {
    if (!fs.existsSync(file) || fs.statSync(file).size === 0) {
      throw new Error(`crx3 did not produce ${path.relative(rootDir, file)}.`);
    }
  }
};

try {
  packageChrome();
} catch (error) {
  console.error(`Chrome packaging failed: ${error.message}`);
  process.exitCode = 1;
}
