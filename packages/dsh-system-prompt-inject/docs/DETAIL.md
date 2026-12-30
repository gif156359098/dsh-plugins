## Features

Registers an independent text section through the official system prompt extension point, injecting custom system prompt text into Agent presets without modifying official prompts, built-in presets, or project `AGENTS.md`.

## Scope

- Choose Agent presets: all presets, only selected presets, or exclude selected presets. The settings page lists whether each preset currently takes effect.
- Presets that use a single fixed system prompt (such as the built-in Chat and Minimal modes) do not receive the injected text; they are marked as inactive with an explanation.
- Optionally restrict by model prefix (`model` or `provider/model`); leave empty to apply to all models.
- Sub-agents without a preset record: active under all presets / excluded presets, inactive under only-selected presets.

## Position

- Append (default): placed after the official system prompt to preserve prefix caching.
- Prepend: placed before the official system prompt.

## Configuration

Open "Plugins → System Prompt Inject" in the sidebar to toggle the plugin, edit the injected text, choose position and scope, and set model filters. Changes take effect on subsequent turns after saving. Text is treated as plain text; `{{...}}` is not interpolated.
