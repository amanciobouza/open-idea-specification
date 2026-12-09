"""Bounded, in-memory OIS ZIP profile. Nothing is extracted to disk."""
import io
import os
import stat
import struct
import zipfile
import zlib

from .errors import OISError, require
from .text_profile import fold_path_segment

MAX_SIZE = 32 * 1024 * 1024
MAX_ENTRIES = 1000


def safe_path(name):
    require(isinstance(name, str) and name and not any(
        c in '\\:' or ord(c) < 32 or ord(c) == 127 or 0xd800 <= ord(c) <= 0xdfff for c in name
    ) and all(part not in ('', '.', '..') for part in name.split('/')),
        'UNSAFE_PATH', 'Expected a relative POSIX path', name)


class Paths:
    def __init__(self):
        self.seen = {}
        self.size = 0

    def add(self, path, directory=False):
        safe_path(path)
        parts = path.split('/')
        length = len(path.encode('utf-8'))
        self.size += length
        require(length <= 4096 and len(parts) <= 64 and self.size <= 256 * 1024,
                'SIZE_LIMIT', 'Archive paths exceed limits', path)
        prefix = key = ''
        for i, part in enumerate(parts, 1):
            prefix = f'{prefix}/{part}' if prefix else part
            folded = fold_path_segment(part)
            key = f'{key}/{folded}' if key else folded
            explicit = i == len(parts)
            is_dir = not explicit or directory
            previous = self.seen.get(key)
            require(previous is None or (
                previous[:2] == (prefix, True) and is_dir and not (previous[2] and explicit)
            ), 'UNSAFE_PATH', 'Duplicate, case-colliding or conflicting path', path)
            if previous is None or explicit:
                self.seen[key] = (prefix, is_dir, explicit)


def check_files(files):
    require(len(files) <= MAX_ENTRIES, 'SIZE_LIMIT', 'Too many package files')
    paths = Paths()
    size = 0
    for path, data in files.items():
        paths.add(path)
        require(isinstance(data, bytes), 'INVALID_ARCHIVE', 'Expected file bytes', path)
        size += len(data)
        require(size <= MAX_SIZE, 'SIZE_LIMIT', 'Package files exceed size limit', path)
    return size, len(files)


def read_bounded(path, limit=MAX_SIZE):
    # Check both the directory entry and the opened descriptor before reading.
    mode = path.lstat()
    require(stat.S_ISREG(mode.st_mode) and not is_reparse(mode),
            'UNSAFE_PATH', 'Expected a regular file', path)
    fd = os.open(path, os.O_RDONLY | getattr(os, 'O_BINARY', 0) |
                 getattr(os, 'O_NOFOLLOW', 0) | getattr(os, 'O_NONBLOCK', 0))
    with os.fdopen(fd, 'rb') as stream:
        info = os.fstat(stream.fileno())
        require(stat.S_ISREG(info.st_mode) and os.path.samestat(mode, info),
                'UNSAFE_PATH', 'File changed while opening', path)
        require(info.st_size <= limit, 'SIZE_LIMIT', 'File exceeds size limit', path)
        data = stream.read(info.st_size + 1)
        require(len(data) == info.st_size, 'INVALID_PATH', 'File size changed while reading', path)
        return data


def is_reparse(info):
    return bool(getattr(info, 'st_file_attributes', 0) & 0x400)


