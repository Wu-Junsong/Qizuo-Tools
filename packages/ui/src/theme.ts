import { darkTheme, type GlobalTheme, type GlobalThemeOverrides } from 'naive-ui'

export const FONT_FAMILY =
  "Lato, -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Segoe UI', 'Microsoft YaHei', sans-serif"

export const FONT_FAMILY_MONO =
  "'Fira Code', 'SF Mono', 'Cascadia Mono', Consolas, 'Courier New', monospace"

/** 全局主题变量（浅/深共用；文字与边框色跟随 Naive 内置明暗主题） */
export const themeOverrides: GlobalThemeOverrides = {
  common: {
    fontFamily: FONT_FAMILY,
    fontFamilyMono: FONT_FAMILY_MONO,
    primaryColor: '#0A84FF',
    primaryColorHover: '#0071E3',
    primaryColorPressed: '#0060C0',
    primaryColorSuppl: '#0071E3',
    successColor: '#34C759',
    successColorHover: '#30B84F',
    successColorPressed: '#28A044',
    successColorSuppl: '#30B84F',
    warningColor: '#FF9F0A',
    warningColorHover: '#F09000',
    warningColorPressed: '#D98200',
    warningColorSuppl: '#F09000',
    errorColor: '#FF3B30',
    errorColorHover: '#E0352B',
    errorColorPressed: '#C72D24',
    errorColorSuppl: '#E0352B',
    infoColor: '#0A84FF',
    infoColorHover: '#0071E3',
    infoColorPressed: '#0060C0',
    infoColorSuppl: '#0071E3',
    borderRadius: '8px',
    borderRadiusSmall: '6px',
    fontSize: '14px',
    fontSizeMini: '12px',
    fontSizeTiny: '12px',
    fontSizeSmall: '13px',
    fontSizeMedium: '14px',
    fontSizeLarge: '15px',
    fontSizeHuge: '16px',
    heightMini: '22px',
    heightTiny: '26px',
    heightSmall: '30px',
    heightMedium: '36px',
    heightLarge: '40px',
    heightHuge: '44px'
  },
  Card: {
    borderRadius: '12px'
  },
  Button: {
    borderRadiusMedium: '8px',
    borderRadiusSmall: '8px',
    fontWeight: '500'
  },
  Input: {
    borderRadius: '8px'
  },
  Dialog: {
    borderRadius: '14px'
  },
  Tag: {
    borderRadius: '999px'
  }
}

/** 返回 Naive UI 主题对象：dark → 内置 darkTheme；light → null（默认浅色） */
export function naiveThemeFor(dark: boolean): GlobalTheme | null {
  return dark ? darkTheme : null
}
