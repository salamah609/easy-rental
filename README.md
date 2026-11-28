# Easy Rental 🚗

App la maktab ta2jir l siyyarat (car-rental office app), bel 3arabe w English, mrabbat b Supabase (project **salams-cars**).

## Shu fi
- **Dkhul / 7sab jdid** (email + password)
- **Sharike**: tensha2 sharike jdide aw tenzamm la sharike b link da3we
- **Ra2isiyye**: siyyarat mta7a / m2ajjara / bel siyene, 3o2ud mta2khra, l maskhul hal shahr, ta2minet 2arrabet tekhlas, siyene 2arrabet
- **Siyyarat**: ra2am l lo7a, l 3addad, l benzin, l a3tal, km bel yom, se3er l km l zyede
- **3o2ud**: 3a2d jdid (b zbun mawjud aw jdid), estilam l siyyara ma3 7sab l eyyem w l km l zyede w l baqi, w tba3et l 3a2d
- **Zabeyin** ma3 tarikh l 3o2ud
- **Ta2min** (shemel / elzame / ded l ghayr) ma3 tanbih 2abl ma yekhlas
- **Fari2**: da3we la mwazzafin b link, l malek bas fi yzid siyyarat aw yemhi
- Byenzal 3al telefon ka app (PWA)

## Kif tsha8gilo
1. 7ott kell l files bel repo (`index.html`, `app.js`, `style.css`, `i18n.js`, `config.js`, `sw.js`, `manifest.webmanifest`, w l folders `icons/` w `vendor/`).
2. **Settings → Pages → Branch: `main` / `(root)` → Save**.
3. Ba3d d2i2a, fta7 `https://salamah609.github.io/easy-rental/`.
4. Bi Supabase: **Authentication → URL Configuration**, 7ott l link li fo2 b **Site URL**, w zido bi **Redirect URLs**, la yesht8el l email taba3 ta2kid l 7sab.

**Tenzilo 3al telefon:** fta7 l link bel telefon. 3al iPhone: Share → *Add to Home Screen*. 3al Android: menu → *Install app*.

## Files
| File | Shu fi |
|---|---|
| `index.html` | L safe7 |
| `app.js` | L shaghl kello |
| `i18n.js` | L nsus bel 3arabe w English |
| `style.css` | L design |
| `config.js` | L link taba3 Supabase w l publishable key |
| `sw.js`, `manifest.webmanifest`, `icons/` | La yenzal ka app |
| `vendor/supabase.js` | Maktabet Supabase (v2.119.0) |

L database ma7miyye b Row Level Security, fa kell sharike btshuf l bayanet taba3a bas.
