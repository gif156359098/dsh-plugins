# Turn Status Phrases · dsh-turn-status

English | [简体中文](./README.md)

Replaces the serious "working…" status with playful random phrases, so waiting for the AI feels less dull.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/images/status-dark.png">
  <img src="./docs/images/status-light.png" alt="A playful phrase shown above the composer as the running status, followed by the official timer" width="720">
</picture>

## The problem it solves

While the AI works, the status line is always that straight-faced "working…", and you may wait ten seconds or several minutes — dull and endless. This plugin swaps that line for a random playful phrase like "Burning CPU", "Typing furiously", or "Secretly learning from the neighbor model", making the wait a little lighter. The official "1s" timer stays exactly where it was, so nothing is hidden from you.

## Features

- Swap the status phrase at runtime: every working turn shows a playful phrase automatically, rotated so it rarely repeats the previous one.
- Custom phrases: add your own in the settings card, one per line — as many as you like.
- AI generate: click "✨ AI generate" to brainstorm a fresh batch of phrases, preview and confirm before they fill the list.
- Timed refresh: change it every N seconds (0 means only once per turn), so long waits never get stale.
- One-click off: turn it off whenever you want the official text back instantly.
- Keeps the official timer and end-of-turn text; existing DSH behavior is unchanged.

## Playful phrases, refreshed as the turn runs

The moment the AI starts working, the "working" text above the composer turns into a playful phrase, with the official timer right after it. During the wait the phrase rotates at your chosen interval, so a single turn never feels repetitive.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/images/phrase-dark.png">
  <img src="./docs/images/phrase-light.png" alt="Close-up of the running status: a playful phrase with the official timer after it" width="720">
</picture>

## Customize it in settings

Open this plugin's config under Settings → Plugins to make the whole thing your own. The enable switch, multi-line phrase box, AI generate button, timed refresh interval, and save button all sit together in one card; save and it takes effect.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/images/settings-dark.png">
  <img src="./docs/images/settings-light.png" alt="Plugin settings card: enable switch, multi-line custom phrase box, AI generate button, timed refresh interval, and save button" width="720">
</picture>

## Usage

- The plugin is on by default; while the AI works, the status line shows playful phrases automatically.
- To use your own sentences: write one per line in the settings card's multi-line box, then save.
- Don't want to think: click "AI generate" for a batch, confirm, and they fill in.
- Changing too fast or too slow: adjust the "timed refresh interval (seconds)"; 0 means once per turn.
- Back to the official text: turn the enable switch off.

## Install

This plugin is a DSH profile bundle. Add the package to your profile and restart:

```bash
# local development (replace with your repo path)
dsh plugin --profile web add link:/path/to/dsh-turn-status
# after release
dsh plugin --profile web add @gif156359098/dsh-turn-status
```


## Compatibility

- DSH 0.2.x (tested on 0.2.3 desktop).
- No third-party runtime dependencies.

## License

Shipped with the repository; see the repository LICENSE.
