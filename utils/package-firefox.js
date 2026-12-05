const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const rootDir = path.join(__dirname, '..');
const { version } = require('../package.json');
const buildDir = path.join(rootDir, 'build');
const artifactsDir = path.join(rootDir, 'artifacts', 'firefox');
const zipName = `apple-hide-my-email-v${version}-firefox.zip`;
const zipPath = path.join(artifactsDir, zipName);

const verifyFirefoxBuild = () => {
  const manifestPath = path.join(buildDir, 'manifest.json');

  if (!fs.existsSync(manifestPath)) {
    throw new Error(
      'build/manifest.json does not exist. Run `npm run build:firefox` first.'
    );
  }

  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const gecko =
    manifest.browser_specific_settings &&
    manifest.browser_specific_settings.gecko;
  const scripts = manifest.background && manifest.background.scripts;

  if (!gecko || !gecko.id || !Array.isArray(scripts) || !scripts.length) {
    throw new Error(
      'build/ does not contain a Firefox build. Run `npm run build:firefox` first.'
    );
  }

  if (manifest.version !== version) {
    throw new Error(
      `build/manifest.json has version ${manifest.version}, but package.json has ${version}. Run \`npm run build:firefox\` again.`
    );
  }

  const developmentFiles = fs
    .readdirSync(buildDir, { recursive: true })
    .filter((file) => /\.map$|\.hot-update\./.test(file));

  if (developmentFiles.length > 0) {
    throw new Error(
      `build/ contains development files (${developmentFiles.join(
        ', '
      )}). Run \`npm run build:firefox\` to create a production build.`
    );
  }
};

// web-ext only exports its API, so its root is found from the entry point.
const resolveWebExtBin = () => {
  let dir = path.dirname(require.resolve('web-ext'));

  while (!fs.existsSync(path.join(dir, 'package.json'))) {
    const parent = path.dirname(dir);

    if (parent === dir) {
      throw new Error('Could not find the web-ext package.');
    }

    dir = parent;
  }

  return path.join(dir, 'bin', 'web-ext.js');
};

const packageFirefox = () => {
  verifyFirefoxBuild();

  fs.mkdirSync(artifactsDir, { recursive: true });
  fs.rmSync(zipPath, { force: true });

  const result = spawnSync(
    process.execPath,
    [
      resolveWebExtBin(),
      'build',
      '--source-dir',
      buildDir,
      '--artifacts-dir',
      artifactsDir,
      '--filename',
      zipName,
      '--overwrite-dest',
      '--no-input',
      '--no-config-discovery',
    ],
    {
      stdio: 'inherit',
      env: { ...process.env, NO_UPDATE_NOTIFIER: '1' },
    }
  );

  if (result.error) {
    throw result.error;
  }

  if (result.status !== 0) {
    throw new Error(
      `web-ext exited with ${
        result.status === null ? `signal ${result.signal}` : result.status
      }.`
    );
  }

  if (!fs.existsSync(zipPath) || fs.statSync(zipPath).size === 0) {
    throw new Error(
      `web-ext did not produce ${path.relative(rootDir, zipPath)}.`
    );
  }
};

try {
  packageFirefox();
} catch (error) {
  console.error(`Firefox packaging failed: ${error.message}`);
  process.exitCode = 1;
}
