# Zwariowana Lista
Zwariowana Lista

## Logowanie przez Discord

Autoryzację obsługuje Cloudflare Worker z pliku `worker.mjs`; statyczne pliki nadal są serwowane z katalogu `main`. Worker używa OAuth2 Discorda ze scope `identify` i nie zapisuje tokenu Discorda w przeglądarce. Sesja jest podpisanym cookie HttpOnly, Secure i SameSite=Lax ważnym przez 7 dni.

Przy pierwszym logowaniu Worker automatycznie dopisuje profil użytkownika do `players.json` i `challenge-players.json`, a następnie łączy wpisy z Discord ID w D1. Nowy profil ma puste listy ukończeń, więc nie przejmuje istniejących wyników. Jeśli dokładny username jest już niepowiązanym profilem, Worker go nie przejmuje ani nie tworzy duplikatu; użytkownik może zgłosić profil na stronie konta, a właściciel zatwierdzi powiązanie. Przy kolizji jedynie po normalizacji nazwy tworzony jest profil z dopisanym Discord ID. Kolejne logowania nie tworzą duplikatów. Zmiany plików są zapisywane jako commity na gałęzi skonfigurowanej w Cloudflare.

Jeśli konto było wcześniej automatycznie połączone z profilem utworzonym na podstawie nicku Discorda, akceptacja zgłoszenia zastępuje to automatyczne powiązanie wpisem wybranym przez użytkownika, o ile Discord ID nadal jest przypisane do starego profilu w pliku listy. Przy kolejnym logowaniu Discord ID zostanie przeniesione w pliku na zatwierdzony wpis; wyniki i pozostałe dane graczy nie są przenoszone ani usuwane.

Role są przypisywane po niezmiennym Discord ID:

- `user` — zwykły użytkownik,
- `list-admin` — administrator listy,
- `owner` — właściciel.

Właściciel ma pierwszeństwo przed administratorem. Konto Discord nie jest automatycznie łączone z nazwą gracza na podstawie nicku Discorda. Na stronie `account.html` gracz może wybrać dokładne lub podobne dopasowanie albo zgłosić dowolny istniejący nick z listy, jeśli dawny nick nie przypomina obecnego. Właściciel dostaje powiadomienie na skonfigurowanym kanale Discord i zatwierdza lub odrzuca zgłoszenie na tej samej stronie. Po zatwierdzeniu istniejące ukończenia z pliku odpowiedniej listy są wyświetlane na koncie; pliki leaderboardu nie są przepisywane. Administrator listy nie zatwierdza zgłoszeń i na tym etapie nie może edytować leaderboardu.

Na stronie głównej zalogowany użytkownik może utworzyć klan albo poprosić o dołączenie do istniejącego. Dołączenie wymaga akceptacji twórcy klanu; tylko on może zatwierdzać i odrzucać prośby. Członek może opuścić klan, a twórca go rozwiązać. Lista klanów i członkostwo wymagają logowania przez Discord. Strona `clans.html` pokazuje ranking klanów według sumy ZLP ich członków, osobno dla ZLL i ZCL; nierozpoznani członkowie są uwzględnieni w liczbie osób, ale nie w punktach. Porównanie dwóch klanów pokazuje levele ukończone przez jeden z nich, których brakuje drugiemu. W rankingu i porównaniu wliczają się wyłącznie wyniki z zatwierdzonych powiązań profili Discord z graczami.

Przycisk „MENU” w nagłówku pozwala przejść do głównych podstron serwisu z dowolnej strony. Strony szczegółów leveli i graczy otwiera się z odpowiednich list.

Strona `level.html` wyświetla publiczne komentarze dla leveli ZLL i ZCL. Dodawać je może tylko zalogowany użytkownik z połączonym profilem gracza, który ma dany level ukończony; warunek jest sprawdzany przez Workera. Komentarz może usunąć jego autor, a właściciel lub administrator listy może usunąć dowolny wpis. Komentarze mają limit 1000 znaków.

Strona `users.html` pokazuje profile Discord, które mają co najmniej jedno zatwierdzone powiązanie z graczem. Zweryfikowane nazwy są wyróżnione na zielono w rankingu; kliknięcie prowadzi do profilu użytkownika.

