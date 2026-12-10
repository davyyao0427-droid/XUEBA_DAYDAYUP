// Headless second player, using Node's WebSocket. Report only numeric test observations.
import { createInterface } from 'node:readline';
import assert from 'node:assert/strict';
const base=new URL(process.argv[2]);
assert.equal(base.hostname,'127.0.0.1');
const res=await fetch(new URL('/api/plaza/join',base),{method:'POST',headers:{'Content-Type':'application/json','X-User-Id':process.argv[3],'X-Experiment-Group':'full'},body:'{}'});
assert.equal(res.status,200);
const ticket=await res.json(); assert.equal(new URL(ticket.wsUrl).hostname,'127.0.0.1');
const socket=new WebSocket(ticket.wsUrl);
let mine, other, firstOther, latest=[0,0], steps=0, distance=0;
const timer=setInterval(()=>{if(socket.readyState===WebSocket.OPEN) socket.send(JSON.stringify({t:'ping',c:1}));},5000);
socket.onopen=()=>{socket.send(JSON.stringify({t:'hello',token:ticket.token,v:1}));delete ticket.token;};
socket.onmessage=evt=>{
    const msg=JSON.parse(evt.data);
    if(msg.t==='welcome'){
        assert.equal(msg.ps.length,1); mine=msg.you; other=msg.ps[0][0]; firstOther=[msg.ps[0][6],msg.ps[0][7]];
        console.log('READY');
    }
    if(msg.t==='snap'){
        const peer=msg.ps.find(p=>p[0]===other);
        if(peer && firstOther){latest=peer.slice(1,3); distance=Math.max(distance,Math.hypot(latest[0]-firstOther[0],latest[1]-firstOther[1]));}
    }
    if(msg.t==='kick') process.exitCode=1;
};
socket.onclose=()=>{clearInterval(timer);process.exit(process.exitCode??0);};
const lines=createInterface({input:process.stdin});
for await (const line of lines){
    if(line==='walk'){
        assert.ok(mine);
        for(let i=1;i<=20;i++){
            await new Promise(r=>setTimeout(r,125));
            socket.send(JSON.stringify({t:'move',x:mine[0]-i*12,z:mine[1],d:6,m:1})); steps++;
        }
        socket.send(JSON.stringify({t:'move',x:mine[0]-240,z:mine[1],d:6,m:0}));
        console.log('MOVED '+steps+' '+Math.round(distance));
    }
    if(line==='leave'){
        socket.send(JSON.stringify({t:'leave'})); lines.close(); break;
    }
}
