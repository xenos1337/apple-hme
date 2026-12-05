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
it to the clipboard. No address is reserved for an unsupported field. If the
reserved address cannot be filled, for example because the page navigated
away, a notification shows it, and it is listed in the popup's **Addresses**
tab.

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
search field in the page itself, not inside a frame.

## Privacy and permissions

Host access covers only icloud.com and icloud.com.cn. Page access is granted
only after an explicit popup or context-menu action. The autofill content
script is injected on demand using the browser's `activeTab` permission
instead of running on every website.

The hostname of the current website is sent to Apple's iCloud as the label of
a new address. Nothing is sent to the developer. The Firefox manifest declares
this as `browsingActivity` in `data_collection_permissions`.

## Development

The extension is written in TypeScript. Its popup and user guide use React
and Tailwind CSS. It needs Node.js 24 or newer. See [AGENTS.md](AGENTS.md) for setup,
development builds, checks, packaging, CI, and releases.

## Roadmap

- [ ] Allow users to edit the label and note of an existing Hide My Email address
- [ ] Publish releases automatically to the Chrome Web Store and Firefox Add-ons
- [ ] Configure Dependabot for npm and GitHub Actions updates
