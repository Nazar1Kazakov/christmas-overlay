.pragma library

function polygon(c, fill, points) {
    c.fillStyle=fill;
    c.beginPath();c.moveTo(points[0],points[1]);
    for(var i=2;i<points.length;i+=2)c.lineTo(points[i],points[i+1]);
    c.closePath();c.fill();
}

function disc(c, x, y, radius, fill) {
    c.fillStyle=fill;c.beginPath();c.arc(x,y,radius,0,Math.PI*2);c.fill();
}

var snowmanArmReach = 2.14;

function snowmanWidth(radii) {
    return Math.ceil(2 * Math.max(radii[0], radii[1] * (snowmanArmReach + .09)) + 6);
}

function snowmanArms(c, x, y, radius) {
    c.save();
    c.translate(x, y);
    c.scale(radius, radius);
    c.lineCap = "round";
    c.lineJoin = "round";
    c.beginPath();
    c.moveTo(-.68, .11);
    c.lineTo(-1.47, -.21);
    c.lineTo(-2.04, -.57);
    c.moveTo(-1.52, -.24);
    c.lineTo(-1.66, -.70);
    c.moveTo(.68, .24);
    c.lineTo(1.55, .07);
    c.lineTo(snowmanArmReach, -.21);
    c.moveTo(1.61, .04);
    c.lineTo(1.80, -.42);
    c.lineWidth = .18;
    c.strokeStyle = "#523b31";
    c.stroke();
    c.lineWidth = .095;
    c.strokeStyle = "#a27a58";
    c.stroke();
    c.restore();
}

function snowman(c, r, x, centers) {
    const [,torso,head]=centers;
    snowmanArms(c,x,torso,r[1]);
    for(var i=0;i<3;i++){
        var y=centers[i],radius=r[i];
        var snow=c.createRadialGradient(x-radius*.31,y-radius*.44,0,x,y,radius*1.10);
        snow.addColorStop(0,"#fcfdff");snow.addColorStop(.68,"#e7eff7");snow.addColorStop(1,"#afc2d0");
        disc(c,x,y,radius,snow);
    }
    var radius=r[2], neck=head+radius*.78;
    c.fillStyle="#9f5a54";c.fillRect(x-radius*.69,neck-1,radius*1.42,Math.max(2,radius*.26));
    polygon(c,"#814b49",[x+radius*.35,neck,x+radius*.65,neck,x+radius*.78,neck+radius*.65,x+radius*.45,neck+radius*.66]);
    disc(c,x-radius*.28,head-radius*.14,Math.max(1,radius*.105),"#273540");
    disc(c,x+radius*.25,head-radius*.14,Math.max(1,radius*.105),"#273540");
    polygon(c,"#d98a4e",[x-radius*.08,head+radius*.08,x+radius*.69,head+radius*.22,x-radius*.03,head+radius*.34]);
    var brim=head-radius*.77, hatHeight=radius*.58;
    c.fillStyle="#354554";c.fillRect(x-radius*.53,brim-hatHeight,radius*1.06,hatHeight);
    c.fillStyle="#596775";c.fillRect(x-radius*.53,brim-radius*.17,radius*1.06,radius*.14);
    c.fillStyle="#27353e";c.fillRect(x-radius*.83,brim,radius*1.66,Math.max(2,radius*.15));
}

function plowBody(c, baseline) {
    c.save();c.translate(0,baseline);
    // The shovel's cutting edge aligns with Engine.PLOW_BLADE_X.
    c.fillStyle="#38434c";c.fillRect(5,-13,47,6);
    polygon(c,"#c68339",[5,-25,23,-25,25,-29,43,-29,49,-19,51,-15,5,-15]);
    polygon(c,"#dda451",[23,-29,27,-36,41,-36,46,-28,47,-15,23,-15]);
    polygon(c,"#3c535e",[28,-33,39,-33,43,-27,43,-25,28,-25]);
    polygon(c,"#6d8690",[36,-33,39,-33,43,-27,40,-27]);
    c.fillStyle="#b67636";c.fillRect(5,-20,18,3);c.fillRect(25,-21,16,1.2);
    c.fillStyle="#4e565c";c.fillRect(45,-16,8,4);c.fillRect(53,-12,7,2.5);
    c.fillStyle="#ece2ba";c.fillRect(48,-18,3,2);
    for(var i=0;i<2;i++){
        var x=i?43:14,y=-3;
        disc(c,x,y,6.25,"#242c35");disc(c,x,y,3.3,"#596872");
    }
    polygon(c,"#7d919c",[56,-16,64,-17,66,-14,64,-4,60,1,55,0,59,-6]);
    polygon(c,"#bac8ce",[61,-16,64,-17,66,-14,64,-4,60,1,58,1,62,-6]);
    c.fillStyle="#d5dee0";c.fillRect(56,-.4,5.5,1.2);
    c.fillStyle="#49535a";c.fillRect(32,-36,6,1.6);
    c.restore();
}
