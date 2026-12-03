# CONTRACT: scris de BE1 vineri până la 22:00, apoi modificat doar anunțat

Tipurile sunt în src/lib/types.ts. Câte un mock pentru fiecare răspuns
este în src/data/mocks/.

| Metodă | Rută          | Input           | Output           | Owner | Status |
|--------|---------------|-----------------|------------------|-------|--------|
| POST   | /api/analyze  | AnalyzeRequest  | AnalyzeResponse  | BE2   | mock   |
| GET    | /api/items    | -               | Item[]           | BE1   | mock   |

## Reguli
- FE apelează doar prin src/lib/api.ts, niciodată fetch direct în componente.
- Cât timp NEXT_PUBLIC_USE_MOCKS=true, api.ts întoarce mock-urile.
- Câmp nou: întâi în types.ts (BE1), mesaj pe grup, apoi implementare.
- Răspunsurile AI au câmpul source: "live" | "cache".
- Status: mock → real → verificat în demo.
