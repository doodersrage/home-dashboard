#!/usr/bin/env python3
"""Finds out why a Reolink camera's HTTP video isn't working.

Usage: python3 reolink-check.py CAMERA_IP[:PORT]

It only reads settings. It signs in once and stops if that fails, to avoid
locking the account. It never prints the password, login token or serial number.
"""
import getpass
import http.client
import json
import secrets
import sys
from urllib.parse import quote

API = "/cgi-bin/api.cgi"


def request(host, method, path, body=None, size=65536):
    """Returns (status, content type, first bytes). Never follows redirects,
    which could send the login to another address."""
    conn = http.client.HTTPConnection(host, timeout=8)
    try:
        data = json.dumps(body) if body is not None else None
        headers = {"Content-Type": "application/json"} if data else {}
        conn.request(method, path, data, headers)
        res = conn.getresponse()
        return res.status, res.getheader("Content-Type") or "none", res.read(size)
    finally:
        conn.close()


def call(host, cmd, param=None, token=None):
    path = f"{API}?cmd={cmd}" + (f"&token={quote(token, safe='')}" if token else "")
    status, _, raw = request(host, "POST", path, [{"cmd": cmd, "action": 0, "param": param or {}}])
    if status != 200:
        return None, f"HTTP {status}"
    try:
        reply = json.loads(raw)[0]
        if reply.get("code") == 0:
            return reply.get("value") or {}, None
        error = reply.get("error") or {}
        return None, f"{error.get('detail', 'unknown error')} (code {error.get('rspCode', '?')})"
    except (ValueError, LookupError, AttributeError, TypeError):
        return None, "unexpected reply"


def try_get(host, path, size):
    try:
        return request(host, "GET", path, size=size)
    except (OSError, http.client.HTTPException) as err:
        return None, type(err).__name__, b""


def main():
    if len(sys.argv) != 2:
        sys.exit("Usage: python3 reolink-check.py CAMERA_IP[:PORT]")
    host = sys.argv[1]
    user = input("Camera user: ").strip()
    password = getpass.getpass("Camera password: ")

    try:
        value, error = call(host, "Login", {"User": {"Version": "0", "userName": user, "password": password}})
    except (OSError, http.client.HTTPException) as err:
        sys.exit(f"1. Sign-in: couldn't talk to the camera ({type(err).__name__})")
    token = ((value or {}).get("Token") or {}).get("name")
    if not token:
        sys.exit(f"1. Sign-in: FAILED: {error or 'no token returned'}\n   Stopped here to avoid locking the account.")
    print("1. Sign-in: OK")

    try:
        value, error = call(host, "GetDevInfo", token=token)
        info = (value or {}).get("DevInfo") or {}
        print(f"2. Camera: {info.get('model', '?')}, firmware {info.get('firmVer', '?')}, "
              f"hardware {info.get('hardVer', '?')}" if info else f"2. Camera: not available ({error})")

        value, error = call(host, "GetNetPort", token=token)
        ports = (value or {}).get("NetPort") or {}
        if ports:
            print("3. Ports:")
            for name in ("http", "https", "rtmp", "rtsp", "onvif"):
                state = {1: "on", 0: "off"}.get(ports.get(f"{name}Enable"), "on/off not reported")
                print(f"   {name}: {state}, port {ports.get(f'{name}Port', '?')}")
        else:
            print(f"3. Ports: not available ({error})")

        value, error = call(host, "GetEnc", {"channel": 0}, token)
        enc = (value or {}).get("Enc") or {}
        print("4. Video settings:" if enc else f"4. Video settings: not available ({error})")
        for name in ("mainStream", "subStream"):
            s = enc.get(name)
            if s:
                print(f"   {name}: {s.get('size', '?')}, {s.get('frameRate', '?')} fps, "
                      f"{s.get('bitRate', '?')} kbps, {s.get('vType', 'codec not reported')}")

        login = f"user={quote(user, safe='')}&password={quote(password, safe='')}"
        status, kind, data = try_get(host, f"{API}?cmd=Snap&channel=0&rs={secrets.token_hex(4)}&{login}", 2)
        print(f"5. Snapshot, login in the URL: {'OK' if data == bytes([0xFF, 0xD8]) else f'FAILED (HTTP {status}, {kind})'}")

        print("6. HTTP video:")
        for stream in ("main", "ext", "sub"):
            path = f"/flv?port={ports.get('rtmpPort') or 1935}&app=bcs&stream=channel0_{stream}.bcs&{login}"
            status, kind, data = try_get(host, path, 3)
            print(f"   {stream}: {'OK' if data == b'FLV' else f'FAILED (HTTP {status}, {kind}, {len(data)} bytes)'}")
    finally:
        try:
            call(host, "Logout", token=token)
        except (OSError, http.client.HTTPException):
            pass


if __name__ == "__main__":
    try:
        main()
    except (KeyboardInterrupt, EOFError):
        sys.exit("\nStopped.")
    except (OSError, http.client.HTTPException) as err:
        sys.exit(f"Lost the connection to the camera ({type(err).__name__}).")
