# Apple Hide My Email — Repository Guide

This file is the working guide for AI agents and contributors. Keep it aligned with the repository when scripts, architecture, or release automation change.

## Project overview

Apple Hide My Email is an independent open-source browser extension for Chromium browsers and Firefox. It lets users create and manage Apple iCloud Hide My Email addresses and fill email fields from the browser.

This is a browser extension, not a conventional website or hosted backend. The popup and user guide are React pages bundled into the extension. The extension talks directly to Apple's iCloud services through `src/iCloudClient.ts`.

The project is not affiliated with Apple. It is maintained by Axvant UG (haftungsbeschränkt) and licensed under MIT; see `LICENSE` and the disclaimer in `README.md`. It is based on Dimitrios Dedoussis's MIT-licensed `icloud-hide-my-email-browser-extension`.

## Technology

- Node.js 24: `.nvmrc` selects it, CI uses it, and `package.json` requires `>=24`
- TypeScript and React 18
- Webpack 5 and webpack-dev-server
- Tailwind CSS and CSS through PostCSS
- Chrome Manifest V3, Chrome 101 or newer
- Firefox Manifest V3 compatibility transformations, Firefox 140 or newer
- ESLint, Prettier, and TypeScript for review gates
- `crx3` and `web-ext` as local devDependencies for packaging
- GitHub Actions for CI, packaging, and GitHub Releases

Use `npm ci` for deterministic installs. Do not manually edit `package-lock.json`; let npm update it.

## Important files and directories

- `src/manifest.json`: base extension manifest. Webpack injects the version from `package.json`.
- `src/pages/Popup/`: extension popup React application with the Addresses, New, and Settings tabs.
- `src/pages/Userguide/`: bundled user-guide React application. It runs the content script itself for its autofill demo.
- `src/pages/Background/`: background service worker: context menu, autofill orchestration, and syncing with the icloud.com sign-in state.
- `src/pages/Content/`: content script and page integration.
- `src/pages/theme-init.js`: applies the saved theme before the extension pages are first painted.
- `src/iCloudClient.ts`: communication with iCloud Hide My Email.
- `src/headerRules.ts`: session rules that set the `Origin` and `Referer` headers of the extension's own iCloud requests.
- `src/permissions.ts`: checks and requests host access to iCloud.
- `src/messages.ts`: on-demand content-script injection and autofill messages.
- `src/errorMessages.ts`: turns errors into user-facing text without request details.
- `src/storage.ts`: extension storage behavior.
- `src/hmeCache.ts`: Hide My Email data caching.
- `src/browserUtils.ts`: browser compatibility utilities.
- `src/assets/`: icons, images, and README media.
- `webpack.config.js`: browser bundle entries, manifest transformation, copied assets, third-party notices, and production optimization.
- `utils/build.js`: production Webpack build; `--firefox` enables Firefox output.
- `utils/webserver.js`: development server launcher.
- `utils/clean.js`: removes `build/`.
- `utils/package-chrome.js`: verifies the Chromium build and creates Chrome `.crx` and `.zip` packages.
- `utils/package-firefox.js`: verifies the Firefox build and creates the AMO-ready `.zip` package.
- `.github/workflows/tests.yaml`: checks, builds, artifacts, and releases.

Generated directories are `build/` and `artifacts/`. They must not be committed.

## Architecture and build behavior

Webpack produces these entry bundles:

- `popup.bundle.js`
- `background.bundle.js`
- `contentScript.bundle.js`
- `userguide.bundle.js`

It also creates `popup.html` and `userguide.html` and copies the manifest, `LICENSE`, the icons, `logo.svg`, the sign-in image, and `theme-init.js` into `build/`. It sets the manifest version from `package.json`. Terser strips license comments from production bundles, so a Webpack plugin writes the notices of the bundled third-party packages and Tailwind CSS to `THIRD_PARTY_NOTICES.txt`.

### iCloud requests

