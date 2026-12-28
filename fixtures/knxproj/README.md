# Syntetické projekty ETS (.knxproj)

Složka `product` je vymyšlená databáze výrobků (`product.knxprod`) se dvěma aktory.

Ručně napsané XML podle struktury exportu ETS5 (schéma 20) a ETS6 (schéma 21). Žádná reálná data.
Každá složka je obsah ZIP archivu; testy ji zabalí za běhu, `build.mjs` z ní udělá soubor
`*.knxproj` pro e2e testy (`node fixtures/knxproj/build.mjs`).
