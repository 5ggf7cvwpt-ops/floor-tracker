#!/usr/bin/env python3
"""Assemble senate-floor-live.html from src/ and data/. Usage: python3 tools/build.py"""
import json, os, pathlib
root = pathlib.Path(__file__).resolve().parent.parent
d = lambda n: json.loads((root / "data" / n).read_text())
data = {"senators": d("senators.json"), "bills": d("bills.json"), "calendars": d("calendars.json"), "course": d("course.json"), "rules": d("rules.json"),
        "config": d("config.json") if (root / "data" / "config.json").exists() and not os.environ.get("NO_KEY") else {}}
html = (root / "src" / "app.html").read_text()
html = html.replace("/*__DATA__*/null", json.dumps(data, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/"))
html = html.replace("/*__NOTES__*/", (root / "src" / "notes.js").read_text())
html = html.replace("/*__FEATURES__*/", (root / "src" / "features.js").read_text())
html = html.replace("/*__STYLE__*/", (root / "src" / "style.css").read_text())
html = html.replace("/*__HLS__*/", "/*! hls.js 1.5.20 (light) · Apache License 2.0 · https://github.com/video-dev/hls.js */\n" + (root / "src" / "vendor" / "hls.light.min.js").read_text().replace("</script", "<\\/script"))
out = root / "senate-floor-live.html"
out.write_text(html)
print(f"wrote {out} ({out.stat().st_size / 1e6:.2f} MB)")
mob = root / "senate-floor-mobile.html"
mob.write_text(html.replace('<html lang="en">', '<html lang="en" data-mobile="1">', 1).replace("<title>Senate Floor Live</title>", "<title>Senate Floor Mobile</title>", 1)
               .replace('<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">', '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">\n<meta name="theme-color" content="#fcfcfa">\n<meta name="apple-mobile-web-app-capable" content="yes">\n<meta name="apple-mobile-web-app-title" content="Senate Floor">\n<meta name="apple-mobile-web-app-status-bar-style" content="default">\n<link rel="apple-touch-icon" href="apple-touch-icon.png">\n<link rel="manifest" href="manifest.webmanifest">', 1))
print(f"wrote {mob} ({mob.stat().st_size / 1e6:.2f} MB)")