def read_zip(data, charge=None):
    require(isinstance(data, bytes), 'INVALID_ARCHIVE', 'Expected immutable ZIP bytes')
    require(len(data) <= MAX_SIZE, 'SIZE_LIMIT', 'ZIP exceeds size limit')

    def ok(condition, message, path=''):
        require(condition, 'INVALID_ARCHIVE', message, path)

    def extras(cursor, end, path):
        while cursor < end:
            ok(cursor + 4 <= end, 'Truncated ZIP extra field', path)
            field, length = struct.unpack_from('<HH', data, cursor)
            cursor += 4 + length
            ok(cursor <= end and field not in (1, 0x000d, 0x7075, 0x756e),
               'Unsupported or truncated ZIP extra field', path)

    end = len(data) - 22
    lower = max(0, end - 65535)
    while end >= lower:
        if data.startswith(b'PK\x05\x06', end) and end + 22 + struct.unpack_from('<H', data, end + 20)[0] == len(data):
            break
        end -= 1
    ok(end >= lower, 'Missing ZIP end record')
    disk, central_disk, disk_count, count, central_size, central = struct.unpack_from('<4H2I', data, end + 4)
    ok(disk == central_disk == 0 and disk_count == count and central + central_size == end,
       'Invalid central directory or unsupported multi-disk ZIP')
    require(count <= MAX_ENTRIES, 'SIZE_LIMIT', 'Too many ZIP entries')

    paths, entries, expanded, cursor = Paths(), [], 0, central
    for _ in range(count):
        ok(cursor + 46 <= end and data.startswith(b'PK\x01\x02', cursor), 'Invalid central header')
        version, flags, method, _, _, crc, compressed, size, name_len, extra_len, comment_len, disk, _, attrs, offset = (
            struct.unpack_from('<5H3I5H2I', data, cursor + 6))
        name_end = cursor + 46 + name_len
        extra_end = name_end + extra_len
        next_record = extra_end + comment_len
        ok(next_record <= end and disk == 0 and version <= 20, 'Unsupported or truncated ZIP entry')
        ok(method in (0, 8) and not flags & ~(0x808 | (6 if method == 8 else 0)), 'Unsupported ZIP compression or flags')
        name_bytes = data[cursor + 46:name_end]
        ok(flags & 0x800 or name_bytes.isascii(), 'Non-ASCII ZIP names must be marked UTF-8')
        try:
            name = name_bytes.decode('utf-8')
        except UnicodeError as cause:
            raise OISError('INVALID_ARCHIVE', 'Invalid UTF-8 ZIP path') from cause
        directory = name.endswith('/')
        path = name[:-1] if directory else name
        mode = stat.S_IFMT(attrs >> 16)
        require(mode in (0, stat.S_IFDIR if directory else stat.S_IFREG) and (not attrs & 16 or directory),
                'UNSAFE_PATH', 'ZIP entry is not a regular file or directory', path)
        paths.add(path, directory)
        extras(name_end, extra_end, path)
        ok((not directory or size == 0) and (method != 0 or compressed == size), 'Inconsistent ZIP size', path)
        expanded += size
        require(expanded <= MAX_SIZE, 'SIZE_LIMIT', 'ZIP expansion exceeds size limit', path)

        ok(offset + 30 <= central and data.startswith(b'PK\x03\x04', offset), 'Invalid local header', path)
        lv, lf, lm, _, _, lc, lp, ls, ln, le = struct.unpack_from('<5H3I2H', data, offset + 4)
        local_name_end = offset + 30 + ln
        start = local_name_end + le
        stop = start + compressed
        ok(stop <= central and (lv, lf, lm, ln) == (version, flags, method, name_len) and
           data[offset + 30:local_name_end] == name_bytes, 'Central and local headers disagree', path)
        extras(local_name_end, start, path)
        descriptor = bool(flags & 8)
        expected = (crc, compressed, size)
        ok(all(a == b or (descriptor and a == 0) for a, b in zip((lc, lp, ls), expected)),
           'Central and local sizes or CRC disagree', path)
        record_end = stop
        if descriptor:
            def matches(pos):
                return pos + 12 <= central and struct.unpack_from('<3I', data, pos) == expected
            if data.startswith(b'PK\x07\x08', stop) and matches(stop + 4):
                record_end += 4
            else:
                ok(matches(stop), 'Invalid ZIP data descriptor', path)
            record_end += 12
        entries.append((offset, record_end, path, directory, method, crc, size, start, stop))
        cursor = next_record
    ok(cursor == end, 'Unexpected central directory data')
    entries.sort()
    cursor = 0
    for offset, record_end, path, *_ in entries:
        ok(cursor == offset, 'Overlapping, missing or undeclared local records', path)
        cursor = record_end
    ok(cursor == central, 'Unexpected bytes before the central directory')
    if charge:
        charge(expanded, count)
    files = {}
    for _, _, path, directory, method, crc, size, start, stop in entries:
        content = memoryview(data)[start:stop]
        if method == 8:
            try:
                decoder = zlib.decompressobj(-15)
                content = decoder.decompress(content, size + 1)
            except zlib.error as cause:
                raise OISError('INVALID_ARCHIVE', 'Invalid DEFLATE stream', path) from cause
            ok(decoder.eof and not decoder.unused_data and not decoder.unconsumed_tail and len(content) == size,
               'Invalid DEFLATE stream or incorrect declared size', path)
        ok(zlib.crc32(content) == crc, 'ZIP CRC mismatch', path)
        if not directory:
            files[path] = bytes(content)
    return files


def zip_bytes(files):
    check_files(files)
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, 'w', allowZip64=False) as archive:
        for name, data in sorted(files.items()):
            info = zipfile.ZipInfo(name, (1980, 1, 1, 0, 0, 0))
            info.create_system = 3
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o100644 << 16
            archive.writestr(info, data)
    require(buf.tell() <= MAX_SIZE, 'SIZE_LIMIT', 'Generated ZIP exceeds size limit')
    return buf.getvalue()
