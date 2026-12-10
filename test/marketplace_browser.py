"""Optional Chromium smoke test. Uses a temporary SQLite database and a simulated Gemini provider."""
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
ORIGIN = "http://localhost:3188"
REQUEST = (
    "Build a college website. We do not want a mobile app. We may add payments later. "
    "Budget and launch date are still undecided."
)


def button(tab, action, **attrs):
    qualifiers = "".join(f'[data-{key}="{value}"]' for key, value in attrs.items())
    return tab.locator(f'[data-action="{action}"]{qualifiers}:visible').first


with TemporaryDirectory() as temp:
    env = dict(os.environ, PORT="3188", APP_ORIGIN=ORIGIN, BRIEFREADY_DB=f"{temp}/market.sqlite",
               TURSO_DATABASE_URL="", GEMINI_API_KEY="fixture", GEMINI_MODEL="fixture", BR_SMOKE_TRANSIENT="0")
    server = subprocess.Popen(["node", "--require", "./test/provider-fixture.cjs", "local.cjs"],
                              cwd=ROOT, env=env, stdout=subprocess.PIPE)
    try:
        assert b"listening" in server.stdout.readline()
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(executable_path=os.environ.get("BRIEFREADY_CHROMIUM"),
                                                args=["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"])
            errors = []

            def register(role, name, mobile=False):
                context = browser.new_context(viewport={"width": 420, "height": 760} if mobile else {"width": 1450, "height": 900})
                context.route("https://fonts.**/*", lambda route: route.abort())
                page = context.new_page()
                page.set_default_timeout(10500)
                page.on("pageerror", lambda error: errors.append(str(error)))
                page.goto(ORIGIN)
                expect(page.locator("#splashIntro")).to_have_count(0)
                expect(page.locator("#publicLandingView")).to_have_attribute("data-intro-reveal", "")
                headline = page.locator("#publicOverview h1")
                expect(headline).to_have_text("The project brief your clients will trust.")
                expect(headline.locator("#heroWordFlipViewport")).to_have_count(0)
                delays = page.locator("#publicLandingView [data-reveal-delay]").evaluate_all(
                    "(nodes) => nodes.map(node => getComputedStyle(node).animationDelay)"
                )
                assert delays == ["0s", "0.14s", "0.28s", "0.42s", "0.56s"], delays
                if role == "freelancer":
                    button(page, "get-started-free").click()
                else:
                    button(page, "open-login-role", role="client").click()
                    button(page, "toggle-create-account").click()
                page.locator("#loginFullName").fill(name)
                page.locator("#loginIdentifier").fill(name.lower() + "@example.invalid")
                page.locator("#loginPassword").fill("browser-test-pass")
                page.locator("#loginConfirmPassword").fill("browser-test-pass")
                page.locator("#loginSubmitBtn").click()
                expect(page.locator("#mainApp")).to_be_visible()
                return page

            f = register("freelancer", "Freelancer")
            c = register("client", "Client", mobile=True)
            button(f, "mkt-page", page="rate-limit").click()
            f.locator("#mktProfAvail").select_option("Available now")
            f.locator("#mktProfSkills").fill("React, Node.js")
            f.locator("#mktProfile_headline").fill("Frontend and API developer")
            f.locator("#mktProfileForm button[type=submit]").click()
            expect(f.locator("#toastBanner")).to_contain_text("Marketplace profile saved")

            button(c, "mkt-page", page="find").click()
            profile = button(c, "mkt-view-fl")
            expect(profile).to_be_visible()
            profile.click()
            button(c, "mkt-open-send-req").click()
            c.locator("#mktReqTitle").fill("College website")
            c.locator("#mktReqDesc").fill(REQUEST)
            c.locator("#mktReqDeadline").fill("2099-01-05")
            c.locator("#mktSendRequestForm button[type=submit]").click()
            expect(c.locator("#marketplaceContainer")).to_contain_text("College website")
            button(f, "mkt-page", page="requests").click()
            f.locator('input[id^="mktCtrAmt_"]').fill("26000")
            button(f, "mkt-counter-req").click()
            expect(f.locator("#marketplaceContainer")).to_contain_text("26,000")
            button(c, "mkt-page", page="requests").click()
            button(c, "mkt-accept-req").click()
            expect(c.locator("#stepPage3")).to_be_visible()
            button(f, "mkt-page", page="projects").click()
            button(f, "mkt-open-project-brief").click()
            expect(f.locator("#clientMessageInput")).to_have_value(REQUEST)
            button(f, "analyze-review").click()
            expect(f.locator("#stepPage2")).to_be_visible()
            expect(f.locator("#checklistContainer")).to_contain_text("College website")

            button(f, "mkt-page", page="projects").click()
            button(f, "mkt-open-proj-chat").click()
            f.locator("#mktChatMsg").fill("The draft is ready for review.")
            f.locator("#mktChatForm button[type=submit]").click()
            expect(f.locator("#marketplaceContainer")).to_contain_text("The draft is ready for review.")
            button(c, "mkt-page", page="messages").click()
            expect(c.locator("#marketplaceContainer")).to_contain_text("The draft is ready for review.")
            assert not errors, errors
            print("PASS: desktop and mobile signup, profile, directory, request, counter, accept, shared brief, and cross-account chat.")
    finally:
        server.terminate()
        server.wait()
