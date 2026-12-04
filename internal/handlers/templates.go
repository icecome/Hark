package handlers

import "html/template"

// The onboarding and admin pages are plain server-rendered HTML on purpose.
//
// The React app is a bundle of hashed assets. If it fails to load — wrong build copied into the
// image, an aggressive proxy rewriting paths — an administrator who can only reach the React app
// is locked out of their own instance with no way back in. These pages depend on nothing.
//
// They are in Chinese because the product UI is: a first-run screen in a different language from
// the app behind it reads as a different product.

// setupTemplate covers both the sign-in-with-token step and the forced profile step; the data
// decides which half renders.
var setupTemplate = template.Must(template.New("setup").Parse(`<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{{.Title}}</title>
<style>
  :root {
    --canvas: #f7f7f7; --surface: #fff; --text: #0a0a0a; --text-2: #737373;
    --border: #ebebeb; --accent: #3b82f6; --danger: #dc2626;
    --radius-card: 16px; --radius-control: 10px;
    --shadow-card: 0 1px 2px rgb(0 0 0 / .06), 0 1px 3px rgb(0 0 0 / .1);
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --canvas: #121212; --surface: #262626; --text: #fafafa; --text-2: #737373;
      --border: #404040; --accent: #3b82f6;
      --shadow-card: 0 1px 2px rgb(0 0 0 / .2), 0 1px 3px rgb(0 0 0 / .3);
    }
  }
  * { box-sizing: border-box; }
  body {
    margin: 0; min-height: 100vh; display: grid; place-items: center;
    background: var(--canvas); color: var(--text);
    font: 15px/1.55 -apple-system, "Segoe UI", "Microsoft YaHei", system-ui, sans-serif;
  }
  .card {
    width: min(440px, calc(100vw - 32px)); background: var(--surface);
    border: 1px solid var(--border); border-radius: var(--radius-card);
    padding: 28px; box-shadow: var(--shadow-card);
  }
  h1 { margin: 0 0 6px; font-size: 22px; font-weight: 600; letter-spacing: -.01em; }
  .sub { margin: 0 0 22px; color: var(--text-2); font-size: 13.5px; }
  label { display: block; margin: 14px 0 6px; font-size: 13px; font-weight: 500; }
  .field-hint { margin: 6px 0 0; color: var(--text-2); font-size: 12.5px; }
  input {
    width: 100%; padding: 10px 12px; font: inherit; color: var(--text);
    background: var(--canvas); border: 1px solid var(--border);
    border-radius: var(--radius-control); outline: none;
  }
  input:focus { border-color: var(--accent); box-shadow: 0 0 0 3px rgb(59 130 246 / .18); }
  input[readonly] { color: var(--text-2); }
  button {
    width: 100%; margin-top: 22px; padding: 11px 16px; font: inherit; font-weight: 550;
    color: #fff; background: var(--accent); border: 0;
    border-radius: var(--radius-control); cursor: pointer;
  }
  button:disabled { opacity: .55; cursor: default; }
  /* The alternative credential is a second way in, not a second primary action: two accent buttons
   * stacked read as a choice of equal weight, which is exactly the ambiguity this page has to
   * remove. Same box, quieter fill. */
  button.secondary {
    color: var(--text); background: var(--canvas); border: 1px solid var(--border);
  }
  .msg { margin-top: 14px; padding: 10px 12px; border-radius: var(--radius-control); font-size: 13px; }
  .msg.err { background: rgb(220 38 38 / .1); color: var(--danger); }
  .msg.ok { background: rgb(59 130 246 / .1); color: var(--accent); }
  .hint { margin-top: 18px; color: var(--text-2); font-size: 12.5px; }
  /* The setup page has no navigation; a link here is always an escape hatch, so it carries the
   * accent the primary button uses rather than the browser's default visited-purple. */
  a { color: var(--accent); text-decoration: none; }
  a:hover { text-decoration: underline; }
  /* The alternative credential is a section of its own, separated from the form above it so the
   * two never read as one form with two submit buttons. */
  h2 {
    margin: 26px 0 0; padding-top: 20px; border-top: 1px solid var(--border);
    font-size: 15px; font-weight: 600; letter-spacing: -.005em;
  }
  h2 + .sub { margin-bottom: 0; }
  code {
    padding: 1px 5px; border-radius: 5px; background: var(--canvas);
    font: 12px ui-monospace, "Cascadia Mono", monospace;
  }
</style>
</head>
<body>
<div class="card">
{{if .NeedsSetup}}
  <h1>完善账号</h1>
  <p class="sub">首次启动时创建了占位账号 <code>admin@example.com</code>。请换成你自己的邮箱并设置密码后继续。</p>
  <form id="profile">
    <label for="email">邮箱</label>
    <input id="email" type="email" value="{{.Email}}" required>
    <p class="field-hint">不能使用占位地址 <code>admin@example.com</code>。</p>
    <label for="password">新密码</label>
    <input id="password" type="password" minlength="8" required autocomplete="new-password">
    <label for="confirm">确认密码</label>
    <input id="confirm" type="password" minlength="8" required autocomplete="new-password">
    <button type="submit">保存并继续</button>
  </form>
{{else if .HasUser}}
  <h1>你已登录</h1>
  <p class="sub">账号已就绪。</p>
  <button onclick="location.href='/'">打开踪声</button>
{{else if .Exhausted}}
  <h1>初始化令牌已失效</h1>
  <p class="sub">本实例还没有任何可用密码登录的账号，而首次启动打印的一次性令牌已过期或已被使用。在重新签发之前，没有任何账号能登录。</p>
  <p class="hint">首次启动令牌打印在容器日志里，默认 24 小时有效：</p>
  <p class="hint"><code class="cmd">docker compose logs hark | grep token</code></p>
  <p class="hint">若已过期，需要管理员在 <code>/admin/users</code> 为该账号重新签发一个。</p>
{{else if .TokenRequired}}
  <h1>需要一次性令牌</h1>
  <p class="sub">这个页面用一次性令牌完成账号初始化。你目前没有令牌，这里也没有可用于登录的凭据。</p>
  <p class="hint">已有账号？<a href="/">用邮箱和密码登录</a>。</p>
  <p class="hint">需要账号？由管理员在 <code>/admin/users</code> 创建，并把打印出的令牌交给你。</p>
{{else}}
  <h1>首次初始化</h1>
  <p class="sub">本实例刚刚部署。填入容器日志里的一次性令牌，然后设置这个账号此后使用的邮箱和密码。</p>
  <form id="enrolform">
    <label for="token">一次性令牌</label>
    <input id="token" autocomplete="off" placeholder="ABCD-EFGH-IJKL-MNOP">
    <label for="email">邮箱</label>
    <input id="email" type="email" autocomplete="username" required>
    <p class="field-hint">不能使用占位地址 <code>admin@example.com</code>，请填写你自己的邮箱。</p>
    <label for="password">密码</label>
    <input id="password" type="password" minlength="8" autocomplete="new-password" required>
    <label for="confirm">确认密码</label>
    <input id="confirm" type="password" minlength="8" autocomplete="new-password" required>
    <button type="submit">完成初始化</button>
  </form>
  <p class="hint">令牌只能用一次，24 小时内有效。完成之后用这里设置的邮箱和密码登录。</p>
  <p class="hint">令牌在哪？<code class="cmd">docker compose logs hark | grep token</code></p>
{{end}}
<div class="msg" id="msg" hidden></div>
</div>
<script>
const PLACEHOLDER_EMAIL = 'admin@example.com';

// The API answers in English so both clients can share one contract; this page is the only
// consumer that has no translation layer of its own, so it carries the map.
const MESSAGES = {
  'Choose an address other than the placeholder one': '不能使用占位地址，请填写你自己的邮箱。',
  'A token, an email address and a password are required': '请填写令牌、邮箱和密码。',
  'Enter a valid email address': '请输入有效的邮箱地址。',
  'The one-time token is required': '请填写一次性令牌。',
  'This token is invalid, used or expired. An administrator can issue a new one at /admin/users.':
    '令牌无效、已被使用或已过期。请让管理员在 /admin/users 重新签发一个。',
  'That email is already in use': '该邮箱已被占用。',
  'password must be at least 8 characters': '密码至少 8 位。',
  'password must be at most 200 characters': '密码最多 200 位。',
  'Could not check the address': '无法检查该邮箱，请稍后重试。',
  'Could not save the account': '无法保存账号，请稍后重试。',
  'Current password is incorrect': '当前密码不正确。',
};

const msg = document.getElementById('msg');
function say(text, kind) {
  msg.textContent = text;
  msg.className = 'msg ' + (kind || 'err');
  msg.hidden = false;
}
async function post(url, body) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify(body),
  });
  let data = {};
  try { data = await res.json(); } catch (e) {}
  if (!res.ok) throw new Error(MESSAGES[data.message] || data.message || ('HTTP ' + res.status));
  return data;
}

// Rejected before the round trip: the placeholder is guaranteed to fail, and letting the server
// say so costs a request and one more confusing moment.
function checkEmail(email) {
  if (email.toLowerCase() === PLACEHOLDER_EMAIL) {
    return '不能使用占位地址，请填写你自己的邮箱。';
  }
  return '';
}

const profile = document.getElementById('profile');
if (profile) {
  profile.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = document.getElementById('email').value.trim();
    const password = document.getElementById('password').value;
    const confirm = document.getElementById('confirm').value;
    const emailProblem = checkEmail(email);
    if (emailProblem) return say(emailProblem);
    if (password !== confirm) return say('两次输入的密码不一致。');
    if (password.length < 8) return say('密码至少 8 位。');
    try {
      await post('/api/setup/profile', { email, newPassword: password });
      location.href = '/';
    } catch (err) { say(err.message); }
  });
}
const enrolform = document.getElementById('enrolform');
if (enrolform) {
  enrolform.addEventListener('submit', async (e) => {
    e.preventDefault();
    const token = document.getElementById('token').value.trim();
    const email = document.getElementById('email').value.trim();
    const password = document.getElementById('password').value;
    const confirm = document.getElementById('confirm').value;
    const emailProblem = checkEmail(email);
    if (emailProblem) return say(emailProblem);
    if (password !== confirm) return say('两次输入的密码不一致。');
    if (password.length < 8) return say('密码至少 8 位。');
    try {
      await post('/api/setup/enrol', { token, email, password });
      location.href = '/';
    } catch (err) { say(err.message); }
  });
}
</script>
</body>
</html>`))

