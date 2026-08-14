import type { InputTriggerCandidate, InputTriggerSource } from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import type { ISessions } from '@deepseek-ai/dsh-client-runtime/client'

export interface FileSourceDeps {
  sessions: ISessions;
  fetchImpl?: typeof fetch;
}

export function createFileSource(deps: FileSourceDeps): InputTriggerSource {
  const fetchImpl = deps.fetchImpl ?? fetch;
  return {
    trigger: "@",
    name: "file",
    order: -1,
    async candidates(session, { query, signal }) {
      const cwd = deps.sessions.list.getSnapshot().byId[session.sessionId]?.cwd;
      if (cwd === undefined) return [];
      try {
        const res = await fetchImpl(`/dsh-at-file/search?cwd=${encodeURIComponent(cwd)}&q=${encodeURIComponent(query)}`, { signal });
        if (!res.ok) return [];
        const body = (await res.json()) as { files?: { rel: string }[] };
        return (body.files ?? []).map((f): InputTriggerCandidate => ({ name: f.rel }));
      } catch {
        return [];
      }
    },
    onPick({ candidate }) {
      const ref = candidate.name;
      // chip 显示文件名（官方单元格宽度有限，长路径会被截断）；完整相对路径
      // 通过 ref 参与发送序列化、clipboardText 进剪贴板、官方 title 悬停可见。
      const label = ref.split("/").pop() ?? ref;
      return {
        insert: {
          source: "file",
          ref,
          label,
          clipboardText: "@" + ref,
        },
      };
    },
    codec: {
      clipboardText: (ref) => `@${ref}`,
      serialize: (ref) => Promise.resolve(ref),
    },
  };
}
