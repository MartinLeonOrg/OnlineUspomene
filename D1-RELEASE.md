# ReMoment — produkcijska objava

Iz root direktorija repozitorija (Node 22.13+; instalirani backend paketi):

```bash
node backend/scripts/d1-release.mjs --check
node backend/scripts/d1-release.mjs --repair-history
```

Prvi poziv čita samo metapodatke produkcijske D1 baze. Drugi usklađuje samo stare
migracije 0002, 0003, 0004 i 0006 ako je njihova struktura zaista prisutna.
Nedostajući eksplicitni indeksi mogu biti izrađeni pomoću IF NOT EXISTS; u
slučaju neusklađenih stupaca, veza, ograničenja ili indeksa zaustavlja se bez
evidentiranja stare migracije. Stari ALTER TABLE se ne izvršava ponovno.

Za svaku buduću backend objavu:

```bash
node backend/scripts/d1-release.mjs --deploy &&
git -c http.version=HTTP/1.1 push origin HEAD:main
```

Skripta provjerava produkciju, izvršava nove migracije preko --remote, provjerava
evidenciju i tek tada objavljuje Worker. Ne pokreći naslijepo obični
`wrangler deploy` nakon lokalnih migracija: lokalna baza nije produkcija.
Ako se pojavi STOP, riješi prikazano neslaganje prije deploya. Za promjene
isključivo na frontendu dovoljni su Angular build i push na main.

Lokalni test provjere sheme (ne pristupa produkciji):

```bash
node --test backend/scripts/d1-release.test.mjs
```
