"""Local reference implementation; cache index is an explicit trust boundary."""
import hashlib
import json
import math
import os
import re
import stat
from collections.abc import Mapping
from pathlib import Path
from typing import NamedTuple

import yaml
from jsonschema import Draft202012Validator, FormatChecker
from rfc3986_validator import validate_rfc3986

from .archive import MAX_ENTRIES, MAX_SIZE, Paths, check_files, is_reparse, read_bounded, read_zip, safe_path, zip_bytes
from .errors import OISError, diagnostic, require
from .text_profile import MAX_LANGUAGE_LENGTH, v1_language_syntax

OIS_VERSION = '0.1.0'
OIS_VERSION_1_0 = '1.0.0'
OIS_VERSIONS = (OIS_VERSION, OIS_VERSION_1_0)
MAX_IDEA_BYTES = 4 * 1024 * 1024
MAX_YAML_BYTES = 1_000_000
MAX_RELEASES = 128
MAX_GRAPH_DEPTH = 32
MAX_EDGES = 4096
DIGEST = re.compile(r'[a-f0-9]{64}')
LOCK = 'idea.lock.yaml'
MANIFEST = 'bundle.yaml'
ROOT = 'packages/root.zip'
LICENSE_WARNING = diagnostic('LICENSE_REVIEW_REQUIRED', '', 'Review license notices and attribution before redistribution.')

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


def decode(data, path, code='INVALID_YAML'):
    try:
        return data.decode('utf-8')
    except UnicodeError as cause:
        raise OISError(code, 'Expected valid UTF-8', path) from cause


_start = (yaml.MappingStartEvent, yaml.SequenceStartEvent)
_end = (yaml.MappingEndEvent, yaml.SequenceEndEvent)


def load_yaml(data, path=''):
    if isinstance(data, bytes):
        require(len(data) <= MAX_YAML_BYTES, 'SIZE_LIMIT', 'YAML exceeds the byte limit', path)
        data = decode(data, path)
    try:
        require(len(data.encode('utf-8')) <= MAX_YAML_BYTES, 'SIZE_LIMIT', 'YAML exceeds the byte limit', path)
        require(not re.search(r'^%', data, re.MULTILINE), 'INVALID_YAML', 'YAML directives are forbidden', path)
        nodes, counts = 0, []
        for event in yaml.parse(data, Loader=Loader):
            require(not getattr(event, 'anchor', None) and not getattr(event, 'tag', None),
                    'INVALID_YAML', 'Anchors, aliases and explicit tags are forbidden', path)
            if isinstance(event, (*_start, yaml.ScalarEvent)):
                nodes += 1
                require(nodes <= 100_000, 'SIZE_LIMIT', 'YAML tree exceeds limits', path)
                if counts and counts[-1] is not None:
                    counts[-1] += 1
                    require(counts[-1] <= 8192, 'SIZE_LIMIT', 'YAML sequence exceeds limit', path)
                if isinstance(event, _start):
                    counts.append(0 if isinstance(event, yaml.SequenceStartEvent) else None)
                    require(len(counts) <= 40, 'SIZE_LIMIT', 'YAML nesting exceeds limit', path)
                else:
                    event.value.encode('utf-8')
                    if event.style is None and re.fullmatch(
                        r'-?(0|[1-9][0-9]*)(\.[0-9]+)?([eE][+-]?[0-9]+)?', event.value
                    ):
                        require(math.isfinite(float(event.value)), 'INVALID_YAML', 'Non-finite number', path)
            elif isinstance(event, _end):
                counts.pop()
        return yaml.load(data, Loader=Loader)
    except OISError as cause:
        if path and not cause.diagnostic['path']:
            raise OISError(cause.diagnostic['code'], cause.diagnostic['message'], path) from cause
        raise
    except (yaml.YAMLError, ValueError, RecursionError) as cause:
        raise OISError('INVALID_YAML', 'Expected a single valid JSON-compatible YAML document', path) from cause

