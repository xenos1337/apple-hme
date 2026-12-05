# Apple Hide My Email

An independent, open-source browser extension for using Apple's Hide My
Email service in Chromium-based browsers and Firefox.

Built and maintained for the public by
[Axvant UG (haftungsbeschränkt)](https://axvant.com/). Source code and issue
tracking are available in this repository.

## Disclaimer

Apple Hide My Email is an independent project. It is not affiliated with,
endorsed by, sponsored by, maintained by, or otherwise connected to Apple Inc.
Apple and iCloud are trademarks of Apple Inc.

The software is provided as-is, without warranty. Use it at your own risk.
Axvant assumes no liability beyond what applicable law requires. See the
[MIT license](LICENSE) and [Axvant imprint](https://axvant.com/imprint).

This project is based on Dimitrios Dedoussis's MIT-licensed
`icloud-hide-my-email-browser-extension`; the original copyright notice is
preserved in [LICENSE](LICENSE).

<p align="center">
<img src="./src/assets/img/demo-popup.gif" alt="Extension popup demo" width="400" height="auto"/>
</p>

<p align="center">
<img src="./src/assets/img/demo-content.gif" alt="Extension content demo" width="600" height="auto"/>
</p>

The demos and screenshots show an earlier version of the interface.

## Features

- A popup with three tabs: **Addresses**, **New**, and **Settings**
- Generate and reserve new Hide My Email addresses with a label and an optional
  note
- Search, copy, autofill, deactivate, reactivate, and delete existing addresses
- Create an address and fill it into a field on a web page from the right-click
  menu
- Choose the Forward-To address and show or hide the context-menu item in the
  popup's **Settings** tab

## Getting started

The extension supports Chrome 101 or newer, other Chromium-based browsers, and
Firefox 140 or newer (Firefox for Android 142 or newer). It opens a quickstart
guide after installation.

1. Sign in to your iCloud account on [icloud.com](https://icloud.com) in a
   regular browser window, including two-factor authentication. In Firefox,
   sign in from a tab outside any container. Ticking **Keep me signed in** and
   trusting the browser are optional, but they keep your session, and with it
   the extension, signed in for longer.
2. Open the extension popup. If it shows **Allow access**, the extension cannot
   reach iCloud, for example because its site access was limited in Chromium or
   turned off in Firefox's add-ons manager. Click **Allow access** and accept
   the browser prompt. The access covers only icloud.com and icloud.com.cn. In
   Firefox, the popup may close while it asks; open it again afterwards.

## Address autofilling

### Context menu

Right-click a text, email, or search field on a web page and choose
**Generate and reserve Hide My Email address**. The extension first checks
that the field can take an address. Only then does it generate and reserve an
address labelled with the website's hostname, fill it into the field, and copy
it to the clipboard. No address is reserved for an unsupported field or for a
field too short to hold it. If the reserved address cannot be filled, for
example because the page navigated away, a notification shows it, and it is
listed in the popup's **Addresses** tab.

The context-menu item does not work in cross-origin frames or on pages where
the browser does not allow extensions to run, such as browser settings pages.
Create the address in the popup and copy it there instead.

<p align="center">
<img src="./src/assets/img/readme-context-menu-autofilling.png" alt="Context menu item when right-clicking on input fields" width="400" height="auto"/>
</p>

To hide the context-menu item, turn off **Context menu autofill** in the
popup's **Settings** tab.

### Popup

The popup's **Autofill** buttons, shown after reserving an address in the
**New** tab and next to each address in the **Addresses** tab, fill the field
that is currently focused on the page. The field must be a text, email, or
search field in the page itself or in a same-origin frame.

### Page access

Page access is granted only after an explicit popup or context-menu action.
The autofill content script is injected on demand using the browser's
`activeTab` permission instead of running on every website.

## Development

The extension is written in TypeScript. Its popup and user guide use React
and Tailwind CSS.

### Prerequisites

- Node.js 24 or newer (`.nvmrc` selects Node.js 24, which CI also uses)
- npm
- Chrome 101 or newer, another Chromium browser, or Firefox 140 or newer

If you use nvm, install and select the expected Node.js version before
installing dependencies:

```console
nvm install
nvm use
npm ci
```

Run all commands from the repository root.

### Develop in Chrome

Start the development server:

```console
npm run start
```

The server writes a development build to `build/` and rebuilds it when source
files change. Load that directory as an unpacked extension from
`chrome://extensions`. See Chrome's
[development guide](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world#load-unpacked)
for browser-specific instructions.

The popup and the user guide reload themselves after each rebuild. Reload the
extension from the extensions page after changing the background script, the
content script, or the manifest. The server listens on `localhost:3000`; set
`PORT` to use another port.

### Develop in Firefox

Start the Firefox development build:

```console
npm run start:firefox
```

In another terminal, launch the generated extension with the project's
`web-ext`:

```console
npx web-ext run --source-dir build
```

### Run the checks

Before opening a pull request, run the formatting and code checks that CI
runs:

```console
npm run prettier:check
npm run typecheck
npm run lint -- --max-warnings 0
```

To apply the repository's formatting rules, run `npm run prettier`.

### Build packages

Create a production build and package it for the target browser:

```console
# Chrome
npm run build
npm run package:chrome

# Firefox
npm run build:firefox
npm run package:firefox
```

Both builds write to `build/`, and each packager checks that `build/` holds a
production build for its browser with the version from `package.json`. Build
and package one browser at a time.

The packages are written to:

- `artifacts/chrome/apple-hide-my-email-v<version>-chrome.zip` for the Chrome
  Web Store
- `artifacts/chrome/apple-hide-my-email-v<version>-chrome.crx`
- `artifacts/firefox/apple-hide-my-email-v<version>-firefox.zip` for Firefox
  Add-ons (AMO)

Stable Chrome does not install self-signed `.crx` files from outside the
Chrome Web Store (`CRX_REQUIRED_PROOF_MISSING`). To try a build, load the
unpacked `build/` directory instead, and upload the `.zip` to the store.

The Chrome packager signs the `.crx` with a temporary key by default. Set
`CHROME_EXTENSION_PRIVATE_KEY_PATH` to an existing PEM private key when the
`.crx` must keep the same extension ID. Never commit the key.

### Submit to Firefox Add-ons

The Firefox package contains bundled, minified code, so AMO also asks for the
source code. Upload the Firefox ZIP together with:

- a source-code archive of the released commit, for example
  `git archive --format=zip --output apple-hide-my-email-source.zip v1.3.1`
- build instructions: install Node.js 24 and npm, then run `npm ci` and
  `npm run build:firefox`; the extension is written to `build/`

The Firefox manifest declares `browsingActivity` as required in
`data_collection_permissions`, because the hostname of the current website is
sent to Apple's iCloud as the label of a new address. Nothing is sent to the
developer. Keep the data collection details of the AMO listing consistent with
this declaration.

### CI/CD

GitHub Actions runs on pushes to any branch, pull requests targeting `main`,
version tags, and published releases. It checks formatting with Prettier, runs
the TypeScript check and ESLint (warnings fail the run), reviews dependency
changes on pull requests, builds and packages both browsers, lints the Firefox
build with `web-ext lint`, and keeps the packages as artifacts for 30 days.

### Publish a release

1. Bump the version. This updates both `package.json` and
   `package-lock.json`; use `minor` or `major` instead of `patch` when
   appropriate:

   ```console
   npm version patch --no-git-tag-version
   ```

2. Run the checks and build both packages as described above.
3. Commit and push the version change, for example for `1.3.1`:

   ```console
   git add package.json package-lock.json
   git commit -m "chore: release v1.3.1"
   git push origin main
   ```

4. Create and push a matching tag:

   ```console
   git tag v1.3.1
   git push origin v1.3.1
   ```

The tag workflow verifies that the tag matches the version in `package.json`,
creates a GitHub release with generated notes (or updates an existing one),
and attaches the Chrome and Firefox packages. Submitting them to the stores is
a manual step. See [AGENTS.md](AGENTS.md) for the full release workflow.

Tag and release runs sign the Chrome package with the repository secret
`CHROME_EXTENSION_PRIVATE_KEY`, if it is set. The key is written to disk only
for packaging and deleted afterwards. Other runs use a temporary signing key.
Use the same key for every release to keep the Chrome extension ID stable.

## Roadmap

- [ ] Allow users to edit the label and note of an existing Hide My Email address
- [ ] Publish releases automatically to the Chrome Web Store and Firefox Add-ons
- [ ] Configure Dependabot for npm and GitHub Actions updates
