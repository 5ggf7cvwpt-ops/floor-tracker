"""Parse the Senate Executive Calendar and Calendar of Business (pdftotext -layout output) into JSON."""
import re, sys, json

MONTH = r"(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)"

def join(parts):
    out = ""
    for p in parts:
        p = p.strip()
        if not p: continue
        if out.endswith("-") and p[:1].islower(): out = out[:-1] + p
        elif out.endswith("—") or out.endswith("–") or not out: out += p
        else: out += " " + p
    return re.sub(r"\s+", " ", out).strip()

def is_page_noise(s):
    t = s.strip()
    return (not t or re.fullmatch(r"\(?\d{1,4}\)?", t) or t.startswith("* Signifies") or
            re.fullmatch(r"(CALENDAR|NO\.|MESSAGE|REPORTED|BY|SUBJECT|NOMINEE, OFFICE, AND PREDECESSOR|ORDER|TITLE|AND AUTHOR|PLACED ON THE CALENDAR)(\s+.*)?", t) is not None and len(t) < 120 and t.isupper()
            or re.match(r"^(CALENDAR|ORDER)\s+(MESSAGE|MEASURE|S\. RES\.|TREATY)", t) or re.match(r"^NO\.\s", t) or t in ("NO.", "BY"))

# ───────────── Executive Calendar ─────────────
def parse_exec(txt):
    L = txt.split("\n")
    out = {"date": "", "issue": "", "uc": [], "resolutions": [], "nominations": [], "desk": []}
    head = "\n".join(L[:30])
    m = re.search(r"EXECUTIVE CALENDAR\s+(\w+day, \w+ \d+, \d{4})", head); out["date"] = m.group(1) if m else ""
    m = re.search(r"Issue No\. (\d+)", "\n".join(L[:40])); out["issue"] = m.group(1) if m else ""
    def find(pat, start=0):
        for i in range(start, len(L)):
            if re.match(pat, L[i].strip()): return i
        return -1
    i_uc = find(r"UNANIMOUS CONSENT AGREEMENT"); i_res = find(r"RESOLUTIONS$", max(i_uc, 0)); i_tr = find(r"TREATIES$")
    i_nom = find(r"NOMINATIONS$"); i_desk = find(r"NOMINATIONS PLACED ON THE SECRETARY"); i_priv = find(r"PRIVILEGED NOMINATIONS")
    i_not = find(r"NOTICE OF INTENT TO OBJECT"); i_rec = find(r"MOTIONS FOR RECONSIDERATION")
    # UC agreements: title lines then Ordered paragraphs
    if i_uc >= 0:
        block = [l for l in L[i_uc + 1:i_res] if not is_page_noise(l)]
        cur = None
        for l in block:
            t = l.strip()
            if re.match(r"^[A-Z].*\(Cal\. No\.", t) or (re.search(r"\(PN\d", t) and not t.startswith("Ordered")):
                cur = {"head": t, "text": []}; out["uc"].append(cur)
            elif cur is not None: cur["text"].append(t)
        for u in out["uc"]: u["text"] = join(u["text"]).replace(" Ordered", "\nOrdered")
    # Resolutions
    for l in L[i_res + 1:(i_tr if i_tr > 0 else i_nom)]:
        m = re.match(r"^\s*(\d+)\s+(\d+)\s+(.*?)\s{2,}(" + MONTH + r" \d{2}, \d{4}.*)$", l)
        if m: out["resolutions"].append({"cal": m.group(1), "num": "S. Res. " + m.group(2), "text": [m.group(3)], "rep": [m.group(4)], "c1": m.start(3), "c2": m.start(4)})
        elif out["resolutions"] and l.strip() and not is_page_noise(l):
            r = out["resolutions"][-1]; r["text"].append(l[r["c1"]:r["c2"]]); r["rep"].append(l[r["c2"]:])
    for r in out["resolutions"]: r["text"] = join(r["text"]); r["rep"] = join(r["rep"]); r.pop("c1"); r.pop("c2")
    # Nominations
    agency, new = "", False; cur = None; pend_agency = []
    for l in L[i_nom:i_desk]:
        t = l.strip()
        if is_page_noise(l) or t == "NOMINATIONS": continue
        if t == "[NEW REPORTS]": new = True; continue
        m = re.match(r"^\s*(\*)?\s*(\d{1,4})\s+(\d{1,4}-\d*)\s+(\S.*?)\s{2,}(" + MONTH + r" \d{2}, \d{4}.*)$", l)
        if m:
            if pend_agency: agency = " ".join(pend_agency); pend_agency = []
            cur = {"cal": m.group(2), "pn": "PN" + m.group(3), "star": bool(m.group(1)), "agency": agency.title().replace(" Of ", " of ").replace(" The ", " the ").replace(" And ", " and "), "new": new,
                   "text": [m.group(4)], "rep": [m.group(5)], "c1": m.start(4), "c2": m.start(5)}
            out["nominations"].append(cur); continue
        if t.isupper() and len(t) > 3 and not re.search(r"\d", t) and l.find(t) > 20:
            pend_agency.append(t); continue
        if cur:
            pre = l[:cur["c1"]].strip()
            if re.fullmatch(r"\d+", pre) and cur["pn"].endswith("-"): cur["pn"] += pre
            cur["text"].append(l[cur["c1"]:cur["c2"]]); cur["rep"].append(l[cur["c2"]:])
    for n in out["nominations"]:
        n["text"] = join(n["text"]); n["rep"] = join(n["rep"]); n.pop("c1"); n.pop("c2")
        m = re.match(r"(" + MONTH + r" \d{2}, \d{4}) Reported by (.*?), Committee on (.*?), ((?:without|with) .*)$", n["rep"])
        if m: n["date"], n["by"], n["committee"], n["note"] = m.group(1), m.group(2), m.group(3), m.group(4)
    # Secretary's desk
    agency = ""
    end = min(x for x in (i_priv, i_not, i_rec, len(L)) if x > i_desk)
    for l in L[i_desk + 1:end]:
        t = l.strip()
        if is_page_noise(l) or t.startswith("NOMINATIONS PLACED"): continue
        m = re.match(r"^\*?\s*(PN\d+(?:\s*-\s*\d+)?)\s+(.*)$", t)
        if m: out["desk"].append({"pn": m.group(1).replace(" ", ""), "agency": agency, "text": [m.group(2)]}); continue
        if t.isupper() and not re.search(r"\d", t) and len(t) < 60: agency = t.title(); continue
        if out["desk"]: out["desk"][-1]["text"].append(t)
    for d in out["desk"]: d["text"] = join(d["text"])
    def raw(a, b):
        if a < 0: return ""
        return join([l for l in L[a + 1:b] if not is_page_noise(l)])
    return out

