#!/usr/bin/env bun
//
// bun test.js
//
// The important one is the differential suite: with no config.toml present the
// output must be exactly what v0.1.0 produced. `oracle()` below is the previous
// withWorkspace() copied verbatim from commit b07f114.

import { decorate, DEFAULTS } from "./sync-title.js";

let failures = 0;

function check(name, actual, expected) {
  if (actual === expected) return;
  failures += 1;
  console.error(`FAIL ${name}\n  expected: ${JSON.stringify(expected)}\n  actual:   ${JSON.stringify(actual)}`);
}

const cfg = (over = {}) => ({ ...DEFAULTS, ...over });

// --- v0.1.0 behaviour, verbatim -------------------------------------------

function oracle(title, name, max = 80) {
  if (!name) return title.slice(0, max);
  const suffix = ` (${name})`;
  const room = max - suffix.length;
  if (room <= 0) return title.slice(0, max);
  return `${title.slice(0, room).trimEnd()}${suffix}`;
}

// --- differential: defaults must not change anyone's titles ---------------

const titles = [
  "claude: fix the parser",
  "codex: implement title sync",
  "tab 2",
  "tab 5 / sim",
  "claude",
  "",
  "claude: " + "x".repeat(200),
  "claude: " + "word ".repeat(40),
  "a".repeat(79),
  "a".repeat(80),
  "a".repeat(81),
  "trailing space at cut " + " ".repeat(10) + "z".repeat(100),
];

const names = ["", "Personal", "app-ios", "w".repeat(60), "w".repeat(78), "w".repeat(120)];

let cases = 0;
for (const title of titles) {
  for (const name of names) {
    check(
      `default == v0.1.0 [title=${title.length}ch ws=${name.length}ch]`,
      decorate(cfg(), title, name),
      oracle(title, name),
    );
    cases += 1;
  }
}

// --- prefix / suffix ------------------------------------------------------

const t = "claude: fix the parser";

check("prefix", decorate(cfg({ prefix: "[herdr] " }), t, "Personal"), "[herdr] claude: fix the parser (Personal)");
check("suffix", decorate(cfg({ suffix: " [dev]" }), t, "Personal"), "claude: fix the parser (Personal) [dev]");
check("both", decorate(cfg({ prefix: ">> ", suffix: " <<" }), t, "Personal"), ">> claude: fix the parser (Personal) <<");
check("emoji prefix", decorate(cfg({ prefix: "\u{1F411} " }), t, "Personal"), "\u{1F411} claude: fix the parser (Personal)");
check("no workspace", decorate(cfg({ include_workspace: false }), t, "Personal"), "claude: fix the parser");
check("prefix, no workspace", decorate(cfg({ prefix: "[h] ", include_workspace: false }), t, "Personal"), "[h] claude: fix the parser");
check("workspace absent anyway", decorate(cfg({ prefix: "[h] " }), t, ""), "[h] claude: fix the parser");

// --- truncation must protect the fixed parts -----------------------------

const long = "claude: " + "x".repeat(300);

const cut = decorate(cfg({ prefix: "PFX ", suffix: " SFX" }), long, "Personal");
check("truncated to cap", String(cut.length), "80");
check("truncated keeps prefix", cut.slice(0, 4), "PFX ");
check("truncated keeps suffix", cut.slice(-4), " SFX");
check("truncated keeps workspace", String(cut.includes("(Personal)")), "true");

check("absurd prefix still capped", String(decorate(cfg({ prefix: "P".repeat(200) }), long, "Personal").length), "80");
check("max_length respected", String(decorate(cfg({ max_length: 30 }), long, "Personal").length <= 30), "true");
check("max_length raised", String(decorate(cfg({ max_length: 120 }), long, "Personal").length), "120");

// --- report ---------------------------------------------------------------

if (failures) {
  console.error(`\n${failures} failing check(s)`);
  process.exit(1);
}
console.log(`all checks passed (${cases} differential cases + feature checks)`);