SCHEMA=json.loads(Path(__file__).with_name('idea.schema.json').read_text(encoding='utf-8'))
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
VALIDATOR = Draft202012Validator(SCHEMA, format_checker=FORMATS)
V1_VALIDATORS = {
    name: Draft202012Validator(
        json.loads((Path(__file__).parent / 'schemas' / 'v1.0' / f'{name}.schema.json').read_text(encoding='utf-8')),
        format_checker=FORMATS,
    )
    for name in ('idea', 'lockfile', 'bundle')
}
STABLE_VERSION = re.compile(r'(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)')
ALIAS = re.compile(r'[a-z][a-z0-9-]*')
NAMESPACE = re.compile(r'[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+')
LANGUAGE = re.compile(
    r'(?:[a-z]{2,3}(?:-[a-z]{3}){0,3}|[a-z]{4,8})'
    r'(?:-[a-z]{4})?(?:-(?:[a-z]{2}|[0-9]{3}))?'
    r'((?:-(?:[a-z0-9]{5,8}|[0-9][a-z0-9]{3}))*)'
    r'((?:-[0-9a-wy-z](?:-[a-z0-9]{2,8})+)*)'
    r'(?:-x(?:-[a-z0-9]{1,8})+)?'
)


def language_syntax(tag):
    tag = tag.lower()
    # Grandfathered tags admitted by the normative lexical schema.
    if tag in {
        'art-lojban', 'cel-gaulish', 'en-gb-oed', 'no-bok', 'no-nyn', 'sgn-be-fr',
        'sgn-be-nl', 'sgn-ch-de', 'zh-guoyu', 'zh-hakka', 'zh-min', 'zh-min-nan', 'zh-xiang',
    }:
        return True
    match = LANGUAGE.fullmatch(tag)
    if not match:
        return False
    variants = match[1].split('-')[1:]
    singletons = [part for part in match[2].split('-') if len(part) == 1]
    return len(variants) == len(set(variants)) and len(singletons) == len(set(singletons))


def check_format(document, path):
    # Keep missing markers as structural errors, but never fall back for an explicit unknown value.
    if isinstance(document, dict) and 'ois_version' in document:
        require(document['ois_version'] in OIS_VERSIONS, 'UNSUPPORTED_OIS_VERSION', 'Unsupported OIS format version', path)


def check_child_format(parent, child):
    require(parent['ois_version'] != OIS_VERSION or child['ois_version'] == OIS_VERSION,
            'FORMAT_VERSION_CONFLICT', 'A 0.1 release cannot depend on a newer format', child['id'])


def read_source(path):
    p = Path(path)
    info = p.lstat()
    require(not stat.S_ISLNK(info.st_mode) and not is_reparse(info), 'UNSAFE_PATH', 'Unexpected link', p)
    if p.suffix.lower() == '.zip' and stat.S_ISREG(info.st_mode):
        return read_zip(read_bounded(p))
    directory = stat.S_ISDIR(info.st_mode)
    require(directory or (p.name == 'IDEA.md' and stat.S_ISREG(info.st_mode)),
            'INVALID_PATH', 'Expected IDEA.md, directory or ZIP', p)
    root = p if directory else p.parent
    require(not root.is_symlink() and not is_reparse(root.lstat()), 'UNSAFE_PATH', 'Unexpected package root link', root)
    files, paths, size, count = {}, Paths(), 0, 0

    def visit(folder):
        nonlocal size, count
        with os.scandir(folder) as entries:
            for item in entries:
                count += 1
                require(count <= MAX_ENTRIES, 'SIZE_LIMIT', 'Too many source entries')
                entry = Path(item.path)
                name = entry.relative_to(root).as_posix()
                info = item.stat(follow_symlinks=False)
                directory = stat.S_ISDIR(info.st_mode)
                require((directory or stat.S_ISREG(info.st_mode)) and not is_reparse(info),
                        'UNSAFE_PATH', 'Expected regular file or directory', name)
                paths.add(name, directory)
                if directory:
                    visit(entry)
                else:
                    data = read_bounded(entry, min(MAX_SIZE - size, MAX_IDEA_BYTES if name == 'IDEA.md' else MAX_SIZE))
                    size += len(data)
                    files[name] = data

    visit(root)
    return files

