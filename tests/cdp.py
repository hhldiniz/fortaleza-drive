"""Cliente mínimo do Chrome DevTools Protocol (só biblioteca padrão)."""
import base64
import json
import os
import socket
import struct
import urllib.request


class Page:
    def __init__(self, port=9333):
        req = urllib.request.Request(f"http://127.0.0.1:{port}/json/new?about:blank", method="PUT")
        path = json.load(urllib.request.urlopen(req))["webSocketDebuggerUrl"].split(str(port), 1)[1]
        self.s = socket.create_connection(("127.0.0.1", port))
        self.s.settimeout(1200)
        key = base64.b64encode(os.urandom(16)).decode()
        self.s.sendall((f"GET {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                        f"Sec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n").encode())
        self.f = self.s.makefile("rb")
        while self.f.readline() != b"\r\n":
            pass
        self.n, self.log = 0, []
        for d in ("Page", "Runtime", "Log", "Network"):
            self.cmd(d + ".enable")
        self.cmd("Network.setCacheDisabled", cacheDisabled=True)

    def _recv(self):
        data = b""
        while True:
            a, b = self.f.read(2)
            n = b & 127
            if n == 126:
                n = struct.unpack(">H", self.f.read(2))[0]
            elif n == 127:
                n = struct.unpack(">Q", self.f.read(8))[0]
            data += self.f.read(n)
            if a & 128:
                return json.loads(data)

    def cmd(self, method, **params):
        self.n += 1
        raw = json.dumps({"id": self.n, "method": method, "params": params}).encode()
        mask, n = os.urandom(4), len(raw)
        head = bytes([129]) + (bytes([128 | n]) if n < 126 else bytes([254]) + struct.pack(">H", n) if n < 65536
                               else bytes([255]) + struct.pack(">Q", n))
        self.s.sendall(head + mask + bytes(c ^ mask[i % 4] for i, c in enumerate(raw)))
        while True:
            m = self._recv()
            if m.get("id") == self.n:
                if "error" in m:
                    raise RuntimeError(m["error"])
                return m["result"]
            if m.get("method") == "Runtime.exceptionThrown":
                self.log.append(m["params"]["exceptionDetails"].get("exception", {}).get("description", "?"))
            elif m.get("method") == "Runtime.consoleAPICalled":
                self.log.append(" ".join(str(a.get("value", a.get("description"))) for a in m["params"]["args"])[:600])
            elif m.get("method") == "Log.entryAdded":
                self.log.append(m["params"]["entry"]["text"])

    def js(self, code):
        r = self.cmd("Runtime.evaluate", expression=code, returnByValue=True, awaitPromise=True)
        if "exceptionDetails" in r:
            raise RuntimeError(r["exceptionDetails"]["exception"].get("description"))
        return r["result"].get("value")

    def size(self, w, h, mobile=False, scale=1):
        self.cmd("Emulation.setDeviceMetricsOverride", width=w, height=h, deviceScaleFactor=scale, mobile=mobile)
        self.cmd("Emulation.setTouchEmulationEnabled", enabled=mobile)

    def shot(self, path):
        with open(path, "wb") as f:
            f.write(base64.b64decode(self.cmd("Page.captureScreenshot", format="png")["data"]))

    def key(self, code, down):
        self.cmd("Input.dispatchKeyEvent", type="rawKeyDown" if down else "keyUp", code=code, key=code)