iCloud only accepts requests that carry the `Origin` and `Referer` of its web app. `src/headerRules.ts` sets these headers with `declarativeNetRequest` session rules created at runtime. There is no static ruleset. The rules match only XHR and fetch requests to icloud.com and icloud.com.cn (including subdomains) with tab ID `-1` and the extension's own host in `initiatorDomains`, so requests made by websites are never modified. The browser clears session rules when it closes, so `ICloudClient` installs them once per extension context before its first request, and the background script also installs them whenever it starts. Dynamic rules from older versions are removed after an update and on browser startup.

Host access to `https://*.icloud.com/*` and `https://*.icloud.com.cn/*` comes from `host_permissions`. Keep `ICLOUD_ORIGINS` in `src/permissions.ts` in sync with them. Users can withdraw this access in Firefox's add-ons manager or limit site access in Chromium. The popup and background check it with `hasICloudAccess()`. Without access, the popup shows an **Allow access** button that calls `requestICloudAccess()` directly in the click handler, and the context-menu item is disabled with a hint.

The background script watches successful `POST` requests to iCloud's `accountLogin` and `logout` endpoints made by icloud.com pages in regular tabs (not private windows or Firefox containers), then checks the session with iCloud. A stored session is dropped only once iCloud confirms that it has ended.

### Content script

The content-script bundle is not registered on any website. The popup's Autofill buttons and the context-menu item inject `contentScript.bundle.js` with the `scripting` API only after an explicit user gesture grants `activeTab` access. The context menu injects it into the right-clicked frame. The popup injects it into the top frame, which can reach focused fields in same-origin frames. Extension pages are never injected: the user guide imports and runs the content script itself, and the background script messages it directly. Keep this on-demand model when changing autofill behavior so the extension does not regain broad webpage host permissions.

Context-menu requests carry a request ID. The first message picks and checks the field and replies with an acknowledgement, including the field's `maxLength` if it has one. The background script generates and reserves an address only after this acknowledgement and does not reserve an address that would not fit. The later address or error message with the same request ID only affects that field. Popup messages carry no request ID and fill the field that is focused at that moment. Error text is never written into a page; the background script shows a notification instead.

### Firefox

For Firefox, Webpack transforms the Chrome service-worker declaration into a background script declaration, removes `minimum_chrome_version`, and adds `browser_specific_settings`:

- `gecko.id`: `apple-hide-my-email@axvant.com`
- `gecko.strict_min_version`: `140.0`
- `gecko.data_collection_permissions`: `{ "required": ["browsingActivity"] }`, because the hostname of the current website is sent to iCloud as the label of a new address
- `gecko_android.strict_min_version`: `142.0`

Chrome builds keep `minimum_chrome_version` `101` from `src/manifest.json`.

## Local setup

From the repository root:

```powershell
npm ci
npm run typecheck
npm run lint
```

### Chromium development

```powershell
npm run start
```

This starts webpack-dev-server on `localhost:3000` (set `PORT` to change it) and writes a development build with source maps to `build/`, rebuilding it on every change. Open `chrome://extensions`, enable Developer mode, choose **Load unpacked**, and select the repository's `build` directory.

The popup and user-guide pages connect to the dev server and reload the whole page after each rebuild. There is no hot module replacement. The background service worker and the content script never connect to the dev server, so reload the extension after changing them or the manifest.

### Firefox development

```powershell
npm run start:firefox
npx web-ext run --source-dir build
```

`web-ext` is a local devDependency; do not pin another version with `npx --yes`.

## Available npm commands

- `npm run clean`: remove `build/`.
- `npm run start`: run the Chromium development build and dev server.
- `npm run start:firefox`: run the Firefox development build and dev server.
- `npm run build`: clean and create a production Chromium build.
- `npm run build:firefox`: clean and create a production Firefox build.
- `npm run package:chrome`: package an existing production Chromium build into CRX and ZIP files with `utils/package-chrome.js` and the local `crx3`.
- `npm run package:firefox`: package an existing production Firefox build into an AMO-ready ZIP with `utils/package-firefox.js` and the local `web-ext`.
- `npm run typecheck`: run TypeScript without emitting files.
- `npm run lint`: run ESLint. CI adds `--max-warnings 0`.
- `npm run prettier`: rewrite supported files with Prettier.
- `npm run prettier:check`: check formatting without rewriting files. CI runs it.

