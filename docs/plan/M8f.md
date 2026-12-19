# M8f – žaluziový aktor: napájení elektroniky a jistič u každého kanálu

Vzor: Theben JM 8 T KNX. Má 8 kanálů a každý kanál tři svorky ▲, L a ▼. L je společný přívod
obou kontaktů kanálu. Napájení elektroniky L/N (svorky 1 a 2) je dole vlevo, sběrnice KNX dole.

## Rozhodnutí (odsouhlaseno 2026-12-18, upraveno týž den podle uživatele)

- **Napájení aktoru:** svorky L a N dole jsou vlastní napájení aktoru. Má je každý žaluziový
  aktor a napájí je jistič z pole Napájen z (`supplyId`). N vede stejně jako u zdroje KNX.
- **Jistič u každého kanálu:** `channelSupplies: (Id | null)[]` podle kanálů (index = kanál − 1).
  Prázdná položka = jistič aktoru. Platí jen pro žaluziový aktor (`channelType = 'blind'`).
  Původní skupiny od kanálu a volba `mainsPowered` převádí migrace v24 → v25.
- **Spínací proud kanálu:** `channelMaxA` (údaj výrobce, zadá uživatel). Jistič kanálů s větším
  jmenovitým proudem dá nález `blindChannelOver`. Bez údaje se nic nekontroluje.

## Zapojení

- Jistič → L prvního svého kanálu nahoře, pak propojka L → L na další kanály se stejným jističem
  (nemusí jít po sobě).
- ▲ = černá (BK), ▼ = hnědá (BN), obě na řadové svorky jako dosud.
- N vývodů patří k jističi nebo chrániči jistícímu kanál (`nBar` po kanálech). N různých jističů
  se nespojují.
- Obvody (tabulka, kontroly): jistič vývodu se bere podle kanálu.

## Mimo rozsah

- Spínací a jiné aktory zůstávají s jedním přívodem L.
- Automatický návrh jističů kanálů; volí je uživatel.
