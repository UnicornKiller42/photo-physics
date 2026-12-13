# C2PA test files

Files with content credentials for `test/c2pa-real.test.js` and
`test/c2pa-samples.test.js`. They are kept byte for byte as downloaded: any
change breaks their signatures.

## C.jpg

- Source: c2pa-rs test fixtures, https://github.com/contentauth/c2pa-rs (`sdk/tests/fixtures/C.jpg`)
- Licence: MIT OR Apache-2.0 (the c2pa-rs licence)
- Signer: C2PA Test Signing Cert (the C2PA test CA, on no trust list)
- SHA-256: `a2d14755db55de67a47c04090340d8266e892367be4104a45626d7a6fa6e9ffd`

## openai-gpt-image-2.5-oktoberfest.png

- Source: Wikimedia Commons, "KI-generiertes Bild einer Oktoberfest-Szene im Stil eines Gemäldes von Giorgio de Chirico.png",
  https://commons.wikimedia.org/wiki/File:KI-generiertes_Bild_einer_Oktoberfest-Szene_im_Stil_eines_Gem%C3%A4ldes_von_Giorgio_de_Chirico.png
  (the original upload, renamed here)
- Made with: OpenAI GPT Image 2.5 (ChatGPT), 2026-09-21
- Licence: CC0 1.0 (`{{self|cc-zero}}`) and public domain as the output of an
  algorithm (`{{PD-algorithm}}`: "the work of a computer algorithm or
  artificial intelligence", with no human author)
- Signer: `CN=OpenAI Media Service, O=OpenAI OpCo, LLC` → Trufo C2PA Claim
  Signing CA (2025) → Trufo C2PA Root CA (2025), on the official C2PA trust
  list. The app shows the signer as "OpenAI OpCo, LLC".
- Expiry: the signing certificate expires on 2027-03-24, and the time stamp
  comes from OpenAI's own time-stamp service, which is not on the C2PA TSA
  list. After that date it reads as valid but unconfirmed
  (`signingCredential.expired`); the tests pin the validator's clock.
- Size: 2,632,590 bytes
- SHA-256: `a981a55b152c2f0e7a5d03e5bec7df0baed62d561d8b21644289255fc69136e0`

## microsoft-shrimp-jesus.jpg

- Source: Wikimedia Commons, "Shrimp Jesus example.jpg",
  https://commons.wikimedia.org/wiki/File:Shrimp_Jesus_example.jpg
  (the original upload, renamed here)
- Made with: Microsoft Bing Image Creator / Designer (DALL-E 3), 2024-07-10
- Licence: CC0 1.0 (`{{self|cc-zero}}`) and public domain as the output of an
  algorithm (`{{PD-algorithm}}`)
- Signer: `CN=Microsoft Corporation` → Microsoft SCD Claimants RSA CA →
  Microsoft Supply Chain RSA Root CA 2022, on the interim trust list (ITL)
  only. Time-stamped by DigiCert, so it stays valid although the signing
  certificate expired at the end of 2024.
- Size: 240,548 bytes
- SHA-256: `79fee3b09fd15ea1267eb2b450d45e4c27c9019bfc1f296b0b40a1590a0f77c8`

Please don't add more large files here.
