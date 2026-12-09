"""Runtime-independent Unicode path and RFC 5646 data for the OIS profile."""
import json
import re
from pathlib import Path

DATA = Path(__file__).with_name('data')
CASE_FOLD = {
    int(code): value for code, value in
    json.loads((DATA / 'unicode-casefold-17.0.0.json').read_text(encoding='ascii'))['mappings'].items()
}
LANGUAGE = json.loads((DATA / 'language-v1.json').read_text(encoding='ascii'))
MAX_LANGUAGE_LENGTH = LANGUAGE['max_length']
GRANDFATHERED = frozenset(LANGUAGE['grandfathered'])
LANGTAG = re.compile(LANGUAGE['langtag_pattern'])
PRIVATE_USE = re.compile(LANGUAGE['private_use_pattern'])


def fold_path_segment(segment):
    return segment.translate(CASE_FOLD)


def v1_language_syntax(tag):
    if not tag.isascii() or not tag or len(tag) > MAX_LANGUAGE_LENGTH:
        return False
    tag = tag.lower()
    if tag in GRANDFATHERED or PRIVATE_USE.fullmatch(tag):
        return True
    match = LANGTAG.fullmatch(tag)
    if not match:
        return False
    variants = match[1].split('-')[1:]
    extensions = [part for part in match[2].split('-') if len(part) == 1]
    return len(variants) == len(set(variants)) and len(extensions) == len(set(extensions))
