// Do this as the first thing so that any code reading it knows the right env.
process.env.NODE_ENV = 'development';
process.env.ASSET_PATH = '/';
process.env.FIREFOX = process.argv.includes('--firefox') ? 'true' : 'false';

const WebpackDevServer = require('webpack-dev-server');
const webpack = require('webpack');
const config = require('../webpack.config');

const HOST = 'localhost';
const PORT = Number(process.env.PORT) || 3000;

const { notHotReload = [] } = config.chromeExtensionBoilerplate || {};

delete config.chromeExtensionBoilerplate;

// The extension pages (popup and user guide) reload themselves after every
// rebuild. The client is added by hand so that the background service worker
// and the content script, which runs inside websites, never connect to the dev
// server. No module accepts hot updates, so a full page reload is used rather
// than hot module replacement, which also keeps hot-update files out of build/.
const reloadClient = `webpack-dev-server/client/index.js?${new URLSearchParams({
  protocol: 'ws:',
  hostname: HOST,
  port: String(PORT),
  apply: 'reload',
})}`;

for (const entryName of Object.keys(config.entry)) {
  if (!notHotReload.includes(entryName)) {
    config.entry[entryName] = [reloadClient].concat(config.entry[entryName]);
  }
}

const compiler = webpack(config);

const server = new WebpackDevServer(
  {
    host: HOST,
    port: PORT,
    hot: false,
    liveReload: true,
    // The reload client is added to the extension page entries above.
    client: false,
    // The browser loads the extension from build/, which is written directly.
    // Serving and watching it as well would trigger reload loops.
    static: false,
    devMiddleware: {
      writeToDisk: true,
    },
  },
  compiler
);

server.start().catch((error) => {
  console.error(error);
  process.exit(1);
});