## Build packages locally

Chrome:

```powershell
npm ci
npm run build
npm run package:chrome
```

Outputs are written to `artifacts/chrome/`:

- `apple-hide-my-email-v<version>-chrome.crx`
- `apple-hide-my-email-v<version>-chrome.zip`

Firefox:

```powershell
npm ci
npm run build:firefox
npm run package:firefox
```

The Firefox ZIP is written to `artifacts/firefox/apple-hide-my-email-v<version>-firefox.zip`.

Both builds write to `build/`. Each packager fails unless `build/` holds a production build (no source maps or hot-update files) for its browser with the version from `package.json`, so build and package one browser at a time.

Chrome packaging creates a temporary signing key when none is supplied. That changes the extension ID. For stable signed builds, set `CHROME_EXTENSION_PRIVATE_KEY_PATH` locally to the existing PEM key. Never commit a private key.

Stable Chrome refuses to install self-signed `.crx` files from outside the Chrome Web Store (`CRX_REQUIRED_PROOF_MISSING`). Test with the unpacked `build/` directory and submit the ZIP to the store.

## Before pushing a change

Use short branded branch names (hyphens, no `t3code/` prefix):

- `feat-<short-name>` for features
- `fix-<short-name>` for bug fixes
- `docs-<short-name>` for documentation
- `chore-<short-name>` for maintenance

Use short conventional commit messages such as `feat: add release assets`, `fix: unblock CI`, or `docs: add agent guide`. Keep pull request titles and descriptions equally short and readable.

Run:

```powershell
npm ci
npm run prettier:check
npm run typecheck
npm run lint -- --max-warnings 0
npm run build
npm run package:chrome
npm run build:firefox
npm run package:firefox
```

Then inspect the change and commit only intended files:

```powershell
git status
git diff
git add <files>
git commit -m "fix: unblock CI"
git push origin feat-<short-name>
```

Do not commit `build/`, `artifacts/`, secrets, signing keys, or local environment files.

## CI behavior

The `CI` workflow runs on pushes to any branch, pushed version tags matching `v*`, pull requests targeting `main`, and published GitHub releases. All actions are pinned to commit SHAs, and checkouts do not persist credentials. A concurrency group cancels superseded branch and pull request runs; tag and release runs are never cancelled.

The jobs run in this order:

1. `review`: installs dependencies, runs `npm run prettier:check`, the TypeScript check, and ESLint with `--max-warnings 0`. Pull requests also attempt a non-blocking dependency review, because GitHub does not support that action when the repository's Dependency Graph is disabled.
2. `build`: independently builds and packages Chrome and Firefox, then stores their packages as GitHub Actions artifacts for 30 days. Tag and release runs install dependencies without the npm cache and verify the release version. The Chrome job writes the signing key only on tag and release runs, after the Webpack build and immediately before packaging, and deletes it afterwards; other runs package with a temporary key. The Firefox job runs `web-ext lint` on the build before packaging.
3. `release`: for version tags and releases only, downloads both browser artifact sets. A tag push creates the GitHub Release with generated notes, or uploads the assets with `--clobber` if the release already exists. A published release gets the assets uploaded with `--clobber`. Uploads for the same tag run one at a time.

CI uses Node.js 24. The release version check requires the tag to equal `v` plus the version in `package.json`.

## Exact release workflow

The recommended path is a tag-driven release. Start on an up-to-date `main` with a clean working tree.

### 1. Update the version

Choose exactly one semantic-version bump:

```powershell
npm version patch --no-git-tag-version
```

Use `minor` or `major` instead of `patch` when appropriate. This updates both `package.json` and `package-lock.json`.

### 2. Validate the release candidate

```powershell
npm ci
npm run prettier:check
npm run typecheck
npm run lint -- --max-warnings 0
npm run build
npm run package:chrome
npm run build:firefox
npm run package:firefox
```

