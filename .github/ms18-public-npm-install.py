"""Drive the released Clack prompts in Windows PowerShell through ConPTY."""

import base64
from http.cookiejar import CookieJar
import json
import os
from pathlib import Path
import queue
import re
import secrets
import socket
import subprocess
import sys
import threading
import time
import urllib.request

from winpty import Backend, PtyProcess


root = Path(sys.argv[1])
catalog = json.loads((root / "messages.json").read_text(encoding="utf-8-sig"))
proof = root / "clack-proof.json"
email = "clack-install@example.test"
linux_password = "FixtureLinuxAa1!" + secrets.token_hex(12)
dashboard_password = "FixtureDashAa1!" + secrets.token_hex(12)
ansi = re.compile(r"\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07]*\x07")
messages = {
    "DedicatedDistributionSelected": False,
    "PasswordPromptsMasked": False,
    "Components": [],
    "AuthenticatedDashboard": False,
    "GuestStoppedBeforeManualStart": False,
    "AuthenticatedDashboardAfterManualStart": False,
}


def save():
    proof.write_text(json.dumps(messages, ensure_ascii=False), encoding="utf-8")


class Terminal:
    def __init__(self, command):
        script = f"& '{root / 'mcctl-wsl.cmd'}' {command} --locale ja; exit $LASTEXITCODE"
        encoded = base64.b64encode(script.encode("utf-16-le")).decode("ascii")
        system = Path(os.environ["SystemRoot"]) / "System32"
        shell = system / "WindowsPowerShell/v1.0/powershell.exe"
        self.pty = PtyProcess.spawn(
            [str(shell), "-NoLogo", "-NoProfile", "-EncodedCommand", encoded],
            cwd=str(root), env={**os.environ, "TERM": "xterm-256color"},
            dimensions=(45, 200), backend=Backend.ConPTY,
        )
        self.chunks = queue.Queue()
        self.raw = ""
        self.cursor = 0
        threading.Thread(target=self.read, daemon=True).start()

    def read(self):
        try:
            while True:
                self.chunks.put(self.pty.read(4096))
        except (EOFError, ConnectionAbortedError):
            self.chunks.put(None)

    def collect(self, deadline):
        try:
            chunk = self.chunks.get(timeout=max(.05, deadline - time.monotonic()))
        except queue.Empty:
            return False
        if chunk is None:
            return False
        self.raw += chunk
        return True

    def expect(self, message, timeout=45, track_progress=False):
        deadline = time.monotonic() + timeout
        while True:
            plain = ansi.sub("", self.raw).replace("\r", "")
            match = plain.find(message, self.cursor)
            if match >= 0:
                self.cursor = match + len(message)
                return
            if track_progress:
                final_states = (catalog["verified"], catalog["reused"])
                for key, label in catalog.items():
                    component = key.removeprefix("component:")
                    if key.startswith("component:") and component not in messages["Components"] and any(
                        label + " · " + state in plain for state in final_states
                    ):
                        messages["Components"].append(component)
                        print(f"Verified terminal completion for {component}", flush=True)
                        save()
            if catalog["recovery"] in plain[self.cursor:]:
                observed = [
                    key[10:] for key, label in catalog.items()
                    if key.startswith("component:") and label in plain[self.cursor:]
                    and label + " · " + catalog["failed"] in plain[self.cursor:]
                ]
                raise AssertionError(f"Installer requested recovery. Failed components: {observed}")
            if time.monotonic() >= deadline or not self.collect(deadline):
                # Never persist the transcript, which contains prompt answers.
                raise AssertionError(f"Expected terminal text {message!r}")

    def answer(self, key, value=""):
        self.expect(catalog[key])
        if value == "\x1b[D":
            self.pty.write(value)
            time.sleep(.15)
            value = ""
        self.pty.write(value + "\r")

    def finish(self, expected_status=0):
        deadline = time.monotonic() + 40
        while self.collect(deadline) and time.monotonic() < deadline:
            pass
        if self.pty.isalive() or self.pty.exitstatus != expected_status:
            raise AssertionError(f"Installer exit status {self.pty.exitstatus!r}")
        return ansi.sub("", self.raw).replace("\r", "")


