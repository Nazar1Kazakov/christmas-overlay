.pragma library

// All snow mass is stored as logical-pixel height per equally wide cell.
// Renderers read this model; they never own a second copy of the snow.
var CELL = 8;
var WINDOW_SNOW_MAX = 6;
var WINDOW_CHUNK_LIMIT = 96;
var WINDOW_DUST_SETTLE = 0.13;
var POWDER_SPREAD = [0.10, 0.22, 0.36, 0.22, 0.10];
var PLOW_BLADE_X = 63;
var SNOW_WRAP_MARGIN = 12;
var DEPTH_SIZE = [.65, .98, 1.31];
var DEPTH_DOT_RADIUS = [1.04, 1.60, 2.36];
var DEPTH_DOT_ALPHA = [.34, .465, .68];
var DEPTH_DOT_SPREAD = [.46, 1, .46];
var DEPTH_SPEED = [.56, 1, 1.44];
var DEPTH_OPACITY = [.65, .93, 1.03];
var DEPTH_WIND = [.43, .98, 1.54];
var DEPTH_TURN = [.63, .91, 1.14];
function clamp(v,a,b) { return Math.max(a,Math.min(b,v)); }
function rand(s) { s.seed=(1664525*s.seed+1013904223)>>>0; return s.seed/4294967296; }
function smooth(t) { return t*t*(3-2*t); }
function limit(cfg,key,fallback) { var v=Number(cfg[key]); return isFinite(v)?v:fallback; }
function create(w,h,seed) {
    return {w:w,h:h,seed:seed||17,flakes:[],cells:[],terrain:[],balls:[],snowmen:[],windowCaps:[],
        windPhase: ((seed||17)*.61803398875%1)*2*Math.PI, windTime:0, windSpeed:0, depthMix:0, depthTurn:0,
        layerParticles:-1,layerCrystals:-1,
        windowChunks:[],windowSnowLanded:0,ballFragments:[],ballsAwake:false,ballBreaks:0,ballFragmentLanded:0,
        ballCollisions:0,ballFloorRevision:-1,snowmenDirty:false,snowmenInMotion:false,snowmanBreaks:0,stackPreview:null,
        plow:null,seconds:0,lastPlowAt:0,lastPlowTick:null,lastAutoCheck:-1,visualRevision:0,snowDirty:false,
        plowRuns:0,lastPlowRemoved:0,exportedSnow:0,bankHeightLimit:40,bankReserve:0,
        fragmentOverflow:0,fragmentUnbanked:0};
}
function spawnFlake(s, flake, anywhere) {
    flake.x=rand(s)*s.w;
    flake.y=anywhere ? rand(s)*s.h : -5-rand(s)*s.h*.15;
    flake.r=.7+rand(s)*1.8;
    flake.speed=17+rand(s)*36;
    flake.drift=rand(s)*6.283;
    flake.alpha=.24+rand(s)*.45;
    flake.vx=0;
    return flake;
}
function crystalCount(count, cfg) {
    var ratio=Number(cfg.crystalRatio ?? .30);
    return cfg.snowflakeStyle === "mixed" ? Math.round(count*(isFinite(ratio) ? clamp(ratio,0,1) : .30)) : 0;
}
function assignFlakeLayers(s, cfg) {
    var count=s.flakes.length, crystals=crystalCount(count,cfg);
    if(count===s.layerParticles && crystals===s.layerCrystals)return;
    s.layerParticles=count;s.layerCrystals=crystals;
    var edge=Math.round(count*.25), middle=count-2*edge;
    var farCrystals=clamp(Math.round(crystals*.08),Math.max(0,crystals-middle-edge),Math.min(crystals,edge));
    var rest=crystals-farCrystals;
    var nearCrystals=clamp(Math.round(crystals*.50),Math.max(0,rest-middle),Math.min(rest,edge));
    var midCrystals=rest-nearCrystals, plain=count-crystals;
    for(var i=0;i<plain;i++)
        s.flakes[i].layer=i<edge-farCrystals ? 0 : i<plain-edge+nearCrystals ? 1 : 2;
    for(var i=0;i<crystals;i++)
        s.flakes[plain+i].layer=i<farCrystals ? 0 : i<farCrystals+midCrystals ? 1 : 2;
}
function depthIntensity(cfg) {
    if(cfg.atmosphericDepth === false)return 0;
    var value=clamp(limit(cfg,"depthIntensity",50),0,100)/100;
    return value*(1.30-.30*value);
}
function windGain(percent) {
    var strength=clamp(percent,0,100)/100;
    return strength*(2.45-.85*strength);
}
function windGust(time, phase) {
    var cycle=(time+phase*2)/24, index=Math.floor(cycle), fraction=cycle-index;
    var rise=smooth(clamp((fraction-.40)/.17,0,1));
    var fall=smooth(clamp((.89-fraction)/.23,0,1));
    return rise*fall*(.76+.24*Math.sin(index*2.39996+phase));
}
function windTarget(time, phase, gusts) {
    var breeze=11*Math.sin(.107*time+phase)+5*Math.sin(.189*time+1.73*phase);
    return gusts ? breeze*(1+1.2*windGust(time,phase)) : breeze;
}
function initialCells(s,cfg,count) {
    var base=clamp(limit(cfg,'initialSnowHeight',8),0,limit(cfg,'maxSnowHeight',34));
    var nodes=[],spacing=10;
    for(var k=0;k<=Math.ceil(count/spacing)+1;k++)nodes.push((rand(s)-.5)*1.2);
    for(var i=0;i<count;i++){
        var p=i/spacing,a=Math.floor(p),t=smooth(p-a);
        var shape=(nodes[a]*(1-t)+nodes[a+1]*t)*2.1;
        s.terrain.push(shape);
        s.cells.push(clamp(base+shape,0,limit(cfg,'maxSnowHeight',34)));
    }
}
function recoverSnowbank(source) {
    if (!source || source.version !== 2 || !Number.isSafeInteger(source.w) || source.w < 1
            || !Array.isArray(source.cells) || source.cells.length !== Math.ceil(source.w / CELL))
        return {bank: null, damaged: true};

    const validHeight = height => Number.isFinite(height) && height >= 0 && height <= 40;
    const original = source.cells;
    let cells = original;
    // Repair each gap from its nearest good neighbors without changing valid cells.
    for (let first = 0; first < original.length; first++) {
        if (validHeight(original[first]))
            continue;
        let end = first + 1;
        while (end < original.length && !validHeight(original[end]))
            end++;
        if (first === 0 && end === original.length)
            return {bank: null, damaged: true};
        if (cells === original)
            cells = original.slice();
        const left = first ? original[first - 1] : original[end];
        const right = end < original.length ? original[end] : left;
        for (let i = first; i < end; i++)
            cells[i] = left + (right - left) * (i - first + 1) / (end - first + 1);
        first = end - 1;
    }
    const validTime = Number.isSafeInteger(source.lastPlowAt) && source.lastPlowAt >= 0;
    const bank = {version: 2, w: source.w, cells, lastPlowAt: validTime ? source.lastPlowAt : 0};
    const hasReserve = source.bankReserve !== undefined || source.bankHeightLimit !== undefined;
    const validReserve = !hasReserve || (Number.isFinite(source.bankReserve)
        && source.bankReserve >= 0 && source.bankReserve <= Number.MAX_SAFE_INTEGER
        && Number.isFinite(source.bankHeightLimit) && source.bankHeightLimit >= 1 && source.bankHeightLimit <= 40);
    if (hasReserve && validReserve) {
        bank.bankReserve = source.bankReserve;
        bank.bankHeightLimit = source.bankHeightLimit;
    }
    return {bank, damaged: cells !== original || !validTime || !validReserve};
}

