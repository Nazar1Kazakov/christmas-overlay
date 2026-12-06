const fs=require('fs'),vm=require('vm'),assert=require('assert');
const source=fs.readFileSync(__dirname+'/../src/Engine.js','utf8').replace(/^\.pragma library\n/,'');
const E={};vm.createContext(E);vm.runInContext(source,E);
const cfg={...JSON.parse(fs.readFileSync(__dirname+'/../config/defaults.json','utf8')),
    density:0,snowfall:false,plowSpeed:120,plowCooldownSeconds:360};
function approx(a,b,eps=.1){assert(Math.abs(a-b)<eps,`${a} differs from ${b}`);}
const s=E.create(320,240,123);E.initialize(s,cfg);
assert(s.cells.length===40);
assert(E.meanHeight(s)>7&&E.meanHeight(s)<9,'initial blanket not 6-10px');
assert(E.maxHeight(s)-Math.min(...s.cells)<2,'initial blanket too uneven');
for(let i=1;i<s.cells.length;i++)assert(Math.abs(s.cells[i]-s.cells[i-1])<.25,'sharp initial edge');
const restored=E.create(320,240,456);E.initialize(restored,cfg,E.snapshot(s));
for(let i=0;i<s.cells.length;i++)approx(restored.cells[i],s.cells[i],.01);
const first=E.mass(s);
const ballIndex=E.addBall(s,80,230,cfg);
assert(ballIndex>=0,'initial blanket cannot make a ball');
approx(first-E.mass(s),s.balls[ballIndex].mass,.001);
const priorBall=s.balls[ballIndex].mass;
for(let x=81;x<160;x+=4)E.dragBall(s,s.balls[ballIndex],x,226,cfg,.04);
assert(s.balls[ballIndex].mass>priorBall,'rolling did not add snow');
const beforePlow=E.mass(s);s.cells.fill(32);const seeded=E.mass(s);
E.step(s,1.1,cfg);assert(s.plow,'automatic plow did not start above threshold');
for(let i=0;i<220;i++)E.step(s,1/30,cfg);
assert(!s.plow,'plow did not leave screen');
assert(s.plowRuns===1,'plow spawned repeatedly');
assert(E.maxHeight(s)<=cfg.plowResidualHeight+.01,'plow did not leave thin residual');
const postPlow=E.mass(s);
assert(s.lastPlowRemoved>seeded-postPlow-.01,'removed mass was not tracked');
s.cells.fill(32);
for(let i=0;i<100;i++)E.step(s,1/30,cfg);
assert(s.plowRuns===1,'cooldown did not suppress repeated plow');
assert(E.callPlow(s,cfg,true),'manual plow did not override cooldown');
const sweep=E.create(640,480,67);
const sweepCfg={...cfg,plowSpeed:300,snowplowScale:1.18};
E.initialize(sweep,sweepCfg);sweep.cells.fill(31);
assert(E.callPlow(sweep,sweepCfg,true));
const initialX=sweep.plow.x;
approx(initialX,-76*1.18,.001);
E.step(sweep,.1,sweepCfg,true);
approx(sweep.plow.x,initialX,.001);
E.advancePlow(sweep,.25,sweepCfg);
approx(sweep.plow.x,initialX+75,.001);
approx(sweep.plow.wheel*.80,75/(6.25*1.18),.001);
const blade=sweep.plow.x+63*1.18;
assert(sweep.cells[Math.floor((blade-16)/8)]<6 && sweep.cells[Math.ceil((blade+12)/8)]===31,
    'scaled blade did not clear behind its position while leaving the bank in front intact');
