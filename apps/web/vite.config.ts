import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

const resolvePath = (path: string): string => fileURLToPath(new URL(path, import.meta.url))

// 后续 Web 端业务直接复用 @qizuo/ui（Naive UI + vfonts + xicons 已封装在共享包内）
export default defineConfig({
  plugins: [vue()],
  resolve: {
    alias: {
      '@qizuo/ui/provider': resolvePath('../../packages/ui/src/components/QzUiProvider.vue'),
      '@qizuo/ui': resolvePath('../../packages/ui/src/index.ts')
    }
  }
})
