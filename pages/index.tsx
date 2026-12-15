import Head from "next/head";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flowTemplate } from "../flows.config";
import type { UserProfile } from "../flows.config";
import { SEHA_ENVIRONMENTS, switchPatternEnvironment } from "../flows.config";
import type { SehaEnvironment } from "../flows.config";
import { DEFAULT_SERVICE_NAME } from "../flows.config";
import { DEFAULT_IFRAME_URL_PATTERN } from "../flows.config";
import { LOGIN_PATH_OPTIONS, DEFAULT_LOGIN_PATH_KEY } from "../flows.config";
import type { LoginPathKey } from "../flows.config";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Plus,
  Download,
  Upload,
  Pencil,
  Trash2,
  Eye,
  EyeOff,
  Copy,
  Check,
  Loader2,
  Play,
  CircleCheck,
  CircleX,
  Circle,
  X,
  Info,
  RefreshCw,
  FileJson,
  Search,
  GripVertical,
} from "lucide-react";
import { JwtViewDialog } from "@/components/jwt-view";
import { useVerticalReorder } from "@/lib/use-vertical-reorder";

type FlowStatus = "idle" | "running" | "success" | "error";

interface StepProgress {
  index: number;
  total: number;
  label: string;
}

interface FlowState {
  status: FlowStatus;
  token?: string;
  error?: string;
  copied?: boolean;
  step?: StepProgress;
  envStatus?: { success: true } | { success: false; error: string } | null;
}

// ---------------------------------------------------------------------------
// Storage helpers (project-aware)
// ---------------------------------------------------------------------------

const PROJECTS_KEY = "token-grabber-projects";
const OLD_STORAGE_KEY = "token-grabber-users";

interface ProjectsMeta {
  names: string[];
  active: string;
  paths?: Record<string, string>;
  configs?: Record<string, TabConfig>;
}

interface TabConfig {
  environment: SehaEnvironment;
  closeWindowAfterRun: boolean;
  serviceName: string;
  iframeUrlPattern: string;
}

const DEFAULT_TAB_CONFIG: TabConfig = {
  environment: "DEV",
  closeWindowAfterRun: true,
  serviceName: DEFAULT_SERVICE_NAME,
  iframeUrlPattern: DEFAULT_IFRAME_URL_PATTERN,
};

const validEnvironmentKeys = new Set(SEHA_ENVIRONMENTS.map((e) => e.key));
const validLoginPathKeys = new Set(LOGIN_PATH_OPTIONS.map((o) => o.key));

function normalizeTabConfig(config?: Partial<TabConfig>): TabConfig {
  const environment = config?.environment;
  const closeWindowAfterRun = config?.closeWindowAfterRun;
  const serviceName = config?.serviceName;
  const iframeUrlPattern = config?.iframeUrlPattern;

  return {
    environment:
      environment && validEnvironmentKeys.has(environment)
        ? environment
        : DEFAULT_TAB_CONFIG.environment,
    closeWindowAfterRun:
      typeof closeWindowAfterRun === "boolean"
        ? closeWindowAfterRun
        : DEFAULT_TAB_CONFIG.closeWindowAfterRun,
    serviceName:
      typeof serviceName === "string"
        ? serviceName
        : DEFAULT_TAB_CONFIG.serviceName,
    iframeUrlPattern:
      typeof iframeUrlPattern === "string"
        ? iframeUrlPattern
        : DEFAULT_TAB_CONFIG.iframeUrlPattern,
  };
}

const LOGIN_PATH_KEY_STORAGE_KEY = "token-grabber-login-path";

function loadLoginPathKey(): LoginPathKey {
  if (typeof window === "undefined") return DEFAULT_LOGIN_PATH_KEY;
  const raw = localStorage.getItem(LOGIN_PATH_KEY_STORAGE_KEY);
  return raw && validLoginPathKeys.has(raw as LoginPathKey)
    ? (raw as LoginPathKey)
    : DEFAULT_LOGIN_PATH_KEY;
}

function getEnvironmentBaseUrl(environment: SehaEnvironment): string {
  return (
    SEHA_ENVIRONMENTS.find((env) => env.key === environment)?.baseUrl ??
    SEHA_ENVIRONMENTS[0].baseUrl
  );
}

// Users are kept separately per project *and* per environment, so DEV users
// never show up under QA and vice versa.
function userStorageKey(projectName: string, environment: SehaEnvironment) {
  return `token-grabber-users:${projectName}:${environment}`;
}

// Before users were split by environment they lived under this key.
function legacyUserStorageKey(projectName: string) {
  return `token-grabber-users:${projectName}`;
}

/**
 * Moves a project's pre-environment users into the environment the project
 * is currently set to, so nothing is lost after upgrading.
 */
function migrateLegacyUsers(meta: ProjectsMeta) {
  for (const name of meta.names) {
    const legacyKey = legacyUserStorageKey(name);
    const raw = localStorage.getItem(legacyKey);
    if (raw === null) continue;
    const env = normalizeTabConfig(meta.configs?.[name]).environment;
    const targetKey = userStorageKey(name, env);
    if (localStorage.getItem(targetKey) === null) {
      localStorage.setItem(targetKey, raw);
    }
    localStorage.removeItem(legacyKey);
  }
}

function removeAllUsers(projectName: string) {
  for (const env of SEHA_ENVIRONMENTS) {
    localStorage.removeItem(userStorageKey(projectName, env.key));
  }
  localStorage.removeItem(legacyUserStorageKey(projectName));
}

function moveAllUsers(oldName: string, newName: string) {
  for (const env of SEHA_ENVIRONMENTS) {
    const data = localStorage.getItem(userStorageKey(oldName, env.key));
    if (data !== null) {
      localStorage.setItem(userStorageKey(newName, env.key), data);
    }
    localStorage.removeItem(userStorageKey(oldName, env.key));
  }
}

function loadProjectsMeta(): ProjectsMeta {
  if (typeof window === "undefined") return { names: [], active: "" };
  try {
    const raw = localStorage.getItem(PROJECTS_KEY);
    if (raw) return JSON.parse(raw);
  } catch {}
  return { names: [], active: "" };
}

function saveProjectsMeta(meta: ProjectsMeta) {
  localStorage.setItem(PROJECTS_KEY, JSON.stringify(meta));
}

function migrateOldStorage(): ProjectsMeta {
  const defaultName = "Project Name";
  const existing = loadProjectsMeta();

  if (existing.names.length > 0) {
    migrateLegacyUsers(existing);
    return existing;
  }

  const oldRaw = localStorage.getItem(OLD_STORAGE_KEY);
  const meta: ProjectsMeta = { names: [defaultName], active: defaultName };

  if (oldRaw) {
    localStorage.setItem(
      userStorageKey(defaultName, DEFAULT_TAB_CONFIG.environment),
      oldRaw,
    );
    localStorage.removeItem(OLD_STORAGE_KEY);
  }

  saveProjectsMeta(meta);
  return meta;
}

