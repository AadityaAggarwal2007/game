"use client";

import { useEffect, useRef, useState } from "react";

type PowerKey = "rapid" | "spread" | "shield" | "life";
type HudPower = { key: PowerKey; label: string; color: string; remaining: number; percent: number };
type Hud = { score: number; wave: number; lives: number; combo: number; powers: HudPower[]; boss: null | { hp: number; phase: number } };
type Enemy = { x:number;y:number;w:number;h:number;hp:number;maxHp:number;speed:number;shot:number;type:"scout"|"tank";phase:number;pattern:number };
type Shot = { x:number;y:number;vx:number;vy:number;friendly?:boolean };
type Pickup = { x:number;y:number;key:PowerKey;spin:number };
type Particle = { x:number;y:number;vx:number;vy:number;life:number;color:string };
type Boss = { x:number;y:number;w:number;h:number;hp:number;maxHp:number;dir:number;phase:number;shot:number;tier:number };

const EMPTY_HUD: Hud = { score:0, wave:0, lives:3, combo:1, powers:[], boss:null };
const SPRITES: Record<string,[number,number]> = { player:[0,0],scout:[1,0],tank:[2,0],boss:[0,1],rapid:[1,1],spread:[2,1],shield:[0,2],life:[1,2],plasma:[2,2] };
const POWER = {
  rapid:{label:"RAPID FIRE",color:"#00fff2",duration:8000},
  spread:{label:"TRIPLE SHOT",color:"#ffb100",duration:9000},
  shield:{label:"PHASE SHIELD",color:"#a86bff",duration:10000},
  life:{label:"REPAIR CELL",color:"#ff2e88",duration:0},
} as const;

