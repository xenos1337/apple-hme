import {
  faCheckCircle,
  faInfoCircle,
  faWarning,
} from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import React, { InputHTMLAttributes, useState } from 'react';
import { isFirefox } from '../../browserUtils';
import {
  Link,
  TEXT_INPUT_CLASS_NAME,
  TitledComponent,
} from '../../commonComponents';

const Notice = (props: {
  title: string;
  children: React.ReactNode;
  isAlert?: boolean;
}) => {
  const { title, children, isAlert = false } = props;

  const colourPalette = isAlert
    ? 'bg-amber-50 dark:bg-amber-950/30 border-amber-300 dark:border-amber-900/70 text-amber-700 dark:text-amber-200'
    : 'text-text-light dark:text-text-dark bg-surface-light dark:bg-surface-dark border-line-light dark:border-line-dark';

  return (
    <div
      className={`flex p-4 text-sm border rounded-xl shadow-sm dark:shadow-none ${colourPalette}`}
      role="note"
    >
      <FontAwesomeIcon
        icon={isAlert ? faWarning : faInfoCircle}
        className="mr-2 mt-1"
      />
      <span className="sr-only">{isAlert ? 'Warning' : 'Info'}</span>
      <div className="space-y-1">
        <p className="font-semibold">{title}</p>
        {children}
      </div>
    </div>
  );
};

const SignInInstructions = () => {
  return (
    <div className="space-y-4">
      <div>
        <p>
          To set up this extension, sign in to your iCloud account in this
          browser. Go to{' '}
          <Link href="https://icloud.com" className="font-semibold">
            icloud.com
          </Link>{' '}
          and complete the full sign-in process, including{' '}
          <span className="font-semibold">two-factor authentication</span>.
          Choosing to <span className="font-semibold">trust this browser</span>{' '}
          is optional but recommended.
        </p>
        <div className="text-center">
          <img
            src="./icloud-sign-in.webp"
            alt="Screenshots of the icloud.com sign-in flow"
            width={3840}
            height={1676}
            className="mx-auto h-auto w-full max-w-full"
          />
        </div>
        <p>
          Once you&apos;re signed in, you&apos;re all set. Open the extension
          pop-up to create a new{' '}
          <span className="font-semibold">Hide My Email</span> address. If the
          pop-up asks for access to iCloud, which can happen in Firefox and
          other browsers when the extension&apos;s site access is turned off,
          click &quot;Allow access&quot; and accept the browser&apos;s prompt.
          In Firefox, the pop-up may close while it asks; open it again
          afterwards.
        </p>
      </div>
      {isFirefox && (
        <Notice title="Using Firefox Multi-Account Containers?" isAlert>
          <p>
            The extension won&apos;t work if you sign in to icloud.com from a
            tab within a container. Instead, sign in from a <em>default</em> tab
            that is not part of any container. Once signed in, the extension
            will work in any tab, whether it&apos;s part of a container or not.
          </p>
        </Notice>
      )}
      <Notice title="Already signed in?">
        <p>No further action is needed. The extension is ready to use.</p>
      </Notice>
      <Notice title='Do I have to tick "Keep me signed in" or trust this browser?'>
        <p>
          No. Signing in, including two-factor authentication, is all the
          extension needs, and it works for as long as your iCloud session
          lasts. Ticking &quot;Keep me signed in&quot; and trusting this browser
          keep that session, and with it the extension, signed in for longer, so
          you don&apos;t have to repeat the sign-in process as often. Hence,
          even though not necessary,{' '}
          <span className="font-semibold">
            it&apos;s strongly recommended to do both
          </span>
          .
        </p>
      </Notice>
    </div>
  );
};

const AutofillableDemoInput = (props: {
  inputAttributes: InputHTMLAttributes<HTMLInputElement>;
  label: string;
}) => {
  const [autofillableInputValue, setAutoFillableInputValue] =
    useState<string>();

  return (
    <div className="space-y-2">
      <label
        htmlFor={props.inputAttributes.id}
        className="block font-semibold text-text-light dark:text-text-dark"
      >
        {props.label}{' '}
        {autofillableInputValue?.endsWith('@icloud.com') && (
          <FontAwesomeIcon
            icon={faCheckCircle}
            className="ml-1 mt-1 text-emerald-600 dark:text-emerald-400"
          />
        )}
      </label>
      <input
        className={TEXT_INPUT_CLASS_NAME}
        defaultValue={autofillableInputValue}
        onInput={(e) =>
          setAutoFillableInputValue((e.target as HTMLInputElement).value)
        }
        {...props.inputAttributes}
      />
    </div>
  );
};

