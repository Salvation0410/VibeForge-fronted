import { createApp, nextTick, h } from 'vue'
import { createPinia } from 'pinia'
import { createRouter, createMemoryHistory, RouterView } from 'vue-router'
import Antd from 'ant-design-vue'
import 'ant-design-vue/dist/reset.css'
import AppChatView from '../../src/pages/AppChatView.vue'
import { useLoginUserStore } from '../../src/stores/loginUser'

// 保留关闭前已排队回调的最坏情形，故意允许 close 后发事件。
class ControlledEventSource extends EventTarget {
  static instances: ControlledEventSource[] = []
  onmessage: ((event: MessageEvent) => void) | null = null
  onerror: ((event: Event) => void) | null = null
  closed = false
  constructor(public url: string) {
    super()
    ControlledEventSource.instances.push(this)
  }
  close() { this.closed = true }
  emit(type: string, data = {}) {
    const event = new MessageEvent(type, { data: JSON.stringify(data) })
    if (type === 'message') this.onmessage?.(event)
    else if (type === 'error') this.onerror?.(event)
    else this.dispatchEvent(event)
  }
}
Object.defineProperty(window, 'EventSource', { value: ControlledEventSource })

let previewRequests = 0
let lastPreviewUrl = ''
const originalFetch = window.fetch.bind(window)
window.fetch = (...args) => {
  if (String(args[0]).includes('/api/static/')) {
    previewRequests++
    lastPreviewUrl = String(args[0])
  }
  return originalFetch(...args)
}

// Chrome 虚拟时钟会在响应门闩挂起时暂停；用隔离服务器的真实时钟推进观测。
const pause = (ms = 30) => originalFetch(`/__fixture/tick?ms=${ms}`)
const flushBrowserTimers = (ms = 150) => new Promise(resolve => setTimeout(resolve, ms))
async function until(check: () => unknown, description: string) {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (check()) return
    await pause()
  }
  throw new Error(`等待超时：${description}`)
}
function check(condition: unknown, description: string): asserts condition {
  if (!condition) throw new Error(description)
}
const button = (label: string) => [...document.querySelectorAll('button')]
  .find(item => item.textContent?.replace(/\s/g, '') === label)
const frame = () => document.querySelector<HTMLIFrameElement>('.preview-frame')
const assistantText = () => [...document.querySelectorAll('.is-assistant .message-content')]
  .map(item => item.textContent).join('\n')

async function send() {
  const count = ControlledEventSource.instances.length
  const input = document.querySelector('textarea')!
  input.value = '修改标题颜色，保留当前内容'
  input.dispatchEvent(new Event('input', { bubbles: true }))
  await nextTick()
  button('发送消息')!.click()
  await until(() => ControlledEventSource.instances.length > count, '发送建立事件流')
  return ControlledEventSource.instances.at(-1)!
}