class GalaxyEngine {
  private ctx:CanvasRenderingContext2D; private atlas=new Image(); private raf=0; private last=0; private lastHud=0;
  private w=0; private h=0; private playing=false; private paused=false; private targetX=0; private targetY=0; private left=false; private right=false; private up=false; private down=false;
  private score=0; private wave=0; private lives=3; private combo=1; private comboUntil=0; private bestCombo=1;
  private player={x:0,y:0,w:42,h:48,invulnerableUntil:0,rapidUntil:0,spreadUntil:0,shieldUntil:0};
  private shots:Shot[]=[]; private foes:Enemy[]=[]; private enemyShots:Shot[]=[]; private pickups:Pickup[]=[]; private particles:Particle[]=[];
  private boss:Boss|null=null; private queue:{at:number;x:number;tank:boolean;pattern:number}[]=[]; private nextWaveAt=0; private lastFire=0;
  private stars:{x:number;y:number;s:number;v:number}[]=[]; private shake=0;
  constructor(private canvas:HTMLCanvasElement, private hud:(h:Hud)=>void, private ended:(score:number,wave:number,combo:number)=>void){
    const ctx=canvas.getContext("2d"); if(!ctx) throw new Error("Canvas unavailable"); this.ctx=ctx;
    this.atlas.src="/sprite-atlas.png"; this.resize();
  }
  start(){
    this.playing=true; this.paused=false; this.score=0;this.wave=0;this.lives=3;this.combo=1;this.bestCombo=1;this.comboUntil=0;
    this.shots=[];this.foes=[];this.enemyShots=[];this.pickups=[];this.particles=[];this.boss=null;this.queue=[];
    const now=performance.now(); this.player={x:this.w/2,y:this.h-82,w:42,h:48,invulnerableUntil:0,rapidUntil:0,spreadUntil:0,shieldUntil:0};
    this.targetX=this.player.x;this.targetY=this.player.y;this.last=now;this.lastFire=now;this.nextWaveAt=now+350;this.emitHud(now,true);
    cancelAnimationFrame(this.raf);this.raf=requestAnimationFrame(this.loop);
  }
  destroy(){cancelAnimationFrame(this.raf)}
  resize(){
    this.w=window.innerWidth;this.h=window.innerHeight;const d=Math.min(devicePixelRatio,2);
    this.canvas.width=this.w*d;this.canvas.height=this.h*d;this.canvas.style.width=this.w+"px";this.canvas.style.height=this.h+"px";
    this.ctx.setTransform(d,0,0,d,0,0);this.player.y=this.h-82;this.targetY=this.player.y;
    this.stars=Array.from({length:Math.min(160,Math.floor(this.w*this.h/7500))},()=>({x:Math.random()*this.w,y:Math.random()*this.h,s:Math.random()*1.8+.4,v:Math.random()*1.8+.45}));
  }
  steer(x:number,y?:number){this.targetX=x;if(y!==undefined){const minY=this.h*.75;this.targetY=Math.max(minY+28,Math.min(this.h-28,y))}}
  key(key:string,down:boolean){if(key==="ArrowLeft"||key==="a")this.left=down;if(key==="ArrowRight"||key==="d")this.right=down;if(key==="ArrowUp"||key==="w")this.up=down;if(key==="ArrowDown"||key==="s")this.down=down}
  togglePause(){this.paused=!this.paused;this.last=performance.now();return this.paused}
  private loop=(now:number)=>{
    const dt=Math.min((now-this.last)/16.667,2.4);this.last=now;
    if(this.playing&&!this.paused)this.update(now,dt);
    this.draw(now,dt);this.raf=requestAnimationFrame(this.loop);
  };
  private startWave(now:number){
    this.wave++;this.nextWaveAt=0;
    if(this.wave%5===0){this.spawnBoss();return}
    const count=Math.min(5+Math.floor(this.wave*1.05),24), interval=Math.max(70,190-this.wave*5), pattern=(this.wave-1)%4;
    for(let i=0;i<count;i++){
      let x=(i+1)/(count+1),delay=i*interval;
      if(pattern===1){x=.5+(i-count/2)*.07;delay=Math.abs(i-count/2)*interval}
      if(pattern===2){x=i%2===0?.14+(i/count)*.28:.86-(i/count)*.28;delay=i*interval*.85}
      if(pattern===3){x=.12+((i*.67)%.76);delay=i*interval*.92}
      this.queue.push({at:now+delay,x:Math.max(.08,Math.min(.92,x)),tank:Math.random()<Math.min(.04+this.wave*.05,.7),pattern});
    }
    this.queue.sort((a,b)=>a.at-b.at);
  }
  private spawnBoss(){const tier=Math.ceil(this.wave/5),hp=42+tier*20;this.boss={x:this.w/2,y:-90,w:158,h:124,hp,maxHp:hp,dir:1,phase:1,shot:0,tier}}
  private spawnEnemy(q:{x:number;tank:boolean;pattern:number}){
    const hp=q.tank?3+Math.floor(this.wave/6):1+Math.floor(this.wave/12),mul=Math.min(1+this.wave*.055,2.8);
    this.foes.push({x:q.x*this.w,y:-45,w:q.tank?52:40,h:q.tank?56:43,hp,maxHp:hp,speed:(q.tank?.66:1.05)*mul,shot:Math.random()*80,type:q.tank?"tank":"scout",phase:Math.random()*Math.PI*2,pattern:q.pattern});
  }
  private update(now:number,dt:number){
    if(this.comboUntil&&now>this.comboUntil)this.combo=1;
    if(this.left)this.targetX-=9*dt;if(this.right)this.targetX+=9*dt;
    if(this.up)this.targetY-=7*dt;if(this.down)this.targetY+=7*dt;
    const minY=this.h*.75;
    this.targetX=Math.max(28,Math.min(this.w-28,this.targetX));this.targetY=Math.max(minY+28,Math.min(this.h-28,this.targetY));
    this.player.x+=(this.targetX-this.player.x)*Math.min(.2*dt,.7);this.player.y+=(this.targetY-this.player.y)*Math.min(.2*dt,.7);
    const rate=now<this.player.rapidUntil?105:245;
    if(now-this.lastFire>rate){
      const spread=now<this.player.spreadUntil;this.shots.push({x:this.player.x,y:this.player.y-28,vx:0,vy:-10,friendly:true});
      if(spread){this.shots.push({x:this.player.x-7,y:this.player.y-20,vx:-2.2,vy:-9.5,friendly:true},{x:this.player.x+7,y:this.player.y-20,vx:2.2,vy:-9.5,friendly:true})}this.lastFire=now;
    }
    if(this.nextWaveAt&&now>=this.nextWaveAt)this.startWave(now);
    while(this.queue[0]?.at<=now)this.spawnEnemy(this.queue.shift()!);
    if(!this.boss&&!this.queue.length&&!this.foes.length&&!this.nextWaveAt)this.nextWaveAt=now+Math.max(300,820-this.wave*22);
    this.shots.forEach(s=>{s.x+=s.vx*dt;s.y+=s.vy*dt});this.shots=this.shots.filter(s=>s.y>-30&&s.x>-30&&s.x<this.w+30);
    this.enemyShots.forEach(s=>{s.x+=s.vx*dt;s.y+=s.vy*dt});this.enemyShots=this.enemyShots.filter(s=>s.y>-40&&s.y<this.h+40&&s.x>-40&&s.x<this.w+40);
    for(const e of this.foes){
      e.phase+=.05*dt;e.y+=e.speed*dt;e.x+=Math.sin(e.phase)*(e.pattern===3?1.5:.65)*dt;e.shot-=dt;
      if(e.shot<=0&&e.y>40&&e.y<this.h*.72){const dx=this.player.x-e.x,dy=this.player.y-e.y,l=Math.hypot(dx,dy)||1;this.enemyShots.push({x:e.x,y:e.y+20,vx:dx/l*1.6,vy:Math.max(3.8,dy/l*4.6)});e.shot=Math.max(32,105-this.wave*2)+Math.random()*55}
    }
    for(let i=this.foes.length-1;i>=0;i--)if(this.foes[i].y>this.h+45){this.foes.splice(i,1);this.hit(now)}
    if(this.boss)this.updateBoss(now,dt);
    this.collisions(now);
    this.pickups.forEach(p=>{p.y+=2*dt;p.spin+=.05*dt});this.pickups=this.pickups.filter(p=>p.y<this.h+30);
    this.particles.forEach(p=>{p.x+=p.vx*dt;p.y+=p.vy*dt;p.life-=dt});this.particles=this.particles.filter(p=>p.life>0);
    this.emitHud(now);
  }
  private updateBoss(now:number,dt:number){const b=this.boss!;const bHalfW=b.w/2+4;if(b.y<118)b.y+=1.2*dt;b.phase=b.hp/b.maxHp>.66?1:b.hp/b.maxHp>.32?2:3;b.x+=b.dir*(1.9+b.phase*.42)*dt;if(b.x<bHalfW){b.x=bHalfW;b.dir=1}else if(b.x>this.w-bHalfW){b.x=this.w-bHalfW;b.dir=-1}b.shot-=dt;if(b.shot>0)return;
    if(b.phase===1)for(let i=-2;i<=2;i++)this.enemyShots.push({x:b.x+i*22,y:b.y+42,vx:i*.35,vy:4.4});
    if(b.phase===2){const a=Math.atan2(this.player.y-b.y,this.player.x-b.x);for(let i=-2;i<=2;i++)this.enemyShots.push({x:b.x,y:b.y+35,vx:Math.cos(a+i*.15)*4.4,vy:Math.sin(a+i*.15)*4.4})}
    if(b.phase===3)for(let i=0;i<10;i++){const a=(i/10)*Math.PI*2+now*.001;this.enemyShots.push({x:b.x,y:b.y,vx:Math.cos(a)*3.6,vy:Math.sin(a)*3.6})}b.shot=[0,62,44,29][b.phase];
  }
  private collisions(now:number){
    for(let i=this.foes.length-1;i>=0;i--){const e=this.foes[i];for(let j=this.shots.length-1;j>=0;j--)if(this.overlap(e,this.shots[j],5,14)){this.shots.splice(j,1);e.hp--;this.burst(e.x,e.y,"#00fff2",4);if(e.hp<=0){this.kill(e.type==="tank"?28:12,e.x,e.y,now);this.maybeDrop(e.x,e.y);this.foes.splice(i,1)}break}}
    if(this.boss)for(let j=this.shots.length-1;j>=0;j--)if(this.overlap(this.boss,this.shots[j],5,14)){this.shots.splice(j,1);this.boss.hp--;if(this.boss.hp<=0){const b=this.boss;this.kill(300+b.tier*90,b.x,b.y,now);this.burst(b.x,b.y,"#ff2e88",60);this.pickups.push({x:b.x,y:b.y,key:"life",spin:0});this.boss=null;this.shake=22;break}}
    for(let i=this.foes.length-1;i>=0;i--)if(this.overlap(this.player,this.foes[i])){this.burst(this.foes[i].x,this.foes[i].y,"#ff2e88",16);this.foes.splice(i,1);this.hit(now)}
    for(let i=this.enemyShots.length-1;i>=0;i--)if(this.overlap(this.player,this.enemyShots[i],7,18)){this.enemyShots.splice(i,1);this.hit(now)}
    for(let i=this.pickups.length-1;i>=0;i--)if(this.overlap(this.player,this.pickups[i],28,28)){this.applyPower(this.pickups[i].key,now);this.burst(this.pickups[i].x,this.pickups[i].y,POWER[this.pickups[i].key].color,18);this.pickups.splice(i,1)}
  }
  private applyPower(key:PowerKey,now:number){const p=POWER[key];if(key==="life")this.lives=Math.min(5,this.lives+1);else{const prop=(key+"Until") as "rapidUntil"|"spreadUntil"|"shieldUntil";this.player[prop]=Math.max(this.player[prop],now)+p.duration}}
  private maybeDrop(x:number,y:number){if(Math.random()>.17)return;const bag:PowerKey[]=["rapid","rapid","spread","spread","shield","life"];this.pickups.push({x,y,key:bag[Math.floor(Math.random()*bag.length)],spin:0})}
  private kill(base:number,x:number,y:number,now:number){this.combo=now<this.comboUntil?Math.min(12,this.combo+1):1;this.comboUntil=now+2200;this.bestCombo=Math.max(this.bestCombo,this.combo);this.score+=base*this.combo;this.burst(x,y,"#ffb100",12)}
  private hit(now:number){if(now<this.player.invulnerableUntil)return;if(now<this.player.shieldUntil){this.player.shieldUntil=0;this.player.invulnerableUntil=now+650;this.burst(this.player.x,this.player.y,"#a86bff",24);return}this.lives--;this.combo=1;this.player.invulnerableUntil=now+1400;this.shake=14;this.burst(this.player.x,this.player.y,"#ff2e88",24);if(this.lives<=0){this.playing=false;this.ended(this.score,this.wave,this.bestCombo)}}
  private overlap(a:{x:number;y:number;w:number;h:number},b:{x:number;y:number;w?:number;h?:number},w?:number,h?:number){return Math.abs(a.x-b.x)<(a.w+(b.w||w||0))/2&&Math.abs(a.y-b.y)<(a.h+(b.h||h||0))/2}
  private burst(x:number,y:number,color:string,n:number){for(let i=0;i<n;i++)this.particles.push({x,y,vx:(Math.random()-.5)*5,vy:(Math.random()-.5)*5,life:18+Math.random()*18,color})}
  private emitHud(now:number,force=false){if(!force&&now-this.lastHud<80)return;this.lastHud=now;const powers=(["rapid","spread","shield"] as const).flatMap(key=>{const end=this.player[(key+"Until") as "rapidUntil"],p=POWER[key],remaining=end-now;return remaining>0?[{key,label:p.label,color:p.color,remaining,percent:Math.min(1,remaining/p.duration)}]:[]});this.hud({score:this.score,wave:this.wave,lives:this.lives,combo:this.combo,powers,boss:this.boss?{hp:this.boss.hp/this.boss.maxHp,phase:this.boss.phase}:null})}
  private sprite(key:string,x:number,y:number,w:number,h=w,rotation=0,alpha=1){if(!this.atlas.complete)return;const [cx,cy]=SPRITES[key],cell=this.atlas.naturalWidth/3;this.ctx.save();this.ctx.translate(x,y);this.ctx.rotate(rotation);this.ctx.globalAlpha=alpha;this.ctx.drawImage(this.atlas,cx*cell,cy*cell,cell,cell,-w/2,-h/2,w,h);this.ctx.restore()}
  private draw(now:number,dt:number){const c=this.ctx;c.save();if(this.shake>0){c.translate((Math.random()-.5)*this.shake,(Math.random()-.5)*this.shake);this.shake*=.84}c.fillStyle="#03040a";c.fillRect(-20,-20,this.w+40,this.h+40);for(const s of this.stars){s.y+=s.v*(this.playing&&!this.paused?dt:.25);if(s.y>this.h){s.y=0;s.x=Math.random()*this.w}c.globalAlpha=.3+s.s*.22;c.fillStyle="#c9e7ff";c.fillRect(s.x,s.y,s.s,s.s)}c.globalAlpha=1;
    c.fillStyle="#00fff2";c.shadowColor="#00fff2";c.shadowBlur=9;for(const s of this.shots)c.fillRect(s.x-2,s.y-10,4,14);c.shadowBlur=0;
    for(const s of this.enemyShots)this.sprite("plasma",s.x,s.y,13,25,Math.atan2(s.vy,s.vx)+Math.PI/2);
    for(const e of this.foes){this.sprite(e.type,e.x,e.y,e.w*1.35,e.h*1.35,e.type==="tank"?Math.PI:0);if(e.hp<e.maxHp){c.fillStyle="#251424";c.fillRect(e.x-18,e.y-e.h*.65,36,3);c.fillStyle=e.type==="tank"?"#ffb100":"#9a64ff";c.fillRect(e.x-18,e.y-e.h*.65,36*e.hp/e.maxHp,3)}}
    if(this.boss)this.sprite("boss",this.boss.x,this.boss.y,this.boss.w,this.boss.h);
    for(const p of this.pickups){c.shadowColor=POWER[p.key].color;c.shadowBlur=18;const size=40+Math.sin(p.spin)*4;this.sprite(p.key,p.x,p.y,size,size,p.spin);c.shadowBlur=0}
    for(const p of this.particles){c.globalAlpha=Math.min(1,p.life/18);c.fillStyle=p.color;c.fillRect(p.x,p.y,3,3)}c.globalAlpha=1;
    if(this.playing){const blink=now<this.player.invulnerableUntil&&Math.floor(now/90)%2===0;this.sprite("player",this.player.x,this.player.y,70,76,0,blink ? .25 : 1);if(now<this.player.shieldUntil){c.strokeStyle="#a86bff";c.lineWidth=2;c.shadowColor="#a86bff";c.shadowBlur=13;c.globalAlpha=.7+Math.sin(now/90)*.2;c.beginPath();c.arc(this.player.x,this.player.y,38,0,Math.PI*2);c.stroke();c.globalAlpha=1;c.shadowBlur=0}}
    if(this.paused){c.fillStyle="rgba(2,3,10,.58)";c.fillRect(0,0,this.w,this.h);c.fillStyle="#fff";c.font="18px monospace";c.textAlign="center";c.fillText("MISSION PAUSED",this.w/2,this.h/2)}c.restore();
  }
}

