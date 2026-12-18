import { fileURLToPath } from 'node:url'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import vue from '@vitejs/plugin-vue'

const resolvePath = (path: string): string => fileURLToPath(new URL(path, import.meta.url))
const sdkEntry = resolvePath('../../packages/plugin-sdk/src/index.ts')
const uiEntry = resolvePath('../../packages/ui/src/index.ts')
const uiProviderEntry = resolvePath('../../packages/ui/src/components/QzUiProvider.vue')
const alias = {
  '@shared': resolvePath('./src/shared'),
  '@sdk': sdkEntry,
  '@qizuo/plugin-sdk': sdkEntry
}

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    resolve: { alias },
    build: {
      rollupOptions: {
        external: ['node:sqlite']
      }
    }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    resolve: { alias }
  },
  renderer: {
    base: './',
    resolve: {
      alias: {
        ...alias,
        '@': resolvePath('./src/renderer/src'),
        '@qizuo/ui/provider': uiProviderEntry,
        '@qizuo/ui': uiEntry
      }
    },
    plugins: [vue()]
  }
})
