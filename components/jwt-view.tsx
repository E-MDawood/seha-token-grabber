import * as React from "react";
import { Check, Copy, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { decodeJwt, formatEpoch, isJwtLike, type DecodedJwt } from "@/lib/jwt";

const SEGMENT_COLORS = {
  header: "text-rose-400",
  payload: "text-violet-400",
  signature: "text-sky-400",
} as const;

const TIMESTAMP_CLAIMS = [
  { key: "exp", label: "exp (expires)" },
  { key: "iat", label: "iat (issued)" },
  { key: "nbf", label: "nbf (not before)" },
] as const;

async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.select();
    document.execCommand("copy");
    document.body.removeChild(textarea);
  }
}

function CopyButton({ text, title }: { text: string; title: string }) {
  const [copied, setCopied] = React.useState(false);
  const timeoutRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  React.useEffect(() => {
    return () => {
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
    };
  }, []);

  const handleClick = async () => {
    await copyText(text);
    setCopied(true);
    if (timeoutRef.current) clearTimeout(timeoutRef.current);
    timeoutRef.current = setTimeout(() => setCopied(false), 2000);
  };

  return (
    <Button
      variant="ghost"
      size="icon-sm"
      onClick={handleClick}
      title={title}
      className="shrink-0 text-muted-foreground hover:text-foreground"
    >
      {copied ? (
        <Check className="size-3.5 text-emerald-400" />
      ) : (
        <Copy className="size-3.5" />
      )}
    </Button>
  );
}

function Section({
  label,
  labelClassName,
  copyText,
  children,
}: {
  label: string;
  labelClassName?: string;
  copyText?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <div className="flex items-center justify-between mb-1">
        <span
          className={cn(
            "text-[11px] font-semibold tracking-wider",
            labelClassName,
          )}
        >
          {label}
        </span>
        {copyText !== undefined && (
          <CopyButton text={copyText} title={`Copy ${label.toLowerCase()}`} />
        )}
      </div>
      {children}
    </div>
  );
}

function TimestampsStrip({ payload }: { payload: Record<string, unknown> }) {
  const rows = TIMESTAMP_CLAIMS.filter(
    ({ key }) => typeof payload[key] === "number",
  );
  if (rows.length === 0) return null;

  return (
    <div className="mt-2 rounded-lg border border-border bg-muted/20 px-3 py-2 space-y-1">
      {rows.map(({ key, label }) => {
        const { absolute, relative } = formatEpoch(payload[key] as number);
        return (
          <div
            key={key}
            className="flex items-baseline gap-2 text-[11px] font-mono"
          >
            <span className="text-muted-foreground min-w-28 shrink-0">
              {label}
            </span>
            <span className="text-foreground">{absolute}</span>
            <span className="text-muted-foreground">({relative})</span>
          </div>
        );
      })}
    </div>
  );
}

const JSON_COLORS = {
  key: "text-foreground",
  string: "text-emerald-400",
  number: "text-sky-400",
  literal: "text-amber-400",
  punctuation: "text-muted-foreground",
} as const;

function JsonNode({
  value,
  indent,
}: {
  value: unknown;
  indent: number;
}): React.ReactNode {
  const pad = "  ".repeat(indent);
  const padInner = "  ".repeat(indent + 1);

  if (value === null || typeof value === "boolean") {
    return <span className={JSON_COLORS.literal}>{String(value)}</span>;
  }
  if (typeof value === "number") {
    return <span className={JSON_COLORS.number}>{String(value)}</span>;
  }
  if (typeof value === "string") {
    return <span className={JSON_COLORS.string}>{JSON.stringify(value)}</span>;
  }
  if (Array.isArray(value)) {
    if (value.length === 0) {
      return <span className={JSON_COLORS.punctuation}>[]</span>;
    }
    return (
      <>
        <span className={JSON_COLORS.punctuation}>[</span>
        {value.map((item, i) => (
          <React.Fragment key={i}>
            {"\n" + padInner}
            <JsonNode value={item} indent={indent + 1} />
            {i < value.length - 1 && (
              <span className={JSON_COLORS.punctuation}>,</span>
            )}
          </React.Fragment>
        ))}
        {"\n" + pad}
        <span className={JSON_COLORS.punctuation}>]</span>
      </>
    );
  }

  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length === 0) {
    return <span className={JSON_COLORS.punctuation}>{"{}"}</span>;
  }
  return (
    <>
      <span className={JSON_COLORS.punctuation}>{"{"}</span>
      {entries.map(([key, entryValue], i) => (
        <React.Fragment key={key}>
          {"\n" + padInner}
          <span className={JSON_COLORS.key}>{JSON.stringify(key)}</span>
          <span className={JSON_COLORS.punctuation}>: </span>
          <JsonNode value={entryValue} indent={indent + 1} />
          {i < entries.length - 1 && (
            <span className={JSON_COLORS.punctuation}>,</span>
          )}
        </React.Fragment>
      ))}
      {"\n" + pad}
      <span className={JSON_COLORS.punctuation}>{"}"}</span>
    </>
  );
}

