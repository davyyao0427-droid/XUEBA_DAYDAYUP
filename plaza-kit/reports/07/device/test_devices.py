"""Verify real Plaza07 clients on a read-only API 35 tablet AVD connected to local services."""
import argparse, json, os, re, signal, socketserver, select, subprocess, sys, threading, time
from pathlib import Path
p=argparse.ArgumentParser(description=__doc__)
p.add_argument('android', type=Path)
p.add_argument('serial')
p.add_argument('out', type=Path)
p.add_argument('action', choices=['single-peer','phone-layout','full','outage'])
p.add_argument('--profile-port', type=int, default=19107); p.add_argument('--node-port', type=int, default=19108)
p.add_argument('--node-pid', type=int, help='PID of the disposable local plaza-server to stop for the outage check')
a=p.parse_args()
assert a.serial.startswith('emulator-')
sys.path.insert(0,str(a.android.resolve()/'tools'))
from f06_device_check import Device, wait_for, start_launcher
from f03_practice_check import PACKAGE
device=Device(a.serial)
a.out.mkdir(exist_ok=True,parents=True)
def save(name,value):
    (a.out/(name+'.json')).write_text(json.dumps(value,ensure_ascii=False,indent=2)+'\n')
def log(d,pid):
    data=d.run('logcat','-d','--pid='+pid,'-e','PLAZA07_OBS','-v','raw').decode(errors='replace')
    lines=[line.split('PLAZA07_OBS ',1)[1] for line in data.splitlines() if 'PLAZA07_OBS {' in line]
    return json.loads(lines[-1]) if lines else {}
def until(d,test,timeout=25):
    pid=wait_for('native game process',lambda:d.pid(PACKAGE+':game'))
    def read_when_ready():
        state = log(d,pid)
        return state if state and test(state) else None
    return wait_for('native Plaza07 condition',read_when_ready,timeout)
def launch(d,uid,forward_node_to=None):
    d.run('reverse',f'tcp:{a.profile_port}',f'tcp:{a.profile_port}')
    d.run('reverse',f'tcp:{a.node_port}',f'tcp:{forward_node_to or a.node_port}')
    d.shell('input','keyevent','KEYCODE_WAKEUP'); d.shell('wm','dismiss-keyguard')
    d.shell('am','force-stop',PACKAGE)
    d.shell('run-as',PACKAGE,'mkdir','-p','files')
    payload=dict(entry='plaza',authMode='local',userId=str(uid),apiBase=f'http://127.0.0.1:{a.profile_port}')
    subprocess.run([*d.adb,'shell','-T',f"run-as {PACKAGE} sh -c 'cat > files/plaza07-launch.json'"],input=json.dumps(payload).encode(),check=True,timeout=10)
    start_launcher(d,PACKAGE)
    button=wait_for('existing debug launch button',lambda:d.button(PACKAGE,'启动森林关卡'),25)
    d.shell('input','tap',*button)
    return until(d,lambda s:s.get('count') or s.get('dialog') or s.get('forest'),45)
def visible(d):
    pid=wait_for('native game PID',lambda:d.pid(PACKAGE+':game'))
    wait_for('native scene ready',lambda:b'F06_FOREST_FIRST_FRAME' in d.run('logcat','-d','--pid='+pid,'-e','F06_FOREST_FIRST_FRAME'))
    wait_for('loading overlay removed',lambda:'id/loading_woods' not in d.shell('dumpsys','activity','top'),20)
    time.sleep(.6)
def count(n):
    return lambda s:s.get('count','').replace(' ','')==f'{n}/20' and s.get('rendered')==n
def widen(d):
    # Android Emulator's console delivers two independent real touchscreen contacts.
    # Move both fingers towards the middle, which zooms the game's camera out.
    for x0,x1 in [(4000,28500),(8500,24000),(13000,19500),(15000,17700)]:
        first=(x0==4000)
        events=[]
        for slot,x in enumerate((x0,x1)):
            events.append(f'3:47:{slot}')
            if first: events.append(f'3:57:{80+slot}')
            events.extend([f'3:53:{x}','3:54:17000','3:48:5','3:58:81'])
        d.run('emu','event','send',*events,'0:0:0')
        time.sleep(.17)
    d.run('emu','event','send','3:47:0','3:57:-1','3:47:1','3:57:-1','0:0:0')
