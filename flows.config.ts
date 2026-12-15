export interface FlowStep {
  action:
    | "click"
    | "fill"
    | "wait"
    | "navigate"
    | "hover"
    | "delay"
    | "localStorage"
    | "dismissIfVisible"
    | "dismissAndRehover"
    | "selectFromAccordion";
  // A list means "try this selector, or that selector" — every candidate is
  // checked and the first one present in the DOM wins. Used to support both
  // a legacy UI selector and a redesigned-UI selector at the same time.
  selector?: string | string[];
  // Same "try this, or that" behavior as `selector`. Only used as a list by
  // dismissAndRehover's hover target — everywhere else it's a plain literal
  // (fill value, account text, ...).
  value?: string | string[];
  label?: string;
}

export interface AuthCheck {
  // Same "try this, or that" behavior as FlowStep.selector.
  selector: string | string[];
  ifFound: "logout-then-login" | string;
  ifNotFound: "login" | string;
}

export interface LocalStorageSource {
  type: "iframe";
  urlPattern: string;
}

export interface FlowConfig {
  id: string;
  label: string;
  loginUrl: string;
  closeBrowserOnFinish?: boolean;
  credentials: { username: string; password: string };
  otp?: string;
  authCheck?: AuthCheck;
  logoutSteps?: FlowStep[];
  steps: FlowStep[];
  localStorageKey: string;
  localStorageSource?: LocalStorageSource;
  tokenJsonPath?: string;
}

export interface UserProfile {
  id: string;
  label: string;
  username: string;
  password: string;
  accordionName: string;
  accountName: string;
  category?: string;
  isBusiness?: boolean;
}

export type SehaEnvironment = "DEV" | "QA" | "STAGING" | "PROD";

export const SEHA_ENVIRONMENTS: Array<{
  key: SehaEnvironment;
  label: string;
  baseUrl: string;
  // Root domain the environment's apps live under. Switching environment
  // swaps this part of the iframe URL pattern (pal.devclan.io → pal.qaclan.io).
  domain: string;
}> = [
  {
    key: "DEV",
    label: "DEV",
    baseUrl: "https://seha.devclan.io",
    domain: "devclan.io",
  },
  {
    key: "QA",
    label: "QA",
    baseUrl: "https://seha.qaclan.io",
    domain: "qaclan.io",
  },
  {
    key: "STAGING",
    label: "STAGING",
    baseUrl: "https://seha.leanstg.io",
    domain: "leanstg.io",
  },
  { key: "PROD", label: "PROD", baseUrl: "https://www.seha.sa", domain: "seha.sa" },
];

/**
 * Rewrites the environment domain inside an iframe URL pattern so it points
 * at `target`. Patterns that contain no known environment domain (a custom
 * host) are returned unchanged.
 */
export function switchPatternEnvironment(
  pattern: string,
  target: SehaEnvironment,
): string {
  const targetDomain = SEHA_ENVIRONMENTS.find((e) => e.key === target)?.domain;
  if (!targetDomain) return pattern;
  for (const env of SEHA_ENVIRONMENTS) {
    // Match the domain only at a host boundary (start, ".", "/" or "://"),
    // so "seha.sa" never matches inside an unrelated host.
    const escaped = env.domain.replace(/\./g, "\\.");
    const re = new RegExp(`(^|[./])${escaped}(?=$|[/:?#])`);
    if (re.test(pattern)) {
      return pattern.replace(re, `$1${targetDomain}`);
    }
  }
  return pattern;
}

export type LoginPathKey = "default" | "custom";

export const LOGIN_PATH_OPTIONS: Array<{
  key: LoginPathKey;
  label: string;
  path: string;
}> = [
  { key: "default", label: "Default", path: "/#/Account/Login" },
  { key: "custom", label: "Custom", path: "/#/Account/custom-Login" },
];

export const DEFAULT_LOGIN_PATH_KEY: LoginPathKey = "default";

export function getLoginPath(key: LoginPathKey): string {
  return (
    LOGIN_PATH_OPTIONS.find((option) => option.key === key)?.path ??
    LOGIN_PATH_OPTIONS[0].path
  );
}

