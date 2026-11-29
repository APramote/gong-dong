import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { execSync } from 'node:child_process'

/**
 * ข้อมูลรุ่นของแอป: เวลาที่ build และรหัส commit ฝังไว้ในแอป และเขียนเป็น version.json ข้างแอปด้วย
 * หน้าตั้งค่าเทียบสองค่านี้เพื่อบอกว่าเครื่องนี้ใช้รุ่นล่าสุดหรือยัง
 */
const commit = (() => {
  if (process.env.GITHUB_SHA) return process.env.GITHUB_SHA.slice(0, 7)
  try {
    return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()
  } catch {
    return 'dev'
  }
})()
const BUILD = { time: new Date().toISOString(), commit }
const versionFile = {
  name: 'gong-dong-version',
  apply: 'build' as const,
  generateBundle(this: { emitFile: (f: { type: 'asset'; fileName: string; source: string }) => void }) {
    this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify(BUILD) })
  },
}

/**
 * นโยบายความปลอดภัยของเนื้อหา (ใส่เฉพาะตอน build เพราะ dev server ใช้สคริปต์แบบ inline)
 * อนุญาตให้ติดต่อเฉพาะ AI และแหล่งข้อมูลหนังสือที่แอปใช้
 */
const CSP = [
  "default-src 'self'",
  // สคริปต์เข้าสู่ระบบของ Google โหลดเมื่อแตะปุ่มเข้าสู่ระบบ หรือล่วงหน้าสำหรับผู้ที่เชื่อม Google ไว้แล้ว
  "script-src 'self' https://accounts.google.com/gsi/client",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "connect-src 'self' blob: https://generativelanguage.googleapis.com https://api.anthropic.com https://www.googleapis.com https://oauth2.googleapis.com https://openlibrary.org",
  "worker-src 'self'",
  "font-src 'self'",
  "object-src 'none'",
  "frame-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
].join('; ')

const csp = {
  name: 'gong-dong-csp',
  apply: 'build' as const,
  transformIndexHtml: (html: string) =>
    html.replace('<head>', `<head>\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`),
}

export default defineConfig({
  // เส้นทางสัมพัทธ์ เพื่อให้โฮสต์ใต้โฟลเดอร์ย่อย (เช่น GitHub Pages) ได้
  base: './',
  define: { __BUILD__: JSON.stringify(BUILD) },
  plugins: [
    react(),
    csp,
    versionFile,
    VitePWA({
      // ถามผู้ใช้ก่อนอัปเดต และไม่ลบไฟล์ของเวอร์ชันเดิมระหว่างที่หน้าเก่ายังเปิดอยู่
      registerType: 'prompt',
      includeAssets: ['icon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'กองดอง',
        short_name: 'กองดอง',
        description: 'จัดการหนังสือสำหรับนักอ่านและนักสะสม',
        lang: 'th',
        display: 'standalone',
        start_url: '.',
        theme_color: '#f5f0e6',
        background_color: '#f5f0e6',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
    }),
  ],
  test: { environment: 'node' },
})