function recoverSnowmen(source) {
    if (!Array.isArray(source))
        return null;
    return source.filter(man => man && Number.isFinite(man.x) && man.x >= 0 && man.x <= 0x7fffffff
        && Array.isArray(man.r) && man.r.length === 3
        // Allow older saves with larger snowmen while bounding the Canvas size.
        && man.r.every(radius => Number.isFinite(radius) && radius > 0 && radius <= 256)
        && man.r[0] > man.r[1] && man.r[1] > man.r[2])
        .map(man => ({x: man.x, r: man.r}));
}

function initialize(s,cfg,source,monotonicNow=0,wallNow=Date.now()) {
    var count=Math.max(1,Math.ceil(s.w/CELL));
    s.cells=[];s.terrain=[];
    initialCells(s,cfg,count);
    if(source && source.cells && source.cells.length && source.w>0) {
        for(var i=0;i<count;i++){
            var pos=(i+.5)*s.w/count/source.w*source.cells.length-.5;
            var lo=clamp(Math.floor(pos),0,source.cells.length-1),hi=clamp(lo+1,0,source.cells.length-1);
            s.cells[i]=Math.max(0,source.cells[lo]+(source.cells[hi]-source.cells[lo])*clamp(pos-lo,0,1));
        }
        s.lastPlowAt=Number(source.lastPlowAt)||0;
        if (Number.isFinite(source.lastPlowTick)) {
            s.lastPlowTick=source.lastPlowTick;
        } else if (s.lastPlowAt > 0) {
            // A future timestamp can owe at most one full cooldown after startup.
            s.lastPlowTick=monotonicNow-Math.max(0,(wallNow-s.lastPlowAt)/1000);
            if (s.lastPlowAt > wallNow) {
                s.lastPlowAt=wallNow;
                s.snowDirty=true;
            }
        }
        s.bankReserve=source.bankReserve??0;
        s.bankHeightLimit=source.bankHeightLimit??40;
    }
    if (cfg.accumulation)
        reconcileBankLimit(s,limit(cfg,'maxSnowHeight',34));
    var n=Math.min(limit(cfg,'maxParticles',120),Math.floor(s.w*s.h*limit(cfg,'density',42)/1000000));
    for(i=0;i<n;i++)s.flakes.push(spawnFlake(s,{layer:1},true));
    assignFlakeLayers(s,cfg);
    s.depthMix=depthIntensity(cfg);
    s.visualRevision++;
}
function reconfigure(s,cfg) {
    const ceiling = limit(cfg,'maxSnowHeight',34);
    if (cfg.accumulation && ceiling !== s.bankHeightLimit)
        reconcileBankLimit(s,ceiling);
    if (s.plow && !canPlow(cfg))
        finishPlow(s);
    var n=Math.max(0,Math.min(limit(cfg,'maxParticles',120),Math.floor(s.w*s.h*limit(cfg,'density',42)/1000000)));
    while(s.flakes.length<n)s.flakes.push(spawnFlake(s,{layer:1},true));
    if(s.flakes.length>n)s.flakes.length=n;
    assignFlakeLayers(s,cfg);
    if (cfg.atmosphericDepth === false) {s.depthMix=0;s.windSpeed=0;}
    s.visualRevision++;
}
function snapshot(s) {
    const bank = {version:2,w:s.w,cells:s.cells,lastPlowAt:s.lastPlowAt};
    if (s.bankReserve > 0) {
        bank.bankReserve = s.bankReserve;
        bank.bankHeightLimit = s.bankHeightLimit;
    }
    return bank;
}
function fillCapacity(cells,left,right,amount,ceiling) {
    let room = 0;
    if (amount <= 0) return 0;
    for (let i=left;i<=right;i++) room += Math.max(0,ceiling-cells[i]);
    if (room <= 0) return 0;

    const share = Math.min(1,amount/room);
    let settled = 0;
    for (let i=left;i<=right;i++) {
        const before = cells[i];
        if (before >= ceiling) continue;
        cells[i] = Math.min(ceiling,before+(ceiling-before)*share);
        settled += cells[i]-before;
    }
    return settled;
}
function reconcileBankLimit(s,ceiling) {
    let displaced = 0;
    for (let i=0;i<s.cells.length;i++) {
        if (s.cells[i] <= ceiling) continue;
        displaced += s.cells[i]-ceiling;
        s.cells[i] = ceiling;
    }
    // Only a higher cap releases previously reserved snow. Plowing and gathering
    // can create room without causing the cleared bank to refill from the reserve.
    const previousLimit = s.bankHeightLimit;
    const amount = displaced + (ceiling > previousLimit ? s.bankReserve : 0);
    const redistributed = fillCapacity(s.cells,0,s.cells.length-1,amount,ceiling);
    s.bankReserve = Math.max(0,s.bankReserve+displaced-redistributed);
    if (s.bankReserve < 1e-9) s.bankReserve = 0;
    s.bankHeightLimit = ceiling;
    if (displaced || redistributed || (s.bankReserve && previousLimit !== ceiling))
        s.snowDirty = true;
}
function index(s,x) { return clamp(Math.floor(x/CELL),0,s.cells.length-1); }
function height(s,x) {
    var p=clamp(x/CELL-.5,0,s.cells.length-1),lo=Math.floor(p),hi=Math.min(lo+1,s.cells.length-1);
    return s.cells[lo]+(s.cells[hi]-s.cells[lo])*(p-lo);
}
function meanHeight(s) {var n=0;for(var i=0;i<s.cells.length;i++)n+=s.cells[i];return n/s.cells.length;}
function mass(s) {var n=0;for(var i=0;i<s.cells.length;i++)n+=s.cells[i];return n;}
function maxHeight(s) {var n=0;for(var i=0;i<s.cells.length;i++)n=Math.max(n,s.cells[i]);return n;}
function driftHeight(s) {
    var count=0,threshold=0;
    // A 75th percentile estimate without sorting or allocations.
    for(var h=0;h<=40;h++){
        count=0;for(var i=0;i<s.cells.length;i++)if(s.cells[i]>=h)count++;
        if(count<s.cells.length*.25)break;
        threshold=h;
    }
    return threshold;
}
function addSnow(s,x,amount,cfg) {
    var i=index(s,x),before=s.cells[i];
    s.cells[i]=Math.min(limit(cfg,'maxSnowHeight',34),before+amount);
    if(s.cells[i]!==before){s.snowDirty=true;s.visualRevision++;}
}
function takeAt(s,i,amount,floor) {
    var got=Math.min(Math.max(0,s.cells[i]-floor),Math.max(0,amount));
    if(got>0){s.cells[i]-=got;s.snowDirty=true;s.visualRevision++;}
    return got;
}
function availableSnow(s,x,radius,floor) {
    var a=Math.max(0,index(s,x-radius)),b=Math.min(s.cells.length-1,index(s,x+radius));
    var total=0;
    for(var i=a;i<=b;i++){
        var distance=Math.abs((i+.5)*CELL-x);
        var weight=clamp(1-distance/(radius+CELL),0,1);
        total+=Math.max(0,s.cells[i]-floor)*weight;
    }
    return total;
}
function gather(s,x,amount,radius,floor,minimum) {
    var left=Math.max(0,index(s,x-radius)),right=Math.min(s.cells.length-1,index(s,x+radius));
    var weightSum=0;
    for(var i=left;i<=right;i++)weightSum+=clamp(1-Math.abs((i+.5)*CELL-x)/(radius+CELL),0,1);
    if(weightSum<=0)return 0;
    if(minimum){
        var available=0;
        for(i=left;i<=right;i++)available+=Math.max(0,s.cells[i]-floor);
        if(available+1e-9<minimum)return 0;
    }
    var got=0;
    for(i=left;i<=right;i++)
        got+=takeAt(s,i,amount*clamp(1-Math.abs((i+.5)*CELL-x)/(radius+CELL),0,1)/weightSum,floor);
    // A shallow cell can leave its weighted share unfilled. Gather the remaining
    // minimum from the same footprint only after a successful preflight.
    for(i=left;i<=right && got+1e-9<minimum;i++)
        got+=takeAt(s,i,minimum-got,floor);
    return got;
}
function ballRadius(massValue) {return 7+Math.sqrt(Math.max(0,massValue))*2.5;}
function groundY(s,x,cfg) { return s.h-(cfg.accumulation ? height(s,x) : 0); }
function fitActorX(s,x,halfWidth) {
    const margin=Math.min(halfWidth,s.w/2);
    return clamp(x,margin,s.w-margin);
}
function fitSnowmen(s,snowmanWidth) {
    for (const man of s.snowmen)
        man.x=fitActorX(s,man.x,snowmanWidth(man.r)/2);
}
function reprojectActors(s,previous,cfg,snowmanWidth) {
    const widthRatio=s.w/previous.w, heightRatio=s.h/previous.h;
    s.balls=previous.balls;
    for (const ball of s.balls) {
        ball.x=fitActorX(s,ball.x*widthRatio,ball.r);
        ball.y=groundY(s,ball.x,cfg)-ball.r;
        ball.vx=ball.vy=0;
        ball.held=ball.contact=ball.grounded=ball.thrown=false;
        ball.support=null;
    }
    s.snowmen=previous.snowmen;
    s.snowmenDirty=previous.snowmenDirty;
    for (const man of s.snowmen) {
        const x=fitActorX(s,man.x*widthRatio,snowmanWidth(man.r)/2);
        if (x !== man.x || man.motion) s.snowmenDirty=true;
        man.x=x;
        delete man.motion;
    }
    s.ballFragments=previous.ballFragments;
    s.windowChunks=previous.windowChunks;
    for (const parts of [s.ballFragments,s.windowChunks]) {
        for (const part of parts) {
            part.x=fitActorX(s,part.x*widthRatio,part.r);
            part.y*=heightRatio;
            if (part.settle) part.y=groundY(s,part.x,cfg);
        }
    }
    s.ballsAwake=s.balls.length>0 || s.ballFragments.length>0;
    s.ballBreaks=previous.ballBreaks;
    s.snowmanBreaks=previous.snowmanBreaks;
    s.ballCollisions=previous.ballCollisions;
    s.ballFragmentLanded=previous.ballFragmentLanded;
    s.windowSnowLanded=previous.windowSnowLanded;
    s.fragmentOverflow=previous.fragmentOverflow;
    s.fragmentUnbanked=previous.fragmentUnbanked;
    s.plowRuns=previous.plowRuns;
    s.lastPlowRemoved=previous.lastPlowRemoved;
    s.exportedSnow=previous.exportedSnow;
}
function gatheringFloor(s,x,cfg) { return Math.min(limit(cfg,'gatherFloor',1.5),height(s,x)*.38); }
function addBall(s,x,y,cfg) {
    if (!cfg.accumulation || s.balls.length >= 12 || !s.cells.length) return -1;
    var minimum=limit(cfg,'minimumBallMass',2.2);
    // Older preferences can request less snow than their own creation minimum.
    var target=Math.max(minimum,limit(cfg,'initialBallMass',5.5));
    var got=gather(s,x,target,limit(cfg,'gatherRadius',44),gatheringFloor(s,x,cfg),minimum);
    if(got<=0)return -1;
    var r=ballRadius(got);
    x=clamp(x,r,s.w-r);
    s.balls.push({x:x,y:clamp(y,r,groundY(s,x,cfg)-r),r:r,mass:got,roll:0,
        vx:0,vy:0,held:true,grounded:false,support:null,contact:false,squash:0,broken:false});
    s.ballsAwake=true;
    return s.balls.length-1;
}
function holdBall(s,b) {
    b.held=true;b.grounded=false;b.support=null;b.contact=false;b.thrown=false;b.vx=0;b.vy=0;
    s.ballsAwake=true;
}
function dragBall(s,b,x,y,cfg,elapsed) {
    if (!b || !b.held) return;
    var oldX=b.x,oldY=b.y,dx=clamp(x,b.r,s.w-b.r)-oldX;
    var distance=Math.abs(dx);
    if (cfg.accumulation && distance>1 && b.mass<200) {
        var segments=Math.min(16,Math.ceil(distance/18));
        var gain=distance*limit(cfg,'rollingGatherRate',.13)/segments;
        for(var i=1;i<=segments;i++){
            var t=i/segments,px=oldX+dx*t,py=oldY+(y-oldY)*t;
            if(py<groundY(s,px,cfg)-b.r-12)continue;
            b.mass+=gather(s,px,Math.min(200-b.mass,gain),limit(cfg,'gatherRadius',44),gatheringFloor(s,px,cfg));
        }
        b.r=ballRadius(b.mass);
    }
    b.x=clamp(x,b.r,s.w-b.r);
    b.y=clamp(y,b.r,groundY(s,b.x,cfg)-b.r);
    var dt=clamp(elapsed,.012,.15);
    b.vx=clamp((b.x-oldX)/dt,-900,900);
    b.vy=clamp((b.y-oldY)/dt,-900,900);
    b.roll+=(b.x-oldX)/b.r;
    var target=cfg.snowman ? stackTarget(s,b,true) : null;
    s.stackPreview=target ? {x:target.x,y:target.y-target.r-b.r,r:b.r} : null;
}
function stackTarget(s,ball,preview) {
    var best=null, score=Infinity;
    for (var target of s.balls) {
        if(target===ball || target.held || target.broken || target.r<ball.r*1.10 ||
           (!target.grounded&&!target.support) || (target.support && target.support.support) ||
           s.balls.some(b=>b!==ball && b.support===target))continue;
        var dx=Math.abs(ball.x-target.x),dy=Math.abs(ball.y-(target.y-target.r-ball.r));
        if(ball.y>=target.y-ball.r*.4 || dx>(preview?Math.min(21,target.r*.85):5) || dy>(preview?20:4))continue;
        if(dx+dy<score){best=target;score=dx+dy;}
    }
    return best;
}
function attachBall(s,ball,target) {
    ball.x=target.x;ball.y=target.y-target.r-ball.r;
    ball.vx=0;ball.vy=0;ball.support=target;ball.grounded=false;ball.contact=true;ball.thrown=false;
    var base=target.support;
    if(!base || !base.grounded)return false;
    s.snowmen.push({x:base.x,r:[base.r,target.r,ball.r]});
    s.balls=s.balls.filter(b=>b!==base&&b!==target&&b!==ball);
    s.snowmenDirty=true;
    return true;
}
function releaseBall(s,b,cfg,velocityScale) {
    if (!b || !b.held) return false;
    b.held=false;s.stackPreview=null;
    b.vx*=velocityScale;b.vy*=velocityScale;
    b.thrown=Math.hypot(b.vx,b.vy)>15;
    var target=cfg.snowman && Math.hypot(b.vx,b.vy)<limit(cfg,'snowballBreakImpact',650)*.78 ? stackTarget(s,b,true) : null;
    s.ballsAwake=true;
    return target ? attachBall(s,b,target) : false;
}
function snowmanHeight(radii) {
    return Math.ceil((radii[0]+radii[1]+radii[2])*2+radii[2]*.55+2);
}
function snowmanCenters(radii,foot) {
    const base=foot-radii[0];
    const torso=base-(radii[0]+radii[1])*.92;
    return [base,torso,torso-(radii[1]+radii[2])*.91];
}
function snowmanFoot(s,man,cfg) {
    return man.motion ? man.motion.foot : groundY(s,man.x,cfg);
}
function holdSnowman(s,man,cfg) {
    man.motion={held:true,foot:snowmanFoot(s,man,cfg),vx:0,vy:0};
    s.snowmenInMotion=true;s.ballsAwake=true;
}
function dragSnowman(s,man,x,foot,cfg,elapsed) {
    var motion=man.motion;
    if(!motion || !motion.held)return;
    var nextX=clamp(x,man.r[0],s.w-man.r[0]);
    var floor=groundY(s,nextX,cfg);
    var nextFoot=clamp(foot,Math.min(floor,snowmanHeight(man.r)),floor);
    var dt=clamp(elapsed,.012,.15);
    motion.vx=clamp((nextX-man.x)/dt,-900,900);
    motion.vy=clamp((nextFoot-motion.foot)/dt,-900,900);
    man.x=nextX;motion.foot=nextFoot;
}
function parkSnowman(s,man) {
    delete man.motion;
    s.snowmenDirty=true;
    s.snowmenInMotion=s.snowmen.some(other=>!!other.motion);
}
function releaseSnowman(s,man,cfg,velocityScale) {
    var motion=man.motion;
    if(!motion || !motion.held)return;
    motion.vx*=velocityScale;motion.vy*=velocityScale;
    if(groundY(s,man.x,cfg)-motion.foot<1 && motion.vy>=-20){
        parkSnowman(s,man);
        return;
    }
    motion.held=false;
}
function hardImpactSpeed(cfg) {
    return Math.max(limit(cfg,'snowballSoftImpact',230)+20,limit(cfg,'snowballBreakImpact',650));
}
function impactBall(b,speed,cfg) {
    var soft=limit(cfg,'snowballSoftImpact',230), hard=hardImpactSpeed(cfg);
    if(speed>=hard){b.broken=true;return;}
    if(speed>soft)b.squash=Math.max(b.squash,.06+.14*(speed-soft)/(hard-soft));
}
function contactGround(s,b,cfg,dt,physical) {
    var floor=groundY(s,b.x,cfg)-b.r;
    b.grounded=b.y>=floor-.04;
    if (!b.grounded) return;
    b.contact=true;b.y=floor;
    if(physical && b.vy>0)impactBall(b,b.vy,cfg);
    if(b.vy>0)b.vy=physical&&b.vy>110 ? -b.vy*.09 : 0;
    if(physical){
        b.vx*=Math.max(0,1-dt*6.6);
        if(Math.abs(b.vx)<2.5)b.vx=0;
    }
}
function collideBalls(s,a,b,cfg) {
    if(a.held||b.held||a.broken||b.broken||a.support===b||b.support===a)return;
    var dx=b.x-a.x,dy=b.y-a.y,span=a.r+b.r,dd=dx*dx+dy*dy;
    if(dd>=span*span)return;
    var length=Math.sqrt(dd),nx=length>.0001?dx/length:1,ny=length>.0001?dy/length:0;
    var ia=a.support?0:1/Math.max(1,a.mass),ib=b.support?0:1/Math.max(1,b.mass),sum=ia+ib;
    if(sum<=0)return;
    var overlap=span-length;
    a.x-=nx*overlap*ia/sum;a.y-=ny*overlap*ia/sum;
    b.x+=nx*overlap*ib/sum;b.y+=ny*overlap*ib/sum;
    a.contact=b.contact=true;
    var approach=(a.vx-b.vx)*nx+(a.vy-b.vy)*ny;
    if(approach<=0)return;
    if(approach>15){
        s.ballCollisions++;
        var incoming=(a.vx*nx+a.vy*ny)>-(b.vx*nx+b.vy*ny)?a:b;
        impactBall(incoming,approach,cfg);
    }
    var impulse=approach*(approach<70?1:1.12)/sum;
    a.vx-=nx*impulse*ia;a.vy-=ny*impulse*ia;
    b.vx+=nx*impulse*ib;b.vy+=ny*impulse*ib;
}
function emitBallFragments(s,b,cfg) {
    var count=Math.min(14,48-s.ballFragments.length,Math.max(5,Math.ceil(b.mass/5)));
    if(!count){
        s.ballFragmentLanded+=depositFragment(s,b.x,b.mass,cfg);
        return;
    }
    for(var i=0;i<count;i++){
        var t=(i+.5)/count, jitter=Math.sin((i+1)*14.73+b.x)*.5;
        s.ballFragments.push({x:b.x+(t-.5)*b.r*1.5,y:Math.min(b.y+b.r*.3,groundY(s,b.x,cfg)-2),
            vx:(t-.5)*230+b.vx*.20,vy:-42-68*Math.sin(t*Math.PI)+jitter*24,
            r:1.15+1.45*Math.abs(jitter+t*.7),mass:b.mass/count});
    }
}
function breakBall(s,b,cfg) {
    s.ballBreaks++;
    emitBallFragments(s,b,cfg);
}
function hitSnowman(s,ball,oldX,oldY,cfg) {
    const dx=ball.x-oldX,dy=ball.y-oldY;
    const travelSquared=dx*dx+dy*dy;
    if (!travelSquared) return false;
    for (const man of s.snowmen) {
        const x=man.x-oldX;
        if (man.x < Math.min(oldX,ball.x)-man.r[0]-ball.r ||
            man.x > Math.max(oldX,ball.x)+man.r[0]+ball.r) continue;
        const centers=snowmanCenters(man.r,snowmanFoot(s,man,cfg));
        for (let i=0;i<centers.length;i++) {
            const y=centers[i]-oldY;
            const projection=clamp((x*dx+y*dy)/travelSquared,0,1);
            const offsetX=x-dx*projection,offsetY=y-dy*projection;
            const radius=ball.r+man.r[i];
            if (offsetX*offsetX+offsetY*offsetY<=radius*radius) return true;
        }
    }
    return false;
}
function breakSnowman(s,man,floor,cfg) {
    const centers=snowmanCenters(man.r,floor);
    for(var i=0;i<man.r.length;i++){
        var radius=man.r[i];
        var mass=Math.pow(Math.max(0,(radius-7)/2.5),2);
        if(mass>0)emitBallFragments(s,{x:man.x,y:centers[i],r:radius,mass:mass,vx:man.motion.vx},cfg);
    }
    s.snowmanBreaks++;
    s.snowmenDirty=true;
}
function stepSnowmen(s,dt,cfg) {
    for(var i=s.snowmen.length-1;i>=0;i--){
        var man=s.snowmen[i],motion=man.motion;
        if(!motion || motion.held)continue;
        if(!cfg.snowman){parkSnowman(s,man);continue;}
        motion.vy=Math.min(900,motion.vy+940*dt);
        motion.vx*=Math.max(0,1-.45*dt);
        var nextX=man.x+motion.vx*dt;
        man.x=clamp(nextX,man.r[0],s.w-man.r[0]);
        if(man.x!==nextX)motion.vx*=-.15;
        var floor=groundY(s,man.x,cfg);
        var ceiling=Math.min(floor,snowmanHeight(man.r));
        motion.foot+=motion.vy*dt;
        if(motion.foot<ceiling){motion.foot=ceiling;motion.vy=Math.max(0,motion.vy);}
        if(motion.foot<floor)continue;
        // A sideways landing loads the tall stack at its base as well as vertically.
        var impact=Math.hypot(Math.max(0,motion.vy),motion.vx*.75);
        if(impact>=hardImpactSpeed(cfg)){
            breakSnowman(s,man,floor,cfg);
            s.snowmen.splice(i,1);
        }else{
            parkSnowman(s,man);
        }
    }
    s.snowmenInMotion=s.snowmen.some(man=>!!man.motion);
}
function stepBallPhysics(s,dt,cfg) {
    var left=dt;
    while(s.balls.length && left>0.00001){
        var h=Math.min(left,1/144);left-=h;
        for(var b of s.balls){
            b.contact=false;b.squash=Math.max(0,b.squash-h*.74);
            if(b.held)continue;
            if(b.support){
                var t=b.support;
                if(!t.held&&!t.broken&&s.balls.indexOf(t)>=0&&(t.grounded||t.support)){
                    b.x=t.x;b.y=t.y-t.r-b.r;b.contact=true;continue;
                }
                b.support=null;
            }
            const oldX=b.x,oldY=b.y;
            b.vy=clamp(b.vy+940*h,-900,900);b.vx=clamp(b.vx,-900,900);
            var x=clamp(b.x+b.vx*h,b.r,s.w-b.r);
            if((x===b.r&&b.vx<0)||(x===s.w-b.r&&b.vx>0))b.vx*=-.12;
            b.roll+=(x-b.x)/b.r;b.x=x;
            b.y=Math.max(b.r,b.y+b.vy*h);
            if (b.thrown && cfg.snowman && hitSnowman(s,b,oldX,oldY,cfg)) {
                b.broken=true;
                continue;
            }
            contactGround(s,b,cfg,h,true);
            if (b.grounded && b.vx===0 && b.vy===0) b.thrown=false;
        }
        for(var pass=0;pass<2;pass++){
            for(var i=0;i<s.balls.length;i++)for(var j=i+1;j<s.balls.length;j++)collideBalls(s,s.balls[i],s.balls[j],cfg);
            for(var b of s.balls)if(!b.held&&!b.support&&!b.broken){
                b.x=clamp(b.x,b.r,s.w-b.r);b.y=Math.max(b.r,b.y);contactGround(s,b,cfg,h,false);
            }
        }
        for(var i=s.balls.length-1;i>=0;i--)if(s.balls[i].broken){
            breakBall(s,s.balls[i],cfg);s.balls.splice(i,1);
        }
        if(cfg.snowman)for(var b of s.balls){
            if(b.held||b.grounded||b.support||!b.contact||Math.abs(b.vx)>45||Math.abs(b.vy)>75)continue;
            var target=stackTarget(s,b,false);
            if(target&&attachBall(s,b,target))break;
        }
    }
    for(var i=s.ballFragments.length-1;i>=0;i--){
        var part=s.ballFragments[i];
        part.vy=Math.min(470,part.vy+555*dt);part.vx*=Math.max(0,1-2.2*dt);
        part.x=clamp(part.x+part.vx*dt,part.r,s.w-part.r);part.y+=part.vy*dt;
        if(part.y+part.r<groundY(s,part.x,cfg))continue;
        s.ballFragmentLanded+=depositFragment(s,part.x,part.mass,cfg);
        s.ballFragments.splice(i,1);
    }
    s.ballsAwake=s.snowmenInMotion||s.ballFragments.length>0||s.balls.some(b=>b.held||b.squash>0||!b.support&&(!b.grounded||b.vx!==0));
}
function canPlow(cfg) { return !!cfg.snowplow && !!cfg.accumulation; }
function plowConflict(cfg) {
    const threshold = limit(cfg,'plowThreshold',29);
    const residual = limit(cfg,'plowResidualHeight',4.5);
    if (threshold > limit(cfg,'maxSnowHeight',34)) return "cap";
    if (residual > 0 && threshold <= residual+1) return "trail";
    return "";
}
function bankReachesThreshold(s,threshold) {
    const required = Math.ceil(s.cells.length*.25);
    let count = 0;
    for (const cell of s.cells)
        if (cell >= threshold && ++count === required) return true;
    return false;
}
function callPlow(s,cfg,manual,clock) {
    if(s.plow || !canPlow(cfg) || !s.cells.length)return false;
    const tick=clock ? clock() : s.seconds;
    if(!manual && (plowConflict(cfg) ||
            (s.lastPlowTick !== null && tick-s.lastPlowTick<limit(cfg,'plowCooldownSeconds',360))
            || !bankReachesThreshold(s,limit(cfg,'plowThreshold',29))))return false;
    var now=Date.now();
    var scale=clamp(limit(cfg,'snowplowScale',1.18),.8,1.5);
    s.plow={x:-76*scale,scale:scale,wheel:0,carried:0,exported:0,removed:0,original:s.cells.slice(),startedAt:now};
    s.lastPlowAt=now;s.lastPlowTick=tick;s.snowDirty=true;s.plowRuns++;
    return true;
}
function finishPlow(s) {
    const p = s.plow;
    s.lastPlowRemoved = p.removed;
    s.exportedSnow += p.exported+p.carried;
    s.plow = null;
    s.snowDirty = true;
    s.visualRevision++;
}
function advancePlow(s,dt,cfg) {
    var p=s.plow;if(!p)return;
    if (!canPlow(cfg)) {finishPlow(s);return;}
    var bladeOffset=PLOW_BLADE_X*p.scale;
    var previousBlade=p.x+bladeOffset;
    var distance=limit(cfg,'plowSpeed',115)*clamp(dt,0,2);
    p.x+=distance;
    p.wheel+=distance/(5*p.scale);
    var blade=p.x+bladeOffset,ceiling=limit(cfg,'maxSnowHeight',34);
    var residual=Math.min(ceiling,limit(cfg,'plowResidualHeight',4.5));
    // Sweep from the old blade position so a late frame cannot skip any cells.
    var left=Math.max(0,Math.floor((previousBlade-14*p.scale)/CELL));
    var right=Math.min(s.cells.length-1,Math.ceil(blade/CELL));
    var removedThisStep=0;
    for(var i=left;i<=right;i++){
        var center=(i+.5)*CELL;
        var progress=clamp((blade-center+5*p.scale)/(13*p.scale),0,1);
        var localResidual=residual===0 ? 0
            : clamp(residual+s.terrain[i]*.45,Math.max(0,residual-1),Math.min(ceiling,residual+1));
        var target=localResidual+(Math.max(localResidual,p.original[i])-localResidual)*(1-smooth(progress));
        var removed=Math.max(0,s.cells[i]-target);
        if(removed>0){s.cells[i]=target;removedThisStep+=removed;}
    }
    if(removedThisStep>0){
        p.carried+=removedThisStep;p.removed+=removedThisStep;
        s.snowDirty=true;s.visualRevision++;
    }
    var moundCap=limit(cfg,'plowMoundCapacity',95);
    if(p.carried>moundCap){var excess=p.carried-moundCap;p.carried=moundCap;p.exported+=excess;}
    if(p.x>s.w+75*p.scale)finishPlow(s);
}
function settlePowder(cells, index, amount, ceiling, redistribute = false) {
    var left = Math.max(0, index - 2), right = Math.min(cells.length - 1, index + 2);
    var weight = 0, settled = 0;
    for (var i = left; i <= right; i++) weight += POWDER_SPREAD[i - index + 2];
    for (var i = left; i <= right; i++) {
        var added = Math.min(Math.max(0, ceiling - cells[i]), amount * POWDER_SPREAD[i - index + 2] / weight);
        cells[i] += added;
        settled += added;
    }
    if (redistribute && amount-settled > 1e-9)
        settled += fillCapacity(cells,left,right,amount-settled,ceiling);
    return settled;
}

