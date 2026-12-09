import numpy as np, struct, sys
F=sys.argv[1]
OUT=sys.argv[2]; V=float(sys.argv[3])   # 복셀 크기(m)
h=open(F,'rb').read(227)
off=struct.unpack_from('<I',h,96)[0]; n=struct.unpack_from('<I',h,107)[0]; rl=struct.unpack_from('<H',h,105)[0]
sc=np.array(struct.unpack_from('<3d',h,131)); of=np.array(struct.unpack_from('<3d',h,155))
mx,mnx,my,mny,mz,mnz=struct.unpack_from('<6d',h,179)
dt=np.dtype([('xyz','<i4',3),('i','<u2'),('f','u1'),('c','u1'),('a','u1'),('u','u1'),('s','<u2'),('rgb','<u2',3)]); assert dt.itemsize==rl==26
mm=np.memmap(F,dtype=dt,mode='r',offset=off,shape=(n,))
dim=np.array([int((mx-mnx)/V)+2,int((my-mny)/V)+2,int((mz-mnz)/V)+2],dtype=np.int64)
acc=None
def merge(parts):
    k=np.concatenate([p[0] for p in parts]); s=np.concatenate([p[1] for p in parts],axis=0)
    u,inv=np.unique(k,return_inverse=True)
    S=np.zeros((len(u),7)); 
    for j in range(7): S[:,j]=np.bincount(inv,weights=s[:,j],minlength=len(u))
    return (u,S)
parts=[]; CH=2_000_000
for st in range(0,n,CH):
    a=mm[st:st+CH]; xyz=a['xyz']*sc+of
    ij=np.floor((xyz-[mnx,mny,mnz])/V).astype(np.int64)
    k=(ij[:,0]*dim[1]+ij[:,1])*dim[2]+ij[:,2]
    s=np.c_[xyz,a['rgb'].astype(float),np.ones(len(a))]
    u,inv=np.unique(k,return_inverse=True)
    S=np.zeros((len(u),7))
    for j in range(7): S[:,j]=np.bincount(inv,weights=s[:,j],minlength=len(u))
    parts.append((u,S))
    if len(parts)>=6: parts=[merge(parts)]
    print(st//CH+1,'/',n//CH+1,sum(len(p[0]) for p in parts),flush=True)
u,S=merge(parts); c=S[:,6]
P=S[:,:3]/c[:,None]; C=S[:,3:6]/c[:,None]
C=np.clip(np.round(C/256 if C.max()>255 else C),0,255).astype(np.uint8)
# 최소 점 수(이웃 없는 떠다니는 점 제거): 복셀당 원본 점 1개짜리는 유지하되 극단 이상치만 제외
cx=(mnx+mx)/2; cy=(mny+my)/2; zmin=np.percentile(P[:,2],0.1)
keep=P[:,2]>=zmin-0.2
P=P[keep]; C=C[keep]
loc=np.c_[P[:,0]-cx, P[:,2]-zmin, -(P[:,1]-cy)].astype('<f4')
with open(OUT,'wb') as f:
    f.write(struct.pack('<I',len(loc))); f.write(loc.tobytes()); f.write(C.tobytes())
print('완료 점',len(loc),'크기MB',(4+len(loc)*15)/1e6,'x',loc[:,0].min(),loc[:,0].max(),'y',loc[:,1].min(),loc[:,1].max(),'z',loc[:,2].min(),loc[:,2].max(),'색범위',C.min(),C.max())
