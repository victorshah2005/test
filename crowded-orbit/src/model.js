// ---- MODEL START ----
const MB={h0:250,dh:50,n:35};
function tauYears(h,solar){return 0.1*Math.exp((h-300)/62)/solar}
function initPop(){
  const S=new Float64Array(MB.n),D=new Float64Array(MB.n),N=new Float64Array(MB.n);
  const add=(arr,h,cnt,sd)=>{let w=[],t=0;for(let k=0;k<MB.n;k++){const c=MB.h0+MB.dh*(k+.5);const v=sd?Math.exp(-((c-h)**2)/(2*sd*sd)):(Math.abs(c-h)<25?1:0);w.push(v);t+=v}if(!t)return;for(let k=0;k<MB.n;k++)arr[k]+=cnt*w[k]/t};
  [[480,3000],[550,2700],[540,1500],[530,2600],[570,700],[560,658],[1200,651],[630,427],[800,275],[1100,249],[780,80],[1414,48]].forEach(([h,c])=>add(S,h,c,0));
  add(S,600,2000,90);add(S,700,1200,200);
  add(D,800,2200,120);add(D,1000,900,150);add(D,1450,300,60);add(D,600,600,100);
  add(N,800,12500,110);add(N,550,4000,80);add(N,1000,4500,120);add(N,1450,1600,60);add(N,420,2000,60);
  return{S,D,N};
}
function samp(m,r){if(m<=0)return 0;if(m<.3)return r()<m?1:0;if(m<30){const L=Math.exp(-m);let k=0,p=1;do{k++;p*=r()}while(p>L);return k-1}let u=0;while(!u)u=r();return Math.max(0,Math.round(m+Math.sqrt(m)*Math.sqrt(-2*Math.log(u))*Math.cos(6.2832*r())))}
function mkRng(a){return()=>{a|=0;a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}}
const LAUNCH_PROFILE=[[480,.25],[530,.2],[560,.15],[630,.1],[1100,.12],[800,.08],[600,.1]];
function runModel(p){
  // p: launches/yr, pmd 0..1, avoid 0..1, adr/yr, years, solar factor, breakups/yr explosions
  const {S,D,N}=initPop();const dt=p.rng?0.1:0.05,steps=Math.round(p.years/dt);
  const Re=6371,yr=3.156e7,v=10;
  const V=[],res=[],resN=[],lw=new Float64Array(MB.n);
  for(let k=0;k<MB.n;k++){const h=MB.h0+MB.dh*(k+.5);V[k]=4*Math.PI*(Re+h)**2*MB.dh;
    res[k]=tauYears(h+25,p.solar)-tauYears(h-25,p.solar);resN[k]=res[k]*0.5}
  LAUNCH_PROFILE.forEach(([h,w])=>{lw[Math.floor((h-MB.h0)/MB.dh)]+=w});
  const yearsOut=[],tot=[],col=[],heat=[];let cum=0,colYear=0;
  const spread=[[0,.5],[-1,.18],[1,.18],[-2,.07],[2,.07]];
  for(let s=0;s<=steps;s++){
    const add=new Float64Array(MB.n);
    // collisions
    for(let k=0;k<MB.n;k++){
      const K=p.kf*1e-5*v*yr/V[k], Ks=K*0.3, Kn=K*0.1;
      const a=1-p.avoid;
      const cSS=0.5*K*S[k]*S[k]*a*0.05, cSD=K*S[k]*D[k]*a, cDD=0.5*K*D[k]*D[k];
      const cNS=Ks*N[k]*S[k]*a, cND=Ks*N[k]*D[k], cNN=0.5*Kn*N[k]*N[k];
      let nSS=cSS*dt,nSD=cSD*dt,nDD=cDD*dt,nNS=cNS*dt,nND=cND*dt;
      if(p.rng){const m=nSS+nSD+nDD+nNS+nND;let n=samp(m,p.rng);nSS=nSD=nDD=nNS=nND=0;
        while(n-->0){let x=p.rng()*m;if((x-=cSS*dt)<0)nSS++;else if((x-=cSD*dt)<0)nSD++;else if((x-=cDD*dt)<0)nDD++;else if((x-=cNS*dt)<0)nNS++;else nND++}}
      const c=nSS+nSD+nDD+nNS+nND;
      cum+=c;colYear+=c;
      const frag=nSS*1000+nSD*1200+nDD*1500+nNS*150+nND*150+cNN*5*dt;
      S[k]=Math.max(0,S[k]-(2*nSS+nSD+nNS));D[k]=Math.max(0,D[k]-(nSD+2*nDD+nND));
      N[k]=Math.max(0,N[k]-(cNN)*dt);
      spread.forEach(([o,w])=>{const j=k+o;if(j>=0&&j<MB.n)add[j]+=frag*w});
    }
    // ops: launches, retirement
    let retire=new Float64Array(MB.n);
    for(let k=0;k<MB.n;k++){S[k]+=p.launches*lw[k]*dt;const r=S[k]/5*dt;S[k]-=r;D[k]+=r*(1-p.pmd);
      add[k]+=p.explode*dt*D[k]/8000*200;}
    // ADR: remove derelicts from fullest bins
    let rem=p.adr*dt;
    while(rem>1e-9){let bi=0;for(let k=1;k<MB.n;k++)if(D[k]>D[bi])bi=k;if(D[bi]<1)break;const x=Math.min(rem,D[bi]-0.5);D[bi]-=x;rem-=x;if(x<=0)break}
    // drag: flow down
    for(let k=0;k<MB.n;k++){const fd=Math.min(1,dt/res[k]),fn=Math.min(1,dt/resN[k]);
      const od=D[k]*fd,on=N[k]*fn;D[k]-=od;N[k]-=on;if(k>0){D[k-1]+=od;N[k-1]+=on}}
    for(let k=0;k<MB.n;k++)N[k]+=add[k];
    if(s%Math.round(1/dt)===0){
      let tS=0,tD=0,tN=0;for(let k=0;k<MB.n;k++){tS+=S[k];tD+=D[k];tN+=N[k]}
      yearsOut.push(s*dt);tot.push({S:tS,D:tD,N:tN});col.push(s?colYear:0);colYear=0;
      if(!p.rng)heat.push(Array.from(S,(x,k)=>x+D[k]+N[k]));
    }
  }
  return{years:yearsOut,tot,col,heat,cum};
}
// ---- MODEL END ----
if(typeof module!=='undefined')module.exports={runModel,initPop,MB};