function depositFragment(s,x,amount,cfg) {
    if (!cfg.accumulation) {
        s.fragmentUnbanked += amount;
        return 0;
    }
    const settled = settlePowder(s.cells,index(s,x),amount,limit(cfg,'maxSnowHeight',34),true);
    const overflow = amount-settled;
    if (overflow > 1e-9) s.fragmentOverflow += overflow;
    if (settled > 0) {
        s.snowDirty = true;
        s.visualRevision++;
    }
    return settled;
}

function shedWindowSnow(s, previous, current, elapsed, animateMotion=true) {
    var closing = current === null;
    var dx = closing ? 0 : current.x - previous.x, dy = closing ? 0 : current.y - previous.y;
    var distance = Math.hypot(dx, dy) + (closing ? 0 : Math.abs(current.w - previous.w) * 0.5);
    var slots = Math.min(closing ? 60 : 32, WINDOW_CHUNK_LIMIT - (closing ? 0 : 24) - s.windowChunks.length);
    const trimmed = !closing && previous.cells.length > current.cells.length;
    const moving = !closing && animateMotion && distance >= 5 && slots > 0;
    if (!closing && !trimmed && !moving) return;

    var fraction = closing ? 1 : moving ? clamp((distance - 4) / 120, 0.06, 0.72) : 0;
    var amounts = [], total = 0;
    for (var i = 0; i < previous.cells.length; i++) {
        var retained = !closing && i < current.cells.length;
        var amount = previous.cells[i] * (retained ? fraction : 1);
        if (retained && amount < 0.04) amount = 0;
        if (retained) current.cells[i] -= amount;
        amounts.push(amount);
        total += amount;
    }
    if (total <= 0) return;

    // Reserve room for a closing window even if several windows moved in quick succession.
    if (slots < 1 && s.windowChunks.length === WINDOW_CHUNK_LIMIT) {
        var settled = s.windowChunks.findIndex(chunk => chunk.mass === 0);
        if (settled >= 0) s.windowChunks.splice(settled, 1);
        else {
            var oldest = s.windowChunks.shift();
            s.windowChunks[0].mass += oldest.mass;
        }
    }
    slots = Math.max(1,slots);
    var count = Math.min(slots, Math.ceil(total * 1.8));
    var piece = total / count;
    var duration = Math.max(0.10, elapsed);
    var cell = 0, through = amounts[0];
    for (var i = 0; i < count; i++) {
        var sample = (i + 0.5) * piece;
        while (through < sample && cell < amounts.length - 1) through += amounts[++cell];
        var position = Math.min(previous.w - 0.5, (cell + 1 - (through - sample) / amounts[cell]) * CELL);
        var radius = 0.55 + rand(s) * 0.75;
        s.windowChunks.push({
            x: clamp(previous.x + position + (rand(s) - 0.5) * 5, radius, s.w - radius),
            y: previous.y - radius - rand(s) * 2,
            vx: clamp(dx / duration * 0.17, -95, 95) + (rand(s) - 0.5) * 62,
            vy: clamp(dy / duration * 0.10, -24, 65) + rand(s) * 36,
            gravity: 390 + rand(s) * 190, drag: 0.0014 + rand(s) * 0.0010,
            phase: rand(s) * 6.283, delay: rand(s) * (closing ? 0.16 : 0.09),
            alpha: 0.58 + rand(s) * 0.36, aspect: 0.54 + rand(s) * 0.44,
            settle: 0, mass: piece, r: radius
        });
    }
}

