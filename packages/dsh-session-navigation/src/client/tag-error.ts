import { ApiError } from './store.js'

/** 把 host 的结构化错误码翻成当前语言的提示，旧 host 的 HTTP 404 也归到不可用。 */
export function tagErrorText(error: unknown, t: (key: string) => string): string {
  if (error instanceof ApiError) {
    switch (error.code) {
      case 'tag-limit':
        return t('tag.limit')
      case 'tag-duplicate':
        return t('tag.duplicate')
      case 'tag-unknown':
        return t('tag.unknown')
      case 'tag-builtin':
        return t('tag.builtin')
      case 'tag-invalid':
        return t('tag.invalid')
      case 'offline':
      case 'http-404':
      case 'http-405':
        return t('tag.offline')
      default:
        return t('tag.genericError')
    }
  }
  return t('tag.genericError')
}
