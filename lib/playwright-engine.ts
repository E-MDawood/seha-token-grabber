import {
  chromium,
  type Browser,
  type Frame,
  type Locator,
  type Page,
} from "playwright";
import type { FlowConfig, FlowStep } from "../flows.config";

export type OnStepCallback = (
  index: number,
  total: number,
  label: string,
) => void;

function interpolate(value: string, vars: Record<string, string>): string {
  return value.replace(/\{\{(\w+)\}\}/g, (_, key) => vars[key] ?? "");
}

function interpolateSelector(
  selector: string | string[] | undefined,
  vars: Record<string, string>,
): string | string[] | undefined {
  if (!selector) return selector;
  return Array.isArray(selector)
    ? selector.map((s) => interpolate(s, vars))
    : interpolate(selector, vars);
}

// A selector list means "try this one, or that one" — every candidate is
// combined into a single locator so whichever one is actually present in
// the DOM (legacy UI or redesigned UI) is the one that gets acted on.
function buildLocator(
  page: Page,
  selector: string | string[],
): Locator {
  const candidates = Array.isArray(selector) ? selector : [selector];
  return candidates
    .map((s) => page.locator(s))
    .reduce((combined, next) => combined.or(next));
}

async function selectFromAccordion(
  page: Page,
  accordionSelector: string | string[],
  accountSelector: string,
) {
  const accordions = buildLocator(page, accordionSelector);
  await accordions.first().waitFor({ state: "visible", timeout: 15000 });
  const count = await accordions.count();

  const visibleAccount = () =>
    page.locator(accountSelector).filter({ visible: true }).first();

  for (let i = 0; i < count; i++) {
    // Account may already be visible (accordion open by default)
    if (await visibleAccount().isVisible()) {
      await visibleAccount().click();
      return;
    }

    await accordions.nth(i).click();
    try {
      const account = visibleAccount();
      await account.waitFor({ state: "visible", timeout: 3000 });
      await account.click();
      return;
    } catch {
      // Account not in this accordion — collapse it and try the next one
      await accordions.nth(i).click();
    }
  }

  throw new Error(
    `Account "${accountSelector}" not found in any of ${count} accordion(s) matching "${accordionSelector}"`,
  );
}

async function executeStep(
  page: Page,
  step: FlowStep,
  vars: Record<string, string>,
) {
  const selector = interpolateSelector(step.selector, vars);
  const value = interpolateSelector(step.value, vars);
  const stringValue = Array.isArray(value) ? undefined : value;

  switch (step.action) {
    case "click": {
      if (!selector) throw new Error("click requires a selector");
      const locator = buildLocator(page, selector).first();
      try {
        await locator.click({ timeout: 15000 });
      } catch {
        await locator.dispatchEvent("click");
      }
      break;
    }

    case "fill":
      if (!selector || stringValue === undefined)
        throw new Error("fill requires selector + a literal value");
      await buildLocator(page, selector)
        .first()
        .fill(stringValue, { timeout: 15000 });
      break;

    case "wait":
      if (!selector) throw new Error("wait requires a selector");
      await buildLocator(page, selector)
        .first()
        .waitFor({ state: "visible", timeout: 30000 });
      break;

    case "navigate":
      if (!stringValue) throw new Error("navigate requires a value (URL)");
      await page.goto(stringValue, { waitUntil: "domcontentloaded" });
      break;

    case "hover":
      if (!selector) throw new Error("hover requires a selector");
      await buildLocator(page, selector).first().hover({ timeout: 15000 });
      break;

    case "delay": {
      const ms = Number.parseInt(stringValue ?? "1000", 10);
      await page.waitForTimeout(ms);
      break;
    }

    case "dismissIfVisible": {
      if (!selector) throw new Error("dismissIfVisible requires a selector");
      const locator = buildLocator(page, selector).first();
      try {
        await locator.waitFor({ state: "visible", timeout: 3000 });
        await locator.click({ timeout: 3000 });
      } catch {
        // popup not present, or present but not actionable (e.g. disabled) — continue
      }
      break;
    }

    case "dismissAndRehover": {
      if (!selector) throw new Error("dismissAndRehover requires a selector");
      const locator = buildLocator(page, selector).first();
      try {
        await locator.waitFor({ state: "visible", timeout: 3000 });
        await locator.click();
        await page.waitForTimeout(500);
        if (value) {
          await buildLocator(page, value).first().hover({ timeout: 15000 });
          await page.waitForSelector(
            ".ant-menu-submenu-popup:not(.ant-menu-submenu-hidden)",
            { timeout: 15000 },
          );
        }
      } catch {
        // popup not present — continue
      }
      break;
    }

    case "selectFromAccordion":
      if (!selector || !stringValue)
        throw new Error(
          "selectFromAccordion requires selector (accordion) + a literal value (account)",
        );
      await selectFromAccordion(page, selector, stringValue);
      break;

    case "localStorage":
      break;

    default:
      throw new Error(`Unknown action: ${step.action}`);
  }
}

async function runSteps(
  page: Page,
  steps: FlowStep[],
  vars: Record<string, string>,
  onStep?: OnStepCallback,
  indexOffset = 0,
  total = 0,
) {
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    if (onStep) {
      onStep(indexOffset + i, total, step.label ?? step.action);
    }
    await executeStep(page, step, vars);
  }
}

