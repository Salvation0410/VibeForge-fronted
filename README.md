# yu-ai-code-mother-frontend

## 可视化属性修改

应用生成页已有预览时，进入「可视化编辑」并点击元素，可选择文字颜色、背景颜色、字号（1–96 px）或对齐方式（左/中/右），点击「应用修改」提交一次生成请求。每次只修改一个属性，完成后沿用原有流程刷新预览；不会直接持久修改预览 DOM。下方自由消息框仍可使用，属性修改不会清空未提交的自由输入。

前端根据真实父子关系生成最多 12 层、512 字符的 `body > tag:nth-of-type(n)` 路径并复查唯一匹配；无法安全定位的元素仍可通过普通消息描述需求。刷新、导航、切换应用、退出编辑和开始生成会清除旧选择，提交前再次检查当前 DOM。消息通知校验当前 iframe、同源与绑定代次，展示字段从当前选中 DOM 重新构造。

SSE 请求新增可选 query `editIntent` JSON（version/selector/property/value），消息使用固定中文原文。自由输入不附带此字段；需要支持此契约的后端与 LangGraph 引擎才可获得对应处理，Legacy 引擎会明确拒绝。前端唯一性检查不代表模型已正确定位或实际生成结果已验证。已有的 2000 字符流式窗口、80ms 刷新、终态历史回源和成功后单次预览刷新保持不变。

质量审查返回格式无效、响应未完成或修复内容重复时，生成页显示对应中文原因和重试建议，并保留请求 ID。失败沿用既有预览控制，不触发成功刷新；Vue 工程修改不具备自动回滚保证。错误文案及预览控制可离线验证：

```sh
node --test --experimental-strip-types tests/generationErrorMessage.test.ts tests/previewRefreshCoordinator.test.ts
```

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
