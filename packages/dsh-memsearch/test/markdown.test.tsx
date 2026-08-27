import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { renderMarkdown } from '../src/client/markdown.js'

describe('renderMarkdown', () => {
  it('渲染标题与段落', () => {
    const html = renderToStaticMarkup(<div>{renderMarkdown('# Title\n\nHello world')}</div>)
    expect(html).toContain('<h1>Title</h1>')
    expect(html).toContain('<p>Hello world</p>')
  })

  it('行内代码与粗体', () => {
    const html = renderToStaticMarkup(<div>{renderMarkdown('run `pnpm build` **now**')}</div>)
    expect(html).toContain('<code>pnpm build</code>')
    expect(html).toContain('<strong>now</strong>')
  })

  it('不安全链接协议保持纯文本', () => {
    const html = renderToStaticMarkup(<div>{renderMarkdown('[x](javascript:alert(1))')}</div>)
    expect(html).not.toContain('<a')
    expect(html).toContain('javascript:alert(1)')
  })

  it('文本被 React 转义（无 HTML 注入）', () => {
    const html = renderToStaticMarkup(<div>{renderMarkdown('<script>alert(1)</script>')}</div>)
    expect(html).not.toContain('<script>')
  })

  it('列表与代码块', () => {
    const html = renderToStaticMarkup(
      <div>{renderMarkdown('- a\n- b\n\n```ts\nconst x = 1\n```')}</div>,
    )
    expect(html).toContain('<li>a</li>')
    expect(html).toContain('<code>const x = 1')
  })
})
