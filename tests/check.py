"""Run against an isolated FotoLab process and SQLite database; standard library only."""
import argparse
import base64
import concurrent.futures
import http.cookiejar
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import struct
import subprocess
import tempfile
import time
import urllib.error
import urllib.request
import zlib

ROOT = Path(__file__).resolve().parents[1]
DLL = ROOT / "Server/bin/Debug/net10.0/FotoLab.dll"


class Host:
    def __init__(self, folder):
        self.folder = Path(folder)
        self.process = None

    def start(self):
        dotnet = os.environ.get("DOTNET") or shutil.which("dotnet")
        self.log = (self.folder / "server.log").open("w")
        self.process = subprocess.Popen(
            [dotnet, str(DLL), "--urls", "http://127.0.0.1:0"], cwd=ROOT / "Server",
            env={**os.environ, "StoragePath": str(self.folder / "data"), "ASPNETCORE_ENVIRONMENT": "Production"},
            stdout=self.log, stderr=subprocess.STDOUT)
        for _ in range(150):
            output = (self.folder / "server.log").read_text()
            match = re.search(r"Now listening on: (http://127\.0\.0\.1:\d+)", output)
            if match:
                self.url = match.group(1)
                return
            if self.process.poll() is not None:
                raise RuntimeError(output[-2000:])
            time.sleep(.1)
        raise RuntimeError("Server did not start")

    def stop(self):
        if self.process:
            self.process.terminate()
            self.process.wait(timeout=10)
            self.log.close()


class Client:
    def __init__(self, host):
        self.host = host
        self.jar = http.cookiejar.CookieJar()
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.jar))

    def call(self, method, path, body=None, header=True):
        headers = {"Content-Type": "application/json"}
        if header:
            headers["X-FotoLab"] = "studio"
        raw = json.dumps(body).encode() if body is not None else None
        request = urllib.request.Request(self.host.url + "/api/" + path, method=method, data=raw, headers=headers)
        try:
            response = self.opener.open(request, timeout=15)
        except urllib.error.HTTPError as error:
            response = error
        with response:
            raw = response.read()
            return response.status, json.loads(raw) if raw and "json" in response.headers.get("Content-Type", "") else None


def png(width=8, height=8):
    def chunk(tag, payload):
        return struct.pack(">I", len(payload)) + tag + payload + struct.pack(">I", zlib.crc32(tag + payload))
    header = chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0))
    pixels = zlib.compress((b"\0" + b"\x61\xc2\x57" * width) * height)
    return "data:image/png;base64," + base64.b64encode(b"\x89PNG\r\n\x1a\n" + header + chunk(b"IDAT", pixels) + chunk(b"IEND", b"")).decode()


def payload():
    return {"name": "Тест", "source": png(), "preview": png(), "version": 0, "scene": {
        "crop": {"x": 0, "y": 0, "w": 8, "h": 8}, "turn": 0, "flip": False,
        "brightness": 100, "contrast": 100, "saturation": 100, "layers": []}}


