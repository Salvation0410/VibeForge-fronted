<template>
  <CustomerServiceKnowledgeWorkspace
    v-model:tasks-open="tasksOpen"
    :selected-file="selectedFile"
    :uploading="uploading"
    :list-loading="listLoading"
    :documents="documents"
    :health="health"
    :health-items="healthItems"
    :health-loaded="healthLoaded"
    :health-error="healthError"
    :knowledge-ready="knowledgeReady"
    :list-error="listError"
    :tasks-error="tasksError"
    :last-refreshed="lastRefreshed"
    :document-progress="documentProgress"
    :task-progress="taskProgress"
    :rebuilding="rebuilding"
    :pagination="pagination"
    :tasks-loading="tasksLoading"
    :tasks="tasks"
    :is-task-loading="isTaskLoading"
    :is-operating="isOperating"
    :has-document-operation="hasDocumentOperation"
    @file-input="fileInputRef = $event"
    @file-change="handleFileChange"
    @clear-file="clearSelectedFile"
    @choose-file="chooseFile"
    @upload="handleUpload"
    @refresh="loadDocuments"
    @rebuild="confirmRebuild"
    @open-tasks="openTasks"
    @document-action="handleDocumentAction"
    @delete-document="confirmDelete"
    @page-change="handlePageChange"
    @close-tasks="handleTasksClose"
  />
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref } from 'vue'
import { message, Modal } from 'ant-design-vue'
import CustomerServiceKnowledgeWorkspace from '@/components/customer-service/CustomerServiceKnowledgeWorkspace.vue'
import {
  deleteCustomerServiceKnowledgeDocument,
  disableCustomerServiceKnowledgeDocument,
  enableCustomerServiceKnowledgeDocument,
  getCustomerServiceKnowledgeHealth,
  getCustomerServiceKnowledgePage,
  getCustomerServiceKnowledgeTasks,
  rebuildCustomerServiceKnowledge,
  reindexCustomerServiceKnowledgeDocument,
  uploadCustomerServiceKnowledgeDocument,
  type CustomerServiceKnowledgeDocument,
  type CustomerServiceKnowledgeHealth,
  type CustomerServiceKnowledgeId,
  type CustomerServiceKnowledgeTask,
  type CustomerServicePageResult,
} from '@/api/customerService'
import { formatDateTime, isSuccessCode } from '@/utils/appUtils'
import {
  canRetryCustomerServiceKnowledgeDocument,
  createCustomerServiceLatestRequestController,
  createCustomerServiceModalRegistry,
  createCustomerServiceOperationGuard,
  formatCustomerServiceFileSize,
  formatCustomerServiceLongValue,
  getCustomerServiceDocumentStatus,
  getCustomerServiceTaskStatus,
  normalizeCustomerServiceErrorCode,
  reconcileCustomerServicePagination,
  validateCustomerServiceKnowledgeFile,
} from '@/utils/customerService'

type DocumentAction = 'reindex' | 'enable' | 'disable' | 'delete'

const fileInputRef = ref<HTMLInputElement | null>(null)
const selectedFile = ref<File | null>(null)
const uploading = ref(false)
const listLoading = ref(false)
const documents = ref<CustomerServiceKnowledgeDocument[]>([])
const listError = ref('')
const healthLoaded = ref(false)
const healthError = ref(false)
const health = ref<CustomerServiceKnowledgeHealth>({
  enabled: false,
  coordinator: false,
  python: false,
})
const operations = ref(new Set<string>())
const tasksOpen = ref(false)
const tasksLoading = ref(false)
const tasks = ref<CustomerServiceKnowledgeTask[]>([])
const tasksError = ref('')
const selectedTaskDocumentId = ref<CustomerServiceKnowledgeId | null>(null)
const lastRefreshed = ref('')
const currentTime = ref(Date.now())
let refreshTimer: ReturnType<typeof setTimeout> | undefined
let backgroundRefresh = false
let disposed = false
let activeTasksKey = ''

const pagination = reactive({ current: 1, pageSize: 10, total: 0 })

