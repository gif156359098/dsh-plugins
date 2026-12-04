# Input history · dsh-input-history

English | [简体中文](./README.md)

Press the up / down arrow keys in the composer to recall and reuse what you sent before, as handy as a terminal history.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/images/recall-dark.png">
  <img src="./docs/images/recall-light.png" alt="An empty composer after pressing Up recalls a previous message, with a History 1/3 badge in the tool row" width="720">
</picture>

## The problem it solves

Reusing a prompt you sent a moment ago usually means scrolling back through the conversation, copying it, and pasting it again — which breaks your flow. The DSH composer has no built-in "go back through history" gesture either.

This plugin makes the composer remember what you sent, terminal-style: press Up to recall earlier inputs one by one, press Down to move back toward the newest, then edit and send.

## Features

- Press Up to recall earlier inputs one at a time; press Down to move toward newer ones.
- Past the newest entry, Down restores the draft you were writing, so nothing is lost.
- While recalling, the tool row shows a "History n/m" badge, so you can see which entry you are on and how many there are.
- Recalled content is fully editable; tweak it and send right away.
- Only triggers on an empty draft, so it never interrupts what you are writing.
- History is kept per session; switching sessions does not mix them up.

## Usage

- With an empty composer, press Up to bring up your most recent input; press it again to keep going back.
- Press Down to move toward newer entries; past the newest one, your original draft is restored.
- Recalled content is plain text — edit it and press send.
- When the draft is not empty, Up and Down keep DSH's normal cursor movement and do not trigger history.

## Install

This plugin is a DSH profile bundle. Add the package to your profile and restart:

```bash
# local development (replace with your repo path)
dsh plugin --profile web add link:/path/to/dsh-plugins/packages/dsh-input-history
# after release
dsh plugin --profile web add @gif156359098/dsh-input-history
```


## Compatibility

- DSH 0.2.x (tested on 0.2.3 desktop).
- No third-party runtime dependencies.

## License

Shipped with the repository; see the repository LICENSE.
