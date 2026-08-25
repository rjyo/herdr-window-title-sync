# Herdr Window Title Sync

Sync the outer terminal window/tab title to the focused Herdr workspace, tab, and agent session.

This is useful for terminals and clients that track the terminal title, similar to tmux `set-titles`.

I made this because I wanted Herdr sessions to show useful titles in [Moshi](https://getmoshi.app). Tmux already updates the terminal title, so resumed sessions are easy to recognize. Herdr did not do that in the same way, and `1` was not enough context.

## Install

```sh
herdr plugin install rjyo/herdr-window-title-sync
```

For local development:

```sh
herdr plugin link .
```

## What It Shows

The plugin chooses the first available title:

1. Herdr pane metadata title, when an integration reports one.
2. Herdr display agent and custom status.
3. Latest user prompt from local Codex or Claude Code session files.
4. Herdr's detected agent name.
5. The focused tab as a fallback, numbered by its switch order (prefix + N).

The focused workspace name is appended in parentheses. Examples:

```text
codex: Implement title sync (app-ios)
claude (app-ios)
tab 2 (app-ios)
tab 5 / sim (app-ios)
```

## Configuration

Optional. With no config file the titles are exactly what they were before.

Drop a `config.toml` in the plugin's config dir -- find it with:

```sh
herdr plugin config-dir rjyo.window-title-sync
```

| Key | Default | Meaning |
|-----|---------|---------|
| `prefix` | `""` | Prepended to every title. |
| `suffix` | `""` | Appended, outside the ` (workspace)` part. |
| `include_workspace` | `true` | Append ` (workspace)`. |
| `max_length` | `80` | Cap on the emitted title. |

The common case is a marker that makes Herdr windows identifiable in a window
switcher or session manager:

```toml
prefix = "[herdr] "
```

```text
[herdr] claude: Implement title sync (app-ios)
```

The prefix, suffix and workspace name are reserved before truncation, so a
marker is never the thing that gets cut off.

See [`examples/default-config.toml`](examples/default-config.toml) for the
commented set.

## Manual Refresh

```sh
herdr plugin action invoke rjyo.window-title-sync.refresh
```

## Privacy

The plugin runs locally and does not send data over the network. As a fallback, it reads local Codex and Claude Code session JSONL files to find a useful title when Herdr does not expose one directly. That means prompt text may appear in your terminal window/tab title.

## Development

```sh
herdr plugin link .
bun test.js
```

`test.js` includes a differential suite asserting that the default configuration
emits byte-for-byte what `v0.1.0` emitted.

## Requirements

- Herdr `0.7.0` or newer
- Bun available on `PATH`
- macOS or Linux

## License

MIT
