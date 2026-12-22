import argparse
import json
import sys
from tempfile import NamedTemporaryFile
from pathlib import Path

import yaml

from .archive import read_bounded, read_zip
from .core import (
    OIS_VERSION_1_0, OIS_VERSIONS, OISError, bundle, bundle_from_release, cache_fetch, cache_records, check_digest, digest,
    identity, key, lock_for, metadata, read_source, release, resolve, validate, verify_bundle,
    verify_release, yaml_bytes,
)
from .errors import diagnostic, require


def cache_add(cache, target, expected):
    data = read_bounded(Path(target))
    check_digest(data, expected, target)
    m = metadata(read_zip(data))
    records = cache_records(cache)
    k = key(m)
    require(k not in records or records[k] == expected, 'VERSION_CONFLICT', 'Immutable cache release', target)
    cache.mkdir(parents=True, exist_ok=True)
    archive = cache / (expected + '.zip')
    index = [dict(id=id, version=version, sha256=h)
             for (id, version), h in sorted({**records, k: expected}.items())]
    index_bytes = yaml_bytes(index, 'index.json')
    try:
        with archive.open('xb') as out:
            out.write(data)
    except FileExistsError:
        check_digest(read_bounded(archive), expected, archive)
    if k not in records:
        with NamedTemporaryFile(dir=cache, delete=False) as out:
            temporary = Path(out.name)
            try:
                out.write(index_bytes)
                out.close()
                temporary.replace(cache / 'index.json')
            finally:
                out.close()
                temporary.unlink(missing_ok=True)
    return {'cached': identity(m), 'sha256': expected}

def main():
    p=argparse.ArgumentParser(prog='ois'); p.add_argument('--cache',default='.ois-cache'); sub=p.add_subparsers(dest='command',required=True)
    for n in ['validate','resolve','tree','release','bundle','verify-release','verify-bundle','cache-add','init','pull']:
        a=sub.add_parser(n); a.add_argument('target')
        if n in ['release','bundle','pull']: a.add_argument('--output',required=True)
        if n in ('cache-add', 'verify-release', 'verify-bundle', 'bundle'):
            a.add_argument('--sha256', required=n in ('cache-add', 'verify-release'))
        if n=='init':
            a.add_argument('--id',required=True)
            a.add_argument('--ois-version', choices=OIS_VERSIONS, default=OIS_VERSION_1_0,
                           help='Wire format for the new idea (default: 1.0.0)')
        if n=='pull': a.add_argument('--version',required=True)
    a=p.parse_args(); cache=Path(a.cache)
    try:
        if a.command=='init':
            root=Path(a.target); root.mkdir(parents=True,exist_ok=True); f=root/'IDEA.md'; m={'ois_version':a.ois_version,'id':a.id,'name':root.name,'description':'Describe your idea.','version':'0.1.0','license':'CC-BY-4.0'}
            content='---\n'+yaml.safe_dump(m,sort_keys=False)+'---\n\n# '+root.name+'\n\nDescribe the idea and its requirements.\n\nLicense: https://creativecommons.org/licenses/by/4.0/\n'; metadata({'IDEA.md':content.encode()})
            with f.open('x', encoding='utf-8') as out: out.write(content)
            result={'created':str(f),'warnings':['Review license and attribution before publication']}
        elif a.command=='validate': result=validate(a.target)
        elif a.command in ['resolve','tree']:
            root,found,warnings=resolve(read_source(a.target),cache_fetch(cache)); result=lock_for(root,found); result['warnings']=warnings
        elif a.command in ['release','bundle']:
            if a.command=='release': data,_,_,warnings=release(a.target,cache)
            elif a.sha256 is not None: data,warnings=bundle_from_release(a.target,a.sha256,cache_fetch(cache))
            else: data,warnings=bundle(a.target,cache)
            with Path(a.output).open('xb') as out: out.write(data)
            result={'output':a.output,'sha256':digest(data),'warnings':warnings}
        elif a.command=='verify-release':
            root,found,warnings=verify_release(a.target,a.sha256,cache_fetch(cache))
            result={'valid':True,'lock':lock_for(root,found),'warnings':warnings,'errors':[]}
        elif a.command=='verify-bundle': result=verify_bundle(a.target,a.sha256)
        elif a.command=='cache-add':
            result=cache_add(cache,a.target,a.sha256)
        elif a.command=='pull':
            requested=(a.target,a.version)
            trusted=cache_fetch(cache)(requested)
            require(trusted is not None,'DEPENDENCY_NOT_FOUND','Missing cached release',a.target)
            data,expected=trusted
            check_digest(data,expected,a.target)
            require(key(metadata(read_zip(data)))==requested,'IDENTITY_MISMATCH','Unexpected cached release identity',a.target)
            with Path(a.output).open('xb') as out: out.write(data)
            result={'output':a.output,'sha256':digest(data)}
        valid=result.get('valid',True)
        print(json.dumps(result,indent=2),file=sys.stdout if valid else sys.stderr)
        return 0 if valid else 1
    except (OISError,OSError) as e:
        error=e.diagnostic if isinstance(e,OISError) else diagnostic('CLI_ERROR',e.filename or a.target,str(e))
        print(json.dumps({'valid':False,'errors':[error],'warnings':[]}),file=sys.stderr)
        return 1
if __name__=='__main__': sys.exit(main())
