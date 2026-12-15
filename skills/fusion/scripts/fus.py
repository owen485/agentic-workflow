#!/usr/bin/env python3
"""fus.py — drive Autodesk Fusion through its built-in MCP server (stdlib only).

Fusion ships a local MCP server (Preferences > General > API > "Fusion MCP Server",
default http://127.0.0.1:27182/mcp). This wraps it for the shell, the same way
fcad.py wraps FreeCAD's RPC. Every command exits non-zero on failure.

  up                          ensure Fusion is running and the MCP port answers
  ping                        version, open documents, active product
  new                         new parametric design document (becomes active)
  exec <file.py|-> [--ro]     run Python inside Fusion; bare code is wrapped in run()
  shot <out.png> [--dir iso-top-right] [--width W --height H] [--opaque] [--no-fit]
  docs                        open documents
  params                      list user parameters
  param <name> <expr>         set (or create) a user parameter, e.g.  param width "42 mm"
  measure                     every body: bbox, volume, area, mass, validity (mm/g)
  export <outdir> <stem> [--formats step,stl,f3d] [--body NAME]
  api <regex> [--category class|member|description|all] [--filter adsk.fusion.Extrude]
  call <tool> '<json-args>'   raw MCP tool call (escape hatch)
"""
import argparse, base64, json, os, subprocess, sys, textwrap, time, urllib.request, urllib.error

URL = os.environ.get("FUSION_MCP_URL", "http://127.0.0.1:27182/mcp")
LAUNCHER = os.path.expanduser("~/Applications/Autodesk Fusion.app")


class MCP:
    def __init__(self, url=URL, timeout=int(os.environ.get("FUS_TIMEOUT", "300"))):
        self.url, self.timeout, self.sid, self.n = url, timeout, None, 0
        self._rpc("initialize", {"protocolVersion": "2025-06-18", "capabilities": {},
                                  "clientInfo": {"name": "fus.py", "version": "1"}})
        self._post({"jsonrpc": "2.0", "method": "notifications/initialized"})

    def _post(self, body):
        h = {"Content-Type": "application/json", "Accept": "application/json, text/event-stream"}
        if self.sid:
            h["Mcp-Session-Id"] = self.sid
        req = urllib.request.Request(self.url, json.dumps(body).encode(), h)
        with urllib.request.urlopen(req, timeout=self.timeout) as r:
            self.sid = self.sid or r.headers.get("MCP-Session-Id")
            text = r.read().decode("utf-8", "replace")
        if not text.strip():
            return None
        if text.lstrip().startswith("{"):
            return json.loads(text)
        # SSE framing: take the last data: line that parses
        for line in reversed(text.splitlines()):
            if line.startswith("data:"):
                return json.loads(line[5:])
        raise RuntimeError(f"unparseable MCP reply: {text[:300]}")

    def _rpc(self, method, params):
        self.n += 1
        d = self._post({"jsonrpc": "2.0", "id": self.n, "method": method, "params": params})
        if "error" in d:
            raise RuntimeError(f"MCP error: {d['error']}")
        return d["result"]

    def tool(self, name, args):
        """Call a tool and return the decoded payload (dict when the text is JSON)."""
        res = self._rpc("tools/call", {"name": name, "arguments": args})
        out = []
        for c in res.get("content", []):
            if c.get("type") == "text":
                try:
                    out.append(json.loads(c["text"]))
                except ValueError:
                    out.append(c["text"])
            elif c.get("type") == "image":
                out.append({"type": "image", "mimeType": c.get("mimeType"), "base64Data": c.get("data")})
        if res.get("isError"):
            raise RuntimeError(json.dumps(out, indent=1)[:4000])
        return out[0] if len(out) == 1 else out


def port_up():
    try:
        MCP(timeout=5)
        return True
    except Exception:
        return False


def die(msg, code=1):
    print(msg, file=sys.stderr)
    sys.exit(code)


