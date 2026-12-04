# Session Navigation · dsh-session-navigation

English | [简体中文](./README.md)

Add tags and branch markers to your session list, plus a session map and command palette, so you can find the right session among dozens in seconds.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/images/map-dark.png">
  <img src="./docs/images/map-light.png" alt="Session map: worksets and tag filters on the left, branch-family cards with tags and confidence in the middle, session details and tag editing on the right" width="720">
</picture>

## The problem it solves

Once you have many sessions, the sidebar turns into a long list of titles: which ones branched off the same task, which belongs to which topic, all rests on remembering titles. To find a session from last week, you scroll through them one by one.

Session Navigation layers tags and branch color bars on top of the official session list, then adds a session map that groups sessions by branch family and a command palette, turning "find a session" from list-browsing into jumping straight by tag, branch, or keyword.

## Features

- Row markers: a colored branch badge and tag pills sit on the left of each session, so branches of the same family line up as a single color band.
- Automatic tags: sessions are categorized by title and workspace; low-confidence ones are marked "Needs review" so you can confirm them in one click or correct the tag.
- Session map: sessions are grouped into branch-family cards, filterable by tag and workspace, with each session's details and recent activity one glance away.
- Saved views: store the current filter combination as a named view and return to the same angle next time.
- Command palette: one shortcut opens a search to jump to a session by title, tag, and more.

## Telling branches and tags apart in the session list

Each session has a thin color bar on its left that matches its branch, and tags appear right next to the title as the bar and pills, so sessions from the same branch family group together naturally in the list. Hover the bar to see the tag name and confidence, with no need to open anything or memorize titles.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/images/sidebar-dark.png">
  <img src="./docs/images/sidebar-light.png" alt="Session list: colored branch bars and tags on the left of each session" width="720">
</picture>

## The session map

The session map lays sessions out as cards grouped by branch family: each card shows its workspace, recent activity, category tag, and the automatic tag's confidence (say 92% or 24%). The details panel on the right shows the branch path and recent activity, and lets you edit tags directly or click "Confirm tag" to turn a low-confidence automatic tag into a manual one. The left column filters by tag, workspace, Today / Needs review, and more, and you can save a frequent combination with "Save current view".

## Usage

- In the left session list, hover a color bar to see its tag, or right-click a session to "Set tag / Clear tag / View in session map".
- Open "Session map" from the top panel list to browse by branch family, filter, and adjust tags; use "Save current view" to remember a frequent filter.
- Press the command palette shortcut (default Ctrl+Shift+K, ⌘⇧K on macOS), type a keyword, and press Enter to jump to a session.

## Install

This plugin is a DSH profile bundle. Add the package to your profile and restart:

```bash
# local development (replace with your repo path)
dsh plugin --profile web add link:/path/to/dsh-session-navigation
# after release
dsh plugin --profile web add @gif156359098/dsh-session-navigation
```

After installing, open Settings → Plugins to turn automatic tags and other options on or off.

## Compatibility

- DSH 0.2.x (tested on 0.2.3 desktop).
- No third-party runtime dependencies.

## License

Shipped with the repository; see the repository LICENSE.
