# Kraft & Test-Lab — Fysiologisk Testcenter (v43)

Build-fri Vanilla ES6 PWA bygget på samme tekniske arkitektur og UX som `vo2-laktat-test-lab-v139`, men skræddersyet til **hold- & disciplinpakker, retests over sæsonen, AccuPower kraftplatform-analyse (`.acp` / `.acp2`), iPad QR gulvtests og visuelle 1-sides A4 feedbackark**.

## Sådan starter du appen
1. Læg mappen direkte på **GitHub Pages**, **Firebase Hosting** eller en lokal statisk server (f.eks. `python3 -m http.server 8080` eller VS Code *Live Server*).
2. Ingen `npm`, `Vite` eller build-step kræves.
3. **Firebase Cloud & iPad QR:** Indsæt samme Firebase Web App-konfiguration under `⚙️ Indstillinger → ☁️ Cloud-synkronisering`. Appen bruger **`force_workspaces`** og **`force_live_captures`**, så den aldrig blander eller overskriver data i `vo2_workspaces`.
