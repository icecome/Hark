package handlers

import "html/template"

// The onboarding and admin pages are plain server-rendered HTML on purpose.
//
// The React app is 27 MB of hashed assets. If it fails to load — wrong build copied into the
// image, an aggressive proxy rewriting paths — an administrator who can only reach the React app
// is locked out of their own instance with no way back in. These pages depend on nothing.

// setupTemplate covers both the sign-in-with-token step and the forced profile step; the data
// decides which half renders.
var setupTemplate = template.Must(template.New("setup").Parse(`<!doctype html>
<html lang="en">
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
  .msg { margin-top: 14px; padding: 10px 12px; border-radius: var(--radius-control); font-size: 13px; }
  .msg.err { background: rgb(220 38 38 / .1); color: var(--danger); }
  .msg.ok { background: rgb(59 130 246 / .1); color: var(--accent); }
  .hint { margin-top: 18px; color: var(--text-2); font-size: 12.5px; }
  code {
    padding: 1px 5px; border-radius: 5px; background: var(--canvas);
    font: 12px ui-monospace, "Cascadia Mono", monospace;
  }
</style>
</head>
<body>
<div class="card">
{{if .NeedsSetup}}
  <h1>Finish your account</h1>
  <p class="sub">This instance created <code>admin@example.com</code> on first boot. Replace it and pick a password to continue.</p>
  <form id="profile">
    <label for="email">Email</label>
    <input id="email" type="email" value="{{.Email}}" required>
    <label for="password">New password</label>
    <input id="password" type="password" minlength="8" required autocomplete="new-password">
    <label for="confirm">Confirm password</label>
    <input id="confirm" type="password" minlength="8" required autocomplete="new-password">
    <button type="submit">Save and continue</button>
  </form>
{{else if .HasUser}}
  <h1>You are signed in</h1>
  <p class="sub">Your account is ready.</p>
  <button onclick="location.href='/'">Open Riven</button>
{{else}}
  <h1>Sign in</h1>
  <p class="sub">Use your password, or the one-time token printed in the container log.</p>
  <form id="tokenform">
    <label for="token">One-time token</label>
    <input id="token" autocomplete="off" placeholder="ABCD-EFGH-IJKL-MNOP">
    <button type="submit">Sign in with token</button>
  </form>
  <form id="passform">
    <label for="pemail">Email</label>
    <input id="pemail" type="email" autocomplete="username">
    <label for="ppass">Password</label>
    <input id="ppass" type="password" autocomplete="current-password">
    <button type="submit">Sign in</button>
  </form>
  <p class="hint">First boot? The setup token is in the container log: <code>docker compose logs folo</code></p>
{{end}}
<div class="msg" id="msg" hidden></div>
</div>
<script>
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
  if (!res.ok) throw new Error(data.message || ('HTTP ' + res.status));
  return data;
}
const profile = document.getElementById('profile');
if (profile) {
  profile.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = document.getElementById('email').value.trim();
    const password = document.getElementById('password').value;
    const confirm = document.getElementById('confirm').value;
    if (password !== confirm) return say('The two passwords do not match.');
    if (password.length < 8) return say('Use at least 8 characters.');
    try {
      await post('/api/setup/profile', { email, newPassword: password });
      location.href = '/';
    } catch (err) { say(err.message); }
  });
}
const tokenform = document.getElementById('tokenform');
if (tokenform) {
  tokenform.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await post('/api/login/token', { token: document.getElementById('token').value.trim() });
      location.reload();
    } catch (err) { say(err.message); }
  });
}
const passform = document.getElementById('passform');
if (passform) {
  passform.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await post('/api/login', {
        email: document.getElementById('pemail').value.trim(),
        password: document.getElementById('ppass').value,
      });
      location.reload();
    } catch (err) { say(err.message); }
  });
}
</script>
</body>
</html>`))

// usersTemplate is the administrator's account table.
var usersTemplate = template.Must(template.New("users").Parse(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Accounts · Riven</title>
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
    text-transform: uppercase; letter-spacing: .04em; color: var(--text-2);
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
  <h1>Accounts</h1>
  <p class="sub">Create a reader account and hand over its one-time token. There is no public sign-up.</p>

  <div class="card">
    <table>
      <thead>
        <tr><th>Email</th><th>Name</th><th>Role</th><th>State</th><th>Created</th><th></th></tr>
      </thead>
      <tbody>
      {{range .Users}}
        <tr>
          <td>{{.Email}}</td>
          <td>{{.Name}}</td>
          <td><span class="tag {{.Role}}">{{.Role}}</span></td>
          <td>
            {{if .Disabled}}<span class="tag off">disabled</span>{{end}}
            {{if .NeedsSetup}}<span class="tag user">needs setup</span>{{end}}
            {{if not .HasPassword}}<span class="tag user">token only</span>{{end}}
          </td>
          <td>{{.CreatedAt}}</td>
          <td>
            <div class="row">
              <button data-reset="{{.ID}}" data-email="{{.Email}}">Issue token</button>
              {{if ne .ID $.CurrentID}}
                <button class="danger" data-toggle="{{.ID}}" data-disabled="{{.Disabled}}">
                  {{if .Disabled}}Enable{{else}}Disable{{end}}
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
      <input id="new-name" placeholder="Display name" style="width:160px">
      <button class="primary" id="create">Create account</button>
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
  if (!email) return show('An email address is required.');
  try {
    const r = await call('/api/admin/users', 'POST', { email, name });
    show('Account created.\nEmail: ' + r.data.email + '\nToken: ' + r.data.token +
         '\n\nHand this over; it expires in 7 days and works once.');
    setTimeout(() => location.reload(), 100);
  } catch (e) { show(e.message); }
});
document.querySelectorAll('[data-reset]').forEach((btn) => {
  btn.addEventListener('click', async () => {
    try {
      const r = await call('/api/admin/users/' + btn.dataset.reset + '/reset-password', 'POST', {});
      show('Token for ' + r.data.email + ':\n' + r.data.token + '\n\n' + r.data.note);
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
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="refresh" content="30">
<title>Feeds · Riven</title>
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
    text-transform: uppercase; letter-spacing: .04em; color: var(--text-2);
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
  <h1>Feeds</h1>
  <p class="sub">Polling status for every feed. The page refreshes every 30 seconds. Last check: {{.Now}}</p>
  <div class="nav"><a href="/admin/users">Accounts</a><a href="/">Open the reader</a></div>

  <div class="card">
    {{if .Feeds}}
    <table>
      <thead>
        <tr>
          <th>Feed</th><th>State</th><th class="num">Entries</th><th class="num">Readers</th>
          <th>Last success</th><th>Next check</th><th class="num">Fails</th>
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
              <span class="tag wait">backing off</span>
              {{if .ErrorMessage}}<div class="err-msg" title="{{.ErrorMessage}}">{{.ErrorMessage}}</div>{{end}}
            {{else if .ErrorMessage}}
              <span class="tag err">error</span>
              <div class="err-msg" title="{{.ErrorMessage}}">{{.ErrorMessage}}</div>
            {{else}}
              <span class="tag ok">ok</span>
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
    <div class="empty">No feeds yet. Subscribe to one from the reader.</div>
    {{end}}
  </div>
</div>
</body>
</html>`))
