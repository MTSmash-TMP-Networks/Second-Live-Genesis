# Schulbus für Linie 1

Das Ausgangsmodell [Short School Bus von Mint](https://mint.gg/free-3d-models/short-school-bus)
steht unter [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/).
Die [Originaldatei](https://mint.gg/free-3d-models/download/short-school-bus.glb)
hat die SHA-256-Prüfsumme `3b8ade07185dea9592947ae2a7d5b14916d8b9628a25ecff959eac1e259b048f`.

Die Spielversion ist auf 5,25 m Länge mit Fahrtrichtung −Z angepasst. Die
Scheiben und der Einstieg sind ausgeschnitten. Das Netz `shell` enthält die
Karosserie, `wheel` ein am Achsmittelpunkt zentriertes Rad. Der Renderer setzt
das Rad viermal an die Achsen und ergänzt Scheiben, Kabine, Falttür,
Beschriftung und Leuchten. Ein GLB-Betrachter allein zeigt die beiden
Einzelteile ohne diese Montage.

Die Geometrie wurde mit glTF Transform und Meshopt komprimiert. Die
eingebetteten WebP-Texturen messen 1 536, 768 und 512 Pixel pro Seite.
Bei Änderungen der Datei in `web/engine/free_traffic.js` den URL-Parameter
`v` auf die ersten zwölf Zeichen der neuen SHA-256-Prüfsumme setzen.
