# Quick Phrases · dsh-quick-phrases

English | [简体中文](./README.md)

Save your most-used replies as phrases and insert or send them in one click; it can also mine candidates from sentences you type over and over.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/images/panel-dark.png">
  <img src="./docs/images/panel-light.png" alt="Quick Phrases panel: search box, my phrases list, instant-send badge, and shortcut hints" width="720">
</picture>

## The problem it solves

"Sure, let me take a look." "Got it, on it." "I'll follow up on this later." These courteous, high-frequency replies have to be retyped every time—slow and easy to make inconsistent.

Quick Phrases turns them into reusable entries: open the panel, search, and press Enter to insert or send, saving the repeated typing.

## Features

- A Quick Phrases button in the toolbar opens the panel, so common replies are always within reach.
- The panel supports search, Up/Down to select, and Enter to insert; Ctrl / ⌘ + Enter sends directly.
- Any single phrase can be marked Instant send, so Enter sends it without an extra confirmation.
- Automatically mines candidates from sentences you type repeatedly, so your everyday lines build up without manual entry.
- The management page lets you add, delete, enable or disable entries, set the default action, and toggle mining.

## Management page

Open the management page to take care of every phrase in one place: set the default action, toggle auto-mining, browse and delete entries, add new phrases, and review mined candidates.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/images/manage-dark.png">
  <img src="./docs/images/manage-light.png" alt="Quick Phrases management page: default action, mining toggle, phrase list with delete, add, and candidates" width="720">
</picture>

## Usage

- Click the Quick Phrases button in the composer toolbar to open the panel.
- Type a keyword to search, use Up/Down to pick, press Enter to insert into the input, or Ctrl / ⌘ + Enter to send directly.
- Mark a common phrase as Instant send so Enter sends it with no extra step.
- On the management page, add or delete phrases, enable or disable entries, adjust the default action, and turn auto-mining on or off.

## Install

This plugin is a DSH profile bundle. Add the package to your profile and restart:

```bash
# local development (replace with your repo path)
dsh plugin --profile web add link:/path/to/dsh-quick-phrases
# after release
dsh plugin --profile web add @gif156359098/dsh-quick-phrases
```

## Compatibility

- DSH 0.2.x (tested on 0.2.3 desktop).

## License

Shipped with the repository; see the repository LICENSE.
