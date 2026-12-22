#!/usr/bin/env python3
"""Build a local bank of recorded vehicle sounds; never fabricate a motor."""
import concurrent.futures
import hashlib
import html
import io
import json
import math
import re
import struct
import subprocess
import sys
import tempfile
import urllib.request
import wave
from pathlib import Path
from urllib.parse import urlsplit

MAX_BYTES=2_000_000
RATE=32000
LICENSE='https://creativecommons.org/publicdomain/zero/1.0/'
MIRROR='https://raw.githubusercontent.com/egore/openstreetmap-racer/8130d4c4dab99f7e637045014271b4f20c1d94ba/sounds/'
# The two mandatory files are byte-pinned redistributable recordings with
# independent provenance; not the old pitch-shifted procedural fallback.
PINNED={
 'driving':('modman34',512558,'car_engine.mp3','b41a4b8b89a6864b4603f2338d61fbd0b85bd2ee'),
 'tyre':('audible-edge',71737,'tire_screech.wav','c42d6966fd0606f1661e4eebd076ada2975d94cd'),
}
BMW={'inside-idle':401550,'inside-low':401548,'inside-mid':401547,'inside-high':401549,
     'outside-idle':401552,'outside-low':401556,'outside-mid':401555,'outside-high':401551}
EXTRA={'muscle':('FreeCarSoundsGaming',535037),'truck':('FreeCarSoundsGaming',535044)}
IMPACTS={'crash-metal':('squareal',237375),'crash-metal-heavy':('magnuswaker',592388),
         'crash-stone':('dslrguide',321477),'crash-wood':('markdalderup',624150),
         'crash-glass':('unfa',221528),'crash-fence':('loganzsound',873429),
         'crash-tire':('DimitrijevicNick',867158),'crash-air':('SamuelGremaud',457442)}
ALLOWED={'raw.githubusercontent.com','cdn.freesound.org','freesound.org','www.freesound.org'}

def permitted(url):
    p=urlsplit(url)
    return p.scheme=='https' and p.hostname in ALLOWED and p.port in (None,443) and not p.username and not p.password

class Redirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,req,fp,code,msg,headers,newurl):
        if not permitted(newurl):raise ValueError('Unapproved redirect')
        return super().redirect_request(req,fp,code,msg,headers,newurl)

def fetch(url,limit=MAX_BYTES):
    if not permitted(url):raise ValueError('Unapproved audio source')
    req=urllib.request.Request(url,headers={'User-Agent':'SecondLive/0.15.63 (CC0 game audio builder)'})
    with urllib.request.build_opener(Redirect()).open(req,timeout=12) as res:
        if not permitted(res.geturl()):raise ValueError('Unapproved response')
        data=res.read(limit+1)
    if not 0<len(data)<=limit:raise ValueError('Audio source exceeds budget')
    return data

def source_page(author,sid):
    return 'https://freesound.org/people/'+author+'/sounds/'+str(sid)+'/'

def preview_urls(author,sid):
    # Discover exact public preview URLs only after verifying the license on
    # the source sound page. No guessed uploader IDs, no authenticated files.
    page=html.unescape(fetch(source_page(author,sid)).decode('utf8','replace')).replace('\\/','/')
    if 'creativecommons.org/publicdomain/zero/1.0' not in page:
        raise ValueError('Public CC0 declaration not found')
    pattern=rf'(?:https:)?//cdn\.freesound\.org/previews/{sid//1000}/{sid}_\d+-hq\.(?:ogg|mp3)'
    urls={('https:'+url if url.startswith('//') else url) for url in re.findall(pattern,page)}
    yield from sorted(urls,key=lambda url:(not url.endswith('.ogg'),url))

def decode(data):
    # Decode a bounded local file, not a network stream or playlist.
    if len(data)<12 or not (data.startswith((b'OggS',b'ID3',b'RIFF')) or data[0]==255 and data[1]&224==224):
        raise ValueError('Unexpected recorded audio format')
    with tempfile.TemporaryDirectory() as d:
        path=Path(d)/'source.audio';path.write_bytes(data)
        out=Path(d)/'decoded.wav'
        subprocess.run(['ffmpeg','-nostdin','-v','error','-protocol_whitelist','file,pipe',
                        '-i',str(path),'-map','0:a:0','-vn','-sn','-dn','-t','24',
                        '-ac','1','-ar',str(RATE),'-af','highpass=f=32',
                        '-c:a','pcm_s16le',str(out)],check=True,timeout=20,capture_output=True)
        with wave.open(str(out),'rb') as w:
            if (w.getnchannels(),w.getsampwidth(),w.getframerate())!=(1,2,RATE):
                raise ValueError('Unexpected decoded PCM')
            n=w.getnframes()
            if not RATE*.35<=n<=RATE*24:raise ValueError('Unexpected recording length')
            pcm=w.readframes(n)
    if len(pcm)!=2*n:raise ValueError('Truncated PCM')
    return [v/32768 for v in struct.unpack('<%dh'%n,pcm)]

