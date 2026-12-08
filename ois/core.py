"""Local reference implementation; cache index is an explicit trust boundary."""
import hashlib, io, json, math, re, stat, zipfile
from pathlib import Path, PurePosixPath
import yaml
from jsonschema import Draft202012Validator, FormatChecker
from rfc3986_validator import validate_rfc3986

class OISError(ValueError):
    pass

def require(condition, code, message):
    if not condition: raise OISError(f'{code}: {message}')

class Loader(yaml.SafeLoader):
    pass
# Restrict implicit scalar resolution to JSON types (YAML 1.2 JSON subset).
Loader.yaml_implicit_resolvers = {}
for tag, pattern, chars in [('null',r'^(null)$','n'),('bool',r'^(true|false)$','tf'),('int',r'^-?(0|[1-9][0-9]*)$','-0123456789'),('float',r'^-?(0|[1-9][0-9]*)(\.[0-9]+([eE][+-]?[0-9]+)?|[eE][+-]?[0-9]+)$','-0123456789')]:
    Loader.add_implicit_resolver('tag:yaml.org,2002:'+tag,re.compile(pattern),list(chars))
def mapping(loader,node):
    out={}
    for k,v in node.value:
        key=loader.construct_object(k)
        require(isinstance(key,str) and key!='<<' and key not in out,'INVALID_YAML','duplicate or invalid mapping key')
        out[key]=loader.construct_object(v)
    return out
Loader.add_constructor('tag:yaml.org,2002:map',mapping)
def load_yaml(data):
    require(len(data)<=1_000_000,'SIZE_LIMIT','YAML too large')
    try:
        depth=0
        for event in yaml.parse(data,Loader=Loader):
            require(not getattr(event,'anchor',None) and not getattr(event,'tag',None),'INVALID_YAML','anchors, aliases and explicit tags forbidden')
            if isinstance(event,(yaml.MappingStartEvent,yaml.SequenceStartEvent)): depth+=1
            if isinstance(event,(yaml.MappingEndEvent,yaml.SequenceEndEvent)): depth-=1
            require(depth<=40,'SIZE_LIMIT','YAML nesting too deep')
        value=yaml.load(data,Loader=Loader)
        json.dumps(value,allow_nan=False)
        return value
    except (yaml.YAMLError,ValueError,TypeError) as e:
        if isinstance(e,OISError): raise
        raise OISError(f'INVALID_YAML: {e}') from e

SCHEMA=json.loads(Path(__file__).with_name('idea.schema.json').read_text())
FORMATS=FormatChecker()
@FORMATS.checks('uri')
def valid_uri(value):
    if not isinstance(value,str): return True
    if not validate_rfc3986(value, rule='URI'): return False
    # The OIS HTTPS profile requires a nonempty host, not merely an authority.
    if value.startswith('https://'):
        authority=value[8:].split('/',1)[0].rsplit('@',1)[-1]
        return bool(authority and not authority.startswith(':'))
    return True
VALIDATOR=Draft202012Validator(SCHEMA,format_checker=FORMATS)
MAX_SIZE=32*1024*1024

def safe_path(name):
    p=PurePosixPath(name)
    require(bool(name) and not p.is_absolute() and not any(x in ('','.','..') for x in name.split('/')) and not any(x in name for x in ('\\',':','\x00')),'UNSAFE_PATH',name)

def read_zip(data):
    require(len(data)<=MAX_SIZE,'SIZE_LIMIT','archive too large')
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            infos=z.infolist(); require(len(infos)<=1000 and sum(i.file_size for i in infos)<=MAX_SIZE,'SIZE_LIMIT','archive expansion limit')
            files={}; seen=set()
            for i in infos:
                name=i.filename.rstrip('/') if i.is_dir() else i.filename
                safe_path(name); require(name.casefold() not in seen,'UNSAFE_PATH','duplicate archive path'); seen.add(name.casefold())
                require(not stat.S_ISLNK(i.external_attr>>16),'UNSAFE_PATH','symlink')
                if not i.is_dir(): files[name]=z.read(i)
            return files
    except (zipfile.BadZipFile,RuntimeError,NotImplementedError) as e: raise OISError(f'INVALID_ARCHIVE: {e}') from e

