import { createServer } from 'vite'
import vue from '@vitejs/plugin-vue'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { writeFile, mkdir, mkdtemp, rm } from 'node:fs/promises'

const root = fileURLToPath(new URL('../', import.meta.url))
const chrome = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const delivery = process.argv.includes('--delivery')
let control = { type: 'html', scenario: 'IDLE' }
const holdKinds = new Set()
const heldReplies = new Map()
function reply(kind, send) {
  if (holdKinds.delete(kind)) {
    heldReplies.set(kind, send)
  } else send(false)
}
// 只提供合成响应，不读取真实会话、不配置代理、不启动后端或调用模型。
const server = await createServer({
  configFile: false, root, cacheDir: 'node_modules/.vite-generation-ui',
  optimizeDeps: { noDiscovery: true, include: ['vue', 'vue-router', 'pinia', 'ant-design-vue', 'axios'] },
  plugins: [vue(), {
    name: 'generation-ui-fixtures',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = new URL(req.url, 'http://localhost')
        if (url.pathname === '/__fixture/progress') {
          let body = ''
          for await (const chunk of req) body += chunk
          await writeFile(path.join(root, 'doc/delivery-progress.json'), body)
          res.end('ok')
          return
        }
        if (url.pathname === '/__fixture/tick') {
          setTimeout(() => res.end('ok'), Math.min(200, Number(url.searchParams.get('ms')) || 30))
          return
        }
        if (url.pathname === '/__fixture/hold') {
          holdKinds.add(url.searchParams.get('kind'))
          res.end('ok')
          return
        }
        if (url.pathname === '/__fixture/pending') {
          const kind = url.searchParams.get('kind')
          res.end(JSON.stringify(kind ? heldReplies.has(kind) : heldReplies.size > 0))
          return
        }
        if (url.pathname === '/__fixture/release') {
          const kind = url.searchParams.get('kind')
          for (const key of kind ? [kind] : [...heldReplies.keys()]) {
            const send = heldReplies.get(key)
            heldReplies.delete(key)
            holdKinds.delete(key)
            send?.(url.searchParams.get('fail') === 'true')
          }
          if (!kind) holdKinds.clear()
          res.end('ok')
          return
        }
        if (url.pathname === '/__fixture/control') {
          let body = ''
          for await (const chunk of req) body += chunk
          control = JSON.parse(body)
          res.end('ok')
          return
        }
        if (!url.pathname.startsWith('/api/')) return next()
        const download = url.pathname.match(/^\/api\/apps\/download\/(\d+)$/)
        const markdown = url.pathname.match(/^\/api\/chatHistory\/app\/(\d+)\/export\/markdown$/)
        if (url.pathname === '/api/apps/deploy' || download || markdown) {
          let body = ''
          for await (const chunk of req) body += chunk
          const operation = download ? 'download' : markdown ? 'export' : 'deploy'
          const id = download?.[1] || markdown?.[1] || JSON.parse(body).appId
          reply(`${operation}:${id}`, fail => {
            res.statusCode = fail ? 500 : 200
            res.setHeader('Content-Type', fail || operation === 'deploy' ? 'application/json' : 'application/octet-stream')
            res.end(fail ? JSON.stringify({ message: `交付失败 ${id}` }) : operation === 'deploy'
              ? JSON.stringify({ code: 0, data: `http://fixture.test/deployed/${id}/` }) : `fixture-${operation}-${id}`)
          })
          return
        }
        if (url.pathname.startsWith('/api/static/')) {
          res.setHeader('Content-Type', 'text/html; charset=utf-8')
          reply('preview', () => res.end('<!doctype html><html><body><h1>旧预览夹具</h1><button id="counter" onclick="document.getElementById(\'count\').textContent=Number(document.getElementById(\'count\').textContent)+1">计数</button><span id="count">0</span></body></html>'))
          return
        }
        let data
        let kind
        if (url.pathname === '/api/apps/get/vo') {
          kind = 'detail'
          data = { id: url.searchParams.get('id'), appName: `生成故障验收 ${url.searchParams.get('id')}`, userId: '7', codeGenType: control.type }
        } else if (url.pathname.startsWith('/api/chatHistory/app/')) {
          kind = 'history'
          data = { records: [
            { id: '1', messageType: 'user', message: '创建夹具', createTime: '2026-11-11T10:00:00' },
            { id: '2', messageType: 'ai', message: `已有完整产物 ${url.pathname.split('/').at(-1)}`, createTime: '2026-11-11T10:00:01' },
          ] }
        } else if (url.pathname === '/api/apps/chat/gen/code/cancel') {
          kind = 'cancel'
          data = { state: control.scenario }
        } else if (url.pathname === '/api/apps/chat/gen/code/status') {
          kind = 'status'
          data = { state: 'IDLE' }
        } else {
          res.statusCode = 500
          res.end('Unexpected fixture API')
          return
        }
        res.setHeader('Content-Type', 'application/json; charset=utf-8')
        reply(kind, fail => {
          res.statusCode = fail ? 500 : 200
          res.end(JSON.stringify({ code: fail ? 50000 : 0, data, message: fail ? '夹具停止失败' : 'ok' }))
        })
      })
    },
  }],
  resolve: { alias: { '@': path.join(root, 'src') } },
  server: { host: '127.0.0.1', port: 0, hmr: false },
})

