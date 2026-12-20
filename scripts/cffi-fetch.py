import json
import sys
import time

from curl_cffi import requests

out = {}
session = requests.Session(impersonate="chrome")
for i, arg in enumerate(sys.argv[1:]):
    if i:
        time.sleep(0.5)
    try:
        spec = json.loads(arg) if arg.startswith("{") else {"url": arg}
        headers = spec.get("headers")
        if "json" in spec:
            r = session.post(spec["url"], json=spec["json"], headers=headers, timeout=30)
        elif "data" in spec:
            r = session.post(spec["url"], data=spec["data"], headers=headers, timeout=30)
        else:
            r = session.get(spec["url"], headers=headers, timeout=30)
        out[arg] = r.text if r.status_code == 200 else {"error": f"HTTP {r.status_code}", "body": r.text[:500]}
    except Exception as e:
        out[arg] = {"error": str(e)}
json.dump(out, sys.stdout)