def run_script(code, read_only=False):
    """Execute Python in Fusion. Bare code (no `def run`) is wrapped for you."""
    if "def run(" not in code:
        code = ("import adsk.core, adsk.fusion, adsk.cam, math, json\n"
                "def run(_context: str):\n"
                "    app = adsk.core.Application.get()\n"
                "    design = adsk.fusion.Design.cast(app.activeProduct)\n"
                "    root = design.rootComponent if design else None\n"
                + textwrap.indent(code, "    ") + "\n")
    obj = {"script": code}
    if read_only:
        obj["readOnly"] = True
    r = MCP().tool("fusion_mcp_execute", {"featureType": "script", "object": obj})
    if isinstance(r, dict):
        if not r.get("success", True):
            die(r.get("message") or r.get("error") or json.dumps(r))
        return r.get("message", "")
    # Refusals ("Cannot perform 'script' while a command dialog is open…") come back as bare
    # text rather than the {"success", "message"} envelope — treat anything else as failure.
    die(f"{r}\n(check the open command: fus.py call fusion_mcp_read '{{\"queryType\":\"activeCommand\"}}')")


def fusion_json(code, read_only=True):
    """Run code that ends by print(json.dumps(...)); return the parsed object."""
    out = run_script(code, read_only).strip()
    return json.loads(out.splitlines()[-1])


# ---------------------------------------------------------------- commands
def cmd_up(a):
    if port_up():
        print(f"Fusion MCP up at {URL}")
        return
    running = subprocess.run(["pgrep", "-f", "Autodesk Fusion.app/Contents/MacOS/Autodesk Fusion"],
                             capture_output=True).returncode == 0
    if not running:
        print("launching Fusion…")
        subprocess.run(["open", LAUNCHER], check=True)
    deadline = time.time() + a.timeout
    while time.time() < deadline:
        if port_up():
            print(f"Fusion MCP up at {URL}")
            return
        time.sleep(3)
    die(f"Fusion never answered on {URL}. If it's still signing in or updating, rerun `up`; otherwise tick "
        "Preferences > General > API > 'Fusion MCP Server' (port 27182).")


def cmd_ping(a):
    print(run_script(
        "import sys\n"
        "print('fusion', app.version, '| python', sys.version.split()[0])\n"
        "print('docs:', [d.name for d in app.documents])\n"
        "p = app.activeProduct\n"
        "print('active:', p.objectType if p else None)\n"
        "if design: print('units:', design.unitsManager.defaultLengthUnits, '| designType:', "
        "'parametric' if design.designType == adsk.fusion.DesignTypes.ParametricDesignType else 'direct')\n",
        read_only=True))


def cmd_new(a):
    # No name argument: the root component can't be renamed ("root component name cannot be
    # changed"); it takes the document's name, which is set on first save.
    print(run_script(
        "doc = app.documents.add(adsk.core.DocumentTypes.FusionDesignDocumentType)\n"
        "design = adsk.fusion.Design.cast(app.activeProduct)\n"
        "design.designType = adsk.fusion.DesignTypes.ParametricDesignType\n"
        "print('new design:', doc.name, '| units:', design.unitsManager.defaultLengthUnits)\n"))


def cmd_exec(a):
    code = sys.stdin.read() if a.file == "-" else open(a.file).read()
    out = run_script(code, a.ro)
    if out:
        print(out, end="" if out.endswith("\n") else "\n")


VIEWS = {"front": "Front", "back": "Back", "top": "Top", "bottom": "Bottom", "left": "Left", "right": "Right",
         "iso-top-right": "IsoTopRight", "iso-top-left": "IsoTopLeft",
         "iso-bottom-right": "IsoBottomRight", "iso-bottom-left": "IsoBottomLeft"}


def cmd_shot(a):
    # The read tool's own `direction` is applied only for the capture and doesn't fit, so the
    # model ends up a speck -- set the camera ourselves (it persists; the user sees it too).
    if a.dir != "current" or not a.no_fit:
        orient = VIEWS.get(a.dir)
        run_script(
            "vp = app.activeViewport\n"
            "cam = vp.camera\n"
            + (f"cam.viewOrientation = adsk.core.ViewOrientations.{orient}ViewOrientation\n" if orient else "")
            + f"cam.isFitView = {not a.no_fit}\n"
            "cam.isSmoothTransition = False\n"
            "vp.camera = cam\n"
            + ("vp.fit()\n" if not a.no_fit else ""), read_only=True)
    args = {"queryType": "screenshot", "direction": "current", "transparentBackground": not a.opaque}
    if a.width:
        args["width"] = a.width
    if a.height:
        args["height"] = a.height
    r = MCP().tool("fusion_mcp_read", args)
    items = r if isinstance(r, list) else [r]
    for it in items:
        if isinstance(it, dict) and it.get("base64Data"):
            os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)
            with open(a.out, "wb") as f:
                f.write(base64.b64decode(it["base64Data"]))
            print(os.path.abspath(a.out))
            return
    die(f"no image in reply: {json.dumps(r)[:500]}")


