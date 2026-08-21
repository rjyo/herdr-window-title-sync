#!/usr/bin/env bun

import { describe, test, expect, beforeEach, afterEach } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync, chmodSync } from "node:fs";
import { join } from "node:path";

const testStateDir = "/tmp/herdr-test-state";
const testStatePath = join(testStateDir, "last-title");
const testMetadataStatePath = join(testStateDir, "last-metadata");
const mockHerdrPath = join(testStateDir, "mock-herdr");
const mockHerdrLogPath = join(testStateDir, "herdr-calls.log");

function setupMockHerdr() {
  mkdirSync(testStateDir, { recursive: true });
  
  const mockHerdrScript = `#!/usr/bin/env bun

const fs = require("fs");
const args = process.argv.slice(2);
const logPath = "${mockHerdrLogPath}";

fs.appendFileSync(logPath, JSON.stringify(args) + "\\n");

const command = args.join(" ");

if (command === "pane current") {
  console.log(JSON.stringify({
    result: {
      pane: {
        pane_id: "test-pane-1",
        agent: "claude",
        title: "Refactor auth",
        workspace_id: "ws-1",
        tab_id: "tab-1",
      }
    }
  }));
} else if (command === "workspace get ws-1") {
  console.log(JSON.stringify({
    result: {
      workspace: {
        number: 1,
        label: "app",
      }
    }
  }));
} else if (command.startsWith("tab list")) {
  console.log(JSON.stringify({
    result: {
      tabs: [
        { tab_id: "tab-1", label: "main" },
      ]
    }
  }));
} else if (command.startsWith("pane report-metadata")) {
  // Success
  process.exit(0);
} else if (command.startsWith("terminal title set")) {
  // Success
  process.exit(0);
}
`;

  writeFileSync(mockHerdrPath, mockHerdrScript);
  chmodSync(mockHerdrPath, 0o755);

  if (existsSync(mockHerdrLogPath)) {
    rmSync(mockHerdrLogPath);
  }
}

function cleanTestState() {
  if (existsSync(testStateDir)) {
    rmSync(testStateDir, { recursive: true, force: true });
  }
}

function runSyncTitle() {
  const result = spawnSync("bun", ["sync-title.js"], {
    cwd: process.cwd(),
    encoding: "utf8",
    env: {
      ...process.env,
      HERDR_BIN_PATH: mockHerdrPath,
      HERDR_PLUGIN_STATE_DIR: testStateDir,
    },
  });

  return {
    stdout: result.stdout,
    stderr: result.stderr,
    status: result.status,
  };
}

