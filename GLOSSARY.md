# xtui

小特圆形表盘升级网站（XIAOTE BOX DIAL）的领域语言：用户用浏览器经 **Box** 读出 **Dial** 的版本，与 **Cloud Version Config** 比对，下载 **Dial UI Firmware** 后手动安装；**Box** 不在身边时也可由用户选 **Dial Variant** 直接下载（**No-Box Download**）。

## Language

**Dial（圆形表盘）**:
小特圆形表盘设备（XIAOTE 圆形仪表盘 / XIAOTE BOX DIAL）；本站唯一服务的对象，版本经 **Box** 读取，升级方式是 **Manual Install**。
_Avoid_: 仪表盘、圆形仪表盘、表盘

**Box（小特盒子）**:
车上的小特盒子（XIAOTE 超级模块）；浏览器经 BLE 连接它，由它代为查询 **Dial Version**。
_Avoid_: 模块、设备、XiaoteBox 盒子

**Dial Version**:
从 **Box** 读到的表盘固件版本串（如 `HUARN_20250612`）；用它判定 **Dial Variant** 与是否 **Upgrade Available**。
_Avoid_: 当前版本号、仪表盘版本

**Dial Variant**:
**Dial Version** 对应的固件分档，取值为 **华锐** 或 **瀚彩**；**Cloud Version Config** 按它分档给出最新版本。
_Avoid_: 型号、类型、版本类型

**华锐**:
**Dial** 的两个 **Dial Variant** 之一（云端配置键 `A`、版本串含 `HUAR`）；版本串两档都不含时也按华锐处理。
_Avoid_: A 档、HUAR 版

**瀚彩**:
**Dial** 的两个 **Dial Variant** 之一（云端配置键 `B`、版本串含 `HANC`）。
_Avoid_: B 档、HANC 版

**Cloud Version Config**:
云端 `dashboardVersionConf` 中某个 **Dial Variant** 的配置：`latest`（最新 **Dial Version**）、`content`（更新说明）与 `download_url`（**Dial UI Firmware** 地址）。
_Avoid_: 云端配置、版本配置表

**No-Box Download**:
不连 **Box** 的下载流程：用户自己选 **Dial Variant**，直接拿该档的最新 **Dial UI Firmware**（无从得知当前 **Dial Version**，所以不做 **Upgrade Available** 比较）。
_Avoid_: 离线下载、手动下载模式

**Upgrade Available**:
`latest` 与当前 **Dial Version** 去首尾空白后不相等。
_Avoid_: 有新版本、可升级

**Dial UI Firmware**:
从 `download_url` 下载的表盘 UI 固件文件，保存为 `update.bin`。
_Avoid_: 固件包、bin 文件

**Manual Install**:
用户拿到 **Dial UI Firmware** 后自行装进 **Dial**；本站只负责下载，不通过 BLE 推送固件，也不提供教程视频。
_Avoid_: 升级、刷机、OTA

**New Dial Protocol**:
新版表盘固件使用的直连指令协议；查询 **Dial Version** 时与 **Legacy Dial Protocol** 并发探测，谁先应答用谁。
_Avoid_: 新协议

**Legacy Dial Protocol**:
旧版表盘固件使用的隧道协议，表盘指令经盒子数据通道转发。
_Avoid_: 老协议、旧协议
