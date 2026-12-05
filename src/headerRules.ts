import browser, { DeclarativeNetRequest } from 'webextension-polyfill';

// iCloud only accepts requests that carry the Origin and Referer of its own
// web app. The rules setting them are session rules because only those can be
// limited to requests made outside of any tab (tab ID -1). Together with the
// extension as the initiator, this matches the requests of the background
// script and the popup, but never those of a website, not even of a sandboxed
// frame or of a page the extension was given activeTab access to.
const TAB_ID_NONE = -1;

const ICLOUD_SITES = [
  { ruleId: 1, domain: 'icloud.com', origin: 'https://www.icloud.com' },
  { ruleId: 2, domain: 'icloud.com.cn', origin: 'https://www.icloud.com.cn' },
];

const HEADER_RULE_IDS = ICLOUD_SITES.map(({ ruleId }) => ruleId);

const headerRules = (): DeclarativeNetRequest.Rule[] => {
  // The extension's ID in Chromium and its internal UUID in Firefox.
  const extensionHost = new URL(browser.runtime.getURL('')).hostname;

  return ICLOUD_SITES.map(
    ({ ruleId, domain, origin }): DeclarativeNetRequest.Rule => ({
      id: ruleId,
      priority: 1,
      action: {
        type: 'modifyHeaders',
        requestHeaders: [
          { header: 'Origin', operation: 'set', value: origin },
          { header: 'Referer', operation: 'set', value: `${origin}/` },
        ],
      },
      condition: {
        // Includes subdomains; 'icloud.com' does not match icloud.com.cn.
        requestDomains: [domain],
        initiatorDomains: [extensionHost],
        tabIds: [TAB_ID_NONE],
        resourceTypes: ['xmlhttprequest'],
      },
    })
  );
};

const installHeaderRules = async (): Promise<void> => {
  await browser.declarativeNetRequest.updateSessionRules({
    removeRuleIds: HEADER_RULE_IDS,
    addRules: headerRules(),
  });
};

let headerRulesReady: Promise<void> | undefined;

/**
 * Installs the header rules once per extension context. Session rules are
 * cleared when the browser closes, and the popup may contact iCloud before
 * the background script has run, so every context awaits this before its
 * first iCloud request. The rules are replaced atomically, so the popup and
 * the background script may both do so at the same time.
 */
export const ensureHeaderRules = (): Promise<void> => {
  if (headerRulesReady === undefined) {
    headerRulesReady = installHeaderRules().catch((e) => {
      // Let the next request try again.
      headerRulesReady = undefined;
      throw e;
    });
  }
  return headerRulesReady;
};

/**
 * Removes the dynamic rules of older versions. They set the same headers on
 * requests from any website and, unlike session rules, survive updates. This
 * version adds no dynamic rules, so all of them are removed. Rule IDs only
 * need to be unique within a ruleset, so the session rules above may reuse
 * their IDs.
 */
export const removeDynamicRules = async (): Promise<void> => {
  const rules = await browser.declarativeNetRequest.getDynamicRules();
  if (rules.length > 0) {
    await browser.declarativeNetRequest.updateDynamicRules({
      removeRuleIds: rules.map(({ id }) => id),
    });
  }
};
