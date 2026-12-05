const webpack = require('webpack'),
  fs = require('fs'),
  path = require('path'),
  { version: packageVersion } = require('./package.json'),
  CopyWebpackPlugin = require('copy-webpack-plugin'),
  HtmlWebpackPlugin = require('html-webpack-plugin'),
  TerserPlugin = require('terser-webpack-plugin'),
  MiniCssExtractPlugin = require('mini-css-extract-plugin'),
  ASSET_PATH = process.env.ASSET_PATH || '/',
  FIREFOX = process.env.FIREFOX === 'true';

const isDev = process.env.NODE_ENV !== 'production';

const fileExtensions = [
  'jpg',
  'jpeg',
  'png',
  'gif',
  'eot',
  'otf',
  'svg',
  'ttf',
  'woff',
  'woff2',
];

const applyFirefoxManifestTransformations = (manifest) => {
  const {
    background: { service_worker },
  } = manifest;
  const firefoxManifest = { ...manifest };
  // Chrome-only key, which Firefox warns about.
  delete firefoxManifest.minimum_chrome_version;

  return {
    ...firefoxManifest,
    background: {
      scripts: [service_worker],
    },
    browser_specific_settings: {
      gecko: {
        id: 'apple-hide-my-email@axvant.com',
        // Firefox 140 (ESR) is the first release that honours
        // data_collection_permissions, and Firefox 127+ grants host
        // permissions at install time.
        strict_min_version: '140.0',
        // https://extensionworkshop.com/documentation/develop/firefox-builtin-data-consent/
        // The hostname of the current website is sent to Apple's iCloud
        // service as the label of an address the user creates. Nothing is
        // sent to the extension's developer.
        data_collection_permissions: {
          required: ['browsingActivity'],
        },
      },
      // Firefox for Android honours data_collection_permissions from 142.
      gecko_android: {
        strict_min_version: '142.0',
      },
    },
  };
};

// Terser strips license comments, so the notices of bundled packages and of
// Tailwind (whose base styles are generated into the CSS) go into one file.
class ThirdPartyNoticesPlugin {
  apply(compiler) {
    const { Compilation, sources } = compiler.webpack;
    const name = 'ThirdPartyNoticesPlugin';
    const stage = Compilation.PROCESS_ASSETS_STAGE_ADDITIONAL;

    compiler.hooks.thisCompilation.tap(name, (compilation) => {
      compilation.hooks.processAssets.tap({ name, stage }, () => {
        const roots = [
          path.dirname(require.resolve('tailwindcss/package.json')),
        ];
        for (const chunk of compilation.chunks) {
          for (const module of compilation.chunkGraph.getChunkModulesIterable(
            chunk
          )) {
            // Concatenated modules wrap the modules they contain.
            for (const { resource } of module.modules || [module]) {
              const match =
                /^(.*[\\/]node_modules[\\/](@[^\\/]+[\\/])?[^\\/]+)/.exec(
                  resource || ''
                );
              if (match && !roots.includes(match[1])) roots.push(match[1]);
            }
          }
        }
        const notices = roots.sort().map((root) => {
          const pkg = require(path.join(root, 'package.json'));
          const texts = fs
            .readdirSync(root)
            .filter((file) => /^(licen[cs]e|notice)/i.test(file))
            .map((file) => fs.readFileSync(path.join(root, file), 'utf8'));
          return [`${pkg.name} ${pkg.version}`, `License: ${pkg.license}`, '']
            .concat(texts)
            .join('\n');
        });
        compilation.emitAsset(
          'THIRD_PARTY_NOTICES.txt',
          new sources.RawSource(notices.join(`\n${'='.repeat(80)}\n\n`))
        );
      });
    });
  }
}

