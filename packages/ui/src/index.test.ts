import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import { darkTheme } from 'naive-ui'
import QzUiProvider from './components/QzUiProvider.vue'
import {
  ExtensionPuzzleOutline,
  FONT_FAMILY,
  FONT_FAMILY_MONO,
  SearchOutline,
  isFeedbackDark,
  naiveThemeFor,
  resolveIcon,
  themeOverrides
} from './index'

describe('@qizuo/ui 主题与图标', () => {
  it('naiveThemeFor：dark → darkTheme，light → null', () => {
    expect(naiveThemeFor(true)).toBe(darkTheme)
    expect(naiveThemeFor(false)).toBeNull()
  })

  it('themeOverrides 使用品牌主色与 vfonts 字体', () => {
    expect(themeOverrides.common?.primaryColor).toBe('#0A84FF')
    expect(FONT_FAMILY).toContain('Lato')
    expect(FONT_FAMILY_MONO).toContain('Fira Code')
    expect(themeOverrides.common?.fontFamily).toBe(FONT_FAMILY)
  })

  it('resolveIcon 映射内置图标，未知名称回退拼图图标', () => {
    expect(resolveIcon('search')).toBe(SearchOutline)
    expect(resolveIcon('braces')).toBeDefined()
    expect(resolveIcon('not-exist-icon')).toBe(ExtensionPuzzleOutline)
  })

  it('QzUiProvider 渲染插槽并同步离散反馈主题', async () => {
    const Child = defineComponent({
      setup() {
        return () => h('div', { class: 'probe-child' }, 'ok')
      }
    })
    const wrapper = mount(QzUiProvider, {
      props: { dark: true },
      slots: { default: () => h(Child) }
    })
    expect(wrapper.find('.probe-child').text()).toBe('ok')
    expect(isFeedbackDark()).toBe(true)
    await wrapper.setProps({ dark: false })
    expect(isFeedbackDark()).toBe(false)
  })
})
