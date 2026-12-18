import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

const resolvePath = (path: string): string => fileURLToPath(new URL(path, import.meta.url))

const alias = {
  '@': resolvePath('./src/renderer/src'),
  '@shared': resolvePath('./src/shared'),
  '@sdk': resolvePath('../../packages/plugin-sdk/src/index.ts'),
  '@qizuo/plugin-sdk': resolvePath('../../packages/plugin-sdk/src/index.ts'),
  '@qizuo/ui': resolvePath('../../packages/ui/src/index.ts')
}

export default defineConfig({
  resolve: { alias },
  test: {
    projects: [
      {
        resolve: { alias },
        test: {
          name: 'node',
          environment: 'node',
          include: ['src/main/**/*.test.ts', 'src/shared/**/*.test.ts', 'src/mcp/**/*.test.ts']
        }
      },
      {
        resolve: { alias },
        test: {
          name: 'dom',
          environment: 'happy-dom',
          include: ['src/renderer/src/**/*.test.ts']
        }
      }
    ]
  }
})