function stepWindowChunks(s, dt, cfg) {
    var wind = limit(cfg, 'wind', .15) * 15;
    for (var i = s.windowChunks.length - 1; i >= 0; i--) {
        var chunk = s.windowChunks[i];
        if (chunk.delay > 0) {
            chunk.delay -= dt;
            continue;
        }
        if (chunk.settle > 0) {
            if (!cfg.accumulation) chunk.y = s.h-chunk.r*chunk.aspect;
            chunk.settle -= dt;
            if (chunk.settle <= 0) s.windowChunks.splice(i, 1);
            continue;
        }
        chunk.vy += (chunk.gravity - chunk.drag * chunk.vy * Math.abs(chunk.vy)) * dt;
        var flutter = Math.sin(s.seconds * 5 + chunk.phase) * 24;
        chunk.vx += (wind + flutter - 1.1 * chunk.vx) * dt;
        chunk.x = clamp(chunk.x + chunk.vx * dt, chunk.r, s.w - chunk.r);
        chunk.y += chunk.vy * dt;
        var surface = groundY(s,chunk.x,cfg);
        if (chunk.y + chunk.r * chunk.aspect < surface) continue;
        s.windowSnowLanded += depositFragment(s,chunk.x,chunk.mass,cfg);
        chunk.y = groundY(s,chunk.x,cfg)-chunk.r*chunk.aspect;
        chunk.mass = 0;
        chunk.settle = WINDOW_DUST_SETTLE;
    }
}