def verify_dashboard():
    origin = "http://localhost:5000"
    client = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(CookieJar()))
    login = urllib.request.Request(
        origin + "/api/auth/sign-in/email",
        json.dumps({"email": email, "password": dashboard_password, "callbackURL": "/dashboard"}).encode(),
        {"Origin": origin, "Content-Type": "application/json"},
    )
    with client.open(login, timeout=15) as response:
        assert response.status == 200
    with client.open(origin + "/api/auth/get-session", timeout=15) as response:
        assert json.load(response)["user"]["email"] == email
    with client.open(origin + "/dashboard", timeout=15) as response:
        assert response.status == 200 and response.geturl() == origin + "/dashboard"


def verify_manual_start():
    wsl = Path(os.environ["SystemRoot"]) / "System32/wsl.exe"
    subprocess.run([str(wsl), "--terminate", "minecraft-os"], check=True, capture_output=True, timeout=45)
    deadline = time.monotonic() + 30
    while time.monotonic() < deadline:
        try:
            with socket.create_connection(("127.0.0.1", 5000), timeout=1):
                pass
        except OSError:
            messages["GuestStoppedBeforeManualStart"] = True
            save()
            break
        time.sleep(.5)
    else:
        raise AssertionError("The test dashboard remained reachable after terminating minecraft-os.")
    print("The test guest stopped. Starting it with the published --open command.", flush=True)
    terminal = Terminal("start --open")
    try:
        terminal.expect(catalog["localDashboard"], 160)
        terminal.finish()
        verify_dashboard()
        messages["AuthenticatedDashboardAfterManualStart"] = True
    finally:
        terminal.pty.close(force=True)
        save()


save()
terminal = Terminal("install")
try:
    terminal.expect(catalog["introduction"])
    terminal.expect(catalog["chooseDistro"])
    terminal.expect("minecraft-os")
    terminal.pty.write("\r")
    messages["DedicatedDistributionSelected"] = True
    terminal.answer("linuxUser", "\x7f" * len("mcctl") + "clackfixture")
    terminal.answer("linuxPassword", linux_password)
    terminal.answer("linuxPasswordConfirm", linux_password)
    terminal.answer("adminName", "Clack fixture")
    terminal.answer("adminEmail", email)
    terminal.answer("adminPassword", dashboard_password)
    terminal.answer("adminPasswordConfirm", dashboard_password)
    for key in ("lanConsole", "lanMinecraft", "autoStart"):
        terminal.answer(key)
    if sys.argv[2:] == ["--cancel-before-consent"]:
        terminal.expect(catalog["consent"])
        terminal.pty.write("\x03")
        output = terminal.finish(1223)
        assert "*" * 8 in output and linux_password not in output and dashboard_password not in output
        messages["PasswordPromptsMasked"] = True
        sys.exit(0)
    terminal.answer("consent", "\x1b[D")
    save()
    print("The packaged Clack wizard accepted the Japanese setup prompts.", flush=True)
    terminal.expect(catalog["done"], 20 * 60, track_progress=True)
    terminal.expect(catalog["localDashboard"], 160)
    terminal.answer("tailscalePrompt")
    output = terminal.finish()
    assert "*" * 8 in output and linux_password not in output and dashboard_password not in output
    messages["PasswordPromptsMasked"] = True
    for name in (
        "preflight", "wsl", "distribution", "provision", "services", "verify", "system",
        "docker-engine", "docker-cli", "containerd", "docker-buildx", "docker-compose",
        "nodejs", "npm", "pm2", "mcctl", "sqlite",
    ):
        label = catalog["component:" + name]
        assert any(label + " · " + catalog[key] in output for key in ("verified", "reused")), name
        if name not in messages["Components"]:
            messages["Components"].append(name)
    verify_dashboard()
    messages["AuthenticatedDashboard"] = True
    print("The Windows-local dashboard accepted the account created by the wizard.", flush=True)
    save()
finally:
    terminal.pty.close(force=True)
    save()

verify_manual_start()
