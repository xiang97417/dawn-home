import fs from 'node:fs';
const src=fs.readFileSync(new URL('../game.js',import.meta.url),'utf8');
const html=fs.readFileSync(new URL('../index.html',import.meta.url),'utf8');
const css=fs.readFileSync(new URL('../style.css',import.meta.url),'utf8');
const a=src.indexOf('// __PURE_SHOOTER_START__'), b=src.indexOf('// __PURE_SHOOTER_END__');
const pure=src.slice(a,b);
const clamp=(v,x,y)=>Math.max(x,Math.min(y,v));
const fn=new Function('clamp','WORLD_R',pure+
  ';return {mapClampView,mapWorldToScreen,mapScreenToWorld,mapZoomAt,mapPanBy,isTapGesture,mapScaleBar};');
const M=fn(clamp,520);
let fail=0;
const ok=(cond,msg)=>{ if(!cond){ console.log('FAIL',msg); fail++; } };
const near=(x,y,eps=1e-6)=>Math.abs(x-y)<eps;

// pan/zoom round-trips at several sizes
for(const [W,H] of [[1600,800],[800,800],[700,360],[390,700]]){
  for(const view of [{cx:0,cz:0,zoom:1},{cx:200,cz:-150,zoom:2.5},{cx:-400,cz:400,zoom:7}]){
    const v=M.mapClampView(view,W,H,520);
    ok(v.zoom>=1&&v.zoom<=7,'zoom clamped');
    const [sx,sy]=M.mapWorldToScreen(v,W,H,520,123,-45);
    const back=M.mapScreenToWorld(v,W,H,520,sx,sy);
    ok(near(back.x,123,1e-6)&&near(back.z,-45,1e-6),`roundtrip ${W}x${H} z${view.zoom}`);
    // centre of screen is the view centre
    const c=M.mapScreenToWorld(v,W,H,520,W/2,H/2);
    ok(near(c.x,v.cx)&&near(c.z,v.cz),'centre = view centre');
  }
  // zoom-at keeps the world point under the finger fixed
  const v0={cx:40,cz:-60,zoom:1.6};
  const before=M.mapScreenToWorld(v0,W,H,520,W*.7,H*.3);
  const v1=M.mapZoomAt(v0,W,H,520,W*.7,H*.3,1.9);
  const after=M.mapScreenToWorld(v1,W,H,520,W*.7,H*.3);
  ok(near(before.x,after.x,.5)&&near(before.z,after.z,.5),`zoom-at anchor ${W}x${H}`);
  ok(v1.zoom>v0.zoom,'zoom in increases');
  // pan: dragging right moves view centre west (map follows finger)
  const p=M.mapPanBy({cx:0,cz:0,zoom:3},W,H,520,60,0);
  ok(p.cx<0,'pan right -> centre west');
  const p2=M.mapPanBy({cx:0,cz:0,zoom:3},W,H,520,0,60);
  ok(p2.cz<0,'pan down -> centre north');
  // cannot pan the world off-screen entirely
  const far=M.mapPanBy({cx:0,cz:0,zoom:2},W,H,520,-99999,-99999);
  ok(Math.abs(far.cx)<=554&&Math.abs(far.cz)<=554,'pan clamped to world');
}
// tap vs drag distinction
ok(M.isTapGesture(2,3,180),'small quick = tap');
ok(!M.isTapGesture(40,0,180),'drag is not tap');
ok(!M.isTapGesture(1,1,900),'long press is not tap');
// scale bar picks sane distances
for(const s of [.4,.8,1.6,3.2]){ const bar=M.mapScaleBar(s);
  ok(bar.px>30&&bar.px<220,`scale bar px sane @${s}: ${bar.meters}m=${bar.px.toFixed(0)}px`); }