while(sweep.plow)E.advancePlow(sweep,.35,sweepCfg);
assert(E.maxHeight(sweep)<=sweepCfg.plowResidualHeight+.45,'late plow frames left uncut gaps');
approx(E.mass(sweep)+sweep.exportedSnow,31*sweep.cells.length,.001);
const t=E.create(320,240,99);E.initialize(t,cfg);t.cells.fill(30);
assert(!E.devFill(t,33,cfg),'test fill enabled by default');
assert(E.devFill(t,33,{...cfg,devTestMode:true}),'test fill unavailable when explicitly enabled');
const ballCfg={...cfg,snowman:true,snowfall:false,snowplow:false};
function modelBall(x,y,r,{vx=0,vy=0,held=false,grounded=false}={}){
    return {x,y,r,mass:((r-7)/2.5)**2,roll:0,vx,vy,held,grounded,support:null,contact:false,squash:0,broken:false};
}
const base=modelBall(170,E.groundY(t,170,ballCfg)-27,27,{grounded:true});
const torso=modelBall(179,base.y-27-20+5,20,{held:true});
t.balls=[base,torso];
E.dragBall(t,torso,179,base.y-27-20+3,ballCfg,.04);
assert(t.stackPreview && t.stackPreview.x===base.x,'stack target did not preview alignment');
assert(!E.releaseBall(t,torso,ballCfg,0) && torso.support===base,'the middle ball did not snap to the base');
const head=modelBall(172,torso.y-20-13,13,{held:true});t.balls.push(head);
assert(E.releaseBall(t,head,ballCfg,0),'three compatible sizes did not assemble');
assert(t.snowmen.length===1&&t.balls.length===0&&t.snowmenDirty);

const thin=E.create(640,480,6);E.initialize(thin,ballCfg);thin.cells.fill(.94);
const thinMass=E.mass(thin);
assert(E.addBall(thin,270,479,ballCfg)>=0,'thin snow did not make a small ball');
approx(thinMass-E.mass(thin),thin.balls[0].mass,.001);
thin.cells.fill(.05);
const depleted=E.mass(thin);
assert(E.addBall(thin,170,479,ballCfg)<0,'insufficient snow spawned a ball');
approx(E.mass(thin),depleted,.001);

const impact=E.create(640,480,28);E.initialize(impact,ballCfg);
const gentle=modelBall(110,E.groundY(impact,110,ballCfg)-28,16,{held:true});
impact.balls.push(gentle);E.releaseBall(impact,gentle,ballCfg,0);
const releaseY=gentle.y;
E.step(impact,.07,ballCfg);
assert(gentle.y>releaseY && gentle.vy>0,'released body did not accelerate downwards');
E.step(impact,.7,ballCfg);
assert(gentle.grounded&&gentle.vy===0&&!impact.ballsAwake,'low impact did not settle the body');
const medium=modelBall(300,E.groundY(impact,300,ballCfg)-16-65,16,{held:true});
impact.balls.push(medium);E.releaseBall(impact,medium,ballCfg,0);
for(let i=0;i<80&&medium.squash===0;i++)E.step(impact,1/120,ballCfg);
assert(medium.squash>0&&impact.ballBreaks===0,'medium impact did not compress an intact ball');
const high=modelBall(500,40,18,{held:true});
impact.balls.push(high);E.releaseBall(impact,high,ballCfg,0);
const floorMass=E.mass(impact);
for(let i=0;i<140&&impact.ballBreaks===0;i++)E.step(impact,1/120,ballCfg);
assert(impact.ballBreaks===1&&impact.ballFragments.length>0&&!impact.balls.includes(high),'high impact did not fragment the ball');
E.step(impact,1.5,ballCfg);
assert(impact.ballFragments.length===0,'fragments failed to settle');
approx(impact.ballFragmentLanded,high.mass,.001);
approx(E.mass(impact)-floorMass,high.mass,.001);

const collision=E.create(640,480,14);E.initialize(collision,ballCfg);
const leftBall=modelBall(260,140,18,{vx:540}),rightBall=modelBall(301,140,18);
collision.balls=[leftBall,rightBall];collision.ballsAwake=true;
E.step(collision,.1,ballCfg);
assert(collision.ballCollisions>0 && rightBall.vx>0 && leftBall.vx<540,'ball contact transferred no momentum');
assert(Math.hypot(rightBall.x-leftBall.x,rightBall.y-leftBall.y)>=36-.1,'collision interpenetration persisted');
collision.balls=[modelBall(200,110,17,{vx:900}),modelBall(242,110,17,{vx:-900})];
E.step(collision,.058,ballCfg);
assert(collision.ballBreaks>=1,'opposing fast balls tunneled through each other');

