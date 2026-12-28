# Rettungsdienst

Beide Dateien sind optionale lokale Eingaben. Die eigenen Originalexporte vor dem Build hier ablegen. Die beiden GLBs sind vom Git-Repository ausgeschlossen.

- `chevrolet_silverado_2500_ambulance.glb` – [Chevrolet Silverado 2500 Ambulance von ActsOfDoge](https://sketchfab.com/3d-models/chevrolet-silverado-2500-ambulance-ff2d780d32794722abc0432ab3438bd7) mit [Sketchfab-Standardlizenz](https://sketchfab.com/licenses). Der Build passt Maßstab, Drehpunkte und Blaulicht an.
- `ambulance_stretcher_-_free_3d_model.glb` – [Trage von Horrd](https://sketchfab.com/3d-models/ambulance-stretcher-free-3d-model-d6fcbc0e7ec244318af541e0d4b237a8) unter [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Die Liegefläche wird flach eingestellt, die Gurte ausgeblendet und die Höhe an die Handpositionen des Sanitäterteams angepasst.

Der Build vergleicht jeden lokalen Export mit dem erwarteten SHA-256-Wert. Bei fehlenden Dateien verwendet das Spiel jeweils den vorhandenen Rettungswagen oder die Standardtrage. Zum Wechsel die entsprechende Datei außerhalb des Projektordners aufbewahren und neu bauen.