def parse_idea(data):
    require(isinstance(data, bytes), 'INVALID_METADATA', 'Expected IDEA.md bytes', 'IDEA.md')
    require(len(data) <= MAX_IDEA_BYTES, 'SIZE_LIMIT', 'Markdown exceeds the byte limit', 'IDEA.md')
    text = decode(data, 'IDEA.md', 'INVALID_METADATA')
    start = re.match(r'---\r?\n', text)
    require(start, 'INVALID_METADATA', 'Expected opening front matter delimiter', 'IDEA.md')
    rest = text[start.end():]
    end = re.search(r'(?:^|\n)---(?:\r?\n|\Z)', rest)
    require(end, 'INVALID_METADATA', 'Expected closing front matter delimiter', 'IDEA.md')
    body = rest[end.end():]
    require(body.strip(), 'INVALID_METADATA', 'Empty Markdown body', 'IDEA.md')
    front = rest[:end.start() + (end[0].startswith('\n'))]
    m = load_yaml(front, 'IDEA.md')
    check_format(m, '/ois_version')
    validator = VALIDATOR
    if isinstance(m, dict):
        if m.get('ois_version') == OIS_VERSION_1_0:
            validator = V1_VALIDATORS['idea']
        language = m.get('language')
        require(not isinstance(language, str) or len(language) <= MAX_LANGUAGE_LENGTH,
                'SIZE_LIMIT', 'Language tag exceeds limit', '/language')
        for field in ('authors', 'contributors', 'dependencies', 'bindings'):
            items = m.get(field)
            require(not isinstance(items, list) or len(items) <= 512,
                    'SIZE_LIMIT', 'Metadata array exceeds limit', '/' + field)
    error = next(validator.iter_errors(m), None)
    if error:
        pointer = ''.join('/' + str(x).replace('~', '~0').replace('/', '~1') for x in error.absolute_path)
        raise OISError('INVALID_METADATA', error.message, pointer)
    require(STABLE_VERSION.fullmatch(m['version']), 'INVALID_METADATA', 'Expected exact stable SemVer', '/version')
    parent = m.get('derived_from')
    if parent:
        require(parent['id'] != m['id'], 'INVALID_METADATA', 'A fork must have a different identity', '/derived_from/id')
        require(STABLE_VERSION.fullmatch(parent['version']), 'INVALID_METADATA', 'Expected exact stable SemVer', '/derived_from/version')
        require('sha256' not in parent or DIGEST.fullmatch(parent['sha256']), 'INVALID_METADATA', 'Invalid digest', '/derived_from/sha256')
    if 'language' in m:
        syntax = v1_language_syntax if m['ois_version'] == OIS_VERSION_1_0 else language_syntax
        require(syntax(m['language']), 'INVALID_METADATA', 'Invalid BCP 47 syntax', '/language')
    for namespace in m.get('extensions', {}):
        require(NAMESPACE.fullmatch(namespace), 'INVALID_METADATA', 'Expected extension namespace', '/extensions')
    aliases = set()
    for i, edge in enumerate(m.get('dependencies', [])):
        path = f'/dependencies/{i}'
        require(STABLE_VERSION.fullmatch(edge['version']), 'INVALID_METADATA', 'Expected exact stable SemVer', path + '/version')
        alias = edge['alias']
        require(ALIAS.fullmatch(alias) and alias not in aliases, 'INVALID_METADATA', 'Invalid or duplicate alias', path + '/alias')
        aliases.add(alias)
    for name in m.get('assets', []) + m.get('specifications', []):
        safe_path(name)
    for i, binding in enumerate(m.get('bindings', [])):
        require(binding['requirement'] in m.get('requires', []) and binding['dependency'] in aliases,
                'CONTRACT_MISMATCH', 'Invalid local binding', f'/bindings/{i}')
    return m, body