const knowledgeReady = computed(
  () =>
    healthLoaded.value &&
    !healthError.value &&
    health.value.enabled &&
    health.value.coordinator &&
    health.value.python,
)
const healthItems = computed(() =>
  [
    { key: 'enabled', label: '知识库功能', ready: health.value.enabled },
    { key: 'coordinator', label: '任务协调器', ready: health.value.coordinator },
    { key: 'python', label: '文档处理服务', ready: health.value.python },
  ].map((item) => {
    const status = healthError.value
      ? '连接异常'
      : !healthLoaded.value
        ? '检查中'
        : item.ready
          ? '正常'
          : item.key === 'enabled'
            ? '未启用'
            : item.key === 'python' && !health.value.enabled
              ? '未启用'
              : '不可用'
    return {
      ...item,
      status,
      color:
        status === '正常'
          ? 'success'
          : status === '连接异常' || status === '不可用'
            ? 'error'
            : 'default',
    }
  }),
)

const operationGuard = createCustomerServiceOperationGuard((keys) => {
  operations.value = new Set(keys)
})
const modalRegistry = createCustomerServiceModalRegistry()
const rebuilding = computed(() => operations.value.has('rebuild'))

function documentStatus(status?: string | null) {
  return getCustomerServiceDocumentStatus(status)
}

function taskStatus(status?: string | null) {
  return getCustomerServiceTaskStatus(status)
}

function documentProgress(document: CustomerServiceKnowledgeDocument) {
  if (document.status === 'UPLOADED') {
    if (!knowledgeReady.value) return '处理服务不可用，等待恢复'
    const updated = Date.parse(document.updateTime || document.createTime || '')
    return currentTime.value - updated > 120_000
      ? '等待超过 2 分钟，请查看处理记录及 Spring 任务日志'
      : '文件已保存，等待后台领取索引任务'
  }
  if (document.status === 'INDEXING') return '后台处理或等待重试，详情见处理记录'
  if (document.status === 'ACTIVE') return '已可用于客服检索'
  if (document.status === 'FAILED') return '索引失败，请查看处理记录'
  return ''
}

function taskProgress(task: CustomerServiceKnowledgeTask) {
  if (task.status === 'PENDING')
    return task.retryCount > 0
      ? `上次处理失败，等待第 ${task.retryCount + 1} 次尝试；原因：${normalizeCustomerServiceErrorCode(task.lastErrorCode)}`
      : '已进入任务队列，等待 Spring 后台领取'
  if (task.status === 'PROCESSING') return '后台已领取任务，正在处理文档'
  if (task.status === 'SUCCEEDED') return '任务已完成'
  if (task.status === 'FAILED')
    return `处理失败：${normalizeCustomerServiceErrorCode(task.lastErrorCode)}`
  if (task.status === 'SKIPPED') return '任务已过期，由更新版本的任务接替'
  return ''
}

const formatFileSize = formatCustomerServiceFileSize

function operationLabel(operation?: string) {
  const labels: Record<string, string> = { INDEX: '索引', DELETE: '删除索引', REBUILD: '全量重建' }
  return labels[String(operation || '').toUpperCase()] || '未知操作'
}

function operationKey(id: CustomerServiceKnowledgeId, action: DocumentAction) {
  return `${id}:${action}`
}

function isOperating(id: CustomerServiceKnowledgeId, action: DocumentAction) {
  return operations.value.has(operationKey(id, action))
}

function hasDocumentOperation(id: CustomerServiceKnowledgeId) {
  return Array.from(operations.value).some((key) => key.startsWith(`${id}:`))
}

function isTaskLoading(id: CustomerServiceKnowledgeId) {
  return operations.value.has(`tasks:${id}`)
}

function chooseFile() {
  fileInputRef.value?.click()
}

function clearSelectedFile() {
  selectedFile.value = null
  if (fileInputRef.value) fileInputRef.value.value = ''
}

function handleFileChange(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  const validation = validateCustomerServiceKnowledgeFile(file)
  if (!validation.valid) {
    message.error(validation.message)
    clearSelectedFile()
    return
  }
  selectedFile.value = file
}

const listController = createCustomerServiceLatestRequestController<
  { pageNum: number; pageSize: number },
  CustomerServicePageResult<CustomerServiceKnowledgeDocument>
