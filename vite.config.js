// Vite 配置：把项目根目录的 draco/ 解码器原样复制到 dist/draco/
// 这样开发服务器、纯静态预览、打包后的 dist 都能用同一个相对路径 ./draco/ 加载解码器
import { defineConfig } from 'vite';
import fs from 'node:fs';
import path from 'node:path';

export default defineConfig({
  publicDir: false,
  plugins: [
    {
      name: 'copy-draco-decoder',
      writeBundle() {
        const from = path.resolve('draco');
        const to = path.resolve('dist/draco');
        if (fs.existsSync(from)) {
          fs.mkdirSync(to, { recursive: true });
          for (const name of fs.readdirSync(from)) {
            fs.copyFileSync(path.join(from, name), path.join(to, name));
          }
          console.log('[vite] copied draco decoder -> dist/draco');
          if (fs.existsSync('vercel.json')) fs.copyFileSync('vercel.json', path.join(path.resolve('dist'), 'vercel.json'));
        }
      }
    }
  ]
});
