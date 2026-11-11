<template>
  <div class="property-editor" aria-label="选中元素属性修改">
    <div class="property-editor__heading">
      <strong>修改选中元素</strong>
      <span>每次调整一个属性</span>
    </div>
    <div class="property-editor__controls">
      <a-select v-model:value="property" aria-label="修改属性" :disabled="disabled">
        <a-select-option v-for="(label, key) in EDIT_PROPERTY_LABELS" :key="key" :value="key">
          {{ label }}
        </a-select-option>
      </a-select>
      <div v-if="property === 'color' || property === 'backgroundColor'" class="color-control">
        <input v-model="color" type="color" aria-label="选择颜色" :disabled="disabled" />
        <a-input
          v-model:value="color"
          aria-label="六位颜色值"
          :maxlength="7"
          :disabled="disabled"
        />
      </div>
      <a-input-number
        v-else-if="property === 'fontSize'"
        v-model:value="fontSize"
        aria-label="字号（像素）"
        :min="1"
        :max="96"
        :precision="0"
        addon-after="px"
        :disabled="disabled"
      />
      <a-select v-else v-model:value="textAlign" aria-label="对齐方式" :disabled="disabled">
        <a-select-option value="left">左对齐</a-select-option>
        <a-select-option value="center">居中</a-select-option>
        <a-select-option value="right">右对齐</a-select-option>
      </a-select>
      <a-button type="primary" :disabled="disabled || !valid" @click="apply">应用修改</a-button>
    </div>
    <p>
      {{
        selector
          ? '提交后生成新版本，完成后更新预览。'
          : '此元素暂不支持属性修改，请选择其他元素或使用下方消息框。'
      }}
    </p>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import {
  EDIT_PROPERTY_LABELS,
  isStructuredEditIntent,
  type EditProperty,
  type StructuredEditIntent,
} from '@/utils/structuredEdit'

const props = defineProps<{ selector?: string; disabled?: boolean }>()
const emit = defineEmits<{ apply: [intent: StructuredEditIntent] }>()
const property = ref<EditProperty>('color')
const color = ref('#1677ff')
const fontSize = ref<number | null>(16)
const textAlign = ref('left')
const intent = computed<StructuredEditIntent>(() => ({
  version: '1',
  selector: props.selector ?? '',
  property: property.value,
  value:
    property.value === 'fontSize'
      ? `${fontSize.value}px`
      : property.value === 'textAlign'
        ? textAlign.value
        : color.value,
}))
const valid = computed(() => isStructuredEditIntent(intent.value))
watch(
  () => props.selector,
  () => {
    property.value = 'color'
    color.value = '#1677ff'
    fontSize.value = 16
    textAlign.value = 'left'
  },
)
const apply = () => {
  if (valid.value && !props.disabled) emit('apply', intent.value)
}
</script>

<style scoped>
.property-editor {
  padding: 14px;
  margin-bottom: 12px;
  border: 1px solid #dce8f4;
  border-radius: 12px;
  background: #f7faff;
}
.property-editor__heading {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 12px;
}
.property-editor__heading strong {
  color: #244464;
  font-size: 13px;
}
.property-editor__heading span,
.property-editor p {
  color: #708397;
  font-size: 12px;
}
.property-editor p {
  margin: 10px 0 0;
  line-height: 1.6;
}
.property-editor__controls {
  display: grid;
  grid-template-columns: minmax(100px, 1fr) minmax(110px, 1.2fr) auto;
  gap: 8px;
}
.color-control {
  display: flex;
  min-width: 0;
  gap: 6px;
}
.color-control input[type='color'] {
  width: 32px;
  height: 32px;
  flex: 0 0 32px;
  padding: 2px;
  background: white;
  border: 1px solid #d9d9d9;
  border-radius: 6px;
}
@media (max-width: 640px) {
  .property-editor__controls {
    grid-template-columns: 1fr 1fr;
  }
  .property-editor__controls > :last-child {
    grid-column: 1 / -1;
  }
}
</style>
