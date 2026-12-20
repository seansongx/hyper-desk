import {defineConfig} from '@playwright/test'
export default defineConfig({
  webServer: {
    command: 'npm run dev',
    url: 'http://localhost:1420',
    timeout: 60000,
    reuseExistingServer: process.env.REUSE_VITE === '1',
  },
  use:{channel:'msedge',baseURL:'http://localhost:1420',viewport:{width:1180,height:800}}
})