Zalogowani przez Discord użytkownicy mogą proponować levele na stronie `propose-level.html`, do której prowadzi przycisk na stronie głównej. Propozycja zawiera listę ZLL/ZCL, ID i nazwę levela, wymagany link HTTPS do wideo weryfikacji oraz opcjonalne uwagi. Dane proponującego są pobierane z sesji Discord, a powiadomienie trafia na webhook skonfigurowany przez `DISCORD_CLAIM_WEBHOOK` i oznacza właściciela z `DISCORD_OWNER_ID`. Propozycje są przesyłane do Discorda do ręcznej weryfikacji i nie są zapisywane w D1; funkcja używa istniejącego webhooka i nie wymaga migracji bazy.

Nie ma predefiniowanych kont Kingryan0 ani ZNWJ — każdy użytkownik loguje się swoim Discordem, a powiązanie ze starym profilem gracza wymaga zgłoszenia i akceptacji właściciela.

Do skonfigurowania ról użyj sekretów Cloudflare Worker `DISCORD_OWNER_ID` oraz opcjonalnie `DISCORD_ADMIN_IDS` (lista ID rozdzielonych przecinkami). Powiadomienia wymagają sekretu `DISCORD_CLAIM_WEBHOOK` z URL-em webhooka prywatnego kanału Discord; webhook oznacza właściciela przez `DISCORD_OWNER_ID`.

### Konfiguracja wdrożenia

1. Utwórz D1 bazę `zll-auth` poleceniem `npx wrangler d1 create zll-auth`. Dodaj otrzymany `database_id` do konfiguracji `d1_databases` w `wrangler.jsonc`, z bindingiem `DB` i `migrations_dir` ustawionym na `migrations`, a następnie zastosuj schemat:

   ```sh
   npx wrangler d1 migrations apply zll-auth --remote
   ```

   Migracja `0004_level_comments.sql` tworzy tabelę komentarzy; musi być zastosowana przed użyciem komentarzy na stronie levela.

   Wpis w `wrangler.jsonc` ma postać:

   ```jsonc
   "d1_databases": [
     {
       "binding": "DB",
       "database_name": "zll-auth",
       "database_id": "ID_Z_POLECENIA_CREATE",
       "migrations_dir": "migrations"
     }
   ]
   ```
2. W Discord Developer Portal utwórz aplikację i w OAuth2 dodaj dokładny redirect URI: `https://zll.zwariowanalista.workers.dev/auth/discord/callback`.
3. W katalogu głównym repozytorium ustaw sekrety Worker:

   ```sh
   npx wrangler secret put DISCORD_CLIENT_ID
   npx wrangler secret put DISCORD_CLIENT_SECRET
   npx wrangler secret put SESSION_SECRET
   npx wrangler secret put DISCORD_OWNER_ID
   npx wrangler secret put DISCORD_CLAIM_WEBHOOK
   npx wrangler secret put GITHUB_TOKEN
   ```

   `SESSION_SECRET` powinien być losowym ciągiem co najmniej 32 znaków. `GITHUB_TOKEN` powinien być tokenem fine-grained ograniczonym do tego repozytorium z uprawnieniem **Contents: Read and write**. Nie umieszczaj sekretów w repozytorium.
4. Opcjonalnie ustaw `DISCORD_ADMIN_IDS` jako sekret poleceniem `npx wrangler secret put DISCORD_ADMIN_IDS`. Do konfiguracji ról potrzebne są Discord ID, a nie nazwy użytkowników.
5. Wdróż Worker z katalogu głównego repozytorium poleceniem `npx wrangler deploy`.

`DISCORD_REDIRECT_URI`, `GITHUB_REPOSITORY`, `GITHUB_BRANCH` i wskazanie folderu statycznej strony są w `wrangler.jsonc`. Logowanie wymaga sekretów OAuth Discorda, bindingu D1 z zastosowaną migracją oraz tokenu GitHub do automatycznego tworzenia profili; zgłoszenia i powiadomienia wymagają dodatkowo ID właściciela i webhooka Discorda.

## Struktura list

Strona główna `index.html` prowadzi do dwóch niezależnych list:

