import json, subprocess, sys
from pathlib import Path
from collections import Counter
root=Path(__file__).resolve().parents[1]
files=set(subprocess.check_output(['git','ls-files','-z'],cwd=root).decode().strip('\0').split('\0'))
rows=[]
for name,key in [('asset-registry','assets'),('page-registry','pages'),('system-file-registry','files')]:
    rows.extend(json.loads((root/'content'/f'{name}.json').read_text())[key])
pathless=[r for r in rows if not r.get('path')]
invalid_pathless=[r for r in pathless if r.get('status') not in ('unlocated-reference-only','retired-personal-repository')]
counts=Counter(r['path'] for r in rows if r.get('path'))
for r in invalid_pathless: print('INVALID PATHLESS RECORD',r.get('id'))
missing=sorted(files-set(counts)); stale=sorted(set(counts)-files); duplicates=sorted(p for p,n in counts.items() if n>1)
for label,values in [('UNREGISTERED',missing),('MISSING FILE',stale),('DUPLICATE REGISTRATION',duplicates)]:
    for p in values: print(label,p)
print(f'{len(files)} tracked files; {len(rows)} registry entries; {sum(r.get("status") in ("review-required","classification-required","legacy-copy-review") for r in rows)} pending review')
sys.exit(bool(missing or stale or duplicates or invalid_pathless))