async function main() {
  const router = createRouter({ history: createMemoryHistory(), routes: [
    { path: '/apps/:id/chat', component: AppChatView },
  ] })
  const pinia = createPinia()
  useLoginUserStore(pinia).setLoginUser({ id: '7', account: 'fixture', userRole: 'user' })
  const app = createApp({ render: () => h(RouterView) }).use(pinia).use(router).use(Antd)
  await router.push('/apps/100/chat')
  await router.isReady()
  app.mount('#app')
  const results: { type: string; scenario: string; passed: boolean; error?: string }[] = []
  const failures = [
    ['QUALITY_REVIEW_INVALID_OUTPUT', '质量检查未返回有效结果'],
    ['QUALITY_REVIEW_INCOMPLETE', '质量检查未完成'],
    ['REPAIR_NO_PROGRESS', '修复结果与之前相同'],
  ]
  let appId = 101
  for (const type of ['html', 'multi_file', 'vue_project']) {
    for (const scenario of [...failures.map(([code]) => code!), 'IDLE', 'STOPPING', 'COMMITTING']) {
      try {
        await originalFetch('/__fixture/control', { method: 'POST', body: JSON.stringify({ type, scenario }) })
        await router.push(`/apps/${appId++}/chat`)
        await until(() => frame()?.contentDocument?.querySelector('#count') && !document.querySelector('.preview-overlay'), '基线预览')
        check(lastPreviewUrl.includes(`/api/static/${type}_${appId - 1}/`), '加载本场景的生成类型和应用预览')
        if (type === 'vue_project') check(lastPreviewUrl.includes('/dist/index.html'), 'Vue 使用构建产物预览')
        const beforeFrame = frame()!
        const beforeDocument = beforeFrame.contentDocument!
        beforeDocument.querySelector<HTMLButtonElement>('#counter')!.click()
        check(beforeDocument.querySelector('#count')?.textContent === '1', '基线计数可点击')
        const beforeRequests = previewRequests
        const stream = await send()
        stream.emit('message', { d: '正在处理的草稿' })
        if (scenario.startsWith('QUALITY_') || scenario === 'REPAIR_NO_PROGRESS') {
          stream.emit('business-error', { errorCode: scenario, message: 'internal diagnostic', requestId: 'fixture-request' })
          await nextTick()
          check(assistantText().includes(failures.find(([code]) => code === scenario)![1]!), '显示对应中文失败原因')
          check(assistantText().includes('fixture-request'), '保留请求 ID')
        } else {
          button('停止生成')!.click()
          await nextTick()
          stream.emit('done')
        }
        await until(() => button('发送消息') && !document.querySelector('.preview-overlay'), '终态允许再次发送')
        stream.emit('done')
        stream.emit('message', { d: '迟到草稿不得出现' })
        stream.emit('error')
        await pause(150)
        check(stream.closed, '终态关闭事件流')
        check(previewRequests === beforeRequests, `失败或停止不得请求预览：${beforeRequests} → ${previewRequests}`)
        check(frame() === beforeFrame && frame()?.contentDocument === beforeDocument, '保留原 iframe 与 document')
        check(beforeDocument.querySelector('#count')?.textContent === '1', '保留预览内点击状态')
        check(!assistantText().includes('迟到草稿'), '迟到消息不得污染对话')
        // 同一页面重试成功，验证故障后仍能刷新一次而非被永久锁住。
        const retry = await send()
        retry.emit('done')
        retry.emit('done')
        await until(() => previewRequests === beforeRequests + 1 && frame()?.contentDocument !== beforeDocument
          && frame()?.contentDocument?.querySelector('#count'), '成功后刷新一次')
        await pause(100)
        check(previewRequests === beforeRequests + 1, '重复 done 不重复刷新')
        results.push({ type, scenario, passed: true })
      } catch (error) {
        results.push({ type, scenario, passed: false, error: String(error) })
      }
    }
  }
  const gate = (path: string) => originalFetch(`/__fixture/${path}`)
  async function pending() {
    for (let i = 0; i < 100; i++) {
      if (await (await gate('pending')).json()) return
      await pause()
    }
    throw new Error('响应门闩未捕获请求')
  }
  for (const type of ['html', 'multi_file', 'vue_project']) {
    for (const scenario of ['cancel-fails-done', 'cancel-fails-error', 'cancel-fails-transport', 'cancel-fails-live',
      'cancel-navigate', 'poll-navigate', 'detail-navigate', 'detail-navigate-error',
      'history-navigate', 'history-next-run', 'preview-navigate', 'preview-next-run']) {
      try {
        await originalFetch('/__fixture/control', { method: 'POST', body: JSON.stringify({ type, scenario: 'STOPPING' }) })
        const originId = appId++
        await router.push(`/apps/${originId}/chat`)
        await until(() => lastPreviewUrl.includes(`_${originId}/`) && frame()?.contentDocument?.querySelector('#count')
          && !document.querySelector('.preview-overlay'), '竞态基线')
        const beforeDocument = frame()!.contentDocument
        const beforeRequests = previewRequests
        const stream = await send()
        if (scenario.startsWith('cancel-fails')) {
          await gate('hold?kind=cancel')
          button('停止生成')!.click()
          await pending()
          if (scenario === 'cancel-fails-done') stream.emit('done')
          if (scenario === 'cancel-fails-error') stream.emit('business-error', {
            errorCode: 'REPAIR_NO_PROGRESS', requestId: 'pending-error', message: 'fixture',
          })
          if (scenario === 'cancel-fails-transport') stream.emit('error')
          await gate('release?fail=true')
          await flushBrowserTimers()
          if (scenario === 'cancel-fails-live') {
            check(button('停止生成') && !button('停止生成')!.disabled, '停止失败后仍可继续原流或再次停止')
            stream.emit('done')
            await flushBrowserTimers()
          }
          check(button('发送消息'), '停止失败时已收到终态，不得卡在 running')
          if (scenario === 'cancel-fails-error') check(assistantText().includes('pending-error'), '保留停止等待期间的失败原因')
          if (scenario === 'cancel-fails-transport') check(assistantText().includes('生成过程被中断'), '保留停止等待期间的连接中断')
          check(previewRequests === beforeRequests && frame()?.contentDocument === beforeDocument, '停止请求失败也不自动刷新预览')
        } else if (scenario.endsWith('next-run')) {
          const previewPending = scenario === 'preview-next-run'
          await gate(`hold?kind=${previewPending ? 'preview' : 'history'}`)
          stream.emit('done')
          await pending()
          const next = await send()
          next.emit('message', { d: '新轮次草稿必须保留' })
          await pause(120)
          await gate('release')
          await flushBrowserTimers()
          check(assistantText().includes('新轮次草稿必须保留'), '旧历史响应不得覆盖新轮次消息')
          check(previewRequests === beforeRequests + Number(previewPending)
            && frame()?.contentDocument === beforeDocument, '旧 done 或预览响应不得刷新新一轮生成中的预览')
          next.emit('business-error', { errorCode: 'REPAIR_NO_PROGRESS' })
        } else {
          const kind = scenario === 'cancel-navigate' ? 'cancel' : scenario === 'poll-navigate' ? 'status'
            : scenario.startsWith('detail-navigate') ? 'detail' : scenario === 'preview-navigate' ? 'preview' : 'history'
          await gate(`hold?kind=${kind}`)
          if (['cancel', 'status'].includes(kind)) button('停止生成')!.click()
          else stream.emit('done')
          await pending()
          const destinationId = appId++
          await router.push(`/apps/${destinationId}/chat`)
          await until(() => lastPreviewUrl.includes(`_${destinationId}/`) && frame()?.contentDocument?.querySelector('#count')
            && !document.querySelector('.preview-overlay'), '导航后的预览')
          const destinationDocument = frame()!.contentDocument
          const next = await send()
          next.emit('message', { d: '新应用草稿必须保留' })
          await pause(120)
          await gate(`release?fail=${scenario === 'detail-navigate-error'}`)
          await flushBrowserTimers(200)
          check(document.querySelector('h1')?.textContent?.includes(String(destinationId)), '旧详情不得覆盖当前应用')
          check(assistantText().includes('新应用草稿必须保留'), '旧停止或历史响应不得覆盖新应用消息')
          check(!next.closed && button('停止生成'), '旧停止响应不得关闭新应用事件流')
          check(frame()?.contentDocument === destinationDocument, '迟到响应不得重建新应用预览')
          next.emit('business-error', { errorCode: 'REPAIR_NO_PROGRESS' })
        }
        results.push({ type, scenario, passed: true })
      } catch (error) {
        results.push({ type, scenario, passed: false, error: String(error) })
      } finally {
        await gate('release')
      }
    }
  }
  app.unmount()
  return { observation: 'real-vue-ui-with-fake-http-and-eventsource', results }
}

main().then(report => {
  const result = document.createElement('pre')
  result.id = 'acceptance-result'
  result.textContent = btoa(unescape(encodeURIComponent(JSON.stringify(report))))
  document.body.append(result)
}).catch(error => {
  const result = document.createElement('pre')
  result.id = 'acceptance-result'
  result.textContent = btoa(unescape(encodeURIComponent(JSON.stringify({ error: String(error) }))))
  document.body.append(result)
})
