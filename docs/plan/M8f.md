# M8f – žaluziový aktor: skupiny kanálů a napájení elektroniky

Vzor: Theben JM 8 T KNX. Má 8 kanálů a každý kanál tři svorky ▲, L a ▼. L je společný přívod
obou kontaktů kanálu. Napájení elektroniky L/N (svorky 1 a 2) je dole vlevo, sběrnice KNX dole.

## Rozhodnutí (odsouhlaseno 2026-12-18)

- **Skupiny kanálů:** kanály napájí jistič své skupiny. První skupina začíná kanálem 1 a napájí ji
  `supplyId`. Další skupiny jsou v `channelSupplies: { fromChannel, supplyId }[]`. Platí jen pro
  žaluziový aktor (`channelType = 'blind'`).
- **Napájení elektroniky:** volba `mainsPowered`. L/N dole se napojí z jističe první skupiny.
  N vede stejně jako u zdroje KNX.
- **Spínací proud kanálu:** `channelMaxA` (údaj výrobce, zadá uživatel). Jistič skupiny s větším
  jmenovitým proudem dá nález `blindChannelOver`. Bez údaje se nic nekontroluje.

## Zapojení

- Jistič skupiny → L prvního kanálu skupiny nahoře, pak propojka L → L na další kanály skupiny.
- ▲ = černá (BK), ▼ = hnědá (BN), obě na řadové svorky jako dosud.
- N vývodů patří k jističi nebo chrániči své skupiny (`nBar` po kanálech). N skupin se nespojují.
- Obvody (tabulka, kontroly): jistič vývodu se bere podle skupiny kanálu.

## Mimo rozsah

- Spínací a jiné aktory zůstávají s jedním přívodem L.
- Automatický návrh skupin; skupiny zadává uživatel.