>({
  request: async (params: { pageNum: number; pageSize: number }, signal) => {
    const response = await getCustomerServiceKnowledgePage(params, signal)
    if (!isSuccessCode(response.code)) {
      throw new Error(response.message || '知识文档加载失败，请稍后重试')
    }
    return response.data
  },
  onSuccess: (page, params) => {
    listError.value = ''
    const normalized = reconcileCustomerServicePagination(params, page?.totalRow)
    pagination.total = normalized.total
    if (
      normalized.needsReload &&
      pagination.current === params.pageNum &&
      pagination.pageSize === params.pageSize
    ) {
      pagination.current = normalized.current
      pagination.pageSize = normalized.pageSize
      void loadDocuments()
      return
    }
    documents.value = Array.isArray(page?.records) ? page.records : []
    lastRefreshed.value = new Date().toISOString()
  },
  onError: (error) => {
    listError.value = error instanceof Error ? error.message : '知识文档加载失败，请稍后重试'
  },
  onLoadingChange: (loading) => {
    if (!loading || !backgroundRefresh) listLoading.value = loading
  },
})

const healthController = createCustomerServiceLatestRequestController<
  undefined,
  CustomerServiceKnowledgeHealth
>({
  request: async (_params: undefined, signal) => {
    const response = await getCustomerServiceKnowledgeHealth(signal)
    if (!isSuccessCode(response.code)) {
      throw new Error('knowledge health unavailable')
    }
    return response.data
  },
  onSuccess: (result) => {
    health.value = result
    healthLoaded.value = true
    healthError.value = false
  },
  onError: () => {
    healthError.value = true
  },
})

const uploadController = createCustomerServiceLatestRequestController<
  File,
  CustomerServiceKnowledgeDocument
>({
  request: async (file: File, signal) => {
    const response = await uploadCustomerServiceKnowledgeDocument(file, undefined, signal)
    if (!isSuccessCode(response.code)) {
      throw new Error('knowledge upload failed')
    }
    return response.data
  },
  onSuccess: async () => {
    message.success('文件已保存，索引任务已排队')
    pagination.current = 1
    await loadDocuments()
  },
  onError: () => {
    message.error('文档上传失败，请检查文件后重试')
  },
  onLoadingChange: (loading) => {
    uploading.value = loading
  },
})

const tasksController = createCustomerServiceLatestRequestController<
  { documentId: CustomerServiceKnowledgeId },
  CustomerServiceKnowledgeTask[]
>({
  request: async (params: { documentId: CustomerServiceKnowledgeId }, signal) => {
    const response = await getCustomerServiceKnowledgeTasks(params.documentId, 20, signal)
    if (!isSuccessCode(response.code)) {
      throw new Error('knowledge tasks unavailable')
    }
    return response.data
  },
  onSuccess: (result) => {
    tasks.value = Array.isArray(result) ? result : []
    tasksError.value = ''
  },
  onError: () => {
    tasksError.value = '处理记录加载失败，请稍后刷新'
  },
  onLoadingChange: (loading) => {
    if (!loading || !backgroundRefresh) tasksLoading.value = loading
  },
})

// 分页属于业务查询条件，展示组件只上报新值，不直接修改父级状态。
function handlePageChange(page: number, size: number) {
  pagination.current = page
  pagination.pageSize = size
  void loadDocuments()
}

function loadDocuments() {
  void healthController.run(undefined)
  return listController.run({
    pageNum: pagination.current,
    pageSize: pagination.pageSize,
  })
}

async function handleUpload() {
  const file = selectedFile.value
  if (!file || uploading.value || !knowledgeReady.value) return
  const validation = validateCustomerServiceKnowledgeFile(file)
  if (!validation.valid) {
    message.error(validation.message)
    clearSelectedFile()
    return
  }

  const request = uploadController.run(file)
  clearSelectedFile()
  await request
}

async function handleDocumentAction(
  document: CustomerServiceKnowledgeDocument,
  action: Exclude<DocumentAction, 'delete'>,
) {
  const key = operationKey(document.id, action)
  if (hasDocumentOperation(document.id) || !operationGuard.acquire(key)) return
  try {
    const actionMap = {
      reindex: reindexCustomerServiceKnowledgeDocument,
      enable: enableCustomerServiceKnowledgeDocument,
      disable: disableCustomerServiceKnowledgeDocument,
    }
    const response = await actionMap[action](document.id)
    if (!isSuccessCode(response.code)) throw new Error(response.message || '操作失败')
    if (disposed) return
    message.success(
      action === 'disable' ? '文档已停用' : action === 'enable' ? '文档已启用' : '重试任务已提交',
    )
    await loadDocuments()
  } catch {
    if (!disposed) message.error('操作失败，请稍后重试')
  } finally {
    operationGuard.release(key)
  }
}

