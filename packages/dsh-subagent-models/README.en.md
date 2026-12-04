# Subagent models · dsh-subagent-models

English | [简体中文](./README.md)

Keep the "selectable subagent models" list in existing sessions in sync with the latest model configuration, without resetting session after session.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/images/settings-dark.png">
  <img src="./docs/images/settings-light.png" alt="Plugin settings: global sync mode (additive / full overwrite), two auto switches, and the Save button" width="720">
</picture>

## The problem it solves

When a session is created, DSH freezes its list of selectable subagent models. Models added or removed from the model catalog afterwards never reach existing sessions, so you would have to redo the list in each one by hand.

This plugin aligns that list with the latest model catalog at runtime, so existing sessions pick up new models and drop ones that are gone, while keeping as much of your manual selection as possible.

## Features

- Composer icon: appears at the bottom of the input only when this session's list or the global list differs from the model catalog, so you can see at a glance what still needs syncing.
- /subagent-models command: opens a sync menu with "sync global and this session", "sync the global list only", and "sync this session snapshot only".
- Align the global list to the catalog: updates the global subagent model list to the latest, using the mode you choose.
- Two sync modes: Additive (recommended) keeps your manual exclusions, appends new models, and drops removed ones; Full overwrite makes the list exactly the catalog.
- Optional automation: follow the catalog automatically and align sessions on open, both off by default.
- Leaves the historical session log untouched; only the list that actually takes effect is updated.

## Sync modes

**Additive (recommended)**: keeps the models you excluded by hand, appends newly discovered ones, and drops entries whose provider is gone — best when you want to keep your own shortlist.

**Full overwrite**: the list becomes exactly the catalog, adding back anything you previously excluded — best when you want to follow the latest catalog completely.

Two switches accompany this, both off by default: "Follow the model catalog automatically" updates the global list whenever the catalog changes, using the mode above; "Align sessions on open" refreshes an existing session's list to the latest global one when you open it.

## Usage

- Nothing to do in most cases: when the lists match, no icon appears at the bottom of the input.
- To sync, click the icon at the bottom, or type /subagent-models, pick the sync scope in the menu, and confirm — it takes effect immediately.
- To change the policy, go to Settings → Plugins → Subagent models: choose a sync mode, turn the two auto switches on as needed, then save.

## Install

This plugin is a DSH profile bundle. Add the package to your profile and restart:

```bash
# local development (replace with your package path)
dsh plugin --profile web add link:/path/to/dsh-subagent-models
# after release
dsh plugin --profile web add @gif156359098/dsh-subagent-models
```

The sync mode and the two auto switches are configurable under Settings → Plugins → Subagent models.

## Compatibility

- DSH 0.2.x (tested on 0.2.3 desktop).
- No third-party runtime dependencies.

## License

Shipped with the repository; see the repository LICENSE.
