"""Overlay this Creator native export and a launch/measurement fixture on a debug-only host APK."""
import argparse, json, os, shutil, subprocess, tempfile, zipfile
from pathlib import Path
args=argparse.ArgumentParser(description=__doc__)
args.add_argument('base_apk',type=Path)
args.add_argument('export',type=Path,help='Creator build/android/data')
args.add_argument('apk',type=Path)
a=args.parse_args()
sdk=Path(os.environ['ANDROID_HOME'])/'build-tools/35.0.0'
observer=Path(__file__).with_name('native-observe.js').read_bytes()
key=Path(os.environ.get('PLAZA_DEBUG_KEYSTORE',Path.home()/'.android/debug.keystore'))
settings=json.loads((a.export/'src/settings.json').read_bytes())
assert settings['CocosEngine']=='3.8.8' and settings['launch']['launchScene']=='db://assets/scenes/Explore.scene'
assert not a.apk.exists() and 'application-debuggable' in subprocess.check_output([sdk/'aapt','dump','badging',a.base_apk],text=True)
patch_from="decodeLaunch(native.reflection.callStaticMethod(hostClass, 'consumeLaunch', '()Ljava/lang/String;'))"
# Consume the Android one-shot payload normally. Only the isolated test APK overrides entry & local routing.
patch_to="""decodeLaunch(JSON.stringify(Object.assign(JSON.parse(native.reflection.callStaticMethod(hostClass, 'consumeLaunch', '()Ljava/lang/String;')), JSON.parse(native.fileUtils.getStringFromFile(native.fileUtils.getWritablePath()+'plaza07-launch.json')))))"""
def cert(path):
    output=subprocess.check_output([sdk/'apksigner','verify','--print-certs',path],text=True)
    return [l for l in output.splitlines() if 'certificate SHA-256 digest' in l]
roots={'application.js','assets','src','jsb-adapter','main.js'}
with tempfile.TemporaryDirectory() as tmp:
    raw=Path(tmp)/'raw.apk'
    with zipfile.ZipFile(a.base_apk) as base, zipfile.ZipFile(raw,'w') as dest:
        for info in base.infolist():
            relative=info.filename.removeprefix('assets/').split('/',1)[0]
            if (info.filename.startswith('assets/') and relative in roots) or (info.filename.startswith('META-INF/') and info.filename.split('.')[-1] in ('MF','RSA','SF','DSA')): continue
            with base.open(info) as src, dest.open(info,'w') as out: shutil.copyfileobj(src,out)
        for path in sorted(a.export.rglob('*')):
            if not path.is_file(): continue
            rel=path.relative_to(a.export).as_posix()
            if rel=='assets/main/index.js':
                text=path.read_text()
                assert text.count(patch_from)==1
                dest.writestr('assets/'+rel,text.replace(patch_from,patch_to),compress_type=zipfile.ZIP_DEFLATED)
            elif rel=='main.js':
                text=path.read_text()
                target='return application.start();'
                assert text.count(target)==1
                dest.writestr('assets/'+rel,text.replace(target,"require('native-observe.js'); return application.start();"),compress_type=zipfile.ZIP_DEFLATED)
            else: dest.write(path,'assets/'+rel,compress_type=zipfile.ZIP_DEFLATED)
        dest.writestr('assets/native-observe.js',observer,compress_type=zipfile.ZIP_DEFLATED)
    subprocess.run([sdk/'zipalign','-P','16','4',raw,a.apk],check=True)
    subprocess.run([sdk/'apksigner','sign','--v4-signing-enabled','false','--ks',key,'--ks-pass','env:F10_DEBUG_STORE_PASS',a.apk],check=True)
    assert cert(a.apk) and cert(a.apk)==cert(a.base_apk)
