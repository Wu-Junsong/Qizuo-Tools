<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { NAlert, NButton, NCheckbox, NEmpty, NInput } from '@qizuo/ui'
import { useToolContext } from '@/composables/useCapability'
import { confirmModal } from '@/services/confirm'
import { useToastStore } from '@/stores/toast'

interface TodoItem {
  id: string
  text: string
  done: boolean
  createdAt: number
}

const ctx = useToolContext()
const toast = useToastStore()

const items = ref<TodoItem[]>([])
const newText = ref('')
const storageError = ref('')
const loading = ref(true)

const remaining = computed(() => items.value.filter((i) => !i.done).length)

async function load(): Promise<void> {
  loading.value = true
  try {
    const saved = await ctx.storage.get<TodoItem[]>('items')
    items.value = Array.isArray(saved)
      ? saved.filter(
          (item): item is TodoItem =>
            typeof item === 'object' &&
            item !== null &&
            typeof (item as TodoItem).id === 'string' &&
            typeof (item as TodoItem).text === 'string'
        )
      : []
  } catch (err) {
    storageError.value = err instanceof Error ? err.message : '读取待办失败'
  } finally {
    loading.value = false
  }
}

async function persist(): Promise<boolean> {
  storageError.value = ''
  try {
    await ctx.storage.set('items', items.value)
    return true
  } catch (err) {
    storageError.value = err instanceof Error ? err.message : '保存失败'
    return false
  }
}

async function add(): Promise<void> {
  const text = newText.value.trim()
  if (!text) return
  const item: TodoItem = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    text,
    done: false,
    createdAt: Date.now()
  }
  const prev = items.value
  items.value = [item, ...items.value]
  newText.value = ''
  const ok = await persist()
  if (!ok) items.value = prev
}

async function toggle(item: TodoItem): Promise<void> {
  const prev = items.value
  items.value = items.value.map((i) => (i.id === item.id ? { ...i, done: !i.done } : i))
  const ok = await persist()
  if (!ok) items.value = prev
}

async function remove(item: TodoItem): Promise<void> {
  const prev = items.value
  items.value = items.value.filter((i) => i.id !== item.id)
  const ok = await persist()
  if (!ok) items.value = prev
}

async function clearAll(): Promise<void> {
  if (items.value.length === 0) return
  const ok = await confirmModal({
    title: '清空待办',
    message: '清空全部待办事项？此操作不可撤销',
    confirmText: '清空',
    danger: true
  })
  if (!ok) return
  try {
    await ctx.storage.clear()
    items.value = []
    storageError.value = ''
    toast.success('已清空待办')
  } catch (err) {
    storageError.value = err instanceof Error ? err.message : '清空失败'
  }
}

onMounted(() => {
  void load()
})
</script>

<template>
  <div class="todo-tool">
    <div class="todo-tool__bar">
      <n-input
        v-model:value="newText"
        placeholder="添加一条待办，按回车保存"
        aria-label="新待办内容"
        @keydown.enter.prevent="add"
      />
      <n-button type="primary" :disabled="!newText.trim()" @click="add">添加</n-button>
      <n-button quaternary :disabled="items.length === 0" @click="clearAll">清空</n-button>
    </div>

    <n-alert v-if="storageError" type="error" :bordered="false" :title="storageError" />
    <p v-if="!loading && items.length > 0" class="qz-hint">
      共 {{ items.length }} 条，未完成 {{ remaining }} 条（数据保存在本地数据库）
    </p>

    <n-empty
      v-if="!loading && items.length === 0"
      description="还没有待办事项"
    >
      <template #extra>
        <p class="qz-hint">在上方输入内容，按回车即可添加</p>
      </template>
    </n-empty>

    <ul v-else class="todo-tool__list">
      <li v-for="item in items" :key="item.id" class="todo-tool__item" :class="{ 'is-done': item.done }">
        <n-checkbox :checked="item.done" class="todo-tool__check" @update:checked="toggle(item)">
          <span class="todo-tool__text">{{ item.text }}</span>
        </n-checkbox>
        <n-button text size="tiny" @click="remove(item)">删除</n-button>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.todo-tool {
  display: flex;
  flex-direction: column;
  gap: var(--qz-s3);
}

.todo-tool__bar {
  display: flex;
  gap: var(--qz-s2);
}

.todo-tool__list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.todo-tool__item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--qz-s3);
  padding: 10px 12px;
  background: var(--qz-surface);
  border: 1px solid var(--qz-border);
  border-radius: var(--qz-r-sm);
}

.todo-tool__check {
  flex: 1;
  min-width: 0;
}

.todo-tool__text {
  font-size: var(--qz-fs-md);
  word-break: break-word;
}

.todo-tool__item.is-done .todo-tool__text {
  color: var(--qz-text-3);
  text-decoration: line-through;
}
</style>
