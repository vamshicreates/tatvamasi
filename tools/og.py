"""Draws the 1200 x 630 share previews in assets/og/ from the catalogue.
Run after adding a song:  python3 tools/og.py   (needs: pip install playwright && playwright install chromium)
Add --all to redraw every preview."""
import json, pathlib, sys, html
from playwright.sync_api import sync_playwright
R = pathlib.Path(__file__).resolve().parent.parent
cat = json.loads((R / 'data/catalogue.json').read_text())
th = {t['id']: t for t in cat['themes']}
A = (R / 'assets').as_uri()
CSS = f"""
@font-face{{font-family:C;font-weight:600;src:url({A}/fonts/cormorant-garamond-latin-600-normal.woff2);unicode-range:U+0-FF}}
@font-face{{font-family:C;font-weight:600;src:url({A}/fonts/cormorant-garamond-latin-ext-600-normal.woff2);unicode-range:U+100-24F}}
@font-face{{font-family:M;font-weight:200 800;src:url({A}/fonts/manrope-latin-wght-normal.woff2)}}
@font-face{{font-family:T;src:url({A}/fonts/noto-serif-telugu-telugu-400-normal.woff2)}}
*{{box-sizing:border-box;margin:0}}body{{width:1200px;height:630px;background:#400D17;color:#FBF3E5;font-family:M;position:relative;overflow:hidden}}
.p{{position:absolute;right:70px;top:45px;width:324px;height:540px;border-radius:130px 10px 130px 10px;background:url({A}/art/lotus-panel.webp) center/cover;box-shadow:0 0 0 7px #400D17,0 0 0 9px #C49A5A}}
.p img{{position:absolute;left:50%;top:50%;width:168px;transform:translate(-50%,-50%)}}
.c{{position:absolute;left:76px;top:70px;width:680px;height:490px;display:flex;flex-direction:column}}.w{{width:300px}}
h1{{font:600 84px/1 C;margin-top:auto;letter-spacing:-.01em}}h1.l{{font-size:68px}}.t{{font:400 34px/1.4 T;color:#E4C697;margin-top:14px}}.m{{font-size:24px;font-weight:600;color:#E4C697;margin-top:22px}}"""
def page(h, te, m, icon):
    return f'<style>{CSS}</style><div class="c"><img class="w" src="{A}/wordmark-light.webp"><h1 class="{"l" if len(h) > 22 else ""}">{html.escape(h)}</h1>{f"<p class=t>{te}</p>" if te else ""}<p class="m">{html.escape(m)}</p></div><div class="p">{f"<img src={A}/art/{icon}.webp>" if icon else ""}</div>'
n = len([s for s in cat['songs'] if s['status'] == 'published'])
jobs = {'default': page('Nāda to Nirvāna', '', '100 timeless spiritual compositions, by Smita', ''),
        'listen': page('Listen', '', 'Every Tatvamasi song, by Smita', ''),
        'explore': page('Explore the Wisdom', '', 'Four paths into Tatvamasi, by Smita', '')}
for s in cat['songs']:
    jobs[s['slug']] = page(s['title']['en'], s['title'].get('te', ''), f"Tatvam {s['number']}  ·  {th[s['theme']]['title']['en']}", th[s['theme']]['icon'])
out = R / 'assets/og'; out.mkdir(exist_ok=True)
with sync_playwright() as p:
    b = p.chromium.launch(); pg = b.new_page(viewport={'width': 1200, 'height': 630}); tmp = R / 'assets/og/_.html'
    for k, h in jobs.items():
        f = out / f'{k}.jpg'
        if f.exists() and '--all' not in sys.argv: continue
        tmp.write_text('<!DOCTYPE html><meta charset=utf-8>' + h); pg.goto(tmp.as_uri()); pg.evaluate('document.fonts.ready'); pg.wait_for_timeout(120)
        pg.screenshot(path=str(f), type='jpeg', quality=84); print(k)
    tmp.unlink(missing_ok=True); b.close()
