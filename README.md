# Sveska

Digitalna sveska za učenje: sveske sa stranama, crtanje mišem, oblici, matematički alati, PDF.
Napravljena za učenje sa društvom preko Discord deljenja ekrana, umesto Painta u kome se strane gube.

*A Windows notebook app for studying: named notebooks with pages, mouse-friendly drawing, math shapes and PDF import/export. UI in Serbian.*

![Sveska, strana sa crtežom](slike/sveska.png)

## Šta zna

- **Sveske i strane**: svaki predmet ima svoju svesku (Algebra 1, Fizika...), sa bojom korica, papirom (prazan, linije, kvadratići) i formatom (16:9 kao ekran ili A4).
- **Alati**: olovka, marker, gumica, oblici, matematika (koordinatni sistem i slično), tekst, kofa, pipeta, slike, laser za pokazivanje dok deliš ekran.
- **Napravljena za miš**: Shift crta pravu liniju, desni klik seče liniju, ponisti i vrati (Ctrl+Z / Ctrl+Y), prečice rade i na ćirilici.
- **Izbor**: pomeranje, menjanje veličine i okretanje bilo čega na strani, kopiranje, lepljenje slika iz drugih programa.
- **PDF**: otvori PDF (npr. stare rokove) kao strane i piši po njima, ili sačuvaj svesku kao PDF.
- **Svetla i tamna tema**, a boje mastila se same prilagode.
- Sve se čuva samo od sebe, u `Dokumenti\Sveske` (jedna fascikla po svesci, običan JSON).

![Početni ekran sa sveskama](slike/pocetna.png)

## Instalacija

**Najlakše:** preuzmi `Sveska.zip` sa stranice [Releases](../../releases), raspakuj ga u neku fasciklu (npr. Dokumenti) i pokreni `Sveska.exe`.

> Windows može da prikaže „Windows protected your PC" jer program nije digitalno potpisan (potpis košta). Klikni **More info → Run anyway**.

**Iz izvornog koda** (ništa ne treba da se instalira, kompajler je već u Windowsu):

```powershell
git clone https://github.com/pexa420/sveska.git
cd sveska
powershell -ExecutionPolicy Bypass -File napravi.ps1
```

Program ide u `%LOCALAPPDATA%\Programs\Sveska`, sa prečicom na Desktopu i u Start meniju. Isto se radi i za novu verziju.

**Treba ti:** Windows 10 ili 11 (64-bit) i WebView2 Runtime, koji je već ugrađen u Windows 11 i skoro svaki Windows 10.

## Kako je napravljena

- `host/Sveska.cs`: mali C# program (WinForms + WebView2) koji otvara prozor, čuva fajlove i radi sa PDF-om. Kompajlira ga `csc.exe` koji dolazi sa Windowsom, bez Visual Studija i bez NuGeta.
- `app/`: ceo izgled i logika u čistom JavaScriptu (ES moduli), bez frameworka i bez build koraka.
- `test/`: testovi geometrije (`node --test test/geom.test.mjs`) i end-to-end test koji pravim mišem i tastaturom vozi pravi Edge (`node test/e2e.mjs`).

## Licenca

MIT, vidi [LICENSE](LICENSE). Fajlovi u `host/lib` su Microsoftovi WebView2 SDK DLL-ovi (NuGet paket `Microsoft.Web.WebView2`) i važi za njih Microsoftova licenca tog paketa.
