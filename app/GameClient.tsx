"use client";

import { useEffect, useRef, useState } from "react";

type PowerKey = "rapid" | "spread" | "shield" | "life";
type HudPower = { key: PowerKey; label: string; color: string; remaining: number; percent: number };
type Hud = { score: number; wave: number; lives: number; combo: number; powers: HudPower[]; boss: null | { hp: number; phase: number; name: string } };
type EnemyType = "scout"|"tank"|"interceptor"|"bomber"|"phantom";
type Enemy = { x:number;y:number;w:number;h:number;hp:number;maxHp:number;speed:number;shot:number;type:EnemyType;phase:number;pattern:number;cloak:number;burstLeft:number };
type Shot = { x:number;y:number;vx:number;vy:number;friendly?:boolean;homing?:boolean;targetX?:number;targetY?:number;color?:string };
type Pickup = { x:number;y:number;key:PowerKey;spin:number };
type Particle = { x:number;y:number;vx:number;vy:number;life:number;color:string;size?:number };
// tier 1=VoidTyrant 2=Dreadnought 3=SwarmQueen 4=Vortex (cycles)
type Boss = { x:number;y:number;w:number;h:number;hp:number;maxHp:number;dir:number;phase:number;shot:number;tier:number;spin:number;shield:number };

const EMPTY_HUD: Hud = { score:0, wave:0, lives:3, combo:1, powers:[], boss:null };
const SPRITES: Record<string,[number,number]> = { player:[0,0],scout:[1,0],tank:[2,0],boss:[0,1],rapid:[1,1],spread:[2,1],shield:[0,2],life:[1,2],plasma:[2,2] };
const POWER = {
  rapid:{label:"RAPID FIRE",color:"#00fff2",duration:8000},
  spread:{label:"TRIPLE SHOT",color:"#ffb100",duration:9000},
  shield:{label:"PHASE SHIELD",color:"#a86bff",duration:10000},
  life:{label:"REPAIR CELL",color:"#ff2e88",duration:0},
} as const;

const BOSS_NAMES = ["","VOID TYRANT","DREADNOUGHT","SWARM QUEEN","VORTEX"];

