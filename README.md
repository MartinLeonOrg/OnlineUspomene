# Online Uspomene — Angular + zaštićeni upload (v2)

Ovaj paket nastavlja prethodnu Angular migraciju. Zadržava dizajn, postojeći Worker, D1 bazu, R2 bucket i Netlify URL. Mijenja samo aplikacijsku logiku, dodaje SQL migraciju i testove.

**Ništa iz ovog paketa nije automatski deployano. Ne zamjenjuj backend na produkciji prije migracije i plana prelaska frontenda.**

## Što je novo

- Najviše 30 datoteka u jednoj grupi (`X-Upload-Batch`), najviše 25 MiB po fotografiji, 5 GiB prostora po događaju. Ograničenja su na Angularu i Workeru; moguće je legitimno pokrenuti više grupa po događaju.
- JPG, PNG i WEBP: provjera MIME tipa i početnih bajtova na serveru. HEIC/HEIF se na frontendu konvertira u JPEG (provjerava se i veličina rezultata). Nema potpune provjere/decodiranja slike ili skeniranja zlonamjernog sadržaja.
- Upload ide u jednom zahtjevu `POST /events/:slug/upload` kroz Worker i njegov postojeći R2 binding `PHOTOS`. Sadržaj se streama u R2, bez skupljanja cijele datoteke u memoriji Workera.
- D1 atomskom naredbom rezervira prostor prije R2 pohrane; konkurentni uploadi ne mogu prekoračiti kvotu. Tek spremni zapisi se prikazuju u galeriji.
- ID uploada ostaje isti kod ponovnog slanja iste fotografije radi sprječavanja duplikata nakon izgubljenog odgovora.
- Novi događaji: rok galerije 30 ili 90 dana od datuma događaja, odnosno od kreiranja ako datum nije zadan (UTC).
- Postojeći događaji, uključujući demo, migriraju s rokom **0 (bez automatskog isteka)**. Admin ih može kasnije podesiti.
- Neaktivni i istekli događaji ne mogu primati upload niti vraćati galeriju kroz API. Fotografije se ne brišu automatski.
- Fotografije označene rejected ne prikazuju se gostima.
- Stari presign i POST photos endpointi vraćaju 410. Stari React i Angular v1 ih koriste te više neće moći uploadati nakon deploya Worker v2.
- Postojeći javni R2 URL-ovi nisu promijenjeni. Ograničenja galerije vrijede na API-ju, ali javne URL-ove treba zaštititi u zasebnoj fazi. Nije uveden puni login, per-IP rate limit, thumbnailovi, automatsko fizičko brisanje ili R2 lifecycle pravila.

## 1. Lokalna provjera (bez produkcije)

Potrebno: Node 22.13+ ili 24. Raspakiraj ZIP kao novi direktorij, sačuvaj prethodnu verziju.

```bash
cd OnlineUspomene-angular-secure/backend
npm ci
npm run test:upload
```

Test koristi lokalni Miniflare/Workerd s izoliranom D1 bazom i R2 bucketom (ne produkcijom). Testna shema modelira stvarnu strukturu iz korisnikovih PRAGMA rezultata. Pokreće se 15 provjera: stvarni R2 upload, D1 zapis, mogućnost ponovnog zahtjeva bez duplikata, blokada nedopuštenih formata, veličina, kvota, grupa, istek, stari endpointi i admin.

Zatim:

```bash
cd ../frontend
npm ci
npm run build
npm start -- --port 5173
```

Angular build i browser smoke test su prošli. **Nova Angular verzija prije deploya Workera v2 neće uspjeti uploadati na stari Worker**, jer stari Worker nema novu upload rutu. To je očekivano. API URL je sačuvan u `frontend/src/environments/environment.ts`.

Opcionalni browser smoke:
```bash
# frontend, poslije builda
python3 -m pip install playwright
python3 -m playwright install chromium
python3 tests/smoke.py
```

Smoke presreće API zahtjeve i ne piše na produkciju. Stvarna HEIC konverzija nije testirana HEIC datotekom.

## 2. Provjera stvarne D1 baze prije SQL migracije

U Cloudflare Console odaberi `online-uspomene-db` i izvrši:

```sql
PRAGMA table_info(events);
PRAGMA table_info(photos);

SELECT e.id, e.slug,
  COUNT(p.id) AS photo_count,
  COALESCE(SUM(p.file_size),0) AS bytes,
  SUM(CASE WHEN p.id IS NOT NULL AND (p.file_size IS NULL OR p.file_size <= 0) THEN 1 ELSE 0 END) AS unknown_sizes
FROM events e
LEFT JOIN photos p ON p.event_id=e.id
GROUP BY e.id, e.slug
ORDER BY e.id;
```

