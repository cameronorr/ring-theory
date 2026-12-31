/* Ring Theory: Songs. Learn a song from sheet music (MusicXML or PDF) and learning tracks.
   Loaded after the main script; uses its audio engine, microphone, pitch detector and UI helpers. */
"use strict";
/* ================= Songs engine: sheet music, learning tracks, alignment, scoring ================= */
/*SONG-ENGINE-START*/
const SONG_PARSE_V=4;
const PART_LABELS=['tenor','lead','bari','bass'];
const PART_NAME={tenor:'Tenor',lead:'Lead',bari:'Baritone',bass:'Bass'};

/* ---- a small XML parser (no DOM needed): nodes are {n:name, a:{attrs}, c:[children], t:text} ---- */
function xmlParse(src){
  const root={n:'#root',a:{},c:[]},st=[root],N=src.length;let i=0;
  const ent=s=>s.indexOf('&')<0?s:s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi,(m,e)=>{const l=e.toLowerCase();
    return l==='amp'?'&':l==='lt'?'<':l==='gt'?'>':l==='quot'?'"':l==='apos'?"'":l[1]==='x'?String.fromCodePoint(parseInt(l.slice(2),16)):String.fromCodePoint(parseInt(l.slice(1),10));});
  const attrRe=/([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
  while(i<N){
    const lt=src.indexOf('<',i);
    if(lt<0)break;
    if(lt>i){const txt=src.slice(i,lt);if(/\S/.test(txt)){const top=st[st.length-1];top.t=(top.t||'')+ent(txt);}}
    if(src.startsWith('<!--',lt)){const e=src.indexOf('-->',lt+4);i=e<0?N:e+3;continue;}
    if(src.startsWith('<![CDATA[',lt)){const e=src.indexOf(']]>',lt+9),top=st[st.length-1];top.t=(top.t||'')+src.slice(lt+9,e<0?N:e);i=e<0?N:e+3;continue;}
    if(src[lt+1]==='?'){const e=src.indexOf('?>',lt+2);i=e<0?N:e+2;continue;}
    if(src[lt+1]==='!'){let j=lt+2,depth=0;while(j<N){const ch=src[j];if(ch==='[')depth++;else if(ch===']')depth--;else if(ch==='>'&&depth<=0)break;j++;}i=j+1;continue;}
    if(src[lt+1]==='/'){const e=src.indexOf('>',lt+2),name=src.slice(lt+2,e<0?N:e).trim();
      for(let k=st.length-1;k>0;k--)if(st[k].n===name){st.length=k;break;}
      i=e<0?N:e+1;continue;}
    let j=lt+1,q=null;
    while(j<N){const ch=src[j];if(q){if(ch===q)q=null;}else if(ch==='"'||ch==="'")q=ch;else if(ch==='>')break;j++;}
    let body=src.slice(lt+1,j);const self=body.endsWith('/');if(self)body=body.slice(0,-1);
    const m=/^[^\s/>]+/.exec(body),name=m?m[0]:'',node={n:name,a:{},c:[]},rest=body.slice(name.length);
    attrRe.lastIndex=0;let am;while((am=attrRe.exec(rest)))node.a[am[1]]=ent(am[3]!=null?am[3]:am[4]);
    st[st.length-1].c.push(node);if(!self)st.push(node);
    i=j+1;
  }
  return root;
}
const xc=(n,name)=>n?n.c.find(x=>x.n===name):undefined;
const xcs=(n,name)=>n?n.c.filter(x=>x.n===name):[];
const xt=(n,name)=>{const k=name?xc(n,name):n;return k&&k.t!=null?String(k.t).trim():'';};
const xnum=(n,name,d=0)=>{const v=parseFloat(xt(n,name));return isFinite(v)?v:d;};

/* ---- MusicXML (partwise) → parts, measures in performance order, tempo map ---- */
const STEP_PC={C:0,D:2,E:4,F:5,G:7,A:9,B:11};
const UNIT_Q={whole:4,half:2,quarter:1,eighth:.5,'16th':.25,breve:8};
function labelOfName(s){
  s=' '+String(s||'').toLowerCase().replace(/[^a-z0-9]+/g,' ')+' ';
  const hits=[];
  [['tenor',/ (tenor|tenors|ten|tnr|t1) /],['lead',/ (lead|leads|melody|ld|t2) /],['bari',/ (bari|baritone|baritones|bar|bri|b1) /],['bass',/ (bass|basses|bs|b2) /]].forEach(([k,re])=>{const m=re.exec(s);if(m)hits.push([m.index,k]);});
  return hits.sort((a,b)=>a[0]-b[0]).map(h=>h[1]);
}
function parseMusicXML(text){
  const doc=xmlParse(text);
  const sp=doc.c.find(x=>x.n==='score-partwise');
  if(!sp){const e=new Error(doc.c.find(x=>x.n==='score-timewise')?'timewise':'notxml');throw e;}
  const title=xt(xc(sp,'work'),'work-title')||xt(sp,'movement-title')||'';
  const ident=xc(sp,'identification');let arranger='';
  xcs(ident,'creator').forEach(c=>{if(!arranger&&/arrang/i.test(c.a.type||''))arranger=xt(c);});
  // where the notes came from: an exported PDF read line by line ('page'), a picture ('scan'), or a music file
  const enc=xc(ident,'encoding'),soft=xcs(enc,'software').map(x=>xt(x)).join(' '),misc=xcs(xc(ident,'miscellaneous'),'miscellaneous-field');
  const field=n=>{const f=misc.find(x=>x.a.name==='ring-theory-'+n);if(!f)return null;try{return JSON.parse(xt(f));}catch(e){return null;}};
  const layout=field('layout'),doubts=field('doubts')||[],read=layout?'page':/audiveris|homr|copista|oemer/i.test(soft)?'scan':'file';
  const pinfo={};xcs(xc(sp,'part-list'),'score-part').forEach((p,ix)=>pinfo[p.a.id]={name:xt(p,'part-name')||xt(p,'part-abbreviation')||('Part '+(ix+1)),ix});
  const parts=xcs(sp,'part');
  if(!parts.length)throw new Error('noparts');
  const nM=Math.max(...parts.map(p=>xcs(p,'measure').length));
  const M=[...Array(nM)].map((_,k)=>({num:'',len:0,nominal:0,beats:4,bt:4,fwd:false,bwd:0,ending:null,segno:null,coda:null,tocoda:null,ds:null,dc:false,fine:false,tempos:[]}));
  let swing=false;
  const streams=new Map(),partBars=[],overfull=new Set(),staffOns=new Map();
  parts.forEach((part,pi)=>{
    partBars.push({name:(pinfo[part.a.id]||{}).name||'Part '+(pi+1),n:xcs(part,'measure').length,pitched:false});
    const pid=part.a.id||('P'+pi),info=pinfo[pid]||{name:'Part '+(pi+1),ix:pi};
    let div=1,beats=4,bt=4,trans=0,fif=0,curEnding=null;const struct=pi===0;
    xcs(part,'measure').forEach((me,k)=>{
      const MS=M[k];if(!MS.num)MS.num=me.a.number||String(k+1);
      let pos=0,maxPos=0,lastOn=0;const fill={};
      if(struct&&curEnding)MS.ending=curEnding;
      const sound=(s,at)=>{
        if(!s)return;const a=s.a;
        const sw=xc(s,'swing');if(sw)swing=!xc(sw,'straight')&&xt(sw,'swing-type')!=='16th';
        if(a.tempo!=null&&isFinite(parseFloat(a.tempo))&&parseFloat(a.tempo)>0)MS.tempos.push([at,parseFloat(a.tempo),1]);
        if(a.segno!=null)MS.segno=a.segno||'segno';if(a.coda!=null)MS.coda=a.coda||'coda';if(a.tocoda!=null)MS.tocoda=a.tocoda||'coda';
        if(a.dalsegno!=null)MS.ds=a.dalsegno||'segno';if(a.dacapo!=null&&a.dacapo!=='no')MS.dc=true;if(a.fine!=null&&a.fine!=='no')MS.fine=true;
      };
      for(const el of me.c){
        switch(el.n){
          case 'attributes':{
            const d=xnum(el,'divisions',0);if(d>0)div=d;
            const tm=xc(el,'time');if(tm){const b=xt(tm,'beats').split('+').map(Number).filter(isFinite);if(b.length)beats=b.reduce((x,y)=>x+y,0);bt=xnum(tm,'beat-type',4)||4;}
            const ky=xc(el,'key');if(ky&&xc(ky,'fifths'))fif=xnum(ky,'fifths',0);
            const tr=xc(el,'transpose');if(tr)trans=xnum(tr,'chromatic',0)+12*xnum(tr,'octave-change',0);
            break;}
          case 'backup':pos=Math.max(0,pos-xnum(el,'duration',0));break;
          case 'forward':pos+=xnum(el,'duration',0);maxPos=Math.max(maxPos,pos);break;
          case 'sound':sound(el,pos/div);break;
          case 'direction':{
            const s=xc(el,'sound');sound(s,pos/div);
            if(!(s&&s.a.tempo)){for(const dt of xcs(el,'direction-type')){const mt=xc(dt,'metronome');if(mt){const u=UNIT_Q[xt(mt,'beat-unit')]||1,dots=xcs(mt,'beat-unit-dot').length,pm=xnum(mt,'per-minute',0);if(pm>0)MS.tempos.push([pos/div,pm*u*(dots?1.5:1),0]);}}}
            break;}
          case 'barline':{
            if(!struct)break;
            const rp=xc(el,'repeat');if(rp){if(rp.a.direction==='forward')MS.fwd=true;else MS.bwd=Math.max(MS.bwd,parseInt(rp.a.times)||2);}
            const en=xc(el,'ending');if(en){const nums=String(en.a.number||'1').split(/[,\s]+/).map(Number).filter(n=>n>0);
              if(en.a.type==='start'){curEnding=nums.length?nums:[1];MS.ending=curEnding;}else{MS.ending=MS.ending||(nums.length?nums:curEnding);curEnding=null;}}
            sound(xc(el,'sound'),pos/div);
            break;}
          case 'note':{
            const isChord=!!xc(el,'chord'),grace=!!xc(el,'grace'),cue=!!xc(el,'cue'),dur=xnum(el,'duration',0);
            if(grace)break;
            const on=isChord?lastOn:pos;if(!isChord){lastOn=pos;pos+=dur;}maxPos=Math.max(maxPos,pos);
            if(cue)break;
            const voice=xt(el,'voice')||'1',staff=xt(el,'staff')||'1',key=pid+'|'+staff+'|'+voice;
            if(!isChord)fill[voice]=(fill[voice]||0)+dur;
            let s=streams.get(key);if(!s){s={key,pid,pname:info.name,pix:info.ix,staff:+staff||1,voice,ev:[]};streams.set(key,s);}
            const p=xc(el,'pitch');let m=null,nm='';
            if(p){const st=xt(p,'step').toUpperCase();if(st in STEP_PC){const al=xnum(p,'alter',0);m=(xnum(p,'octave',4)+1)*12+STEP_PC[st]+al+trans;if(!(trans%12))nm=st+({'-2':'𝄫','-1':'♭',1:'♯',2:'𝄪'}[al]||'');}}
            const ties=[...xcs(el,'tie'),...xcs(xc(el,'notations'),'tied')].map(t=>t.a.type);
            const nt=xc(el,'notations'),ferm=!!(nt&&xc(nt,'fermata')),br=!!(nt&&xcs(nt,'articulations').some(a=>xc(a,'breath-mark')));
            let ly='';const lys=xcs(el,'lyric');const L=lys.find(l=>!l.a.number||l.a.number==='1')||lys[0];
            if(L){ly=xcs(L,'text').map(t=>xt(t)).join('');const sy=xt(L,'syllabic');if(ly&&(sy==='begin'||sy==='middle'))ly+='-';}
            s.ev.push({k,q0:on/div,q1:(on+dur)/div,m,nm,ly,ts:ties.includes('start'),te:ties.includes('stop'),ferm,br,ch:isChord,hid:m==null&&el.a['print-object']==='no'});
            if(m!=null){partBars[pi].pitched=true;const sk=pid+'|'+staff;if(!staffOns.has(sk))staffOns.set(sk,{pix:info.ix,staff:+staff||1,bars:[]});const so=staffOns.get(sk);(so.bars[k]||(so.bars[k]=new Set())).add(Math.round(on/div*4)/4);}
            break;}
        }
      }
      MS.len=Math.max(MS.len,maxPos/div);MS.nominal=beats*4/bt;MS.beats=beats;MS.bt=bt;if(pi===0||MS.fif==null)MS.fif=fif;
      const nom=beats*4/bt*div;if(Object.values(fill).some(f=>f>nom*1.001+1))overfull.add(k);
    });
  });
  M.forEach(m=>{if(!(m.len>0))m.len=m.nominal||4;});
  // image readers drop rests, which would pull every later bar early: give short bars their full length
  // (not a pickup, the last bar, or a bar split around a repeat)
  if(read==='scan'){const split=k=>M[k]&&(M[k].bwd||M[k].ending),n=M.length;
    M.forEach((m,k)=>{if(!k||k===n-1||m.len>=m.nominal-1e-6||split(k)||(M[k+1]&&M[k+1].fwd)||split(k-1)||m.fwd)return;m.len=m.nominal;});}
  const lines=assignLines([...streams.values()],M);
  if(!lines.length)throw new Error('nonotes');
  const issues=[];
  // bar numbers: converters sometimes number every bar the same
  const nums=new Set(M.map(m=>m.num));
  if(M.length>=4&&nums.size<=M.length/2){const st=M[0].len<M[0].nominal-1e-6?0:1;M.forEach((m,k)=>m.num=String(st+k));issues.push({lv:'info',code:'nums',text:`The bars weren’t numbered properly, so they’re numbered ${st}–${st+M.length-1} here.`});}
  // every staff should have the same bars
  const sung=partBars.filter(p=>p.pitched),counts=[...new Set(sung.map(p=>p.n))];
  if(counts.length>1){const mx=Math.max(...counts),mn=Math.min(...counts);issues.push({lv:'bad',code:'bars',text:`The staves don’t have the same number of bars (${mx} in one, ${mn} in another), so the parts drift out of step from the first extra bar on. The converter probably added or dropped bars.`});}
  else{
    const st=[...staffOns.values()].sort((a,b)=>a.pix-b.pix||a.staff-b.staff);
    if(st.length>=2){let agree=0,tot=0;const A=st[0].bars;
      for(let j=1;j<st.length;j++){const B=st[j].bars;for(let k=0;k<M.length;k++){const a=A[k],b=B[k];if(!a||!b)continue;tot++;let inter=0;a.forEach(x=>{if(b.has(x))inter++;});if(inter/(a.size+b.size-inter)>=.5)agree++;}}
      if(tot>=8&&agree/tot<.4)issues.push({lv:'bad',code:'step',text:`The staves’ rhythms only line up in ${Math.round(agree/tot*100)}% of bars, so the parts look out of step with each other.`});}
  }
  if(overfull.size>=Math.max(2,M.length*.03))issues.push({lv:'warn',code:'over',text:`${overfull.size} bar${overfull.size>1?'s have':' has'} more beats than the time signature allows, so some rhythms were probably misread.`});
  if(lines.length!==4||lines.some(l=>!l.label))issues.push({lv:'warn',code:'parts',text:`I couldn’t tell which line is tenor, lead, bari or bass (I found ${lines.length} line${lines.length>1?'s':''}), so you’ll pick yours on the song page.`});
  const hasTempo=M.some(m=>m.tempos.length),bt0=M[0].bt,b0=M[0].beats,defQ=bt0===2?140:bt0===8&&b0%3===0?90:80;
  if(!hasTempo)issues.push({lv:'info',code:'tempo',text:`There’s no tempo marking, so the synth plays ${bt0===2?defQ/2+' half notes':defQ+' beats'} a minute. Learning tracks set their own tempo.`});
  const order=unfoldOrder(M);
  const sc=buildScore({title,arranger,M,order,lines,defQ,swing});
  const rank={bad:0,warn:1,info:2};
  if(doubts.length){
    const bars=[...new Set(doubts.map(d=>d[0]))].sort((a,b)=>a-b),names=bars.map(k=>M[k]?M[k].num:k+1);
    issues.push({lv:'warn',code:'doubt',text:`I’m not sure of the rhythm in bar${names.length>1?'s':''} ${names.slice(0,12).join(', ')}${names.length>12?' and '+(names.length-12)+' more':''}. Check ${names.length>1?'them':'it'} against the page.`});}
  sc.read=read;if(layout)sc.layout=layout;if(doubts.length)sc.doubts=doubts;
  sc.issues=issues.sort((a,b)=>rank[a.lv]-rank[b.lv]);
  return sc;
}

/* Split staves into singing lines (e.g. tenor/lead on one staff, bari/bass on the other) */
function assignLines(streams,M){
  const pitched=s=>s.ev.some(e=>e.m!=null);
  let ss=streams.filter(pitched);
  const nonKeys=ss.filter(s=>!/piano|keyboard|accomp|organ|guitar|pno|kbd/i.test(s.pname));
  if(nonKeys.length)ss=nonKeys;
  const staves=new Map();
  ss.forEach(s=>{const k=s.pid+'|'+s.staff;if(!staves.has(k))staves.set(k,{pid:s.pid,pname:s.pname,pix:s.pix,staff:s.staff,voices:[]});staves.get(k).voices.push(s);});
  const list=[...staves.values()].sort((a,b)=>a.pix-b.pix||a.staff-b.staff);
  const out=[];
  for(const st of list){
    st.voices.forEach(v=>{const ms=v.ev.filter(e=>e.m!=null).map(e=>e.m);v.mean=ms.reduce((a,b)=>a+b,0)/ms.length;});
    const V=st.voices.sort((a,b)=>b.mean-a.mean);
    // more than two voices on a staff (common in converted files): split by pitch at each moment instead
    if(V.length>2&&list.length>=2&&list.length<=4){
      const nL=list.length===2?2:1;
      if(nL===2){splitByPitch(st,2).forEach((ev,li)=>{if(ev.length)out.push({ev,pname:st.pname,nameLabels:labelOfName(st.pname),li,nL:2,single:false});});continue;}
    }
    // chord groups per voice
    const groups=V.map(v=>{const g=[];for(const e of v.ev){if(e.m==null){g.push({rest:true,k:e.k,q0:e.q0,q1:e.q1,n:[]});continue;}const last=g[g.length-1];if(e.ch&&last&&!last.rest&&last.k===e.k&&Math.abs(last.q0-e.q0)<1e-9)last.n.push(e);else g.push({k:e.k,q0:e.q0,q1:e.q1,n:[e]});}g.forEach(x=>x.n.sort((a,b)=>b.m-a.m));return g;});
    const maxChord=Math.max(1,...groups.flat().map(g=>g.n.length));
    const nL=V.length>=2?Math.min(V.length,4):Math.min(maxChord,4);
    const L=[...Array(nL)].map(()=>[]);
    const covered=(vi,g)=>{let any=false,notes=false;for(let vj=0;vj<groups.length;vj++){if(vj===vi)continue;for(const h of groups[vj]){if(h.k!==g.k)continue;if(h.q0<g.q1-1e-9&&h.q1>g.q0+1e-9){any=true;if(!h.rest)notes=true;}}}return {any,notes};};
    const put=(li,e)=>L[li].push(e);
    groups.forEach((gs,vi)=>{
      const my=nL===1?0:V.length>=2?Math.min(vi,nL-1):null;
      for(const g of gs){
        if(g.rest||!g.n.length)continue;
        if(nL===1){put(0,g.n[0]);continue;}
        const cv=V.length>=2?covered(vi,g):{any:false,notes:false};
        if(!cv.any||(!cv.notes&&g.n.length>=2)){
          if(g.n.length===1){for(let li=0;li<nL;li++)put(li,g.n[0]);}
          else{for(let li=0;li<nL;li++){const idx=Math.round(li*(g.n.length-1)/(nL-1));put(li,g.n[idx]);}}
        }else{
          const li=my;put(li,li===0?g.n[0]:li===nL-1?g.n[g.n.length-1]:g.n[0]);
        }
      }
    });
    const names=labelOfName(st.pname);
    L.forEach((ev,li)=>{if(ev.length)out.push({ev,pname:st.pname,nameLabels:names,li,nL,single:nL===1});});
  }
  // labels
  let labels=out.map(()=>null);
  if(out.every(o=>o.single&&o.nameLabels.length===1)&&new Set(out.map(o=>o.nameLabels[0])).size===out.length)labels=out.map(o=>o.nameLabels[0]);
  else if(out.length===4)labels=PART_LABELS.slice();
  else out.forEach((o,i)=>{if(o.single&&o.nameLabels.length===1)labels[i]=o.nameLabels[0];else if(o.nL===o.nameLabels.length)labels[i]=o.nameLabels[o.li];});
  const seen=new Set();labels=labels.map(l=>{if(!l||seen.has(l))return null;seen.add(l);return l;});
  return out.map((o,i)=>({label:labels[i],name:labels[i]?PART_NAME[labels[i]]:(o.pname+(o.nL>1?' '+(o.li+1):'')),ev:o.ev}));
}

/* Two parts on one staff with messy voice numbers: at each onset the higher sounding note is the upper part.
   A note sounding alone is shared (unison), unless another voice shows a rest then, in which case it goes to
   the line it continues most smoothly. */
function splitByPitch(st,nL){
  const ev=[],rests=[];
  st.voices.forEach((v,vi)=>v.ev.forEach(e=>{if(e.m!=null)ev.push(Object.assign({vi},e));else if(!e.hid)rests.push(Object.assign({vi},e));}));
  ev.sort((a,b)=>a.k-b.k||a.q0-b.q0||b.m-a.m);
  const L=[...Array(nL)].map(()=>[]),last=[...Array(nL)].fill(null);
  const put=(li,e)=>{const p=L[li][L[li].length-1];if(p&&p.k===e.k&&p.q1>e.q0+1e-9&&p.q0<e.q0-1e-9)L[li][L[li].length-1]=Object.assign({},p,{q1:e.q0,ts:false});if(p&&p.k===e.k&&Math.abs(p.q0-e.q0)<1e-9)return;L[li].push(e);last[li]=e.m;};
  for(const e of ev){
    const sounding=ev.filter(x=>x.k===e.k&&x.q0<=e.q0+1e-9&&x.q1>e.q0+1e-9).sort((a,b)=>b.m-a.m);
    if(sounding.length>=2){const r=sounding.findIndex(x=>x===e),li=Math.round(r*(nL-1)/(sounding.length-1));put(li,e);continue;}
    const restNow=rests.some(r=>r.vi!==e.vi&&r.k===e.k&&r.q0<=e.q0+1e-9&&r.q1>e.q0+1e-9);
    if(!restNow){for(let li=0;li<nL;li++)put(li,e);continue;}
    let best=0,bd=Infinity;for(let li=0;li<nL;li++){const d=last[li]==null?6:Math.abs(last[li]-e.m);if(d<bd){bd=d;best=li;}}
    put(best,e);
  }
  return L;
}

/* Performance order of bars: repeats, 1st/2nd endings, D.S./D.C., To Coda, Fine */
function unfoldOrder(M){
  const n=M.length,order=[],passes={},jumped=new Set();
  const segnoAt={},codaAt={};M.forEach((m,k)=>{if(m.segno!=null&&segnoAt[m.segno]==null)segnoAt[m.segno]=k;if(m.coda!=null&&codaAt[m.coda]==null)codaAt[m.coda]=k;});
  const anyKey=o=>{const v=Object.values(o);return v.length?v[0]:null;};
  // the last ending of each 1st/2nd-ending group is the one taken after a D.S. or D.C.
  const gmax=new Array(n).fill(0);let grp=[],gm=0;
  const flush=()=>{grp.forEach(k=>gmax[k]=gm);grp=[];gm=0;};
  for(let k=0;k<n;k++){const e=M[k].ending;if(!e)continue;if(e.includes(1)&&grp.length&&!M[grp[grp.length-1]].ending.includes(1))flush();grp.push(k);gm=Math.max(gm,...e);}
  flush();
  let i=0,rs=0,pass=1,jump=false,back=false,guard=0;
  while(i<n&&guard++<n*8){
    const m=M[i];
    if(m.fwd&&!back){rs=i;pass=1;}
    back=false;
    if(m.ending&&!m.ending.includes(jump?gmax[i]:pass)){if(m.bwd)rs=i+1;i++;continue;}
    order.push(i);
    if(m.bwd&&!jump){const c=passes[i]||1;if(c<m.bwd){passes[i]=c+1;pass=c+1;i=rs;back=true;continue;}passes[i]=1;rs=i+1;pass=1;}
    if(jump&&m.fine)break;
    if(jump&&m.tocoda!=null){const to=codaAt[m.tocoda]!=null?codaAt[m.tocoda]:anyKey(codaAt);if(to!=null&&to>i){i=to;continue;}}
    if((m.ds!=null||m.dc)&&!jumped.has(i)){jumped.add(i);jump=true;const to=m.dc?0:(segnoAt[m.ds]!=null?segnoAt[m.ds]:anyKey(segnoAt));i=to!=null?to:0;back=true;continue;}
    i++;
  }
  return order.length?order:M.map((_,k)=>k);
}

function buildScore({title,arranger,M,order,lines,defQ=80,swing=false}){
  const off={},meas=[];let q=0;
  order.forEach((k,u)=>{meas.push({k,num:M[k].num,q0:q,q1:q+M[k].len,beats:M[k].beats,bt:M[k].bt,fif:M[k].fif||0});q+=M[k].len;});
  const totalQ=q;
  const uOf=new Map();order.forEach((k,u)=>{if(!uOf.has(k))uOf.set(k,[]);uOf.get(k).push(u);});
  const tempos=[],ferm=[];
  order.forEach((k,u)=>M[k].tempos.forEach(([lq,bpm,pri])=>tempos.push([meas[u].q0+lq,bpm,pri])));
  const L=lines.map(l=>{
    const notes=[];
    for(const e of l.ev){const us=uOf.get(e.k);if(!us)continue;for(const u of us){const n={q0:meas[u].q0+e.q0,q1:meas[u].q0+e.q1,m:e.m,nm:e.nm,ly:e.ly,u,ts:e.ts,te:e.te};if(e.br)n.br=1;if(e.ferm)ferm.push([n.q0,n.q1]);notes.push(n);}}
    notes.sort((a,b)=>a.q0-b.q0||b.m-a.m);
    const merged=[];
    for(const n of notes){
      const p=merged[merged.length-1];
      if(p&&Math.abs(p.q0-n.q0)<1e-9){continue;}
      if(p&&p.ts&&n.te&&p.m===n.m&&Math.abs(p.q1-n.q0)<1e-6){p.q1=n.q1;p.ts=n.ts;if(n.br)p.br=1;continue;}
      merged.push(Object.assign({},n));
    }
    merged.forEach(n=>{delete n.ts;delete n.te;});
    return {label:l.label,name:l.name,notes:merged};
  }).filter(l=>l.notes.length);
  // octave sanity: tenor/lead written an octave high (plain treble clef)
  const med=l=>{const a=l.notes.map(n=>n.m).sort((x,y)=>x-y);return a[a.length>>1];};
  const by=lb=>L.find(l=>l.label===lb);
  if(by('lead')&&by('bass')&&med(by('lead'))-med(by('bass'))>18){['tenor','lead'].forEach(lb=>{const l=by(lb);if(l)l.notes.forEach(n=>n.m-=12);});}
  // tempo: prefer <sound tempo>, fall back to metronome marks
  const T=dedupeTempos(tempos);
  let tmap=buildTmap(T,mergeIntervals(ferm),totalQ,defQ);
  if(swing)tmap=swingTmap(tmap,meas,L);
  const s=q=>q2s(tmap,q);
  meas.forEach(m=>{m.s0=s(m.q0);m.s1=s(m.q1);});
  L.forEach(l=>{l.notes.forEach(n=>{n.s0=s(n.q0);n.s1=s(n.q1);});const ms=l.notes.map(n=>n.m);l.lo=Math.min(...ms);l.hi=Math.max(...ms);});
  return {v:SONG_PARSE_V,title,arranger,meas,lines:L,tmap,dur:s(totalQ),tempo0:T.length?T[0][1]:defQ};
}
/* swung eighths: the second eighth of a beat lands a little late, about where singers put it (beats with triplets or sixteenths stay as written) */
function swingTmap(K,meas,lines){
  const on=new Map();
  lines.forEach(l=>l.notes.forEach(n=>{const m=meas[n.u];if(!m||m.bt===8)return;for(const q of [n.q0,n.q1]){const r=q-m.q0,b=Math.floor(r+1e-6),f=Math.round((r-b)*1000)/1000;if(f<.001)continue;const key=Math.round((m.q0+b)*1000)/1000;on.set(key,(on.get(key)||0)|(Math.abs(f-.5)<.002?1:2));}}));
  const add=[];on.forEach((v,b)=>{if(v!==1)return;const a=interpK(K,b,0,1),z=interpK(K,b+1,0,1);add.push([b,a],[b+.5,a+(z-a)*.6],[b+1,z]);});
  const out=new Map();K.forEach(k=>out.set(Math.round(k[0]*1000),k));add.forEach(k=>out.set(Math.round(k[0]*1000),k));
  return [...out.values()].sort((a,b)=>a[0]-b[0]);
}
function dedupeTempos(t){
  const byQ=new Map();
  t.forEach(([q,b,pri])=>{const k=Math.round(q*1000);const cur=byQ.get(k);if(!cur||pri>cur[2])byQ.set(k,[q,b,pri]);});
  return [...byQ.values()].sort((a,b)=>a[0]-b[0]).map(([q,b])=>[q,Math.max(20,Math.min(300,b))]);
}
function mergeIntervals(iv){
  const a=iv.slice().sort((x,y)=>x[0]-y[0]),out=[];
  for(const x of a){const l=out[out.length-1];if(l&&x[0]<=l[1]+1e-9)l[1]=Math.max(l[1],x[1]);else out.push(x.slice());}
  return out;
}
const FERMATA_X=1.8;
function buildTmap(T,ferms,totalQ,def=80){
  const qs=new Set([0,totalQ]);T.forEach(t=>{if(t[0]>0&&t[0]<totalQ)qs.add(t[0]);});ferms.forEach(f=>{qs.add(f[0]);qs.add(f[1]);});
  const pts=[...qs].filter(q=>q>=0&&q<=totalQ).sort((a,b)=>a-b);
  const first=T.length?T[0][1]:def;
  const bpmAt=q=>{let b=first;for(const t of T)if(t[0]<=q+1e-9)b=t[1];return b;};
  const inF=(a,b)=>ferms.some(f=>f[0]<=a+1e-9&&f[1]>=b-1e-9);
  const K=[[pts[0],0]];let s=0;
  for(let i=1;i<pts.length;i++){const a=pts[i-1],b=pts[i];s+=(b-a)*60/bpmAt(a)*(inF(a,b)?FERMATA_X:1);K.push([b,s]);}
  return K;
}
function interpK(K,x,from,to){
  if(!K.length)return x;
  if(x<=K[0][from])return K[0][to]+(x-K[0][from]);
  let lo=0,hi=K.length-1;
  if(x>=K[hi][from])return K[hi][to]+(x-K[hi][from]);
  while(hi-lo>1){const mid=(lo+hi)>>1;if(K[mid][from]<=x)lo=mid;else hi=mid;}
  const a=K[lo],b=K[hi],d=b[from]-a[from];return d>0?a[to]+(x-a[from])/d*(b[to]-a[to]):a[to];
}
const q2s=(K,q)=>interpK(K,q,0,1);
const s2q=(K,s)=>interpK(K,s,1,0);

/* ---- .mxl (zipped MusicXML) without a library: central directory + DecompressionStream ---- */
async function inflateRaw(u8){
  if(typeof DecompressionStream==='undefined')throw new Error('nozip');
  const ds=new DecompressionStream('deflate-raw');
  const stream=new Blob([u8]).stream().pipeThrough(ds);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
async function unzipEntries(buf){
  const u8=new Uint8Array(buf),dv=new DataView(buf);let eocd=-1;
  for(let i=u8.length-22;i>=Math.max(0,u8.length-66000);i--){if(dv.getUint32(i,true)===0x06054b50){eocd=i;break;}}
  if(eocd<0)throw new Error('notzip');
  const count=dv.getUint16(eocd+10,true);let p=dv.getUint32(eocd+16,true);const out={};
  const dec=new TextDecoder();
  for(let e=0;e<count;e++){
    if(dv.getUint32(p,true)!==0x02014b50)break;
    const method=dv.getUint16(p+10,true),csize=dv.getUint32(p+20,true),nlen=dv.getUint16(p+28,true),xlen=dv.getUint16(p+30,true),clen=dv.getUint16(p+32,true),lho=dv.getUint32(p+42,true);
    const name=dec.decode(u8.subarray(p+46,p+46+nlen));
    const lnl=dv.getUint16(lho+26,true),lxl=dv.getUint16(lho+28,true),start=lho+30+lnl+lxl;
    out[name]={method,data:u8.subarray(start,start+csize)};
    p+=46+nlen+xlen+clen;
  }
  return out;
}
async function mxlToText(buf){
  const ents=await unzipEntries(buf),dec=new TextDecoder();
  const read=async n=>{const e=ents[n];if(!e)return null;const d=e.method===0?e.data:await inflateRaw(e.data);return dec.decode(d);};
  let path=null;
  const cont=await read('META-INF/container.xml');
  if(cont){const r=/full-path\s*=\s*"([^"]+)"/.exec(cont);if(r)path=r[1];}
  if(!path)path=Object.keys(ents).find(n=>!/^META-INF\//i.test(n)&&/\.(musicxml|xml)$/i.test(n));
  if(!path)throw new Error('nompxml');
  return read(path);
}
async function readScoreFile(name,buf){
  const u8=new Uint8Array(buf);
  if(u8[0]===0x50&&u8[1]===0x4b)return parseMusicXML(await mxlToText(buf));
  let text=new TextDecoder('utf-8').decode(u8);
  if(u8[0]===0xFF&&u8[1]===0xFE)text=new TextDecoder('utf-16le').decode(u8);
  else if(u8[0]===0xFE&&u8[1]===0xFF)text=new TextDecoder('utf-16be').decode(u8);
  return parseMusicXML(text);
}
function sheetKind(name,buf){
  const u8=new Uint8Array(buf.slice?buf.slice(0,8):buf);
  if(u8[0]===0x25&&u8[1]===0x50&&u8[2]===0x44&&u8[3]===0x46)return 'pdf';
  if(u8[0]===0x50&&u8[1]===0x4b)return 'mxl';
  if(/\.(musicxml|xml|mxl)$/i.test(name))return 'xml';
  const head=new TextDecoder().decode(new Uint8Array(buf.slice?buf.slice(0,600):buf));
  if(/<score-(partwise|timewise)|<!DOCTYPE score/i.test(head))return 'xml';
  if(/\.pdf$/i.test(name))return 'pdf';
  return null;
}

/* ---- learning tracks: what part and kind, from the file name ---- */
function trackGuess(name){
  const base=String(name||'').replace(/\.[a-z0-9]{2,4}$/i,'');
  const labs=labelOfName(base),s=' '+base.toLowerCase().replace(/[^a-z0-9]+/g,' ')+' ';
  let kind=null;
  if(/ (missing|minus|without|no|less|silent|karaoke|sing along|singalong|out) /.test(s)||/ (tenor|lead|bari|baritone|bass)less /.test(s))kind='miss';
  else if(/ (predom|predominant|dominant|dom|loud|solo|isolated|only|focus|emphasis|emph|plus|part) /.test(s))kind='pred';
  else if(/ (full|mix|all|ensemble|chorus|quartet|demo|performance|balanced|tutti) /.test(s))kind='full';
  else kind=labs.length?'pred':'full';
  return {part:labs[0]||null,kind};
}

/* ---- pitch line from a learning track ---- */
const CT_HOP=0.025,TRACK_V=2,ALIGN_V=3;
function partFreqs(part){return part==='bass'?[55,520]:part==='bari'?[70,700]:part==='lead'?[75,820]:part==='tenor'?[95,1000]:[55,1000];}
function decimate(x,sr){
  const D=Math.max(1,Math.round(sr/12000));if(D===1)return {y:x,fs:sr};
  const h=formantFir(sr),taps=h.length,n=Math.floor((x.length-taps)/D),y=new Float32Array(Math.max(0,n));
  for(let i=0;i<n;i++){let s=0;const o=i*D;for(let k=0;k<taps;k++)s+=h[k]*x[o+k];y[i]=s;}
  return {y,fs:sr/D};
}
function mixChannels(buf,mode){
  const n=buf.numberOfChannels,L=buf.getChannelData(0),R=n>1?buf.getChannelData(1):null;
  if(!R||mode==='L')return L;if(mode==='R')return R;
  const out=new Float32Array(L.length);for(let i=0;i<L.length;i++)out[i]=(L[i]+R[i])*.5;return out;
}
/* Predominant pitch in a mix: NSDF peaks are the candidates, and harmonic salience in the spectrum picks
   the loudest voice's period (a locked barbershop chord also repeats at the root's sub-period, which plain MPM would pick) */
const FFTC={};
function fftMagSqrt(x,N){
  let C=FFTC[N];
  if(!C){C=FFTC[N]={rev:new Uint32Array(N),cos:new Float64Array(N/2),sin:new Float64Array(N/2),re:new Float64Array(N),im:new Float64Array(N),win:new Float64Array(N),out:new Float32Array(N/2)};
    const bits=Math.round(Math.log2(N));for(let i=0;i<N;i++){let r=0;for(let b=0;b<bits;b++)r|=((i>>b)&1)<<(bits-1-b);C.rev[i]=r;}
    for(let i=0;i<N/2;i++){C.cos[i]=Math.cos(2*Math.PI*i/N);C.sin[i]=-Math.sin(2*Math.PI*i/N);}
    for(let i=0;i<N;i++)C.win[i]=.5-.5*Math.cos(2*Math.PI*i/(N-1));}
  const {rev,cos,sin,re,im,win,out}=C;
  for(let i=0;i<N;i++){const r=rev[i];re[r]=(x[i]||0)*win[i];im[r]=0;}
  for(let size=2;size<=N;size<<=1){const half=size>>1,step=N/size;
    for(let i=0;i<N;i+=size)for(let j=0;j<half;j++){const k=j*step,a=i+j,b=a+half,tr=re[b]*cos[k]-im[b]*sin[k],ti=re[b]*sin[k]+im[b]*cos[k];re[b]=re[a]-tr;im[b]=im[a]-ti;re[a]+=tr;im[a]+=ti;}}
  for(let i=0;i<N/2;i++)out[i]=Math.sqrt(Math.sqrt(re[i]*re[i]+im[i]*im[i]));
  return out;
}
const SPEC_N=1024;
function trackPitch(y,o,fs,minF,maxF,gate){
  const N=2*Math.ceil(fs/minF)+4,W=N>>1;
  let ss=0;for(let i=0;i<N;i++)ss+=y[o+i]*y[o+i];
  const rms=Math.sqrt(ss/N),db=20*Math.log10(rms+1e-9),none={f:0,clarity:0,rms,db};
  if(rms<gate)return none;
  const maxLag=Math.min(W-1,Math.ceil(fs/minF)),minLag=Math.max(2,Math.floor(fs/maxF));
  const ns=new Float32Array(maxLag+2);
  for(let t=0;t<=maxLag+1;t++){let ac=0,m=0;for(let j=0;j<W;j++){const a=y[o+j],b=y[o+j+t];ac+=a*b;m+=a*a+b*b;}ns[t]=m>0?2*ac/m:0;}
  const cands=[];let t=1;
  while(t<=maxLag&&ns[t]>0)t++;
  while(t<=maxLag){
    while(t<=maxLag&&ns[t]<=0)t++;
    let bi=-1,bv=-Infinity;while(t<=maxLag&&ns[t]>0){if(ns[t]>bv){bv=ns[t];bi=t;}t++;}
    if(bi>=minLag&&bi<=maxLag&&bv>=.3){const a=ns[bi-1],b=ns[bi],c=ns[bi+1],den=a-2*b+c,sh=den!==0?.5*(a-c)/den:0;cands.push({lag:bi+(Math.abs(sh)<1?sh:0),v:bv});}
  }
  if(!cands.length)return none;
  let pick=cands[0];
  if(cands.length>1){
    const c0=o+(N>>1)-(SPEC_N>>1),s0=Math.max(0,Math.min(y.length-SPEC_N,c0)),mag=fftMagSqrt(y.subarray(s0,s0+SPEC_N),SPEC_N),bin=fs/SPEC_N,nb=mag.length;
    const pk=F=>{const b=F/bin,tol=Math.max(1,b*.015);let mx=0;for(let k=Math.max(1,Math.round(b-tol));k<=Math.min(nb-1,Math.round(b+tol));k++)if(mag[k]>mx)mx=mag[k];return mx;};
    let best=-1;
    for(const c of cands){const f=fs/c.lag,H=Math.min(12,Math.floor(4500/f));let S=0,wt=1;for(let h=1;h<=H;h++){S+=wt*pk(h*f);wt*=.8;}if(S>best){best=S;pick=c;}}
  }
  const f=fs/pick.lag;
  return {f:f>=minF&&f<=maxF?f:0,clarity:pick.v,rms,db};
}
function signalRms(y){let s=0,n=0;for(let i=0;i<y.length;i+=7){s+=y[i]*y[i];n++;}return Math.sqrt(s/Math.max(1,n));}
/* raw frames: cents (midi*100, 0 = none), clarity 0..255, level dB+100 */
async function pitchFrames(y,fs,{minF,maxF,from=0,to=null,progress,yieldEvery=160}){
  const hopN=Math.round(fs*CT_HOP),N=2*Math.ceil(fs/minF)+4,end=Math.min(y.length-N-2,to==null?Infinity:Math.round(to*fs));
  const start=Math.max(0,Math.round(from*fs)),frames=Math.max(0,Math.floor((end-start)/hopN)+1);
  const c=new Int16Array(frames),q=new Uint8Array(frames),l=new Uint8Array(frames);
  const gate=Math.max(1e-5,signalRms(y)*.08);
  for(let f=0;f<frames;f++){
    const o=start+f*hopN,r=trackPitch(y,o,fs,minF,maxF,gate);
    l[f]=Math.max(0,Math.min(255,Math.round(r.db+100)));
    if(r.f>0){c[f]=Math.round(midiOfF(r.f)*100);q[f]=Math.round(Math.max(0,Math.min(1,r.clarity))*255);}
    if(progress&&f%yieldEvery===yieldEvery-1){progress(f/frames);await new Promise(res=>setTimeout(res,0));}
  }
  return {c,q,l,hop:hopN/fs};
}
/* onset strength, 0..255 per hop: how much new energy arrives (a new syllable on the same pitch shows up here, not in
   the pitch), relative to the second around it so quiet passages count as much as loud ones */
function onsetFlux(y,fs,frames){
  const hopN=Math.round(fs*CT_HOP),FN=512,raw=new Float32Array(frames),out=new Uint8Array(frames),floor=170*Math.sqrt(Math.max(1e-5,signalRms(y)*.08)*FN*.25);let pm=null;
  for(let f=0;f<frames;f++){
    const c0=f*hopN+(hopN>>1)-(FN>>1);if(c0<0||c0+FN>y.length)continue;
    const mag=Float32Array.from(fftMagSqrt(y.subarray(c0,c0+FN),FN));
    if(pm){let s=0,e=0;for(let k=4;k<170;k++){const d=mag[k]-pm[k];if(d>0)s+=d;e+=mag[k];}raw[f]=s/(e+floor);}pm=mag;
  }
  const H=Math.round(.6/CT_HOP);
  for(let f=0;f<frames;f++){let mx=1e-4,s=0,n=0;for(let k=Math.max(0,f-H);k<=Math.min(frames-1,f+H);k++){if(raw[k]>mx)mx=raw[k];s+=raw[k];n++;}const m=s/n;out[f]=Math.round(255*Math.max(0,Math.min(1,(raw[f]-m)/(mx-m+.02))));}
  return out;
}
/* chroma (pitch-class energy) every 0.05 s: which chord is sounding, for lining the score up with any track */
function chromaFrames(y,fs,frames){
  const hopN=Math.round(fs*CT_HOP),cstep=2,out=new Uint8Array(Math.ceil(frames/cstep)*12),CN=2048,cbin=fs/CN,pcOf=new Int8Array(CN/2).fill(-1),gate=Math.max(1e-5,signalRms(y)*.08);
  for(let k=1;k<CN/2;k++){const fq=k*cbin;if(fq>=90&&fq<=2500)pcOf[k]=((Math.round(12*Math.log2(fq/440)+69)%12)+12)%12;}
  for(let f=0;f<frames;f+=cstep){
    const s0=Math.max(0,Math.min(y.length-CN,f*hopN+(hopN>>1)-(CN>>1)));let ss=0;for(let i=s0;i<s0+CN;i+=3)ss+=y[i]*y[i];if(Math.sqrt(ss/(CN/3))<gate)continue;
    const mag=fftMagSqrt(y.subarray(s0,s0+CN),CN),v=new Float32Array(12);
    for(let k=1;k<CN/2;k++)if(pcOf[k]>=0)v[pcOf[k]]+=mag[k]*mag[k];
    let nm=0;for(let k=0;k<12;k++)nm+=v[k]*v[k];nm=Math.sqrt(nm);
    if(nm>0)for(let k=0;k<12;k++)out[(f/cstep)*12+k]=Math.round(v[k]/nm*255);
  }
  return {chroma:out,chop:cstep*hopN/fs};
}
function cleanContour(raw,{clar=.5}={}){
  const {c,q,l}=raw,n=c.length,out=new Int16Array(n);
  let maxL=0;for(let i=0;i<n;i++)if(l[i]>maxL)maxL=l[i];
  const qmin=Math.round(clar*255),lmin=maxL-42;
  for(let i=0;i<n;i++)if(c[i]>0&&q[i]>=qmin&&l[i]>=lmin)out[i]=c[i];
  // octave errors: pull jumps of about an octave back toward the local median
  const W=30,med=new Float32Array(n);
  for(let i=0;i<n;i+=5){const v=[];for(let j=Math.max(0,i-W);j<=Math.min(n-1,i+W);j++)if(out[j])v.push(out[j]);const m=v.length>=6?v.sort((a,b)=>a-b)[v.length>>1]:0;for(let k=i;k<Math.min(n,i+5);k++)med[k]=m;}
  for(let i=0;i<n;i++){if(!out[i]||!med[i])continue;const d=out[i]-med[i];if(Math.abs(d)>850)out[i]-=1200*Math.round(d/1200);}
  // drop blips shorter than 0.1 s, then a 5-frame median inside voiced runs
  let i=0;while(i<n){if(!out[i]){i++;continue;}let j=i;while(j<n&&out[j])j++;if(j-i<4)for(let k=i;k<j;k++)out[k]=0;i=j;}
  const sm=out.slice();
  for(let k=2;k<n-2;k++){if(!out[k-2]||!out[k-1]||!out[k]||!out[k+1]||!out[k+2])continue;const w=[out[k-2],out[k-1],out[k],out[k+1],out[k+2]].sort((a,b)=>a-b);sm[k]=w[2];}
  return sm;
}
function pickChannel(buf){
  if(buf.numberOfChannels<2)return ['M'];
  const L=buf.getChannelData(0),R=buf.getChannelData(1);let d=0,s=0;
  for(let i=0;i<L.length;i+=31){const a=L[i],b=R[i];d+=(a-b)*(a-b);s+=(a+b)*(a+b)*.25;}
  return d/(s+1e-12)>.04?['M','L','R']:['M'];
}
async function analyzeTrackBuffer(buf,{part=null,chan=null,progress}={}){
  const [minF,maxF]=partFreqs(part),dur=buf.duration;
  let best=chan;
  if(!best){
    const cands=pickChannel(buf);
    if(cands.length===1)best='M';
    else{
      let bs=-1;
      for(const m of cands){
        const {y,fs}=decimate(mixChannels(buf,m),buf.sampleRate);let sc=0;
        for(const at of [.2,.5,.8]){const t0=Math.max(0,dur*at-3);const r=await pitchFrames(y,fs,{minF,maxF,from:t0,to:t0+6,yieldEvery:1e9});let v=0,qs=0;for(let i=0;i<r.c.length;i++)if(r.c[i]>0&&r.q[i]>=153){v++;qs+=r.q[i]/255;}sc+=v?(v/r.c.length)*(qs/v):0;}
        if(sc>bs){bs=sc;best=m;}
      }
    }
  }
  const {y,fs}=decimate(mixChannels(buf,best),buf.sampleRate);
  const raw=await pitchFrames(y,fs,{minF,maxF,progress});
  // chords come from both sides together, even when the part itself is clearest on one side
  const all=best==='M'?y:decimate(mixChannels(buf,'M'),buf.sampleRate).y,n=raw.c.length,flux=onsetFlux(y,fs,n);
  return Object.assign({v:TRACK_V,hop:raw.hop,c:cleanContour(raw),l:raw.l,flux,fluxA:best==='M'?flux:onsetFlux(all,fs,n),chan:best,dur},chromaFrames(all,fs,n));
}
/* stable-pitch notes from a pitch line (for tracks without sheet music) */
function contourNotes(ct){
  const {hop,c}=ct,n=c.length,notes=[];let seg=null,gap=0;
  const close=()=>{if(seg&&seg.vals.length>=5){const v=seg.vals.slice().sort((a,b)=>a-b);notes.push({t0:seg.i0*hop,t1:(seg.i1+1)*hop,m:v[v.length>>1]});}seg=null;};
  for(let i=0;i<n;i++){
    if(!c[i]){if(seg&&++gap>2)close();continue;}
    const m=c[i]/100;
    if(seg&&Math.abs(m-seg.ref)<=.55){seg.vals.push(m);seg.i1=i;gap=0;const k=seg.vals.length;if(k<=8||k%4===0){const w=seg.vals.slice(-8).sort((a,b)=>a-b);seg.ref=w[w.length>>1];}}
    else{close();seg={i0:i,i1:i,vals:[m],ref:m};gap=0;}
  }
  close();
  const out=[];
  for(const x of notes){const p=out[out.length-1];if(p&&x.t0-p.t1<.1&&Math.abs(x.m-p.m)<.4){p.t1=x.t1;continue;}out.push(x);}
  return out.filter(x=>x.t1-x.t0>=.12);
}
function phrasesOf(notes,gap=.35){
  // breaths split phrases; long legato stretches are cut into 4–9 s pieces at the best note boundary
  const groups=[];let cur=null;
  notes.forEach((nt,i)=>{if(!cur||nt.t0-notes[i-1].t1>=gap){cur=[];groups.push(cur);}cur.push(nt);});
  const out=[];
  for(const g of groups){
    let a=0;
    while(a<g.length){
      let b=a;
      if(g[g.length-1].t1-g[a].t0>9){
        let best=-1,bs=-1;
        for(let k=a;k<g.length-1;k++){const len=g[k].t1-g[a].t0;if(len<4)continue;if(len>9)break;const sc=(g[k+1].t0-g[k].t1)*4+Math.min(1.2,g[k].t1-g[k].t0);if(sc>bs){bs=sc;best=k;}}
        b=best>=0?best:Math.max(a,g.findIndex((x,k)=>k>=a&&x.t1-g[a].t0>=6));
      }else b=g.length-1;
      out.push({t0:g[a].t0,t1:g[b].t1});
      for(let k=a;k<=b;k++)g[k].sec=out.length-1;
      a=b+1;
    }
  }
  return out.map((p,i)=>Object.assign(p,{label:'Phrase '+(i+1)}));
}

/* ---- line the sheet music up with a learning track (subsequence DTW on pitch) ---- */
const foldSemi=d=>{d=((d%12)+12)%12;return d>6?12-d:d;};
/* ownIx: the score line the track features (its predominant part), or -1 for part-missing and full-mix tracks */
function alignScoreTrack(score,lineIx,ct,ownIx=-1,opt={}){
  const tDur=ct.c.length*ct.hop,sDur=score.dur;
  let fr=Math.max(.1,opt.fr||.1);const est=(sDur/fr)*(tDur/fr);if(est>5e6)fr*=Math.sqrt(est/5e6);
  const N=Math.max(2,Math.ceil(sDur/fr)),Mf=Math.max(2,Math.ceil(tDur/fr));
  const mineIx=ownIx>=0&&ownIx<score.lines.length?ownIx:-1;
  const ref=mineIx>=0?mineIx:Math.max(0,lineIx),NS=Math.max(2,Math.min(8,score.lines.length));
  const P=new Float32Array(N*NS).fill(NaN);
  score.lines.forEach((l,li)=>{
    const slot=li===ref?0:1+Math.min(NS-2,li<ref?li:li-1);
    for(const nt of l.notes){const a=Math.floor(nt.s0/fr),b=Math.min(N-1,Math.ceil(nt.s1/fr)-1);for(let i=Math.max(0,a);i<=b;i++){const k=i*NS+slot;if(slot===0||isNaN(P[k]))P[k]=nt.m;else{for(let s=1;s<NS;s++)if(isNaN(P[i*NS+s])){P[i*NS+s]=nt.m;break;}}}}
  });
  const per=Math.max(1,Math.round(fr/ct.hop)),tv=new Float32Array(Mf).fill(NaN);
  for(let j=0;j<Mf;j++){const v=[];for(let k=j*per;k<Math.min(ct.c.length,(j+1)*per);k++)if(ct.c[k])v.push(ct.c[k]);if(v.length*2>=per)tv[j]=v.sort((a,b)=>a-b)[v.length>>1]/100;}
  // chroma: score chords (with their 3rd and 5th harmonics) vs the track's pitch-class energy
  let SC=null,TC=null;
  if(ct.chroma&&ct.chop){
    SC=new Float32Array(N*12);TC=new Float32Array(Mf*12);
    for(let i=0;i<N;i++){let nm=0;for(let s=0;s<NS;s++){const p=P[i*NS+s];if(isNaN(p))continue;const pc=((Math.round(p)%12)+12)%12;SC[i*12+pc]+=1;SC[i*12+(pc+7)%12]+=.35;SC[i*12+(pc+4)%12]+=.2;}
      for(let k=0;k<12;k++)nm+=SC[i*12+k]**2;nm=Math.sqrt(nm);if(nm>0)for(let k=0;k<12;k++)SC[i*12+k]/=nm;}
    const nC=ct.chroma.length/12;
    for(let j=0;j<Mf;j++){const a=Math.floor(j*fr/ct.chop),b=Math.max(a+1,Math.floor((j+1)*fr/ct.chop));let nm=0;for(let k=a;k<Math.min(b,nC);k++)for(let p=0;p<12;p++)TC[j*12+p]+=ct.chroma[k*12+p];for(let p=0;p<12;p++)nm+=TC[j*12+p]**2;nm=Math.sqrt(nm);if(nm>0)for(let p=0;p<12;p++)TC[j*12+p]/=nm;}
  }
  const cdist=(i,j)=>{let a=0,ea=0,eb=0;for(let k=0;k<12;k++){const x=SC[i*12+k],y=TC[j*12+k];a+=x*y;ea+=x;eb+=y;}return ea>0&&eb>0?1-a:.5;};
  const cost=(i,j)=>{
    if(SC){const pc=pcost(i,j),cc=cdist(i,j);return ownPart?.7*pc+.3*cc:.3*pc+.7*cc;}
    return pcost(i,j);
  };
  const pcost=(i,j)=>{
    const t=tv[j];if(isNaN(t))return .35;
    const my=P[i*NS];let da=9;for(let s=1;s<NS;s++){const p=P[i*NS+s];if(!isNaN(p))da=Math.min(da,foldSemi(t-p));}
    if(isNaN(my)&&da===9)return .35;
    const dm=isNaN(my)?9:foldSemi(t-my);
    // a predominant track should match its own part; any other track may follow whichever voice is loudest
    return ownPart?Math.min(1,dm/2,.3+da/2):Math.min(1,Math.min(dm,da)/2);
  };
  const ownPart=mineIx>=0,D=new Float32Array(N*Mf),B=new Uint8Array(N*Mf),pen=ownPart?.06:.1;
  for(let j=0;j<Mf;j++)D[j]=cost(0,j);
  for(let i=1;i<N;i++){
    const r=i*Mf,pr=(i-1)*Mf;
    D[r]=D[pr]+cost(i,0)+pen;B[r]=1;
    for(let j=1;j<Mf;j++){
      const dg=D[pr+j-1],up=D[pr+j]+pen,lf=D[r+j-1]+pen;let m=dg,b=0;
      if(up<m){m=up;b=1;}if(lf<m){m=lf;b=2;}
      D[r+j]=m+cost(i,j);B[r+j]=b;
    }
  }
  let jEnd=0,bv=Infinity;const last=(N-1)*Mf;for(let j=0;j<Mf;j++)if(D[last+j]<bv){bv=D[last+j];jEnd=j;}
  const jLo=new Float32Array(N).fill(-1),jHi=new Float32Array(N).fill(-1);
  let i=N-1,j=jEnd,qs=0,qn=0,ex=0,en=0,mm=0;
  while(i>=0){
    if(jHi[i]<0)jHi[i]=j;jLo[i]=j;
    if(!isNaN(P[i*NS])&&!isNaN(tv[j])){qs+=cost(i,j);qn++;if(foldSemi(tv[j]-P[i*NS])<=.5)mm++;}
    if(!isNaN(tv[j])){let d=9;for(let s=0;s<NS;s++){const p=P[i*NS+s];if(!isNaN(p))d=Math.min(d,foldSemi(tv[j]-p));}if(d<9){en++;if(d<=.5)ex++;}}
    if(i===0)break;
    const b=B[i*Mf+j];if(b===0){i--;j--;}else if(b===1)i--;else j--;
    if(j<0){j=0;}
  }
  const raw=new Float32Array(N);for(let k=0;k<N;k++)raw[k]=((jLo[k]+jHi[k])/2+.5)*fr;
  const warp=new Float32Array(N),R=3;
  for(let k=0;k<N;k++){let s=0,c=0;for(let m=Math.max(0,k-R);m<=Math.min(N-1,k+R);m++){s+=raw[m];c++;}warp[k]=s/c;}
  for(let k=1;k<N;k++)if(warp[k]<warp[k-1])warp[k]=warp[k-1];
  const myFrames=P.reduce((a,v,k)=>a+(k%NS===0&&!isNaN(v)?1:0),0);
  const match=en?ex/en:0;
  const own=qn?mm/qn:0;
  // singing in the track that the chart never reaches (e.g. it starts the chart half a minute in) means they don't match
  const j0=j;let vin=0,vout=0;for(let k=0;k<Mf;k++)if(!isNaN(tv[k])){if(k<j0-2||k>jEnd+2)vout++;else vin++;}
  const skip=vin+vout?vout/(vin+vout):0;
  const fit=mineIx>=0?qn>=20&&own>=.6:en>=20&&match>=.62;
  const res={fr,warp,cost:qn?qs/qn:1,match,own,skip,coverage:myFrames?qn/myFrames:0,ok:fit&&skip<=.15};
  // tracks named after a part are often the whole quartet with that part only a little louder: then the pitch heard is
  // often another voice's, and the chords line the music up better
  if(mineIx>=0&&!res.ok&&!opt.rough){const mix=alignScoreTrack(score,lineIx,ct,-1,opt);if(mix.ok)return Object.assign(mix,{mixed:1,own});}
  if(res.ok&&!opt.rough){const r=refineLine(score,mineIx,ct,res);if(r){res.knots=r.knots;res.tune=r.tune;}}
  return res;
}
function warpTime(al,s){
  if(al.knots)return interpK(al.knots,s,0,1);
  const k=s/al.fr-.5,n=al.warp.length;if(k<=0)return al.warp[0]+(s-.5*al.fr);if(k>=n-1)return al.warp[n-1]+(s-(n-.5)*al.fr);const a=Math.floor(k),f=k-a;return al.warp[a]*(1-f)+al.warp[a+1]*f;
}
/* Second look, chord by chord: with the rough line-up known, find where every note change in the score happens in the
   track. All the boundaries are chosen together: the part should be on its pitch while its note lasts (ownIx>=0: the
   track that features it), the chord should be the one on the page, a new syllable should start with fresh sound, and
   lengths should be near what the page says at the tempo around them. Returns [[score seconds, track seconds], ...]. */
function refineLine(score,ownIx,ct,al){
  const hop=ct.hop,nF=ct.c.length,own=ownIx>=0?score.lines[ownIx].notes:null,ends=[0];
  const on=new Map();score.lines.forEach((l,li)=>l.notes.forEach(n=>{const k=Math.round(n.s0*1000);on.set(k,(on.get(k)||0)|(li===ownIx?2:1));}));
  const pts=new Set(on.keys());if(own)own.forEach((n,i)=>{const x=own[i+1];if(!x||x.s0-n.s1>.04)pts.add(Math.round(n.s1*1000));});
  score.lines.forEach(l=>{const n=l.notes[l.notes.length-1];if(n)ends.push(Math.round(n.s1*1000));});
  const last=Math.max(...ends);pts.add(last);
  const P=[...pts].filter(p=>p<=last).sort((a,b)=>a-b).filter((p,i,a)=>!i||p-a[i-1]>20);if(P.length<5)return null;
  const ptr=score.lines.map(()=>0),U=[];
  for(let k=0;k+1<P.length;k++){
    const s0=P[k]/1000,s1=P[k+1]/1000,mid=(s0+s1)/2,ch=new Float32Array(12);let m=null,any=false,prev=null;
    score.lines.forEach((l,li)=>{while(ptr[li]<l.notes.length&&l.notes[ptr[li]].s1<=mid)ptr[li]++;const n=l.notes[ptr[li]];if(!n||n.s0>mid)return;any=true;const pc=((Math.round(n.m)%12)+12)%12;ch[pc]+=1;ch[(pc+7)%12]+=.35;ch[(pc+4)%12]+=.2;if(li===ownIx){m=n.m;if(n.s0>s0-.03)prev=l.notes[ptr[li]-1]||null;}});
    let nm=0;for(let p=0;p<12;p++)nm+=ch[p]*ch[p];nm=Math.sqrt(nm)||1;for(let p=0;p<12;p++)ch[p]/=nm;
    const o=on.get(P[k])||0;
    U.push({s0,s1,m,any,ch,own:!!(o&2),oth:!!(o&1),same:!!(prev&&s0-prev.s1<=.04&&Math.abs(foldSemi(prev.m-m))<.5)});
  }
  const nU=U.length,cN=ct.chroma?ct.chroma.length/12:0;
  let tune=0;if(own){const d=[];own.forEach(n=>{for(let i=Math.round(warpTime(al,n.s0)/hop)+3;i<Math.min(nF,warpTime(al,n.s1)/hop-3);i++)if(ct.c[i]){let e=(ct.c[i]/100-n.m)%12;if(e>6)e-=12;if(e<-6)e+=12;if(Math.abs(e)<.7)d.push(e);}});if(d.length>50)tune=Math.max(-.4,Math.min(.4,median(d)));}
  // well below the usual loudness: breaths and the gaps between phrases
  const lv=Array.from(ct.l).filter(x=>x>0).sort((a,b)=>a-b),hush=lv.length?lv[Math.floor(lv.length*.7)]-20:0;
  const em=(u,i)=>{
    const c=ct.c[i];let e=0;
    if(own){if(u.m==null)e=c?.7:0;else if(!c)e=.3;else{const d=foldSemi(c/100-tune-u.m);e=d<=.45?0:d<=1?(d-.45)*1.4:1;}}
    const j=Math.floor(i*hop/ct.chop);
    if(j<cN){let a=0,t=0;for(let p=0;p<12;p++){const x=ct.chroma[j*12+p];a+=x*u.ch[p];t+=x;}
      e+=t===0?(u.any?(own?.1:.35):0):u.any?(1-a/255)*(own?.6:1.6):.5;}
    return e;
  };
  let map=s=>warpTime(al,s),out=null;
  for(let pass=0;pass<3;pass++){
    const W=Math.round((pass===0?1.1:.7)/hop),E=U.map(u=>map(u.s0)/hop);E.push(map(U[nU-1].s1)/hop);
    // expected lengths: the tempo over a few beats around each note, so one bad guess doesn't feed itself
    const D=U.map(u=>{const mid=(u.s0+u.s1)/2,w=Math.max(1.6,u.s1-u.s0),a=mid-w,b=mid+w;return Math.max(1.5,(map(b)-map(a))/(b-a)*(u.s1-u.s0)/hop);});
    const lo=E.map(e=>Math.max(0,Math.min(nF-1,Math.round(e)-W))),hi=E.map(e=>Math.max(0,Math.min(nF,Math.round(e)+W)));
    const F=E.map((_,k)=>new Float32Array(Math.max(1,hi[k]-lo[k]+1)).fill(Infinity)),B=F.map(f=>new Int32Array(f.length).fill(-1));
    const pri=(k,i)=>{const d=(i-E[k])*hop;return (pass===0?1.2:2.5)*d*d;};
    const at=(fl,i)=>fl?Math.max(fl[i]||0,fl[i-1]||0,fl[i+1]||0)/255:0;
    const start=(k,i)=>{const u=U[k];if(!u)return 0;let r=0;if(!own&&u.any){let q=0;const w=Math.min(12,Math.max(3,Math.round(D[k]*.6)));for(let z=2;z<=w+1;z++)if(ct.l[i+z]<hush)q++;r=8*q/w;} // no note starts just before a silence
      if(own&&u.own)r-=(u.same?4.5:1.5)*at(ct.flux,i);if(u.oth)r-=(own?1:2.5)*at(ct.fluxA||ct.flux,i);return r;};
    let pre=0;for(let i=lo[0];i<=hi[0];i++){F[0][i-lo[0]]=pri(0,i)+start(0,i)+pre;pre+=.5*em({m:null,any:false,ch:U[0].ch},i);} // singing left out before the first note counts against a late start
    for(let k=0;k<nU;k++){
      const u=U[k],a=lo[k],z=Math.min(nF,hi[k+1]),cum=new Float32Array(Math.max(1,z-a+2));
      for(let i=a;i<z;i++)cum[i-a+1]=cum[i-a]+em(u,i);
      const lam=u.any?8:1.2,lg=[],mxd=z-a;for(let d=1;d<=mxd;d++){const r=Math.log(d/D[k]);lg[d]=lam*r*r;}
      for(let j=lo[k+1];j<=hi[k+1]&&j<=z;j++){
        let bv=Infinity,bi=-1;const top=Math.min(hi[k],j-1);
        for(let i=a;i<=top;i++){const v=F[k][i-a]+cum[j-a]-cum[i-a]+lg[j-i];if(v<bv){bv=v;bi=i;}}
        if(bi>=0){F[k+1][j-lo[k+1]]=bv+pri(k+1,j)+start(k+1,j);B[k+1][j-lo[k+1]]=bi;}
      }
    }
    let j=-1,bv=Infinity;F[nU].forEach((v,x)=>{if(v<bv){bv=v;j=x+lo[nU];}});
    if(j<0)return out;
    const bd=new Array(nU+1);bd[nU]=j;for(let k=nU;k>0;k--){j=B[k][j-lo[k]];if(j<0)return out;bd[k-1]=j;}
    const kn=U.map((u,k)=>[u.s0,bd[k]*hop]);kn.push([U[nU-1].s1,bd[nU]*hop]);
    // the bars before the first note and after the last one keep the rough line-up's pace
    const s0=kn[0][0],s1=kn[kn.length-1][0];
    if(s0>.05)kn.unshift([0,Math.max(0,kn[0][1]-(map(s0)-map(0)))]);
    if(score.dur-s1>.05)kn.push([score.dur,kn[kn.length-1][1]+(map(score.dur)-map(s1))]);
    const K=[];for(const x of kn){const l=K[K.length-1];if(l&&x[0]-l[0]<1e-6)continue;K.push([x[0],l?Math.max(l[1]+.001,x[1]):x[1]]);}
    out={knots:K,tune};map=s=>interpK(K,s,0,1);
  }
  return out;
}
/* Last look, against the sound itself: every note change moves to the moment the new vowel speaks. The energy on the new
   note's harmonics is followed every 5 ms, and the steepest rise near the line-up's own guess is where the note starts
   (consonants come before it, the way singers place them; after a slide it's where the new pitch settles). */
function harmEnv(y,fs,m,t0,n,hop){
  const f0=440*Math.pow(2,(m-69)/12),W=Math.max(8,Math.round(Math.max(.024,2.4/f0)*fs)),out=new Float32Array(n),mg=new Float32Array(n);
  const a0=Math.round(t0*fs)-(W>>1),len=Math.round((n-1)*hop*fs)+W+1,hw=new Float32Array(W),re=new Float32Array(len),im=new Float32Array(len);
  let ws=0,used=0;for(let i=0;i<W;i++){hw[i]=.5-.5*Math.cos(2*Math.PI*(i+.5)/W);ws+=hw[i];}
  for(let h=1;h<=8;h++){
    const f=f0*h;if(f>Math.min(4200,fs*.45))break;used++;
    const w=2*Math.PI*f/fs,cw=Math.cos(w),sw=Math.sin(w);let c=1,s=0,mx=1e-6;
    for(let i=0;i<len;i++){const v=y[a0+i]||0;re[i]=v*c;im[i]=v*s;const nc=c*cw-s*sw;s=s*cw+c*sw;c=nc;}
    for(let k=0;k<n;k++){const o=Math.round(k*hop*fs);let a=0,b=0;for(let i=0;i<W;i++){a+=hw[i]*re[o+i];b+=hw[i]*im[o+i];}mg[k]=Math.sqrt(a*a+b*b)/ws;if(mg[k]>mx)mx=mg[k];}
    for(let k=0;k<n;k++)out[k]+=Math.log(1e-5+.05*mx+mg[k]); // close to the loudest moment around: breath and hiss don't count as a start
  }
  for(let k=0;k<n;k++)out[k]/=used||1;
  return out;
}
/* y: the track's sound at rate fs. The part's own notes decide; the other voices only help (own:0 when the part isn't in the
   track at all). Returns the line-up's points with their track times moved. */
function fineKnots(score,lineIx,K,y,fs,{own=1,others=0}={}){
  if(!K||K.length<3)return K;
  const hop=.005,half=26,B=6,pad=B+2,N=2*half+1,on=new Map(),mv=[];
  score.lines.forEach((l,li)=>{const w=li===lineIx?own:others;if(!w)return;l.notes.forEach((x,i)=>{const p=l.notes[i-1],k=Math.round(x.s0*1000);if(!on.has(k))on.set(k,[]);on.get(k).push({m:x.m,w,pm:p&&x.s0-p.s1<.12&&Math.abs(p.m-x.m)>.5?p.m:null});});});
  if(!on.size)return K;
  const rise=(m,t,half,below)=>{const N=2*half+1,n=2*(half+pad)+1,e=harmEnv(y,fs,m,t-(half+pad)*hop,n,hop);for(const d of below||[]){const g=harmEnv(y,fs,m-d,t-(half+pad)*hop,n,hop);for(let i=0;i<n;i++)if(g[i]-.25>e[i])e[i]=g[i]-.25;} // a scoop from just below is already the note
    const c=new Float32Array(n+1),aft=new Float32Array(N),r=new Float32Array(N);for(let i=0;i<n;i++)c[i+1]=c[i]+e[i];let top=-99;
    for(let i=0;i<N;i++){const o=i+pad;aft[i]=(c[o+B+1]-c[o+1])/B;r[i]=aft[i]-(c[o]-c[o-B])/B;if(aft[i]>top)top=aft[i];}
    return {aft,r,top};};
  const keys=[...on.keys()].sort((a,b)=>a-b);
  for(let ix=0;ix<keys.length;ix++){
    const k=keys[ix],ns=on.get(k),s=k/1000,D=new Float32Array(N),t=interpK(K,s,0,1);
    for(const x of ns){const a=rise(x.m,t,half,own&&!others?[.7,1.4].filter(d=>x.pm==null||x.pm>x.m||x.pm<x.m-3.5):null),b=x.pm!=null?rise(x.pm,t,half):null;for(let i=0;i<N;i++)D[i]+=x.w*(a.r[i]+.8*(a.aft[i]-a.top)-(b?.5*b.r[i]:0));}
    mv.push({s,t,D});
  }
  // all the moves are chosen together, so that close notes keep their order and their share of the time
  let F=null;const BK=[];
  mv.forEach((x,k)=>{
    const f=new Float32Array(N),b=new Int16Array(N),val=j=>5*Math.max(-1.5,Math.min(3,x.D[j]))-.5*Math.pow((j-half)*hop/.055,2);
    if(!k)for(let j=0;j<N;j++)f[j]=val(j);
    else{const p=mv[k-1],gap=x.t-p.t,tie=500/(1+gap*6);
      for(let j=0;j<N;j++){let bv=-1e9,bi=j;for(let i=0;i<N;i++){const dd=(j-i)*hop;if(gap+dd<.035)continue;const v=F[i]-tie*dd*dd;if(v>bv){bv=v;bi=i;}}f[j]=bv+val(j);b[j]=bi;}}
    BK.push(b);F=f;
  });
  let j=0;for(let i=1;i<N;i++)if(F[i]>F[j])j=i;
  const mvd=new Array(mv.length);for(let k=mv.length-1;k>=0;k--){mvd[k]=[mv[k].s,(j-half)*hop-FINE_OFF];j=BK[k][j];}
  const out=[],z=mvd.length-1;
  for(const [s,t] of K){const d=s<=mvd[0][0]?mvd[0][1]:s>=mvd[z][0]?mvd[z][1]:interpK(mvd,s,0,1),l=out[out.length-1];out.push([s,l?Math.max(l[1]+.001,t+d):Math.max(0,t+d)]);}
  return out;
}
const FINE_OFF=.02; // the steepest rise comes this much after the first sound of the vowel
/* score notes and bars placed on the track's clock; with the part's own predominant track, each onset
   snaps to where the track actually arrives on that pitch */
function snapOnsets(notes,ct){
  const hop=ct.hop,n=ct.c.length;
  const inT=(i,m)=>{if(i<0||i>=n)return false;const v=ct.c[i];return !!v&&Math.abs(foldSemi(v/100-m))<=.5;};
  let prevT=-1;
  notes.forEach((nt,k)=>{
    const e=nt.t0,ie=Math.round(e/hop),W=Math.round(.5/hop),pv=notes[k-1];
    const same=pv&&Math.abs(foldSemi(pv.m-nt.m))<=.5&&nt.t0-pv.t1<.1;
    let t=null;
    if(same){
      let best=null;for(let i=ie-12;i<=ie+12;i++){if(!inT(i-1,nt.m)&&inT(i,nt.m)&&inT(i+1,nt.m)){const c=i*hop;if(best==null||Math.abs(c-e)<Math.abs(best-e))best=c;}}
      t=best;
    }else{
      let bd=Infinity,i=ie-W;
      while(i<=ie+W){
        if(!inT(i,nt.m)&&!(inT(i+1,nt.m)&&inT(i-1,nt.m))){i++;continue;}
        let j=i;while(j<ie+W+80&&(inT(j,nt.m)||inT(j+1,nt.m)))j++;
        let st=i;if(i<=ie-W)while(st>ie-3*W&&inT(st-1,nt.m))st--;
        const a=st*hop,b=j*hop,d=e<a?a-e:e>b?e-b:0;
        if(j-st>=3&&d<bd){bd=d;t=a;}
        i=j+1;
      }
      if(bd>.5)t=null;
    }
    if(t!=null&&t>prevT+.05)nt.t0=t;
    prevT=nt.t0;
  });
}
/* The part's own track holds the same line as the page, so wherever the singer clearly holds a pitch the page doesn't have,
   one of them is wrong. For a chart read from a scan it's nearly always the reading: take the sung note and mark it (fx).
   For a chart read exactly, the page stands and the spot is only reported (some printed charts miss an accidental).
   picks holds the singer's own choices ('page' or 'track') by spot. Scoops and slides are too short to count, and
   anything before the first note (a pitch pipe, a count-in) is left alone. Changes notes in place, returns the spots. */
function compareWithTrack(notes,ct,tune,{scan=false,picks={}}={}){
  if(!notes.length)return [];
  const first=notes[0].t0,base={},out=[];
  notes.forEach(n=>{base[n.sec]=(base[n.sec]||0)+1;n.at=n.sec+':'+base[n.sec];});
  for(const p of contourNotes(ct)){
    const len=p.t1-p.t0;if(len<(scan?.16:.25)||p.t1<first+.1)continue;
    const near=notes.filter(n=>n.t1>p.t0-2&&n.t0<p.t1+2).map(n=>n.m);
    let m=Math.round(p.m-tune);if(near.length){const c=median(near);while(m-c>6)m-=12;while(c-m>6)m+=12;}
    const lap=n=>Math.min(n.t1,p.t1)-Math.max(n.t0,p.t0),ov=notes.filter(n=>lap(n)>0);
    if(ov.reduce((a,n)=>a+(foldSemi(n.m-m)<=.7?lap(n):0),0)>=.4*len)continue;
    // mostly inside one note that nothing else in the track supports: that note is the one in question
    const host=ov.filter(n=>!n.fx).sort((a,b)=>lap(b)-lap(a))[0],whole=host&&lap(host)>=.6*(host.t1-host.t0);
    if(!scan&&!(whole&&lap(host)>=.6*len))continue;
    const sec=(host||notes.reduce((a,n)=>n.t0<=p.t0?n:a,notes[0])).sec,at=whole?host.at:sec+':+'+Math.round((p.t0-first)*4);
    const pick=picks[at]||(scan?'track':'page'),spot={at,sec,t0:p.t0,t1:p.t1,ly:whole?host.ly:'',page:host?host.m:null,nm:whole?host.nm:'',sung:m,add:!whole,pick,mine:!!picks[at]};
    out.push(spot);if(pick==='page')continue;
    if(whole){host.m=m;host.nm='';host.fx=1;continue;}
    const add={t0:p.t0,t1:p.t1,m,ly:'',sec,fx:1,at},keep=[];
    for(const n of notes){
      if(n.t1<=p.t0||n.t0>=p.t1){keep.push(n);continue;}
      if(p.t0-n.t0>=.1)keep.push(Object.assign({},n,{t1:p.t0}));
      if(n.t1-p.t1>=.1)keep.push(Object.assign({},n,{t0:p.t1,ly:p.t0-n.t0>=.1?'':n.ly}));
    }
    keep.push(add);keep.sort((a,b)=>a.t0-b.t0);notes.splice(0,notes.length,...keep);
  }
  return out;
}
function scoreOnTrack(score,lineIx,al,ct,ownIx=-1,picks={}){
  const line=score.lines[lineIx];if(al.mixed)ownIx=-1;
  const notes=line.notes.map(n=>({t0:warpTime(al,n.s0),t1:warpTime(al,n.s1),q:n.q0-score.meas[n.u].q0,m:n.m,nm:n.nm,ly:n.ly,br:n.br,sec:n.u,rest:0}));
  line.notes.forEach((n,i)=>{const nx=line.notes[i+1];if(nx)notes[i].rest=nx.s0-n.s1;});
  const snapped=!!(ct&&(ownIx===lineIx||al.knots));
  if(snapped&&!al.knots)snapOnsets(notes,ct);
  for(let i=0;i<notes.length-1;i++){const a=notes[i],b=notes[i+1];if(a.rest<.05||a.t1>b.t0)a.t1=Math.max(a.t0+.05,b.t0);}
  notes.forEach(n=>delete n.rest);
  const spots=ct&&ownIx===lineIx&&al.knots?compareWithTrack(notes,ct,al.tune||0,{scan:score.read==='scan',picks}):[];
  const secs=score.meas.map((m,u)=>({t0:warpTime(al,m.s0),t1:warpTime(al,m.s1),label:'Bar '+m.num,num:m.num}));
  const others=score.lines.map((l,li)=>li===lineIx?null:l.notes.map(n=>({t0:warpTime(al,n.s0),t1:warpTime(al,n.s1),m:n.m}))).filter(Boolean);
  return {notes,secs,others,snapped,spots,fixed:notes.filter(n=>n.fx).length,timeAt:(u,q)=>warpTime(al,q2s(score.tmap,score.meas[u].q0+q))};
}
/* which line of the chart best matches a predominant track (for charts whose parts aren't labelled) */
function suggestLines(score,ct){
  const mx=Math.max(...score.lines.map(l=>l.notes.length)),out=[];
  score.lines.forEach((l,i)=>{if(l.notes.length<mx*.15)return;const al=alignScoreTrack(score,i,ct,i,{fr:.2,rough:true});out.push({i,own:+al.own.toFixed(3),ok:al.ok});});
  return out.sort((a,b)=>b.own-a.own);
}
function scoreOnSynth(score,lineIx){
  const line=score.lines[lineIx];
  return {timeAt:(u,q)=>q2s(score.tmap,score.meas[u].q0+q),notes:line.notes.map(n=>({t0:n.s0,t1:n.s1,q:n.q0-score.meas[n.u].q0,m:n.m,nm:n.nm,ly:n.ly,br:n.br,sec:n.u})),
    secs:score.meas.map(m=>({t0:m.s0,t1:m.s1,label:'Bar '+m.num,num:m.num})),
    others:score.lines.map((l,li)=>li===lineIx?null:l.notes.map(n=>({t0:n.s0,t1:n.s1,m:n.m}))).filter(Boolean)};
}

/* ---- scoring a run: frames are {t (media seconds), m (MIDI, null if no voice)} ---- */
const RUN_TIPS={
  flat:'Keep the breath moving through long notes and think the pitch a little higher, especially on the way down.',
  sharp:'Ease off the pressure and relax the jaw, especially going up to the higher notes.',
  late:'Breathe a little earlier and know the first word before it arrives.',
  wrong:'Loop it slowly with your part out front until the line feels solid.',
  miss:'Loop it with your part out front and learn the line before testing yourself.'
};
function noteAt(notes,t,hint){let i=hint||0;while(i<notes.length&&notes[i].t1<=t)i++;return i;}
function estimateLag(notes,frames,{lo=-.14,hi=.3,step=.02,def=0}={}){
  let best=def,bc=-1;
  for(let L=lo;L<=hi+1e-9;L+=step){
    let cnt=0,k=0;
    for(const f of frames){if(f.m==null)continue;const t=f.t-L;k=noteAt(notes,t,k);if(k>=notes.length)break;const n=notes[k];if(t>=n.t0&&Math.abs(foldCents((f.m-n.m)*100))<=50)cnt++;}
    if(cnt>bc+2||(cnt>bc&&Math.abs(L-def)<Math.abs(best-def))){bc=cnt;best=L;}
  }
  // only believed when the singing really follows the notes: a few chance hits say nothing about timing
  const voiced=frames.reduce((a,f)=>a+(f.m!=null?1:0),0);
  return bc<12||bc<.4*voiced?def:best;
}
/* ranges: the stretches of the song that were sung, [[from,to],...]; nothing outside them counts */
function analyzeRun(T,frames,{lag=null,ranges=null,lateTol=.25}={}){
  const notesAll=T.notes;
  const inRange=n=>!ranges||ranges.some(r=>n.t0>=r[0]-.01&&n.t1<=r[1]+.05);
  const notes=notesAll.filter(n=>n.t1-n.t0>=.09&&inRange(n));
  const fr=frames.slice().sort((a,b)=>a.t-b.t);
  const L=lag!=null?lag:estimateLag(notes,fr);
  const res=[];let p=0,prev=null;
  for(const n of notes){
    const tied=prev&&n.t0-prev.t1<.06&&Math.abs(foldCents((n.m-prev.m)*100))<=50;prev=n;
    const a=n.t0+L,b=n.t1+L,dur=n.t1-n.t0;
    while(p<fr.length&&fr[p].t<a-.2)p++;
    const win=[];for(let k=p;k<fr.length&&fr[k].t<b;k++)if(fr[k].t>=a)win.push(fr[k]);
    const pre=[];for(let k=p;k<fr.length&&fr[k].t<b;k++)if(fr[k].t>=a-(tied?0:.15))pre.push(fr[k]);
    const r={n,cls:'miss',err:null,late:null,cov:0,score:0};
    if(win.length){
      const voiced=win.filter(f=>f.m!=null);r.cov=voiced.length/win.length;
      const skip=Math.min(.15,.3*dur),body=voiced.filter(f=>f.t>=a+skip).map(f=>foldCents((f.m-n.m)*100));
      const errs=body.length>=2?body:voiced.map(f=>foldCents((f.m-n.m)*100));
      if(errs.length)r.err=median(errs);
      // arrival: settled near the pitch they hold for this note (so a sharp note isn't also called late)
      const ctr=r.err!=null&&Math.abs(r.err)<=70?r.err:0,near=f=>{if(f.m==null)return false;const e=foldCents((f.m-n.m)*100);return Math.abs(e-ctr)<=45&&Math.abs(e)<=100;};
      for(let k=0;k+2<pre.length;k++){if(near(pre[k])&&near(pre[k+1])&&near(pre[k+2])){r.late=Math.max(0,pre[k].t-a);break;}}
      if(r.cov<.35||r.err==null)r.cls='miss';
      else if(Math.abs(r.err)>70)r.cls='wrong';
      else if(dur>=.35&&r.late!=null&&r.late>lateTol)r.cls='late';
      else if(r.err<-30)r.cls='flat';
      else if(r.err>30)r.cls='sharp';
      else r.cls='good';
      r.score=r.cls==='good'?1:r.cls==='flat'||r.cls==='sharp'?.8-.5*clamp01((Math.abs(r.err)-30)/40):r.cls==='late'?.6:r.cls==='wrong'?.15:0;
      if(r.cls!=='miss'&&r.cov<.7)r.score*=.8;
    }
    res.push(r);
  }
  const secs=T.secs.map((s,i)=>({i,label:s.label,t0:s.t0,t1:s.t1,notes:[],score:null,st:'rest',main:null,err:null}));
  res.forEach(r=>{const s=secs[r.n.sec];if(s)s.notes.push(r);});
  const W=r=>Math.min(2,Math.max(.15,r.n.t1-r.n.t0));
  for(const s of secs){
    if(!s.notes.length)continue;
    let sw=0,ss=0;const cls={};
    s.notes.forEach(r=>{const w=W(r);sw+=w;ss+=w*r.score;if(r.cls!=='good')cls[r.cls]=(cls[r.cls]||0)+w;});
    s.score=ss/sw;
    const top=Object.entries(cls).sort((a,b)=>b[1]-a[1])[0];s.main=top?top[0]:null;
    const es=s.notes.filter(r=>r.err!=null&&r.cls!=='miss'&&r.cls!=='wrong').map(r=>r.err);s.err=es.length?median(es):null;
    s.st=s.notes.every(r=>r.cls==='miss')?'miss':s.score>=.8?'good':s.score>=.55?'ok':'work';
  }
  let sw=0,ss=0;const counts={good:0,flat:0,sharp:0,late:0,wrong:0,miss:0},cw={};
  res.forEach(r=>{const w=W(r);sw+=w;ss+=w*r.score;counts[r.cls]++;if(r.cls!=='good')cw[r.cls]=(cw[r.cls]||0)+w;});
  const sung=res.filter(r=>r.cls!=='miss'&&r.cls!=='wrong'&&r.err!=null).map(r=>r.err);
  const overall=sw?ss/sw:0;
  // trouble spots: runs of weak bars or phrases
  const weak=secs.filter(s=>s.score!=null&&s.score<.7);
  const spots=[];
  for(const s of weak){const l=spots[spots.length-1];if(l&&s.i-l.b<=2&&s.i-l.a<6){l.b=s.i;l.items.push(s);}else spots.push({a:s.i,b:s.i,items:[s]});}
  spots.forEach(sp=>{const ws=sp.items;sp.score=avg(ws.map(x=>x.score));const c={};ws.forEach(x=>{if(x.main)c[x.main]=(c[x.main]||0)+1;});sp.main=Object.entries(c).sort((a,b)=>b[1]-a[1]).map(e=>e[0])[0]||'miss';const es=ws.map(x=>x.err).filter(x=>x!=null);sp.err=es.length?median(es):null;delete sp.items;});
  spots.sort((x,y)=>x.score-y.score);
  const focus=Object.entries(cw).sort((a,b)=>b[1]-a[1])[0];
  return {lag:L,overall,counts,n:res.length,notes:res,secs,spots:spots.slice(0,4),bias:sung.length>=4?median(sung):null,focus:focus&&focus[1]>.12*sw?focus[0]:null};
}
/*SONG-ENGINE-END*/
/* ================= Songs tab: library, song page, sing-along, results ================= */
/*SONG-UI-START*/
Object.assign(ICON,{
  pause:'<rect x="6.5" y="5" width="4" height="14" rx="1.3" fill="currentColor"/><rect x="13.5" y="5" width="4" height="14" rx="1.3" fill="currentColor"/>',
  back10:'<path fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" d="M12 6l-6 6 6 6M19 6l-6 6 6 6"/>',
  fwd10:'<path fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" d="M12 6l6 6-6 6M5 6l6 6-6 6"/>',
  loop:'<path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" d="M4.5 12.5a7 7 0 0 1 12.3-5.2l1.7 1.9M19.5 11.5a7 7 0 0 1-12.3 5.2l-1.7-1.9M18.6 4.6v4.7h-4.7M5.4 19.4v-4.7h4.7"/>',
  rewind:'<path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" d="M4.8 12a7.2 7.2 0 1 0 2.1-5.1M4.6 4.4v4.8h4.8"/>',
  plus:'<path fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" d="M12 5v14M5 12h14"/>',
  trash:'<path fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13M10.2 11v5.5M13.8 11v5.5"/>',
  chev:'<path fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" d="M14.5 5.5 8 12l6.5 6.5"/>',
  headphones:'<path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" d="M4 15.5v-3.5a8 8 0 0 1 16 0v3.5"/><rect x="3.2" y="13.5" width="4.8" height="7.2" rx="2" fill="currentColor"/><rect x="16" y="13.5" width="4.8" height="7.2" rx="2" fill="currentColor"/>',
  zoomin:'<circle cx="10.5" cy="10.5" r="6.5" fill="none" stroke="currentColor" stroke-width="2.2"/><path fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" d="m15.5 15.5 4.5 4.5M10.5 7.8v5.4M7.8 10.5h5.4"/>',
  zoomout:'<circle cx="10.5" cy="10.5" r="6.5" fill="none" stroke="currentColor" stroke-width="2.2"/><path fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" d="m15.5 15.5 4.5 4.5M7.8 10.5h5.4"/>'
});
ACH.push(
  {id:'song1',name:'Off Book',desc:'Sing through a whole song'},
  {id:'song90',name:'Note Perfect',desc:'Score 90% or more on a whole song'},
  {id:'loop10',name:'Woodshed Loop',desc:'Run 10 loops of a trouble spot'}
);
const KIND_NAME={pred:'Predominant',miss:'Part missing',full:'Full mix'};
const sgEsc=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const mmss=x=>{x=Math.max(0,Math.round(x||0));return Math.floor(x/60)+':'+String(x%60).padStart(2,'0');};
const sgUid=()=>(window.crypto&&crypto.randomUUID)?crypto.randomUUID():Date.now().toString(36)+Math.random().toString(36).slice(2,10);
const SG={dbp:null,open:null,tok:0,pdfP:null,preview:null,cur:null};
function sgErr(msg){const e=new Error(msg);e.user=msg;return e;}

/* ---------- on-device storage (IndexedDB): songs and their files ---------- */
function sgDb(){
  if(SG.dbp)return SG.dbp;
  SG.dbp=new Promise((res,rej)=>{
    if(!window.indexedDB)return rej(new Error('noidb'));
    let r;try{r=indexedDB.open('ring-theory-songs',1);}catch(e){return rej(e);}
    r.onupgradeneeded=()=>{const d=r.result;if(!d.objectStoreNames.contains('songs'))d.createObjectStore('songs',{keyPath:'id'});if(!d.objectStoreNames.contains('files'))d.createObjectStore('files',{keyPath:'id'});};
    r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error||new Error('idb'));r.onblocked=()=>rej(new Error('blocked'));
  });
  SG.dbp.catch(()=>{SG.dbp=null;});
  return SG.dbp;
}
function sgReq(store,mode,fn){return sgDb().then(d=>new Promise((res,rej)=>{let out;const tx=d.transaction(store,mode),r=fn(tx.objectStore(store));if(r)r.onsuccess=()=>{out=r.result;};tx.oncomplete=()=>res(out);tx.onerror=()=>rej(tx.error);tx.onabort=()=>rej(tx.error||new Error('abort'));}));}
const songsAll=()=>sgReq('songs','readonly',s=>s.getAll()).then(a=>(a||[]).sort((x,y)=>(y.updated||0)-(x.updated||0)));
const songGet=id=>sgReq('songs','readonly',s=>s.get(id));
const songPut=o=>{o.updated=Date.now();return sgReq('songs','readwrite',s=>s.put(o));};
const songDel=id=>sgReq('songs','readwrite',s=>s.delete(id));
/* change the stored copy (not a possibly stale one in memory), e.g. while a conversion finishes in the background */
async function songPatch(id,fn){const s=await songGet(id);if(!s)return null;fn(s);await songPut(s);return s;}
const fileGet=id=>sgReq('files','readonly',s=>s.get(id));
const filePut=o=>sgReq('files','readwrite',s=>s.put(o));
const fileDel=id=>id?sgReq('files','readwrite',s=>s.delete(id)):Promise.resolve();

/* ---------- which part, which track, which notes ---------- */
/* song.part is the barbershop part you sing; song.line (optional) is which line of the chart is yours */
function myLabel(song){return PART_NAME[song.part]?song.part:(PART_NAME[S.part]?S.part:'lead');}
function myLine(song){
  const sc=song.xml&&song.xml.score;if(!sc)return -1;
  if(Number.isInteger(song.line)&&song.line>=0&&song.line<sc.lines.length)return song.line;
  const lb=myLabel(song),i=sc.lines.findIndex(l=>l.label===lb);if(i>=0)return i;
  const sg=song.xml.suggest;if(sg&&sg.part===lb&&sg.list&&sg.list[0]&&sg.list[0].own>=.5)return sg.list[0].i;
  return -1;
}
function lineHow(song){
  const sc=song.xml&&song.xml.score,li=myLine(song);if(li<0)return 'none';
  if(Number.isInteger(song.line))return 'picked';
  return sc.lines[li].label===myLabel(song)?'label':'matched';
}
function partWord(song){return PART_NAME[myLabel(song)];}
function featuredLine(song,tr){
  const sc=song.xml&&song.xml.score;if(!sc||!tr||tr.kind!=='pred'||!tr.part)return -1;
  const i=sc.lines.findIndex(l=>l.label===tr.part);if(i>=0)return i;
  return tr.part===myLabel(song)?myLine(song):-1;
}
const scoreIssues=(song,lv)=>((song.xml&&song.xml.score&&song.xml.score.issues)||[]).filter(x=>!lv||lv.includes(x.lv));
function migrateSong(song,reparsed){
  if(song.part&&String(song.part).startsWith('line:')){const n=+song.part.slice(5);song.part=PART_NAME[S.part]?S.part:'lead';song.line=reparsed?null:(Number.isInteger(n)?n:null);}
  if(reparsed)song.line=null;
}
async function ensureSuggest(song,say){
  const sc=song.xml&&song.xml.score;if(!sc)return;const lb=myLabel(song);
  if(sc.lines.some(l=>l.label===lb))return;
  const ref=refTrack(song);if(!ref||!ref.ct)return;
  const sg=song.xml.suggest;if(sg&&sg.part===lb&&sg.trackId===ref.id&&sg.v===SONG_PARSE_V)return;
  say&&say('Finding your line in the sheet music',.98);await new Promise(r=>setTimeout(r,30));
  song.xml.suggest={part:lb,trackId:ref.id,v:SONG_PARSE_V,list:suggestLines(sc,ref.ct)};
  await songPut(song);
}
function refTrack(song){const lb=myLabel(song);return lb?song.tracks.find(t=>t.kind==='pred'&&t.part===lb)||null:null;}
function defaultSrc(song){
  const r=refTrack(song);if(r)return r.id;
  const lb=myLabel(song),mine=song.tracks.find(t=>t.part===lb);if(mine)return mine.id;
  if(song.xml)return 'synth';
  return song.tracks[0]?song.tracks[0].id:null;
}
function srcOf(song){const p=song.prefs||{},v=p.src;if(v==='synth'&&song.xml)return v;if(v&&song.tracks.some(t=>t.id===v))return v;return defaultSrc(song);}
const sameLen=(a,b,tol=1.2)=>a&&b&&(a===b||a.dur==null||b.dur==null||Math.abs(a.dur-b.dur)<=tol);
function planOf(song,src){
  const sc=song.xml&&song.xml.score,ref=refTrack(song),pw=partWord(song);
  if(!src)return {mode:'none',why:'Add sheet music or a learning track to start singing.'};
  const needLine={mode:'none',needLine:true,why:`Pick which line in the sheet music you sing as ${pw}.`};
  if(src==='synth')return sc?(myLine(song)<0?needLine:{mode:'synth',target:'score'}):{mode:'none',why:'The synth needs sheet music it can read.'};
  const tr=song.tracks.find(t=>t.id===src);if(!tr)return {mode:'none',why:'Pick a learning track to sing with.'};
  if(sc&&myLine(song)<0)return needLine;
  if(sc){const timing=ref&&ref!==tr&&sameLen(ref,tr,.5)?ref:tr;return {mode:'track',tr,target:'score',timing};}
  if(ref&&sameLen(ref,tr))return {mode:'track',tr,target:'ref',ref};
  return {mode:'track',tr,target:null,why:ref?`This track is a different length from your ${pw} predominant track, so I can’t line its notes up. Sing with the predominant track instead.`:`To hear where you go off, add the ${pw} predominant track or the chart’s PDF. Then this track can play while you sing.`};
}
function planText(song,plan){
  const mine=(song.prefs||{}).mine||'loud',warn=plan.target==='score'&&scoreIssues(song,['bad']).length?' The sheet music has problems (see below), so bar feedback may be off.':'';
  return planText0(song,plan,mine)+warn;
}
function planText0(song,plan,mine){
  if(plan.mode==='synth')return `The app plays all the parts from the sheet music, with yours ${mine==='off'?'left out so you can test yourself':mine==='loud'?'out front':'blended in'}. Feedback is bar by bar.`;
  if(plan.target==='score')return `Your notes come from the sheet music, lined up with ${plan.timing&&plan.timing!==plan.tr?'your predominant track':'this track'}. Feedback is bar by bar.`;
  if(plan.target==='ref')return plan.ref===plan.tr?'Your notes come from this track. Feedback is phrase by phrase.':'This track plays while your notes come from your predominant track. Feedback is phrase by phrase.';
  return plan.why;
}

/* ---------- learning-track analysis (once per track, saved) ---------- */
function decodeAudio(buf){
  const go=ctx=>new Promise((res,rej)=>{let done=false;const ok=b=>{if(!done){done=true;res(b);}},no=e=>{if(!done){done=true;rej(e||new Error('decode'));}};try{const p=ctx.decodeAudioData(buf.slice(0),ok,no);if(p&&p.then)p.then(ok,no);}catch(e){no(e);}});
  const OAC=window.OfflineAudioContext||window.webkitOfflineAudioContext;let oc=null;
  try{if(OAC)oc=new OAC(1,1,12000);}catch(e){oc=null;}
  return (oc?go(oc).catch(()=>null):Promise.resolve(null)).then(b=>{if(b)return b;const c=AE.ensure();if(!c)throw new Error('noaudio');return go(c);});
}
async function ensureContour(song,tr,status){
  const had=tr.ct&&tr.ct.c&&tr.ct.c.length?tr.ct:null;if(had&&had.v===TRACK_V)return had;
  const say=p=>status&&status(`Listening to “${tr.name}”`,p);
  say(0);
  const f=await fileGet(tr.fileId);if(!f&&had)return had;if(!f)throw sgErr('That track’s file is missing. Remove it and add it again.');
  let ab;try{ab=await decodeAudio(f.data);}catch(e){throw sgErr(`I couldn’t play “${tr.name}”. Try an MP3, M4A or WAV file.`);}
  tr.dur=ab.duration;
  tr.ct=await analyzeTrackBuffer(ab,{part:tr.kind==='pred'?tr.part:null,chan:tr.chan&&tr.chan!=='auto'?tr.chan:null,progress:say});
  tr.align=null;
  await songPut(song);
  return tr.ct;
}
/* line the sheet music up with a track (saved with it), and note the spots where page and track disagree */
async function ensureAlign(song,tm,say){
  const sc=song.xml.score,li=myLine(song),own=featuredLine(song,tm),key=`${song.xml.fileId}|${SONG_PARSE_V}|${TRACK_V}|${ALIGN_V}|${li}|${own}|${tm.ct.chan}`;
  if(tm.align&&tm.align.key===key)return tm.align;
  say&&say('Lining up the sheet music with the track',1);await new Promise(r=>setTimeout(r,40));
  const al=alignScoreTrack(sc,li,tm.ct,own);
  if(al.ok&&al.knots)try{
    const f=await fileGet(tm.fileId),ab=await decodeAudio(f.data),lone=own===li&&!al.mixed,{y,fs}=decimate(mixChannels(ab,lone?tm.ct.chan:'M'),ab.sampleRate);
    al.knots=fineKnots(sc,li,al.knots,y,fs,tm.kind==='miss'?{own:0,others:1}:lone?{}:{others:.05});
  }catch(e){console.error(e);} // the line-up above still stands
  tm.align=Object.assign(al,{key});
  tm.spots=tm.align.ok?spotsOf(song,sc,li,tm,own):null;
  await songPut(song);return tm.align;
}
function spotsOf(song,sc,li,tm,own){
  return scoreOnTrack(sc,li,tm.align,tm.ct,own,song.picks||{}).spots.map(x=>({at:x.at,num:sc.meas[x.sec].num,ly:x.ly,page:x.page,nm:x.nm,sung:x.sung,add:x.add,pick:x.pick,mine:x.mine,t0:+x.t0.toFixed(2),t1:+x.t1.toFixed(2)}));
}
const AUDIO_TYPES={mp3:'audio/mpeg',m4a:'audio/mp4',mp4:'audio/mp4',aac:'audio/aac',wav:'audio/wav',ogg:'audio/ogg',oga:'audio/ogg',flac:'audio/flac',webm:'audio/webm',aif:'audio/aiff',aiff:'audio/aiff'};
const audioType=f=>f.type||AUDIO_TYPES[(f.name.split('.').pop()||'').toLowerCase()]||'audio/mpeg';
function titleFromName(n){
  let t=String(n||'').replace(/\.[a-z0-9]{2,8}$/i,'').replace(/_+/g,' ');
  t=t.replace(/\b(tenor|lead|bari|baritone|bass|predom|predominant|dominant|missing|minus|full|mix|all parts|parts?|track|learning|demo|sheet music|sheet|score|chart|pdf|musicxml)\b/gi,' ');
  return t.replace(/[()[\]]/g,' ').replace(/\s*[-–—]\s*(?=[-–—]|$)/g,' ').replace(/^\s*[-–—]\s*/,'').replace(/\s{2,}/g,' ').trim().replace(/[-–—]$/,'').trim();
}
async function persistStorage(){try{if(navigator.storage&&navigator.storage.persist&&!(await navigator.storage.persisted()))await navigator.storage.persist();}catch(e){}}

/* add sheet music and tracks to a song (new or existing) */
async function importInto(song,{sheet,tracks},say){
  if(sheet){
    say('Reading the sheet music',.03);
    const buf=await sheet.arrayBuffer(),kind=sheetKind(sheet.name,buf);
    if(kind==='pdf'){
      const old=song.pdf&&song.pdf.fileId,id=sgUid();
      await filePut({id,name:sheet.name,type:'application/pdf',data:buf});song.pdf={fileId:id,name:sheet.name};await fileDel(old);
      // notes read from the page being replaced don't belong to the new one
      if(song.xml&&song.xml.score&&song.xml.score.read==='page'){const x=song.xml.fileId;song.xml=null;song.line=null;song.picks=null;song.tracks.forEach(t=>{t.align=null;t.spots=null;});await fileDel(x);}
      say('Reading the notes from the PDF',.04);
      try{await useOwnPdf(song,buf);if(!song.title&&song.xml&&song.xml.score.title)song.title=song.xml.score.title;}catch(e){console.error(e);} // offline: it's read next time the song opens
    }else if(kind==='xml'||kind==='mxl'){
      let score;
      try{score=await readScoreFile(sheet.name,buf);}
      catch(e){throw sgErr(e.message==='timewise'?'This MusicXML uses the rare “timewise” layout. Export it again from your notation app as standard MusicXML.':e.message==='nozip'?'This browser can’t open zipped .mxl files. Export uncompressed MusicXML (.musicxml) instead.':'I couldn’t read the notes in that file. Check that it’s MusicXML (.musicxml, .xml or .mxl).');}
      await setScore(song,{name:sheet.name,data:buf,score});
      if(!song.title&&score.title&&!/^music21|^untitled/i.test(score.title))song.title=score.title;
    }else throw sgErr('That file isn’t a PDF or MusicXML. Add the PDF of your chart, or MusicXML.');
  }
  for(let i=0;i<tracks.length;i++){
    const f=tracks[i];say(`Saving “${f.name}”`,.05+.15*i/tracks.length);
    const buf=await f.arrayBuffer(),id=sgUid();
    await filePut({id,name:f.name,type:audioType(f),data:buf});
    const g=trackGuess(f.name);
    song.tracks.push({id:sgUid(),fileId:id,name:f.name.replace(/\.[^.]+$/,''),part:g.part,kind:g.kind,chan:'auto',dur:null,ct:null,align:null});
  }
  if(!song.title)song.title='Untitled song';
  await songPut(song);
  const ref=refTrack(song);
  if(ref&&!ref.ct){try{await ensureContour(song,ref,say);}catch(e){}}
  try{await ensureSuggest(song,say);}catch(e){console.error(e);}
  if(ref&&ref.ct&&song.xml&&myLine(song)>=0){try{await ensureAlign(song,ref,say);}catch(e){console.error(e);}}
  persistStorage();
}
function busySheet(title){
  openSheet(`<h2>${title}</h2><p class="sg-busy-text" id="sgBusyText">Starting…</p><div class="holdbar big"><i id="sgBusyBar"></i></div><p class="sg-note">The first time, each learning track takes a few seconds to analyze. It’s saved on this device afterwards.</p>`);
  $$('[data-close]',sheetEl).forEach(x=>x.onclick=null);
  return {set(t,p){const a=$('#sgBusyText'),b=$('#sgBusyBar');if(a)a.textContent=t+(p!=null&&p>0&&p<1?` · ${Math.round(p*100)}%`:'…');if(b&&p!=null)b.style.width=Math.round(clamp01(p)*100)+'%';}};
}
function sgMsg(e){if(e&&e.user)return e.user;if(e&&e.name==='QuotaExceededError')return 'Your device is out of storage for songs. Remove a song or some tracks and try again.';return 'Something went wrong saving that song. Try again.';}

/* ---------- Songs tab ---------- */
function renderSongs(){
  const tok=++SG.tok;
  if(SG.open){
    viewEl.innerHTML='<p class="view-sub" style="margin-top:16px">Opening song…</p>';
    songGet(SG.open).then(async s=>{
      if(tok!==SG.tok||TAB!=='songs')return;if(!s){SG.open=null;renderSongs();return;}
      let reparsed=false;
      if(s.xml&&(!s.xml.score||s.xml.score.v!==SONG_PARSE_V)){
        viewEl.innerHTML='<p class="view-sub" style="margin-top:16px">Updating the sheet music…</p>';
        try{const f=await fileGet(s.xml.fileId);if(f){s.xml.score=await readScoreFile(s.xml.name,f.data);s.xml.suggest=null;s.tracks.forEach(t=>t.align=null);reparsed=true;}}catch(e){console.error(e);}
      }
      // songs saved before the app could read PDFs itself: read theirs now, in place of what the converter made of it
      if(s.pdf&&s.pdf.rv!==READER_V&&!convertActive(s)&&(!s.xml||(s.xml.score&&s.xml.score.read!=='file'))){
        viewEl.innerHTML='<p class="view-sub" style="margin-top:16px">Reading the notes from your PDF…</p>';
        try{const f=await fileGet(s.pdf.fileId);if(f&&await useOwnPdf(s,f.data))reparsed=true;await songPut(s);}catch(e){console.error(e);}
      }
      const before=JSON.stringify([s.part,s.line]);migrateSong(s,reparsed);
      if(reparsed||before!==JSON.stringify([s.part,s.line])){try{await ensureSuggest(s);}catch(e){}await songPut(s);}
      if(tok!==SG.tok||TAB!=='songs')return;
      SG.cur=s;renderSongPage(s);}).catch(sgFail);
    return;
  }
  viewEl.innerHTML='<h2 class="view-title">Songs</h2><p class="view-sub">Loading your songs…</p>';
  songsAll().then(list=>{if(tok!==SG.tok||TAB!=='songs')return;renderSongList(list);}).catch(sgFail);
}
function sgFail(e){console.error(e);if(TAB!=='songs')return;viewEl.innerHTML=`<h2 class="view-title">Songs</h2><div class="empty">Songs are stored on this device, and this browser has storage turned off (private browsing does this). Open Ring Theory in a regular window to add songs.</div>`;}
function renderSongList(list){
  let h=`<h2 class="view-title">Songs</h2><p class="view-sub">Learn your part from your chart and learning tracks, then see bar by bar where you went off.</p>
    <button class="btn btn-primary btn-block" type="button" id="sgAdd">${ico('plus')}Add a song</button>`;
  if(!list.length){
    h+=`<ol class="sg-steps">
      <li><b>Add your song</b><span>The sheet music (PDF or MusicXML) and the learning tracks your chorus sends.</span></li>
      <li><b>Sing along</b><span>Your part scrolls past as a line of notes, with your voice traced on top.</span></li>
      <li><b>Fix the spots</b><span>See where you went flat, sharp, late or missed, and loop those bars until they’re solid.</span></li></ol>
      <button class="linkish" type="button" id="sgHelp">Which files work best?</button>`;
  }else{
    h+=`<div class="song-list">${list.map(s=>{
      const last=(s.runs||[]).filter(r=>r.full).slice(-1)[0],bits=[];
      if(s.xml||s.pdf)bits.push('Sheet music');if(s.tracks.length)bits.push(s.tracks.length+(s.tracks.length===1?' track':' tracks'));
      return `<button class="song-card" type="button" data-song="${sgEsc(s.id)}"><span class="song-ico">${ico('note')}</span><span class="song-meta"><b>${sgEsc(s.title)}</b><span>${sgEsc(partWord(s))} · ${bits.join(' · ')||'No files yet'}</span></span><span class="song-score ${last?'':'new'}">${last?Math.round(last.score*100)+'%':'New'}</span></button>`;}).join('')}</div>
      <button class="linkish" type="button" id="sgHelp">Which files work best?</button>`;
  }
  h+=`<p class="sg-foot">${ico('headphones')}<span>Songs and their files stay on this device. Wear headphones when you sing along, so the mic hears you and not the track.</span></p>`;
  viewEl.innerHTML=h;
  $('#sgAdd').onclick=addSongSheet;
  const hb=$('#sgHelp');if(hb)hb.onclick=helpSheet;
  $$('[data-song]',viewEl).forEach(b=>b.onclick=()=>{SG.open=b.dataset.song;renderSongs();window.scrollTo({top:0});});
}
function helpSheet(){
  openSheet(`<h2>Which files work best?</h2>
    <div class="sg-help">
      <p><b>PDF exported from notation software</b> is the best choice, and it’s what most choruses send. The app reads every note straight from the file, on your device, and your own page scrolls along while you sing.</p>
      <p><b>Scanned PDF</b> (a photo or photocopy). The app has to work the notes out from a picture on Ring Theory’s server, and it gets some wrong. With your part’s predominant track it can correct most of them. Ask for the original PDF if you can.</p>
      <p><b>MusicXML</b> (.musicxml, .mxl) works too. Finale, Sibelius, Dorico and MuseScore all export it.</p>
      <p><b>Learning tracks.</b> Your part’s predominant track is the best reference: the app lines the sheet music up with it, note by note. Part-missing tracks are great for testing yourself once you know the notes.</p>
      <p><b>Headphones.</b> Wear them while you sing, so the mic hears you and not the track.</p>
    </div>
    <button class="btn btn-primary btn-block" type="button" data-close>Got it</button>`);
}
function filePicker(sel,{multiple=false,accept=''}={}){
  $$('.sg-file-input').forEach(x=>x.remove());
  return new Promise(res=>{const i=document.createElement('input');i.type='file';i.className='sg-file-input';if(accept)i.accept=accept;i.multiple=multiple;i.style.display='none';document.body.append(i);
    i.onchange=()=>{const f=[...(i.files||[])];i.remove();res(f);};i.click();});
}
function addSongSheet(){
  let sheet=null,tracks=[];
  openSheet(`<h2>Add a song</h2>
    <label class="field">Song title<input type="text" id="sgTitle" autocomplete="off" maxlength="90" placeholder="Song title"></label>
    <div class="sg-pick"><div><b>Sheet music</b><span>The PDF your chorus sent, or MusicXML</span><em id="sgSheetName">None chosen</em></div><button class="btn btn-small btn-ghost" type="button" id="sgPickSheet">Choose</button></div>
    <div class="sg-pick"><div><b>Learning tracks</b><span>MP3, M4A or WAV. Include your part’s predominant track.</span><em id="sgTrackNames">None chosen</em></div><button class="btn btn-small btn-ghost" type="button" id="sgPickTracks">Choose</button></div>
    <p class="auth-msg err" id="sgErr"></p>
    <button class="btn btn-primary btn-block" type="button" id="sgSave">Add song</button>
    <button class="btn btn-ghost btn-block" type="button" data-close>Cancel</button>`,body=>{
    const title=$('#sgTitle',body),guess=n=>{if(!title.value.trim()){const t=titleFromName(n);if(t)title.value=t;}};
    $('#sgPickSheet',body).onclick=async()=>{const f=await filePicker('sheet');if(!f.length)return;sheet=f[0];$('#sgSheetName').textContent=sheet.name;guess(sheet.name);};
    $('#sgPickTracks',body).onclick=async()=>{const f=await filePicker('tracks',{multiple:true,accept:'audio/*,.mp3,.m4a,.wav,.aac'});if(!f.length)return;tracks=f;$('#sgTrackNames').textContent=f.map(x=>x.name).join(', ');guess(f[0].name);};
    $('#sgSave',body).onclick=async()=>{
      if(!sheet&&!tracks.length){$('#sgErr').textContent='Choose the sheet music, a learning track, or both.';return;}
      const song={id:sgUid(),title:title.value.trim(),created:Date.now(),updated:Date.now(),part:PART_NAME[S.part]?S.part:'lead',xml:null,pdf:null,tracks:[],runs:[],prefs:{},best:null};
      const st=busySheet('Adding your song');
      try{await importInto(song,{sheet,tracks},st.set);closeSheet();SG.open=song.id;TAB='songs';renderView();window.scrollTo({top:0});if(!afterImportCheck(song))AE.sparkle&&AE.sparkle();}
      catch(e){console.error(e);await songDel(song.id).catch(()=>{});for(const t of song.tracks)await fileDel(t.fileId).catch(()=>{});if(song.pdf)await fileDel(song.pdf.fileId).catch(()=>{});if(song.xml)await fileDel(song.xml.fileId).catch(()=>{});
        openSheet(`<h2>That didn’t work</h2><p>${sgEsc(sgMsg(e))}</p><button class="btn btn-primary btn-block" type="button" id="sgRetry">Try again</button><button class="btn btn-ghost btn-block" type="button" data-close>Close</button>`,b=>{$('#sgRetry',b).onclick=addSongSheet;});}
    };
  });
}

/* ---------- song page ---------- */
function secLabels(song,run){
  const sc=song.xml&&song.xml.score;
  if(run.tgt==='score'&&sc)return sc.meas.map(m=>m.num);
  return run.secs.map((_,i)=>'P'+(i+1));
}
const MM_ST=v=>v<0?'none':v>=80?'good':v>=55?'ok':'work';
function mapHTML(items){
  return `<div class="mmap">${items.map((it,i)=>`<button type="button" class="mm mm-${it.st}" data-sec="${i}" aria-label="${sgEsc(it.aria)}"><span>${sgEsc(it.label)}</span></button>`).join('')}</div>
    <div class="mm-legend"><span><i class="mm-good"></i>In tune</span><span><i class="mm-ok"></i>Close</span><span><i class="mm-work"></i>Off</span><span><i class="mm-miss"></i>Missed</span></div>`;
}
const SPOT_NAME={flat:'Flat notes',sharp:'Sharp notes',late:'Late entrances',wrong:'Different notes',miss:'Missed notes'};
function spotText(sp){
  const e=sp.err!=null&&(sp.main==='flat'||sp.main==='sharp')?` (${sp.err>0?'+':'−'}${Math.abs(Math.round(sp.err))}¢)`:'';
  return `${SPOT_NAME[sp.main]||'Trouble'}${e}. ${RUN_TIPS[sp.main]||''}`;
}
function rangeLabel(labels,a,b,phr){
  const w=phr?'Phrase':'Bar';const L=i=>phr?String(i+1):labels[i];
  return a===b?`${w} ${L(a)}`:`${w}s ${L(a)}–${L(b)}`;
}
function trackLabel(s,t){
  if(!t.part)return t.name;
  const lab=`${PART_NAME[t.part]} ${KIND_NAME[t.kind].toLowerCase()}`;
  return s.tracks.filter(x=>x.part===t.part&&x.kind===t.kind).length>1?`${lab} (${t.name})`:lab;
}
function renderSongPage(s){
  const sc=s.xml&&s.xml.score,li=myLine(s),pref=s.prefs||(s.prefs={});
  const src=srcOf(s),plan=planOf(s,src),synth=plan.mode==='synth';
  const tempo=tempoOf(s,plan);
  const partOpts=Object.entries(PART_NAME),curPart=myLabel(s),how=lineHow(s);
  const lineBtn=sc?`<div class="sg-row"><span class="sg-k">Your line in the chart</span><button class="sg-linebtn ${li<0?'need':''}" type="button" id="sgLine">${li<0?'Pick your line':sgEsc(sc.lines[li].name)+(how==='matched'?' · matched to your track':how==='picked'&&sc.lines[li].label!==curPart?' · your pick':'')}${ico('chev')}</button></div>`:'';
  const bad=scoreIssues(s,['bad','warn']);
  const runs=(s.runs||[]),last=runs.filter(r=>r.full).slice(-1)[0]||runs.slice(-1)[0];
  const sub=[sc&&sc.arranger?'Arr. '+sc.arranger:null,sc?`${sc.lines.length} parts · ${new Set(sc.meas.map(m=>m.k)).size} bars`:null].filter(Boolean).join(' · ');
  let h=`<button class="sg-back" type="button" id="sgBack">${ico('chev')}All songs</button>
    <h2 class="view-title sg-title"><button type="button" id="sgRename" aria-label="Rename song">${sgEsc(s.title)}</button></h2>${sub?`<p class="view-sub">${sgEsc(sub)}</p>`:'<p class="view-sub"></p>'}
    <section class="sg-card sg-sing" aria-label="Sing along">
      <div class="sg-row"><span class="sg-k">Your part</span><div class="seg-ctl" id="sgPart">${partOpts.map(([k,n])=>`<button type="button" data-part="${sgEsc(k)}" aria-pressed="${k===curPart}">${sgEsc(n)}</button>`).join('')}</div></div>
      ${lineBtn}
      <div class="sg-row"><span class="sg-k">Sing with</span><select class="sg-select" id="sgSrc">${s.tracks.map(t=>`<option value="${sgEsc(t.id)}" ${t.id===src?'selected':''}>${sgEsc(trackLabel(s,t))}</option>`).join('')}${sc?`<option value="synth" ${src==='synth'?'selected':''}>Synth from the sheet music</option>`:''}${!s.tracks.length&&!sc?'<option>Nothing to sing with yet</option>':''}</select></div>
      ${synth?`<div class="sg-row"><span class="sg-k">Your part in the mix</span><div class="seg-ctl" id="sgMine">${[['loud','Out front'],['normal','Blended'],['off','Left out']].map(([k,n])=>`<button type="button" data-mine="${k}" aria-pressed="${(pref.mine||'loud')===k}">${n}</button>`).join('')}</div></div>`:''}
      ${plan.mode==='none'||!plan.target?'':speedHTML(tempo,speedOf(pref))}
      <p class="sg-plan">${sgEsc(planText(s,plan))}</p>
      ${plan.needLine?`<button class="btn btn-primary btn-block" type="button" id="sgGo">${ico('note')}Pick your line</button>`:`<button class="btn btn-primary btn-block" type="button" id="sgGo" ${plan.mode==='none'||!plan.target?'disabled':''}>${ico('play')}Sing the whole song</button>`}
    </section>`;
  if(last){
    const labels=secLabels(s,last),phr=last.tgt==='ref',okLoop=last.tgt===plan.target&&(last.line==null||last.line===li)&&(last.tgt!=='score'||!sc||last.secs.length===sc.meas.length);
    const items=last.secs.map((v,i)=>({label:labels[i]||String(i+1),st:last.st&&last.st[i]?last.st[i]:MM_ST(v),aria:`${phr?'Phrase':'Bar'} ${labels[i]}: ${v<0?'not sung':v+'%'}`}));
    const fulls=runs.filter(r=>r.full).slice(-8);
    h+=`<section class="sg-card"><div class="sg-head"><p class="eyebrow">${last.full?'Last run':'Last session'} · ${new Date(last.ts).toLocaleDateString(undefined,{month:'short',day:'numeric'})}</p><b class="sg-pct">${Math.round(last.score*100)}%</b></div>
      ${mapHTML(items)}
      ${last.spots&&last.spots.length?`<ul class="sg-spots">${last.spots.map(sp=>`<li class="sg-spot"><div style="min-width:0"><b>${sgEsc(rangeLabel(labels,sp.a,sp.b,phr))}</b><span>${sgEsc(spotText(sp))}</span></div>${okLoop?`<button class="btn btn-small btn-brass" type="button" data-loop="${sp.a},${sp.b}">${ico('loop')}Loop</button>`:''}</li>`).join('')}</ul>`:''}
      ${fulls.length>1?`<div class="sg-trend" aria-label="Recent full runs">${fulls.map(r=>`<i style="height:${Math.max(6,Math.round(r.score*100))}%" title="${Math.round(r.score*100)}%"></i>`).join('')}<span>Best ${Math.round((s.best||0)*100)}% · ${runs.filter(r=>r.full).length} full runs</span></div>`:''}
    </section>`;
  }
  h+=`<section class="sg-card"><p class="eyebrow">Sheet music</p>
      ${s.pdf?`<div class="sg-file"><span class="sg-fico">PDF</span><div style="min-width:0"><b>${sgEsc(s.pdf.name)}</b><span>${s.pdf.kind==='notes'?(sc&&sc.read==='page'?'Notes read straight from the page':'For reading along'):s.pdf.kind==='scan'?'A scan: a picture of the page':'For reading along'}</span></div><span class="sg-fbtns"><button class="btn btn-small btn-ghost" type="button" id="sgPdf">Open</button><button class="icon-btn" type="button" data-rm="pdf" aria-label="Remove the PDF">${ico('trash')}</button></span></div>`:''}
      ${sc&&sc.read==='page'?`<p class="sg-note sg-read">${ico('check')}<span>${new Set(sc.meas.map(m=>m.k)).size} bars, ${sc.lines.map(l=>sgEsc(l.name)).join(', ')}. ${sc.doubts?'':'Every bar adds up.'}</span></p>`:sc?`<div class="sg-file"><span class="sg-fico xml">XML</span><div style="min-width:0"><b>${sgEsc(s.xml.name)}</b><span>${sc.lines.map(l=>sgEsc(l.name)).join(', ')}</span></div><span class="sg-fbtns"><button class="icon-btn" type="button" data-rm="xml" aria-label="Remove the MusicXML">${ico('trash')}</button></span></div>`:''}
        ${sc&&bad.length?`<button class="sg-warnbtn ${bad.some(x=>x.lv==='bad')?'bad':''}" type="button" id="sgIssues"><b>${bad.some(x=>x.lv==='bad')?sc.read==='page'?'This chart has problems':'This file has problems':sc.read==='page'?'Check these bars':'Check this file'}</b><span>${sgEsc(bad[0].text.split('. ')[0])}. Tap for details.</span></button>`:''}
      ${spotsBlock(s)}
      ${convertBlock(s)}
      ${!sc&&!(s.pdf&&converterUrl())?`<p class="sg-note">Add your chart’s PDF for bar-by-bar feedback and a synth that plays any part. <button class="linkish" type="button" id="sgHelp2">Which files work best?</button></p>`:''}
      <button class="btn btn-small btn-ghost" type="button" id="sgAddSheet">${ico('plus')}${s.pdf||sc?'Add or replace':'Add sheet music'}</button>
    </section>
    <section class="sg-card"><p class="eyebrow">Learning tracks</p>
      ${s.tracks.length?`<ul class="sg-tracks">${s.tracks.map(t=>`<li class="sg-track"><button class="icon-btn sg-prev" type="button" data-prev="${sgEsc(t.id)}" aria-label="Play ${sgEsc(t.name)}">${ico(SG.preview&&SG.preview.id===t.id?'pause':'play')}</button><button class="sg-tmeta" type="button" data-edit="${sgEsc(t.id)}"><b>${sgEsc(t.name)}</b><span>${t.part?PART_NAME[t.part]:'Part not set'} · ${KIND_NAME[t.kind]||'Track'}${t.dur?' · '+mmss(t.dur):''}</span></button></li>`).join('')}</ul>`:'<p class="sg-note">No tracks yet.</p>'}
      <button class="btn btn-small btn-ghost" type="button" id="sgAddTracks">${ico('plus')}Add tracks</button>
    </section>
    <button class="btn btn-ghost btn-block sg-del" type="button" id="sgDelete">${ico('trash')}Delete song</button>`;
  viewEl.innerHTML=h;
  $('#sgBack').onclick=()=>{songPreviewStop();SG.open=null;renderSongs();window.scrollTo({top:0});};
  $('#sgRename').onclick=()=>renameSheet(s);
  $$('[data-part]',viewEl).forEach(b=>b.onclick=async()=>{s.part=b.dataset.part;s.line=null;s.prefs.src=null;await songPut(s);renderSongPage(s);if(sc&&!sc.lines.some(l=>l.label===s.part)&&refTrack(s)){try{const r=refTrack(s);if(!r.ct)return;await ensureSuggest(s);if(SG.cur===s&&TAB==='songs')renderSongPage(s);}catch(e){}}});
  const lb=$('#sgLine');if(lb)lb.onclick=()=>linePicker(s);
  const ib=$('#sgIssues');if(ib)ib.onclick=()=>issuesSheet(s);
  $$('[data-rm]',viewEl).forEach(b=>b.onclick=()=>removeSheet(s,b.dataset.rm));
  $('#sgSrc').onchange=async e=>{s.prefs.src=e.target.value;await songPut(s);renderSongPage(s);};
  $$('[data-mine]',viewEl).forEach(b=>b.onclick=async()=>{s.prefs.mine=b.dataset.mine;await songPut(s);renderSongPage(s);});
  bindSpeed(viewEl,tempo,speedOf(pref),v=>{s.prefs.speed=v;songPut(s).catch(()=>{});});
  $('#sgGo').onclick=()=>{if(plan.needLine){linePicker(s);return;}songPreviewStop();startSongRun(s.id);};
  $$('[data-loop]',viewEl).forEach(b=>b.onclick=()=>{songPreviewStop();const [a,c]=b.dataset.loop.split(',').map(Number);startSongRun(s.id,{loop:[a,c]});});
  const pb=$('#sgPdf');if(pb)pb.onclick=()=>{songPreviewStop();openPdfViewer(s);};
  const up=$('#sgUsePdf');if(up)up.onclick=async()=>{up.disabled=true;try{const f=await fileGet(s.pdf.fileId);await useOwnPdf(s,f.data,true);await songPut(s);}catch(e){console.error(e);toast('That didn’t work','Check your connection and try again');}renderSongs();};
  const ck=$('#sgSpots');if(ck)ck.onclick=()=>spotsSheet(s);
  const cv=$('#sgConvert');if(cv)cv.onclick=()=>{if(convertActive(s))convertSheet(s);else startConvert(s);};
  if(convertActive(s)&&!CONV.polls[s.id])pollConvert(s.id,true);
  const h2=$('#sgHelp2');if(h2)h2.onclick=helpSheet;
  $('#sgAddSheet').onclick=async()=>{const f=await filePicker('sheet');if(f.length)addFiles(s,{sheet:f[0],tracks:[]});};
  $('#sgAddTracks').onclick=async()=>{const f=await filePicker('tracks',{multiple:true,accept:'audio/*,.mp3,.m4a,.wav,.aac'});if(f.length)addFiles(s,{sheet:null,tracks:f});};
  $$('[data-prev]',viewEl).forEach(b=>b.onclick=()=>songPreview(s,b.dataset.prev));
  $$('[data-edit]',viewEl).forEach(b=>b.onclick=()=>trackSheet(s,s.tracks.find(t=>t.id===b.dataset.edit)));
  $('#sgDelete').onclick=()=>deleteSheet(s);
}
/* ---------- PDF → MusicXML on Ring Theory's converter (Audiveris in Cloudflare Containers) ---------- */
const CONV={polls:{},state:{}};
const converterUrl=()=>((window.RT_CONFIG||{}).converterUrl||'').replace(/\/$/,'');
// The converter keeps finished results for a day, so a job started then is still worth asking about.
const convertActive=s=>!!(s.convertJob&&Date.now()-s.convertJob.ts<24*60*60*1000);
function convertBlock(s){
  if(s.pdf&&s.pdf.kind==='notes'&&!convertActive(s))return s.xml&&s.xml.score&&s.xml.score.read==='file'?`<button class="sg-convert" type="button" id="sgUsePdf"><b>Use the notes from the PDF instead</b><span>They’re read straight from the page, and the page scrolls along while you sing. Replaces the MusicXML above.</span></button>`:'';
  if(!s.pdf||!converterUrl())return '';
  const sc=s.xml&&s.xml.score,st=CONV.state[s.id];
  if(convertActive(s))return `<button class="sg-convert busy" type="button" id="sgConvert"><b>Converting the PDF…</b><span>${sgEsc(st&&st.text||'Working on it')}. Tap to see progress.</span></button>`;
  const scan=s.pdf.kind==='scan';
  return `<button class="sg-convert" type="button" id="sgConvert"><b>${sc?'Read the PDF again':scan?'Read the notes from this scan':'Read the notes from this PDF'}</b><span>${sc?'Replaces the notes above.':'Unlocks bar-by-bar feedback and the synth.'} ${scan?'This PDF is a picture, so it’s':'It’s'} read on Ring Theory’s server, about 20 seconds a page. Expect some wrong notes.</span></button>`;
}
async function convToken(){
  if(!CLOUD.client||!CLOUD.user)return null;
  try{const {data}=await CLOUD.client.auth.getSession();return data&&data.session?data.session.access_token:null;}catch(e){return null;}
}
async function convFetch(path,init={}){
  const token=await convToken();if(!token)throw sgErr('Sign in to convert sheet music.');
  let res;
  try{res=await fetch(converterUrl()+path,Object.assign({},init,{headers:Object.assign({Authorization:'Bearer '+token},init.headers||{})}));}
  catch(e){throw sgErr('Couldn’t reach the converter. Check your connection, or it may not be set up yet.');}
  if(!res.ok){let msg='';try{msg=(await res.json()).error;}catch(e){}const err=sgErr(msg||`The converter answered with an error (${res.status}).`);err.status=res.status;throw err;}
  return res;
}
async function startConvert(s){
  if(!CLOUD.user){
    openSheet(`<h2>Sign in to convert</h2><p>Converting runs Audiveris, an open-source sheet music reader, on Ring Theory’s server. Signing in keeps it to singers with an account.</p><button class="btn btn-primary btn-block" type="button" id="cvSignIn">Sign in</button><button class="btn btn-ghost btn-block" type="button" data-close>Not now</button>`,b=>{$('#cvSignIn',b).onclick=()=>{closeSheet();setTimeout(openSignIn,250);};});
    return;
  }
  CONV.state[s.id]={text:'Uploading the PDF',p:0};convertSheet(s);
  try{
    const f=await fileGet(s.pdf.fileId);if(!f)throw sgErr('The PDF is missing from this song. Add it again.');
    const res=await convFetch('/jobs',{method:'POST',headers:{'Content-Type':'application/pdf'},body:f.data});
    const job=await res.json();
    const fresh=await songGet(s.id)||s;fresh.convertJob={id:job.id,ts:Date.now(),name:s.pdf.name};await songPut(fresh);s.convertJob=fresh.convertJob;
    pollConvert(s.id);
  }catch(e){console.error(e);CONV.state[s.id]=null;convertFailed(s,e);}
}
function convertSheet(s){
  const st=CONV.state[s.id]||{text:'Working on it',p:0};
  openSheet(`<h2>Reading your PDF</h2><p class="sg-busy-text" id="cvText">${sgEsc(st.text)}…</p><div class="holdbar big"><i id="cvBar" style="width:${Math.round((st.p||0)*100)}%"></i></div>
    <p class="sg-note">Audiveris, an open-source sheet music reader, is reading your chart on Ring Theory’s server. It takes about 20 seconds a page. You can close this: it keeps going and the notes are added to the song when it’s done.</p>
    <button class="btn btn-ghost btn-block" type="button" data-close>Hide</button>`);
}
function convUpdate(id,text,p){
  CONV.state[id]={text,p};
  const t=$('#cvText'),b=$('#cvBar');if(t)t.textContent=text+'…';if(b)b.style.width=Math.round(clamp01(p)*100)+'%';
}
async function pollConvert(id,quiet){
  if(CONV.polls[id])return;CONV.polls[id]=true;
  const stop=()=>{delete CONV.polls[id];};
  try{
    for(let i=0;i<1000;i++){
      const s=await songGet(id);if(!s||!s.convertJob){stop();return;}
      if(!convertActive(s)){s.convertJob=null;await songPut(s);stop();return;}
      let st;
      try{st=await (await convFetch(`/jobs/${s.convertJob.id}`)).json();}
      catch(e){if(e.status===404||e.status===401){s.convertJob=null;await songPut(s);stop();CONV.state[id]=null;if(!quiet)convertFailed(s,e);if(SG.open===id&&TAB==='songs')renderSongs();return;}await new Promise(r=>setTimeout(r,4000));continue;}
      if(st.state==='queued')convUpdate(id,st.queue>1?`Waiting for another chart to finish (${st.queue-1} ahead)`:'Starting the converter',.02);
      else if(st.state==='running')convUpdate(id,st.pages?`Page ${Math.max(1,st.page)} of ${st.pages}${st.step?': '+st.step:''}`:'Opening the PDF',Math.max(.04,st.progress||0));
      else if(st.state==='error'){s.convertJob=null;await songPut(s);stop();CONV.state[id]=null;convertFailed(s,sgErr(convertErrorText(st)));if(SG.open===id&&TAB==='songs')renderSongs();return;}
      else if(st.state==='done'){
        convUpdate(id,'Adding the MusicXML to your song',1);
        const buf=await (await convFetch(`/jobs/${s.convertJob.id}/result`)).arrayBuffer();
        const name=s.convertJob.name.replace(/\.pdf$/i,'')+' (converted).mxl';
        s.convertJob=null;
        await importInto(s,{sheet:{name,arrayBuffer:async()=>buf},tracks:[]},()=>{});
        stop();CONV.state[id]=null;
        if(!sheetEl.hidden&&$('#cvText'))closeSheet();
        const sc=s.xml&&s.xml.score;
        toast('Sheet music converted',sc?`${sc.lines.length} parts · ${new Set(sc.meas.map(m=>m.k)).size} bars`:'');
        if(SG.open===id&&TAB==='songs'){renderSongs();}
        setTimeout(()=>{if(SG.open===id&&TAB==='songs')afterImportCheck(s);},400);
        return;
      }
      if(SG.open===id&&TAB==='songs'){const b=$('#sgConvert span');if(b&&CONV.state[id])b.textContent=CONV.state[id].text+'. Tap to see progress.';}
      await new Promise(r=>setTimeout(r,2000));
    }
  }catch(e){console.error(e);const s=await songGet(id).catch(()=>null);if(s){s.convertJob=null;await songPut(s);}CONV.state[id]=null;if(!quiet&&s)convertFailed(s,e);}
  stop();
}
// Whose problem it was decides what the singer can do about it.
function convertErrorText(st){
  const why=st.error||'unknown error';
  if(st.kind==='server')return `The converter hit a problem on Ring Theory’s side, not with your PDF (${why}). Try again later.`;
  if(st.kind==='timeout')return 'This chart took too long to convert (over 15 minutes). Try a PDF with fewer pages, or split it.';
  return `Audiveris couldn’t read this PDF (${why}). Scanned or handwritten charts are harder; an exported PDF works best.`;
}
function convertFailed(s,e){
  openSheet(`<h2>The conversion didn’t work</h2><p>${sgEsc(e&&e.user||'Something went wrong while converting. Try again in a minute.')}</p><button class="btn btn-primary btn-block" type="button" data-close>OK</button>`);
  if(SG.open===s.id&&TAB==='songs')renderSongs();
}
function afterImportCheck(s){
  if(!(s.xml&&scoreIssues(s,['bad','warn']).length))return false;
  setTimeout(()=>issuesSheet(s,true),250);return true;
}
/* places where the page and the part's own track disagree */
function spotTrack(s){const r=refTrack(s);return r&&r.align&&r.align.ok&&r.spots&&r.spots.length&&s.xml&&String(r.align.key).startsWith(s.xml.fileId+'|')?r:null;}
function spotsBlock(s){
  const sc=s.xml&&s.xml.score,r=sc&&spotTrack(s);if(!r)return '';
  const scan=sc.read==='scan',n=r.spots.length,open=r.spots.filter(x=>!x.mine).length;
  if(!scan&&!open)return `<button class="linkish" type="button" id="sgSpots">${n} note${n>1?'s':''} where the page and your track differ</button>`;
  return `<button class="sg-warnbtn" type="button" id="sgSpots"><b>${scan?`${n} note${n>1?'s':''} fixed from your track`:`${open} note${open>1?'s':''} to check`}</b><span>${scan?'The scan read them differently from what your track sings.':'The page says one thing and your track sings another.'} Tap to choose.</span></button>`;
}
function spotsSheet(s){
  const r=spotTrack(s);if(!r)return;const list=r.spots.slice(0,40);
  const draw=()=>openSheet(`<h2>${s.xml.score.read==='scan'?'Notes fixed from your track':'Page or track?'}</h2><p>Here your predominant track clearly sings a different note from the sheet music. Pick the one to practise.</p>
    <ul class="sg-spots sg-diffs">${list.map((x,i)=>`<li class="sg-spot"><div style="min-width:0"><b>Bar ${sgEsc(x.num)}${x.ly?` · “${sgEsc(x.ly.replace(/-$/,''))}”`:''}</b></div>
      <button class="icon-btn" type="button" data-hear="${i}" aria-label="Hear bar ${sgEsc(x.num)} on the track">${ico('play')}</button>
      <div class="seg-ctl"><button type="button" data-pick="${i},page" aria-pressed="${x.pick==='page'}">Page: ${x.add||x.page==null?'no change':noteFull({m:x.page,nm:x.nm})}</button><button type="button" data-pick="${i},track" aria-pressed="${x.pick==='track'}">Track: ${noteFull({m:x.sung})}</button></div></li>`).join('')}</ul>
    <button class="btn btn-primary btn-block" type="button" data-close>Done</button>`,b=>{
    $$('[data-pick]',b).forEach(k=>k.onclick=async()=>{const [i,v]=k.dataset.pick.split(','),x=list[+i];x.pick=v;x.mine=true;(s.picks=s.picks||{})[x.at]=v;
      $$(`[data-pick^="${i},"]`,b).forEach(y=>y.setAttribute('aria-pressed',y===k));await songPut(s);if(SG.cur===s&&TAB==='songs')renderSongPage(s);});
    $$('[data-hear]',b).forEach(k=>k.onclick=()=>hearSpot(s,r,list[+k.dataset.hear]));
  });
  songPreviewStop();draw();
}
async function hearSpot(s,t,x){
  songPreviewStop();const a=new Audio(),pv=SG.preview={id:'spot',a,url:null};
  try{const f=await fileGet(t.fileId);if(SG.preview!==pv)return;pv.url=URL.createObjectURL(new Blob([f.data],{type:f.type}));a.src=pv.url;
    a.ontimeupdate=()=>{if(a.currentTime>x.t1+1&&SG.preview===pv)songPreviewStop();};a.onloadedmetadata=()=>{a.currentTime=Math.max(0,x.t0-1.5);};await a.play();}catch(e){if(SG.preview===pv)songPreviewStop();}
}
function issuesSheet(s,fresh){
  const iss=scoreIssues(s),bad=iss.some(x=>x.lv==='bad'),hasOther=s.pdf||s.tracks.some(t=>t.kind==='pred'),page=s.xml.score.read==='page',w=page?'chart':'MusicXML';
  openSheet(`<h2>${bad?`This ${w} has problems`:fresh?`A few things about this ${w}`:`About this ${w}`}</h2>
    ${bad?'<p>It looks like the conversion went wrong somewhere, so bar-by-bar feedback won’t be reliable with this file.</p>':''}
    <ul class="sg-issues">${iss.map(x=>`<li class="${x.lv}">${sgEsc(x.text)}</li>`).join('')}</ul>
    ${bad&&hasOther?'<p class="sg-note">Without it, you can still sing with your PDF and learning tracks: your notes come from your predominant track, phrase by phrase.</p>':''}
    ${page&&!bad?'':`<button class="btn ${bad?'btn-primary':'btn-ghost'} btn-block" type="button" id="isRemove">${ico('trash')}Remove ${page?'these notes':'the MusicXML'}</button>`}
    <button class="btn ${bad?'btn-ghost':'btn-primary'} btn-block" type="button" data-close>${page&&!bad?'Got it':'Keep it'}</button>`,b=>{const r=$('#isRemove',b);if(r)r.onclick=()=>removeSheet(s,'xml',true);});
}
function removeSheet(s,kind,now){
  const go=async()=>{
    if(s.xml&&(kind==='xml'||(s.xml.score&&s.xml.score.read==='page'))){await fileDel(s.xml.fileId).catch(()=>{});s.xml=null;s.line=null;s.picks=null;s.tracks.forEach(t=>{t.align=null;t.spots=null;});if(s.prefs&&s.prefs.src==='synth')s.prefs.src=null;}
    if(kind==='pdf'&&s.pdf){await fileDel(s.pdf.fileId).catch(()=>{});s.pdf=null;}
    await songPut(s);closeSheet();renderSongs();
  };
  if(now)return go();
  openSheet(`<h2>Remove the ${kind==='xml'?'MusicXML':'PDF'}?</h2><p>${kind==='xml'?'Your learning tracks and results stay. Without MusicXML, feedback comes from your predominant track, phrase by phrase.':'Your other files and results stay.'}</p><button class="btn btn-bad btn-block" type="button" id="rmYes">Remove it</button><button class="btn btn-ghost btn-block" type="button" data-close>Keep it</button>`,b=>{$('#rmYes',b).onclick=go;});
}
/* which line of the chart is yours */
function sparkSVG(l){
  const ns=l.notes,s0=ns[0].s0,span=30,lo=l.lo-1,hi=l.hi+1,W=220,H=40;
  let d='';for(const n of ns){if(n.s0-s0>span)break;const x0=(n.s0-s0)/span*W,x1=Math.min(W,(n.s1-s0)/span*W),y=H-2-(n.m-lo)/(hi-lo)*(H-4);d+=`M${x0.toFixed(1)} ${y.toFixed(1)}H${Math.max(x0+1.5,x1-1).toFixed(1)}`;}
  return `<svg class="ln-spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"><path d="${d}"/></svg>`;
}
function previewLine(sc,i){
  const c=AE.ensure();if(!c)return;AE.stopAll();
  const l=sc.lines[i],s0=l.notes[0].s0,t0=c.currentTime+.06;
  for(const n of l.notes){if(n.s0-s0>9)break;AE.voice(mtof(n.m),t0+(n.s0-s0),Math.max(.08,n.s1-n.s0-.04),.2);}
}
function linePicker(s){
  const sc=s.xml&&s.xml.score;if(!sc)return;
  const lb=myLabel(s),ref=refTrack(s),sg=s.xml.suggest&&s.xml.suggest.part===lb?s.xml.suggest.list:null,cur=myLine(s);
  const best=sg&&sg[0]&&sg[0].own>=.5?sg[0].i:-1;
  openSheet(`<h2>Which line is yours?</h2>
    <p>Pick the line you sing as ${PART_NAME[lb]}. Tap ${ico('play')} to hear the start of a line.</p>
    <div class="ln-list">${sc.lines.map((l,i)=>`<div class="ln-card"><button class="ln-pick" type="button" data-line="${i}" aria-pressed="${i===cur}">
      <span class="ln-top"><b>${sgEsc(l.name)}</b>${i===best?`<em class="ln-badge">Matches your ${PART_NAME[lb].toLowerCase()} track</em>`:l.label===lb?`<em class="ln-badge soft">Labelled ${PART_NAME[lb]}</em>`:''}</span>
      ${sparkSVG(l)}<span class="ln-meta">${noteName(l.lo)}–${noteName(l.hi)} · ${l.notes.length} notes</span></button>
      <button class="icon-btn ln-play" type="button" data-play="${i}" aria-label="Hear ${sgEsc(l.name)}">${ico('play')}</button></div>`).join('')}</div>
    <p class="sg-note" id="lnStatus">${ref&&!sg&&!sc.lines.some(l=>l.label===lb)?'Checking your predominant track for the closest match…':''}</p>
    <button class="btn btn-ghost btn-block" type="button" data-close>Close</button>`,b=>{
    $$('[data-line]',b).forEach(x=>x.onclick=async()=>{AE.stopAll();const i=+x.dataset.line;s.line=sc.lines[i].label===lb?null:i;await songPut(s);closeSheet();renderSongs();});
    $$('[data-play]',b).forEach(x=>x.onclick=()=>previewLine(sc,+x.dataset.play));
  });
  if(ref&&!sg&&!sc.lines.some(l=>l.label===lb)){
    (async()=>{try{await ensureContour(s,ref,(t,p)=>{const e=$('#lnStatus');if(e)e.textContent=`Listening to your predominant track · ${Math.round((p||0)*100)}%`;});await ensureSuggest(s);if($('#lnStatus'))linePicker(s);}catch(e){const st=$('#lnStatus');if(st)st.textContent='';}})();
  }
}
async function addFiles(s,files){
  const st=busySheet('Adding files');
  try{await importInto(s,files,st.set);closeSheet();renderSongs();if(files.sheet)afterImportCheck(s);}
  catch(e){console.error(e);openSheet(`<h2>That didn’t work</h2><p>${sgEsc(sgMsg(e))}</p><button class="btn btn-primary btn-block" type="button" data-close>Close</button>`);renderSongs();}
}
function renameSheet(s){
  openSheet(`<h2>Rename song</h2><label class="field">Song title<input type="text" id="sgNewTitle" maxlength="90" value="${sgEsc(s.title)}"></label><button class="btn btn-primary btn-block" type="button" id="sgRen">Save</button><button class="btn btn-ghost btn-block" type="button" data-close>Cancel</button>`,b=>{
    $('#sgRen',b).onclick=async()=>{const v=$('#sgNewTitle',b).value.trim();if(v){s.title=v;await songPut(s);}closeSheet();renderSongs();};});
}
function deleteSheet(s){
  openSheet(`<h2>Delete “${sgEsc(s.title)}”?</h2><p>This removes the song, its sheet music, tracks and results from this device.</p><button class="btn btn-bad btn-block" type="button" id="sgDelYes">Delete song</button><button class="btn btn-ghost btn-block" type="button" data-close>Keep it</button>`,b=>{
    $('#sgDelYes',b).onclick=async()=>{songPreviewStop();for(const t of s.tracks)await fileDel(t.fileId).catch(()=>{});if(s.pdf)await fileDel(s.pdf.fileId).catch(()=>{});if(s.xml)await fileDel(s.xml.fileId).catch(()=>{});await songDel(s.id);closeSheet();SG.open=null;renderSongs();};});
}
function trackSheet(s,t){
  if(!t)return;
  let part=t.part,kind=t.kind,chan=t.chan||'auto';
  const seg=(id,opts,cur)=>`<div class="seg-ctl" id="${id}">${opts.map(([k,n])=>`<button type="button" data-v="${k}" aria-pressed="${k===cur}">${n}</button>`).join('')}</div>`;
  openSheet(`<h2>Track settings</h2>
    <label class="field">Name<input type="text" id="trName" maxlength="90" value="${sgEsc(t.name)}"></label>
    <div class="sg-row col"><span class="sg-k">Part it features</span>${seg('trPart',[...Object.entries(PART_NAME),['','Not sure']],part||'')}</div>
    <div class="sg-row col"><span class="sg-k">Type</span>${seg('trKind',Object.entries(KIND_NAME),kind)}</div>
    <div class="sg-row col"><span class="sg-k">Listen to</span>${seg('trChan',[['auto','Auto'],['M','Both sides'],['L','Left'],['R','Right']],chan)}</div>
    <p class="sg-note">Some learning tracks put your part on one side. If the notes look wrong, try Left or Right.</p>
    <button class="btn btn-primary btn-block" type="button" id="trSave">Save</button>
    <button class="btn btn-ghost btn-block" type="button" id="trDel">${ico('trash')}Remove track</button>`,b=>{
    const bind=(id,fn)=>$$(`#${id} [data-v]`,b).forEach(x=>x.onclick=()=>{$$(`#${id} [data-v]`,b).forEach(y=>y.setAttribute('aria-pressed',y===x));fn(x.dataset.v);});
    bind('trPart',v=>part=v||null);bind('trKind',v=>kind=v);bind('trChan',v=>chan=v);
    $('#trSave',b).onclick=async()=>{
      const nm=$('#trName',b).value.trim();if(nm)t.name=nm;
      const redo=part!==t.part||chan!==(t.chan||'auto')||(kind==='pred')!==(t.kind==='pred');
      t.part=part;t.kind=kind;t.chan=chan;if(redo){t.ct=null;t.align=null;}else t.align=null;
      await songPut(s);closeSheet();renderSongs();};
    $('#trDel',b).onclick=async()=>{songPreviewStop();s.tracks=s.tracks.filter(x=>x!==t);if(s.prefs&&s.prefs.src===t.id)s.prefs.src=null;await fileDel(t.fileId).catch(()=>{});await songPut(s);closeSheet();renderSongs();};
  });
}
async function songPreview(s,id){
  if(SG.preview&&SG.preview.id===id){songPreviewStop();renderSongPage(s);return;}
  songPreviewStop();
  const t=s.tracks.find(x=>x.id===id);if(!t)return;
  const a=new Audio(),pv=SG.preview={id,a,url:null};
  try{const f=await fileGet(t.fileId);if(SG.preview!==pv)return;pv.url=URL.createObjectURL(new Blob([f.data],{type:f.type}));a.src=pv.url;a.onended=()=>{if(SG.preview===pv){songPreviewStop();if(SG.cur===s&&TAB==='songs')renderSongPage(s);}};await a.play();}
  catch(e){songPreviewStop();}
  if(SG.cur===s&&TAB==='songs'&&SG.open===s.id)renderSongPage(s);
}
function songPreviewStop(){const p=SG.preview;if(!p)return;SG.preview=null;try{p.a.pause();p.a.removeAttribute('src');p.a.load();}catch(e){}if(p.url)URL.revokeObjectURL(p.url);}

/* ---------- PDF sheet music (pdf.js, loaded on demand) ---------- */
const PDFJS_V='6.5.438';
function pdfLib(){
  if(!SG.pdfP){
    const base=`https://cdn.jsdelivr.net/npm/pdfjs-dist@${PDFJS_V}/legacy/build/`;
    SG.pdfP=import(base+'pdf.min.mjs').then(m=>{m.GlobalWorkerOptions.workerSrc=base+'pdf.worker.min.mjs';return m;});
    SG.pdfP.catch(()=>{SG.pdfP=null;});
  }
  return SG.pdfP;
}
const pdfOpts=()=>{const b=`https://cdn.jsdelivr.net/npm/pdfjs-dist@${PDFJS_V}/`;return {isEvalSupported:false,cMapUrl:b+'cmaps/',cMapPacked:true,standardFontDataUrl:b+'standard_fonts/',wasmUrl:b+'wasm/'};};
async function openPdf(fileId){
  const f=await fileGet(fileId);if(!f)throw sgErr('The PDF is missing from this song. Add it again.');
  const lib=await pdfLib();return lib.getDocument(Object.assign({data:new Uint8Array(f.data.slice(0))},pdfOpts())).promise;
}
/* A PDF exported from notation software holds every note, stem and rest as a drawing instruction, so its music can be read
   exactly, right here on the device (public/reader). A scan holds only a picture: that returns {kind:'scan'}. */
const READER_V=2;
async function readPdfNotes(buf){
  const [lib,rd]=await Promise.all([pdfLib(),import('./reader/index.js')]);
  let r;try{r=await rd.readVectorPdf(lib,new Uint8Array(buf.slice(0)),{options:pdfOpts()});}catch(e){console.error(e);return {kind:'unread'};}
  if(!r.ok)return {kind:r.reason==='no-vector-music'?'scan':'unread'};
  let score;try{score=parseMusicXML(r.xml);}catch(e){console.error(e);return {kind:'unread'};}
  // too many bars that don't add up means this chart's fonts or layout beat the reader
  if(new Set(r.doubts.map(d=>d[0])).size>r.bars*.3)return {kind:'unread'};
  return {kind:'notes',xml:r.xml,score};
}
/* put the notes read from the song's PDF in place of whatever a converter made of it; a MusicXML file the singer added stays */
async function useOwnPdf(song,buf,force){
  if(!song.pdf)return false;
  const r=await readPdfNotes(buf);song.pdf.kind=r.kind;song.pdf.rv=READER_V;
  const cur=song.xml&&song.xml.score;if(r.kind!=='notes'||(!force&&cur&&cur.read==='file'))return false;
  await setScore(song,{name:song.pdf.name.replace(/\.pdf$/i,'')+' (read from the PDF).musicxml',data:new TextEncoder().encode(r.xml).buffer,score:r.score});
  return true;
}
async function setScore(song,{name,data,score}){
  const old=song.xml&&song.xml.fileId,id=sgUid();
  await filePut({id,name,type:'application/vnd.recordare.musicxml',data});
  song.xml={fileId:id,name,score,suggest:null};song.line=null;song.picks=null;song.tracks.forEach(t=>{t.align=null;t.spots=null;});
  await fileDel(old);
}
async function renderPdf(host,fileId,zoom=1){
  const tok=host.dataset.tok=String((+host.dataset.tok||0)+1);
  host.innerHTML='<p class="sg-note">Loading sheet music…</p>';
  let f;
  try{
    f=await fileGet(fileId);
    const doc=await openPdf(fileId);
    if(host.dataset.tok!==tok)return;
    host.innerHTML='';
    const W=Math.max(260,host.clientWidth||340),dpr=Math.min(2.5,window.devicePixelRatio||1);
    for(let p=1;p<=doc.numPages;p++){
      if(host.dataset.tok!==tok||!document.body.contains(host))return;
      const page=await doc.getPage(p),vp0=page.getViewport({scale:1}),css=W*zoom,vp=page.getViewport({scale:css/vp0.width*dpr});
      const cv=el('canvas','pdf-page');cv.width=Math.round(vp.width);cv.height=Math.round(vp.height);cv.style.width=css+'px';cv.setAttribute('aria-label',`Page ${p} of ${doc.numPages}`);host.append(cv);
      await page.render({canvasContext:cv.getContext('2d'),viewport:vp}).promise;
    }
  }catch(e){
    console.error(e);if(host.dataset.tok!==tok)return;
    host.innerHTML='<p class="sg-note">The sheet music viewer didn’t load (it needs a connection the first time).</p>';
    if(f){const b=el('button','btn btn-small btn-ghost','Open the PDF');b.type='button';b.onclick=()=>{const u=URL.createObjectURL(new Blob([f.data],{type:'application/pdf'}));window.open(u,'_blank');setTimeout(()=>URL.revokeObjectURL(u),60000);};host.append(b);}
  }
}
function openPdfViewer(s){
  if(typeof vrCancel==='function')vrCancel();
  songCleanup();resetStageChrome(s.title);
  let zoom=1;
  $('#qbody').innerHTML=`<div class="pdfv"><div class="pdf-tools"><button class="icon-btn" type="button" id="pdfOut" aria-label="Zoom out">${ico('zoomout')}</button><span class="mono" id="pdfZoom">100%</span><button class="icon-btn" type="button" id="pdfIn" aria-label="Zoom in">${ico('zoomin')}</button></div><div class="pdf-host" id="pdfHost"></div></div>`;
  const host=$('#pdfHost'),set=z=>{zoom=Math.max(1,Math.min(3,z));$('#pdfZoom').textContent=Math.round(zoom*100)+'%';renderPdf(host,s.pdf.fileId,zoom);};
  $('#pdfOut').onclick=()=>set(zoom-.5);$('#pdfIn').onclick=()=>set(zoom+.5);
  renderPdf(host,s.pdf.fileId,1);
}

/* ---------- sing-along session ---------- */
let SP=null;
function songCleanup(){
  const sp=SP;if(!sp)return;SP=null;sp.dead=true;sp.tok++;
  cancelAnimationFrame(sp.raf);clearTimeout(sp.tmo);clearTimeout(sp.pillT);
  try{sp.player&&sp.player.destroy();}catch(e){}
  if(sp.onResize)window.removeEventListener('resize',sp.onResize);
}
function choiceScreen(html,btns){
  return new Promise(res=>{
    const body=$('#qbody');body.innerHTML=`<div class="perm">${html}<div class="res-actions" id="chBtns"></div></div>`;
    btns.forEach(([v,label,cls])=>{const b=el('button',`btn btn-block ${cls||'btn-ghost'}`,label);b.type='button';b.onclick=()=>res(v);$('#chBtns').append(b);});
  });
}
/* ---------- keeping the page and the sound together ---------- */
/* The audio clock moves in steps (big ones over Bluetooth), so it's read against the page's own clock and smoothed. */
const CLK={ctx:null,o:0};
function ctxNow(){
  const c=AE.ctx;if(c.state!=='running'){CLK.ctx=null;return c.currentTime;}
  const p=performance.now()/1000,o=c.currentTime-p;
  if(CLK.ctx!==c||Math.abs(o-CLK.o)>.3){CLK.ctx=c;CLK.o=o;}else CLK.o+=(o-CLK.o)*(o>CLK.o?.5:.01);
  return p+CLK.o;
}
/* What's scheduled now is heard a little later: a few hundredths of a second on a speaker or a wire, often 0.15 to 0.3 s on
   Bluetooth. The browser reports what it knows, and the timing check (kept apart for wire and Bluetooth) adds the rest. It
   belongs to this device and its headphones, so it isn't part of the progress that syncs. */
const HEAR=(()=>{try{return JSON.parse(localStorage.getItem('rt-sound-v1'))||{};}catch(e){return {};}})();
function sndSave(){try{localStorage.setItem('rt-sound-v1',JSON.stringify(HEAR));}catch(e){}}
const BT_LAG=.17;
function sndReported(){const c=AE.ctx,ok=v=>isFinite(v)&&v>0&&v<1.5?v:0;return c?ok(c.outputLatency)+ok(c.baseLatency):0;}
function sndDelay(){
  const bt=HEAR.out==='bt',r=sndReported(),ex=(HEAR.ex||{})[bt?'bt':'wire'];
  return Math.max(0,Math.min(.8,ex!=null?r+ex:bt?Math.max(r,BT_LAG):r));
}
/* the voice comes back through the mic this much after it's sung; learned from how your runs line up */
const voiceDelay=()=>HEAR.voice!=null?HEAR.voice:.05;
/* Tap along to clicks: how late the taps are is how late the sound is. */
function timingCheck(done){
  const c=AE.ensure();if(!c)return;AE.stopAll();
  const bt=HEAR.out==='bt',gap=.75,need=10,taps=[];let t0=0,tm=0,k=0,over=false;
  const end=()=>{over=true;clearInterval(tm);};
  openSheet(`<h2>Match the notes to your sound</h2><p id="tcText">${bt?'Put on your Bluetooth headphones.':'Use the speaker or wired headphones you sing with.'} You’ll hear steady clicks. Tap the button exactly with each one.</p>
    <button class="btn btn-primary btn-block tc-tap" type="button" id="tcTap">Start the clicks</button><button class="btn btn-ghost btn-block" type="button" id="tcClose">Not now</button>`);
  $$('[data-close]',sheetEl).forEach(x=>x.onclick=()=>{end();closeSheet();});
  $('#tcClose').onclick=()=>{end();closeSheet();};
  const b=$('#tcTap'),say=x=>{const e=$('#tcText');if(e)e.textContent=x;};
  const start=()=>{taps.length=0;k=0;t0=c.currentTime+.9;b.textContent='Tap';say('Tap with each click.');clearInterval(tm);tm=setInterval(()=>{if(over||sheetEl.hidden||!b.isConnected)return end();ctxNow();while(k<40&&t0+k*gap<c.currentTime+1){AE.click(t0+k*gap,.35);k++;}},50);t0=c.currentTime+.9;};
  b.onclick=e=>e.preventDefault();
  b.addEventListener('pointerdown',e=>{
    if(!t0){start();return;}
    const pn=performance.now(),p=e.timeStamp>0&&Math.abs(pn-e.timeStamp)<500?e.timeStamp:pn,t=ctxNow()-(pn-p)/1000-t0;
    if(t<-.2)return;const off=((t+.2)%gap)-.2;taps.push(off);
    say(`${Math.min(need+2,taps.length)} of ${need+2}`);
    if(taps.length<need+2)return;
    clearInterval(tm);const v=taps.slice(2),m=median(v),sd=median(v.map(x=>Math.abs(x-m)));t0=0;
    if(sd>.055){b.textContent='Try again';say('Those taps were spread out, so I can’t tell yet. Try once more, right on each click.');return;}
    HEAR.ex=Object.assign({},HEAR.ex,{[bt?'bt':'wire']:+(m-sndReported()).toFixed(3)});sndSave();end();
    say(m>.02?`Your sound arrives ${Math.round(m*100)/100} s late, and the notes now wait for it.`:'Your sound is right on time.');
    b.replaceWith(Object.assign(el('button','btn btn-primary btn-block','Done'),{type:'button',onclick:closeSheet}));$('#tcClose').remove();
    done&&done();
  });
}

/* ---------- speed and tempo ---------- */
const SPEED_MIN=30,SPEED_MAX=200;
const speedOf=pref=>{const v=+(pref&&pref.speed);return v>0?Math.max(SPEED_MIN,Math.min(SPEED_MAX,v)):100;};
/* beats a minute at 100%: what the chart says for the synth, what the singers do for a track */
function tempoOf(song,plan){
  const sc=song.xml&&song.xml.score;if(!sc||plan.target!=='score')return null;
  const by=new Map();sc.meas.forEach(m=>{const u=m.bt===8&&m.beats>3&&m.beats%3===0?1.5:4/m.bt;by.set(u,(by.get(u)||0)+m.q1-m.q0);});
  const unit=[...by].sort((a,b)=>b[1]-a[1])[0][0],mark={1:'♩',1.5:'♩.',2:'half',.5:'♪'}[unit]||'♩',synth=plan.mode==='synth';
  let q=sc.tempo0;
  if(!synth){
    const al=plan.timing&&plan.timing.align;if(!al||!al.ok||!al.knots)return null;
    const v=sc.meas.filter(m=>m.q1-m.q0>=1.5).map(m=>({b:(m.q1-m.q0)*60/Math.max(.05,warpTime(al,m.s1)-warpTime(al,m.s0)),w:m.q1-m.q0})).sort((a,b)=>a.b-b.b);
    let w=v.reduce((a,x)=>a+x.w,0)/2;q=0;for(const x of v){w-=x.w;if(w<=0){q=x.b;break;}}
  }
  return q>0?{bpm:q/unit,mark,from:synth?'chart':'track'}:null;
}
function speedHTML(tp,pct){
  const bpm=tp?Math.round(tp.bpm*pct/100):0;
  return `<div class="sg-speed"><div class="sg-row"><span class="sg-k">Speed</span><output class="sg-pctv">${Math.round(pct)}%</output><button class="linkish sg-reset" type="button" ${Math.round(pct)===100?'hidden':''}>Back to 100%</button></div>
    <input class="sg-range" type="range" min="40" max="150" step="1" value="${Math.round(pct)}" aria-label="Speed in percent">
    ${tp?`<div class="sg-row"><span class="sg-k">Tempo<small>${tp.from}: ${Math.round(tp.bpm)}</small></span><span class="sg-bpm"><i>${tp.mark} =</i><button type="button" data-bpm="-1" aria-label="Slower by 1">−</button><input type="number" inputmode="numeric" min="${Math.ceil(tp.bpm*SPEED_MIN/100)}" max="${Math.floor(tp.bpm*SPEED_MAX/100)}" step="1" value="${bpm}" aria-label="Tempo in beats a minute"><button type="button" data-bpm="1" aria-label="Faster by 1">+</button></span></div>`:''}</div>`;
}
/* set(percent) runs while the slider moves (a few times a second) and once at the end */
function bindSpeed(root,tp,pct,set){
  const box=$('.sg-speed',root);if(!box)return;
  const r=$('.sg-range',box),o=$('.sg-pctv',box),z=$('.sg-reset',box),n=$('.sg-bpm input',box);let cur=pct,tm=0,sent=pct;
  const push=()=>{clearTimeout(tm);tm=0;if(cur!==sent){sent=cur;set(cur);}};
  const show=(v,from)=>{cur=Math.max(SPEED_MIN,Math.min(SPEED_MAX,v));o.textContent=Math.round(cur)+'%';z.hidden=Math.round(cur)===100;if(from!==r)r.value=Math.round(cur);if(n&&from!==n)n.value=Math.round(tp.bpm*cur/100);};
  r.oninput=()=>{show(+r.value,r);if(!tm)tm=setTimeout(push,160);};r.onchange=()=>{show(+r.value,r);push();};
  z.onclick=()=>{show(100);push();};
  if(n){
    const byBpm=b=>{const lo=+n.min,hi=+n.max;b=Math.max(lo,Math.min(hi,Math.round(b)));show(b===Math.round(tp.bpm)?100:b/tp.bpm*100,null);push();};
    n.onchange=()=>{const v=parseFloat(n.value);if(v>0)byBpm(v);else show(cur);};
    n.onfocus=()=>{try{n.select();}catch(e){}};n.onkeydown=e=>{e.stopPropagation();if(e.key==='Enter')n.blur();};
    $$('[data-bpm]',box).forEach(b=>b.onclick=()=>byBpm(Math.round(tp.bpm*cur/100)+ +b.dataset.bpm));
  }
}
function synthPlayer(sc,li,sp){
  const c=AE.ensure(),V={a:.018,r:.07};
  const P={playing:false,c0:0,m0:0,timer:0,idx:[],
    gains(){const mine={loud:.2,normal:.12,off:0}[sp.mine]||0;return sc.lines.map((_,i)=>i===li?mine:.07);},
    now(){return P.playing?P.m0+(ctxNow()-P.c0)*sp.rate:P.m0;},
    heard(){return P.playing?Math.max(P.m0,P.now()-sndDelay()*sp.rate):P.m0;},
    seekIdx(t){P.idx=sc.lines.map(l=>{let k=0;while(k<l.notes.length&&l.notes[k].s1<=t+.02)k++;return k;});},
    sched(){
      if(!P.playing)return;
      const t=P.now(),hz=t+.5*sp.rate,g=P.gains();
      sc.lines.forEach((l,i)=>{let k=P.idx[i];const ns=l.notes;
        while(k<ns.length&&ns[k].s0<hz){const n=ns[k];
          if(n.s1>t+.03&&g[i]>0){const st=Math.max(n.s0,t),at=P.c0+(st-P.m0)/sp.rate,d=(n.s1-st)/sp.rate;if(d>.03)AE.voice(mtof(n.m),Math.max(c.currentTime+.005,at),Math.max(.03,d-.03),g[i],null,V);}
          k++;}
        P.idx[i]=k;});
    },
    play(from,atCtx){P.m0=from;P.c0=atCtx!=null?Math.max(c.currentTime+.01,atCtx):c.currentTime+.06;P.playing=true;P.seekIdx(from);P.sched();clearInterval(P.timer);P.timer=setInterval(P.sched,50);return Promise.resolve();},
    pause(){if(P.playing)P.m0=P.heard();P.playing=false;clearInterval(P.timer);AE.stopAll();},
    setRate(r){const t=P.now();if(P.playing){AE.stopAll();P.m0=t;P.c0=c.currentTime+.03;}sp.rate=r;if(P.playing){P.seekIdx(t);P.sched();}},
    destroy(){P.pause();}
  };
  return P;
}
/* A track at another speed and the same pitch: short overlapping slices, each nudged by up to 10 ms so the waves join.
   Slice k always comes from where it belongs in the track, so the timing can't drift. */
function stretcher(ab,rate,from){
  const sr=ab.sampleRate,H=Math.round(.02*sr),W=2*H,S_=Math.round(.01*sr),D=Math.max(1,Math.round(sr/12000)),n=ab.length,nc=Math.min(2,ab.numberOfChannels);
  const X=[];for(let i=0;i<nc;i++)X.push(ab.getChannelData(i));
  const mono=i=>i<0||i>=n?0:nc>1?X[0][i]+X[1][i]:X[0][i];
  const win=new Float32Array(W);for(let i=0;i<W;i++)win[i]=.5-.5*Math.cos(2*Math.PI*i/W);
  const tail=X.map(()=>new Float32Array(H)),L=Math.floor(W/D),R=Math.floor(S_/D);let k=0,prev=null;
  const pick=pos=>{
    if(prev==null)return pos;
    const nat=prev+H,a=new Float32Array(L),b=new Float32Array(L+2*R),cs=new Float64Array(L+2*R+1);
    for(let i=0;i<L;i++)a[i]=mono(nat+i*D);for(let i=0;i<b.length;i++){b[i]=mono(pos+(i-R)*D);cs[i+1]=cs[i]+b[i]*b[i];}
    let bv=-Infinity,bd=0;for(let d=0;d<=2*R;d++){let c=0;for(let i=0;i<L;i++)c+=a[i]*b[i+d];const v=c/Math.sqrt(cs[d+L]-cs[d]+1e-6);if(v>bv){bv=v;bd=d;}}
    const c0=pos+(bd-R)*D;if(D===1)return c0;
    let fv=-Infinity,fp=c0;for(let d=-D+1;d<D;d++){let c=0,e=1e-6;for(let i=0;i<W;i+=3){const v=mono(c0+d+i);c+=v*mono(nat+i);e+=v*v;}const v=c/Math.sqrt(e);if(v>fv){fv=v;fp=c0+d;}}
    return fp;
  };
  return {H,sr,nc,
    /* the next m slices of sound, H samples each */
    next(m){
      const out=X.map(()=>new Float32Array(m*H));
      for(let q=0;q<m;q++,k++){
        const p=pick(Math.round(from*sr+(k*H+H)*rate-H));
        for(let c=0;c<nc;c++){const x=X[c],o=out[c],t=tail[c];for(let i=0;i<H;i++){const v=p+i;o[q*H+i]=t[i]+(v>=0&&v<n?x[v]*win[i]:0);}for(let i=0;i<H;i++){const v=p+H+i;t[i]=v>=0&&v<n?x[v]*win[H+i]:0;}}
        prev=p;
      }
      return out;
    }};
}
/* A learning track played from its decoded sound on the same clock as everything else. An <audio> element can't be trusted
   to a tenth of a second: in MP3s of varying quality it lands somewhere near the spot it's sent to and reports the spot itself. */
function bufferPlayer(ab,sp){
  const c=AE.ensure(),sr=ab.sampleRate;let live=[],st=null,due=0,timer=0;
  const g=c.createGain();g.connect(c.destination);
  const quiet=()=>{const old=live,t=c.currentTime;live=[];for(const x of old)try{x.g.gain.setValueAtTime(1,t);x.g.gain.linearRampToValueAtTime(0,t+.012);x.s.stop(t+.015);}catch(e){}};
  const put=(buf,at,off,fade)=>{const s=c.createBufferSource(),e=c.createGain();s.buffer=buf;s.connect(e);e.connect(g);if(fade){e.gain.setValueAtTime(0,at);e.gain.linearRampToValueAtTime(1,at+.012);}s.start(at,off||0);const x={s,g:e};live.push(x);s.onended=()=>{live=live.filter(y=>y!==x);};};
  const feed=()=>{
    if(!P.playing||!st)return;
    while(due<c.currentTime+.7){
      if((due-P.c0)*sp.rate+P.m0>ab.duration+.1)break;
      const m=Math.max(1,Math.round(.2*sr/st.H)),d=st.next(m),b=c.createBuffer(st.nc,m*st.H,sr);d.forEach((x,i)=>b.getChannelData(i).set(x));
      put(b,due,0,false);due+=m*st.H/sr;
    }
  };
  const begin=(from,at)=>{
    P.m0=from;P.c0=Math.round(at*sr)/sr;st=null;
    if(Math.abs(sp.rate-1)<.002)put(ab,P.c0,Math.max(0,Math.min(ab.duration,from)),true);
    else{st=stretcher(ab,sp.rate,from);due=P.c0;feed();}
  };
  const P={playing:false,c0:0,m0:0,
    now(){return P.playing?P.m0+(ctxNow()-P.c0)*sp.rate:P.m0;},
    heard(){return P.playing?Math.max(P.m0,P.now()-sndDelay()*sp.rate):P.m0;},
    play(from){P.playing=true;begin(from,c.currentTime+.08);clearInterval(timer);timer=setInterval(feed,60);return Promise.resolve();},
    pause(){if(P.playing)P.m0=P.heard();P.playing=false;clearInterval(timer);quiet();},
    setRate(r){if(!P.playing){sp.rate=r;return;}const at=c.currentTime+.05,t=P.m0+(at-P.c0)*sp.rate;quiet();sp.rate=r;begin(t,at);},
    destroy(){P.pause();st=null;try{g.disconnect();}catch(e){}}
  };
  return P;
}
/* only when the browser can't decode the file into memory */
function trackPlayer(f,sp){
  const url=URL.createObjectURL(new Blob([f.data],{type:f.type||'audio/mpeg'})),a=new Audio();
  a.preload='auto';a.src=url;
  const setR=r=>{try{a.preservesPitch=true;a.mozPreservesPitch=true;a.webkitPreservesPitch=true;}catch(e){}a.defaultPlaybackRate=r;a.playbackRate=r;};
  setR(sp.rate);
  let lt=0,lp=0,est=0;
  const P={a,playing:false,
    now(){if(!P.playing)return a.currentTime;const ct=a.currentTime,pn=performance.now();if(ct!==lt){lt=ct;lp=pn;}let e=lt+Math.min(.35,(pn-lp)/1000)*a.playbackRate;if(e<est&&est-e<.2)e=est;est=e;return e;},
    heard(){return P.now();},
    play(from){try{a.currentTime=from;}catch(e){}lt=from;lp=performance.now();est=from;setR(sp.rate);P.playing=true;const pr=a.play();return pr&&pr.catch?pr.catch(e=>{P.playing=false;throw e;}):Promise.resolve();},
    pause(){P.playing=false;a.pause();},
    setRate(r){sp.rate=r;setR(r);},
    destroy(){P.playing=false;a.pause();a.removeAttribute('src');try{a.load();}catch(e){}URL.revokeObjectURL(url);}
  };
  a.addEventListener('ended',()=>{if(P.playing){P.playing=false;sp.onEnded&&sp.onEnded();}});
  return P;
}
async function startSongRun(id,opt={}){
  AE.ensure();
  const song=await songGet(id);if(!song)return;
  SG.cur=song;songPreviewStop();
  if(typeof vrCancel==='function')vrCancel();
  songCleanup();resetStageChrome(song.title);
  const sp=SP={song,dead:false,tok:0,raf:0};
  const body=$('#qbody');body.scrollTop=0;
  const status=(t,p)=>{if(sp.dead)return;body.innerHTML=`<div class="sg-prep"><span class="ico-big">${ico('headphones')}</span><p class="q-prompt">${sgEsc(t)}…</p><div class="holdbar big"><i style="width:${Math.round(clamp01(p||0)*100)}%"></i></div><p class="q-sub">One-time setup for this track. It’s saved on this device afterwards.</p></div>`;};
  const fail=msg=>{if(sp.dead)return;body.innerHTML=`<div class="perm"><span class="ico-big">${ico('note')}</span><h2 class="q-prompt">Can’t start this song yet</h2><p class="q-sub">${sgEsc(msg)}</p><button class="btn btn-primary btn-block" type="button" id="spBackBtn">Back to the song</button></div>`;$('#spBackBtn').onclick=closeStage;};
  const src=opt.src||srcOf(song);
  let plan=planOf(song,src);
  try{
    if(plan.mode==='track'){
      await ensureContour(song,plan.tr,status);
      const ref=refTrack(song);if(ref&&ref!==plan.tr)await ensureContour(song,ref,status);
      plan=planOf(song,src);
    }
  }catch(e){console.error(e);return fail(e.user||'I couldn’t read that audio file. Try an MP3, M4A or WAV.');}
  if(sp.dead)return;
  if(plan.mode==='none'||!plan.target)return fail(plan.why);
  const sc=song.xml&&song.xml.score,li=myLine(song);
  let T,dur;
  if(plan.mode==='synth'){T=scoreOnSynth(sc,li);dur=sc.dur+.6;T.snapped=true;}
  else if(plan.target==='score'){
    const tm=plan.timing,own=featuredLine(song,tm);
    await ensureAlign(song,tm,status);if(sp.dead)return;
    if(!tm.align.ok&&!opt.force){
      const ref=refTrack(song),btns=[];
      btns.push(['synth','Sing with the synth instead','btn-primary']);
      btns.push(['try','Try anyway']);btns.push(['back','Back to the song']);
      const v=await choiceScreen(`<span class="ico-big">${ico('note')}</span><h2 class="q-prompt">The sheet music and this track don’t line up</h2><p class="q-sub">They may differ in repeats, the tag, or the arrangement itself. You can sing with the synth from the sheet music, or try the track anyway and check the notes on screen.</p>`,btns);
      if(sp.dead)return;
      if(v==='back')return closeStage();
      if(v==='synth'){song.prefs=song.prefs||{};song.prefs.src='synth';await songPut(song);return startSongRun(id,{loop:opt.loop});}
    }
    T=scoreOnTrack(sc,li,tm.align,tm.ct,own,song.picks||{});dur=plan.tr.dur;
  }else{
    const notes=contourNotes(plan.ref.ct);T={notes,secs:phrasesOf(notes),others:null,ref:plan.ref.ct,snapped:true};dur=plan.tr.dur;
  }
  if(!T.notes.length)return fail('I couldn’t find any notes for your part in this track. Check the track’s part and type in its settings.');
  if(!MIC.on&&S.micOk){try{await micOpen();}catch(e){S.micOk=false;saveLocal();}}
  if(sp.dead)return;
  if(!MIC.on){const ok=await micPermission({title:'Song practice'});if(!ok||sp.dead)return;}
  const pref=song.prefs||{};
  Object.assign(sp,{T,dur,plan,line:li,rate:speedOf(pref)/100,mine:pref.mine||'loud',tempo:tempoOf(song,plan),lateTol:T.snapped?.25:.35,
    playing:false,starting:false,pos:0,frames:[],passFrames:[],trace:[],ns:new Map(),loop:null,passes:[],takes:[],scrub:null,lastDetect:0,t0:Date.now(),ended:false,phr:plan.target==='ref'});
  if(plan.mode==='synth')sp.player=synthPlayer(sc,li,sp);
  else{
    const f=await fileGet(plan.tr.fileId);if(sp.dead)return;
    status('Getting your track ready',.5);await new Promise(r=>setTimeout(r,30));
    let ab=null;try{const c=AE.ensure();ab=await new Promise((ok,no)=>{const p=c.decodeAudioData(f.data.slice(0),ok,no);if(p&&p.then)p.then(ok,no);});}catch(e){console.error(e);}
    if(sp.dead)return;sp.player=ab?bufferPlayer(ab,sp):trackPlayer(f,sp);
  }
  sp.onEnded=()=>{if(sp.loop)spPassEnd(sp);else spEnd(sp);};
  if(opt.loop)sp.loop=loopFor(sp,opt.loop[0],opt.loop[1]);
  if(sp.loop)sp.pos=sp.loop.pre;
  buildRunUI(sp);
}
function loopFor(sp,a,b){
  const S_=sp.T.secs,n=S_.length;a=Math.max(0,Math.min(n-1,a));b=Math.max(a,Math.min(n-1,b));
  const t0=S_[a].t0,t1=S_[b].t1,pre=sp.plan.mode==='synth'?Math.max(a>0?S_[a-1].t0:0,t0-4):Math.max(0,t0-2);
  return {a,b,t0,t1,pre};
}
function secAt(sp,t){const S_=sp.T.secs;let lo=0,hi=S_.length-1,r=0;while(lo<=hi){const m=(lo+hi)>>1;if(S_[m].t0<=t){r=m;lo=m+1;}else hi=m-1;}return r;}
function noteIdxAt(notes,t){let lo=0,hi=notes.length-1;while(lo<=hi){const m=(lo+hi)>>1;if(notes[m].t1<=t)lo=m+1;else hi=m-1;}return lo;}
function secName(sp,i){const s=sp.T.secs[i];return s?s.label:'';}
function loopName(sp){const l=sp.loop;if(!l)return '';const labels=sp.T.secs.map(s=>s.num!=null?s.num:'');return rangeLabel(labels,l.a,l.b,sp.phr);}
function buildRunUI(sp){
  const body=$('#qbody'),synth=sp.plan.mode==='synth';
  body.scrollTop=0;
  body.innerHTML=`<div class="sp">
    <div class="sp-stage"><div class="sp-lane" id="spLane"><b class="sp-letter" id="spLetter" hidden></b></div>
    ${pageReady(sp)?'<div class="sp-page" id="spPage"><canvas id="spPageCv" role="img" aria-label="Your sheet music, moving with the song"></canvas></div>':''}
    <div class="sp-roll"><canvas id="spRoll" role="img" aria-label="Your part as a line of notes, with your voice traced on top"></canvas><div class="sp-count" id="spCount" hidden></div><div class="sp-pill" id="spPill" hidden></div></div></div>
    <div class="sp-now"><span class="sp-where" id="spWhere"></span><input class="sg-range sp-seek" id="spSeek" type="range" min="0" max="${sp.dur.toFixed(2)}" step="0.05" value="${sp.pos}" aria-label="Where you are in the song"></div>
    <div class="miclevel" title="Microphone level">${ico('mic')}<div class="miclevel-bar"><i id="micLvl"></i></div><span class="sp-pitch" id="spPitch" aria-live="off">—</span></div>
    <div class="sp-ctl">
      <button class="sp-btn" type="button" id="spRestart">${ico('rewind')}<span>Start</span></button>
      <button class="sp-btn" type="button" id="spBack" aria-label="Back 10 seconds">${ico('back10')}<span class="as-is">−10 s</span></button>
      <button class="play-big sp-play" type="button" id="spPlay" aria-label="Play">${ico('play')}</button>
      <button class="sp-btn" type="button" id="spFwd" aria-label="Forward 10 seconds">${ico('fwd10')}<span class="as-is">+10 s</span></button>
      <button class="sp-btn" type="button" id="spLoop" aria-pressed="${!!sp.loop}">${ico('loop')}<span>Loop</span></button>
    </div>
    <p class="vx-hint" id="spHint"></p>
    <div class="sp-opts">
      ${speedHTML(sp.tempo,sp.rate*100)}
      ${synth?`<div class="sg-row"><span class="sg-k">Your part</span><div class="seg-ctl" id="spMine">${[['loud','Out front'],['normal','Blended'],['off','Left out']].map(([k,n])=>`<button type="button" data-mine="${k}" aria-pressed="${sp.mine===k}">${n}</button>`).join('')}</div></div>`:''}
      <div class="sg-row"><span class="sg-k">Listening on</span><div class="seg-ctl" id="spOut">${[['wire','Speaker or wired'],['bt','Bluetooth']].map(([k,n])=>`<button type="button" data-out="${k}" aria-pressed="${(HEAR.out||'wire')===k}">${n}</button>`).join('')}</div></div>
      <p class="sg-note">Bluetooth sound arrives late, and the notes wait for it. <button class="linkish" type="button" id="spCheck">Check the timing</button></p>
    </div>
    <button class="btn btn-primary btn-block" type="button" id="spFinish" disabled>See results</button>
    ${sp.song.pdf?`<details class="sp-sheet" id="spSheet"><summary>${ico('note')}Sheet music</summary><div class="pdf-host" id="spPdf"></div></details>`:''}
  </div>`;
  sp.roll=makeRoll(sp);
  sp.page=pageReady(sp)?makePage(sp):null;
  sp.onResize=()=>{sp.roll.resize();sp.page&&sp.page.resize();};window.addEventListener('resize',sp.onResize);
  $('#spPlay').onclick=()=>{if(sp.playing||sp.starting)spPause(sp);else spStart(sp);};
  $('#spRestart').onclick=()=>{const was=sp.playing||sp.starting;spPause(sp);sp.pos=sp.loop?sp.loop.pre:0;sp.trace=[];if(was)spStart(sp);else spHint(sp);};
  $('#spBack').onclick=()=>spJump(sp,-10);$('#spFwd').onclick=()=>spJump(sp,10);
  bindScrub(sp);
  $('#spLoop').onclick=()=>{
    if(sp.loop){sp.loop=null;$('#spLoop').setAttribute('aria-pressed','false');spHint(sp);return;}
    const i=secAt(sp,Math.max(0,sp.playing?sp.player.heard():sp.pos));
    sp.loop=loopFor(sp,i,sp.phr?i:Math.min(sp.T.secs.length-1,i+1));
    $('#spLoop').setAttribute('aria-pressed','true');spPill(sp,`Looping ${loopName(sp)}`);spHint(sp);
    if(!sp.playing)sp.pos=sp.loop.pre;
  };
  bindSpeed(body,sp.tempo,sp.rate*100,v=>{sp.player.setRate(v/100);songPatch(sp.song.id,x=>{x.prefs=x.prefs||{};x.prefs.speed=v;});});
  $$('[data-out]',body).forEach(b=>b.onclick=()=>{HEAR.out=b.dataset.out;sndSave();$$('[data-out]',body).forEach(x=>x.setAttribute('aria-pressed',x===b));});
  $('#spCheck').onclick=()=>{spPause(sp);timingCheck();};
  $$('[data-mine]',body).forEach(b=>b.onclick=()=>{sp.mine=b.dataset.mine;$$('[data-mine]',body).forEach(x=>x.setAttribute('aria-pressed',x===b));const mv=sp.mine;songPatch(sp.song.id,x=>{x.prefs=x.prefs||{};x.prefs.mine=mv;});});
  $('#spFinish').onclick=()=>spEnd(sp);
  const sh=$('#spSheet');if(sh)sh.addEventListener('toggle',()=>{if(sh.open&&!sh.dataset.done){sh.dataset.done='1';renderPdf($('#spPdf'),sp.song.pdf.fileId,1);}});
  spHint(sp);
  sp.raf=requestAnimationFrame(()=>spTick(sp));
}
function spHint(sp){
  const h=$('#spHint');if(!h)return;
  const hp='Headphones on, so the mic hears you and not the track.';
  if(sp.playing)h.textContent=sp.loop?`Looping ${loopName(sp)}. Each pass gets a score.`:'Sing your part. The letter is the note you’re singing: green is dead on, yellow is close, red is off.';
  else if(sp.loop)h.textContent=`Loop is set to ${loopName(sp)}. Tap play to start. ${hp}`;
  else h.textContent=sp.takes.length?'Paused. Tap play to carry on, or drag the music to another spot.':`Tap play and sing your ${partWord(sp.song).toLowerCase()} part. ${hp}`;
}
function setPlayIcon(sp){const b=$('#spPlay');if(!b)return;const on=sp.playing||sp.starting;b.innerHTML=ico(on?'pause':'play');b.setAttribute('aria-label',on?'Pause':'Play');b.classList.toggle('is-playing',on);}
function spPill(sp,txt,good){const p=$('#spPill');if(!p)return;p.textContent=txt;p.className='sp-pill'+(good?' good':'');p.hidden=false;clearTimeout(sp.pillT);sp.pillT=setTimeout(()=>{const q=$('#spPill');if(q)q.hidden=true;},2600);}
function spStart(sp,from,{count=true}={}){
  if(sp.dead||sp.ended||sp.playing||sp.starting)return;
  sp.gap=false;let start=from!=null?from:sp.pos;
  if(sp.loop&&(start<sp.loop.pre-.01||start>=sp.loop.t1))start=sp.loop.pre;
  if(start>=sp.dur-.3)start=0;
  sp.pos=start;sp.starting=true;setPlayIcon(sp);
  sp.trace=[];sp.passFrames=[];sp.takes.push({a:start,b:start,f:[]});
  const tok=++sp.tok;
  const go=atCtx=>{
    if(tok!==sp.tok||sp.dead)return;
    sp.player.play(start,atCtx).catch(()=>{if(tok!==sp.tok)return;sp.playing=false;sp.starting=false;setPlayIcon(sp);const h=$('#spHint');if(h)h.textContent='The track didn’t start. Tap play again.';});
    sp.playing=true;sp.starting=false;setPlayIcon(sp);spHint(sp);
  };
  if(sp.plan.mode==='synth'&&count)synthCountIn(sp,start,tok,go);
  else go();
}
function synthCountIn(sp,start,tok,go){
  const c=AE.ensure(),sc=sp.song.xml.score,li=sp.line;
  const at=sc.lines.map((l,i)=>{const n=l.notes.find(x=>x.s0<=start+.01&&x.s1>start+.01)||l.notes.find(x=>x.s0>=start);return n?{m:n.m,i}:null;}).filter(Boolean);
  if(!c||!at.length){go();return;}
  const t0=c.currentTime+.05;
  at.forEach(({m,i})=>AE.voice(mtof(m),t0,1.1,i===li?.2:.06));
  const q=s2q(sc.tmap,start),M=sc.meas.find(m=>m.q0<=q+1e-6&&m.q1>q+1e-6)||sc.meas[0];
  const compound=M.bt===8&&M.beats%3===0&&M.beats>3,beatQ=compound?1.5:4/M.bt;
  let nb=compound?M.beats/3:Math.min(4,M.beats);
  const spb=Math.max(.25,(q2s(sc.tmap,q+beatQ)-q2s(sc.tmap,q))/sp.rate);if(spb>1.1)nb=Math.min(nb,2);
  const tc=t0+1.35;
  for(let i=0;i<nb;i++)AE.click(tc+i*spb,i===0?.3:.2);
  const cnt=$('#spCount');
  for(let i=0;i<nb;i++){setTimeout(()=>{if(tok!==sp.tok||sp.dead)return;const e=$('#spCount');if(e){e.hidden=false;e.textContent=String(i+1);}},(tc+i*spb-c.currentTime+sndDelay())*1000);}
  setTimeout(()=>{const e=$('#spCount');if(e)e.hidden=true;go(tc+nb*spb);},Math.max(0,(tc+nb*spb-c.currentTime)*1000-60));
  if(cnt){cnt.hidden=false;cnt.textContent=noteName(at.find(x=>x.i===li)?at.find(x=>x.i===li).m:at[0].m);}
}
function spPause(sp){
  sp.tok++;sp.gap=false;
  if(sp.playing){sp.pos=sp.player.heard();}
  sp.player.pause();sp.playing=false;sp.starting=false;
  const e=$('#spCount');if(e)e.hidden=true;
  setPlayIcon(sp);spHint(sp);
}
function spTick(sp){
  if(sp.dead||sp.ended)return;
  sp.raf=requestAnimationFrame(()=>spTick(sp));
  const now=performance.now(),t=sp.playing?sp.player.heard():sp.pos; // the moment you're hearing
  if(sp.playing)sp.pos=t;
  if(MIC.on&&now-sp.lastDetect>=25){
    sp.lastDetect=now;const p=micFrame(false);
    if(sp.playing){
      const tv=t-voiceDelay()*sp.rate,f={t:tv,m:p.voiced?p.midi:null};const tk=sp.takes[sp.takes.length-1];tk.f.push(f);tk.b=Math.max(tk.b,tv);sp.passFrames.push(f);sp.trace.push(f);if(sp.trace.length>900)sp.trace.splice(0,300);
      if(f.m!=null){const k=noteIdxAt(sp.T.notes,tv),n=sp.T.notes[k];if(n&&n.t0<=tv){let st=sp.ns.get(k);if(!st||st.tk!==tk){sp.ns.set(k,st=[]);st.tk=tk;}st.push(foldCents((f.m-n.m)*100));}}
      if(!sp.fin&&tk.f.length>40){sp.fin=true;const b=$('#spFinish');if(b)b.disabled=false;}
    }
    spHear(sp,p,t,now);
    if(now-(sp.liveT||0)>140){sp.liveT=now;spLive(sp,p,t);}
  }
  if(sp.playing){
    if(sp.loop&&t>=sp.loop.t1+.35)spPassEnd(sp);
    else if(!sp.loop&&t>=sp.dur-.05){const k=sp.takes[sp.takes.length-1];if(k.f.length)k.b=sp.dur;spEnd(sp);}
  }
  if(sp.ended||sp.dead)return;
  sp.roll.draw(t);if(sp.page)sp.page.draw(t);spLetter(sp,now);
  const sk=$('#spSeek');if(sk&&!sp.scrub)sk.value=t;
  const pr=$('#prog');if(pr)pr.style.width=(clamp01(t/sp.dur)*100)+'%';
  const si=secAt(sp,Math.max(0,t));
  if(si!==sp.lastSec){sp.lastSec=si;const w=$('#spWhere');if(w)w.textContent=secName(sp,si);if(sk)sk.setAttribute('aria-valuetext',secName(sp,si));}
}
function spLive(sp,p,t){
  const el2=$('#spPitch');if(!el2)return;
  if(!p||!p.voiced){el2.textContent=sp.playing?'…':'Sing to check your pitch';el2.className='sp-pitch';return;}
  const ns=sp.T.notes,tt=sp.playing?t-voiceDelay()*sp.rate:t,k=noteIdxAt(ns,tt),n=ns[k]&&(ns[k].t0<=tt+(sp.playing?0:60))?ns[k]:null;
  if(!n){el2.textContent=noteName(p.midi);el2.className='sp-pitch';return;}
  const e=foldCents((p.midi-n.m)*100),a=Math.abs(e),nn=noteFull(n);
  el2.textContent=a<=30?`${nn} · in tune`:a<=100?`${nn} · ${Math.round(a)}¢ ${e<0?'flat':'sharp'}`:`Aim for ${nn}`;
  el2.className='sp-pitch '+(a<=30?'good':a<=70?'ok':'bad');
}
function spPassEnd(sp){
  const lp=sp.loop;if(!lp)return;
  const tok=++sp.tok;
  sp.player.pause();sp.playing=false;sp.gap=true; // a short breather, then round again
  const r=analyzeRun(sp.T,sp.passFrames,{ranges:[[Math.max(lp.t0,sp.takes[sp.takes.length-1].a),lp.t1]],lag:0,lateTol:sp.lateTol});
  if(r.n){sp.passes.push({score:r.overall,good:r.counts.good,n:r.n,res:r});
    const k=sp.passes.length,best=r.overall>=.85;
    spPill(sp,`Pass ${k}: ${r.counts.good} of ${r.n} notes in tune`,best);
    if(best)AE.correct(Math.min(8,sp.passes.filter(x=>x.score>=.85).length));else if(r.overall<.5)AE.wrong();
    const b=$('#spFinish');if(b)b.disabled=false;}
  setPlayIcon(sp);
  sp.tmo=setTimeout(()=>{if(tok!==sp.tok||sp.dead||!sp.loop)return;spStart(sp,sp.loop.pre,{count:false});},900);
}
function spEnd(sp){
  if(sp.ended||sp.dead)return;
  spPause(sp);sp.ended=true;cancelAnimationFrame(sp.raf);
  spResults(sp);
}

/* ---------- moving around in the song ---------- */
/* Every stretch you sing is kept as a take. Sing a spot again and the new take replaces the old one there; what you skip
   doesn't count. Returns what the results are made from. */
function sungParts(sp){
  let ranges=[],frames=[];
  for(const k of sp.takes){
    if(k.b-k.a<.05)continue;
    frames=frames.filter(f=>f.t<k.a||f.t>k.b).concat(k.f.filter(f=>f.t>=k.a));
    ranges=ranges.flatMap(([a,b])=>b<=k.a||a>=k.b?[[a,b]]:[[a,k.a],[k.b,b]].filter(r=>r[1]-r[0]>.02));ranges.push([k.a,k.b]);
  }
  ranges.sort((x,y)=>x[0]-y[0]);
  const out=[];for(const r of ranges){const l=out[out.length-1];if(l&&r[0]-l[1]<.5)l[1]=Math.max(l[1],r[1]);else out.push(r.slice());}
  return {ranges:out,frames:frames.sort((x,y)=>x.t-y.t)};
}
/* go to a moment: carries on from there if the song was playing */
function spGo(sp,t,go){
  if(sp.dead||sp.ended)return;
  t=Math.max(0,Math.min(sp.dur-.5,t));
  if(sp.loop&&(t<sp.loop.pre-.01||t>=sp.loop.t1)){sp.loop=null;const b=$('#spLoop');if(b)b.setAttribute('aria-pressed','false');}
  spPause(sp);sp.pos=t;sp.trace=[];
  if(go)spStart(sp,t,{count:false});else spHint(sp);
}
/* about 10 seconds of what you hear, landing on the start of a bar */
function spJump(sp,sec){
  const was=sp.playing||sp.starting||sp.gap,t=sp.playing?sp.player.heard():sp.pos,to=t+sec*sp.rate,lp=sp.loop,st=sp.T.secs.map(s=>s.t0).filter(x=>sec<0?x<t-(Math.abs(sec)<2?.3:1):x>t+(Math.abs(sec)<2?.05:1));
  let b=sec<0?0:null;for(const x of st)if(b==null||Math.abs(x-to)<Math.abs(b-to))b=x;
  if(b==null)return;
  if(lp&&(b<lp.pre||b>=lp.t1))b=lp.pre; // inside a loop, stay in it
  spGo(sp,b,was);
}
/* drag the music sideways, or the slider under it. The sound stops while you look and carries on where you let go. */
function bindScrub(sp){
  const begin=()=>{if(sp.scrub)return;sp.scrub={was:sp.playing||sp.starting||sp.gap,t0:sp.playing?sp.player.heard():sp.pos};const t=sp.scrub.t0;spPause(sp);sp.pos=t;};
  const to=t=>{sp.pos=Math.max(0,Math.min(sp.dur-.5,t));};
  const end=()=>{const s=sp.scrub;if(!s)return;sp.scrub=null;let t=sp.pos;const near=sp.T.secs.reduce((a,x)=>Math.abs(x.t0-t)<Math.abs(a-t)?x.t0:a,0);if(Math.abs(near-t)<.45)t=near;spGo(sp,t,s.was);};
  const r=$('#spSeek');
  r.addEventListener('input',()=>{const v=+r.value;begin();to(v);});for(const e of ['change','pointerup','touchend','blur'])r.addEventListener(e,end);
  r.addEventListener('keydown',e=>{const k=e.key,d=k==='ArrowRight'||k==='ArrowUp'?1:k==='ArrowLeft'||k==='ArrowDown'?-1:0;if(!d&&k!=='PageUp'&&k!=='PageDown')return;e.preventDefault();spJump(sp,d||(k==='PageUp'?10:-10));});
  for(const box of [$('#spPage'),$('.sp-roll')]){
    if(!box)continue;let d=null;
    box.addEventListener('pointerdown',e=>{if(e.button>0||d)return;d={id:e.pointerId,x:e.clientX,y:e.clientY,on:false};});
    box.addEventListener('pointermove',e=>{
      if(!d||e.pointerId!==d.id)return;const dx=e.clientX-d.x;
      if(!d.on){if(Math.abs(dx)<8||Math.abs(dx)<Math.abs(e.clientY-d.y))return;d.on=true;d.x=e.clientX;try{box.setPointerCapture(d.id);}catch(x){}begin();return;}
      const pg=box.id==='spPage'&&sp.page&&sp.page.ok;
      to(pg?sp.page.moved(sp.scrub.t0,-dx):sp.scrub.t0-dx*sp.roll.perPx());r.value=sp.pos;
    });
    const up=e=>{if(!d||e.pointerId!==d.id)return;const on=d.on;d=null;if(on)end();};
    box.addEventListener('pointerup',up);box.addEventListener('pointercancel',up);
  }
}

/* ---------- the note you're singing, above the staff ---------- */
/* bright green when you're on it, through yellow, to red a semitone away */
function tuneColor(cents){
  const a=Math.abs(cents),h=a<=12?128:a<=45?128-(a-12)/33*72:a<=100?56-(a-45)/55*56:0;
  return {bg:`hsl(${Math.round(h)} ${h<30?88:92}% ${h<30?60:h<80?54:50}%)`,fg:'#101a30'};
}
const LETTERS={f:['C','D♭','D','E♭','E','F','G♭','G','A♭','A','B♭','B'],s:['C','C♯','D','D♯','E','F','F♯','G','G♯','A','A♯','B']};
/* spelled like the page: the target note as it's written there, anything else by the key */
function letterOf(midi,n,fif){const r=Math.round(midi);return n&&n.nm&&mod(r-n.m,12)===0?n.nm:LETTERS[fif>0?'s':'f'][mod(r,12)];}
function noteFull(n){if(!n.nm)return noteName(n.m);const o=Math.floor(n.m/12)-1+(n.nm==='C♭'?1:n.nm==='B♯'?-1:0);return n.nm+o;}
function targetAt(sp,t){ // the note you should be on; just before an entrance, the one that's coming
  const ns=sp.T.notes,tt=sp.playing?t-voiceDelay()*sp.rate:t,k=noteIdxAt(ns,tt),n=ns[k];
  return n&&n.t0<=tt+(sp.playing?.15:60)?n:null;
}
function spHear(sp,p,t,now){
  const H=sp.hear||(sp.hear=[]);
  if(!p||!p.voiced){if(H.length&&now-H[H.length-1].now>180)H.length=0;return;}
  const l=H[H.length-1];if(l&&Math.abs(foldCents((p.midi-l.m)*100))>150)H.length=0;
  H.push({m:p.midi,now});while(H.length>3)H.shift();
  const m=median(H.map(x=>x.m)),n=targetAt(sp,t),sc=sp.song.xml&&sp.song.xml.score,u=n&&sc&&sc.meas[n.sec];
  sp.let={txt:letterOf(m,n,u?u.fif:0),col:n?tuneColor(foldCents((m-n.m)*100)):null,now};
}
function spLetter(sp,now){
  const b=$('#spLetter'),lane=$('#spLane');if(!b||!lane)return;
  const L=sp.let,on=L&&now-L.now<220;
  if(!on){if(!b.hidden)b.hidden=true;return;}
  if(b.hidden)b.hidden=false;
  if(b.textContent!==L.txt)b.textContent=L.txt;
  const bg=L.col?L.col.bg:'';if(b.dataset.bg!==bg){b.dataset.bg=bg;b.style.background=bg;b.style.color=L.col?L.col.fg:'';}
  const w=lane.clientWidth,x=Math.max(30,Math.min(w-30,sp.page&&sp.page.ok?sp.page.x:w*.3));
  b.style.transform=`translateX(${x.toFixed(1)}px) translateX(-50%)`;
}

/* ---------- your own sheet music, moving with the song ---------- */
/* The reader saves where every bar and note sits on the PDF's pages. The staves are cut out of the page line by line and laid
   end to end in the order they're sung (repeats included), so there are no page turns and no jumps. */
function pageReady(sp){const sc=sp.song.xml&&sp.song.xml.score;return !!(sp.song.pdf&&sc&&sc.layout&&sp.plan.target==='score'&&sp.T.timeAt);}
function makePage(sp){
  const wrap=$('#spPage'),cv=$('#spPageCv'),ctx=cv.getContext('2d'),sc=sp.song.xml.score,L=sc.layout,M=sc.meas,T=sp.T;
  const sp0=median(L.systems.map(x=>x.sp)),up=10*sp0,down=7*sp0,tall=Math.max(...L.systems.map(x=>x.st[x.st.length-1][1]-x.st[0][0])),H=up+tall+down;
  const part=PART_LABELS.indexOf(sc.lines[sp.line].label);
  // stretches of consecutive bars on one line of the page, end to end
  const segs=[],segOf=[];let X=0,cur=null;
  M.forEach((m,u)=>{
    const b=L.bars[m.k];if(!b){segOf.push(null);return;}
    const S_=L.systems[b.s],first=u===0||!cur||M[u-1].k!==m.k-1||cur.s!==b.s;
    if(first){if(cur)X+=cur.x1-cur.x0+3*sp0;const start=!L.bars[m.k-1]||L.bars[m.k-1].s!==b.s;cur={s:b.s,X,x0:start?S_.x0-2*sp0:b.x[0]-sp0*.4,x1:b.x[1]+sp0*.4,u0:u};segs.push(cur);}
    cur.x1=b.x[1]+sp0*.4;segOf.push(cur);
  });
  const total=cur?cur.X+cur.x1-cur.x0:0;
  // where the singing is on the strip at any moment, and every notehead of your part
  const K=[],heads=[],byAt=new Map();T.notes.forEach((n,i)=>{if(n.q!=null)byAt.set(n.sec+'|'+Math.round(n.q*12),i);});
  let lastIx=-1;
  M.forEach((m,u)=>{
    const b=L.bars[m.k],g=segOf[u];if(!b||!g)return;
    const len=m.q1-m.q0;
    (b.a.length?b.a:[[0,(b.x[0]+b.x[1])/2]]).forEach(([q,x])=>{if(q>len)return;const t=T.timeAt(u,q),l=K[K.length-1];if(!l||t>l[0]+.001)K.push([t,g.X+x-g.x0]);});
    ((part>=0&&b.n[part])||[]).forEach(([q,x,y])=>{const i=byAt.get(u+'|'+Math.round(q*12));if(i!=null)lastIx=i;heads.push({g,i:lastIx,X:g.X+x-g.x0,x,y});});
  });
  const doubt=new Set((sc.doubts||[]).filter(d=>part<0||d[1]===part).map(d=>d[0]));
  const at=t=>interpK(K,Math.max(K[0][0],Math.min(K[K.length-1][0],t)),0,1);
  const view=t=>{let a=0;for(let i=-8;i<=8;i++)a+=at(t+i*.14);return a/17;}; // glide instead of jerking from note to note
  let R=null,z=1,docP=null,dead=false;const cache=new Map(),pages=new Map(),me={ok:false,x:0};
  const size=()=>{
    const w=wrap.clientWidth,d=Math.min(2.5,window.devicePixelRatio||1),room=Math.max(170,Math.min(360,window.innerHeight*.3));
    const nz=Math.min(room/H,Math.max(1.05,w/330));if(nz!==z)cache.clear();z=nz;
    cv.style.height=Math.round(H*z)+'px';cv.width=Math.max(1,Math.round(w*d));cv.height=Math.max(1,Math.round(H*z*d));R={w,h:H*z,d};
  };
  const getPage=p=>{if(!pages.has(p))pages.set(p,(docP=docP||openPdf(sp.song.pdf.fileId)).then(doc=>doc.getPage(p+1)));return pages.get(p);};
  const pic=si=>{ // one line of the page as a picture
    let c=cache.get(si);if(c){cache.delete(si);cache.set(si,c);return c;}
    const S_=L.systems[si],x0=S_.x0-3*sp0,w=S_.x1-x0+3*sp0,y0=S_.st[0][0]-up,k=z*R.d;
    c={cv:document.createElement('canvas'),x0,w,done:false};cache.set(si,c);
    c.cv.width=Math.ceil(w*k);c.cv.height=Math.ceil(H*k);
    getPage(S_.p).then(pg=>{const vp=pg.getViewport({scale:k,offsetX:-x0*k,offsetY:-y0*k});return pg.render({canvas:c.cv,canvasContext:c.cv.getContext('2d'),viewport:vp}).promise;})
      .then(()=>{c.done=true;me.ok=true;}).catch(e=>{if(dead)return;console.error(e);dead=true;me.ok=false;wrap.hidden=true;sp.roll.resize();});
    if(cache.size>5)cache.delete(cache.keys().next().value);
    return c;
  };
  const headColor=i=>{const n=T.notes[i],st=sp.ns.get(i);return n&&st&&st.length>=3?tuneColor(median(st)).bg:null;};
  return Object.assign(me,{
    resize(){R=null;},
    moved(t,px){return interpK(K,at(t)+px/z,1,0);}, // the moment that many pixels along the page
    draw(t){
      if(dead||!K.length||!wrap.clientWidth)return;if(!R||R.w!==wrap.clientWidth)size();
      const {w,h,d}=R,tt=t,c=at(t),lead=Math.min(w*.38,260);
      const off=Math.max(-8/z,Math.min(Math.max(0,total-w/z+8/z),view(t)-lead/z));me.x=(c-off)*z;
      ctx.setTransform(d,0,0,d,0,0);ctx.fillStyle='#fff';ctx.fillRect(0,0,w,h);
      const X_=x=>(x-off)*z,oy=g=>L.systems[g.s].st[0][0]-up;let next=null;
      for(const g of segs){
        const a=X_(g.X),b=X_(g.X+g.x1-g.x0);if(b<0)continue;if(a>w){if(!next)next=g;continue;}
        const p=pic(g.s);if(!p.done)continue;const k=z*d;
        ctx.drawImage(p.cv,(g.x0-p.x0)*k,0,(g.x1-g.x0)*k,H*k,a,0,b-a,h);
      }
      if(next)pic(next.s);
      ctx.globalCompositeOperation='multiply';
      if(sp.loop){const a=X_(at(sp.loop.t0)),b=X_(at(sp.loop.t1-.01));ctx.fillStyle='#fbeec4';ctx.fillRect(a-8,0,b-a+16,h);}
      if(doubt.size)M.forEach((m,u)=>{const g=segOf[u],b=L.bars[m.k];if(!g||!doubt.has(m.k))return;const a=X_(g.X+b.x[0]-g.x0),e=X_(g.X+b.x[1]-g.x0);if(e<0||a>w)return;ctx.fillStyle='#ffe3b0';ctx.fillRect(a,0,e-a,h);});
      const r=sp0*z;
      for(const o of heads){
        const x=X_(o.X);if(x<-20||x>w+20)continue;const n=T.notes[o.i];if(!n)continue;
        const y=(o.y-oy(o.g))*z,live=n.t0<=tt&&n.t1>tt,col=n.t0<=tt?headColor(o.i):null;
        ctx.beginPath();ctx.ellipse(x,y,r*1.15,r*.95,0,0,6.2832);ctx.fillStyle=col||(live?'#9db8ff':'#dfe8ff');ctx.fill();
        if(live){ctx.lineWidth=2;ctx.strokeStyle=col||'#3560e0';ctx.stroke();}
      }
      ctx.globalCompositeOperation='source-over';
      ctx.strokeStyle='#d8334a';ctx.globalAlpha=.75;ctx.lineWidth=2;ctx.beginPath();ctx.moveTo(me.x,0);ctx.lineTo(me.x,h);ctx.stroke();ctx.globalAlpha=1;
    }
  });
}

/* ---------- the scrolling line of notes ---------- */
function makeRoll(sp){
  const cv=$('#spRoll'),ctx=cv.getContext('2d');let R=null;
  const C={line:cssVar('--line'),ink:cssVar('--ink'),ink2:cssVar('--ink-2'),blue:cssVar('--blue'),blueSoft:cssVar('--blue-soft'),good:cssVar('--good'),goodSoft:cssVar('--good-soft'),brass:cssVar('--brass-bright'),brassSoft:cssVar('--brass-soft'),bad:cssVar('--bad'),badSoft:cssVar('--bad-soft'),red:cssVar('--red'),font:cssVar('--font-body')};
  const notes=sp.T.notes;let lo=Infinity,hi=-Infinity;notes.forEach(n=>{lo=Math.min(lo,n.m);hi=Math.max(hi,n.m);});
  lo=Math.floor(lo)-2;hi=Math.ceil(hi)+2;if(hi-lo<12){const c=(hi+lo)/2;lo=Math.floor(c-6);hi=Math.ceil(c+6);}
  const span=6;
  const rr=(x,y,w,h,r)=>{r=Math.min(r,w/2,h/2);ctx.beginPath();ctx.moveTo(x+r,y);ctx.arcTo(x+w,y,x+w,y+h,r);ctx.arcTo(x+w,y+h,x,y+h,r);ctx.arcTo(x,y+h,x,y,r);ctx.arcTo(x,y,x+w,y,r);ctx.closePath();};
  return {
    resize(){R=null;},
    perPx(){return span/Math.max(1,cv.clientWidth);},
    draw(t){
      if(!R||R.width<2){R=cv.getBoundingClientRect();const d=window.devicePixelRatio||1;cv.width=Math.max(1,Math.round(R.width*d));cv.height=Math.max(1,Math.round(R.height*d));ctx.setTransform(d,0,0,d,0,0);}
      const w=R.width,h=R.height,top=26,bot=h-24,ph=Math.round(w*.3),x=tt=>ph+(tt-t)/span*w,y=m=>top+(hi-m)/(hi-lo)*(bot-top),rowH=(bot-top)/(hi-lo);
      const tl=t-span*ph/w,tr=t+span*(w-ph)/w;
      ctx.clearRect(0,0,w,h);
      ctx.lineWidth=1;ctx.font='800 10px '+C.font;ctx.textBaseline='middle';
      for(let m=lo;m<=hi;m++){const c=mod(m,12)===0;ctx.strokeStyle=C.line;ctx.globalAlpha=c?.9:.3;ctx.beginPath();ctx.moveTo(0,Math.round(y(m))+.5);ctx.lineTo(w,Math.round(y(m))+.5);ctx.stroke();if(c){ctx.globalAlpha=.8;ctx.fillStyle=C.ink2;ctx.fillText(noteName(m),4,y(m)-7);}}
      ctx.globalAlpha=1;
      if(sp.loop){const a=Math.max(0,x(sp.loop.t0)),b=Math.min(w,x(sp.loop.t1));if(b>a){ctx.fillStyle=C.brassSoft;ctx.globalAlpha=.7;ctx.fillRect(a,0,b-a,h);ctx.globalAlpha=1;}}
      ctx.textBaseline='top';
      for(const s of sp.T.secs){if(s.t0<tl-.5||s.t0>tr)continue;const X=Math.round(x(s.t0))+.5;ctx.strokeStyle=C.ink2;ctx.globalAlpha=.22;ctx.beginPath();ctx.moveTo(X,0);ctx.lineTo(X,h);ctx.stroke();ctx.globalAlpha=.85;ctx.fillStyle=C.ink2;ctx.fillText(s.num!=null?s.num:s.label.replace('Phrase ','P'),X+4,6);}
      ctx.globalAlpha=1;
      if(sp.T.others){ctx.strokeStyle=C.ink2;ctx.globalAlpha=.2;ctx.lineWidth=3;ctx.lineCap='round';
        for(const ln of sp.T.others){for(let i=noteIdxAt(ln,tl);i<ln.length;i++){const n=ln[i];if(n.t0>tr)break;const Y=y(n.m);if(Y<0||Y>h)continue;ctx.beginPath();ctx.moveTo(x(n.t0)+3,Y);ctx.lineTo(x(n.t1)-3,Y);ctx.stroke();}}
        ctx.globalAlpha=1;}
      if(sp.T.ref){const ct=sp.T.ref,a=Math.max(0,Math.floor(tl/ct.hop)),b=Math.min(ct.c.length-1,Math.ceil(tr/ct.hop));ctx.strokeStyle=C.blue;ctx.globalAlpha=.28;ctx.lineWidth=2;ctx.beginPath();let pen=false;
        for(let i=a;i<=b;i++){const v=ct.c[i];if(!v){pen=false;continue;}const X=x(i*ct.hop),Y=y(v/100);if(pen)ctx.lineTo(X,Y);else{ctx.moveTo(X,Y);pen=true;}}ctx.stroke();ctx.globalAlpha=1;}
      const bh=Math.max(8,Math.min(16,rowH*.8)),tt=t;let lyEnd=-1e9;
      ctx.lineWidth=2;
      for(let i=noteIdxAt(notes,tl);i<notes.length;i++){
        const n=notes[i];if(n.t0>tr)break;
        const X0=x(n.t0)+1.5,X1=Math.max(X0+4,x(n.t1)-1.5),Y=y(n.m)-bh/2,st=sp.ns.get(i);
        let fill=C.blueSoft,stroke=C.blue;
        if(n.t1<tt&&st&&st.length>=3){const md=Math.abs(median(st));if(md<=30){fill=C.goodSoft;stroke=C.good;}else if(md<=70){fill=C.brassSoft;stroke=C.brass;}else{fill=C.badSoft;stroke=C.bad;}}
        else if(n.t0<=tt&&n.t1>tt){fill=C.blue;}
        rr(X0,Y,X1-X0,bh,bh/2);ctx.fillStyle=fill;ctx.fill();ctx.strokeStyle=stroke;ctx.stroke();
        if(n.br){ctx.font='800 34px '+C.font;ctx.fillStyle=C.ink;ctx.textAlign='center';ctx.fillText(',',X1,Math.max(-14,Y-36));ctx.textAlign='left';} // breathe here
        if(n.ly){ctx.font='700 11px '+C.font;ctx.fillStyle=C.ink2;if(X0>=lyEnd){ctx.fillText(n.ly,X0,Math.min(h-14,Y+bh+3));lyEnd=X0+ctx.measureText(n.ly).width+5;}}
      }
      // your voice, at the moment you sang it
      const tr0=sp.trace;let prev=null;
      for(let i=Math.max(0,tr0.length-400);i<tr0.length;i++){
        const f=tr0[i];if(f.m==null){prev=null;continue;}
        const tv=f.t;if(tv<tl-.3){prev=null;continue;}
        const k=noteIdxAt(notes,tv),n=notes[k]&&notes[k].t0<=tv?notes[k]:notes[Math.max(0,k-1)];
        const tgt=n?n.m:(lo+hi)/2,mm=f.m+12*Math.round((tgt-f.m)/12),e=n?Math.abs(mm-n.m)*100:999;
        const col=!n?C.ink2:e<=30?C.good:e<=70?C.brass:C.bad,X=x(tv),Y=y(mm);
        if(prev&&tv-prev.t<.08&&Math.abs(Y-prev.Y)<rowH*1.5){ctx.strokeStyle=col;ctx.lineWidth=3;ctx.beginPath();ctx.moveTo(prev.X,prev.Y);ctx.lineTo(X,Y);ctx.stroke();}
        ctx.fillStyle=col;ctx.beginPath();ctx.arc(X,Y,2.6,0,6.2832);ctx.fill();
        prev={t:tv,X,Y};
      }
      ctx.strokeStyle=C.red;ctx.lineWidth=2;ctx.globalAlpha=.85;ctx.beginPath();ctx.moveTo(ph+.5,0);ctx.lineTo(ph+.5,h);ctx.stroke();ctx.globalAlpha=1;
      ctx.fillStyle=C.red;ctx.beginPath();ctx.moveTo(ph-6,0);ctx.lineTo(ph+7,0);ctx.lineTo(ph+.5,8);ctx.closePath();ctx.fill();
    }
  };
}

/* ---------- results ---------- */
const CLS_CHIP={good:'good',flat:'ok',sharp:'ok',late:'ok',wrong:'work',miss:'work'};
function clsLabel(r){
  if(r.cls==='good')return 'In tune';if(r.cls==='flat')return `${Math.round(-r.err)}¢ flat`;if(r.cls==='sharp')return `${Math.round(r.err)}¢ sharp`;
  if(r.cls==='late')return `Late ${fmtSec(r.late)} s`;if(r.cls==='wrong'){const st=Math.max(1,Math.round(Math.abs(r.err)/100));return `${st} semitone${st>1?'s':''} ${r.err<0?'low':'high'}`;}
  return 'Missed';
}
function spResults(sp){
  const song=sp.song,loopMode=sp.passes.length>0&&!!sp.loop,secs=Math.round((Date.now()-sp.t0)/1000);
  let an,ranges;
  if(loopMode){an=sp.passes[sp.passes.length-1].res;ranges=[sp.loop?[sp.loop.t0,sp.loop.t1]:[0,sp.dur]];}
  else{const u=sungParts(sp);ranges=u.ranges;an=analyzeRun(sp.T,u.frames,{ranges,lateTol:sp.lateTol});}
  const inRange=s=>ranges.some(r=>s.t1>r[0]+.05&&s.t0<r[1]-.05);
  const body=$('#qbody');
  const back=()=>{closeStage();};
  if(an.n<3){
    body.innerHTML=`<div class="results"><svg class="res-hat fail" viewBox="0 0 24 24" aria-hidden="true">${ICON.hat}</svg><h2 class="res-title">Not enough to score</h2><p class="res-sub">Sing at least a few notes of your part and I’ll show you how it went.</p><div class="res-actions"><button class="btn btn-primary btn-block" type="button" id="resAgain">Sing again</button><button class="btn btn-ghost btn-block" type="button" id="resDone">Done</button></div></div>`;
    $('#resAgain').onclick=()=>startSongRun(song.id,{loop:sp.loop?[sp.loop.a,sp.loop.b]:null});$('#resDone').onclick=back;return;
  }
  const covered=ranges.reduce((a,r)=>a+r[1]-r[0],0)/Math.max(1,sp.dur),full=!loopMode&&covered>=.8;
  const score=an.overall,stars=starsFrom(score);
  const lvBefore=levelOf(S.xp).L,goalBefore=dayXP()>=S.goal;
  const xp=loopMode?Math.min(40,6*sp.passes.length):Math.round((10+30*score)*clamp01(covered/.8));
  const awards=[];
  S.stats.songs=(S.stats.songs||0)+(full?1:0);S.stats.loops=(S.stats.loops||0)+sp.passes.length;
  if(full)awards.push('song1');if(full&&score>=.9)awards.push('song90');if(S.stats.loops>=10)awards.push('loop10');
  if(!loopMode&&an.n>=8&&an.lag){HEAR.voice=+Math.max(0,Math.min(.35,voiceDelay()+an.lag/sp.rate*.6)).toFixed(3);sndSave();}
  addXP(xp);touchStreak();S.stats.seconds+=secs;
  const got=checkAch({awards,night:new Date().getHours()>=22});save();
  const lvAfter=levelOf(S.xp).L,goalNow=!goalBefore&&dayXP()>=S.goal;
  // save to the song
  if(!loopMode&&an.n>=6){
    const run={ts:Date.now(),full,tgt:sp.plan.target,line:sp.line,score:+score.toFixed(3),
      secs:an.secs.map(s=>s.score==null?-1:Math.round(s.score*100)),st:an.secs.map(s=>s.score==null?(inRange(s)?'rest':'none'):s.st),
      spots:an.spots.map(p=>({a:p.a,b:p.b,main:p.main,err:p.err==null?null:Math.round(p.err),score:+p.score.toFixed(2)}))};
    songPatch(song.id,x=>{x.runs=(x.runs||[]).concat([run]).slice(-30);if(full)x.best=Math.max(x.best||0,score);}).catch(()=>{});
  }
  const labels=sp.T.secs.map(s=>s.num!=null?s.num:''),phr=sp.phr;
  const items=an.secs.map((s,i)=>({label:phr?'P'+(i+1):labels[i],st:s.score==null?(inRange(s)?'rest':'none'):s.st,aria:`${s.label}: ${s.score==null?'no notes':Math.round(s.score*100)+'%'}`}));
  const c=an.counts,bias=an.bias!=null&&Math.abs(an.bias)>=12?` Overall you sat about ${Math.round(Math.abs(an.bias))}¢ ${an.bias<0?'flat':'sharp'}.`:'';
  const worst=an.spots[0];
  const focus=worst?`<div class="focus"><p class="eyebrow">Focus next on</p><b>${sgEsc(rangeLabel(sp.T.secs.map(s=>s.num!=null?s.num:''),worst.a,worst.b,sp.phr))}: ${SPOT_NAME[worst.main].toLowerCase()}</b><p>${RUN_TIPS[worst.main]}${bias}</p></div>`
    :an.focus?`<div class="focus"><p class="eyebrow">Focus next on</p><b>${SPOT_NAME[an.focus]}</b><p>${RUN_TIPS[an.focus]}${bias}</p></div>`:`<div class="focus good"><p class="eyebrow">Focus next on</p><b>${score>=.85?'You’re ready to test yourself':'Keep building it'}</b><p>${score>=.85?(sp.plan.mode==='synth'&&sp.mine!=='off'?'Try it again with your part left out of the mix.':'Try a part-missing track, or sing it at full speed.'):'Loop the bars marked gold or red until they turn green.'}${bias}</p></div>`;
  const title=loopMode?(score>=.85?'Locked in!':score>=.6?'Getting there':'Keep looping'):stars>=3?'Beautiful!':stars>=1?'Nice work!':'Keep at it';
  const sub=loopMode?`${loopName(sp)} · ${sp.passes.length} pass${sp.passes.length>1?'es':''} · last pass ${c.good} of ${an.n} notes in tune`:`${c.good} of ${an.n} notes in tune${full?'':` · ${Math.round(covered*100)}% of the song`}`;
  const spotsHTML=an.spots.length?`<ul class="sg-spots">${an.spots.map(p=>`<li class="sg-spot"><div style="min-width:0"><b>${sgEsc(rangeLabel(labels,p.a,p.b,phr))}</b><span>${sgEsc(spotText(p))}</span></div><button class="btn btn-small btn-brass" type="button" data-loop="${p.a},${p.b}">${ico('loop')}Loop</button></li>`).join('')}</ul>`:'';
  const passHTML=loopMode&&sp.passes.length>1?`<div class="sg-trend passes" aria-label="Score for each pass">${sp.passes.map(p=>`<i style="height:${Math.max(6,Math.round(p.score*100))}%" title="${Math.round(p.score*100)}%"></i>`).join('')}<span>Each pass</span></div>`:'';
  body.innerHTML=`<div class="results sg-res">
    <svg class="res-hat ${stars?'':'fail'}" viewBox="0 0 24 24" aria-hidden="true">${ICON.hat}</svg>
    <h2 class="res-title">${title}</h2><p class="res-sub">${sgEsc(sub)}</p>
    <div class="res-stars" aria-label="${stars} of 3 stars">${[0,1,2].map(i=>`<svg class="rstar ${i<stars?'on':''}" style="--i:${i}" viewBox="0 0 24 24" aria-hidden="true">${ICON.star}</svg>`).join('')}</div>
    ${focus}
    <div class="sg-mapwrap"><p class="eyebrow">${phr?'Phrase by phrase':'Bar by bar'} · tap one for detail</p>${mapHTML(items)}<div class="sg-detail" id="sgDetail" hidden></div></div>
    ${spotsHTML}${passHTML}
    <div class="res-tiles"><div class="tile xp"><span>XP earned</span><b>+${xp}</b></div><div class="tile"><span>Score</span><b>${Math.round(score*100)}%</b></div><div class="tile"><span>Flat / sharp</span><b>${c.flat} / ${c.sharp}</b></div><div class="tile"><span>Late / missed</span><b>${c.late} / ${c.miss+c.wrong}</b></div></div>
    <p class="report-note">Your voice reaches the app about ${Math.round((voiceDelay()+Math.max(0,loopMode?0:an.lag))*1000)} ms after you sing it, so the app shifts it back by that much before scoring.</p>
    <div class="res-actions"><button class="btn btn-primary btn-block" type="button" id="resAgain">${loopMode?'Keep looping':'Sing again'}</button><button class="btn btn-ghost btn-block" type="button" id="resDone">Done</button></div></div>`;
  body.scrollTop=0;$('#prog').style.width='100%';
  if(stars){AE.complete();confetti();for(let i=0;i<stars;i++)setTimeout(()=>AE.star(i),550+i*350);}
  got.forEach((a,i)=>setTimeout(()=>achToast(a),1200+i*700));
  if(goalNow)setTimeout(()=>{toast('Daily goal reached','Pitch pipe full');AE.sparkle();},900);
  $$('.mm',body).forEach(b=>b.onclick=()=>{
    const i=+b.dataset.sec,s=an.secs[i],d=$('#sgDetail');$$('.mm',body).forEach(x=>x.classList.toggle('sel',x===b));
    d.hidden=false;
    d.innerHTML=s.notes.length?`<div class="sg-dhead"><b>${sgEsc(phr?'Phrase '+(i+1):'Bar '+labels[i])}</b><button class="btn btn-small btn-brass" type="button" data-loop="${i},${i}">${ico('loop')}Loop</button></div><ul class="sg-notes">${s.notes.map(r=>`<li><span>${r.n.ly?`<b>${sgEsc(r.n.ly.replace(/-$/,''))}</b> `:''}${noteName(r.n.m)}</span><span class="chip-st ${CLS_CHIP[r.cls]}">${clsLabel(r)}</span></li>`).join('')}</ul>`:`<p class="sg-note">${sgEsc(s.label)}: no notes for your part${inRange(s)?'':' (you didn’t sing this far)'}.</p>`;
    bindLoops(d);
  });
  const bindLoops=root=>$$('[data-loop]',root).forEach(b=>b.onclick=()=>{const [a,z]=b.dataset.loop.split(',').map(Number);if(lvAfter>lvBefore)setTimeout(()=>levelUpSheet(lvAfter),300);startSongRun(song.id,{loop:[a,z]});});
  bindLoops(body);
  $('#resAgain').onclick=()=>{startSongRun(song.id,{loop:loopMode&&sp.loop?[sp.loop.a,sp.loop.b]:null});};
  $('#resDone').onclick=()=>{closeStage();if(lvAfter>lvBefore)levelUpSheet(lvAfter);};
  setTimeout(()=>{const b=$('#resDone');if(b)b.focus({preventScroll:true});},80);
}
/*SONG-UI-END*/
