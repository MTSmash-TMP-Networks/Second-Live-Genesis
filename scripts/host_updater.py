#!/usr/bin/env python3
"""Host-only updater. Fixed trusted repository, immutable checkout, image rollback.
Run through start.sh. Never install Docker privileges inside the web container.
"""
import argparse
import fcntl
import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import sys
import tempfile
import threading
import time
import uuid
from urllib.request import Request, urlopen

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from updater_api import atomic_json, SHA
from host_cleanup import cleanup_images

REPO = 'https://github.com/MTSmash-TMP-Networks/Second-Live-Genesis.git'
REF = 'refs/heads/main'
LABEL = 'org.opencontainers.image.revision'
BUSY = {'checking', 'downloading', 'building', 'switching', 'rollback'}
AGENT_VERSION = '0.8.0'
AUTO_INTERVAL = 300
CI_API = 'https://api.github.com/repos/MTSmash-TMP-Networks/Second-Live-Genesis/actions/workflows/game-checks.yml/runs'
HISTORY_LIMIT = 24
REQUIRED = ('Dockerfile', 'server.py', 'updater_api.py', 'web/index.html', 'scripts/host_updater.py', 'UPDATE_PROTOCOL')


class UpdateError(RuntimeError):
    pass


def public_error_summary(message, work):
    """Expose actionable, allowlisted diagnostics, never raw build/container logs.

    Those logs may contain credentials, user data or third-party output.
    """
    message=str(message)
    hints=[]
    for pattern in (
        r'Befehl fehlgeschlagen: (?:docker compose|docker run|docker inspect|git ls-remote|git -C|git init) \(Exit \d{1,4}\)',
        r'Zeitlimit bei (?:docker compose|docker run|git ls-remote|git -C)',
        r'Isolierter Starttest fehlgeschlagen',
        r'Falsches Docker-Image gestartet',
        r'Gestartete Revision stimmt nicht ueberein',
        r'Gebautes Image hat nicht die erwartete GitHub-Revision',
        r'Spielcontainer (?:exited|dead|restarting) \(Exit \d{1,4}\)',
        r'Rollback (?:fehlgeschlagen|nicht moeglich)',
        r'unhealthy',
    ):
        match=re.search(pattern,message)
        if match:hints.append(match.group(0))
    try:
        with (work/'build.log').open('rb') as log:
            log.seek(max(0,os.fstat(log.fileno()).st_size-64000))
            tail=log.read(64000).decode('utf8','replace')
        # Fixed test vocabulary only, not arbitrary assertion messages.
        for pattern in (
            r'(?:house-a|house-b|shop-a|shop-b) no verified open original door corridor',
            r'(?:ambulance|tow-truck) no safe emergency lamp mount',
            r'AssertionError(?: \[ERR_ASSERTION\])?',
            r'no space left on device',
            r'failed to solve',
            r'exit code: \d{1,4}',
        ):
            match=re.search(pattern,tail,re.I)
            if match:hints.append(match.group(0))
    except OSError:pass
    return ('; '.join(dict.fromkeys(hints)) or 'Auftrag fehlgeschlagen')[:350]+'. Vollstaendige Details: build.log / diagnostics.log / agent.log (Host).'


