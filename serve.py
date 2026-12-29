#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
serve.py — 本地托管 XIAOTE 圆形表盘升级站

用法：
  python3 serve.py                 # HTTP  :8100  （本机 / 桌面可用）
  python3 serve.py --https         # HTTPS :8444  （手机必须用这个：Web Bluetooth 要求安全上下文）
  python3 serve.py --https --port 8444

为什么手机必须 HTTPS：
  Web Bluetooth 只在「安全上下文」可用。http://127.0.0.1 / http://localhost 算安全；
  局域网 IP（http://192.168.x.x）不算，navigator.bluetooth 直接是 undefined。
  自签证书会被浏览器警告一次，点「继续访问」后仍是安全上下文，蓝牙能正常用。

自签证书（首次运行 --https 会自动生成，需要系统有 openssl）：
  openssl req -x509 -newkey rsa:2048 -nodes -keyout certs/key.pem -out certs/cert.pem \
          -days 3650 -subj "/CN=xtui.local"
"""

import argparse
import http.server
import os
import socket
import ssl
import subprocess
import sys

ROOT = os.path.dirname(os.path.abspath(__file__))
CERT_DIR = os.path.join(ROOT, "certs")


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        ".js": "text/javascript; charset=utf-8",
        ".mjs": "text/javascript; charset=utf-8",
        ".css": "text/css; charset=utf-8",
        ".html": "text/html; charset=utf-8",
        ".json": "application/json; charset=utf-8",
    }

    def __init__(self, *a, **kw):
        super().__init__(*a, directory=ROOT, **kw)

    def translate_path(self, path):
        fs = super().translate_path(path)
        rel = os.path.relpath(fs, ROOT)
        # 不对外暴露 .git 与自签证书目录
        if rel.split(os.sep, 1)[0] in (".git", "certs"):
            return os.path.join(ROOT, ".blocked")
        return fs

    def end_headers(self):
        p = self.path.split("?")[0]
        if p.endswith((".html", ".js", ".css")):
            self.send_header("Cache-Control", "no-cache")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        super().end_headers()

    def log_message(self, fmt, *args):
        sys.stderr.write("  %s - %s\n" % (self.address_string(), fmt % args))


def local_ips():
    ips = set()
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        ips.add(s.getsockname()[0])
        s.close()
    except Exception:
        pass
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ips.add(info[4][0])
    except Exception:
        pass
    return sorted(i for i in ips if not i.startswith("127."))


def ensure_cert(cert, key):
    if os.path.exists(cert) and os.path.exists(key):
        return cert, key
    os.makedirs(os.path.dirname(cert) or ".", exist_ok=True)
    print("[*] 生成自签证书 ->", cert)
    subprocess.check_call([
        "openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes",
        "-keyout", key, "-out", cert, "-days", "3650",
        "-subj", "/CN=xtui.local",
        "-addext", "subjectAltName=DNS:xtui.local,DNS:localhost,IP:127.0.0.1",
    ])
    return cert, key


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=None)
    ap.add_argument("--bind", default="0.0.0.0")
    ap.add_argument("--https", action="store_true")
    ap.add_argument("--cert", default=os.path.join(CERT_DIR, "cert.pem"))
    ap.add_argument("--key", default=os.path.join(CERT_DIR, "key.pem"))
    a = ap.parse_args()

    port = a.port or (8444 if a.https else 8100)
    srv = http.server.ThreadingHTTPServer((a.bind, port), Handler)
    scheme = "http"

    if a.https:
        cert, key = ensure_cert(a.cert, a.key)
        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        ctx.load_cert_chain(cert, key)
        srv.socket = ctx.wrap_socket(srv.socket, server_side=True)
        scheme = "https"

    print("=" * 62)
    print(" XIAOTE 圆形表盘升级 · 本地站")
    print(" 目录:", ROOT)
    print(" 本机:  %s://127.0.0.1:%d/" % (scheme, port))
    for ip in local_ips():
        print(" 局域网: %s://%s:%d/" % (scheme, ip, port))
    print(" 演示:  %s://127.0.0.1:%d/?mock=1" % (scheme, port))
    if a.https:
        print(" 手机首次访问需在证书警告页点「继续访问」.")
    print("=" * 62)

    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print("\n[*] 已停止")


if __name__ == "__main__":
    main()