Ako postoji `unknown_sizes > 0`, provjeri stvarnu veličinu tih objekata na R2 i ispravi netočne zapise prije novog uploada za te događaje; nemoj upisivati izmišljene veličine. Worker blokira upload u takav događaj dok se podatak ne popravi.

Ako stupci `storage_limit_bytes`, `retention_days`, `upload_state`, `upload_id` ili `upload_batch_id` već postoje, ne izvršavaj cijelu migraciju opet. Prvo provjeri koja je verzija stvarno primijenjena.

Prije izmjene izvedi `/bookmark` u D1 konzoli, sačuvaj bookmark ID, te izvezi/napravi sigurnosnu kopiju postojeće baze. Bookmark nije sigurnosna kopija R2 objekata.

## 3. Jednokratna SQL migracija (na postojećoj bazi)

Datoteka: `backend/migrations/0002_upload_safety.sql`.

Izvrši sadržaj te datoteke iz D1 SQL konzole u pravoj bazi, **samo jednom** i nakon verifikacije koraka 2. Možeš koristiti i Wrangler iz direktorija backend nakon prijave i provjere računa:

```bash
npx wrangler d1 execute online-uspomene-db --remote --file=./migrations/0002_upload_safety.sql
```

Nemoj automatski pokretati sve SQL migracije iz starog repozitorija. Povijesna `0001_initial_schema.sql` ne opisuje potpuno stvarnu produkcijsku shemu (stari upload_token i nedostatak pomoćnih tablica). Ona je sačuvana, ne izvršava se ponovno. Za lokalne testove koristi se `tests/live-schema-fixture.sql`, ne produkcijski podaci.

Provjeri:

```sql
SELECT id, slug, storage_limit_bytes, retention_days FROM events;
SELECT id, event_id, file_size, upload_state FROM photos ORDER BY id DESC LIMIT 10;
```

Postojeći događaji: 5368709120 bytes (5 GiB), retention_days=0. Postojeće fotografije: upload_state='ready'. Ne briše se niti jedna postojeća fotografija ili događaj.

## 4. Koordinirani deployment

**Važno:** koordiniraj frontend i Worker v2. SQL migracija može prethoditi deployu, ali nakon deploya Workera v2 stari React/Angular v1 upload ne radi. Ako imaš aktivno vjenčanje ili događaj, odaberi termin održavanja kada se ne očekuje upload. Idealno prvo koristi staging Worker s odvojenim D1/R2 bindingovima, a ne kopiju konfiguracije koja piše na stvarne resurse.

Kad je baza pripremljena i odabran termin:
1. U `backend/wrangler.jsonc` provjeri da name, D1 i R2 odgovaraju postojećem Workeru.
2. U Cloudflareu provjeri da postoje Worker secret `ADMIN_API_KEY` i varijabla `BUCKET_PUBLIC_URL`; ne objavljuj ključ u frontendu.
3. Iz direktorija backend: `npm ci`, `npx wrangler deploy`. **Ovo deploya na stvarni Worker; ne pokretati prije pripreme baze i koordinacije.**
4. Pokreni novi Angular lokalno na portu 5173 i provjeri demo pomoću testne slike, zatim objavi Angular frontend na Netlifyju (base `frontend`, build `npm run build`, publish `dist/online-uspomene/browser`). Stara stranica više neće moći uploadati dok frontend v2 ne bude objavljen.
5. Testiraj JPG/PNG, galeriju, odbijanje neispravnog tipa, aktivaciju/deaktivaciju, expiry i admin.

Pri rollbacku prvo uskladi stari frontend/stari Worker kao par; **novi SQL stupci ne moraju se brisati**. Ne vraćaj cijelu bazu na bookmark ako su u međuvremenu nastali novi važni zapisi. Restore baze ne vraća R2 objekte.

## 5. Provjera rezultata i eventualno zaglavljeni upload

```sql
SELECT p.id, e.slug, p.r2_key, p.file_size, p.upload_state, p.status
FROM photos p JOIN events e ON p.event_id=e.id
WHERE e.slug='demo'
ORDER BY p.id DESC LIMIT 20;
```

Ako proces prekine mreža ili Worker prije finalizacije/čišćenja, rezervacija može ostati u upload_state='uploading'. To namjerno zadržava kvotu i ne prikazuje fotografiju. Nemoj naslijepo brisati zapis. Administrator treba provjeriti je li upload još u tijeku, postoji li R2 objekt, i ručno uskladiti zapis/objekt; automatski recovery/cleanup je zaseban idući korak.

```sql
SELECT id,event_id,r2_key,file_size,created_at FROM photos
WHERE upload_state='uploading' ORDER BY created_at;
```