const snowmanTarget=E.create(640,480,29);E.initialize(snowmanTarget,ballCfg);
const target={x:300,r:[25,19,12]};snowmanTarget.snowmen.push(target);
const targetY=E.snowmanCenters(target.r,E.snowmanFoot(snowmanTarget,target,ballCfg))[1];
const thrown=modelBall(target.x,targetY,12,{held:true,vx:540});
snowmanTarget.balls.push(thrown);
E.step(snowmanTarget,.12,ballCfg);
assert(snowmanTarget.balls.includes(thrown),'a held ball broke when carried into the snowman');
thrown.x=238;
E.releaseBall(snowmanTarget,thrown,ballCfg,1);
E.step(snowmanTarget,.12,ballCfg);
assert(!snowmanTarget.balls.includes(thrown)&&snowmanTarget.ballBreaks===1,'throw through snowman did not break');
assert(snowmanTarget.snowmen[0]===target,'snowball destroyed the snowman');
E.step(snowmanTarget,1.5,ballCfg);
approx(snowmanTarget.ballFragmentLanded,thrown.mass,.001);
const miss=modelBall(238,targetY-130,12,{held:true,vx:540});
snowmanTarget.balls.push(miss);
E.releaseBall(snowmanTarget,miss,ballCfg,1);
E.step(snowmanTarget,.2,ballCfg);
assert(snowmanTarget.balls.includes(miss),'a throw above the snowman broke in midair');

const snowmanScene=E.create(640,480,22);E.initialize(snowmanScene,ballCfg);
const lifted={x:240,r:[25,19,12]};snowmanScene.snowmen.push(lifted);
const groundAtStart=E.snowmanFoot(snowmanScene,lifted,ballCfg);
E.holdSnowman(snowmanScene,lifted,ballCfg);
E.dragSnowman(snowmanScene,lifted,260,groundAtStart-48,ballCfg,.08);
assert(lifted.motion.held && lifted.motion.foot<groundAtStart-40,'lift did not move the whole snowman');
E.releaseSnowman(snowmanScene,lifted,ballCfg,0);
E.step(snowmanScene,.12,ballCfg);
assert(lifted.motion && lifted.motion.vy>70 && lifted.motion.foot>groundAtStart-48,'released snowman did not fall');
E.step(snowmanScene,.7,ballCfg);
assert(!lifted.motion && !snowmanScene.ballsAwake && snowmanScene.snowmen.length===1,'gentle drop did not settle intact');
assert(snowmanScene.snowmenDirty,'intact landing did not update persisted position');

const bankBeforeThrow=E.mass(snowmanScene);
E.holdSnowman(snowmanScene,lifted,ballCfg);
E.dragSnowman(snowmanScene,lifted,260,70,ballCfg,.14);
E.dragSnowman(snowmanScene,lifted,301,lifted.motion.foot,ballCfg,.05);
E.releaseSnowman(snowmanScene,lifted,ballCfg,.9);
assert(lifted.motion.vx>600,'throw had no release momentum');
for(let i=0;i<120 && !snowmanScene.snowmanBreaks;i++)E.step(snowmanScene,.02,ballCfg);
assert(snowmanScene.snowmanBreaks===1&&snowmanScene.snowmen.length===0,'hard snowman landing did not shatter');
assert(snowmanScene.ballFragments.length>12&&snowmanScene.ballFragments.length<=48,'snowman debris was absent or unbounded');
assert(snowmanScene.snowmenDirty,'destroyed snowman was not removed from persistent state');
E.step(snowmanScene,1.6,ballCfg);
assert(snowmanScene.ballFragments.length===0,'snowman debris did not settle');
const snowmanMass=lifted.r.reduce((sum,r)=>sum+((r-7)/2.5)**2,0);
approx(E.mass(snowmanScene)-bankBeforeThrow,snowmanMass,.001);
const ws=E.create(320,240,7);E.initialize(ws,cfg);
ws.windowCaps=[{x:40,y:100,w:80,cells:Array(10).fill(0)}];
ws.flakes=[{x:55,y:99,r:1.5,speed:20,drift:0,alpha:.5}];
E.step(ws,.1,{...cfg,snowfall:true,windowSnow:true});
assert(ws.windowCaps[0].cells[1]>1 && ws.windowCaps[0].cells[3]>0,'window-edge landing did not spread past the impact cell');
const deposited=ws.windowCaps[0].cells.slice();
ws.flakes=[{x:55,y:103,r:1.5,speed:20,drift:0,alpha:.5}];
E.step(ws,.1,{...cfg,snowfall:true,windowSnow:true});
assert.deepStrictEqual(ws.windowCaps[0].cells,deposited,'flake below an edge landed on it');

