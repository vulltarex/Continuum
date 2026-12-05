# SETUP: prerequisites locale pe fiecare laptop

Ce trebuie instalat ca să rulezi CarbonClear local pentru dezvoltare și demo.
Stack-ul vine din scaffold-ul de pe branch-ul `guse` (decizia din
DECISIONS.md, 2026-12-05 12:00): Node 24 + TypeScript workspaces,
`node:sqlite`, A2A (`@a2a-js/sdk`), AG-UI (`@ag-ui/*`), React 19 + Vite +
Tailwind v4, Vitest și un validator Python care nu folosește decât biblioteca standard.

## 1. Unelte obligatorii

| Unealtă | Versiune | De ce | Verificare |
|---|---|---|---|
| **Node.js** | **≥ 24.14.0** (`engines` din `package.json`) | `node:sqlite` built-in (fără addon C++), `process.loadEnvFile`, ESM | `node -v` |
| **npm** | vine cu Node 24 (testat cu 11.x) | workspaces + `npm ci` pe `package-lock.json` | `npm -v` |
| **Python** | ≥ 3.10 (testat cu 3.13), fără pachete | `tools/validate_fixture.py`, verificarea aritmetică V4 | `python3 --version` |
| **Git** | orice versiune recentă | branch per issue, PR-uri | `git --version` |
| **GitHub CLI** (`gh`) | recent, autentificat | coordonarea prin issues (AGENTS.md) | `gh auth status` |
| Browser | Chrome / Edge / Firefox recent | UI la `localhost:5173`, testat pe 1280×720 | |

Instalare recomandată pentru Node: un manager de versiuni, ca să nu strici alte proiecte.
- macOS / Linux: `brew install fnm && fnm install 24 && fnm use 24` (sau `nvm install 24`)
- Windows: `winget install Schniz.fnm`, apoi `fnm install 24`, sau installerul LTS 24 de pe nodejs.org

Nu e nevoie de: Docker, o bază de date instalată separat, Visual Studio Build Tools / Xcode
pentru node-gyp (stack-ul a fost ales fără addon-uri native).

## 2. Opțional

- **Cheie Gemini** (`GEMINI_API_KEY`): necesară doar pentru `LLM_MODE=live`.
  Implicit e `LLM_MODE=replay` (răspunsuri deterministe, afișate cu badge în UI), care merge
  fără cheie. Pentru demo, cheia stă doar în `.env` pe laptopul de prezentare; nu o pune niciodată în git.
- **Agentul tău de cod**: Claude Code / Codex / Gemini CLI, autentificat.
- Un client SQLite (ex. DB Browser for SQLite) ca să te uiți în `data/carbonclear.db`.

Pe Windows, cu Python instalat de pe python.org, bifează „Add python.exe to PATH”.

## 3. Porturi care trebuie să fie libere

| Proces | Port |
|---|---|
| API (Express, AG-UI SSE) | 4000 |
| Peer B / C / D (A2A) | 4101 / 4102 / 4103 |
| Web (Vite) | 5173 |
| MCP routes (doar P1) | 4200 |

Verificare: macOS/Linux `lsof -nP -iTCP:4000 -sTCP:LISTEN`; Windows `netstat -ano | findstr :4000`.

## 4. Primul setup

```bash
git switch main && git pull                 # scaffold-ul guse e în main (PR #6)
npm ci                                      # instalare exactă după lockfile
cp .env.example .env                        # Windows: copy .env.example .env
mkdir -p data                               # folderul pentru SQLite nu e în git
python3 tools/validate_fixture.py           # Windows: python tools\validate_fixture.py
npm run typecheck
npm test
npm run dev                                 # peers + api + web
```

Rezultate așteptate:
- validatorul afișează `OK: All CarbonClear V4 fixture invariants verified ...`
- `npm test`: testele existente trec, cele încă neimplementate apar ca `todo`/`skipped`
- `npm run dev`: UI-ul răspunde la http://localhost:5173

## 5. Probleme cunoscute (verificate pe 2026-12-05, branch `guse`)

- **`npm run validate:fixtures` pică pe macOS/Linux** dacă nu există comanda `python`
  (macOS are doar `python3`). Până se repară scriptul, rulează direct
  `python3 tools/validate_fixture.py`.
- **npm 11 afișează `install-scripts ... not yet covered by allowScripts`** pentru esbuild,
  fsevents, protobufjs și @google/genai. E doar un avertisment: Vite pornește normal.
  Nu aproba scripturi fără să știi ce fac.
- **`npm run dev` arată erori pentru peers B/C/D și API** cât timp sunt doar scaffold
  (`TODO: boot @a2a-js/sdk server`). E normal până se implementează. Web-ul pornește oricum.
- **Folderul `data/` nu există după clone**: creează-l înainte ca API-ul să deschidă SQLite.
- **Un `package-lock.json` netrackuit lăsat pe main** blochează checkout-ul pe un branch care
  îl conține. Șterge-l (`rm package-lock.json`) înainte de `git switch`.

## 6. Checklist rapid înainte de demo

- [ ] `node -v` ≥ 24.14 pe laptopul de demo
- [ ] `npm ci` rulat pe ultimul main
- [ ] `.env` cu `LLM_MODE` ales; dacă e `live`, cheia merge, iar `replay` rămâne plan de rezervă
- [ ] porturile 4000, 4101–4103 și 5173 libere
- [ ] UI verificat la 1280×720 (DevTools → dimensiuni personalizate) și pe proiector
- [ ] `data/carbonclear.db` șters, ca demo-ul să pornească de la PO #1042 curat
