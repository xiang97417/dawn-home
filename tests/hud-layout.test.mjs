import fs from 'node:fs';
const src=fs.readFileSync(new URL('../game.js',import.meta.url),'utf8');
const a=src.indexOf('// __PURE_SHOOTER_START__'), b=src.indexOf('// __PURE_SHOOTER_END__');
const pure=src.slice(a,b);
const fn=new Function(pure+';return {hudBoxes,defaultControlPos,CONTROL_SIZES,cleanControlLayouts};');
const {hudBoxes,defaultControlPos,CONTROL_SIZES,cleanControlLayouts}=fn();
let fail=0;
for(const [W,H] of [[2400,1080],[1280,720],[915,412],[800,360],[740,360],[640,360],[412,915],[360,640]]){
  const boxes=hudBoxes(W,H);
  // secondary row open state (build xor place: drop place)
  for(const cid of ['sprint','reload','prone','build','eat']){
    const [cx,cy]=defaultControlPos(cid,W,H),[w,h]=CONTROL_SIZES[cid];
    boxes[cid]={x:cx-w/2,y:cy-h/2,w,h};
  }
  const ids=Object.keys(boxes);
  for(const id of ids){const b=boxes[id];
    if(b.x<0||b.y<0||b.x+b.w>W||b.y+b.h>H){console.log(`CLIP ${W}x${H} ${id}`,b);fail++;}}
  for(let i=0;i<ids.length;i++)for(let j=i+1;j<ids.length;j++){
    const A=boxes[ids[i]],B=boxes[ids[j]];
    const ox=Math.min(A.x+A.w,B.x+B.w)-Math.max(A.x,B.x);
    const oy=Math.min(A.y+A.h,B.y+B.h)-Math.max(A.y,B.y);
    if(ox>0&&oy>0){console.log(`OVERLAP ${W}x${H} ${ids[i]} x ${ids[j]} ${ox.toFixed(0)}x${oy.toFixed(0)}`);fail++;}
  }
  console.log(W+'x'+H,'boxes',ids.length,'ok-so-far');
}
// old layout resets, new custom survives
const old=cleanControlLayouts({active:'default',layouts:{default:{fire:{x:50,y:50,scale:1.8}}}});
console.log('old reset scale',old.layouts.default.fire.scale,'c',old.layouts.default.fire.c);
const neu=cleanControlLayouts({v:2,active:'custom1',layouts:{custom1:{fire:{x:50,y:50,scale:1.2,c:1}}}});
console.log('new custom kept',neu.layouts.custom1.fire);
if(old.layouts.default.fire.c) fail++;
if(!neu.layouts.custom1.fire.c) fail++;
console.log(fail?`FAIL ${fail}`:'AUDIT PASS');
process.exit(fail?1:0);