def metadata(files):
    check_files(files)
    require('IDEA.md' in files, 'MISSING_FILE', 'Missing IDEA.md', 'IDEA.md')
    m, _ = parse_idea(files['IDEA.md'])
    for path in m.get('assets', []) + m.get('specifications', []):
        require(path in files, 'MISSING_FILE', 'Missing referenced file', path)
    return m

def validate(source):
    try:
        if isinstance(source, bytes):
            m, _ = parse_idea(source)
        else:
            m = metadata(source if isinstance(source, Mapping) else read_source(source))
        return {'valid': True, 'metadata': m, 'errors': [], 'warnings': [dict(LICENSE_WARNING), *language_warnings(m)]}
    except OISError as error:
        return {'valid': False, 'errors': [error.diagnostic], 'warnings': []}
    except OSError as error:
        return {'valid': False, 'errors': [diagnostic('INVALID_PATH', error.filename or '', 'Cannot read package source')], 'warnings': []}


def language_warnings(m):
    if 'language' in m:
        return [diagnostic('LANGUAGE_REVIEW_REQUIRED', '/language', 'Language syntax was checked, not IANA registry membership.')]
    return []

def digest(data): return hashlib.sha256(data).hexdigest()
def key(m): return (m['id'],m['version'])
def identity(m): return {k:m[k] for k in ('id','version')}
def edges(m): return sorted(m.get('dependencies',[]),key=lambda d:d['alias'])

def resolve(files, fetch=None):
    """Fetch receives (id, version) and returns TrustedRelease or None."""
    check_files(files)
    root, found, warnings = _resolve(dict(files), fetch, Budget())
    return root, found, [*warnings, dict(LICENSE_WARNING)]


def _resolve(files, fetch, budget, published=False):
    root = metadata(files)
    root_lock = read_lock(files, root)
    versions, visiting, found, heights, hashes = {}, set(), {}, {}, {}
    warnings, edge_count = [], 0

    def visit(m, depth):
        nonlocal edge_count
        k = key(m)
        versions[k[0]] = k[1]
        visiting.add(k)
        children, height = {}, 0
        dependencies = edges(m)
        edge_count += len(dependencies)
        require(edge_count <= MAX_EDGES, 'SIZE_LIMIT', 'Too many dependency edges', k[0])
        for d in dependencies:
            dk = key(d)
            require(dk not in visiting, 'DEPENDENCY_CYCLE', 'Dependency cycle', dk[0])
            require(versions.get(dk[0], dk[1]) == dk[1],
                    'VERSION_CONFLICT', 'Conflicting versions of the same identity', dk[0])
            require(depth < MAX_GRAPH_DEPTH, 'SIZE_LIMIT', 'Dependency graph exceeds depth limit', dk[0])
            if dk not in found:
                require(len(versions) <= MAX_RELEASES, 'SIZE_LIMIT', 'Too many dependency releases', dk[0])
                try:
                    trusted = fetch(dk) if fetch else None
                except OISError:
                    raise
                except Exception as cause:
                    raise OISError('DEPENDENCY_NOT_FOUND', 'Cannot access dependency', dk[0]) from cause
                require(trusted is not None, 'DEPENDENCY_NOT_FOUND', f'Missing release {dk[1]}', dk[0])
                require(isinstance(trusted, TrustedRelease) and isinstance(trusted.bytes, bytes),
                        'INVALID_ARCHIVE', 'Expected TrustedRelease with immutable ZIP bytes', dk[0])
                data, expected = trusted
                budget.archive(len(data))
                check_digest(data, expected, dk[0])
                f = read_zip(data, budget.charge)
                child = metadata(f)
                require(key(child) == dk, 'IDENTITY_MISMATCH', f'Expected release {dk[1]}', dk[0])
                check_child_format(m, child)
                child_lock = read_lock(f, child)
                child_height = visit(child, depth + 1)
                require(child_lock is not None or not child.get('dependencies'),
                        'LOCK_MISMATCH', 'Missing published lockfile', LOCK)
                if child_lock is not None:
                    verify_lock(child_lock, lock_for(child, found, hashes))
                found[dk], heights[dk], hashes[dk] = (child, data), child_height, expected
            else:
                check_child_format(m, found[dk][0])
            height = max(height, 1 + heights[dk])
            require(depth + height <= MAX_GRAPH_DEPTH, 'SIZE_LIMIT', 'Dependency graph exceeds depth limit', dk[0])
            children[d['alias']] = found[dk][0]
        for binding in m.get('bindings', []):
            require(binding['capability'] in children[binding['dependency']].get('provides', []),
                    'CONTRACT_MISMATCH', 'Dependency does not advertise bound capability', k[0])
        bound = {b['requirement'] for b in m.get('bindings', [])}
        for requirement in m.get('requires', []):
            if requirement not in bound:
                warnings.append(diagnostic('INTEGRATION_GAP', k[0], f'Unbound requirement: {requirement}'))
        warnings.extend(language_warnings(m))
        visiting.remove(k)
        return height

    visit(root, 0)
    require(root_lock is not None or not published or not root.get('dependencies'),
            'LOCK_MISMATCH', 'Missing published lockfile', LOCK)
    if root_lock is not None:
        verify_lock(root_lock, lock_for(root, found, hashes))
    return root, found, warnings


