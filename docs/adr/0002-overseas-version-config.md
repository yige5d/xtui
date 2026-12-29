# 云端版本配置固定请求 isOverseas=true 档

`tool.dashboardVersionConf` 的 `isOverseas: false` 档目前只返回占位 `{"a": 1}`，拿不到任何版本；`isOverseas: true` 才返回实际的 A/B 表盘配置。站点不暴露地区开关，始终请求 `isOverseas: true`。

请求失败只提示重试，不内置写死的配置快照——快照会随时间过期，比一次可重试的失败更糟。

## Considered Options

- 地区开关（国内 / 海外）：国内档当前无数据，开关只会带来一个必然失败的分支。
- 内置配置快照兜底：离线可用，但会悄悄展示过时的 `latest` 与下载地址。
