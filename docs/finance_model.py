# Финансовая модель IQarium (тыс. руб.), 3 сценария, годы 1-4. Допущения: docs/finance.md, раздел 7.
# Запуск: python3 docs/finance_model.py
base = dict(pilots=[40,200,550,1200], check=[250,265,280,300], take=[0.08,0.10,0.11,0.11],
 subs=[10,60,160,320], subprice=[4.9,4.9,5.9,5.9], submonths=[6,12,12,12],
 diag=[20,200,600,1500], diagprice=[5,5,5,5], indk=1.0)
def scale(d,k,ik):
  e=dict(d)
  for key in ('pilots','subs','diag'): e[key]=[round(x*k) for x in d[key]]
  e['indk']=ik; return e
sc={'Основной':base,'Цель':scale(base,1.6,1.15),'Мечта':scale(base,2.5,1.35)}
for name,p in sc.items():
  print('==',name); cum=0; peak=0; prev=0
  for y in range(4):
    pil=p['pilots'][y]; gmv=pil*p['check'][y]
    r_p=gmv*p['take'][y]; r_s=p['subs'][y]*p['subprice'][y]*p['submonths'][y]; r_d=p['diag'][y]*p['diagprice'][y]
    rev=r_p+r_s+r_d; newbiz=round(pil/1.6); k=p['indk']
    d=dict(gigachat=80+0.8*(pil+p['diag'][y]), acq_biz=newbiz*10, acq_exec=[200,500,900,1500][y]*k, verify=pil*2.0, cs=pil*3.0)
    i=dict(fot=[2000,4300,10500,21000][y]*k, infra=[200,400,800,1500][y]*k, legal=[300,350,600,900][y], acc=[150,250,450,700][y], office=[200,450,1000,2000][y]*k)
    D=sum(d.values()); I=sum(i.values()); res=0.1*(D+I); tax=0.06*rev; tot=D+I+res+tax; net=rev-tot; prev=cum; cum+=net; peak=min(peak,cum)
    print(f'Y{y+1} pil {pil} subs {p["subs"][y]} diag {p["diag"][y]} GMV {gmv:,.0f} REV {rev:,.0f} [pil {r_p:,.0f} sub {r_s:,.0f} diag {r_d:,.0f}] D {D:,.0f} {dict((a,round(b)) for a,b in d.items())} I {I:,.0f} {dict((a,round(b)) for a,b in i.items())} res {res:,.0f} tax {tax:,.0f} TOT {tot:,.0f} NET {net:,.0f} CUM {cum:,.0f}')
  print('peak',round(peak))
