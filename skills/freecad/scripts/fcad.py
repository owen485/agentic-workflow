#!/usr/bin/env python3
"""Thin CLI over the FreeCAD MCP addon's XML-RPC server (127.0.0.1:9875).

Lets Claude drive FreeCAD from Bash without the native MCP tools being loaded.
Every subcommand exits non-zero on failure so mistakes are loud, not silent.
"""
import argparse
import base64
import os
import subprocess
import sys
import time
import xmlrpc.client

PORT = 9875
APP = "/Applications/FreeCAD.app"


def proxy(host="127.0.0.1"):
    return xmlrpc.client.ServerProxy(f"http://{host}:{PORT}", allow_none=True)


def alive(host="127.0.0.1"):
    try:
        return proxy(host).ping() is True
    except Exception:
        return False


def cmd_ping(a):
    if not alive(a.host):
        print("DOWN: no RPC server on %s:%d" % (a.host, PORT), file=sys.stderr)
        return 1
    print("ok:", proxy(a.host).get_rpc_status())
    return 0


def cmd_up(a):
    """Ensure FreeCAD is running with the RPC server listening."""
    if alive(a.host):
        print("already up")
        return 0
    if a.host != "127.0.0.1":
        print("remote host not reachable; start FreeCAD there", file=sys.stderr)
        return 1
    if not os.path.isdir(APP):
        print("FreeCAD not installed at " + APP, file=sys.stderr)
        return 1
    subprocess.run(["open", "-a", APP], check=False)
    for _ in range(a.wait):
        time.sleep(1)
        if alive():
            print("up")
            return 0
    print("FreeCAD launched but RPC never came up. See SKILL.md troubleshooting.",
          file=sys.stderr)
    return 1


def _run(a, code):
    r = proxy(a.host).execute_code(code, a.timeout)
    out = r.get("message") or ""
    if out:
        print(out)
    if not r.get("success"):
        print("FAILED: %r" % (r,), file=sys.stderr)
        return 1
    return 0


def cmd_exec(a):
    code = sys.stdin.read() if a.file == "-" else open(a.file).read()
    return _run(a, code)


def cmd_shot(a):
    if not a.no_fit:
        # A freshly-created spreadsheet often leaves its own tab frontmost, and
        # get_active_screenshot then has nothing renderable to capture. Force a
        # 3D view forward and fit the model before shooting.
        fit = """
import FreeCADGui as Gui
v = Gui.ActiveDocument.ActiveView
if not hasattr(v, "saveImage"):
    for vw in Gui.ActiveDocument.Document.Views:
        if hasattr(vw, "saveImage"):
            Gui.ActiveDocument.ActiveView = vw
            break
Gui.ActiveDocument.ActiveView.viewIsometric()
Gui.SendMsgToActiveView("ViewFit")
"""
        try:
            proxy(a.host).execute_code(fit, 60)
        except Exception:
            pass
    img = proxy(a.host).get_active_screenshot(a.view, a.width, a.height)
    if not img:
        print("active view does not support screenshots (spreadsheet/TechDraw?)",
              file=sys.stderr)
        return 1
    data = base64.b64decode(img)
    with open(a.out, "wb") as f:
        f.write(data)
    print("wrote %s (%d bytes)" % (a.out, len(data)))
    return 0


def cmd_docs(a):
    print(proxy(a.host).list_documents())
    return 0


def cmd_objects(a):
    for o in proxy(a.host).get_objects(a.doc):
        print(o.get("Name"), "|", o.get("TypeId"))
    return 0


def cmd_export(a):
    os.makedirs(a.outdir, exist_ok=True)
    stem = os.path.join(a.outdir, a.stem)
    code = f'''
import os
import FreeCAD as App, Mesh, Import
doc = App.getDocument({a.doc!r})
obj = doc.getObject({a.obj!r})
if obj is None:
    raise RuntimeError("no object named {a.obj}")
if not obj.Shape.isValid():
    raise RuntimeError("shape is invalid; refusing to export")
target = {stem!r} + ".FCStd"
if doc.FileName and os.path.abspath(doc.FileName) != os.path.abspath(target):
    doc.saveCopy(target)          # leaves the live doc pointing at its own file
else:
    doc.saveAs(target)
Mesh.export([obj], {stem!r} + ".stl")
Import.export([obj], {stem!r} + ".step")
bb = obj.Shape.BoundBox
print("exported %s  bbox %.2f x %.2f x %.2f  vol %.2f mm3" % (
    {a.obj!r}, bb.XLength, bb.YLength, bb.ZLength, obj.Shape.Volume))
'''
    return _run(a, code)


def cmd_measure(a):
    code = f'''
import FreeCAD as App
doc = App.getDocument({a.doc!r})
obj = doc.getObject({a.obj!r})
if obj is None:
    raise RuntimeError("no object named {a.obj}")
s = obj.Shape
bb = s.BoundBox
print("shapetype : %s" % s.ShapeType)
print("bbox      : %.3f x %.3f x %.3f mm" % (bb.XLength, bb.YLength, bb.ZLength))
print("volume    : %.3f mm3   area: %.3f mm2" % (s.Volume, s.Area))
print("valid     : %s   solids: %d   faces: %d" % (s.isValid(), len(s.Solids), len(s.Faces)))
# a boolean result is a Compound, which has no CenterOfMass of its own
if s.Solids:
    print("centre    : %s" % (s.Solids[0].CenterOfMass,))
print("PLA mass  : ~%.1f g" % (s.Volume / 1000.0 * 1.24))
'''
    return _run(a, code)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--host", default="127.0.0.1")
    p.add_argument("--timeout", type=int, default=180)
    sub = p.add_subparsers(dest="cmd", required=True)

    sub.add_parser("ping").set_defaults(fn=cmd_ping)
    u = sub.add_parser("up"); u.add_argument("--wait", type=int, default=90)
    u.set_defaults(fn=cmd_up)
    e = sub.add_parser("exec"); e.add_argument("file", help="script path, or - for stdin")
    e.set_defaults(fn=cmd_exec)
    s = sub.add_parser("shot"); s.add_argument("out")
    s.add_argument("--view", default="Isometric")
    s.add_argument("--width", type=int, default=1100)
    s.add_argument("--height", type=int, default=800)
    s.add_argument("--no-fit", action="store_true",
                   help="keep the current camera instead of isometric+ViewFit")
    s.set_defaults(fn=cmd_shot)
    sub.add_parser("docs").set_defaults(fn=cmd_docs)
    m = sub.add_parser("measure"); m.add_argument("doc"); m.add_argument("obj")
    m.set_defaults(fn=cmd_measure)
    o = sub.add_parser("objects"); o.add_argument("doc"); o.set_defaults(fn=cmd_objects)
    x = sub.add_parser("export")
    for arg in ("doc", "obj", "outdir", "stem"):
        x.add_argument(arg)
    x.set_defaults(fn=cmd_export)

    a = p.parse_args()
    sys.exit(a.fn(a))


if __name__ == "__main__":
    main()
