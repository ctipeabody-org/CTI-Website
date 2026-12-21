import pathlib,json,collections,shutil,hashlib,sys
from PIL import Image,ImageOps
root=pathlib.Path('.')
plan=json.loads(pathlib.Path(sys.argv[1]).read_text())
out=pathlib.Path(sys.argv[2])
folders={'original':'originals','enhanced':'enhanced','sepia':'enhanced','thumbnail':'thumbnails'}
codes={'original':'ORG','enhanced':'ENH','sepia':'SEP','thumbnail':'THM'}
mapping=[]
issues=[]
def digest(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()
for iid,item in plan['items'].items():
    counts=collections.Counter()
    entries=[]
    for source,role in item['files'].items():
        counts[role]+=1
        if role not in folders: continue
        p=root/source
        if not p.is_file():
            issues.append((iid,'missing source',source))
            continue
        name=f'{iid}-{codes[role]}-{counts[role]}{p.suffix.lower()}'
        relative=pathlib.Path('assets')/folders[role]/name
        target=out/relative
        target.parent.mkdir(parents=True,exist_ok=True)
        if target.exists() and digest(target)!=digest(p): raise RuntimeError('Destination collision')
        shutil.copy2(p,target)
        if digest(target)!=digest(p): raise RuntimeError('Copy verification failed')
        entry={'item_id':iid,'role':role,'sequence':counts[role],'source':source,'path':str(relative),'sha256':digest(target)}
        if role=='thumbnail':
            try:
                with Image.open(target) as im: entry['width'],entry['height']=im.size
            except Exception: issues.append((iid,'unreadable thumbnail',source))
        entries.append(entry)
    valid=any(e['role']=='thumbnail' and (e.get('width'),e.get('height'))==(800,600) for e in entries)
    originals=[e for e in entries if e['role']=='original']
    if not originals: issues.append((iid,'no registered original'))
    if not valid and originals:
        candidates=[e for e in entries if e['role']=='enhanced']+originals
        for e in candidates:
            try:
                with Image.open(out/e['path']) as im:
                    img=ImageOps.exif_transpose(im).convert('RGB')
                    img=ImageOps.contain(img,(800,600),Image.Resampling.LANCZOS)
                    canvas=Image.new('RGB',(800,600),'white')
                    canvas.paste(img,((800-img.width)//2,(600-img.height)//2))
                seq=counts['thumbnail']+1
                relative=pathlib.Path('assets/thumbnails')/f'{iid}-THM-{seq}.jpg'
                target=out/relative
                target.parent.mkdir(parents=True,exist_ok=True)
                if target.exists(): raise RuntimeError('Generated thumbnail collision')
                canvas.save(target,quality=95)
                entries.append({'item_id':iid,'role':'thumbnail','sequence':seq,'source':e['path'],'path':str(relative),'width':800,'height':600,'generated':True,'sha256':digest(target)})
                valid=True
                break
            except (OSError,ValueError): continue
    if not valid: issues.append((iid,'thumbnail requires review or PDF rendering'))
    mapping.extend(entries)
(out/'asset-mapping.json').write_text(json.dumps({'files':mapping,'issues':issues},indent=2))
print('Staged files:',len(mapping))
print('Generated thumbnails:',sum(bool(e.get('generated')) for e in mapping))
print('Remaining exceptions:',len(issues))
