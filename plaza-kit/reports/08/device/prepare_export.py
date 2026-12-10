"""Create a separate, observed Creator export for the Plaza08 Android device checks."""
import argparse
import shutil
from pathlib import Path

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("export", type=Path)
parser.add_argument("output", type=Path)
args = parser.parse_args()
source = args.export.resolve()
output = args.output.resolve()
if output == source or source in output.parents or output in source.parents:
    parser.error("use an independent new output directory")
output.mkdir(parents=True, exist_ok=False)
shutil.copytree(source / "data", output / "data")
(output / "proj").symlink_to(source / "proj", target_is_directory=True)
shutil.copyfile(Path(__file__).with_name("observe.js"), output / "data/plaza08-observe.js")
entry = output / "data/main.js"
script = entry.read_text()
target = "return application.start();"
assert script.count(target) == 1
entry.write_text(script.replace(target, "require('plaza08-observe.js'); " + target))