def run_api(host):
    a, b = Client(host), Client(host)
    credentials = {"email": "owner@example.test", "password": "Correct-Horse-17"}
    total = 0

    def expect(label, actual, expected):
        nonlocal total
        if actual != expected:
            raise AssertionError(f"{label}: expected {expected!r}, got {actual!r}")
        total += 1
        print(f"PASS  {label}")

    expect("guest gallery", a.call("GET", "projects")[0], 401)
    expect("unknown API", a.call("GET", "missing")[0], 404)
    for label, field, value in [("invalid email", "email", "wrong"), ("blank email", "email", " "),
                                ("short password", "password", "a"*7), ("long password", "password", "a"*129)]:
        expect(label, a.call("POST", "account/register", {**credentials, field: value})[0], 400)
    expect("register", a.call("POST", "account/register", credentials)[0], 200)
    expect("duplicate normalized email", b.call("POST", "account/register", {**credentials, "email":" OWNER@EXAMPLE.TEST "})[0], 409)
    expect("wrong password", b.call("POST", "account/login", {**credentials, "password":"incorrect"})[0], 401)
    expect("second user", b.call("POST", "account/register", {**credentials, "email":"second@example.test"})[0], 200)
    expect("request header required", a.call("POST", "account/logout", header=False)[0], 403)
    expect("current user", a.call("GET", "account/me")[1]["email"], credentials["email"])
    status, created = a.call("POST", "projects", payload())
    expect("create project", status, 201)
    path = "projects/" + created["id"]
    expect("get own project", a.call("GET", path)[1]["scene"], payload()["scene"])
    expect("private list", b.call("GET", "projects")[1], [])
    for method in ["GET", "PUT", "DELETE"]:
        expect("owner isolation " + method, b.call(method, path+"?version=1", payload() if method=="PUT" else None)[0], 404)

    text_layer = {"kind":"text","id":"label","name":"Текст","text":"Привіт","visible":True,"opacity":100,
                  "color":"#f06030","size":10,"x":0,"y":0}
    photo = {**text_layer, "kind":"photo","source":png(),"width":6}
    brush = {**text_layer, "kind":"brush","points":[{"x":0,"y":1}]}
    cases = [
        ("empty name", "name", ""), ("spaces in name", "name","   "), ("101-character name","name","а"*101),
        ("broken base64", "source","data:image/png;base64,iVBORw0KGgo"+"?"*60),
        ("truncated PNG","source",png()[:-8]), ("invalid preview","preview","wrong"),
        ("mismatched MIME","source",png().replace("image/png","image/jpeg")),
        ("oversized source","source",png(2049,1)), ("oversized thumbnail","preview",png(221,1)),
        ("no scene","scene",None), ("crop outside source","scene.crop.w",9), ("crop starts outside","scene.crop.x",1),
        ("zero crop","scene.crop.h",0), ("fractional crop","scene.crop.w",1.5),
        ("unknown rotation","scene.turn",4), ("string flip","scene.flip","false"),
        ("negative brightness","scene.brightness",-1), ("high contrast","scene.contrast",201),
        ("layers object","scene.layers",{}), ("duplicate layer IDs","scene.layers",[text_layer,text_layer]),
        ("unknown layer type","scene.layers",[{**text_layer,"kind":"other"}]),
        ("blank caption","scene.layers",[{**text_layer,"text":" "}]),
        ("oversize caption","scene.layers",[{**text_layer,"text":"A"*161}]),
        ("invalid color","scene.layers",[{**text_layer,"color":"#xyzxyz"}]),
        ("invalid opacity","scene.layers",[{**text_layer,"opacity":101}]),
        ("empty brush","scene.layers",[{**brush,"points":[]}]),
        ("bad coordinate","scene.layers",[{**brush,"points":[{"x":True,"y":1}]}]),
        ("6001 brush points","scene.layers",[{**brush,"points":[{"x":0,"y":0}]*6001}]),
        ("invalid photo width","scene.layers",[{**photo,"width":0}]),
        ("broken photo","scene.layers",[{**photo,"source":png()[:-8]}]),
        ("oversize photo","scene.layers",[{**photo,"source":png(1025,1)}]),
        ("13 photos","scene.layers",[{**photo,"id":str(i)} for i in range(13)]),
        ("101 layers","scene.layers",[{**text_layer,"id":str(i)} for i in range(101)])]
    for label, key, value in cases:
        data = payload()
        data["version"] = 1
        target = data
        parts = key.split(".")
        for part in parts[:-1]:
            target = target[part]
        target[parts[-1]] = value
        if key == "source":
            status = a.call("POST","projects",data)[0]
        else:
            status = a.call("PUT",path,data)[0]
        expect(label,status,400)
    expect("rejected edits keep revision",a.call("GET",path)[1]["version"],1)
    expect("rejected imports create no entries",len(a.call("GET","projects")[1]),1)

    data = payload()
    data["name"] = "я"*100
    data["scene"].update(turn=3, brightness=0, saturation=200, flip=True)
    data["scene"]["layers"] = [{**photo,"id":str(i)} for i in range(12)] + [
        {**text_layer,"id":str(i),"opacity":0} for i in range(12,99)] + [
        {**brush,"id":"99","points":[{"x":0,"y":0}]*6000}]
    expect("valid exact layer, stroke, name, filter limits", a.call("POST","projects",data)[0],201)
    edit = {**payload(),"version":1}
    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(lambda name: a.call("PUT",path,{**edit,"name":name})[0], ["Перша","Друга"]))
    expect("concurrent writes: one winner", sorted(results),[200,409])
    expect("stale delete",a.call("DELETE",path+"?version=1")[0],409)
    expect("current revision after concurrent writes",a.call("GET",path)[1]["version"],2)
    host.stop()
    host.start()
    expect("cookie and data persist across server restart",a.call("GET",path)[1]["version"],2)
    expect("delete current revision",a.call("DELETE",path+"?version=2")[0],204)
    expect("deleted item absent",a.call("GET",path)[0],404)
    expect("logout",a.call("POST","account/logout")[0],204)
    expect("logout invalidates client access",a.call("GET","projects")[0],401)
    expect("login again",a.call("POST","account/login",credentials)[0],200)
    # Simulate the schema of the release that predates profiles inside the temporary database.
    previously_saved = a.call("GET","projects")[1][0]["id"]
    host.stop()
    with sqlite3.connect(host.folder/"data"/"studio.db") as old_db:
        old_db.execute("DROP TABLE MemberProfiles")
    host.start()
    expect("upgrade preserves old project", a.call("GET","projects/"+previously_saved)[0],200)
    expect("old account gets default format", a.call("GET","account/me")[1]["exportFormat"],"png")
    expect("guest cannot update profile",Client(host).call("PUT","account/profile",{})[0],401)
    expect("blank display name",a.call("PUT","account/profile",{"displayName":"   ","exportFormat":"png"})[0],400)
    expect("unsupported format",a.call("PUT","account/profile",{"displayName":"Name","exportFormat":"pdf"})[0],400)
    expect("saved profile", a.call("PUT","account/profile",{"displayName":" Користувач ","exportFormat":"jpeg"})[1]["displayName"],"Користувач")
    alt=Client(host)
    expect("second session",alt.call("POST","account/login",credentials)[0],200)
    expect("format persists",alt.call("GET","account/me")[1]["exportFormat"],"jpeg")
    password=credentials["password"]
    expect("wrong current password",a.call("PUT","account/email",{"email":"new@example.test","currentPassword":"wrong"})[0],400)
    expect("unavailable email",a.call("PUT","account/email",{"email":"second@example.test","currentPassword":password})[0],409)
    expect("duplicate leaves old session active",alt.call("GET","projects")[0],200)
    expect("change email",a.call("PUT","account/email",{"email":"NEW@example.test","currentPassword":password})[1]["email"],"new@example.test")
    expect("email change revokes other session",alt.call("GET","projects")[0],401)
    expect("old email login",alt.call("POST","account/login",credentials)[0],401)
    credentials["email"]="new@example.test"
    expect("new email login",alt.call("POST","account/login",credentials)[0],200)
    expect("weak replacement",a.call("PUT","account/password",{"currentPassword":password,"newPassword":"short"})[0],400)
    expect("unchanged password",a.call("PUT","account/password",{"currentPassword":password,"newPassword":password})[0],400)
    expect("password changed",a.call("PUT","account/password",{"currentPassword":password,"newPassword":"Updated-Pass42"})[0],200)
    expect("password change revokes other session",alt.call("GET","projects")[0],401)
    expect("old password invalid",alt.call("POST","account/login",credentials)[0],401)
    credentials["password"]="Updated-Pass42"
    expect("updated password login",alt.call("POST","account/login",credentials)[0],200)
    expect("updated account owns original catalog",alt.call("GET","projects/"+previously_saved)[0],200)
    for length in (8,128):
        entry={"email":f"limit{length}@example.test","password":"a"*length}
        expect(f"valid password length {length}",b.call("POST","account/register",entry)[0],200)
    # Use a fresh limiter window to check its configured edge deterministically.
    host.stop()
    host.start()
    for _ in range(25):
        status,_ = b.call("POST","account/login",{"email":"","password":""})
        assert status == 401
    expect("26th account request in window", b.call("POST","account/login",credentials)[0],429)
    print(f"API: {total} passed")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--browser", choices=["chromium","webkit"], help="run the UI suite instead of the API suite")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="fotolab-tests-") as folder:
        server = Host(folder)
        try:
            server.start()
            if args.browser:
                subprocess.run(["node", str(ROOT/"tests/browser.cjs"), server.url, args.browser], check=True, timeout=150)
            else:
                run_api(server)
        finally:
            server.stop()