await mkdir(path.join(root, 'doc'), { recursive: true })
const profile = await mkdtemp(path.join(root, 'doc/chrome-races-'))
try {
  await server.listen()
  // 先完成固定依赖预构建，避免首次冷启动触发浏览器重新加载并丢失测试结果。
  await server.environments.client.depsOptimizer?.scanProcessing
  const address = server.httpServer.address()
  // 使用无调试端口的独立 headless 进程；异步等待让 Vite 能继续处理浏览器请求。
  const child = spawn(chrome, ['--headless=new', '--disable-gpu', '--no-first-run',
    `--user-data-dir=${profile}`, '--disable-extensions',
    '--no-default-browser-check', '--window-size=1440,1000', '--virtual-time-budget=60000',
    '--dump-dom', `http://127.0.0.1:${address.port}/tests/browser/${delivery ? 'deliveryLifecycle' : 'generationFailure'}.html`], { windowsHide: true })
  let output = ''
  child.stdout.setEncoding('utf8')
  child.stdout.on('data', chunk => { output += chunk })
  child.stderr.resume()
  const timer = setTimeout(() => child.kill(), 90000)
  let status
  try {
    status = await new Promise((resolve, reject) => { child.on('error', reject); child.on('close', resolve) })
  } finally {
    clearTimeout(timer)
  }
  if (status !== 0) throw new Error('Chrome 执行失败或超时，请检查 CHROME_PATH')
  const match = output.match(/<pre id="acceptance-result">([A-Za-z0-9+/=]+)<\/pre>/)
  if (!match) {
    await mkdir(path.join(root, 'doc'), { recursive: true })
    await writeFile(path.join(root, 'doc/generation-ui-incomplete.html'), output)
    throw new Error('浏览器未返回测试结果；诊断见 doc/generation-ui-incomplete.html')
  }
  const report = JSON.parse(Buffer.from(match[1], 'base64').toString('utf8'))
  await mkdir(path.join(root, 'doc'), { recursive: true })
  await writeFile(path.join(root, `doc/${delivery ? 'delivery-ui' : 'generation-ui'}-result.json`), JSON.stringify(report, null, 2))
  console.log(JSON.stringify(report, null, 2))
  if (report.error || report.results?.length !== (delivery ? 20 : 54) || report.results.some(item => !item.passed)) process.exitCode = 1
} finally {
  for (const send of heldReplies.values()) send(true)
  server.httpServer?.closeAllConnections()
  await server.close()
  // 仅清理本次 mkdtemp 创建且位于仓库忽略目录中的独立浏览器配置。
  if (path.dirname(profile) === path.join(root, 'doc')) await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