function JsonBlock({ value }: { value: Record<string, unknown> }) {
  return (
    <pre className="text-xs font-mono bg-muted/40 rounded-lg p-3 overflow-x-auto whitespace-pre-wrap break-all">
      <JsonNode value={value} indent={0} />
    </pre>
  );
}

function DecodedTokenSections({ decoded }: { decoded: DecodedJwt }) {
  const fullToken = `${decoded.raw.header}.${decoded.raw.payload}.${decoded.raw.signature}`;

  return (
    <div className="space-y-4">
      <Section label="ENCODED" copyText={fullToken}>
        <p className="text-[11px] font-mono break-all rounded-lg border border-border bg-muted/20 p-3 max-h-28 overflow-auto">
          <span className={SEGMENT_COLORS.header}>{decoded.raw.header}</span>
          <span className="text-muted-foreground">.</span>
          <span className={SEGMENT_COLORS.payload}>{decoded.raw.payload}</span>
          <span className="text-muted-foreground">.</span>
          <span className={SEGMENT_COLORS.signature}>
            {decoded.raw.signature}
          </span>
        </p>
      </Section>

      <Section
        label="HEADER"
        labelClassName={SEGMENT_COLORS.header}
        copyText={JSON.stringify(decoded.header, null, 2)}
      >
        <JsonBlock value={decoded.header} />
      </Section>

      <Section
        label="PAYLOAD"
        labelClassName={SEGMENT_COLORS.payload}
        copyText={JSON.stringify(decoded.payload, null, 2)}
      >
        <JsonBlock value={decoded.payload} />
        <TimestampsStrip payload={decoded.payload} />
      </Section>

      <Section label="SIGNATURE" labelClassName={SEGMENT_COLORS.signature}>
        <p className="text-[11px] font-mono break-all rounded-lg border border-border bg-muted/20 p-3 text-muted-foreground">
          {decoded.signature}
        </p>
        <p className="mt-1 text-[10px] text-muted-foreground">
          (encoded — signature not verified)
        </p>
      </Section>
    </div>
  );
}

function TabButton({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex-1 cursor-pointer rounded-md px-3 py-2 text-xs font-medium transition-all duration-150 outline-none",
        "focus-visible:ring-[3px] focus-visible:ring-ring/50",
        active
          ? "bg-background text-foreground shadow-sm ring-1 ring-foreground/10"
          : "text-muted-foreground hover:bg-background/50 hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}

export function JwtViewDialog({
  token,
  open,
  onOpenChange,
}: {
  token: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const decoded = React.useMemo(() => decodeJwt(token), [token]);

  const nested = React.useMemo(() => {
    const idpToken = decoded?.payload.IDP_AccessToken;
    if (!isJwtLike(idpToken)) return null;
    return decodeJwt(idpToken);
  }, [decoded]);

  const [activeTab, setActiveTab] = React.useState<"backend" | "idp">(
    "backend",
  );

  React.useEffect(() => {
    if (open) setActiveTab("backend");
  }, [open, token]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="sm:max-w-2xl max-h-[85vh] flex flex-col overflow-hidden"
        showCloseButton={false}
      >
        {decoded ? (
          <>
            <div className="flex items-center gap-2 shrink-0">
              <div className="flex flex-1 gap-1 rounded-lg border border-border bg-muted/40 p-1">
                <TabButton
                  active={activeTab === "backend"}
                  onClick={() => setActiveTab("backend")}
                >
                  Backend Token
                </TabButton>
                {nested && (
                  <TabButton
                    active={activeTab === "idp"}
                    onClick={() => setActiveTab("idp")}
                  >
                    Seha Token (IDP_AccessToken)
                  </TabButton>
                )}
              </div>
              <DialogClose
                render={
                  <Button variant="ghost" size="icon-sm" className="shrink-0" />
                }
              >
                <X className="size-4" />
                <span className="sr-only">Close</span>
              </DialogClose>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto space-y-4 -mx-4 px-4 -mb-4 pb-4">
              <DialogHeader>
                <DialogTitle>Decoded Token</DialogTitle>
              </DialogHeader>

              <DecodedTokenSections
                decoded={activeTab === "idp" && nested ? nested : decoded}
              />
            </div>
          </>
        ) : (
          <>
            <div className="flex items-center justify-between shrink-0">
              <DialogTitle>Decoded Token</DialogTitle>
              <DialogClose
                render={
                  <Button variant="ghost" size="icon-sm" className="shrink-0" />
                }
              >
                <X className="size-4" />
                <span className="sr-only">Close</span>
              </DialogClose>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto space-y-3 -mx-4 px-4 -mb-4 pb-4">
              <p className="text-sm text-muted-foreground">
                Could not decode this token as a JWT.
              </p>
              <p className="text-[11px] font-mono break-all rounded-lg border border-border bg-muted/20 p-3 max-h-40 overflow-auto">
                {token}
              </p>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