class GalaxyEngine {
  private ctx:CanvasRenderingContext2D; private atlas=new Image(); private raf=0; private last=0; private lastHud=0;
  private w=0; private h=0; private playing=false; private paused=false; private targetX=0; private targetY=0; private left=false; private right=false; private up=false; private down=false;
  private score=0; private wave=0; private lives=3; private combo=1; private comboUntil=0; private bestCombo=1;
  private player={x:0,y:0,w:42,h:48,invulnerableUntil:0,rapidUntil:0,spreadUntil:0,shieldUntil:0};
  private shots:Shot[]=[]; private foes:Enemy[]=[]; private enemyShots:Shot[]=[]; private pickups:Pickup[]=[]; private particles:Particle[]=[];
  private boss:Boss|null=null; private queue:{at:number;x:number;type:EnemyType;pattern:number}[]=[]; private nextWaveAt=0; private lastFire=0;
  private stars:{x:number;y:number;s:number;v:number}[]=[]; private shake=0; private nebula:{x:number;y:number;r:number;color:string}[]=[];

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
    this.nebula=Array.from({length:6},()=>({x:Math.random()*this.w,y:Math.random()*this.h,r:80+Math.random()*160,color:["rgba(60,0,120,","rgba(0,40,100,","rgba(100,0,60,"][Math.floor(Math.random()*3)]}));
  }
  steer(x:number,y?:number){this.targetX=x;if(y!==undefined){const minY=this.h*.75;this.targetY=Math.max(minY+28,Math.min(this.h-28,y))}}
  key(k:string,down:boolean){
    if(k==="ArrowLeft"||k==="a")this.left=down;if(k==="ArrowRight"||k==="d")this.right=down;
    if(k==="ArrowUp"||k==="w")this.up=down;if(k==="ArrowDown"||k==="s")this.down=down;
  }
  togglePause(){this.paused=!this.paused;this.last=performance.now();return this.paused}

  private loop=(now:number)=>{
    const dt=Math.min((now-this.last)/16.667,2.4);this.last=now;
    if(this.playing&&!this.paused)this.update(now,dt);
    this.draw(now,dt);this.raf=requestAnimationFrame(this.loop);
  };

  private pickEnemyType():EnemyType{
    const w=this.wave;
    const pool:EnemyType[]=["scout"];
    if(w>=2)pool.push("interceptor");
    if(w>=3)pool.push("tank");
    if(w>=4)pool.push("bomber");
    if(w>=6)pool.push("phantom");
    // weight toward variety at higher waves
    if(w>=8){pool.push("interceptor","bomber");}
    if(w>=12){pool.push("phantom","interceptor");}
    return pool[Math.floor(Math.random()*pool.length)];
  }

  private startWave(now:number){
    this.wave++;this.nextWaveAt=0;
    if(this.wave%5===0){this.spawnBoss();return}
    const count=Math.min(5+Math.floor(this.wave*1.05),26), interval=Math.max(65,180-this.wave*5), pattern=(this.wave-1)%6;
    for(let i=0;i<count;i++){
      let x=(i+1)/(count+1),delay=i*interval;
      if(pattern===1){x=.5+(i-count/2)*.07;delay=Math.abs(i-count/2)*interval}
      if(pattern===2){x=i%2===0?.14+(i/count)*.28:.86-(i/count)*.28;delay=i*interval*.85}
      if(pattern===3){x=.12+((i*.67)%.76);delay=i*interval*.92}
      if(pattern===4){x=Math.random()*.84+.08;delay=i*interval*.6}// random blitz
      if(pattern===5){// pincer
        x=i<count/2?(.08+(i/count)*.28):(.92-(i/count)*.28);
        delay=i*interval*.7;
      }
      const type=this.pickEnemyType();
      this.queue.push({at:now+delay,x:Math.max(.08,Math.min(.92,x)),type,pattern});
    }
    this.queue.sort((a,b)=>a.at-b.at);
  }

  private spawnBoss(){
    const bossType=((this.wave/5-1)%4)+1; // cycles 1..4
    const tier=Math.ceil(this.wave/5),hp=50+tier*22;
    const bw=bossType===2?200:bossType===3?170:bossType===4?160:158;
    const bh=bossType===2?140:bossType===3?150:bossType===4?160:124;
    this.boss={x:this.w/2,y:-160,w:bw,h:bh,hp,maxHp:hp,dir:1,phase:1,shot:0,tier:bossType,spin:0,shield:0};
  }

  private spawnEnemy(q:{x:number;type:EnemyType;pattern:number}){
    const mul=Math.min(1+this.wave*.055,2.9);
    const cfg:{w:number;h:number;hp:number;speed:number}={
      scout:  {w:40,h:43,hp:1+Math.floor(this.wave/12),speed:1.05*mul},
      interceptor:{w:36,h:38,hp:1+Math.floor(this.wave/14),speed:1.55*mul},
      tank:   {w:52,h:56,hp:3+Math.floor(this.wave/6), speed:0.66*mul},
      bomber: {w:58,h:52,hp:4+Math.floor(this.wave/5), speed:0.48*mul},
      phantom:{w:42,h:46,hp:2+Math.floor(this.wave/9), speed:0.85*mul},
    }[q.type];
    this.foes.push({x:q.x*this.w,y:-55,w:cfg.w,h:cfg.h,hp:cfg.hp,maxHp:cfg.hp,speed:cfg.speed,shot:Math.random()*80,type:q.type,phase:Math.random()*Math.PI*2,pattern:q.pattern,cloak:0,burstLeft:0});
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
      const spread=now<this.player.spreadUntil;
      this.shots.push({x:this.player.x,y:this.player.y-28,vx:0,vy:-10,friendly:true});
      if(spread){this.shots.push({x:this.player.x-7,y:this.player.y-20,vx:-2.2,vy:-9.5,friendly:true},{x:this.player.x+7,y:this.player.y-20,vx:2.2,vy:-9.5,friendly:true})}
      this.lastFire=now;
    }

    if(this.nextWaveAt&&now>=this.nextWaveAt)this.startWave(now);
    while(this.queue[0]?.at<=now)this.spawnEnemy(this.queue.shift()!);
    if(!this.boss&&!this.queue.length&&!this.foes.length&&!this.nextWaveAt)this.nextWaveAt=now+Math.max(300,800-this.wave*20);

    // update friendly shots
    this.shots.forEach(s=>{s.x+=s.vx*dt;s.y+=s.vy*dt});
    this.shots=this.shots.filter(s=>s.y>-30&&s.x>-30&&s.x<this.w+30);

    // update enemy shots — homing missiles steer toward player
    this.enemyShots.forEach(s=>{
      if(s.homing){
        const dx=this.player.x-s.x,dy=this.player.y-s.y,l=Math.hypot(dx,dy)||1;
        s.vx+=(dx/l*4.5-s.vx)*.04*dt;s.vy+=(dy/l*4.5-s.vy)*.04*dt;
      }
      s.x+=s.vx*dt;s.y+=s.vy*dt;
    });
    this.enemyShots=this.enemyShots.filter(s=>s.y>-60&&s.y<this.h+60&&s.x>-60&&s.x<this.w+60);

    // update enemies
    for(const e of this.foes){
      e.phase+=.05*dt;
      if(e.type==="interceptor"){
        // fast diagonal zigzag
        e.y+=e.speed*dt;
        e.x+=Math.sin(e.phase*2.4)*2.8*dt;
      } else if(e.type==="bomber"){
        // slow, drifts gently
        e.y+=e.speed*dt;
        e.x+=Math.sin(e.phase*.4)*0.9*dt;
      } else if(e.type==="phantom"){
        // sine weave + cloak cycle
        e.y+=e.speed*dt;
        e.x+=Math.sin(e.phase*1.6)*1.8*dt;
        e.cloak=(.5+.5*Math.sin(now/600+e.phase));
      } else {
        e.y+=e.speed*dt;
        e.x+=Math.sin(e.phase)*(e.pattern===3?1.5:e.pattern===5?2.2:.65)*dt;
      }
      e.shot-=dt;
      if(e.shot<=0&&e.y>40&&e.y<this.h*.75){
        const dx=this.player.x-e.x,dy=this.player.y-e.y,l=Math.hypot(dx,dy)||1;
        if(e.type==="interceptor"){
          // 2-shot burst
          for(let b=0;b<2;b++)this.enemyShots.push({x:e.x+(b-.5)*14,y:e.y+18,vx:dx/l*2.2,vy:Math.max(4,dy/l*5.5),color:"#00ffaa"});
          e.shot=Math.max(22,75-this.wave*1.5)+Math.random()*30;
        } else if(e.type==="bomber"){
          // 3 cluster bombs straight down
          for(let b=-1;b<=1;b++)this.enemyShots.push({x:e.x+b*20,y:e.y+28,vx:b*.6,vy:5.2,color:"#ff5500"});
          e.shot=Math.max(55,130-this.wave*2)+Math.random()*40;
        } else if(e.type==="phantom"){
          // homing shot
          this.enemyShots.push({x:e.x,y:e.y+20,vx:dx/l*2.4,vy:Math.max(3,dy/l*4),homing:true,color:"#44ff88"});
          e.shot=Math.max(40,100-this.wave*2)+Math.random()*50;
        } else {
          this.enemyShots.push({x:e.x,y:e.y+20,vx:dx/l*1.6,vy:Math.max(3.8,dy/l*4.6)});
          e.shot=Math.max(32,105-this.wave*2)+Math.random()*55;
        }
      }
    }
    for(let i=this.foes.length-1;i>=0;i--)if(this.foes[i].y>this.h+55){this.foes.splice(i,1);this.hit(now)}

    if(this.boss)this.updateBoss(now,dt);
    this.collisions(now);
    this.pickups.forEach(p=>{p.y+=2*dt;p.spin+=.05*dt});this.pickups=this.pickups.filter(p=>p.y<this.h+30);
    this.particles.forEach(p=>{p.x+=p.vx*dt;p.y+=p.vy*dt;p.life-=dt});this.particles=this.particles.filter(p=>p.life>0);
    this.emitHud(now);
  }

  private updateBoss(now:number,dt:number){
    const b=this.boss!;
    const bHalfW=b.w/2+4;
    b.spin+=(.8+b.phase*.3)*dt;
    if(b.y<130)b.y+=1.4*dt;
    b.phase=b.hp/b.maxHp>.66?1:b.hp/b.maxHp>.32?2:3;
    b.x+=b.dir*(1.6+b.phase*.5)*dt;
    if(b.x<bHalfW){b.x=bHalfW;b.dir=1}else if(b.x>this.w-bHalfW){b.x=this.w-bHalfW;b.dir=-1}
    b.shot-=dt;
    if(b.shot>0)return;

    const tier=b.tier;
    if(tier===1){// Void Tyrant — spread + ring
      if(b.phase===1)for(let i=-2;i<=2;i++)this.enemyShots.push({x:b.x+i*22,y:b.y+42,vx:i*.35,vy:4.4});
      if(b.phase===2){const a=Math.atan2(this.player.y-b.y,this.player.x-b.x);for(let i=-2;i<=2;i++)this.enemyShots.push({x:b.x,y:b.y+35,vx:Math.cos(a+i*.15)*4.4,vy:Math.sin(a+i*.15)*4.4})}
      if(b.phase===3)for(let i=0;i<10;i++){const a=(i/10)*Math.PI*2+now*.001;this.enemyShots.push({x:b.x,y:b.y,vx:Math.cos(a)*3.6,vy:Math.sin(a)*3.6})}
      b.shot=[0,62,44,29][b.phase];
    } else if(tier===2){// Dreadnought — homing missiles + massive spread
      if(b.phase===1){
        for(let i=-3;i<=3;i++)this.enemyShots.push({x:b.x+i*24,y:b.y+50,vx:i*.28,vy:3.8,color:"#ff4400"});
      }
      if(b.phase===2){
        // homing missile salvo
        for(let i=0;i<3;i++)this.enemyShots.push({x:b.x+(i-1)*60,y:b.y+40,vx:(i-1)*.5,vy:2.5,homing:true,color:"#ff6600"});
      }
      if(b.phase===3){
        // homing + spread combo
        for(let i=0;i<4;i++)this.enemyShots.push({x:b.x+(i-1.5)*50,y:b.y+40,vx:(i-1.5)*.4,vy:2.2,homing:true,color:"#ff4400"});
        for(let i=0;i<8;i++){const a=(i/8)*Math.PI+now*.0005;this.enemyShots.push({x:b.x,y:b.y+30,vx:Math.cos(a)*3.2,vy:Math.sin(a)*3.2+1,color:"#ff4400"})}
      }
      b.shot=[0,55,40,24][b.phase];
    } else if(tier===3){// Swarm Queen — spawns minions + fan shots
      if(b.phase===1){
        const a=Math.atan2(this.player.y-b.y,this.player.x-b.x);
        for(let i=-3;i<=3;i++)this.enemyShots.push({x:b.x,y:b.y+40,vx:Math.cos(a+i*.2)*3.8,vy:Math.sin(a+i*.2)*3.8,color:"#cc44ff"});
      }
      if(b.phase>=2){
        // spawn a mini scout drone
        const dx=Math.random()>.5?1:-1;
        this.foes.push({x:b.x+dx*60,y:b.y+60,w:32,h:36,hp:1,maxHp:1,speed:1.4*(1+this.wave*.04),shot:20,type:"scout",phase:Math.random()*Math.PI*2,pattern:0,cloak:0,burstLeft:0});
        const a=Math.atan2(this.player.y-b.y,this.player.x-b.x);
        for(let i=-4;i<=4;i++)this.enemyShots.push({x:b.x,y:b.y+40,vx:Math.cos(a+i*.18)*4,vy:Math.sin(a+i*.18)*4,color:"#dd55ff"});
      }
      if(b.phase===3){
        // radial burst
        for(let i=0;i<12;i++){const a=(i/12)*Math.PI*2;this.enemyShots.push({x:b.x,y:b.y,vx:Math.cos(a)*3.8,vy:Math.sin(a)*3.8,color:"#ff44cc"})}
      }
      b.shot=[0,58,42,26][b.phase];
    } else if(tier===4){// Vortex — spinning spiral + pull
      const spiralCount=b.phase===3?16:b.phase===2?12:8;
      for(let i=0;i<spiralCount;i++){
        const a=(i/spiralCount)*Math.PI*2+b.spin*.4;
        const spd=3.2+b.phase*.6;
        this.enemyShots.push({x:b.x,y:b.y,vx:Math.cos(a)*spd,vy:Math.sin(a)*spd,color:"#44aaff"});
      }
      if(b.phase>=2){
        // homing lightning bolt
        this.enemyShots.push({x:b.x,y:b.y+30,vx:0,vy:2,homing:true,color:"#88ccff"});
      }
      b.shot=[0,50,36,22][b.phase];
    }
  }

  private collisions(now:number){
    for(let i=this.foes.length-1;i>=0;i--){
      const e=this.foes[i];
      const alpha=e.type==="phantom"?e.cloak:.99;
      if(alpha<.15)continue;// phantom fully cloaked = invulnerable
      for(let j=this.shots.length-1;j>=0;j--)if(this.overlap(e,this.shots[j],5,14)){
        this.shots.splice(j,1);e.hp--;
        this.burst(e.x,e.y,e.type==="phantom"?"#44ff88":e.type==="interceptor"?"#00ffaa":e.type==="bomber"?"#ff5500":"#00fff2",4);
        if(e.hp<=0){
          const pts={scout:12,interceptor:18,tank:28,bomber:35,phantom:45}[e.type]||12;
          this.kill(pts,e.x,e.y,now);this.maybeDrop(e.x,e.y);this.foes.splice(i,1);
        }
        break;
      }
    }
    if(this.boss)for(let j=this.shots.length-1;j>=0;j--)if(this.overlap(this.boss,this.shots[j],5,14)){
      this.shots.splice(j,1);this.boss.hp--;
      if(this.boss.hp<=0){
        const b=this.boss;this.kill(350+b.tier*120,b.x,b.y,now);
        this.burst(b.x,b.y,"#ff2e88",80);
        this.pickups.push({x:b.x,y:b.y,key:"life",spin:0});
        this.boss=null;this.shake=26;break;
      }
    }
    for(let i=this.foes.length-1;i>=0;i--)if(this.overlap(this.player,this.foes[i])){this.burst(this.foes[i].x,this.foes[i].y,"#ff2e88",16);this.foes.splice(i,1);this.hit(now)}
    for(let i=this.enemyShots.length-1;i>=0;i--)if(this.overlap(this.player,this.enemyShots[i],7,18)){this.enemyShots.splice(i,1);this.hit(now)}
    for(let i=this.pickups.length-1;i>=0;i--)if(this.overlap(this.player,this.pickups[i],28,28)){this.applyPower(this.pickups[i].key,now);this.burst(this.pickups[i].x,this.pickups[i].y,POWER[this.pickups[i].key].color,18);this.pickups.splice(i,1)}
  }

  private applyPower(key:PowerKey,now:number){const p=POWER[key];if(key==="life")this.lives=Math.min(5,this.lives+1);else{const prop=(key+"Until") as "rapidUntil"|"spreadUntil"|"shieldUntil";this.player[prop]=Math.max(this.player[prop],now)+p.duration}}
  private maybeDrop(x:number,y:number){if(Math.random()>.17)return;const bag:PowerKey[]=["rapid","rapid","spread","spread","shield","life"];this.pickups.push({x,y,key:bag[Math.floor(Math.random()*bag.length)],spin:0})}
  private kill(base:number,x:number,y:number,now:number){this.combo=now<this.comboUntil?Math.min(12,this.combo+1):1;this.comboUntil=now+2200;this.bestCombo=Math.max(this.bestCombo,this.combo);this.score+=base*this.combo;this.burst(x,y,"#ffb100",12)}
  private hit(now:number){if(now<this.player.invulnerableUntil)return;if(now<this.player.shieldUntil){this.player.shieldUntil=0;this.player.invulnerableUntil=now+650;this.burst(this.player.x,this.player.y,"#a86bff",24);return}this.lives--;this.combo=1;this.player.invulnerableUntil=now+1400;this.shake=14;this.burst(this.player.x,this.player.y,"#ff2e88",24);if(this.lives<=0){this.playing=false;this.ended(this.score,this.wave,this.bestCombo)}}
  private overlap(a:{x:number;y:number;w:number;h:number},b:{x:number;y:number;w?:number;h?:number},w?:number,h?:number){return Math.abs(a.x-b.x)<(a.w+(b.w||w||0))/2&&Math.abs(a.y-b.y)<(a.h+(b.h||h||0))/2}
  private burst(x:number,y:number,color:string,n:number){for(let i=0;i<n;i++)this.particles.push({x,y,vx:(Math.random()-.5)*6,vy:(Math.random()-.5)*6,life:18+Math.random()*20,color,size:Math.random()*3+1})}
  private emitHud(now:number,force=false){
    if(!force&&now-this.lastHud<80)return;this.lastHud=now;
    const powers=(["rapid","spread","shield"] as const).flatMap(key=>{const end=this.player[(key+"Until") as "rapidUntil"],p=POWER[key],remaining=end-now;return remaining>0?[{key,label:p.label,color:p.color,remaining,percent:Math.min(1,remaining/p.duration)}]:[]});
    this.hud({score:this.score,wave:this.wave,lives:this.lives,combo:this.combo,powers,boss:this.boss?{hp:this.boss.hp/this.boss.maxHp,phase:this.boss.phase,name:BOSS_NAMES[this.boss.tier]||"BOSS"}:null});
  }
  private sprite(key:string,x:number,y:number,w:number,h=w,rotation=0,alpha=1){if(!this.atlas.complete)return;const [cx,cy]=SPRITES[key],cell=this.atlas.naturalWidth/3;this.ctx.save();this.ctx.translate(x,y);this.ctx.rotate(rotation);this.ctx.globalAlpha=alpha;this.ctx.drawImage(this.atlas,cx*cell,cy*cell,cell,cell,-w/2,-h/2,w,h);this.ctx.restore()}

  // Procedural drawing for new enemy types
  private drawInterceptor(x:number,y:number,alpha:number){
    const c=this.ctx;c.save();c.translate(x,y);c.globalAlpha=alpha;
    // sleek cyan fighter - swept wings
    c.fillStyle="#002233";c.beginPath();c.moveTo(0,-22);c.lineTo(-30,14);c.lineTo(-8,6);c.lineTo(0,16);c.lineTo(8,6);c.lineTo(30,14);c.closePath();c.fill();
    c.fillStyle="#00e8ff";c.beginPath();c.moveTo(0,-22);c.lineTo(-12,8);c.lineTo(0,10);c.lineTo(12,8);c.closePath();c.fill();
    c.strokeStyle="#00ffdd";c.lineWidth=1.5;c.shadowColor="#00ffdd";c.shadowBlur=8;c.stroke();
    // engine glow
    c.fillStyle="#00ffee";c.shadowBlur=12;c.fillRect(-5,10,3,8);c.fillRect(2,10,3,8);
    c.restore();
  }
  private drawBomber(x:number,y:number,alpha:number){
    const c=this.ctx;c.save();c.translate(x,y);c.globalAlpha=alpha;
    // wide dark red armoured hull
    c.fillStyle="#330800";c.beginPath();c.moveTo(-32,-12);c.lineTo(32,-12);c.lineTo(36,4);c.lineTo(20,20);c.lineTo(-20,20);c.lineTo(-36,4);c.closePath();c.fill();
    c.fillStyle="#cc3300";c.beginPath();c.moveTo(-18,-12);c.lineTo(18,-12);c.lineTo(14,6);c.lineTo(-14,6);c.closePath();c.fill();
    // bomb bay
    c.fillStyle="#ff5500";c.shadowColor="#ff5500";c.shadowBlur=14;c.beginPath();c.ellipse(0,16,11,7,0,0,Math.PI*2);c.fill();
    // wing cannons
    c.fillStyle="#882200";c.fillRect(-38,0,8,6);c.fillRect(30,0,8,6);
    c.restore();
  }
  private drawPhantom(x:number,y:number,alpha:number,now:number){
    const c=this.ctx;c.save();c.translate(x,y);c.globalAlpha=alpha*.85;
    const pulse=.5+.5*Math.sin(now/300);
    // ghostly alien body
    c.fillStyle=`rgba(30,200,80,${.6+pulse*.3})`;
    c.beginPath();c.ellipse(0,0,18,24,0,0,Math.PI*2);c.fill();
    c.strokeStyle=`rgba(100,255,150,${.5+pulse*.4})`;c.lineWidth=2;
    c.shadowColor="#44ff88";c.shadowBlur=16+pulse*10;c.stroke();
    // tendrils
    for(let i=0;i<4;i++){
      const a=i*Math.PI/2+now*.002;
      c.beginPath();c.moveTo(Math.cos(a)*14,Math.sin(a)*14);c.lineTo(Math.cos(a)*28,Math.sin(a)*24);
      c.strokeStyle=`rgba(80,255,120,${.4+pulse*.3})`;c.lineWidth=1.5;c.shadowBlur=10;c.stroke();
    }
    // eye glow
    c.fillStyle="#aaffcc";c.shadowColor="#aaffcc";c.shadowBlur=20;c.beginPath();c.ellipse(0,-4,5,4,0,0,Math.PI*2);c.fill();
    c.restore();
  }

  // Procedural boss drawing
  private drawDreadnought(x:number,y:number,w:number,h:number,phase:number,now:number){
    const c=this.ctx;c.save();c.translate(x,y);
    // massive armoured battleship
    c.fillStyle="#111418";c.beginPath();c.moveTo(0,-h/2);c.lineTo(-w/2+20,h/3);c.lineTo(-w/2,h/2);c.lineTo(w/2,h/2);c.lineTo(w/2-20,h/3);c.closePath();c.fill();
    // hull plates
    c.fillStyle="#1e2530";c.fillRect(-w/3,-h/3,w*.66,h*.55);
    // red glow core
    const coreCol=phase===3?"#ff2200":phase===2?"#ff4400":"#ff6600";
    c.fillStyle=coreCol;c.shadowColor=coreCol;c.shadowBlur=22+Math.sin(now/200)*8;
    c.beginPath();c.ellipse(0,0,18,14,0,0,Math.PI*2);c.fill();
    // side cannons
    c.fillStyle="#0a0e14";for(const sx of[-w/2+8,w/2-8]){c.fillRect(sx-6,h/4-16,12,30);c.fillStyle="#ff4400";c.shadowColor="#ff4400";c.shadowBlur=12;c.beginPath();c.ellipse(sx,h/4+16,7,7,0,0,Math.PI*2);c.fill();c.fillStyle="#0a0e14";}
    // cockpit window
    c.fillStyle="#ff220055";c.shadowColor="#ff2200";c.shadowBlur=14;c.beginPath();c.ellipse(0,-h/3,20,12,0,0,Math.PI*2);c.fill();
    c.restore();
  }
  private drawSwarmQueen(x:number,y:number,w:number,h:number,phase:number,now:number){
    const c=this.ctx;c.save();c.translate(x,y);
    const pulse=.5+.5*Math.sin(now/220);
    // organic carapace body
    c.fillStyle="#1a0030";c.beginPath();c.ellipse(0,0,w/2,h/2,0,0,Math.PI*2);c.fill();
    c.fillStyle="#6600cc";c.strokeStyle="#aa44ff";c.lineWidth=2;
    c.shadowColor="#aa44ff";c.shadowBlur=16+pulse*12;c.beginPath();c.ellipse(0,0,w/2-12,h/2-12,0,0,Math.PI*2);c.fill();c.stroke();
    // limbs
    for(let i=0;i<6;i++){
      const a=(i/6)*Math.PI*2+now*.0008;const lx=Math.cos(a)*(w/2-8),ly=Math.sin(a)*(h/2-6);
      c.beginPath();c.moveTo(lx*.5,ly*.5);c.lineTo(lx,ly);c.quadraticCurveTo(lx*1.4+Math.sin(now*.003+i)*8,ly*1.3,lx*1.6+Math.cos(now*.002+i)*6,ly*1.5);
      c.strokeStyle=`rgba(180,80,255,${.5+pulse*.4})`;c.lineWidth=3;c.shadowBlur=10;c.stroke();
    }
    // glowing core
    const cCol=phase===3?"#ff44cc":phase===2?"#dd33ff":"#cc44ff";
    c.fillStyle=cCol;c.shadowColor=cCol;c.shadowBlur=24+pulse*14;
    c.beginPath();c.ellipse(0,0,16,16,0,0,Math.PI*2);c.fill();
    // eyes
    for(const [ex,ey] of [[-20,-12],[20,-12],[0,-28]]){
      c.fillStyle="#ff88ff";c.shadowColor="#ff44ff";c.shadowBlur=14;c.beginPath();c.ellipse(ex,ey,5,5,0,0,Math.PI*2);c.fill();
    }
    c.restore();
  }
  private drawVortex(x:number,y:number,w:number,h:number,spin:number,phase:number,now:number){
    const c=this.ctx;c.save();c.translate(x,y);
    // spinning storm entity - NOT hexagonal, irregular jagged silhouette
    c.rotate(spin*.012);
    const arms=7;
    c.fillStyle="#001122";c.beginPath();
    for(let i=0;i<arms*2;i++){
      const a=(i/arms)*Math.PI;const r=i%2===0?w/2:w/4;
      i===0?c.moveTo(Math.cos(a)*r,Math.sin(a)*r):c.lineTo(Math.cos(a)*r,Math.sin(a)*r);
    }
    c.closePath();c.fill();
    // electric rings
    for(let ring=0;ring<3;ring++){
      const rr=14+ring*18;const electricCol=ring===0?"#88ccff":ring===1?"#4499ff":"#2277ff";
      c.strokeStyle=electricCol;c.lineWidth=2-ring*.4;c.shadowColor=electricCol;c.shadowBlur=12+ring*6;
      c.beginPath();c.arc(0,0,rr,0,Math.PI*2);c.stroke();
    }
    // lightning arcs
    c.rotate(-spin*.024);
    for(let i=0;i<5;i++){
      const a=(i/5)*Math.PI*2+now*.003;
      c.beginPath();c.moveTo(0,0);
      let lx=0,ly=0;
      for(let seg=0;seg<4;seg++){
        lx+=Math.cos(a+seg*.3)*(8+Math.random()*8);
        ly+=Math.sin(a+seg*.3)*(8+Math.random()*8);
        c.lineTo(lx,ly);
      }
      c.strokeStyle=`rgba(100,180,255,${.4+Math.random()*.5})`;c.lineWidth=1.5;c.shadowColor="#44aaff";c.shadowBlur=8;c.stroke();
    }
    // core
    const vortCol=phase===3?"#ff8844":phase===2?"#44aaff":"#88ddff";
    c.fillStyle=vortCol;c.shadowColor=vortCol;c.shadowBlur=30;c.beginPath();c.arc(0,0,12,0,Math.PI*2);c.fill();
    c.restore();
  }

  private draw(now:number,dt:number){
    const c=this.ctx;c.save();
    if(this.shake>0){c.translate((Math.random()-.5)*this.shake,(Math.random()-.5)*this.shake);this.shake*=.84}
    c.fillStyle="#03040a";c.fillRect(-20,-20,this.w+40,this.h+40);
    // nebula background
    for(const n of this.nebula){c.globalAlpha=.04;const g=c.createRadialGradient(n.x,n.y,0,n.x,n.y,n.r);g.addColorStop(0,n.color+".15)");g.addColorStop(1,n.color+"0)");c.fillStyle=g;c.fillRect(0,0,this.w,this.h)}c.globalAlpha=1;
    // stars
    for(const s of this.stars){s.y+=s.v*(this.playing&&!this.paused?dt:.25);if(s.y>this.h){s.y=0;s.x=Math.random()*this.w}c.globalAlpha=.3+s.s*.22;c.fillStyle="#c9e7ff";c.fillRect(s.x,s.y,s.s,s.s)}c.globalAlpha=1;
    // player shots
    c.fillStyle="#00fff2";c.shadowColor="#00fff2";c.shadowBlur=9;for(const s of this.shots)c.fillRect(s.x-2,s.y-10,4,14);c.shadowBlur=0;
    // enemy shots
    for(const s of this.enemyShots){
      const col=s.color||"#ff2e88";
      c.fillStyle=col;c.shadowColor=col;c.shadowBlur=s.homing?14:8;
      if(s.homing){c.beginPath();c.arc(s.x,s.y,5,0,Math.PI*2);c.fill();}
      else this.sprite("plasma",s.x,s.y,13,25,Math.atan2(s.vy,s.vx)+Math.PI/2);
    }
    c.shadowBlur=0;
    // enemies
    for(const e of this.foes){
      const alpha=e.type==="phantom"?Math.max(.08,e.cloak):.99;
      if(e.type==="interceptor")this.drawInterceptor(e.x,e.y,alpha);
      else if(e.type==="bomber")this.drawBomber(e.x,e.y,alpha);
      else if(e.type==="phantom")this.drawPhantom(e.x,e.y,alpha,now);
      else this.sprite(e.type,e.x,e.y,e.w*1.35,e.h*1.35,e.type==="tank"?Math.PI:0);
      // hp bar for enemies with > 1 max hp
      if(e.maxHp>1&&e.hp<e.maxHp){
        const bw=40;c.fillStyle="#251424";c.fillRect(e.x-bw/2,e.y-e.h*.72,bw,3);
        const hpCol={interceptor:"#00ffaa",bomber:"#ff5500",phantom:"#44ff88",tank:"#ffb100",scout:"#9a64ff"}[e.type];
        c.fillStyle=hpCol;c.fillRect(e.x-bw/2,e.y-e.h*.72,bw*e.hp/e.maxHp,3);
      }
    }
    // boss
    if(this.boss){
      const b=this.boss;
      if(b.tier===2)this.drawDreadnought(b.x,b.y,b.w,b.h,b.phase,now);
      else if(b.tier===3)this.drawSwarmQueen(b.x,b.y,b.w,b.h,b.phase,now);
      else if(b.tier===4)this.drawVortex(b.x,b.y,b.w,b.h,b.spin,b.phase,now);
      else this.sprite("boss",b.x,b.y,b.w,b.h);
      // boss hp bar glow
      const bossCol={1:"#ff2e88",2:"#ff4400",3:"#cc44ff",4:"#44aaff"}[b.tier as 1|2|3|4]||"#ff2e88";
      c.strokeStyle=bossCol;c.lineWidth=1.5;c.shadowColor=bossCol;c.shadowBlur=12;
      c.strokeRect(b.x-b.w/2,b.y-b.h/2,b.w,b.h);c.shadowBlur=0;
    }
    // pickups
    for(const p of this.pickups){c.shadowColor=POWER[p.key].color;c.shadowBlur=18;const size=40+Math.sin(p.spin)*4;this.sprite(p.key,p.x,p.y,size,size,p.spin);c.shadowBlur=0}
    // particles
    for(const p of this.particles){c.globalAlpha=Math.min(1,p.life/18);c.fillStyle=p.color;const sz=p.size||3;c.fillRect(p.x-sz/2,p.y-sz/2,sz,sz)}c.globalAlpha=1;
    // player
    if(this.playing){
      const blink=now<this.player.invulnerableUntil&&Math.floor(now/90)%2===0;
      this.sprite("player",this.player.x,this.player.y,70,76,0,blink?.25:1);
      if(now<this.player.shieldUntil){c.strokeStyle="#a86bff";c.lineWidth=2;c.shadowColor="#a86bff";c.shadowBlur=13;c.globalAlpha=.7+Math.sin(now/90)*.2;c.beginPath();c.arc(this.player.x,this.player.y,38,0,Math.PI*2);c.stroke();c.globalAlpha=1;c.shadowBlur=0}
    }
    if(this.paused){c.fillStyle="rgba(2,3,10,.58)";c.fillRect(0,0,this.w,this.h);c.fillStyle="#fff";c.font="18px monospace";c.textAlign="center";c.fillText("MISSION PAUSED",this.w/2,this.h/2)}
    c.restore();
  }
}

