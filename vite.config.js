import { fileURLToPath, URL } from 'url';
import { defineConfig, loadEnv } from 'vite';
import { resolve } from 'path';
import react from '@vitejs/plugin-react';
import { llmProxyPlugin } from './server/llmProxy.js';

// 公开部署友好配置：不再依赖内网/私有脚手架插件，只保留 React + 服务端 LLM 代理
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const llmPlugin = llmProxyPlugin({
    apiKey: env.OPENCODE_API_KEY || env.DEEPSEEK_API_KEY || '',
    baseUrl: env.LLM_BASE_URL || 'https://opencode.ai/inference/go/openai/v1',
    model: env.LLM_MODEL || 'deepseek-v4.1-flash-fast',
  });

  return {
    server: {
      host: '::',
      port: 8080,
      hmr: {
        overlay: false,
      },
    },
    plugins: [react(), llmPlugin],
    build: {
      outDir: 'build',
    },
    resolve: {
      alias: [
        {
          find: '@',
          replacement: fileURLToPath(new URL('./src', import.meta.url)),
        },
        {
          find: 'lib',
          replacement: resolve(fileURLToPath(new URL('./lib', import.meta.url))),
        },
      ],
    },
  };
});
