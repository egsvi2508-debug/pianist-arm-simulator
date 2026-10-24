"""Regenerate vendor/myoarm from MyoHub/myo_sim (Apache-2.0).

Usage (needs python>=3.10 with `pip install mujoco==3.17.0` and myo_sim installed):
    python tools/vendor_myoarm.py /path/to/myo_sim/repo
Produces a single flattened MJCF (torso scaffold + right arm, 63 muscles) and copies
only the meshes it references. The project's Node model builder (tools/build-model.ts)
then applies config overrides and adds the piano. Python is NOT needed to run the app.
"""
import os, re, shutil, sys, warnings
warnings.filterwarnings("ignore")
from myo_sim.build.compose import build_spec

repo = sys.argv[1]
out = os.path.join(os.path.dirname(__file__), "..", "vendor", "myoarm")
spec = build_spec("myoarm_r")
spec.compile()
xml = spec.to_xml()
meshdir = re.search(r'meshdir="([^"]*)"', xml).group(1)
files = sorted(set(re.findall(r'file="(meshes/[^"]+\.stl)"', xml)))
os.makedirs(os.path.join(out, "meshes"), exist_ok=True)
for f in files:
    shutil.copy(os.path.join(meshdir, f), os.path.join(out, f))
xml = xml.replace(f'meshdir="{meshdir}"', 'meshdir="."')
xml = re.sub(r'texturedir="[^"]*"', 'texturedir="."', xml)
# The attach() with an empty prefix leaves the arm's root default class unnamed; MuJoCo's
# XML parser rejects that, so name it and point the arm root body at it.
xml = xml.replace('\n    <default>\n      <geom contype="0" conaffinity="0"/>', '\n    <default class="myoarm_main">\n      <geom contype="0" conaffinity="0"/>', 1)
xml = xml.replace('<body name="myoarm_r_root" childclass="main">', '<body name="myoarm_r_root" childclass="myoarm_main">')
# Strip MyoSuite's demo scene (floor, pedestal, logo, cameras, lights); the app builds its own room.
xml = re.sub(r'\s*<(texture|mesh)[^>]*file="scene/[^"]*"[^>]*/>', '', xml)
xml = re.sub(r'\s*<material name="(matscene|matfloor|matlogo)"[^>]*/>', '', xml)
xml = re.sub(r'\s*<geom[^>]*(name="floor"|mesh="meshscene"|mesh="logo")[^>]*/>', '', xml)
xml = re.sub(r'\s*<geom size="1.05 0.205" pos="0 0 -0.19" type="cylinder"[^>]*/>', '', xml)
xml = re.sub(r'\s*<(camera|light)[^>]*mode="trackcom"[^>]*/>', '', xml)
open(os.path.join(out, "myoarm_r.xml"), "w").write(xml)
shutil.copy(os.path.join(repo, "LICENSE"), os.path.join(out, "LICENSE"))
print(len(files), "meshes")
