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
      return {
        insert: {
          source: "file",
          ref: candidate.name,
          label: candidate.name,
          clipboardText: `@${candidate.name}`,
        },
      };
    },
    codec: {
      clipboardText: (ref) => `@${ref}`,
      serialize: (ref) => Promise.resolve(ref),
    },
  };
}