class TrustedRelease(NamedTuple):
    bytes: bytes
    sha256: str


def check_digest(data, expected, path):
    require(isinstance(data, bytes), 'INVALID_ARCHIVE', 'Expected immutable ZIP bytes', path)
    require(len(data) <= MAX_SIZE, 'SIZE_LIMIT', 'ZIP exceeds size limit', path)
    require(isinstance(expected, str) and DIGEST.fullmatch(expected),
            'INVALID_DIGEST', 'Expected trusted lowercase SHA-256 digest', path)
    require(digest(data) == expected, 'HASH_MISMATCH', 'Archive SHA-256 differs from expected digest', path)


class Budget:
    def __init__(self):
        self.compressed = self.expanded = self.entries = 0

    def archive(self, size):
        self.compressed += size
        require(self.compressed <= MAX_SIZE, 'SIZE_LIMIT', 'Cumulative release archives exceed size limit')

    def charge(self, size, entries):
        self.expanded += size
        self.entries += entries
        require(self.expanded <= 64 * 1024 * 1024 and self.entries <= 8000,
                'SIZE_LIMIT', 'Cumulative ZIP expansion exceeds limits')


def lock_for(root,found,hashes=None):
    reachable=set()
    def collect(m):
        for d in edges(m):
            k=key(d)
            if k not in reachable: reachable.add(k); collect(found[k][0])
    collect(root)
    return {'ois_version': root['ois_version'], 'root': identity(root), 'packages': [
        dict(identity(found[k][0]), sha256=hashes[k] if hashes is not None else digest(found[k][1]),
             dependencies=edges(found[k][0])) for k in sorted(reachable)
    ]}


def read_lock(files, root):
    if LOCK not in files:
        return None
    actual = load_yaml(files[LOCK], LOCK)
    check_format(actual, LOCK)
    require(isinstance(actual, dict) and actual.get('ois_version') == root['ois_version'],
            'LOCK_MISMATCH', 'Lockfile must use the format of its release', LOCK)
    if root['ois_version'] == OIS_VERSION_1_0:
        error = next(V1_VALIDATORS['lockfile'].iter_errors(actual), None)
        require(error is None, 'LOCK_MISMATCH', 'Invalid 1.0 lockfile structure', LOCK)
    return actual


