import test from "node:test";
import assert from "node:assert/strict";
import { normalizedSelection, rotateBbox, pdfCoordinateSelection, parseEvidenceLink } from "../src/lib/research.ts";
test("normalized source coordinates survive zoom and 90-degree rotations",()=>{
  const box=[.2,.3,.4,.5];
  for(const angle of [0,90,180,270]) {
    const rotated=rotateBbox(box,angle);
    assert.deepEqual(rotateBbox(rotated,-angle),box);
    for(const scale of [1,2,3]) {
      assert.deepEqual(normalizedSelection({x1:rotated[0]*500*scale,y1:rotated[1]*800*scale,x2:rotated[2]*500*scale,y2:rotated[3]*800*scale,width:500*scale,height:800*scale},angle),box);
    }
  }
  assert.deepEqual(pdfCoordinateSelection({x1:20,y1:50,x2:40,y2:70},[0,0,100,100]),box);
  assert.equal(normalizedSelection({x1:0,y1:0,x2:1,y2:1,width:0,height:1},0),null);
});
test("evidence links require a complete validated identity",()=>{
  const anchor={paper_id:"p",attachment_id:"a",source_hash:"a".repeat(64),page:1,bbox:[0,0,.5,.5],kind:"figure",label:"示例",text_anchor:null,source_type:"original_data"};
  const href="zoro-evidence://cite?anchor="+encodeURIComponent(JSON.stringify(anchor));
  assert.deepEqual(parseEvidenceLink(href),anchor);
  assert.equal(parseEvidenceLink(href.replace("zoro-evidence:","https:")),null);
  assert.equal(parseEvidenceLink("zoro-evidence://cite?anchor=%7B%7D"),null);
});
