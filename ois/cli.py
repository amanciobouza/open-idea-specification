import argparse, json, sys
from pathlib import Path
from .core import *

def main():
    p=argparse.ArgumentParser(prog='ois'); p.add_argument('--cache',default='.ois-cache'); sub=p.add_subparsers(dest='command',required=True)
    for n in ['validate','resolve','tree','release','bundle','verify-bundle','cache-add','init','pull']:
        a=sub.add_parser(n); a.add_argument('target')
        if n in ['release','bundle','pull']: a.add_argument('--output',required=True)
        if n=='cache-add': a.add_argument('--sha256',required=True)
        if n=='init': a.add_argument('--id',required=True)
        if n=='pull': a.add_argument('--version',required=True)
    a=p.parse_args(); cache=Path(a.cache)
    try:
        if a.command=='init':
            root=Path(a.target); root.mkdir(parents=True,exist_ok=True); f=root/'IDEA.md'; m={'ois_version':'0.1.0','id':a.id,'name':root.name,'description':'Describe your idea.','version':'0.1.0','license':'CC-BY-4.0'}
            content='---\n'+yaml.safe_dump(m,sort_keys=False)+'---\n\n# '+root.name+'\n\nDescribe the idea and its requirements.\n\nLicense: https://creativecommons.org/licenses/by/4.0/\n'; metadata({'IDEA.md':content.encode()})
            with f.open('x') as out: out.write(content)
            result={'created':str(f),'warnings':['Review license and attribution before publication']}
        elif a.command=='validate': result=validate(a.target)
        elif a.command in ['resolve','tree']:
            root,found,warnings=resolve(read_source(a.target),cache_fetch(cache)); result=lock_for(root,found); result['warnings']=warnings
        elif a.command in ['release','bundle']:
            if a.command=='release': data,_,_,warnings=release(a.target,cache)
            else: data,warnings=bundle(a.target,cache)
            with Path(a.output).open('xb') as out: out.write(data)
            result={'output':a.output,'sha256':digest(data),'warnings':warnings+['LICENSE_REVIEW_REQUIRED']}
        elif a.command=='verify-bundle': result=verify_bundle(a.target)
        elif a.command=='cache-add':
            data=Path(a.target).read_bytes(); h=digest(data); require(h==a.sha256,'HASH_MISMATCH','archive'); m=metadata(read_zip(data)); cache.mkdir(parents=True,exist_ok=True); ip=cache/'index.json'; records=json.loads(ip.read_text()) if ip.exists() else []; old=[r for r in records if key(r)==key(m)]; require(not old or old[0]['sha256']==h,'VERSION_CONFLICT','immutable cache release'); (cache/(h+'.zip')).write_bytes(data)
            if not old: records.append(dict(identity(m),sha256=h)); ip.write_text(json.dumps(records,indent=2)+'\n')
            result={'cached':identity(m),'sha256':h}
        elif a.command=='pull':
            data=cache_fetch(cache)((a.target,a.version))
            with Path(a.output).open('xb') as out: out.write(data)
            result={'output':a.output,'sha256':digest(data)}
        print(json.dumps(result,indent=2)); return 0
    except (OISError,OSError,KeyError,TypeError,ValueError) as e:
        print(json.dumps({'valid':False,'error':str(e)}),file=sys.stderr); return 1
if __name__=='__main__': sys.exit(main())