def verify_lock(actual, expected):
    require(actual == expected, 'LOCK_MISMATCH', 'Lockfile disagrees with resolved graph', LOCK)


def yaml_bytes(value, path):
    result = bytearray()
    for part in json.JSONEncoder(ensure_ascii=False, separators=(',', ':')).iterencode(value):
        result.extend(part.encode('utf-8'))
        require(len(result) < MAX_YAML_BYTES, 'SIZE_LIMIT', 'Generated YAML exceeds the byte limit', path)
    return bytes(result) + b'\n'

def cache_records(cache):
    path = Path(cache) / 'index.json'
    try:
        data = read_bounded(path, MAX_YAML_BYTES)
    except FileNotFoundError:
        return {}
    def unique_fields(pairs):
        fields = dict(pairs)
        if len(fields) != len(pairs):
            raise ValueError('Duplicate JSON field')
        return fields

    try:
        index = json.loads(decode(data, path, 'INVALID_CACHE'), object_pairs_hook=unique_fields)
    except (ValueError, RecursionError) as cause:
        raise OISError('INVALID_CACHE', 'Invalid cache index', path) from cause
    require(isinstance(index, list), 'INVALID_CACHE', 'Expected a list of cache records', path)
    records = {}
    for entry in index:
        require(isinstance(entry, dict) and set(entry) == {'id', 'version', 'sha256'} and
                all(isinstance(v, str) for v in entry.values()) and DIGEST.fullmatch(entry['sha256']) and
                key(entry) not in records, 'INVALID_CACHE', 'Invalid or duplicate cache record', path)
        records[key(entry)] = entry['sha256']
    return records


def cache_fetch(cache):
    cache = Path(cache)
    records = cache_records(cache)

    def fetch(k):
        h = records.get(k)
        if h is None:
            return None
        try:
            return TrustedRelease(read_bounded(cache / (h + '.zip')), h)
        except FileNotFoundError:
            return None

    return fetch

def build_release(files, fetch, budget):
    check_files(files)
    files = dict(files)
    root, found, warnings = _resolve(files, fetch, budget)
    if edges(root) and LOCK not in files:
        files[LOCK] = yaml_bytes(lock_for(root, found), LOCK)
    budget.charge(*check_files(files))
    data = zip_bytes(files)
    budget.archive(len(data))
    return data, root, found, [*warnings, dict(LICENSE_WARNING)]


def release(path, cache):
    return build_release(read_source(path), cache_fetch(cache), Budget())


def verify_release(source, expected_sha256, fetch=None):
    data = source if isinstance(source, bytes) else read_bounded(Path(source))
    return _verify_release(data, expected_sha256, fetch, Budget())


def _verify_release(data, expected_sha256, fetch, budget):
    budget.archive(len(data))
    check_digest(data, expected_sha256, 'root')
    root, found, warnings = _resolve(read_zip(data, budget.charge), fetch, budget, published=True)
    return root, found, [*warnings, dict(LICENSE_WARNING)]


def archive_path(sha256):
    return f'packages/{sha256}.zip'

def bundle(path, cache):
    budget = Budget()
    data, root, found, warnings = build_release(read_source(path), cache_fetch(cache), budget)
    return _bundle(data, root, found, budget), warnings


def bundle_from_release(source, expected_sha256, fetch=None):
    """Verify a published release and preserve the exact root and dependency ZIP bytes."""
    data = source if isinstance(source, bytes) else read_bounded(Path(source))
    budget = Budget()
    root, found, warnings = _verify_release(data, expected_sha256, fetch, budget)
    return _bundle(data, root, found, budget), warnings


