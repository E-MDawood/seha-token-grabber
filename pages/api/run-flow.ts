import type { NextApiRequest, NextApiResponse } from "next";
import { buildFlowForUser, LOGIN_PATH_OPTIONS } from "../../flows.config";
import type { UserProfile, LoginPathKey } from "../../flows.config";
import { runFlow } from "../../lib/playwright-engine";

const validLoginPathKeys = new Set(LOGIN_PATH_OPTIONS.map((o) => o.key));

interface RunFlowPayload {
  user?: UserProfile;
  baseUrl?: string;
  loginPath?: string;
  closeWindowAfterRun?: boolean;
  serviceName?: string;
  iframeUrlPattern?: string;
}

function stringField<K extends keyof RunFlowPayload>(
  payload: RunFlowPayload | undefined,
  key: K,
): string | undefined {
  const value = payload?.[key];
  return typeof value === "string" ? value : undefined;
}

function boolField<K extends keyof RunFlowPayload>(
  payload: RunFlowPayload | undefined,
  key: K,
): boolean | undefined {
  const value = payload?.[key];
  return typeof value === "boolean" ? value : undefined;
}

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Method not allowed" });
  }

  const body = req.body as (RunFlowPayload & { user?: UserProfile }) | UserProfile | undefined;
  const payload: RunFlowPayload | undefined =
    body && "user" in body ? body : { user: body as UserProfile | undefined };

  const user = payload?.user;
  const baseUrl = stringField(payload, "baseUrl");
  const rawLoginPath = stringField(payload, "loginPath");
  const loginPath =
    rawLoginPath && validLoginPathKeys.has(rawLoginPath as LoginPathKey)
      ? (rawLoginPath as LoginPathKey)
      : undefined;
  const closeWindowAfterRun = boolField(payload, "closeWindowAfterRun");
  const serviceName = stringField(payload, "serviceName");
  const iframeUrlPattern = stringField(payload, "iframeUrlPattern");

  if (
    !user?.id ||
    !user?.username ||
    !user?.password ||
    !user?.accordionName ||
    !user?.accountName
  ) {
    return res
      .status(400)
      .json({ error: "Missing required user profile fields" });
  }

  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
  });

  const send = (data: Record<string, unknown>) => {
    res.write(`data: ${JSON.stringify(data)}\n\n`);
  };

  try {
    const flow = buildFlowForUser(user, {
      baseUrl,
      loginPath,
      closeBrowserOnFinish: closeWindowAfterRun,
      serviceName,
      iframeUrlPattern,
    });

    const token = await runFlow(flow, (index, total, label) => {
      send({ type: "step", index, total, label });
    });

    send({ type: "done", token });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    send({ type: "error", error: message });
  } finally {
    res.end();
  }
}
