import os, sqlite3, secrets
from datetime import datetime, timezone
from urllib.parse import urlsplit, urlencode, parse_qsl, urlunsplit
from contextlib import contextmanager
from fastapi import FastAPI, HTTPException, Depends, Header
from fastapi.responses import FileResponse
from pydantic import BaseModel
from pathlib import Path
ROOT=Path(__file__).parent
DB=os.getenv('DB_PATH',str(ROOT/'hub.db'))
DOMAINS={'2ly.vn','voucher-highlands.com.vn','voucherhighlands.com.vn'}
app=FastAPI(title='2ly Marketing Hub',version='0.1.0')
@contextmanager
def db():
 c=sqlite3.connect(DB); c.row_factory=sqlite3.Row
 try:
  with c: yield c
 finally: c.close()
def init():
 with db() as c:
  c.executescript('''CREATE TABLE IF NOT EXISTS vouchers(id INTEGER PRIMARY KEY, domain TEXT, brand TEXT, title TEXT, conditions TEXT, url TEXT, expires TEXT, verified INTEGER, UNIQUE(domain,url,title)); CREATE TABLE IF NOT EXISTS groups(id INTEGER PRIMARY KEY, name TEXT, url TEXT UNIQUE, allowed INTEGER); CREATE TABLE IF NOT EXISTS posts(id INTEGER PRIMARY KEY, voucher_id INTEGER, group_id INTEGER, scheduled TEXT, content TEXT, status TEXT, UNIQUE(voucher_id,group_id));''')
init()
def auth(x_admin_token:str=Header(default='')):
 token=os.getenv('ADMIN_TOKEN','')
 if not token or not secrets.compare_digest(token,x_admin_token): raise HTTPException(401,'Invalid or missing admin token')
def date(s):
 try:
  d=datetime.fromisoformat(s.replace('Z','+00:00'))
  if d.tzinfo is None: raise ValueError()
  return d
 except ValueError: raise HTTPException(422,'Use ISO datetime with timezone')
def active(v): return bool(v['verified']) and date(v['expires'])>datetime.now(timezone.utc)
def track(url,g):
 p=urlsplit(url); q=dict(parse_qsl(p.query)); q.update(utm_source='facebook',utm_medium='social',utm_campaign='voucher',utm_content=f'group_{g}'); return urlunsplit((p.scheme,p.netloc,p.path,urlencode(q),p.fragment))
class Voucher(BaseModel):
 domain:str; brand:str; title:str; conditions:str; url:str; expires:str; verified:bool=False
class Group(BaseModel):
 name:str; url:str; allowed:bool=False
class Post(BaseModel):
 voucher_id:int; group_id:int; scheduled:str
@app.get('/')
def home(): return FileResponse(ROOT/'index.html')
@app.get('/health')
def health(): return {'ok':True}
@app.get('/api/data',dependencies=[Depends(auth)])
def data():
 with db() as c: return {'domains':sorted(DOMAINS),**{t:[dict(r) for r in c.execute('SELECT * FROM '+t+' ORDER BY id DESC')] for t in ['vouchers','groups','posts']}}
@app.post('/api/vouchers',dependencies=[Depends(auth)])
def voucher(v:Voucher):
 p=urlsplit(v.url)
 if v.domain not in DOMAINS or p.scheme!='https' or p.hostname not in {v.domain,'www.'+v.domain} or p.username or p.password: raise HTTPException(422,'Invalid destination')
 date(v.expires)
 try:
  with db() as c: return {'id':c.execute('INSERT INTO vouchers(domain,brand,title,conditions,url,expires,verified) VALUES(?,?,?,?,?,?,?)',(v.domain,v.brand,v.title,v.conditions,v.url,v.expires,v.verified)).lastrowid}
 except sqlite3.IntegrityError: raise HTTPException(409,'Duplicate voucher')
@app.post('/api/groups',dependencies=[Depends(auth)])
def group(g:Group):
 p=urlsplit(g.url)
 if p.scheme!='https' or p.hostname not in {'www.facebook.com','facebook.com','m.facebook.com'} or not p.path.startswith('/groups/') or p.username or p.password: raise HTTPException(422,'Invalid group URL')
 try:
  with db() as c: return {'id':c.execute('INSERT INTO groups(name,url,allowed) VALUES(?,?,?)',(g.name,g.url,g.allowed)).lastrowid}
 except sqlite3.IntegrityError: raise HTTPException(409,'Duplicate group')
@app.post('/api/posts',dependencies=[Depends(auth)])
def post(p:Post):
 scheduled=date(p.scheduled)
 with db() as c:
  v=c.execute('SELECT * FROM vouchers WHERE id=?',(p.voucher_id,)).fetchone(); g=c.execute('SELECT * FROM groups WHERE id=?',(p.group_id,)).fetchone()
  if not v or not g: raise HTTPException(404,'Not found')
  if not active(v) or not g['allowed'] or scheduled>=date(v['expires']): raise HTTPException(422,'Offer or group not eligible')
  content=f"☕ {v['brand']} – {v['title']}\n\n{v['conditions']}\nHạn dùng: {v['expires']}\nXem ưu đãi: {track(v['url'],g['id'])}\nLiên kết có thể mang lại hoa hồng cho chúng tôi."
  try: return {'id':c.execute('INSERT INTO posts(voucher_id,group_id,scheduled,content,status) VALUES(?,?,?,?,?)',(p.voucher_id,p.group_id,p.scheduled,content,'draft')).lastrowid}
  except sqlite3.IntegrityError: raise HTTPException(409,'Duplicate post')
@app.post('/api/posts/{pid}/{action}',dependencies=[Depends(auth)])
def transition(pid:int,action:str):
 with db() as c:
  p=c.execute('SELECT * FROM posts WHERE id=?',(pid,)).fetchone()
  if not p: raise HTTPException(404,'Not found')
  v=c.execute('SELECT * FROM vouchers WHERE id=?',(p['voucher_id'],)).fetchone(); g=c.execute('SELECT * FROM groups WHERE id=?',(p['group_id'],)).fetchone()
  if not active(v) or not g['allowed']: raise HTTPException(422,'No longer eligible')
  if action=='approve' and p['status']=='draft': status='approved'
  elif action=='posted' and p['status']=='approved' and date(p['scheduled'])<=datetime.now(timezone.utc): status='manual_posted'
  else: raise HTTPException(409,'Invalid transition or not due')
  c.execute('UPDATE posts SET status=? WHERE id=?',(status,pid)); return {'status':status}