- ZLL: `lists/zll/index.html`, z levelami z `lists/zll/levels.json`.
- Zwariowany Challenge List: `lists/challenge/index.html`, z wyzwaniami z `lists/challenge/levels.json`.
- `changelog.html` opisuje aktualizacje i ich wpływ na listy oraz rankingi. Historia wydań jest uzupełniana ręcznie, a changelog leveli grupuje aktywne levele z polem `AddedAt` lub `addedAt` w osobne wpisy według daty dodania, pokazując ich aktualną pozycję i punkty.

Obie strony list korzystają ze wspólnego układu, arkuszy w `assets/css/` i skryptu `assets/js/list-page.js`; ustawienia źródeł leveli i ukończeń są podane jako atrybuty `data-*` na `<body>`. W obu plikach JSON kolejność elementów wyznacza miejsce na liście. Challenge List może mieć maksymalnie 150 aktywnych wyzwań. Jej punkty są liczone tą samą krzywą co ZLL, ale osobno według rankingu Challenge; wyniki i ukończenia Challenge nie zmieniają punktów ZLL.

Dane graczy są rozdzielone: graczy ZLL i ich ukończenia zapisuj w `players.json`, a graczy ZCL i ich ukończenia w `challenge-players.json`. Wartością pola ukończeń może być nazwa lub ID levela/wyzwania. Wpis gracza ZLL ma format:

```json
{
  "Player": "NazwaGracza",
  "Demons": ["Level z ZLL"]
}
```

Wpis gracza ZCL ma format:

```json
{
  "Player": "NazwaGracza",
  "ChallengeDemons": ["Nazwa wyzwania"],
  "Verified": ["Nazwa zweryfikowanego wyzwania"],
  "Built": ["Nazwa zbudowanego wyzwania"]
}
```

Opcjonalnie level ZCL może mieć tagi w polu `Tag`, zapisane jako tablica tekstów, np. `"Tag": ["Ship", "Cube", "Ball", "Learny"]`. Tagi można wyszukiwać w globalnej wyszukiwarce; na kartach ZCL są wyświetlane pod nazwą levelu na żółto. Leaderboard pokazuje przy graczu trzy tagi występujące najczęściej w ukończonych levelach.

`Verified` i `Built` są listami nazw wyzwań przypisanych danemu graczowi; jeśli gracz nie ma jeszcze takich wpisów, użyj pustej tablicy. Gdy nazwa wyzwania istnieje na ZCL, karta wyzwania pokazuje graczy z pól `Verified` („Zweryfikowane przez”) i `Built` („Zbudowane przez”). Wyzwanie z `Verified` liczy się jako completion w ZCL, tak samo jak wpis w `ChallengeDemons`; to samo wyzwanie zapisane w obu polach liczy się tylko raz. `Built` nie wpływa na ukończenia ani punkty.

Paczki ZCL definiuje `lists/challenge/packs.json`. Standardowa paczka ma nazwę i listę leveli wskazanych nazwą oraz ID z `lists/challenge/levels.json`:

```json
[
  {
    "name": "Nazwa paczki",
    "levels": [
      { "name": "Nazwa levela", "id": "123456" }
    ]
  }
]
```

Paczka może też automatycznie wybierać ostatnie pięć leveli z aktywnego TOP 150 ZCL:

```json
{
  "name": "Bottom 5",
  "levelSelection": "bottom-5"
}
```

Levele tej paczki oraz ich rangi aktualizują się automatycznie zgodnie z kolejnością `levels.json`; levele legacy nie są uwzględniane.

Gracz automatycznie zalicza paczkę po ukończeniu wszystkich jej leveli zapisanych w `ChallengeDemons` lub `Verified`; `Built` się nie liczy. Za paczkę przyznawany jest dodatkowy bonus równy średniej punktów jej leveli, zaokrąglonej do pełnego ZLP.
Na stronie „Paczki ZCL” wybierz paczkę z menu po lewej, aby zobaczyć jej levele, bonus i listę graczy, którzy ją ukończyli.

