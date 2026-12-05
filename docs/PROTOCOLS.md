# PROTOCOLS

Cele patru protocoale din cerință, din training-ul de sâmbătă. Folosim cel puțin
2, integrate funcțional (vezi [CHALLENGE.md](CHALLENGE.md)). Ce alegem și rolul
fiecăruia în aplicație se scrie în [IDEA.md](IDEA.md), secțiunea 5.

Dacă nu ești sigur de API-ul unui SDK, nu ghici: citește sursa de la protocol
sau cere documentația omului tău.

## Pe scurt
| Protocol | Ce leagă | Pe scurt |
|----------|----------|----------|
| AG-UI    | agent ↔ frontend | stream de evenimente: text, tool calls, stare, final |
| A2UI     | agent → UI | agentul descrie UI-ul în JSON, din componente permise de noi |
| A2A      | agent ↔ agent | agenți separați își deleagă task-uri și schimbă rezultate |
| MCP Apps | agent ↔ tool-uri și date, cu UI | un tool MCP vine cu propriul UI interactiv |

AG-UI leagă agentul de interfață; MCP leagă agentul de tool-uri și date. Se
combină natural, de exemplu AG-UI + A2UI sau AG-UI + MCP Apps.
Unde stă fiecare într-o aplicație concretă: [ARCHITECTURE.md](ARCHITECTURE.md).

## AG-UI (Agent-User Interaction)
- Agentul trimite evenimente în timp real: text, apeluri de tool-uri, schimbări
  de stare și finalizarea acțiunii.
- Frontend-ul folosește evenimentele ca să arate progresul și să actualizeze UI-ul.
- Exemplu: userul cere o rezervare; agentul caută opțiuni, UI-ul arată pașii și
  cere confirmare înainte de salvare.
- Sursa: https://docs.ag-ui.com/introduction

## A2UI
- Agentul trimite date structurate (JSON) cu componente: text, butoane, formulare.
- Aplicația construiește interfața doar din componentele pe care le permite ea
  (catalogul e al nostru, agentul nu poate inventa componente).
- Exemplu: agentul propune o rezervare și afișează opțiunile într-un formular cu
  buton de confirmare.
- Sursa: https://a2ui.org/introduction/what-is-a2ui/

## A2A (Agent2Agent)
- Protocol prin care agenții comunică între ei: își descoperă capabilitățile,
  își deleagă task-uri și primesc rezultate.
- Are sens doar dacă avem cu adevărat doi agenți separați (de exemplu ai unor
  părți sau organizații diferite); altfel pare lipit artificial.
- Sursa: https://a2a-protocol.org/

## MCP Apps
- MCP (Model Context Protocol) e standardul deschis prin care un model se
  conectează la surse de date, tool-uri și aplicații externe.
- Partea de „Apps”: un tool MCP poate afișa un UI interactiv (formular,
  dashboard) direct în conversația cu agentul.
- Serverul MCP oferă tool-ul și UI-ul lui; clientul randează UI-ul când tool-ul
  e apelat, iar UI-ul poate la rândul lui să cheme tool-uri de pe server.
- Exemplu: agentul găsește programări libere și arată un formular în care userul
  alege una.
- Sursa: https://apps.extensions.modelcontextprotocol.io/api/documents/Overview.html
