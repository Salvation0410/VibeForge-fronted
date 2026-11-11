import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  buildGenerationStreamUrl,
  buildStructuredEditMessage,
  buildStructuredSelector,
  isStructuredEditIntent,
  isStructuredSelector,
  type StructuredEditIntent,
} from '../src/utils/structuredEdit.ts'
import { createVisualEditor, isCurrentSelectionMessage } from '../src/utils/visualEditor.ts'

const intent: StructuredEditIntent = {
  version: '1',
  selector: 'body > main:nth-of-type(1) > h1:nth-of-type(2)',
  property: 'color',
  value: '#AABBcc',
}

test('三端共享静态样本的字段和固定中文原文完全一致', () => {
  const cases = JSON.parse(
    readFileSync(new URL('./fixtures/structured-edit-v1.json', import.meta.url), 'utf8'),
  )
  for (const entry of cases.valid) {
    assert.equal(isStructuredEditIntent(entry.intent), true)
    assert.equal(buildStructuredEditMessage(entry.intent), entry.message)
  }
  for (const entry of cases.invalid)
    assert.equal(isStructuredEditIntent(entry.intent), false, entry.name)
})

test('固定原文保留颜色大小写，URL 往返不丢失字段，自由请求不带 editIntent', () => {
  const message = buildStructuredEditMessage(intent)
  assert.equal(
    message,
    '请只修改选中元素的文字颜色为“#AABBcc”。\n元素定位：body > main:nth-of-type(1) > h1:nth-of-type(2)\n保留原有功能、文字、图片和操作方式，其余内容不变。请先确认定位唯一，无法唯一定位时不要修改。',
  )
  const url = new URL(buildGenerationStreamUrl('/api', '123', message, intent), 'https://app.test')
  assert.equal(url.searchParams.get('message'), message)
  assert.deepEqual(JSON.parse(url.searchParams.get('editIntent')!), intent)
  assert.equal(url.pathname, '/api/apps/chat/gen/code')
  assert.equal(
    new URL(
      buildGenerationStreamUrl('/api', '123', '普通需求 & +'),
      'https://app.test',
    ).searchParams.get('editIntent'),
    null,
  )
  assert.throws(() => buildGenerationStreamUrl('/api', '123', `${message}\n再增加菜单`, intent))
})

test('仅接受四种属性的窄值域和四个精确字段', () => {
  for (const [property, value] of [
    ['color', '#123456'],
    ['backgroundColor', '#abcdef'],
    ['fontSize', '1px'],
    ['fontSize', '96px'],
    ['textAlign', 'right'],
  ]) {
    assert.equal(isStructuredEditIntent({ ...intent, property, value }), true)
  }
  for (const [property, value] of [
    ['color', 'red'],
    ['color', '#123'],
    ['color', '#123456\n'],
    ['backgroundColor', 'url(x)'],
    ['fontSize', '0px'],
    ['fontSize', '97px'],
    ['fontSize', '01px'],
    ['fontSize', '12.5px'],
    ['textAlign', 'justify'],
    ['display', 'none'],
  ]) {
    assert.equal(isStructuredEditIntent({ ...intent, property, value }), false)
  }
  assert.equal(isStructuredEditIntent({ ...intent, extra: true }), false)
  assert.equal(isStructuredEditIntent({ ...intent, version: 1 }), false)
})

test('定位拒绝多匹配语法、受保护元素、过深路径和过长内容', () => {
  for (const selector of [
    'body',
    'html',
    'body > script:nth-of-type(1)',
    'body > a:nth-of-type(0)',
    'body > a:nth-of-type(01)',
    'body > a:nth-of-type(10000)',
    'body > h1:nth-of-type(1), body > h2:nth-of-type(1)',
    'body > h1:nth-of-type(1)\n',
    `body${' > div:nth-of-type(1)'.repeat(13)}`,
    `body${` > ${'a'.repeat(31)}:nth-of-type(9999)`.repeat(12)}`,
  ]) {
    assert.equal(isStructuredSelector(selector), false, selector)
  }
  assert.equal(isStructuredSelector(`body${' > div:nth-of-type(1)'.repeat(12)}`), true)
})

/** 最小 DOM 替身提供真实父子关系，测试不依赖浏览器或生成页面。 */
function fixture() {
  const listeners = new Map<string, (event: unknown) => void>()
  const windowListeners = new Map<string, (event: unknown) => void>()
  const doc = {
    body: null,
    documentElement: {},
    head: { appendChild() {} },
    getElementById: () => null,
    createElement: () => ({}),
    addEventListener: (key: string, listener: (event: unknown) => void) =>
      listeners.set(key, listener),
    removeEventListener: (key: string) => listeners.delete(key),
    querySelectorAll: () => [selected],
  } as unknown as Document
  function element(tagName: string, parentElement: Element | null): HTMLElement {
    const el = {
      nodeType: 1,
      tagName,
      ownerDocument: doc,
      parentElement,
      children: [],
      isConnected: true,
      id: 'duplicate',
      className: 'same',
      classList: Object.assign(['same'], { add() {}, remove() {} }),
      textContent: '标题',
      innerText: '标题',
      getAttribute: () => null,
    } as unknown as HTMLElement
    if (parentElement) (parentElement.children as unknown as Element[]).push(el)
    return el
  }
  const body = element('BODY', null)
  Object.defineProperty(doc, 'body', { value: body })
  const main = element('MAIN', body)
  element('H1', main)
  element('P', main)
  const selected = element('H1', main)
  const frameWindow = {
    document: doc,
    location: { href: 'https://app.test/preview/first' },
    addEventListener: (key: string, listener: (event: unknown) => void) =>
      windowListeners.set(key, listener),
    removeEventListener: (key: string) => windowListeners.delete(key),
  } as unknown as Window
  const iframe = { contentWindow: frameWindow } as HTMLIFrameElement
  return { doc, element, selected, iframe, listeners, windowListeners }
}

