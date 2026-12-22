import json, os, pathlib, subprocess, tempfile, unittest
ROOT = pathlib.Path(__file__).resolve().parents[2]
TOOL = ROOT / 'scripts/sign-repository-index.swift'
class Signing(unittest.TestCase):
    def run_tool(self, *args, ok=True):
        p = subprocess.run(['swift', str(TOOL), *map(str,args)], capture_output=True, text=True)
        self.assertEqual(p.returncode == 0, ok, p.stdout + p.stderr)
        return p.stdout
    def test_commands(self):
        with tempfile.TemporaryDirectory() as d:
            d=pathlib.Path(d); key=d/'key'; other=d/'other'
            public=self.run_tool('generate-key','--out',key).splitlines()[0]
            self.assertEqual(key.stat().st_mode & 0o777,0o600)
            self.run_tool('generate-key','--out',other)
            index=d/'index.json'
            obj={'format':2,'name':'Test','sequence':1,'publicKey':public,'bundles':[]}
            index.write_text(json.dumps(obj)); original=index.read_bytes()
            self.run_tool('sign','--index',index,'--key-file',key)
            sig=pathlib.Path(str(index)+'.sig'); self.assertEqual(len(sig.read_bytes()),86)
            self.run_tool('verify','--index',index)
            other_public=self.run_tool('generate-key','--out',d/'third').splitlines()[0]
            obj['publicKey']=other_public; index.write_text(json.dumps(obj))
            self.run_tool('verify','--index',index,ok=False)
            obj['publicKey']=public
            self.run_tool('generate-key','--out',key,ok=False)
            self.assertEqual(key.stat().st_mode & 0o777,0o600)
            index.write_bytes(original+b' '); self.run_tool('verify','--index',index,ok=False)
            index.write_bytes(original); sig.write_bytes(sig.read_bytes()+b'\n')
            self.run_tool('verify','--index',index,ok=False)
            self.run_tool('sign','--index',index,'--key-file',other,ok=False)
            obj['format']=1; index.write_text(json.dumps(obj))
            self.run_tool('sign','--index',index,'--key-file',key,ok=False)
            checkout=d/'checkout'; checkout.mkdir(); subprocess.run(['git','init','-q',str(checkout)],check=True)
            self.run_tool('generate-key','--out',checkout/'key',ok=False)
            link=d/'link'; link.symlink_to(checkout,target_is_directory=True)
            self.run_tool('generate-key','--out',link/'key',ok=False)
            (checkout/'outside').symlink_to(d,target_is_directory=True)
            self.run_tool('generate-key','--out',checkout/'outside'/'escaped-key',ok=False)
            tracked=checkout/'tracked-key'; tracked.write_bytes(key.read_bytes())
            obj.update(format=2,publicKey=public); index.write_text(json.dumps(obj))
            self.run_tool('sign','--index',index,'--key-file',tracked,ok=False)
            replacement=self.run_tool('generate-key','--out',d/'new').splitlines()[0]
            entry=json.loads(self.run_tool('rotate','--old-key-file',key,'--replacement',replacement,'--reason','planned rotation'))
            obj.update(format=2,publicKey=replacement,previousKeys=[entry]); index.write_text(json.dumps(obj))
            self.run_tool('sign','--index',index,'--key-file',d/'new'); self.run_tool('verify','--index',index)
        self.run_tool('vector')
if __name__=='__main__': unittest.main()
