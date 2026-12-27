"""Live public UI, isolated Chromium profile. Never uses private accounts."""
import os
import sys
import time
from playwright.sync_api import sync_playwright, expect


def smoke(url):
    with sync_playwright() as pw:
        browser = pw.chromium.launch(
            executable_path=os.getenv("TEST_CHROME"),
            proxy={"server": os.environ["HTTPS_PROXY"], "bypass": "localhost,127.0.0.1"}
            if os.getenv("HTTPS_PROXY") else None,
        )
        context = browser.new_context(viewport={"width": 1440, "height": 1000})
        page = context.new_page()
        page.set_default_timeout(12000)
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on("console", lambda m: print("console",m.text[:140]) if m.type=="error" else None)
        page.on("response", lambda r: print("HTTP",r.status,r.url.split("?")[0]) if r.status>=400 else None)
        start = time.monotonic()
        page.goto(url, wait_until="domcontentloaded", timeout=90000)
        expect(page.locator("h2")).to_be_visible(timeout=50000)
        print("Shell seconds",round(time.monotonic()-start,2))
        expect(page.locator(".quote strong")).not_to_have_text("—", timeout=110000)
        print("BTCUSDC seconds", round(time.monotonic()-start,2), page.locator(".quote strong").inner_text())

        def visit(tab):
            page.locator(f'nav a[href="#{tab}"]').click()
            expect(page.locator(f'nav a[href="#{tab}"]')).to_have_attribute("aria-current","page")

        for width in [1440,390,360,320]:
            page.set_viewport_size(dict(width=width,height=850))
            for route in ["home","market","portfolio","brain","advanced","settings"]:
                visit(route)
                expect(page.locator("h2")).to_be_visible()
                assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"),(width,route)
                assert page.locator("[data-decision]").count()==1
                if route=="home":
                    expect(page.locator("[data-pulse]")).to_be_visible()
                    prices = page.locator('[data-price="BTCUSDC"]').all_text_contents()
                    assert len(prices)>=2 and len(set(prices))==1,(width,route,prices)
                if route=="advanced":
                    for i in [1,2,3,0]:
                        page.locator(".research .chips button").nth(i).click()
                        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"),(width,i)
            print("Six views OK",width)

        def click(text):
            page.get_by_role("button",name=text,exact=True).first.click()

        def cash(value):
            expect(page.locator(".stats .stat b").nth(1)).to_have_text(value)
            expect(page.get_by_text("Saved on device",exact=True)).to_be_visible()

        def record(edit=False,**fields):
            for name,val in fields.items():
                page.locator(f'#ledger-form [name="{name}"]').fill(str(val))
            click("Save edit" if edit else "Save transaction")
            expect(page.locator('[role="alert"]')).to_have_count(0)

        page.set_viewport_size(dict(width=390,height=844))
        click("EN · English")
        click("Toggle theme")
        expect(page.locator("html")).to_have_attribute("data-theme","light")
        visit("home")
        click("Hide balances")
        expect(page.locator(".overview")).to_have_count(0)
        click("Hide balances")
        expect(page.locator(".overview")).to_be_visible()
        click("Toggle theme")
        visit("portfolio")
        record(qty=1000)
        cash("1,000.00")
        click("Buy")
        record(asset="BTCUSDC",price=40000,fee=.4,qty=.01)
        cash("599.60")
        click("Sell")
        record(price=42000,qty=.005,fee=.21)
        expect(page.locator(".stats .stat b").nth(2)).to_have_text("9.59")
        click("Edit")
        record(edit=True,price=43000)
        cash("814.39")
        page.once("dialog",lambda d:d.accept())
        click("Delete")
        cash("599.60")
        click("Undo")
        cash("814.39")
        click("Undo")
        cash("809.39")
        assert page.evaluate("localStorage.getItem('felo.wallet.2')") is None
        page.reload(wait_until="domcontentloaded",timeout=60000)
        cash("809.39")
        visit("settings")
        with page.expect_download() as save:
            click("Private backup")
        visit("portfolio")
        page.locator("summary").filter(has_text="Create wallet").click()
        with page.expect_download() as rows:
            click("Export transactions CSV")
        page.get_by_label("Wallet name").fill("QA")
        click("Create wallet")
        cash("0.00")
        page.locator("summary").filter(has_text="Create wallet").click()
        page.once("dialog",lambda d:d.accept())
        page.locator("input[accept='.csv']").set_input_files(rows.value.path())
        cash("809.39")
        visit("settings")
        page.once("dialog",lambda d:d.accept())
        page.locator("input[accept='.json']").set_input_files(save.value.path())
        page.wait_for_timeout(500)
        visit("portfolio")
        cash("809.39")
        expect(page.get_by_label("Wallet",exact=True)).to_have_value("FELO")
        visit("home")
        expect(page.locator(".quote strong")).not_to_have_text("—",timeout=60000)
        context.set_offline(True)
        expect(page.locator(".quote strong")).to_have_text("—")
        expect(page.locator("h1")).to_have_attribute("data-decision","WAIT")
        context.set_offline(False)
        expect(page.locator(".quote strong")).not_to_have_text("—",timeout=60000)
        assert not errors,errors
        print("Theme, language, privacy, deposit, buy, partial sale, edit, delete, undo, encrypted reload, multiple wallets, CSV / JSON, offline and reconnect OK")
        browser.close()


if __name__=="__main__":
    smoke(sys.argv[1])
