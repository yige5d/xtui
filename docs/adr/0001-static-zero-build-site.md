# 零构建静态站，浏览器直连云端接口

网站只做圆形表盘升级：BLE 走 Web Bluetooth，**Cloud Version Config** 由浏览器直接 `fetch` 请求 `https://lcen.xiaote.net/api/graphql/`，**Dial UI Firmware** 从 file CDN 直接下载。两个接口都允许任意来源（CORS `*`）且无需登录或密钥，所以不引入构建工具、框架或后端代理：纯 `index.html` + CSS + ES modules，放到任意 HTTPS 静态服务器即可运行。

## Considered Options

- Vite + React/TS：多一层构建与依赖，对一条单页流程换不来收益。
- 后端代理：可隐藏接口并兜底 CORS，但接口本身就是公开只读且 CORS 开放，代理只增加部署负担。

## Consequences

- Web Bluetooth 要求安全上下文，本地必须走 HTTPS 静态服务器（仓库附带脚本）。
