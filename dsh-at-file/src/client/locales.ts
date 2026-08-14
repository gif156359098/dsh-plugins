export const NS = "dsh-at-file";

export const zh = {
  "card.title": "@ 文件引用",
  "card.enabled": "启用 @ 文件快捷引用",
  "card.exclude": "排除规则（每行一个，支持 * 和 ?）",
  "card.save": "保存",
  "card.reset": "恢复默认",
  "card.saved": "已保存",
  "card.saving": "保存中…",
  "card.error": "保存失败",
};

export const en = {
  "card.title": "@ file reference",
  "card.enabled": "Enable @ file references",
  "card.exclude": "Exclude patterns (one per line, * and ? supported)",
  "card.save": "Save",
  "card.reset": "Reset to defaults",
  "card.saved": "Saved",
  "card.saving": "Saving…",
  "card.error": "Save failed",
};

/** Dictionary key union of the `dsh-at-file` namespace (kept in sync with zh). */
export type AtFileLocaleKey = keyof typeof zh;

/**
 * Contract adaptation (task 5): `ctx.locale.register(NS, { zh, en })`,
 * `ctx.locale.bind(NS)`, and the slot registration option `locale: NS` are all
 * typed against `LocaleNamespaceMap` — the locale package merges its own
 * namespaces exactly this way (dsh-client-locale client index.d.ts), and a
 * namespace outside the table cannot use the typed register form. Register the
 * namespace here so the typed overloads apply.
 */
declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** dsh-at-file card copy. */
    'dsh-at-file': AtFileLocaleKey;
  }
}