async function getIframeFrame(
  page: Page,
  urlPattern: string,
  timeout = 30000,
): Promise<Frame> {
  const iframeSelector = `iframe[src*="${urlPattern}"]`;
  await page.waitForSelector(iframeSelector, { timeout });

  const iframeHandle = await page.$(iframeSelector);
  if (!iframeHandle) {
    throw new Error(`Could not find iframe matching "${urlPattern}"`);
  }

  const frame = await iframeHandle.contentFrame();
  if (!frame) {
    throw new Error(
      `Could not access content frame for iframe matching "${urlPattern}"`,
    );
  }

  await frame.waitForLoadState("domcontentloaded");
  return frame;
}

async function readLocalStorage(
  context: Page | Frame | null,
  key: string,
): Promise<string> {
  if (!context) return "";
  try {
    return await context.evaluate(
      (k: string) => localStorage.getItem(k) ?? "",
      key,
    );
  } catch {
    // The frame navigates during an app's own sign-in redirect; the next attempt reads it again.
    return "";
  }
}

function parseToken(raw: string, jsonPath?: string): string {
  if (!jsonPath) return raw;

  const parsed = JSON.parse(raw);
  let value = parsed[jsonPath];

  if (value === undefined || value === null) {
    const availableKeys = Object.keys(parsed).join(", ");
    throw new Error(
      `Key "${jsonPath}" not found in parsed JSON. Available keys: [${availableKeys}]. Raw (first 500 chars): ${raw.slice(0, 500)}`,
    );
  }

  if (typeof value === "string" && value.startsWith('"')) {
    value = JSON.parse(value);
  }

  // An app may persist an empty token ("null") before its sign-in redirect stores the real one.
  return typeof value === "string" && JWT_PATTERN.test(value) ? value : "";
}

const JWT_PATTERN = /^[\w-]+\.[\w-]+\.[\w-]*$/;

async function extractTokenWithRetry(
  resolveContext: () => Promise<Page | Frame | null>,
  storageKey: string,
  jsonPath: string | undefined,
  maxAttempts = 30,
  intervalMs = 2000,
): Promise<string> {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const raw = await readLocalStorage(await resolveContext(), storageKey);

    if (raw) {
      try {
        const token = parseToken(raw, jsonPath);
        if (token) return token;
      } catch (e) {
        if (attempt === maxAttempts) throw e;
      }
    }

    if (attempt < maxAttempts) {
      await new Promise((r) => setTimeout(r, intervalMs));
    }
  }

  const finalRaw = await readLocalStorage(await resolveContext(), storageKey);
  throw new Error(
    `Token not found after ${maxAttempts} attempts (${(maxAttempts * intervalMs) / 1000}s). ` +
      `Key: "${storageKey}", jsonPath: "${jsonPath}". ` +
      `Final raw (first 500 chars): ${finalRaw.slice(0, 500) || "(empty)"}`,
  );
}

export async function runFlow(
  flow: FlowConfig,
  onStep?: OnStepCallback,
): Promise<string> {
  let browser: Browser | undefined;

  const logoutStepCount = flow.logoutSteps?.length ?? 0;
  const mainStepCount = flow.steps.length;
  const totalSteps = logoutStepCount + mainStepCount + 1; // +1 for token extraction

  try {
    browser = await chromium.launch({ headless: false });
    const browserContext = await browser.newContext({ viewport: null });
    const page = await browserContext.newPage();

    if (flow.closeBrowserOnFinish === false) {
      let cleanedUp = false;
      const cleanupAfterManualClose = async () => {
        if (cleanedUp) return;
        cleanedUp = true;

        try {
          if (browserContext.pages().length === 0) {
            await browserContext.close();
          }
        } catch {
          // no-op
        }

        try {
          if (browser?.isConnected()) {
            await browser.close();
          }
        } catch {
          // no-op
        }
      };

      page.on("close", () => {
        cleanupAfterManualClose().catch(() => {
          // no-op
        });
      });
    }

    const vars: Record<string, string> = {
      username: flow.credentials.username,
      password: flow.credentials.password,
      ...(flow.otp ? { otp: flow.otp } : {}),
    };

    await page.goto(flow.loginUrl, { waitUntil: "domcontentloaded" });

    if (flow.authCheck) {
      const alreadyLoggedIn = await buildLocator(page, flow.authCheck.selector)
        .first()
        .waitFor({ state: "visible", timeout: 5000 })
        .then(() => true)
        .catch(() => false);

      if (alreadyLoggedIn && flow.authCheck.ifFound === "logout-then-login") {
        if (flow.logoutSteps) {
          await runSteps(page, flow.logoutSteps, vars, onStep, 0, totalSteps);
        }
        await page.goto(flow.loginUrl, { waitUntil: "domcontentloaded" });
      }
    }

    await runSteps(page, flow.steps, vars, onStep, logoutStepCount, totalSteps);

    if (onStep) {
      onStep(totalSteps - 1, totalSteps, "Extracting token");
    }

    await page.waitForTimeout(3000);

    const source = flow.localStorageSource;
    if (source?.type === "iframe") {
      await getIframeFrame(page, source.urlPattern);
    }
    const resolveContext = async (): Promise<Page | Frame | null> =>
      source?.type === "iframe"
        ? getIframeFrame(page, source.urlPattern, 2000).catch(() => null)
        : page;

    const token = await extractTokenWithRetry(
      resolveContext,
      flow.localStorageKey,
      flow.tokenJsonPath,
    );

    return token;
  } finally {
    if (browser && flow.closeBrowserOnFinish !== false) {
      await browser.close();
    }
  }
}
