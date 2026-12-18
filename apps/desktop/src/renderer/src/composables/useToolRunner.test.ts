import { describe, expect, it } from 'vitest'
import { KeepAlive, defineComponent, h, nextTick, onBeforeUnmount, type PropType } from 'vue'
import { mount } from '@vue/test-utils'
import {
  createEntry,
  entryName,
  pushLru,
  removePluginEntries,
  type RunnerEntry,
  type ToolLoader
} from './useToolRunner'

describe('pushLru / removePluginEntries', () => {
  it('去重、追加到末尾、超出上限裁掉最旧', () => {
    expect(pushLru([], 'a', 2)).toEqual(['a'])
    expect(pushLru(['a'], 'b', 2)).toEqual(['a', 'b'])
    expect(pushLru(['a', 'b'], 'c', 2)).toEqual(['b', 'c'])
    expect(pushLru(['a', 'b', 'c'], 'b', 2)).toEqual(['c', 'b'])
    expect(pushLru(['a', 'b'], 'c', 6)).toEqual(['a', 'b', 'c'])
  })

  it('移除某插件的全部 epoch 条目', () => {
    const names = ['tool:demo@1', 'tool:other@1', 'tool:demo@2']
    const { next, removed } = removePluginEntries(names, 'demo')
    expect(next).toEqual(['tool:other@1'])
    expect(removed).toEqual(['tool:demo@1', 'tool:demo@2'])
  })
})

describe('KeepAlive 包装组件 PoC（唯一 name + include 白名单）', () => {
  it('从 include 移除 name 后旧实例被销毁（onBeforeUnmount 触发），新 epoch 可重新挂载', async () => {
    let unmounted = 0
    let mounted = 0
    const Tool = defineComponent({
      name: 'PocTool',
      setup() {
        mounted += 1
        onBeforeUnmount(() => {
          unmounted += 1
        })
        return () => h('div', { class: 'poc-tool' }, '工具内容')
      }
    })
    const loader: ToolLoader = {
      kind: 'builtin',
      load: async () => ({ manifest: {} as never, component: Tool })
    }
    const errors: unknown[] = []
    const entry1 = createEntry({
      pluginId: 'demo',
      epoch: 1,
      loader,
      onError: (err) => errors.push(err)
    })
    expect(entry1.name).toBe('tool:demo@1')
    expect(entryName('demo', 1)).toBe('tool:demo@1')

    const Host = defineComponent({
      props: {
        alive: { type: Array as PropType<string[]>, required: true },
        entry: { type: Object as PropType<RunnerEntry | null>, default: null }
      },
      setup(props) {
        return () =>
          h(KeepAlive, { include: props.alive, max: 6 }, () =>
            props.entry ? [h(props.entry.component, { key: props.entry.name })] : []
          )
      }
    })

    const wrapper = mount(Host, {
      props: { alive: ['tool:demo@1'], entry: entry1 }
    })
    await nextTick()
    await nextTick()
    expect(wrapper.find('.poc-tool').exists()).toBe(true)
    expect(mounted).toBe(1)
    expect(unmounted).toBe(0)

    // ① 从 include 移除旧 name：Vue 3.5 会把当前活动实例标记为非缓存（pruneCacheEntry 不直接卸载 current）
    await wrapper.setProps({ alive: [] })
    await nextTick()
    await nextTick()
    expect(unmounted).toBe(0)

    // ② current 切换（restart 紧接着换新 epoch / evict 置空）：旧实例此时被真正销毁，onBeforeUnmount 触发
    await wrapper.setProps({ entry: null })
    await nextTick()
    await nextTick()
    expect(unmounted).toBe(1)
    expect(wrapper.find('.poc-tool').exists()).toBe(false)

    // ③ 新 epoch 新 name 重新挂载
    const entry2 = createEntry({
      pluginId: 'demo',
      epoch: 2,
      loader,
      onError: (err) => errors.push(err)
    })
    await wrapper.setProps({ alive: [entry2.name], entry: entry2 })
    await nextTick()
    await nextTick()
    expect(wrapper.find('.poc-tool').exists()).toBe(true)
    expect(mounted).toBe(2)
    expect(errors).toEqual([])

    wrapper.unmount()
  })

  it('切换工具时前一个工具保留缓存（失活不卸载）；超过 6 个按 LRU 淘汰', async () => {
    const unmountedNames: string[] = []
    const makeLoader = (label: string): ToolLoader => ({
      kind: 'builtin',
      load: async () => ({
        manifest: {} as never,
        component: defineComponent({
          name: `Poc-${label}`,
          setup() {
            onBeforeUnmount(() => {
              unmountedNames.push(label)
            })
            return () => h('div', { class: 'poc-tool' }, label)
          }
        })
      })
    })

    const entries = new Map<string, RunnerEntry>()
    let alive: string[] = []
    for (const id of ['t1', 't2', 't3', 't4', 't5', 't6', 't7']) {
      const entry = createEntry({ pluginId: id, epoch: 1, loader: makeLoader(id), onError: () => undefined })
      entries.set(id, entry)
      alive = pushLru(alive, entry.name, 6)
    }
    expect(alive).toHaveLength(6)
    expect(alive).not.toContain('tool:t1@1')

    const Host = defineComponent({
      props: {
        aliveNames: { type: Array as PropType<string[]>, required: true },
        current: { type: Object as PropType<RunnerEntry>, required: true }
      },
      setup(props) {
        return () =>
          h(KeepAlive, { include: props.aliveNames, max: 6 }, () => [
            h(props.current.component, { key: props.current.name })
          ])
      }
    })

    const wrapper = mount(Host, {
      props: { aliveNames: alive, current: entries.get('t2') as RunnerEntry }
    })
    await nextTick()
    await nextTick()
    expect(wrapper.find('.poc-tool').text()).toBe('t2')

    // 切换到 t3：t2 应保留缓存（不触发卸载）
    await wrapper.setProps({ current: entries.get('t3') as RunnerEntry })
    await nextTick()
    await nextTick()
    expect(wrapper.find('.poc-tool').text()).toBe('t3')
    expect(unmountedNames).toEqual([])

    wrapper.unmount()
  })
})
