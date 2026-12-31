"""Ephemeral actual game host for the browser multiplayer regression only."""
import json
import sys
import tempfile
import threading
import urllib.request
from unittest.mock import patch
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import server
from hotel_lobby import HotelLobby,LAYOUT

with tempfile.TemporaryDirectory() as tmp:
    lobby=HotelLobby()
    with patch.object(server,'HotelLobby',return_value=lobby):
        srv=server.create_server(port=0,data_dir=tmp,token='fixture',guest_game=True,world_capture=True)
    thread=threading.Thread(target=srv.serve_forever,daemon=True);thread.start()
    base=f'http://127.0.0.1:{srv.server_port}'
    def req(path,data,cookie=''):
        with urllib.request.urlopen(urllib.request.Request(base+path,data=json.dumps(data).encode(),headers={'Content-Type':'application/json','Cookie':cookie}),timeout=10) as res:
            return json.loads(res.read()),res.headers.get('Set-Cookie','').split(';',1)[0]
    try:
        clients=[]
        for i in range(3):
            _,cookie=req('/api/account',dict(action='register',nickname='Browser Arena '+str(i),email=f'fixture{i}@example.invalid',password='Browser-test-password-123'))
            hall,_=req('/api/lobby',dict(action='enter'),cookie)
            with lobby.lock:
                row=next(r for r in lobby.players.values() if r['lease']==hall['lease'])
                row['position']=[0,0,LAYOUT['halfLength']-1.5]
            clients.append(dict(cookie=cookie,lease=hall['lease']))
        print('FIXTURE '+json.dumps(dict(base=base,clients=clients)),flush=True)
        sys.stdin.read()
    finally:srv.shutdown();srv.server_close();thread.join()