const UsageInstructions = () => {
  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <p>
          The extension pop-up has three tabs: &quot;Addresses&quot; lists and
          manages your existing Hide My Email addresses, &quot;New&quot;
          generates and reserves a new one, and &quot;Settings&quot; lets you
          choose the forward-to address and the autofill options. To fill an
          existing address into a page, click into the field first, then use the
          address&apos;s &quot;Autofill&quot; button in the pop-up.
        </p>
        <p>
          <span className="font-semibold">
            In most cases though, you don&apos;t need to open the pop-up
          </span>
          . To autofill a new address, right-click a text, email, or search
          field on a web page and select the extension&apos;s context-menu item.
          The extension checks the field first, then creates an address labelled
          with the website&apos;s domain and fills it in.
        </p>
      </div>
      <div className="space-y-2">
        <p>Try it yourself:</p>
        <div className="w-full max-w-md p-4 border rounded-xl bg-surface-light dark:bg-surface-dark border-line-light dark:border-line-dark shadow-sm dark:shadow-none">
          <form className="space-y-2" onSubmit={(e) => e.preventDefault()}>
            <AutofillableDemoInput
              label="Autofill via right-click context menu"
              inputAttributes={{
                id: 'autofill-by-right-click',
                type: 'text',
                placeholder:
                  "Right-click this field and select the extension's menu item",
              }}
            />
          </form>
        </div>
      </div>
      <div>
        You can turn the context-menu item on or off with the &quot;Context menu
        autofill&quot; option in the pop-up&apos;s &quot;Settings&quot; tab.
      </div>
      <div>
        Don&apos;t forget to delete the Hide My Email addresses you created
        above to try this out. They are labelled &quot;Apple Hide My
        Email&quot;:
        <ol className="list-decimal list-inside">
          <li>
            Open the extension pop-up and go to the &quot;Addresses&quot; tab
          </li>
          <li>
            Click an address to open it, then click &quot;Deactivate&quot;
          </li>
          <li>Click &quot;Delete&quot; and confirm</li>
        </ol>
      </div>
    </div>
  );
};

const TechnicalOverview = () => {
  return (
    <div className="space-y-2">
      <p>
        How does it work? At a high level, the extension interacts with the
        iCloud APIs by simulating the client behavior (i.e. the network
        requests) of the <Link href="https://icloud.com">icloud.com</Link> web
        app. For authentication, it relies on the icloud.com cookies that have
        been stored in your browser following the sign-in flow outlined at the
        top of this guide. To stay in sync with your session, it also watches
        the sign-in and sign-out requests of the icloud.com web app.
      </p>
      <p>
        How does it access the icloud.com cookies? The extension has{' '}
        <Link href="https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/manifest.json/host_permissions">
          host permissions
        </Link>{' '}
        for icloud.com and icloud.com.cn, including all of their subdomains.
        When an extension has host permissions for a host, the browser treats
        its requests to that host as{' '}
        <Link href="https://developer.mozilla.org/en-US/docs/Web/Security/Same-origin_policy">
          same-origin
        </Link>
        . By default, browsers include{' '}
        <Link href="https://developer.mozilla.org/en-US/docs/Web/HTTP/CORS#requests_with_credentials">
          credentials
        </Link>{' '}
        (e.g. cookies) in all same-origin requests. iCloud only accepts requests
        that appear to come from its own web app, so the extension rewrites the
        Origin and Referer headers of its own requests to iCloud. Requests made
        by websites are left untouched.
      </p>
      <p>
        <span className="font-semibold">
          At no point does the extension have access to the Apple ID email and
          password that you feed into the icloud.com sign-in form
        </span>
        . The source of the extension is{' '}
        <Link href="https://github.com/xenos1337/apple-hme">
          publicly available on GitHub
        </Link>
        .
      </p>
      <p>
        If you&apos;re skeptical about using this extension, and looking for an
        alternative way of interacting with the Hide My Email service outside of
        Safari, you can still use icloud.com on any browser. This extension only
        offers a more ergonomic browser experience compared to icloud.com.
      </p>
    </div>
  );
};

const Userguide = () => {
  return (
    <main className="mx-auto w-full max-w-3xl pt-12 pb-24 px-4 text-text-light dark:text-text-dark bg-background-light dark:bg-background-dark">
      <TitledComponent title="Apple Hide My Email" subtitle="Quickstart guide">
        <div>
          <h3 className="font-bold text-lg mb-3">Sign in to iCloud</h3>
          <SignInInstructions />
        </div>
        <div>
          <h3 className="font-bold text-lg mb-3">How to use</h3>
          <UsageInstructions />
        </div>
        <div>
          <h3 className="font-bold text-lg mb-3">Advanced</h3>
          <TechnicalOverview />
        </div>
        <div>
          <h3 className="font-bold text-lg mb-3">Legal</h3>
          <p className="text-sm">
            Independent open-source software by{' '}
            <Link href="https://axvant.com/">
              Axvant UG (haftungsbeschränkt)
            </Link>
            , based on Dimitrios Dedoussis&apos;s MIT-licensed
            icloud-hide-my-email-browser-extension. Not affiliated with,
            endorsed by, or sponsored by Apple Inc. Provided as-is, without
            warranty; use at your own risk.{' '}
            <Link href="https://axvant.com/imprint">Imprint</Link>.
          </p>
        </div>
      </TitledComponent>
    </main>
  );
};

export default Userguide;