const options = {
  mode: isDev ? 'development' : 'production',
  entry: {
    popup: path.join(__dirname, 'src', 'pages', 'Popup', 'index.tsx'),
    background: path.join(__dirname, 'src', 'pages', 'Background', 'index.ts'),
    contentScript: path.join(__dirname, 'src', 'pages', 'Content', 'index.ts'),
    userguide: path.join(__dirname, 'src', 'pages', 'Userguide', 'index.tsx'),
  },
  chromeExtensionBoilerplate: {
    notHotReload: ['background', 'contentScript'],
  },
  output: {
    filename: '[name].bundle.js',
    path: path.resolve(__dirname, 'build'),
    clean: true,
    publicPath: ASSET_PATH,
  },
  module: {
    rules: [
      {
        test: /\.css$/,
        use: [
          {
            loader: MiniCssExtractPlugin.loader,
          },
          {
            loader: 'css-loader',
          },
          {
            loader: 'postcss-loader',
          },
        ],
      },
      {
        test: new RegExp('\\.(' + fileExtensions.join('|') + ')$'),
        type: 'asset/resource',
        exclude: /node_modules/,
      },
      {
        test: /\.html$/,
        loader: 'html-loader',
        options: {
          sources: {
            // Keep the hand-copied theme bootstrap as a runtime URL. Other
            // HTML asset URLs continue to be handled by Webpack.
            urlFilter: (attribute, value) =>
              !(attribute === 'src' && value === 'theme-init.js'),
          },
        },
        exclude: /node_modules/,
      },
      { test: /\.(ts|tsx)$/, loader: 'ts-loader', exclude: /node_modules/ },
    ],
  },
  resolve: {
    extensions: ['.ts', '.tsx', '.js', '.jsx', '.json', '.css'],
  },
  plugins: [
    new MiniCssExtractPlugin(),
    new webpack.ProgressPlugin(),
    // expose and write the allowed env vars on the compiled bundle
    new webpack.EnvironmentPlugin(['NODE_ENV']),
    new ThirdPartyNoticesPlugin(),
    new CopyWebpackPlugin({
      patterns: [
        {
          from: 'src/manifest.json',
          to: path.join(__dirname, 'build'),
          force: true,
          transform: function (content) {
            // generates the manifest file using the package.json information
            const manifest = JSON.parse(content.toString());

            return Buffer.from(
              JSON.stringify({
                ...(!FIREFOX
                  ? manifest
                  : applyFirefoxManifestTransformations(manifest)),
                version: packageVersion,
              })
            );
          },
        },
        {
          from: 'LICENSE',
          to: path.join(__dirname, 'build'),
          force: true,
        },
        {
          from: 'src/assets/img/icon-128.png',
          to: path.join(__dirname, 'build'),
          force: true,
        },
        {
          from: 'src/assets/img/icon-48.png',
          to: path.join(__dirname, 'build'),
          force: true,
        },
        {
          from: 'src/assets/img/icon-32.png',
          to: path.join(__dirname, 'build'),
          force: true,
        },
        {
          from: 'src/assets/img/icon-16.png',
          to: path.join(__dirname, 'build'),
          force: true,
        },
        {
          from: 'src/assets/img/logo.svg',
          to: path.join(__dirname, 'build'),
          force: true,
        },
        {
          from: 'src/assets/img/icloud-sign-in.webp',
          to: path.join(__dirname, 'build'),
          force: true,
        },
        {
          from: 'src/pages/theme-init.js',
          to: path.join(__dirname, 'build'),
          force: true,
        },
      ],
    }),
    new HtmlWebpackPlugin({
      template: path.join(__dirname, 'src', 'pages', 'Popup', 'index.html'),
      filename: 'popup.html',
      chunks: ['popup'],
      cache: false,
    }),
    new HtmlWebpackPlugin({
      template: path.join(__dirname, 'src', 'pages', 'Userguide', 'index.html'),
      filename: 'userguide.html',
      chunks: ['userguide'],
      cache: false,
    }),
  ],
  performance: { hints: false }, // Bundles load locally, not over the network.
  infrastructureLogging: {
    level: 'info',
  },
};

if (isDev) {
  options.devtool = 'cheap-module-source-map';
} else {
  options.optimization = {
    minimize: true,
    minimizer: [
      new TerserPlugin({
        // License notices are collected in THIRD_PARTY_NOTICES.txt.
        extractComments: false,
      }),
    ],
  };
}

module.exports = options;
