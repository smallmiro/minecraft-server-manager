"""Verify the published PowerShell ZIP in a Korean Windows pseudo console."""

import base64
from http.cookiejar import CookieJar
import json
import os
from pathlib import Path
from queue import Empty, Queue
import re
import secrets
import sys
from threading import Thread
from time import monotonic
import urllib.request

import pyte
from winpty import Backend, PtyProcess


payload = Path(sys.argv[1])
receipt = Path(sys.argv[2])
catalog = json.loads((payload / "locales/installer.ko.json").read_text(encoding="utf-8-sig"))
email = "zip-terminal@example.test"
linux_password = "LinuxAa1!" + secrets.token_hex(12)
dashboard_password = "DashboardAa1!" + secrets.token_hex(12)
components = ("ca-certificates", "docker-engine", "docker-compose", "nodejs", "npm", "pm2", "mcctl", "sqlite", "docker-service")
labels = {name: catalog["Components"].get(name, name) for name in components}
rows = {
    f'{catalog["Status" + status]}: {label}': name
    for name, label in labels.items()
    for status in ("Verified", "Reused", "Done")
}
ansi = re.compile(r'\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07]*\x07')
screen = pyte.Screen(200, 72)
stream = pyte.Stream(screen)
proof = {
    "PromptLanguage": None,
    "PasswordsMasked": False,
    "FinalGuestProgressColumns": {},
    "GuestProgressAligned": False,
    "DashboardAuthenticated": False,
    "BrowserLaunchWarning": None,
    "InstallerExitCode": None,
    "Stage": "launch",
}


def save():
    receipt.write_text(json.dumps(proof, ensure_ascii=False, indent=2), encoding="utf-8")


def verify_dashboard():
    origin = "http://localhost:5000"
    client = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(CookieJar()))
    request = urllib.request.Request(
        origin + "/api/auth/sign-in/email",
        json.dumps({"email": email, "password": dashboard_password, "callbackURL": "/dashboard"}).encode(),
        {"Origin": origin, "Content-Type": "application/json"},
    )
    with client.open(request, timeout=15) as response:
        assert response.status == 200
    with client.open(origin + "/api/auth/get-session", timeout=15) as response:
        assert json.load(response)["user"]["email"] == email
    with client.open(origin + "/dashboard", timeout=15) as response:
        assert response.status == 200 and response.geturl() == origin + "/dashboard"


class Console:
    def __init__(self):
        script = str(payload / "install.ps1").replace("'", "''")
        command = f"& '{script}' -Locale ko -LanConsole Disabled -LanMinecraft Disabled -NoAutoStart -NoTelemetry; exit $LASTEXITCODE"
        encoded = base64.b64encode(command.encode("utf-16-le")).decode("ascii")
        shell = Path(os.environ["SystemRoot"]) / "System32/WindowsPowerShell/v1.0/powershell.exe"
        self.pty = PtyProcess.spawn(
            [str(shell), "-NoLogo", "-NoProfile", "-ExecutionPolicy", "RemoteSigned", "-EncodedCommand", encoded],
            cwd=str(payload), env={**os.environ, "TERM": "xterm-256color"}, dimensions=(72, 200), backend=Backend.ConPTY,
        )
        self.pending = Queue()
        self.output = []
        self.cursor = 0
        Thread(target=self.read, daemon=True).start()

    def read(self):
        try:
            while True:
                self.pending.put(self.pty.read(4096))
        except (EOFError, ConnectionAbortedError):
            self.pending.put(None)

    @property
    def plain(self):
        return ansi.sub("", "".join(self.output)).replace("\r", "")

    def collect(self, deadline):
        try:
            chunk = self.pending.get(timeout=max(0.05, deadline - monotonic()))
        except Empty:
            return False
        if chunk is None:
            return False
        self.output.append(chunk)
        stream.feed(chunk)
        for line in screen.display:
            name = rows.get(line.strip())
            if name:
                column = len(line) - len(line.lstrip())
                previous = proof["FinalGuestProgressColumns"].get(name, 0)
                if name not in proof["FinalGuestProgressColumns"] or column > previous:
                    proof["FinalGuestProgressColumns"][name] = column
                    save()
        return True

    def wait_for(self, text, timeout=45):
        deadline = monotonic() + timeout
        while True:
            plain = self.plain
            position = plain.find(text, self.cursor)
            if position >= 0:
                self.cursor = position + len(text)
                return
            if catalog["RecoverySelect"] in plain[self.cursor:]:
                self.pty.write("4\r")
                raise AssertionError("The installer opened its localized recovery menu.")
            if monotonic() >= deadline or not self.collect(deadline):
                raise AssertionError(f"Timed out waiting for the expected screen in the {proof['Stage']} stage.")

    def answer(self, prompt, value):
        self.wait_for(prompt)
        self.pty.write(value + "\r")

    def finish(self):
        deadline = monotonic() + 50
        while self.collect(deadline) and monotonic() < deadline:
            pass
        proof["InstallerExitCode"] = self.pty.exitstatus
        assert not self.pty.isalive() and self.pty.exitstatus == 0, "The PowerShell installer did not exit successfully."


save()
console = Console()
try:
    proof["Stage"] = "account prompts"
    console.answer(catalog["LinuxUser"].split("{0}")[0].strip(), "zipfixture")
    console.answer(catalog["LinuxPassword"] + ":", linux_password)
    console.answer(catalog["LinuxConfirmation"] + ":", linux_password)
    console.answer(catalog["AdminEmail"] + ":", email)
    console.answer(catalog["AdminName"] + ":", "ZIP Terminal")
    console.answer(catalog["AdminPassword"] + ":", dashboard_password)
    proof["PromptLanguage"] = "ko"
    proof["Stage"] = "guest provisioning and dashboard setup"
    save()
    console.wait_for(catalog["Dashboard"], 17 * 60)
    console.finish()
    verify_dashboard()
    proof["DashboardAuthenticated"] = True
    proof["BrowserLaunchWarning"] = catalog["DashboardBrowser"] in console.plain
    proof["Stage"] = "complete"
finally:
    plain = console.plain
    proof["PasswordsMasked"] = "*" * 8 in plain and linux_password not in plain and dashboard_password not in plain
    columns = proof["FinalGuestProgressColumns"]
    proof["GuestProgressAligned"] = all(columns.get(name) == 0 for name in components)
    console.pty.close(force=True)
    save()

assert proof["PasswordsMasked"], "The console did not consistently mask the fixture passwords."
assert proof["GuestProgressAligned"], "The expected Linux component results did not all start at column zero."