export interface BuildFlowOptions {
  baseUrl?: string;
  loginPath?: LoginPathKey;
  closeBrowserOnFinish?: boolean;
  serviceName?: string;
  iframeUrlPattern?: string;
}

export const DEFAULT_SERVICE_NAME = "خدمات مركز التأمين الصحي الوطني";
export const DEFAULT_IFRAME_URL_PATTERN = "eligibility-engine.devclan.io";

// Seha shipped a UI redesign that changed some selectors. Rather than
// swapping the old selector for the new one, both are listed so the flow
// keeps working whichever UI a given environment happens to be running.
const OTP_INPUT_SELECTORS = [
  'input[placeholder="ادخل رمز التحقق"]', // legacy UI
  "input.otp-field__input", // redesigned UI (2026)
];

const OTP_SUBMIT_SELECTORS = [
  'form:has(input[placeholder="ادخل رمز التحقق"]) button[type="submit"]', // legacy UI
  'form.otp-field button[type="submit"]', // redesigned UI (2026)
];

const BUSINESS_TAB_SELECTORS = [
  '.ant-tabs-tab[data-node-key="2"]', // legacy UI
  'button.role-tab:has(img[alt="صحة أعمال"])', // redesigned UI (2026)
];

// Seha wrapped the dashboard layout in an extra <div> (#root > div > div >
// section > ... instead of #root > div > section > ...), which broke every
// selector that hard-coded the old absolute path down to the sidebar. The
// class-based fallback below doesn't care about that wrapper.
const SERVICES_MENU_TOGGLE_SELECTORS = [
  "#root > div > section > aside > div > div.menu-container > ul > li.ant-menu-submenu.ant-menu-submenu-vertical > div", // legacy layout
  "li.ant-menu-submenu.ant-menu-submenu-vertical > .ant-menu-submenu-title", // new layout (2026)
];

// Same root-wrapper change as above also broke the absolute path to the
// header's logout link; the icon-based fallback targets it directly.
const LOGOUT_LINK_SELECTORS = [
  "#root > div > section > section > header > div > div.nav-icons > div > span:nth-child(3) > a", // legacy layout
  'a:has(svg[data-icon="arrow-right-from-bracket"])', // new layout (2026)
];

function buildLoginUrl(baseUrl: string, loginPath: string): string {
  const normalized = baseUrl.endsWith("/") ? baseUrl.slice(0, -1) : baseUrl;
  const normalizedPath = loginPath.startsWith("/")
    ? loginPath
    : `/${loginPath}`;
  return `${normalized}${normalizedPath}`;
}

