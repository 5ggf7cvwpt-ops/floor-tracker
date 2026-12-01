"""Parse the Standing Rules of the Senate (S. Doc. 113-18, GovInfo HTML) into JSON.
Usage: python3 parse_rules.py CDOC-113sdoc18.htm out.json"""
import re, sys, json, html as H

ROMAN = ["I","II","III","IV","V","VI","VII","VIII","IX","X","XI","XII","XIII","XIV","XV","XVI","XVII","XVIII","XIX","XX","XXI","XXII","XXIII","XXIV","XXV","XXVI","XXVII","XXVIII","XXIX","XXX","XXXI","XXXII","XXXIII","XXXIV","XXXV","XXXVI","XXXVII","XXXVIII","XXXIX","XL","XLI","XLII","XLIII","XLIV"]
TITLES = {"XXXII": "The President furnished with copies of records of executive sessions", "XXXVII": "Conflict of interest", "XXXVIII": "Prohibition of unofficial office accounts", "XXXIX": "Foreign travel"}

def main(src, out):
    t = H.unescape(re.sub(r"<[^>]+>", "", open(src, encoding="utf8", errors="ignore").read()))
    L = t.split("\n")
    # titles from the table of contents
    toc = "\n".join(L[110:200])
    for m in re.finditer(r"^\s*([IVXL]+)\.?\s+(.+?)\s*\.{3,}", re.sub(r"\n\s{8,}(?=[a-z])", " ", toc), re.M):
        TITLES.setdefault(m.group(1), m.group(2).strip())
    heads = [(i, re.match(r"^\s*RULE ([IVXL]+)", l).group(1)) for i, l in enumerate(L) if re.match(r"^\s*RULE [IVXL]+(\\\d+\\)?\s*$", l)]
    end = next(i for i, l in enumerate(L) if l.strip() == "APPENDIX" and i > heads[-1][0])
    rules = []
    for k, (i, num) in enumerate(heads):
        j = heads[k + 1][0] if k + 1 < len(heads) else end
        body, notes, in_note = [], [], False
        for l in L[i + 1:j]:
            if re.match(r"^-{20,}", l): in_note = not in_note; continue
            if in_note:
                m = re.match(r"^\s*\\(\d+)\\\s*(.*)$", l)
                if m: notes.append([m.group(1), m.group(2).strip()])
                elif l.strip() and notes: notes[-1][1] += " " + l.strip()
                continue
            if re.fullmatch(r"\s*\(?\d+\)?\s*", l) and l.strip(): continue  # page numbers
            body.append(l.rstrip())
        # blocks: an indented line starts a block; an unindented line continues the previous one
        blocks = []
        for l in body:
            if not l.strip(): continue
            ind, st = len(l) - len(l.lstrip()), l.strip()
            prev = blocks[-1] if blocks else None
            enum = re.match(r"^(\d+\.|\([a-zA-Z0-9]{1,5}\))", st)
            if (not prev or enum or (ind >= 2 and re.search(r"([.;:]|--|—)$", prev[1]))
                    or (ind < 2 and prev[0] >= 8 and prev[1].endswith("."))):
                blocks.append([ind, st])
            else:
                prev[1] += ("" if prev[1].endswith("-") and not prev[1].endswith("--") else " ") + st
        paras = []
        for ind, txt in blocks:
            m = re.match(r"^(\d+)\.(?:\\(\d+)\\)?\s+(.*)$", txt)
            paras.append({"n": m.group(1) if m and ind <= 6 else "", "i": 0 if ind <= 6 else 1 if ind <= 10 else 2, "t": (m.group(3) if m and ind <= 6 else txt).replace("--", "—").replace("``", "“").replace("''", "”"), **({"f": m.group(2)} if m and m.group(2) else {})})
        rules.append({"r": num, "title": TITLES.get(num, "").replace("--", "—"), "p": paras, "notes": notes})
    json.dump({"source": "Standing Rules of the Senate, S. Doc. 113-18, revised to January 24, 2013 (GovInfo)", "rules": rules}, open(out, "w"), ensure_ascii=False)
    print(len(rules), "rules;", sum(len(r["p"]) for r in rules), "blocks;", sum(len(r["notes"]) for r in rules), "footnotes")
    missing = [r["r"] for r in rules if not r["title"]]; print("missing titles:", missing)

if __name__ == "__main__": main(*sys.argv[1:])
