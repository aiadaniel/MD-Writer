import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";

// @ts-expect-error process is a nodejs global
const host = process.env.TAURI_DEV_HOST;

// https://vite.dev/config/
export default defineConfig(async () => ({
  plugins: [vue()],

  // 关闭自动清空 dist: 在 WorkBuddy 的 sandbox 环境下, `vite build` 清空 outDir
  // (dist 旧文件 >50 个) 会被 safe-delete 批量删除护栏拦截, 导致前端构建失败、
  // 进而 tauri build 整体中断。dist 为 gitignored 的构建产物, 残留旧 hash 文件无害。
  build: {
    emptyOutDir: false,
    // mermaid / highlight / katex 等重型库已通过 manualChunks 拆成独立 chunk，
    // 且只在导出 / 公式渲染等按需场景加载，不进入启动入口；提高阈值避免误报。
    chunkSizeWarningLimit: 3500,
    // mermaid 等第三方库单文件体积较大且无法进一步 tree-shake，无需逐次提示。
    rolldownOptions: {
      checks: {
        pluginTimings: false,
      },
    },
    // 图床模块（store + S3 签名服务）显式钉进独立 chunk：默认分包启发式
    // 会把 imagebedConfig store 合进入口 chunk，主 bundle 随之膨胀，拖慢
    // App 启动与设置首开。它们只在拖入图片/打开图床设置时按需加载。
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('stores/imagebedConfig') || id.includes('services/tauri/imagebed')) {
            return 'imagebed';
          }
          // 重型第三方库拆成独立 chunk，避免进入启动入口 bundle 拖慢首屏。
          // 这些库只在导出 / 代码高亮 / 公式渲染等按需场景使用。
          if (id.includes('highlight.js') || id.includes('lowlight')) {
            return 'highlight';
          }
          if (id.includes('katex')) {
            return 'katex';
          }
          if (id.includes('mermaid')) {
            return 'mermaid';
          }
          if (id.includes('html2canvas')) {
            return 'html2canvas';
          }
          if (id.includes('markdown-it') || id.includes('markdown-it-')) {
            return 'markdown-it';
          }
          if (id.includes('fflate')) {
            return 'fflate';
          }
        },
      },
    },
  },

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      // 3. tell Vite to ignore watching `src-tauri`
      ignored: ["**/src-tauri/**"],
    },
  },
}));