def cmd_docs(a):
    print(json.dumps(MCP().tool("fusion_mcp_read", {"queryType": "document", "operation": "open"}), indent=1))


PARAMS_JSON = """
rows = []
for p in design.userParameters:
    rows.append({'name': p.name, 'expression': p.expression, 'value_cm_or_rad': p.value,
                 'unit': p.unit, 'comment': p.comment})
print(json.dumps(rows))
"""


def cmd_params(a):
    for p in fusion_json(PARAMS_JSON):
        print(f"{p['name']:<20} {p['expression']:<18} {p['comment']}")


def cmd_param(a):
    print(run_script(
        f"name, expr = {a.name!r}, {a.expr!r}\n"
        "p = design.userParameters.itemByName(name)\n"
        "if p:\n"
        "    p.expression = expr\n"
        "    print('set', name, '=', p.expression)\n"
        "else:\n"
        "    design.userParameters.add(name, adsk.core.ValueInput.createByString(expr), "
        "design.unitsManager.defaultLengthUnits, '')\n"
        "    print('created', name, '=', expr)\n"))


MEASURE = """
out = []
for comp in [root] + [o.component for o in root.allOccurrences]:
    for b in comp.bRepBodies:
        bb = b.boundingBox
        props = b.getPhysicalProperties(adsk.fusion.CalculationAccuracy.HighCalculationAccuracy)
        out.append({
            'component': comp.name, 'body': b.name, 'solid': b.isSolid, 'visible': b.isVisible,
            'size_mm': [round((bb.maxPoint.x - bb.minPoint.x) * 10, 4),
                        round((bb.maxPoint.y - bb.minPoint.y) * 10, 4),
                        round((bb.maxPoint.z - bb.minPoint.z) * 10, 4)],
            'min_mm': [round(bb.minPoint.x * 10, 4), round(bb.minPoint.y * 10, 4), round(bb.minPoint.z * 10, 4)],
            'volume_mm3': round(props.volume * 1000, 3),
            'area_mm2': round(props.area * 100, 3),
            'mass_g': round(props.mass * 1000, 3),
            'material': b.material.name if b.material else None,
            'faces': b.faces.count,
        })
bad = [t.name + ': ' + (t.errorOrWarningMessage or str(t.healthState)) for t in design.timeline if not t.isGroup and t.healthState != adsk.fusion.FeatureHealthStates.HealthyFeatureHealthState] if design.designType == adsk.fusion.DesignTypes.ParametricDesignType else []
print(json.dumps({'bodies': out, 'unhealthy_timeline': bad}))
"""


def cmd_measure(a):
    print(json.dumps(fusion_json(MEASURE), indent=1))


EXPORT = """
outdir, stem, formats, body_name = {outdir!r}, {stem!r}, {formats!r}, {body!r}
import os
os.makedirs(outdir, exist_ok=True)
em = design.exportManager
target = root
if body_name:
    target = next((b for c in [root] + [o.component for o in root.allOccurrences]
                   for b in c.bRepBodies if b.name == body_name), None)
    if target is None:
        raise RuntimeError('no body named ' + body_name)
bad = [t.name for t in design.timeline if not t.isGroup and t.healthState == adsk.fusion.FeatureHealthStates.ErrorFeatureHealthState] if design.designType == adsk.fusion.DesignTypes.ParametricDesignType else []
if bad:
    raise RuntimeError('refusing to export: timeline errors in ' + ', '.join(bad))
written = []
for fmt in formats:
    path = os.path.join(outdir, stem + '.' + fmt)
    if fmt == 'step':
        opts = em.createSTEPExportOptions(path, root)
    elif fmt == 'stl':
        opts = em.createSTLExportOptions(target, path)
        opts.meshRefinement = adsk.fusion.MeshRefinementSettings.MeshRefinementHigh
        opts.isBinaryFormat = True
    elif fmt == 'f3d':
        opts = em.createFusionArchiveExportOptions(path, root)
    elif fmt == 'iges':
        opts = em.createIGESExportOptions(path, root)
    elif fmt == 'obj':
        opts = em.createOBJExportOptions(target, path)
    elif fmt == '3mf':
        opts = em.createC3MFExportOptions(target, path)
    else:
        raise RuntimeError('unknown format ' + fmt)
    if not em.execute(opts):
        raise RuntimeError('export failed: ' + fmt)
    written.append(path)
print(json.dumps(written))
"""


