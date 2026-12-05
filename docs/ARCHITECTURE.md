# ARCHITECTURE: exemplul de referință de la sponsori

> **Doar un exemplu, nu structura noastră.** Arhitectura de mai jos e aplicația
> demo „Clutch” (un asistent pentru consultanți auto), prezentată de sponsorii
> PoliHack la training-ul de sâmbătă. Stack-ul și folderele noastre se decid în
> [DECISIONS.md](DECISIONS.md). De aici păstrăm **împărțirea responsabilităților
> și principiile**, nu neapărat librăriile.

Poza originală a slide-ului: [img/arhitectura-exemplu-sponsori.png](img/arhitectura-exemplu-sponsori.png)

## Schema
```
                    Google Identity (sign-in, ID token)
                                  │
 User ──► client/ ─────── AG-UI: POST /ai/chat, răspuns SSE ───────► ai-server/ ──Model API──► LLM (Gemini)
          (browser)                                                  (agentul)
              │                                                          │
              │ HTTP REST /api/*                                         │ HTTP GET /api/*
              │ operații, sign-in, istoric                               │ cookie-ul userului e trimis mai departe
              ▼                                                          ▼
          ────────────────────────────► server/ (Application API) ──Mongoose──► MongoDB
```

## Cele trei servicii
| Folder | Ce este | Stack în exemplu | Responsabilități |
|--------|---------|------------------|------------------|
| `client/` | aplicația din browser | Angular, Spartan NG, NgRx SignalStore, CopilotKit / HttpAgent | ecranele aplicației (dashboard, inventar, detalii); chat-ul cu agentul; **tool-uri de frontend și confirmări (HITL)**; randează formularele A2UI și iframe-ul MCP App |
| `ai-server/` | serviciul agentului | Express, Mastra, adaptor AG-UI | primește chat-ul prin AG-UI; validează sesiunea, rate limiting, verifică mesajele primite; **tool-urile de pe server**, generează A2UI, integrarea MCP; vorbește cu LLM-ul |
| `server/` | API-ul aplicației | Express, Zod (validare), Mongoose | sesiuni, datele aplicației (inventar, catalog), istoricul conversațiilor per user |

Externe: Google Identity pentru login, un LLM configurabil (Gemini în exemplu),
MongoDB pentru date (vehicule, mărci, useri, thread-uri de conversație).

## Ce luăm de aici
1. **Agentul e un serviciu separat de API.** Aplicația merge și fără agent;
   agentul e încă un client al ei.
2. **Agentul nu atinge baza de date direct.** Cheamă același API ca userul,
   cu sesiunea userului trimisă mai departe, deci trece prin aceleași validări
   și permisiuni. Limitele lui în plus (rolul restrâns din AGENTS.md) se
   verifică tot pe server.
3. **Regulile de business stau în API** (validare cu schema, ex. Zod), nu în
   prompt.
4. **Confirmările (HITL) se fac în UI**, ca tool-uri de frontend: agentul cere,
   userul aprobă în interfață, abia apoi se execută.
5. **Fiecare protocol are un loc clar:** AG-UI e canalul client ↔ agent;
   A2UI și MCP Apps sunt generate în `ai-server/` și randate în `client/`.
   Exemplul folosește trei protocoale pe aceeași bază.
6. **Trei foldere = trei zone naturale pentru issue-uri.** Contractele dintre
   ele (rutele `/api/*` și `/ai/chat`, formatul datelor) se fixează devreme în
   DECISIONS.md, ca fiecare să poată lucra pe mock.

## Ce decidem noi
Framework-ul de frontend, framework-ul agentului, baza de date, login-ul și
LLM-ul se aleg după ideea noastră și după ce știe echipa; fiecare alegere
intră ca rând în DECISIONS.md. Dacă nu folosim A2A, exemplul de mai sus e un
punct de plecare bun și așa.
