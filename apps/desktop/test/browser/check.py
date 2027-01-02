"""Offline browser proof for the packaged Vite PDF/virtual-list harness.

Requires Python playwright, reportlab, pillow and (for private sample structure
counts) PyMuPDF. Pass fixture directory explicitly; samples are never copied.
"""
import argparse
import base64
import io
import numpy as np
import functools
import hashlib
import http.server
import json
import pathlib
import tempfile
import threading
from urllib.parse import urlparse

from PIL import Image
from playwright.sync_api import sync_playwright
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.cidfonts import UnicodeCIDFont
from reportlab.pdfgen import canvas

def synthesize(path):
    pdfmetrics.registerFont(UnicodeCIDFont("STSong-Light"))
    doc = canvas.Canvas(str(path), pagesize=(595, 842), pageCompression=1)
    img=Image.new("RGB",(16,16),(30,160,220))
    for page in range(1,4):
        doc.setFont("Helvetica",16);doc.drawString(35,790,f"Zoro fixture page {page}")
        doc.setFont("STSong-Light",20);doc.drawString(40,750,"中文电路图公式")
        for i in range(12):
            doc.setFillColorRGB(0.1,0.5,0.2)
            doc.rect(60+i*27,500+(i%3)*25,20,16,fill=1)
            doc.drawInlineImage(img,70+i*24,400,width=20,height=20)
        doc.showPage()
    doc.save()