function SpriteIcon({kind}:{kind:PowerKey}){const [x,y]=SPRITES[kind];return <span className="powerIcon" style={{backgroundPosition:`${x*50}% ${y*50}%`}} aria-hidden="true"/>}

export default function GameClient(){
  const canvas=useRef<HTMLCanvasElement>(null);const engine=useRef<GalaxyEngine|null>(null);
  const [screen,setScreen]=useState<"intro"|"playing"|"over">("intro");const [hud,setHud]=useState<Hud>(EMPTY_HUD);const [paused,setPaused]=useState(false);const [name,setName]=useState("");const [result,setResult]=useState({score:0,wave:0,combo:1,best:0});
  useEffect(()=>{if(!canvas.current)return;const e=new GalaxyEngine(canvas.current,setHud,(score,wave,combo)=>{const best=Math.max(score,Number(localStorage.getItem("galaxy-best")||0));localStorage.setItem("galaxy-best",String(best));setResult({score,wave,combo,best});setScreen("over")});engine.current=e;
    const resize=()=>e.resize(),keydown=(ev:KeyboardEvent)=>{e.key(ev.key,true);if(ev.key==="p"||ev.key==="Escape")setPaused(e.togglePause())},keyup=(ev:KeyboardEvent)=>e.key(ev.key,false);window.addEventListener("resize",resize);window.addEventListener("keydown",keydown);window.addEventListener("keyup",keyup);return()=>{e.destroy();window.removeEventListener("resize",resize);window.removeEventListener("keydown",keydown);window.removeEventListener("keyup",keyup)}} ,[]);
  const launch=()=>{engine.current?.start();setPaused(false);setScreen("playing")};
  return <main className="gameShell">
    <canvas ref={canvas} className="gameCanvas" onPointerDown={e=>engine.current?.steer(e.clientX,e.clientY)} onPointerMove={e=>{if(e.buttons||e.pointerType==="touch")engine.current?.steer(e.clientX,e.clientY)}}/>
    <div className="scanlines"/>
    {screen==="playing"&&<>
      <header className="hud"><span>SCORE {hud.score.toLocaleString()}</span><span className="wave">{hud.boss?"BOSS FIGHT":`WAVE ${hud.wave}`}</span><span className="lives">{"♥ ".repeat(hud.lives)}</span></header>
      <div className="mission">THREAT {String(hud.wave).padStart(2,"0")} <i/> CHAIN ×{hud.combo}</div>
      <button className="pause" onClick={()=>setPaused(engine.current?.togglePause()||false)} aria-label={paused?"Resume":"Pause"}>{paused?"▶":"Ⅱ"}</button>
      <aside className="powerRail"><span className="railTitle">ACTIVE SYSTEMS</span>{hud.powers.map(p=><div className={`powerCard ${p.remaining<2500?"warning":""}`} key={p.key} style={{"--power":p.color} as React.CSSProperties}><SpriteIcon kind={p.key}/><div><strong>{p.label}</strong><span>{(p.remaining/1000).toFixed(1)}s{p.remaining<2500?" · ENDING":""}</span><div className="meter"><i style={{transform:`scaleX(${p.percent})`}}/></div></div></div>)}</aside>
      {hud.boss&&<div className="bossBar"><div><span>VOID TYRANT</span><span>PHASE {hud.boss.phase} · {Math.ceil(hud.boss.hp*100)}%</span></div><div className="bossTrack"><i style={{transform:`scaleX(${hud.boss.hp})`}}/></div></div>}
    </>}
    {screen==="intro"&&<section className="overlay intro"><div className="eyebrow">SECTOR DEFENCE PROTOCOL</div><h1>GALAXY<br/><em>SIEGE</em></h1><p>Survive an endlessly escalating assault. Every fifth wave awakens the Void Tyrant.</p><input value={name} onChange={e=>setName(e.target.value.slice(0,16))} placeholder="PILOT CALLSIGN" aria-label="Pilot callsign"/><button onClick={launch}>LAUNCH MISSION <span>→</span></button><div className="controls"><span>DRAG / ARROWS</span><span>AUTO-FIRE</span><span>P TO PAUSE</span></div></section>}
    {screen==="over"&&<section className="overlay over"><div className="eyebrow">SIGNAL LOST</div><h2>MISSION<br/>ENDED</h2><div className="resultGrid"><div><span>SCORE</span><strong>{result.score.toLocaleString()}</strong></div><div><span>WAVE</span><strong>{result.wave}</strong></div><div><span>BEST CHAIN</span><strong>×{result.combo}</strong></div></div><p>{name||"PILOT"} · PERSONAL BEST {result.best.toLocaleString()}</p><button onClick={launch}>RE-ENGAGE <span>↻</span></button></section>}
  </main>
}
