import assert from 'node:assert/strict'
import test from 'node:test'
import type { CustomerServiceAnswer, CustomerServiceSource } from '../src/api/customerService.ts'
import {
  CUSTOMER_SERVICE_EXCERPT_LIMIT,
  CUSTOMER_SERVICE_SOURCE_LIMIT,
  normalizeCustomerServiceSources,
  normalizeCustomerServiceState,
} from '../src/utils/customerService.ts'

function rankedSources(): CustomerServiceSource[] {
  // 同文档的块号故意倒序，前端必须保留服务端相关性顺序，不能按文档合并或重排。
  return [
    {
      documentId: '7',
      documentVersion: 2,
      documentName: '应用部署指南',
      chunkId: '7:2:1',
      locator: '第 2 节：部署操作',
      excerpt: '点击部署按钮并等待发布完成。',
    },
    {
      documentId: '7',
      documentVersion: 2,
      documentName: '应用部署指南',
      chunkId: '7:2:0',
      locator: '第 1 节：部署前提',
      excerpt: '部署前先确认应用已生成成功。',
    },
    {
      documentId: '8',
      documentVersion: 3,
      documentName: '部署常见问题',
      chunkId: '8:3:0',
      locator: '第 1 节：查看结果',
      excerpt: '发布完成后可通过部署地址访问应用。',
    },
  ]
}

test('同文档不同块与另一文档来源完整保留返回顺序和各自身份', () => {
  const sources = rankedSources()
  const expectedSources = structuredClone(sources)
  const normalized = normalizeCustomerServiceSources(sources)

  assert.deepEqual(normalized, expectedSources)
  assert.deepEqual(
    normalized.map(({ documentId, documentVersion, chunkId }) => [
      documentId,
      documentVersion,
      chunkId,
    ]),
    [
      ['7', 2, '7:2:1'],
      ['7', 2, '7:2:0'],
      ['8', 3, '8:3:0'],
    ],
  )
})

test('重复 chunkId 保留首次来源且第四个不同块不突破三条上限', () => {
  const [first, second, third] = rankedSources()
  assert.ok(first && second && third)
  const duplicate = {
    ...first,
    locator: '重复来源的位置不应覆盖首次位置',
    excerpt: '重复来源的摘要不应覆盖首次摘要',
  }
  const fourth = {
    documentId: '9',
    documentVersion: 1,
    documentName: '其他帮助',
    chunkId: '9:1:0',
    locator: '第 1 节',
    excerpt: '第四条不应显示。',
  }

  const sources = [first, duplicate, second, third, fourth]
  const sourceSnapshot = structuredClone(sources)
  const expectedSources = [sourceSnapshot[0], sourceSnapshot[2], sourceSnapshot[3]]
  const normalized = normalizeCustomerServiceSources(sources)

  assert.equal(CUSTOMER_SERVICE_SOURCE_LIMIT, 3)
  assert.equal(normalized.length, CUSTOMER_SERVICE_SOURCE_LIMIT)
  assert.deepEqual(normalized, expectedSources)
})

test('成功回答状态保留同文档双块的三个公开来源且没有私有下载字段', () => {
  const sources = rankedSources()
  const expectedSources = structuredClone(sources)
  const answer: CustomerServiceAnswer = {
    answered: true,
    answer: '  请先确认生成成功，再点击部署按钮。  ',
    sources,
  }

  const state = normalizeCustomerServiceState({ type: 'success', answer })

  assert.deepEqual(state, {
    status: 'answered',
    answer: '请先确认生成成功，再点击部署按钮。',
    sources: expectedSources,
  })
  assert.equal(state.status, 'answered')
  if (state.status !== 'answered') {
    assert.fail('成功回答应进入 answered 状态')
  }
  for (const source of state.sources) {
    assert.equal(Object.hasOwn(source, 'downloadURL'), false)
    assert.deepEqual(Object.keys(source).sort(), [
      'chunkId',
      'documentId',
      'documentName',
      'documentVersion',
      'excerpt',
      'locator',
    ])
  }
})

test('三来源成功状态分别折叠摘要空白并在 astral 边界保持有界摘要', () => {
  const sources = rankedSources()
  sources[0]!.excerpt = '  点击部署按钮。\n\t等待  发布完成。  '
  sources[1]!.excerpt = `  ${'a'.repeat(CUSTOMER_SERVICE_EXCERPT_LIMIT - 2)}😀后续内容  `
  sources[2]!.excerpt = '\n 发布完成后\t查看部署地址。  '
  const sourceSnapshot = structuredClone(sources)
  const expectedSources = [
    { ...sourceSnapshot[0], excerpt: '点击部署按钮。 等待 发布完成。' },
    { ...sourceSnapshot[1], excerpt: `${'a'.repeat(CUSTOMER_SERVICE_EXCERPT_LIMIT - 2)}😀…` },
    { ...sourceSnapshot[2], excerpt: '发布完成后 查看部署地址。' },
  ]

  const state = normalizeCustomerServiceState({
    type: 'success',
    answer: { answered: true, answer: '部署说明', sources },
  })

  assert.equal(state.status, 'answered')
  if (state.status !== 'answered') {
    assert.fail('成功回答应进入 answered 状态')
  }
  assert.deepEqual(state.sources, expectedSources)
  for (const source of state.sources) {
    assert.ok(Array.from(source.excerpt).length <= CUSTOMER_SERVICE_EXCERPT_LIMIT)
    assert.equal(/\s{2,}/u.test(source.excerpt), false)
    assert.equal(
      /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(source.excerpt),
      false,
    )
  }
  assert.equal(Array.from(state.sources[1]!.excerpt).length, CUSTOMER_SERVICE_EXCERPT_LIMIT)
})
