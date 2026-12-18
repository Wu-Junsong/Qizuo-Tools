// 字体（vfonts）与设计 token：导入 @qizuo/ui 即生效，desktop / web 共用
import 'vfonts/Lato.css'
import 'vfonts/FiraCode.css'
import './styles/tokens.css'

// 统一 re-export Naive UI，应用只需依赖 @qizuo/ui，不直接依赖 naive-ui / vfonts / xicons
export * from 'naive-ui'

export * from './theme'
export * from './feedback'
export * from './icons'