Podstrony rankingu, ostatnich ukończeń, zwycięzców i porównania wybierają odpowiedni plik graczy i zestaw ukończeń. W porównaniu graczy można dodawać dowolną liczbę osób do każdego z dwóch zespołów; wynik zespołu sumuje punkty jego graczy, a wspólne ukończenia są liczone na podstawie leveli ukończonych przez co najmniej jednego członka każdego zespołu. Linki otwierane z ZCL przekazują `?list=zcl`, dzięki czemu korzystają z `lists/challenge/levels.json` i `challenge-players.json`; bez tego parametru wyświetlane są dane ZLL z `lists/zll/levels.json` i `players.json`.

Przycisk „BEZ ZWYCIĘZCÓW” prowadzi do `unbeaten.html`, która pokazuje aktywne levele z TOP 150 bez zapisanych ukończeń graczy, wraz z aktualnym miejscem, punktami i datą dodania. Na ZCL za zwycięstwo liczy się wyłącznie wpis w `ChallengeDemons`; `Verified` jest pokazywane osobno i nie wyklucza levela z tej listy.

Na leaderboardzie gracze są grupowani według tytułów: Elite od 3000 ZLP, Champion od 1000 do 2999 ZLP, Competitive Player od 500 do 999 ZLP, a poniżej 500 ZLP Casual. Każdy tytuł ma osobną sekcję; jeśli nie ma graczy w danej randze, sekcja pokazuje stosowną informację. W ZLL sekcja Extended list zaczyna się za grupą Elite. Kliknięcie nicku otwiera profil gracza z miejscem w rankingu, sumą ZLP i listą ukończonych leveli pokazującą aktualną pozycję, punkty i datę dodania; w ZCL pokazuje też bonus za ukończone paczki oraz wyzwania zbudowane przez gracza. Przycisk „Pokaż proponowane levele” rozwija do pięciu nieukończonych leveli z TOP 150, dobranych według pozycji względem najtrudniejszego ukończonego levela; pozycja jest przybliżeniem trudności. Gdy gracz ma już ukończony level #1, propozycje wskazują najbliższe nieukończone pozycje na liście. Na szerokim ekranie profil ZCL układa informacje o graczu, ukończone i zbudowane wyzwania obok siebie w górnym rzędzie; na węższych ekranach oba panele z wyzwaniami są pod informacjami o graczu. Zbudowane wyzwania nie liczą się jako ukończenia ani punkty.

Kliknięcie nazwy ukończonego levela w szczegółach gracza na leaderboardzie otwiera `level.html?id=ID`. Strona pokazuje metadane levela oraz graczy, którzy go ukończyli; w ZCL adres zawiera również `list=zcl`. Osobna zakładka „LEVELE” nie jest już dostępna.

Linki do filmów z ukończeń zapisuj osobno dla każdej listy: ZCL w `links.json`, a ZLL w `lists/zll/levels-links.json`. Oba pliki używają tego samego formatu; każdy wpis łączy nazwę gracza, listę ID leveli z odpowiedniego `levels.json` pokazanych w filmie i adres tego filmu:

```json
[
  {
    "player": "Kicek1146",
    "levelId": ["148430500", "145484484"],
    "videoUrl": "https://www.youtube.com/watch?v=ID_FILMU"
  }
]
```

W rankingu odpowiedniej listy kafelek ukończonego poziomu staje się linkiem do filmu, jeśli istnieje pasujący wpis dla gracza i ID poziomu. Jeden film może mieć kilka ID w `levelId`; każdy z tych kafelków otworzy to samo wideo. Link otwiera się w nowej karcie. Jeśli dla poziomu jest osobny film, dodaj dla niego osobny obiekt. Dla zachowania zgodności nadal akceptowane jest pojedyncze ID jako tekst; przy braku linków plik może zawierać pustą tablicę `[]`. Kafelek jest oznaczany na zielono jako potwierdzony run, gdy host linku to `youtube.com`, jego subdomena, `youtu.be` lub `tiktok.com` i jego subdomena; pozostałe serwisy pozostają niepotwierdzone.

Workflow GitHub Actions sprawdza raz w tygodniu linki Medal w `links.json`. Usuwa cały wpis tylko wtedy, gdy strona klipu zwraca HTTP 404 lub 410; status `Unlisted` sam w sobie nie jest traktowany jako wygaśnięcie. Błędy sieciowe ani inne nieoczekiwane odpowiedzi przerywają kontrolę bez zapisywania zmian. Workflow można też uruchomić ręcznie.