## 6. Sljedeća faza

Privatni R2 bucket i autorizirani pristup fotografijama (uključujući admin preview), ograničenje zahtjeva za javni demo, potpuna autentifikacija, thumbnailovi, automatsko čišćenje upload rezervacija i eksplicitna politika fizičkog brisanja/backup. Sve postojeće fotografije i linkovi su namjerno sačuvani u ovom paketu.

## Kvaliteta koda (ESLint i Prettier)

Za aktivni Angular frontend i Cloudflare Worker koristi Node.js 24. Instaliraj zaključane razvojne ovisnosti iz korijena repozitorija:

```bash
npm --prefix frontend ci
npm --prefix backend ci
```

Sada su dostupne zajedničke naredbe iz korijena projekta:

| Naredba | Namjena |
| --- | --- |
| `npm run lint` | ESLint: TypeScript, Angular predlošci, Worker JavaScript i JS testovi; upozorenja ruše provjeru. |
| `npm run lint:fix` | Automatski ispravlja pravila koja imaju siguran ESLint autofix. |
| `npm run format` | Prettier formatira izvorni kod i JSON/JSONC konfiguracije. |
| `npm run format:check` | Provjerava format bez mijenjanja datoteka. |
| `npm run check` | Lint, provjera formata, produkcijski Angular build i backend upload integracijski testovi. |

Pravila su u `frontend/eslint.config.mjs`, `backend/eslint.config.mjs` i zajedničkom `.prettierrc.json`. ESLint 9 je odabran zbog kompatibilnosti s Angular ESLint 20. Generirane datoteke, SQL migracije, i Python smoke test nisu u ESLint/Prettier opsegu. Browser smoke test ostaje odvojena provjera nakon builda (vidi korak 1).

## Fotografije i videozapisi

Angular gostima nudi zaseban upload fotografija i videozapisa. Glasovne poruke su privremeno uklonjene iz korisničkog sučelja i galerije gostiju; postojeće audio datoteke ostaju dostupne administratoru, a njihova backend podrška ostaje neizmijenjena.

Odabir iz galerije šalje dobivenu datoteku bez transkodiranja ili smanjivanja rezolucije; HEIC se po potrebi konvertira u JPEG (kvaliteta 0.96). Za najbolju kvalitetu preporučujemo običnu kameru mobitela i odabir iz galerije. Vlastita kamera u aplikaciji zahtijeva HTTPS (ili localhost) i dopuštenje uređaja:
- Fotografija: traži se rezolucija do 3840 × 2160, koristi se nativni snimak ako je podržan, inače puna stvarna rezolucija kamere uz JPEG kvalitetu 0.98.
- Video: cilj 1920 × 1080, 30 fps, 8 Mbps video i 128 kbps audio; trajanje snimanja do 120 sekundi ili do približno 86 MiB radi rezerve do ograničenja od 90 MiB. Stvarne parametre određuje uređaj/preglednik, a datoteka se ne šalje automatski. Ako snimanje nije dostupno, preporučuje se obična kamera mobitela.
- Fotografije se mogu kadrirati u omjeru 1:1, 4:3 i 16:9. Izvorni format bez prilagodbi zadržava nativnu snimku kad je dostupna. Izmjene boja, svjetline, formata ili zrcaljenja spremaju se u JPEG.
- Način Dulje traži 720p i 5 Mb/s, Standard 1080p i 8 Mb/s, Detalji 1080p i 12 Mb/s. Pauza se ne računa u trajanje. Za video iz galerije nema ograničenja trajanja pri izravnom slanju. Obrada kopije dopušta isječak do 10 minuta. MKV mora proći lokalnu pretvorbu prije slanja.
- Pregled prije slanja i odabir prednje/stražnje kamere dostupni su kada ih preglednik i uređaj podržavaju.

| Vrsta | Formati | Maksimum po datoteci |
| --- | --- | ---: |
| Fotografija | JPG, PNG, WEBP, HEIC (konverzija u JPG) | 25 MiB |
| Video | MP4, MOV, M4V, WebM, MKV nakon lokalne pretvorbe | 90 MiB |
| Audio (zadržana backend podrška; nije ponuđeno gostima) | WEBM/Opus, MP4/M4A, OGG | 10 MiB |

Ukupna kvota događaja, statusi, sigurnosna rezervacija, batch limit i brisanje zajednički su za sve vrste medija. Nema nove SQL migracije: postojeća tablica `photos` već ima `content_type` i `file_size`. API iz MIME tipa izvodi `mediaType` (photo/video/audio), a R2 ključevi novih medija koriste `events/<id>/videos/` ili `events/<id>/audio/`. I dalje se čuva originalni sadržaj i metapodaci. Nazivi internih polja i admin DELETE ruta ostaju radi kompatibilnosti.

