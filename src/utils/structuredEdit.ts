export const EDIT_PROPERTY_LABELS = {
  color: '文字颜色',
  backgroundColor: '背景颜色',
  fontSize: '字号',
  textAlign: '对齐方式',
} as const

export type EditProperty = keyof typeof EDIT_PROPERTY_LABELS
export interface StructuredEditIntent {
  version: '1'
  selector: string
  property: EditProperty
  value: string
}

const SEGMENT = '[a-z][a-z0-9-]{0,30}:nth-of-type\\([1-9][0-9]{0,3}\\)'
const SELECTOR_PATTERN = new RegExp(`^body(?: > ${SEGMENT}){1,12}$`)
const FORBIDDEN_TAGS = new Set(['body', 'html', 'script', 'style', 'link', 'meta'])

export function isStructuredSelector(selector: string): boolean {
  return (
    selector.length <= 512 &&
    SELECTOR_PATTERN.test(selector) &&
    !selector
      .split(' > ')
      .slice(1)
      .some((segment) => FORBIDDEN_TAGS.has(segment.split(':')[0]!))
  )
}

export function isStructuredEditIntent(value: unknown): value is StructuredEditIntent {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const intent = value as Record<string, unknown>
  if (
    Object.keys(intent).sort().join(',') !== 'property,selector,value,version' ||
    intent.version !== '1' ||
    typeof intent.selector !== 'string' ||
    !isStructuredSelector(intent.selector) ||
    typeof intent.value !== 'string'
  )
    return false
  switch (intent.property) {
    case 'color':
    case 'backgroundColor':
      return /^#[0-9a-fA-F]{6}$/.test(intent.value)
    case 'fontSize':
      return /^(?:[1-9]|[1-8][0-9]|9[0-6])px$/.test(intent.value)
    case 'textAlign':
      return ['left', 'center', 'right'].includes(intent.value)
    default:
      return false
  }
}

export function buildStructuredEditMessage(intent: StructuredEditIntent): string {
  if (!isStructuredEditIntent(intent)) throw new Error('修改属性或元素定位无效，请重新选择')
  return `请只修改选中元素的${EDIT_PROPERTY_LABELS[intent.property]}为“${intent.value}”。\n元素定位：${intent.selector}\n保留原有功能、文字、图片和操作方式，其余内容不变。请先确认定位唯一，无法唯一定位时不要修改。`
}

/** 只接受实际父子路径，并复查匹配身份；重复 ID、类名不能充当唯一定位。 */
export function buildStructuredSelector(element: Element): string | undefined {
  const doc = element.ownerDocument
  if (!element.isConnected || FORBIDDEN_TAGS.has(element.tagName.toLowerCase())) return undefined
  const segments: string[] = []
  let current: Element | null = element
  while (current && current !== doc.body) {
    const parent: Element | null = current.parentElement
    if (!parent || segments.length >= 12) return undefined
    const siblings = Array.from(parent.children).filter(
      (sibling) => sibling.tagName === current!.tagName,
    )
    segments.unshift(
      `${current.tagName.toLowerCase()}:nth-of-type(${siblings.indexOf(current) + 1})`,
    )
    current = parent
  }
  const selector = `body > ${segments.join(' > ')}`
  if (current !== doc.body || !isStructuredSelector(selector)) return undefined
  try {
    const matches = doc.querySelectorAll(selector)
    return matches.length === 1 && matches[0] === element ? selector : undefined
  } catch {
    return undefined
  }
}

export function buildGenerationStreamUrl(
  baseUrl: string,
  appId: string,
  message: string,
  editIntent?: StructuredEditIntent,
): string {
  const params = new URLSearchParams({ appId, message })
  if (editIntent) {
    if (message !== buildStructuredEditMessage(editIntent)) throw new Error('结构化修改内容不一致')
    params.set('editIntent', JSON.stringify(editIntent))
  }
  return `${baseUrl}/apps/chat/gen/code?${params.toString()}`
}