test('按同标签兄弟计算路径，不依赖重复 ID，拒绝不唯一或已断开元素', () => {
  const f = fixture()
  assert.equal(buildStructuredSelector(f.selected), intent.selector)
  f.doc.querySelectorAll = (() => [
    f.selected,
    f.selected,
  ]) as unknown as Document['querySelectorAll']
  assert.equal(buildStructuredSelector(f.selected), undefined)
  Object.defineProperty(f.selected, 'isConnected', { value: false })
  assert.equal(buildStructuredSelector(f.selected), undefined)
})

test('消息校验要求当前 iframe、同源、启用状态、绑定代次和合法载荷', () => {
  const frameWindow = {} as Window
  const context = { enabled: true, frameWindow, origin: 'https://app.test', bindingId: 3 }
  const event = {
    source: frameWindow,
    origin: context.origin,
    data: {
      source: 'yu_ai_visual_editor',
      type: 'element-selected',
      bindingId: 3,
      payload: { tagName: 'h1', selector: 'h1', text: '标题' },
    },
  }
  assert.equal(isCurrentSelectionMessage(event, context), true)
  assert.equal(isCurrentSelectionMessage({ ...event, source: {} as Window }, context), false)
  assert.equal(isCurrentSelectionMessage({ ...event, origin: 'https://evil.test' }, context), false)
  assert.equal(isCurrentSelectionMessage(event, { ...context, enabled: false }), false)
  assert.equal(isCurrentSelectionMessage(event, { ...context, bindingId: 4 }), false)
  assert.equal(
    isCurrentSelectionMessage({ ...event, data: { ...event.data, payload: { text: 2 } } }, context),
    false,
  )
})

test('选择从当前 DOM 构造，伪造内容不能替换；导航、解绑和退出清除旧选择', () => {
  const parentListeners = new Map<string, (event: unknown) => void>()
  const previous = globalThis.window
  globalThis.window = {
    location: { origin: 'https://app.test' },
    addEventListener: (key: string, listener: (event: unknown) => void) =>
      parentListeners.set(key, listener),
    removeEventListener: (key: string) => parentListeners.delete(key),
  } as unknown as Window & typeof globalThis
  try {
    const f = fixture()
    let selectedText = ''
    let clears = 0
    const editor = createVisualEditor({
      onSelect: (payload) => {
        selectedText = payload.text
      },
      onClear: () => {
        clears += 1
      },
    })
    editor.enable(f.iframe)
    f.listeners.get('click')?.({ target: f.selected, preventDefault() {}, stopPropagation() {} })
    assert.equal(editor.getCurrentSelection()?.structuredSelector, intent.selector)
    parentListeners.get('message')?.({
      source: f.iframe.contentWindow,
      origin: 'https://app.test',
      data: {
        source: 'yu_ai_visual_editor',
        type: 'element-selected',
        bindingId: 1,
        payload: {
          tagName: 'h1',
          selector: 'h1#duplicate',
          structuredSelector: intent.selector,
          text: '伪造需求',
        },
      },
    })
    assert.equal(selectedText, '标题')
    f.windowListeners.get('pagehide')?.({})
    assert.equal(editor.getCurrentSelection(), null)
    assert.ok(clears >= 2)
    editor.enable(f.iframe)
    f.listeners.get('click')?.({ target: f.selected, preventDefault() {}, stopPropagation() {} })
    editor.attachToIframe(null)
    assert.equal(editor.getCurrentSelection(), null)
    editor.disable()
    assert.equal(editor.getCurrentSelection(), null)
    editor.destroy()
    assert.equal(parentListeners.size, 0)
  } finally {
    globalThis.window = previous
  }
})

test('无导航事件的 pushState 即使复用选中节点，也必须清除旧选择', () => {
  const previous = globalThis.window
  globalThis.window = {
    location: { origin: 'https://app.test' },
    addEventListener() {},
    removeEventListener() {},
  } as unknown as Window & typeof globalThis
  try {
    const f = fixture()
    let selected = false
    const editor = createVisualEditor({
      onSelect: () => {
        selected = true
      },
      onClear: () => {
        selected = false
      },
    })
    editor.enable(f.iframe)
    f.listeners.get('click')?.({ target: f.selected, preventDefault() {}, stopPropagation() {} })
    assert.equal(selected, true)
    assert.equal(editor.getCurrentSelection()?.structuredSelector, intent.selector)
    // 模拟 history.pushState 只改变地址，既不移除 DOM，也不触发任何事件。
    f.iframe.contentWindow!.location.href = 'https://app.test/preview/second'
    assert.equal(f.selected.isConnected, true)
    assert.equal(editor.getCurrentSelection(), null)
    assert.equal(selected, false)
    assert.equal(f.listeners.has('click'), true)
    f.listeners.get('click')?.({ target: f.selected, preventDefault() {}, stopPropagation() {} })
    assert.equal(editor.getCurrentSelection()?.structuredSelector, intent.selector)
    // hash/pop 导航同样清除旧选择，但不要求用户手动退出再进入编辑模式。
    for (const navigation of ['hashchange', 'popstate']) {
      f.windowListeners.get(navigation)?.({})
      assert.equal(editor.getCurrentSelection(), null)
      assert.equal(selected, false)
      f.listeners.get('click')?.({ target: f.selected, preventDefault() {}, stopPropagation() {} })
      assert.equal(editor.getCurrentSelection()?.structuredSelector, intent.selector)
    }
    editor.destroy()
  } finally {
    globalThis.window = previous
  }
})