def zip_bytes(files):
    buf=io.BytesIO()
    with zipfile.ZipFile(buf,'w',compression=zipfile.ZIP_DEFLATED) as z:
        for name,data in sorted(files.items()):
            info=zipfile.ZipInfo(name,(1980,1,1,0,0,0)); info.compress_type=zipfile.ZIP_DEFLATED; info.external_attr=0o100644<<16
            z.writestr(info,data)
    return buf.getvalue()

def read_source(path):
    p=Path(path); require(not p.is_symlink(),'UNSAFE_PATH',str(p))
    if p.suffix=='.zip': return read_zip(p.read_bytes())
    root=p if p.is_dir() else p.parent
    require(p.is_dir() or p.name=='IDEA.md','INVALID_PATH','expected IDEA.md, directory or ZIP')
    files={}; seen=set(); size=0
    for f in root.rglob('*'):
        require(not f.is_symlink(),'UNSAFE_PATH',str(f))
        if not f.is_file(): continue
        name=f.relative_to(root).as_posix(); safe_path(name)
        require(name.casefold() not in seen,'UNSAFE_PATH','case collision'); seen.add(name.casefold())
        size+=f.stat().st_size; require(size<=MAX_SIZE and len(files)<1000,'SIZE_LIMIT','package too large')
        files[name]=f.read_bytes()
    return files

def metadata(files):
    require('IDEA.md' in files,'MISSING_FILE','IDEA.md')
    try: lines=files['IDEA.md'].decode('utf-8').splitlines()
    except UnicodeError as e: raise OISError('INVALID_METADATA: UTF-8 required') from e
    require(bool(lines) and lines[0]=='---' and '---' in lines[1:],'INVALID_METADATA','front matter delimiters')
    end=lines.index('---',1); require(bool('\n'.join(lines[end+1:]).strip()),'INVALID_METADATA','empty body')
    m=load_yaml('\n'.join(lines[1:end])); errors=list(VALIDATOR.iter_errors(m))
    require(not errors,'INVALID_METADATA','; '.join(e.message for e in errors))
    require(m.get('derived_from',{}).get('id')!=m['id'],'INVALID_METADATA','a fork must have a different identity')
    aliases=[d['alias'] for d in m.get('dependencies',[])]; require(len(set(aliases))==len(aliases),'INVALID_METADATA','duplicate aliases')
    for f in m.get('assets',[])+m.get('specifications',[]): safe_path(f); require(f in files,'MISSING_FILE',f)
    for b in m.get('bindings',[]): require(b['requirement'] in m.get('requires',[]) and b['dependency'] in aliases,'CONTRACT_MISMATCH','invalid local binding')
    return m

def validate(path):
    m=metadata(read_source(path)); return {'valid':True,'metadata':m,'warnings':['LICENSE_REVIEW_REQUIRED: notices and attribution require review']}

def digest(data): return hashlib.sha256(data).hexdigest()
def key(m): return (m['id'],m['version'])
def identity(m): return {k:m[k] for k in ('id','version')}
def edges(m): return sorted(m.get('dependencies',[]),key=lambda d:d['alias'])

def resolve(files, fetch):
    root=metadata(files); versions={}; visiting=set(); found={}; warnings=[]
    def visit(m):
        k=key(m); require(k not in visiting,'DEPENDENCY_CYCLE',str(k))
        require(k[0] not in versions or versions[k[0]]==k[1],'VERSION_CONFLICT',str(k)); versions[k[0]]=k[1]
        visiting.add(k); children={}
        for d in edges(m):
            dk=key(d); require(dk not in visiting,'DEPENDENCY_CYCLE',str(dk))
            require(dk[0] not in versions or versions[dk[0]]==dk[1],'VERSION_CONFLICT',str(dk))
            if dk not in found:
                data=fetch(dk); f=read_zip(data); child=metadata(f)
                require(key(child)==dk,'IDENTITY_MISMATCH',str(dk)); visit(child)
                found[dk]=(child,data)
                expected=lock_for(child,found)
                if edges(child): require('idea.lock.yaml' in f and load_yaml(f['idea.lock.yaml'].decode())==expected,'LOCK_MISMATCH',str(dk))
            children[d['alias']]=found[dk][0]
        for b in m.get('bindings',[]): require(b['capability'] in children[b['dependency']].get('provides',[]),'CONTRACT_MISMATCH',str(b))
        for r in set(m.get('requires',[]))-{b['requirement'] for b in m.get('bindings',[])}: warnings.append(f'INTEGRATION_GAP: {k[0]} requires {r}')
        visiting.remove(k)
    visit(root)
    return root,found,warnings