// usersTemplate is the administrator's account table.
var usersTemplate = template.Must(template.New("users").Parse(`<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>账号 · 踪声</title>
<style>
  :root {
    --canvas: #f7f7f7; --surface: #fff; --text: #0a0a0a; --text-2: #737373;
    --border: #ebebeb; --accent: #3b82f6; --danger: #dc2626;
    --radius-card: 16px; --radius-control: 10px;
    --shadow-card: 0 1px 2px rgb(0 0 0 / .06), 0 1px 3px rgb(0 0 0 / .1);
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --canvas: #121212; --surface: #262626; --text: #fafafa; --text-2: #737373;
      --border: #404040; --accent: #3b82f6;
      --shadow-card: 0 1px 2px rgb(0 0 0 / .2), 0 1px 3px rgb(0 0 0 / .3);
    }
  }
  * { box-sizing: border-box; }
  body {
    margin: 0; padding: 40px 24px; background: var(--canvas); color: var(--text);
    font: 15px/1.55 -apple-system, "Segoe UI", "Microsoft YaHei", system-ui, sans-serif;
  }
  .wrap { max-width: 940px; margin: 0 auto; }
  h1 { margin: 0 0 4px; font-size: 24px; font-weight: 600; letter-spacing: -.02em; }
  .sub { margin: 0 0 24px; color: var(--text-2); font-size: 13.5px; }
  .card {
    background: var(--surface); border: 1px solid var(--border);
    border-radius: var(--radius-card); box-shadow: var(--shadow-card); overflow: hidden;
  }
  table { width: 100%; border-collapse: collapse; font-size: 14px; }
  th {
    text-align: left; padding: 12px 16px; font-size: 12px; font-weight: 600;
    letter-spacing: .04em; color: var(--text-2);
    border-bottom: 1px solid var(--border);
  }
  td { padding: 12px 16px; border-bottom: 1px solid var(--border); vertical-align: middle; }
  tr:last-child td { border-bottom: 0; }
  .tag {
    display: inline-block; padding: 2px 8px; border-radius: 6px;
    font-size: 11.5px; font-weight: 550;
  }
  .tag.admin { background: rgb(59 130 246 / .14); color: var(--accent); }
  .tag.user { background: var(--canvas); color: var(--text-2); }
  .tag.off { background: rgb(220 38 38 / .12); color: var(--danger); }
  input {
    padding: 8px 11px; font: inherit; font-size: 14px; color: var(--text);
    background: var(--canvas); border: 1px solid var(--border);
    border-radius: var(--radius-control); outline: none;
  }
  input:focus { border-color: var(--accent); box-shadow: 0 0 0 3px rgb(59 130 246 / .18); }
  button {
    padding: 8px 14px; font: inherit; font-size: 13.5px; font-weight: 550;
    color: var(--text); background: var(--canvas); border: 1px solid var(--border);
    border-radius: var(--radius-control); cursor: pointer;
  }
  button.primary { color: #fff; background: var(--accent); border-color: var(--accent); }
  button.danger { color: var(--danger); }
  .row { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
  .add { padding: 16px; display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
  .out {
    margin-top: 20px; padding: 14px 16px; border-radius: var(--radius-control);
    background: var(--surface); border: 1px solid var(--border);
    font: 12.5px ui-monospace, "Cascadia Mono", monospace; white-space: pre-wrap; word-break: break-all;
  }
</style>
</head>
<body>
<div class="wrap">
  <h1>账号</h1>
  <p class="sub">创建读者账号并把一次性令牌交给对方。本实例不开放注册。</p>

  <div class="card">
    <table>
      <thead>
        <tr><th>邮箱</th><th>名称</th><th>角色</th><th>状态</th><th>创建时间</th><th></th></tr>
      </thead>
      <tbody>
      {{range .Users}}
        <tr>
          <td>{{.Email}}</td>
          <td>{{.Name}}</td>
          <td><span class="tag {{.Role}}">{{if eq .Role "admin"}}管理员{{else}}读者{{end}}</span></td>
          <td>
            {{if .Disabled}}<span class="tag off">已停用</span>{{end}}
            {{if .NeedsSetup}}<span class="tag user">待初始化</span>{{end}}
            {{if not .HasPassword}}<span class="tag user">仅令牌</span>{{end}}
          </td>
          <td>{{.CreatedAt}}</td>
          <td>
            <div class="row">
              <button data-reset="{{.ID}}" data-email="{{.Email}}">签发令牌</button>
              {{if ne .ID $.CurrentID}}
                <button class="danger" data-toggle="{{.ID}}" data-disabled="{{.Disabled}}">
                  {{if .Disabled}}启用{{else}}停用{{end}}
                </button>
              {{end}}
            </div>
          </td>
        </tr>
      {{end}}
      </tbody>
    </table>
    <div class="add">
      <input id="new-email" type="email" placeholder="reader@example.com" style="flex:1;min-width:220px">
      <input id="new-name" placeholder="显示名称" style="width:150px">
      <!-- Optional on purpose: with a password the account is usable immediately; without one it
           can only be entered by redeeming the token this form prints. -->
      <input id="new-password" type="password" placeholder="初始密码（可选）" style="width:200px" autocomplete="new-password">
      <button class="primary" id="create">创建账号</button>
    </div>
  </div>
  <div class="out" id="out" hidden></div>
</div>
<script>
const out = document.getElementById('out');
function show(text) { out.textContent = text; out.hidden = false; }
async function call(url, method, body) {
  const res = await fetch(url, {
    method,
    headers: { 'content-type': 'application/json' },
    credentials: 'same-origin',
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = {};
  try { data = await res.json(); } catch (e) {}
  if (!res.ok) throw new Error(data.message || ('HTTP ' + res.status));
  return data;
}
document.getElementById('create').addEventListener('click', async () => {
  const email = document.getElementById('new-email').value.trim();
  const name = document.getElementById('new-name').value.trim();
  const password = document.getElementById('new-password').value;
  if (!email) return show('请填写邮箱地址。');
  if (password && password.length < 8) return show('密码至少 8 位。');
  try {
    const r = await call('/api/admin/users', 'POST', { email, name, password });
    const tail = password
      ? '该账号可以直接用你设置的密码登录；上面的令牌是重置凭据。'
      : '未设置密码：对方需要打开 /setup 兑换上面的令牌。';
    show('账号已创建。\n邮箱：' + r.data.email + '\n令牌：' + r.data.token + '\n\n' + tail +
         '\n令牌 7 天内有效，且只能使用一次。');
    setTimeout(() => location.reload(), 100);
  } catch (e) { show(e.message); }
});
document.querySelectorAll('[data-reset]').forEach((btn) => {
  btn.addEventListener('click', async () => {
    try {
      const r = await call('/api/admin/users/' + btn.dataset.reset + '/reset-password', 'POST', {});
      show('账号 ' + r.data.email + ' 的令牌：\n' + r.data.token + '\n\n' + r.data.note);
    } catch (e) { show(e.message); }
  });
});
document.querySelectorAll('[data-toggle]').forEach((btn) => {
  btn.addEventListener('click', async () => {
    const disabled = btn.dataset.disabled === 'true';
    try {
      await call('/api/admin/users/' + btn.dataset.toggle + '/disabled', 'POST', { disabled: !disabled });
      location.reload();
    } catch (e) { show(e.message); }
  });
});
</script>
</body>
</html>`))

