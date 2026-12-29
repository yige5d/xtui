// cloud.js — 云端版本配置（GraphQL，公开只读、CORS 开放、无需登录）。
// 见 docs/adr/0001、docs/adr/0002：浏览器直连；固定请求 isOverseas=true 档。

export const CLOUD_ENDPOINT = 'https://lcen.xiaote.net/api/graphql/';

const DASHBOARD_VERSION_QUERY = `query($isOverseas: Boolean = false, $isStage: Boolean = false) {
  tool {
    dashboardVersionNum(isOverseas: $isOverseas, isStage: $isStage)
    dashboardVersionConf(isOverseas: $isOverseas, isStage: $isStage)
  }
}`;

const VARIABLES = { isOverseas: true, isStage: false };

export async function fetchCloudVersions({ signal } = {}) {
  const res = await fetch(CLOUD_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: DASHBOARD_VERSION_QUERY, variables: VARIABLES }),
    signal,
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);

  const json = await res.json();
  if (Array.isArray(json?.errors) && json.errors.length) {
    throw new Error(json.errors[0]?.message || 'GraphQL error');
  }

  const tool = json?.data?.tool;
  if (!tool || !tool.dashboardVersionConf || typeof tool.dashboardVersionConf !== 'object') {
    throw new Error('云端返回的版本配置无效');
  }

  return {
    versionNum: tool.dashboardVersionNum || '',
    conf: tool.dashboardVersionConf,
  };
}

/** 取某个 Dial Variant 的 Cloud Version Config；没有返回 null */
export function dialConfigFor(conf, variant) {
  const c = conf && conf[variant];
  if (!c || typeof c !== 'object') return null;
  return {
    latest: String(c.latest ?? ''),
    content: Array.isArray(c.content) ? c.content.filter(Boolean).map(String) : [],
    downloadUrl: typeof c.download_url === 'string' ? c.download_url : '',
  };
}
