"""Optional live Chromium acceptance test. Fresh temporary browser profile only."""

import os
import sys
from playwright.sync_api import sync_playwright, expect


def smoke(url):
    with sync_playwright() as pw:
        browser = pw.chromium.launch(
            executable_path=os.getenv("TEST_CHROME"),
            proxy={"server": os.environ["HTTPS_PROXY"], "bypass": "localhost,127.0.0.1"}
            if os.getenv("HTTPS_PROXY")
            else None,
        )
        context = browser.new_context(viewport={"width": 1440, "height": 1000})
        page = context.new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.goto(url, wait_until="domcontentloaded", timeout=100000)
        expect(page.locator(".quote strong")).not_to_have_text("—", timeout=110000)
        print("Fresh BTCUSDT", page.locator(".quote strong").inner_text(), flush=True)
        for width in [1440, 390, 360]:
            page.set_viewport_size(dict(width=width, height=850))
            for route in [
                "home",
                "market",
                "portfolio",
                "brain",
                "advanced",
                "settings",
            ]:
                page.locator(f'nav a[href="#{route}"]').click()
                expect(page.locator(f'nav a[href="#{route}"]')).to_have_attribute(
                    "aria-current", "page"
                )
                expect(page.locator("h2")).to_be_visible()
                assert page.evaluate(
                    "document.documentElement.scrollWidth <= innerWidth"
                ), (width, route)
                assert page.locator("[data-decision]").count() == 1
                if route == "home":
                    expect(page.locator("[data-pulse]")).to_be_visible()
                    prices = page.locator('[data-price="BTCUSDT"]').all_text_contents()
                    assert len(prices) >= 2 and len(set(prices)) == 1, (
                        width,
                        route,
                        prices,
                    )
                    print("Synchronized BTC marks", width, prices, flush=True)
            print("Six views OK", width, flush=True)
        page.get_by_label("Language").click()

        def visit(tab):
            page.locator(f'nav a[href="#{tab}"]').click()
            expect(page.locator(f'nav a[href="#{tab}"]')).to_have_attribute(
                "aria-current", "page"
            )

        visit("portfolio")

        def record(**fields):
            for name, val in fields.items():
                page.locator(f'.fields [name="{name}"]').first.fill(str(val))
            page.get_by_role("button", name="Save transaction").click()
            expect(page.locator('[role="alert"]')).to_have_count(0)

        record(qty=1000)
        page.get_by_role("button", name="Buy", exact=True).click()
        record(asset="BTCUSDT", price=40000, fee=0.4, qty=0.01)
        expect(page.locator(".stats .stat b").nth(1)).to_have_text("599.60")
        page.get_by_role("button", name="Sell", exact=True).click()
        record(price=42000, qty=0.005, fee=0.21)
        expect(page.locator(".stats .stat b").nth(2)).to_have_text("9.59")
        page.reload(wait_until="domcontentloaded", timeout=100000)
        expect(page.locator(".stats .stat b").nth(1)).to_have_text("809.39")
        visit("settings")
        with page.expect_download() as dl:
            page.get_by_role("button", name="Private backup").click()
        page.once("dialog", lambda dialog: dialog.accept())
        page.locator("input[type=file]").set_input_files(dl.value.path())
        visit("portfolio")
        expect(page.locator(".stats .stat b").nth(1)).to_have_text("809.39")
        visit("home")
        expect(page.locator(".quote strong")).not_to_have_text("—", timeout=60000)
        context.set_offline(True)
        expect(page.locator(".quote strong")).to_have_text("—")
        expect(page.locator("h1")).to_have_attribute("data-decision", "WAIT")
        assert not errors, errors
        print(
            "Language, simulated cash, buy, partial sale, reload, restore, offline veto OK",
            flush=True,
        )
        browser.close()


if __name__ == "__main__":
    smoke(sys.argv[1])
