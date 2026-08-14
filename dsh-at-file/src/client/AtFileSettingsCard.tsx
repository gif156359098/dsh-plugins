import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { CSSProperties } from 'react'
import type { SettingsScope } from '@deepseek-ai/dsh-client-runtime/client'

export interface AtFileSettingsCardProps {
  /** 由注册处 inject 闭包提供：settingsScope.bind({ namespace: "at-file" }) */
  scope: SettingsScope<unknown>;
  /** 由注册处 inject 闭包提供：ctx.locale.bind(NS) */
  t: (key: string) => string;
}

const row: CSSProperties = { display: "flex", flexDirection: "column", gap: 8, padding: "16px 0", borderBottom: "1px solid var(--dsw-alias-border-l2)" };
const label: CSSProperties = { color: "var(--dsw-alias-label-primary)", fontSize: 14, lineHeight: 22 };
const textarea: CSSProperties = { minHeight: 120, fontFamily: "monospace", fontSize: 13, color: "var(--dsw-alias-label-primary)", background: "var(--dsw-alias-bg-module-platform)", border: "1px solid var(--dsw-alias-border-l2)", borderRadius: 6, padding: 8, resize: "vertical" };
const button: CSSProperties = { background: "var(--dsw-alias-bg-module-platform)", height: 36, font: "inherit", color: "var(--dsw-alias-label-primary)", cursor: "pointer", border: "none", borderRadius: 18, padding: "0 14px", fontSize: 14, lineHeight: 22 };

export function AtFileSettingsCard({ scope, t }: AtFileSettingsCardProps) {
  // subscribe to the settings snapshot: the namespace may still be 'loading'
  // when the card mounts, and a one-shot read would render null forever.
  const snapshot = useSyncExternalStore(scope.subscribe, scope.getSnapshot);
  const ready = snapshot.status === "ready";
  const value = (snapshot.value ?? {}) as { enabled?: boolean; exclude?: string[] };
  const [enabled, setEnabled] = useState<boolean>(value.enabled ?? true);
  const [excludeText, setExcludeText] = useState<string>((value.exclude ?? []).join("\n"));
  const [status, setStatus] = useState<string>("");

  // Re-seed staged state once on the loading -> ready transition: the useState
  // initializers ran against the first render's snapshot, which may have been
  // empty while 'loading' — without this the card would show (and later save)
  // defaults instead of the stored values.
  const seeded = useRef(false);
  useEffect(() => {
    if (ready && !seeded.current) {
      seeded.current = true;
      setEnabled(value.enabled ?? true);
      setExcludeText((value.exclude ?? []).join("\n"));
    }
  }, [ready, value]);

  const save = async () => {
    setStatus(t("card.saving"));
    try {
      await scope.set("enabled", enabled);
      await scope.set("exclude", excludeText.split("\n").map((s) => s.trim()).filter((s) => s !== ""));
      setStatus(t("card.saved"));
    } catch {
      setStatus(t("card.error"));
    }
  };

  if (!ready) return null; // 命名空间未就绪（host 未加载/未启用）时静默

  return (
    <div style={row}>
      <div style={label}>{t("card.title")}</div>
      <label style={{ ...label, display: "flex", alignItems: "center", gap: 8 }}>
        <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
        {t("card.enabled")}
      </label>
      <div style={label}>{t("card.exclude")}</div>
      <textarea style={textarea} value={excludeText} onChange={(e) => setExcludeText(e.target.value)} />
      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <button style={button} onClick={save}>{t("card.save")}</button>
        <button style={button} onClick={() => { setEnabled(true); setExcludeText(""); }}>{t("card.reset")}</button>
        {status !== "" && <span style={{ color: "var(--dsw-alias-label-secondary)", fontSize: 12 }}>{status}</span>}
      </div>
    </div>
  );
}
