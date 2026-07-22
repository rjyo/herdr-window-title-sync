#!/usr/bin/env bun

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname as pathDirname, join } from "node:path";

const herdr = process.env.HERDR_BIN_PATH || "herdr";
const stateDir = process.env.HERDR_PLUGIN_STATE_DIR || "/tmp";
const statePath = join(stateDir, "last-title");

function run(args) {
  const result = spawnSync(herdr, args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });

  if (result.status !== 0) {
    throw new Error(`${herdr} ${args.join(" ")} failed: ${result.stderr || result.stdout}`);
  }

  return result.stdout.trim();
}

function json(args) {
  const output = run(args);
  return output ? JSON.parse(output) : null;
}

function cleanPart(value) {
  return String(value ?? "")
    .replace(/[\x00-\x1f\x7f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function compactTitle(value) {
  return cleanPart(value)
    .replace(/^<command-name>.*?<\/command-name>\s*/i, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/^>\s*/, "")
    .replace(/^›\s*/, "")
    .trim();
}

function homePath(...parts) {
  const home = process.env.HOME;
  return home ? join(home, ...parts) : "";
}

function findFirst(args) {
  const result = spawnSync("find", args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  });
  if (result.status !== 0) return "";
  return result.stdout.split("\n").find(Boolean) || "";
}

function tabTitle(tab, order) {
  // `order` is the 1-based switch position within the workspace (prefix + N),
  // not the tab's internal/system number.
  const number = order != null ? String(order) : "";
  const label = cleanPart(tab?.label);

  // Default tab labels mirror the internal number; drop those so we only show
  // the switch order. Keep real, non-numeric labels for context.
  if (!label || /^\d+$/.test(label)) return number || "tab";
  return number ? `${number} / ${label}` : label;
}

function workspaceName(workspace) {
  const number = workspace?.number != null ? String(workspace.number) : "";
  const label = cleanPart(workspace?.label);
  return label && label !== number ? label : "";
}

function fallbackTitle(tab, order) {
  const tabPart = tabTitle(tab, order);
  return tabPart === "tab" ? "tab" : `tab ${tabPart}`;
}

// Append " (workspace)" without letting the suffix get truncated away by the
// title cap: the title body is trimmed to leave room for the suffix.
function withWorkspace(title, name, max = 80) {
  if (!name) return title.slice(0, max);
  const suffix = ` (${name})`;
  const room = max - suffix.length;
  if (room <= 0) return title.slice(0, max);
  return `${title.slice(0, room).trimEnd()}${suffix}`;
}

function agentTitle(pane) {
  return cleanPart(pane?.display_agent || pane?.agent).toLowerCase();
}

function appTitle(pane) {
  const agent = agentTitle(pane);
  const title = cleanPart(pane?.title);
  if (title) return agent ? `${agent}: ${title}` : title;

  const status = cleanPart(pane?.custom_status);
  if (agent && status) return `${agent}: ${status}`;

  const sessionTitle = sessionFileTitle(pane);
  if (agent && sessionTitle) return `${agent}: ${sessionTitle}`;
  if (sessionTitle) return sessionTitle;
  if (agent) return agent;

  return "";
}

function sessionFileTitle(pane) {
  const session = pane?.agent_session;
  const agent = cleanPart(session?.agent || pane?.agent).toLowerCase();
  const id = cleanPart(session?.value);
  if (!agent || !id) return "";

  if (agent === "codex") return codexSessionTitle(id);
  if (agent === "claude") return claudeSessionTitle(id);
  return "";
}

function codexSessionTitle(id) {
  const root = homePath(".codex", "sessions");
  if (!root || !existsSync(root)) return "";

  const path = findFirst([root, "-type", "f", "-name", `*${id}.jsonl`]);
  if (!path) return "";

  let latest = "";
  for (const line of readLines(path)) {
    const entry = parseJson(line);
    if (entry?.type !== "event_msg") continue;
    const payload = entry.payload;
    if (payload?.type !== "user_message") continue;
    const message = compactTitle(payload.message);
    if (usableSessionTitle(message)) latest = message;
  }
  return latest;
}

function claudeSessionTitle(id) {
  const root = homePath(".claude", "projects");
  if (!root || !existsSync(root)) return "";

  const path = findFirst([root, "-type", "f", "-name", `${id}.jsonl`]);
  if (!path) return "";

  let latest = "";
  for (const line of readLines(path)) {
    const entry = parseJson(line);
    if (entry?.type !== "user" || entry.isMeta) continue;
    const message = entry.message?.content;
    const text = Array.isArray(message)
      ? message.map((part) => typeof part === "string" ? part : part?.text).filter(Boolean).join(" ")
      : message;
    const title = compactTitle(text);
    if (usableSessionTitle(title)) latest = title;
  }
  return latest;
}

function readLines(path) {
  try {
    return readFileSync(path, "utf8").split("\n");
  } catch {
    return [];
  }
}

function parseJson(line) {
  try {
    return line.trim() ? JSON.parse(line) : null;
  } catch {
    return null;
  }
}

function usableSessionTitle(title) {
  if (!title || title.length < 2) return false;
  if (title.startsWith("/clear")) return false;
  if (title.startsWith("<local-command")) return false;
  return true;
}

function buildTitle() {
  const pane = json(["pane", "current"])?.result?.pane;
  if (!pane) return "herdr";

  const workspace = pane.workspace_id
    ? json(["workspace", "get", pane.workspace_id])?.result?.workspace
    : null;
  const name = workspaceName(workspace);

  const title = appTitle(pane);
  if (title) return withWorkspace(title, name);

  const tabs = pane.workspace_id
    ? json(["tab", "list", "--workspace", pane.workspace_id])?.result?.tabs ?? []
    : [];
  const index = tabs.findIndex((tab) => tab.tab_id === pane.tab_id);
  const tab = index >= 0 ? tabs[index] : null;
  const order = index >= 0 ? index + 1 : null;

  return withWorkspace(fallbackTitle(tab, order), name);
}

function lastTitle() {
  try {
    return readFileSync(statePath, "utf8").trim();
  } catch {
    return "";
  }
}

function saveTitle(title) {
  mkdirSync(pathDirname(statePath), { recursive: true });
  writeFileSync(statePath, `${title}\n`);
}

/**
 * When we derive a useful task title (not a bare tab fallback), also push it
 * into Herdr pane metadata + pane rename. Official integrations only report
 * lifecycle state today; this closes the loop so the Herdr sidebar and other
 * plugins see the same task identity we put in the outer terminal title.
 *
 * Fail open: never block outer title sync if metadata/rename fails.
 */
function pushPaneTitle(title) {
  try {
    const pane = json(["pane", "current"])?.result?.pane;
    const paneId = pane?.pane_id;
    if (!paneId) return;

    // Skip pure tab fallbacks like "2" / "2 / tab" / "tab 2".
    const core = cleanPart(title).replace(/\s*\([^)]*\)\s*$/, "");
    if (!core || /^(tab\s*)?\d+(\s*\/.*)?$/i.test(core)) return;
    if (/^tab\s+\d+/i.test(core)) return;

    // Prefer a short pane label without the workspace parenthetical.
    const paneLabel = core.slice(0, 60);

    try {
      run(["pane", "rename", paneId, paneLabel]);
    } catch {
      // ignore
    }
    try {
      run([
        "pane",
        "report-metadata",
        paneId,
        "--source",
        "plugin:herdr-window-title-sync",
        "--title",
        paneLabel,
        "--display-agent",
        paneLabel,
        "--token",
        `task=${paneLabel}`,
        "--ttl-ms",
        "86400000",
      ]);
    } catch {
      // ignore
    }
  } catch {
    // ignore
  }
}

try {
  const title = buildTitle();
  if (title !== lastTitle()) {
    run(["terminal", "title", "set", title]);
    saveTitle(title);
    pushPaneTitle(title);
  }
  console.log(title);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
