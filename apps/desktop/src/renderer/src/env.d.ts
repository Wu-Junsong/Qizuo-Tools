/// <reference types="vite/client" />

import type { QizuoApi } from '@qizuo/plugin-sdk'

declare module '*.vue' {
  import type { DefineComponent } from 'vue'

  const component: DefineComponent<Record<string, never>, Record<string, never>, unknown>
  export default component
}

declare global {
  interface Window {
    qizuo?: QizuoApi
  }
}
