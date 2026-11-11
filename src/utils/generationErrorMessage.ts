const knownErrorMessages: Record<string, string> = {
  MODEL_OUTPUT_TRUNCATED:
    '生成内容达到模型输出上限，本轮结果未发布。请减少页面模块，或拆分为多次生成后重试。',
  HTML_FORMAT_INVALID: 'HTML 输出格式不完整，本轮未发布，请重试。',
  HTML_VALIDATION_FAILED: 'HTML 完整性校验未通过，本轮未发布，请重试。',
  HTML_SMOKE_TEST_FAILED: '页面运行检查未通过，本轮未发布，请调整需求后重试。',
  QUALITY_REVIEW_INVALID_OUTPUT: '质量检查未返回有效结果，本轮已停止。请稍后重试。',
  QUALITY_REVIEW_INCOMPLETE: '质量检查未完成，本轮已停止。请稍后重试。',
  REPAIR_NO_PROGRESS: '修复结果与之前相同，已停止继续尝试。请补充具体修改要求后重试。',
}

export function generationErrorMessage(error: { errorCode?: string; message?: string }): string {
  // 固定码优先于服务端诊断；Vue 失败不代表源码已回滚，提示不能承诺恢复旧版本。
  if (error.errorCode && Object.prototype.hasOwnProperty.call(knownErrorMessages, error.errorCode)) {
    return knownErrorMessages[error.errorCode]!
  }
  return error.message || '生成过程中出现错误'
}
