"""Serve the unpublished, fixture-only 3.3.0 tarballs inside the test distro."""

import base64
import hashlib
import json
import shutil
import sys
import tarfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit

packages = Path(sys.argv[1]) if len(sys.argv) == 2 else Path("/opt/mcctl-ms18-release")
address = "http://127.0.0.1:49185"
metadata = {}
tarballs = {}

for path in sorted(packages.glob("*.tgz")):
    with tarfile.open(path, "r:gz") as archive:
        with archive.extractfile("package/package.json") as source:
            package = json.load(source)
    name = package["name"]
    version = package["version"]
    if not name.startswith("@minecraft-docker/") or version != "3.3.0":
        raise ValueError(f"Unexpected fixture package: {name}@{version}")
    data = path.read_bytes()
    package["dist"] = {
        "tarball": f"{address}/tarballs/{path.name}",
        "shasum": hashlib.sha1(data).hexdigest(),
        "integrity": "sha512-" + base64.b64encode(hashlib.sha512(data).digest()).decode("ascii"),
    }
    metadata[name] = {
        "name": name,
        "dist-tags": {"latest": version},
        "versions": {version: package},
    }
    tarballs[path.name] = path

if len(metadata) != 5:
    raise ValueError("Expected exactly five candidate packages")


class Registry(BaseHTTPRequestHandler):
    def do_GET(self):
        path = unquote(urlsplit(self.path).path)
        if path.startswith("/tarballs/"):
            archive = tarballs.get(path.removeprefix("/tarballs/"))
            if archive is None:
                self.send_error(404)
                return
            self.send_response(200)
            self.send_header("Content-Type", "application/octet-stream")
            self.send_header("Content-Length", str(archive.stat().st_size))
            self.end_headers()
            with archive.open("rb") as source:
                shutil.copyfileobj(source, self.wfile)
            return

        package = metadata.get(path.removeprefix("/"))
        if not package:
            name, _, version = path.removeprefix("/").rpartition("/")
            package = metadata.get(name, {}).get("versions", {}).get(version)
        if not package:
            self.send_error(404)
            return
        payload = json.dumps(package, separators=(",", ":")).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)


ThreadingHTTPServer(("127.0.0.1", 49185), Registry).serve_forever()
