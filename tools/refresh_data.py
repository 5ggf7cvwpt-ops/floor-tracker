#!/usr/bin/env python3
"""Refresh data/calendars.json and data/bills.json from today's official calendars.

Needs: curl, pdftotext (poppler-utils), and a Congress.gov API key in CONGRESS_API_KEY
(not needed where a proxy adds the key). Then run tools/build.py.
"""
import json, os, pathlib, re, subprocess, sys, tempfile, html, datetime
from concurrent.futures import ThreadPoolExecutor
root = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(root / "tools"))
from parse_calendars import parse_exec, parse_cob

_cfg = root / "data" / "config.json"
KEY = os.environ.get("CONGRESS_API_KEY") or (json.loads(_cfg.read_text()).get("congressApiKey", "") if _cfg.exists() else "")
UA = "Mozilla/5.0 (compatible; senate-floor-live)"
def curl(url, out):
    subprocess.run(["curl", "-sfL", "-A", UA, "-o", str(out), url], check=True)
def api(path):
    url = f"https://api.congress.gov/v3/{path}{'&' if '?' in path else '?'}format=json" + (f"&api_key={KEY}" if KEY else "")
    r = subprocess.run(["curl", "-sf", url], capture_output=True, text=True)
    return json.loads(r.stdout) if r.returncode == 0 and r.stdout else {}

tmp = pathlib.Path(tempfile.mkdtemp())
today = datetime.date.today()
curl("https://www.senate.gov/legislative/LIS/executive_calendar/xcalv.pdf", tmp / "x.pdf")
for back in range(0, 8):   # the Calendar of Business is published for each day of session
    d = today - datetime.timedelta(days=back)
    pid = f"CCAL-119scal-{d.isoformat()}"
    try: curl(f"https://www.govinfo.gov/content/pkg/{pid}/pdf/{pid}.pdf", tmp / "c.pdf"); break
    except subprocess.CalledProcessError: continue
for n in ("x", "c"): subprocess.run(["pdftotext", "-layout", str(tmp / f"{n}.pdf"), str(tmp / f"{n}.txt")], check=True)
cal = {"exec": parse_exec((tmp / "x.txt").read_text()), "cob": parse_cob((tmp / "c.txt").read_text())}

def key(meas):
    m = re.match(r"(S|H\.\s?R|S\.\s?Res|H\.\s?Res|S\.\s?J\.\s?Res|H\.\s?J\.\s?Res|S\.\s?Con\.\s?Res|H\.\s?Con\.\s?Res)\.?\s?(\d+)", meas.strip())
    return m and m.group(1).lower().replace(".", "").replace(" ", "") + m.group(2)
keys = set()
for o in cal["cob"]["orders"]: o["key"] = key(o["measure"]); keys.add(o["key"])
for u in cal["cob"]["uc"]: u["key"] = key(u["head"]); keys.add(u["key"])
for r in cal["exec"]["resolutions"]: keys.add(key(r["num"]))
keys.discard(None)
(root / "data" / "calendars.json").write_text(json.dumps(cal, ensure_ascii=False))

TYPES = {"s": ("S.", "senate-bill"), "hr": ("H.R.", "house-bill"), "sres": ("S.Res.", "senate-resolution"), "hres": ("H.Res.", "house-resolution"), "sjres": ("S.J.Res.", "senate-joint-resolution"), "hjres": ("H.J.Res.", "house-joint-resolution"), "sconres": ("S.Con.Res.", "senate-concurrent-resolution"), "hconres": ("H.Con.Res.", "house-concurrent-resolution")}
def fetch(k):
    t, n = re.match(r"([a-z]+)(\d+)", k).groups()
    b = api(f"bill/119/{t}/{n}").get("bill") or {}
    e = {"n": f"{TYPES[t][0]} {n}", "u": f"https://www.congress.gov/bill/119th-congress/{TYPES[t][1]}/{n}", "t": b.get("title", ""),
         "la": (b.get("latestAction") or {}).get("text", ""), "ld": (b.get("latestAction") or {}).get("actionDate", ""),
         "sp": (b.get("sponsors") or [{}])[0].get("fullName", ""), "pa": (b.get("policyArea") or {}).get("name", ""),
         "co": (b.get("cosponsors") or {}).get("count", 0), "in": b.get("introducedDate", "")}
    ss = api(f"bill/119/{t}/{n}/summaries").get("summaries") or []
    if ss:
        s = sorted(ss, key=lambda x: x.get("updateDate", ""))[-1]
        txt = re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", s.get("text", "")))).strip()
        e.update(sm=txt[:1400].rsplit(" ", 1)[0] + " …" if len(txt) > 1400 else txt, sv=s.get("actionDesc", ""), sd=s.get("actionDate", ""))
    return k, e
with ThreadPoolExecutor(8) as ex: bills = dict(ex.map(fetch, sorted(keys)))
(root / "data" / "bills.json").write_text(json.dumps(bills, ensure_ascii=False))
print("calendars:", cal["exec"]["date"], "/", cal["cob"]["date"], "·", len(cal["exec"]["nominations"]), "nominations ·", len(cal["cob"]["orders"]), "orders ·", len(bills), "bills")