function SpriteIcon({kind}:{kind:PowerKey}){const [x,y]=SPRITES[kind];return <span className="powerIcon" style={{backgroundPosition:`${x*50}% ${y*50}%`}} aria-hidden="true"/>}

export default function GameClient(){
  const canvas=useRef<HTMLCanvasElement>(null);const engine=useRef<GalaxyEngine|null>(null);
  const [screen,setScreen]=useState<"intro"|"playing"|"over">("intro");const [hud,setHud]=useState<Hud>(EMPTY_HUD);const [paused,setPaused]=useState(false);const [name,setName]=useState("");const [result,setResult]=useState({score:0,wave:0,combo:1,best:0});
  useEffect(()=>{if(!canvas.current)return;const e=new GalaxyEngine(canvas.current,setHud,(score,wave,combo)=>{const best=Math.max(score,Number(localStorage.getItem("galaxy-best")||0));localStorage.setItem("galaxy-best",String(best));setResult({score,wave,combo,best});setScreen("over")});engine.current=e;
    const resize=()=>e.resize(),keydown=(ev:KeyboardEvent)=>{e.key(ev.key,true);if(ev.key==="p"||ev.key==="Escape")setPaused(e.togglePause())},keyup=(ev:KeyboardEvent)=>e.key(ev.key,false);window.addEventListener("resize",resize);window.addEventListener("keydown",keydown);window.addEventListener("keyup",keyup);return()=>{e.destroy();window.removeEventListener("resize",resize);window.removeEventListener("keydown",keydown);window.removeEventListener("keyup",keyup)}},[]);
  const launch=()=>{engine.current?.start();setPaused(false);setScreen("playing")};
  const bossName=hud.boss?.name||"BOSS";
  return <main className="gameShell">
    <canvas ref={canvas} className="gameCanvas" onPointerDown={e=>engine.current?.steer(e.clientX,e.clientY)} onPointerMove={e=>{if(e.buttons||e.pointerType==="touch")engine.current?.steer(e.clientX,e.clientY)}}/>
    <div className="scanlines"/>
    {screen==="playing"&&<>
      <header className="hud"><span>SCORE {hud.score.toLocaleString()}</span><span className="wave">{hud.boss?bossName:`WAVE ${hud.wave}`}</span><span className="lives">{"♥ ".repeat(hud.lives)}</span></header>
      <div className="mission">THREAT {String(hud.wave).padStart(2,"0")} <i/> CHAIN ×{hud.combo}</div>
      <button className="pause" onClick={()=>setPaused(engine.current?.togglePause()||false)} aria-label={paused?"Resume":"Pause"}>{paused?"▶":"Ⅱ"}</button>
      <aside className="powerRail"><span className="railTitle">ACTIVE SYSTEMS</span>{hud.powers.map(p=><div className={`powerCard ${p.remaining<2500?"warning":""}`} key={p.key} style={{"--power":p.color} as React.CSSProperties}><SpriteIcon kind={p.key}/><div><strong>{p.label}</strong><span>{(p.remaining/1000).toFixed(1)}s{p.remaining<2500?" · ENDING":""}</span><div className="meter"><i style={{transform:`scaleX(${p.percent})`}}/></div></div></div>)}</aside>
      {hud.boss&&<div className="bossBar"><div><span>{bossName}</span><span>PHASE {hud.boss.phase} · {Math.ceil(hud.boss.hp*100)}%</span></div><div className="bossTrack"><i style={{transform:`scaleX(${hud.boss.hp})`}}/></div></div>}
    </>}
    {screen==="intro"&&<section className="overlay intro"><div className="eyebrow">SECTOR DEFENCE PROTOCOL</div><h1>GALAXY<br/><em>SIEGE</em></h1><p>Survive an endless escalating assault. Every fifth wave awakens a new Void Commander.</p><input value={name} onChange={e=>setName(e.target.value.slice(0,16))} placeholder="PILOT CALLSIGN" aria-label="Pilot callsign"/><button onClick={launch}>LAUNCH MISSION <span>→</span></button><div className="controls"><span>DRAG / ARROWS</span><span>AUTO-FIRE</span><span>P TO PAUSE</span></div></section>}
    {screen==="over"&&<section className="overlay over"><div className="eyebrow">SIGNAL LOST</div><h2>MISSION<br/>ENDED</h2><div className="resultGrid"><div><span>SCORE</span><strong>{result.score.toLocaleString()}</strong></div><div><span>WAVE</span><strong>{result.wave}</strong></div><div><span>BEST CHAIN</span><strong>×{result.combo}</strong></div></div><p>{name||"PILOT"} · PERSONAL BEST {result.best.toLocaleString()}</p><button onClick={launch}>RE-ENGAGE <span>↻</span></button></section>}
  </main>
}
