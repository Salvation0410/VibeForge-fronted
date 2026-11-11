# yu-ai-code-mother-frontend

## 可视化属性修改

应用生成页已有预览时，进入「可视化编辑」并点击元素，可选择文字颜色、背景颜色、字号（1–96 px）或对齐方式（左/中/右），点击「应用修改」提交一次生成请求。每次只修改一个属性，完成后沿用原有流程刷新预览；不会直接持久修改预览 DOM。下方自由消息框仍可使用，属性修改不会清空未提交的自由输入。

前端根据真实父子关系生成最多 12 层、512 字符的 `body > tag:nth-of-type(n)` 路径并复查唯一匹配；无法安全定位的元素仍可通过普通消息描述需求。刷新、导航、切换应用、退出编辑和开始生成会清除旧选择，提交前再次检查当前 DOM。消息通知校验当前 iframe、同源与绑定代次，展示字段从当前选中 DOM 重新构造。

SSE 请求新增可选 query `editIntent` JSON（version/selector/property/value），消息使用固定中文原文。自由输入不附带此字段；需要支持此契约的后端与 LangGraph 引擎才可获得对应处理，Legacy 引擎会明确拒绝。前端唯一性检查不代表模型已正确定位或实际生成结果已验证。已有的 2000 字符流式窗口、80ms 刷新、终态历史回源和成功后单次预览刷新保持不变。

质量审查返回格式无效、响应未完成或修复内容重复时，生成页显示对应中文原因和重试建议，并保留请求 ID。失败沿用既有预览控制，不触发成功刷新；Vue 工程修改不具备自动回滚保证。错误文案及预览控制可离线验证：

```sh
node --test --experimental-strip-types tests/generationErrorMessage.test.ts tests/previewRefreshCoordinator.test.ts
```

点击“停止生成”后，即使服务端直接返回 IDLE，或先返回 COMMITTING 再结束，前端也保留当前预览；这些状态不能证明新产物已成功发布。需要查看最新结果时可手动点击“刷新预览”。

生成界面故障注入测试使用本机 Chrome headless，挂载真实 `AppChatView`，对三类应用检查三个质量失败码、停止 IDLE/STOPPING/COMMITTING、迟到事件和后续成功重试。HTTP、EventSource、用户与预览均为合成夹具，隔离 Vite 不连接后端或模型；不证明真实 SSE、取消或发布成功。

```sh
node scripts/test-generation-ui.mjs
```

默认 Chrome 路径为 `C:/Program Files/Google/Chrome/Application/chrome.exe`，其他安装路径通过环境变量 `CHROME_PATH` 指定。脚本不开放远程调试端口，结束时关闭隔离 Vite；结果写入被 Git 忽略的 `doc/generation-ui-result.json`。Chrome 不可用或任一断言失败时返回非零退出码。

界面异步请求按页面与生成轮次校验归属，迟到的详情、历史、预览和停止响应不能覆盖新页面或新一轮消息。停止请求等待期间收到的成功/失败终态会暂存；停止被接受时丢弃，停止请求失败时消费，避免连接已关闭却一直显示生成中。用户已点击停止的这一轮仍保留预览，下一轮成功可正常刷新。

浏览器矩阵现为 54 项，包含原 18 项及停止失败、跨应用导航、迟到详情错误、历史回源/预览加载时开始新一轮等 36 项竞态。测试用 hold/release 门闩控制合成响应顺序，挂起时通过服务器时钟等待、释放后再推进浏览器定时器；Chrome 使用每次独立的临时配置目录，正常结束时清理。

```sh
node --test --experimental-strip-types tests/structuredEdit.test.ts tests/optimizePrompt.test.ts tests/generationStreamProgress.test.ts tests/previewRefreshCoordinator.test.ts
npm run type-check
npm run build
```

上述检查为离线验证，不替代真实模型或浏览器端到端验收。

This template should help get you started developing with Vue 3 in Vite.

## Recommended IDE Setup

[VSCode](https://code.visualstudio.com/) + [Volar](https://marketplace.visualstudio.com/items?itemName=Vue.volar) (and disable Vetur).

## Type Support for `.vue` Imports in TS

TypeScript cannot handle type information for `.vue` imports by default, so we replace the `tsc` CLI with `vue-tsc` for type checking. In editors, we need [Volar](https://marketplace.visualstudio.com/items?itemName=Vue.volar) to make the TypeScript language service aware of `.vue` types.

## Customize configuration

See [Vite Configuration Reference](https://vite.dev/config/).

## Project Setup

```sh
npm install
```

### Compile and Hot-Reload for Development

```sh
npm run dev
```

### Type-Check, Compile and Minify for Production

```sh
npm run build
```

### Lint with [ESLint](https://eslint.org/)

```sh
npm run lint
```
