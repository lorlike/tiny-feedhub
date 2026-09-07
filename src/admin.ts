/**
 * 内置管理页：单文件、零依赖，展示 registry 中已装配的路由。
 * 数据来自 GET /api/routes（ACCESS_KEY 鉴权），页面逻辑见底部脚本。
 */
export function adminHtml(): string {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>tiny-feedhub · 路由管理</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 24px; font: 14px/1.6 system-ui, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; background: #0f1115; color: #e6e8ee; }
  h1 { font-size: 20px; margin: 0 0 4px; }
  .sub { color: #8b93a7; font-size: 12px; margin-bottom: 20px; }
  .keyline { display: flex; gap: 8px; margin-bottom: 16px; }
  input { flex: 0 1 360px; padding: 8px 10px; border-radius: 8px; border: 1px solid #2a2f3a; background: #161a22; color: inherit; }
  button { padding: 8px 14px; border-radius: 8px; border: 1px solid #2a2f3a; background: #1d2330; color: inherit; cursor: pointer; }
  button:hover { background: #232a3a; }
  .status { margin: 10px 0 18px; font-size: 13px; color: #8b93a7; }
  .status b { color: #7cc4ff; font-weight: 600; }
  .err { color: #ff8a80; margin: 8px 0; white-space: pre-wrap; }
  table { border-collapse: collapse; width: 100%; background: #141821; border-radius: 10px; overflow: hidden; }
  th, td { padding: 10px 12px; text-align: left; border-bottom: 1px solid #202634; vertical-align: top; }
  th { color: #8b93a7; font-weight: 600; font-size: 12px; background: #171c27; }
  tr:last-child td { border-bottom: none; }
  code { background: #1b2130; padding: 2px 6px; border-radius: 6px; font-size: 12.5px; }
  .ok { color: #7ee2a8; } .bad { color: #ff8a80; } .muted { color: #8b93a7; }
</style>
</head>
<body>
<h1>tiny-feedhub 路由管理</h1>
<div class="sub">已装配路由来自 src/routes/index.ts（registry），本页实时读取，无独立配置源。</div>
<div class="keyline">
  <input id="key" type="password" placeholder="ACCESS_KEY">
  <button id="save">保存并加载</button>
</div>
<div class="status" id="status">未加载</div>
<div class="err" id="err"></div>
<table id="tbl" hidden>
  <thead><tr><th>名称</th><th>路径</th><th>TTL</th><th>凭证</th><th>渲染</th><th>vars</th></tr></thead>
  <tbody></tbody>
</table>
<script>
(() => {
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const keyInput = document.getElementById('key');
  const status = document.getElementById('status');
  const err = document.getElementById('err');
  const tbl = document.getElementById('tbl');
  const tbody = tbl.querySelector('tbody');
  keyInput.value = localStorage.getItem('tiny-feedhub-key') ?? '';

  const load = async () => {
    err.textContent = '';
    status.textContent = '加载中…';
    const key = keyInput.value.trim();
    if (key) localStorage.setItem('tiny-feedhub-key', key);
    try {
      const res = await fetch('/api/routes' + (key ? '?key=' + encodeURIComponent(key) : ''));
      if (res.status === 403) {
        localStorage.removeItem('tiny-feedhub-key');
        err.textContent = 'ACCESS_KEY 不正确（或未填写）。';
        status.textContent = '加载失败';
        return;
      }
      const data = await res.json();
      status.innerHTML =
        '渲染器: <b>' + esc(data.system.renderer ?? '未配置（直连路径）') + '</b>' +
        '　·　KV: <b>' + (data.system.kv ? '可用' : '不可用') + '</b>' +
        '　·　路由数: <b>' + data.routes.length + '</b>';
      tbody.innerHTML = data.routes.map((r) =>
        '<tr>' +
        '<td><code>' + esc(r.name) + '</code></td>' +
        '<td><code>' + esc(r.path) + '</code></td>' +
        '<td>' + r.ttl + 's</td>' +
        '<td>' + (r.missingSecrets.length
          ? '<span class="bad">缺失 ' + esc(r.missingSecrets.join(', ')) + '</span>'
          : (r.needSecrets.length ? '<span class="ok">已配置</span>' : '<span class="muted">无需</span>')) + '</td>' +
        '<td>' + (r.needRender
          ? (data.system.renderer ? '<span class="ok">需要 · 就绪</span>' : '<span class="bad">需要 · 渲染器未配置</span>')
          : '<span class="muted">否</span>') + '</td>' +
        '<td class="muted">' + (r.vars ? esc(JSON.stringify(r.vars)) : '—') + '</td>' +
        '</tr>').join('');
      tbl.hidden = false;
      status.className = 'status';
    } catch (e) {
      err.textContent = String(e);
      status.textContent = '加载失败';
    }
  };

  document.getElementById('save').onclick = load;
  keyInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') load(); });
  if (keyInput.value) load();
})();
</script>
</body>
</html>`
}
