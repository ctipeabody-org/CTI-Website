import json,re,pathlib
root=pathlib.Path('.')
records=json.loads((root/'content/collection-records.json').read_text())['items']
archives=json.loads((root/'content/archives/index.json').read_text())['items']
manifest=json.loads((root/'content/heritage-image-manifest.json').read_text())
items={}
owners={}
for r in records:
    legacy=r['id']
    iid='ID%06d'%(1000+int(legacy.split('-')[-1]))
    files={}
    def add(path,role):
        if isinstance(path,str) and path.startswith('assets/'):
            if path in files and files[path]!=role: return
            files[path]=role
    for field,role in [('originalImage','original'),('pdf','original'),('restoredImage','enhanced'),('thumbnailImage','thumbnail')]:
        add(r.get(field),role)
    for v in manifest.get(legacy,[])+r.get('imageVersions',[]):
        role={'ORG':'original','ENH':'enhanced','THM':'thumbnail','SEP':'sepia','PDF':'original','SOURCE-CANDIDATE':'source_candidate'}.get(v.get('type'))
        if role: add(v.get('path'),role)
    for path,role in files.items():
        if role!='source_candidate': owners.setdefault(path,set()).add(iid)
    items[iid]={'legacy_id':legacy,'record':r,'files':files}
collections=[]
issues=[]
for n,a in enumerate(archives,1):
    scans=a.get('scans',[])
    matched=set()
    for p in scans:
        matched.update(owners.get(p,set()))
        m=re.search(r'/CTI-(\d+)/',p)
        if m and 'ID%06d'%(1000+int(m[1])) in items: matched.add('ID%06d'%(1000+int(m[1])))
    transcript_path=a.get('transcription')
    transcript=None
    if transcript_path:
        p=root/transcript_path
        if p.is_file(): transcript=p.read_text()
        else: issues.append({'archive':a['id'],'issue':'missing transcript'})
    key=next(iter(matched)) if len(matched)==1 else None
    if not key: issues.append({'archive':a['id'],'issue':'key requires reconciliation','candidates':sorted(matched)})
    cover=key if key and any(v=='thumbnail' for v in items[key]['files'].values()) else None
    unmatched=[p for p in scans if not owners.get(p) and not (key and re.search(r'/CTI-(\d+)/',p) and 'ID%06d'%(1000+int(re.search(r'/CTI-(\d+)/',p)[1]))==key)]
    if unmatched: issues.append({'archive':a['id'],'issue':'unmatched scans require Item registration','paths':unmatched})
    if not cover: issues.append({'archive':a['id'],'issue':'cover requires selection or thumbnail'})
    collections.append({'collection_id':'COL%06d'%n,'legacy':a,'key_item_id':key,'cover_item_id':cover,'members':sorted(matched),'transcript':transcript,'unmatched_scans':unmatched})
for iid,item in items.items():
    for p,role in item['files'].items():
        if not (root/p).is_file(): issues.append({'item':iid,'issue':'missing repository asset','path':p,'role':role})
    if not any(v=='original' for v in item['files'].values()): issues.append({'item':iid,'issue':'original not registered'})
    if not any(v=='thumbnail' for v in item['files'].values()): issues.append({'item':iid,'issue':'thumbnail not registered'})
for p,ids in owners.items():
    if len(ids)>1: issues.append({'issue':'shared asset requires reconciliation','path':p,'items':sorted(ids)})
print(json.dumps({'items':items,'collections':collections,'issues':issues},ensure_ascii=False,indent=2))