// feedsTemplate is the administrator's grab-status table.
var feedsTemplate = template.Must(template.New("feeds").Parse(`<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="refresh" content="30">
<title>订阅源 · 踪声</title>
<style>
  :root {
    --canvas: #f7f7f7; --surface: #fff; --text: #0a0a0a; --text-2: #737373;
    --border: #ebebeb; --accent: #3b82f6; --danger: #dc2626; --ok: #16a34a;
    --radius-card: 16px; --radius-control: 10px;
    --shadow-card: 0 1px 2px rgb(0 0 0 / .06), 0 1px 3px rgb(0 0 0 / .1);
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --canvas: #121212; --surface: #262626; --text: #fafafa; --text-2: #737373;
      --border: #404040; --accent: #3b82f6; --danger: #dc2626; --ok: #16a34a;
      --shadow-card: 0 1px 2px rgb(0 0 0 / .2), 0 1px 3px rgb(0 0 0 / .3);
    }
  }
  * { box-sizing: border-box; }
  body {
    margin: 0; padding: 40px 24px; background: var(--canvas); color: var(--text);
    font: 15px/1.55 -apple-system, "Segoe UI", "Microsoft YaHei", system-ui, sans-serif;
  }
  .wrap { max-width: 1180px; margin: 0 auto; }
  h1 { margin: 0 0 4px; font-size: 24px; font-weight: 600; letter-spacing: -.02em; }
  .sub { margin: 0 0 24px; color: var(--text-2); font-size: 13.5px; }
  .card {
    background: var(--surface); border: 1px solid var(--border);
    border-radius: var(--radius-card); box-shadow: var(--shadow-card); overflow: hidden;
  }
  table { width: 100%; border-collapse: collapse; font-size: 13.5px; }
  th {
    text-align: left; padding: 11px 14px; font-size: 11.5px; font-weight: 600;
    letter-spacing: .04em; color: var(--text-2);
    border-bottom: 1px solid var(--border); white-space: nowrap;
  }
  td { padding: 11px 14px; border-bottom: 1px solid var(--border); vertical-align: top; }
  tr:last-child td { border-bottom: 0; }
  .num { font-variant-numeric: tabular-nums; text-align: right; }
  .url {
    color: var(--text-2); font: 11.5px ui-monospace, "Cascadia Mono", monospace;
    max-width: 320px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }
  .tag {
    display: inline-block; padding: 1px 7px; border-radius: 6px;
    font-size: 11px; font-weight: 550; white-space: nowrap;
  }
  .tag.ok { background: rgb(22 163 74 / .12); color: var(--ok); }
  .tag.err { background: rgb(220 38 38 / .12); color: var(--danger); }
  .tag.wait { background: rgb(217 119 6 / .12); color: #d97706; }
  .err-msg {
    margin-top: 4px; color: var(--danger); font-size: 11.5px;
    max-width: 320px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }
  .nav { margin-bottom: 18px; display: flex; gap: 14px; font-size: 13.5px; }
  .nav a { color: var(--accent); text-decoration: none; font-weight: 550; }
  .empty { padding: 40px; text-align: center; color: var(--text-2); }
</style>
</head>
<body>
<div class="wrap">
  <h1>订阅源</h1>
  <p class="sub">每个订阅源的抓取状态。页面每 30 秒刷新一次。最近检查：{{.Now}}</p>
  <div class="nav"><a href="/admin/users">账号</a><a href="/">打开阅读器</a></div>

  <div class="card">
    {{if .Feeds}}
    <table>
      <thead>
        <tr>
          <th>订阅源</th><th>状态</th><th class="num">条目</th><th class="num">读者</th>
          <th>上次成功</th><th>下次检查</th><th class="num">失败次数</th>
        </tr>
      </thead>
      <tbody>
      {{range .Feeds}}
        <tr>
          <td>
            <div>{{.Title}}</div>
            <div class="url" title="{{.URL}}">{{.URL}}</div>
          </td>
          <td>
            {{if .BackingOff}}
              <span class="tag wait">退避中</span>
              {{if .ErrorMessage}}<div class="err-msg" title="{{.ErrorMessage}}">{{.ErrorMessage}}</div>{{end}}
            {{else if .ErrorMessage}}
              <span class="tag err">失败</span>
              <div class="err-msg" title="{{.ErrorMessage}}">{{.ErrorMessage}}</div>
            {{else}}
              <span class="tag ok">正常</span>
            {{end}}
          </td>
          <td class="num">{{.EntryCount}}</td>
          <td class="num">{{.Subscribers}}</td>
          <td>{{if .LastSuccessAt}}{{.LastSuccessAt}}{{else}}—{{end}}</td>
          <td>{{if .NextRetryAt}}{{.NextRetryAt}}{{else}}{{.DueIn}}{{end}}</td>
          <td class="num">{{.FailCount}}</td>
        </tr>
      {{end}}
      </tbody>
    </table>
    {{else}}
    <div class="empty">还没有订阅源。在阅读器里添加一个。</div>
    {{end}}
  </div>
</div>
</body>
</html>`))
