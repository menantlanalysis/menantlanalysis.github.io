#!/usr/bin/env python3
"""Rebuild methodology.pdf from tools/methodology/methodology.html (edit the HTML, then run this).
Uses headless Chromium via Playwright:  python tools/build_methodology_pdf.py"""
import asyncio, os
from playwright.async_api import async_playwright
HERE = os.path.dirname(os.path.abspath(__file__)); SRC = os.path.join(HERE, 'methodology', 'methodology.html'); OUT = os.path.join(HERE, '..', 'methodology.pdf')
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(); pg = await b.new_page()
        await pg.goto('file://' + SRC); await pg.wait_for_timeout(500)
        await pg.pdf(path=OUT, format='Letter', print_background=True, prefer_css_page_size=True, display_header_footer=False)
        await b.close()
asyncio.run(main()); print('wrote', os.path.abspath(OUT))