def main():
    ap=argparse.ArgumentParser()
    ap.add_argument("--dist",type=pathlib.Path,required=True)
    ap.add_argument("--samples",type=pathlib.Path)
    ap.add_argument("--chromium")
    ap.add_argument("--baseline-pdfjs",type=pathlib.Path, help="Optional unpacked pdfjs-dist 4.4.168")
    ap.add_argument("--output",type=pathlib.Path,required=True)
    args=ap.parse_args()
    with tempfile.TemporaryDirectory() as temp:
        fixture=pathlib.Path(temp)/"fixture.pdf";synthesize(fixture)
        sources={"fixture":fixture}
        if args.samples:
            for tag,relative in [("blank-original","sample-blank/paper.pdf"),("control-original","sample-control/paper.pdf"),("control-translation","sample-control/paper.zh.pdf")]:
                sources[tag]=args.samples/relative
        class Handler(http.server.SimpleHTTPRequestHandler):
            def do_GET(self):
                if args.baseline_pdfjs and urlparse(self.path).path=="/baseline-proof":
                    html=b"""<!doctype html><script type="module">
                    import {getDocument,GlobalWorkerOptions,version} from '/baseline/build/pdf.mjs';
                    GlobalWorkerOptions.workerSrc='/baseline/build/pdf.worker.min.mjs';
                    window.oldProof={version,async capture(url,n){const task=getDocument({url,cMapUrl:new URL('/baseline/cmaps/',location.href).href,cMapPacked:true,standardFontDataUrl:new URL('/baseline/standard_fonts/',location.href).href});try{const doc=await task.promise,page=await doc.getPage(n),viewport=page.getViewport({scale:1.5,rotation:0}),canvas=document.createElement('canvas');canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);await page.render({canvasContext:canvas.getContext('2d'),viewport}).promise;return canvas.toDataURL('image/png');}finally{await task.destroy();}}};
                    </script>"""
                    self.send_response(200);self.send_header("Content-Type","text/html");self.send_header("Content-Length",str(len(html)));self.end_headers();self.wfile.write(html);return
                return super().do_GET()
            def translate_path(self,url):
                path=urlparse(url).path
                if args.baseline_pdfjs and path.startswith("/baseline/"):
                    requested=(args.baseline_pdfjs/path.removeprefix("/baseline/")).resolve()
                    if requested.is_relative_to(args.baseline_pdfjs.resolve()) and requested.is_file():
                        return str(requested)
                if path.startswith("/sample/"):
                    name=path.rsplit("/",1)[-1]
                    if name in sources:return str(sources[name])
                return super().translate_path(url)
            def log_message(self,*_):pass
        server=http.server.ThreadingHTTPServer(("127.0.0.1",0),functools.partial(Handler,directory=str(args.dist)))
        threading.Thread(target=server.serve_forever,daemon=True).start()
        origin=f"http://127.0.0.1:{server.server_port}"
        result={"samples":{},"externalRequests":[],"pageErrors":[],"consoleErrors":[],"warnings":[],"workers":[],"resourceRequests":[]}
        with sync_playwright() as pw:
            browser=pw.chromium.launch(executable_path=args.chromium,args=["--no-sandbox","--disable-dev-shm-usage"])
            context=browser.new_context(viewport={"width":1280,"height":900})
            def route(intercept):
                url=intercept.request.url
                if url.startswith(origin+"/"):intercept.continue_()
                else:result["externalRequests"].append(url);intercept.abort()
            context.route("**/*",route)
            page=context.new_page()
            page.on("pageerror",lambda error:result["pageErrors"].append(str(error)))
            def log(msg):
                if msg.type=="error":result["consoleErrors"].append(msg.text)
                if msg.type=="warning":result["warnings"].append(msg.text)
            page.on("console",log)
            page.on("worker",lambda worker:result["workers"].append(worker.url.removeprefix(origin)))
            page.on("request",lambda req:result["resourceRequests"].append(req.url.removeprefix(origin)) if "/pdfjs/" in req.url else None)
            try:
                page.goto(origin+"/test/browser/index.html",wait_until="networkidle")
                result["chromium"]=browser.version
                result["pdfjs"]=page.evaluate("zoroProof.version")
                for name,source in sources.items():
                    stats=page.evaluate("async ({url})=>await zoroProof.stats(url,2)",{"url":f"{origin}/sample/{name}"})
                    stats["sha256"]=hashlib.sha256(source.read_bytes()).hexdigest()
                    if name!="fixture":
                        import fitz
                        with fitz.open(source) as doc:
                            p=doc[1]
                            stats["sourceImages"]=len(p.get_image_info())
                            stats["sourceDrawings"]=len(p.get_drawings())
                    result["samples"][name]=stats
                    assert stats["bitmap"]["ink"]>1000 and stats["crop"]["ink"]>0, name
                    assert stats["cropMeanAbs"]<3, (name,stats["cropMeanAbs"])
                assert result["samples"]["fixture"]["cjk"],"CJK fixture extraction"
                # The font resource path is actually consumed (not merely emitted).
                page.evaluate("async ()=>{await zoroProof.capture('/sample/fixture',2,true)}")
                assert any("/pdfjs/standard_fonts/" in r for r in result["resourceRequests"]),result["resourceRequests"]
                if args.baseline_pdfjs:
                    old=context.new_page();old.on("pageerror",lambda e:result["pageErrors"].append("baseline: "+str(e)))
                    old.on("console",lambda message:result["warnings"].append("baseline: "+message.text) if message.type=="warning" else None)
                    old.goto(origin+"/baseline-proof",wait_until="networkidle")
                    old.wait_for_function("window.oldProof")
                    result["baselineVersion"]=old.evaluate("oldProof.version")
                    assert result["baselineVersion"]=="4.4.168"
                    for name in sources:
                        def image(url):
                            return np.asarray(Image.open(io.BytesIO(base64.b64decode(url.split(",",1)[1]))).convert("RGB")).astype(np.int16)
                        actual=image(page.evaluate("async url=>zoroProof.capture(url,2)",origin+"/sample/"+name))
                        reference=image(old.evaluate("async url=>oldProof.capture(url,2)",origin+"/sample/"+name))
                        assert actual.shape==reference.shape
                        ink_a=(actual.min(axis=2)<245);ink_b=(reference.min(axis=2)<245)
                        metrics={"pixelMeanAbs":float(np.abs(actual-reference).mean()),"inkOld":int(ink_b.sum()),"inkNew":int(ink_a.sum()),"inkIoU":float(np.logical_and(ink_a,ink_b).sum()/np.logical_or(ink_a,ink_b).sum())}
                        result["samples"][name]["comparison4"]=metrics
                        # Same physical page and Chromium, different engines;
                        # allow antialiasing differences, not missing content.
                        assert 0.95<=metrics["inkNew"]/metrics["inkOld"]<=1.05
                        assert metrics["inkIoU"] >= (0.94 if name=="fixture" else 0.98), (name,metrics)
                        assert metrics["pixelMeanAbs"]<1.5, (name,metrics)
                    old.close()
                if args.samples:
                    assert result["samples"]["blank-original"]["sourceImages"]==95
                    assert result["samples"]["blank-original"]["sourceDrawings"]==453
                    assert result["samples"]["blank-original"]["counts"].get("paintImageMaskXObject")==95
                    assert result["samples"]["blank-original"]["counts"].get("constructPath",0)>=453
                    assert result["samples"]["control-translation"]["cjk"]
                # Actual patched reader: viewer + text layer + persisted highlight +
                # native find controller, sharp scale commit, rotation and text selection.
                page.evaluate("zoroProof.mount('/sample/fixture')")
                page.wait_for_function("zoroProof.viewer()?.pagesCount === 3")
                page.evaluate("zoroProof.viewer().currentPageNumber=2")
                page.locator('.page[data-page-number="2"] .textLayer span').first.wait_for()
                page.locator('.page[data-page-number="2"] .Highlight__part').first.wait_for()
                result["viewer"]={"pages":page.evaluate("zoroProof.pageCount()"),
                                  "highlightParts":page.locator('.page[data-page-number="2"] .Highlight__part').count()}
                result["viewer"]["scaleBefore"]=page.evaluate("zoroProof.viewer().currentScale")
                page.evaluate("zoroProof.viewer().currentScale=1.7")
                page.wait_for_function("zoroProof.viewer().currentScale===1.7")
                page.evaluate("zoroProof.viewer().pagesRotation=90")
                page.wait_for_function("zoroProof.viewer().getPageView(1).viewport.rotation===90")
                page.locator('.page[data-page-number="2"] .textLayer span').first.wait_for()
                result["viewer"]["rotated"]=page.evaluate("zoroProof.viewer().getPageView(1).viewport.rotation")
                result["viewer"]["scaleAfter"]=page.evaluate("zoroProof.viewer().currentScale")
                # Native find controller was passed into PDFViewer before page creation.
                result["viewer"]["findCount"]=page.evaluate("""()=>new Promise((resolve,reject)=>{
                    const bus=zoroProof.viewer().eventBus;
                    const timeout=setTimeout(()=>reject(Error("find timed out")),10000);
                    const onCount=(state)=>{if(state.matchesCount?.total>0){clearTimeout(timeout);bus.off("updatefindmatchescount",onCount);resolve(state.matchesCount.total);}};
                    bus.on("updatefindmatchescount",onCount);
                    bus.dispatch("find",{source:"proof",type:"",query:"Zoro fixture",caseSensitive:false,entireWord:false,highlightAll:true,findPrevious:false});
                })""")
                assert result["viewer"]["findCount"]>=1
                page.evaluate("zoroProof.viewer().pagesRotation=0;zoroProof.viewer().currentPageNumber=2")
                page.locator('.page[data-page-number="2"] .textLayer span').first.wait_for()
                page.evaluate("""()=>{const span=document.querySelector('.page[data-page-number="2"] .textLayer span');const r=document.createRange();r.selectNodeContents(span);const s=getSelection();s.removeAllRanges();s.addRange(r);document.dispatchEvent(new Event('selectionchange'));}""")
                page.wait_for_function("zoroProof.selections().length>0")
                result["viewer"]["selections"]=len(page.evaluate("zoroProof.selections()"))
                page.evaluate("getSelection()?.removeAllRanges();document.dispatchEvent(new Event('selectionchange'))")
                if page.get_by_role("button",name="selected").count():
                    page.get_by_role("button",name="selected").first.click()
                area=page.locator('.page[data-page-number="2"]').bounding_box()
                assert area
                x=area["x"]+min(120,area["width"]/3);y=max(30,area["y"]+60)
                page.keyboard.down("Alt");page.mouse.move(x,y);page.mouse.down();page.mouse.move(x+100,y+65,steps=10);page.mouse.up();page.keyboard.up("Alt")
                page.wait_for_function("zoroProof.selections().some(s=>s.content.image)")
                result["viewer"]["areaSelection"]=True
                # Same two native viewers and production scroll-sync implementation.
                page.evaluate("zoroProof.pair('/sample/fixture','/sample/fixture')")
                page.wait_for_function("zoroProof.pairViewers().left?.pagesCount===3&&zoroProof.pairViewers().right?.pagesCount===3")
                page.evaluate("Object.assign(zoroProof.pairViewers().left,{currentScale:1.4});Object.assign(zoroProof.pairViewers().right,{currentScale:0.9})")
                page.wait_for_timeout(250)
                page.evaluate("""()=>{const {left}=zoroProof.pairViewers();left.container.dispatchEvent(new Event('mouseenter'));const p=left.getPageView(1).div;left.container.scrollTop=p.offsetTop+0.35*p.clientHeight;}""")
                page.wait_for_function("""()=>{const {right}=zoroProof.pairViewers();const p=right.getPageView(1).div;return Math.abs(right.container.scrollTop-(p.offsetTop+0.35*p.clientHeight))<2;}""")
                result["viewer"]["dualSyncError"]=page.evaluate("""()=>{const {right}=zoroProof.pairViewers();const p=right.getPageView(1).div;return Math.abs(right.container.scrollTop-(p.offsetTop+0.35*p.clientHeight));}""")
                # 3000 real React items under dynamic-height virtualizer.
                page.evaluate("getSelection()?.removeAllRanges();zoroProof.window(false)")
                page.locator('[data-item="0"]').wait_for()
                result["window"]={"initial":page.locator('[data-item]').count()}
                page.locator('[aria-label="row 0"]').focus()
                page.evaluate("document.querySelector('#viewport').scrollTop=83000")
                page.wait_for_function("Math.max(...Array.from(document.querySelectorAll('[data-item]'),e=>+e.dataset.item))>1800")
                result["window"]["middle"]=page.locator('[data-item]').count()
                result["window"]["focusedRetained"]=page.locator('[data-item="0"]').count()
                assert result["window"]["focusedRetained"]==1
                for _ in range(6):
                    page.evaluate("const el=document.querySelector('#viewport');el.scrollTop=el.scrollHeight")
                    page.wait_for_timeout(100)
                page.locator('[data-item="2999"]').wait_for()
                result["window"]["end"]=page.locator('[data-item]').count()
                assert max(result["window"][k] for k in ["initial","middle","end"])<60
                page.evaluate("zoroProof.window(true)")
                page.locator('[data-item="0"]').wait_for()
                result["window"]["gridInitial"]=page.locator('[data-item]').count()
                for _ in range(6):
                    page.evaluate("const el=document.querySelector('#viewport');el.scrollTop=el.scrollHeight")
                    page.wait_for_timeout(100)
                page.locator('[data-item="2999"]').wait_for()
                result["window"]["gridEnd"]=page.locator('[data-item]').count()
                assert max(result["window"]["gridInitial"],result["window"]["gridEnd"])<100
                assert result["workers"] and any(".mjs" in u for u in result["workers"])
                assert not result["externalRequests"],result["externalRequests"]
                assert not result["pageErrors"],result["pageErrors"]
                assert not result["consoleErrors"],result["consoleErrors"]
                result["passed"]=True
            except Exception as exc:
                result["passed"]=False
                result["failure"]=str(exc)
                raise
            finally:
                args.output.write_text(json.dumps(result,ensure_ascii=False,indent=2)+"\n")
                browser.close();server.shutdown()

if __name__=="__main__":main()
