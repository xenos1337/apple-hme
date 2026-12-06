// Fails unless build/ holds a production build for the given browser
// (chrome or firefox) with the version from package.json.
const fs = require('fs');
const path = require('path');
const { version } = require('../package.json');

const browser = process.argv[2];
const buildDir = path.join(__dirname, '..', 'build');
const buildCommand = browser === 'firefox' ? 'build:firefox' : 'build';

const fail = (problem) => {
  console.error(`${problem} Run \`npm run ${buildCommand}\` first.`);
  process.exit(1);
};

if (!fs.existsSync(path.join(buildDir, 'manifest.json'))) {
  fail('build/manifest.json does not exist.');
}

const manifest = require(path.join(buildDir, 'manifest.json'));
const isFirefox = Boolean(
  manifest.browser_specific_settings?.gecko?.id && manifest.background?.scripts
);
const isChrome = Boolean(
  manifest.background?.service_worker && !manifest.browser_specific_settings
);

if (browser === 'firefox' ? !isFirefox : !isChrome) {
  fail(`build/ does not hold a ${browser} build.`);
}
if (manifest.version !== version) {
  fail(`build/ has version ${manifest.version}, package.json has ${version}.`);
}
if (
  fs
    .readdirSync(buildDir, { recursive: true })
    .some((file) => /\.map$|\.hot-update\./.test(file))
) {
  fail('build/ holds a development build.');
}