function loadUsers(
  projectName: string,
  environment: SehaEnvironment,
): UserProfile[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(userStorageKey(projectName, environment));
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function saveUsers(
  projectName: string,
  environment: SehaEnvironment,
  users: UserProfile[],
) {
  localStorage.setItem(
    userStorageKey(projectName, environment),
    JSON.stringify(users),
  );
}

function projectEnvironment(meta: ProjectsMeta, name: string): SehaEnvironment {
  return normalizeTabConfig(meta.configs?.[name]).environment;
}

function downloadJson(fileName: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
}

// ---------------------------------------------------------------------------
// Workspace export / import (all projects, users and per-project settings)
// ---------------------------------------------------------------------------

const WORKSPACE_FORMAT = "seha-token-grabber-workspace";
// v1: one `users` list per project. v2: `usersByEnv`, one list per environment.
const WORKSPACE_VERSION = 2;

type UsersByEnv = Partial<Record<SehaEnvironment, UserProfile[]>>;

interface WorkspaceProject {
  name: string;
  path: string;
  config: TabConfig;
  usersByEnv: UsersByEnv;
}

function countUsers(usersByEnv: UsersByEnv): number {
  return Object.values(usersByEnv).reduce(
    (n, list) => n + (list?.length ?? 0),
    0,
  );
}

interface WorkspaceFile {
  format: typeof WORKSPACE_FORMAT;
  version: number;
  exportedAt: string;
  loginPathKey: LoginPathKey;
  activeProject: string;
  projects: WorkspaceProject[];
}

type WorkspaceImportMode = "merge" | "replace";

function buildWorkspaceFile(): WorkspaceFile {
  const meta = loadProjectsMeta();
  return {
    format: WORKSPACE_FORMAT,
    version: WORKSPACE_VERSION,
    exportedAt: new Date().toISOString(),
    loginPathKey: loadLoginPathKey(),
    activeProject: meta.active,
    projects: meta.names.map((name) => {
      const usersByEnv: UsersByEnv = {};
      for (const env of SEHA_ENVIRONMENTS) {
        const list = loadUsers(name, env.key);
        if (list.length > 0) usersByEnv[env.key] = list;
      }
      return {
        name,
        path: meta.paths?.[name] ?? "",
        config: normalizeTabConfig(meta.configs?.[name]),
        usersByEnv,
      };
    }),
  };
}

function normalizeImportedUsers(raw: unknown): UserProfile[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((u): u is Record<string, unknown> => !!u && typeof u === "object")
    .map((u) => ({
      ...(u as unknown as UserProfile),
      id: typeof u.id === "string" && u.id ? u.id : crypto.randomUUID(),
    }));
}

/** Parses and validates a workspace file. Throws an Error with a readable message. */
function parseWorkspaceFile(text: string): WorkspaceFile {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("The file is not valid JSON.");
  }
  if (Array.isArray(parsed)) {
    throw new Error(
      "This looks like a single project's users file. Use “Import users” in the project toolbar instead.",
    );
  }
  const obj = parsed as Partial<WorkspaceFile> | null;
  if (!obj || obj.format !== WORKSPACE_FORMAT || !Array.isArray(obj.projects)) {
    throw new Error(
      "This is not a Seha Token Grabber workspace file (missing format or projects).",
    );
  }

  // Dedupe by name: the last occurrence wins.
  const byName = new Map<string, WorkspaceProject>();
  for (const p of obj.projects as unknown[]) {
    if (!p || typeof p !== "object") continue;
    const rec = p as Record<string, unknown>;
    const name = typeof rec.name === "string" ? rec.name.trim() : "";
    if (!name) continue;
    const config = normalizeTabConfig(
      rec.config as Partial<TabConfig> | undefined,
    );
    const usersByEnv: UsersByEnv = {};
    if (rec.usersByEnv && typeof rec.usersByEnv === "object") {
      const raw = rec.usersByEnv as Record<string, unknown>;
      for (const env of SEHA_ENVIRONMENTS) {
        const list = normalizeImportedUsers(raw[env.key]);
        if (list.length > 0) usersByEnv[env.key] = list;
      }
    } else {
      // v1 file: a single users list, which belonged to the project's
      // environment at export time.
      const list = normalizeImportedUsers(rec.users);
      if (list.length > 0) usersByEnv[config.environment] = list;
    }
    byName.set(name, {
      name,
      path: typeof rec.path === "string" ? rec.path : "",
      config,
      usersByEnv,
    });
  }
  const projects = [...byName.values()];
  if (projects.length === 0) {
    throw new Error("The workspace file contains no projects.");
  }

  return {
    format: WORKSPACE_FORMAT,
    version: typeof obj.version === "number" ? obj.version : WORKSPACE_VERSION,
    exportedAt: typeof obj.exportedAt === "string" ? obj.exportedAt : "",
    loginPathKey:
      obj.loginPathKey && validLoginPathKeys.has(obj.loginPathKey)
        ? obj.loginPathKey
        : DEFAULT_LOGIN_PATH_KEY,
    activeProject:
      typeof obj.activeProject === "string" ? obj.activeProject : "",
    projects,
  };
}

/** Writes an imported workspace into localStorage. */
function applyWorkspaceFile(file: WorkspaceFile, mode: WorkspaceImportMode) {
  const current = loadProjectsMeta();
  const importedNames = file.projects.map((p) => p.name);

  let names: string[];
  let paths: Record<string, string>;
  let configs: Record<string, TabConfig>;
  let active: string;

  if (mode === "replace") {
    for (const name of current.names) {
      removeAllUsers(name);
    }
    names = importedNames;
    paths = {};
    configs = {};
    active = importedNames.includes(file.activeProject)
      ? file.activeProject
      : importedNames[0];
    localStorage.setItem(LOGIN_PATH_KEY_STORAGE_KEY, file.loginPathKey);
  } else {
    names = [
      ...current.names,
      ...importedNames.filter((n) => !current.names.includes(n)),
    ];
    paths = { ...(current.paths ?? {}) };
    configs = { ...(current.configs ?? {}) };
    active = current.active || names[0];
  }

  for (const p of file.projects) {
    paths[p.name] = p.path;
    configs[p.name] = p.config;
    // An imported project replaces that project's users in every environment.
    removeAllUsers(p.name);
    for (const env of SEHA_ENVIRONMENTS) {
      const list = p.usersByEnv[env.key];
      if (list && list.length > 0) saveUsers(p.name, env.key, list);
    }
  }

  saveProjectsMeta({ names, active, paths, configs });
}

const allStepLabels = [
  ...flowTemplate.logoutSteps.map((s) => s.label ?? s.action),
  ...flowTemplate.steps.map((s) => s.label ?? s.action),
  "Extracting token",
];

// ---------------------------------------------------------------------------
// UserFormDialog
// ---------------------------------------------------------------------------

const DEFAULT_PASSWORD = "Pass@123";

