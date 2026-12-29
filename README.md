# xtui — XIAOTE 圆形表盘升级

从 XiaoteBox app 里单独抽出来的「圆形表盘升级」网页：手机或桌面浏览器连上小特盒子（Web Bluetooth），
读出 **Dial Version**，和云端 **Cloud Version Config** 比对；有更新就引导下载 **Dial UI Firmware**
（`update.bin`）手动安装。

纯静态站点，零构建、无后端；`index.html` + CSS + ES modules。

## 跑起来

```bash
# 桌面调试（http://127.0.0.1 也算安全上下文）
python3 serve.py                    # http://127.0.0.1:8100/

# 手机实测（Web Bluetooth 必须 HTTPS；首次会生成自签证书）
python3 serve.py --https            # https://<局域网IP>:8444/
```

手机打开时证书警告点「高级 → 继续访问」。浏览器要求：

- Android：Chrome / Edge（支持 Web Bluetooth）
- 桌面：Chrome / Edge
- iOS：Safari 不支持 Web Bluetooth，用 **Bluefy** 浏览器打开

## 演示模式（不需要真机）

URL 加 `?mock=1` 会启用模拟盒子：不碰蓝牙，但走同一套协议帧（`BoxSession`）和真实云端配置。

| URL | 状态 |
| --- | --- |
| `/?mock=1` | 可更新（默认） |
| `/?mock=latest` | 当前已是最新版 |
| `/?mock=nodial` | 表盘无应答 → 未检测到圆形表盘 |
| `/?mock=legacy` | 只有旧表盘协议应答 |
| `/?mock=cloudfail` | 云端版本配置请求失败 |

## 流程

1. **连接**：`navigator.bluetooth.requestDevice`（设备名以 `XiaoteBox` 开头）→ GATT 连上 DATA 服务
   （`3fc5b87c-…`），写特征 `b4a0`、通知特征 `b5c2`。已授权过的设备可用 `getDevices()` 一键重连。
2. **查表盘版本**：新旧表盘协议并发写、谁先回包用谁——新协议写 `0xB0/0x04` 等 `0xB0/0x05`；
   旧协议经 `0xFE` 隧道、`dataType=135`。3 次尝试，每次 3 秒超时。
3. **云端比对**：`POST https://lcen.xiaote.net/api/graphql/` 取 `tool.dashboardVersionConf`
   （固定 `isOverseas: true`，见 [ADR 0002](docs/adr/0002-overseas-version-config.md)）。
   版本串含 `HUAR` → 华锐（A 档），含 `HANC` → 瀚彩（B 档），其余按华锐；
   `latest.trim() !== 当前版本.trim()` 即需更新。
4. **更新弹层**：说明 +「下载圆形表盘 UI 固件」。下载带进度（流式读 `Content-Length`），完成后另存
   `update.bin`，支持 Web Share 的浏览器多给一个「分享文件」。
5. 安装是手动的：本站不通过 BLE 推固件，也不提供教程视频。

## 无盒子下载（No-Box Download）

盒子不在身边时：未连接状态点「盒子不在身边？直接下载固件」→ 选择自己的表盘档位：

- **华锐**（A 档，版本串含 `HUAR`）→ `dashboardVersionConf.A`
- **瀚彩**（B 档，版本串含 `HANC`）→ `dashboardVersionConf.B`

选完显示该档的「最新版本 + 更新说明」，点「更新」走同一个 `XIAOTE BOX DIAL` 弹层下载 `update.bin`。
因为不知道当前版本，不做更新比较、也不显示「已是最新」。浏览器不支持 Web Bluetooth 时同样可用；
连上盒子后入口自动隐藏，断开后重新出现。

## 目录

```
index.html          页面骨架
css/style.css       深色 + 橙（#FF4D00），含 reduced-motion / transparency / contrast 降级
js/protocol.js      帧编解码（55 AA cmd sub len payload sum）、表盘版本命令、Variant / Upgrade 判定
js/box.js           BoxSession：帧收发、新旧协议竞速 + 重试、写队列
js/web-ble.js       Web Bluetooth 传输层（真实 128-bit UUID、GATT、通知）
js/mock.js          ?mock=1 的模拟盒子
js/cloud.js         云端 GraphQL 版本配置
js/download.js      流式下载 + 另存 update.bin
js/spring.js        spring（damping ratio + response）、动量投影、橡皮筋
js/sheet.js         可拖拽 / 可中断的底部弹层
js/dial-art.js      表盘刻度与进度弧绘制
js/update-flow.js   更新弹层内的下载 / 进度 / 完成 / 分享流程
js/app.js           界面状态机与交互接线
serve.py            本地 HTTP/HTTPS 静态服务器（--https 自签证书，拒绝访问 .git 与 certs）
tests/              Node 单测（协议帧 / 会话 / 弹簧）
GLOSSARY.md         领域术语表
docs/adr/           架构决策记录
```

## 测试

```bash
node --test tests/     # 或 npm test
```

协议帧的测试向量对照 XiaoteBox 小程序 `pages/bluetoothBox/xiaoteBox.js` 与 `xiaoteBoxDial.js` 的实现逐字节算出：

- 新协议查询：`55 AA B0 04 00 00 B3`
- 旧协议查询：`55 AA FE 00 00 06 2E 87 02 00 00 76 30`

## 已知边界

- 未在真机上实测（BLE 链路按小程序源码实现，协议层有单测 + `?mock=1` 全流程演示）。
- 云端 `isOverseas: false` 档目前返回占位 `{"a": 1}`，站点固定请求 `true` 档。
- 不支持 Web Bluetooth 的浏览器无法连接小特盒子，只显示提示；「盒子不在身边？直接下载固件」的无盒子下载不受影响，仍可用。
