import test from 'node:test'
import assert from 'node:assert/strict'
import { generationErrorMessage } from '../src/utils/generationErrorMessage.ts'

test('审查和无进展错误显示可操作的中文提示，不承诺 Vue 回滚', () => {
  const cases = {
    QUALITY_REVIEW_INVALID_OUTPUT: '质量检查未返回有效结果，本轮已停止。请稍后重试。',
    QUALITY_REVIEW_INCOMPLETE: '质量检查未完成，本轮已停止。请稍后重试。',
    REPAIR_NO_PROGRESS: '修复结果与之前相同，已停止继续尝试。请补充具体修改要求后重试。',
  }
  for (const [errorCode, expected] of Object.entries(cases)) {
    assert.equal(generationErrorMessage({ errorCode, message: 'internal diagnostic' }), expected)
  }
})

test('保留既有静态错误提示和未知错误回退', () => {
  assert.match(generationErrorMessage({ errorCode: 'HTML_FORMAT_INVALID' }), /HTML 输出格式不完整/)
  assert.equal(generationErrorMessage({ errorCode: 'FUTURE_ERROR', message: '请补充需求' }), '请补充需求')
  assert.equal(generationErrorMessage({}), '生成过程中出现错误')
  assert.equal(generationErrorMessage({ errorCode: 'toString' }), '生成过程中出现错误')
})