def cmd_export(a):
    outdir = os.path.abspath(os.path.expanduser(a.outdir))
    formats = [f.strip().lower() for f in a.formats.split(",") if f.strip()]
    paths = fusion_json(EXPORT.format(outdir=outdir, stem=a.stem, formats=formats, body=a.body), read_only=False)
    missing = [p for p in paths if not os.path.exists(p) or os.path.getsize(p) == 0]
    for p in paths:
        print(f"{p}  ({os.path.getsize(p) if os.path.exists(p) else 0} bytes)")
    if missing:
        die(f"export reported success but these are missing/empty: {missing}")


def cmd_api(a):
    args = {"queryType": "apiDocumentation", "searchPattern": a.pattern, "apiCategory": a.category}
    if a.filter:
        args["filter"] = a.filter
    print(json.dumps(MCP().tool("fusion_mcp_read", args), indent=1)[: a.max])


def cmd_call(a):
    print(json.dumps(MCP().tool(a.tool, json.loads(a.args)), indent=1))


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sp = ap.add_subparsers(dest="cmd", required=True)
    s = sp.add_parser("up"); s.add_argument("--timeout", type=int, default=240); s.set_defaults(f=cmd_up)
    sp.add_parser("ping").set_defaults(f=cmd_ping)
    sp.add_parser("new").set_defaults(f=cmd_new)
    s = sp.add_parser("exec"); s.add_argument("file"); s.add_argument("--ro", action="store_true",
                                                                       help="read-only (allowed mid-command)"); s.set_defaults(f=cmd_exec)
    s = sp.add_parser("shot"); s.add_argument("out")
    s.add_argument("--dir", default="current", choices=["current", "front", "back", "bottom", "top", "left", "right",
                                                         "iso-bottom-left", "iso-bottom-right", "iso-top-left", "iso-top-right"])
    s.add_argument("--width", type=int); s.add_argument("--height", type=int)
    s.add_argument("--opaque", action="store_true")
    s.add_argument("--no-fit", action="store_true", help="keep the camera zoom as-is"); s.set_defaults(f=cmd_shot)
    sp.add_parser("docs").set_defaults(f=cmd_docs)
    sp.add_parser("params").set_defaults(f=cmd_params)
    s = sp.add_parser("param"); s.add_argument("name"); s.add_argument("expr"); s.set_defaults(f=cmd_param)
    sp.add_parser("measure").set_defaults(f=cmd_measure)
    s = sp.add_parser("export"); s.add_argument("outdir"); s.add_argument("stem")
    s.add_argument("--formats", default="step,stl,f3d"); s.add_argument("--body"); s.set_defaults(f=cmd_export)
    s = sp.add_parser("api"); s.add_argument("pattern")
    s.add_argument("--category", default="all", choices=["class", "member", "description", "all"])
    s.add_argument("--filter"); s.add_argument("--max", type=int, default=8000); s.set_defaults(f=cmd_api)
    s = sp.add_parser("call"); s.add_argument("tool"); s.add_argument("args"); s.set_defaults(f=cmd_call)
    a = ap.parse_args()
    try:
        a.f(a)
    except urllib.error.URLError as e:
        die(f"cannot reach Fusion MCP at {URL} ({e.reason}). Run `fus.py up`; if Fusion is open, tick "
            "Preferences > General > API > 'Fusion MCP Server'.")
    except RuntimeError as e:
        die(str(e))


if __name__ == "__main__":
    main()