# ───────────── Calendar of Business ─────────────
def parse_cob(txt):
    L = txt.split("\n")
    out = {"date": "", "convenes": "", "uc": [], "orders": [], "reconsider": []}
    head = "\n".join(L[:20])
    m = re.search(r"CALENDAR OF BUSINESS\s+(\w+day, \w+ \d+, \d{4})", head); out["date"] = m.group(1) if m else ""
    m = re.search(r"SENATE CONVENES AT ([\d:]+ [AP]\.M\.)", head); out["convenes"] = m.group(1) if m else ""
    i_uc = next(i for i, l in enumerate(L) if l.strip() == "UNANIMOUS CONSENT AGREEMENTS")
    i_go = next(i for i, l in enumerate(L) if l.strip() == "GENERAL ORDERS")
    i_over = next(i for i, l in enumerate(L) if l.strip().startswith("RESOLUTIONS AND MOTIONS OVER"))
    i_rec = next(i for i, l in enumerate(L) if l.strip() == "MOTIONS FOR RECONSIDERATION")
    i_conf = next(i for i, l in enumerate(L) if l.strip() == "BILLS IN CONFERENCE")
    # UC agreements
    cur = None; head_ = ""
    for l in L[i_uc + 1:i_go]:
        t = l.strip()
        if re.match(r"^(JANUARY|FEBRUARY|MARCH|APRIL|MAY|JUNE|JULY|AUGUST|SEPTEMBER|OCTOBER|NOVEMBER|DECEMBER)\b", t) or "—–" in t: break
        if not t or re.fullmatch(r"\d{1,4}", t): continue
        if re.search(r"\(ORDER NO\. \d+\)|\(CAL\. NO\.", t) or (t.isupper() and len(t) < 80 and not t.startswith("UNANIMOUS")): head_ = t; continue
        m = re.match(r"^(\d+)\.—(.*)$", t)
        if m: cur = {"n": m.group(1), "head": head_, "text": [m.group(2)]}; out["uc"].append(cur); continue
        if cur: cur["text"].append(t)
    for u in out["uc"]: u["text"] = join(u["text"])
    # General orders
    cur = None
    for l in L[i_go + 1:i_over]:
        t = l.strip()
        if t.startswith("NOTICE OF INTENT TO"): break
        if not t or re.fullmatch(r"\(?\d{1,4}\)?", t) or t.startswith("ORDER ") or t.startswith("NO. ") or t == "UNDER RULE VIII" or t == "GENERAL ORDERS": continue
        m = re.match(r"^\s{0,5}(\d{1,4})\s+((?:S|H\.R|H\. ?R|S\. ?Res|H\. ?Res|S\. ?J\. ?Res|H\. ?J\. ?Res|S\. ?Con\. ?Res|H\. ?Con\. ?Res)\.? \d+)\s{2,}(\S.*)$", l)
        if m:
            rest = m.group(3); c1 = m.start(3)
            d = re.search(r"\s(" + MONTH + r"[a-z]*\.? \d{1,2}, \d{4}\.?—)", rest)
            c2 = c1 + d.start(1) if d else len(l)
            cur = {"order": m.group(1), "measure": m.group(2), "author": [], "title": [l[c1:c2]], "rep": [l[c2:]], "c1": c1, "c2": c2}
            out["orders"].append(cur); continue
        if re.match(r"^\s{0,4}(S|H\.R)\.", l):   # a measure without an order number: a different section
            cur = None; continue
        if cur:
            cur["author"].append(l[:cur["c1"]]); cur["title"].append(l[cur["c1"]:cur["c2"]]); cur["rep"].append(l[cur["c2"]:])
    for o in out["orders"]:
        o["author"] = join(o["author"]); o["title"] = join(o["title"]); o["rep"] = join(o["rep"]); o.pop("c1"); o.pop("c2")
    # Motions for reconsideration
    for l in L[i_rec + 1:i_conf]:
        t = l.strip()
        m = re.match(r"^(" + MONTH + r"[a-z]*\.? \d{1,2}, \d{4}\.)\s+(.*)$", t)
        if m: out["reconsider"].append({"date": m.group(1), "text": [m.group(2)]}); continue
        if out["reconsider"] and t and not re.fullmatch(r"\d+", t): out["reconsider"][-1]["text"].append(t)
    for r in out["reconsider"]: r["text"] = join(r["text"])
    return out

if __name__ == "__main__":
    x = parse_exec(open(sys.argv[1]).read()); c = parse_cob(open(sys.argv[2]).read())
    json.dump({"exec": x, "cob": c}, open(sys.argv[3], "w"), ensure_ascii=False, indent=0)
    print("exec", x["date"], "uc", len(x["uc"]), "res", len(x["resolutions"]), "noms", len(x["nominations"]), "desk", len(x["desk"]))
    print("cob", c["date"], c["convenes"], "uc", len(c["uc"]), "orders", len(c["orders"]), "recon", len(c["reconsider"]))
