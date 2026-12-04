# PoliHack v.20: WebDev with AI

Cerința hackathonului: **[docs/CHALLENGE.md](docs/CHALLENGE.md)**
(o aplicație web agent-native, cu agenți care execută acțiuni reale și cel
puțin 2 protocoale din AG-UI / A2UI / A2A / MCP Apps).

## Echipa și agenții
Patru oameni lucrează în paralel, fiecare cu agentul lui.

| Agent         | Plan            | Folosit pentru                                                   |
|---------------|-----------------|------------------------------------------------------------------|
| `claude-1`    | Claude Code Pro | implementare, în special UI (Opus 5.5, effort medium)            |
| `claude-2`    | Claude Code Pro | implementare, în special UI (Opus 5.5, effort medium)            |
| `codex`       | Codex Plus      | implementare, în special backend și integrarea agenților/protocoalelor |
| `antigravity` | Gemini Ultra    | implementare, plus arhitectură și scrierea issue-urilor          |
| Gemini web    | Gemini Ultra    | market research, concurență, pitch (în afara repo-ului)          |

Gemini web și Antigravity au usage separat, așa că research-ul și pitch-ul nu
consumă din bugetul de implementare. Gemini web nu vede repo-ul: concluziile
lui ajung în docs/IDEA.md doar dacă le copiază cineva acolo.

## Workflow
1. **Ideea:** research tehnic și de piață, concurență. Validare cu mentorii și
   juriul (și cu oameni reali, dacă e timp). Rezultatul ajunge în docs/IDEA.md.
2. **Planul:** după ce ideea e aprobată, se scriu issue-uri pentru toată
   implementarea, fiecare asignat unui om după agentul și usage-ul lui.
3. **Implementarea:** fiecare își ia issue-urile pe rând. Un om se ocupă de
   pitch, market și business din momentul în care ideea e aleasă.
4. **Demo → pitch.**

## Lucrul în paralel fără conflicte
- **Un issue = un om = un branch = un PR.** Fiecare issue are scrisă **zona**
  (fișierele/folderele pe care le atinge). Două issue-uri deschise nu au zone
  care se suprapun.
- Cine depinde de ceva nefăcut lucrează pe un mock și nu așteaptă.
- PR-urile sunt mici și intră des în main.

## Coordonarea agenților
Toți agenții citesc aceleași surse și comunică prin GitHub, nu prin chat-uri
separate. Regulile complete sunt în [AGENTS.md](AGENTS.md).

| Ce                         | Unde                                   |
|----------------------------|----------------------------------------|
| Instrucțiuni comune        | AGENTS.md (Codex și Antigravity nativ, Claude prin CLAUDE.md) |
| Cerința                    | docs/CHALLENGE.md                      |
| Ideea, capabilități, protocoale | docs/IDEA.md                      |
| Decizii pentru toată echipa | docs/DECISIONS.md (doar append)       |
| Task-uri, progres, întrebări, handoff | GitHub Issues + comentarii prefixate `[agent]` |

## Setup pentru fiecare om
- `brew install gh && gh auth login`: agenții citesc și comentează issue-urile prin `gh`.
- Clonează repo-ul și pornește agentul din rădăcina lui, ca să-și încarce
  instrucțiunile.
