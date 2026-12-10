"""Exercise both launchers against the local-service test database and Redis."""
import contextlib
import json
import os
from pathlib import Path
import socket
import subprocess
import tempfile
import time
import unittest
from urllib.error import URLError
from urllib.request import Request, urlopen


SCRIPT = Path(__file__).resolve().with_name("local-service.sh")
LOOPBACK = "127.0.0.1"


def free_port():
    with socket.socket() as sock:
        sock.bind((LOOPBACK, 0))
        return sock.getsockname()[1]


def get(port, path, *, plaza=False):
    headers = {"X-Internal-Token": "local-plaza-test-only"} if plaza else {"X-User-Id": "72"}
    request = Request(f"http://{LOOPBACK}:{port}{path}", headers=headers)
    with urlopen(request, timeout=2) as response:
        return response.status, json.load(response)


@contextlib.contextmanager
def service(name, port, env, log):
    with subprocess.Popen([SCRIPT, name], env=env, stdout=log, stderr=log) as child:
        try:
            deadline = time.monotonic() + 45
            while time.monotonic() < deadline:
                if child.poll() is not None:
                    raise AssertionError(f"{name} exited before listening: {child.returncode}")
                try:
                    plaza = name == "plaza-server"
                    if get(port, "/readyz" if plaza else "/healthz", plaza=plaza) == (200, {"ok": True}):
                        break
                except (URLError, TimeoutError):
                    pass
                time.sleep(0.1)
            else:
                raise AssertionError(f"{name} did not pass its health check")
            yield
        finally:
            child.terminate()
            try:
                child.wait(timeout=10)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait()
                raise
        if child.returncode != 0:
            raise AssertionError(f"{name} exited with {child.returncode}")


class Plaza01LocalStartup(unittest.TestCase):
    def test_plaza_and_profile_launchers(self):
        # Use the same migrated, disposable dependencies as the Go integration suite.
        env = dict(os.environ, FUN_PG_DSN=os.environ["FUN_PROFILE_TEST_PG_DSN"],
                   FUN_REDIS_ADDR=os.environ["FUN_PROFILE_TEST_REDIS_ADDR"])
        env.pop("PLAZA_INTERNAL_TOKEN", None)
        env.pop("FUN_PRACTICE_CONFIG", None)
        admin = free_port()
        env.update(PLAZA_WS_ADDR=f"{LOOPBACK}:0", PLAZA_ADMIN_ADDR=f"{LOOPBACK}:{admin}")
        with tempfile.TemporaryFile() as log:
            with service("plaza-server", admin, env, log):
                self.assertEqual(get(admin, "/healthz", plaza=True), (200, {"ok": True}))

            port = free_port()
            env.update(FUN_PORT=str(port), FUN_AUTH_MODE="dev-header")
            with service("profile-api", port, env, log):
                status, config = get(port, "/api/config")
                self.assertEqual(status, 200)
                plaza = config.pop("plaza")
                self.assertEqual(plaza, {"capacity": 20, "idleKickSeconds": 600,
                                         "showNicknames": True, "backgroundLeaveSeconds": 30})

            env["PLAZA_INTERNAL_TOKEN"] = ""
            rejected = subprocess.run([SCRIPT, "plaza-server"], env=env, capture_output=True, timeout=45)
            self.assertNotEqual(rejected.returncode, 0)
            self.assertIn(b"PLAZA_INTERNAL_TOKEN is required", rejected.stderr)
            with service("profile-api", port, env, log):
                self.assertEqual(get(port, "/api/config"), (200, config))
            log.seek(0)
            self.assertIn(b"PLAZA_INTERNAL_TOKEN is required", log.read())


if __name__ == "__main__":
    unittest.main(verbosity=2)