const W={};vm.createContext(W);
vm.runInContext(fs.readFileSync(__dirname+'/../src/WindowSnow.js','utf8').replace(/^\.pragma library\n/,''),W);
const monitor={id:0,x:1080,y:420,activeWorkspace:{id:1,address:'1'},specialWorkspace:{address:'special:discord'}};
const capClient={address:'0x123',workspace:{address:'special:discord'},monitor:0,floating:true,at:[1340,469],size:[1720,240]};
const capWindows=()=>W.monitorWindows([{lastIpcObject:capClient}],monitor);
const makeCaps=(previous=[])=>W.reconcileCaps(previous,capWindows(),monitor,1920,1080,E.CELL,E.WINDOW_SNOW_MAX,15);
const caps=makeCaps();
assert(caps.length===1 && caps[0].y===49,'near-top floating window was rejected on a visible special workspace');
assert(caps[0].x===277 && caps[0].w===1643,'cap crossed the left corner or extended past the monitor');
caps[0].cells[0]=3;
assert(makeCaps(caps)===caps,'unchanged window geometry should reuse its cap');
capClient.at=[1340,495];
assert(makeCaps(caps)[0].cells[0]===3,'moving a window lost its accumulated snow');
monitor.specialWorkspace={address:''};
assert(makeCaps(caps).length===0,'a hidden special workspace kept its cap');
capClient.workspace={id:1};
assert(makeCaps().length===1,'older workspace IDs were not matched');
capClient.size=[720,240];
assert(makeCaps()[0].w===686,'cap crossed the right rounded corner');
capClient.size=[1900,1000];
assert(makeCaps().length===0,'near-fullscreen floating window gained a cap');

const motion=E.create(640,400,17);E.initialize(motion,cfg);
const roof={x:40,y:100,w:320,cells:Array(40).fill(1)};
const shifted={x:200,y:100,w:320,cells:roof.cells.slice()};
E.shedWindowSnow(motion,roof,{...shifted,x:41},.25);
assert(motion.windowChunks.length===0,'one pixel of jitter shook off snow');
E.shedWindowSnow(motion,roof,shifted,.25);
assert(motion.windowChunks.length>18 && motion.windowChunks.length<=32,'window motion should break the snow into a bounded cloud');
assert(motion.windowChunks.every(chunk=>chunk.r<=1.3),'detached snow should stay powder sized');
const removed=roof.cells.reduce((a,b)=>a+b,0)-shifted.cells.reduce((a,b)=>a+b,0);
approx(motion.windowChunks.reduce((mass,chunk)=>mass+chunk.mass,0),removed,.001);
const chunk=motion.windowChunks[0], y=chunk.y, velocity=chunk.vy;
E.step(motion,.2,{...cfg,snowplow:false});
assert(chunk.y>y && chunk.vy>velocity,'shed snow did not fall with gravity');
const floorBefore=E.mass(motion);
E.step(motion,2,{...cfg,snowplow:false});
assert(motion.windowChunks.length===0,'shed snow did not land');
approx(motion.windowSnowLanded,removed,.001);
approx(E.mass(motion)-floorBefore,removed,.001);

const closing=E.create(640,400,20);E.initialize(closing,cfg);
E.shedWindowSnow(closing,roof,null,0);
assert(closing.windowChunks.length===60,'closing a snowy window did not release a cloud');
approx(closing.windowChunks.reduce((mass,chunk)=>mass+chunk.mass,0),40,.001);
assert(closing.windowChunks.every(chunk=>chunk.x>=roof.x-3 && chunk.x<=roof.x+roof.w+3),'closing released powder away from the old edge');
E.shedWindowSnow(closing,roof,null,0);
E.shedWindowSnow(closing,roof,null,0);
assert(closing.windowChunks.length===E.WINDOW_CHUNK_LIMIT,'consecutive closes exceeded the particle limit');
approx(closing.windowChunks.reduce((mass,chunk)=>mass+chunk.mass,0),120,.001);
E.step(closing,2,{...cfg,snowplow:false});
assert(closing.windowChunks.length===0,'closing left powder in flight after settling');
approx(closing.windowSnowLanded,120,.001);

const weatherCfg={...cfg,snowfall:true,snowplow:false,density:42,fallSpeed:1,snowflakeStyle:"mixed",
    atmosphericDepth:true,depthIntensity:50,windStrength:25,windGusts:true,windowSnow:false};
