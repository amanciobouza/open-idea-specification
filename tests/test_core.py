import tempfile, unittest
from pathlib import Path
from ois.core import *
BASE=Path(__file__).resolve().parents[1]
class Tests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory(); self.p=Path(self.tmp.name)
        self.a=read_source(BASE/'examples/address-book'); self.c=read_source(BASE/'examples/simple-crm')
    def tearDown(self): self.tmp.cleanup()
    def test_valid(self): self.assertEqual(metadata(self.a)['name'],'Address Book')
    def test_duplicate(self):
        with self.assertRaises(OISError): load_yaml('x: 1\nx: 2')
    def test_alias(self):
        with self.assertRaises(OISError): load_yaml('x: &a 1\ny: *a')
    def test_missing(self):
        with self.assertRaisesRegex(OISError,'DEPENDENCY_NOT_FOUND'): resolve(self.c,cache_fetch(self.p))
    def test_traversal(self):
        with self.assertRaisesRegex(OISError,'UNSAFE_PATH'): zip_bytes({'../bad':b'x'})
    def test_bundle(self):
        b,m,_,_=release(BASE/'examples/address-book',self.p); h=digest(b); (self.p/(h+'.zip')).write_bytes(b); (self.p/'index.json').write_text(json.dumps([dict(identity(m),sha256=h)]))
        out,w=bundle(BASE/'examples/simple-crm',self.p); f=self.p/'bundle.zip'; f.write_bytes(out); self.assertEqual(verify_bundle(f)['dependencies'],1)
        (self.p/(h+'.zip')).write_bytes(b'bad')
        with self.assertRaisesRegex(OISError,'HASH_MISMATCH'): bundle(BASE/'examples/simple-crm',self.p)
    def test_contract(self):
        bad={'IDEA.md':self.a['IDEA.md'].replace(b'contact-management',b'other')}
        data = zip_bytes(bad)
        with self.assertRaisesRegex(OISError,'CONTRACT_MISMATCH'): resolve(self.c,lambda k:TrustedRelease(data, digest(data)))
    def test_cycle(self):
        m=metadata(self.a); m['dependencies']=[dict(identity(m),alias='self')]; f={'IDEA.md':('---\n'+yaml.safe_dump(m)+'---\nbody').encode()}
        with self.assertRaisesRegex(OISError,'DEPENDENCY_CYCLE'): resolve(f,lambda k:zip_bytes(f))
if __name__=='__main__': unittest.main()
