#!/usr/bin/env bun

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname as pathDirname, join } from "node:path";

const herdr = process.env.HERDR_BIN_PATH || "herdr";
const stateDir = process.env.HERDR_PLUGIN_STATE_DIR || "/tmp";
const statePath = join(stateDir, "last-title");
const metadataStatePath = join(stateDir, "last-metadata");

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
  return cleanPart(pane?.agent).toLowerCase();
}

/**
 * Extract the raw task title from the pane, without rendering the agent prefix.
 * This is the value we'll publish to metadata, keeping it separate from the
 * fully-rendered outer title that includes the agent prefix.
 */
function rawTaskTitle(pane) {
  const title = cleanPart(pane?.title);
  if (title) return title;

  const status = cleanPart(pane?.custom_status);
  if (status) return status;

  const sessionTitle = sessionFileTitle(pane);
  if (sessionTitle) return sessionTitle;

  return "";
}

/**
 * Build the fully-rendered title for the outer terminal title.
 * This includes the agent prefix, but we keep the raw task title separate
 * for metadata publication.
 */
function appTitle(pane) {
  const agent = agentTitle(pane);
  const task = rawTaskTitle(pane);
  
  if (task) return agent ? `${agent}: ${task}` : task;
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

function lastMetadata() {
  try {
    return readFileSync(metadataStatePath, "utf8").trim();
  } catch {
    return "";
  }
}

function saveMetadata(metadata) {
  mkdirSync(pathDirname(metadataStatePath), { recursive: true });
  writeFileSync(metadataStatePath, `${metadata}\n`);
}

/**
 * Publish the raw task title to Herdr pane metadata for display-only purposes.
 * This provides rich task context to the Herdr sidebar and other plugins without
 * overwriting manual pane labels.
 *
 * Key design decisions:
 * 1. Only publishes raw task title to --title, never to --display-agent (avoids feedback loop)
 * 2. Does NOT call pane rename (preserves manual user labels)
 * 3. Tracks metadata state separately from outer title state (enables independent retries)
 * 4. Fails open (never blocks outer title sync if metadata publication fails)
 */
function publishPaneMetadata(paneId, taskTitle) {
  if (!paneId || !taskTitle) return false;

  // Skip pure tab fallbacks like "2" / "2 / tab" / "tab 2".
  const core = cleanPart(taskTitle);
  if (!core || /^(tab\s*)?\d+(\s*\/.*)?$/i.test(core)) return false;
  if (/^tab\s+\d+/i.test(core)) return false;

  // Prefer a short task title for metadata.
  const metadataTitle = core.slice(0, 60);
  const metadataKey = `${paneId}:${metadataTitle}`;

  // Check if we've already published this exact metadata to avoid redundant calls.
  if (metadataKey === lastMetadata()) return true;

  try {
    run([
      "pane",
      "report-metadata",
      paneId,
      "--source",
      "plugin:herdr-window-title-sync",
      "--title",
      metadataTitle,
      "--token",
      `task=${metadataTitle}`,
      "--ttl-ms",
      "86400000",
    ]);
    saveMetadata(metadataKey);
    return true;
  } catch {
    return false;
  }
}

try {
  // Get current pane and extract raw task title for metadata.
  const pane = json(["pane", "current"])?.result?.pane;
  const paneId = pane?.pane_id;
  const taskTitle = pane ? rawTaskTitle(pane) : "";

  // Publish metadata independently of outer title updates.
  // This ensures metadata retries work even when the outer title hasn't changed.
  if (paneId && taskTitle) {
    publishPaneMetadata(paneId, taskTitle);
  }

  // Build and update outer terminal title if changed.
  const title = buildTitle();
  if (title !== lastTitle()) {
    run(["terminal", "title", "set", title]);
    saveTitle(title);
  }
  console.log(title);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
