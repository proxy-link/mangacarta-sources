#!/usr/bin/env python3
"""Offline publication checks. The comparison ref must be a trusted base commit."""
import argparse, base64, hashlib, json, pathlib, re, subprocess
class Rejected(Exception): pass
def need(condition,message):
 if not condition: raise Rejected(message)
def git(root,*args): return subprocess.check_output(['git','-C',str(root),*args])
def load(data):
 def unique(pairs):
  result={}
  for key,value in pairs:
   need(key not in result,'duplicate JSON key'); result[key]=value
  return result
 return json.loads(data,object_pairs_hook=unique)
def local(script):
 prefix='https://raw.githubusercontent.com/proxy-link/mangacarta-sources/main/'
 path=script[len(prefix):] if script.startswith(prefix) else script
 need(not path.startswith('/') and ':' not in path and '..' not in pathlib.PurePosixPath(path).parts,'nonlocal script')
 return path
def check(root,base):
 root=pathlib.Path(root).resolve(); current=(root/'index.json').read_bytes(); index=load(current)
 need(index.get('format') in (1,2),'unsupported format')
 old_bytes=git(root,'show',base+':index.json'); old=load(old_bytes)
 # Every previously released version remains available, regardless of current index references.
 for raw in git(root,'ls-tree','-rz',base,'--','bundles/').split(b'\0'):
  if not raw: continue
  info,name=raw.split(b'\t'); mode,kind,oid=info.split(); path=root/name.decode()
  need(mode==b'100644' and path.is_file() and not path.is_symlink(),'deleted released bundle')
  need(git(root,'hash-object','--no-filters',str(path)).strip()==oid,'edited released bundle')
 previous={b['id']:b for b in old['bundles']}; ids=set()
 for bundle in index['bundles']:
  bid=bundle['id']; version=bundle['version']; need(bid not in ids,'duplicate bundle'); ids.add(bid)
  need(type(version) is int and 0<version<=9007199254740991,'invalid bundle version')
  script=local(bundle['script']); path=root/script
  need(path.is_file() and not path.is_symlink() and root in path.resolve().parents,'missing script')
  need(hashlib.sha256(path.read_bytes()).hexdigest()==bundle['scriptSHA256'],'digest mismatch')
  if index['format']==2: need(script==f'bundles/{bid}/{version}/engine.js','format 2 script must be versioned')
  before=previous.get(bid)
  if before:
   need(version>=before['version'],'version decreased')
   # Moving unchanged bytes to immutable URLs is allowed without raising a version.
   semantic=lambda b:{k:v for k,v in b.items() if k not in ('script','version')}
   if semantic(before)!=semantic(bundle): need(version>before['version'],'changed bundle version not raised')
 if index['format']==2:
  sequence=index.get('sequence'); need(type(sequence) is int and 0<sequence<=9007199254740991,'invalid sequence')
  if old.get('format')==2 and current!=old_bytes: need(sequence>old['sequence'],'sequence not raised')
 elif old.get('format')==2: raise Rejected('format downgrade')
 # Check index entries as well as working bytes, catching a staged key removed from disk.
 for raw in git(root,'ls-files','--stage','-z').split(b'\0'):
  if not raw: continue
  info,name=raw.split(b'\t'); mode,oid,stage=info.split()
  need(stage==b'0','unmerged file')
  data=git(root,'cat-file','blob',oid.decode()); working=root/name.decode()
  for candidate in [data]+([working.read_bytes()] if working.is_file() else []):
   stripped=candidate.strip()
   suspicious=len(candidate)==32 or re.search(rb'(?m)^-----BEGIN [A-Z ]*PRIVATE KEY-----\r?$',candidate) is not None
   # Conservative whole-file detection for raw, hexadecimal and base64 private seeds.
   suspicious |= re.fullmatch(rb'[0-9a-fA-F]{64}',stripped) is not None
   if re.fullmatch(rb'[A-Za-z0-9_+/=-]{43,44}',stripped):
    try: suspicious |= len(base64.urlsafe_b64decode(stripped+b'='*((-len(stripped))%4)))==32
    except ValueError: pass
   need(not suspicious,'possible tracked private key')
 print('Repository checks passed')
if __name__=='__main__':
 parser=argparse.ArgumentParser(); parser.add_argument('--base',required=True); parser.add_argument('--root',default='.'); args=parser.parse_args()
 try: check(args.root,args.base)
 except (Rejected,KeyError,ValueError,OSError,subprocess.CalledProcessError) as error: parser.exit(1,'Repository checks failed: '+str(error)+'\n')