export const flowTemplate = {
  loginUrl: "https://seha.devclan.io/#/Account/Login",
  otp: "1234",

  authCheck: {
    selector: LOGOUT_LINK_SELECTORS,
    ifFound: "logout-then-login" as const,
    ifNotFound: "login" as const,
  },

  logoutSteps: [
    {
      action: "click" as const,
      selector: LOGOUT_LINK_SELECTORS,
      label: "Click logout",
    },
    {
      action: "click" as const,
      selector: "button.swal2-confirm.btn.btn-primary.ms-1",
      label: "Confirm logout",
    },
    {
      action: "click" as const,
      selector: "button.swal2-confirm.swal2-styled",
      label: "Dismiss popup",
    },
  ] satisfies FlowStep[],

  steps: [
    {
      action: "fill" as const,
      selector: 'input[data-testid="username-input"]',
      value: "{{username}}",
      label: "Enter username",
    },
    {
      action: "fill" as const,
      selector: 'input[data-testid="password-input"]',
      value: "{{password}}",
      label: "Enter password",
    },
    {
      action: "click" as const,
      selector: 'button[data-testid="username-password-login-button"]',
      label: "Submit login",
    },
    {
      action: "dismissIfVisible" as const,
      selector:
        "body > div.fade.modal.show > div > div > div.modal-body > div > div > button:nth-child(1)",
      label: "Open OTP entry",
    },
    {
      // Redesigned UI only: on the default login page the OTP field is
      // disabled until a delivery method is picked, so pick SMS there. On
      // the custom login page the switcher is present but SMS is disabled
      // (email is pre-selected and already sent) — :not([disabled]) keeps
      // that a no-op there instead of hanging on an unclickable button. On
      // the legacy UI the button doesn't exist at all, also a no-op.
      action: "dismissIfVisible" as const,
      selector:
        'button.otp-switcher__item:not([disabled]):has-text("رسالة نصية")',
      label: "Select OTP delivery method (SMS)",
    },
    {
      action: "fill" as const,
      selector: OTP_INPUT_SELECTORS,
      value: "{{otp}}",
      label: "Enter OTP",
    },
    {
      action: "click" as const,
      selector: OTP_SUBMIT_SELECTORS,
      label: "Submit OTP",
    },
    {
      action: "selectFromAccordion" as const,
      selector: "text={{accordionName}}",
      value: "text={{accountName}}",
      label: "Open accordion",
    },
    {
      action: "dismissIfVisible" as const,
      selector: ".ant-modal-wrap .ant-modal-content .ant-modal-footer > button",
      label: "Dismiss popup if visible",
    },
    {
      action: "hover" as const,
      selector: SERVICES_MENU_TOGGLE_SELECTORS,
      label: "Hover side menu",
    },
    {
      action: "wait" as const,
      selector: ".ant-menu-submenu-popup:not(.ant-menu-submenu-hidden)",
      label: "Wait for submenu",
    },
    {
      action: "dismissAndRehover" as const,
      selector: ".ant-modal-wrap .ant-modal-content .ant-modal-footer > button",
      value: SERVICES_MENU_TOGGLE_SELECTORS,
      label: "Dismiss popup if visible",
    },
    {
      action: "click" as const,
      selector:
        ".ant-menu-submenu-popup:not(.ant-menu-submenu-hidden) .ant-menu-item:has-text('{{serviceName}}')",
      label: "Select service",
    },
  ] satisfies FlowStep[],

  localStorageKey: "persist:auth",
  localStorageSource: {
    type: "iframe" as const,
    urlPattern: DEFAULT_IFRAME_URL_PATTERN,
  },
  tokenJsonPath: "token",
};

export function buildFlowForUser(
  user: UserProfile,
  options?: BuildFlowOptions,
): FlowConfig {
  const loginPathKey = options?.loginPath ?? DEFAULT_LOGIN_PATH_KEY;

  const replaceUserVars = (input: string) =>
    input
      .replace("{{accordionName}}", user.accordionName)
      .replace("{{accountName}}", user.accountName)
      .replace("{{serviceName}}", options?.serviceName ?? DEFAULT_SERVICE_NAME);

  const replaceVars = (
    input: string | string[] | undefined,
  ): string | string[] | undefined =>
    Array.isArray(input)
      ? input.map(replaceUserVars)
      : input
        ? replaceUserVars(input)
        : input;

  const mappedSteps: FlowStep[] = flowTemplate.steps.map((step) => ({
    ...step,
    selector: replaceVars(step.selector),
    value: replaceVars(step.value),
  }));

  if (user.isBusiness) {
    const accordionStepIndex = mappedSteps.findIndex(
      (step) => step.label === "Open accordion",
    );

    const businessTabStep: FlowStep = {
      action: "click",
      selector: BUSINESS_TAB_SELECTORS,
      label: "Select business tab",
    };

    if (accordionStepIndex >= 0) {
      mappedSteps.splice(accordionStepIndex, 0, businessTabStep);
    } else {
      mappedSteps.push(businessTabStep);
    }
  }

  return {
    id: user.id,
    label: user.label,
    loginUrl: options?.baseUrl
      ? buildLoginUrl(options.baseUrl, getLoginPath(loginPathKey))
      : flowTemplate.loginUrl,
    closeBrowserOnFinish: options?.closeBrowserOnFinish,
    credentials: { username: user.username, password: user.password },
    otp: flowTemplate.otp,
    authCheck: flowTemplate.authCheck,
    logoutSteps: flowTemplate.logoutSteps,
    steps: mappedSteps,
    localStorageKey: flowTemplate.localStorageKey,
    localStorageSource: flowTemplate.localStorageSource
      ? {
          ...flowTemplate.localStorageSource,
          urlPattern: options?.iframeUrlPattern ?? DEFAULT_IFRAME_URL_PATTERN,
        }
      : undefined,
    tokenJsonPath: flowTemplate.tokenJsonPath,
  };
}
