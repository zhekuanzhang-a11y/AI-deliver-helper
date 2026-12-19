# 部署与分享指南

目标：让「网页应用」和「产品介绍」都成为任何人可点开的 HTTPS 链接。

- 应用：<https://你的域名/>
- 产品介绍：<https://你的域名/intro.html>

项目已内置生产启动入口：`server/prod.mjs`（静态资源 + `/api/interpret`、`/api/rank`、流式 SSE 代理全部同一个 Node 进程），构建时会把 `docs/product-intro.html` 复制为 `build/intro.html`。

## 一、最快：本机 + 临时公网隧道（无需注册云账号）

适合面试提交 / 临时给面试官看；**电脑必须保持开机和命令运行**，链接是临时的。

```bash
cd C:\Users\admin\Desktop\nocode

# 1) 构建并启动生产服务（读取 .env 中的 OPENCODE_API_KEY）
npm install
npm run build
npm start          # http://localhost:8080/ 和 /intro.html

# 2) 另开一个终端，把 8080 映射成公网 HTTPS 链接
# 方式 A：Cloudflare 快速隧道（推荐，无需登录）
#   先安装 cloudflared：https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/
cloudflared tunnel --url http://localhost:8080
#    终端会输出 https://xxxx.trycloudflare.com

# 方式 B：localtunnel（走 npm，无登录）
npx localtunnel --port 8080
#    输出 https://xxxx.loca.lt
```

拿到公网域名后：

- 应用：`https://xxxx.trycloudflare.com/`
- 产品介绍：`https://xxxx.trycloudflare.com/intro.html`（页面里的「打开 Demo」会自动指向同域应用）

> 注意：隧道期间 API Key 由你的电脑发出请求，链接被访问会消耗你的额度；演示前可临时换一个限额低的 Key，演示后轮换。

## 二、推荐：托管到 Render（免费 Node Web Service，长期链接）

已提供 `render.yaml`，步骤：

1. 把项目推到 GitHub（`.env` 已被 `.gitignore` 忽略，不会上传）。
2. 打开 <https://render.com> → **New → Web Service** → 连接该仓库。
3. Render 会识别 `render.yaml`；如手动填写：
   - Runtime：Node
   - Build Command：`npm install && npm run build`
   - Start Command：`npm start`
4. 在 Environment Variables 里配置：
   - `OPENCODE_API_KEY` = 你的 Key（**不要写进代码/仓库**）
   - `LLM_BASE_URL` = `https://opencode.ai/inference/go/openai/v1`
   - `LLM_MODEL` = `deepseek-v4.1-flash-fast`
5. Deploy 完成后得到 `https://<service>.onrender.com/`，产品介绍在 `/intro.html`。

说明：Render 免费实例闲置会休眠，首次打开冷启动约 30–60 秒；演示前先访问一次唤醒。

## 三、其他可选托管

| 平台 | 做法 | 注意 |
|---|---|---|
| Railway | 新建项目 → Deploy from GitHub → 设置上面 3 个环境变量 | 自动识别 `npm start`；有试用额度 |
| Fly.io / VPS | 装 Node 18+，`npm install && npm run build`，用 `pm2 start server/prod.mjs` / systemd 守护，再用 Nginx/Caddy 反代 + HTTPS | 需要服务器与域名；最可控 |
| 纯静态托管（GitHub Pages / OSS / Netlify 静态） | 只能托管 `build/` 静态资源 | **不可直接用模型 Key**（前端会泄露 Key）；只能作为规则兜底 Demo，或另写 Serverless Function 代理 `/api/*` |
| Vercel / Netlify Functions | 静态前端 + Serverless API 代理模型 | 需把 `server/llmProxy.js` 的两条流式接口改成对应平台函数；适合后续工程化 |

## 四、公网 Demo 的安全与额度检查清单

- [ ] Key 只放平台环境变量 / `.env`，`.env` 不入库；检查 `build/assets/*.js` 不含 Key。
- [ ] 不配置 key 也能打开（自动走规则解析 + 本地推荐值兜底），但 AI 解析与模型推荐值不可用。
- [ ] 设置模型平台用量上限 / 余额告警；公网链接建议加简单限流（如按 IP 每分钟 N 次）。
- [ ] 演示后如需收回访问：停掉隧道或删除 Render 服务，并轮换 Key。
- [ ] 应用数据都在用户浏览器 `localStorage`（v5 key），无登录、无服务端数据库；「调试」里可一键清空缓存。
- [ ] 自定义域名 + HTTPS：Render/Railway 自带 HTTPS；VPS 用 Caddy/Nginx 申请证书即可。

## 五、本地验证过的地址

```bash
npm run build      # 生成 build/ 并复制 build/intro.html
npm start          # http://localhost:8080/  /  /intro.html  /api/health
```

`server/prod.mjs` 支持 `PORT` 环境变量；平台会注入端口，无需改代码。