class HostUpdater:
    def __init__(self, root, project, runner=None):
        self.root = Path(root).resolve()
        if not re.fullmatch(r'[a-z0-9][a-z0-9_-]*', project):
            raise ValueError('Ungueltiger Compose-Projektname')
        self.project = project
        self.work = self.root / '.sl-update'
        self.status_file = self.work / 'status' / 'status.json'
        self.requests = self.work / 'requests'
        self.active = self.work / 'active.compose.json'
        self.transaction = self.work / 'transaction.json'
        self.previous = self.work / 'previous.compose.json'
        self.state = {'state': 'idle', 'message': 'Bereit. Auf Updates pruefen.', 'current': 'local', 'latest': None, 'agent_version': AGENT_VERSION}
        self.lock = threading.RLock()
        self.run = runner or self._run
        self.work.mkdir(mode=0o700, exist_ok=True)
        (self.work / 'releases').mkdir(mode=0o700, exist_ok=True)
        (self.work / 'status').mkdir(mode=0o755, exist_ok=True)
        self.requests.mkdir(mode=0o777, exist_ok=True)
        self.auto_file=self.work/'auto-settings.json'
        self.history_file=self.work/'update-history.json'
        self.trigger='host'
        self.next_auto=0.
        self.history=[]
        try:
            with self.history_file.open('rb') as f: entries=json.loads(f.read(32769))
            if isinstance(entries,list):
                self.history=[e for e in entries[-HISTORY_LIMIT:] if isinstance(e,dict) and set(e)=={'at','phase','source','revision','message'} and isinstance(e.get('message'),str) and len(e['message'])<=500]
        except (OSError,ValueError,TypeError):pass
        try:
            with self.auto_file.open('rb') as f: settings=json.loads(f.read(4097))
            if not isinstance(settings,dict) or type(settings.get('enabled')) is not bool:raise ValueError('settings')
            blocked=settings.get('blocked')
            if blocked is not None and (not isinstance(blocked,str) or not SHA.fullmatch(blocked)):raise ValueError('blocked')
            self.settings={'enabled':settings['enabled'],'blocked':blocked}
        except FileNotFoundError:self.settings={'enabled':True,'blocked':None}
        except (OSError,ValueError,TypeError):self.settings={'enabled':False,'blocked':None}
        self.state.update(auto={'enabled':self.settings['enabled'],'interval':AUTO_INTERVAL,'status':'Bereit' if self.settings['enabled'] else 'Deaktiviert','blocked_revision':self.settings['blocked'],'last_check':None,'next_check':None,'ci_run':None},history=self.history)

    def _run(self, args, *, timeout=90, stream=False):
        env = dict(os.environ)
        for k in ('SECOND_LIVE_HOST','SECOND_LIVE_PORT','SECOND_LIVE_TOKEN','SECOND_LIVE_UPDATE_ADMIN_TOKEN','SECOND_LIVE_UPDATE_ADMIN_EMAIL','SECOND_LIVE_TLS_HOST','SECOND_LIVE_HTTPS','SECOND_LIVE_REVISION'):
            env.pop(k, None)
        env['GIT_TERMINAL_PROMPT'] = '0'
        logpath = self.work / 'build.log'
        command = ' '.join(args[:2])
        try:
            if stream:
                with logpath.open('ab') as log:
                    log.write(('\n--- '+command+' ---\n').encode()); log.flush()
                    result = subprocess.run(args, cwd=self.root, env=env, stdout=log, stderr=subprocess.STDOUT, timeout=timeout)
            else:
                result = subprocess.run(args, cwd=self.root, env=env, capture_output=True, text=True, timeout=timeout)
        except subprocess.TimeoutExpired as exc:
            with logpath.open('a') as log: log.write('\nZeitlimit: '+command+'\n')
            raise UpdateError('Zeitlimit bei '+command) from exc
        if result.returncode:
            with logpath.open('a') as log:
                log.write('\nFehler: '+command+' (Exit '+str(result.returncode)+')\n')
                if not stream: log.write((result.stderr or '')[-16000:]+'\n')
            raise UpdateError('Befehl fehlgeschlagen: '+command+' (Exit '+str(result.returncode)+')')
        return '' if stream else result.stdout.strip()

    def compose(self, *args, override=None, timeout=90, stream=False):
        cmd = ['docker','compose','--project-directory',str(self.root),'--project-name',self.project,'--env-file',str(self.root/'.env'),'-f',str(self.root/'compose.yaml')]
        # Only the game service is updated. HTTPS proxy is not recreated.
        file = override if override is not None else self.active if self.active.exists() else None
        if file:
            cmd += ['-f',str(file)]
        return self.run(cmd+list(args), timeout=timeout, stream=stream)

    def append_history(self,phase,message,revision=None):
        # Called under the existing RLock. Do not copy raw Docker logs into
        # the bridge; this journal is read-only to the game container.
        event={'at':time.time(),'phase':phase,'source':self.trigger,
               'revision':revision if isinstance(revision,str) and SHA.fullmatch(revision) else None,
               'message':str(message)[:500]}
        last=self.history[-1] if self.history else None
        if last and all(last[k]==event[k] for k in ('phase','source','revision','message')):return
        self.history.append(event);del self.history[:-HISTORY_LIMIT]
        try:atomic_json(self.history_file,self.history)
        except OSError:pass  # Journaling must not prevent a rollback.
 
    def publish(self, **updates):
        with self.lock:
            before=(self.state.get('state'),self.state.get('message'),self.state.get('latest'))
            self.state.update(updates)
            after=(self.state.get('state'),self.state.get('message'),self.state.get('latest'))
            if updates and before!=after and after[0] in ('checking','available','downloading','building','switching','rollback','success','error','rolled_back'):
                phase=after[0]
                message=public_error_summary(after[1],self.work) if phase in ('error','rolled_back','rollback') else str(after[1])[:500]
                self.append_history(phase,message,after[2])
            self.state['history']=self.history
            self.state['heartbeat'] = time.time()
            atomic_json(self.status_file, self.state, 0o644)

    def auto_status(self,status,*,revision=None,log=False,**fields):
        with self.lock:
            a=dict(self.state['auto'])
            changed=(a.get('status')!=status or a.get('revision')!=revision)
            a.update(fields,enabled=self.settings['enabled'],blocked_revision=self.settings['blocked'],status=status,revision=revision)
            if log and changed:self.append_history('auto',status,revision)
            self.publish(auto=a)

    def save_auto(self,**changes):
        settings={**self.settings,**changes}
        # Persist an attempted revision before building it. Even after an
        # agent crash, it cannot enter an endless automatic rebuild loop.
        atomic_json(self.auto_file,settings)
        self.settings=settings

    def toggle_auto(self,enabled):
        self.save_auto(enabled=enabled)
        self.next_auto=0. if enabled else time.monotonic()+AUTO_INTERVAL
        self.auto_status('Automatische Updates aktiviert' if enabled else 'Automatische Updates deaktiviert',log=True,next_check=time.time() if enabled else None)

    def ci_result(self,sha):
        if not SHA.fullmatch(sha):raise UpdateError('Ungueltige CI-Revision')
        url=CI_API+'?head_sha='+sha+'&event=push&branch=main&per_page=5'
        request=Request(url,headers={'Accept':'application/vnd.github+json','User-Agent':'Second-Live-Host-Updater/'+AGENT_VERSION,'X-GitHub-Api-Version':'2022-11-28'})
        with urlopen(request,timeout=15) as response:
            data=json.loads(response.read(2*1024*1024))
        runs=[r for r in data.get('workflow_runs',[]) if isinstance(r,dict) and r.get('head_sha')==sha and r.get('head_branch')=='main' and r.get('event')=='push' and type(r.get('id')) is int]
        if not runs:return 'pending',None
        run=max(runs,key=lambda r:r['id'])
        if run.get('status')!='completed':return 'pending',run['id']
        return ('success' if run.get('conclusion')=='success' else 'failed'),run['id']

    def auto_tick(self,now=None):
        # Called only by the host agent under the operation lock and never
        # while handling a manual request or recovering a transaction.
        now=time.monotonic() if now is None else now
        if not self.settings['enabled'] or self.transaction.exists() or self.state.get('state') in BUSY or now<self.next_auto:return
        self.next_auto=now+AUTO_INTERVAL
        stamp=time.time()
        self.trigger='automatic'
        latest=None
        try:
            # revision() requires a running game container. An intentional
            # stop never causes an automatic resurrection of the instance.
            current=self.revision()
            latest=self.remote_head()
            if current==latest:
                self.auto_status('Aktuell; kein neues Update',last_check=stamp,next_check=stamp+AUTO_INTERVAL,ci_run=None)
                return
            if latest==self.settings['blocked']:
                self.auto_status('Revision nach fehlgeschlagenem oder unterbrochenem Versuch gesperrt; manuelle Wiederholung moeglich',revision=latest,log=True,last_check=stamp,next_check=stamp+AUTO_INTERVAL)
                return
            result,run=self.ci_result(latest)
            fields={'last_check':stamp,'next_check':stamp+AUTO_INTERVAL,'ci_run':run}
            if result!='success':
                self.auto_status('GitHub-Tests noch nicht erfolgreich; kein automatischer Wechsel' if result=='pending' else 'GitHub-Tests fehlgeschlagen; Update nicht installiert',revision=latest,log=True,**fields)
                return
            self.save_auto(blocked=latest)
            self.auto_status('GitHub-Tests bestanden; automatisches Update startet',revision=latest,log=True,**fields)
            self.publish(state='available',current=current,latest=latest,message='Gepruefter GitHub-Stand verfuegbar.')
            self.install(latest)
            if self.state.get('state')=='success' and self.state.get('current')==latest:
                self.save_auto(blocked=None)
                self.auto_status('Automatisches Update erfolgreich installiert',revision=latest,log=True,**fields)
            elif self.state.get('state') in ('error','rolled_back'):
                self.auto_status('Automatisches Update fehlgeschlagen; keine automatische Wiederholung dieser Revision',revision=latest,log=True,**fields)
            else:
                self.auto_status('GitHub-Stand hat sich geaendert; naechste Pruefung abwarten',revision=latest,log=True,**fields)
        except Exception as exc:
            # The existing install/rollback logic owns the actual switch.
            # Network/API errors fail closed, and do not erase prior logs.
            print('Automatische Update-Pruefung:',type(exc).__name__,str(exc),flush=True)
            if latest and self.settings.get('blocked')==latest:
                self.publish(state='error',message=public_error_summary(exc,self.work))
            self.auto_status('Automatische Pruefung/Installation fehlgeschlagen: '+type(exc).__name__,revision=latest,log=True,last_check=stamp,next_check=stamp+AUTO_INTERVAL)
        finally:self.trigger='host'

    def container(self, override=None, include_stopped=False):
        args = ['ps'] + (['-a'] if include_stopped else []) + ['-q','second-live']
        cid = self.compose(*args, override=override)
        if not re.fullmatch(r'[a-f0-9]{12,64}', cid):
            raise UpdateError('Spielcontainer nicht eindeutig gefunden')
        return cid

    def revision(self):
        rev = self.run(['docker','inspect','--format','{{ index .Config.Labels "'+LABEL+'" }}',self.container()])
        return rev if SHA.fullmatch(rev) else 'local'

    def image_info(self, image):
        raw = self.run(['docker','image','inspect','--format','{{json .Id}}\t{{json .Config.Labels}}',image])
        try:
            iid, labels = raw.split('\t',1)
            iid, labels = json.loads(iid), json.loads(labels) or {}
        except (TypeError, ValueError) as exc:
            raise UpdateError('Docker-Image-Metadaten ungueltig') from exc
        if not isinstance(iid,str) or not re.fullmatch(r'sha256:[a-f0-9]{64}',iid) or not isinstance(labels,dict):
            raise UpdateError('Docker-Image-ID nicht eindeutig')
        rev = labels.get(LABEL,'')
        return iid, rev if isinstance(rev,str) and SHA.fullmatch(rev) else 'local'

    def preflight(self, iid, sha):
        # No host bind mounts, production volumes, tokens, or published ports.
        # Use a fresh temporary data directory inside the candidate container.
        probe = 'sl-probe-'+self.project+'-'+uuid.uuid4().hex[:10]
        code = """import json, subprocess, sys, time, urllib.request
p = subprocess.Popen([sys.executable, 'server.py'])
try:
    until = time.monotonic()+25
    while time.monotonic() < until:
        if p.poll() is not None: raise RuntimeError('Server beendet: '+str(p.returncode))
        try:
            with urllib.request.urlopen('http://127.0.0.1:8765/api/health',timeout=2) as r: h=json.load(r)
        except (OSError, ValueError):
            time.sleep(.5); continue
        if h.get('ok') is True and h.get('graphics_assets') is True and h.get('revision') == sys.argv[1]:
            print('Preflight: Server, Assets und Revision OK',flush=True); break
        raise RuntimeError('Preflight: Healthcheck oder Revision ungueltig')
    else: raise RuntimeError('Preflight: Server nicht erreichbar')
finally:
    if p.poll() is None:
        p.terminate()
        try: p.wait(timeout=3)
        except subprocess.TimeoutExpired: p.kill(); p.wait()
"""
        try:
            self.run(['docker','run','--rm','--name',probe,'--pull','never','--network','none','--cap-drop','ALL','--security-opt','no-new-privileges:true','-e','SECOND_LIVE_BIND=127.0.0.1','-e','SECOND_LIVE_DATA_DIR=/tmp/second-live-preflight','--entrypoint','python',iid,'-c',code,sha],timeout=65,stream=True)
        except Exception as exc:
            # If the client timed out, Docker may have left its probe running.
            try: self.run(['docker','rm','-f','-v',probe],timeout=20)
            except Exception: pass
            raise UpdateError('Isolierter Starttest fehlgeschlagen; altes Spiel bleibt aktiv') from exc

    def start_and_verify(self, override, expected_id, expected_revision):
        # Decouple Compose's CLI wait from application verification. Inspect the
        # exact container even if it exited; do not equate a running PID to health.
        self.compose('up','-d','--no-build','--pull','never','--force-recreate','--no-deps','second-live',override=override,timeout=120,stream=True)
        self.wait_healthy(override,expected_id,expected_revision)

    def wait_healthy(self, override, expected_id, expected_revision, timeout=180):
        deadline = time.monotonic()+timeout
        last = 'Containerstatus nicht verfuegbar'
        while time.monotonic() < deadline:
            cid = self.container(override,include_stopped=True)
            iid = self.run(['docker','inspect','--format','{{.Image}}',cid])
            if iid != expected_id: raise UpdateError('Falsches Docker-Image gestartet')
            rev = self.run(['docker','inspect','--format','{{ index .Config.Labels "'+LABEL+'" }}',cid])
            rev = rev if SHA.fullmatch(rev) else 'local'
            if rev != expected_revision: raise UpdateError('Gestartete Revision stimmt nicht ueberein')
            raw = self.run(['docker','inspect','--format','{{json .State}}',cid])
            try: state = json.loads(raw)
            except ValueError as exc: raise UpdateError('Docker-Status ungueltig') from exc
            status = state.get('Status','unknown')
            health = (state.get('Health') or {}).get('Status','missing')
            last = 'Container: '+str(status)+' / Healthcheck: '+str(health)
            if status == 'running' and health == 'healthy': return
            if status in ('exited','dead','restarting','removing'):
                raise UpdateError('Spielcontainer '+status+' (Exit '+str(state.get('ExitCode','?'))+')')
            if health in ('unhealthy','missing'): raise UpdateError(last)
            time.sleep(2)
        raise UpdateError('Zeitlimit beim Containerstart. '+last)

    def diagnose(self, override, phase, exc, inspect_container=True):
        # Collect diagnostics before the candidate container is removed. These
        # stay on the host; only fixed/sanitized summaries go to the web UI.
        lines = ['\n--- '+phase+' ---',type(exc).__name__+': '+str(exc)]
        try:
            if not inspect_container:
                lines.append('Kein Containerwechsel erfolgt; Details in build.log.')
            else:
                self.collect_container_diagnostics(override,lines)
        except Exception as error: lines.append('Containerdiagnose: '+str(error))
        try:
            with (self.work/'diagnostics.log').open('a') as f: f.write('\n'.join(lines)+'\n')
        except OSError: pass  # Diagnostic failure must never prevent rollback.
        print('Updater '+phase+': '+str(exc),flush=True)

    def collect_container_diagnostics(self,override,lines):
        cid = self.container(override,include_stopped=True)
        lines.append('Container: '+cid)
        for title,args in [('Docker-State',['docker','inspect','--format','{{json .State}}',cid]),('Docker-Logs',['docker','logs','--tail','100',cid])]:
            try:
                if title == 'Docker-Logs':
                    self.run(args,timeout=20,stream=True)
                else: lines.append(title+': '+self.run(args,timeout=20))
            except Exception as error: lines.append(title+': '+str(error))

    def remote_head(self):
        output = self.run(['git','ls-remote','--exit-code',REPO,REF])
        fields = output.split()
        if len(fields) != 2 or not SHA.fullmatch(fields[0]) or fields[1] != REF:
            raise UpdateError('GitHub lieferte keinen eindeutigen main-Commit')
        return fields[0]

    def check(self):
        self.publish(state='checking', message='GitHub main wird geprueft...', latest=None)
        current = self.revision()
        latest = self.remote_head()
        self.publish(current=current, latest=latest, state='idle' if current==latest else 'available', message='Bereits auf aktuellem GitHub-Stand.' if current==latest else 'Neuer GitHub-Stand verfuegbar.')

    def checkout(self, sha):
        folder = self.work / 'releases' / sha
        if self.active.exists() and json.loads(self.active.read_text())['services']['second-live'].get('build',{}).get('context') == str(folder):
            raise UpdateError('Aktiver Quellcode darf nicht ersetzt werden')
        if folder.exists():
            # Never build from a mutable or preexisting checkout without verification.
            if folder.is_symlink(): raise UpdateError('Ungueltiger Release-Pfad')
            shutil.rmtree(folder)
        with tempfile.TemporaryDirectory(prefix='.download-', dir=self.work/'releases') as tmp:
            dest = Path(tmp)/'source'
            self.run(['git','-c','core.hooksPath=/dev/null','init','--quiet',str(dest)])
            self.run(['git','-C',str(dest),'-c','core.hooksPath=/dev/null','fetch','--depth=1','--no-tags',REPO,sha],timeout=300,stream=True)
            actual = self.run(['git','-C',str(dest),'rev-parse','FETCH_HEAD'])
            if actual != sha: raise UpdateError('Commit stimmt nicht mit der Update-Auswahl ueberein')
            self.run(['git','-C',str(dest),'-c','core.hooksPath=/dev/null','checkout','--detach','--quiet',sha],timeout=120,stream=True)
            if not all((dest/p).is_file() for p in REQUIRED) or (dest/'UPDATE_PROTOCOL').read_text().strip() != '1':
                raise UpdateError('GitHub-Stand enthaelt kein kompatibles komplettes Spielprojekt')
            # Credentials and player data must never be included in a build checkout.
            if (dest/'.env').exists() or (dest/'data').exists():
                raise UpdateError('Release enthaelt lokale Daten oder Konfiguration')
            shutil.rmtree(dest/'.git')
            # Preserve optional local art files without exposing them in GitHub.
            for name in ('pistol.png','rifle.jpg'):
                art = self.root/'optional-photos'/name
                if art.is_file() and not art.is_symlink() and art.stat().st_size <= 16*1024*1024:
                    (dest/'optional-photos').mkdir(exist_ok=True)
                    shutil.copyfile(art,dest/'optional-photos'/name)
            # Preserve explicitly named, locally installed village models (CC0/custom).
            for name in ('house-a.glb','house-b.glb','shop-a.glb','shop-b.glb'):
                art = self.root/'optional-village'/name
                if art.is_file() and not art.is_symlink() and 0 < art.stat().st_size <= 32*1024*1024:
                    (dest/'optional-village').mkdir(exist_ok=True)
                    shutil.copyfile(art,dest/'optional-village'/name)
            # Local licensed city/service overrides survive regular updates.
            for name in ('manifest.json','house-a.glb','house-b.glb','shop-a.glb','shop-b.glb','fuel.glb','workshop.glb','hospital.glb','ambulance.glb','tow-truck.glb','traffic-light.glb','street-lamp.glb'):
                art = self.root/'optional-city-models'/name
                limit = 64*1024 if name=='manifest.json' else 12*1024*1024
                if art.is_file() and not art.is_symlink() and 0 < art.stat().st_size <= limit:
                    (dest/'optional-city-models').mkdir(exist_ok=True)
                    shutil.copyfile(art,dest/'optional-city-models'/name)
            # Optional premium car and humanoid packs are local input data,
            # not tracked source. Copy only fixed filenames and bounded sizes.
            for name,limit in [('optional-vehicles/Second-Live-Premium-Vehicles.zip',64*1024*1024),
                               ('optional-npcs/manifest.json',64*1024),
                               *((f'optional-npcs/npc-{i:02d}.glb',16*1024*1024) for i in range(1,21))]:
                art=self.root/name
                if art.is_file() and not art.is_symlink() and 0<art.stat().st_size<=limit:
                    (dest/name).parent.mkdir(parents=True,exist_ok=True)
                    shutil.copyfile(art,dest/name)
            dest.rename(folder)
        return folder

    def override(self, name, image, revision=None, source=None):
        service = {'image': image}
        if source is not None:
            service['build'] = {'context':str(source),'args':{'SECOND_LIVE_REVISION':revision}}
        path = self.work / name
        atomic_json(path, {'services':{'second-live':service}})
        return path

    def install(self, sha):
        if self.transaction.exists():
            raise UpdateError('Vorheriger Wechsel muss auf dem Host wiederhergestellt werden')
        if not SHA.fullmatch(sha or '') or self.state.get('state') != 'available' or self.state.get('latest') != sha:
            raise UpdateError('Zuerst auf Updates pruefen')
        if self.remote_head() != sha:
            self.check(); return
        current = self.revision()
        if current == sha:
            self.publish(state='idle',current=current,message='Bereits installiert.'); return
        old_id = self.run(['docker','inspect','--format','{{.Image}}',self.container()])
        if not re.fullmatch(r'sha256:[a-f0-9]{64}', old_id):
            raise UpdateError('Aktuelles Docker-Image nicht eindeutig ermittelbar')
        for name in ('build','diagnostics'):
            path=self.work/(name+'.log')
            if path.is_file(): shutil.copyfile(path,self.work/(name+'.previous.log'))
            path.write_text('')
        self.publish(state='downloading',current=current,message='GitHub-Commit wird geladen...')
        source = self.checkout(sha)
        image = 'second-live-update-' + self.project + ':' + sha
        candidate = self.override('candidate.compose.json', image, sha, source)
        self.publish(state='building', message='Neues Docker-Image wird gebaut. Altes Spiel bleibt online.')
        try:
            self.compose('build','second-live',override=candidate,timeout=3600,stream=True)
            new_id, new_revision = self.image_info(image)
            if new_revision != sha: raise UpdateError('Gebautes Image hat nicht die erwartete GitHub-Revision')
            self.publish(message='Isolierter Starttest des neuen Images. Altes Spiel bleibt online.')
            self.preflight(new_id,sha)
        except Exception as exc:
            self.diagnose(candidate,'Build/Starttest vor Wechsel',exc,inspect_container=False)
            self.publish(state='error',message=str(exc)+'; bisheriges Spiel bleibt aktiv. Details in .sl-update/build.log und diagnostics.log.')
            return
        old_tag = 'second-live-update-' + self.project + ':rollback-' + old_id[-12:]
        self.run(['docker','image','tag',old_id,old_tag])
        rollback = self.override('rollback.compose.json', old_tag)
        if self.active.exists(): shutil.copyfile(self.active,self.previous)
        else: self.previous.unlink(missing_ok=True)
        atomic_json(self.transaction, {'project':self.project,'old':current,'old_id':old_id,'new':sha})
        self.publish(state='switching',message='Neuer Spielcontainer startet; Verbindung kurz unterbrochen.')
        try:
            self.start_and_verify(candidate,new_id,sha)
            os.replace(candidate,self.active)
        except Exception as exc:
            self.diagnose(candidate,'Containerwechsel',exc)
            reason = str(exc) if isinstance(exc,UpdateError) else type(exc).__name__
            self.publish(state='rollback',message='Neustart fehlgeschlagen: '+reason+'. Vorheriges Image wird wiederhergestellt.')
            try:
                self.start_and_verify(rollback,old_id,current)
            except Exception as rollback_error:
                self.diagnose(rollback,'Rollback',rollback_error)
                self.publish(state='error',message='Rollback fehlgeschlagen: '+str(rollback_error)+'. Docker-Host pruefen (diagnostics.log / build.log).')
                return
            self.restore_previous()
            self.publish(state='rolled_back',current=current,message='Update fehlgeschlagen: '+reason+'. Vorheriges Image wieder gestartet. Details in .sl-update/diagnostics.log und build.log.')
            return
        self.transaction.unlink(missing_ok=True)
        self.previous.unlink(missing_ok=True)
        self.publish(state='success',current=sha,latest=sha,message='Update erfolgreich installiert. Spiel neu laden.')
        # The new and rollback images are committed. Cleanup is best-effort and
        # cannot turn an otherwise successful update into a rollback.
        try:
            removed,warnings=cleanup_images(self.root,self.project,self.run)
            print(f'Image-Bereinigung: {len(removed)} alte Tags entfernt',flush=True)
            for warning in warnings: print('Image-Bereinigung:',warning,flush=True)
        except Exception as exc:
            print('Image-Bereinigung uebersprungen:',exc,flush=True)

    def restore_previous(self):
        if self.previous.exists(): os.replace(self.previous,self.active)
        else: self.active.unlink(missing_ok=True)
        self.transaction.unlink(missing_ok=True)

    def recover(self):
        # Conservative crash recovery: keep previous image/data. A fresh check
        # can retry the interrupted update. Never rebuild during recovery.
        if not self.transaction.exists(): return
        journal=json.loads(self.transaction.read_text())
        if journal.get('project') != self.project: raise UpdateError('Update-Journal gehoert zu anderem Compose-Projekt')
        rollback=self.work/'rollback.compose.json'
        if not rollback.is_file(): raise UpdateError('Rollback-Konfiguration fehlt')
        config=json.loads(rollback.read_text())['services']['second-live']
        old_id, old_revision=self.image_info(config['image'])
        if old_revision != journal['old'] or (journal.get('old_id') and old_id != journal['old_id']):
            raise UpdateError('Rollback-Image stimmt nicht mit Wechsel-Journal ueberein')
        self.publish(state='rollback',message='Unterbrochenes Update wird zurueckgerollt.')
        try:
            # A prior restore may have started the correct image before the agent
            # stopped. Do not repeatedly recreate an already healthy old server.
            try: self.wait_healthy(rollback,old_id,old_revision,timeout=8)
            except Exception: self.start_and_verify(rollback,old_id,old_revision)
        except Exception as exc:
            self.diagnose(rollback,'Wiederherstellung',exc); raise
        self.restore_previous()
        self.publish(state='rolled_back',current=journal['old'],message='Vorherige Version wiederhergestellt.')

    def process(self):
        request = self.requests/'request.json'
        try:
            fd = os.open(request,os.O_RDONLY|os.O_NONBLOCK|os.O_NOFOLLOW)
        except FileNotFoundError:
            return
        except OSError:
            try: request.unlink(missing_ok=True)
            except OSError: pass
            return
        data=None
        self.trigger='manual'
        try:
            with os.fdopen(fd,'rb') as f:
                if not stat.S_ISREG(os.fstat(f.fileno()).st_mode):
                    raise ValueError('Dateityp')
                data = json.loads(f.read(4097))
            if not isinstance(data,dict) or set(data) != {'action','revision'}:
                raise ValueError('Auftrag')
            # Keep queue file until busy state is published to close the enqueue race.
            if data['action']=='check' and data['revision'] is None:
                self.check()
            elif data['action']=='install' and isinstance(data['revision'],str) and SHA.fullmatch(data['revision']):
                self.install(data['revision'])
            elif data['action'] in ('auto_enable','auto_disable') and data['revision'] is None:
                self.toggle_auto(data['action']=='auto_enable')
            else:
                raise ValueError('Auftrag')
        except Exception as exc:
            print('Update fehlgeschlagen:', type(exc).__name__, str(exc),flush=True)
            self.publish(state='error',message='Update-Auftrag fehlgeschlagen: '+(str(exc) if isinstance(exc,UpdateError) else type(exc).__name__)+'. Details in .sl-update/agent.log und build.log.')
        finally:
            if isinstance(data,dict) and data.get('action')=='install' and isinstance(data.get('revision'),str) and SHA.fullmatch(data['revision']):
                try:
                    if self.state.get('state') in ('error','rolled_back'):
                        self.save_auto(blocked=data['revision'])
                        self.auto_status('Fehlgeschlagene Revision wird nicht automatisch wiederholt',revision=data['revision'],log=True)
                    elif self.state.get('state')=='success':
                        self.save_auto(blocked=None)
                        self.auto_status('Manuelles Update erfolgreich',revision=data['revision'],log=True)
                except OSError:pass
            self.trigger='host'
            try: request.unlink(missing_ok=True)
            except OSError: pass

    def serve(self):
        with (self.work/'agent.lock').open('a') as lock:
            try: fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
            except BlockingIOError: return
            try: self.state['current']=self.revision()
            except Exception: pass
            self.publish()
            def heartbeat():
                while True:
                    time.sleep(5)
                    self.publish()
            threading.Thread(target=heartbeat,daemon=True).start()
            while True:
                with (self.work/'operation.lock').open('a') as op:
                    try: fcntl.flock(op,fcntl.LOCK_EX|fcntl.LOCK_NB)
                    except BlockingIOError: pass
                    else:
                        if self.transaction.exists():
                            try: self.recover()
                            except Exception as exc:
                                print('Wiederherstellung fehlgeschlagen:',exc,flush=True)
                                self.publish(state='error',message='Rollback nicht moeglich. Docker-Host pruefen.')
                                time.sleep(15)
                        elif (self.requests/'request.json').exists():self.process()
                        else:self.auto_tick()
                time.sleep(2)


if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--root',required=True);p.add_argument('--project',required=True)
    a=p.parse_args();HostUpdater(a.root,a.project).serve()