### 3. Commit and push the version

Replace `1.3.1` below with the exact new version:

```powershell
git add package.json package-lock.json
git commit -m "chore: release v1.3.1"
git push origin main
```

### 4. Create and push the matching tag

```powershell
git tag v1.3.1
git push origin v1.3.1
```

The tag must exactly match `v${package.json.version}`. For example, package version `1.3.1` requires tag `v1.3.1`.

The tag workflow then checks the code, builds both browser variants, creates the GitHub Release with generated notes, and attaches the Chrome CRX, Chrome ZIP, and Firefox ZIP. The published-release trigger supports rerunning builds for an already-created GitHub Release.

### Alternative: publish from the GitHub Releases UI

In GitHub, open **Releases → Draft a new release**, choose or create the matching `v<version>` tag, and publish it. The `release.published` event checks out that tag, performs the same review and browser builds, and uploads the packages to the existing release. Creating the tag in the UI also starts a tag run; it uploads to the existing release instead of failing. Reruns overwrite same-named assets via `--clobber`.

Do not use both methods for the same new version unless rerunning intentionally. A pushed version tag normally creates the release automatically.

## Release secrets and store publishing

The optional repository secret `CHROME_EXTENSION_PRIVATE_KEY` should contain the PEM private key used for Chrome packaging. Configure it under **GitHub repository Settings → Secrets and variables → Actions**. CI uses it only on tag and release runs. Without it, CI warns and still produces packages, but the generated CRX uses a temporary key and therefore does not retain a stable extension ID.

GitHub Releases do not automatically submit builds to browser stores. Store submission remains manual:

- Upload the Chrome ZIP to the Chrome Web Store developer console.
- Upload the Firefox ZIP to the Mozilla Add-ons developer hub. The package contains bundled, minified code, so also upload a source-code archive of the tagged commit (for example from `git archive`) and build instructions: Node.js 24, `npm ci`, `npm run build:firefox`, output in `build/`. Keep the listing's data collection details consistent with the `browsingActivity` declaration in the manifest.

## Versioning rules

- `package.json` is the source of truth for the extension version.
- Webpack copies that version into the generated manifest.
- Release tags use the same value prefixed with `v`.
- Always commit `package.json` and `package-lock.json` together after a version bump.
- Do not hand-edit only `src/manifest.json` to change the release version.

## Contribution guidelines for agents

- Preserve Chrome and Firefox compatibility when changing manifest, background, or browser API behavior.
- Prefer shared logic plus narrowly scoped browser adaptations.
- Do not alter user-visible behavior beyond the requested scope.
- Do not expose Apple session data, extension storage contents, tokens, cookies, or private signing material.
- Keep the header rules limited to the extension's own requests, and keep `src/permissions.ts` in sync with `host_permissions`.
- Keep changes small and inspect existing patterns before introducing dependencies or abstractions.
- Update this guide and `README.md` when commands, release behavior, architecture, or setup requirements change.
- Verify changes with at least `npm run typecheck`, `npm run lint`, and `npm run prettier:check`; run the affected browser build for build or runtime changes.

## Common problems

- **Release version check fails:** the tag and `package.json` version differ. Correct the version/tag; do not bypass the check.
- **Release has no assets:** inspect the `CI` workflow. Both matrix builds and their artifact uploads must succeed before the release job starts.
- **Chrome extension ID changes:** the build did not use the persistent Chrome PEM signing key.
- **Packaging fails:** `build/` holds a development build, the other browser's build, or an older version. Run the matching `npm run build` or `npm run build:firefox` first.
- **Firefox behaves differently:** confirm the build used `npm run build:firefox`; a normal Chrome build does not apply Firefox's manifest transformation.
- **Popup shows Allow access:** the extension's host access to iCloud was withdrawn or limited. Allow it from the popup or the browser's extension settings.
- **Stale output:** run `npm run clean`, then rebuild.
- **Dependency mismatch:** remove no lockfile data manually; run `npm ci` from the committed lockfile or use the appropriate `npm install` command when deliberately updating dependencies.