def _bundle(data, root, found, budget):
    manifest = {'ois_version': root['ois_version'], 'root': dict(identity(root), sha256=digest(data), path=ROOT), 'packages': []}
    files = {ROOT: data}
    for _, (m, data) in sorted(found.items()):
        h = digest(data)
        name = archive_path(h)
        files[name] = data
        manifest['packages'].append(dict(identity(m), sha256=h, path=name))
    files[MANIFEST] = yaml_bytes(manifest, MANIFEST)
    budget.charge(*check_files(files))
    return zip_bytes(files)


def manifest_record(record, root=False):
    require(isinstance(record, dict) and set(record) == {'id', 'version', 'sha256', 'path'} and
            all(isinstance(v, str) for v in record.values()) and DIGEST.fullmatch(record['sha256']),
            'INVALID_BUNDLE', 'Invalid manifest archive record', MANIFEST)
    path = record['path']
    safe_path(path)
    require(path == (ROOT if root else archive_path(record['sha256'])),
            'INVALID_BUNDLE', 'Noncanonical bundle archive path', path)
    return record

def verify_bundle(source, expected_sha256=None):
    data = source if isinstance(source, bytes) else read_bounded(Path(source))
    if expected_sha256 is not None:
        check_digest(data, expected_sha256, MANIFEST)
    budget = Budget()
    files = read_zip(data, budget.charge)
    require(MANIFEST in files, 'MISSING_FILE', 'Missing bundle manifest', MANIFEST)
    m = load_yaml(files[MANIFEST], MANIFEST)
    check_format(m, MANIFEST)
    require(isinstance(m, dict) and set(m) == {'ois_version', 'root', 'packages'} and isinstance(m['packages'], list),
            'INVALID_BUNDLE', 'Invalid bundle manifest', MANIFEST)
    require(len(m['packages']) <= MAX_RELEASES, 'SIZE_LIMIT', 'Too many package records', MANIFEST)
    if m['ois_version'] == OIS_VERSION_1_0:
        error = next(V1_VALIDATORS['bundle'].iter_errors(m), None)
        require(error is None, 'INVALID_BUNDLE', 'Invalid 1.0 bundle manifest structure', MANIFEST)
    root_record = manifest_record(m['root'], root=True)
    records, declared = {}, {MANIFEST}
    for record in [root_record, *(manifest_record(item) for item in m['packages'])]:
        k, path = key(record), record['path']
        require(k not in records and path not in declared, 'INVALID_BUNDLE', 'Duplicate archive or identity/version', path)
        require(path in files, 'MISSING_FILE', 'Missing declared package archive', path)
        records[k] = TrustedRelease(files[path], record['sha256'])
        declared.add(path)
    require(set(files) == declared, 'INVALID_BUNDLE', 'Undeclared files in bundle', MANIFEST)
    root_bytes = files[ROOT]
    budget.archive(len(root_bytes))
    check_digest(root_bytes, root_record['sha256'], ROOT)
    root_files = read_zip(root_bytes, budget.charge)
    root_metadata = metadata(root_files)
    require(key(root_metadata) == key(root_record), 'IDENTITY_MISMATCH', 'Bundle manifest disagrees with root identity', ROOT)
    require(root_metadata['ois_version'] == m['ois_version'],
            'FORMAT_VERSION_CONFLICT', 'Bundle manifest must use the format of its root release', MANIFEST)
    root, found, warnings = _resolve(root_files, records.get, budget, published=True)
    require(set(records) == {key(root)} | set(found), 'INVALID_BUNDLE', 'Bundle has unreachable packages', MANIFEST)
    warnings.append(dict(LICENSE_WARNING))
    if expected_sha256 is None:
        warnings.append(diagnostic('INTERNAL_INTEGRITY_ONLY', MANIFEST, 'No independently trusted bundle digest was checked.'))
    return {'valid': True, 'root': identity(root), 'dependencies': len(found), 'manifest': m, 'warnings': warnings, 'errors': []}