function getHerdrCalls() {
  if (!existsSync(mockHerdrLogPath)) return [];
  
  return readFileSync(mockHerdrLogPath, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

describe("Title Sync Convergence Tests", () => {
  beforeEach(() => {
    cleanTestState();
    setupMockHerdr();
  });

  afterEach(() => {
    cleanTestState();
  });

  test("converges after 3+ refreshes without feedback loop", () => {
    // First refresh: initial metadata publication
    const result1 = runSyncTitle();
    expect(result1.status).toBe(0);
    expect(result1.stdout.trim()).toBe("claude: Refactor auth (app)");
    
    let calls = getHerdrCalls();
    const metadataCall1 = calls.find((args) => args[0] === "pane" && args[1] === "report-metadata");
    expect(metadataCall1).toBeDefined();
    expect(metadataCall1).toContain("--title");
    expect(metadataCall1).toContain("Refactor auth");
    expect(metadataCall1).not.toContain("--display-agent");

    const titleCall1 = calls.find((args) => args[0] === "terminal" && args[1] === "title");
    expect(titleCall1).toBeDefined();
    expect(titleCall1[3]).toBe("claude: Refactor auth (app)");

    // Second refresh: should not duplicate metadata or title
    writeFileSync(mockHerdrLogPath, "");
    const result2 = runSyncTitle();
    expect(result2.status).toBe(0);

    calls = getHerdrCalls();
    const metadataCall2 = calls.find((args) => args[0] === "pane" && args[1] === "report-metadata");
    expect(metadataCall2).toBeUndefined(); // No new metadata call

    const titleCall2 = calls.find((args) => args[0] === "terminal" && args[1] === "title");
    expect(titleCall2).toBeUndefined(); // No new title call

    // Third refresh: still converged
    writeFileSync(mockHerdrLogPath, "");
    const result3 = runSyncTitle();
    expect(result3.status).toBe(0);

    calls = getHerdrCalls();
    const metadataCall3 = calls.find((args) => args[0] === "pane" && args[1] === "report-metadata");
    expect(metadataCall3).toBeUndefined();

    const titleCall3 = calls.find((args) => args[0] === "terminal" && args[1] === "title");
    expect(titleCall3).toBeUndefined();

    // Fourth refresh: still converged
    writeFileSync(mockHerdrLogPath, "");
    const result4 = runSyncTitle();
    expect(result4.status).toBe(0);

    calls = getHerdrCalls();
    const metadataCall4 = calls.find((args) => args[0] === "pane" && args[1] === "report-metadata");
    expect(metadataCall4).toBeUndefined();

    const titleCall4 = calls.find((args) => args[0] === "terminal" && args[1] === "title");
    expect(titleCall4).toBeUndefined();
  });

  test("does not call pane rename (preserves manual labels)", () => {
    runSyncTitle();

    const calls = getHerdrCalls();
    const renameCall = calls.find((args) => args[0] === "pane" && args[1] === "rename");
    expect(renameCall).toBeUndefined();
  });

  test("does not set display-agent in metadata", () => {
    runSyncTitle();

    const calls = getHerdrCalls();
    const metadataCall = calls.find((args) => args[0] === "pane" && args[1] === "report-metadata");
    expect(metadataCall).toBeDefined();
    expect(metadataCall).not.toContain("--display-agent");
  });

  test("publishes raw task title without agent prefix", () => {
    runSyncTitle();

    const calls = getHerdrCalls();
    const metadataCall = calls.find((args) => args[0] === "pane" && args[1] === "report-metadata");
    expect(metadataCall).toBeDefined();
    
    const titleIndex = metadataCall.indexOf("--title");
    expect(titleIndex).toBeGreaterThan(-1);
    expect(metadataCall[titleIndex + 1]).toBe("Refactor auth");
    expect(metadataCall[titleIndex + 1]).not.toContain("claude:");
  });

  test("outer title includes agent prefix", () => {
    const result = runSyncTitle();
    expect(result.stdout.trim()).toBe("claude: Refactor auth (app)");

    const calls = getHerdrCalls();
    const titleCall = calls.find((args) => args[0] === "terminal" && args[1] === "title");
    expect(titleCall).toBeDefined();
    expect(titleCall[3]).toBe("claude: Refactor auth (app)");
  });
});

describe("Metadata Retry Tests", () => {
  beforeEach(() => {
    cleanTestState();
  });

  afterEach(() => {
    cleanTestState();
  });

  test("retries metadata publication on failure", () => {
    mkdirSync(testStateDir, { recursive: true });
    
    const mockHerdrScript = `#!/usr/bin/env bun

const fs = require("fs");
const args = process.argv.slice(2);
const logPath = "${mockHerdrLogPath}";
const countPath = "${join(testStateDir, "metadata-call-count")}";

fs.appendFileSync(logPath, JSON.stringify(args) + "\\n");

const command = args.join(" ");

if (command.startsWith("pane report-metadata")) {
  let count = 0;
  if (fs.existsSync(countPath)) {
    count = parseInt(fs.readFileSync(countPath, "utf8"));
  }
  count++;
  fs.writeFileSync(countPath, String(count));
  
  if (count === 1) {
    console.error("Network error");
    process.exit(1);
  }
  process.exit(0);
}

if (command === "pane current") {
  console.log(JSON.stringify({
    result: {
      pane: {
        pane_id: "test-pane-1",
        agent: "claude",
        title: "Refactor auth",
        workspace_id: "ws-1",
        tab_id: "tab-1",
      }
    }
  }));
} else if (command === "workspace get ws-1") {
  console.log(JSON.stringify({
    result: {
      workspace: {
        number: 1,
        label: "app",
      }
    }
  }));
} else if (command.startsWith("tab list")) {
  console.log(JSON.stringify({
    result: {
      tabs: [
        { tab_id: "tab-1", label: "main" },
      ]
    }
  }));
} else if (command.startsWith("terminal title set")) {
  process.exit(0);
}
`;

    writeFileSync(mockHerdrPath, mockHerdrScript);
    chmodSync(mockHerdrPath, 0o755);

    // First refresh: metadata fails
    const result1 = runSyncTitle();
    expect(result1.status).toBe(0); // Script doesn't fail, just metadata call fails

    const count1 = parseInt(readFileSync(join(testStateDir, "metadata-call-count"), "utf8"));
    expect(count1).toBe(1);
    expect(existsSync(testMetadataStatePath)).toBe(false);

    // Second refresh: metadata succeeds (retry)
    writeFileSync(mockHerdrLogPath, "");
    const result2 = runSyncTitle();
    expect(result2.status).toBe(0);

    const count2 = parseInt(readFileSync(join(testStateDir, "metadata-call-count"), "utf8"));
    expect(count2).toBe(2);
    expect(existsSync(testMetadataStatePath)).toBe(true);

    // Third refresh: no new metadata call (converged)
    writeFileSync(mockHerdrLogPath, "");
    const result3 = runSyncTitle();
    expect(result3.status).toBe(0);

    const count3 = parseInt(readFileSync(join(testStateDir, "metadata-call-count"), "utf8"));
    expect(count3).toBe(2); // No new call
  });

  test("retries metadata independently of title updates", () => {
    mkdirSync(testStateDir, { recursive: true });
    
    const mockHerdrScript = `#!/usr/bin/env bun

const fs = require("fs");
const args = process.argv.slice(2);
const logPath = "${mockHerdrLogPath}";
const countPath = "${join(testStateDir, "metadata-call-count")}";

fs.appendFileSync(logPath, JSON.stringify(args) + "\\n");

const command = args.join(" ");

if (command.startsWith("pane report-metadata")) {
  let count = 0;
  if (fs.existsSync(countPath)) {
    count = parseInt(fs.readFileSync(countPath, "utf8"));
  }
  count++;
  fs.writeFileSync(countPath, String(count));
  
  if (count === 1) {
    console.error("Network error");
    process.exit(1);
  }
  process.exit(0);
}

if (command === "pane current") {
  console.log(JSON.stringify({
    result: {
      pane: {
        pane_id: "test-pane-1",
        agent: "claude",
        title: "Refactor auth",
        workspace_id: "ws-1",
        tab_id: "tab-1",
      }
    }
  }));
} else if (command === "workspace get ws-1") {
  console.log(JSON.stringify({
    result: {
      workspace: {
        number: 1,
        label: "app",
      }
    }
  }));
} else if (command.startsWith("tab list")) {
  console.log(JSON.stringify({
    result: {
      tabs: [
        { tab_id: "tab-1", label: "main" },
      ]
    }
  }));
} else if (command.startsWith("terminal title set")) {
  process.exit(0);
}
`;

    writeFileSync(mockHerdrPath, mockHerdrScript);
    chmodSync(mockHerdrPath, 0o755);

    writeFileSync(testStatePath, "claude: Refactor auth (app)\n");

    // First refresh: title unchanged, metadata fails
    const result1 = runSyncTitle();
    expect(result1.status).toBe(0);

    const count1 = parseInt(readFileSync(join(testStateDir, "metadata-call-count"), "utf8"));
    expect(count1).toBe(1);

    let calls = getHerdrCalls();
    const titleCall1 = calls.find((args) => args[0] === "terminal" && args[1] === "title");
    expect(titleCall1).toBeUndefined(); // Title unchanged

    // Second refresh: title still unchanged, metadata retries and succeeds
    writeFileSync(mockHerdrLogPath, "");
    const result2 = runSyncTitle();
    expect(result2.status).toBe(0);

    const count2 = parseInt(readFileSync(join(testStateDir, "metadata-call-count"), "utf8"));
    expect(count2).toBe(2);

    calls = getHerdrCalls();
    const titleCall2 = calls.find((args) => args[0] === "terminal" && args[1] === "title");
    expect(titleCall2).toBeUndefined(); // Title still unchanged

    expect(existsSync(testMetadataStatePath)).toBe(true);
  });
});

describe("Edge Cases", () => {
  beforeEach(() => {
    cleanTestState();
  });

  afterEach(() => {
    cleanTestState();
  });

  test("skips metadata for tab fallbacks", () => {
    mkdirSync(testStateDir, { recursive: true });
    
    const mockHerdrScript = `#!/usr/bin/env bun

const fs = require("fs");
const args = process.argv.slice(2);
const logPath = "${mockHerdrLogPath}";

fs.appendFileSync(logPath, JSON.stringify(args) + "\\n");

const command = args.join(" ");

if (command === "pane current") {
  console.log(JSON.stringify({
    result: {
      pane: {
        pane_id: "test-pane-1",
        workspace_id: "ws-1",
        tab_id: "tab-1",
      }
    }
  }));
} else if (command === "workspace get ws-1") {
  console.log(JSON.stringify({
    result: {
      workspace: {
        number: 1,
        label: "app",
      }
    }
  }));
} else if (command.startsWith("tab list")) {
  console.log(JSON.stringify({
    result: {
      tabs: [
        { tab_id: "tab-1", label: "main" },
      ]
    }
  }));
} else if (command.startsWith("terminal title set")) {
  process.exit(0);
}
`;

    writeFileSync(mockHerdrPath, mockHerdrScript);
    chmodSync(mockHerdrPath, 0o755);

    runSyncTitle();

    const calls = getHerdrCalls();
    const metadataCall = calls.find((args) => args[0] === "pane" && args[1] === "report-metadata");
    expect(metadataCall).toBeUndefined();
  });

  test("handles missing pane gracefully", () => {
    mkdirSync(testStateDir, { recursive: true });
    
    const mockHerdrScript = `#!/usr/bin/env bun

const fs = require("fs");
const args = process.argv.slice(2);
const logPath = "${mockHerdrLogPath}";

fs.appendFileSync(logPath, JSON.stringify(args) + "\\n");

const command = args.join(" ");

if (command === "pane current") {
  console.log(JSON.stringify({ result: {} }));
}
`;

    writeFileSync(mockHerdrPath, mockHerdrScript);
    chmodSync(mockHerdrPath, 0o755);

    const result = runSyncTitle();
    expect(result.status).toBe(0);

    const calls = getHerdrCalls();
    const metadataCall = calls.find((args) => args[0] === "pane" && args[1] === "report-metadata");
    expect(metadataCall).toBeUndefined();
  });

  test("handles task title updates correctly", () => {
    setupMockHerdr();

    // First refresh with initial title
    const result1 = runSyncTitle();
    expect(result1.status).toBe(0);

    let calls = getHerdrCalls();
    const metadataCall1 = calls.find((args) => args[0] === "pane" && args[1] === "report-metadata");
    expect(metadataCall1).toBeDefined();
    
    const titleIndex1 = metadataCall1.indexOf("--title");
    expect(metadataCall1[titleIndex1 + 1]).toBe("Refactor auth");

    // Update pane title in mock
    const mockHerdrScript = `#!/usr/bin/env bun

const fs = require("fs");
const args = process.argv.slice(2);
const logPath = "${mockHerdrLogPath}";

fs.appendFileSync(logPath, JSON.stringify(args) + "\\n");

const command = args.join(" ");

if (command === "pane current") {
  console.log(JSON.stringify({
    result: {
      pane: {
        pane_id: "test-pane-1",
        agent: "claude",
        title: "Fix bug #123",
        workspace_id: "ws-1",
        tab_id: "tab-1",
      }
    }
  }));
} else if (command === "workspace get ws-1") {
  console.log(JSON.stringify({
    result: {
      workspace: {
        number: 1,
        label: "app",
      }
    }
  }));
} else if (command.startsWith("tab list")) {
  console.log(JSON.stringify({
    result: {
      tabs: [
        { tab_id: "tab-1", label: "main" },
      ]
    }
  }));
} else if (command.startsWith("pane report-metadata")) {
  process.exit(0);
} else if (command.startsWith("terminal title set")) {
  process.exit(0);
}
`;

    writeFileSync(mockHerdrPath, mockHerdrScript);
    chmodSync(mockHerdrPath, 0o755);

    // Second refresh with new title
    writeFileSync(mockHerdrLogPath, "");
    const result2 = runSyncTitle();
    expect(result2.status).toBe(0);

    calls = getHerdrCalls();
    const metadataCall2 = calls.find((args) => args[0] === "pane" && args[1] === "report-metadata");
    expect(metadataCall2).toBeDefined();
    
    const titleIndex2 = metadataCall2.indexOf("--title");
    expect(metadataCall2[titleIndex2 + 1]).toBe("Fix bug #123");

    const titleCall2 = calls.find((args) => args[0] === "terminal" && args[1] === "title");
    expect(titleCall2).toBeDefined();
    expect(titleCall2[3]).toBe("claude: Fix bug #123 (app)");
  });
});