def stable_section(samples,seconds=3):
    # The long driving recording is not labelled with a measured RPM.
    # Choose a steady, audible section using level and spectral-change
    # proxies; do not claim a particular source engine or exact RPM.
    n=int(RATE*seconds)
    if len(samples)<=n+RATE//5:return samples
    hop=RATE//10
    rms=[];rough=[]
    for i in range(0,len(samples)-hop,hop):
        s=samples[i:i+hop]
        energy=math.sqrt(sum(v*v for v in s)/len(s))
        rms.append(energy);rough.append(sum(abs(a-b) for a,b in zip(s,s[1:]))/(len(s)*max(.001,energy)))
    median=sorted(rms)[len(rms)//2]
    width=n//hop
    best=None
    for i in range(2,len(rms)-width-2):
        levels=rms[i:i+width];texture=rough[i:i+width]
        avg=sum(levels)/width
        if avg<max(.002,median*.50):continue
        score=(max(levels)-min(levels))/avg+(max(texture)-min(texture))/(sum(texture)/width+.001)
        if best is None or score<best[0]:best=(score,i*hop)
    start=best[1] if best else max(0,(len(samples)-n)//2)
    return samples[start:start+n]

def loop_pcm(samples,short=False):
    # Remove preview edge padding, DC offset, then overlap the end with the
    # beginning. Start/end meet at the original adjacent sample boundary.
    if len(samples)>RATE*.75:
        edge=int(RATE*.035);samples=samples[edge:-edge]
    if len(samples)>RATE*4:samples=stable_section(samples,3)
    mean=sum(samples)/len(samples);s=[v-mean for v in samples]
    target=min(len(s)//8,int(RATE*(.012 if short else .035)))
    if target<2:raise ValueError('Recording too short to loop')
    # Prefer a low-slope seam near the original overlap length.
    lo=max(2,target-RATE//250);hi=min(len(s)//8,target+RATE//250)
    fade=min(range(lo,hi+1),key=lambda n:abs(s[-n]-s[-n-1])+.00001*abs(n-target))
    for i in range(fade):
        t=i/(fade-1);s[i]=s[-fade+i]*(1-t)+s[i]*t
    s=s[:-fade]
    rms=math.sqrt(sum(v*v for v in s)/len(s));peak=max(abs(v) for v in s)
    if rms<.0005 or peak<.003:raise ValueError('Silent recording')
    gain=min(.16/rms,.86/peak)
    pcm=struct.pack('<%dh'%len(s),*(round(v*gain*32767) for v in s))
    out=io.BytesIO()
    with wave.open(out,'wb') as w:
        w.setnchannels(1);w.setsampwidth(2);w.setframerate(RATE);w.writeframes(pcm)
    return out.getvalue()

def impact_pcm(samples):
    # Preserve the attack; do not loop or crossfade the crash into itself.
    samples=samples[:RATE*5]
    peak=max(abs(v) for v in samples)
    if peak<.003:raise ValueError('Silent impact')
    fade=min(RATE//100,len(samples)//4)
    pcm=struct.pack('<%dh'%len(samples),*(round(v*.85/peak*min(1.,(i+1)/fade,(len(samples)-i)/fade)*32767) for i,v in enumerate(samples)))
    out=io.BytesIO()
    with wave.open(out,'wb') as w:
        w.setnchannels(1);w.setsampwidth(2);w.setframerate(RATE);w.writeframes(pcm)
    return out.getvalue()

def store(out,name,author,sid,data,url):
    cooked=impact_pcm(decode(data)) if name in IMPACTS else loop_pcm(decode(data),name=='tyre')
    file=name+'.wav';(out/file).write_bytes(cooked)
    print('Recorded vehicle audio:',name,len(cooked),'bytes',flush=True)
    return {'name':name,'file':file,'author':author,'source':source_page(author,sid),
            'download':url,'license':'CC0-1.0','licenseUrl':LICENSE,
            'sha256':hashlib.sha256(cooked).hexdigest(),'bytes':len(cooked),
            'sourceSha256':hashlib.sha256(data).hexdigest(),'sampleRate':RATE,
            'changes':('mono, high-pass 32 Hz, bounded one-shot, peak normalization' if name in IMPACTS else 'mono, high-pass 32 Hz, trim/steady excerpt, loop overlap, RMS normalization')}

def pinned(out,name,spec):
    author,sid,file,sha=spec;url=MIRROR+file
    for attempt in range(3):
        try:
            data=fetch(url);break
        except OSError:
            if attempt==2:raise
            print('Retry recorded source:',name,attempt+1,flush=True)
    if hashlib.sha1(b'blob '+str(len(data)).encode()+b'\0'+data).hexdigest()!=sha:
        raise ValueError('Pinned recording mismatch: '+name)
    return store(out,name,author,sid,data,url)

def optional(out,name,author,sid):
    error='No public preview'
    # A transient CDN timeout on an impact otherwise aborts the whole
    # installation, even when both mandatory engine sounds are available.
    for attempt in range(3 if name in IMPACTS else 1):
        try:
            for url in preview_urls(author,sid):
                try:return store(out,name,author,sid,fetch(url),url)
                except Exception as e:error=str(e)[:160]
        except ValueError as e:
            error=str(e)[:160]
            break
        except Exception as e:error=str(e)[:160]
    print('Recorded source unavailable:',name,error,flush=True)
    return None

def main():
    out=Path(sys.argv[1]);out.mkdir(parents=True,exist_ok=True)
    assets=[pinned(out,name,spec) for name,spec in PINNED.items()]
    candidates=[(name,'GiocoSound',sid) for name,sid in BMW.items()]+[(name,*spec) for name,spec in {**EXTRA,**IMPACTS}.items()]
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        assets.extend(v for v in pool.map(lambda spec:optional(out,*spec),candidates) if v)
    # A half-populated RPM bank is never silently treated as a full bank.
    names={a['name'] for a in assets}
    missing=set(IMPACTS)-names
    if missing:raise RuntimeError('Required CC0 impact recordings unavailable: '+', '.join(sorted(missing)))
    banks=[p for p in ('inside','outside') if all(p+'-'+band in names for band in ('idle','low','mid','high'))]
    for p in ('inside','outside'):
        if p not in banks:
            for a in assets[:]:
                if a['name'].startswith(p+'-'):
                    (out/a['file']).unlink();assets.remove(a)
    manifest={'format':'vehicle-audio-v2','assets':assets,'completeBanks':banks,
              'fallback':'driving','required':['driving','tyre',*sorted(IMPACTS)]}
    (out/'manifest.json').write_text(json.dumps(manifest,indent=2))
    print('Vehicle audio: real driving and tyre recordings; complete RPM banks:',banks,
          '; optional family recordings:',[a['name'] for a in assets if a['name'] in EXTRA],flush=True)

def self_test():
    from unittest.mock import patch
    # A fixture tests only the PCM processor; it is never shipped as a motor.
    samples=[.2*math.sin(2*math.pi*123*i/RATE)+.05*math.sin(2*math.pi*876*i/RATE) for i in range(RATE)]
    raw=loop_pcm(samples)
    with wave.open(io.BytesIO(raw),'rb') as w:
        assert (w.getnchannels(),w.getsampwidth(),w.getframerate())==(1,2,RATE)
        n=w.getnframes();pcm=struct.unpack('<%dh'%n,w.readframes(n))
        assert .8<n/RATE<1 and max(abs(v) for v in pcm)<=28200
        assert abs(pcm[0]-pcm[-1])<6000
    for data in (b'',b'R',b'not an audio file'):
        try:decode(data)
        except ValueError:pass
        else:raise AssertionError('Invalid input accepted')
    page=b'<a href="https://creativecommons.org/publicdomain/zero/1.0/">CC0</a><audio src="//cdn.freesound.org/previews/401/401550_123-hq.ogg"></audio>'
    with patch(__name__+'.fetch',return_value=page):
        assert list(preview_urls('GiocoSound',401550))==['https://cdn.freesound.org/previews/401/401550_123-hq.ogg']
    with patch(__name__+'.fetch',return_value=b'<audio src="https://cdn.freesound.org/previews/401/401550_123-hq.ogg"></audio>'):
        try:list(preview_urls('GiocoSound',401550))
        except ValueError:pass
        else:raise AssertionError('Unverified license accepted')
    print('Recorded vehicle audio preparation, seam and source validation OK',flush=True)

if __name__=='__main__':
    if len(sys.argv)!=2:raise SystemExit('Usage: download_vehicle_audio.py --self-test|OUTPUT')
    if sys.argv[1]=='--self-test':self_test()
    else:main()
