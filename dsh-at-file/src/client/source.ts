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
        const body = (await res.json()) as { items?: { rel: string; kind?: 'file' | 'dir' }[] };
        return (body.items ?? []).map((item): InputTriggerCandidate => {
          const isDir = item.kind === 'dir';
          return {
            name: isDir ? item.rel + '/' : item.rel,
            icon: isDir ? '📁' : undefined,
          };
        });
      } catch {
        return [];
      }
    },
    onPick({ candidate }) {
      const isDir = candidate.name.endsWith('/');
      const ref = candidate.name;
      // 目录：先去尾部斜杠取 basename 再加回（防坑：'src/'.split('/').pop() === ''）。
      const base = isDir
        ? (candidate.name.slice(0, -1).split('/').pop() ?? ref)
        : (ref.split('/').pop() ?? ref);
      const label = isDir ? base + '/' : base;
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
