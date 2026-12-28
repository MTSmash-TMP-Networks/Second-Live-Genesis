# Hafenblick

Docker und der native Debian-Build übernehmen `pizzeria.glb` und `tree.glb` direkt aus dem Projekt. Die [Quellen und Bearbeitungen](../ASSETS.md#hafenviertel) sind auch in den GLB-Dateien vermerkt.

## Optionale Straßenausstattung

Für das Wartehäuschen, die Bänke, Laternen, Abfalleimer und den Hydranten verwendet das Spiel standardmäßig eigene Geometrie. Wer den passenden Sketchfab-Export von TampaJoey hat, kann ihn vor dem lokalen Build als `optional-harbor/city_props_collection_volume_1.glb` ablegen. Die Datei bleibt lokal. Beim ersten Einrichten mit diesem Paket das aktualisierte Projekt neu bauen. Bereits gebaute Images ändern sich dadurch erst nach dem Neubau.

Der Build prüft den SHA-256-Wert des Exports gegen die bekannte Fassung in [bundle_harbor_props.py](../scripts/bundle_harbor_props.py). Er übernimmt ausschließlich die ausgewählten, verkleinerten Objekte in die lokale Laufzeit. Andere Exporte können eine andere Reihenfolge der Teilmodelle haben und werden abgelehnt. Zum Zurückwechseln die lokale Datei außerhalb des Projektordners aufbewahren und neu bauen.
