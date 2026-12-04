"""Create a separate device-test export; the app's normal export stays untouched."""
import argparse
from pathlib import Path
import shutil

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('export', type=Path)
parser.add_argument('output', type=Path)
parser.add_argument('--observer', choices=('f07_observe.js', 'f08_observe.js'), default='f07_observe.js')
args = parser.parse_args()
source = args.export.resolve()
output = args.output.resolve()
if output == source or source in output.parents or output in source.parents:
    parser.error('Use a separate output directory outside the Creator export.')
output.mkdir(parents=True, exist_ok=False)
shutil.copytree(source / 'data', output / 'data')
(output / 'proj').symlink_to(source / 'proj', target_is_directory=True)
shutil.copyfile(Path(__file__).with_name(args.observer), output / 'data' / args.observer)
entry = output / 'data/main.js'
js = entry.read_text()
line = 'return application.start();'
if js.count(line) != 1:
    raise ValueError('Unexpected Creator startup script')
entry.write_text(js.replace(line, f"return application.start().then(() => require('{args.observer}'));"))
