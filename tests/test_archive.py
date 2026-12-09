import io
import struct
import unittest
import zipfile

from ois.archive import read_zip, zip_bytes
from ois.errors import OISError


class ArchiveTests(unittest.TestCase):
    def test_stored_and_deflated_round_trip(self):
        files = {'assets/Résumé.txt': b'notes', 'IDEA.md': b'', 'specifications/a.md': b'idea'}
        self.assertEqual(read_zip(zip_bytes(files)), files)
        archive = io.BytesIO()
        with zipfile.ZipFile(archive, 'w', compression=zipfile.ZIP_STORED) as out:
            out.writestr('assets/', b'')
            for path, data in files.items():
                out.writestr(path, data)
        self.assertEqual(read_zip(archive.getvalue()), files)

    def test_rejects_invalid_paths_on_read(self):
        for names in [('assets/a.txt', 'Assets/b.txt'), ('assets', 'assets/b.txt'), ('../outside',)]:
            with self.subTest(names=names):
                archive = io.BytesIO()
                with zipfile.ZipFile(archive, 'w') as out:
                    for name in names:
                        out.writestr(name, b'')
                with self.assertRaisesRegex(OISError, '^UNSAFE_PATH:'):
                    read_zip(archive.getvalue())

    def test_corrupt_archives_fail_with_diagnostics(self):
        valid = zip_bytes({'IDEA.md': b'content'})
        with self.assertRaisesRegex(OISError, '^INVALID_ARCHIVE:'):
            read_zip(valid[:-1])
        central = struct.unpack_from('<I', valid, len(valid) - 6)[0]
        # Exercise the size and CRC checks without writing anything to disk.
        for local, directory, value in [(22, 24, 1), (14, 16, 0)]:
            with self.subTest(header=local):
                invalid = bytearray(valid)
                struct.pack_into('<I', invalid, local, value)
                struct.pack_into('<I', invalid, central + directory, value)
                with self.assertRaisesRegex(OISError, '^INVALID_ARCHIVE:'):
                    read_zip(bytes(invalid))