// ---- panel close audit (static): every panel gets an X, Esc/back/outside ----
const panelIds=[...html.matchAll(/<div id="(\w+)" class="panel[^"]*"/g)].map(m=>m[1]);
ok(panelIds.length>=10,'panels found: '+panelIds.join(','));
for(const id of panelIds) ok(src.includes('PANEL_IDS')&&html.includes(`id="${id}"`),id+' in panel system');
ok(src.includes("x.className='panelCloseX'"),'X injected into every panel');
ok(src.includes("if(k==='escape')")&&src.includes('closeTopPanel()'),'Esc closes top panel');
ok(src.includes("addEventListener('popstate'"),'back closes panel');
ok(src.includes("e.target===$('hud')"),'tap outside closes');
ok(src.includes("id=\"exitBuildBtn\"")||src.includes('exitBuildBtn'),'build 完成 button');
ok(src.includes('buildDone')&&src.includes('exitBuildX'),'build head has 完成 + X');
ok(!src.includes("$('btnBuild').classList.toggle('hidden',S.buildMode)"),
  'build toggle button stays visible to exit build mode');
ok(css.includes('#hud.mapOpen>*:not(#mapPanel)'),'HUD hidden behind big map');
ok(html.includes('id="bigMapWrap"')&&html.includes('id="mapZoomIn"')
  &&html.includes('id="mapCenter"'),'map controls present');
ok(src.includes('pointermove')&&src.includes('pinchDist'),'drag pan + pinch zoom wired');
ok(src.includes('buildMapTerrain')&&src.includes('hillshade'),'topographic terrain render');

// ---- material source hints: every item covered ----
const itemBlock=src.slice(src.indexOf('const ITEM_DEFS'),src.indexOf('const ITEM_KEYS'));
const items=[...itemBlock.matchAll(/^  (\w+):\{name:/gm)].map(m=>m[1]);
const srcBlock=src.slice(src.indexOf('const MATERIAL_SOURCES'),src.indexOf('function nearestMaterialSource'));
for(const it of items) ok(new RegExp(`^  ${it}:\\{short:`, 'm').test(srcBlock),
  'material source for '+it);
ok(src.includes('showMaterialHint')&&src.includes('data-mat'),'tap material -> hint');
ok(src.includes('nearestMaterialSource')&&src.includes('導航去採集'),'nearest source + navigate');
ok(src.includes('missingMaterials(BUILD_DEFS.bed.cost)'),'quest hint when lacking bed material');
// ---- 1.9.2 big-map layout audit: canvas area >70% of panel ----
// Layout model mirrors style.css 1.9.2 constants: panel inset 8px/side,
// padding 6px 10px, grid rows head 24 + gap 4 + map 1fr + gap 4 + strip 38.
ok(css.includes('grid-template-rows:auto minmax(0,1fr) auto'),'map panel grid: map row is 1fr');
ok(css.includes('position:fixed;transform:none;z-index:14'),'map panel fixed inset, no dvh height dependency');
ok(!/\.panel\.mapPanel\{[^}]*100dvh/.test(css.slice(css.indexOf('1.9.2 big-map'))),
  '1.9.2 map panel does not rely on 100dvh');
ok(css.includes('#bigMapWrap{flex:none;height:100%;min-height:200px'),'canvas wrap cannot collapse to 0');
ok(html.includes('id="navPoiStrip"')&&html.includes('id="navPoiToggle"'),'destination strip collapsible');
ok(src.includes("strip.classList.toggle('collapsed')"),'destination strip toggle wired');
ok(src.includes('bigMapRetry'),'drawBigMap retries until layout settles');
for(const [vw,vh] of [[915,412],[800,360],[740,360],[1280,720],[412,915],[360,640]]){
  const panelW=Math.min(vw-16,1100), panelH=vh-16;
  const canvasW=panelW-20, canvasH=panelH-12-24-4-4-38;
  const ratio=(canvasW*canvasH)/(panelW*panelH);
  ok(canvasH>=200,`canvas height sane ${vw}x${vh}: ${canvasH}`);
  ok(ratio>0.70,`canvas area >70% panel ${vw}x${vh}: ${(ratio*100).toFixed(1)}%`);
}
console.log('items covered',items.length,'panels',panelIds.length);
console.log(fail?`FAIL ${fail}`:'MAP/PANEL/MATERIAL AUDIT PASS');
process.exit(fail?1:0);
