// Do this as the first thing so that any code reading it knows the right env.
process.env.NODE_ENV = 'production';
process.env.ASSET_PATH = '/';
process.env.FIREFOX = process.argv.includes('--firefox') ? 'true' : 'false';

const webpack = require('webpack');
const config = require('../webpack.config');

delete config.chromeExtensionBoilerplate;

webpack(config, (err, stats) => {
  if (err) console.error(err);
  else console.log(stats.toString('errors-warnings'));
  process.exit(err || stats.hasErrors() ? 1 : 0);
});
