// Independent of WebGL: a valid admin account can recover a failed renderer.
const $=id=>document.getElementById(id);
const panel=$('updater'),check=$('update-check'),install=$('update-install'),reload=$('update-reload');
const openers=[$('update-open-welcome'),$('update-open-phone')];
const autoToggle=$('update-auto-toggle'),autoInfo=$('update-auto-info'),log=$('update-log');
let autoEnabled=null,nativeMode=false;
let timer=null,latest=null,pending=null,busy=false,pollActive=false,epoch=0,accessEpoch=0,allowed=false;
const activeStates=new Set(['queued','checking','downloading','building','switching','rollback']);
const labels={idle:'Bereit / aktuell',available:'Update verfügbar',queued:'Auftrag eingereiht',checking:'GitHub wird geprüft',downloading:'Quellcode wird geladen',building:'Docker-Image wird gebaut',switching:'Container wird aktualisiert',rollback:'Vorheriges Image wird gestartet',rolled_back:'Vorherige Version wiederhergestellt',success:'Update installiert',error:'Update fehlgeschlagen',offline:'Host-Updater nicht erreichbar',disabled:'Nicht eingerichtet'};
const api=async(path,body)=>{
  const token=$('token').value||sessionStorage.getItem('second_live_token')||'';
  const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),8000);
  try{
    const res=await fetch(path,{cache:'no-store',credentials:'same-origin',signal:controller.signal,headers:{...(token?{'X-SecondLive-Token':token}:{}),'Content-Type':'application/json'},...(body?{method:'POST',body:JSON.stringify(body)}:{})});
    const data=await res.json();if(!res.ok){const e=Error(data.error||`HTTP ${res.status}`);e.status=res.status;throw e;}return data;
  }finally{clearTimeout(timeout);}
};
function showHistory(data){
  if(!Array.isArray(data.history))return;
  log.textContent=data.history.length?data.history.slice().reverse().map(e=>{
    const stamp=Number.isFinite(e.at)?new Date(e.at*1000).toLocaleString('de-DE'):'–';
    const source={automatic:'Automatisch',manual:'Manuell',host:'Host'}[e.source]||'Host';
    return stamp+' · '+source+' · '+(labels[e.phase]||e.phase)+(e.revision?' · '+e.revision.slice(0,12):'')+'\n'+e.message;
  }).join('\n\n'):'Noch keine protokollierten Update-Ereignisse.';
}
function show(data){
  if(data.mode)nativeMode=data.mode==='native';
  latest=data.latest||null;
  const state=data.state||'offline';busy=activeStates.has(state);
  $('update-phase').textContent=(nativeMode?{building:'Native Runtime wird gebaut',switching:'Nativer Dienst wird aktualisiert',rollback:'Vorherige Runtime wird wiederhergestellt'}[state]:null)||labels[state]||state;
  $('update-message').textContent=data.message||'';
  $('update-current').textContent=data.current==='local'?'Lokaler Build':(data.current||'–');
  $('update-latest').textContent=latest||'–';
  check.disabled=!allowed||busy||['offline','disabled'].includes(state);
  install.disabled=!allowed||busy||state!=='available'||!latest;
  reload.hidden=state!=='success';
  autoToggle.hidden=nativeMode;
  if(nativeMode){autoEnabled=null;autoInfo.textContent='Manuelle Updates aus GitHub main (nativer Debian-Dienst).';}
  else if(data.auto&&typeof data.auto.enabled==='boolean'){
    autoEnabled=data.auto.enabled;
    autoToggle.textContent=autoEnabled?'Automatische Updates ausschalten':'Automatische Updates einschalten';
    const next=data.auto.next_check?new Date(data.auto.next_check*1000).toLocaleTimeString('de-DE'):null;
    autoInfo.textContent=(autoEnabled?'Aktiv':'Deaktiviert')+' · '+(data.auto.status||'Bereit')+(autoEnabled&&next?' · Nächste Prüfung: '+next:'');
  }else if(state!=='queued'){
    autoEnabled=null;autoInfo.textContent='Der Host-Agent muss einmalig aktualisiert werden (siehe README).';autoToggle.textContent='Automatische Updates';
  }
  autoToggle.disabled=!allowed||busy||autoEnabled===null||['offline','disabled'].includes(state);
  showHistory(data);
  if(state==='success'&&pending===data.current){pending=null;$('update-message').textContent='Update erfolgreich. Mit „Spiel neu laden“ wechselst du zur neuen Version.';}
  if(['error','rolled_back'].includes(state))pending=null;
}
function close(){
  panel.hidden=true;latest=null;busy=false;epoch++;
  if(timer!==null){clearInterval(timer);timer=null;}
  check.disabled=install.disabled=autoToggle.disabled=true;reload.hidden=true;autoEnabled=null;log.textContent='';autoInfo.textContent='Status wird abgerufen.';
  $('update-current').textContent=$('update-latest').textContent='–';
  $('update-phase').textContent='Systemstatus';$('update-message').textContent='Status wird abgerufen.';
}
function setAccess(on){
  allowed=on===true;
  for(const button of openers)button.hidden=!allowed;
  if(!allowed){pending=null;close();}
}
async function refreshAccess(){
  const id=++accessEpoch;
  // Never trust a nickname, browser event or locally stored role.
  try{const data=await api('/api/update/status');if(id!==accessEpoch)return;setAccess(true);if(!panel.hidden)show(data);}
  catch(e){if(id!==accessEpoch)return;if(e.status===401||e.status===403||!allowed)setAccess(false);}
}
async function poll(){
  if(!allowed||panel.hidden||pollActive)return;
  pollActive=true;const currentEpoch=epoch;
  try{const data=await api('/api/update/status');if(!panel.hidden&&epoch===currentEpoch)show(data);}
  catch(e){
    if(!panel.hidden&&epoch===currentEpoch){
      if(e.status===401||e.status===403){accessEpoch++;setAccess(false);return;}
      $('update-phase').textContent='Verbindung';$('update-message').textContent=pending?'Spielserver startet neu oder ist vorübergehend nicht erreichbar. Status wird erneut abgerufen.':e.message;
      install.disabled=check.disabled=autoToggle.disabled=true;
    }
  }finally{pollActive=false;}
}
async function submit(body){
  if(!allowed||panel.hidden||busy)return;
  busy=true;check.disabled=install.disabled=autoToggle.disabled=true;const currentEpoch=++epoch;
  if(body.action==='install')pending=body.revision;
  try{await api('/api/update',body);if(currentEpoch===epoch&&!panel.hidden)show({state:'queued',latest,message:'Auftrag an den Host-Updater gesendet.'});}
  catch(e){
    if(currentEpoch!==epoch)return;
    if(e.status===401||e.status===403){accessEpoch++;setAccess(false);return;}
    pending=null;busy=false;$('update-message').textContent=e.message;
  }finally{await poll();}
}
function open(){if(!allowed)return;document.exitPointerLock?.();panel.hidden=false;check.disabled=install.disabled=true;if(timer===null)timer=setInterval(poll,2000);poll();}
for(const button of openers)button.addEventListener('click',open);
$('update-close').addEventListener('click',close);
check.addEventListener('click',()=>submit({action:'check'}));
install.addEventListener('click',()=>{if(latest&&confirm('Server-Update installieren? Das Spiel wird nach dem Build kurz neu gestartet.'))submit({action:'install',revision:latest});});
autoToggle.addEventListener('click',()=>{if(autoEnabled!==null&&!autoToggle.disabled){if(!autoEnabled&&!confirm('Automatische Updates aktivieren? Der Host-Agent 0.8.1 installiert neue main-Stände ohne GitHub-Testfreigabe. Der Server kann dabei kurz neu starten.'))return;submit({action:autoEnabled?'auto_disable':'auto_enable'});}});
reload.addEventListener('click',()=>location.reload());
window.addEventListener('sl-account-change',()=>{accessEpoch++;setAccess(false);refreshAccess();});
window.addEventListener('focus',refreshAccess);
$('token').addEventListener('change',refreshAccess);
refreshAccess();

