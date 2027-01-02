"""Production renderer smoke for desktop polish; Tauri native IPC is mocked.
Run after pnpm --filter @zoro/desktop build. No provider or user library access."""
import argparse
import colorsys
import io
from reportlab.pdfgen import canvas
import functools
import http.server
import json
import pathlib
import threading

from playwright.sync_api import sync_playwright

MOCK = r"""
localStorage.setItem('zoro-onboarding-completed','true');
localStorage.setItem('zoro-ui-language','en');
const callbacks = new Map(), listeners = new Map();
let id=0;
const ai={provider:'openai',baseUrl:'https://example.invalid/v1',apiKeySet:true,model:'default-model',
 autoTranslate:false,nativeLang:'zh',translationPrompts:{titleSystem:'',titleUser:'',abstractSystem:'',abstractUser:'',htmlSystem:'',htmlUser:''},
 htmlConcurrency:8,pdfTranslation:{enabled:true,babeldocCommand:'babeldoc',useAiConfig:true,customApiKeySet:false,customBaseUrl:'',customModel:'',qps:4,extraArgs:'--no-dual'},
 glossaryEnabled:true,glossaryThreshold:5,providers:[{id:'__main__',name:'Fixture',baseUrl:'https://example.invalid/v1',apiKeySet:true,models:['default-model','quick-model','review-model'],format:'openai',headers:{}}],
 taskModelDefaults:{quickTranslation:'quick-model',normalTranslation:'review-model',heavyTranslation:'review-model',glossaryExtraction:'quick-model'}};
const paper={id:'p1',slug:'p1',title:'Power Management Integrated Circuit',short_title:null,authors:[{name:'Fixture Author',affiliation:null}],abstract_text:'Synthetic fixture; not a research paper.',doi:null,arxiv_id:null,url:null,pdf_url:null,html_url:null,thumbnail_url:null,published_date:'2026',added_date:'2026-12-01',modified_date:'2026-12-01',source:'local',read_status:'unread',rating:null,tags:[],attachments:[{id:'a1',filename:'paper.pdf',relative_path:'paper.pdf',file_type:'pdf',file_size:1000,source:'local',is_local:true,created_date:'2026-12-01'}],has_pdf:true,has_html:false,notes:[],extra_json:null,entry_type:'article',journal:null,volume:null,issue:null,pages:null,publisher:null,issn:null,isbn:null,pdf_downloaded:true,html_downloaded:false};
const prefs={quality:'standard',review_model:'review-model',term_extraction_model:'quick-model',refine_core_only:true,preflight_pdf:false,save_auto_extracted_glossary:true};
window.proof={commands:[],unknown:[],ai,prefs,closeToTray:false,events:(name,payload)=>{for(const cb of listeners.get(name)||[]){callbacks.get(cb)?.({event:name,id:cb,payload});}}};
const nil=['list_collections','list_tags','list_subscriptions','list_plugins','acp_list_agents','acp_list_chat_sessions','get_active_html_translations','lab_list_models','lab_list_providers','get_translations_batch','get_translations','list_papers','get_paper_notes','list_notes','list_annotations','list_paper_links','get_collections_for_paper','evidence_list','zotero_links'];
const mock={
 get_paper:()=>structuredClone(paper),get_paper_pdf_path:()=>'/fixture.pdf',get_paper_file_path:()=>'/fixture.pdf',get_reader_state:()=>null,save_reader_state:()=>null,acp_get_paper_dir:()=>'/fixture',translate_pdf:()=>null,
 get_ai_config:()=>structuredClone(ai),get_close_to_tray:()=>proof.closeToTray,set_close_to_tray:x=>{proof.closeToTray=x.enabled;},
 get_log_config:()=>({logToFile:true,logRetentionDays:7}),
 get_proxy_config:()=>({enabled:false,url:'',noProxy:''}),
 get_html_fetch_config:()=>({autoFetchArxivHtml:false,htmlFetchConcurrency:2,htmlFetchDelaySecs:3}),
 get_storage_info:()=>({data_dir:'fixture-library',total_papers:0,feed_cache_items:0,feed_total_items:0,feed_cache_retention_days:7}),
 get_sync_status:()=>({enabled:false,syncing:false,last_sync_time:null,last_error:null,progress:null,devices:[]}),
 get_sync_config:()=>({enabled:false,url:'',username:'',password_set:false,remote_path:'/',interval_minutes:5,device_id:'',device_name:'',sync_collections:true,sync_tags:true,sync_annotations:true,sync_reader_state:false,sync_notes:true,sync_attachments:false,max_file_size_mb:0,pdf_download_mode:'on_demand',conflict_strategy:'auto_merge'}),
 get_connector_status:()=>({port:23120,enabled:true,running:true,zotero_compat_enabled:true,zotero_compat_port:23119,zotero_compat_running:true}),
 chat_get_config:()=>({activePreset:'Research Assistant',presets:[{name:'Research Assistant',prompt:'fixture'}],confirmToolCalls:true}),
 check_cli_installed:()=>({installed:true,version:'0.2.0',path:'fixture'}),
 get_updater_config:()=>({autoCheck:false,skippedVersion:''}),
 check_for_update:()=>({available:false,currentVersion:'0.2.0',version:'',body:''}),
 lab_get_config:()=>({enabled:false}),lab_get_proxy_status:()=>({running:false,port:0}),
 count_uncategorized_papers:()=>0,
 research_get:()=>({profiles:[],scoped_terms:[],pending:[],prefs:structuredClone(prefs),lang:'zh',context_card:null,bound_profiles:[]}),
 clear_model_overrides:()=>{for(const k of Object.keys(ai.taskModelDefaults))ai.taskModelDefaults[k]='';prefs.review_model='';prefs.term_extraction_model='';},
 update_ai_config:({input})=>{if(input.taskModelDefaults)Object.assign(ai.taskModelDefaults,input.taskModelDefaults);if(input.pdfTranslation)Object.assign(ai.pdfTranslation,input.pdfTranslation);},
 palette_papers:({query})=> query.toLowerCase().includes('pmic')?[{id:'p1',title:'Power Management Integrated Circuit',pdf_downloaded:true,html_downloaded:false}]:[],
 research_save_prefs:({prefs:p})=>Object.assign(prefs,p),
};
window.__TAURI_INTERNALS__={
 metadata:{currentWindow:{label:'main'},currentWebview:{label:'main',windowLabel:'main'}},
 transformCallback(fn){const key=++id;callbacks.set(key,fn);return key;},unregisterCallback(key){callbacks.delete(key);},
 convertFileSrc:path=>path,
 async invoke(cmd,args={}){
  proof.commands.push({cmd,args});
  if(cmd==='plugin:event|listen'){if(!listeners.has(args.event))listeners.set(args.event,new Set());listeners.get(args.event).add(args.handler);return args.handler;}
  if(cmd==='plugin:event|unlisten'){listeners.get(args.event)?.delete(args.eventId);return null;}
  if(cmd==='plugin:fs|read_file')return proof.pdf;
  if(cmd.startsWith('plugin:window|is_'))return false;
  if(cmd.startsWith('plugin:'))return null;
  if(nil.includes(cmd))return [];
  if(mock[cmd])return mock[cmd](args);
  if(['set_menu_language','hide_all_browser_webviews','push_frontend_log','set_debug_mode','update_log_config'].includes(cmd))return null;
  proof.unknown.push(cmd);
  return null;
 }
};
window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener:(_event,cb)=>callbacks.delete(cb)};
"""

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--dist",type=pathlib.Path,required=True)
    parser.add_argument("--chromium",required=True)
    parser.add_argument("--output",type=pathlib.Path,required=True)
    args=parser.parse_args()
    args.output.mkdir(parents=True,exist_ok=True)
    class Handler(http.server.SimpleHTTPRequestHandler):
        def log_message(self,*_):pass
    with http.server.ThreadingHTTPServer(("127.0.0.1",0),functools.partial(Handler,directory=str(args.dist))) as server:
        threading.Thread(target=server.serve_forever,daemon=True).start()
        origin=f"http://127.0.0.1:{server.server_port}"
        result={"consoleErrors":[],"pageErrors":[],"externalRequests":[],"views":{}}
        with sync_playwright() as pw:
            browser=pw.chromium.launch(executable_path=args.chromium,args=["--no-sandbox","--disable-dev-shm-usage"])
            context=browser.new_context(viewport={"width":1280,"height":900},color_scheme="light")
            stream=io.BytesIO()
            pdf=canvas.Canvas(stream);pdf.drawString(50,750,"Synthetic palette reader fixture");pdf.showPage();pdf.save()
            context.add_init_script(MOCK+"\nproof.pdf="+json.dumps(list(stream.getvalue()))+";")
            def route(intercept):
                if intercept.request.url.startswith(origin+"/"):intercept.continue_()
                else:result["externalRequests"].append(intercept.request.url);intercept.abort()
            context.route("**/*",route)
            page=context.new_page()
            page.on("pageerror",lambda error: result["pageErrors"].append(str(error)))
            page.on("console",lambda msg: result["consoleErrors"].append(msg.text) if msg.type=="error" else None)
            page.goto(origin,wait_until="networkidle")
            page.wait_for_selector(".tab-bar-root")
            def capture(name,selector):
                page.wait_for_selector(selector,state="visible")
                page.wait_for_function("!document.documentElement.hasAttribute('data-theme-changing')")
                info=page.locator(selector).evaluate("""e=>{
                  const r=e.getBoundingClientRect(), style=getComputedStyle(document.documentElement);
                  const colors=Object.fromEntries(['--foreground','--background','--card','--sidebar','--muted-foreground'].map(x=>[x,style.getPropertyValue(x).trim()]));
                  const overflow=e.scrollWidth-e.clientWidth;
                  return {rect:{x:r.x,y:r.y,width:r.width,height:r.height},overflow,rootOverflow:document.documentElement.scrollWidth-innerWidth,theme:document.documentElement.dataset.theme,dark:document.documentElement.classList.contains('dark'),colors};
                }""")
                def lum(token):
                    h, sat, light = map(float, token.replace("%","").split())
                    rgb=colorsys.hls_to_rgb(h/360,light/100,sat/100)
                    return sum(w*(c/12.92 if c<=.04045 else ((c+.055)/1.055)**2.4) for w,c in zip([.2126,.7152,.0722],rgb))
                colors=info["colors"]
                info["control"]=page.locator(".zoro-select:visible").first.evaluate("""e=>{const s=getComputedStyle(e);return {background:s.backgroundColor,foreground:s.color}}""") if selector==".zoro-settings-shell" else None
                def lum_rgb(value):
                    channels=[float(x) for x in value[value.index("(")+1:value.index(")")].split(",")[:3]]
                    return sum(w*(c/255/12.92 if c/255<=.04045 else ((c/255+.055)/1.055)**2.4) for w,c in zip([.2126,.7152,.0722],channels))
                if info["control"]:
                    a,b=sorted([lum_rgb(info["control"]["background"]),lum_rgb(info["control"]["foreground"])])
                    info["control"]["contrast"]=round((b+.05)/(a+.05),2)
                    assert info["control"]["contrast"]>=4.5,info
                info["contrast"]={}
                for text in ("--foreground","--muted-foreground"):
                    for base in ("--background","--card","--sidebar"):
                        a,b=sorted([lum(colors[text]),lum(colors[base])])
                        info["contrast"][f"{text}/{base}"]=round((b+.05)/(a+.05),2)
                assert min(info["contrast"].values())>=4.5,info
                result["views"][name]=info
                page.screenshot(path=args.output/(name+".jpg"),type="jpeg",quality=82)
                assert info["rootOverflow"]<=1 and info["rect"]["x"]>=0 and info["rect"]["x"]+info["rect"]["width"]<=1281,info
            page.keyboard.press("Control+k")
            page.wait_for_selector(".zoro-palette")
            page.locator("#zoro-command-input").fill("settings")
            page.keyboard.press("Enter")
            page.wait_for_selector(".zoro-settings-shell",state="visible")
            # Settings opens General on a clean app.
            page.wait_for_selector(".zoro-segmented")
            capture("light-settings",".zoro-settings-shell")
            assert page.locator("[data-advanced-settings][open]").count()==0
            page.locator(".zoro-segmented button").filter(has_text="Dark").click()
            page.locator(".zoro-segmented button[aria-pressed=true]").filter(has_text="Dark").wait_for()
            capture("dark-settings",".zoro-settings-shell")
            assert result["views"]["dark-settings"]["dark"]
            page.locator(".zoro-segmented button").filter(has_text="System").click()
            context.emulate_media(color_scheme="dark") if hasattr(context,"emulate_media") else page.emulate_media(color_scheme="dark")
            page.wait_for_function("document.documentElement.classList.contains('dark')")
            page.emulate_media(color_scheme="light")
            page.wait_for_function("!document.documentElement.classList.contains('dark')")
            # Verify actual native request and UI state for tray toggle, not a CSS-only check.
            switch=page.get_by_role("switch",name="Hide to system tray when closing the window")
            switch.click()
            page.wait_for_function("proof.closeToTray===true")
            page.get_by_role("button",name="Advanced mode",exact=True).click()
            page.wait_for_selector("[data-advanced-settings][open]")
            capture("advanced-settings",".zoro-settings-shell")
            # AI general task override panel, perform actual reset invocation.
            nav=page.locator(".zoro-settings-shell nav")
            nav.get_by_role("button",name="AI",exact=True).click() if nav.get_by_role("button",name="AI",exact=True).count() else nav.get_by_role("button",name="General",exact=True).first.click()
            page.get_by_role("button",name="Clear all model overrides").wait_for()
            page.get_by_role("button",name="Clear all model overrides").click()
            page.wait_for_function("Object.values(proof.ai.taskModelDefaults).every(v=>v==='')&&proof.prefs.review_model===''&&proof.prefs.term_extraction_model===''");
            capture("advanced-models",".zoro-settings-shell")
            page.keyboard.press("Control+k")
            page.locator("#zoro-command-input").fill("pmic")
            page.wait_for_selector("button[id='zoro-choice-paper-p1']")
            capture("command-palette",".zoro-palette")
            page.keyboard.press("Enter")
            # This item is deliberately absent from list_papers (active library filter).
            page.wait_for_function("document.querySelector('.zoro-reader-toolbar')?.textContent.includes('Power Management Integrated Circuit')")
            page.wait_for_selector(".page canvas",state="visible")
            assert page.locator(".textLayer").first.evaluate("el=>getComputedStyle(el).fontVariantNumeric")== "normal"
            result["pdfTextLayerNumericVariant"]="normal"
            page.keyboard.press("Control+k")
            page.locator("#zoro-command-input").fill("translate current")
            page.keyboard.press("Enter")
            page.wait_for_function("proof.commands.some(x=>x.cmd==='translate_pdf'&&x.args.paperId==='p1')")
            result["directPaperNavigation"]=True
            result["translationAction"]=True
            page.evaluate("proof.events('pdf-translation-complete',{paperId:'p1',paperTitle:'Power Management Integrated Circuit',outputFilename:'paper.zh_fixture.pdf',status:'completed'})")
            page.get_by_role("button",name="Open translation").click()
            page.wait_for_function("proof.commands.some(x=>x.cmd==='get_paper_file_path'&&x.args.filename==='paper.zh_fixture.pdf')")
            result["translationNoticeExactFile"]=True
            # Both original and translated readers stay mounted. Hiding both
            # must not allow queued resize auto-scale to call PDF.js scroll
            # with a missing offsetParent.
            page.locator(".page canvas:visible").first.wait_for()
            page.keyboard.press("Control+k")
            page.locator("#zoro-command-input").fill("settings")
            page.keyboard.press("Enter")
            page.wait_for_selector(".zoro-settings-shell",state="visible")
            page.wait_for_timeout(1200)
            result["hiddenReaderResizeErrors"]=list(result["consoleErrors"])
            page.keyboard.press("Control+k")
            page.locator("#zoro-command-input").fill("dark")
            page.keyboard.press("Enter")
            page.wait_for_function("document.documentElement.dataset.theme==='dark'")
            page.reload(wait_until="networkidle")
            page.wait_for_function("document.documentElement.classList.contains('dark')")
            page.keyboard.press("Control+k")
            page.locator("#zoro-command-input").fill("settings")
            page.keyboard.press("Enter")
            page.wait_for_selector(".zoro-settings-shell",state="visible")
            page.set_viewport_size({"width":900,"height":600})
            page.wait_for_timeout(200)
            # viewport horizontal overflow must remain absent at native min window size
            assert page.evaluate("document.documentElement.scrollWidth<=innerWidth+1")
            result["minWindowOverflow"]=page.evaluate("document.documentElement.scrollWidth-innerWidth")
            result["unknownCommands"]=page.evaluate("proof.unknown")
            result["browserVersion"]=browser.version
            browser.close()
        (args.output/"desktop-qol.json").write_text(json.dumps(result,indent=2,ensure_ascii=False))
        assert not result["consoleErrors"] and not result["pageErrors"] and not result["externalRequests"],result

if __name__=="__main__":
    main()