- `GET /events/:slug/media` i `POST /events/:slug/media/upload` podržavaju sve vrste; stari `/photos` i `/upload` ostaju samo za fotografije.
- Admin koristi postojeće rute s `?includeMedia=1` za popis svih medija i nedavne uspomene; ukupne statistike uključuju sve vrste.
- Prvo objavi Worker s novim limitima pa Angular. D1 migracija nije potrebna.
- Backend provjerava MIME, osnovne potpise spremnika datoteka, veličinu i zajedničku kvotu. Ne provodi dekodiranje, transkodiranje, analizu streamova ili provjeru trajanja audio/video datoteke. Podrška za reprodukciju ovisi o pregledniku i kodeku (posebno MOV/HEVC s iPhonea). Ako reprodukcija ne radi, dostupan je link na originalnu datoteku.
- Javne R2 adrese ostaju kao u prethodnoj verziji. Zabrana prikaza u galeriji nije isto što i opoziv javne adrese; privatni R2 i autentificirano posluživanje medija ostaju sljedeći sigurnosni korak.

Testirane su sintetičke datoteke (crni video i tihe audio snimke) u `backend/tests/fixtures`; nisu stvarni podaci s događaja.

### Kamera i odabir fotografija

- Gumb Fotografiraj još i odabir iz galerije dodaju fotografije u isti privremeni popis do 30 datoteka. Gost ih šalje zajedno. Osvježavanje stranice može ukloniti neposlane fotografije.
- Brze kontrole prikazuju zum koji nudi trenutačna kamera. Gumb 0,5× dostupan je samo ako kamera prijavi tu vrijednost. Bez hardverske kontrole koriste se digitalni izrezi 2× i 4×. Za video tada odaberi zum prije snimanja. Svjetlo koristi kontinuiranu LED rasvjetu ako je preglednik podržava.
- Odabir 4K traži 3840 × 2160, 30 fps i 24 Mb/s. Pregled pokazuje stvarnu rezoluciju ulaznog signala. Na sporijim uređajima koristi 1080p. Pri ciljanih 24 Mb/s očekuj oko 30 sekundi do sigurnosne granice od 86 MiB. Za slanje vrijedi granica od 90 MiB.

## Opcije po događaju

Administrator bira funkcije u obrascima za dodavanje i uređivanje. Postojeći događaji zadržavaju dodavanje fotografija i videa, kameru, uzastopno fotografiranje i galeriju. Ostale opcije uključuju se zasebno. Nakon promjene gosti trebaju osvježiti otvorenu stranicu.

### Objavljivanje na postojećoj bazi s migracijom 0002

Prvo pokreni `npm --prefix frontend ci` i `npm run check`. Iz direktorija backend izvrši novu migraciju **samo jednom**. Ako je baza ručno postavljena kao u ranijim koracima, nemoj ponavljati stare SQL migracije.

```bash
npx wrangler d1 execute online-uspomene-db --remote --file=migrations/0003_event_options.sql
npx wrangler deploy --dry-run --keep-vars
npx wrangler deploy --keep-vars
```

Na bazi koja već koristi Wranglerov registar migracija primijeni 0003 kroz taj registar umjesto ručnog izvršavanja iste datoteke. Tek nakon uspješne objave Workera objavi Angular.

### Ponašanje za goste

- Izazov se odabire prije dodavanja fotografija. Svaka fotografija iz te grupe zadržava naziv izazova koji je vrijedio u trenutku slanja. Promjena naziva izazova ne preimenuje stare objave.
- Knjiga dojmova prikazuje do 300 zadnjih zapisa. Potpis i poruka vidljivi su posjetiteljima koji imaju poveznicu. Jedan zapis po pregledniku i događaju može se zamijeniti. Reakcije koriste isti lokalni identifikator. Brisanje lokalne pohrane ili drugi uređaj stvaraju novi identitet.
- Za naslovnicu koristi javno dostupan HTTPS URL fotografije koju smiješ dijeliti. Preglednik gosta učitava je s odabranog poslužitelja.
- Projekcija izmjenjuje fotografije svakih šest sekundi i provjerava nove objave svakih 30 sekundi. Uključuje i neodbijene fotografije sa statusom pending. ZIP sadrži fotografije prema trenutnim filtrima. Veći albumi dostupni su u dijelovima do približno 150 MiB izvornih fotografija.
- Isključivanje galerije ograničava API galerije i preuzimanje kroz aplikaciju. Već poznate javne R2 adrese ostaju dostupne. Kontrole fizičke kamere ovise o uređaju i pregledniku.