Zakładka „Nowe Levele!” pokazuje aktywne levele dodane w ciągu ostatnich 7 dni. Przy dodawaniu wpisu do odpowiedniego `levels.json` ustaw pole `AddedAt` na datę w formacie `YYYY-MM-DD`; starsze wpisy bez tej daty nie pojawią się w zakładce. Pole `addedAt` jest także obsługiwane dla zgodności. Data jest też używana w changelogu leveli. W szczegółach gracza w leaderboardzie ukończone levele z tej zakładki mają oznaczenie `NEW` obok miejsca na liście.

Zakładka „Autorzy” grupuje aktywne levele według pola `Autor` w odpowiednim `levels.json`. Wpisz nazwę autora jako tekst, np. `"Autor": "Sevvend"`. Jeśli przy levelu nie ma autora, wpis nie pojawi się w tej zakładce.

Wspólne arkusze i skrypty są w `assets/css/` i `assets/js/`. Widoki list znajdują się w osobnych katalogach `lists/zll/` i `lists/challenge/`.

## Punktacja

Podstawowa punktacja opada według wzoru `1 + 499 * ((N - r) / (N - 1))^8`, gdzie `r` to pozycja levela, a `N` to liczba aktywnych leveli plus 20. TOP 1 daje 500 ZLP. TOP 10 zachowuje tę podstawową punktację; od rangi 11 dolne levele otrzymują 25% różnicy między punktacją bazową a liniowym spadkiem od wartości TOP 10 do 1 ZLP na randze `N`. Dzięki temu dół listy daje więcej punktów bez zmiany rozdzielenia na samym szczycie. ZLL i Challenge korzystają z tej samej krzywej, liczonej dla liczby aktywnych leveli na danej liście.

## Legacy levele

Aby ukryć level z widocznych list, dodaj do jego wpisu w `levels.json` pole `"legacy": "true"`. Wpis pozostanie w pliku, ale nie będzie wyświetlany ani uwzględniany w aktywnych punktach ZLP. Pole może też mieć wartość logiczną `true`.

## Progres graczy

Plik `progress.json` przechowuje ozdobne informacje o postępie graczy na levelach, które są już na naszej liście i nie zostały przez nich ukończone. Wpisy są wyświetlane na stronie `progress.html`. Progres publikujemy dopiero od 50% na levelu i nie daje on punktów ZLP. Po dodaniu levela do `Demons` gracza w `players.json`, jego progres dla tego levela nie jest wyświetlany.

`progress.json` zawiera tablicę wpisów w formacie. W pliku znajdują się przykładowe wpisy testowe — zastąp je prawdziwymi danymi albo usuń przed publikacją. JSON nie obsługuje komentarzy, dlatego przykłady są oznaczone nazwami graczy:

```json
[
  {
    "level-name": "Atomic cannon",
    "level-id": "77681476",
    "player": "NazwaGracza",
    "opponent": "NazwaRywala",
    "procent": 71
  }
]
```

`procent` może być liczbą od 0 do 100 (także tekstem, np. `"71"`), zakresem w formacie `"72-100"` albo tablicą takich wartości, np. `["71", "71-100"]`. Zakres oznacza, że pasek zaznaczy odcinek od 72% do 100% i odwróci jego gradient, a tablica łączy podane odcinki na jednym pasku. Używaj ID z `levels.json` w polu `level-id`.

Pole `opponent` jest opcjonalne. Podaj w nim dokładną nazwę gracza z `players.json`, aby na stronie `progress.html` wyświetlić najkrótszą ścieżkę leveli do dogonienia go punktami ZLP. Propozycja uwzględnia maksymalnie trzy levele oraz punkty leveli z aktywnej listy.

```json
"procent": ["71", "71-100"]
```

## Predykcja levela

Strona `prediction.html` przyjmuje numeryczne ID levela z adresu AREDL i sprawdza jego aktualną pozycję na głównej liście AREDL. Na tej podstawie przewiduje miejsce levela w ZLL oraz punkty ZLP według aktualnego wzoru punktacji. To szacunek oparty na rankingu AREDL, nie ręczna ocena trudności ZLL.
