"""Verify the native Creator WS gate in the test-only, signed, installed debug APK."""
import argparse, json, os, re, subprocess, sys
from pathlib import Path
from urllib.request import Request, urlopen
p = argparse.ArgumentParser()
p.add_argument('android_project',type=Path)
p.add_argument('serial')
p.add_argument('port',type=int)
p.add_argument('user_id')
args=p.parse_args()
assert args.serial.startswith('emulator-')
sys.path.insert(0,str(args.android_project.resolve() / 'tools'))
from f06_device_check import Device, wait_for, start_launcher
from f03_practice_check import PACKAGE
d=Device(args.serial)
d.shell('input','keyevent','KEYCODE_WAKEUP')
d.shell('wm','dismiss-keyguard')
d.shell('am','force-stop',PACKAGE)
start_launcher(d, PACKAGE)
main=wait_for('main PID',lambda:d.pid(PACKAGE))
button=wait_for('debug launch',lambda:d.button(PACKAGE,'启动森林关卡'))
d.shell('input','tap',*button)
game=wait_for('game PID',lambda:d.pid(PACKAGE+':game'))
assert main != game
def events():
    return d.run('logcat','-d','--pid='+game,'-e','PLAZA07_GATE_', '-v','raw').decode(errors='replace')
wait_for('native Creator probe', lambda:'PLAZA07_GATE_READY' in events(), 50)
print('Native debug probe ready in the distinct game PID.',flush=True)
req=Request(f'http://127.0.0.1:{args.port}/api/plaza/join',data=b'{}',headers={'Content-Type':'application/json','X-User-Id':args.user_id,'X-Experiment-Group':'full'})
with urlopen(req,timeout=10) as resp:
    ticket=json.load(resp)
socket_url=ticket['wsUrl']
assert re.fullmatch(r'ws://127\.0\.0\.1:\d+/plaza/ws',socket_url)
port=socket_url.rsplit(':',1)[1].split('/')[0]
d.run('reverse', 'tcp:'+port, 'tcp:'+port)
# Atomic write: Creator polls only the final name, and consumes the ticket.
subprocess.run([*d.adb, 'shell', '-T', f"run-as {PACKAGE} sh -c 'umask 077; cat > files/plaza07-ticket.tmp && mv files/plaza07-ticket.tmp files/plaza07-ticket.json'"],input=json.dumps({'wsUrl':socket_url,'token':ticket['token']}).encode(),check=True,timeout=10)
del ticket
def finished():
    log=events()
    if 'PLAZA07_GATE_FAIL' in log: raise RuntimeError('Native probe reported a failure')
    return log if 'PLAZA07_GATE_CLOSED' in log else None
log=wait_for('welcome, pong and close',finished,16)
names=re.findall(r'PLAZA07_GATE_(READY|HELLO|WELCOME|PONG|CLOSED)([^\n]*)',log)
assert [n for n,detail in names] == ['READY','HELLO','WELCOME','PONG','CLOSED'], names
assert d.pid(PACKAGE+':game')==game
print(json.dumps({'test':'Plaza07NativeAdmission','avd':d.shell('getprop','ro.boot.qemu.avd_name'), 'android_api':d.shell('getprop','ro.build.version.sdk'),'integration':'ForestActivity with Creator native JSB WebSocket', 'verified_process':PACKAGE+':game', 'main_pid':int(main),'game_pid':int(game),'profile_http':resp.status, 'node_host':'127.0.0.1','sequence':[n+detail.strip('\r') for n,detail in names]},ensure_ascii=False,indent=2))
