# Model toolbar · dsh-model-seat

English | [简体中文](./README.md)

Keeps model, reasoning effort, and team mode inline in the composer tool row.
The model menu expands provider first, then models, with pinned frequent models, recent models, and global search. Control order is customizable.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/images/controls-dark.png">
  <img alt="Three controls in the composer tool row: model, reasoning effort, team mode" src="./docs/images/controls-light.png" width="640">
</picture>

## The problem it solves

DSH tucks model, reasoning effort, and team mode behind stacked menus: switching a model means opening a menu, picking a provider, then a model; effort lives somewhere else again. Frequent switching breaks your flow.

This plugin lays the three controls flat on the composer tool row: see the current model at a glance, drag a slider to set reasoning effort, and toggle team mode with one switch, without diving in and out of menus.

## Features

- Model menu: providers at the first level, a model flyout on hover, and a top search row (press / to open) that matches across providers. Pinned frequent and recent models sit on top, so the models you switch between most are one click away.
- Reasoning effort slider: drag it, or nudge with the arrow keys. A popover shows the current level name; a failed commit rolls back to the previous value.
- Team mode switch: turn agent teamwork on or off. If a model was already chosen in this session, disabling asks for confirmation first.
- Responsive layout: on narrow windows it falls back to narrow / compact tiers (the slider becomes an icon, only the switch remains) so it never crowds the composer.
- Customizable order: arrange the model, effort, and team controls in any order from settings.
- Reuses the official model directory and session state; existing DSH behavior is unchanged.

## Model menu

One click covers three common moves: two-level picking, frequent and recent, and global search.

**1) Provider to model, two levels**: providers on the first level; hover one to expand its models, click a model to switch.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/images/model-menu-dark.png">
  <img alt="Model menu: providers at the first level, models in a flyout on hover" src="./docs/images/model-menu-light.png" width="620">
</picture>

**2) Frequent and recent pinned on top**: models you switch to often appear under Frequent (pin icon), the rest follow by recency (clock icon), so everyday models are one click away.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/images/menu-shortlist-dark.png">
  <img alt="Frequent and recent shortlist at the top of the menu" src="./docs/images/menu-shortlist-light.png" width="420">
</picture>

**3) Global search**: press / or click the top search row to search across every provider by name or id; each hit shows its provider on the right.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/images/menu-search-dark.png">
  <img alt="Global search: cross-provider results with provider labels" src="./docs/images/menu-search-light.png" width="460">
</picture>

## Usage

- Click the model name to open the menu; hover a provider to expand its models, click one to switch.
- Keyboard: Up / Down to move, Right to expand a provider, Left to collapse, Home / End to jump, Enter to select, Esc to step back.
- Press / (while focus is not in the input) to open the menu straight into search.
- Drag the effort slider, or focus it and use the arrow keys; click the switch on the right to toggle team mode.

## Install

This plugin is a DSH profile bundle. Add the package to your profile and restart:

```bash
# local development (replace with your repo path)
dsh plugin --profile web add link:/path/to/dsh-plugins/packages/dsh-model-seat
# after release
dsh plugin --profile web add @gif156359098/dsh-model-seat
```

Control order is configurable under Settings → Plugins.

## Compatibility

- DSH 0.2.x (tested on 0.2.3 desktop).
- No third-party runtime dependencies.

## License

Shipped with the repository; see the repository LICENSE.
