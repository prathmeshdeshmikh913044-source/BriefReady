"""Exercise the prepared examples with no Gemini key."""
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
ORIGIN = "http://localhost:3196"

with TemporaryDirectory() as temp:
    env = dict(os.environ, PORT="3196", APP_ORIGIN=ORIGIN,
               BRIEFREADY_DB=f"{temp}/demo.sqlite", TURSO_DATABASE_URL="",
               GEMINI_API_KEY="", GEMINI_MODEL="")
    server = subprocess.Popen(["node", "local.cjs"], cwd=ROOT, env=env, stdout=subprocess.PIPE)
    try:
        assert b"listening" in server.stdout.readline()
        with sync_playwright() as pw:
            browser = pw.chromium.launch(executable_path=os.environ.get("BRIEFREADY_CHROMIUM"),
                                         args=["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"])
            for width in [1440, 390]:
                page = browser.new_page(viewport={"width": width, "height": 850})
                page.route("https://fonts.**/*", lambda route: route.abort())
                errors, analysis_requests = [], []
                page.on("pageerror", lambda error: errors.append(str(error)))
                page.on("request", lambda req: analysis_requests.append(req.url) if "/api/analyze" in req.url else None)
                page.goto(ORIGIN, wait_until="domcontentloaded")
                if page.locator("#splashIntro").count():
                    page.locator("#splashIntro").dispatch_event("click")
                page.locator('#publicLandingView [data-action="demo-start"][data-role="freelancer"]').click()
                expect(page.locator("#stepPage2")).to_be_visible()
                expect(page.locator("#demoToolbar")).to_contain_text("Demo workspace")
                for key in ["localShop", "pottery", "hinglish"]:
                    page.locator(f'#demoToolbar [data-key="{key}"]').click()
                    expect(page.locator("#stepPage2")).to_be_visible()
                    expect(page.locator('#checklistContainer [data-action="select-quote"]')).not_to_have_count(0)
                    page.locator("#stepTab4").click()
                    expect(page.locator("#stepPage4")).to_be_visible()
                    page.locator("#stepTab1").click()
                    page.locator('[data-action="analyze-review"]:visible').first.click()
                    expect(page.locator("#stepPage2")).to_be_visible()
                assert not analysis_requests, analysis_requests
                page.locator("#stepTab1").click()
                custom_message = "Build a new booking website for my business."
                page.locator("#clientMessageInput").fill(custom_message)
                page.locator('[data-action="analyze-review"]:visible').first.click()
                expect(page.locator("#toastBanner")).to_contain_text("Configure GEMINI_API_KEY")
                expect(page.locator("#clientMessageInput")).to_have_value(custom_message)
                assert len(analysis_requests) == 1
                page.locator('#demoToolbar [data-key="localShop"]').click()
                expect(page.locator("#checklistContainer")).to_contain_text("Native mobile app")
                for name in ["dashboard", "projects", "requests", "messages", "earnings", "rate-limit"]:
                    page.locator(f'[data-action="mkt-page"][data-page="{name}"]:visible').first.click()
                    expect(page.locator("#marketplaceContainer")).to_be_visible()
                    expect(page.locator("#marketplaceContainer")).not_to_be_empty()
                page.locator('#demoToolbar [data-action="demo-start"][data-role="client"]').click()
                expect(page.locator("#stepPage3")).to_be_visible()
                expect(page.locator("#questionsContainer")).to_contain_text("Target platform")
                question = page.locator('#questionsContainer .surface-card').filter(has_text="Target platform").first
                question.locator('[data-action="apply-quick-chip"]').first.click()
                question.locator('[data-action="client-submit-one"]').click()
                expect(page.locator("#toastBanner")).to_contain_text("Decision updated")
                page.locator('#demoToolbar [data-action="demo-start"][data-role="freelancer"]').click()
                expect(page.locator("#checklistContainer")).to_contain_text("Confirmed")
                page.reload(wait_until="domcontentloaded")
                expect(page.locator("#demoToolbar")).to_contain_text("Demo workspace")
                page.locator('#demoToolbar [data-action="demo-start"][data-role="client"]').click()
                for name in ["find", "requests", "messages", "projects"]:
                    page.locator(f'[data-action="mkt-page"][data-page="{name}"]:visible').first.click()
                    expect(page.locator("#marketplaceContainer")).not_to_be_empty()
                page.locator('#demoToolbar [data-action="demo-reset"]').click()
                expect(page.locator("#stepPage3")).to_be_visible()
                expect(page.locator('#questionsContainer [data-action="client-submit-one"]')).not_to_have_count(0)
                page.locator('#demoToolbar [data-action="demo-exit"]').click()
                expect(page.locator("#publicLandingView")).to_be_visible()
                assert not errors, errors
                page.close()
                print(f"PASS {width}px: three instant examples, every role menu, reply, refresh and demo exit.", flush=True)
    finally:
        server.terminate()
        server.wait()
