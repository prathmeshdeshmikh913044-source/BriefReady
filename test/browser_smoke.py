import os,subprocess,tempfile,sys
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
root=Path(__file__).resolve().parents[1]
origin='http://localhost:3189'
sample='Build a college website. We do not want a mobile app. We may add payments later. Budget and launch date are still undecided.'
def button(p,a):return p.locator('[data-action="'+a+'"]:visible').first
with tempfile.TemporaryDirectory() as d:
 env=dict(os.environ,PORT='3189',APP_ORIGIN=origin,BRIEFREADY_DB=d+'/test.sqlite',GEMINI_API_KEY='fixture',GEMINI_MODEL='fixture',TURSO_DATABASE_URL='', BR_SMOKE_TRANSIENT='1')
 proc=subprocess.Popen(['node','--require','./test/provider-fixture.cjs','local.cjs'],cwd=root,env=env,stdout=subprocess.PIPE)
 print(proc.stdout.readline(),flush=True)
 try:
  with sync_playwright() as pw:
   b=pw.chromium.launch(executable_path=os.environ.get('BRIEFREADY_CHROMIUM'),args=['--no-sandbox','--disable-dev-shm-usage','--disable-gpu'])
   errs=[]
   def tab():
    ctx=b.new_context(accept_downloads=True,permissions=['clipboard-read','clipboard-write'])
    ctx.route('https://fonts.**/*',lambda r:r.abort())
    p=ctx.new_page();p.set_default_timeout(6500)
    p.on('pageerror',lambda e:print('PAGE ERROR',str(e),flush=True) or errs.append(str(e)))
    p.on('response',lambda r:print(r.status,r.url,flush=True) if '/api/' in r.url else None)
    return p
   def openpage(p,url=origin):
    p.goto(url,wait_until='domcontentloaded')
    if p.locator('#splashIntro').count():p.locator('#splashIntro').dispatch_event('click')
    p.wait_for_selector('#splashIntro',state='detached')
   f=tab();openpage(f)
   f.locator('[data-action=get-started-free]').first.click()
   f.locator('#loginFullName').fill('Owner');f.locator('#loginIdentifier').fill('owner@example.invalid')
   f.locator('#loginPassword').fill('local-test-123');f.locator('#loginConfirmPassword').fill('local-test-123');f.locator('#loginSubmitBtn').click()
   expect(f.locator('#mainApp')).to_be_visible()
   def analyze(text):
    f.locator('#clientMessageInput').fill(text);button(f,'analyze-review').click()
   analyze(sample)
   expect(f.locator('[data-action=analyze-review]')).not_to_have_attribute('aria-busy','true')
   expect(f.locator('#clientMessageInput')).to_have_value(sample)
   button(f,'analyze-review').click();expect(f.locator('#stepPage2')).to_be_visible()
   f.locator('#stepTab3').click()
   row=f.locator('#questionsContainer .surface-card').filter(has=f.locator('input[data-edit-question-id][value*="payments"]'))
   row.locator('[data-action=toggle-publish-item]').evaluate('(el)=>el.click()')
   expect(row.locator('[data-action=toggle-publish-item]')).to_be_checked()
   button(f,'toggle-invite-panel').click();button(f,'create-client-invite').click()
   expect(f.locator('#latestInviteUrlText')).to_contain_text('?invite=')
   invite=f.locator('#latestInviteUrlText').inner_text()
   c=tab();openpage(c,invite);button(c,'guest-login').click()
   expect(c.locator('#questionsContainer [data-action=client-submit-one]')).to_have_count(1)
   c.locator('#questionsContainer [id^=answerInput_]').fill('Please include Stripe payments in the first release.')
   button(c,'client-submit-one').click()
   expect(button(c,'client-submit-one')).not_to_have_attribute('aria-busy','true')
   f.reload(wait_until='domcontentloaded');expect(f.locator('#mainApp')).to_be_visible()
   f.locator('#stepTab2').click()
   f.locator('#checklistContainer [data-action=select-quote]').filter(has_text='Payments').first.click()
   expect(f.locator('#exactClientTextBox mark')).to_have_text('Please include Stripe payments in the first release.')
   f.locator('#stepTab3').click();f.locator('#bulkClientReplyInput').fill('Thanks for the update');button(f,'merge-bulk-reply').click()
   expect(f.locator('#bulkClientReplyInput')).to_have_value('')
   f.locator('#stepTab4').click();button(f,'toggle-brief-editor').click();editor=f.locator('#briefEditor')
   text=editor.input_value()+'\nEdited in browser.';editor.fill(text);button(f,'save-brief').click()
   expect(f.locator('#briefEditBox')).to_be_hidden()
   f.reload(wait_until='domcontentloaded');expect(f.locator('#mainApp')).to_be_visible();f.locator('#stepTab4').click()
   button(f,'toggle-brief-editor').click();expect(editor).to_have_value(text)
   button(f,'copy-brief').click();f.wait_for_function('(text)=>navigator.clipboard.readText().then(value=>value===text)',arg=text)
   with f.expect_download() as download:button(f,'download-md').click()
   content=Path(download.value.path()).read_text()
   assert 'Edited in browser.' in content and 'Out of scope: We do not want a mobile app' in content
   assert not errs
   print('PASS: browser signup, provider error, analyze retry, publish, invite, isolated client guest, payment update, source highlight, reload, merge, edit, clipboard and download.')
 finally:proc.terminate();proc.wait()
