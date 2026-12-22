import hashlib, importlib.util, json, pathlib, subprocess, tempfile, unittest
ROOT=pathlib.Path(__file__).resolve().parents[2]
spec=importlib.util.spec_from_file_location('checks',ROOT/'scripts/check-repository.py'); checks=importlib.util.module_from_spec(spec); spec.loader.exec_module(checks)
class Checks(unittest.TestCase):
 def test_good_and_bad(self):
  with tempfile.TemporaryDirectory() as temp:
   root=pathlib.Path(temp); subprocess.run(['git','init','-q',str(root)],check=True)
   def git(*args): return subprocess.check_output(['git','-C',str(root),*args],stderr=subprocess.DEVNULL)
   data=b'engine'; digest=hashlib.sha256(data).hexdigest(); path=root/'bundles/test/1/engine.js'; path.parent.mkdir(parents=True); path.write_bytes(data)
   index={'format':2,'name':'Test','sequence':1,'bundles':[{'id':'test','version':1,'script':'bundles/test/1/engine.js','scriptSHA256':digest,'sources':[{'localId':'test'}]}]}
   def write(): (root/'index.json').write_text(json.dumps(index))
   write(); git('add','.'); git('-c','user.name=proxy-link','-c','user.email=332702946+proxy-link@users.noreply.github.com','-c','commit.gpgsign=false','-c','core.hooksPath=/dev/null','commit','-qm','Fixture')
   base=git('rev-parse','HEAD').decode().strip()
   checks.check(root,base); print('PASS good unchanged')
   def bad(label):
    with self.assertRaises(checks.Rejected): checks.check(root,base)
    print('REJECT '+label)
   index['bundles'][0]['scriptSHA256']='0'*64; write(); bad('digest mismatch')
   index['bundles'][0]['scriptSHA256']=digest; write(); path.write_bytes(b'edited'); bad('edited released bundle')
   path.unlink(); bad('deleted released bundle'); path.write_bytes(data)
   index['sequence']=2; index['bundles'][0]['sources'][0]['name']='New'; write(); bad('version not raised')
   index['bundles'][0]['sources'][0].pop('name'); index['name']='Changed'; index['sequence']=1; write(); bad('sequence not raised')
   index['sequence']=2; write(); checks.check(root,base); print('PASS good raised sequence')
   (root/'key').write_bytes(bytes(range(32))); git('add','key'); bad('tracked private key'); git('reset','-q','key'); (root/'key').unlink()
   (root/'key.pem').write_bytes(b'-----BEGIN PRIVATE KEY-----\nthrowaway fixture\n-----END PRIVATE KEY-----\n'); git('add','key.pem'); bad('tracked PEM private key'); git('reset','-q','key.pem'); (root/'key.pem').unlink()
   # A legitimate new bundle version and raised sequence pass.
   index['bundles'][0].update(version=2,script='bundles/test/2/engine.js'); new=root/'bundles/test/2/engine.js'; new.parent.mkdir(); new.write_bytes(data); write(); checks.check(root,base); print('PASS good raised version')
if __name__=='__main__': unittest.main()
