import browser, { DeclarativeNetRequest } from 'webextension-polyfill';

// Session rules can match tab ID -1, so only the extension's requests change.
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

// Session rules are cleared on browser exit; install them once per context.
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

// Older versions' dynamic rules changed every website's requests to iCloud.
export const removeDynamicRules = async (): Promise<void> => {
  const rules = await browser.declarativeNetRequest.getDynamicRules();
  if (rules.length > 0) {
    await browser.declarativeNetRequest.updateDynamicRules({
      removeRuleIds: rules.map(({ id }) => id),
    });
  }
};
