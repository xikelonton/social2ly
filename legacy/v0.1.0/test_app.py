import os,tempfile
os.environ['DB_PATH']=tempfile.mktemp(suffix='.db'); os.environ['ADMIN_TOKEN']='test-secret'
from app import app
from fastapi.testclient import TestClient
from datetime import datetime,timezone,timedelta
c=TestClient(app); h={'X-Admin-Token':'test-secret'}
def test_flow():
 assert c.get('/api/data').status_code==401
 now=datetime.now(timezone.utc)
 v=dict(domain='2ly.vn',brand='Test',title='Test only',conditions='Test',url='https://2ly.vn/test',expires=(now+timedelta(days=1)).isoformat(),verified=True)
 vid=c.post('/api/vouchers',json=v,headers=h).json()['id']
 assert c.post('/api/vouchers',json=v,headers=h).status_code==409
 gid=c.post('/api/groups',json=dict(name='Test',url='https://www.facebook.com/groups/test',allowed=True),headers=h).json()['id']
 p=dict(voucher_id=vid,group_id=gid,scheduled=now.isoformat())
 pid=c.post('/api/posts',json=p,headers=h).json()['id']
 assert c.post('/api/posts',json=p,headers=h).status_code==409
 assert c.post(f'/api/posts/{pid}/posted',headers=h).status_code==409
 assert c.post(f'/api/posts/{pid}/approve',headers=h).status_code==200
 assert c.post(f'/api/posts/{pid}/posted',headers=h).status_code==200
 assert 'utm_source=facebook' in c.get('/api/data',headers=h).json()['posts'][0]['content']
 v.update(title='expired',expires=(now-timedelta(days=1)).isoformat()); p['voucher_id']=c.post('/api/vouchers',json=v,headers=h).json()['id']; assert c.post('/api/posts',json=p,headers=h).status_code==422
