import { defineTool } from '@qizuo/plugin-sdk'
import View from './View.vue'
import { manifest } from './manifest'

export default defineTool({ manifest, component: View })
