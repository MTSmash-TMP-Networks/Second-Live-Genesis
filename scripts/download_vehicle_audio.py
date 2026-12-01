#!/usr/bin/env python3
"""Optional CC0 recorded engine layers. No client-side third-party requests."""
import concurrent.futures
import io
import json
import struct
import sys
import urllib.request
import wave
from pathlib import Path

SOURCE='https://lpc.opengameart.org/content/racing-car-engine-sound-loops'
FILES={'low':'loop_0.wav','mid':'loop_2_0.wav','high':'loop_5_0.wav'}
BASES=('https://lpc.opengameart.org/sites/default/files/','https://opengameart.org/sites/default/files/')
MAX_BYTES=1500000

def normalize(data):
    with wave.open(io.BytesIO(data),'rb') as wav:
        channels,width,rate,n=wav.getnchannels(),wav.getsampwidth(),wav.getframerate(),wav.getnframes()
        if channels not in (1,2) or width not in (1,2,3,4) or not 8000<=rate<=96000 or not .1<=n/rate<=12:
            raise ValueError('unsupported engine PCM')
        pcm=wav.readframes(n)
    if len(pcm)!=n*channels*width:raise ValueError('truncated audio')
    samples=[]
    for frame in range(n):
        pos=frame*channels*width
        values=[int.from_bytes(pcm[pos+j*width:pos+(j+1)*width],'little',signed=width>1) for j in range(channels)]
        samples.append(sum(values)/channels-(128 if width==1 else 0))
    mean=sum(samples)/n;samples=[v-mean for v in samples];peak=max(abs(v) for v in samples)
    if peak<1:raise ValueError('silent source')
    # A short equal-power overlap closes the loop without clicks.
    fade=min(n//10,max(1,int(rate*.018)))
    for i in range(fade):
        t=i/max(1,fade-1)
        samples[i]=samples[n-fade+i]*(1-t)+samples[i]*t
    samples=samples[:-fade]
    pcm=struct.pack('<%dh'%len(samples),*(int(max(-32760,min(32760,v/peak*27000))) for v in samples))
    out=io.BytesIO()
    with wave.open(out,'wb') as wav:
        wav.setnchannels(1);wav.setsampwidth(2);wav.setframerate(rate);wav.writeframes(pcm)
    return out.getvalue()

def fetch_one(item,output):
    name,file=item
    for base in BASES:
        try:
            url=base+file
            req=urllib.request.Request(url,headers={'User-Agent':'SecondLive/0.15.38 (open game asset builder)'})
            with urllib.request.urlopen(req,timeout=8) as response:data=response.read(MAX_BYTES+1)
            if len(data)>MAX_BYTES:raise ValueError('file too large')
            normalized=normalize(data)
            (output/('engine-'+name+'.wav')).write_bytes(normalized)
            print('Recorded engine:',name,flush=True)
            return {'band':name,'file':'engine-'+name+'.wav','url':url}
        except Exception as error:print('Optional recorded engine',name,str(error)[:150],flush=True)
    return None

def main():
    out=Path(sys.argv[1]);out.mkdir(parents=True,exist_ok=True)
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        assets=[v for v in pool.map(lambda item:fetch_one(item,out),FILES.items()) if v]
    (out/'manifest.json').write_text(json.dumps({'title':'racing car engine sound loops','author':'domasx2','license':'CC0-1.0','source':SOURCE,'changes':'mono normalization, short loop overlap, dynamic pitch and mixing','assets':assets},indent=2))
    print('Recorded engine layers:',len(assets),'/ 3; synthetic fallback remains available',flush=True)

if __name__=='__main__':main()
