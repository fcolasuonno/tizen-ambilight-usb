#!/usr/bin/env python3
"""Package tv-app/ into an unsigned Tizen Web App archive (dist/AmbilightToggle.wgt)."""
import os
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC_DIR = os.path.join(ROOT, "tv-app")
OUT_PATH = os.path.join(ROOT, "dist", "AmbilightToggle.wgt")
INCLUDE_FILES = ("config.xml", "index.html", "style.css", "app.js", "icon.png")


def main():
    os.makedirs(os.path.dirname(OUT_PATH), exist_ok=True)
    with zipfile.ZipFile(OUT_PATH, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for name in INCLUDE_FILES:
            full = os.path.join(SRC_DIR, name)
            if not os.path.isfile(full):
                raise FileNotFoundError(f"Missing required TV app file: {full}")
            zf.write(full, arcname=name)
    print(f"Built {OUT_PATH} ({os.path.getsize(OUT_PATH)} bytes)")


if __name__ == "__main__":
    main()
