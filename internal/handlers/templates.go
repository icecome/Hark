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
{{else if .Exhausted}}
  <h1>Enrolment token expired</h1>
  <p class="sub">No account on this instance has a password yet, and the one-time token from first boot has expired or was already used. Nothing can sign in until it is reissued.</p>
  <p class="hint">The first-boot token is printed in the container log and expires after 24 hours by default:</p>
  <p class="hint"><code class="cmd">docker compose logs riven | grep token</code></p>
  <p class="hint">If it has expired, an administrator has to issue a fresh one for the account at <code>/admin/users</code>.</p>
{{else if .TokenRequired}}
  <h1>A token is required</h1>
  <p class="sub">This page sets up an account from a one-time token. You do not have one yet, and there is nothing to sign in with here.</p>
  <p class="hint">Already have an account? <a href="/">Sign in with your email and password</a>.</p>
  <p class="hint">Need an account? An administrator creates it at <code>/admin/users</code> and hands you the token it prints.</p>
{{else}}
  <h1>First run</h1>
  <p class="sub">This instance was just deployed. Enter the one-time token from the container log, then choose the email address and password this account will use from now on.</p>
  <form id="enrolform">
    <label for="token">One-time token</label>
    <input id="token" autocomplete="off" placeholder="ABCD-EFGH-IJKL-MNOP">
    <label for="email">Email</label>
    <input id="email" type="email" autocomplete="username" required>
    <label for="password">Password</label>
    <input id="password" type="password" minlength="8" autocomplete="new-password" required>
    <label for="confirm">Confirm password</label>
    <input id="confirm" type="password" minlength="8" autocomplete="new-password" required>
    <button type="submit">Set up account</button>
  </form>
  <p class="hint">The token works once and expires after 24 hours. After this step you sign in with the email and password you set here.</p>
  <p class="hint">Where is the token? <code class="cmd">docker compose logs riven | grep token</code></p>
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
const enrolform = document.getElementById('enrolform');
if (enrolform) {
  enrolform.addEventListener('submit', async (e) => {
    e.preventDefault();
    const token = document.getElementById('token').value.trim();
    const email = document.getElementById('email').value.trim();
    const password = document.getElementById('password').value;
    const confirm = document.getElementById('confirm').value;
    if (password !== confirm) return say('The two passwords do not match.');
    if (password.length < 8) return say('Use at least 8 characters.');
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
      <input id="new-name" placeholder="Display name" style="width:150px">
      <!-- Optional on purpose: with a password the account is usable immediately; without one it
           can only be entered by redeeming the token this form prints. -->
      <input id="new-password" type="password" placeholder="Initial password (optional)" style="width:200px" autocomplete="new-password">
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
  const password = document.getElementById('new-password').value;
  if (!email) return show('An email address is required.');
  if (password && password.length < 8) return show('The password must be at least 8 characters.');
  try {
    const r = await call('/api/admin/users', 'POST', { email, name, password });
    show('Account created.
Email: ' + r.data.email + '
Token: ' + r.data.token +
         '

' + (password
           ? 'The account can sign in with the password you set. The token above is a reset credential.'
           : 'No password was set: the holder has to open /setup and redeem the token above.') +
         '
The token expires in 7 days and works once.');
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