def lock_for(root,found):
    reachable=set()
    def collect(m):
        for d in edges(m):
            k=key(d)
            if k not in reachable: reachable.add(k); collect(found[k][0])
    collect(root)
    return {'ois_version':'0.1.0','root':identity(root),'packages':[dict(identity(found[k][0]),sha256=digest(found[k][1]),dependencies=edges(found[k][0])) for k in sorted(reachable)]}

def cache_fetch(cache):
    cache=Path(cache)
    index=json.loads((cache/'index.json').read_text()) if (cache/'index.json').exists() else []
    records={key(r):r['sha256'] for r in index}
    def fetch(k):
        require(k in records,'DEPENDENCY_NOT_FOUND',str(k)); h=records[k]
        require(bool(re.fullmatch('[a-f0-9]{64}',h)),'INVALID_CACHE','digest')
        p=cache/(h+'.zip'); require(p.is_file() and not p.is_symlink(),'DEPENDENCY_NOT_FOUND',str(k)); data=p.read_bytes()
        require(digest(data)==h,'HASH_MISMATCH',str(k)); return data
    return fetch

def release(path,cache):
    files=read_source(path); root,found,warnings=resolve(files,cache_fetch(cache)); lock=lock_for(root,found)
    if edges(root):
        if 'idea.lock.yaml' in files: require(load_yaml(files['idea.lock.yaml'].decode())==lock,'LOCK_MISMATCH','root lockfile')
        files['idea.lock.yaml']=yaml.safe_dump(lock,sort_keys=False).encode()
    return zip_bytes(files),root,found,warnings

def bundle(path,cache):
    data,root,found,warnings=release(path,cache)
    manifest={'ois_version':'0.1.0','root':dict(identity(root),sha256=digest(data),path='packages/root.zip'),'packages':[]}; files={'packages/root.zip':data}
    for k,(m,b) in sorted(found.items()):
        h=digest(b); p=f'packages/{h}.zip'; files[p]=b; manifest['packages'].append(dict(identity(m),sha256=h,path=p))
    files['bundle.yaml']=yaml.safe_dump(manifest,sort_keys=False).encode(); return zip_bytes(files),warnings

def verify_bundle(path):
    files=read_zip(Path(path).read_bytes()); require('bundle.yaml' in files,'MISSING_FILE','bundle.yaml'); m=load_yaml(files['bundle.yaml'].decode())
    require(isinstance(m,dict) and m.get('ois_version')=='0.1.0','INVALID_BUNDLE','manifest')
    records={}; declared={'bundle.yaml'}
    for r in [m['root']]+m['packages']:
        k=key(r); p=r['path']; safe_path(p); require(k not in records and p not in declared,'INVALID_BUNDLE','duplicate entry'); require(p in files and digest(files[p])==r['sha256'],'HASH_MISMATCH',p); records[k]=files[p]; declared.add(p)
    require(set(files)==declared,'INVALID_BUNDLE','undeclared files')
    rootfiles=read_zip(records[key(m['root'])]); require(key(metadata(rootfiles))==key(m['root']),'IDENTITY_MISMATCH','root')
    def fetch(k):
        require(k in records,'DEPENDENCY_NOT_FOUND',str(k)); return records[k]
    root,found,warnings=resolve(rootfiles,fetch)
    require(set(records)=={key(root)}|set(found),'INVALID_BUNDLE','extra packages')
    if edges(root): require('idea.lock.yaml' in rootfiles and load_yaml(rootfiles['idea.lock.yaml'].decode())==lock_for(root,found),'LOCK_MISMATCH','root')
    return {'valid':True,'root':identity(root),'dependencies':len(found),'warnings':warnings+['LICENSE_REVIEW_REQUIRED','Bundle integrity is internal; publisher authenticity is not established']}
