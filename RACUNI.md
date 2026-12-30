# ReMoment · računi mladenaca

Ova dopuna za main dc58e59 dodaje /dashboard. Ne mijenja gostujuće poveznice. Stari događaji ostaju bez vlasnika i dostupni su administratoru. Za oba partnera zasad koristite jedan zajednički e-mail. Nema lozinki, prijenosa vlasništva ni naplate. Svatko tko potvrdi e-mail može otvoriti jedan događaj (5 GiB, 30 dana prema pravilima galerije). Datum se može mijenjati pa ovo nije stroga kontrola plaćenog razdoblja. Isključivanje galerije ne ukida stare javne R2 poveznice.

## Priprema

U čistoj lokalnoj kopiji repozitorija na main grani pokrenite sljedeće. Ako provjera patcha ne prođe, nemojte forsirati primjenu.

```bash
git apply --check ~/Downloads/ReMoment-Accounts.patch && git apply ~/Downloads/ReMoment-Accounts.patch
npm run check
```

Koristite Node 24. Ovisnosti se nisu promijenile. Ako nisu instalirane, prvo pokrenite npm ci u frontend i backend direktorijima. Dodatni test poslije builda je python frontend/tests/account.py uz Playwright i Chromium. Testovi koriste simulirano slanje e-maila.

## Cloudflare i Resend

Provjerite da je za produkciju u backend/src/index.js među ALLOWED_ORIGINS ispravna Netlify domena. Za test s Resendom koristite onboarding@resend.dev i primatelja s kojim ste se registrirali na Resend. Za ostale primatelje potvrdite svoju domenu na https://resend.com/domains i odaberite adresu na toj domeni. Kreirajte ključ za slanje na https://resend.com/api-keys. Ključ unosite isključivo kroz Wrangler upit.

Iz backend direktorija provjerite bazu.

```bash
npx wrangler whoami
npx wrangler d1 execute online-uspomene-db --remote --command "PRAGMA table_info(events)"
npx wrangler d1 time-travel info online-uspomene-db
```

Spremite D1 bookmark. Provjerite da postoje storage_limit_bytes, retention_days i options_json. Ako options_json nedostaje, provjerite prethodnu migraciju 0003_event_options.sql i primijenite je samo ako još nije primijenjena. Ako već postoji owner_id, provjerite postojeću shemu prije nastavka. Migraciju 0004 pokrenite samo jednom. Nakon svake naredbe provjerite rezultat.

```bash
npx wrangler d1 execute online-uspomene-db --remote --file=migrations/0004_organizers.sql
npx wrangler secret put RESEND_API_KEY
npx wrangler secret put AUTH_FROM
npx wrangler deploy --dry-run --keep-vars
npx wrangler deploy --keep-vars
```

AUTH_FROM je puna adresa pošiljatelja. Nemojte koristiti admin ključ za prijavu mladenaca. Prije javne objave provjerite ograničenja slanja i potrošnju R2. Slanje je ograničeno na jedan kod u minuti i pet po satu za adresu, 20 po satu za IP i 100 po satu ukupno.

## Provjera i objava

Iz korijena pokrenite npm --prefix frontend start i otvorite http://localhost:5173/dashboard. Lokalna aplikacija koristi produkcijski Worker. Otvaranje događaja stvara stvarni zapis. Kod vrijedi 10 minuta uz najviše pet pogrešnih pokušaja u istoj kartici. Token je u sessionStorage do zatvaranja kartice, odjave ili isteka sesije od 12 sati. Zapise isteklih sesija i kodova Worker čisti pri zahtjevu za slanje novog koda.

Provjerite spremanje, izmjenu postavki i ponovnu prijavu. Provjerite da postojeći admin i demo još rade. Nakon pregleda izmjena napravite commit i push na granu povezanu s Netlifyjem. QR kod kreirajte na produkcijskoj domeni jer poveznica prati domenu na kojoj ste otvorili dashboard. Skenirajte ga na zasebnom telefonu.