function stepSnowfall(s,dt,cfg) {
    var atmospheric=cfg.atmosphericDepth!==false;
    if(atmospheric){
        s.depthMix+=(depthIntensity(cfg)-s.depthMix)*Math.min(1,3*dt);
        s.depthTurn+=s.depthMix*dt;
        s.windTime+=dt;
        var gain=windGain(limit(cfg,"windStrength",25));
        var drive=gain ? gain*windTarget(s.windTime,s.windPhase,cfg.windGusts!==false) : 0;
        // Give gentle settings lift and soften the strongest wind peaks.
        var target=drive/Math.sqrt(1+(drive/48)**2);
        s.windSpeed+=(target-s.windSpeed)*Math.min(1,1.2*dt);
        if(!gain && Math.abs(s.windSpeed)<.002)s.windSpeed=0;
    }
    var mix=atmospheric ? s.depthMix : 0;
    var wind=atmospheric ? s.windSpeed : 0;
    var baseDrift=limit(cfg,'wind',.15)*9, fallSpeed=limit(cfg,'fallSpeed',1);
    var accumulationRate=limit(cfg,'accumulationRate',3.5);
    for(var i=0;i<s.flakes.length;i++){
        var f=s.flakes[i];
        var layer=f.layer ?? 1;
        var speedFactor=1+(DEPTH_SPEED[layer]-1)*mix;
        var windResponse=1+(DEPTH_WIND[layer]-1)*mix;
        var previousY=f.y;
        f.y+=f.speed*fallSpeed*speedFactor*dt;
        var flutter=Math.sin(s.seconds*.8+f.drift)*5;
        f.vx=baseDrift+windResponse*(flutter+wind*(.92+.16*f.y/s.h));
        f.x+=f.vx*dt;
        // Leave room for a foreground crystal and its render-time motion prediction.
        if(atmospheric){
            if(f.x<-SNOW_WRAP_MARGIN)f.x=s.w+SNOW_WRAP_MARGIN;
            else if(f.x>s.w+SNOW_WRAP_MARGIN)f.x=-SNOW_WRAP_MARGIN;
        }else{
            if(f.x<-5)f.x=s.w+4;
            else if(f.x>s.w+5)f.x=-4;
        }
        var landed=false;
        if(cfg.windowSnow)for(var ci=0;ci<s.windowCaps.length;ci++){
            var cap=s.windowCaps[ci];
            if(f.x>=cap.x&&f.x<cap.x+cap.w){
                var ix=clamp(Math.floor((f.x-cap.x)/CELL),0,cap.cells.length-1);
                var top=cap.y-cap.cells[ix];
                if(previousY<top&&f.y>=top){
                    // Faster visual layers land more often. Keep the old radius as the
                    // mass sample and divide by speed to preserve deposition per second.
                    if (settlePowder(cap.cells, ix, accumulationRate*.72*f.r/speedFactor, WINDOW_SNOW_MAX) > 0)
                        cap.revision = (cap.revision || 0) + 1;
                    spawnFlake(s,f,false);landed=true;break;
                }
            }
        }
        if(landed)continue;
        if(f.y>=groundY(s,f.x,cfg)){
            if(cfg.accumulation)addSnow(s,f.x,accumulationRate*f.r*.19/speedFactor,cfg);
            spawnFlake(s,f,false);
        }
    }
}
function stepPart(s,dt,cfg,separatePlowClock,plowClock) {
    s.seconds+=dt;
    if (s.windowChunks.length) stepWindowChunks(s, dt, cfg);
    if (cfg.snowfall) stepSnowfall(s,dt,cfg);
    if(cfg.accumulation&&Math.floor(s.seconds*2)!==Math.floor((s.seconds-dt)*2)){
        for(var i=1;i<s.cells.length;i++){
            var d=s.cells[i-1]-s.cells[i];
            if(Math.abs(d)>1){var flow=Math.sign(d)*Math.min(Math.abs(d)*.05,.25);
                s.cells[i-1]-=flow;s.cells[i]+=flow;s.snowDirty=true;s.visualRevision++;}
        }
    }
    if(canPlow(cfg)&&!s.plow&&Math.floor(s.seconds)!==s.lastAutoCheck){
        s.lastAutoCheck=Math.floor(s.seconds);
        callPlow(s,cfg,false,plowClock);
    }
    if(!separatePlowClock && s.plow)advancePlow(s,dt,cfg);
    if(s.snowmenInMotion)stepSnowmen(s,dt,cfg);
    if(s.ballsAwake||s.ballFragments.length||s.balls.length&&s.ballFloorRevision!==s.visualRevision){
        stepBallPhysics(s,dt,cfg);
        s.ballFloorRevision=s.visualRevision;
    }
}
function step(s,dt,cfg,separatePlowClock=false,plowClock) {
    // Fixed-size substeps keep snowfall speed tied to wall time even if rendering stalls.
    var remaining=clamp(dt,0,2),steps=0;
    while(remaining>0.00001&&steps<60){var part=Math.min(remaining,1/30);stepPart(s,part,cfg,separatePlowClock,plowClock);remaining-=part;steps++;}
}
function devFill(s,h,cfg) {
    if(!cfg.devTestMode)return false;
    var value=clamp(h,0,limit(cfg,'maxSnowHeight',34));
    for(var i=0;i<s.cells.length;i++)s.cells[i]=value;
    s.snowDirty=true;s.visualRevision++;
    return true;
}
