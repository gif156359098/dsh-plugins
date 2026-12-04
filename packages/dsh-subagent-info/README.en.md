# Subagent Info · dsh-subagent-info

English | [简体中文](./README.md)

See at a glance which model and reasoning level each subagent is using when a task fans out to many of them.

## Why you need it

When a complex task is split across several subagents running in parallel, it is hard to tell which model each one runs on and how high its reasoning level is. This plugin shows the model and reasoning level right where the subagents appear, so you can see the division of work and their settings at a glance instead of opening each one.

## Features

- Right-side "Environment" panel: lists every subagent of the current session as a tree, each row showing its model and reasoning level.
- Top switcher popover: quickly switch between subagents when there are many.
- Read-only bottom bar: always shows the current subagent's model and reasoning level as you scroll.
- Parent-child tree layout, so you can tell which subagent belongs to which task.
- Display-only and read-only; it never changes how subagents behave or are configured.

## Where to find it

- **Right-side "Environment" panel**: open the session panel on the right and switch to the "Environment" tab to see the subagent list. (It stays empty when the session has no subagents, which is expected.)
- **Top switcher popover**: when several subagents exist, switch the one you inspect from the top.
- **Read-only bottom bar**: inside a subagent session, the bottom bar always shows the current subagent's model and reasoning level.

> A live screenshot requires a session with real subagents; this page describes the three entry points in text.

## Usage

- Just run a task that spawns subagents; the plugin loads with the session by default.
- To compare several subagents, browse them in the right "Environment" panel or the top switcher.
- No configuration needed.

## Installation

This plugin is a DSH profile bundle. Add the package to your profile and restart:

```bash
# Local development (use your own path)
dsh plugin --profile web add link:/path/to/dsh-subagent-info
# After publishing
dsh plugin --profile web add @gif156359098/dsh-subagent-info
```

## Compatibility

- DSH 0.2.x (tested on the 0.2.3 desktop build).
- No third-party runtime dependencies.

## License

Shipped with the repository; see the repository LICENSE.
