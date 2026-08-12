# Test Documentation

## Title Feedback Loop Fix

This document describes the regression tests that verify the fix for the title feedback loop issue reported in PR #4.

## Problem Summary

The original implementation created a feedback loop where:

1. `appTitle()` read `pane.display_agent` and `pane.title`, then rendered `${agent}: ${title}`
2. `pushPaneTitle()` wrote the already-rendered label back into both `--title` and `--display-agent`
3. Each refresh would re-read the rendered title and prefix it again, causing exponential growth

Additionally, the implementation called `pane rename` unconditionally, overwriting manual user labels.

## Solution

The fix implements the following changes:

1. **Separate Raw Task Title from Rendered Title**: Extract raw task title before rendering the agent prefix
2. **Publish Only Title Metadata**: Only set `--title` in metadata, never `--display-agent`
3. **Remove Pane Rename**: Avoid overwriting manual user labels
4. **Independent Metadata Tracking**: Track metadata state separately from title state to enable independent retries
5. **Fail Open**: Never block outer title sync if metadata publication fails

## Test Coverage

### Convergence Tests

**Test: converges after 3+ refreshes without feedback loop**

Verifies that:
- First refresh publishes metadata and sets terminal title
- Second, third, and fourth refreshes do not duplicate or modify the title
- No exponential growth occurs

**Test: does not call pane rename (preserves manual labels)**

Verifies that `pane rename` is never called, preserving manual user labels.

**Test: does not set display-agent in metadata**

Verifies that `--display-agent` is not set in metadata publication.

**Test: publishes raw task title without agent prefix**

Verifies that the raw task title ("Refactor auth") is published to metadata, not the rendered title ("claude: Refactor auth").

**Test: outer title includes agent prefix**

Verifies that the outer terminal title includes the agent prefix for user visibility.

### Retry Tests

**Test: retries metadata publication on failure**

Verifies that:
- First metadata publication fails
- Second refresh retries and succeeds
- Third refresh recognizes convergence and doesn't retry again

**Test: retries metadata independently of title updates**

Verifies that:
- Metadata retries work even when the outer title hasn't changed
- Title updates are gated by title state
- Metadata updates are gated by metadata state

### Edge Cases

**Test: skips metadata for tab fallbacks**

Verifies that metadata is not published for pure tab fallbacks (e.g., "tab 1", "2", etc.).

**Test: handles missing pane gracefully**

Verifies that the script handles missing panes without crashing.

**Test: handles task title updates correctly**

Verifies that when the task title changes, both metadata and terminal title are updated correctly.

## Running Tests

```bash
bun test sync-title.test.js
```

All tests should pass with 10 passes and 0 failures.

## Implementation Details

### Key Functions

**`rawTaskTitle(pane)`**

Extracts the raw task title from the pane without rendering the agent prefix. This value is used for metadata publication.

**`appTitle(pane)`**

Builds the fully-rendered title for the outer terminal title, including the agent prefix.

**`publishPaneMetadata(paneId, taskTitle)`**

Publishes the raw task title to Herdr pane metadata. Only sets `--title` and `--token`, never `--display-agent`. Tracks metadata state separately from title state.

**`lastMetadata()` / `saveMetadata(metadata)`**

Helper functions for tracking metadata state independently of title state.

## Verification

To verify the fix manually:

1. Start a Herdr session with an agent (e.g., Claude)
2. Set a task title (e.g., "Refactor auth")
3. Run the sync-title plugin multiple times
4. Verify that:
   - Terminal title shows "claude: Refactor auth (workspace)"
   - Metadata shows only "Refactor auth" for `--title`
   - No `--display-agent` metadata is set
   - Manual pane labels are not overwritten
   - Multiple refreshes do not change the title