function UserFormDialog({
  open,
  initial,
  onSave,
  onClose,
}: {
  open: boolean;
  initial?: UserProfile;
  onSave: (data: Omit<UserProfile, "id"> & { id?: string }) => void;
  onClose: () => void;
}) {
  const [form, setForm] = useState({
    label: "",
    username: "",
    password: DEFAULT_PASSWORD,
    accordionName: "",
    accountName: "",
    category: "",
    isBusiness: false,
  });

  useEffect(() => {
    if (open) {
      setForm(
        initial
          ? {
              label: initial.label,
              username: initial.username,
              password: initial.password,
              accordionName: initial.accordionName,
              accountName: initial.accountName,
              category: initial.category ?? "",
              isBusiness: initial.isBusiness ?? false,
            }
          : {
              label: "",
              username: "",
              password: DEFAULT_PASSWORD,
              accordionName: "",
              accountName: "",
              category: "",
              isBusiness: false,
            },
      );
    }
  }, [open, initial]);

  const set = (field: string, value: string) =>
    setForm((f) => ({ ...f, [field]: value }));

  const canSave =
    form.label &&
    form.username &&
    form.password &&
    form.accordionName &&
    form.accountName;

  const fields: {
    key:
      | "label"
      | "category"
      | "username"
      | "password"
      | "accordionName"
      | "accountName";
    label: string;
    placeholder: string;
    dir?: string;
  }[] = [
    {
      key: "label",
      label: "Display Name",
      placeholder: "e.g. Dr. Ahmed - Admin",
    },
    {
      key: "category",
      label: "Category (optional)",
      placeholder: "e.g. Hospitals, Clinics",
    },
    { key: "username", label: "Username", placeholder: "e.g. 1110201888" },
    { key: "password", label: "Password", placeholder: "e.g. Pass@123" },
    {
      key: "accordionName",
      label: "Accordion Name",
      placeholder: "e.g. حساب مجمع طبي",
      dir: "auto",
    },
    {
      key: "accountName",
      label: "Account Name",
      placeholder: "e.g. مقدم خدمة التحقق من التغطية",
      dir: "auto",
    },
  ];

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{initial ? "Edit User" : "Add User"}</DialogTitle>
          <DialogDescription>
            {initial
              ? "Update user profile details."
              : "Add a new user to run the login flow."}
          </DialogDescription>
        </DialogHeader>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (canSave) {
              onSave({
                ...form,
                id: initial?.id,
                category: form.category || undefined,
                isBusiness: form.isBusiness || undefined,
              });
            }
          }}
          className="flex flex-col gap-5 py-2"
        >
          {fields.map((f) => (
            <div key={f.key} className="flex flex-col gap-2">
              <Label htmlFor={f.key}>{f.label}</Label>
              <Input
                id={f.key}
                placeholder={f.placeholder}
                value={form[f.key]}
                onChange={(e) => set(f.key, e.target.value)}
                dir={f.dir}
              />
            </div>
          ))}
          <div className="flex h-8 items-center justify-between rounded-lg border border-input bg-background px-3 dark:bg-input/30">
            <Label htmlFor="isBusiness" className="cursor-pointer text-sm">
              Seha Business User
            </Label>
            <Switch
              id="isBusiness"
              checked={form.isBusiness}
              onCheckedChange={(checked) =>
                setForm((f) => ({ ...f, isBusiness: checked }))
              }
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!canSave}>
              {initial ? "Save Changes" : "Add User"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// ProjectNameDialog (add / rename)
// ---------------------------------------------------------------------------

function ProjectNameDialog({
  open,
  title,
  description,
  initialName,
  submitLabel,
  onSubmit,
  onClose,
}: {
  open: boolean;
  title: string;
  description: string;
  initialName: string;
  submitLabel: string;
  onSubmit: (name: string) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState("");

  useEffect(() => {
    if (open) setName(initialName);
  }, [open, initialName]);

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) onSubmit(name.trim());
          }}
          className="flex flex-col gap-4 py-2"
        >
          <div className="flex flex-col gap-2">
            <Label htmlFor="project-name">Project Name</Label>
            <Input
              id="project-name"
              placeholder="e.g. Provider Portal"
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoFocus
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!name.trim()}>
              {submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Stepper
// ---------------------------------------------------------------------------

function Stepper({
  current,
  total,
  labels,
  failed,
}: {
  current: number;
  total: number;
  labels: string[];
  failed: boolean;
}) {
  const displayLabels = labels.slice(0, total);

  return (
    <div className="mt-3 flex flex-col gap-1 py-2">
      {displayLabels.map((label, i) => {
        const isActive = i === current;
        const isDone = i < current;
        const isFailed = failed && isActive;

        return (
          <div key={i} className="flex items-center gap-2.5 py-0.5">
            {isDone && (
              <CircleCheck className="size-4 shrink-0 text-emerald-500" />
            )}
            {isFailed && (
              <CircleX className="size-4 shrink-0 text-destructive" />
            )}
            {isActive && !isFailed && (
              <Loader2 className="size-4 shrink-0 animate-spin text-primary" />
            )}
            {!isDone && !isActive && (
              <Circle className="size-4 shrink-0 text-muted-foreground/40" />
            )}
            <span
              className={
                isActive
                  ? "text-xs text-foreground font-medium"
                  : isDone
                    ? "text-xs text-emerald-500"
                    : "text-xs text-muted-foreground"
              }
            >
              {label}
            </span>
          </div>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------------------
// FlowCard
// ---------------------------------------------------------------------------

function FlowCard({
  user,
  state,
  hasProjectPath,
  onRun,
  onCopy,
  onResave,
  onEdit,
  onDelete,
}: {
  user: UserProfile;
  state: FlowState;
  hasProjectPath: boolean;
  onRun: () => void;
  onCopy: () => void;
  onResave: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const [showPassword, setShowPassword] = useState(false);
  const [decodedOpen, setDecodedOpen] = useState(false);
  const isRunning = state.status === "running";

  return (
    <div className="rounded-xl border border-border bg-card p-6 shadow-sm transition-shadow hover:shadow-md">
      {/* Header */}
      <div className="flex items-start gap-3 mb-4">
        <span
          className={`size-2.5 shrink-0 rounded-full mt-1.5 ${
            state.status === "idle"
              ? "bg-muted-foreground/50"
              : state.status === "running"
                ? "bg-amber-500 animate-pulse"
                : state.status === "success"
                  ? "bg-emerald-500"
                  : "bg-destructive"
          }`}
        />
        <h3 className="flex-1 font-semibold line-clamp-2" title={user.label}>
          {user.label}
        </h3>
        <Button variant="ghost" size="icon-sm" onClick={onEdit} title="Edit">
          <Pencil className="size-3.5" />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={onDelete}
          title="Delete"
          className="text-destructive hover:text-destructive"
        >
          <Trash2 className="size-3.5" />
        </Button>
      </div>

      {/* Category badge */}
      {user.category && (
        <div className="mb-4">
          <Badge variant="secondary" className="text-[11px]">
            {user.category}
          </Badge>
        </div>
      )}

      {/* User details */}
      <div className="text-[13px] text-muted-foreground space-y-2.5 mb-5 rounded-lg bg-muted/30 p-4">
        <div className="flex items-center gap-2">
          <span className="text-muted-foreground/70 min-w-20 shrink-0">
            Username
          </span>
          <span className="text-foreground font-mono text-sm">
            {user.username}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-muted-foreground/70 min-w-20 shrink-0">
            Password
          </span>
          <span className="text-foreground font-mono text-sm">
            {showPassword ? user.password : "••••••••"}
          </span>
          <Button
            variant="ghost"
            size="icon-xs"
            onClick={() => setShowPassword(!showPassword)}
            className="ml-auto"
          >
            {showPassword ? (
              <EyeOff className="size-3.5" />
            ) : (
              <Eye className="size-3.5" />
            )}
          </Button>
        </div>
        <div className="flex items-start gap-2">
          <span className="text-muted-foreground/70 min-w-20 shrink-0">
            Accordion
          </span>
          <span className="text-foreground" dir="auto">
            {user.accordionName}
          </span>
        </div>
        <div className="flex items-start gap-2">
          <span className="text-muted-foreground/70 min-w-20 shrink-0">
            Account
          </span>
          <span className="text-foreground" dir="auto">
            {user.accountName}
          </span>
        </div>
      </div>

      {/* Run button */}
      <Button onClick={onRun} disabled={isRunning} className="w-full">
        {isRunning ? (
          <>
            <Loader2 className="size-4 animate-spin" />
            Running...
          </>
        ) : (
          <>
            <Play className="size-4" />
            Run Flow
          </>
        )}
      </Button>

      {/* Step progress */}
      {isRunning && state.step && (
        <Stepper
          current={state.step.index}
          total={state.step.total}
          labels={allStepLabels}
          failed={false}
        />
      )}

      {/* Error state */}
      {state.status === "error" && (
        <>
          {state.step && (
            <Stepper
              current={state.step.index}
              total={state.step.total}
              labels={allStepLabels}
              failed={true}
            />
          )}
          <div className="mt-3 rounded-lg border border-destructive/30 bg-destructive/5 p-3">
            <p className="text-xs text-destructive break-all">{state.error}</p>
          </div>
        </>
      )}

      {/* Success state */}
      {state.status === "success" && state.token && (
        <div className="mt-3">
          <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3">
            <p className="text-[11px] font-mono text-emerald-400 break-all max-h-20 overflow-auto">
              {state.token}
            </p>
          </div>
          <div className="flex gap-2 mt-2">
            <Button
              onClick={onCopy}
              variant={state.copied ? "secondary" : "outline"}
              className="flex-1"
            >
              {state.copied ? (
                <>
                  <Check className="size-4" />
                  Copied!
                </>
              ) : (
                <>
                  <Copy className="size-4" />
                  Copy Token
                </>
              )}
            </Button>
            <Button
              variant="outline"
              className="flex-1"
              onClick={() => setDecodedOpen(true)}
            >
              <FileJson className="size-4" />
              View Decoded
            </Button>
          </div>
          <JwtViewDialog
            token={state.token}
            open={decodedOpen}
            onOpenChange={setDecodedOpen}
          />

          {/* Env write feedback */}
          {!hasProjectPath && (
            <div className="mt-2 rounded-lg border border-border bg-muted/40 p-3 flex items-start gap-2">
              <Info className="size-4 shrink-0 text-muted-foreground mt-0.5" />
              <p className="text-xs text-muted-foreground">
                Add a project path above to automatically save the token to{" "}
                <code className="text-[11px] bg-muted px-1 py-0.5 rounded">
                  .env.development.local
                </code>
              </p>
            </div>
          )}
          {hasProjectPath && state.envStatus === null && (
            <div className="mt-2 rounded-lg border border-border bg-muted/40 p-3 flex items-center gap-2">
              <Loader2 className="size-4 shrink-0 animate-spin text-muted-foreground" />
              <p className="text-xs text-muted-foreground">
                Writing token to .env.development.local…
              </p>
            </div>
          )}
          {hasProjectPath && state.envStatus?.success === true && (
            <div className="mt-2 rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3 flex items-center justify-between gap-2">
              <div className="flex items-start gap-2">
                <CircleCheck className="size-4 shrink-0 text-emerald-500 mt-0.5" />
                <p className="text-xs text-emerald-400 break-all">
                  Token saved to{" "}
                  <code className="text-[11px] bg-muted px-1 py-0.5 rounded">
                    environments/.env.development.local
                  </code>
                </p>
              </div>
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={onResave}
                title="Re-save token to .env"
                className="shrink-0 text-emerald-500 hover:text-emerald-400 px-2"
              >
                <RefreshCw className="size-3.5" />
              </Button>
            </div>
          )}
          {hasProjectPath && state.envStatus?.success === false && (
            <div className="mt-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3 flex items-center justify-between gap-2">
              <div className="flex items-start gap-2">
                <CircleX className="size-4 shrink-0 text-destructive mt-0.5" />
                <p className="text-xs text-destructive break-all">
                  {state.envStatus.error}
                </p>
              </div>
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={onResave}
                title="Retry saving token to .env"
                className="shrink-0 text-destructive hover:text-destructive/80 px-2"
              >
                <RefreshCw className="size-3.5" />
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main Page
// ---------------------------------------------------------------------------

export default function Home() {
  const [projects, setProjects] = useState<string[]>([]);
  const [activeProject, setActiveProject] = useState("");
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [states, setStates] = useState<Record<string, FlowState>>({});
  const [editing, setEditing] = useState<UserProfile | "new" | null>(null);
  const [deleting, setDeleting] = useState<UserProfile | null>(null);
  const [tabDialog, setTabDialog] = useState<null | "add" | { rename: string }>(
    null,
  );
  const [deletingProject, setDeletingProject] = useState<string | null>(null);
  const [projectPaths, setProjectPaths] = useState<Record<string, string>>({});
  const [projectConfigs, setProjectConfigs] = useState<
    Record<string, TabConfig>
  >({});
  const [loginPathKey, setLoginPathKey] = useState<LoginPathKey>(
    DEFAULT_LOGIN_PATH_KEY,
  );
  const [projectSearch, setProjectSearch] = useState("");
  const [workspaceImport, setWorkspaceImport] = useState<{
    file: WorkspaceFile;
    fileName: string;
  } | null>(null);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const workspaceFileInputRef = useRef<HTMLInputElement>(null);
  const activeTabConfig = normalizeTabConfig(projectConfigs[activeProject]);

  const handleLoginPathChange = (key: LoginPathKey) => {
    setLoginPathKey(key);
    localStorage.setItem(LOGIN_PATH_KEY_STORAGE_KEY, key);
  };

  // --- Load everything from localStorage into React state ---
  const hydrateFromStorage = useCallback(() => {
    const meta = migrateOldStorage();
    setProjects(meta.names);
    setProjectPaths(meta.paths ?? {});
    setLoginPathKey(loadLoginPathKey());
    const hydratedConfigs: Record<string, TabConfig> = {};
    for (const name of meta.names) {
      hydratedConfigs[name] = normalizeTabConfig(meta.configs?.[name]);
    }
    setProjectConfigs(hydratedConfigs);
    const active = meta.active || meta.names[0] || "";
    setActiveProject(active);

    const loaded = active
      ? loadUsers(active, hydratedConfigs[active]?.environment ?? "DEV")
      : [];
    setUsers(loaded);
    const initial: Record<string, FlowState> = {};
    for (const u of loaded) initial[u.id] = { status: "idle" };
    setStates((prev) => ({ ...prev, ...initial }));
  }, []);

  // --- Initialize: migrate old data, load projects ---
  useEffect(() => {
    hydrateFromStorage();
  }, [hydrateFromStorage]);

  // --- Switch project tab ---
  const switchProject = useCallback((name: string) => {
    setActiveProject(name);
    const meta = loadProjectsMeta();
    saveProjectsMeta({ ...meta, active: name });

    const loaded = loadUsers(name, projectEnvironment(meta, name));
    setUsers(loaded);
    const initial: Record<string, FlowState> = {};
    for (const u of loaded) initial[u.id] = { status: "idle" };
    setStates((prev) => ({ ...prev, ...initial }));
  }, []);

  const persistUsers = useCallback(
    (next: UserProfile[]) => {
      setUsers(next);
      if (activeProject) {
        saveUsers(activeProject, activeTabConfig.environment, next);
      }
    },
    [activeProject, activeTabConfig.environment],
  );

  const updateState = (id: string, patch: Partial<FlowState>) => {
    setStates((prev) => ({ ...prev, [id]: { ...prev[id], ...patch } }));
  };

  // --- Project CRUD ---

  const handleAddProject = (name: string) => {
    if (projects.includes(name)) return;
    const next = [...projects, name];
    setProjects(next);
    const nextConfigs = {
      ...projectConfigs,
      [name]: { ...DEFAULT_TAB_CONFIG },
    };
    setProjectConfigs(nextConfigs);
    const meta = loadProjectsMeta();
    saveProjectsMeta({
      ...meta,
      names: next,
      active: name,
      configs: nextConfigs,
    });
    switchProject(name);
    setTabDialog(null);
  };

  const handleRenameProject = (oldName: string, newName: string) => {
    if (oldName === newName || projects.includes(newName)) {
      setTabDialog(null);
      return;
    }
    moveAllUsers(oldName, newName);

    const next = projects.map((p) => (p === oldName ? newName : p));
    setProjects(next);
    const newActive = activeProject === oldName ? newName : activeProject;
    setActiveProject(newActive);

    const meta = loadProjectsMeta();
    const updatedPaths = { ...(meta.paths ?? {}) };
    if (updatedPaths[oldName] !== undefined) {
      updatedPaths[newName] = updatedPaths[oldName];
      delete updatedPaths[oldName];
    }

    const updatedConfigs = { ...projectConfigs };
    if (updatedConfigs[oldName] !== undefined) {
      updatedConfigs[newName] = normalizeTabConfig(updatedConfigs[oldName]);
      delete updatedConfigs[oldName];
    }
    setProjectConfigs((prev) => {
      const copy = { ...prev };
      if (copy[oldName]) {
        copy[newName] = copy[oldName];
        delete copy[oldName];
      }
      return copy;
    });

    setProjectPaths(updatedPaths);
    saveProjectsMeta({
      names: next,
      active: newActive,
      paths: updatedPaths,
      configs: updatedConfigs,
    });
    setTabDialog(null);
  };

  const handleDeleteProject = (name: string) => {
    if (projects.length <= 1) return;
    removeAllUsers(name);
    const next = projects.filter((p) => p !== name);
    setProjects(next);
    setDeletingProject(null);

    const updatedPaths = { ...projectPaths };
    delete updatedPaths[name];
    setProjectPaths(updatedPaths);

    const updatedConfigs = { ...projectConfigs };
    delete updatedConfigs[name];
    setProjectConfigs(updatedConfigs);

    const newActive = activeProject === name ? next[0] : activeProject;
    saveProjectsMeta({
      names: next,
      active: newActive,
      paths: updatedPaths,
      configs: updatedConfigs,
    });
    if (activeProject === name) switchProject(next[0]);
  };

  // --- Project path ---

  const handlePathChange = (value: string) => {
    const next = { ...projectPaths, [activeProject]: value };
    setProjectPaths(next);
    const meta = loadProjectsMeta();
    saveProjectsMeta({ ...meta, paths: next });
  };

  const handleTabConfigChange = (patch: Partial<TabConfig>) => {
    if (!activeProject) return;
    const current = normalizeTabConfig(projectConfigs[activeProject]);
    const envChanged =
      patch.environment !== undefined &&
      patch.environment !== current.environment;

    const nextConfig = normalizeTabConfig({ ...current, ...patch });
    if (envChanged) {
      // Point the iframe pattern at the new environment's domain,
      // e.g. pal.devclan.io → pal.qaclan.io.
      nextConfig.iframeUrlPattern = switchPatternEnvironment(
        nextConfig.iframeUrlPattern,
        nextConfig.environment,
      );
    }

    const nextConfigs = { ...projectConfigs, [activeProject]: nextConfig };
    setProjectConfigs(nextConfigs);
    const meta = loadProjectsMeta();
    saveProjectsMeta({ ...meta, configs: nextConfigs });

    if (envChanged) {
      // Each environment has its own users: show the new environment's list.
      const loaded = loadUsers(activeProject, nextConfig.environment);
      setUsers(loaded);
      const initial: Record<string, FlowState> = {};
      for (const u of loaded) initial[u.id] = { status: "idle" };
      setStates((prev) => ({ ...prev, ...initial }));
    }
  };

  // Group users by category
  const grouped = useMemo(() => {
    const groups: Record<string, UserProfile[]> = {};
    for (const user of users) {
      const cat = user.category || "Uncategorized";
      if (!groups[cat]) groups[cat] = [];
      groups[cat].push(user);
    }
    const entries = Object.entries(groups).sort(([a], [b]) => {
      if (a === "Uncategorized") return 1;
      if (b === "Uncategorized") return -1;
      return a.localeCompare(b);
    });
    return entries;
  }, [users]);

  // --- User CRUD ---

  const handleSave = (data: Omit<UserProfile, "id"> & { id?: string }) => {
    if (data.id) {
      const next = users.map((u) =>
        u.id === data.id ? { ...u, ...data, id: u.id } : u,
      );
      persistUsers(next);
    } else {
      const newUser: UserProfile = { ...data, id: crypto.randomUUID() };
      const next = [...users, newUser];
      persistUsers(next);
      setStates((prev) => ({ ...prev, [newUser.id]: { status: "idle" } }));
    }
    setEditing(null);
  };

  const confirmDelete = () => {
    if (!deleting) return;
    const next = users.filter((u) => u.id !== deleting.id);
    persistUsers(next);
    setStates((prev) => {
      const copy = { ...prev };
      delete copy[deleting.id];
      return copy;
    });
    setDeleting(null);
  };

  // --- Project lists (sidebar) ---

  const userCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const p of projects) {
      counts[p] =
        p === activeProject
          ? users.length
          : loadUsers(p, normalizeTabConfig(projectConfigs[p]).environment)
              .length;
    }
    return counts;
  }, [projects, activeProject, users, projectConfigs]);

  const filteredProjects = useMemo(() => {
    const q = projectSearch.trim().toLowerCase();
    return q ? projects.filter((p) => p.toLowerCase().includes(q)) : projects;
  }, [projects, projectSearch]);

  // Drag-to-reorder only on the full (unfiltered) list.
  const canReorder = !projectSearch.trim();

  const projectListRef = useRef<HTMLElement>(null);

  const reorderProjects = (next: string[]) => {
    setProjects(next);
    saveProjectsMeta({ ...loadProjectsMeta(), names: next });
  };

  const projectDrag = useVerticalReorder({
    items: filteredProjects,
    enabled: canReorder,
    onReorder: reorderProjects,
    scrollContainerRef: projectListRef,
  });

  // --- Per-project Export / Import (users only) ---

  const exportProjectUsers = (projectName: string) => {
    const env = normalizeTabConfig(projectConfigs[projectName]).environment;
    const data =
      projectName === activeProject ? users : loadUsers(projectName, env);
    downloadJson(`${projectName || "Project"} ${env} Users.json`, data);
  };

  const handleExport = () => exportProjectUsers(activeProject);

  // --- Workspace Export / Import (everything) ---

  const handleWorkspaceExport = () => {
    const file = buildWorkspaceFile();
    const date = new Date().toISOString().slice(0, 10);
    downloadJson(`Seha Token Grabber Workspace ${date}.json`, file);
  };

  const handleWorkspaceFileSelected = (
    e: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const selected = e.target.files?.[0];
    e.target.value = "";
    if (!selected) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const file = parseWorkspaceFile(reader.result as string);
        setWorkspaceImport({ file, fileName: selected.name });
      } catch (err) {
        setWorkspaceError(err instanceof Error ? err.message : String(err));
      }
    };
    reader.readAsText(selected);
  };

  const confirmWorkspaceImport = (mode: WorkspaceImportMode) => {
    if (!workspaceImport) return;
    applyWorkspaceFile(workspaceImport.file, mode);
    setStates({});
    setProjectSearch("");
    hydrateFromStorage();
    setWorkspaceImport(null);
  };

  const handleImport = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const imported = JSON.parse(reader.result as string) as UserProfile[];
        if (!Array.isArray(imported)) throw new Error("Invalid format");
        for (const u of imported) {
          if (!u.id) u.id = crypto.randomUUID();
        }
        persistUsers(imported);
        const newStates: Record<string, FlowState> = {};
        for (const u of imported) {
          newStates[u.id] = { status: "idle" };
        }
        setStates(newStates);
      } catch {
        alert(
          "Failed to parse import file. Expected a JSON array of user profiles.",
        );
      }
    };
    reader.readAsText(file);
    e.target.value = "";
  };

  // --- Run flow with SSE ---

  const handleRun = async (user: UserProfile) => {
    updateState(user.id, {
      status: "running",
      token: undefined,
      error: undefined,
      copied: false,
      step: undefined,
      envStatus: undefined,
    });

    try {
      const res = await fetch("/api/run-flow", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          user,
          baseUrl: getEnvironmentBaseUrl(activeTabConfig.environment),
          loginPath: loginPathKey,
          closeWindowAfterRun: activeTabConfig.closeWindowAfterRun,
          serviceName: activeTabConfig.serviceName,
          iframeUrlPattern: activeTabConfig.iframeUrlPattern,
        }),
      });

      if (!res.ok || !res.body) {
        const text = await res.text();
        updateState(user.id, {
          status: "error",
          error: text || "Request failed",
        });
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";

        for (const line of lines) {
          if (!line.startsWith("data: ")) continue;
          try {
            const event = JSON.parse(line.slice(6));
            if (event.type === "step") {
              updateState(user.id, {
                step: {
                  index: event.index,
                  total: event.total,
                  label: event.label,
                },
              });
            } else if (event.type === "done") {
              updateState(user.id, {
                status: "success",
                token: event.token,
                step: undefined,
                envStatus: null,
              });

              const currentPath = projectPaths[activeProject];
              if (currentPath?.trim()) {
                fetch("/api/write-env", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    projectPath: currentPath.trim(),
                    token: event.token,
                  }),
                })
                  .then((r) => r.json())
                  .then((result) => {
                    updateState(user.id, { envStatus: result });
                  })
                  .catch((err) => {
                    updateState(user.id, {
                      envStatus: {
                        success: false,
                        error: err instanceof Error ? err.message : String(err),
                      },
                    });
                  });
              }
            } else if (event.type === "error") {
              updateState(user.id, { status: "error", error: event.error });
            }
          } catch {
            // skip malformed events
          }
        }
      }

      setStates((prev) => {
        if (prev[user.id]?.status === "running") {
          return {
            ...prev,
            [user.id]: {
              ...prev[user.id],
              status: "error",
              error: "Stream ended unexpectedly",
            },
          };
        }
        return prev;
      });
    } catch (err) {
      updateState(user.id, {
        status: "error",
        error: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const handleResave = async (id: string, token: string) => {
    const currentPath = projectPaths[activeProject];
    if (!currentPath?.trim() || !token) return;
    updateState(id, { envStatus: null });
    try {
      const res = await fetch("/api/write-env", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectPath: currentPath.trim(), token }),
      });
      const result = await res.json();
      updateState(id, { envStatus: result });
    } catch (err) {
      updateState(id, {
        envStatus: {
          success: false,
          error: err instanceof Error ? err.message : String(err),
        },
      });
    }
  };

  const handleCopy = async (id: string, token: string) => {
    try {
      await navigator.clipboard.writeText(token);
      updateState(id, { copied: true });
      setTimeout(() => updateState(id, { copied: false }), 2000);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = token;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
      updateState(id, { copied: true });
      setTimeout(() => updateState(id, { copied: false }), 2000);
    }
  };

  return (
    <>
      <Head>
        <title>Seha Token Grabber</title>
        <meta name="viewport" content="width=device-width, initial-scale=1" />
      </Head>
      <div className="flex min-h-screen flex-col bg-background text-foreground md:h-screen md:flex-row">
        {/* Sidebar */}
        <aside className="flex max-h-[60vh] shrink-0 flex-col border-b border-border bg-muted/20 md:max-h-none md:w-72 md:border-b-0 md:border-r">
          {/* Brand */}
          <div className="flex items-center gap-3 border-b border-border px-4 py-4">
            <img
              src="/seha-logo.svg"
              alt="Seha"
              className="h-9 w-auto shrink-0"
            />
            <div className="min-w-0">
              <h1 className="truncate text-base font-bold tracking-tight">
                Seha Token Grabber
              </h1>
              <p className="truncate text-xs text-muted-foreground">
                Automate login &amp; extract tokens
              </p>
            </div>
          </div>

          {/* Projects header */}
          <div className="flex items-center justify-between px-4 pt-4 pb-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Projects{" "}
              <span className="font-normal tabular-nums">
                ({projects.length})
              </span>
            </span>
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => setTabDialog("add")}
              title="Add project"
            >
              <Plus className="size-4" />
            </Button>
          </div>

          {/* Project search */}
          <div className="px-3 pb-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                placeholder="Search projects…"
                value={projectSearch}
                onChange={(e) => setProjectSearch(e.target.value)}
                className="h-8 pl-8"
              />
            </div>
          </div>

          {/* Project list (scrollable) */}
          <nav
            ref={projectListRef}
            className="min-h-0 flex-1 overflow-y-auto px-2 pb-2"
          >
            <ul
              className={`flex flex-col gap-0.5 py-1 ${
                projectDrag.draggingId ? "[&>li:not([data-dragging])]:pointer-events-none" : ""
              }`}
            >
              {filteredProjects.map((project) => {
                const isActive = project === activeProject;
                const isDragging = projectDrag.draggingId === project;
                return (
                  <li
                    key={project}
                    {...projectDrag.getItemProps(project)}
                    data-dragging={isDragging || undefined}
                    className={`group relative flex select-none items-center rounded-lg pr-1 transition-[background-color,color,box-shadow] duration-150 ${
                      isActive
                        ? "bg-primary text-primary-foreground"
                        : "text-muted-foreground hover:bg-muted hover:text-foreground"
                    } ${
                      isDragging
                        ? `shadow-lg ring-1 ring-border ${
                            isActive ? "" : "bg-muted text-foreground"
                          }`
                        : ""
                    }`}
                  >
                    {/* Always rendered so row text stays aligned; dimmed while searching (reorder disabled) */}
                    <GripVertical
                      className={`absolute left-1.5 size-3.5 shrink-0 transition-opacity ${
                        canReorder
                          ? `opacity-40 group-hover:opacity-80 ${isDragging ? "opacity-80" : ""}`
                          : "opacity-15"
                      } ${isActive ? "text-primary-foreground" : ""}`}
                    />
                    <button
                      onClick={() => switchProject(project)}
                      title={project}
                      className={`flex min-w-0 flex-1 items-center gap-2 py-2 pr-3 pl-7 text-left text-sm font-medium ${
                        isDragging ? "cursor-grabbing" : "cursor-pointer"
                      }`}
                    >
                      <span className="flex-1 truncate">{project}</span>
                      <span
                        className={`shrink-0 text-xs tabular-nums group-hover:hidden ${
                          isActive
                            ? "text-primary-foreground/70"
                            : "text-muted-foreground/70"
                        }`}
                      >
                        {userCounts[project] ?? 0}
                      </span>
                    </button>
                    <div className="hidden shrink-0 items-center group-hover:flex">
                      <button
                        onClick={() => setTabDialog({ rename: project })}
                        title="Rename project"
                        className="cursor-pointer rounded p-1 opacity-70 hover:opacity-100"
                      >
                        <Pencil className="size-3" />
                      </button>
                      {projects.length > 1 && (
                        <button
                          onClick={() => setDeletingProject(project)}
                          title="Delete project"
                          className="cursor-pointer rounded p-1 opacity-70 hover:opacity-100"
                        >
                          <X className="size-3" />
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
            {filteredProjects.length === 0 && (
              <p className="px-3 py-6 text-center text-xs text-muted-foreground">
                No projects match &ldquo;{projectSearch}&rdquo;
              </p>
            )}
          </nav>

          {/* Workspace import / export */}
          <div className="flex flex-col gap-2 border-t border-border p-3">
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Workspace
              </span>
              <div className="group relative">
                <Info className="size-3.5 cursor-help text-muted-foreground" />
                <div className="pointer-events-none absolute bottom-full left-0 z-50 mb-2 w-64 rounded-lg border border-border bg-popover p-3 text-xs text-popover-foreground opacity-0 shadow-lg transition-opacity group-hover:pointer-events-auto group-hover:opacity-100">
                  Back up or restore everything: all projects, their users,
                  project paths and settings (environment, service name, iframe
                  pattern), plus the login page choice.
                </div>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={handleWorkspaceExport}
                disabled={projects.length === 0}
              >
                <Download className="size-3.5" />
                Export all
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => workspaceFileInputRef.current?.click()}
              >
                <Upload className="size-3.5" />
                Import all
              </Button>
            </div>
            <input
              ref={workspaceFileInputRef}
              type="file"
              accept=".json"
              className="hidden"
              onChange={handleWorkspaceFileSelected}
            />
          </div>
        </aside>

        {/* Main content */}
        <main className="min-w-0 flex-1 md:overflow-y-auto">
        <div className="mx-auto max-w-6xl px-6 py-8">
          {/* Header */}
          <header className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end">
            <div className="min-w-0 flex-1">
              <p className="text-xs text-muted-foreground">Project</p>
              <div className="flex min-w-0 items-center gap-1">
                <h2
                  className="truncate text-2xl font-bold tracking-tight"
                  title={activeProject}
                >
                  {activeProject}
                </h2>
                {activeProject && (
                  <>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      onClick={() => setTabDialog({ rename: activeProject })}
                      title="Rename project"
                    >
                      <Pencil className="size-3.5" />
                    </Button>
                    {projects.length > 1 && (
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        onClick={() => setDeletingProject(activeProject)}
                        title="Delete project"
                        className="text-destructive hover:text-destructive"
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    )}
                  </>
                )}
              </div>
            </div>
            <div className="shrink-0 sm:ml-auto">
              <Label
                htmlFor="login-path-select"
                className="mb-1 block text-[11px] text-muted-foreground"
              >
                Login page
              </Label>
              <Select
                id="login-path-select"
                className="h-8 w-full sm:w-44"
                value={loginPathKey}
                onValueChange={(value) =>
                  handleLoginPathChange(value as LoginPathKey)
                }
                options={LOGIN_PATH_OPTIONS.map((option) => ({
                  value: option.key,
                  label: `${option.label} (${option.path})`,
                  triggerLabel: option.label,
                }))}
                placeholder="Select login page"
              />
            </div>
          </header>

          {/* Action bar */}
          <div className="mb-8 flex flex-col gap-3">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
              {/* Action buttons */}
              <div className="order-1 ml-auto flex shrink-0 items-center justify-end gap-2 sm:min-w-[296.22px] lg:order-2">
                <Button onClick={() => setEditing("new")}>
                  <Plus className="size-4" />
                  Add User
                </Button>
                <Button
                  variant="outline"
                  onClick={handleExport}
                  disabled={users.length === 0}
                >
                  <Download className="size-4" />
                  Export users
                </Button>
                <Button
                  variant="outline"
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Upload className="size-4" />
                  Import users
                </Button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".json"
                  className="hidden"
                  onChange={handleImport}
                />
              </div>

              {/* Per-tab config */}
              <div className="order-2 flex min-w-0 flex-1 flex-col gap-3 md:flex-row md:items-center lg:order-1">
                <Select
                  id="env-select"
                  className="h-8 w-full md:max-w-48"
                  value={activeTabConfig.environment}
                  onValueChange={(value) =>
                    handleTabConfigChange({
                      environment: value as SehaEnvironment,
                    })
                  }
                  options={SEHA_ENVIRONMENTS.map((env) => ({
                    value: env.key,
                    label: `${env.baseUrl} (${env.label})`,
                    triggerLabel: env.label,
                  }))}
                  placeholder="Select environment"
                />
                <div className="relative w-full md:min-w-0 md:flex-1">
                  <Input
                    id="service-name"
                    placeholder="اسم الخدمة"
                    value={activeTabConfig.serviceName}
                    onChange={(e) =>
                      handleTabConfigChange({ serviceName: e.target.value })
                    }
                    className="h-8 w-full pl-9 text-right"
                    dir="rtl"
                  />
                  <div className="absolute left-2.5 top-1/2 -translate-y-1/2 group">
                    <Info
                      className={`size-4 cursor-help ${
                        (activeTabConfig.serviceName ?? "").trim().length === 0
                          ? "text-destructive"
                          : "text-muted-foreground"
                      }`}
                    />
                    <div className="absolute bottom-full left-0 z-50 mb-2 w-72 rounded-lg border border-border bg-popover p-3 text-xs text-popover-foreground opacity-0 shadow-lg transition-opacity pointer-events-none group-hover:pointer-events-auto group-hover:opacity-100">
                      This sets the service option text clicked by the flow. It
                      is the option that appears after hovering over Services
                      (الخدمات) from the side menu. The flow will not work
                      unless this value is entered.
                    </div>
                  </div>
                </div>
                <div className="relative w-full md:min-w-0 md:flex-1">
                  <Input
                    id="iframe-url-pattern"
                    placeholder="iframe URL pattern"
                    value={activeTabConfig.iframeUrlPattern}
                    onChange={(e) =>
                      handleTabConfigChange({
                        iframeUrlPattern: e.target.value,
                      })
                    }
                    className="h-8 w-full pr-9"
                  />
                  <div className="absolute right-2.5 top-1/2 -translate-y-1/2 group">
                    <Info
                      className={`size-4 cursor-help ${
                        (activeTabConfig.iframeUrlPattern ?? "").trim()
                          .length === 0
                          ? "text-destructive"
                          : "text-muted-foreground"
                      }`}
                    />
                    <div className="absolute right-0 bottom-full z-50 mb-2 w-72 rounded-lg border border-border bg-popover p-3 text-xs text-popover-foreground opacity-0 shadow-lg transition-opacity pointer-events-none group-hover:pointer-events-auto group-hover:opacity-100">
                      This sets the iframe URL pattern used for token extraction
                      from localStorage. It should match part of the embedded
                      iframe src (default: eligibility-engine.devclan.io). The
                      flow will not work unless this value is entered.
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <div className="relative w-full min-w-0 flex-1">
                <Input
                  placeholder="/path/to/your/project (optional)"
                  value={projectPaths[activeProject] ?? ""}
                  onChange={(e) => handlePathChange(e.target.value)}
                  className="w-full font-mono text-sm pr-9"
                />
                <div className="absolute right-2.5 top-1/2 -translate-y-1/2 group">
                  <Info className="size-4 text-muted-foreground cursor-help" />
                  <div className="absolute right-0 bottom-full z-50 mb-2 w-64 rounded-lg border border-border bg-popover p-3 text-xs text-popover-foreground opacity-0 shadow-lg transition-opacity pointer-events-none group-hover:pointer-events-auto group-hover:opacity-100">
                    Optional field: Path to your local project. After fetching a
                    token, it will be saved to{" "}
                    <code className="text-[11px] bg-muted px-1 py-0.5 rounded">
                      environments/.env.development.local
                    </code>{" "}
                    as{" "}
                    <code className="text-[11px] bg-muted px-1 py-0.5 rounded">
                      VITE_DEV_TOKEN
                    </code>
                    .
                  </div>
                </div>
              </div>

              <div className="ml-auto w-full sm:w-auto sm:self-center sm:min-w-[296.22px]">
                <div className="flex h-8 items-center justify-between rounded-lg border border-input bg-background px-3 sm:min-w-[296.22px] dark:bg-input/30">
                  <Label
                    htmlFor="close-window-toggle"
                    className="cursor-pointer text-sm"
                  >
                    Close test window after run
                  </Label>
                  <Switch
                    id="close-window-toggle"
                    checked={activeTabConfig.closeWindowAfterRun}
                    onCheckedChange={(checked) =>
                      handleTabConfigChange({
                        closeWindowAfterRun: checked,
                      })
                    }
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Empty state */}
          {users.length === 0 && (
            <div className="flex flex-col items-center justify-center py-20 text-muted-foreground">
              <p className="text-base">
                No users in {activeTabConfig.environment} yet. Click &quot;Add
                User&quot; to get started.
              </p>
            </div>
          )}

          {/* Grouped cards */}
          {grouped.map(([category, groupUsers]) => (
            <section key={category} className="mb-8">
              {grouped.length > 1 && (
                <h2 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider mb-4 border-b border-border pb-2">
                  {category}
                </h2>
              )}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {groupUsers.map((user) => (
                  <FlowCard
                    key={user.id}
                    user={user}
                    state={states[user.id] ?? { status: "idle" }}
                    hasProjectPath={!!projectPaths[activeProject]?.trim()}
                    onRun={() => handleRun(user)}
                    onCopy={() =>
                      handleCopy(user.id, states[user.id]?.token ?? "")
                    }
                    onResave={() =>
                      handleResave(user.id, states[user.id]?.token ?? "")
                    }
                    onEdit={() => setEditing(user)}
                    onDelete={() => setDeleting(user)}
                  />
                ))}
              </div>
            </section>
          ))}
        </div>
        </main>
      </div>

      {/* User form dialog */}
      <UserFormDialog
        open={editing !== null}
        initial={editing !== null && editing !== "new" ? editing : undefined}
        onSave={handleSave}
        onClose={() => setEditing(null)}
      />

      {/* Delete user dialog */}
      <Dialog
        open={deleting !== null}
        onOpenChange={(o) => !o && setDeleting(null)}
      >
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Delete User</DialogTitle>
            <DialogDescription>
              Are you sure you want to delete{" "}
              <span className="font-medium text-foreground">
                {deleting?.label}
              </span>
              ? This action cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleting(null)}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={confirmDelete}>
              <Trash2 className="size-4" />
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Add project dialog */}
      <ProjectNameDialog
        open={tabDialog === "add"}
        title="New Project"
        description="Create a new project tab to organize your users."
        initialName=""
        submitLabel="Create"
        onSubmit={handleAddProject}
        onClose={() => setTabDialog(null)}
      />

      {/* Rename project dialog */}
      <ProjectNameDialog
        open={
          typeof tabDialog === "object" &&
          tabDialog !== null &&
          "rename" in tabDialog
        }
        title="Rename Project"
        description="Enter a new name for this project."
        initialName={
          typeof tabDialog === "object" &&
          tabDialog !== null &&
          "rename" in tabDialog
            ? tabDialog.rename
            : ""
        }
        submitLabel="Rename"
        onSubmit={(newName) => {
          if (
            typeof tabDialog === "object" &&
            tabDialog !== null &&
            "rename" in tabDialog
          ) {
            handleRenameProject(tabDialog.rename, newName);
          }
        }}
        onClose={() => setTabDialog(null)}
      />

      {/* Delete project dialog */}
      <Dialog
        open={deletingProject !== null}
        onOpenChange={(o) => !o && setDeletingProject(null)}
      >
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Delete Project</DialogTitle>
            <DialogDescription>
              All users in{" "}
              <span className="font-medium text-foreground">
                {deletingProject}
              </span>{" "}
              will be permanently deleted. Consider exporting your data first as
              a backup.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeletingProject(null)}>
              Cancel
            </Button>
            <Button
              variant="outline"
              onClick={() => {
                if (deletingProject) exportProjectUsers(deletingProject);
              }}
              disabled={
                !deletingProject || (userCounts[deletingProject] ?? 0) === 0
              }
            >
              <Download className="size-4" />
              Export First
            </Button>
            <Button
              variant="destructive"
              onClick={() =>
                deletingProject && handleDeleteProject(deletingProject)
              }
            >
              <Trash2 className="size-4" />
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Workspace import preview dialog */}
      <Dialog
        open={workspaceImport !== null}
        onOpenChange={(o) => !o && setWorkspaceImport(null)}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Import Workspace</DialogTitle>
            <DialogDescription>
              <span className="font-medium text-foreground">
                {workspaceImport?.fileName}
              </span>{" "}
              contains {workspaceImport?.file.projects.length ?? 0} project(s)
              and{" "}
              {workspaceImport?.file.projects.reduce(
                (n, p) => n + countUsers(p.usersByEnv),
                0,
              ) ?? 0}{" "}
              user(s)
              {workspaceImport?.file.exportedAt
                ? `, exported ${new Date(
                    workspaceImport.file.exportedAt,
                  ).toLocaleString()}`
                : ""}
              .
            </DialogDescription>
          </DialogHeader>

          <ul className="max-h-60 overflow-y-auto rounded-lg border border-border divide-y divide-border">
            {workspaceImport?.file.projects.map((p) => {
              const exists = projects.includes(p.name);
              const userCount = countUsers(p.usersByEnv);
              return (
                <li
                  key={p.name}
                  className="flex items-center gap-2 px-3 py-2 text-sm"
                >
                  <span className="flex-1 truncate" title={p.name}>
                    {p.name}
                  </span>
                  <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                    {userCount} user{userCount === 1 ? "" : "s"}
                  </span>
                  <Badge
                    variant={exists ? "secondary" : "outline"}
                    className="shrink-0 text-[10px]"
                  >
                    {exists ? "Overwrites existing" : "New"}
                  </Badge>
                </li>
              );
            })}
          </ul>

          <div className="space-y-1.5 text-xs text-muted-foreground">
            <p>
              <span className="font-medium text-foreground">Merge</span> adds
              the imported projects and overwrites projects with the same name.
              Your other projects stay as they are.
            </p>
            <p>
              <span className="font-medium text-foreground">Replace all</span>{" "}
              deletes all {projects.length} current project(s) and loads only
              the ones in the file. Consider exporting first as a backup.
            </p>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setWorkspaceImport(null)}>
              Cancel
            </Button>
            <Button variant="outline" onClick={handleWorkspaceExport}>
              <Download className="size-4" />
              Backup current
            </Button>
            <Button
              variant="destructive"
              onClick={() => confirmWorkspaceImport("replace")}
            >
              Replace all
            </Button>
            <Button onClick={() => confirmWorkspaceImport("merge")}>
              Merge
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Workspace import error dialog */}
      <Dialog
        open={workspaceError !== null}
        onOpenChange={(o) => !o && setWorkspaceError(null)}
      >
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Couldn&apos;t import workspace</DialogTitle>
            <DialogDescription>{workspaceError}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button onClick={() => setWorkspaceError(null)}>OK</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
