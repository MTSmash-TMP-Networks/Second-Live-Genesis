import {prepareAssetCache} from './asset-cache.js';

prepareAssetCache().then(()=>import('./game.js')).catch(error=>{
  console.error(error);
  const boot=document.getElementById('phone-boot');boot.setAttribute('aria-busy','false');boot.hidden=true;
  document.getElementById('loginerror').textContent='Systemstart fehlgeschlagen. Bitte die Seite neu laden.';
  document.getElementById('assetstatus').textContent='Die Grafik-Engine konnte nicht gestartet werden. Bitte Docker-Image neu bauen und WebGL 2 prüfen.';
  document.getElementById('start').disabled=true;
});
