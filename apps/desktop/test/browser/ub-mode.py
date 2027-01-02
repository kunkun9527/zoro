"""Offline production-renderer regression for settings persistence and domain routes.
Requires installed Chromium, playwright and reportlab (no user documents).
"""
import argparse
import functools
import http.server
import io
import json
import pathlib
import runpy
import threading

from playwright.sync_api import sync_playwright
from reportlab.pdfgen import canvas

MOCK = runpy.run_path(str(pathlib.Path(__file__).with_name("desktop-qol.py")))["MOCK"]
# Existing mock's AI persistence only handled a subset of fields. Extend it
# at the IPC boundary to return the actual save/read round trip.
MOCK = MOCK.replace(
    "if(input.taskModelDefaults)Object.assign(ai.taskModelDefaults,input.taskModelDefaults);if(input.pdfTranslation)Object.assign(ai.pdfTranslation,input.pdfTranslation);",
    """if(input.taskModelDefaults)Object.assign(ai.taskModelDefaults,input.taskModelDefaults);
       if(input.pdfTranslation)Object.assign(ai.pdfTranslation,input.pdfTranslation);
       for(const k of ['nativeLang','autoTranslate','htmlConcurrency','glossaryEnabled','glossaryThreshold','model'])if(k in input)ai[k]=input[k];
       if(input.translationPrompts)Object.assign(ai.translationPrompts,input.translationPrompts);"""
)
MOCK = MOCK.replace("'list_papers',", "").replace("const mock={", "const mock={list_papers:()=>[structuredClone(paper)],")
MOCK = MOCK.replace("const nil=[", "const nil=['get_glossary',").replace("scoped_terms:[],pending:[]", "scoped_terms:[],effective_terms:[],pending:[]")
# Return one deliberately late full-config read when requested; no external I/O.
MOCK = MOCK.replace("get_ai_config:()=>structuredClone(ai)", """get_ai_config:()=>{
  const snapshot=structuredClone(ai);
  if(proof.delayNextAiRead){proof.delayNextAiRead=false;return new Promise(r=>{proof.releaseAiRead=()=>{proof.releaseAiRead=null;r(snapshot);};});}
  return snapshot;
}""")

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--dist",type=pathlib.Path,required=True)
    parser.add_argument("--chromium",required=True)
    parser.add_argument("--output",type=pathlib.Path,required=True)
    parser.add_argument("--baseline",action="store_true")
    args=parser.parse_args()
    args.output.mkdir(parents=True,exist_ok=True)
    result={"consoleErrors":[],"pageErrors":[],"externalRequests":[],"scenes":{}}
    class Handler(http.server.SimpleHTTPRequestHandler):
        def log_message(self,*_): pass
    with http.server.ThreadingHTTPServer(("127.0.0.1",0),functools.partial(Handler,directory=str(args.dist))) as server:
        threading.Thread(target=server.serve_forever,daemon=True).start()
        origin=f"http://127.0.0.1:{server.server_port}"
        with sync_playwright() as pw:
            browser=pw.chromium.launch(executable_path=args.chromium,args=["--no-sandbox","--disable-dev-shm-usage"])
            context=browser.new_context(viewport={"width":1280,"height":900})
            stream=io.BytesIO()
            pdf=canvas.Canvas(stream)
            for number in range(1,4):
                pdf.drawString(50,750,f"Synthetic offline Zoro library and PDF fixture {number}")
                pdf.showPage()
            pdf.save()
            context.add_init_script(MOCK+"\nproof.pdf="+json.dumps(list(stream.getvalue()))+";")
            def route(req):
                if req.request.url.startswith(origin+"/"): req.continue_()
                else: result["externalRequests"].append(req.request.url);req.abort()
            context.route("**/*",route)
            page=context.new_page()
            page.on("pageerror",lambda error:result["pageErrors"].append(str(error)))
            page.on("console",lambda msg:result["consoleErrors"].append(msg.text) if msg.type=="error" else None)
            page.goto(origin,wait_until="networkidle")
            page.wait_for_selector(".tab-bar-root")
            if not args.baseline:
                page.get_by_text("Power Management Integrated Circuit",exact=True).first.wait_for()
                result["scenes"]["Paper list"]={"rootOverflow":page.evaluate("document.documentElement.scrollWidth-innerWidth")}
                assert result["scenes"]["Paper list"]["rootOverflow"]<=0
                page.screenshot(path=str(args.output/"paper-list.jpg"),type="jpeg",quality=82)
            page.keyboard.press("Control+k")
            page.locator("#zoro-command-input").fill("settings")
            page.keyboard.press("Enter")
            page.wait_for_selector(".zoro-settings-shell",state="visible")
            page.wait_for_function("proof.commands.some(x=>x.cmd==='get_ai_config')")
            nav=page.locator(".zoro-settings-shell nav")
            nav.get_by_role("button",name="Translation",exact=True).click()
            page.get_by_role("button",name="Advanced mode",exact=True).click(timeout=5000)
            switch=page.get_by_role("switch",name="Enable Glossary")
            switch.wait_for()
            page.wait_for_timeout(3300)
            result["idleWrites"]=page.evaluate("proof.commands.filter(x=>x.cmd==='update_ai_config').length")
            before=page.evaluate("proof.commands.length")
            switch.click()
            page.wait_for_timeout(1800)
            result["glossaryWrites"]=page.evaluate("(n)=>proof.commands.slice(n).filter(x=>x.cmd==='update_ai_config'&&'glossaryEnabled' in (x.args.input||{})).map(x=>x.args.input.glossaryEnabled)",before)
            result["glossaryBackend"]=page.evaluate("proof.ai.glossaryEnabled")
            result["glossaryChecked"]=switch.is_checked()
            result["browserVersion"]=browser.version
            if not args.baseline:
                assert result["idleWrites"]==0, result
                assert result["glossaryBackend"] is False and result["glossaryChecked"] is False, result
                assert result["glossaryWrites"]==[False], result
                # A newer user edit while a save's readback is pending must
                # survive the old reply. Real timers and the production UI.
                page.evaluate("proof.delayNextAiRead=true")
                switch.click()
                page.wait_for_function("typeof proof.releaseAiRead==='function'")
                switch.click()
                page.evaluate("proof.releaseAiRead()")
                page.wait_for_function("proof.ai.glossaryEnabled===false")
                page.wait_for_timeout(1800)
                assert not switch.is_checked(), result
                result["lateReadPreserved"]=True
                page.screenshot(path=str(args.output/"translation.jpg"),type="jpeg",quality=82)
                # Every selected nav page must retain its main content and fit.
                for name in ("CLI","PDF Translation","Storage & Sync","Reader","Keyboard Shortcuts","About"):
                    matches=nav.get_by_role("button",name=name,exact=True)
                    assert matches.count()==1, name
                    matches.click()
                    page.wait_for_timeout(100)
                    result["scenes"][name]={"rootOverflow":page.evaluate("document.documentElement.scrollWidth-innerWidth"),"textLength":len(page.locator(".zoro-settings-shell").inner_text())}
                    assert result["scenes"][name]["rootOverflow"]<=0 and result["scenes"][name]["textLength"]>10,name
                    page.screenshot(path=str(args.output/(name.replace(" ","-")+".jpg")),type="jpeg",quality=82)
                page.keyboard.press("Control+k")
                page.locator("#zoro-command-input").fill("pmic")
                page.wait_for_selector("button[id='zoro-choice-paper-p1']")
                page.keyboard.press("Enter")
                page.wait_for_selector(".page canvas",state="visible")
                page.wait_for_selector(".textLayer",state="visible")
                result["scenes"]["PDF reader"]={"rootOverflow":page.evaluate("document.documentElement.scrollWidth-innerWidth"),"canvases":page.locator(".page canvas").count()}
                assert result["scenes"]["PDF reader"]["rootOverflow"]<=0
                page.screenshot(path=str(args.output/"pdf-reader.jpg"),type="jpeg",quality=82)
                initial=page.locator(".page[data-page-number='1']").evaluate("e=>e.clientWidth")
                canvas_box=page.locator(".page canvas").first.bounding_box()
                assert canvas_box
                page.mouse.move(canvas_box["x"]+canvas_box["width"]/2,canvas_box["y"]+min(150,canvas_box["height"]/2))
                page.keyboard.down("Control")
                page.mouse.wheel(0,-20)
                page.keyboard.up("Control")
                page.wait_for_function("""(w)=>document.querySelector(".page[data-page-number='1']")?.clientWidth>w+1""",arg=initial)
                page.wait_for_function("document.querySelector('.pdfViewer')?.style.transform===''")
                result["pdfZoom"]={"before":initial,"after":page.locator(".page[data-page-number='1']").evaluate("e=>e.clientWidth")}
                assert result["pdfZoom"]["after"]>initial
                assert not result["consoleErrors"] and not result["pageErrors"] and not result["externalRequests"],result
            browser.close()
    (args.output/"ub-mode.json").write_text(json.dumps(result,ensure_ascii=False,indent=2))
    print(json.dumps(result,ensure_ascii=False))
    if args.baseline:
        assert result["idleWrites"]>0 or result["glossaryBackend"] is not False, "baseline unexpectedly has no observed defect"

if __name__=="__main__":main()
