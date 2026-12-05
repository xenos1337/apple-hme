// Do this as the first thing so that any code reading it knows the right env.
process.env.NODE_ENV = 'production';
process.env.ASSET_PATH = '/';
process.env.FIREFOX = process.argv.includes('--firefox') ? 'true' : 'false';

const webpack = require('webpack');
const config = require('../webpack.config');

delete config.chromeExtensionBoilerplate;

const target = process.env.FIREFOX === 'true' ? 'Firefox' : 'Chrome';
const compiler = webpack(config);

compiler.run((error, stats) => {
  let failed = false;

  if (error) {
    console.error(error.stack || error);
    if (error.details) {
      console.error(error.details);
    }
    failed = true;
  } else {
    const output = stats.toString({
      preset: 'errors-warnings',
      colors: Boolean(process.stdout.isTTY),
    });

    if (output) {
      console.log(output);
    }

    failed = stats.hasErrors();
  }

  compiler.close((closeError) => {
    if (closeError) {
      console.error(closeError);
      failed = true;
    }

    if (failed) {
      console.error(`${target} production build failed.`);
      process.exit(1);
    }

    console.log(`${target} production build written to build/.`);
  });
});
