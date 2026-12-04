"""Build native actor sheets, thumbnails and offline example media in a generated directory."""
import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

PIPELINE = Path(__file__).resolve().parents[1] / 'core-assets/pipeline'

def manifest(path):
    return json.loads(path.read_text())

def folder(root, relative):
    path = root / relative
    path.mkdir(parents=True, exist_ok=True)
    return path

def export_actor(out, atlas, motions):
    shutil.copyfile(atlas, out / 'atlas.png')
    with (out / 'frames.tsv').open('w') as frames:
        for motion, (source, sequence) in motions.items():
            for rect, duration in sequence:
                if len(rect) != 4 or min(rect[:2]) < 0 or min(rect[2:]) <= 0 or duration <= 0:
                    raise ValueError(f'Invalid frame in {atlas}')
                print(motion, source, *rect, duration, sep='\t', file=frames)

def actors(bundles, stage):
    artwork = []
    companions = bundles / 'companions'
    for actor in manifest(companions / 'catalog.json')['companions']:
        card = str(actor['no'])
        src = companions / card
        clips = manifest(src / 'animations.json')['directions']['S']['clips']
        out = folder(stage, 'actors/sprites/' + card)
        atlas = src / 'all_128.png'
        motions = {}
        for motion, source in [('Idle','idle'), ('Happy','walk'), ('Encourage','attack')]:
            sequence = [(f['atlas_rect'], f['duration_ms']) for f in clips[source]['frames']]
            motions[motion] = (source, sequence)
        export_actor(out, atlas, motions)
        rect = motions['Idle'][1][0][0]
        artwork.append(('portrait', out / 'thumbnail.png', atlas, *rect))

    for skin in ['classic', 'knight']:
        src = bundles / 'trainers' / skin
        data = manifest(src / 'manifest.json')
        south = data['directionOrder'].index('S')
        for actor in data['characters']:
            key = actor['id'].removeprefix('trainer_')
            out = folder(stage, 'actors/trainers/' + skin + '/' + key)
            motions = {}
            for motion, source in [('Idle','idle'), ('Happy','walk'), ('Encourage','walk')]:
                clip = actor['anims'][source]
                frames = [([clip['x'] + i * clip['fw'], clip['y'] + south * clip['fh'],
                            clip['fw'], clip['fh']], round(ticks * 1000 / 60))
                          for i, ticks in enumerate(clip['d'])]
                motions[motion] = (source, frames)
            export_actor(out, src / actor['atlas'], motions)
            shutil.copyfile(src / actor['portrait'], out / 'thumbnail.png')
    return artwork

def generate(bundles, design, output, java):
    output = output.resolve()
    output.parent.mkdir(parents=True, exist_ok=True)
    if output.exists() and any(output.iterdir()) and not (output / 'actors/sprites').is_dir():
        raise ValueError('Use a dedicated generated output directory')
    with tempfile.TemporaryDirectory(dir=output.parent) as temp:
        stage = folder(Path(temp), 'new')
        art = actors(bundles.resolve(), stage)
        fallback = folder(stage, 'fallback')
        art.append(('word', fallback / 'image.png', ''))
        shutil.copyfile(PIPELINE / 'silence.mp3', fallback / 'silence.mp3')
        paths = manifest(PIPELINE / 'example-paths.json')
        for relative, word in paths.items():
            if not relative.startswith('example/') or '..' in relative.split('/'):
                raise ValueError(f'Unexpected textbook path: {relative}')
            target = stage / relative
            target.parent.mkdir(parents=True, exist_ok=True)
            if relative.endswith('.mp3'):
                shutil.copyfile(PIPELINE / 'silence.mp3', target)
            elif word == 'cover':
                shutil.copyfile(design / 'assets/cover/example.png', target)
            else:
                art.append(('word', target, word))
        batch = Path(temp) / 'render.tsv'
        batch.write_text(''.join('\t'.join(map(str, row)) + '\n' for row in art))
        subprocess.run([java, '-Xmx192m', '-Djava.awt.headless=true',
                        str(PIPELINE / 'TextbookArtwork.java'), str(batch)], check=True)
        old = Path(temp) / 'previous'
        if output.exists():
            output.rename(old)
        try:
            stage.rename(output)
        except OSError:
            if old.exists():
                old.rename(output)
            raise

if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('bundles', type=Path)
    parser.add_argument('design', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--java', default=str(Path(os.environ['JAVA_HOME']) / 'bin/java') if os.getenv('JAVA_HOME') else 'java')
    args = parser.parse_args()
    generate(args.bundles, args.design, args.output, args.java)
