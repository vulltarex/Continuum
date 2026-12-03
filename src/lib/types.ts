// Contractul partajat. Doar BE1 modifică acest fișier, după un mesaj pe grup.
// Exemplu: se înlocuiește vineri seara cu entitățile reale ale ideii.

export type ID = string;

export interface Item {
  id: ID;
  title: string;
  score: number;     // 0–100
  createdAt: string; // ISO 8601
}

export interface AnalyzeRequest {
  input: string;
}

export interface AnalyzeResponse {
  summary: string;
  items: Item[];
  source: "live" | "cache"; // UI-ul poate arăta discret de unde vine
}

export type ApiResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string };
