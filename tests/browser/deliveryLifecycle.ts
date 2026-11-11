import { createApp, nextTick, h } from 'vue'
import { createPinia } from 'pinia'
import { createRouter, createMemoryHistory, RouterView } from 'vue-router'
import Antd, { message } from 'ant-design-vue'
import 'ant-design-vue/dist/reset.css'
import AppChatView from '../../src/pages/AppChatView.vue'
import { useLoginUserStore } from '../../src/stores/loginUser'

// 只记录合成文件下载，不让浏览器真正保存夹具；业务下载函数仍完整执行。
const downloads: string[] = []
const anchorClick = HTMLAnchorElement.prototype.click
HTMLAnchorElement.prototype.click = function () {
  if (this.download) downloads.push(this.download)
  else anchorClick.call(this)
}
class EventSourceFixture extends EventTarget {
  close() {}
}
Object.defineProperty(window, 'EventSource', { value: EventSourceFixture })

let decodeStarted = false
let blockDecode = false
let releaseDecode: (() => void) | undefined
const originalText = Blob.prototype.text
Blob.prototype.text = async function () {
  if (blockDecode) {
    decodeStarted = true
    await new Promise<void>(resolve => { releaseDecode = resolve })
  }
  return originalText.call(this)
}

const api = (path: string) => fetch(`/__fixture/${path}`)
const pause = () => api('tick?ms=20')
const flush = () => new Promise(resolve => setTimeout(resolve, 100))
async function until(check: () => unknown, label: string) {
  for (let i = 0; i < 150; i++) {
    if (check()) return
    await pause()
  }
  throw new Error(`等待超时：${label}`)
}
function check(value: unknown, label: string): asserts value {
  if (!value) throw new Error(label)
}
const button = (label: string) => [...document.querySelectorAll('button')]
  .find(item => item.textContent?.replace(/\s/g, '') === label)
const labels = { deploy: '部署应用', download: '下载代码', export: '导出Markdown' }
const toast = () => document.querySelector('.ant-message')?.textContent || ''
const hasDeployment = (id: number) => !!document.querySelector(`a[href="http://fixture.test/deployed/${id}/"]`)

async function main() {
  const router = createRouter({ history: createMemoryHistory(), routes: [
    { path: '/apps/:id/chat', component: AppChatView },
    { path: '/outside', component: { render: () => h('div', 'outside') } },
  ] })
  const pinia = createPinia()
  useLoginUserStore(pinia).setLoginUser({ id: '7', account: 'fixture', userRole: 'user' })
  await fetch('/__fixture/control', { method: 'POST', body: JSON.stringify({ type: 'vue_project', scenario: 'IDLE' }) })
  const app = createApp({ render: () => h(RouterView) }).use(pinia).use(router).use(Antd)
  await router.push('/outside')
  app.mount('#app')
  let appId = 500
  const results: { operation: string; scenario: string; passed: boolean; error?: string }[] = []
  async function navigate(id: number) {
    await router.push(`/apps/${id}/chat`)
    await until(() => document.querySelector('h1')?.textContent?.includes(String(id))
      && document.querySelector<HTMLIFrameElement>('.preview-frame')?.contentDocument?.querySelector('#count')
      && !document.querySelector('.preview-overlay'), '目标页面加载')
  }
  async function pending(kind: string) {
    for (let i = 0; i < 100; i++) {
      if (await (await api(`pending?kind=${kind}`)).json()) return
      await pause()
    }
    throw new Error(`未捕获请求 ${kind}`)
  }
  for (const operation of ['deploy', 'download', 'export'] as const) {
    const scenarios = ['navigate-success', 'navigate-error', 'replacement', 'unmount', 'same-page-run', 'normal-error']
    if (operation !== 'deploy') scenarios.push('decode-navigate')
    for (const scenario of scenarios) {
      const origin = appId++
      const destination = appId++
      const label = labels[operation]
      try {
        await fetch('/__fixture/progress', { method: 'POST', body: JSON.stringify({ operation, scenario, stage: 'starting', results }) })
        await navigate(origin)
        message.destroy()
        await nextTick()
        downloads.length = 0
        const oldKind = `${operation}:${origin}`
        await api(`hold?kind=${oldKind}`)
        button(label)!.click()
        await pending(oldKind)
        await fetch('/__fixture/progress', { method: 'POST', body: JSON.stringify({ operation, scenario, stage: 'request-held', results }) })
        check(button(label)?.classList.contains('ant-btn-loading'), '原请求显示 loading')
        if (scenario === 'decode-navigate') {
          blockDecode = true
          decodeStarted = false
          await api(`release?kind=${oldKind}&fail=true`)
          await until(() => decodeStarted, 'Blob 错误解码开始')
          await navigate(destination)
          blockDecode = false
          releaseDecode?.()
        } else {
          if (scenario.startsWith('navigate') || scenario === 'replacement') await navigate(destination)
          if (scenario === 'unmount') await router.push('/outside')
          if (scenario === 'same-page-run') {
            const input = document.querySelector('textarea')!
            input.value = '开始下一轮生成'
            input.dispatchEvent(new Event('input', { bubbles: true }))
            await nextTick()
            button('发送消息')!.click()
            await until(() => button('停止生成'), '同页开始新轮次')
          }
          if (scenario === 'replacement') {
            await api(`hold?kind=${operation}:${destination}`)
            button(label)!.click()
            await pending(`${operation}:${destination}`)
          }
          await api(`release?kind=${oldKind}&fail=${scenario.endsWith('error')}`)
        }
        // 新操作的 HTTP 仍挂起时，Chrome 虚拟时钟不推进；用服务器 tick 观察旧响应。
        if (scenario === 'replacement') { await pause(); await nextTick() }
        else await flush()
        if (scenario === 'same-page-run') {
          check(operation === 'deploy' ? hasDeployment(origin) : downloads.length === 1, '同页生成不丢弃已发起的交付')
          check(button('停止生成'), '交付回调不停止生成')
        } else if (scenario === 'normal-error') {
          check(operation === 'deploy' ? toast().includes('500') : toast().includes(`交付失败 ${origin}`), '当前请求失败仍提示原因')
          check(!button(label)?.classList.contains('ant-btn-loading'), '当前失败解除 loading')
        } else {
          check(!hasDeployment(origin), '旧部署链接不得写入当前页面')
          check(downloads.length === 0, '旧页面回调不得触发下载')
          check(!toast().trim(), '旧响应不得产生提示')
          if (scenario === 'replacement') {
            check(button(label)?.classList.contains('ant-btn-loading'), '旧 finally 不得清除新操作的 loading')
            await api(`release?kind=${operation}:${destination}`)
            await flush()
            check(operation === 'deploy' ? hasDeployment(destination) : downloads.length === 1, '新操作正常完成一次')
            if (operation !== 'deploy') check(downloads[0]?.includes(String(destination)), '文件名归属新应用')
          }
        }
        results.push({ operation, scenario, passed: true })
      } catch (error) {
        results.push({ operation, scenario, passed: false, error: String(error) })
      } finally {
        blockDecode = false
        releaseDecode?.()
        await api('release')
        await router.push('/outside')
        await flush()
        await fetch('/__fixture/progress', { method: 'POST', body: JSON.stringify({ operation, scenario, stage: 'finished', results }) })
      }
    }
  }
  app.unmount()
  message.destroy()
  return { observation: 'real-vue-ui-with-controlled-http-no-real-model', results }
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