function confirmDelete(document: CustomerServiceKnowledgeDocument) {
  const key = operationKey(document.id, 'delete')
  const confirmationKey = 'destructive-confirmation'
  const guardKeys = [confirmationKey, key]
  if (hasDocumentOperation(document.id) || !operationGuard.acquireAll(guardKeys)) return
  let releaseModal: () => void = () => undefined
  const handle = Modal.confirm({
    title: '确认删除该知识文档？',
    content: `“${document.name || '未命名文档'}”删除后无法恢复，并会异步清理对应索引。`,
    okText: '确认删除',
    cancelText: '取消',
    okType: 'danger',
    async onOk() {
      if (disposed || !operationGuard.has(confirmationKey) || !operationGuard.has(key)) {
        releaseModal()
        return
      }
      try {
        const response = await deleteCustomerServiceKnowledgeDocument(document.id)
        if (!isSuccessCode(response.code)) throw new Error(response.message || '删除失败')
        if (disposed) return
        message.success('文档删除任务已提交')
        await loadDocuments()
      } catch {
        if (!disposed) message.error('删除失败，请稍后重试')
      } finally {
        releaseModal()
      }
    },
    onCancel() {
      releaseModal()
    },
  })
  releaseModal = modalRegistry.register(handle, () => operationGuard.releaseAll(guardKeys))
}

async function openTasks(document: CustomerServiceKnowledgeDocument) {
  const key = `tasks:${document.id}`
  if (!operationGuard.acquire(key)) return
  activeTasksKey = key
  selectedTaskDocumentId.value = document.id
  tasksOpen.value = true
  tasks.value = []
  tasksError.value = ''
  try {
    await tasksController.run({ documentId: document.id })
  } finally {
    operationGuard.release(key)
    if (activeTasksKey === key) activeTasksKey = ''
  }
}

function handleTasksClose() {
  selectedTaskDocumentId.value = null
  tasksController.cancel()
  if (activeTasksKey) {
    operationGuard.release(activeTasksKey)
    activeTasksKey = ''
  }
}

function confirmRebuild() {
  const key = 'rebuild'
  const confirmationKey = 'destructive-confirmation'
  const guardKeys = [confirmationKey, key]
  if (!operationGuard.acquireAll(guardKeys)) return
  let releaseModal: () => void = () => undefined
  const handle = Modal.confirm({
    title: '确认全量重建客服知识库？',
    content: '该操作会创建全量重建任务，期间检索结果可能短暂延迟更新。',
    okText: '确认重建',
    cancelText: '取消',
    okType: 'danger',
    async onOk() {
      if (disposed || !operationGuard.has(confirmationKey) || !operationGuard.has(key)) {
        releaseModal()
        return
      }
      try {
        const response = await rebuildCustomerServiceKnowledge()
        if (!isSuccessCode(response.code)) throw new Error(response.message || '重建提交失败')
        if (disposed) return
        message.success('全量重建任务已提交')
        await loadDocuments()
      } catch {
        if (!disposed) message.error('全量重建提交失败，请稍后重试')
      } finally {
        releaseModal()
      }
    },
    onCancel() {
      releaseModal()
    },
  })
  releaseModal = modalRegistry.register(handle, () => operationGuard.releaseAll(guardKeys))
}

async function refreshProgress() {
  if (disposed) return
  currentTime.value = Date.now()
  if (
    !listLoading.value &&
    !tasksLoading.value &&
    !uploading.value &&
    document.visibilityState === 'visible'
  ) {
    backgroundRefresh = true
    try {
      await loadDocuments()
      if (!disposed && tasksOpen.value && selectedTaskDocumentId.value !== null) {
        await tasksController.run({ documentId: selectedTaskDocumentId.value })
      }
    } finally {
      backgroundRefresh = false
    }
  }
  if (!disposed) refreshTimer = setTimeout(() => void refreshProgress(), 5000)
}

onBeforeUnmount(() => {
  disposed = true
  if (refreshTimer) clearTimeout(refreshTimer)
  listController.dispose()
  healthController.dispose()
  uploadController.dispose()
  tasksController.dispose()
  modalRegistry.dispose()
  operationGuard.dispose()
  clearSelectedFile()
})
void loadDocuments()
refreshTimer = setTimeout(() => void refreshProgress(), 5000)
</script>