const displays=[[1920,1080],[1080,1920]];
function weatherScreen(w,h,settings,seed=117){
    const screen=E.create(w,h,seed);
    E.initialize(screen,settings);
    return screen;
}
function layers(flakes){
    const result=[0,0,0];
    for(const flake of flakes)result[flake.layer]++;
    return result;
}
for(const [w,h] of displays){
    const screen=weatherScreen(w,h,weatherCfg);
    assert.strictEqual(screen.flakes.length,87);
    assert.deepStrictEqual(layers(screen.flakes),[22,43,22]);
    assert.deepStrictEqual(layers(screen.flakes.slice(-26)),[2,11,13]);
    for(const crystalRatio of [0,.12,.3,.8,1]){
        const mode={...weatherCfg,crystalRatio};
        E.reconfigure(screen,mode);
        assert.deepStrictEqual(layers(screen.flakes),[22,43,22]);
        assert.strictEqual(E.crystalCount(87,mode),Math.round(87*crystalRatio));
    }
    E.reconfigure(screen,{...weatherCfg,snowflakeStyle:"classic"});
    assert.strictEqual(screen.layerCrystals,0);
    assert.deepStrictEqual(layers(screen.flakes),[22,43,22]);
}

const calm=weatherScreen(1920,1080,weatherCfg);
const twin=weatherScreen(1920,1080,weatherCfg);
const sliderLevels=[0,25,50,75,100];
const depthLevels=sliderLevels.map(depthIntensity=>E.depthIntensity({...weatherCfg,depthIntensity}));
const windLevels=sliderLevels.map(strength=>E.windGain(strength));
approx(depthLevels[0],0,1e-6);
approx(depthLevels[4],1,1e-6);
assert(depthLevels[2]>.55&&depthLevels[2]<.65,'mid-slider depth response is too flat or too steep');
assert(windLevels[1]>.5&&windLevels[2]>.9,'wind gain is too weak at normal settings');
for(let i=1;i<sliderLevels.length;i++){
    assert(depthLevels[i]>depthLevels[i-1]);
    assert(windLevels[i]>windLevels[i-1]);
}
assert(E.DEPTH_DOT_RADIUS[0]+.9*E.DEPTH_DOT_SPREAD[0]<E.DEPTH_DOT_RADIUS[2]-.9*E.DEPTH_DOT_SPREAD[2]);
assert(10.5*E.DEPTH_SIZE[2]<14,'foreground crystals are oversized');
let reversalMin=0,reversalMax=0,lastWind=0;
for(let i=0;i<2100;i++){
    const flake=calm.flakes[17], x=flake.x, y=flake.y;
    E.step(calm,1/30,weatherCfg);
    E.step(twin,1/30,weatherCfg);
    assert(Math.abs(calm.windSpeed-lastWind)<.25,'wind made a sudden velocity change');
    lastWind=calm.windSpeed;
    reversalMin=Math.min(reversalMin,lastWind);
    reversalMax=Math.max(reversalMax,lastWind);
    assert(flake.x>=-E.SNOW_WRAP_MARGIN && flake.x<=calm.w+E.SNOW_WRAP_MARGIN && Number.isFinite(flake.y));
    if(flake.y>=y)assert(flake.y-y<3,'flake made a vertical jump');
    if(Math.abs(flake.x-x)>2 && flake.y>=y)
        assert(Math.abs(flake.x-x)>calm.w,'flake jumped without an edge wrap or a respawn');
}
assert(reversalMin < -1 && reversalMax > 1,'weather did not reverse direction');
assert.deepStrictEqual(calm,twin,'equal seeds and timesteps produced different weather');
const strongest={...weatherCfg,depthIntensity:100,windStrength:100};
const gusty=weatherScreen(1080,1920,strongest,422);
let peakWind=0;
lastWind=0;
for(let i=0;i<2160;i++){
    const flake=gusty.flakes[86], x=flake.x, y=flake.y;
    E.step(gusty,1/30,strongest);
    peakWind=Math.max(peakWind,Math.abs(gusty.windSpeed));
    assert(Math.abs(gusty.windSpeed-lastWind)<.65,'maximum gust accelerated too abruptly');
    lastWind=gusty.windSpeed;
    if(flake.y>=y&&Math.abs(flake.x-x)>3)
        assert(Math.abs(flake.x-x)>gusty.w,'maximum wind moved a flake discontinuously');
}
assert(peakWind>28&&peakWind<48,'maximum wind was weak or excessive');
for(const time of [0,9.6,21.36,24])approx(E.windGust(time,0),0,.00001);
assert(E.windGust(14,0)>.65,'expected a sustained gust above the calm periods');
for(let time=0;time<48;time+=.02)
    assert(Math.abs(E.windGust(time+.02,0)-E.windGust(time,0))<.01,'gust envelope stepped');

