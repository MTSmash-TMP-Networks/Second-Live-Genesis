import {prepareAssetCache} from './asset-cache.js';

prepareAssetCache().then(()=>import('./game.js?v=0.17.22')).catch(error=>{
  console.error(error);
  const boot=document.getElementById('phone-boot');boot.setAttribute('aria-busy','false');boot.hidden=true;
  const detail=typeof error?.message==='string'?error.message:'Grafikmodul konnte nicht geladen werden';
  document.getElementById('loginerror').textContent='Systemstart fehlgeschlagen. Bitte die Seite neu laden.';
  document.getElementById('assetstatus').textContent='Spielmodule: '+detail;
  const banner=document.getElementById('error');banner.hidden=false;banner.textContent='Spielmodule: '+detail;
  document.getElementById('start').disabled=true;
});
