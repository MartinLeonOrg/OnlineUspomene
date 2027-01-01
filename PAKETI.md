# ReMoment – korisnici i paketi

Promjene se primjenjuju na verziju s Premium adminom i povezivanjem Gmail računa (909a4b1). Nema novih npm ovisnosti.

## Svakodnevni rad

1. Na /dashboard odaberi Google račun administratora. Worker provjerava Google identitet prema ADMIN_GOOGLE_SUB i jednokratnu potvrdu. Prijava e-mail kodom otvara korisnički račun. Ako je već otvorena obična sesija, prvo se odjavi.
2. U Korisnici potraži kupca po adresi ili događaju. Kupac se prvo treba registrirati.
3. Otvori Paket, odaberi predložak, prilagodi cijenu, prostor i trajanje. Uplatu označi ručno nakon provjere. Interna napomena dostupna je samo administratoru.
4. Odaberi Odobri događaj. Kupac može kreirati jedan događaj ili ga kreiraj za njega gumbom Kreiraj za korisnika. Obje radnje koriste isto odobrenje. Gornji gumb Novi događaj i dalje stvara samostalan događaj bez vlasnika.
5. U Paketu postojećeg događaja postavi dodatne dane ili pritisni + 30 dana. Produženje se dodaje postojećem roku, čak i kad je istekao. Provjeri prikaz datuma prije spremanja. Rok počinje u ponoć UTC na datum događaja, a bez datuma od kreiranja. Datum nakon kreiranja može mijenjati administrator u Događajima.
6. Promjena statusa plaćanja sama ne daje i ne povlači odobrenje. Evidencija prikazuje trenutno stanje po korisniku. Nakon brisanja događaja provjeri stanje uplate prije novog odobrenja. Nema automatske naplate, povijesti transakcija ni automatskog brisanja sadržaja.

Predlošci su u frontend/src/app/features/admin/plan.component.ts. Cijene prate naslovnicu. Početne kvote su 5, 10 i 20 GB, a rokovi 30, 90 i 90 dana. Dostupno je i 60 dana ili cijena po dogovoru. Predlošci ne zaključavaju pojedine opcije poput videa. Postojeći događaji zadržavaju dodijeljeni prostor i rok do izmjene. Stare uplate nisu automatski označene.

## Provjera i objava

Pokreni u korijenu projekta s instaliranim ovisnostima. Za Python testove potreban je Playwright s Chromiumom.

```bash
(cd backend && npm run lint && npm run test:upload && FRESH_D1=1 npm run test:upload && npx wrangler deploy --dry-run)
(cd frontend && npm run lint && npm run build && python3 tests/approvals.py && python3 tests/account.py && python3 tests/smoke.py)
```

Prije objave provjeri udaljenu bazu. Očekuje se samo 0008_packages.sql. Ako vidiš druge migracije, prvo usporedi stanje baze i migracije u repozitoriju. Spremi bookmark iz druge naredbe.

```bash
cd backend
npx wrangler d1 migrations list online_uspomene_db --remote
npx wrangler d1 time-travel info online_uspomene_db
```

Kad je potvrđena ciljna baza, primijeni migraciju pa objavi Worker. Postojeći GOOGLE_CLIENT_ID i ADMIN_GOOGLE_SUB ostaju isti.

```bash
npx wrangler d1 migrations apply online_uspomene_db --remote && npx wrangler deploy
```

Tek potom objavi frontend kroz postojeći GitHub i Netlify postupak. Provjeri u dva odvojena profila preglednika. Google admin ulazi izravno u administraciju, a običan račun vidi samo svoj dashboard. Provjeri odobrenje, kvotu i trajanje na probnom računu prije rada s kupcima.
