#!/usr/bin/env python
"""Screenshot a page through the Chrome DevTools Protocol, optionally after signing in.

Why CDP instead of `--screenshot`: chrome-headless-shell ignores `--header`, `--extra-headers`
and `--run-all-compositor-stages-before-draw` in this build, so a cookie cannot be attached any
other way, and the plain CLI fires before an SPA finishes its own fetch. Here the cookie is set
with Network.setCookie, then a script is evaluated in the page, and the shot is taken after a
real wall-clock wait.

usage:
  python scripts/cdp_shot.py --url URL --out FILE [--w 1600] [--h 1000]
                             [--cookie "name=value"] [--eval "js"] [--wait 4] [--full]
"""
import argparse
import base64
import json
import os
import random
import shutil
import subprocess
import tempfile
import time
import urllib.parse
import urllib.request

import websocket


def find_chromium():
    if os.environ.get("CHROME_PATH"):
        return os.environ["CHROME_PATH"]
    cache = os.path.join(os.environ.get("LOCALAPPDATA", ""), "ms-playwright")
    for name in sorted(os.listdir(cache), reverse=True):
        p = os.path.join(cache, name, "chrome-win64", "chrome.exe")
        if os.path.exists(p):
            return p
    return None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--url", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--w", type=int, default=1600)
    ap.add_argument("--h", type=int, default=1000)
    ap.add_argument("--cookie", nargs="*", default=[])
    ap.add_argument("--eval", default="")
    ap.add_argument("--wait", type=float, default=4.0)
    ap.add_argument("--full", action="store_true")
    args = ap.parse_args()

    port = random.randint(9400, 9899)
    profile = tempfile.mkdtemp(prefix="cdp-shot-")
    proc = subprocess.Popen(
        [
            find_chromium(),
            "--headless=new",
            "--disable-gpu",
            "--no-sandbox",
            "--hide-scrollbars",
            "--remote-debugging-port=%d" % port,
            "--user-data-dir=%s" % profile,
            "--window-size=%d,%d" % (args.w, args.h),
            "about:blank",
        ],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )

    ws_url = None
    for _ in range(40):
        try:
            with urllib.request.urlopen("http://127.0.0.1:%d/json/version" % port, timeout=1) as r:
                ws_url = json.load(r)["webSocketDebuggerUrl"]
                break
        except Exception:
            time.sleep(0.2)
    if not ws_url:
        proc.kill()
        raise SystemExit("devtools port never opened")

    ws = websocket.create_connection(ws_url, timeout=20)
    seq = [0]

    def send(method, params=None, session=None):
        seq[0] += 1
        msg = {"id": seq[0], "method": method, "params": params or {}}
        if session:
            msg["sessionId"] = session
        ws.send(json.dumps(msg))
        while True:
            data = json.loads(ws.recv())
            if data.get("id") == seq[0]:
                if "error" in data:
                    raise RuntimeError(data["error"])
                return data.get("result", {})

    target = send("Target.createTarget", {"url": "about:blank"})["targetId"]
    session = send("Target.attachToTarget", {"targetId": target, "flatten": True})["sessionId"]
    send("Page.enable", {}, session)
    send("Runtime.enable", {}, session)
    send("Network.enable", {}, session)
    send("Emulation.setDeviceMetricsOverride",
         {"width": args.w, "height": args.h, "deviceScaleFactor": 2, "mobile": False}, session)

    origin = "{0.scheme}://{0.netloc}".format(urllib.parse.urlparse(args.url))
    host = urllib.parse.urlparse(args.url).hostname
    if args.cookie:
        # A same-origin landing first: the body has to exist before document.cookie is legal.
        send("Page.navigate", {"url": origin + "/"}, session)
        time.sleep(1.5)
        for pair in args.cookie:
            name, value = pair.split("=", 1)
            send("Network.setCookie",
                 {"name": name, "value": value, "domain": host, "path": "/", "sameSite": "Lax"},
                 session)

    send("Page.navigate", {"url": args.url}, session)
    time.sleep(args.wait)

    if args.eval:
        send("Runtime.evaluate", {"expression": args.eval, "awaitPromise": True}, session)
        time.sleep(args.wait)

    params = {"format": "png"}
    if args.full:
        params["captureBeyondViewport"] = True
        metrics = send("Page.getLayoutMetrics", {}, session)
        size = metrics.get("cssContentSize") or metrics["contentSize"]
        params["clip"] = {"x": 0, "y": 0, "width": args.w, "height": size["height"], "scale": 1}

    shot = send("Page.captureScreenshot", params, session)
    os.makedirs(os.path.dirname(args.out) or ".", exist_ok=True)
    with open(args.out, "wb") as f:
        f.write(base64.b64decode(shot["data"]))
    print("wrote", args.out)

    ws.close()
    proc.kill()
    shutil.rmtree(profile, ignore_errors=True)


if __name__ == "__main__":
    main()