class Wire(socketserver.StreamRequestHandler):
    def handle(self):
        import socket
        with socket.create_connection(('127.0.0.1',a.node_port), timeout=5) as node:
            node.settimeout(None)
            client=self.request
            with self.server.lock: self.server.connections+=1
            while True:
                for src in select.select([client,node],[],[])[0]:
                    try: data=src.recv(65536)
                    except OSError: return
                    if not data: return
                    dest,idx=(node,0) if src is client else (client,1)
                    try: dest.sendall(data)
                    except OSError: return
                    with self.server.lock:self.server.traffic[idx]+=len(data)
class Relay(socketserver.ThreadingTCPServer):
    daemon_threads=True
    def __init__(self):
        super().__init__(('127.0.0.1',0),Wire)
        self.lock=threading.Lock(); self.traffic=[0,0]; self.connections=0
    def snapshot(self):
        with self.lock:return (time.monotonic(),*self.traffic,self.connections)
if a.action=='single-peer':
    launch(device,10001); until(device,count(1))
    bot=subprocess.Popen(['node',str(Path(__file__).with_name('peer.mjs')),f'http://127.0.0.1:{a.profile_port}','10002'],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True)
    def read_peer(expected):
        assert select.select([bot.stdout],[],[],15)[0], 'Second client timed out'
        result=bot.stdout.readline().split()
        assert result[0]==expected, 'Missing second client event'
        return result
    try:
        read_peer('READY')
        before=until(device,count(2))
        x,y=before['points']['Touch-move']
        device.shell('input','swipe',str(x),str(y),str(x+110),str(y),'1800')
        after=until(device,lambda s:count(2)(s) and s['pose']!=before['pose'])
        bot.stdin.write('walk\n');bot.stdin.flush()
        _,steps,dist=read_peer('MOVED')
        assert int(dist)>30
        smooth=until(device,lambda s:count(2)(s) and s['fractional']>=before['fractional']+2)
        visible(device)
        screen_size=device.screenshot(a.out/'tablet.png')
        bot.stdin.write('leave\n');bot.stdin.flush()
        assert bot.wait(timeout=8)==0
        remaining=until(device,lambda s:count(1)(s) and s['actors']==1)
        save('two-clients',dict(avd=device.shell('getprop','ro.boot.qemu.avd_name'),tablet_screen=screen_size,
            device_start=before['pose'],device_end=after['pose'],
            peer_observed_device_distance_cm=int(dist),peer_move_messages=int(steps),device_peer_render_motion_frames=smooth['changes']-before['changes'],
            device_peer_interpolated_frames=smooth['fractional']-before['fractional'],room_count=smooth['count'],after_leave=remaining['count'],remaining_rendered=remaining['rendered']))
    finally:
        if bot.poll() is None: bot.terminate();bot.wait(timeout=5)
        device.shell('am','force-stop',PACKAGE)
elif a.action=='phone-layout':
    device.shell('am','force-stop',PACKAGE)
    device.shell('wm','size','1688x780'); device.shell('wm','density','320')
    bot=None
    try:
        launch(device,10001); until(device,count(1))
        bot=subprocess.Popen(['node',str(Path(__file__).with_name('peer.mjs')),f'http://127.0.0.1:{a.profile_port}','10002'],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True)
        assert select.select([bot.stdout],[],[],15)[0] and bot.stdout.readline().strip()=='READY'
        until(device,count(2)); visible(device)
        pixels=device.screenshot(a.out/'phone.png')
        assert pixels==(1688,780)
        save('phone-layout',dict(avd=device.shell('getprop','ro.boot.qemu.avd_name'),screen=pixels,density=320,hud=until(device,count(2))['count']))
    finally:
        if bot is not None and bot.poll() is None:bot.terminate();bot.wait(timeout=5)
        device.shell('am','force-stop',PACKAGE)
        device.shell('wm','size','reset');device.shell('wm','density','reset')