const changed=calm.flakes[86], startLayer=changed.layer, startX=changed.x, startY=changed.y;
const off={...weatherCfg,atmosphericDepth:false};
E.reconfigure(calm,off);
assert.strictEqual(calm.flakes[86],changed);
assert.strictEqual(changed.x,startX);
assert.strictEqual(changed.y,startY);
assert.strictEqual(calm.depthMix,0);
assert.strictEqual(calm.windSpeed,0);
const legacy=weatherScreen(640,480,off);
const lone={x:50,y:70,r:1.6,speed:30,drift:1.1,alpha:.51,vx:0,layer:2};
legacy.flakes=[lone];
E.step(legacy,1/30,off);
approx(lone.y,71,1e-6);
approx(lone.x,50+(.15*9+Math.sin(1.1+.8/30)*5)/30,1e-6);
E.reconfigure(calm,{...weatherCfg,depthIntensity:100,windGusts:false});
E.step(calm,1/30,{...weatherCfg,depthIntensity:100,windGusts:false});
assert(calm.depthMix>0&&calm.depthMix<1,'live depth slider stepped instead of easing');
changed.y=calm.h;
const massBeforeFlake=E.mass(calm);
const flakeRadius=changed.r;
E.step(calm,1/30,{...weatherCfg,depthIntensity:100,windGusts:false});
assert.strictEqual(calm.flakes[86],changed);
assert.strictEqual(changed.layer,startLayer);
assert(changed.y<=-5&&changed.x>=0&&changed.x<calm.w);
assert(E.mass(calm)>massBeforeFlake&&flakeRadius>0,'recycled flake failed to deposit snow');
for(let i=0;i<270;i++)E.step(calm,1/30,{...weatherCfg,windStrength:0});
assert.strictEqual(calm.windSpeed,0,'wind strength zero left added wind running');

const singleHit=weatherScreen(640,480,weatherCfg);
singleHit.flakes=[{x:250,y:479,r:1.5,speed:50,drift:0,alpha:.5,layer:2}];
const singleMass=E.mass(singleHit);
E.step(singleHit,1/30,weatherCfg);
approx(E.mass(singleHit)-singleMass,1.5*weatherCfg.accumulationRate*.19/1.253,1e-6);

function deposition(w,h,settings){
    let bottom=0,window=0;
    for(const seed of [117,422]){
        const scene=weatherScreen(w,h,settings,seed);
        const initial=E.mass(scene);
        const edge={x:w*.16,y:h*.48,w:w*.68,cells:Array(Math.ceil(w*.68/E.CELL)).fill(0)};
        scene.windowCaps=[edge];
        for(let i=0;i<7200;i++){
            E.step(scene,1/30,settings);
            if(i%30===29){
                window+=edge.cells.reduce((sum,height)=>sum+height,0);
                edge.cells.fill(0);
            }
        }
        bottom+=E.mass(scene)-initial;
    }
    return [bottom,window];
}
for(const [w,h] of displays){
    const baseline=deposition(w,h,{...off,windowSnow:true});
    for(const windStrength of [0,25,100]){
        const depthIntensity=windStrength===100 ? 100 : 50;
        const result=deposition(w,h,{...weatherCfg,windStrength,depthIntensity,windowSnow:true});
        const difference=result.map((mass,i)=>100*(mass/baseline[i]-1));
        assert(difference.every(d=>Math.abs(d)<7),`deposition drift at ${w}×${h}: ${difference}`);
        console.log(`Snowfall ${w}×${h}, wind ${windStrength}%: bottom ${difference[0].toFixed(2)}%, window ${difference[1].toFixed(2)}% vs previous`);
    }
}
console.log(`PASS initial ${E.meanHeight(restored).toFixed(1)}px, conservation, rolling, auto plow ${seeded.toFixed(0)}→${postPlow.toFixed(0)}, cooldown, snowman, rounded caps and powder`);
