export interface DecodedJwt {
  header: Record<string, unknown>;
  payload: Record<string, unknown>;
  /** Raw base64url signature segment — not decoded or verified */
  signature: string;
  /** The original encoded segments, for color-coded display */
  raw: { header: string; payload: string; signature: string };
}

const BASE64URL_SEGMENT = /^[A-Za-z0-9_-]+$/;

function decodeBase64UrlToJson(segment: string): Record<string, unknown> {
  const base64 =
    segment.replace(/-/g, "+").replace(/_/g, "/") +
    "=".repeat((4 - (segment.length % 4)) % 4);

  const binary = atob(base64);
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  const json = new TextDecoder("utf-8").decode(bytes);

  const parsed = JSON.parse(json);
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("JWT segment is not a JSON object");
  }
  return parsed as Record<string, unknown>;
}

export function decodeJwt(token: string): DecodedJwt | null {
  try {
    const parts = token.trim().split(".");
    if (parts.length !== 3) return null;

    const [header, payload, signature] = parts;

    return {
      header: decodeBase64UrlToJson(header),
      payload: decodeBase64UrlToJson(payload),
      signature,
      raw: { header, payload, signature },
    };
  } catch {
    return null;
  }
}

export function isJwtLike(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const parts = value.trim().split(".");
  return (
    parts.length === 3 && parts.every((part) => BASE64URL_SEGMENT.test(part))
  );
}

export function formatEpoch(seconds: number): {
  absolute: string;
  relative: string;
} {
  const date = new Date(seconds * 1000);

  const pad = (n: number) => String(n).padStart(2, "0");
  const absolute =
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
    `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;

  let deltaSeconds = Math.round(date.getTime() / 1000 - Date.now() / 1000);
  const inFuture = deltaSeconds >= 0;
  deltaSeconds = Math.abs(deltaSeconds);

  const units: Array<[label: string, size: number]> = [
    ["d", 86400],
    ["h", 3600],
    ["m", 60],
    ["s", 1],
  ];

  const chunks: string[] = [];
  for (const [label, size] of units) {
    if (deltaSeconds >= size && chunks.length < 2) {
      chunks.push(`${Math.floor(deltaSeconds / size)}${label}`);
      deltaSeconds %= size;
    }
  }
  const span = chunks.length > 0 ? chunks.join(" ") : "0s";

  return { absolute, relative: inFuture ? `in ${span}` : `${span} ago` };
}