elif a.action=='full':
    # Backend must start 19 walkers in the empty room before running this section.
    with Relay() as relay:
        worker=threading.Thread(target=relay.serve_forever,daemon=True); worker.start()
        try:
            launch(device,10001,relay.server_address[1])
            start=until(device,count(20))
            visible(device)
            device.shell('input','swipe','790','390','790','730','420')
            widen(device)
            x,y=start['points']['Touch-move']
            device.shell('input','swipe',str(x),str(y),str(x),str(y-190),'1220')
            time.sleep(.5)
            start=until(device,count(20))
            # Keep the best actual player framing seen before the timed sample.
            best=-1
            deadline=time.monotonic()+8
            while time.monotonic()<deadline and best<40:
                frame=until(device,count(20))
                score=frame['visibleTrainers']+frame['visiblePets']
                if score > best:
                    device.screenshot(a.out/'full-room.png')
                    best=score
                    screenshot_counts=[frame['visibleTrainers'],frame['visiblePets']]
                time.sleep(.2)
            stats=device.shell
            cmd=('dumpsys','SurfaceFlinger','--timestats')
            stats(*cmd,'-clear','-enable')
            try:
                t0,u0,d0,c0=relay.snapshot()
                first=until(device,count(20))
                min_seen=20; polls=0; vis=[]
                while time.monotonic()-t0 < 60:
                    time.sleep(min(2,max(.01,60-(time.monotonic()-t0))))
                    row=until(device,count(20))
                    min_seen=min(min_seen,row['rendered'])
                    polls+=1
                    vis.append([row['visibleTrainers'],row['visiblePets']])
                t1,u1,d1,c1=relay.snapshot()
                end=until(device,count(20))
                layers=stats(*cmd,'-dump')
            finally: stats(*cmd,'-disable')
            layer=next(l for l in layers.split('layerName = ')[1:] if PACKAGE in l.splitlines()[0] and 'SurfaceView' in l.splitlines()[0])
            presented=int(re.search(r'^totalFrames = (\d+)$',layer,re.M)[1])
            fps=float(re.search(r'^averageFPS = ([.\d]+)$',layer,re.M)[1])
            assert c0==c1==1 and u1>u0 and d1>d0 and presented>0 and fps>0 and end['attempts']==first['attempts']
            save('full-room',dict(hud=start['count'],sample_seconds=round(t1-t0,3),min_rendered_players_at_checks=min_seen,
                viewport_trainers_min_max=[min(v[0] for v in vis),max(v[0] for v in vis)],
                screenshot_adjacent_viewport_counts=screenshot_counts,
                viewport_pets_min_max=[min(v[1] for v in vis),max(v[1] for v in vis)],camera_distance=start['cameraDistance'], camera_pitch=start['cameraPitch'],
                checks=polls,frames_presented=presented,surface_fps=fps,game_draws=end['frames']-first['frames'],
                game_fps=round((end['frames']-first['frames'])*1000/(end['now']-first['now']),2),
                websocket_stream_bytes={'up':u1-u0,'down':d1-d0},down_kB_s=round((d1-d0)/(t1-t0)/1000,3)))
        finally:
            relay.shutdown()
            device.shell('am','force-stop',PACKAGE)
elif a.action=='outage':
    if not a.node_pid or a.node_pid < 2:
        p.error('outage requires the PID of the disposable local plaza-server')
    exe = subprocess.check_output(['ps','-p',str(a.node_pid),'-o','comm='], text=True).strip()
    assert Path(exe).name == 'plaza-server'
    listener = subprocess.check_output(['lsof','-a','-p',str(a.node_pid),'-nP', '-iTCP:'+str(a.node_port),'-sTCP:LISTEN'], text=True)
    assert f'127.0.0.1:{a.node_port} (LISTEN)' in listener
    launch(device,10001); start=until(device,count(1))
    game=device.pid(PACKAGE+':game')
    os.kill(a.node_pid,signal.SIGKILL)
    reconn=until(device,lambda s:s['reconnect'],12)
    device.screenshot(a.out/'reconnecting.png')
    disconnected=until(device,lambda s:'广场连接断开了' in s['dialog'],40)
    assert device.pid(PACKAGE+':game')==game
    assert len(disconnected['attempts'])-len(start['attempts'])==3
    device.screenshot(a.out/'disconnected.png')
    launch(device,10002)
    fail=until(device,lambda s:'广场暂时进不去' in s['dialog'],30)
    device.screenshot(a.out/'unavailable.png')
    point=fail['points']['startForest']
    device.shell('input','tap',str(point[0]),str(point[1]))
    forest=until(device,lambda s:s['forest'],60)
    device.screenshot(a.out/'direct-forest.png')
    save('outage',{'same_game_pid_after_disconnect':True,'reconnect_observed':reconn['reconnect'],'join_attempts_ms':disconnected['attempts'],
        'disconnected_dialog':disconnected['dialog'],'unavailable_dialog':fail['dialog'],'direct_forest_loaded':forest['forest']})
